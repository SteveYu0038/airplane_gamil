"""機場陸側配置：由場站的道路、停車場與航廈輪廓，算出人行鋪面、服務場地、道路標線、行人穿越道、車格、植栽與路燈位置。
純幾何（shapely），不需要 Blender；airport_main_site.py 與 airport_regional_site.py 負責轉成模型。

尺寸依據（推估，需驗證）：小型車停車格 2.5 × 5.0 m、車道 6.2 m；標線寬 0.15 m、車道線長 4 m 間隔 6 m；路緣高 0.15 m。
座標為跑道座標 (cross, along)，公尺。
"""
import math
import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

BAY_W, BAY_D, AISLE = 2.5, 5.0, 6.2
FRONT = 45                       # 航廈前緣的整理範圍（公尺）
KERB = 0.15
GAP = 11
BROADLEAF, PALM, PINE, CASUARINA, COCONUT = 0, 2, 4, 5, 9      # vegetationRules.ts 的 Species

# entrances＝入口 [cross, along, 朝外 x, 朝外 y]；garden＝廣場（garden_court 的參數）、yard＝航廈與空側之間的作業場地（[c0, a0, c1, a1]）
SITES = {
    'main': dict(
        entrances=[[c, a, 0, n] for a, n in ((355, -1), (486, 1)) for c in (640, 701, 762)] + [[c, a, 0, n] for a, n in ((-345, -1), (-205, 1)) for c in (637, 700, 763)] + [[814, a, 1, 0] for a in (-1130, -1033, -936)] + [[c, -841, 0, 1] for c in (650, 708, 766)],
        garden=dict(centre=(708, -716), axis=(-806, -600), cross=(590, 836), half=9.0), yard=[[532, -1240, 590, -826]], species=(BROADLEAF, BROADLEAF, PALM), height=(5.5, 8.5)),
    'songshan': dict(entrances=[[668, a, 1, 0] for a in (-190, -95, -35, 25)], species=(BROADLEAF, BROADLEAF, BROADLEAF, PALM), height=(5.5, 8.5)),
    'hualien': dict(entrances=[[-398, a, -1, 0] for a in (30, 66, 102)], species=(BROADLEAF, COCONUT, BROADLEAF), height=(5.5, 9.0)),
    'kinmen': dict(entrances=[[-374, a, -1, 0] for a in (1190, 1251, 1312)], species=(PINE, BROADLEAF, CASUARINA), height=(4.5, 7.5)),
    'kaohsiung': dict(entrances=[[730, a, 1, 0] for a in (-1030, -980, -930)] + [[740, a, 1, 0] for a in (-570, -533, -496)], species=(BROADLEAF, COCONUT, PALM, BROADLEAF), height=(5.5, 9.0)),
    'penghu': dict(entrances=[[431, a, 1, 0] for a in (-840, -793, -746)], species=(CASUARINA, BROADLEAF), height=(4.0, 6.5)),
}


def polys(g):
    return [q for q in (g.geoms if hasattr(g, 'geoms') else [g]) if q.geom_type == 'Polygon' and not q.is_empty]


def lines(g):
    return [q for q in (g.geoms if hasattr(g, 'geoms') else [g]) if q.geom_type in ('LineString', 'LinearRing') and not q.is_empty]


def garden_court(centre, axis, cross, half):
    """航廈前廣場：中央圓形廣場與環形步道、連到航廈與停車場的主步道、橫向步道與四條斜向步道。
    axis＝主步道沿 along 的範圍、cross＝橫向步道沿 cross 的範圍、half＝主步道半寬。回傳 (鋪面, 植樹線)"""
    x, y = centre; c = Point(x, y); ring = lambda a, b: c.buffer(a, quad_segs=12).difference(c.buffer(b, quad_segs=12))
    spokes = [LineString([(x + sx * 17, y + sy * 17), (x + sx * 62, y + sy * 62)]).buffer(1.6, cap_style='flat') for sx in (1, -1) for sy in (1, -1)]
    outer = [LineString([(x + sx * 62, y - 62 if q == axis[0] else y + 62), (x + sx * 62, q)]).buffer(1.6, cap_style='square') for sx in (1, -1) for q in axis]
    paths = [box(x - half, axis[0], x + half, axis[1]), box(cross[0], y - 3.5, cross[1], y + 3.5), ring(24, 11), ring(52, 47.5), *spokes, *outer]
    bed = c.buffer(11, quad_segs=12)                                             # 圓心花圃不鋪面
    rows = [LineString([(x + s * (half + 2.6), axis[0] + 10), (x + s * (half + 2.6), axis[1] - 4)]) for s in (1, -1)] + [LineString(c.buffer(57, quad_segs=12).exterior.coords), LineString(c.buffer(30, quad_segs=12).exterior.coords)]
    return unary_union(paths).difference(bed), rows


def tidy(g, r):
    """去除窄於 2r 的碎片"""
    return g.buffer(-r, join_style='mitre').buffer(r, join_style='mitre').intersection(g)


# ---------------------------------------------------------------------------
# 停車格
# ---------------------------------------------------------------------------
def quads(o, u, v, a, w, b0, b1):
    """沿 u 排列的矩形：起點 a（陣列）、寬 w，v 方向由 b0 到 b1"""
    o, u, v = (np.asarray(q, float) for q in (o, u, v))
    a = np.asarray(a, float)[:, None]
    c = [o + u * (a + p) + v * q for p, q in ((0, b0), (w, b0), (w, b1), (0, b1))]
    return shapely.polygons(np.stack(c, 1))


def runs(mask, least):
    """連續為真的區段 [(起, 迄)]，至少 least 個"""
    out, s = [], None
    for i, m in enumerate([*mask, False]):
        if m and s is None: s = i
        if not m and s is not None:
            if i - s >= least: out.append((s, i))
            s = None
    return out


def bay_rows(park, roads, block, rng):
    """車格列 [x0, y0, x1, y1, n]：開口線的起訖點與格數，車格在行進方向左側；另回傳種樹的車格島（多邊形）"""
    rows, isles = [], []
    for P in park:
        inner = P.buffer(-1.0).difference(block)
        near = [(l, w) for l, w in roads if l.intersects(P)]
        free = inner.difference(unary_union([l.buffer(w / 2 + 0.1, cap_style='flat', join_style='mitre') for l, w in near])) if near else inner
        if free.is_empty: continue
        taken = []
        def keep(o, u, v, ok, least=3):
            for s, e in runs(ok, least):
                n = e - s
                cuts = [s] + [s + round(n * k / (n // 13 + 1)) for k in range(1, n // 13 + 1)] + [e]      # 每十餘格留一格種樹
                for k, (a, b) in enumerate(zip(cuts[:-1], cuts[1:])):
                    if k: isles.append(quads(o, u, v, [a * BAY_W], BAY_W, 0, BAY_D)[0]); a += 1
                    p, q = (np.asarray(o) + np.asarray(u) * BAY_W * t for t in (a, b))
                    if b - a > 0: rows.append([*p, *q, b - a])
                taken.append(quads(o, u, v, [s * BAY_W], n * BAY_W, 0, BAY_D)[0])
        for l, w in sorted(near, key=lambda t: -t[0].length):                     # 沿既有車道兩側
            c = list(l.simplify(0.8).coords)
            for a, b in zip(c[:-1], c[1:]):
                L = math.dist(a, b)
                if L < 8: continue
                u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L); n = int(L / BAY_W); e = (L - n * BAY_W) / 2
                for s in (1, -1):                                                 # 左側、右側（右側反向行進）
                    uu = (u[0] * s, u[1] * s); vv = (-uu[1], uu[0]); st = a if s > 0 else b
                    o = (st[0] + uu[0] * e + vv[0] * (w / 2 + 0.15), st[1] + uu[1] * e + vv[1] * (w / 2 + 0.15))
                    q = quads(o, uu, vv, np.arange(n) * BAY_W, BAY_W, 0.02, BAY_D)
                    ok = shapely.contains(free, q)
                    if taken: ok &= ~shapely.intersects(unary_union(taken).buffer(-0.05), q)
                    keep(o, uu, vv, ok)
        left = free.difference(unary_union(taken).buffer(0.05)) if taken else free
        for Q in polys(left.buffer(-2.4, join_style='mitre').buffer(2.4, join_style='mitre')):   # 其餘空地：雙排車格＋車道
            if Q.area < 260: continue
            r = list(P.minimum_rotated_rectangle.exterior.coords); best = (0, None)
            for a, b in ((r[0], r[1]), (r[1], r[2])):
                L = math.dist(a, b); u = np.array([(b[0] - a[0]) / L, (b[1] - a[1]) / L]); v = np.array([-u[1], u[0]])
                xy = np.array(Q.exterior.coords); s0, s1 = (xy @ u).min(), (xy @ u).max(); t0, t1 = (xy @ v).min(), (xy @ v).max()
                n = int((s1 - s0) / BAY_W)
                if n < 3: continue
                for off in np.arange(0, 2 * BAY_D + AISLE, 1.35):
                    got, tot = [], 0
                    for t in np.arange(t0 - 2 * BAY_D - AISLE + off, t1, 2 * BAY_D + AISLE):
                        for back in (0, 1):                                       # 0：車格在車道下方；1：在上方
                            m = t + BAY_D + back * AISLE
                            uu, vv, base = (u, v, u * s0 + v * m) if back else (-u, -v, u * (s0 + n * BAY_W) + v * m)
                            q = quads(base, uu, vv, np.arange(n) * BAY_W, BAY_W, 0.02, BAY_D); lane = quads(base, uu, vv, np.arange(n) * BAY_W, BAY_W, -AISLE * 0.8, 0)
                            ok = shapely.contains(Q, q) & (shapely.area(shapely.intersection(lane, inner)) > 0.9 * BAY_W * AISLE * 0.8)
                            if taken: ok &= ~shapely.intersects(unary_union(taken).buffer(-0.05), lane)
                            if ok.any(): got.append((base, uu, vv, ok)); tot += int(ok.sum())
                    if tot > best[0]: best = (tot, got)
            for g in best[1] or []: keep(*g)
    return rows, isles


# ---------------------------------------------------------------------------
# 陸側配置
# ---------------------------------------------------------------------------
def plan(apt, d, term, pave, lanes=None, elevated=None):
    """d＝airport_layout.load() 的配置、term＝航廈輪廓、pave＝空側鋪面、lanes＝另外加入的車道面、elevated＝高架結構的投影（樹木避開）"""
    S = SITES[apt]; rng = np.random.default_rng(20261224)
    empty = Polygon()
    bld = unary_union([Polygon(b['poly']).buffer(0) for b in d['buildings'] if not b['overhead']] + [term])
    ground = [r for r in d['roads'] if not r['bridge']]
    G = [(LineString(r['line']), r['w']) for r in ground]
    lanes = lanes or empty; elevated = elevated or empty
    road = unary_union([l.buffer(w / 2 + 0.6, quad_segs=3) for l, w in G] + [lanes])
    park_ = [q for p in d['parking'] for q in polys(Polygon(p).buffer(0).difference(bld.buffer(0.5)))]
    park = unary_union(park_) if park_ else empty
    air = pave.buffer(8)
    ramp_low = unary_union([LineString([p[:2] for p in r['line']]).buffer(r['w'] / 2 + 0.6, cap_style='flat') for r in d['ramps']]) if d['ramps'] else empty

    front = term.buffer(FRONT, quad_segs=4).difference(unary_union([air, bld]))
    # 航廈與停機坪之間寬度 2 × GAP 以內的縫隙鋪成作業場地；較寬的草皮島保留
    both = unary_union([pave, term])
    near_air = both.buffer(GAP, join_style='mitre').buffer(-GAP, join_style='mitre').intersection(term.buffer(FRONT)) if not pave.is_empty else empty
    yard = unary_union([near_air, *[box(*q) for q in S.get('yard', [])]]).difference(unary_union([bld, road, park, pave.buffer(0.05)]))
    yard = unary_union([q for q in polys(tidy(yard, 1.2)) if q.area > 40])

    # 是否為停車場內的車道
    aisle = [park.buffer(1).intersection(l).length > 0.55 * l.length if not park.is_empty else False for l, _ in G]
    main = [(l, w) for (l, w), a in zip(G, aisle) if not a]
    side = unary_union([l.buffer(w / 2 + 3.4, quad_segs=3) for l, w in main]).intersection(term.buffer(130)) if main else empty
    if not pave.is_empty: side = side.difference(pave.buffer(30).difference(term.buffer(15)))            # 空側勤務道路不設人行道
    prom = term.buffer(15, join_style='mitre').intersection(front)
    plaza, alley = garden_court(**S['garden']) if S.get('garden') else (empty, [])
    hard = unary_union([road, park, bld, yard, air])
    walk = unary_union([prom, side, plaza]).difference(hard)
    pocket = front.difference(unary_union([hard, walk]))
    walk = unary_union([walk, *[q for q in polys(pocket) if q.buffer(-5).is_empty]])
    walk = tidy(walk.difference(ramp_low), 0.7).buffer(0.01).simplify(0.25).difference(hard)
    walk = unary_union([q for q in polys(walk) if q.area > 6])

    # 入口前的行人穿越道：由入口往外遇到的第一條車道
    zebra, walkpad = [], []
    for x, y, nx, ny in S['entrances']:
        ray = LineString([(x, y), (x + nx * 60, y + ny * 60)])
        hits = sorted(((Point(x, y).distance(ray.intersection(l)), l, w) for l, w in main if not ray.intersection(l).is_empty), key=lambda t: t[0])
        if not hits: continue
        s, l, w = hits[0]; cx, cy = x + nx * s, y + ny * s; ux, uy = -ny, nx
        for k in np.arange(-w / 2 + 0.55, w / 2 - 0.3, 0.8):
            c = (cx + nx * k, cy + ny * k)
            zebra.append(LineString([(c[0] - ux * 2.0, c[1] - uy * 2.0), (c[0] + ux * 2.0, c[1] + uy * 2.0)]).buffer(0.2, cap_style='flat'))
        if apt == 'main': walkpad.append((cx, cy))
    zeb = unary_union(zebra).buffer(1.2) if zebra else empty

    # 道路標線：邊線與車道線，遇到路口與穿越道中斷
    edge, dash = [], []
    for i, (l, w) in enumerate(G):
        if aisle[i] or w < 5.5 or l.length < 12 or l.is_ring: continue
        cut = unary_union([m.buffer(v / 2 + 0.7) for j, (m, v) in enumerate(G) if j != i and m.distance(l) < 12 and not (m.distance(Point(l.coords[0])) < 0.6 and m.length < 1)] + [zeb.buffer(0.8), bld])
        n = max(2, round(w / 3.4)); s = l.simplify(0.15)
        for k in range(n + 1):
            o = -w / 2 + 0.25 + (w - 0.5) * k / n
            c = s if abs(o) < 0.01 else s.offset_curve(o, join_style='mitre')
            for q in lines(c.difference(cut)):
                if q.length < 5: continue
                if k in (0, n): edge.append(q)
                else: dash += [shapely.ops.substring(q, t, min(t + 4, q.length)) for t in np.arange(2.0, q.length - 2.5, 10.0)]

    block = unary_union([bld.buffer(1.5), elevated.buffer(0.6), ramp_low, air] + ([lanes.buffer(0.5)] if not lanes.is_empty else []))
    rows, isles = bay_rows(park_, G, block, rng)

    # 植栽：人行道樹穴、停車場樹島、草地
    lo, hi = S['height']; trees = []; spot = []
    keep_off = unary_union([bld.buffer(5.5), elevated.buffer(4), ramp_low.buffer(3.5), pave.buffer(34)])
    prep = shapely.prepared.prep(keep_off); cells = {}
    def add(x, y, gap, big=1.0):
        if abs(x) < 190 or prep.contains(Point(x, y)): return False
        k = (int(x // 12), int(y // 12))
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                if any(math.hypot(x - a, y - b) < gap for a, b in cells.get((k[0] + i, k[1] + j), [])): return False
        cells.setdefault(k, []).append((x, y))
        trees.append([x, y, float(rng.uniform(lo, hi)) * big, S['species'][int(rng.integers(len(S['species'])))]]); return True
    for q in isles:
        c = q.centroid; add(c.x, c.y, 4.0, 0.85)
    pits = []; soft = shapely.prepared.prep(unary_union([hard.buffer(1.5), walk.buffer(1.0)]))
    for c in alley:                                                              # 廣場主步道與環形步道的行列樹
        for t in np.arange(3.0, c.length, 9.0):
            p = c.interpolate(float(t))
            if not soft.contains(p): add(p.x, p.y, 7.0, 0.95)
    rp, wp = shapely.prepared.prep(unary_union([road.buffer(0.9), park.buffer(0.6), zeb.buffer(2.5)])), shapely.prepared.prep(walk)
    ent = [Point(q[0], q[1]) for q in S['entrances']]
    for l, w in main:
        for s in (1, -1):
            for c in lines(l.simplify(0.3).offset_curve(s * (w / 2 + 2.0))):
                for t in np.arange(4.0, c.length, 9.5):
                    p = c.interpolate(float(t))
                    if wp.contains(p) and not rp.contains(p) and all(p.distance(e) > 9 for e in ent) and add(p.x, p.y, 7.0): pits.append((p.x, p.y))
    green = unary_union([term.buffer(150), park.buffer(40), *[l.buffer(16) for l, w in main if w >= 7]]).difference(unary_union([hard, walk, ramp_low]).buffer(3.2)).difference(keep_off)
    for q in polys(green):
        if q.area < 60: continue
        x0, y0, x1, y1 = q.bounds; pq = shapely.prepared.prep(q)
        for gx in np.arange(x0 + 2, x1, 10.5):
            for gy in np.arange(y0 + 2, y1, 10.5):
                x, y = gx + rng.uniform(-3.2, 3.2), gy + rng.uniform(-3.2, 3.2)
                near = q.exterior.distance(Point(x, y)) < 7.5                       # 沿邊緣較密、內部疏
                if rng.random() < (0.5 if near else 0.1) and pq.contains(Point(x, y)): add(x, y, 7.0, 1.08)

    # 路燈：主要道路單側，每 34 m 一盞
    lamps = []; lp = shapely.prepared.prep(unary_union([road.buffer(0.4), bld.buffer(3), elevated.buffer(1.0), ramp_low, pave.buffer(20)]))
    for l, w in sorted(main, key=lambda t: -t[1]):
        if l.length < 30 or w < 5: continue
        for t in np.arange(12.0, l.length - 6, 34.0):
            p, q = l.interpolate(float(t)), l.interpolate(float(t) + 0.5); L = p.distance(q) or 1; nx, ny = -(q.y - p.y) / L, (q.x - p.x) / L
            for s in (1, -1):
                x, y = p.x + nx * s * (w / 2 + 1.3), p.y + ny * s * (w / 2 + 1.3)
                if abs(x) > 190 and not lp.contains(Point(x, y)) and all(math.hypot(x - a[0], y - a[1]) > 24 for a in lamps):
                    lamps.append((x, y, -nx * s, -ny * s)); break
    trees = [t for t in trees if all(math.hypot(t[0] - a[0], t[1] - a[1]) > 2.2 for a in lamps)]

    paved = unary_union([road, park, walk, yard])
    zone = front.difference(paved)
    stats = {'unpaved': round(zone.area / front.area, 3), 'trees': len(trees), 'bays': sum(r[4] for r in rows), 'rows': len(rows), 'lamps': len(lamps), 'zebra': len(zebra)}
    return dict(road=road, park=park, walk=walk, yard=yard, edge=edge, dash=dash, zebra=zebra, rows=rows, isles=isles, trees=trees, pits=pits, lamps=lamps, front=front, stats=stats)


# ---------------------------------------------------------------------------
# 轉成模型（由 Blender 端呼叫）
# ---------------------------------------------------------------------------
def build(K, C, apt, d, term, pave, PAVE, NEAR, MK, solid=None, lanes=None, over=None, core=None):
    """PAVE＝鋪面網格（遠近都顯示）、NEAR＝近景細部、MK＝標線；solid＝另外要避開的建物範圍；
    core＝航廈外牆範圍（term 為屋頂投影時，挑簷下方改鋪人行鋪面，道路可通過挑簷下方）。
    回傳 (配置, 要寫入場站 extras 的資料)：由遊戲端產生的物件只輸出位置（0.1 公尺整數）——
    trees＝[x, y, 樹高, 樹種]、bays＝車格列 [x0, y0, x1, y1, 格數]（開口線起訖，車格在左側）、lamps＝路燈 [x, y, 懸臂方向（度，+X 起算逆時針）]"""
    elevated = unary_union([LineString(r['line']).buffer(r['w'] / 2 + 1.5) for r in d['roads'] if r['bridge']] + [LineString([p[:2] for p in r['line']]).buffer(r['w'] / 2 + 0.5) for r in d['ramps']]
                           + [box(q[0], q[2], q[1], q[3]) for q in d['decks']] + [Polygon(b['poly']).buffer(0) for b in d['buildings'] if b['overhead']] + ([over] if over is not None else []))
    r = plan(apt, d, term, pave, lanes, elevated)
    core = term if core is None else core
    under = term.difference(core.buffer(-1.0))                                   # 挑簷下方；略伸入外牆，不留縫
    other = unary_union([Polygon(b['poly']).buffer(0) for b in d['buildings'] if not b['overhead']] + ([solid] if solid is not None else [])).difference(under)
    bld = unary_union([other, term.difference(under)])
    asphalt = unary_union([r['road'], r['park']]).difference(pave.buffer(4.0)).difference(unary_union([bld.buffer(0.3), core.buffer(1.5)])).simplify(0.3)
    walk = unary_union([r['walk'], under.difference(pave)]).difference(unary_union([bld, asphalt])).buffer(0.02).difference(asphalt).simplify(0.15)
    isles = unary_union([q.buffer(-0.12, join_style='mitre') for q in r['isles']]) if r['isles'] else Polygon()
    C.tri_mesh(PAVE, asphalt, 0.05, C.ASPH)
    C.tri_mesh(PAVE, r['yard'].difference(unary_union([asphalt, walk, bld, term])).simplify(0.3), 0.05, K.APRON)
    top = 0.05 + KERB
    C.tri_mesh(PAVE, walk, top, C.PAVER)
    for g, z in ((walk, top),):                                                  # 路緣：直立面與淺色緣石
        for q in polys(g):
            for ring in C.rings_of(q):
                for a, b in zip(ring, ring[1:] + ring[:1]):
                    if math.dist(a, b) > 0.2: C.wall(NEAR, a, b, 0.0, z, K.CONC)
        rim = g.difference(g.buffer(-0.18, join_style='mitre')).simplify(0.05)
        C.tri_mesh(NEAR, rim, z + 0.012, K.CONC, min_area=0.3)
    for q in polys(isles):                                                       # 停車場樹島：緣石與覆土
        C.extrude(NEAR, q, 0.05, top, K.CONC); C.tri_mesh(NEAR, q.difference(q.buffer(-0.2, join_style='mitre')), top, K.CONC, min_area=0.1); C.tri_mesh(NEAR, q.buffer(-0.2, join_style='mitre'), top - 0.03, C.SOIL, min_area=0.1)
    for x, y in r['pits']:                                                       # 人行道樹穴
        h = 0.62; NEAR.quad([(x - h, y - h, top + 0.02), (x + h, y - h, top + 0.02), (x + h, y + h, top + 0.02), (x - h, y + h, top + 0.02)], C.SOIL)
    for q in r['edge']: K.line(MK, list(q.coords), 0.15, K.PWHITE, z=0.085)
    for q in r['dash']: K.line(MK, list(q.coords), 0.13, K.PWHITE, z=0.085)
    if r['zebra']:
        for q in r['zebra']: C.tri_mesh(MK, q, 0.09, K.PWHITE, min_area=0.1)
    trees = [v for x, y, h, s in r['trees'] for v in (int(round(x * 10)), int(round(y * 10)), int(round(h * 10)), int(s))]
    bays = [v for x0, y0, x1, y1, n in r['rows'] for v in (int(round(x0 * 10)), int(round(y0 * 10)), int(round(x1 * 10)), int(round(y1 * 10)), int(n))]
    r['asphalt'], r['walk'] = asphalt, walk
    return r, {'trees': trees, 'bays': bays, 'lamps': [v for x, y, nx, ny in r['lamps'] for v in (int(round(x * 10)), int(round(y * 10)), int(round(math.degrees(math.atan2(ny, nx)))) % 360)]}
