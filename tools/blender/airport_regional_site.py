# 松山、花蓮、金門、高雄、澎湖五座機場場站（v07）：由 build_airport_kit.py 呼叫 build(globals(), C, 機場代碼)
# 資料：tools/blender/data/airport_layout_regional_osm.json（© OpenStreetMap contributors，ODbL 1.0，
#       由 tools/blender/data/make_airport_layout_regional.py 產生）；松山兩座航廈的分界與連通道、花蓮航廈輪廓
#       沿用 airport_layout_osm.json（Overpass API 查詢，同為 OSM）。點 = [cross, along] = Blender (x, y)。
#
# 節點（遊戲端 src/scene/airportSite.ts 依名稱取用；每座機場各自輸出成 airport_<代碼>.glb，不含貼圖）：
#   APT_Site_<代碼>（空物件，extras：stands、exits 同主機場；rect＝場站矩形 [cross0, along0, cross1, along1]）
#     Collider_APT_<代碼>_*    鋪面、航廈、其他建物、棚廠、塔台（遠近都顯示）
#     APT_<代碼>_Near_*        空橋、標線、地勤車、立面細部、車輛、燈具（依畫質只在近距離顯示）
#
# 資料可信度：平面輪廓、停機坪、滑行道、登機門位置、道路與停車場取自 OSM；空橋數、樓層數、建物高度依維基百科中文版
#   各機場條目（松山 8 座空橋、高雄國際航廈 4 層 12 座空橋且國內航廈無空橋、金門 6 座登機廊道 2 座空橋、
#   澎湖地上 3 層、高 18.45 m、3 座空橋）；花蓮空橋數、屋頂形式、立面材質與分割、塔台外形與高度、
#   地勤配置、停放位置為推估（需驗證）。停放客機為虛構塗裝。
import json, math, os
from types import SimpleNamespace
import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box as sbox
from shapely.ops import unary_union
from airport_common import BODY, occupied, retract

HERE = os.path.dirname(os.path.abspath(__file__))
LAYOUT = json.load(open(os.path.join(HERE, 'data', 'airport_layout_regional_osm.json'), encoding='utf-8'))
OLD = json.load(open(os.path.join(HERE, 'data', 'airport_layout_osm.json'), encoding='utf-8'))
# w＝跑道寬、side＝航廈在航向哪一側（+1＝右）、keep＝鋪面範圍（cross0, along0, cross1, along1）、seed＝亂數種子
SITES = {
    'songshan': dict(w=60, side=1, keep=(31.5, -1290, 640, 1290), seed=701),
    'hualien': dict(w=45, side=-1, keep=(-620, -1370, -24, 1370), seed=702),
    'kinmen': dict(w=45, side=-1, keep=(-620, -1500, -24, 1500), seed=703),
    'kaohsiung': dict(w=60, side=1, keep=(31.5, -1590, 1000, 1575), seed=704),
    'penghu': dict(w=45, side=1, keep=(24, -1512, 820, 1512), seed=705),   # OSM 跑道線含延伸段，鋪面只取遊戲跑道 3,000 m 範圍
}


def build(K, C, apt):
    k = SimpleNamespace(**K); S = SITES[apt]; D = LAYOUT[apt]; rng = np.random.default_rng(S['seed'])
    bpy, MB = k.bpy, k.MB
    GLASS, CONC, ROOF, STEEL, ACCENT, DARK, WARN, BRIDGE, APRON, PWHITE, PRED = k.GLASS, k.CONC, k.ROOF, k.STEEL, k.ACCENT, k.DARK, k.WARN, k.BRIDGE, k.APRON, k.PWHITE, k.PRED
    ASPH, RWHITE, TLIGHT, STONE, BRICK = C.ASPH, C.RWHITE, C.TLIGHT, C.STONE, C.BRICK
    line, clean = k.line, k.clean
    side = S['side']; air = (-side, 0)                                         # air＝空側方向（朝跑道）
    root = bpy.data.objects.new(f'APT_Site_{apt}', None); k.col.objects.link(root)
    root['version'] = 'v07'
    root['source'] = '© OpenStreetMap contributors（ODbL 1.0），經 Overture Maps 2026-12-16.0 取得'
    root['kit_note'] = '原點＝跑道中點；+X＝航向右側；+Y＝航向（glTF −Z）；遊戲端放在 Airport_<代碼> 群組 (0, 0, 0)'
    objs = {}
    def add(o, loc=(0, 0, 0), rot=0.0):
        o.location = loc; o.rotation_euler = (0, 0, rot); o.parent = root; o['version'] = 'v07'; objs[o.name] = o; return o

    T, N, FB, MK, GSE, LT, CARS, PAVE, OTH, HG = (MB() for _ in range(10))     # T 航廈、N 近景立面、FB 空橋、MK 標線、LT 燈具…
    B = D['buildings']; polys = [Polygon(b['poly']).buffer(0) for b in B]; done = set()
    named = lambda s: [i for i, b in enumerate(B) if b['name'] and s in b['name']]
    keep = sbox(*S['keep'])

    # ------------------------------------------------------------------ 鋪面：停機坪＋滑行道聯集、道肩
    taxi_lines = [q for t in D['taxiways'] for q in C_lines(LineString(t['line']).intersection(keep)) if q.length > 12]
    taxi = unary_union([q.buffer(11.5, cap_style='flat', quad_segs=3) for q in taxi_lines]).buffer(9, quad_segs=3).buffer(-9, quad_segs=3)
    pads = [Polygon(a['poly']).buffer(0).intersection(keep) for a in D['aprons']]
    apron = unary_union(pads)
    conc = unary_union([taxi, apron]).buffer(8, join_style='mitre').buffer(-8, join_style='mitre')   # 窄於 16 m 的空隙補為鋪面
    conc = conc.simplify(0.4).intersection(keep)
    bld_all = unary_union(polys)
    shoulder = conc.buffer(7.5, quad_segs=2).difference(conc).intersection(keep).simplify(0.6)
    C.tri_mesh(PAVE, conc, 0.10, APRON); C.tri_mesh(PAVE, shoulder, 0.06, ASPH)
    road = unary_union([LineString(r['line']).buffer(r['w'] / 2 + 0.6, cap_style='round', quad_segs=2) for r in D['roads'] if not r['bridge']])
    park = unary_union([Polygon(p).buffer(0) for p in D['parking']])

    # ------------------------------------------------------------------ 標線與滑行道
    for q in taxi_lines: line(MK, list(q.simplify(0.5).coords), 0.3, WARN, z=0.13)
    exits = []; px = side * 75
    for q in taxi_lines:
        g = q.intersection(LineString([(px, -1900), (px, 1900)]))
        for p in (g.geoms if hasattr(g, 'geoms') else [g]):
            if p.geom_type == 'Point' and all(abs(p.y - e) > 20 for e in exits): exits.append(round(p.y, 1))
    exits.sort()
    for e in exits:                                                            # 跑道等待位置標線（兩實線＋兩虛線，簡化）
        h = side * 90
        for dx in (0.0, 0.9): line(MK, [(h + side * dx, e - 12), (h + side * dx, e + 12)], 0.3, WARN, z=0.13)
        for dx in (1.8, 2.7):
            for t in np.arange(-11.5, 11, 1.8): line(MK, [(h - side * dx, e + t), (h - side * dx, e + t + 0.9)], 0.3, WARN, z=0.13)
    for a in D['parking']:                                                     # 停車格線
        P = Polygon(a).buffer(0).buffer(-2.5)
        if P.is_empty: continue
        x0, y0, x1, y1 = P.bounds
        for yy in np.arange(y0 + 4, y1 - 3, 16.0):
            for g in C_lines(LineString([(x0, yy), (x1, yy)]).intersection(P)):
                if g.length > 10: line(MK, list(g.coords), 0.15, PWHITE, z=0.09)

    # ------------------------------------------------------------------ 機位：標線、空橋、地勤車、停放客機
    stands, used, bad = [], [], []; nbr = 0; lane = unary_union(taxi_lines)
    def stand(nose, d, kind='N', R=None, stairs=False, gse=True):
        """nose＝機鼻、d＝機鼻方向單位向量；R＝空橋旋轉台位置（None＝遠端機位）"""
        nonlocal nbr
        b = BODY[kind]; vx, vy = -d[0], -d[1]; port = (-d[1], d[0]); at = lambda s, t: (nose[0] + vx * s + port[0] * t, nose[1] + vy * s + port[1] * t)
        h = b['span'] / 2 + 2.3                                            # 翼尖間距至少 4.6 m
        fp = Polygon([at(-4, -4), at(b['L'] * 0.33, -h), at(b['L'] * 0.72, -h), at(b['L'], -7), at(b['L'], 7), at(b['L'] * 0.72, h), at(b['L'] * 0.33, h), at(-4, 4)])
        hit = [i for i, u in enumerate(used) if fp.intersects(u)]
        ov, out = fp.intersection(bld_all).area, fp.difference(conc.buffer(8)).area
        if hit or ov > 0 or out > 40: bad.append(f'({nose[0]:.0f}, {nose[1]:.0f}) 重疊機位 {hit}、壓到建物 {ov:.0f} m²、超出鋪面 {out:.0f} m²')
        used.append(fp)
        ray = LineString([at(b['L'] * 0.6, 0), at(b['L'] + 110, 0)]).intersection(lane)
        lead = min(b['L'] + 40, nose_dist(nose, ray)) if not ray.is_empty else b['L'] + 12
        hs = b['span'] / 2 + 3.0
        line(MK, [at(-3, 0), at(lead, 0)], 0.3, WARN, z=0.13)
        for s in (0.0, 6.0): line(MK, [at(s, -3.5), at(s, 3.5)], 0.45, PWHITE, z=0.13)
        for s in (-hs, hs): line(MK, [at(-5, s), at(b['L'] + 4, s)], 0.2, PRED, z=0.13)
        line(MK, [at(-5, -hs), at(-5, hs)], 0.2, PRED, z=0.13)
        stands.append([round(nose[0], 1), round(nose[1], 1), round(math.degrees(math.atan2(d[0], d[1])), 1), kind])
        door = at(b['door'], b['r'] + 2.75); ad = math.atan2(-port[1], -port[0])  # ad＝由左舷指向機身
        here = occupied(len(stands) - 1)                                       # 空機位不放地勤車
        if R is not None:
            C.bridge_to(FB, R, retract(R, door, len(stands) - 1), (-port[0], -port[1])); nbr += 1
        elif stairs and here:
            C.gse_at(GSE, 'stairs', *at(b['door'], b['r'] + 5.6), ad)
        if gse and here:                                                                # 右舷：行李輸送帶車、拖車、加油或餐勤；機鼻前推機車
            ao = math.atan2(port[1], port[0]); ax = math.atan2(d[1], d[0]); m = len(stands) % 3
            C.gse_at(GSE, 'belt', *at(b['L'] * 0.70, -(b['r'] + 5.0)), ao)
            C.gse_at(GSE, 'cart', *at(b['L'] * 0.76, -(b['r'] + 8.5)), ax)
            if R is not None: C.gse_at(GSE, 'tug', *at(-4.2, 0), ax + math.pi)
            if m == 0: C.gse_at(GSE, 'fuel', *at(b['L'] * 0.40, -(b['r'] + 9.0)), ax)
            elif m == 1: C.gse_at(GSE, 'catering', *at(b['door'] + 1.5, -(b['r'] + 5.4)), ao)

    def stairs_down(x, y, d, z=4.6, w=2.4):
        """連通道端點下到停機坪的樓梯：d＝下行方向"""
        n = 12; L = z * 1.7
        for i in range(n): N.box((x + d[0] * L * (i + 0.5) / n, y + d[1] * L * (i + 0.5) / n, z * (1 - (i + 0.5) / n)), (L / n + 0.05, w, 0.12), STEEL, rotz=math.atan2(d[1], d[0]))
        for s in (-1, 1):
            p = (x - d[1] * s * w / 2, y + d[0] * s * w / 2)
            C.beam(N, (*p, z + 1.0), (p[0] + d[0] * L, p[1] + d[1] * L, 1.0), (0.07, 0.07), (0.07, 0.07), STEEL, side=(-d[1], d[0], 0))
            C.beam(N, (*p, z - 0.1), (p[0] + d[0] * L, p[1] + d[1] * L, -0.05), (0.12, 0.3), (0.12, 0.3), STEEL, side=(-d[1], d[0], 0))

    def tubes(base, w):
        """把窄於 w 的突出部分（登機連通道）自航廈輪廓分離：回傳（主體, [突出部分]）"""
        core = base.buffer(-w / 2, join_style='mitre').buffer(w / 2, join_style='mitre').intersection(base)
        return max(C.polys_of(core), key=lambda q: q.area).simplify(0.3), [q for q in C.polys_of(base.difference(core.buffer(0.05))) if q.area > 30]

    def vault(m, x0, x1, y0, y1, z, rise, axis='y', segs=12, mat=RWHITE, eave=1.6, ends=True, thick=0.5):
        """筒拱屋頂與兩端玻璃山牆；axis＝拱軸方向"""
        lo, hi = (x0, x1) if axis == 'y' else (y0, y1); a, b = (y0, y1) if axis == 'y' else (x0, x1)
        k.arch_shell(m, lo - eave, hi + eave, a - eave, b + eave, z, rise, segs, mat, thick=thick, axis=axis, under=STEEL)
        if not ends: return
        f = lambda u: z - thick + rise * math.sin(math.pi * (u - lo + eave) / (hi - lo + 2 * eave))
        for v, up in ((a, False), (b, True)):
            pts = [(lo + (hi - lo) * i / segs, f(lo + (hi - lo) * i / segs)) for i in range(segs + 1)]
            q = [(hi, z - 1.0), *pts[::-1], (lo, z - 1.0)]
            q3 = [(u, v, h) if axis == 'y' else (v, u, h) for u, h in q]
            m.quad(q3 if up != (axis == 'x') else q3[::-1], GLASS)

    fore, walk = [], []
    def drop(x0, x1, y0, y1, z):
        """航廈前車道：雨遮、車道鋪面、與建物之間的人行鋪面，兩端接到最近的道路"""
        C.canopy(T, N, x0, x1, y0, y1, z); out = side * 5.0
        lane = sbox(min(x0, x1 + out), y0 - 12, max(x1, x0 + out), y1 + 12) if side > 0 else sbox(x0 + out, y0 - 12, x1, y1 + 12)
        fore.append(lane.buffer(-1.0).buffer(1.0, quad_segs=2)); walk.append(sbox(min(x0, x0 - side * 26), y0, max(x1, x1 - side * 26), y1).difference(lane))
        cx = (x0 + x1) / 2 + out / 2
        for ye in (y0 - 10, y1 + 10):
            q = road.boundary.interpolate(road.boundary.project(Point(cx, ye))); g = LineString([(cx, ye), (q.x, q.y)])
            if 1 < g.length < 170 and not g.crosses(bld_all): fore.append(g.buffer(3.6, quad_segs=2))

    G = SimpleNamespace(**{n: v for n, v in locals().items() if n not in ('K',)})
    info = TERMINALS[apt](G) or {}
    if bad: print(f'BAD {apt}', *bad, sep='\n  ')
    if bad and not os.environ.get('APT_ALLOW_BAD'): raise RuntimeError(f'{apt} 有 {len(bad)} 個機位配置不合（設定環境變數 APT_ALLOW_BAD=1 可先輸出檢視）')

    # ------------------------------------------------------------------ 其他建物：依 OSM 輪廓與用途
    for i, b in enumerate(B):
        nm, cls, g = b['name'] or '', b['class'] or '', polys[i].simplify(0.6)
        if i in done or cls == 'terrace' or g.area < 110: continue
        if cls == 'hangar' or '棚廠' in nm or '勤務總隊' in nm: k.fitted_hangar(HG, clean(list(g.exterior.coords)), -side); continue
        if '貨運' in nm or '華儲' in nm or '航空貨運站' in nm: z = C.facade(OTH, N, g, 0, [(7.2, 'dock'), (4.2, 'window')])
        elif cls == 'parking': z = C.facade(OTH, N, g, 0, [(3.2, 'open')] * (1 if g.area < 1000 else 4))
        elif cls == 'fire_station' or '消防' in nm: z = C.facade(OTH, N, g, 0, [(6.2, 'dock'), (3.4, 'window')] if cls != 'roof' else [(6.0, 'solid')])
        elif cls == 'roof': z = 5.0; C.extrude(OTH, g, 4.6, 5.0, RWHITE, bottom=RWHITE); [N.cyl((p[0], p[1], 2.3), 0.2, 0.2, 4.6, 6, STEEL, cap=False) for p in list(g.buffer(-0.8).exterior.coords)[:-1]]
        else:
            n = b['floors'] or (4 if cls in ('government', 'dormitory', 'office') else 3 if g.area > 1200 else 2)
            z = C.facade(OTH, N, g, 0, [(3.9, 'window')] + [(3.5, 'window')] * (n - 1), solid=(CONC, STONE, CONC, BRIDGE)[i % 4], col=7.0 if g.area > 500 else 0)
        C.flat_roof(OTH, N, g, z, rng, parapet=0.9, m=ROOF if cls in ('hangar', 'roof') or '貨' in nm else CONC, equip=cls not in ('roof', 'parking'))

    # ------------------------------------------------------------------ 陸側道路與停車場
    solid = unary_union([bld_all, *info.get('solid', [])])
    land = unary_union([road, park, *fore]).difference(conc.buffer(4.0)).difference(solid.buffer(0.5)).simplify(0.4)
    if walk: C.tri_mesh(PAVE, unary_union(walk).difference(unary_union([solid, land, conc])), 0.08, CONC)
    C.tri_mesh(PAVE, land, 0.05, ASPH)
    for r in D['roads']:
        if r['bridge'] and LineString(r['line']).length > 60: C.elevated_road(OTH, LineString(r['line']), r['w'] + 2.0, h=info.get('deck', 6.0))
    slots = []
    for a in D['parking']:
        P = Polygon(a).buffer(0).buffer(-2.5).difference(bld_all.buffer(3))
        if P.is_empty: continue
        x0, y0, x1, y1 = P.bounds
        slots += [(float(xx), float(yy + s)) for yy in np.arange(y0 + 4, y1 - 3, 16.0) for s in (-2.8, 2.8) for xx in np.arange(x0 + 2, x1 - 1, 2.7) if P.contains(Point(xx, yy + s))]
    ncar = min(420, int(len(slots) * 0.62))
    for i in rng.permutation(len(slots))[:ncar]: C.car(CARS, rng, *slots[i], math.pi / 2 + (math.pi if rng.random() < 0.5 else 0))

    # ------------------------------------------------------------------ 照明桿、滑行道邊燈
    masts = 0; clear = unary_union(used).buffer(2) if used else Point(0, 0)
    for a, pad in zip(D['aprons'], pads):
        if a['name'] == 'helipad' or pad.is_empty: continue
        for q in C.polys_of(pad.buffer(-2.0)):
            for s in np.arange(30, q.exterior.length, 84.0):
                p = q.exterior.interpolate(float(s))
                if clear.contains(p) or taxi.buffer(6).contains(p) or bld_all.buffer(3).contains(p) or abs(p.x) < 200: continue
                k.flood_mast(LT, p.x, p.y, H=24.0); masts += 1
    nl = 0; clr = apron.buffer(4)
    for g in C_lines(taxi.buffer(1.6).boundary):
        for s in np.arange(10, g.length, 46.0):
            q = g.interpolate(float(s))
            if abs(q.x) < S['w'] / 2 + 10 or clr.contains(q) or not keep.contains(q): continue
            LT.cyl((q.x, q.y, 0.42), 0.28, 0.12, 0.6, 5, TLIGHT, cap=False); nl += 1

    for mb, nm in ((PAVE, 'Collider_APT_{}_Pavement'), (T, 'Collider_APT_{}_Terminals'), (OTH, 'Collider_APT_{}_Buildings'), (HG, 'Collider_APT_{}_Hangars'),
                   (FB, 'APT_{}_Near_JetBridges'), (MK, 'APT_{}_Near_Markings'), (GSE, 'APT_{}_Near_GSE'), (N, 'APT_{}_Near_Facade'), (CARS, 'APT_{}_Near_Cars'), (LT, 'APT_{}_Near_Lights')):
        if mb.bm.faces: add(mb.obj(nm.format(apt)))
    for o in objs.values():
        for p in o.data.polygons: p.use_smooth = False
    ext = unary_union([conc, bld_all, land]).bounds
    root['stands'] = json.dumps(stands, separators=(',', ':')); root['exits'] = json.dumps(exits, separators=(',', ':'))
    root['vacant'] = json.dumps([i for i in range(len(stands)) if not occupied(i)], separators=(',', ':'))
    root['rect'] = json.dumps([round(v) for v in ext], separators=(',', ':'))
    return root, objs, {'gates': nbr, 'stands': len(stands), 'cars': ncar, 'masts': masts, 'taxi_lights': nl, 'exits': exits, 'rect': [round(v) for v in ext]}


def C_lines(g):
    """取出（多重）線段"""
    if g.is_empty: return []
    return [q for q in (g.geoms if hasattr(g, 'geoms') else [g]) if q.geom_type in ('LineString', 'LinearRing')]


def nose_dist(nose, g):
    return Point(nose).distance(g)


# ---------------------------------------------------------------------------
# 各機場航廈（輪廓取自 OSM；屋頂形式、立面分割與材質為推估，需驗證）
# ---------------------------------------------------------------------------
def songshan(G):
    """第一航廈（1971 年完成現貌）：連續直向壁柱、出挑平屋簷；第二航廈：玻璃帷幕，屋頂為觀景台"""
    C, T, N = G.C, G.T, G.N; O = OLD['songshan']
    for s in ('第一航廈', '觀景台'): G.done.update(G.named(s))
    t1 = Polygon(O['T1_main']).buffer(0); t2 = Polygon(O['T2']).buffer(0); ob = Polygon(O['observation_deck']).buffer(0)
    z = C.facade(T, N, t1, 0, [(5.6, 'glass'), (5.0, 'window'), (4.8, 'window')], col=9.2)
    for q in C.polys_of(t1):                                                   # 陸側與空側的密排直向壁柱（二、三樓）
        for P in C.rings_of(q):
            for a, b in zip(P, P[1:] + P[:1]):
                L = math.hypot(b[0] - a[0], b[1] - a[1])
                if L < 12: continue
                ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L; n = int(L / 2.3)
                for i in range(n):
                    if i % 4 == 0: continue
                    t = i * L / n; N.box((a[0] + ux * t + uy * 0.3, a[1] + uy * t - ux * 0.3, 10.5), (0.32, 0.75, 9.8), G.CONC, rotz=math.atan2(uy, ux))
    C.flat_roof(T, N, t1, z, G.rng, eave=2.4)
    up = t1.buffer(-13, join_style='mitre').intersection(sbox(590, -88, 660, 62))
    z2 = C.facade(T, N, up, z + 0.65, [(4.6, 'glass')], fin=4.6); C.flat_roof(T, N, up, z2, G.rng, eave=1.6)
    C.sign(N, '臺北松山機場', 7.5, (up.bounds[2] + 0.4, -13, z2 + 0.9), (1, 0)); C.sign(N, 'TAIPEI SONGSHAN AIRPORT', 4.0, (572.5, 48, z + 0.75), (-1, 0.05))
    G.drop(666, 682, -130, 60, 5.8); G.drop(672, 688, -262, -158, 5.4)
    z = C.facade(T, N, t2, 0, [(6.0, 'glass'), (5.2, 'glass'), (4.2, 'window')], fin=3.0); C.flat_roof(T, N, t2, z, G.rng, parapet=1.4)
    C.sign(N, '國內線航廈', 5.0, (676, -210, z + 1.5), (1, 0.05))
    # 觀景台：二層平台、玻璃欄杆與遮陽棚
    zo = C.facade(T, N, ob, 0, [(5.4, 'solid'), (4.6, 'glass')]); C.tri_mesh(T, ob, zo, G.CONC)
    C.extrude(N, ob.difference(ob.buffer(-0.12, join_style='mitre')), zo, zo + 1.2, G.GLASS, top=G.STEEL)
    for y in np.arange(-226, -146, 13.0):
        x = 582.8 - (y + 190) * 0.05
        T.box((x, float(y), zo + 3.3), (7.0, 9.6, 0.16), G.RWHITE, roty=0.10)
        for sx, sy in ((-2.6, -4), (2.6, -4), (-2.6, 4), (2.6, 4)): N.cyl((x + sx, float(y) + sy, zo + 1.6), 0.1, 0.1, 3.3, 6, G.STEEL, cap=False)
    # 登機連通道與空橋：第一航廈 6 座、第二航廈 2 座
    tips = []
    for key in '123456':
        (bx, by), (tx, ty) = O['fingers'][key]; C.corridor(T, N, (bx + 2, by), (tx, ty)); tips.append((tx, ty))
    tips += [(564.2, -162.5), (565.0, -198.0)]
    for i, (tx, ty) in enumerate(tips):
        cy = ty - (18.0 if i < 6 else 15.5 if i == 6 else 21.0)
        G.stand((tx + (4.0 if i < 6 else 1.0), cy), (1, 0), 'N', R=(tx - 2.4, ty))
    G.stand((566, -260.5), (1, 0), 'N', stairs=True)
    for y in np.arange(40, 430, 52.0): G.stand((262, float(y)), (-1, 0), 'N', stairs=int(y) % 3 == 0, gse=int(y) % 2 == 0)   # 3 號停機坪
    G.add(C.ctower('Collider_APT_songshan_Tower', 34.0), (*O['tower_est'][0], 0), 0.0)
    return {'solid': [t1, t2]}


def hualien(G):
    """石材外牆、依輪廓逐級退縮的對稱量體，中央大廳斜屋頂與採光脊、空側圓形大廳"""
    C, T, N = G.C, G.T, G.N; O = OLD['hualien']
    P = Polygon(O['terminal']).buffer(0); main, _ = G.tubes(P, 9.0); rx, ry = O['rotunda'][0]
    cen = main.intersection(sbox(-430, 24.6, -330, 88)); rest = main.difference(cen)
    mid = rest.intersection(sbox(-430, 3.2, -330, 130.2)); end = rest.difference(mid)
    for g, fl, eave in ((end, [(5.2, 'glass'), (4.0, 'window')], 1.6), (mid, [(5.2, 'glass'), (4.8, 'glass'), (2.2, 'solid')], 2.0)):
        for q in C.polys_of(g):
            if q.area < 20: continue
            z = C.facade(T, N, q, 0, fl, solid=G.STONE, fin=4.5, col=9.0); C.flat_roof(T, N, q, z, G.rng, eave=eave)
    z = C.facade(T, N, cen, 0, [(5.6, 'glass'), (5.2, 'glass'), (3.6, 'window')], solid=G.STONE, fin=3.0, col=7.8)
    x0, y0, x1, y1 = cen.bounds; ym = (y0 + y1) / 2
    zf = lambda t: 15.0 + 5.2 * (1 - abs(t)) - 0.6                              # 雙坡屋頂，脊線沿 cross 方向
    C.curve_roof(T, x0 - 5, x1 + 4, y0 - 4, y1 + 4, zf, 6, 0.6, G.ROOF, G.RWHITE, axis='y')
    C.wall_to(T, cen, z, lambda x, y: zf(2 * (y - ym) / (y1 - y0 + 8)) - 0.6, G.GLASS, step=8.0)
    T.box(((x0 + x1) / 2, ym, zf(0) + 0.5), (x1 - x0 - 12, 3.4, 1.0), G.GLASS)
    for y in np.arange(y0 + 5, y1 - 4, 7.6):                                     # 陸側門廊石柱
        T.box((x0 - 3.4, float(y), 7.0), (1.5, 1.5, 14.0), G.STONE)
    C.sign(N, '花蓮航空站', 4.2, (x0 - 5.3, ym, 14.3), (-1, 0)); C.sign(N, 'HUALIEN AIRPORT', 3.4, (x1 + 4.3, ym - 24, 12.0), (1, 0))
    G.drop(x0 - 22, x0 - 6, y0 - 26, y1 + 26, 5.4)
    T.cyl((rx, ry, 7.4), 9.0, 9.0, 14.8, 24, G.GLASS); T.cyl((rx, ry, 14.9), 10.4, 10.4, 0.6, 24, G.RWHITE); T.cyl((rx, ry, 16.7), 10.0, 1.4, 3.0, 24, G.ROOF); T.cyl((rx, ry, 18.6), 1.3, 1.3, 0.9, 12, G.GLASS)
    for i in range(12): a = i * math.pi / 6; N.box((rx + math.cos(a) * 9.2, ry + math.sin(a) * 9.2, 7.4), (0.5, 0.5, 14.8), G.STONE, rotz=a)
    face = -338.6
    for cy in (12.0, 104.0, 150.0):                                              # 空橋（數量與位置需驗證）
        ry_ = cy - 15.0; C.corridor(T, N, (face - 1, ry_), (face + 7, ry_)); G.stand((face + 23, cy), (-1, 0), 'N', R=(face + 9.4, ry_))
    for cy in (-118.0, -75.0, -32.0): G.stand((face + 23, cy), (-1, 0), 'N', stairs=True)
    G.add(C.ctower('Collider_APT_hualien_Tower', 26.0), (*O['tower_est'][0], 0), math.pi)
    i = G.named('貨運站')[0]; G.done.add(i); c = G.polys[i].centroid; r = math.sqrt(G.polys[i].area / math.pi)      # 圓形貨運站
    g = Point(c).buffer(r, quad_segs=8); z = C.facade(G.OTH, N, g, 0, [(5.0, 'dock'), (3.2, 'window')]); C.flat_roof(G.OTH, N, g, z, G.rng, eave=1.2)
    return {'solid': [main]}


def kinmen(G):
    """依 OSM 實際位置（跑道東北端北側）：兩層玻璃帷幕、一樓與陸側紅磚面、中段大廳弧形屋頂；6 座登機廊道、其中 2 座接空橋"""
    C, T, N = G.C, G.T, G.N; i = G.named('航站大廈')[0]; G.done.add(i)
    main, tubes = G.tubes(G.polys[i], 9.6)
    hall = main.intersection(sbox(-380, 1201, -300, 1301)); wing = main.difference(hall)
    for q in C.polys_of(wing):
        z = C.facade(T, N, q, 0, [(5.4, 'glass'), (5.0, 'glass')], solid=G.BRICK, fin=4.5, col=9.0); C.flat_roof(T, N, q, z, G.rng, eave=2.2)
    z = C.facade(T, N, hall, 0, [(5.4, 'glass'), (5.0, 'glass')], solid=G.BRICK, fin=3.0, col=8.4)
    x0, y0, x1, y1 = hall.bounds
    zf = lambda t: 13.4 + 4.6 * math.cos(t * 1.25) ** 0.8 * (1 - 0.18 * t)       # 陸側略高的弧形屋面
    C.curve_roof(T, x0 - 9, x1 + 6, y0 - 3, y1 + 3, zf, 14, 0.7, G.RWHITE, G.STEEL, axis='x')
    C.wall_to(T, hall, z, lambda x, y: zf(2 * (x - x0 + 9) / (x1 - x0 + 15) - 1) - 0.7, G.GLASS, step=7.0)
    for y in np.arange(y0 + 6, y1 - 5, 8.8): C.beam(T, (x0 - 3.0, float(y), 0), (x0 - 7.2, float(y), zf(-0.95) - 0.6), (0.7, 0.7), (0.45, 0.45), G.RWHITE, side=(0, 1, 0))
    C.sign(N, '金門航空站', 6.0, (x0 - 9.3, (y0 + y1) / 2, zf(-1) + 0.2), (-1, 0.045)); C.sign(N, 'KINMEN AIRPORT', 4.4, (x1 + 6.3, (y0 + y1) / 2, zf(1) + 0.2), (1, -0.045))
    G.drop(x0 - 24, x0 - 10, 1160, 1346, 5.2)
    # 登機廊道：OSM 輪廓中寬約 5～9 m 的六處突出；4、3 號接空橋（位置推估），其餘端部設樓梯
    lead = sorted(q[1] for q in (min(t['line'], key=lambda p: p[0]) for t in G.D['taxiways']) if q[1] > 1100 and q[0] < -285)   # 機位導入線端點（OSM）
    ends = []
    for q in tubes:
        a0, b0, a1, b1 = q.bounds
        if a1 < x1 - 2 or a1 - a0 < 6 or (b1 - b0) > 14: continue
        ends.append((a1, (b0 + b1) / 2)); C.corridor(T, N, (a0 - 1.5, (b0 + b1) / 2), (a1, (b0 + b1) / 2), w=min(b1 - b0, 5.0))
    ends.sort(key=lambda e: e[1])
    for cy in lead:
        e = max((e for e in ends if e[1] < cy - 6), key=lambda e: e[1], default=None)
        gate = ends.index(e) if e else -1
        nose = (-291.5, cy)
        if gate in (2, 3): G.stand(nose, (-1, 0), 'N', R=(e[0] + 2.4, e[1]))
        else:
            G.stand(nose, (-1, 0), 'N', stairs=True)
            if e: G.stairs_down(e[0], e[1], (1, 0))
    # 塔台：航廈西南側圓形平面建物（OSM 未標示用途，推估為塔台）
    j = max((n for n, p in enumerate(G.polys) if p.area < 400 and n not in G.done), key=lambda n: 4 * math.pi * G.polys[n].area / G.polys[n].length ** 2)
    G.done.add(j); c = G.polys[j].centroid; G.add(C.ctower('Collider_APT_kinmen_Tower', 24.0, base=(9.0, 9.0)), (c.x, c.y, 0), 0.0)
    return {'solid': [main]}


def penghu(G):
    """地上三層、高 18.45 m：兩端圓弧量體，通長波浪形金屬屋面；3 座空橋、9 個機位"""
    C, T, N = G.C, G.T, G.N; i = G.named('航空站')[0]; G.done.add(i)
    P = G.polys[i]; body = P.intersection(sbox(360, -889, 440, -703)).buffer(-0.5, join_style='mitre').buffer(0.5, join_style='mitre')
    x0, y0, x1, y1 = body.bounds
    for cy in (-887.6, -699.4):                                                  # 兩端圓弧量體
        g = Point(416.6, cy).buffer(14.2, quad_segs=9); z = C.facade(T, N, g.difference(body), 0, [(5.2, 'glass'), (4.6, 'glass'), (3.2, 'window')], solid=G.STONE); C.flat_roof(T, N, g.difference(body), z, G.rng, eave=1.4, equip=False)
    z = C.facade(T, N, body, 0, [(5.2, 'glass'), (4.6, 'glass'), (3.6, 'window')], solid=G.STONE, fin=3.0, col=9.3)
    zf = lambda t: 15.9 + 2.55 * math.sin((t + 0.15) * 1.9)                      # 波浪剖面，最高 18.45 m
    C.curve_roof(T, x0 - 6, x1 + 9, y0 - 4, y1 + 4, zf, 18, 0.6, G.ROOF, G.RWHITE, axis='x')
    C.wall_to(T, body, z, lambda x, y: zf(2 * (x - x0 + 6) / (x1 - x0 + 15) - 1) - 0.6, G.GLASS, step=7.0)
    for y in np.arange(y0 + 7, y1 - 6, 9.3): C.beam(T, (x1 + 3.0, float(y), 0), (x1 + 7.4, float(y), zf(0.96) - 0.5), (0.8, 0.8), (0.5, 0.5), G.RWHITE, side=(0, 1, 0))
    C.sign(N, '澎湖航空站', 6.0, (x1 + 9.3, (y0 + y1) / 2, zf(1) + 0.1), (1, 0)); C.sign(N, 'PENGHU AIRPORT', 4.4, (x0 - 6.3, (y0 + y1) / 2, zf(-1) + 0.2), (-1, 0))
    G.drop(x1 + 10, x1 + 24, y0 + 14, y1 - 14, 5.4)
    gates = sorted(g['at'][1] for g in G.D['gates'])
    for gy in gates: C.corridor(T, N, (x0 + 1, gy), (x0 - 6.5, gy)); G.stand((x0 - 23, gy - 15.5), (1, 0), 'N', R=(x0 - 9, gy))
    lo, hi = gates[0] - 15.5, gates[-1] - 15.5
    for cy in (lo - 86, lo - 43, hi + 43, hi + 86, hi + 129, hi + 172): G.stand((x0 - 23, cy), (1, 0), 'N', stairs=True)   # 遠端機位（合計 9 個）
    j = G.named('塔台')[0]; G.done.add(j); c = G.polys[j].centroid; G.add(C.ctower('Collider_APT_penghu_Tower', 25.0), (c.x, c.y, 0), 0.0)
    pad = Point(c).buffer(34, quad_segs=4); C.tri_mesh(G.PAVE, pad.union(LineString([(c.x, c.y), (238, c.y)]).buffer(3.5)).difference(G.conc.buffer(7)), 0.05, G.ASPH)   # 塔台基地與聯外便道（推估）
    return {'solid': [body]}


def kaohsiung(G):
    """國際航廈（1997）：挑高玻璃大廳、弧形大屋頂、雙指廊筒拱屋頂、12 座空橋；國內航廈三層、無空橋；兩航廈以人行天橋相連"""
    C, T, N = G.C, G.T, G.N; it = G.named('國際航廈')[0]; dm = G.named('國內航廈')[0]; mrt = next(i for i, b in enumerate(G.B) if b['class'] == 'transportation' and not b['name'])
    G.done.update((it, dm, mrt)); P = G.polys[it]
    hall = P.intersection(sbox(641, -1060, 730, -900)).buffer(-2.5, join_style='mitre').buffer(2.5, join_style='mitre'); hall = max(C.polys_of(hall), key=lambda q: q.area)
    piers = [sbox(418.8, -1130, 605, -1098.4), sbox(418.4, -864.8, 605, -831.2)]; link = P.difference(unary_union([hall, *piers])).buffer(-1.0, join_style='mitre').buffer(1.0, join_style='mitre')
    for q in C.polys_of(link):
        if q.area > 60: z = C.facade(T, N, q, 0, [(5.4, 'window'), (5.6, 'glass'), (4.8, 'glass')], fin=4.0, col=9.0); C.flat_roof(T, N, q, z, G.rng, eave=1.4)
    for g in piers:                                                              # 指廊：一樓作業層、二三樓候機與到達廊道、筒拱屋頂
        x0, y0, x1, y1 = g.bounds; C.facade(T, N, g, 0, [(5.2, 'dock'), (5.4, 'glass'), (3.6, 'glass')], fin=4.5)
        G.vault(T, x0, x1, y0, y1, 14.2, 4.2, axis='x', segs=12); T.box(((x0 + x1) / 2, (y0 + y1) / 2, 18.35), (x1 - x0 - 24, 3.0, 0.5), G.GLASS)
        for x in np.arange(x0 + 12, x1 - 6, 12.0):                                # 屋面主肋
            for q in range(6):
                f = lambda t: ((y0 + y1) / 2 + (t - 0.5) * (y1 - y0 + 3.2), 14.3 + 4.2 * math.sin(math.pi * t)); a, b = f(q / 6), f((q + 1) / 6)
                C.beam(N, (float(x), *a), (float(x), *b), (0.3, 0.3), (0.3, 0.3), G.STEEL)
    x0, y0, x1, y1 = hall.bounds
    z = C.facade(T, N, hall, 0, [(6.0, 'glass'), (6.0, 'glass'), (5.4, 'glass')], fin=3.0)
    zf = lambda t: 22.0 + 7.5 * math.sin((t + 1) * 0.5 * math.pi * 0.82 + 0.12)
    C.curve_roof(T, x0 - 8, x1 + 16, y0 - 7, y1 + 7, zf, 18, 1.2, G.RWHITE, G.STEEL, axis='x')
    ztop = lambda x, y: zf(2 * (x - x0 + 8) / (x1 - x0 + 24) - 1) - 1.2
    C.wall_to(T, hall, z, ztop, G.GLASS, step=6.0)
    for y in np.arange(y0 + 6, y1 - 5, 12.2):                                    # 陸側斜撐巨柱與屋面桁條
        C.beam(T, (x1 + 4.5, float(y), 0), (x1 + 12.0, float(y), ztop(x1 + 12, 0) - 0.1), (1.0, 1.0), (0.6, 0.6), G.RWHITE, side=(0, 1, 0))
        C.beam(T, (x1 + 4.5, float(y), 9.0), (x1 + 1.0, float(y), ztop(x1 + 1, 0) - 0.1), (0.5, 0.5), (0.4, 0.4), G.RWHITE, side=(0, 1, 0))
        for q in range(8): a, b = (x0 - 7 + (x1 - x0 + 22) * (q + e) / 8 for e in (0, 1)); C.beam(N, (a, float(y), ztop(a, 0) - 0.35), (b, float(y), ztop(b, 0) - 0.35), (0.35, 0.7), (0.35, 0.7), G.STEEL, side=(0, 1, 0))
    for y in np.arange(y0 + 14, y1 - 10, 22.0):
        for q in range(4, 14, 2): a, b = (-1 + 2 * (q + e) / 18 for e in (0, 2)); X = lambda t: x0 - 8 + (t + 1) / 2 * (x1 - x0 + 24); T.quad([(X(a), float(y) - 2, zf(a) + 0.2), (X(b), float(y) - 2, zf(b) + 0.2), (X(b), float(y) + 2, zf(b) + 0.2), (X(a), float(y) + 2, zf(a) + 0.2)], G.GLASS)
    C.sign(N, '高雄國際機場', 8.5, (x1 + 16.4, (y0 + y1) / 2, zf(1) + 0.1), (1, 0)); C.sign(N, 'KAOHSIUNG INTERNATIONAL AIRPORT', 4.6, (604.0, -981, 16.6), (-1, 0))
    # 12 座空橋：指廊兩側，機鼻朝指廊；左舷靠橋
    PG = {g['ref']: g['at'][0] for g in G.D['gates']}
    rows = ((-864.8, -1, ('24', '25', '26'), 'NWN'), (-831.2, 1, ('21', '22', '23'), 'NWN'), (-1098.4, 1, ('27', '28', '29'), 'WNN'), (-1130.0, -1, ('30', '31', '32'), 'NWN'))
    for wall_y, v, refs, kinds in rows:
        for ref, kd in zip(refs, kinds):
            b = BODY[kd]; cx = PG[ref] + {'24': 10, '25': 6, '26': 3, '29': -8, '23': -14, '30': 10}.get(ref, 0); port = v * 1.0   # 機鼻方向 (0, −v) → 左舷 = (v, 0)
            rx = cx + port * b['side']; ry = wall_y + v * 7.0
            if not 420 < rx < 604: rx = min(max(rx, 422), 602)
            C.corridor(T, N, (rx, wall_y - v), (rx, ry - v * 1.5), z=5.2); G.stand((cx, wall_y + v * b['nose_gap']), (0, -v), kd, R=(rx, ry))
    # 國內航廈：三層主體、兩層候機長廊、五座登機廊道（無空橋，端部樓梯下到停機坪）
    main, tubes = G.tubes(G.polys[dm], 9.0)
    big = main.intersection(sbox(671, -623, 745, -445)); strip = main.difference(big.buffer(0.02))
    z = C.facade(T, N, big, 0, [(5.2, 'glass'), (4.6, 'window'), (4.4, 'window')], fin=4.0, col=8.8); C.flat_roof(T, N, big, z, G.rng, eave=2.2)
    for q in C.polys_of(strip):
        if q.area > 60: z = C.facade(T, N, q, 0, [(4.8, 'glass'), (4.6, 'glass')], fin=4.0, col=9.0); C.flat_roof(T, N, q, z, G.rng, eave=1.6)
    C.sign(N, '國內航廈', 6.0, (740.8, -520, 15.0), (1, 0)); G.drop(740, 754, -600, -466, 5.4)
    for q in tubes:
        a0, b0, a1, b1 = q.bounds
        if a0 < 655 and a1 - a0 > 8 and b1 - b0 < 12: y = (b0 + b1) / 2; C.corridor(T, N, (a1 + 1, y), (a0, y), w=min(5.0, b1 - b0)); G.stairs_down(a0, y, (-1, 0))
    dy = {'11': 5, '12': 2.2, '13': 1.2, '18': 4}                                # 微調至翼尖間距 4.5 m 以上
    for ref in ('11', '12', '13', '14', '15', '16', '17', '18'):
        y = next(g['at'][1] for g in G.D['gates'] if g['ref'] == ref); G.stand((633.0, y + dy.get(ref, 0)), (1, 0), 'N', stairs=True)
    # 捷運站與人行天橋（兩航廈間長 343 m）：寬處為車站建物，窄處為高架玻璃廊道
    st, arms = G.tubes(G.polys[mrt], 16.0); z = C.facade(G.OTH, N, st, 0, [(5.6, 'glass'), (4.8, 'glass')], fin=4.0, col=9.0); C.flat_roof(G.OTH, N, st, z, G.rng, eave=1.8)
    for q in arms:
        C.extrude(G.OTH, q, 5.6, 6.1, G.CONC, bottom=G.CONC); C.extrude(G.OTH, q, 6.1, 9.0, G.GLASS); C.extrude(G.OTH, q.buffer(0.5, join_style='mitre'), 9.0, 9.4, G.RWHITE, top=G.ROOF, bottom=G.RWHITE)
        r = q.buffer(-1.2)
        for g in C.polys_of(r):
            for s in np.arange(4, g.exterior.length / 2, 17.0): p = g.exterior.interpolate(float(s)); G.OTH.box((p.x, p.y, 2.8), (0.8, 0.8, 5.6), G.CONC)
    # 遠端機位與貨機坪
    for n, y in enumerate(np.arange(-1376, -990, 66.0)): G.stand((342, float(y)), (1, 0), 'W' if n % 2 else 'N', stairs=n % 2 == 0, gse=n % 2 == 0)
    for y in (-300.0, -224.0, -148.0): G.stand((352, y), (1, 0), 'W')
    # 塔台：OSM 標示的兩處「備用塔台」；現用塔台未標示，以航廈東側消防隊旁的一座代表
    a, b = G.named('備用塔台'); G.done.update((a, b))
    for n, (i, H) in enumerate(sorted(((a, 0), (b, 0)), key=lambda q: G.polys[q[0]].centroid.x)):
        c = G.polys[i].centroid; G.add(C.ctower('Collider_APT_kaohsiung_Tower' + ('' if n == 0 else 'B'), 38.0 if n == 0 else 20.0, W=7.2 if n == 0 else 5.2, base=(12, 10)), (c.x, c.y, 0), 0.0)
    return {'solid': [P, G.polys[dm]], 'deck': 6.4}


TERMINALS = {'songshan': songshan, 'hualien': hualien, 'kinmen': kinmen, 'penghu': penghu, 'kaohsiung': kaohsiung}
