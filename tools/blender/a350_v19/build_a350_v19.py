# A350-1000 v19（精細化 F22）：遮光罩前緣移位、主儀表板外側資訊螢幕（OIS）。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v19.py -- <參數>）：
#   python -I build_a350_v19.py <v18 .blend> <輸出 v19 .blend> <貼圖資料夾> <輸出 .glb>
#
# 1. v03 起遮光罩前緣（含 FCU、EFIS 面板）離駕駛太近，從機長眼位看，上排螢幕上緣約四成被擋住。
#    v19 把前緣整體往前移、略往上移；後緣不動，因此正前方往外看的視野不變。建置時以射線檢查每面螢幕的可見比例。
# 2. 主儀表板兩側外板原本是空白斜面，加上左右各一面同尺寸螢幕（SLX_A350_Cockpit_OIS_L／R，
#    畫面由遊戲端 cockpitDisplaysWide.ts 的 drawOis 繪製）、外框、出風口與旋鈕面板。
# 位置與尺寸為遊戲用推估（需驗證）。不加貼圖。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
TOOLS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
EYE = Vector((-0.52, 32.10, 5.71))                     # 遊戲機長眼位：aircraftConfig pilotEye ＋ cameraRig eyeOffset
SHIFT = Vector((0, 0.11, 0.022))                       # 遮光罩前緣的位移
SCREEN_W, SCREEN_H = 0.305, 0.229                      # 與 v03 其他螢幕相同
UPPER = ('PFD_L', 'ND_L', 'EWD', 'ND_R', 'PFD_R')

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    u = (CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    v = 1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    return u, v


class Editor:
    """在既有網格上加面；所有形狀先建左側，mirror 時同時建右側。"""

    def __init__(self, ob):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active
        self.mat = list(ob.data.materials).index(MAT['M_SLX_Cockpit_v05'])
        self.count = {}

    def _face(self, verts, swatch, smooth):
        f = self.bm.faces.new(verts)
        f.smooth = smooth
        f.material_index = self.mat
        for loop in f.loops:
            loop[self.uv].uv = swatch_uv(swatch)
        return f

    def loft(self, label, rings, swatch, smooth=True, closed=False, pick=None, mirror=True):
        """連接同點數的封閉截面；closed＝首尾相接。面一律封閉，法線由 recalc 朝外。"""
        for sx in ((1, -1) if mirror else (1,)):
            vr = [[self.bm.verts.new(self.inv @ Vector((p.x * sx, p.y, p.z))) for p in ring] for ring in rings]
            n, faces = len(rings[0]), []
            for a, b in list(zip(vr[:-1], vr[1:])) + ([(vr[-1], vr[0])] if closed else []):
                for k in range(n):
                    k2 = (k + 1) % n
                    faces.append(self._face([a[k], a[k2], b[k2], b[k]], pick(k) if pick else swatch, smooth))
            if not closed:
                faces += [self._face(ring if smooth is False else
                                     [self.bm.verts.new(v.co) for v in ring], swatch, False) for ring in (vr[0], vr[-1])]
            bmesh.ops.recalc_face_normals(self.bm, faces=faces)
            self.count[label] = self.count.get(label, 0) + sum(len(f.verts) - 2 for f in faces)

    def box(self, label, o, axes, half, swatch, chamfer=0.002, mirror=True):
        """底面中心在 o 的倒角方塊，往 N 長出 2 × half[2]。"""
        u, v, n = axes
        hu, hv, hn = half
        rings = [[o + u * (a * (hu - d)) + v * (b * (hv - d)) + n * z
                  for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                 for z, d in ((0, 0), (2 * hn - chamfer, 0), (2 * hn, chamfer))]
        self.loft(label, rings, swatch, smooth=False, mirror=mirror)

    def lathe(self, label, o, axes, prof, swatch, n=24, mirror=True, pick=None):
        """繞 N 軸的迴轉體；prof：[(半徑, 高度)]，由底到頂。"""
        u, v, nn = axes
        rings = [[o + (u * math.cos(q) + v * math.sin(q)) * r + nn * z
                  for q in (2 * math.pi * k / n for k in range(n))] for r, z in prof]
        self.loft(label, rings, swatch, mirror=mirror)


# ---------------------------------------------------------------------------
# 1. 遮光罩前緣移位
# ---------------------------------------------------------------------------
def visible(name, n=16):
    """從機長眼位看，螢幕取樣點沒有被擋住的比例（避開最外圈，不計外框）。"""
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    ob = OBJ[PREFIX + name]
    c = [ob.matrix_world @ v.co for v in ob.data.vertices]   # 左下、右下、右上、左上
    ok = 0
    for i in range(n):
        for j in range(n):
            a, b = (i + 0.5) / n, (j + 0.5) / n
            p = c[0].lerp(c[1], a).lerp(c[3].lerp(c[2], a), b)
            d = p - EYE
            ok += not bpy.context.scene.ray_cast(dg, EYE, d.normalized(), distance=d.length - 0.006)[0]
    return ok / (n * n)


before = {k: visible(k) for k in UPPER}
moved = {}
for name, pick in (('Glareshield', lambda p: p.y < 32.90), ('FCU_Knobs', lambda p: True)):
    ob = OBJ[PREFIX + name]
    mw, inv = ob.matrix_world, ob.matrix_world.inverted()
    k = 0
    for v in ob.data.vertices:
        p = mw @ v.co
        if pick(p):
            v.co = inv @ (p + SHIFT)
            k += 1
        elif name == 'Glareshield' and abs(p.y - 33.0) < 0.002:   # 底面內緣跟著上移，維持水平
            v.co = inv @ (p + Vector((0, 0, SHIFT.z)))
    ob.data.update()
    moved[name] = k
print(f'[v19] 遮光罩前緣移位：{moved}')
for k in UPPER:
    now = visible(k)
    print(f'[v19] {k} 可見比例 {before[k]:.0%} → {now:.0%}')
    if now < 0.90:                                     # 副駕駛側螢幕邊角會被旋鈕擋到一點
        raise SystemExit(f'{k} 仍有遮擋')

# ---------------------------------------------------------------------------
# 2. 外側螢幕、出風口、旋鈕面板
# ---------------------------------------------------------------------------
A0, A1 = Vector((-0.98, 32.865, 4.62)), Vector((-0.98, 33.0, 5.33))          # 左外板四角（v03；上外角 v18 收回）
B0, B1 = Vector((-1.901, 32.660, 4.62)), Vector((-1.791, 32.747, 5.30))


def plate(f, z):
    """左外板上的點：f 0（內緣）～1（外緣），z 高度。"""
    a = A0.lerp(A1, (z - A0.z) / (A1.z - A0.z))
    b = B0.lerp(B1, (z - B0.z) / (B1.z - B0.z))
    p = a.lerp(b, f)
    return Vector((p.x, p.y, z))


def plate_frame(f, z):
    """左外板局部座標：U 往右（駕駛視角）、V 往上、N 朝駕駛。"""
    u = (plate(f - 0.05, z) - plate(f + 0.05, z)).normalized()
    v = plate(f, z + 0.02) - plate(f, z - 0.02)
    v = (v - u * v.dot(u)).normalized()
    return plate(f, z), (u, v, u.cross(v))


panel = Editor(OBJ[PREFIX + 'MainPanel'])
bez = Editor(OBJ[PREFIX + 'Bezels'])


def ring(o, axes, w, h, r, z, seg=4):
    u, v, n = axes
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append(o + u * (cx + r * math.cos(a)) + v * (cy + r * math.sin(a)) + n * z)
    return pts


o, axes = plate_frame(0.222, 5.121)
U, V, N = axes
M = 0.016
FACE = 0.018                                           # 螢幕面離外板的高度
# 外框：圓角斷面，內緣收在螢幕邊
bez.loft('外框', [ring(o, axes, SCREEN_W + 2 * M + 0.006, SCREEN_H + 2 * M + 0.006, 0.012, -0.02),
                 ring(o, axes, SCREEN_W + 2 * M, SCREEN_H + 2 * M, 0.012, FACE + 0.006),
                 ring(o, axes, SCREEN_W + 2 * M - 0.008, SCREEN_H + 2 * M - 0.008, 0.010, FACE + 0.010),
                 ring(o, axes, SCREEN_W + 0.004, SCREEN_H + 0.004, 0.003, FACE + 0.006),
                 ring(o, axes, SCREEN_W - 0.002, SCREEN_H - 0.002, 0.001, FACE - 0.002)], 'bezel', smooth=False)
# 出風口：外框＋暗底＋五片可調葉片
vo, va = plate_frame(0.62, 5.195)
VW, VH = 0.20, 0.085
panel.loft('出風口', [ring(vo, va, VW + 0.024, VH + 0.024, 0.014, -0.01), ring(vo, va, VW + 0.024, VH + 0.024, 0.014, 0.008),
                     ring(vo, va, VW + 0.012, VH + 0.012, 0.010, 0.012), ring(vo, va, VW, VH, 0.006, 0.010),
                     ring(vo, va, VW - 0.004, VH - 0.004, 0.005, 0.001)], 'bezel', smooth=False)
panel.box('出風口', vo + va[2] * 0.001, va, (VW / 2 - 0.002, VH / 2 - 0.002, 0.0005), 'black', chamfer=0.0004)
for i in range(5):
    q = vo + va[1] * (VH * ((i + 0.5) / 5 - 0.5))
    tilt = math.radians(28)
    v2 = va[1] * math.cos(tilt) + va[2] * math.sin(tilt)
    n2 = va[0].cross(v2)
    panel.box('出風口', q + va[2] * 0.006 - n2 * 0.0008, (va[0], v2, n2), (VW / 2 - 0.004, 0.0062, 0.0008), 'seat', chamfer=0.0005)
panel.box('出風口', vo + va[2] * 0.010, va, (0.007, 0.012, 0.004), 'knob')
# 旋鈕面板：螢幕亮度、儀表燈、地圖燈
po, pa = plate_frame(0.62, 5.055)
panel.box('旋鈕面板', po - pa[2] * 0.004, pa, (0.110, 0.045, 0.005), 'panel', chamfer=0.003)
for i in range(3):
    q = po + pa[0] * (-0.066 + 0.066 * i) + pa[2] * 0.006
    panel.lathe('旋鈕面板', q, pa, [(0.0165, 0), (0.0165, 0.003), (0.0150, 0.004)], 'black')
    panel.lathe('旋鈕面板', q, pa, [(0.0120, 0.003), (0.0115, 0.017), (0.0100, 0.0195)], 'knob', n=20)
    a = math.radians((-40, 15, 60)[i])
    d = pa[1] * math.cos(a) + pa[0] * math.sin(a)
    panel.box('旋鈕面板', q + pa[2] * 0.0193 + d * 0.005, (pa[2].cross(d), d, pa[2]), (0.0009, 0.0048, 0.0005), 'white', chamfer=0.0003)
# 外板分割縫與四角螺絲
for z in (4.965, 5.275):
    pts = [plate(f, z) for f in (0.03, 0.97)]
    d = (pts[1] - pts[0]).normalized()
    _, ax = plate_frame(0.5, z)
    n = ax[2]
    panel.box('分割縫', (pts[0] + pts[1]) / 2 - n * 0.0004, (d, n.cross(d), n), ((pts[1] - pts[0]).length / 2, 0.0014, 0.0008), 'black', chamfer=0.0004)
for f, z in ((0.45, 5.255), (0.80, 5.255), (0.45, 4.985), (0.80, 4.985), (0.93, 5.12)):
    q, ax = plate_frame(f, z)
    panel.lathe('螺絲', q - ax[2] * 0.001, ax, [(0.0050, 0), (0.0050, 0.0022), (0.0040, 0.0030)], 'metal', n=12)


def finish(ed):
    ed.bm.to_mesh(ed.ob.data)
    ed.bm.free()
    ed.ob.data.update()
    print(f'[v19] {ed.ob.name}：{ed.count}')


finish(panel)
finish(bez)

ref = OBJ[PREFIX + 'PFD_L']
for side, sx in (('L', 1), ('R', -1)):
    c = [o + U * (a * SCREEN_W / 2) + V * (b * SCREEN_H / 2) + N * FACE for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    if sx < 0:                                         # 鏡像後左右對調，維持「左下、右下、右上、左上」
        c = [Vector((-p.x, p.y, p.z)) for p in (c[1], c[0], c[3], c[2])]
    ob = ref.copy()
    ob.data = ref.data.copy()
    ob.name = ob.data.name = PREFIX + 'OIS_' + side
    for col in ref.users_collection:
        col.objects.link(ob)
    inv = ref.matrix_world.inverted()
    for v, p in zip(ob.data.vertices, c):
        v.co = inv @ p
    ob.data.update()
    nrm = (ob.matrix_world.to_3x3() @ ob.data.polygons[0].normal)
    if nrm.y > 0:
        raise SystemExit(f'OIS_{side} 法線朝前')
    share = visible('OIS_' + side)
    print(f'[v19] OIS_{side} 機長眼位可見比例 {share:.0%}')
    if side == 'L' and share < 0.95:
        raise SystemExit('左側資訊螢幕被遮擋')

# ---------------------------------------------------------------------------
# 3. 檢查座艙零件沒有穿出機身（同 v18 的判定；前緣移位與外側零件都靠近蒙皮）
# ---------------------------------------------------------------------------
hv, hf = [], []
for name in ('Fuselage', 'Cockpit_Windshield'):
    ob = OBJ['SLX_A350_' + name]
    base = len(hv)
    hv += [ob.matrix_world @ v.co for v in ob.data.vertices]
    hf += [[base + i for i in p.vertices] for p in ob.data.polygons]
hull = BVHTree.FromPolygons(hv, hf)


def protrusion(p):
    """從座艙中心往外，點超出外表面的距離（公尺）；負值表示在機身內。"""
    c = Vector((0, min(p.y, 32.2), 5.3))
    d = p - c
    r = d.length
    d.normalize()
    loc = hull.ray_cast(c + d * 8, -d, 8)[0]
    return r - (loc - c).length if loc is not None else -1.0


for name in ('Glareshield', 'FCU_Knobs', 'MainPanel', 'Bezels', 'OIS_L', 'OIS_R'):
    ob = OBJ[PREFIX + name]
    worst = max(protrusion(ob.matrix_world @ v.co) for v in ob.data.vertices)
    print(f'[v19] {name} 距外表面最近 {-worst * 100:.1f} cm')
    if worst > 0:
        raise SystemExit(f'{name} 穿出機身')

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
print('[v19] 完成', DST_BLEND, DST_GLB)
