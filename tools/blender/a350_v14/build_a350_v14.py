# A350-1000 v14（精細化 F17）：側邊控制台立體化。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v14.py -- <參數>）：
#   python -I build_a350_v14.py <v13 .blend> <輸出 v14 .blend> <貼圖資料夾> <輸出 .glb>
#
# v03 起左右側邊控制台都是一整塊 1.5 × 1.0 m 的平面方塊（單一底色），只有側桿立在上面。
# v14 在既有 SLX_A350_Cockpit_SideConsoles 網格上加面（不新增物件、不加貼圖，左右鏡像）：
#   1. 內側圓形扶手邊（半徑 1.8 cm，座椅布面色）。
# 色塊：飾板、手輪底座、分割條用深色 bezel（trim_dark 比面板底色亮，放在台面上會像淺色貼片）。
#   2. 側桿底座飾板（17 × 17 cm，倒角）與護套底環。
#   3. 前輪轉向手輪（tiller）：底座、輪轂、手輪、三支輪輻與握柄（靜態；遊戲轉向仍用方向舵踏板）。
#   4. 杯架、氧氣面罩收納盒（含測試拉桿與琥珀色指示片）。
#   5. 面板分割條 3 條、內側立面文件袋。
# 位置與尺寸為遊戲用推估（需驗證），以側桿（x ±1.0、y 32.3）與座椅位置為基準排列。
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
TOP = 4.95                                             # 控制台上表面
INNER_X = 0.88                                         # 控制台內側立面（|x|）
Y0, Y1 = 31.6, 32.6                                    # 控制台前後範圍（上表面）
STICK = (1.0, 32.3)                                    # 側桿樞軸（|x|, y）
TILLER = (1.24, 32.34)
CUP = (1.45, 31.78)
OXY = (1.75, 31.78)
SEAMS_Y = (31.82, 32.10, 32.52)

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    u = (CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    v = 1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    return u, v


class Editor:
    """在既有網格上加面（世界座標建形，存回本地座標）。"""

    def __init__(self, ob):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active
        mats = list(ob.data.materials)
        self.mat = mats.index(MAT['M_SLX_Cockpit_v05'])
        self.added = 0

    def _face(self, verts, uv, smooth):
        f = self.bm.faces.new(verts)
        f.smooth = smooth
        f.material_index = self.mat
        for loop in f.loops:
            loop[self.uv].uv = uv
        self.added += len(verts) - 2
        return f

    def loft(self, rings, swatch, smooth=True, caps=(True, True), closed=False):
        """依序連接同點數的環；closed＝最後一環接回第一環（環面）。"""
        uv = swatch_uv(swatch)
        vr = [[self.bm.verts.new(self.inv @ p) for p in ring] for ring in rings]
        faces = []
        n = len(rings[0])
        pairs = list(zip(vr[:-1], vr[1:])) + ([(vr[-1], vr[0])] if closed else [])
        for a, b in pairs:
            for k in range(n):
                k2 = (k + 1) % n
                faces.append(self._face([a[k], a[k2], b[k2], b[k]], uv, smooth))
        if not closed:
            for flag, ring in zip(caps, (rings[0], rings[-1])):
                if flag:
                    faces.append(self._face([self.bm.verts.new(self.inv @ p) for p in ring], uv, False))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        return faces

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        return self.added


def circle(r, n, phase=0.0):
    return [(r * math.cos(phase + 2 * math.pi * k / n), r * math.sin(phase + 2 * math.pi * k / n)) for k in range(n)]


def rect(hx, hy):
    return [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]


def prism(cx, cy, sec_levels):
    """sec_levels：[(z, 截面點列)]，截面點為相對 (cx, cy) 的 (dx, dy)。"""
    return [[Vector((cx + dx, cy + dy, z)) for dx, dy in sec] for z, sec in sec_levels]


def chamfer_box(cx, cy, hx, hy, z0, z1, c):
    return prism(cx, cy, [(z0, rect(hx, hy)), (z1 - c, rect(hx, hy)), (z1, rect(hx - c, hy - c))])


report = {}
ed = Editor(OBJ[PREFIX + 'SideConsoles'])
counts = {}


def add(label, rings, swatch, **kw):
    before = ed.added
    ed.loft(rings, swatch, **kw)
    counts[label] = counts.get(label, 0) + ed.added - before


for s in (-1, 1):
    X = lambda ax: s * ax  # noqa: E731

    # 1. 內側圓形扶手邊（沿 y 的圓柱，頂部比上表面高 1 cm）
    r = 0.018
    cx, cz = X(INNER_X + 0.012), TOP - 0.008
    prof = [(cx + r * math.cos(a), cz + r * math.sin(a)) for a in (2 * math.pi * k / 16 for k in range(16))]
    add('扶手邊', [[Vector((x, y, z)) for x, z in prof] for y in (Y0, Y1)], 'seat')

    # 2. 側桿底座飾板＋護套底環
    sx, sy = X(STICK[0]), STICK[1]
    add('側桿底座', chamfer_box(sx, sy, 0.085, 0.085, TOP, TOP + 0.004, 0.0015), 'bezel', smooth=False)
    add('側桿底座', prism(sx, sy, [(TOP + 0.004, circle(0.050, 24)), (TOP + 0.011, circle(0.050, 24)),
                                   (TOP + 0.013, circle(0.046, 24))]), 'black', caps=(False, True))

    # 3. 前輪轉向手輪
    tx, ty = X(TILLER[0]), TILLER[1]
    add('轉向手輪', chamfer_box(tx, ty, 0.060, 0.070, TOP, TOP + 0.024, 0.004), 'bezel', smooth=False)
    add('轉向手輪', prism(tx, ty, [(TOP + 0.024, circle(0.024, 20)), (TOP + 0.040, circle(0.024, 20)),
                                   (TOP + 0.044, circle(0.018, 20))]), 'metal', caps=(False, True))
    R, rt, wz = 0.068, 0.008, TOP + 0.042
    rings = []
    for k in range(32):
        a = 2 * math.pi * k / 32
        c = Vector((tx + R * math.cos(a), ty + R * math.sin(a), wz))
        out = Vector((math.cos(a), math.sin(a), 0))
        rings.append([c + out * (rt * math.cos(b)) + Vector((0, 0, rt * math.sin(b)))
                      for b in (2 * math.pi * j / 8 for j in range(8))])
    add('轉向手輪', rings, 'black', closed=True)
    for k in range(3):                                   # 輪輻
        a = math.pi / 2 + 2 * math.pi * k / 3
        d = Vector((math.cos(a), math.sin(a), 0))
        n = Vector((-d.y, d.x, 0)) * 0.006
        p0 = Vector((tx, ty, wz)) + d * 0.020
        p1 = Vector((tx, ty, wz)) + d * (R - 0.004)
        sec = lambda p: [p - n + Vector((0, 0, -0.003)), p + n + Vector((0, 0, -0.003)),  # noqa: E731
                         p + n + Vector((0, 0, 0.003)), p - n + Vector((0, 0, 0.003))]
        add('轉向手輪', [sec(p0), sec(p1)], 'black', smooth=False)
    ga = math.atan2(-0.6, -s * 0.8)                       # 握柄朝向駕駛（內側偏後）
    gx, gy = tx + R * math.cos(ga), ty + R * math.sin(ga)
    add('轉向手輪', prism(gx, gy, [(wz, circle(0.009, 12)), (wz + 0.032, circle(0.009, 12)),
                                   (wz + 0.036, circle(0.006, 12))]), 'knob')

    # 4. 杯架（凸環＋凹底）、氧氣面罩收納盒
    ux, uy = X(CUP[0]), CUP[1]
    add('杯架', prism(ux, uy, [(TOP, circle(0.044, 24)), (TOP + 0.005, circle(0.044, 24)),
                               (TOP + 0.005, circle(0.037, 24)), (TOP + 0.001, circle(0.037, 24))]),
        'black', caps=(False, True))
    ox, oy = X(OXY[0]), OXY[1]
    add('氧氣面罩盒', chamfer_box(ox, oy, 0.11, 0.09, TOP, TOP + 0.080, 0.006), 'trim_dark', smooth=False)
    add('氧氣面罩盒', chamfer_box(ox, oy, 0.095, 0.075, TOP + 0.080, TOP + 0.084, 0.002), 'black', smooth=False)
    lx = ox - s * 0.06                                   # 測試拉桿（內側前緣）
    add('氧氣面罩盒', chamfer_box(lx, oy + 0.094, 0.022, 0.006, TOP + 0.045, TOP + 0.075, 0.002), 'white',
        smooth=False)
    add('氧氣面罩盒', chamfer_box(ox + s * 0.05, oy, 0.012, 0.010, TOP + 0.084, TOP + 0.087, 0.001), 'amber',
        smooth=False)

    # 5. 分割條（避開側桿飾板）、內側立面文件袋
    for y in SEAMS_Y:
        add('分割條', chamfer_box(X((INNER_X + 0.03 + 2.20) / 2), y, (2.20 - INNER_X - 0.03) / 2, 0.002,
                                  TOP, TOP + 0.0008, 0.0003), 'bezel', smooth=False)
    fx = X(INNER_X - 0.0015)
    sec = [(Y0 + 0.10, 4.62), (Y0 + 0.55, 4.62), (Y0 + 0.55, 4.88), (Y0 + 0.10, 4.88)]
    add('文件袋', [[Vector((fx + s * 0.0015, y, z)) for y, z in sec], [Vector((fx - s * 0.003, y, z)) for y, z in sec]],
        'black', smooth=False, caps=(False, True))

report['SideConsoles'] = ed.finish()
for k, v in counts.items():
    print(f'[v14] {k}：{v} 三角面（左右合計）')
print(f'[v14] {PREFIX}SideConsoles：新增 {report["SideConsoles"]} 三角面')

# ---------------------------------------------------------------------------
# 存檔與匯出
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
print('[v14] 完成', DST_BLEND, DST_GLB)
