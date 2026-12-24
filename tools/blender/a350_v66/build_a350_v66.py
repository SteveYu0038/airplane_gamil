# A350-1000 v66（精細化 F76）：發動機尾噴口的金屬色與外涵道內壁。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v66.py -- <參數>）：
#   python -I build_a350_v66.py <v65 .blend> <輸出 v66 .blend> <貼圖資料夾> <輸出 .glb>
#
# 只改材質與頂點色，不增加面數、不增加貼圖：
# - 噴嘴與尾錐改用較粗糙的排氣金屬，減淡受熱變色的藍紫色。
# - 外涵道內壁由單一深色改為灰色襯裡，越往內越暗；涵道內的核心罩同樣往內漸暗。
# 顏色與深淺為遊戲用推估（需驗證）。
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials
P = 'SLX_A350_'

EXHAUST = MAT['M_SLX_Titanium'].copy()
EXHAUST.name = 'M_SLX_ExhaustMetal'
bsdf = next(n for n in EXHAUST.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Base Color'].default_value = (0.37, 0.345, 0.32, 1)
bsdf.inputs['Roughness'].default_value = 0.42

WARM = (1.04, 1.0, 0.94)                               # 去色後的基準色調
KEEP = 0.28                                            # 保留多少原本的受熱變色


def ramp(y, y_out, y_in, s_out, s_in):
    """y 由出口（y_out）往內（y_in）時，明暗由 s_out 降到 s_in。"""
    t = min(1.0, max(0.0, (y - y_out) / (y_in - y_out)))
    return s_out + (s_in - s_out) * t


def each_corner(obj, material, inward=None):
    """逐面走訪指定材質；inward＝True 只取朝向發動機軸線的面。回傳 (面, 角點編號, 世界 y)。"""
    me, mw = obj.data, obj.matrix_world
    rot = mw.to_3x3()
    k = [m.name for m in me.materials].index(material)
    for p in me.polygons:
        if p.material_index != k:
            continue
        c, n = mw @ p.center, rot @ p.normal
        if inward is not None and (n.x * (c.x - axis.x) + n.z * (c.z - axis.z) < 0) != inward:
            continue
        for i in p.loop_indices:
            yield p, i, (mw @ me.vertices[me.loops[i].vertex_index].co).y


for side in 'LR':
    axis = OBJ[f'{P}Engine6_Spinner_{side}'].matrix_world.translation

    core = OBJ[f'{P}Engine6_Core_{side}']
    col = core.data.color_attributes['Weathering'].data
    for _, i, _y in each_corner(core, 'M_SLX_Titanium'):
        c = col[i].color
        lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
        col[i].color = (*[min(1.0, KEEP * c[k] + (1 - KEEP) * lum * WARM[k]) for k in range(3)], 1)
    for _, i, y in each_corner(core, 'M_SLX_WingGrey'):
        c, s = col[i].color, ramp(y, 3.0, 5.6, 0.45, 0.10)
        col[i].color = (*[c[k] * s for k in range(3)], 1)
    slots = core.data.materials
    slots[[m.name for m in slots].index('M_SLX_Titanium')] = EXHAUST

    for part, s_out, s_in, y_out, y_in in (('Sleeve', 0.17, 0.08, 1.9, 3.95), ('Cowl', 0.08, 0.04, 3.95, 5.9)):
        obj = OBJ[f'{P}Engine6_{part}_{side}']
        me = obj.data
        names = [m.name for m in me.materials]
        if 'M_SLX_InletLiner' not in names:
            me.materials.append(MAT['M_SLX_InletLiner'])
            names.append('M_SLX_InletLiner')
        liner = names.index('M_SLX_InletLiner')
        col, faces = me.color_attributes['Weathering'].data, set()
        for p, i, y in each_corner(obj, 'M_SLX_DarkDuct', inward=True):
            s = ramp(y, y_out, y_in, s_out, s_in)
            col[i].color = (s, s, s, 1)
            faces.add(p.index)
        if len(faces) < 480:
            raise SystemExit(f'Engine6_{part}_{side} 外涵道內壁只找到 {len(faces)} 面')
        for f in faces:
            me.polygons[f].material_index = liner
        print(f'[v66] Engine6_{part}_{side} 外涵道內壁 {len(faces)} 面')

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
print('[v66] 完成', DST_BLEND, DST_GLB)
