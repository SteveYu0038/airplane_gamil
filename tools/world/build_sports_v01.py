#!/usr/bin/env python3
# 運動場館與校園設施（world/sports/v01/）：看台、體育館、球門、籃球架、網球網、圍網、光電球場、燈塔、遊戲場、校園圍牆與校門
#
# 來源：1. 用地範圍 world/zones/v01/（Overture Maps base/land_use，OpenStreetMap，ODbL-1.0）
#       2. 體育場、看台與體育館的建物輪廓：Overture Maps Foundation（release 2026-12-16.0）buildings/building，
#          OpenStreetMap（ODbL-1.0，© OpenStreetMap contributors）與 Shi 等人（2023）Zenodo doi:10.5281/zenodo.8174931（CC BY 4.0）
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件；須在 build_facilities_v01.py、build_temples_v01.py、build_zones_v01.py 之後執行）：
#   python3 -I tools/world/build_sports_v01.py <buildings.parquet> <public/world> <roads.parquet>…
#   buildings.parquet：欄位 class, geometry, names, num_floors, height（與 build_facilities_v01.py 相同）
#
# 內容：
#   1. 看台：由所屬球場的中心線向外量測建物輪廓的內緣與外緣，得到一段一段的斷面；高度與屋頂依深度推估。
#   2. 球場器材：位置依用地範圍的局部座標，與地面圖樣（src/scene/zones/zonePaint.ts）的線條一致。
#   3. 校園圍牆沿校地邊界，讓出道路與建物；校門開在臨路處。樣式、照明與光電球場的有無為推估（需驗證）。
import json, math, os, re, struct, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.geometry import LineString, MultiLineString, Point, Polygon
from shapely.ops import linemerge

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rail_lines import railways  # noqa: E402
from site_common import PORT, TILE_M, frames, read_zones, rect_at, rng_of, sample, site_shapes, station_rings, tiled_shapes  # noqa: E402

BLD, OUT, *ROADS = sys.argv[1:]
DEST = os.path.join(OUT, 'sports/v01')
L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
# 用地種類（zoneData.ts 的 ZoneKind）
CAMPUS, GREEN, RANGE, FIELD, BASEBALL, TRACK, COURT, TENNIS, PLAY = 1, 14, 18, 19, 20, 21, 22, 23, 25
# 設施種類，與 src/scene/sports/sportsData.ts 的 SportKind 一致
STAND, SHELL, VAULT, LINE, GATE, PODIUM, STEPS, SCORE, K_TRACK, K_SOCCER, K_HOOPS, K_TENNIS, ROOFED, K_BASEBALL, K_PLAY, TEE, FLAG, MAST = range(80, 98)
NAMES = {STAND: '看台', SHELL: '體育館（曲面屋頂）', VAULT: '體育館（拱形屋頂）', LINE: '圍牆與圍網', GATE: '校門', PODIUM: '司令台', STEPS: '跑道旁看台', SCORE: '計分板', K_TRACK: '田徑場', K_SOCCER: '足球場', K_HOOPS: '籃球場', K_TENNIS: '網球場', ROOFED: '有頂球場', K_BASEBALL: '棒壘球場', K_PLAY: '遊戲場', TEE: '高爾夫練習場', FLAG: '果嶺旗', MAST: '照明燈塔'}
# 線狀設施的型式（flags）：校園圍牆、外野牆、本壘後方護網、球場圍網、練習場高網
WALL, OUTFIELD, BACKSTOP, FENCE, HIGHNET = range(5)
# 旗標：有照明（看台則為首尾相接）、夜間點亮
LIGHTS, LIT = 1, 2
# 跑道中間另有球場或棒球場時，不再放足球門
NO_GOAL = 4
ROAD_CLASS = {'motorway': 11, 'trunk': 10, 'primary': 10, 'secondary': 8, 'tertiary': 6.5, 'residential': 4.5, 'unclassified': 4.5, 'living_street': 4.5, 'service': 4}
RE_SKIP = re.compile('平台|公園|Park')

lines_out = []      # 線狀設施：(種類, x, z, 高, 旗標, 亂數, 點列, 每點附加值)
items = []          # (種類, x, z, 寬, 深, 高, 角度, 旗標, 亂數, 附著方式)：附著方式 True＝隨地面傾斜


def add_item(k, x, z, w, d, h, a, flags=0, tilt=False, seed=None):
    items.append((k, x, z, w, d, h, a, flags, rng_of(x, z, k) if seed is None else seed, tilt))


def biggest(p):
    return max((q for q in getattr(p, 'geoms', [p]) if q.geom_type == 'Polygon'), key=lambda q: q.area, default=None)


def open_outline(p):
    """屋面由輪廓向中心收攏：填平凹處，直到每一段都能由形心直接看到"""
    for k in (1.0, 4.0, 9.0, 16.0):
        q = shapely.orient_polygons(biggest(p.buffer(k).buffer(-k))).simplify(0.35)
        r = np.asarray(q.exterior.coords) - np.asarray(q.centroid.coords[0])
        if (r[:-1, 0] * r[1:, 1] - r[1:, 0] * r[:-1, 1] > 0.5).all():
            return q
    return shapely.orient_polygons(p.convex_hull).simplify(0.35)


def round_outline(p):
    """曲面屋頂的輪廓：附屬建物造成的稜角磨圓，屋面才不會皺摺"""
    q = open_outline(p)
    if 4 * math.pi * q.area / q.length ** 2 > 0.85:
        return q
    hull = q.convex_hull
    r = 0.62 * 2 * hull.area / hull.length
    return shapely.orient_polygons(hull.buffer(-r).buffer(r, quad_segs=12)).simplify(0.2)


def pieces(p):
    p = linemerge(p) if p.geom_type == 'MultiLineString' else p
    return [q for q in getattr(p, 'geoms', [p]) if q.geom_type == 'LineString']


def dense(c, step):
    """折線加密：相鄰兩點不超過 step"""
    out = [c[0]]
    for a, b in zip(c[:-1], c[1:]):
        n = max(1, math.ceil(np.hypot(*(b - a)) / step))
        out += [a + (b - a) * i / n for i in range(1, n + 1)]
    return np.array(out)


def add_line(style, line, h, seed, step=28.0):
    c = np.asarray(line.coords)
    if len(c) > 1:
        lines_out.append((LINE, dense(c, step), h, style, seed))


def axes(z):
    c, s = math.cos(z['a']), math.sin(z['a'])
    return np.array([z['x'], z['z']]), np.array([c, s]), np.array([-s, c])


def spine(z):
    """球場的中心線：（起點, 終點）；看台斷面由此向外量測"""
    o, u, _ = axes(z)
    if z['k'] == BASEBALL:
        m = o + u * z['w'] * 0.42
        return m, m + u * 0.01
    e = max(0.005, (z['w'] - z['d']) / 2)
    return o - u * e, o + u * e


def sections(p, z, scale):
    """看台斷面：繞中心線一圈，每 4 m（或 5 度）一條射線，取輪廓的內緣與外緣；回傳各段（是否封閉, 斷面）"""
    a, b = spine(z)
    e = np.hypot(*(b - a))
    u = (b - a) / e
    v = np.array([-u[1], u[0]])
    n_side, n_arc = max(1, round(e / 4)), 32
    rays = [(a + u * e * i / n_side, v) for i in range(n_side)]
    rays += [(b, v * math.cos(t) + u * math.sin(t)) for t in np.linspace(0, math.pi, n_arc, endpoint=False)]
    rays += [(b - u * e * i / n_side, -v) for i in range(n_side)]
    rays += [(a, -v * math.cos(t) - u * math.sin(t)) for t in np.linspace(0, math.pi, n_arc, endpoint=False)]
    cap = 46 * scale
    got = []
    for o, w in rays:
        q = p.intersection(LineString([o + w * 2, o + w * 260]))
        s = sorted((float((np.asarray(g.coords)[0] - o) @ w), float((np.asarray(g.coords)[-1] - o) @ w)) for g in getattr(q, 'geoms', [q]) if g.geom_type == 'LineString' and not g.is_empty)
        m = []
        for r0, r1 in s:
            if m and r0 - m[-1][1] < 4 * scale:
                m[-1][1] = r1
            else:
                m.append([r0, r1])
        m = [r for r in m if r[1] - r[0] > 5 * scale]
        got.append((o + w * m[0][0], o + w * min(m[0][1], m[0][0] + cap)) if m else None)
    n = len(got)
    if all(got):
        return [(True, got)]
    start = next(i for i in range(n) if not got[i])
    runs, cur = [], []
    for i in range(1, n + 1):
        g = got[(start + i) % n]
        # 相鄰斷面的內緣差太多時視為不同座看台
        if g and cur and abs(np.hypot(*(g[0] - cur[-1][0]))) > 26 * scale + 5:
            runs.append(cur)
            cur = []
        if g:
            cur.append(g)
        elif cur:
            runs.append(cur)
            cur = []
    return [(False, r) for r in runs if len(r) >= 3]


# ---- 讀取 ----
zones = list(read_zones(OUT))
shape = [biggest(Polygon(z['rings'][0]).buffer(0)) for z in zones]
t = pq.read_table(BLD, columns=['class', 'geometry', 'names', 'num_floors'])
cls = np.array([c or '' for c in t.column('class').to_pylist()])
name = [(n or {}).get('primary') or '' for n in t.column('names').to_pylist()]
raw = shapely.from_wkb(t.column('geometry').to_numpy(zero_copy_only=False))
lonlat = shapely.get_coordinates(shapely.centroid(raw))
want = np.isin(cls, ('stadium', 'grandstand')) & np.array([not RE_SKIP.search(n) for n in name])
marks = STRtree([Point(m['x'], m['z']) for m in L['landmarks']])
taken = [g for q in ('power_sites_v02.bin', 'power_plants_v01.bin') for g in site_shapes(os.path.join(OUT, q))] + list(station_rings(OUT)) + list(tiled_shapes(OUT, 'facilities/v01')) + list(tiled_shapes(OUT, 'temples/v01'))
taken = [g for g in taken if not g.is_empty]
taken_tree = STRtree(taken)
roads_raw = []
for q in ROADS:
    r = pq.read_table(q, columns=['class', 'geometry'])
    c = np.array([v or '' for v in r.column('class').to_pylist()])
    ok = np.nonzero(np.isin(c, list(ROAD_CLASS)))[0]
    g = shapely.from_wkb(r.column('geometry').to_numpy(zero_copy_only=False)[ok])
    roads_raw.append((np.array([ROAD_CLASS[v] for v in c[ok]]), g, shapely.bounds(g)))
print('用地', len(zones), '場館', int(want.sum()), '道路', [len(r[0]) for r in roads_raw], flush=True)

built = []          # 本批放置的場館與有頂球場範圍
islands = [proj(np.array([[b[0], b[3]], [b[2], b[1]]])) for fid, _, proj, b in frames(L) if fid != 'main']
for fid, scale, proj, bounds in frames(L):
    b0, b1 = proj(np.array([[bounds[0], bounds[3]], [bounds[2], bounds[1]]]))
    # 離島重新安排過位置，落在本島的座標範圍內：本島略過，留給各離島處理
    here = [i for i, z in enumerate(zones) if b0[0] < z['x'] < b1[0] and b0[1] < z['z'] < b1[1] and shape[i] is not None and (fid != 'main' or not any(p[0] < z['x'] < q[0] and p[1] < z['z'] < q[1] for p, q in islands))]
    widths, lanes = [], []
    for w, rg, b in roads_raw:
        k = (b[:, 2] > bounds[0]) & (b[:, 0] < bounds[2]) & (b[:, 3] > bounds[1]) & (b[:, 1] < bounds[3])
        widths.append(w[k])
        lanes.append(shapely.transform(rg[k], proj))
    if scale < 1:
        rails = list(railways(OUT))
        widths.append(np.array([w for w, _ in rails]))
        lanes.append(np.array([v for _, v in rails]))
    widths, lanes = np.concatenate(widths), np.concatenate(lanes)
    lane_tree = STRtree(lanes)

    def blocked(p, gap=0.6, own=()):
        """與既有設施、道路或本批場館重疊"""
        if any(taken[j].distance(p) < gap for j in taken_tree.query(p, predicate='dwithin', distance=gap)):
            return True
        if any(lanes[j].distance(p) < widths[j] / 2 + gap for j in lane_tree.query(p, predicate='dwithin', distance=7)):
            return True
        return any(q.distance(p) < gap for q in built if q not in own)

    # ---- 1. 場館 ----
    sel = np.nonzero(want & (lonlat[:, 0] > bounds[0]) & (lonlat[:, 0] < bounds[2]) & (lonlat[:, 1] > bounds[1]) & (lonlat[:, 1] < bounds[3]))[0]
    g = [biggest(q) for q in shapely.make_valid(shapely.transform(raw[sel], proj))]
    fields = [i for i in here if zones[i]['k'] in (BASEBALL, TRACK, FIELD, TENNIS, COURT)]
    field_tree = STRtree([shape[i] for i in fields])
    seats = {}      # 球場 → 看台的最大深度
    for i, p in sorted(zip(sel, g), key=lambda q: -(q[1].area if q[1] else 0)):
        if p is None or p.area < 220 * scale ** 2 * 2 or len(marks.query(p, predicate='dwithin', distance=40)):
            continue
        hits = [j for j in taken_tree.query(p, predicate='intersects') if taken[j].intersection(p).area > 0.3 * p.area]
        if hits or any(q.intersection(p).area > 0.3 * p.area for q in built):
            continue
        full = Polygon(p.exterior)
        near = [fields[j] for j in field_tree.query(p, predicate='dwithin', distance=16 * scale)]
        # 所屬球場：被包圍的優先，其次為最近、面積最大者
        inside = [j for j in near if shape[j].intersection(full.convex_hull).area > 0.7 * shape[j].area and zones[j]['k'] != COURT]
        near = inside or [j for j in near if zones[j]['k'] != COURT]
        hole = max((Polygon(r) for r in p.interiors), key=lambda q: q.area, default=None)
        seed = rng_of(*np.asarray(p.centroid.coords[0]), 1)
        solid = p.area / p.convex_hull.area
        done = False
        # 沒有對應的球場、或斷面取不出來時，以輪廓中央的挖空處當成球場
        tries = [(zones[max(near, key=lambda j: shape[j].area)], max(near, key=lambda j: shape[j].area))] if near else []
        if hole is not None and hole.area > 0.3 * full.area:
            ev = np.asarray(shapely.oriented_envelope(hole).exterior.coords)[:4]
            e0, e1 = sorted((ev[1] - ev[0], ev[2] - ev[1]), key=lambda e: -np.hypot(*e))
            m = ev.mean(0)
            tries.append(({'k': FIELD, 'x': m[0], 'z': m[1], 'a': math.atan2(e0[1], e0[0]), 'w': np.hypot(*e0), 'd': np.hypot(*e1)}, -1))
        for z, zi in tries:
            f = shape[zi] if zi >= 0 else hole
            q = biggest(p.difference(f.buffer(0.4)))
            if done or q is None or f.intersection(p).area > 0.95 * p.area or (solid > 0.9 and f.intersection(p).area < 0.05 * p.area and p.area > 2600 * scale ** 2 and hole is None):
                continue
            for closed, run in sections(q, z, scale):
                c = np.array(run).reshape(-1, 4)
                depth = np.hypot(c[:, 2] - c[:, 0], c[:, 3] - c[:, 1])
                deep = float(np.percentile(depth, 80))
                if len(c) < 3 or deep < 5 * scale:
                    continue
                # 主看台有屋頂：棒球場在本壘後方，其餘為較深的一側
                o, u, v = axes(z)
                mid = c[:, :2] - o
                if z['k'] == BASEBALL:
                    roof = (np.arctan2(np.abs(mid @ v), -(mid @ u) + 0.2 * z['w']) < 1.1) & (depth > 0.55 * deep)
                else:
                    side = 1 if depth[(mid @ v) > 0].sum() >= depth[(mid @ v) <= 0].sum() else -1
                    roof = ((mid @ v) * side > 0.30 * z['d']) & (depth > 0.6 * deep)
                if deep < 9 * scale and seed < 0.45:
                    roof[:] = False
                ring = np.vstack((c[:, :2], c[::-1, 2:])) if not closed else np.vstack((c[:, :2], c[:1, :2], c[:1, 2:], c[::-1, 2:]))
                built.append(Polygon(ring).buffer(0))
                lit = LIT if z['k'] in (TRACK, BASEBALL, FIELD) and rng_of(z['x'], z['z'], 10) < 0.55 else 0
                lines_out.append((STAND, c, 1.6 + 0.34 * min(deep / scale, 42), int(closed) | lit, seed, roof))
                seats[zi] = max(seats.get(zi, 0), deep / scale)
                done = True
        if done or solid < 0.62 or (hole is not None and hole.area > 0.3 * full.area):
            if not done:
                print('場館略過：', name[i], cls[i], [round(v) for v in p.centroid.coords[0]], round(p.area), f'{solid:.2f}')
            continue
        # 室內場館
        ev = np.asarray(shapely.oriented_envelope(full).exterior.coords)[:4]
        e0, e1 = ev[1] - ev[0], ev[2] - ev[1]
        w, d = np.hypot(*e0), np.hypot(*e1)
        if w < d:
            w, d, e0 = d, w, e1
        real = math.sqrt(full.area) / scale
        c = ev.mean(0)
        if cls[i] == 'grandstand' and d < 16 * scale:
            continue
        if full.area / (w * d) > 0.86 or full.area < 900 * scale ** 2:
            h = (9 + min(12.0, real / 9)) * (0.62 + 0.38 * scale)
            add_item(VAULT, *c, w * 0.99, d * 0.99, h, math.atan2(e0[1], e0[0]), seed=seed)
            built.append(rect_at(*c, w, d, math.atan2(e0[1], e0[0])))
        else:
            q = round_outline(full)
            r = np.asarray(q.exterior.coords)[:-1]
            h = (10 + min(20.0, real / 7)) * (0.62 + 0.38 * scale)
            lines_out.append((SHELL, dense(np.vstack((r, r[:1])), 6.0)[:-1], h, 0, seed))
            built.append(q)
    n_big = len(built)
    print(fid, '場館', n_big, flush=True)

    # ---- 2. 球場器材 ----
    all_tree = STRtree([shape[i] for i in here])
    camp = [i for i in here if zones[i]['k'] == CAMPUS]
    camp_tree = STRtree([shape[i] for i in camp])
    loose = STRtree(shapely.transform(raw, proj)) if fid else None
    track_tree = STRtree([shape[i] for i in here if zones[i]['k'] == TRACK])
    inner = {i for i in here if zones[i]['k'] in (COURT, FIELD, BASEBALL) and zones[i]['w'] > 30 and len(track_tree.query(Point(zones[i]['x'], zones[i]['z']), predicate='within'))}
    busy = STRtree([Point(zones[i]['x'], zones[i]['z']) for i in inner] or [Point(1e7, 1e7)])

    def mast(c, h, aim, flags, step):
        """照明燈塔：由起點往外移到看台、建物與道路之外；step 為外移方向"""
        for m in range(24):
            q = Point(c + step * m * 1.5)
            if not blocked(q.buffer(0.8), 0.2):
                e = np.asarray(aim) - np.asarray(q.coords[0])
                add_item(MAST, q.x, q.y, h * 0.22, 1.0, h, math.atan2(e[1], e[0]), flags)
                return

    drawn = lambda p, f=0.25: sum(taken[j].intersection(p).area for j in taken_tree.query(p, predicate='intersects')) > f * p.area or sum(q.intersection(p).area for q in built[:n_big] if q.intersects(p)) > f * p.area
    seen = set()        # 圖資中同一處偶有兩筆相同的範圍，只做一次
    for i in here:
        z, p = zones[i], shape[i]
        spot = (z['k'], round(z['x']), round(z['z']))
        if spot in seen:
            continue
        seen.add(spot)
        k = FIELD if z['k'] == COURT and i in inner else z['k']
        if k not in (GREEN, RANGE, FIELD, BASEBALL, TRACK, COURT, TENNIS, PLAY) or drawn(p):
            continue
        o, u, v = axes(z)
        a, w, d = z['a'], z['w'], z['d']
        r = [rng_of(*o, j) for j in range(10, 18)]
        inside = len(camp_tree.query(Point(o), predicate='within')) > 0
        big = seats.get(i, 0)
        flags = 0
        if k == GREEN:
            add_item(FLAG, o[0], o[1], w, d, 2.2, a, 0, True)
        elif k == PLAY:
            # 範圍很大的親子公園只在中央放一組
            add_item(K_PLAY, o[0], o[1], min(w, 30), min(d, 18), 3.2, a, 0, True, z['seed'])
        elif k == TRACK:
            if big > 14:
                flags = LIGHTS | (LIT if r[0] < 0.55 else 0)
            add_item(K_TRACK, o[0], o[1], w, d, 0, a, flags | (NO_GOAL if len(busy.query(p, predicate='contains')) else 0), True, z['seed'])
            for s, e in ((-1, -1), (1, -1), (1, 1), (-1, 1)) if flags else ():
                mast(o + u * s * w * 0.39 + v * e * (d / 2 + 5), float(np.clip(d * 0.52, 16, 32)), o, flags, v * e)
            if d < 15 or big > 9:
                continue
            # 司令台與跑道旁的階梯看台：場邊有空地才放
            for m, (kind, share, deep) in enumerate(((PODIUM, 0.17, 4.2), (STEPS, 0.46, 3.0))):
                if kind == STEPS and r[1] > 0.45 or kind == PODIUM and not inside and r[1] > 0.5:
                    continue
                long = float(np.clip(w * share, 6.5, 14 if kind == PODIUM else 48))
                for side, off in ((1, 0), (-1, 0), (1, 0.24), (-1, 0.24), (1, -0.24), (-1, -0.24)):
                    side = side if (r[2] < 0.5) == (m == 0) else -side
                    c = o + v * side * (d / 2 + deep / 2 + 1.0) + u * off * w
                    q = rect_at(*c, long, deep, a)
                    if blocked(q, 0.8) or any(zones[here[j]]['k'] in (COURT, TENNIS, BASEBALL, TRACK) and here[j] != i for j in all_tree.query(q, predicate='intersects')):
                        continue
                    # +b 方向朝外（背對跑道）
                    add_item(kind, *c, long, deep, 5.2 if kind == PODIUM else 2.6, a if side > 0 else a + math.pi)
                    built.append(q)
                    break
        elif k == FIELD:
            if w / max(d, 1) < 2.1 and w >= 24:
                if i not in inner and (r[3] < 0.22 or big > 9):
                    flags = LIGHTS | (LIT if r[0] < 0.55 else 0)
                add_item(K_SOCCER, o[0], o[1], w, d, 0, a, flags, True, z['seed'])
                if flags:
                    for s in ((-0.4, 0, 0.4) if w > 44 else (-0.3, 0.3)):
                        for e in (-1, 1):
                            mast(o + u * s * w + v * e * (d / 2 + 2), float(np.clip(d * 0.4, 9, 18)), o + u * s * w, flags, v * e)
        elif k in (COURT, TENNIS):
            flags = LIGHTS | (LIT if r[0] < 0.6 else 0) if r[3] < (0.5 if k == TENNIS else 0.34) else 0
            e = np.asarray(shapely.oriented_envelope(p).exterior.coords)
            full = p.area / max(1.0, abs(Polygon(e).area)) > 0.86
            # 有頂球場：圖資有屋頂的，以及一部分校內球場（光電球場）
            cover = [j for j in loose.query(p, predicate='intersects') if raw[j] is not None and shapely.make_valid(shapely.transform(raw[j], proj)).intersection(p).area > 0.5 * p.area]
            if cover:
                q = biggest(shapely.make_valid(shapely.transform(raw[cover[0]], proj)))
                e = np.asarray(shapely.oriented_envelope(q).exterior.coords)[:4]
                e0, e1 = e[1] - e[0], e[2] - e[1]
                rw, rd = np.hypot(*e0), np.hypot(*e1)
                if rw < rd:
                    rw, rd, e0 = rd, rw, e1
                roof = (*e.mean(0), rw, rd, math.atan2(e0[1], e0[0]))
            else:
                roof = (*o, w + 1.6, d + 1.6, a) if inside and full and r[4] < 0.17 and w >= 12 and d >= 6.5 else None
            if roof and not blocked(rect_at(*roof), 0.3):
                add_item(ROOFED, *roof[:4], min(9.5, 6.2 + roof[3] * 0.07), roof[4], LIGHTS | (LIT if r[0] < 0.6 else 0), False, r[5])
                built.append(rect_at(*roof))
                flags = 0
            kind = K_TENNIS if k == TENNIS else K_HOOPS
            if full:
                add_item(kind, o[0], o[1], w, d, 0, a, flags, True, z['seed'])
            else:
                # 範圍不是矩形：逐面球場判斷，只留在範圍內的（排列方式與 fieldLayout.ts 的 courtCells 相同）
                one, long = (9, 18) if k == TENNIS else (9.4, 16)
                turn = d <= long * 0.72
                nx, ny = max(1, int((d if turn else w) / one + 0.45)), max(1, int((w if turn else d) / long + 0.45))
                cw, cd = (w / ny, d / nx) if turn else (w / nx, d / ny)
                for m, n in np.ndindex(round(w / cw), round(d / cd)):
                    c = o + u * ((m + 0.5) * cw - w / 2) + v * ((n + 0.5) * cd - d / 2)
                    q = rect_at(*c, cw * 0.8, cd * 0.8, a)
                    if q.intersection(p).area > 0.93 * q.area:
                        add_item(kind, *c, cw, cd, 0, a, flags if (m + n) % 2 == 0 else flags & LIT, True, z['seed'])
            if not roof and (k == TENNIS or not inside and r[6] < 0.5 or r[6] < 0.12):
                q = p.simplify(0.4).buffer(0.5, join_style='mitre')
                for s in pieces(q.exterior.difference(shapely.union_all([taken[j].buffer(0.3) for j in taken_tree.query(q, predicate='intersects')]))):
                    if s.length > 4:
                        add_line(FENCE, s, 3.0 if k == TENNIS else 3.4, r[7])
        elif k == BASEBALL:
            real = w / scale
            flags = LIGHTS | (LIT if r[0] < 0.55 else 0) if big > 9 or real > 84 and r[3] < 0.25 else 0
            e = min(1.0, real / 100) * (0.45 + 0.55 * scale)
            turn = lambda t, rad: o + rad * (u * math.cos(t) + v * math.sin(t))
            near = [q for q in built[:n_big] if q.distance(p) < 20]

            def room(t, rad, gap=0.5):
                """由本壘朝某方向到看台前緣的距離，不超過 rad"""
                hit = [Point(o).distance(q.intersection(s)) for s in [LineString([turn(t, 1.0), turn(t, rad + gap)])] for q in near if q.intersects(s)]
                return max(1.5, min([rad] + [m - gap for m in hit]))

            # d 記界外標桿到本壘的距離：邊線到場地邊界或看台為止
            foul = min(room(s * math.pi / 4, max((np.hypot(*(m - o)) for m in shapely.get_coordinates(p.exterior.intersection(LineString([turn(s * math.pi / 4, 3), turn(s * math.pi / 4, w * 1.3)])))), default=w)) for s in (1, -1))
            add_item(K_BASEBALL, o[0], o[1], w, min(foul, w), 0, a, flags, True, z['seed'])
            for deg in (24, 62, 118) if flags else ():
                for s in (1, -1):
                    t = math.radians(deg) * s
                    mast(turn(t, w * (1.04 if deg < 40 else 0.68 if deg < 90 else 0.34)), float(np.clip(w * 0.42, 14, 34)), o + u * w * 0.4, flags, u * math.cos(t) + v * math.sin(t))
            # 本壘後方護網：弧段接兩側直線
            arc = [turn(t, room(t, 15 * e)) for t in np.linspace(math.radians(128), math.radians(232), 7)]
            net = LineString([turn(math.radians(66), 26 * e)] + arc + [turn(math.radians(-66), 26 * e)])
            solid = shapely.union_all([q.buffer(0.4) for q in built[:n_big] if q.distance(net) < 1] + [taken[j].buffer(0.4) for j in taken_tree.query(net, predicate='dwithin', distance=1)])
            for s in pieces(net.difference(solid)):
                if s.length > 3:
                    add_line(BACKSTOP, s, (5.0 + 5.0 * min(1.0, real / 110)) * (0.7 + 0.3 * scale), r[7], 14)
            # 外野牆：沿範圍邊界
            if real > 56:
                c = []
                for t in np.radians(np.linspace(-47, 47, 20)):
                    q = p.exterior.intersection(LineString([o + 3 * (u * math.cos(t) + v * math.sin(t)), turn(t, w * 1.3)]))
                    far = max((np.hypot(*(m - o)) for m in shapely.get_coordinates(q)), default=w)
                    c.append(turn(t, min(far, w) - 0.4))
                far = np.array([np.hypot(*(m - o)) for m in c])
                if far.min() > 0.55 * w:
                    for s in pieces(LineString(c).difference(shapely.union_all([q.buffer(0.3) for q in built[:n_big] if q.intersects(p)]))):
                        if s.length > 5:
                            add_line(OUTFIELD, s, 2.0 if real < 90 else 2.6, z['seed'], 14)
                if big > 9 or real > 90 and r[4] < 0.5:
                    c = turn(math.radians(8 if r[5] < 0.5 else -8), w + 4.0 * (0.5 + scale / 2))
                    sw = 15.0 * (0.6 + 0.4 * scale)
                    if not blocked(rect_at(*c, sw, 1.6, a + math.pi / 2), 0.3):
                        # +b 方向朝外（背對本壘）
                        add_item(SCORE, *c, sw, 1.4, 9.5, a - math.pi / 2, LIT if flags & LIT else 0)
        elif k == RANGE:
            # 練習場：打擊區在短邊，其餘三邊為高網
            ends = []
            for s in (1, -1):
                c = o + u * s * (w / 2 + 2.2)
                q = rect_at(*c, min(d, 60.0), 5.0, a - math.pi / 2 * s)
                lane = lane_tree.nearest(Point(c))
                ends.append((lanes[lane].distance(Point(c)) + (200 if blocked(q, 0.2) else 0), s, c, q))
            _, s, c, q = min(ends, key=lambda e: e[0])
            if w < 30 or d < 12:
                continue
            if not blocked(q, 0.0):
                add_item(TEE, *c, min(d, 60.0), 5.0, 7.4, a - math.pi / 2 * s, LIT if r[0] < 0.7 else 0)
                built.append(q)
            net = p.simplify(0.6).exterior.difference(rect_at(*(o + u * s * w / 2), d * 1.4, w * 0.24, a + math.pi / 2))
            for m in pieces(net):
                if m.length > 8:
                    add_line(HIGHNET, m, 15 + 6 * scale + 5 * r[1], r[7], 12)
    print(fid, '器材', len(items), flush=True)

    # ---- 3. 校園圍牆與校門 ----
    hedges = []
    for i in camp:
        z, p = zones[i], shape[i]
        if p.area < 260 * scale ** 2 * 4:
            continue
        r = [rng_of(z['x'], z['z'], j) for j in range(20, 24)]
        js = lane_tree.query(p, predicate='dwithin', distance=7)
        core = p.buffer(-5)
        edge = [j for j in js if lanes[j].intersection(core).length < 0.2 * max(1.0, lanes[j].intersection(p.buffer(7)).length)]
        cross = [j for j in js if j not in set(edge)]
        q = p.buffer(-0.4).difference(shapely.union_all([lanes[j].buffer(widths[j] / 2 + 1.4, cap_style='flat') for j in edge]))
        q = biggest(q.buffer(-0.6).buffer(0.6))
        if q is None or q.area < 0.3 * p.area:
            continue
        ring = q.simplify(0.5).exterior
        cut = [lanes[j].buffer(widths[j] / 2 + 1.0, cap_style='flat') for j in cross] + [taken[j].buffer(0.3) for j in taken_tree.query(ring, predicate='dwithin', distance=0.4)] + [m.buffer(0.3) for m in built if m.distance(ring) < 0.4]
        walls = pieces(ring.difference(shapely.union_all(cut)))
        # 校門：臨路、靠近該側中央
        best = None
        for s in walls:
            if s.length < 14:
                continue
            for t in np.arange(6, s.length - 6, 5.0):
                c = s.interpolate(t)
                dist, wide = min(((lanes[j].distance(c) - widths[j] / 2, widths[j]) for j in js), default=(99, 0))
                turn = np.asarray(s.interpolate(t + 5).coords[0]) - np.asarray(s.interpolate(t - 5).coords[0])
                score = min(wide, 8) / 8 - max(0, dist - 1.5) / 8 - 0.5 * abs(t / s.length - 0.5) + 0.8 * (np.hypot(*turn) / 10 - 1) * 4 + 0.15 * rng_of(c.x, c.y, 3)
                if dist < 12 and (best is None or score > best[0]):
                    best = (score, np.asarray(c.coords[0]), turn / np.hypot(*turn))
        if best:
            _, c, e = best
            n = np.array([-e[1], e[0]])
            if q.contains(Point(c + n * 1.5)):
                e, n = -e, -n
            wide = 7.0 if p.area > 2500 else 5.0
            walls = [m for s in walls for m in pieces(s.difference(rect_at(*c, wide + 0.4, 6, math.atan2(e[1], e[0]))))]
            add_item(GATE, *c, wide, 1.0, 4.2, math.atan2(e[1], e[0]), 0, False, z['seed'])
        # 相鄰校地只留一道牆
        other = [m for m in hedges if m.distance(ring) < 1.6]
        if other:
            walls = [m for s in walls for m in pieces(s.difference(shapely.union_all([m.buffer(1.6) for m in other])))]
        for s in walls:
            if s.length > 5:
                add_line(WALL, s, 1.9 if r[0] < 0.75 else 1.4, r[1])
                hedges.append(s)
    print(fid, '圍牆', len(lines_out), flush=True)

# ---- 地面高度 ----
pts, at = [], []
for k, x, z, w, d, h, a, *_ in items:
    c, s = math.cos(a), math.sin(a)
    # 棒壘球場的原點為本壘，取樣點在內野與外野
    uv = [(0.45, 0), (0, 0), (0.9, 0), (0.4, -0.35), (0.4, 0.35)] if k == K_BASEBALL else [(0, 0), (-0.42, 0), (0.42, 0), (0, -0.42), (0, 0.42)]
    pts += [(x + p * w * c - q * d * s, z + p * w * s + q * d * c) for p, q in uv]
n_item = len(pts)
for q in lines_out:
    c = q[1][:, :2] if q[0] != STAND else np.vstack((q[1][:, :2], q[1][:, 2:]))
    at.append((len(pts), len(c)))
    pts += list(c)
hh, bad, cover, ceil = sample(np.array(pts))
count, tiles = dict.fromkeys(NAMES, 0), {}
u8 = lambda v: min(255, int(v * 256))
turn16 = lambda a: round((a % (2 * math.pi)) / (2 * math.pi) * 65536) % 65536
tile = lambda x, z: tiles.setdefault((math.floor(x / TILE_M), math.floor(z / TILE_M)), ([], []))
lost = 0
for n, (k, x, z, w, d, h, a, flags, seed, tilt) in enumerate(items):
    g, no, cv = hh[n * 5:n * 5 + 5], bad[n * 5:n * 5 + 5], cover[n * 5:n * 5 + 5]
    if no.any() or g.min() < 0.4 or (cv == PORT).any() or g.max() - g.min() > (14 if tilt else 5):
        lost += 1
        continue
    if tilt:
        # 沿 u、v 的坡度（0.0001 為單位）；y 為原點的高度
        lu, lv = (0.9 * w, 0.7 * d) if k == K_BASEBALL else (0.84 * w, 0.84 * d)
        su, sv = (g[2] - g[1]) / lu, (g[4] - g[3]) / lv
        y, e0, e1 = g[1] if k == K_BASEBALL else g.mean(), round(np.clip(su, -1, 1) * 10000), round(np.clip(sv, -1, 1) * 10000)
    else:
        y, e0, e1 = g.max(), round(h * 20), round((g.max() - g.min()) * 20)
    tile(x, z)[0].append(struct.pack('<fffBBHHHhhHH', x, z, y, k, u8(seed), turn16(a), round(w * 20), round(d * 20), e0, e1, flags, int(tilt)))
    count[k] += 1
length = dict.fromkeys(range(5), 0.0)
for (k, c, h, flags, seed, *rest), (o, n) in zip(lines_out, at):
    g, no, cv = hh[o:o + n], bad[o:o + n], cover[o:o + n]
    if k == LINE:
        # 逐點貼地；不可建置處斷開
        ok = ~no & (g > 0.4) & (cv != PORT)
        runs, cur = [], []
        for m in range(n + 1):
            steep = m < n and cur and abs(g[m] - g[cur[-1]]) > 0.5 * np.hypot(*(c[m] - c[cur[-1]])) + 0.3
            if m == n or not ok[m] or steep:
                if len(cur) > 1:
                    runs.append(cur)
                cur = []
            if m < n and ok[m]:
                cur.append(m)
        for cur in runs:
            q, y = c[cur], g[cur]
            m = (q.min(0) + q.max(0)) / 2
            y0 = float(y.min())
            body = np.column_stack(((q - m) * 20, (y - y0) * 20)).round().astype('<i2')
            tile(*m)[1].append(struct.pack('<fffBBHHHHH', *m, y0, k, u8(seed), len(cur), round(h * 20), 0, flags, 3) + body.tobytes())
            count[k] += 1
            length[flags] += np.hypot(*np.diff(q, axis=0).T).sum()
        continue
    low = g.max() - g.min()
    if no.mean() > 0.2 or g.min() < 0.4 or low > 9:
        print('場館剔除：', NAMES[k], [round(v) for v in c[0][:2]], f'高差 {low:.1f}', no.mean().round(2))
        continue
    if k == STAND:
        inner = g[:n // 2]
        y0 = float(np.median(inner))
        m = (c[:, :2].mean(0) + c[:, 2:].mean(0)) / 2
        body = np.column_stack(((c - np.tile(m, 2)) * 20, rest[0])).round().astype('<i2')
    else:
        y0, m = float(g.max()), np.asarray(Polygon(c).centroid.coords[0])
        body = ((c - m) * 20).round().astype('<i2')
    tile(*m)[1].append(struct.pack('<fffBBHHHHH', *m, y0, k, u8(seed), len(body), round(h * 20), round(max(0.0, y0 - g.min()) * 20), flags, body.shape[1]) + body.tobytes())
    count[k] += 1

# ---- 分塊寫檔 ----
os.makedirs(DEST, exist_ok=True)
size = {}
for (ix, iz), (p, q) in sorted(tiles.items()):
    b = struct.pack('<4sIII', b'SP01', len(p), len(q), 0) + b''.join(p) + b''.join(v + b'\0' * (-len(v) % 4) for v in q)
    size[ix, iz] = len(b)
    open(os.path.join(DEST, f's_{ix}_{iz}.bin'), 'wb').write(b)
json.dump({'version': 'v01', 'tileM': TILE_M, 'tiles': [list(k) for k in sorted(tiles)]}, open(os.path.join(DEST, 'manifest.json'), 'w', encoding='utf-8'), separators=(',', ':'))
print('、'.join(f'{NAMES[k]} {n}' for k, n in count.items()), '剔除', lost)
print('長度（km）', {n: round(float(length[i]) / 1000, 1) for i, n in enumerate(('校園圍牆', '外野牆', '護網', '圍網', '高網'))})
print('分塊', len(size), f'{sum(size.values()) / 1024:.0f} KiB，最大 {max(size.values()) / 1024:.0f} KiB')
