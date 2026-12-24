# A350-1000 v61（精細化 F70）：機翼與水平尾翼的前緣金屬蒙皮改為獨立材質，交界不再呈鋸齒。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v61.py -- <參數>）：
#   python -I build_a350_v61.py <v60 .blend> <輸出 v61 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾要有 T_SLX_Wing_v59_BaseColor、T_SLX_Wing_v59_ORM
#
# 以 v60 為底，只切開前緣網格並換機翼的底色與表面貼圖；外形、貼圖座標、機身塗裝與座艙不動。
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'a350_v02'))
import edge_v61 as EG  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
MAT = bpy.data.materials


def swap_images(mat_name, swap):
    done = set()
    for node in MAT[mat_name].node_tree.nodes:
        if node.type != 'TEX_IMAGE' or node.image is None:
            continue
        key = os.path.splitext(node.image.name)[0]
        if key not in swap:
            continue
        path, non_color = swap[key]
        img = bpy.data.images.load(path, check_existing=True)
        img.name = os.path.splitext(os.path.basename(path))[0]
        if non_color:
            img.colorspace_settings.name = 'Non-Color'
        node.image = img
        done.add(key)
    if set(swap) - done:
        raise SystemExit(f'{mat_name} 缺少貼圖節點：{sorted(set(swap) - done)}')


names = ('T_SLX_Wing_v59_BaseColor', 'T_SLX_Wing_v59_ORM')
base, orm = EG.textures(TEX_DIR, *(os.path.join(TEX_DIR, f'{n}.png') for n in names))
swap_images('M_SLX_Wing_v02', {names[0]: (base, False), names[1]: (orm, True)})
EG.build(MAT['M_SLX_Wing_v02'])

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
print('[v61] 完成', DST_BLEND, DST_GLB)
