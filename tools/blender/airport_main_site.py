# 主機場（桃園國際機場 05L/23R 側）場站：由 build_airport_kit.py（v06）匯入並呼叫 build(globals())
# 資料：tools/blender/data/airport_layout_main_osm.json（© OpenStreetMap contributors，ODbL 1.0，
#       由 tools/blender/data/make_airport_layout_main.py 產生）；點 = [cross, along] = Blender (x, y)。
# 相依：shapely（鋪面、道路聯集與三角化），與 bpy 裝在同一個 Python 環境。
#
# 節點（遊戲端 src/scene/mainAirport.ts 依名稱取用）：
#   APT_Site_main（空物件，extras：stands＝停放客機位置 JSON、exits＝連接道穿過跑道旁 75 m 線的 along 座標 JSON）
#     Collider_APT_main_*      建物、塔台、棚廠、鋪面（遠近都顯示）
#     APT_main_Near_*          空橋、地勤車、車輛、標線、燈具、立面細部（依畫質只在近距離顯示）
#   APT_acft_N、APT_acft_W     停放客機（窄體／廣體，虛構塗裝，機鼻朝 Blender +Y；尾翼與發動機罩為獨立材質供實例著色）
#
# 資料可信度：平面輪廓、登機門、滑行道、停機坪、道路、新塔台高度（65 m）取自 OSM；
#   第三航廈屋頂 414 × 242 m、長邊波峰波谷、短邊雙向斜弧面取自公開報導（聯合新聞網，2026）；
#   其餘樓高、立面分割、屋頂形式、空橋與地勤配置為依公開外觀印象推估（需驗證）。
import json, math, os
from types import SimpleNamespace
import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box as sbox
from shapely.ops import unary_union

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'airport_layout_main_osm.json')
BODY = {'N': dict(L=37.6, span=35.8, r=1.98, z=3.55, door=5.2, nose_gap=22.0, side=15.0),      # A320 級（尺寸為公開規格概略值）
        'W': dict(L=66.8, span=64.8, r=2.98, z=5.1, door=7.6, nose_gap=24.0, side=19.0)}       # A350-900 級


def build(K):
    k = SimpleNamespace(**K)
    bpy, MB, mat, save, UVS, MATS, I = k.bpy, k.MB, k.mat, k.save, k.UVS, k.MATS, k.I
    GLASS, CONC, ROOF, STEEL, ACCENT, DARK, RUBBER, WARN, BRIDGE = k.GLASS, k.CONC, k.ROOF, k.STEEL, k.ACCENT, k.DARK, k.RUBBER, k.WARN, k.BRIDGE
    APRON, PWHITE, PRED, GSEW = k.APRON, k.PWHITE, k.PRED, k.GSEW
    clean, building, line, place_v, flood_mast = k.clean, k.building, k.line, k.place_v, k.flood_mast
    rng = np.random.default_rng(2612)                                          # 獨立亂數：不影響既有場站
    D = json.load(open(DATA, encoding='utf-8'))['main']

    # ------------------------------------------------------------------ 材質
    def asphalt_maps(R=512):
        """瀝青道面：細粒雜訊、縱向修補帶與零星裂縫，一格 16 m"""
        U, V = k.grid(R, 16.0, 16.0)
        n = rng.random((R, R)).astype(np.float32) * 0.05
        n += np.kron(rng.random((R // 32, R // 32)).astype(np.float32), np.ones((32, 32), np.float32)) * 0.02
        c = np.zeros((R, R, 3), np.float32); c[:] = [0.36, 0.365, 0.37]; c += n[..., None] - 0.035
        for _ in range(3):                                                    # 修補帶
            x0, w = rng.random() * 16, 0.6 + rng.random() * 1.2
            c[(U - x0) % 16 < w] *= 0.88
        crack = np.zeros((R, R), bool)
        for _ in range(6):
            y = rng.random() * 16; amp = 0.3 + rng.random() * 0.5; ph = rng.random() * 6
            crack |= np.abs(((V - y - amp * np.sin(U * 2 * math.pi / 16 * 2 + ph)) + 8) % 16 - 8) < 0.02
        c[crack] *= 0.6
        return c, k.normal_from_height(np.where(crack, -1.0, 0.0).astype(np.float32) + n * 3, 1.0)

    def aircraft_map(W=2048, H=1024):
        """機身展開圖：上半列窄體、下半列廣體；u＝機鼻→機尾、v＝機腹（0）→機背（1），左右對稱"""
        c = np.zeros((H, W, 3), np.float32); h = H // 2
        for row, key in enumerate(('N', 'W')):
            b = BODY[key]; y0 = row * h; ppm = W / b['L']; hm = math.pi * b['r']; vpm = h / hm
            sub = c[y0:y0 + h]; v = (np.arange(h) + 0.5) / h; u = (np.arange(W) + 0.5) / W
            sub[:] = [0.90, 0.91, 0.92]; sub[v < 0.27] = [0.62, 0.64, 0.67]                  # 機腹灰
            sub[(v > 0.27) & (v < 0.285)] = [0.30, 0.36, 0.45]                                # 腰線
            pitch = 0.533 if key == 'N' else 0.62
            um = u * b['L']; vm = v * hm; wz = 0.565 * hm
            win = (np.abs((um % pitch) - pitch / 2) < 0.13) & (um > 6.2) & (um < b['L'] * 0.80)
            sub[np.ix_(np.abs(vm - wz) < 0.20, win)] = [0.10, 0.12, 0.15]
            doors = (b['door'], b['L'] * 0.76) if key == 'N' else (b['door'], b['L'] * 0.30, b['L'] * 0.60, b['L'] * 0.78)
            for d in doors:                                                    # 艙門框線
                rim = (np.abs(um - d) < 0.55)
                sub[np.ix_((vm > wz - 1.15) & (vm < wz + 0.75), rim)] = [0.55, 0.58, 0.62]
                sub[np.ix_((vm > wz - 1.05) & (vm < wz + 0.65), np.abs(um - d) < 0.44)] = [0.90, 0.91, 0.92]
            ck = (u > 0.030 if key == 'N' else u > 0.022) & (u < (0.062 if key == 'N' else 0.045))
            sub[np.ix_((v > 0.60) & (v < 0.80), ck)] = [0.05, 0.06, 0.08]                    # 駕駛艙窗
        c[0:12, -48:] = [0.03, 0.03, 0.035]                                    # 黑色取樣點（進氣道、輪胎）
        c[16:28, -48:] = [0.70, 0.72, 0.75]                                    # 淺灰取樣點（機翼、尾翼）
        return c

    ac_, an_ = asphalt_maps()
    I.update({'asc': save('T_APT_Asphalt_BaseColor', ac_), 'asn': save('T_APT_Asphalt_Normal', an_, True),
              'acf': save('T_APT_Aircraft_BaseColor', aircraft_map())})
    MATS.extend([mat('M_APT_Asphalt', rough=0.92, base=I['asc'], nrm=I['asn']),                                          # 16
                 mat('M_APT_RoofWhite', (0.88, 0.89, 0.90), 0.25, 0.42, nrm=I['mn']),                                    # 17
                 mat('M_APT_TaxiLight', (0.10, 0.30, 0.95), 0.0, 0.4, emit_rgb=(0.08, 0.30, 1.0), emit_k=2.0),            # 18
                 mat('M_APT_Aircraft', metal=0.15, rough=0.35, base=I['acf']),                                           # 19
                 mat('M_APT_AircraftTint', (1.0, 1.0, 1.0), 0.15, 0.35),                                                 # 20（遊戲端以實例顏色著色）
                 mat('M_APT_CarBlack', (0.05, 0.055, 0.06), 0.3, 0.35)])                                                 # 21
    ASPH, RWHITE, TLIGHT, ACFT, TINT, CARK = range(16, 22)
    UVS.update({ASPH: (16.0, 16.0), RWHITE: (8.0, 8.0)})

    # ------------------------------------------------------------------ 幾何工具
    def tri_mesh(mb, geom, z, mi):
        """平面多邊形（可含洞、可多重）三角化後加入"""
        fs = []; vmap = {}
        def V(p):
            key = (round(p[0], 2), round(p[1], 2))
            if key not in vmap: vmap[key] = mb.bm.verts.new((*key, z))
            return vmap[key]
        for q in (geom.geoms if hasattr(geom, 'geoms') else [geom]):
            if q.geom_type != 'Polygon' or q.area < 1.0: continue
            for t in shapely.constrained_delaunay_triangles(q).geoms:
                co = list(t.exterior.coords)[:3]
                if t.exterior.is_ccw is False: co = co[::-1]
                vs = [V(p) for p in co]
                if len(set(vs)) < 3: continue
                try: f = mb.bm.faces.new(vs)
                except ValueError: continue
                f.material_index = mi; f.normal_update(); fs.append(f)
        mb.tri_uv(fs)

    def beam(mb, p0, p1, w0, w1, mi, side=(1, 0, 0)):
        """兩端尺寸可不同的斜桿：w＝(沿 side 的寬, 另一向的厚)"""
        a, b = k.Vector(p0), k.Vector(p1); ax = (b - a).normalized(); s = k.Vector(side); t = ax.cross(s).normalized()
        ring = lambda c, w: [mb.bm.verts.new(c + s * (sx * w[0] / 2) + t * (sy * w[1] / 2)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        r0, r1 = ring(a, w0), ring(b, w1); fs = []
        for i in range(4):
            f = mb.bm.faces.new((r0[i], r0[(i + 1) % 4], r1[(i + 1) % 4], r1[i])); fs.append(f)
        fs.append(mb.bm.faces.new(r1)); fs.append(mb.bm.faces.new(r0[::-1]))
        for f in fs: f.material_index = mi
        k.bmesh.ops.recalc_face_normals(mb.bm, faces=fs)
        for f in fs: f.normal_update()
        mb.tri_uv(fs)

    def wall(mb, a, b, z0, z1, mi, z0b=None, z1b=None):
        """直立牆面（a→b，外側在右手邊）；z0b/z1b 為 b 端高度"""
        z0b = z0 if z0b is None else z0b; z1b = z1 if z1b is None else z1b
        mb.quad([(a[0], a[1], z0), (b[0], b[1], z0b), (b[0], b[1], z1b), (a[0], a[1], z1)], mi)

    def ring_walls(mb, x0, x1, y0, y1, bands):
        P = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        for i in range(4):
            for z0, z1, m in bands: wall(mb, P[i], P[(i + 1) % 4], z0, z1, m)

    root = bpy.data.objects.new('APT_Site_main', None); k.col.objects.link(root)
    root['version'] = 'v06'
    root['source'] = '© OpenStreetMap contributors（ODbL 1.0），經 Overture Maps 2026-12-16.0 取得'
    root['kit_note'] = '原點＝跑道中點；+X＝航向右側；+Y＝航向（glTF −Z）；遊戲主跑道 3,000 m（實際約 3,660 m）'
    objs = {}
    def add(o, loc=(0, 0, 0), rot=0.0):
        o.location = loc; o.rotation_euler = (0, 0, rot); o.parent = root; o['version'] = 'v06'; objs[o.name] = o; return o

    B = D['buildings']; by_name = {b['name']: b for b in B if b['name']}
    polys = [Polygon(b['poly']).buffer(0) for b in B]
    CONCOURSE = [i for i, b in enumerate(B) if b['area_m2'] > 18000 and b['class'] is None and b['name'] in (None, '第三航廈北登機廊廳')]

    # ------------------------------------------------------------------ 鋪面：停機坪＋滑行道（聯集後三角化，無重疊面）
    aprons = [Polygon(a['poly']).buffer(0) for a in D['aprons']]
    # 遊戲跑道比實際短：兩端補連接道（實際跑道頭在 ±1,830 m）；平行滑行道在連接道處收尾
    extra = [LineString([(24, -1421), (330, -1421)]), LineString([(24, 1440), (330, 1440)])]
    keep = sbox(24, -1436, 1275, 1455)
    lines = [q for t in D['taxiways'] for q in [LineString(t['line']).intersection(keep)] if q.length > 12] + extra
    taxi = unary_union([q.buffer(12.5, cap_style='flat', quad_segs=3) for q in lines])
    taxi = taxi.buffer(9, quad_segs=3).buffer(-9, quad_segs=3)                  # 交會處圓角
    apron_all = unary_union(aprons).intersection(sbox(24, -1500, 1275, 1490))
    conc = unary_union([taxi, apron_all]).buffer(1.5, join_style='mitre').buffer(-1.5, join_style='mitre').simplify(0.4)
    conc = conc.intersection(sbox(24, -1500, 1275, 1490))
    shoulder = conc.buffer(8.0, quad_segs=2).difference(conc).intersection(sbox(26, -1508, 1284, 1498)).simplify(0.6)
    pave = MB(); tri_mesh(pave, conc, 0.10, APRON); tri_mesh(pave, shoulder, 0.06, ASPH)

    # 陸側道路與停車場
    bld_all = unary_union(polys)
    road = unary_union([LineString(r['line']).buffer(r['w'] / 2 + 0.6, cap_style='round', quad_segs=2) for r in D['roads'] if not r['bridge']])
    park = unary_union([Polygon(p).buffer(0) for p in D['parking']])
    land = unary_union([road, park]).difference(conc.buffer(8.0)).difference(bld_all.buffer(0.5)).simplify(0.4)
    tri_mesh(pave, land, 0.05, ASPH)
    add(pave.obj('Collider_APT_main_Pavement'))

    # ------------------------------------------------------------------ 標線（近景）
    mk = MB()
    for q in lines:
        for g in (q.geoms if hasattr(q, 'geoms') else [q]): line(mk, list(g.simplify(0.5).coords), 0.35, WARN, z=0.13)
    par = [x for x in (213.0, 322.0)]
    exits = []
    probe = LineString([(75, -1500), (75, 1500)])
    for q in lines:
        g = q.intersection(probe)
        for p in (g.geoms if hasattr(g, 'geoms') else [g]):
            if p.geom_type == 'Point' and all(abs(p.y - e) > 20 for e in exits): exits.append(round(p.y, 1))
    exits.sort()
    for e in exits:                                                            # 跑道等待位置標線（兩實線＋兩虛線的簡化）
        for dx, w in ((0.0, 0.3), (0.9, 0.3)): line(mk, [(90 + dx, e - 14), (90 + dx, e + 14)], w, WARN, z=0.13)
        for dx in (1.8, 2.7):
            for t in np.arange(-13.5, 13, 1.8): line(mk, [(90 + dx, e + t), (90 + dx, e + t + 0.9)], 0.3, WARN, z=0.13)
    for a in D['parking']:                                                     # 停車格線（沿 cross 方向排列）
        P = Polygon(a).buffer(-3)
        if P.is_empty: continue
        x0, y0, x1, y1 = P.bounds
        for yy in np.arange(y0 + 5, y1 - 4, 16.0):
            seg = LineString([(x0, yy), (x1, yy)]).intersection(P)
            for g in (seg.geoms if hasattr(seg, 'geoms') else [seg]):
                if g.length > 10: line(mk, list(g.coords), 0.15, PWHITE, z=0.09)

    # ------------------------------------------------------------------ 第一航廈（211 × 153 m）
    def eave_roof(mb, x0, x1, y0, y1, zf, n, thick, mi, under):
        """沿 y 起伏、x 方向等高的屋面（上、下、四邊封邊）；zf(t)，t∈[-1,1]"""
        ys = [y0 + (y1 - y0) * i / n for i in range(n + 1)]; zs = [zf(-1 + 2 * i / n) for i in range(n + 1)]
        for i in range(n):
            a, b, za, zb = ys[i], ys[i + 1], zs[i], zs[i + 1]
            mb.quad([(x0, a, za), (x1, a, za), (x1, b, zb), (x0, b, zb)], mi)
            mb.quad([(x0, b, zb - thick), (x1, b, zb - thick), (x1, a, za - thick), (x0, a, za - thick)], under)
            mb.quad([(x1, a, za - thick), (x1, b, zb - thick), (x1, b, zb), (x1, a, za)], STEEL)
            mb.quad([(x0, b, zb - thick), (x0, a, za - thick), (x0, a, za), (x0, b, zb)], STEEL)
        mb.quad([(x0, y0, zs[0] - thick), (x1, y0, zs[0] - thick), (x1, y0, zs[0]), (x0, y0, zs[0])], STEEL)
        mb.quad([(x1, y1, zs[-1] - thick), (x0, y1, zs[-1] - thick), (x0, y1, zs[-1]), (x1, y1, zs[-1])], STEEL)

    def landside_deck(mb, near, x0, x1, y_face, d):
        """出境高架車道：橋面、護欄、橋墩、雨遮；d＝離開航廈的 y 方向"""
        yc = y_face + d * 11.0
        mb.box(((x0 + x1) / 2, yc, 6.0), (x1 - x0, 17.0, 0.9), CONC)
        mb.box(((x0 + x1) / 2, yc + d * 8.6, 7.0), (x1 - x0, 0.35, 1.1), CONC)
        for x in np.arange(x0 + 9, x1 - 8, 24.0): mb.box((float(x), yc, 2.8), (1.6, 9.0, 5.6), CONC)
        mb.box(((x0 + x1) / 2, y_face + d * 6.5, 12.2), (x1 - x0 - 12, 12.0, 0.45), RWHITE)
        mb.box(((x0 + x1) / 2, y_face + d * 12.6, 12.0), (x1 - x0 - 12, 0.3, 0.9), ACCENT)
        for x in np.arange(x0 + 14, x1 - 13, 16.0): near.cyl((float(x), y_face + d * 11.5, 9.2), 0.28, 0.28, 5.6, 6, STEEL, cap=False)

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
        landside_deck(T, N1, x0 - 6, x1 + 6, yy + d * 17.0, d)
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
        landside_deck(T, N1, x0 + 4, x1 - 4, yy + d * 2.0, d)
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
        if not r['bridge']: continue
        g = LineString(r['line']).simplify(1.5); L = g.length; w = r['w'] + 3.0
        pts = list(g.coords); acc = 0.0
        ht = lambda s: 6.6 * min(1.0, s / 70.0, (L - s) / 70.0) + 0.15
        for (ax, ay), (bx, by) in zip(pts[:-1], pts[1:]):
            l = math.hypot(bx - ax, by - ay); n = max(1, int(l / 40)); nx, ny = -(by - ay) / l, (bx - ax) / l
            for i in range(n):
                sa, sb = l * i / n, l * (i + 1) / n; za, zb = ht(acc + sa), ht(acc + sb)
                p = (ax + (bx - ax) * sa / l, ay + (by - ay) * sa / l); q = (ax + (bx - ax) * sb / l, ay + (by - ay) * sb / l)
                T.quad([(p[0] - nx * w / 2, p[1] - ny * w / 2, za), (q[0] - nx * w / 2, q[1] - ny * w / 2, zb), (q[0] + nx * w / 2, q[1] + ny * w / 2, zb), (p[0] + nx * w / 2, p[1] + ny * w / 2, za)][::-1 if (q[0] - p[0]) * ny - (q[1] - p[1]) * nx > 0 else 1], ASPH)
                for s in (-1, 1):
                    e0 = (p[0] + s * nx * w / 2, p[1] + s * ny * w / 2); e1 = (q[0] + s * nx * w / 2, q[1] + s * ny * w / 2)
                    beam(T, (*e0, za - 0.1), (*e1, zb - 0.1), (0.4, 1.9), (0.4, 1.9), CONC, side=(nx, ny, 0))
                if za > 3: T.box((p[0], p[1], za / 2 - 0.5), (1.8, 5.0, za - 1.0), CONC, rotz=math.atan2(by - ay, bx - ax))
            acc += l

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

    # ------------------------------------------------------------------ 登機門：空橋、機位標線、地勤車、停放客機
    face = unary_union([polys[i] for i in CONCOURSE]); fb = MB(); gse = MB(); stands = []; used = []
    core = unary_union([polys[i] for i in (0, 1, 2)]).buffer(20)
    G = [g['at'] for g in D['gates']]
    def bridge_to(R, C, d):
        """空橋：旋轉台 R → 機艙門頭 C（d＝指向機身的單位向量），兩節通道、驅動輪架"""
        dx, dy = C[0] - R[0], C[1] - R[1]; L = math.hypot(dx, dy); ang = math.atan2(dy, dx); ux, uy = dx / L, dy / L
        zA, zB = 6.6, 5.2; pitch = math.atan2(zA - zB, L)
        fb.cyl((*R, 2.4), 1.0, 1.0, 4.8, 8, CONC, cap=False); fb.cyl((*R, 6.6), 2.7, 2.7, 3.6, 8, BRIDGE); fb.cyl((*R, 8.5), 2.9, 2.9, 0.25, 8, STEEL)
        for (s0, s1, w, h) in ((2.0, L * 0.55, 3.7, 3.3), (L * 0.48, L - 1.6, 3.3, 2.9)):
            m = (s0 + s1) / 2; z = zA + (zB - zA) * m / L
            fb.box((R[0] + ux * m, R[1] + uy * m, z), (s1 - s0, w, h), BRIDGE, rotz=ang, roty=pitch)
            fb.box((R[0] + ux * m, R[1] + uy * m, z + 0.2), (s1 - s0 - 0.6, w + 0.06, 0.8), GLASS, rotz=ang, roty=pitch)
        da = math.atan2(d[1], d[0])
        fb.box((*C, zB), (3.8, 4.2, 3.3), BRIDGE, rotz=da); fb.box((*C, zB + 1.75), (4.0, 4.4, 0.25), STEEL, rotz=da)
        fb.box((C[0] + d[0] * 2.1, C[1] + d[1] * 2.1, zB + 0.05), (0.9, 3.2, 2.9), DARK, rotz=da)
        m = L * 0.72; q = (R[0] + ux * m, R[1] + uy * m); z = zA + (zB - zA) * 0.72 - 1.5
        for s in (-1.2, 1.2): fb.box((q[0] - uy * s, q[1] + ux * s, z / 2 + 0.4), (0.45, 0.45, z - 0.8), STEEL, rotz=ang)
        fb.box((*q, 1.0), (1.5, 3.3, 0.8), WARN, rotz=ang)
        for s in (-1.3, 1.3): fb.box((q[0] - uy * s, q[1] + ux * s, 0.5), (1.0, 0.45, 1.0), RUBBER, rotz=ang)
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
        bridge_to(R_, C_, (-port[0], -port[1])); nbr += 1
        # 標線：導入線、停止線、機位安全線
        hs = b['span'] / 2 + 3.5; px, py = -vy, vx; lead = b['L'] + (22 if kind == 'W' else 48)
        line(mk, [(nose[0] - vx * 3, nose[1] - vy * 3), (nose[0] + vx * lead, nose[1] + vy * lead)], 0.35, WARN, z=0.13)
        line(mk, [(nose[0] + vx * 6 - px * 4, nose[1] + vy * 6 - py * 4), (nose[0] + vx * 6 + px * 4, nose[1] + vy * 6 + py * 4)], 0.5, PWHITE, z=0.13)
        for s in (-hs, hs):
            line(mk, [(nose[0] - vx * 6 + px * s, nose[1] - vy * 6 + py * s), (nose[0] + vx * (b['L'] + 6) + px * s, nose[1] + vy * (b['L'] + 6) + py * s)], 0.25, PRED, z=0.13)
        line(mk, [(nose[0] - vx * 6 - px * hs, nose[1] - vy * 6 - py * hs), (nose[0] - vx * 6 + px * hs, nose[1] - vy * 6 + py * hs)], 0.25, PRED, z=0.13)
        stands.append([round(nose[0], 1), round(nose[1], 1), round(math.degrees(math.atan2(d[0], d[1])), 1), kind])
        if abs(vx) > 0.75:                                                     # 地勤車（車身沿 X 軸；放在右舷）
            f_ = 1 if vx > 0 else -1; q = -port[1]
            at = lambda s, t: (nose[0] + vx * s, nose[1] + q * t)
            place_v(gse, 'tug', *at(-5.0, 0.0), f_)
            place_v(gse, 'belt', *at(b['L'] * 0.70, b['r'] + 4.6), -f_)
            m = len(stands) % 4
            if m == 0: place_v(gse, 'cart', *at(b['L'] * 0.70, b['r'] + 9.0), -f_)
            elif m == 1: place_v(gse, 'catering', *at(b['L'] * 0.22, b['r'] + 6.0), f_)
            elif m == 2: place_v(gse, 'fuel', *at(b['L'] * 0.42, b['span'] * 0.30), f_)
    # 遠端機坪（停機坪東側三塊、貨運坪）：不設空橋，只排停放位置
    for a in aprons:
        x0, y0, x1, y1 = a.bounds
        if x0 > 1090 and y1 < 1100:
            for yy in np.arange(y0 + 45, y1 - 40, 84.0): stands.append([round((x0 + x1) / 2 - 33, 1), round(float(yy), 1), 270.0, 'W'])
        elif x0 < 260 and y0 > 900:
            for yy in np.arange(y0 + 60, y1 - 40, 88.0): stands.append([round(x1 - 34, 1), round(float(yy), 1), 90.0, 'W'])
    add(fb.obj('APT_main_Near_JetBridges')); add(mk.obj('APT_main_Near_Markings')); add(gse.obj('APT_main_Near_GSE')); add(N1.obj('APT_main_Near_Facade'))

    # ------------------------------------------------------------------ 車輛（停車場與車道）
    cars = MB(); paints = [GSEW, GSEW, GSEW, CARK, CARK, STEEL, ACCENT, PRED, WARN]
    def car(x, y, a):
        c_, s_ = math.cos(a), math.sin(a); mi = paints[int(rng.integers(len(paints)))]
        P = lambda u, v, z: cars.bm.verts.new((x + u * c_ - v * s_, y + u * s_ + v * c_, z))
        def frustum(l0, w0, z0, l1, w1, z1, o1, m, mt):
            b = [P(sx * l0 / 2, sy * w0 / 2, z0) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            t = [P(o1 + sx * l1 / 2, sy * w1 / 2, z1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            fs = [cars.bm.faces.new((b[i], b[(i + 1) % 4], t[(i + 1) % 4], t[i])) for i in range(4)] + [cars.bm.faces.new(t)]
            for f in fs: f.material_index = m; f.normal_update()
            fs[-1].material_index = mt; cars.tri_uv(fs)
        frustum(4.5, 1.8, 0.3, 4.4, 1.7, 0.95, 0.0, mi, mi); frustum(2.7, 1.6, 0.95, 1.7, 1.35, 1.45, -0.15, CARK, mi)
    slots = []                                                                 # 全部停車格先列出再抽樣，各停車場占用率一致
    for a in D['parking']:
        P = Polygon(a).buffer(-3).difference(bld_all.buffer(3))
        if P.is_empty: continue
        x0, y0, x1, y1 = P.bounds
        slots += [(float(xx), float(yy + s)) for yy in np.arange(y0 + 5, y1 - 4, 16.0) for s in (-2.8, 2.8)
                  for xx in np.arange(x0 + 2, x1 - 1, 2.7) if P.contains(Point(xx, yy + s))]
    ncar = min(900, int(len(slots) * 0.6))
    for i in rng.permutation(len(slots))[:ncar]: car(*slots[i], math.pi / 2 + (math.pi if rng.random() < 0.5 else 0))
    add(cars.obj('APT_main_Near_Cars'))

    # ------------------------------------------------------------------ 照明桿與滑行道邊燈
    lt = MB(); nm_ = 0
    for a in aprons:
        x0, y0, x1, y1 = a.bounds
        xs = [x1 - 6] if x0 < 400 else ([x0 + 6] if x0 < 1000 else [])         # 停機坪的陸側邊緣
        for x in xs:
            for yy in np.arange(y0 + 45, y1 - 20, 88.0):
                q = Point(x, float(yy))
                if a.contains(q) and not face.buffer(2).contains(q) and not any(u.buffer(2).contains(q) for u in used): flood_mast(lt, x, float(yy), H=28.0); nm_ += 1
    ring = taxi.buffer(1.6).boundary; clear = apron_all.buffer(4); nl = 0
    for g in (ring.geoms if hasattr(ring, 'geoms') else [ring]):
        for s in np.arange(10, g.length, 42.0):
            q = g.interpolate(float(s))
            if q.x < 34 or clear.contains(q): continue
            lt.cyl((q.x, q.y, 0.42), 0.28, 0.12, 0.6, 5, TLIGHT, cap=False); nl += 1
    add(lt.obj('APT_main_Near_Lights'))
    for o in objs.values():
        for p in o.data.polygons: p.use_smooth = False
    root['stands'] = json.dumps(stands, separators=(',', ':')); root['exits'] = json.dumps(exits, separators=(',', ':'))

    # ------------------------------------------------------------------ 停放客機（虛構塗裝）
    def airliner(key):
        b = BODY[key]; mb = MB(); uv = mb.uv; L, r, zc = b['L'], b['r'], b['z']; row = 0.0 if key == 'N' else 0.5
        GREY, BLACK = (1 - 12 / 1024, 11 / 512), (1 - 12 / 1024, 3 / 512)
        def face_(pts, mi, uvs):
            f = mb.bm.faces.new([mb.bm.verts.new(p) if not hasattr(p, 'co') else p for p in pts]); f.material_index = mi; f.normal_update()
            for l, t in zip(f.loops, uvs if isinstance(uvs, list) else [uvs] * len(pts)): l[uv].uv = t
            return f
        S = [(0.0, .03, -.18), (.010, .30, -.15), (.026, .54, -.11), (.052, .78, -.06), (.085, .94, -.02), (.125, 1, 0), (.60, 1, 0), (.70, .95, .05), (.79, .80, .19), (.87, .58, .36), (.94, .34, .50), (1.0, .10, .62)]
        n = 14; rings = []
        for t, q, dz in S:
            rings.append([mb.bm.verts.new((math.cos(-math.pi / 2 + 2 * math.pi * j / n) * r * q, -t * L, zc + r * dz + math.sin(-math.pi / 2 + 2 * math.pi * j / n) * r * q)) for j in range(n)])
        vv = lambda j: row + 0.5 * min(max((j if j <= n / 2 else n - j) / (n / 2), 0.004), 0.996)
        for i in range(len(S) - 1):
            for j in range(n):
                f = face_([rings[i][j], rings[i + 1][j], rings[i + 1][(j + 1) % n], rings[i][(j + 1) % n]], ACFT,
                          [(S[i][0], vv(j)), (S[i + 1][0], vv(j)), (S[i + 1][0], vv(j + 1)), (S[i][0], vv(j + 1))]); f.smooth = True
        def surf(secs, mi, uvs, flip=False):
            """翼面：secs＝[(前緣點, 後緣點, 厚度, 厚度方向)]，菱形剖面"""
            rs = []
            for le, te, th, up in secs:
                le, te, up = k.Vector(le), k.Vector(te), k.Vector(up); m = le.lerp(te, 0.35)
                rs.append([le, m + up * th / 2, te, m - up * th / 2])
            for a, c in zip(rs[:-1], rs[1:]):
                for j in range(4):
                    q = [a[j], a[(j + 1) % 4], c[(j + 1) % 4], c[j]]
                    face_(q[::-1] if flip else q, mi, uvs)
            q = rs[-1]; face_(q[::-1] if flip else q, mi, uvs)
        hs = b['span'] / 2; W = key == 'W'
        yr = -L * (0.335 if W else 0.355); cr = L * (0.185 if W else 0.19)
        for s in (-1, 1):
            zw = zc - r * 0.62; dih = math.tan(math.radians(6.0)); le = math.tan(math.radians(33 if W else 27))
            def sec(x, ch, th): return ((s * x, yr - x * le, zw + x * dih), (s * x, yr - x * le - ch, zw + x * dih - 0.02 * ch), th, (0, 0, 1))
            tip = sec(hs * 0.955, cr * 0.17, 0.25); wl = 2.0 if not W else 2.4
            kink = hs * 0.36; ck = cr - kink * le + kink * 0.04
            cap = ((s * hs, yr - hs * le - 0.6, zw + hs * dih + wl), (s * hs, yr - hs * le - 0.6 - cr * 0.09, zw + hs * dih + wl), 0.1, (s, 0, 0.2))
            surf([sec(r * 0.4, cr, cr * 0.13), sec(kink, ck, ck * 0.11), tip], ACFT, GREY, flip=s < 0)
            surf([(tip[0], tip[1], 0.22, (s * 0.7, 0, 0.7)), cap], TINT, (0.5, 0.5), flip=s < 0)
            ty = -L * 0.875; th_ = hs * 0.36
            surf([((s * 0.3, ty, zc + r * 0.55), (s * 0.3, ty - L * 0.095, zc + r * 0.55), 0.5, (0, 0, 1)),
                  ((s * th_, ty - th_ * 0.62, zc + r * 0.55 + th_ * 0.1), (s * th_, ty - th_ * 0.62 - L * 0.035, zc + r * 0.55 + th_ * 0.1), 0.15, (0, 0, 1))], ACFT, GREY, flip=s < 0)
            # 發動機：外罩（著色）、進氣口（黑）、噴嘴、派龍
            ex = hs * (0.325 if W else 0.32); re = 1.75 if W else 1.18; Le = 5.6 if W else 4.2
            ey = yr - ex * le + Le * 0.62; ez = zw + ex * dih - re * 1.18; m = 12
            prof = [(0.0, 0.86), (0.05, 0.97), (0.35, 1.0), (0.80, 0.80), (1.0, 0.62)]
            er = [[mb.bm.verts.new((s * ex + math.cos(2 * math.pi * j / m) * re * q, ey - t * Le, ez + math.sin(2 * math.pi * j / m) * re * q)) for j in range(m)] for t, q in prof]
            for i in range(len(prof) - 1):
                for j in range(m):
                    f = face_([er[i][j], er[i + 1][j], er[i + 1][(j + 1) % m], er[i][(j + 1) % m]], TINT if i < 3 else ACFT, GREY); f.smooth = True
            for q, (yy, rr) in ((1, (ey - Le * 0.12, re * 0.87)), (-1, (ey - Le * 0.98, re * 0.62))):
                c_ = [(s * ex + math.cos(2 * math.pi * j / m) * rr, yy, ez + math.sin(2 * math.pi * j / m) * rr) for j in range(m)]
                face_(c_ if q < 0 else c_[::-1], ACFT, BLACK)
            surf([((s * ex, ey - Le * 0.25, ez + re * 0.8), (s * ex, ey - Le * 1.15, ez + re * 0.7), 0.5, (1, 0, 0)), ((s * ex, ey - Le * 0.75, ez + re * 1.3), (s * ex, ey - Le * 1.35, ez + re * 1.2), 0.4, (1, 0, 0))], ACFT, GREY)
        # 垂直尾翼（著色）
        hv = L * (0.118 if W else 0.150); fy = -L * 0.815; zf = zc + r * 0.86
        surf([((0, fy, zf), (0, fy - L * 0.140, zf - r * 0.1), 0.55, (1, 0, 0)), ((0, fy - hv * 0.98, zf + hv), (0, fy - hv * 0.98 - L * 0.050, zf + hv), 0.18, (1, 0, 0))], TINT, (0.5, 0.5))
        # 起落架
        def wheel(x, y, rr, w):
            c = [[(x + q * w / 2, y + math.cos(2 * math.pi * j / 8) * rr, rr + math.sin(2 * math.pi * j / 8) * rr) for j in range(8)] for q in (-1, 1)]
            for j in range(8): face_([c[0][j], c[1][j], c[1][(j + 1) % 8], c[0][(j + 1) % 8]][::-1], ACFT, BLACK)
            face_(c[0], ACFT, BLACK); face_(c[1][::-1], ACFT, BLACK)
        def strut(x, y, z1, w):
            q = [(x - w, y - w), (x + w, y - w), (x + w, y + w), (x - w, y + w)]
            for j in range(4):
                a, c = q[j], q[(j + 1) % 4]; face_([(*a, 0.4), (*c, 0.4), (*c, z1), (*a, z1)], ACFT, GREY)
        rr = 0.68 if W else 0.56
        for q in (-0.32, 0.32): wheel(q, -L * 0.115, rr * 0.75, 0.24)
        strut(0, -L * 0.115, zc - r * 0.8, 0.10)
        for s in (-1, 1):
            gx = (5.3 if W else 3.8) * s; gy = -L * (0.535 if W else 0.51)
            for dy in ((-0.95, 0.95) if W else (0.0,)):
                for q in (-0.5, 0.5): wheel(gx + q, gy + dy, rr, 0.4)
            strut(gx, gy, zc - r * 0.5, 0.16)
        k.bmesh.ops.triangulate(mb.bm, faces=[f for f in mb.bm.faces if len(f.verts) > 4])
        smooth = [f.smooth for f in mb.bm.faces]
        o = mb.obj(f'APT_acft_{key}')
        for p, s in zip(o.data.polygons, smooth): p.use_smooth = s
        o['kit_note'] = '停放客機（虛構塗裝）：原點在機鼻投影地面點，機鼻朝 +Y（glTF −Z）'; o['version'] = 'v06'
        return o
    acft = {key: airliner(key) for key in ('N', 'W')}
    info = {'gates': nbr, 'stands': len(stands), 'stands_W': sum(s[3] == 'W' for s in stands), 'cars': ncar, 'masts': nm_, 'taxi_lights': nl, 'exits': exits}
    return root, objs, acft, info
