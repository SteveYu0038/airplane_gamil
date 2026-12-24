# A350-1000 v67（精細化 F77）：駕駛艙窗周圍黑色面罩的邊線。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v67.py -- <參數>）：
#   python -I build_a350_v67.py <v66 .blend> <輸出 v67 .blend> <貼圖資料夾> <輸出 .glb>
#
# 面罩原本只畫在機身貼圖上，近看邊緣呈波浪狀。v67 沿輪廓加一圈貼合蒙皮的細帶，
# 沿用機身材質與貼圖，不增加材質、不增加貼圖；形狀見 mask_v67.py。
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mask_v67 import Skin, edge_band  # noqa: E402

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects

hull = OBJ['SLX_A350_Fuselage']
skin = Skin(hull)
verts, normals, uvs, faces = edge_band(skin)
me = bpy.data.meshes.new('SLX_A350_Fuselage_MaskEdge')
me.from_pydata(verts, [], faces)
me.materials.append(hull.data.materials[0])
layer = me.uv_layers.new(name='UVMap').data
for loop in me.loops:
    layer[loop.index].uv = uvs[loop.vertex_index]
me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
me.normals_split_custom_set_from_vertices(normals)
band = OBJ.new(me.name, me)
hull.users_collection[0].objects.link(band)
band.parent = hull.parent
band.matrix_parent_inverse = hull.matrix_parent_inverse.copy()
band.matrix_basis = hull.matrix_basis.copy()

# 核對：細帶每個面的角點、邊中點與中心都在蒙皮外側
low = 9.0
for p in me.polygons:
    c = [me.vertices[i].co for i in p.vertices]
    for q in [p.center] + [(c[i] + c[i - 1]) / 2 for i in range(4)]:
        co, nor, _ = skin.at(q)
        low = min(low, (q - co).dot(nor))
print(f'[v67] 面罩邊線 {len(faces)} 個四邊形，離蒙皮最小 {low * 1000:.2f} mm')
assert low > 0.0005, '細帶陷入蒙皮'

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
print('[v67] 完成', DST_BLEND, DST_GLB)
