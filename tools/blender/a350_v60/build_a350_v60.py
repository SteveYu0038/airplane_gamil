# A350-1000 v60（精細化 F69）：擾流板四周補縫底，遠看不再呈黑點虛線。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v60.py -- <參數>）：
#   python -I build_a350_v60.py <v59 .blend> <輸出 v60 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾沿用 v59，不增加貼圖
#
# 以 v59 為底，只在主翼網格加縫底；其他零件、貼圖與座艙不動。
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_v60 as GP  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
GP.build()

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
print('[v60] 完成', DST_BLEND, DST_GLB)
