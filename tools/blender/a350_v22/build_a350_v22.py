# A350-1000 v22（精細化 F25）：碳纖斜紋統一比例、翼尖小翼貼圖提高解析度、機翼色調層次。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v22.py -- <參數>）：
#   python -I build_a350_v22.py <v21 .blend> <輸出 v22 .blend> <貼圖資料夾> <輸出 .glb>
#
# v01 的碳纖貼圖只有兩個色階，在垂尾上一格約 18 cm，看起來是棋盤格，和後機身的細紋也對不上。
# v22 改畫 2/2 斜紋，依各零件的實際 UV 比例換算紗束寬，垂尾、方向舵、翼尖小翼的織紋大小一致。
# 幾何、節點與塗裝分界不變；只有垂尾與方向舵的 UV 放大（貼圖重複），
# 原本 u、v 兩軸比例不同（約 16 m 與 11 m），一併修正，織紋才不會被拉長。
import os
import sys

import bpy
import numpy as np

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import surface_textures_v22 as X  # noqa: E402

REPEAT_M = 11.0 / 3                                    # 垂尾與方向舵上，一張碳纖貼圖涵蓋的公尺數
CARBON_PARTS = ('SLX_A350_Vertical_Tail', 'SLX_A350_Rudder')

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ, MAT = bpy.data.objects, bpy.data.materials


def metres_per_uv(names, mat_name):
    """以三角形面積加權，求 u、v 方向每 1 單位對應的公尺數。"""
    su = sv = area = 0.0
    for name in names:
        o = OBJ[name]
        me = o.data
        me.calc_loop_triangles()
        uv = me.uv_layers.active.data
        slots = [s.material.name if s.material else '' for s in o.material_slots]
        for t in me.loop_triangles:
            if slots[t.material_index] != mat_name:
                continue
            p = np.array([o.matrix_world @ me.vertices[i].co for i in t.vertices])
            q = np.array([uv[i].uv for i in t.loops])
            e, d = (p[1:] - p[0]).T, (q[1:] - q[0]).T
            if abs(np.linalg.det(d)) < 1e-7 or t.area < 1e-4:
                continue
            j = e @ np.linalg.inv(d)                   # 3×2：位置對 UV 的偏微分
            su += np.linalg.norm(j[:, 0]) * t.area
            sv += np.linalg.norm(j[:, 1]) * t.area
            area += t.area
    return su / area, sv / area


def swap_images(mat_name, swap):
    m, done = MAT[mat_name], set()
    for node in m.node_tree.nodes:
        if node.type == 'TEX_IMAGE' and node.image and os.path.splitext(node.image.name)[0] in swap:
            key = os.path.splitext(node.image.name)[0]
            path, non_color = swap[key]
            img = bpy.data.images.load(path, check_existing=True)
            img.name = os.path.splitext(os.path.basename(path))[0]
            if non_color:
                img.colorspace_settings.name = 'Non-Color'
            node.image = img
            done.add(key)
    if set(swap) - done:
        raise SystemExit(f'{mat_name} 缺少貼圖節點：{sorted(set(swap) - done)}')


# 1. 垂尾與方向舵
users = sorted(o.name for o in OBJ if o.type == 'MESH' and any(s.material == MAT['M_SLX_CarbonObsidian'] for s in o.material_slots))
if users != sorted(CARBON_PARTS):
    raise SystemExit(f'碳纖材質的使用零件與預期不同：{users}')
mu, mv = metres_per_uv(CARBON_PARTS, 'M_SLX_CarbonObsidian')
print(f'[v22] 垂尾 UV 1 單位＝u {mu:.2f} m、v {mv:.2f} m')
for name in CARBON_PARTS:
    for d in OBJ[name].data.uv_layers.active.data:
        d.uv = (d.uv[0] * mu / REPEAT_M, d.uv[1] * mv / REPEAT_M)
base, orm, yarns = X.make_carbon(TEX_DIR, REPEAT_M)
print(f'[v22] 碳纖貼圖一張 {yarns} 束紗')
swap_images('M_SLX_CarbonObsidian', {'T_SLX_Carbon_BaseColor': (base, False), 'T_SLX_Carbon_ORM': (orm, True)})

# 2. 翼尖小翼
wu, wv = metres_per_uv(('SLX_A350_Winglet_L', 'SLX_A350_Winglet_R'), 'M_SLX_Winglet_Master')
print(f'[v22] 小翼 UV 1 單位＝u {wu:.2f} m、v {wv:.2f} m')
base, orm = X.make_winglet(TEX_DIR, wu, wv)
swap_images('M_SLX_Winglet_Master', {'T_SLX_Winglet_BaseColor': (base, False), 'T_SLX_Winglet_ORM': (orm, True)})

# 3. 機翼與水平尾翼
old = os.path.join(TEX_DIR, 'T_SLX_Wing_v02_')
base, orm = X.make_wing(TEX_DIR, old + 'BaseColor.png', old + 'ORM.png')
swap_images('M_SLX_Wing_v02', {'T_SLX_Wing_v02_BaseColor': (base, False), 'T_SLX_Wing_v02_ORM': (orm, True)})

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
print('[v22] 完成', DST_BLEND, DST_GLB)
