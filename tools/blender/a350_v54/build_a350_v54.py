# A350-1000 v54（精細化 F60）：座椅皮革改為均勻底色。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v54.py -- <參數>）：
#   python -I build_a350_v54.py <v53 .blend> <輸出 v54 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾要有 v53 的 T_SLX_Cockpit_v53_*
#
# 以 v53 為底，只換座艙圖集；幾何、貼圖座標與外觀不動。
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import leather_v54 as LE  # noqa: E402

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


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v53_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = LE.build(TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v53_BaseColor': (base, False), 'T_SLX_Cockpit_v53_ORM': (orm, True), 'T_SLX_Cockpit_v53_Emissive': (emis, False)})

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
print('[v54] 完成', DST_BLEND, DST_GLB)
