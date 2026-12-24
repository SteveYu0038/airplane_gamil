# 主機場（桃園國際機場 05L/23R 側）場站：由 build_airport_kit.py 匯入並呼叫 build()
# 資料：tools/blender/data/airport_layout_main_osm.json（© OpenStreetMap contributors，ODbL 1.0，
#       由 tools/blender/data/make_airport_layout_main.py 產生）；道路與停車場另經 airport_layout.py 套用陸側整理結果；點 = [cross, along] = Blender (x, y)。
# 相依：shapely（鋪面、道路聯集與三角化），與 bpy 裝在同一個 Python 環境。
#
# 節點（遊戲端 src/scene/airportSite.ts 依名稱取用）：
#   APT_Site_main（空物件，extras：stands＝停放客機位置 JSON、exits＝連接道穿過跑道旁 75 m 線的 along 座標 JSON）
#     Collider_APT_main_*      建物、塔台、棚廠、鋪面（遠近都顯示）
#     APT_main_Near_*          空橋、標線、燈具、路緣、立面細部（依畫質只在近距離顯示）
#   APT_acft_N、APT_acft_W     停放客機（窄體／廣體，虛構塗裝，機鼻朝 Blender +Y；尾翼與發動機罩為獨立材質供實例著色）
#
# 資料可信度：平面輪廓、登機門、滑行道、停機坪、道路、新塔台高度（65 m）取自 OSM；
#   第三航廈屋頂 414 × 242 m、長邊波峰波谷、短邊雙向斜弧面取自公開報導（聯合新聞網，2026）；
#   其餘樓高、立面分割、屋頂形式、空橋配置為依公開外觀印象推估（需驗證）。
import json, math, os
from types import SimpleNamespace
import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box as sbox
from shapely.ops import unary_union
import airport_landside, airport_layout, airport_markings
from airport_common import BODY, occupied, retract


def build(K, C, rng):
    """C＝airport_common.make() 的共用工具；rng＝主機場專用亂數"""
    k = SimpleNamespace(**K)
    bpy, MB = k.bpy, k.MB
    over = []                                                                    # 出境層高架車道的範圍：下方不種樹、不立路燈
    GLASS, CONC, ROOF, STEEL, ACCENT, DARK, RUBBER, WARN, BRIDGE = k.GLASS, k.CONC, k.ROOF, k.STEEL, k.ACCENT, k.DARK, k.RUBBER, k.WARN, k.BRIDGE
    APRON, PWHITE, PRED = k.APRON, k.PWHITE, k.PRED
    ASPH, RWHITE, TLIGHT = C.ASPH, C.RWHITE, C.TLIGHT
    tri_mesh, beam, wall, ring_walls, eave_roof, landside_deck = C.tri_mesh, C.beam, C.wall, C.ring_walls, C.eave_roof, C.landside_deck
    clean, line, flood_mast = k.clean, k.line, k.flood_mast
    building = lambda *a, **q: k.building(*a, rng_b=rng, **q)
    D = airport_layout.load('main')

    root = bpy.data.objects.new('APT_Site_main', None); k.col.objects.link(root)
    root['version'] = 'v10'
    root['source'] = '© OpenStreetMap contributors（ODbL 1.0），經 Overture Maps 2026-12-16.0 取得'
    root['kit_note'] = '原點＝跑道中點；+X＝航向右側；+Y＝航向（glTF −Z）；遊戲主跑道 3,000 m（實際約 3,660 m）'
    objs = {}
    def add(o, loc=(0, 0, 0), rot=0.0):
        o.location = loc; o.rotation_euler = (0, 0, rot); o.parent = root; o['version'] = 'v10'; objs[o.name] = o; return o

    B = D['buildings']; by_name = {b['name']: b for b in B if b['name']}
    polys = [Polygon(b['poly']).buffer(0) for b in B]
    CONCOURSE = [i for i, b in enumerate(B) if b['area_m2'] > 18000 and b['class'] is None and b['name'] in (None, '第三航廈北登機廊廳')]

    # ------------------------------------------------------------------ 鋪面：停機坪＋滑行道（聯集後三角化，無重疊面）
    aprons = [Polygon(a['poly']).buffer(0) for a in D['aprons']]
    # 遊戲跑道比實際短：兩端補連接道（實際跑道頭在 ±1,830 m）；平行滑行道在連接道處收尾
    extra = [LineString([(24, -1421), (330, -1421)]), LineString([(24, 1440), (330, 1440)])]
    keep = sbox(24, -1436, 1275, 1455)
    lines = [q for t in D['taxiways'] for q in [LineString(t['line']).intersection(keep)] if q.length > 12] + extra
    lines = airport_markings.prune(lines, 22.5, keep)
    taxi = unary_union([q.buffer(12.5, cap_style='flat', quad_segs=3) for q in lines])
    taxi = taxi.buffer(9, quad_segs=3).buffer(-9, quad_segs=3)                  # 交會處圓角
    apron_all = unary_union(aprons).intersection(sbox(24, -1500, 1275, 1490))
    conc = unary_union([taxi, apron_all]).buffer(1.5, join_style='mitre').buffer(-1.5, join_style='mitre').simplify(0.4)
    conc = conc.intersection(sbox(24, -1500, 1275, 1490))
    shoulder = conc.buffer(8.0, quad_segs=2).difference(conc).intersection(sbox(26, -1508, 1284, 1498)).simplify(0.6)
    pave = MB(); tri_mesh(pave, conc, 0.10, APRON); tri_mesh(pave, shoulder, 0.06, ASPH)

    bld_all = unary_union(polys)

    # ------------------------------------------------------------------ 標線（近景）
    mk = MB()
    exits = []
    probe = LineString([(75, -1500), (75, 1500)])
    for q in lines:
        g = q.intersection(probe)
        for p in (g.geoms if hasattr(g, 'geoms') else [g]):
            if p.geom_type == 'Point' and all(abs(p.y - e) > 20 for e in exits): exits.append(round(p.y, 1))
    exits.sort()

    # ------------------------------------------------------------------ 第一航廈（211 × 153 m）
    T = MB(); N1 = MB()                                                        # T：航廈量體；N1：近景細部
    x0, y0, x1, y1 = polys[1].bounds
    ins = 11.0
    ring_walls(T, x0 + 3, x1 - 3, y0 + ins, y1 - ins, [(0, 0.9, CONC), (0.9, 5.4, GLASS), (5.4, 7.0, CONC), (7.0, 18.6, GLASS)])
    zf1 = lambda t: 19.6 + 7.4 * t * t                                         # 中央低、兩側揚起的大屋頂（推估）
    eave_roof(T, x0 - 4, x1 + 4, y0 - 9, y1 + 9, zf1, 16, 1.1, ROOF, RWHITE)
    for sx, xx in ((-1, x0 + 3.0), (1, x1 - 3.0)):                             # 屋頂與牆頂之間的山牆高窗
        for i in range(12):
            ya, yb = y0 + ins + (y1 - y0 - 2 * ins) * i / 12, y0 + ins + (y1 - y0 - 2 * ins) * (i + 1) / 12
            ta, tb = [2 * (q - (y0 - 9)) / (y1 - y0 + 18) - 1 for q in (ya, yb)]
            p, q = ((xx, ya), (xx, yb)) if sx > 0 else ((xx, yb), (xx, ya))
            za, zb = (zf1(ta), zf1(tb)) if sx > 0 else (zf1(tb), zf1(ta))
            wall(T, p, q, 18.6, za - 1.0, GLASS, z1b=zb - 1.0)
    for d, yy in ((-1, y0 + ins), (1, y1 - ins)):
        tt = 2 * (yy - (y0 - 9)) / (y1 - y0 + 18) - 1
        a, b = ((x0 + 3, yy), (x1 - 3, yy)) if d < 0 else ((x1 - 3, yy), (x0 + 3, yy))
        wall(T, a, b, 18.6, zf1(tt) - 1.0, GLASS)
        for x in np.arange(x0 + 8, x1 - 7, 9.6):                               # 外傾斜柱（上寬下窄）
            beam(T, (float(x), yy + d * 1.0, 0.0), (float(x), yy + d * 15.5, 24.2), (1.1, 1.8), (1.5, 3.6), CONC)
        landside_deck(T, N1, x0 - 6, x1 + 6, yy + d * 17.0, d); over.append(sbox(x0 - 6, min(yy + d * 17.0, yy + d * 37.0), x1 + 6, max(yy + d * 17.0, yy + d * 37.0)))
    for yy in np.linspace(y0 + 26, y1 - 26, 5):                                # 屋頂採光帶
        t = 2 * (yy - (y0 - 9)) / (y1 - y0 + 18) - 1
        T.box(((x0 + x1) / 2, float(yy), zf1(t) + 0.35), (x1 - x0 - 36, 3.6, 0.7), GLASS)
    for x in np.arange(x0 + 12, x1 - 11, 12.0):                                # 屋面主肋
        for i in range(8):
            ta, tb = -1 + i / 4, -1 + (i + 1) / 4; ha = (y1 - y0 + 18) / 2; yc = (y0 + y1) / 2
            beam(N1, (float(x), yc + ta * ha, zf1(ta) + 0.15), (float(x), yc + tb * ha, zf1(tb) + 0.15), (0.35, 0.35), (0.35, 0.35), STEEL)

    # ------------------------------------------------------------------ 第二航廈（201 × 151 m，含南北兩翼）
    x0, y0, x1, y1 = polys[2].bounds
    y0 = max(y0, -345.0)
    ring_walls(T, x0, x1, y0, y1, [(0, 0.9, CONC), (0.9, 6.0, GLASS), (6.0, 7.6, CONC), (7.6, 14.0, GLASS), (14.0, 15.0, STEEL), (15.0, 21.6, GLASS), (21.6, 23.2, CONC)])
    nb = 5; wv = (y1 - y0) / nb                                                # 五道筒拱屋頂（推估）
    for i in range(nb):
        ya, yb = y0 + wv * i, y0 + wv * (i + 1)
        k.arch_shell(T, ya - 0.0, yb + 0.0, x0 - 5, x1 + 5, 23.6, 6.4, 10, RWHITE, thick=0.7, axis='x', under=STEEL)
        yc = (ya + yb) / 2
        T.box(((x0 + x1) / 2, yc, 23.6 + 6.45), (x1 - x0 - 24, 3.4, 0.5), GLASS)
        for sx, xx in ((-1, x0 + 0.05), (1, x1 - 0.05)):                       # 拱端玻璃山牆
            pts = [(xx, ya + wv * j / 10, 23.0 + 6.4 * math.sin(math.pi * j / 10)) for j in range(11)]
            T.quad(pts if sx < 0 else pts[::-1], GLASS)
    for yy, d in ((y0, -1), (y1, 1)):
        for x in np.arange(x0 + 10, x1 - 9, 18.0): T.box((float(x), yy + d * 1.1, 11.6), (1.4, 1.6, 23.2), CONC)
        landside_deck(T, N1, x0 + 4, x1 - 4, yy + d * 2.0, d); over.append(sbox(x0 + 4, min(yy + d * 2.0, yy + d * 22.0), x1 - 4, max(yy + d * 2.0, yy + d * 22.0)))
    for nm in ('五樓北', '五樓南'):
        P = clean(by_name[nm]['poly'])
        building(T, P, [(0, 0.9, CONC), (0.9, 5.6, GLASS), (5.6, 7.4, CONC), (7.4, 14.2, GLASS), (14.2, 15.4, CONC), (15.4, 20.0, GLASS), (20.0, 21.4, CONC)], 20.4, 1, canopy=False, fin_step=12.0)

    # ------------------------------------------------------------------ 第三航廈（主體屋頂 414 × 242 m，雙曲面）
    x0, y0, x1, y1 = polys[0].bounds; xc, yc = (x0 + x1) / 2, (y0 + y1) / 2
    HX, HY = 121.0, 207.0
    def zr(u, v):
        """u＝沿長邊 −1..1（波峰波谷）、v＝沿短邊 −1..1（雙向斜弧面）；高度為推估"""
        return 33.5 + 3.6 * math.cos(u * math.pi * 3.0) + 6.0 * (1 - v * v) - 1.5 * u * u
    NU, NV = 48, 14
    gx = lambda j: xc - HX + 2 * HX * j / NV; gy = lambda i: yc - HY + 2 * HY * i / NU
    top = [[T.bm.verts.new((gx(j), gy(i), zr(-1 + 2 * i / NU, -1 + 2 * j / NV))) for j in range(NV + 1)] for i in range(NU + 1)]
    bot = [[T.bm.verts.new((gx(j), gy(i), zr(-1 + 2 * i / NU, -1 + 2 * j / NV) - 2.0)) for j in range(NV + 1)] for i in range(NU + 1)]
    fs = []
    def F(vs, m):
        f = T.bm.faces.new(vs); f.material_index = m; f.normal_update(); fs.append(f)
    for i in range(NU):
        for j in range(NV):
            F((top[i][j], top[i][j + 1], top[i + 1][j + 1], top[i + 1][j]), RWHITE)
            if i % 2 == 0 and j % 2 == 0:                                      # 底面用較粗的格
                F((bot[i + 2][j], bot[i + 2][j + 2], bot[i][j + 2], bot[i][j]), STEEL)
    for i in range(NU):
        F((bot[i][NV], bot[i + 1][NV], top[i + 1][NV], top[i][NV]), RWHITE); F((bot[i + 1][0], bot[i][0], top[i][0], top[i + 1][0]), RWHITE)
    for j in range(NV):
        F((bot[0][j], bot[0][j + 1], top[0][j + 1], top[0][j]), RWHITE); F((bot[NU][j + 1], bot[NU][j], top[NU][j], top[NU][j + 1]), RWHITE)
    T.tri_uv(fs)
    gi = 15.0; X0, X1, Y0, Y1 = xc - HX + gi, xc + HX - gi, yc - HY + gi, yc + HY - gi
    zrw = lambda x, y: zr((y - yc) / HY, (x - xc) / HX) - 1.95
    ring_walls(T, X0, X1, Y0, Y1, [(0, 1.0, CONC), (1.0, 7.0, GLASS), (7.0, 8.6, CONC), (8.6, 15.6, GLASS), (15.6, 17.0, CONC)])
    per = [((X0, Y0), (X1, Y0), 10), ((X1, Y0), (X1, Y1), 26), ((X1, Y1), (X0, Y1), 10), ((X0, Y1), (X0, Y0), 26)]
    for a, b, n in per:                                                        # 出境大廳高帷幕頂到屋面
        for i in range(n):
            p = [a[q] + (b[q] - a[q]) * i / n for q in (0, 1)]; r = [a[q] + (b[q] - a[q]) * (i + 1) / n for q in (0, 1)]
            wall(T, p, r, 17.0, zrw(*p), GLASS, z1b=zrw(*r))
        for i in range(n):                                                     # 外排巨柱（屋簷內側）
            p = [a[q] + (b[q] - a[q]) * (i + 0.5) / n for q in (0, 1)]
            nx, ny = (b[1] - a[1]), -(b[0] - a[0]); L = math.hypot(nx, ny); nx, ny = nx / L, ny / L
            q = (p[0] + nx * 9.5, p[1] + ny * 9.5)
            beam(T, (*q, 0.0), (q[0] + nx * 1.5, q[1] + ny * 1.5, zrw(*q) - 0.1), (1.3, 1.3), (0.9, 0.9), RWHITE, side=(-ny, nx, 0))
    for v in (-0.5, 0.0, 0.5):                                                 # 沿長邊的採光帶（貼合屋面）
        for i in range(2, NU - 2, 2):
            ua, ub = -1 + 2 * i / NU, -1 + 2 * (i + 2) / NU; xm = xc + v * HX
            T.quad([(xm - 1.6, yc + ua * HY, zr(ua, v) + 0.25), (xm + 1.6, yc + ua * HY, zr(ua, v) + 0.25),
                    (xm + 1.6, yc + ub * HY, zr(ub, v) + 0.25), (xm - 1.6, yc + ub * HY, zr(ub, v) + 0.25)], GLASS)
    # 主體與北登機廊廳之間的連通廊（推估）
    for yy in (yc - 120, yc, yc + 120):
        T.box(((532 + X0) / 2, yy, 11.0), (X0 - 532 + 2, 14.0, 6.4), GLASS); T.box(((532 + X0) / 2, yy, 14.5), (X0 - 532 + 2, 15.4, 0.7), RWHITE)
        T.box(((532 + X0) / 2, yy, 7.5), (X0 - 532 + 2, 15.0, 0.7), CONC)
        for q in (0.25, 0.75): T.box((532 + (X0 - 532) * q, yy, 3.6), (1.4, 8.0, 7.2), CONC)
    # 南側高架聯外道（OSM 標示為橋）：橋面、護欄、橋墩
    for r in D['roads']:
        if r['bridge']: C.elevated_road(T, LineString(r['line']), r['w'] + 3.0, gap=(1, D['decks'][0][2] + 4, D['decks'][0][3] - 4) if LineString(r['line']).length > 600 else None)
    for x0, x1, y0, y1, z in D['decks']: C.platform(T, N1, x0, x1, y0, y1, z)
    for r in D['ramps']: C.ramp(T, r['line'], r['w'])

    # ------------------------------------------------------------------ 登機廊廳
    BAND_C = [(0, 0.9, CONC), (0.9, 4.6, GLASS), (4.6, 6.2, CONC), (6.2, 11.0, GLASS), (11.0, 11.6, ACCENT), (11.6, 15.0, GLASS), (15.0, 16.4, CONC)]
    for i in CONCOURSE:
        P = clean(B[i]['poly'])
        if B[i]['name']:                                                       # 第三航廈北登機廊廳：弧形屋頂、挑簷、通長帷幕
            a0, b0, a1, b1 = polys[i].bounds
            ring_walls(T, a0 + 2, a1 - 2, b0 + 2, b1, [(0, 0.9, CONC), (0.9, 5.2, GLASS), (5.2, 6.6, CONC), (6.6, 17.6, GLASS)])
            n = 12; m = int((b1 - b0) / 60)
            for q in range(m):                                                 # 分段屋面（每 60 m 一段，留伸縮縫）
                s0, s1 = b0 + (b1 - b0) * q / m, b0 + (b1 - b0) * (q + 1) / m
                k.arch_shell(T, a0 - 3.5, a1 + 3.5, s0 + 0.2, s1 - 0.2, 17.0, 4.8, n, RWHITE, thick=0.8, axis='y', under=STEEL)
            T.box(((a0 + a1) / 2, (b0 + b1) / 2, 21.9), (3.0, b1 - b0 - 30, 0.4), GLASS)
            for yy, up in ((b0 + 2, False), (b1 - 0.1, True)):
                pts = [(a0 + 2 + (a1 - a0 - 4) * j / n, yy, 16.2 + 4.8 * math.sin(math.pi * ((a0 + 2 + (a1 - a0 - 4) * j / n) - a0 + 3.5) / (a1 - a0 + 7))) for j in range(n + 1)]
                poly = [(a1 - 2, yy, 17.6), *pts[::-1], (a0 + 2, yy, 17.6)]
                T.quad(poly[::-1] if not up else poly, GLASS)
            for yy in np.arange(b0 + 8, b1 - 6, 12.0):                          # 斜撐柱
                for sx, xx in ((-1, a0 + 2), (1, a1 - 2)):
                    beam(N1, (xx + sx * 0.6, float(yy), 0.0), (xx + sx * 3.6, float(yy), 17.0), (0.5, 0.5), (0.4, 0.4), STEEL, side=(0, 1, 0))
        else:
            building(T, P, BAND_C, 15.4, 1, canopy=False, fin_step=1e9)
            a0, b0, a1, b1 = polys[i].bounds
            if B[i]['area_m2'] > 22000 and b1 < 200:                           # 第二航廈長廊：中央筒拱採光屋頂
                cx = 513.6 if a0 < 700 else 888.0
                k.arch_shell(T, cx - 11, cx + 11, b0 + 6, min(b1, 128.0), 15.4, 4.2, 8, RWHITE, thick=0.5, axis='y', under=STEEL)
            for (ax, ay), (bx, by) in zip(P, P[1:] + P[:1]):                    # 帷幕直向鰭片（近景）
                L = math.hypot(bx - ax, by - ay)
                if L < 12: continue
                ux, uy = (bx - ax) / L, (by - ay) / L
                for t in np.arange(6.0, L - 3, 12.0):
                    N1.box((ax + ux * t + uy * 0.25, ay + uy * t - ux * 0.25, 9.6), (0.35, 0.5, 13.0), STEEL, rotz=math.atan2(uy, ux))
    # ------------------------------------------------------------------ 航廈前方：車道、人行鋪面、入口、穿越道、植栽與車格
    term = unary_union([Polygon(p).buffer(0) for p in airport_layout.terminals('main', D)])
    b1_, b2_ = polys[1].bounds, polys[2].bounds                                  # 外牆範圍：第一、第三航廈的屋頂大幅外挑
    core = unary_union([sbox(b1_[0] + 3, b1_[1] + 11.0, b1_[2] - 3, b1_[3] - 11.0), polys[2].intersection(sbox(b2_[0], -1e4, b2_[2], 1e4)), sbox(X0, Y0, X1, Y1), *[Polygon(by_name[nm]['poly']).buffer(0) for nm in ('五樓北', '五樓南')]])
    land, near_extra = airport_landside.build(k, C, 'main', D, term, conc, pave, N1, mk, core=core, over=unary_union(over))
    add(pave.obj('Collider_APT_main_Pavement'))
    for x, y, nx, ny in airport_landside.SITES['main']['entrances']: C.entrance(T, N1, x, y, (nx, ny))
    for x, y, n in ((572, -341, -1), (572, -235, 1), (828, -335, -1), (828, -235, 1)): C.portal(T, x, y, (0, n))
    zt = lambda u, v: zr(u, v) + 0.2
    for text, en, size, at, n in (('第一航廈', 'TERMINAL 1', 10.0, (701.5, polys[1].bounds[1] - 9.3, 27.2), (0, -1)), ('第一航廈', 'TERMINAL 1', 10.0, (701.5, polys[1].bounds[3] + 9.3, 27.2), (0, 1)),
                                  ('第二航廈', 'TERMINAL 2', 7.5, (700.5, -345.8, 24.2), (0, -1)), ('第二航廈', 'TERMINAL 2', 7.5, (700.5, polys[2].bounds[3] + 0.8, 24.2), (0, 1)),
                                  ('第三航廈', 'TERMINAL 3', 9.0, (xc + HX + 0.2, yc, zt(0, 1)), (1, 0)), ('第三航廈', 'TERMINAL 3', 9.0, (xc, yc + HY + 0.2, zt(1, 0)), (0, 1))):
        w = 2.3 * size; side = (-n[1], n[0])
        C.sign(N1, text, size, (at[0] - side[0] * w, at[1] - side[1] * w, at[2]), n); C.sign(N1, en, size * 0.62, (at[0] + side[0] * w, at[1] + side[1] * w, at[2] + 0.4), n)
    add(T.obj('Collider_APT_main_Terminals'))

    # ------------------------------------------------------------------ 塔台、棚廠、貨運站與其他建物
    tw = [b for b in B if b['name'] == '新塔台'][0]; c = Polygon(tw['poly']).centroid
    add(k.tower('Collider_APT_main_Tower', H=48.0), (c.x, c.y, 0), math.pi)     # 至天線頂約 65 m（OSM 標示高度 65 m）
    oth = MB(); hg = MB(); done = {0, 1, 2, *CONCOURSE}
    for i, b in enumerate(B):
        nm, cls = b['name'] or '', b['class'] or ''
        if i in done or nm in ('五樓北', '五樓南', '新塔台') or '觀景台' in nm: continue
        P = clean(b['poly'])
        if len(P) < 3: continue
        if b['overhead']: C.link(oth, polys[i]); continue
        if cls == 'hangar': k.fitted_hangar(hg, P, +1); continue
        if '倉儲' in nm or '華儲' in nm:                                        # 貨運站：卸貨碼頭門、採光帶、浪板外牆
            building(oth, P, [(0, 1.2, CONC), (1.2, 5.4, DARK), (5.4, 6.0, WARN), (6.0, 11.0, BRIDGE), (11.0, 12.4, GLASS), (12.4, 14.0, BRIDGE)], 13.2, 1, canopy=False, fin_step=14.0)
            continue
        h = (b['floors'] * 3.6) if b['floors'] else {'parking': 13.0, 'office': 18.0, 'industrial': 10.0, 'post_office': 16.0}.get(cls, 9.0 if b['area_m2'] < 900 else 13.0)
        if '關務署' in nm: h = 24.0
        if '消防' in nm: h = 9.0
        bands = [(0, 1.0, CONC), (1.0, h - 1.2, DARK if cls == 'parking' else CONC), (h - 1.2, h, ACCENT)]
        if h >= 9 and cls != 'parking':
            bands = [(0, 1.0, CONC)]; z = 1.0
            while z + 3.6 <= h - 0.6: bands += [(z, z + 2.2, GLASS), (z + 2.2, z + 3.6, CONC)]; z += 3.6
            if h - z > 0.05: bands.append((z, h, CONC))
        building(oth, P, bands, h - 0.6, 1, canopy=False, fin_step=1e9)
    add(oth.obj('Collider_APT_main_Buildings')); add(hg.obj('Collider_APT_main_Hangars'))

    # ------------------------------------------------------------------ 登機門：空橋、機位標線、停放客機（地勤設備由遊戲端配置）
    face = unary_union([polys[i] for i in CONCOURSE]); fb = MB(); stands = []; service = []; used = []
    core = unary_union([polys[i] for i in (0, 1, 2)]).buffer(20)
    lane = unary_union(lines); leads = []
    G = [g['at'] for g in D['gates']]
    nbr = 0
    for gi_, (gx_, gy_) in sorted(enumerate(G), key=lambda t: (t[1][0] > 700, t[1][1])):
        p = Point(gx_, gy_)
        if face.contains(p) or core.contains(p): continue
        west = gx_ < 700
        # 主要朝外方向取 ±cross；圓形端部的登機門改用最近牆面的法向
        nr = shapely.shortest_line(face, p); (fx, fy), _ = nr.coords[0], nr.coords[1]
        vx, vy = (gx_ - fx, gy_ - fy); l = math.hypot(vx, vy)
        if l < 0.5: continue
        vx, vy = vx / l, vy / l
        if (vx > 0) == west: continue                                          # 朝向內側（陸側）的點略過
        if abs(vx) > 0.80: vx, vy = (-1.0 if west else 1.0), 0.0
        near = sorted(math.hypot(gx_ - a, gy_ - b) for j, (a, b) in enumerate(G) if j != gi_)[0]
        kind = 'W' if near >= 68 else 'N'
        ray = LineString([(gx_ - vx * 40, gy_ - vy * 40), (gx_ + vx * 60, gy_ + vy * 60)]).intersection(face)
        if ray.is_empty: continue
        ends = [c for g in (ray.geoms if hasattr(ray, 'geoms') else [ray]) for c in g.coords]
        f = max(ends, key=lambda c: c[0] * vx + c[1] * vy)                     # 最外側牆面
        def foot(kd):
            b = BODY[kd]; nx, ny = f[0] + vx * b['nose_gap'], f[1] + vy * b['nose_gap']; h = b['span'] / 2 + 3
            return (nx, ny), Polygon([(nx + vx * s - vy * t, ny + vy * s + vx * t) for s, t in ((0, -6), (b['L'] * 0.35, -h), (b['L'] * 0.72, -h), (b['L'], -8), (b['L'], 8), (b['L'] * 0.72, h), (b['L'] * 0.35, h), (0, 6))])
        nose, fp = foot(kind)
        if any(fp.intersects(u) for u in used) or fp.intersects(face):
            kind = 'N'; nose, fp = foot(kind)
            if any(fp.intersects(u) for u in used) or fp.intersects(face): continue
        used.append(fp); b = BODY[kind]
        d = (-vx, -vy); port = (-d[1], d[0])                                   # 機鼻方向與左舷
        sd = b['side']
        ray = LineString([(f[0] + port[0] * sd - vx * 30, f[1] + port[1] * sd - vy * 30), (f[0] + port[0] * sd + vx * 40, f[1] + port[1] * sd + vy * 40)]).intersection(face)
        ends = [c for g in (ray.geoms if hasattr(ray, 'geoms') else [ray]) for c in g.coords] if not ray.is_empty else []
        w_ = max(ends, key=lambda c: c[0] * vx + c[1] * vy) if ends else (f[0] + port[0] * sd, f[1] + port[1] * sd)
        R_ = (w_[0] + vx * 6.0, w_[1] + vy * 6.0)
        k.fixed_link(fb, (w_[0] - vx * 1.0, w_[1] - vy * 1.0), (R_[0] - vx * 2.0, R_[1] - vy * 2.0), z=6.6)
        off = b['r'] + 2.75
        C_ = (nose[0] + vx * b['door'] + port[0] * off, nose[1] + vy * b['door'] + port[1] * off)
        C.bridge_to(fb, R_, retract(R_, C_, len(stands)), (-port[0], -port[1])); nbr += 1
        # 標線：導入線、停止線、機位安全線
        hs = b['span'] / 2 + 3.5; px, py = -vy, vx; lead = b['L'] + (22 if kind == 'W' else 48)
        tail = LineString([(nose[0] + vx * b['L'] * 0.6, nose[1] + vy * b['L'] * 0.6), (nose[0] + vx * (b['L'] + 120), nose[1] + vy * (b['L'] + 120))]).intersection(lane)
        if not tail.is_empty: lead = Point(nose).distance(tail) + 0.6         # 導入線接到最近的滑行道中心線（略越過以形成交點）
        leads.append(LineString([(nose[0] - vx * 3, nose[1] - vy * 3), (nose[0] + vx * lead, nose[1] + vy * lead)]))
        line(mk, [(nose[0] + vx * 6 - px * 4, nose[1] + vy * 6 - py * 4), (nose[0] + vx * 6 + px * 4, nose[1] + vy * 6 + py * 4)], 0.5, PWHITE, z=0.13)
        for s in (-hs, hs):
            line(mk, [(nose[0] - vx * 6 + px * s, nose[1] - vy * 6 + py * s), (nose[0] + vx * (b['L'] + 6) + px * s, nose[1] + vy * (b['L'] + 6) + py * s)], 0.25, PRED, z=0.13)
        line(mk, [(nose[0] - vx * 6 - px * hs, nose[1] - vy * 6 - py * hs), (nose[0] - vx * 6 + px * hs, nose[1] - vy * 6 + py * hs)], 0.25, PRED, z=0.13)
        stands.append([round(nose[0], 1), round(nose[1], 1), round(math.degrees(math.atan2(d[0], d[1])), 1), kind])
        service.append('b')                                                    # 空橋機位；地勤設備由遊戲端配置（apronLayout.ts）
    # 遠端機坪（停機坪東側三塊、貨運坪）：不設空橋，只排停放位置
    for a in aprons:
        x0, y0, x1, y1 = a.bounds
        if x0 > 1090 and y1 < 1100:
            for yy in np.arange(y0 + 45, y1 - 40, 84.0): stands.append([round((x0 + x1) / 2 - 33, 1), round(float(yy), 1), 270.0, 'W'])
        elif x0 < 260 and y0 > 900:
            for yy in np.arange(y0 + 60, y1 - 40, 88.0): stands.append([round(x1 - 34, 1), round(float(yy), 1), 90.0, 'W'])
    green, mark_info = airport_markings.draw(C, mk, (C.PYEL, C.PBLK), lines, leads, conc, bld_all, 1, 22.5, exits)
    add(fb.obj('APT_main_Near_JetBridges')); add(mk.obj('APT_main_Near_Markings')); add(N1.obj('APT_main_Near_Facade'))

    # ------------------------------------------------------------------ 照明桿（滑行道燈只輸出座標）
    lt = MB(); nm_ = 0
    for a in aprons:
        x0, y0, x1, y1 = a.bounds
        xs = [x1 - 6] if x0 < 400 else ([x0 + 6] if x0 < 1000 else [])         # 停機坪的陸側邊緣
        for x in xs:
            for yy in np.arange(y0 + 45, y1 - 20, 88.0):
                q = Point(x, float(yy))
                if a.contains(q) and not face.buffer(2).contains(q) and not any(u.buffer(2).contains(q) for u in used): flood_mast(lt, x, float(yy), H=28.0); nm_ += 1
    blue = airport_markings.edge_lights(taxi, apron_all, sbox(24, -1500, 1284, 1500), 22.5)
    add(lt.obj('APT_main_Near_Lights'))
    for o in objs.values():
        for p in o.data.polygons: p.use_smooth = False
    root['service'] = ''.join(service + ['r'] * (len(stands) - len(service)))    # 每個機位的作業方式：b＝空橋、r＝遠端機位
    root['stands'] = json.dumps(stands, separators=(',', ':')); root['exits'] = json.dumps(exits, separators=(',', ':'))
    root['vacant'] = json.dumps([i for i in range(len(stands)) if not occupied(i)], separators=(',', ':'))
    root['rect'] = json.dumps([24, -1500, 1284, 1500], separators=(',', ':'))
    root['taxi_edge'] = json.dumps(blue, separators=(',', ':')); root['taxi_centre'] = json.dumps(green, separators=(',', ':'))

    for key, v in near_extra.items(): root[key] = json.dumps(v, separators=(',', ':'))
    info = {'gates': nbr, 'stands': len(stands), 'stands_W': sum(s[3] == 'W' for s in stands), 'landside': land['stats'], 'masts': nm_, 'taxi_lights': len(blue) // 2, **mark_info, 'exits': exits}
    return root, objs, info