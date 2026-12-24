# A350-1000 v63（精細化 F73）：輪艙由貼在蒙皮外的黑色面板，改為有深度的艙室。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v63.py -- <參數>）：
#   python -I build_a350_v63.py <v62 .blend> <輸出 v63 .blend> <貼圖資料夾> <輸出 .glb>
#
# - 機腹整流罩與機鼻蒙皮沿輪艙開口切開，開口內的蒙皮拆成 SLX_A350_{NoseHatch,MainHatch_L,MainHatch_R}，收輪時顯示。
# - SLX_A350_{NoseWell,MainWell_L,MainWell_R} 重建為艙室（側壁、頂面、隔框、縱樑、管線、設備盒）。
# - 艙門四周的窄邊改為深色密封邊。
# 艙內配置為遊戲用推估，不代表實機構造（需驗證）。
import os
import sys

import bpy
from mathutils import Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bay_v63 import Bay, bvh, cut_hatch, dress_door_rim, make_bay  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials
P = 'SLX_A350_'
tris = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)

paint = MAT.new('M_SLX_BayPaint')                      # 艙內底漆（顏色需驗證）
paint.use_nodes = True
bsdf = next(n for n in paint.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Base Color'].default_value = (*[((c / 255 + 0.055) / 1.055) ** 2.4 for c in (188, 192, 184)], 1)
bsdf.inputs['Metallic'].default_value = 0.0
bsdf.inputs['Roughness'].default_value = 0.62

# ── 主輪艙：x 0.9～3.0、y −5.4～−0.8，頂面不超過機身、機翼與襟翼的下緣 ─────────────
X0, X1, Y0, Y1 = 0.9, 3.0, -5.4, -0.8
XS = [X0, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, X1]
above = [bvh(o) for o in OBJ if o.type == 'MESH' and o.name.startswith(
    tuple(P + n for n in ('Fuselage', 'Belly_Fairing', 'Wing_', 'Flap_', 'DroopPanel')))]
CLEAR, skin_z = {}, 2.3
for x in XS:
    z = 9.0
    for k in range(47):
        o = Vector((-min(x, X1 - 0.01), Y0 + 0.02 + (Y1 - Y0 - 0.04) * k / 46, skin_z))
        z = min([z] + [h[0].z for h in (t.ray_cast(o, Vector((0, 0, 1))) for t in above) if h[0]])
    CLEAR[x] = z - 0.04
print('[v63] 主輪艙頂面高度', {x: round(z, 2) for x, z in CLEAR.items()})


def main_ceiling(x):
    x = min(max(abs(x), X0), X1)
    i = next(i for i in range(len(XS) - 1) if x <= XS[i + 1])
    a, b = XS[i], XS[i + 1]
    return CLEAR[a] + (CLEAR[b] - CLEAR[a]) * (x - a) / (b - a)


FRAMES = [-4.75, -4.1, -3.45, -2.8, -2.15, -1.5]


def main_extras(sx):
    def add(bay):
        top = lambda x, d: main_ceiling(x) - d
        for x in (1.65, 2.25):                         # 縱樑
            bay.box((sx * x - .025, Y0, top(x, .20)), (sx * x + .025, Y1, top(x, .12)), gain=1.4, skip=('-y', '+y'))
        for x, d, r, tint in ((1.35, .17, .016, Bay.PIPE), (1.42, .17, .012, Bay.PIPE), (1.95, .20, .022, Bay.PIPE),
                              (2.02, .19, .012, Bay.HOSE), (2.55, .22, .018, Bay.PIPE), (2.62, .20, .012, Bay.HOSE)):
            bay.tube([(sx * x, Y0, top(x, d)), (sx * x, -3.2, top(x, d)), (sx * (x + .05), -3.0, top(x, d)), (sx * (x + .05), Y1, top(x, d))],
                     r, tint, gain=1.8)
        for y, x, r, tint in ((-4.45, 1.1, .02, Bay.PIPE), (-2.45, 1.1, .02, Bay.PIPE), (-1.85, 1.3, .013, Bay.HOSE)):
            bay.tube([(sx * x, y, top(x, .15)), (sx * 1.8, y, top(1.8, .24)), (sx * 2.5, y, top(2.5, .28)), (sx * 2.96, y, top(2.96, .26))],
                     r, tint, gain=1.8)
        for x, y, w, l, h in ((2.10, -3.78, .30, .42, .22), (2.72, -4.42, .22, .34, .26), (1.50, -1.84, .26, .36, .10), (2.70, -1.16, .24, .30, .20)):
            z = top(x + w / 2, .10) if x < 2.6 else top(X1, .06)
            bay.box((sx * x - w / 2, y - l / 2, z - h), (sx * x + w / 2, y + l / 2, z), Bay.BOX, gain=1.8)
    return add


added = 0
fairing = OBJ[P + 'Belly_Fairing']
for side, sx in (('L', -1), ('R', 1)):
    rect = (*sorted((sx * X0, sx * X1)), Y0, Y1)
    hatch, rim = cut_hatch(fairing, f'{P}MainHatch_{side}', rect, 2.45)
    n = make_bay(OBJ[f'{P}MainWell_{side}'], paint, rim, rect, sorted(sx * x for x in XS), main_ceiling, FRAMES, main_extras(sx))
    print(f'[v63] MainWell_{side} {n} 面、蓋板 {tris(hatch)} 面、切口 {len(rim)} 段')

# ── 前輪艙：x ±0.5、y 28.9～31.9，上方到駕駛艙地板（4.45 m）之間沒有零件 ────────────
RECT = (-0.5, 0.5, 28.9, 31.9)
TOP = 3.30


def nose_extras(bay):
    # 支柱的橫軸：支柱繞 y 29.4、z 2.6 轉動，兩端接到側壁
    bay.tube([(-.5, 29.4, 2.6), (.5, 29.4, 2.6)], .055, Bay.PAINT, gain=1.7, n=10)
    for s in (-1, 1):
        bay.box((min(s * .5, s * .40), 29.27, 2.50), (max(s * .5, s * .40), 29.53, 2.72), gain=1.4)
        bay.tube([(s * .42, 28.9, 2.95), (s * .42, 31.9, 2.95)], .016, Bay.PIPE, gain=1.8)
        bay.tube([(s * .43, 28.9, 2.86), (s * .43, 31.9, 2.86)], .011, Bay.HOSE, gain=1.8)
        bay.box((s * .22 - .02, 28.9, TOP - .20), (s * .22 + .02, 31.9, TOP - .12), gain=1.4, skip=('-y', '+y'))
    bay.box((-.16, 30.35, TOP - .30), (.16, 30.75, TOP - .10), Bay.BOX, gain=1.8)


fuselage = OBJ[P + 'Fuselage']
hatch, rim = cut_hatch(fuselage, P + 'NoseHatch', RECT, 2.7)
n = make_bay(OBJ[P + 'NoseWell'], paint, rim, RECT, [-.5, 0.0, .5], lambda x: TOP, [29.0, 29.75, 30.3, 30.85, 31.4], nose_extras)
print(f'[v63] NoseWell {n} 面、蓋板 {tris(hatch)} 面、切口 {len(rim)} 段')

for d in ('MainDoor_L', 'MainDoor_R', 'NoseDoor_L', 'NoseDoor_R'):
    print(f'[v63] {d} 窄邊 {dress_door_rim(OBJ[P + d])} 面改為深色密封邊')

# ── 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v63] 完成', DST_BLEND, DST_GLB)
