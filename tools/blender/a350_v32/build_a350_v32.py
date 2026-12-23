# A350-1000 v32（精細化 F35）：機身接縫調淡。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v32.py -- <參數>）：
#   python -I build_a350_v32.py <v31 .blend> <輸出 v32 .blend> <貼圖資料夾> <輸出 .glb>
#
# 機身法線貼圖的縱向與環狀接縫在近處反光過強，看起來像 2～3 cm 寬的白線，鉚釘列呈虛線。
# 法線強度由 1.0 降為 0.4；貼圖、網格與節點不變。強度為目視調整，不是量測資料。
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
STRENGTH = 0.4
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))

nodes = [n for n in bpy.data.materials['M_SLX_Fuselage_v02'].node_tree.nodes if n.type == 'NORMAL_MAP']
if len(nodes) != 1:
    raise SystemExit(f'機身材質的法線節點數量 {len(nodes)}')
print(f'[v32] 機身法線強度 {nodes[0].inputs["Strength"].default_value:.2f} → {STRENGTH}')
nodes[0].inputs['Strength'].default_value = STRENGTH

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
print('[v32] 完成', DST_BLEND, DST_GLB)
