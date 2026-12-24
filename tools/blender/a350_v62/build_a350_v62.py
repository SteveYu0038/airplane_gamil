# A350-1000 v62（精細化 F72）：機腹整流罩、艙門與起落架支柱門的漆色，與相鄰的機身、機翼一致。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v62.py -- <參數>）：
#   python -I build_a350_v62.py <v61 .blend> <輸出 v62 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v61 為底，只改材質：
# - 金色零件原本是 (221,197,153)，機身貼圖的金色是 (224,194,158)，相鄰時零件偏橄欖綠；改用機身的數值。
# - 主起落架支柱門收起後是機翼下表面的一部分，v59 機翼改淺灰漆後仍是近白色；改用機翼的漆色。
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
MAT = bpy.data.materials

FUSELAGE_GOLD = ((224, 194, 158), 0.85, 0.17)     # 機身貼圖金色區的底色（sRGB）、金屬度、粗糙度
WING_PAINT = ((165, 173, 181), 0.03, 0.38)        # 機翼貼圖的漆面（v59）


def paint(mat, spec):
    rgb, metal, rough = spec
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    lin = [((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb]
    for name, value in (('Base Color', (*lin, 1)), ('Metallic', metal), ('Roughness', rough)):
        sock = bsdf.inputs[name]
        if sock.is_linked:
            raise SystemExit(f'{mat.name} 的 {name} 接了貼圖或頂點色，不能直接改數值')
        sock.default_value = value


paint(MAT['M_SLX_EarthGold'], FUSELAGE_GOLD)
door_paint = MAT['M_SLX_WingGrey'].copy()
door_paint.name = 'M_SLX_WingPaint'
paint(door_paint, WING_PAINT)
for side in 'LR':
    slots = bpy.data.objects[f'SLX_A350_MainGear_Door_{side}'].data.materials
    hit = [i for i, m in enumerate(slots) if m and m.name == 'M_SLX_WingGrey']
    if not hit:
        raise SystemExit(f'MainGear_Door_{side} 沒有 M_SLX_WingGrey')
    for i in hit:
        slots[i] = door_paint
print('[v62] 金色零件與支柱門漆色已更新')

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
print('[v62] 完成', DST_BLEND, DST_GLB)
