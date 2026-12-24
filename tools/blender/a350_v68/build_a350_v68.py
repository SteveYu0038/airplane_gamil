# A350-1000 v68（精細化 F78）：發動機風扇葉片、整流罩與出口導流葉片的表面。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v68.py -- <參數>）：
#   python -I build_a350_v68.py <v67 .blend> <輸出 v68 .blend> <貼圖資料夾> <輸出 .glb>
#
# 只改材質與頂點色，不增加面數、不增加貼圖：
# - 風扇葉片原本接近鏡面，上半映出飽和藍天、下半全黑；改為緞面鈦合金，葉根與葉尖漸暗。
# - 整流罩由光亮金屬改為深灰半光澤漆，白色螺旋標記不變。
# - 風扇後方的出口導流葉片壓暗，不再從葉片間透出亮白色；
#   更深處的機匣與核心罩前段改用消光暗材質。
# 遊戲的環境光沒有遮蔽，短艙內的深淺以頂點色表示。顏色為遊戲用推估（需驗證）。
import math
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials
P = 'SLX_A350_Engine6_'


def surface(mat, linear, metallic, rough):
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*linear, 1)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = rough
    return mat


surface(MAT['M_SLX_FanBlades'], (0.34, 0.335, 0.33), 0.60, 0.46)
SPINNER = MAT['M_SLX_FanBlades'].copy()
SPINNER.name = 'M_SLX_SpinnerPaint'
surface(SPINNER, (0.075, 0.078, 0.083), 0.0, 0.36)


def shade(obj, tone):
    """依（半徑, 世界 y）設定每個角點的明暗。"""
    me, mw = obj.data, obj.matrix_world
    if me.color_attributes.get('Weathering') is None:
        me.color_attributes.new('Weathering', 'BYTE_COLOR', 'CORNER')
    col = me.color_attributes['Weathering']
    me.color_attributes.active_color = col
    tones = []
    for v in me.vertices:
        q = mw @ v.co
        tones.append(tone(math.hypot(q.x - axis.x, q.z - axis.z), q.y))
    for loop in me.loops:
        s = tones[loop.vertex_index]
        col.data[loop.index].color = (s, s, s, 1)


def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


for side in 'LR':
    spinner = OBJ[f'{P}Spinner_{side}']
    axis = spinner.matrix_world.translation.copy()
    fan = OBJ[f'{P}Fan_{side}']
    ys = [(fan.matrix_world @ v.co).y for v in fan.data.vertices]
    front, back = max(ys), min(ys)

    # 葉根深處最暗，中段最亮，葉尖貼近機匣處略暗；同一半徑上往後緣漸暗
    shade(fan, lambda r, y: (0.22 + 0.78 * smooth(0.45, 1.05, r)) * (1 - 0.25 * smooth(1.30, 1.44, r))
          * (0.62 + 0.38 * smooth(back, front, y)))
    shade(OBJ[f'{P}OGV_{side}'], lambda r, y: 0.16)
    spinner.data.materials[0] = SPINNER

    # 風扇後方的深處：斜看時霧面塗層仍會反光，頂點色壓不住，改用既有的消光暗材質
    deep = {}
    for part, name, limit in (('Cowl', 'M_SLX_InletLiner', lambda y: y < 6.05), ('Core', 'M_SLX_WingGrey', lambda y: y > 5.0)):
        obj = OBJ[f'{P}{part}_{side}']
        me, mw = obj.data, obj.matrix_world
        k = [m.name for m in me.materials].index(name)
        me.materials.append(MAT['M_SLX_SlotShade'])
        hits = [p for p in me.polygons if p.material_index == k and limit((mw @ p.center).y)]
        for p in hits:
            p.material_index = len(me.materials) - 1
        deep[part] = len(hits)
        if not hits:
            raise SystemExit(f'{part}_{side} 深處找不到面')
    print(f'[v68] 風扇後方消光：{deep}')
    print(f'[v68] 風扇_{side} {len(fan.data.polygons)} 面，前後緣 y {back:.2f}～{front:.2f}')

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
print('[v68] 完成', DST_BLEND, DST_GLB)
