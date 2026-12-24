# 機場場站共用工具：材質、幾何、空橋、車輛、停放客機（v07 由 airport_main_site.py 抽出）
# 由 build_airport_kit.py 呼叫 make(globals(), rng) 一次；主機場（airport_main_site.py）與其他五座機場
# （airport_regional_site.py）共用同一份材質索引與零件，遊戲端因此也共用貼圖與材質。
# 座標：Blender (x, y) = (cross, along)；1 單位 = 1 m
import math
from types import SimpleNamespace
import numpy as np
import shapely
from shapely.geometry import Point, Polygon

BODY = {'N': dict(L=37.6, span=35.8, r=1.98, z=3.55, door=5.2, nose_gap=22.0, side=15.0),      # A320 級（尺寸為公開規格概略值）
        'W': dict(L=66.8, span=64.8, r=2.98, z=5.1, door=7.6, nose_gap=24.0, side=19.0)}       # A350-900 級


def occupied(i):
    """第 i 個機位是否停放客機：與遊戲端 airportSite.ts 的 planParkedAircraft() 同一雜湊（單元測試核對 extras.vacant）。
    空機位不放地勤設備，空橋收回"""
    return (((i + 17) * 2654435761) & 0xFFFFFFFF) % 1000 / 1000 < 0.75


def retract(R, C, i):
    """空橋端點：有飛機時接艙門，空機位時收回到約六成長度"""
    return C if occupied(i) else (R[0] + (C[0] - R[0]) * 0.62, R[1] + (C[1] - R[1]) * 0.62)


def make(K, rng):
    k = SimpleNamespace(**K)
    bpy, MB, mat, save, UVS, MATS, I = k.bpy, k.MB, k.mat, k.save, k.UVS, k.MATS, k.I
    GLASS, CONC, ROOF, STEEL, ACCENT, DARK, RUBBER, WARN, BRIDGE = k.GLASS, k.CONC, k.ROOF, k.STEEL, k.ACCENT, k.DARK, k.RUBBER, k.WARN, k.BRIDGE
    APRON, PWHITE, PRED, GSEW = k.APRON, k.PWHITE, k.PRED, k.GSEW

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

    def stone_maps(R=512):
        """花崗岩／大理石掛板：1.2 × 0.9 m 分割、灰白底帶淡紋，一格 7.2 m"""
        U, V = k.grid(R, 7.2, 7.2)
        vein = np.zeros((R, R), np.float32)
        for _ in range(7):
            a, b, ph, w = rng.integers(1, 4), rng.integers(1, 4), rng.random() * 6.28, 0.5 + rng.random()
            vein += np.exp(-np.abs(np.sin((U * a + V * b) * 2 * math.pi / 7.2 + ph + 1.4 * np.sin(V * 2 * math.pi / 7.2 * math.ceil(w) + ph))) * 14).astype(np.float32) * 0.5
        c = np.zeros((R, R, 3), np.float32); c[:] = [0.74, 0.73, 0.71]
        tone = rng.random((8, 6)).astype(np.float32)[(V // 0.9).astype(int) % 8, (U // 1.2).astype(int) % 6]
        c += (tone * 0.07 - 0.035)[..., None] - np.clip(vein, 0, 1)[..., None] * 0.10 + (rng.random((R, R)).astype(np.float32) * 0.025)[..., None]
        joint = ((U % 1.2) < 0.02) | ((V % 0.9) < 0.02); c[joint] *= 0.72
        return c, k.normal_from_height(np.where(joint, -1.0, 0.0).astype(np.float32), 1.2)

    def brick_maps(R=512):
        """紅磚面磚：0.24 × 0.075 m 順砌，一格 2.4 m"""
        U, V = k.grid(R, 2.4, 2.4); row = (V // 0.075).astype(int); u = (U + (row % 2) * 0.12) % 2.4; cx = (u // 0.24).astype(int)
        tone = rng.random((32, 10)).astype(np.float32)[row % 32, cx % 10]
        c = np.zeros((R, R, 3), np.float32); c[:] = [0.56, 0.27, 0.20]; c *= (0.82 + 0.32 * tone)[..., None]
        joint = ((u % 0.24) < 0.012) | ((V % 0.075) < 0.010); c[joint] = [0.62, 0.58, 0.53]
        return c, k.normal_from_height(np.where(joint, -1.0, 0.0).astype(np.float32), 1.6)

    ac_, an_ = asphalt_maps()
    I.update({'asc': save('T_APT_Asphalt_BaseColor', ac_), 'asn': save('T_APT_Asphalt_Normal', an_, True),
              'acf': save('T_APT_Aircraft_BaseColor', aircraft_map())})
    MATS.extend([mat('M_APT_Asphalt', rough=0.92, base=I['asc'], nrm=I['asn']),                                          # 16
                 mat('M_APT_RoofWhite', (0.74, 0.75, 0.76), 0.0, 0.85, nrm=I['mn']),                                    # 17
                 mat('M_APT_TaxiLight', (0.10, 0.30, 0.95), 0.0, 0.4, emit_rgb=(0.08, 0.30, 1.0), emit_k=2.0),            # 18
                 mat('M_APT_Aircraft', metal=0.15, rough=0.35, base=I['acf']),                                           # 19
                 mat('M_APT_AircraftTint', (1.0, 1.0, 1.0), 0.15, 0.35),                                                 # 20（遊戲端以實例顏色著色）
                 mat('M_APT_CarBlack', (0.05, 0.055, 0.06), 0.3, 0.35)])                                                 # 21
    ASPH, RWHITE, TLIGHT, ACFT, TINT, CARK = range(16, 22)
    # 以下為 v07 新增材質（亂數接在主機場貼圖之後）
    sc_, sn_ = stone_maps(); rc_, rn_ = brick_maps()
    I.update({'sc': save('T_APT_Stone_BaseColor', sc_), 'sn': save('T_APT_Stone_Normal', sn_, True), 'rc': save('T_APT_Brick_BaseColor', rc_), 'rn': save('T_APT_Brick_Normal', rn_, True)})
    MATS.extend([mat('M_APT_Stone', rough=0.55, base=I['sc'], nrm=I['sn']), mat('M_APT_Brick', rough=0.85, base=I['rc'], nrm=I['rn']),
                 mat('M_APT_Sign', (0.03, 0.12, 0.32), 0.1, 0.4, emi=I['fe'])])      # 22～24（招牌：日間深藍字，夜間由遊戲端開啟內照）
    STONE, BRICK, SIGN = 22, 23, 24
    MATS.extend([mat('M_APT_PaintYellow', (0.74, 0.47, 0.045), 0.0, 0.6), mat('M_APT_PaintBlack', (0.022, 0.022, 0.023), 0.0, 0.75)])   # 25、26（v08：滑行道標線與黑邊）
    PYEL, PBLK = 25, 26
    # v10：人行鋪面（表面由遊戲端著色器計算）、樹穴覆土
    MATS.extend([mat('M_APT_Paver', (0.36, 0.33, 0.29), 0.0, 0.88), mat('M_APT_Soil', (0.075, 0.066, 0.040), 0.0, 0.95)])      # 27、28
    PAVER, SOIL = 27, 28
    UVS.update({ASPH: (16.0, 16.0), RWHITE: (8.0, 8.0), STONE: (7.2, 7.2), BRICK: (2.4, 2.4)})

    # ------------------------------------------------------------------ 幾何工具
    def tri_mesh(mb, geom, z, mi, down=False, min_area=1.0):
        """平面多邊形（可含洞、可多重）三角化後加入"""
        fs = []; vmap = {}
        def V(p):
            key = (round(p[0], 2), round(p[1], 2))
            if key not in vmap: vmap[key] = mb.bm.verts.new((*key, z))
            return vmap[key]
        for q in (geom.geoms if hasattr(geom, 'geoms') else [geom]):
            if q.geom_type != 'Polygon' or q.area < min_area: continue
            for t in shapely.constrained_delaunay_triangles(q).geoms:
                co = list(t.exterior.coords)[:3]
                if t.exterior.is_ccw is down: co = co[::-1]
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
        for x in np.arange(x0 + 9, x1 - 8, 18.0):                                 # 兩側成對的柱：地面層車道從中間通過
            for q in (-7.4, 7.2): mb.box((float(x), yc + d * q, 2.8), (1.1, 0.9, 5.6), CONC)
        mb.box(((x0 + x1) / 2, y_face + d * 5.0, 6.5), (x1 - x0, 5.0, 0.16), PAVER)     # 出境層人行道
        mb.box(((x0 + x1) / 2, y_face + d * 6.5, 12.2), (x1 - x0 - 12, 12.0, 0.45), RWHITE)
        mb.box(((x0 + x1) / 2, y_face + d * 12.6, 12.0), (x1 - x0 - 12, 0.3, 0.9), ACCENT)
        for x in np.arange(x0 + 14, x1 - 13, 16.0): near.cyl((float(x), y_face + d * 11.5, 9.2), 0.28, 0.28, 5.6, 6, STEEL, cap=False)

    def elevated_road(mb, g, w, h=6.6, gap=None):
        """高架道路：橋面、護欄、橋墩；兩端各 70 m 由地面爬升到 h；gap＝(側, y0, y1) 該側在此範圍不設護欄"""
        g = g.simplify(1.5); L = g.length; pts = list(g.coords); acc = 0.0
        ht = lambda s: h * min(1.0, s / 70.0, (L - s) / 70.0) + 0.15
        for (ax, ay), (bx, by) in zip(pts[:-1], pts[1:]):
            l = math.hypot(bx - ax, by - ay); n = max(1, int(l / 40)); nx, ny = -(by - ay) / l, (bx - ax) / l
            for i in range(n):
                sa, sb = l * i / n, l * (i + 1) / n; za, zb = ht(acc + sa), ht(acc + sb)
                p = (ax + (bx - ax) * sa / l, ay + (by - ay) * sa / l); q = (ax + (bx - ax) * sb / l, ay + (by - ay) * sb / l)
                mb.quad([(p[0] - nx * w / 2, p[1] - ny * w / 2, za), (q[0] - nx * w / 2, q[1] - ny * w / 2, zb), (q[0] + nx * w / 2, q[1] + ny * w / 2, zb), (p[0] + nx * w / 2, p[1] + ny * w / 2, za)][::-1 if (q[0] - p[0]) * ny - (q[1] - p[1]) * nx > 0 else 1], ASPH)
                for s in (-1, 1):
                    if gap and s == gap[0] and gap[1] < (p[1] + q[1]) / 2 < gap[2]: continue
                    e0 = (p[0] + s * nx * w / 2, p[1] + s * ny * w / 2); e1 = (q[0] + s * nx * w / 2, q[1] + s * ny * w / 2)
                    beam(mb, (*e0, za - 0.1), (*e1, zb - 0.1), (0.4, 1.9), (0.4, 1.9), CONC, side=(nx, ny, 0))
                if za > 3: mb.box((p[0], p[1], za / 2 - 0.5), (1.8, 5.0, za - 1.0), CONC, rotz=math.atan2(by - ay, bx - ax))
            acc += l

    def ramp(mb, pts, w):
        """高架引道：pts＝[(x, y, z)]，橋面、兩側護欄、離地 2.2 m 以上設橋墩，以下為實心引道牆"""
        P = [k.Vector(p) for p in pts]; tan = []
        for i in range(len(P)):
            a, b = P[max(i - 1, 0)], P[min(i + 1, len(P) - 1)]; t = k.Vector((b.x - a.x, b.y - a.y, 0)).normalized(); tan.append(k.Vector((-t.y, t.x, 0)))
        L = [p + n * (w / 2) for p, n in zip(P, tan)]; R = [p - n * (w / 2) for p, n in zip(P, tan)]; run = 0.0
        up, dn = k.Vector((0, 0, 0.95)), k.Vector((0, 0, -0.75))
        for i in range(len(P) - 1):
            mb.quad([tuple(q + k.Vector((0, 0, 0.06))) for q in (R[i], R[i + 1], L[i + 1], L[i])], ASPH)
            low = min(P[i].z, P[i + 1].z) < 2.2
            ground = lambda q: k.Vector((q.x, q.y, 0.0)); under = (lambda q: ground(q)) if low else (lambda q: q + dn)
            if not low: mb.quad([tuple(q + dn) for q in (L[i], L[i + 1], R[i + 1], R[i])], CONC)
            for A, B, s_ in ((L[i], L[i + 1], 1), (R[i], R[i + 1], -1)):
                q = [under(B), under(A), A + up, B + up]; mb.quad([tuple(v) for v in (q if s_ > 0 else q[::-1])], CONC)
                n = (tan[i] + tan[i + 1]) * 0.5 * (-s_ * 0.3)
                q = [A + up, A + n + up, B + n + up, B + up]; mb.quad([tuple(v) for v in (q if s_ < 0 else q[::-1])], CONC)
                q = [A + n, B + n, B + n + up, A + n + up]; mb.quad([tuple(v) for v in (q if s_ > 0 else q[::-1])], CONC)
            seg = (P[i + 1] - P[i]).length; n = max(1, round(seg / 22))
            for j in range(n):
                c = P[i].lerp(P[i + 1], (j + 0.5) / n)
                if c.z > 2.6: mb.box((c.x, c.y, (c.z - 0.75) / 2), (1.3, 1.3, c.z - 0.75), CONC, rotz=math.atan2(P[i + 1].y - P[i].y, P[i + 1].x - P[i].x))

    def platform(mb, near, x0, x1, y0, y1, z):
        """第三航廈出境平台：橋面、人行道、分隔島、雨遮與柱列（長邊沿 y，航廈在 −x 側）"""
        mb.box(((x0 + x1) / 2, (y0 + y1) / 2, z - 0.45), (x1 - x0, y1 - y0, 0.9), CONC)
        tri_mesh(mb, shapely.box(x0 + 9, y0 + 0.5, x1, y1 - 0.5), z + 0.02, ASPH); tri_mesh(mb, shapely.box(x0, y0 + 0.5, x0 + 9, y1 - 0.5), z + 0.16, PAVER)
        wall(mb, (x0 + 9, y0 + 0.5), (x0 + 9, y1 - 0.5), z, z + 0.16, CONC)
        mb.box((x0 + 20, (y0 + y1) / 2, z + 0.1), (3.0, y1 - y0 - 60, 0.24), PAVER)
        for yy in (y0, y1): mb.box(((x0 + x1) / 2, yy, z + 0.4), (x1 - x0, 0.35, 1.3), CONC)
        for y in np.arange(y0 + 10, y1 - 8, 22.0):
            for q in (2.2, 27.5): mb.box((x0 + q, float(y), (z - 0.9) / 2), (1.3, 1.3, z - 0.9), CONC)
        n = 6; step = (y1 - y0 - 60) / n                                          # 分段張拉式雨遮
        for i in range(n):
            a = y0 + 30 + step * i; mb.box((x0 + 20, a + step / 2, z + 5.4), (9.0, step - 5.0, 0.35), RWHITE); mb.box((x0 + 20, a + step / 2, z + 5.65), (2.0, step - 7.0, 0.3), GLASS)
            for t in (0.14, 0.38, 0.62, 0.86): near.cyl((x0 + 20, a + step * t, z + 2.7), 0.22, 0.22, 5.2, 6, STEEL, cap=False)
        for y in np.arange(y0 + 6, y1 - 4, 14.0):                                 # 人行道車擋
            near.cyl((x0 + 8.4, float(y), z + 0.6), 0.1, 0.1, 0.9, 5, STEEL)

    def portal(mb, x, y, n, w=9.0, h=5.0):
        """穿越建物的車道口：暗色門洞、混凝土框與限高桿；n＝朝外方向 (0, ±1)"""
        a, b = (x - w / 2 * n[1] * -1, y + n[1] * 0.08), (x + w / 2 * n[1] * -1, y + n[1] * 0.08)
        wall(mb, a, b, 0.05, h, DARK)
        for s in (-1, 1): mb.box((x + s * (w / 2 + 0.4), y + n[1] * 0.9, h / 2), (0.8, 1.8, h), CONC)
        mb.box((x, y + n[1] * 0.9, h + 0.5), (w + 1.6, 1.8, 1.0), CONC); mb.box((x, y + n[1] * 1.85, h - 0.35), (w, 0.12, 0.3), WARN)

    def entrance(T, N, x, y, n, w=9.0):
        """入口：玻璃門斗、雨遮、立柱與識別帶；(x, y)＝外牆面、n＝朝外的水平單位向量"""
        ang = math.atan2(n[1], n[0]); at = lambda s, t: (x + n[0] * s - n[1] * t, y + n[1] * s + n[0] * t); g = 0.2
        T.box((*at(1.7, 0), g + 1.75), (3.4, w, 3.5), GLASS, rotz=ang); T.box((*at(1.7, 0), g + 3.6), (3.8, w + 0.5, 0.3), STEEL, rotz=ang)
        T.box((*at(4.2, 0), 4.75), (8.4, w + 9.0, 0.4), RWHITE, rotz=ang); T.box((*at(8.45, 0), 4.75), (0.12, w + 9.0, 0.75), ACCENT, rotz=ang)
        for t in (-w / 2 - 3.0, w / 2 + 3.0): T.cyl((*at(7.2, t), 2.45), 0.26, 0.26, 4.5, 8, STEEL, cap=False)
        for t in np.linspace(-w / 2, w / 2, 7): N.box((*at(3.44, float(t)), g + 1.75), (0.1, 0.12, 3.5), STEEL, rotz=ang)
        for t in (-w * 0.25, w * 0.25): N.box((*at(3.48, t), g + 1.2), (0.06, 2.4, 2.4), DARK, rotz=ang); N.box((*at(3.52, t), g + 1.2), (0.06, 0.08, 2.4), STEEL, rotz=ang)
        for t in np.arange(-w / 2 - 3.5, w / 2 + 3.6, 2.0):                        # 車擋
            if abs(t) > 0.5: N.cyl((*at(10.4, float(t)), g + 0.45), 0.1, 0.1, 0.9, 5, STEEL)

    def link(mb, g, z=5.6, h=3.4):
        """人行連通廊（抬高）：底板、玻璃側牆、頂板；道路從下方通過"""
        extrude(mb, g, z, z + 0.5, CONC, bottom=CONC); extrude(mb, g, z + 0.5, z + h, GLASS); extrude(mb, g.buffer(0.5, join_style='mitre'), z + h, z + h + 0.4, RWHITE, top=ROOF, bottom=RWHITE)

    # ------------------------------------------------------------------ 建築構件（其他五座機場使用）
    def polys_of(g): return [q for q in (g.geoms if hasattr(g, 'geoms') else [g]) if q.geom_type == 'Polygon' and q.area > 0.5]

    def rings_of(q):
        """外環逆時針、內環順時針的頂點序列（牆面外側在行進方向右手邊）"""
        q = shapely.geometry.polygon.orient(q, 1.0)
        return [list(q.exterior.coords)[:-1]] + [list(r.coords)[:-1] for r in q.interiors]

    def extrude(mb, g, z0, z1, side, top=None, bottom=None):
        """平面多邊形（可含洞）垂直擠出；top／bottom 為 None 時不封面"""
        for q in polys_of(g):
            for P in rings_of(q):
                for a, b in zip(P, P[1:] + P[:1]):
                    if math.hypot(b[0] - a[0], b[1] - a[1]) > 0.05: wall(mb, a, b, z0, z1, side)
        if top is not None: tri_mesh(mb, g, z1, top)
        if bottom is not None: tri_mesh(mb, g, z0, bottom, down=True)

    def facade(T, N, g, z0, floors, solid=None, fin=0.0, col=0.0, fin_m=None):
        """依樓層建立外牆。floors＝[(樓高, 型式)]：glass 帷幕、window 水平窗帶、solid 實牆、dock 裝卸口、open 停車場開放樓層。
        每層樓板出挑 0.3 m 的水平線腳；fin＝近景直向鰭片間距、col＝遠景壁柱間距（公尺，0＝不做）。回傳頂面高度"""
        solid = CONC if solid is None else solid; z = z0
        for h, kind in floors:
            top = z + h
            bands = {'glass': [(z, z + 0.35, solid), (z + 0.35, top - 0.55, GLASS), (top - 0.55, top, solid)],
                     'window': [(z, z + 1.0, solid), (z + 1.0, top - 1.2, GLASS), (top - 1.2, top, solid)],
                     'solid': [(z, top, solid)],
                     'dock': [(z, z + 1.1, CONC), (z + 1.1, z + 4.6, DARK), (z + 4.6, z + 4.9, WARN), (z + 4.9, top, BRIDGE)],
                     'open': [(z, z + 1.15, CONC), (z + 1.15, top - 0.5, DARK), (top - 0.5, top, CONC)]}[kind]
            for q in polys_of(g):
                for P in rings_of(q):
                    for a, b in zip(P, P[1:] + P[:1]):
                        L = math.hypot(b[0] - a[0], b[1] - a[1])
                        if L < 0.05: continue
                        for za, zb, m in bands: wall(T, a, b, za, zb, m)
                        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L; nx, ny = uy, -ux; ang = math.atan2(uy, ux)
                        if kind in ('glass', 'window') and L > 3:                 # 樓板線腳
                            T.box(((a[0] + b[0]) / 2 + nx * 0.15, (a[1] + b[1]) / 2 + ny * 0.15, top - 0.2), (L + 0.3, 0.6, 0.4), solid, rotz=ang)
                        if fin and kind == 'glass' and L > fin * 1.5:
                            n = int(L / fin)
                            for i in range(n):
                                t = (i + 0.5) * L / n
                                N.box((a[0] + ux * t + nx * 0.2, a[1] + uy * t + ny * 0.2, (z + top - 0.4) / 2), (0.16, 0.5, h - 0.4), STEEL if fin_m is None else fin_m, rotz=ang)
            z = top
        if col:
            for q in polys_of(g):
                for P in rings_of(q):
                    for a, b in zip(P, P[1:] + P[:1]):
                        L = math.hypot(b[0] - a[0], b[1] - a[1])
                        if L < col * 1.5: continue
                        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L; n = int(L / col)
                        for i in range(n + 1):
                            t = min(max(i * L / n, 0.5), L - 0.5)
                            T.box((a[0] + ux * t + uy * 0.35, a[1] + uy * t - ux * 0.35, (z0 + z) / 2), (0.9, 0.9, z - z0), solid, rotz=math.atan2(uy, ux))
        return z

    def flat_roof(T, N, g, z, rng, parapet=1.1, eave=0.0, m=None, equip=True):
        """平屋頂：eave＞0 時為出挑屋簷板，否則為女兒牆；屋頂散布空調設備"""
        m = ROOF if m is None else m
        if eave > 0:
            s = g.buffer(eave, join_style='mitre'); extrude(T, s, z - 0.15, z + 0.65, RWHITE, top=m, bottom=RWHITE); z += 0.65
        else:
            tri_mesh(T, g, z, m); extrude(T, g.difference(g.buffer(-0.4, join_style='mitre')), z, z + parapet, CONC, top=CONC)
        if not equip: return
        inner = g.buffer(-5.0); n = 0
        if inner.is_empty: return
        x0, y0, x1, y1 = inner.bounds; used = []
        for _ in range(300):
            if n >= max(1, int(g.area / 700)): break
            x, y = rng.uniform(x0, x1), rng.uniform(y0, y1)
            if not inner.contains(Point(x, y)) or any(abs(x - a) < 7 and abs(y - b) < 7 for a, b in used): continue
            used.append((x, y)); n += 1; kind = n % 3
            if kind == 0:
                N.box((x, y, z + 1.0), (4.8, 3.2, 2.0), STEEL)
                for s in (-1.1, 1.1): N.cyl((x + s, y, z + 2.2), 0.85, 0.85, 0.4, 8, DARK)
            elif kind == 1: N.box((x, y, z + 0.9), (3.0, 2.2, 1.8), BRIDGE); N.box((x + 3.4, y, z + 0.6), (3.8, 0.8, 0.8), STEEL)
            else: T.box((x, y, z + 1.6), (4.2, 5.4, 3.2), CONC); T.box((x, y, z + 3.3), (4.6, 5.8, 0.2), ROOF)

    def curve_roof(mb, x0, x1, y0, y1, zf, n, thick, m, under, axis='x'):
        """單向彎曲屋面（上、下、四邊封邊）；axis＝剖面變化的方向；zf(t)，t∈[-1,1]"""
        lo, hi = (x0, x1) if axis == 'x' else (y0, y1); a, b = (y0, y1) if axis == 'x' else (x0, x1)
        us = [lo + (hi - lo) * i / n for i in range(n + 1)]; zs = [zf(-1 + 2 * i / n) for i in range(n + 1)]
        P = (lambda u, v, z: (u, v, z)) if axis == 'x' else (lambda u, v, z: (v, u, z)); rev = 1 if axis == 'x' else -1
        q = lambda pts, mi: mb.quad(pts[::rev], mi)
        for u, w, zu, zw in zip(us[:-1], us[1:], zs[:-1], zs[1:]):
            q([P(u, a, zu), P(w, a, zw), P(w, b, zw), P(u, b, zu)], m)
            q([P(u, b, zu - thick), P(w, b, zw - thick), P(w, a, zw - thick), P(u, a, zu - thick)], under)
            q([P(u, a, zu - thick), P(w, a, zw - thick), P(w, a, zw), P(u, a, zu)], RWHITE)
            q([P(w, b, zw - thick), P(u, b, zu - thick), P(u, b, zu), P(w, b, zw)], RWHITE)
        q([P(lo, b, zs[0] - thick), P(lo, a, zs[0] - thick), P(lo, a, zs[0]), P(lo, b, zs[0])], RWHITE)
        q([P(hi, a, zs[-1] - thick), P(hi, b, zs[-1] - thick), P(hi, b, zs[-1]), P(hi, a, zs[-1])], RWHITE)

    def wall_to(mb, g, z0, ztop, mi, step=6.0):
        """由 z0 升到曲面 ztop(x, y) 的外牆（屋簷下的高窗）"""
        for q in polys_of(g):
            for P in rings_of(q):
                for a, b in zip(P, P[1:] + P[:1]):
                    L = math.hypot(b[0] - a[0], b[1] - a[1]); n = max(1, int(L / step))
                    for i in range(n):
                        p, r = ([a[c] + (b[c] - a[c]) * t for c in (0, 1)] for t in (i / n, (i + 1) / n))
                        wall(mb, p, r, z0, ztop(*p), mi, z1b=ztop(*r))

    def canopy(T, N, x0, x1, y0, y1, z, along='y', step=9.0, m=None):
        """車道雨遮：薄板、識別帶與立柱；along＝長邊方向"""
        T.box(((x0 + x1) / 2, (y0 + y1) / 2, z), (x1 - x0, y1 - y0, 0.45), RWHITE if m is None else m)
        lo, hi = (y0, y1) if along == 'y' else (x0, x1)
        for t in np.arange(lo + 4, hi - 3, step):
            for q in (0.12, 0.88):
                c = (x0 + (x1 - x0) * q, float(t)) if along == 'y' else (float(t), y0 + (y1 - y0) * q)
                N.cyl((*c, z / 2), 0.24, 0.24, z, 6, STEEL, cap=False)

    def corridor(T, N, a, b, w=4.6, z=4.6, h=3.6, legs=True):
        """高架連通道：玻璃側窗、樓板、頂板與支柱；a → b"""
        L = math.hypot(b[0] - a[0], b[1] - a[1]); ang = math.atan2(b[1] - a[1], b[0] - a[0]); c = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        T.box((*c, z + 0.25), (L, w, 0.5), CONC, rotz=ang); T.box((*c, z + h / 2 + 0.2), (L, w - 0.3, h - 0.6), GLASS, rotz=ang); T.box((*c, z + h), (L + 0.6, w + 0.6, 0.35), RWHITE, rotz=ang)
        if legs:
            for t in np.linspace(0.12, 0.88, max(2, int(L / 14) + 1)): T.box((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z / 2), (0.7, w * 0.6, z), CONC, rotz=ang)

    def ctower(name, H, W=6.4, base=(16.0, 12.0)):
        """方形塔身的塔台：基座、直向窗縫、外傾玻璃管制室、環形走道與欄杆、天線與雷達罩（形式為推估，需驗證）"""
        mb = MB(); r8 = math.pi / 8
        mb.box((base[0] / 2 - W / 2, 0, 3.6), (base[0], base[1], 7.2), CONC); mb.box((base[0] / 2 - W / 2, 0, 7.35), (base[0] + 0.8, base[1] + 0.8, 0.3), ROOF)
        for s in (-1, 1): mb.box((base[0] / 2 - W / 2, s * (base[1] / 2 + 0.03), 4.2), (base[0] - 2, 0.06, 2.4), GLASS)
        mb.box((0, 0, H / 2), (W, W, H), CONC)
        for a in range(4):
            c, s = math.cos(a * math.pi / 2), math.sin(a * math.pi / 2)
            mb.box((c * (W / 2 + 0.04), s * (W / 2 + 0.04), H / 2 + 3), (0.08, 1.5, H - 9), GLASS, rotz=a * math.pi / 2)
            for q in (-1, 1): mb.box((c * (W / 2 + 0.1) - s * q * (W / 2 - 0.3), s * (W / 2 + 0.1) + c * q * (W / 2 - 0.3), H / 2), (0.5, 0.6, H), CONC, rotz=a * math.pi / 2)
        def oct_(r0, r1, z0, z1, m, cap=True):
            fs = mb.cyl((0, 0, (z0 + z1) / 2), r0, r1, z1 - z0, 8, m, cap=cap); return fs
        oct_(W * 0.62, W * 0.98, H - 2.2, H, CONC); oct_(W * 0.98, W * 0.98, H, H + 3.0, CONC); oct_(W * 0.985, W * 0.985, H + 0.9, H + 2.2, GLASS, False)
        oct_(W * 1.12, W * 1.12, H + 3.0, H + 3.25, STEEL)
        R = W * 1.08
        for i in range(8):                                                        # 走道欄杆
            a0, a1 = [math.pi / 4 * (i + q) for q in (0, 1)]; p, q = (math.cos(a0) * R, math.sin(a0) * R), (math.cos(a1) * R, math.sin(a1) * R)
            for zz in (0.55, 1.1): beam(mb, (*p, H + 3.25 + zz), (*q, H + 3.25 + zz), (0.06, 0.06), (0.06, 0.06), STEEL, side=(0, 0, 1))
        oct_(W * 0.80, W * 0.96, H + 3.25, H + 7.4, GLASS)
        for i in range(8):
            a = math.pi / 4 * i; beam(mb, (math.cos(a) * W * 0.805, math.sin(a) * W * 0.805, H + 3.25), (math.cos(a) * W * 0.965, math.sin(a) * W * 0.965, H + 7.4), (0.2, 0.2), (0.2, 0.2), STEEL, side=(-math.sin(a), math.cos(a), 0))
        oct_(W * 1.05, W * 1.0, H + 7.4, H + 8.1, RWHITE); oct_(W * 0.55, W * 0.5, H + 8.1, H + 9.0, CONC)
        mb.cyl((W * 0.32, 0, H + 9.6), 0.9, 0.9, 1.2, 10, RWHITE); mb.cyl((W * 0.32, 0, H + 10.5), 0.9, 0.2, 0.6, 10, RWHITE)
        for x, y, h in ((-1.8, 1.2, 5.0), (-1.2, -1.8, 3.6), (0.4, 1.9, 2.8)): mb.box((x, y, H + 9.0 + h / 2), (0.12, 0.12, h), STEEL)
        mb.cyl((-1.8, 1.2, H + 14.2), 0.3, 0.3, 0.45, 8, k.OBST); mb.cyl((0, 0, H + 9.4), 0.5, 0.5, 0.8, 8, k.BEACON)
        return mb.obj(name)

    font = bpy.data.fonts.load(k.FONT) if getattr(k, 'FONT', None) else None

    def sign(mb, text, size, at, n, m=None, depth=0.3):
        """立體字招牌：at＝字串中心底部、n＝朝外的水平單位向量；字型 Noto Sans TC（SIL OFL 1.1）"""
        if font is None: return
        cu = bpy.data.curves.new('sign', 'FONT'); cu.body = text; cu.font = font; cu.size = size; cu.extrude = depth / 2; cu.resolution_u = 1; cu.align_x = 'CENTER'
        o = bpy.data.objects.new('sign', cu); k.col.objects.link(o); bpy.context.view_layer.update()
        me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(o); bpy.data.curves.remove(cu)
        me.materials.clear()
        for q in MATS: me.materials.append(q)
        me.polygons.foreach_set('material_index', [SIGN if m is None else m] * len(me.polygons))
        if not me.uv_layers: me.uv_layers.new(name='UVMap')
        me.uv_layers[0].name = 'UVMap'
        x, y = (-n[1], n[0]), n
        mb.merge(me, k.Matrix(((x[0], 0, y[0], at[0]), (x[1], 0, y[1], at[1]), (0, 1, 0, at[2]), (0, 0, 0, 1))))

    # ------------------------------------------------------------------ 空橋與車輛
    def bridge_to(fb, R, C, d):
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

    paints = [GSEW, GSEW, GSEW, CARK, CARK, STEEL, ACCENT, PRED, WARN]
    def car(cars, rng, x, y, a):
        c_, s_ = math.cos(a), math.sin(a); mi = paints[int(rng.integers(len(paints)))]
        P = lambda u, v, z: cars.bm.verts.new((x + u * c_ - v * s_, y + u * s_ + v * c_, z))
        def frustum(l0, w0, z0, l1, w1, z1, o1, m, mt):
            b = [P(sx * l0 / 2, sy * w0 / 2, z0) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            t = [P(o1 + sx * l1 / 2, sy * w1 / 2, z1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            fs = [cars.bm.faces.new((b[i], b[(i + 1) % 4], t[(i + 1) % 4], t[i])) for i in range(4)] + [cars.bm.faces.new(t)]
            for f in fs: f.material_index = m; f.normal_update()
            fs[-1].material_index = mt; cars.tri_uv(fs)
        frustum(4.5, 1.8, 0.3, 4.4, 1.7, 0.95, 0.0, mi, mi); frustum(2.7, 1.6, 0.95, 1.7, 1.35, 1.45, -0.15, CARK, mi)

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
        o['kit_note'] = '停放客機（虛構塗裝）：原點在機鼻投影地面點，機鼻朝 +Y（glTF −Z）'; o['version'] = 'v09'
        return o
    return SimpleNamespace(PYEL=PYEL, PBLK=PBLK, ASPH=ASPH, RWHITE=RWHITE, TLIGHT=TLIGHT, ACFT=ACFT, TINT=TINT, CARK=CARK, tri_mesh=tri_mesh, beam=beam, wall=wall,
                           ring_walls=ring_walls, eave_roof=eave_roof, landside_deck=landside_deck, bridge_to=bridge_to, car=car, airliner=airliner,
                           STONE=STONE, BRICK=BRICK, SIGN=SIGN, PAVER=PAVER, SOIL=SOIL, ramp=ramp, platform=platform, portal=portal, entrance=entrance, link=link, elevated_road=elevated_road, polys_of=polys_of, rings_of=rings_of, extrude=extrude, facade=facade, flat_roof=flat_roof,
                           curve_roof=curve_roof, wall_to=wall_to, canopy=canopy, corridor=corridor, ctower=ctower, sign=sign)
