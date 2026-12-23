# A350-1000 v15（精細化 F18）：駕駛座椅重建。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v15.py -- <參數>）：
#   python -I build_a350_v15.py <v14 .blend> <輸出 v15 .blend> <貼圖資料夾> <輸出 .glb>
#
# v03 起座椅是五個倒角方塊加兩塊底座。v15 重建 SLX_A350_Cockpit_Seat_L/R 與 SeatBase_L/R 的網格
# （物件名稱、原點、父節點不變，不加貼圖）：
#   1. 坐墊、椅背、頭枕：超橢圓體軟墊，兩側腰托隆起、中央嵌片與縫線凹槽；頭枕有兩支金屬立柱。
#   2. 五點式安全帶：肩帶貼著椅背、腰帶與胯帶貼著坐墊，集中到金屬旋轉扣。
#   3. 扶手：外側放下、內側收起貼在椅背旁。舊版內側扶手與襟翼桿、減速板桿重疊。
#   4. 底座：地板滑軌、滑座、立柱罩與座盤（舊版座墊與底座之間懸空 6.5 cm）、兩支調整桿。
# 另修正側邊控制台：移除懸空的收合桌板（v03 的淺色平板，沒有任何支撐）、把穿過杯架的分割條往前移。
# 尺寸為遊戲用推估（需驗證）；建置時檢查座椅不與中央台、襟翼桿、減速板桿、側邊控制台重疊。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)       # v11 圖集已含此色塊（第 13 格）
FLOOR = 4.45
SEAT_X = 0.52
TILT = math.radians(12)                                # 椅背後傾角（沿用 v03）

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    u = (CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    v = 1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    return u, v


def spow(c, e):
    return math.copysign(abs(c) ** e, c)


class Pad:
    """超橢圓體軟墊。局部座標 a（寬，−1～1）、t（長，−1～1），N 為乘坐面方向。"""

    def __init__(self, centre, u, v, n, hw, hl, ht, bolster=0.0, inset=0.6, grooves=(), exp=4.0):
        self.c, self.u, self.v, self.n = Vector(centre), Vector(u), Vector(v), Vector(n)
        self.hw, self.hl, self.ht = hw, hl, ht
        self.bolster, self.inset, self.grooves, self.exp = bolster, inset, grooves, exp

    def scale(self, t):
        return max(0.0, 1 - abs(t) ** self.exp) ** (1 / self.exp)

    def relief(self, a, t):
        """乘坐面的起伏：兩側隆起、嵌片邊界與橫向縫線凹槽。"""
        k = max(0.0, (abs(a) - self.inset) / (1 - self.inset))
        h = self.bolster * math.sin(math.pi * min(k, 1.0))
        if self.bolster:
            h -= 0.004 * math.exp(-((abs(a) - self.inset) / 0.035) ** 2)
        if abs(a) < self.inset:
            for g in self.grooves:
                h -= 0.004 * math.exp(-((t - g) * self.hl / 0.007) ** 2)
        return h

    def at(self, a, z, t):
        s = self.scale(t)
        w = self.hw * (0.80 + 0.20 * s) if s > 0 else self.hw * 0.80
        top = max(0.0, z)
        return self.c + self.u * (a * w) + self.v * (t * self.hl) + self.n * (z * self.ht * s + self.relief(a, t) * top * s)

    def surface(self, a, t, lift=0.0):
        z = max(0.0, 1 - abs(a) ** self.exp) ** (1 / self.exp)
        return self.at(a, z, t) + self.n * lift


class Mesh:
    """建立新網格並換到既有物件（世界座標建形，存回本地座標）。"""

    def __init__(self, ob):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')

    def _face(self, verts, swatch, smooth):
        f = self.bm.faces.new(verts)
        f.smooth = smooth
        for loop in f.loops:
            loop[self.uv].uv = swatch_uv(swatch)
        return f

    def loft(self, rings, swatch, smooth=True, caps=True, pick=None):
        vr = [[self.bm.verts.new(self.inv @ Vector(p)) for p in ring] for ring in rings]
        n, faces = len(rings[0]), []
        for i, (a, b) in enumerate(zip(vr[:-1], vr[1:])):
            for k in range(n):
                k2 = (k + 1) % n
                faces.append(self._face([a[k], a[k2], b[k2], b[k]], pick(i, k) if pick else swatch, smooth))
        if caps:
            for ring in (rings[0], rings[-1]):
                faces.append(self._face([self.bm.verts.new(self.inv @ Vector(p)) for p in ring], swatch, False))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)

    def pad(self, p, swatch, centre=None, na=36, nt=22):
        """軟墊網格；凹槽附近與兩端加密。centre：中央嵌片色塊。"""
        ts = {math.sin(math.pi / 2 * (-1 + 2 * k / nt)) * 0.9995 for k in range(nt + 1)}
        for g in p.grooves:
            ts |= {g + d / p.hl for d in (-0.014, -0.007, 0.0, 0.007, 0.014)}
        ts = sorted(ts)
        # 截面點：上半面依寬度均分（嵌片邊界加密），下半面 8 段
        edge = [p.inset + d for d in (-0.07, -0.035, 0.0, 0.035, 0.07)] if p.bolster else []
        up = sorted({round(math.sin(math.pi / 2 * (-1 + 2 * k / (na // 2))), 5) for k in range(na // 2 + 1)}
                    | {round(s * e, 5) for e in edge for s in (-1, 1)})
        sec = [(a, max(0.0, 1 - abs(a) ** p.exp) ** (1 / p.exp)) for a in up]
        sec += [(a, -(max(0.0, 1 - abs(a) ** p.exp) ** (1 / p.exp)))
                for a in (math.cos(math.pi * k / 8) for k in range(1, 8))]
        rings = [[p.at(a, z, t) for a, z in sec] for t in ts]
        nu = len(up)

        def pick(i, k):
            if centre and k < nu - 1 and abs(up[k] + up[k + 1]) / 2 < p.inset and abs(ts[i] + ts[i + 1]) / 2 < 0.93:
                return centre
            return swatch
        self.loft(rings, swatch, pick=pick)

    def box(self, c, half, swatch, chamfer=0.002, axes=None):
        """倒角方塊；axes 為 (U, V, N)，倒角在 N 兩端。"""
        u, v, n = axes or (Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)))
        c, (hu, hv, hn), k = Vector(c), half, chamfer
        rings = []
        for z, d in ((-hn, k), (-hn + k, 0), (hn - k, 0), (hn, k)):
            rings.append([c + u * (sx * (hu - d)) + v * (sy * (hv - d)) + n * z
                          for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        self.loft(rings, swatch, smooth=False)

    def rod(self, a, b, r, swatch, n=14, chamfer=0.0015):
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        e1 = d.orthogonal().normalized()
        e2 = d.cross(e1)
        rings = [[a + d * o + (e1 * math.cos(q) + e2 * math.sin(q)) * rr for q in (2 * math.pi * k / n for k in range(n))]
                 for o, rr in ((0, r - chamfer), (chamfer, r), ((b - a).length - chamfer, r), ((b - a).length, r - chamfer))]
        self.loft(rings, swatch)

    def strap(self, pad, path, swatch='black', width=0.042, thick=0.0025, steps=14):
        """貼著軟墊的織帶；path 為 (a, t) 控制點，寬度以公尺計。"""
        pts = []
        for (a0, t0), (a1, t1) in zip(path[:-1], path[1:]):
            pts += [(a0 + (a1 - a0) * k / steps, t0 + (t1 - t0) * k / steps) for k in range(steps)]
        pts.append(path[-1])
        rings = []
        for i, (a, t) in enumerate(pts):
            a0, t0 = pts[max(0, i - 1)]
            a1, t1 = pts[min(len(pts) - 1, i + 1)]
            dx, dy = (a1 - a0) * pad.hw, (t1 - t0) * pad.hl
            ln = math.hypot(dx, dy)
            px, py = -dy / ln * width / 2 / pad.hw, dx / ln * width / 2 / pad.hl
            # 中點也取表面高度，避免織帶在凹槽上陷入軟墊
            lift = max(pad.relief(a + px * s, t + py * s) for s in (-1, -0.5, 0, 0.5, 1)) - pad.relief(a, t)
            el, er = pad.surface(a - px, t - py), pad.surface(a + px, t + py)
            up = pad.n * (0.0015 + max(0.0, min(lift, 0.004)))
            rings.append([el + up, er + up, er + up + pad.n * thick, el + up + pad.n * thick])
        self.loft(rings, swatch, smooth=False)

    def finish(self):
        me = self.ob.data
        mat = MAT['M_SLX_Cockpit_v05']
        self.bm.normal_update()
        self.bm.to_mesh(me)
        self.bm.free()
        if list(me.materials) != [mat]:
            raise SystemExit(f'{self.ob.name} 材質不符：{[m.name for m in me.materials]}')
        me.update()
        return sum(len(p.vertices) - 2 for p in me.polygons)


X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
UP = Vector((0, -math.sin(TILT), math.cos(TILT)))        # 椅背往上
FRONT = Vector((0, math.cos(TILT), math.sin(TILT)))      # 椅背乘坐面方向
BACK_C = Vector((0, 31.745, 5.32))
total = 0

for side, s in (('L', -1), ('R', 1)):
    cx = s * SEAT_X
    m = Mesh(OBJ[f'{PREFIX}Seat_{side}'])
    # 1. 坐墊、椅背、頭枕
    cushion = Pad((cx, 32.075, 4.935), X, Y, Z, 0.222, 0.255, 0.050, bolster=0.022, grooves=(-0.35, 0.1, 0.55))
    back = Pad(BACK_C + X * cx, X, UP, FRONT, 0.222, 0.355, 0.048, bolster=0.026, grooves=(-0.55, -0.2, 0.15, 0.5))
    head = Pad(BACK_C + X * cx + UP * 0.462 + FRONT * 0.006, X, UP, FRONT, 0.135, 0.080, 0.045, bolster=0.012, inset=0.62)
    for p in (cushion, back, head):
        m.pad(p, 'seat', centre='panel')
    for dx in (-0.06, 0.06):
        q = BACK_C + X * (cx + dx) - FRONT * 0.008
        m.rod(q + UP * 0.33, q + UP * 0.42, 0.007, 'metal')
    m.box(BACK_C + X * cx - FRONT * 0.050, (0.185, 0.305, 0.010), 'bezel', 0.006, (X, UP, FRONT))      # 椅背硬殼
    m.box(BACK_C + X * cx - FRONT * 0.064 - UP * 0.12, (0.13, 0.11, 0.008), 'seat', 0.004, (X, UP, FRONT))  # 背袋

    # 2. 安全帶（織帶貼著軟墊）
    bt = 0.02                                           # 旋轉扣在坐墊上的 t
    for q in (-1, 1):
        m.strap(back, [(q * 0.30, 0.93), (q * 0.27, 0.2), (q * 0.22, -0.42)])
        tip = back.surface(q * 0.22, -0.46, 0.005)
        m.box(tip, (0.019, 0.022, 0.0025), 'metal', 0.001, (X, UP, FRONT))
        m.strap(cushion, [(q * 0.93, -0.55), (q * 0.55, -0.22), (q * 0.12, bt)])
        anchor = cushion.surface(q * 0.95, -0.58)
        m.box(anchor - Z * 0.012 + X * (q * 0.006), (0.004, 0.018, 0.022), 'metal', 0.001)
    m.strap(cushion, [(0.0, 0.90), (0.0, bt + 0.06)], width=0.036)
    b0 = cushion.surface(0.0, bt)
    m.rod(b0 + Z * 0.002, b0 + Z * 0.016, 0.031, 'metal', n=24, chamfer=0.003)
    m.rod(b0 + Z * 0.015, b0 + Z * 0.021, 0.021, 'knob', n=24, chamfer=0.002)
    m.box(b0 + Z * 0.022, (0.018, 0.004, 0.002), 'red', 0.0008)

    # 3. 扶手：外側放下，內側收起
    CT_ARM = 0.030
    ox = cx + s * (0.222 + 0.036)
    m.pad(Pad((ox, 31.985, 5.10), X, Y, Z, CT_ARM, 0.190, 0.024, exp=3.0), 'seat', na=20, nt=16)
    m.box((ox, 31.975, 5.073), (0.013, 0.165, 0.008), 'bezel')
    m.rod((cx + s * 0.205, 31.79, 5.085), (ox + s * 0.022, 31.79, 5.085), 0.030, 'bezel', n=20, chamfer=0.003)
    ix = cx - s * (0.222 + 0.018)                     # 離襟翼桿、減速板桿約 1 cm（桿件會往後掃）
    piv = Vector((ix, 31.79, 5.085))
    m.pad(Pad(piv + UP * 0.225 - FRONT * 0.012, X, UP, FRONT, 0.018, 0.190, 0.024, exp=3.0), 'seat', na=20, nt=16)
    m.rod((cx - s * 0.205, 31.79, 5.085), (ix - s * 0.016, 31.79, 5.085), 0.028, 'bezel', n=20, chamfer=0.003)
    total += (n := m.finish())
    print(f'[v15] Seat_{side}：{n} 三角面')

    # 4. 底座
    b = Mesh(OBJ[f'{PREFIX}SeatBase_{side}'])
    for dx in (-0.15, 0.15):
        b.box((cx + dx, 31.98, FLOOR + 0.006), (0.030, 0.52, 0.006), 'metal', 0.001)
        b.box((cx + dx, 31.98, FLOOR + 0.018), (0.012, 0.51, 0.008), 'bezel', 0.001)
        for y in (31.86, 32.18):
            b.box((cx + dx, y, FLOOR + 0.036), (0.034, 0.055, 0.014), 'metal', 0.003)
    b.box((cx, 32.02, FLOOR + 0.060), (0.205, 0.235, 0.012), 'bezel', 0.004)
    rings = []
    for z, hx, hy in ((4.52, 0.165, 0.19), (4.58, 0.150, 0.17), (4.72, 0.140, 0.16), (4.84, 0.150, 0.18)):
        ring = []
        for k in range(28):
            q = 2 * math.pi * k / 28
            ring.append(Vector((cx + hx * spow(math.cos(q), 0.5), 32.03 + hy * spow(math.sin(q), 0.5), z)))
        rings.append(ring)
    b.loft(rings, 'knob')
    b.box((cx, 32.06, 4.866), (0.195, 0.225, 0.028), 'bezel', 0.006)
    for y in (32.17, 32.10):                           # 外側調整桿
        p0 = Vector((cx + s * 0.19, y, 4.862))
        b.rod(p0, p0 + X * (s * 0.030), 0.005, 'metal', n=10)
        b.box(p0 + X * (s * 0.030) + Y * 0.018, (0.006, 0.026, 0.008), 'black', 0.002)
    total += (n := b.finish())
    print(f'[v15] SeatBase_{side}：{n} 三角面')

# ---------------------------------------------------------------------------
# 5. 側邊控制台修正
# ---------------------------------------------------------------------------
con = OBJ[f'{PREFIX}SideConsoles']
bm = bmesh.new()
bm.from_mesh(con.data)
mw = con.matrix_world
lo, hi = Vector((0.75, 32.27, 4.915)), Vector((0.85, 32.63, 4.945))
slab = []
for f in bm.faces:
    ps = [mw @ v.co for v in f.verts]
    if all(lo.x - 1e-3 <= abs(p.x) <= hi.x + 1e-3 and all(lo[i] - 1e-3 <= p[i] <= hi[i] + 1e-3 for i in (1, 2)) for p in ps):
        slab.append(f)
if len(slab) != 12:
    raise SystemExit(f'側桿旁平板面數不符：{len(slab)}（預期 12）')
bmesh.ops.delete(bm, geom=slab, context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
seam = [v for v in bm.verts if abs((mw @ v.co).y - 31.82) < 0.0021 and (mw @ v.co).z < 4.9509
        and min(abs(abs((mw @ v.co).x) - x) for x in (0.91, 2.20)) < 0.001]
if len(seam) != 40:
    raise SystemExit(f'分割條頂點數不符：{len(seam)}（預期 40）')
for v in seam:
    v.co.y += 0.11                                     # 31.82 → 31.93，離開杯架與氧氣面罩盒
bm.normal_update()
bm.to_mesh(con.data)
bm.free()
con.data.update()


# ---------------------------------------------------------------------------
# 6. 間隙檢查（世界座標頂點）
# ---------------------------------------------------------------------------
def bounds(name):
    ob = OBJ[PREFIX + name]
    ps = [ob.matrix_world @ v.co for v in ob.data.vertices]
    return [min(p[i] for p in ps) for i in range(3)], [max(p[i] for p in ps) for i in range(3)]


def clear(a, b):
    (al, ah), (bl, bh) = bounds(a), bounds(b)
    return max(max(al[i] - bh[i], bl[i] - ah[i]) for i in range(3))


for a, b in (('Seat_R', 'FlapLever'), ('Seat_L', 'SpeedbrakeLever'), ('SeatBase_L', 'Pedestal'),
             ('SeatBase_R', 'Pedestal'), ('SeatBase_L', 'RudderPedals')):
    gap = clear(a, b)
    print(f'[v15] 間隙 {a}–{b}：{gap * 1000:.0f} mm')
    if gap < 0.002:
        raise SystemExit(f'{a} 與 {b} 重疊')
for side in 'LR':                                      # 坐墊與中央台、控制台：直接比 x 範圍
    sl, sh = bounds(f'Seat_{side}')
    inner, outer = (-sh[0], -sl[0]) if side == 'L' else (sl[0], sh[0])
    ped = bounds('Pedestal')[1][0]
    print(f'[v15] Seat_{side} |x| {inner:.3f}～{outer:.3f}（中央台 {ped:.3f}、控制台 0.874）')
    if outer > 0.874:
        raise SystemExit(f'Seat_{side} 超出控制台內側')
ob = OBJ[PREFIX + 'Seat_R']
low = [p.x for p in (ob.matrix_world @ v.co for v in ob.data.vertices) if p.z < 5.05]
if min(low) < bounds('Pedestal')[1][0]:
    raise SystemExit(f'坐墊與中央台重疊：{min(low):.3f}')
print(f'[v15] 座椅與底座合計 {total} 三角面')

# ---------------------------------------------------------------------------
# 7. 存檔與匯出
# ---------------------------------------------------------------------------
for im in bpy.data.images:
    if im.source != 'FILE' or im.packed_file:
        continue
    local = os.path.join(TEX_DIR, os.path.basename(bpy.path.abspath(im.filepath)))
    if os.path.exists(local):
        im.filepath = local
os.makedirs(os.path.dirname(os.path.abspath(DST_BLEND)), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(DST_BLEND), relative_remap=True)
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_mainfile()
bpy.ops.export_scene.gltf(
    filepath=os.path.abspath(DST_GLB), export_format='GLB', export_yup=True, export_extras=True,
    export_apply=True, use_selection=False, use_visible=False, export_animations=False,
    export_cameras=False, export_lights=False, export_texcoords=True, export_normals=True,
    export_materials='EXPORT', export_image_format='AUTO')
print('[v15] 完成', DST_BLEND, DST_GLB)
