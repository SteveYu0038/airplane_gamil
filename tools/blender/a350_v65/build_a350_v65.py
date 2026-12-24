# A350-1000 v65（精細化 F75）：發動機進氣道內壁與輪胎的表面質感。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v65.py -- <參數>）：
#   python -I build_a350_v65.py <v64 .blend> <輸出 v65 .blend> <貼圖資料夾> <輸出 .glb>
#
# 只改材質與頂點色，不增加面數、不增加貼圖：
# - 進氣道內壁原本沿用機身的光亮白漆，改為霧面吸音襯裡，越往內越暗；風扇葉尖處為深色耐磨環。
# - 輪胎改用新材質，胎面、溝槽、胎肩與胎側以頂點色區分深淺。
# 顏色與深淺為遊戲用推估（需驗證）。
import math
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials
P = 'SLX_A350_'


def new_material(name, linear, rough):
    mat = MAT.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*linear, 1)
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Roughness'].default_value = rough
    return mat


# ── 進氣道內壁 ────────────────────────────────────────────────────────────
LINER = new_material('M_SLX_InletLiner', (0.50, 0.51, 0.52), 0.55)
Y_LIP, Y_FAN, Y_CASE = 7.45, 6.62, 6.05                # 前緣金屬環後方、葉尖前緣、內壁後端（世界座標 y）
for side in 'LR':
    cowl = OBJ[f'{P}Engine6_Cowl_{side}']
    spinner = OBJ[f'{P}Engine6_Spinner_{side}']
    axis = spinner.matrix_world.translation
    me, mw = cowl.data, cowl.matrix_world
    rot = mw.to_3x3()
    white = [m.name for m in me.materials].index('M_SLX_PearlWhite')
    me.materials.append(LINER)
    liner = len(me.materials) - 1
    col = me.color_attributes['Weathering']
    count = 0
    for p in me.polygons:
        if p.material_index != white:
            continue
        c, n = mw @ p.center, rot @ p.normal
        if n.x * (c.x - axis.x) + n.z * (c.z - axis.z) >= 0:   # 只取朝向中心軸的面
            continue
        p.material_index = liner
        count += 1
        for i in p.loop_indices:
            y = (mw @ me.vertices[me.loops[i].vertex_index].co).y
            t = min(1.0, max(0.0, (Y_LIP - y) / (Y_LIP - Y_CASE)))
            s = 1.0 - 0.55 * t
            if c.y < Y_FAN + 0.1:                       # 葉尖外圈的耐磨環
                s *= 0.45
            col.data[i].color = (s, s, s, 1)
    if count < 500:
        raise SystemExit(f'Engine6_Cowl_{side} 內壁只找到 {count} 面')
    print(f'[v65] Engine6_Cowl_{side} 內壁 {count} 面改用吸音襯裡')

# ── 輪胎 ──────────────────────────────────────────────────────────────────
TIRE = new_material('M_SLX_Tire', (0.080, 0.078, 0.075), 0.88)
wheels = [o for o in OBJ if o.type == 'MESH' and o.name.startswith((P + 'MainWheel_', P + 'NoseWheel_'))
          and any(m and m.name == 'M_SLX_RubberTire' for m in o.data.materials)]
if len(wheels) != 14:
    raise SystemExit(f'輪胎應為 14 個，找到 {len(wheels)}')
done = set()
for o in wheels:
    me = o.data
    if me.name in done:
        continue
    done.add(me.name)
    k = [m.name for m in me.materials].index('M_SLX_RubberTire')
    me.materials[k] = TIRE
    axle, mw = o.parent.matrix_world.translation, o.matrix_world
    radius = [math.hypot(q.y, q.z) for q in ((mw @ v.co) - axle for v in me.vertices)]
    rmax = max(radius[i] for p in me.polygons if p.material_index == k for i in p.vertices)
    col = me.color_attributes['Weathering']
    for p in me.polygons:
        if p.material_index != k:
            continue
        for i in p.loop_indices:
            r = radius[me.loops[i].vertex_index] / rmax
            # 胎面磨耗後偏灰、溝槽最深、胎側乾淨偏黑
            s = 1.0 if r > .985 else .22 if r > .9785 else .62 if r > .96 else .40 if r > .80 else .30
            col.data[i].color = (s, s, s, 1)
print(f'[v65] 輪胎 {len(wheels)} 個改用 M_SLX_Tire')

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
print('[v65] 完成', DST_BLEND, DST_GLB)
