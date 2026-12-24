# A350-1000 v40（精細化 F46）：中央台按鍵立體化、方向舵踏板重建、側台物件。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v40.py -- <參數>）：
#   python -I build_a350_v40.py <v39 .blend> <輸出 v40 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v39 為底，只加座艙幾何、不加貼圖，外觀不動：
#   1. 中央台：兩組 KCCU 的 48 顆按鍵、游標球與腕墊；兩組 RMP 的面板、按鍵、頻率窗外框與雙層旋鈕；
#      面板四角的快拆螺絲。按鍵頂面 UV 對回座艙圖集同一位置（字樣與夜間背光不變）。
#   2. 方向舵踏板：由平放的格柵改為立起的弧面踏板、橡膠防滑面、彎臂與地板罩（靜態）。
#   3. 左右側台：文件盤與夾板、手持麥克風與捲線、頭戴式耳機；杯架補上看得見的杯底。
# 物件名稱與原點不變。新增面補上與 v25 相同算法的環境遮蔽頂點色（踏板維持不帶頂點色）。
# 尺寸與擺放為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
PED_Z = 4.98                 # 中央台上表面
KCCU_Z = 5.01                # KCCU 上表面
KCCU_X = (-0.28, 0.01)       # 左右 KCCU 的左緣
KCCU_FRONT = 31.76
RMP_X = (-0.275, 0.015)      # 左右 RMP 的左緣
RMP_FRONT, RMP_SIZE = 32.53, (0.26, 0.26)
KEY_H = 0.003
RMP_PLATE_H = 0.0015
RMP_KEY_H = 0.0025
FLOOR_Z = 4.45

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    return ((CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE,
            1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE)


class Editor:
    """在既有網格上加面（世界座標建形，存回本地座標）；clear=True 時先清空原有面。"""

    def __init__(self, ob, clear=False):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        if not clear:
            self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active or self.bm.loops.layers.uv.new(ob.data.uv_layers.active.name)
        self.mat = list(ob.data.materials).index(MAT['M_SLX_Cockpit_v05'])
        self.old_faces = len(self.bm.faces)
        self.added = 0

    def poly(self, pts, uvs, smooth=False, toward=None):
        f = self.bm.faces.new([self.bm.verts.new(self.inv @ p) for p in pts])
        f.material_index = self.mat
        f.smooth = smooth
        for loop, uv in zip(f.loops, uvs):
            loop[self.uv].uv = uv
        if toward is not None:
            f.normal_update()
            if (self.ob.matrix_world.to_3x3() @ f.normal).dot(toward) < 0:
                f.normal_flip()
        self.added += len(pts) - 2
        return f

    def loft(self, rings, swatch, smooth=True, caps=(True, True), closed=False):
        """依序連接同點數的環；closed＝最後一環接回第一環。封閉形體的法線一律朝外。"""
        uv = swatch_uv(swatch)
        vr = [[self.bm.verts.new(self.inv @ p) for p in ring] for ring in rings]
        faces, n = [], len(rings[0])
        for a, b in list(zip(vr[:-1], vr[1:])) + ([(vr[-1], vr[0])] if closed else []):
            for k in range(n):
                faces.append(self.bm.faces.new([a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]]))
        if not closed:
            for flag, ring in zip(caps, (vr[0], vr[-1])):
                if flag:
                    faces.append(self.bm.faces.new(ring))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        # 開口形體（缺底蓋）recalc 可能整體朝內：用有號體積檢查
        c = sum((v.co for r in vr for v in r), Vector()) / (n * len(vr))
        vol = sum((f.calc_center_median() - c).dot(f.normal) * f.calc_area() for f in faces)
        for f in faces:
            if vol < 0:
                f.normal_flip()
            f.smooth = smooth and len(f.verts) == 4
            f.material_index = self.mat
            for loop in f.loops:
                loop[self.uv].uv = uv
            self.added += len(f.verts) - 2
        # 平滑面與端蓋分開頂點，避免端蓋邊緣被平滑
        if smooth and not closed:
            edges = [e for f in faces if len(f.verts) != 4 or n == 4 for e in f.edges]
            bmesh.ops.split_edges(self.bm, edges=list(set(edges)))

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        return self.added


# ── 形狀工具 ───────────────────────────────────────────────────────────────
def circle(r, n, sx=1.0, sy=1.0):
    return [(r * sx * math.cos(2 * math.pi * k / n), r * sy * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rrect(hx, hy, r, n=4):
    """圓角矩形輪廓（逆時針）。"""
    out = []
    for cx, cy, a0 in ((hx - r, hy - r, 0), (-hx + r, hy - r, 90), (-hx + r, -hy + r, 180), (hx - r, -hy + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * k / n)), cy + r * math.sin(math.radians(a0 + 90 * k / n)))
                for k in range(n + 1)]
    return out


def stack(o, u, v, w, levels):
    """levels：[(沿 w 高度, 輪廓點列)] → 世界座標環。"""
    return [[o + u * x + v * y + w * h for x, y in sec] for h, sec in levels]


def tube(path, r, n=8):
    """沿折線的圓管；截面以前一段方向平移，避免扭轉。"""
    rings, up = [], None
    for i, p in enumerate(path):
        t = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        if up is None:
            up = t.cross(Z if abs(t.z) < 0.9 else X).normalized()
        up = (up - t * up.dot(t)).normalized()
        side = t.cross(up)
        rad = r[i] if isinstance(r, (list, tuple)) else r
        rings.append([p + up * (rad * math.cos(2 * math.pi * k / n)) + side * (rad * math.sin(2 * math.pi * k / n))
                      for k in range(n)])
    return rings


class Panel:
    """中央台上的水平面板：左上角（機頭側）世界座標，x 向右、y 往機尾，對應旋轉 90° 的圖集區塊。"""

    def __init__(self, region, left, front, z, ox=0.0, oy=0.0):
        self.region, self.left, self.front, self.z, self.ox, self.oy = region, left, front, z, ox, oy
        self.w, self.h = CT.PHYS[region]

    def p(self, x, y, h=0.0):
        return Vector((self.left + x, self.front - y, self.z + h))

    def uv(self, x, y):
        return CT.rotated_region_uv(self.region, (x + self.ox) / self.w, 1 - (y + self.oy) / self.h)


def check_uv(ob, panel, x, y, label):
    """核對面板上既有頂點的 UV 與版面換算一致，不一致就中止。"""
    want, at = panel.uv(x, y), panel.p(x, y)
    uv = ob.data.uv_layers.active.data
    got = [tuple(uv[lp.index].uv) for lp in ob.data.loops
           if (ob.matrix_world @ ob.data.vertices[lp.vertex_index].co - at).length < 1e-3]
    if not any(abs(g[0] - want[0]) < 0.002 and abs(g[1] - want[1]) < 0.002 for g in got):
        raise SystemExit(f'{label} UV 不符：預期 {want}，實際 {got}')


def key(ed, pn, x0, y0, x1, y1, h0, h1, cut=0.0016, bevel=0.0007, inset=0.0016):
    """截角矩形按鍵：頂面 UV 對回圖集，側面取框內按鍵本體色。"""
    def outline(d):
        a, b, c, e = x0 + d, y0 + d, x1 - d, y1 - d
        return [(a + cut, b), (c - cut, b), (c, b + cut), (c, e - cut), (c - cut, e), (a + cut, e), (a, e - cut), (a, b + cut)]
    lo, hi = outline(0.0), outline(bevel)
    ed.poly([pn.p(x, y, h1) for x, y in hi], [pn.uv(x, y) for x, y in hi], toward=Z)
    mid = pn.p((x0 + x1) / 2, (y0 + y1) / 2, h0)
    dark = pn.uv(x0 + inset + 0.0006, y0 + inset + 0.0006)
    for k in range(8):
        j = (k + 1) % 8
        ed.poly([pn.p(*lo[k], h0), pn.p(*lo[j], h0), pn.p(*hi[j], h1), pn.p(*hi[k], h1)], [dark] * 4,
                toward=(pn.p(*lo[k], h0) + pn.p(*lo[j], h0)) / 2 - mid)


def fastener(ed, o):
    ed.loft(stack(o, X, Y, Z, [(0.0, circle(0.0036, 10)), (0.0007, circle(0.0036, 10)), (0.0010, circle(0.0030, 10))]),
            'metal', smooth=False, caps=(False, True))
    ed.loft(stack(o, (X + Y).normalized(), (Y - X).normalized(), Z,
                  [(0.0010, rrect(0.0026, 0.0005, 0.0002, 1)), (0.0012, rrect(0.0026, 0.0005, 0.0002, 1))]),
            'black', smooth=False, caps=(False, True))


report = {}

# ---------------------------------------------------------------------------
# 1. 中央台
# ---------------------------------------------------------------------------
ob = OBJ[PREFIX + 'Pedestal']
kccu = [Panel('KEYS', x, KCCU_FRONT, KCCU_Z) for x in KCCU_X]
ped = Panel('PED', -CT.PED_HW, CT.PED_FRONT_Y, PED_Z)
check_uv(ob, ped, 0, 0, '中央台左前角')
check_uv(ob, ped, ped.w, ped.h, '中央台右後角')
for pn, lab in zip(kccu, ('左 KCCU', '右 KCCU')):
    check_uv(ob, pn, 0, 0, lab)
    check_uv(ob, pn, pn.w, pn.h, lab)
ed = Editor(ob)
n_keys = 0
for pn in kccu:
    W, H = pn.w, pn.h
    K = 0.0225
    rects = [(W / 2 + s * 0.07 - 0.018, 0.06, W / 2 + s * 0.07 + 0.018, 0.09) for s in (-1, 1)]     # 游標鍵
    rects += [(0.014 + k * 0.041, 0.125, 0.014 + k * 0.041 + 0.035, 0.145) for k in range(6)]        # 功能鍵
    for r, n in enumerate((10, 9, 7)):                                                               # 字母鍵
        rects += [(0.012 + r * 0.008 + i * (K + 0.002), 0.16 + r * (K + 0.003)) for i in range(n)]
    rects += [(0.07 + (n % 3) * (K + 0.004), 0.25 + (n // 3) * (K + 0.004)) for n in range(12)]      # 數字鍵
    rects += [(0.165, 0.25 + j * (K + 0.004), 0.235, 0.25 + j * (K + 0.004) + K) for j in range(2)]  # ENTER、BKSP
    for q in rects:
        x0, y0 = q[:2]
        x1, y1 = q[2:] if len(q) == 4 else (x0 + K, y0 + K)
        key(ed, pn, x0, y0, x1, y1, 0.0, KEY_H)
        n_keys += 1
    # 游標球：外環與球面
    o = pn.p(W / 2, 0.075)
    ed.loft(stack(o, X, Y, Z, [(0, circle(0.034, 32)), (0.0035, circle(0.034, 32)), (0.0045, circle(0.0325, 32)),
                               (0.0045, circle(0.0255, 32)), (0.0010, circle(0.0240, 32))]), 'bezel', caps=(False, True))
    R, sink = 0.026, 0.0135                      # 球心在面板下，只露出上半部
    a0 = math.acos(min(1.0, (sink + 0.0010) / R))
    ed.loft(stack(o, X, Y, Z, [(R * math.cos(a) - sink, circle(R * math.sin(a), 32))
                               for a in (a0 * (1 - k / 7) + 0.04 * k / 7 for k in range(8))]), 'knob', caps=(False, True))
    # 腕墊
    o = pn.p(W / 2, 0.391)
    ed.loft(stack(o, X, Y, Z, [(0.0, rrect(0.118, 0.016, 0.010)), (0.006, rrect(0.120, 0.018, 0.011)),
                               (0.010, rrect(0.117, 0.015, 0.010)), (0.012, rrect(0.110, 0.009, 0.007))]),
            'seat', caps=(False, True))
    for x, y in ((0.010, 0.010), (W - 0.010, 0.010), (0.010, H - 0.010), (W - 0.010, H - 0.010)):
        fastener(ed, pn.p(x, y))
for left in RMP_X:
    pn = Panel('PED', left, RMP_FRONT, PED_Z, left + CT.PED_HW, CT.PED_FRONT_Y - RMP_FRONT)
    W, H = RMP_SIZE
    N, h, c = 6, RMP_PLATE_H, 0.0010
    grid = [[(c + (W - 2 * c) * i / N, c + (H - 2 * c) * j / N) for i in range(N + 1)] for j in range(N + 1)]
    for j in range(N):
        for i in range(N):
            q = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]
            ed.poly([pn.p(x, y, h) for x, y in q], [pn.uv(x, y) for x, y in q], toward=Z)
    lo, hi = [(0, 0), (W, 0), (W, H), (0, H)], [(c, c), (W - c, c), (W - c, H - c), (c, H - c)]
    for k in range(4):
        j = (k + 1) % 4
        ed.poly([pn.p(*lo[k]), pn.p(*lo[j]), pn.p(*hi[j], h), pn.p(*hi[k], h)], [pn.uv(*lo[k])] * 4,
                toward=(pn.p(*lo[k]) + pn.p(*lo[j])) / 2 - pn.p(W / 2, H / 2))
    for k in range(6):
        key(ed, pn, 0.012 + k * 0.040, 0.096, 0.044 + k * 0.040, 0.122, h, h + RMP_KEY_H)
        n_keys += 1
    for k in range(2):
        # 頻率窗外框：四邊細框，不蓋住數字
        x0, x1, y0, y1, t = 0.016 + k * 0.124, 0.126 + k * 0.124, 0.036, 0.066, 0.0011
        for cx, cy, hx, hy in (((x0 + x1) / 2, y0, (x1 - x0) / 2 + t, t), ((x0 + x1) / 2, y1, (x1 - x0) / 2 + t, t),
                               (x0, (y0 + y1) / 2, t, (y1 - y0) / 2 - t), (x1, (y0 + y1) / 2, t, (y1 - y0) / 2 - t)):
            o = pn.p(cx, cy, h)
            ed.loft(stack(o, X, Y, Z, [(0, rrect(hx, hy, 0.0003, 1)), (0.0016, rrect(hx, hy, 0.0003, 1)),
                                       (0.0020, rrect(hx - 0.0004, hy - 0.0004, 0.0003, 1))]),
                    'bezel', smooth=False, caps=(False, True))
        # 雙層旋鈕：外圈與內圈都有滾花，內圈頂面白色指標
        o = pn.p(0.06 + k * 0.14, 0.175, h)
        for r, z0, z1, teeth in ((0.0215, 0.0, 0.013, 24), (0.0125, 0.013, 0.027, 16)):
            knurl = [(r * q * math.cos(math.pi * i / teeth), r * q * math.sin(math.pi * i / teeth))
                     for i in range(2 * teeth) for q in ((1.0 if i % 2 else 0.945),)]
            ed.loft(stack(o, X, Y, Z, [(z0, circle(r * 1.03, 2 * teeth)), (z0 + 0.0015, circle(r * 1.03, 2 * teeth)),
                                       (z0 + 0.0020, knurl), (z1 - 0.0012, knurl), (z1, circle(r * 0.88, 2 * teeth))]),
                    'knob', smooth=False, caps=(False, True))
        o = o + Z * 0.027 + Y * 0.0055
        ed.loft(stack(o, X, Y, Z, [(0, rrect(0.0009, 0.0050, 0.0003, 1)), (0.0003, rrect(0.0009, 0.0050, 0.0003, 1))]),
                'white', smooth=False, caps=(False, True))
    for x, y in ((0.007, 0.007), (W - 0.007, 0.007), (0.007, H - 0.007), (W - 0.007, H - 0.007)):
        fastener(ed, pn.p(x, y, h))
old = {'Pedestal': ed.old_faces}
report['Pedestal'] = ed.finish()

# ---------------------------------------------------------------------------
# 2. 方向舵踏板（靜態，4 片）
# ---------------------------------------------------------------------------
ob = OBJ[PREFIX + 'RudderPedals']
old_tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
ed = Editor(ob, clear=True)
TILT = math.radians(52)                          # 踏板面與地板的夾角
up = Vector((0, math.cos(TILT), math.sin(TILT)))   # 沿踏板往前上
back = Vector((0, -math.sin(TILT), math.cos(TILT)))  # 踏板面法線（朝駕駛）
HL, HWP, SAG = 0.105, 0.056, 0.012               # 半長、半寬、弧面凹深


def on_plate(o, u, v, h):
    """踏板弧面座標：u 橫向、v 縱向、h 離面高度（面中央凹下 SAG）。"""
    return o + X * u + up * v + back * (h - SAG * (1 - (v / HL) ** 2))


for s in (-1, 1):
    for xc in (0.42, 0.62):
        o = Vector((s * xc, 32.715, 4.635))
        # 面板：以橫向切片放樣，保留弧度；兩端收窄成圓角
        rings = []
        for k in range(17):
            v = -HL + 2 * HL * k / 16
            e = min(1.0, (HL - abs(v)) / 0.022)
            hw = HWP - 0.022 * (1 - math.sqrt(max(0.0, 1 - (1 - e) ** 2)))
            sec = [(-hw, 0.004), (-hw + 0.004, 0.0075), (hw - 0.004, 0.0075), (hw, 0.004), (hw, -0.004),
                   (hw - 0.004, -0.0075), (-hw + 0.004, -0.0075), (-hw, -0.004)]
            rings.append([on_plate(o, u, v, h) for u, h in sec])
        ed.loft(rings, 'trim_dark', smooth=False)
        # 橡膠防滑面與橫紋
        rings = [[on_plate(o, u, -0.086 + 0.172 * k / 10, h) for u, h in
                  ((-0.045, 0.007), (-0.045, 0.0092), (0.045, 0.0092), (0.045, 0.007))] for k in range(11)]
        ed.loft(rings, 'black', smooth=False)
        for k in range(9):
            v = -0.076 + 0.019 * k
            ed.loft([[on_plate(o, u, v + dv, h) for dv, h in
                      ((-0.0045, 0.0088), (-0.0025, 0.0122), (0.0025, 0.0122), (0.0045, 0.0088))]
                     for u in (-0.042, 0.042)], 'bezel', smooth=False)
        # 背面轉軸座與彎臂，往前下方進入地板罩
        hub = on_plate(o, 0, -0.02, -0.016)
        ed.loft([[hub + X * x + up * a + back * b for a, b in circle(0.011, 16)] for x in (-0.034, 0.034)], 'metal')
        p0, p2 = hub, Vector((s * xc, 32.875, FLOOR_Z + 0.03))
        p1 = Vector((s * xc, 32.87, 4.60))
        ed.loft(tube([p0 * (1 - t) ** 2 + p1 * (2 * t * (1 - t)) + p2 * t ** 2 for t in (k / 10 for k in range(11))],
                     0.0105, 12), 'metal')
        # 地板罩：斜面箱體與黑色防塵套
        o2 = Vector((s * xc, 32.875, FLOOR_Z))
        ed.loft(stack(o2, X, Y, Z, [(0.0, rrect(0.062, 0.062, 0.012)), (0.022, rrect(0.060, 0.060, 0.012)),
                                    (0.030, rrect(0.052, 0.052, 0.010))]), 'bezel', smooth=False, caps=(False, True))
        ed.loft(stack(o2, X, Y, Z, [(0.030 + 0.006 * k, circle(0.034 - 0.003 * k - (0.004 if k % 2 else 0), 20))
                                    for k in range(7)]), 'black', caps=(False, True))
report['RudderPedals'] = ed.finish() - old_tris

# ---------------------------------------------------------------------------
# 3. 左右側台
# ---------------------------------------------------------------------------
console = OBJ[PREFIX + 'SideConsoles']
surface = BVHTree.FromPolygons([console.matrix_world @ v.co for v in console.data.vertices],
                               [list(p.vertices) for p in console.data.polygons])


def top_at(x, y, hx, hy):
    """側台上表面在這個範圍內的最高點：表面往外、往前略高（4.950～4.956 m），用固定高度會埋進去。"""
    return max(surface.ray_cast(Vector((x + i * hx, y + j * hy, 5.5)), -Z)[0].z for i in (-1, 0, 1) for j in (-1, 0, 1))


ed = Editor(console)
for s in (-1, 1):
    # 3a. 文件盤：圓角矮框、盤底，內放夾板與檢查表
    tx, ty = s * 1.17, 31.86
    top = top_at(tx, ty, 0.13, 0.17)
    o = Vector((tx, ty, top))
    outer, inner = rrect(0.130, 0.170, 0.012), rrect(0.124, 0.164, 0.008)
    ed.loft(stack(o, X, Y, Z, [(-0.004, outer), (0.010, outer), (0.012, rrect(0.1285, 0.1685, 0.011)),
                               (0.012, rrect(0.1255, 0.1655, 0.009)), (0.010, inner), (0.0015, inner)]),
            'bezel', smooth=False, caps=(False, True))
    a = math.radians(-6 * s)
    u, v = Vector((math.cos(a), math.sin(a), 0)), Vector((-math.sin(a), math.cos(a), 0))
    o = Vector((tx, ty, top + 0.0015))
    ed.loft(stack(o, u, v, Z, [(0.0, rrect(0.098, 0.140, 0.008)), (0.0030, rrect(0.098, 0.140, 0.008))]),
            'leather', smooth=False, caps=(False, True))
    paper = o - v * 0.008 + Z * 0.0030
    ed.loft(stack(paper, u, v, Z, [(0.0, rrect(0.088, 0.122, 0.001, 1)), (0.0012, rrect(0.088, 0.122, 0.001, 1))]),
            'trim', smooth=False, caps=(False, True))
    for k in range(15):                          # 檢查表文字列：左段項目、右段狀態（不可讀，只有版面感）
        y = 0.088 - 0.0135 * k
        head = k in (0, 6, 11)
        left = 0.030 if head else 0.022 + 0.010 * ((k * 7) % 3) / 2
        for cx, hx in (((0.0, left),) if head else ((-0.078 + left, left), (0.060, 0.010 + 0.006 * (k % 2)))):
            hy = 0.0022 if head else 0.0013
            q = [(cx - hx, y - hy), (cx + hx, y - hy), (cx + hx, y + hy), (cx - hx, y + hy)]
            ed.poly([paper + u * a_ + v * b_ + Z * 0.0014 for a_, b_ in q], [swatch_uv('panel')] * 4, toward=Z)
    clip = o + v * 0.126 + Z * 0.0030
    ed.loft(stack(clip, u, v, Z, [(0.0, rrect(0.040, 0.011, 0.004)), (0.0050, rrect(0.040, 0.011, 0.004)),
                                  (0.0070, rrect(0.037, 0.008, 0.003))]), 'metal', smooth=False, caps=(False, True))
    # 3b. 杯架杯底：原本的杯底埋在側台表面下，看不到；補一片在表面上的
    o = Vector((s * 1.45, 31.78, top_at(s * 1.45, 31.78, 0.02, 0.02)))
    ed.loft(stack(o, X, Y, Z, [(-0.003, circle(0.044, 28)), (0.009, circle(0.044, 28)), (0.010, circle(0.043, 28)),
                               (0.010, circle(0.038, 28)), (0.009, circle(0.037, 28)), (0.0012, circle(0.036, 28))]),
            'black', caps=(False, True))
    # 3c. 手持麥克風：座夾、機身、發話孔條、按鈕與捲線
    o = Vector((s * 1.46, 32.12, top_at(s * 1.46, 32.12, 0.03, 0.03)))
    ed.loft(stack(o, X, Y, Z, [(0.0, rrect(0.024, 0.030, 0.004)), (0.008, rrect(0.024, 0.030, 0.004)),
                               (0.010, rrect(0.022, 0.028, 0.003))]), 'metal', smooth=False, caps=(False, True))
    body = [(0.010, 0.026, 0.044), (0.014, 0.031, 0.050), (0.026, 0.032, 0.052), (0.033, 0.029, 0.049), (0.036, 0.022, 0.042)]
    ed.loft(stack(o, X, Y, Z, [(z, rrect(hx, hy, 0.014, 5)) for z, hx, hy in body]), 'knob')
    for k in range(5):
        ed.loft(stack(o + Y * (0.012 + 0.0065 * k) + Z * 0.0358, X, Y, Z,
                      [(0.0, rrect(0.015, 0.0014, 0.0006, 1)), (0.0008, rrect(0.015, 0.0014, 0.0006, 1))]),
                'black', smooth=False, caps=(False, True))
    ed.loft(stack(o + X * (-s * 0.0315) + Z * 0.022, Y, Z, X * -s,
                  [(0.0, rrect(0.016, 0.006, 0.003)), (0.0030, rrect(0.015, 0.005, 0.003))]), 'trim', smooth=False,
            caps=(False, True))
    # 捲線：沿側台往後彎，再進入插座
    p0, p1, p2 = o + Vector((0, -0.050, 0.020)), o + Vector((s * 0.03, -0.14, 0.010)), o + Vector((s * 0.15, -0.165, 0.0085))
    turns, per = 26, 9
    path = []
    for i in range(turns * per + 1):
        t = i / (turns * per)
        c = p0 * (1 - t) ** 2 + p1 * (2 * t * (1 - t)) + p2 * t ** 2
        d = ((p1 - p0) * (1 - t) + (p2 - p1) * t).normalized()
        n1 = d.cross(Z).normalized()
        n2 = n1.cross(d)
        w = 2 * math.pi * i / per
        path.append(c + n1 * (0.0055 * math.cos(w)) + n2 * (0.0055 * math.sin(w)))
    ed.loft(tube(path, 0.0014, 4), 'black')
    ed.loft(stack(p2 + X * (s * 0.004) - Z * 0.0085, X, Y, Z,
                  [(0.0, rrect(0.014, 0.014, 0.003)), (0.017, rrect(0.014, 0.014, 0.003)), (0.019, rrect(0.012, 0.012, 0.002))]),
            'bezel', smooth=False, caps=(False, True))
    # 3d. 頭戴式耳機：平放，頭帶頂端著地、耳罩側立
    hc = Vector((s * 1.74, 32.20, top_at(s * 1.74, 32.20, 0.09, 0.12)))
    band, pad = [], []
    for k in range(25):
        a = math.pi * k / 24
        z = 0.040 - 0.031 * math.sin(a)
        band.append(hc + Vector((0.082 * math.cos(a), 0.125 * math.sin(a), z)))
    ed.loft(tube(band, 0.0045, 8), 'metal')
    ed.loft(tube(band[7:18], [0.007] + [0.0095] * 9 + [0.007], 10), 'seat')
    for e in (-1, 1):
        cup = hc + Vector((e * 0.082, 0.0, 0.040))
        w = X * -e                               # 耳墊朝內
        ed.loft(stack(cup, Y, Z, w, [(-0.020, circle(0.022, 24, 1.15)), (-0.014, circle(0.031, 24, 1.15)),
                                     (0.004, circle(0.033, 24, 1.15)), (0.006, circle(0.030, 24, 1.15))]), 'knob')
        ed.loft(stack(cup, Y, Z, w, [(0.006, circle(0.031, 24, 1.15)), (0.011, circle(0.0345, 24, 1.15)),
                                     (0.018, circle(0.0335, 24, 1.15)), (0.022, circle(0.028, 24, 1.15)),
                                     (0.021, circle(0.017, 24, 1.15)), (0.012, circle(0.014, 24, 1.15))]), 'black')
    cup = hc + Vector((-s * 0.082, 0, 0.040))    # 麥克風桿在靠駕駛側
    boom = [cup + Vector((-s * 0.012, -0.012, -0.004)), cup + Vector((-s * 0.020, -0.050, -0.012)),
            cup + Vector((-s * 0.012, -0.092, -0.020)), cup + Vector((s * 0.016, -0.120, -0.025))]
    ed.loft(tube(boom, 0.0024, 6), 'metal')
    tip = boom[-1]
    ed.loft([[tip + X * (0.0085 * math.sin(b) * math.cos(c_)) + Y * (0.0085 * math.sin(b) * math.sin(c_))
              + Z * (0.0125 * math.cos(b)) for c_ in (2 * math.pi * j / 12 for j in range(12))]
             for b in (math.pi * (k + 0.2) / 7.4 for k in range(8))], 'black')
old['SideConsoles'] = ed.old_faces
report['SideConsoles'] = ed.finish()

# ---------------------------------------------------------------------------
# 4. 檢查：不穿出、不互相重疊
# ---------------------------------------------------------------------------
def tree_of(names, first=None):
    verts, faces = [], []
    for name in names:
        o = OBJ[PREFIX + name]
        off = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        faces += [[off + i for i in p.vertices] for p in o.data.polygons
                  if first is None or p.index >= first]
    return BVHTree.FromPolygons(verts, faces)


for name, others in (('Pedestal', ('ThrustLever_L', 'ThrustLever_R', 'FlapLever', 'SpeedbrakeLever', 'Seat_L', 'Seat_R', 'SD')),
                     ('SideConsoles', ('Sidestick_L', 'Sidestick_R', 'Seat_L', 'Seat_R', 'MainPanel', 'Shell', 'Floor_Walls')),
                     ('RudderPedals', ('MainPanel', 'SeatBase_L', 'SeatBase_R', 'Pedestal', 'SideConsoles', 'Shell'))):
    hit = tree_of([name], old.get(name, 0))
    for other in others:
        n = len(hit.overlap(tree_of([other])))
        if n:
            raise SystemExit(f'{name} 新增零件與 {other} 重疊 {n} 處')
print('[v40] 新增零件與鄰近零件沒有重疊')

# ---------------------------------------------------------------------------
# 5. 新增面的環境遮蔽頂點色（算法與 v25 相同，取樣點只算新增面）
# ---------------------------------------------------------------------------
NEAR, RAYS = 0.60, 96
SKIP = {'Windshield', 'FlapLever', 'GearLever', 'SpeedbrakeLever', 'ThrustLever_L', 'ThrustLever_R', 'Sidestick_L',
        'Sidestick_R', 'RudderPedals'}
tree = tree_of([o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX)
                and o.name[len(PREFIX):] not in SKIP])
GOLD = math.pi * (3 - math.sqrt(5))
DIRS = []
for k in range(RAYS):
    r = math.sqrt((k + .5) / RAYS)
    DIRS.append((r * math.cos(k * GOLD), r * math.sin(k * GOLD), math.sqrt(1 - r * r)))


def shade(p, n):
    t = n.cross(X if abs(n.x) < 0.7 else Y).normalized()
    b = n.cross(t)
    occ = sky = 0.0
    for x, y, z in DIRS:
        d = tree.ray_cast(p + n * 0.004, t * x + b * y + n * z)[3]
        if d is None:
            sky += 1
        elif d < NEAR:
            occ += 1 - d / NEAR
    q = min(1.0, sky / RAYS / 0.22)
    q = q * q * (3 - 2 * q)
    return max(0.34, min(1.0, (0.30 + 0.70 * (1 - occ / RAYS)) * (0.70 + 0.30 * q) * 1.06))


for name in ('Pedestal', 'SideConsoles'):
    o = OBJ[PREFIX + name]
    me, rot = o.data, o.matrix_world.to_3x3()
    ca, normals, cache = me.color_attributes['AO'], me.corner_normals, {}
    for poly in me.polygons:
        if poly.index < old[name]:
            continue
        for li in poly.loop_indices:
            p = o.matrix_world @ me.vertices[me.loops[li].vertex_index].co
            n = (rot @ normals[li].vector).normalized()
            k = tuple(round(c, 3) for c in (*p, *n))
            if k not in cache:
                cache[k] = shade(p, n)
            c = cache[k]
            ca.data[li].color = (c, c, c, 1.0)
    q = sorted(cache.values())
    print(f'[v40] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，5%～95% {q[len(q) // 20]:.2f}～{q[-len(q) // 20]:.2f}')

for name, tris in report.items():
    print(f'[v40] {PREFIX}{name}：淨增 {tris} 三角面')
print(f'[v40] 中央台按鍵 {n_keys} 顆，座艙淨增 {sum(report.values())} 三角面')

# ── 6. 存檔與匯出 ──────────────────────────────────────────────────────────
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
    export_materials='EXPORT', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
    export_active_vertex_color_when_no_material=False, export_image_format='AUTO')
print('[v40] 完成', DST_BLEND, DST_GLB)
