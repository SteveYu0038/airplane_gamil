# A350-1000 v05（精細化 F7）：駕駛艙面板貼圖依實際尺寸重排。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_cockpit_v05.py -- <參數>）：
#   python -I build_a350_cockpit_v05.py <v04 .blend> <輸出 v05 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 以 v04 為底，只改座艙面板材質：
#   - 以 cockpit_textures_v05.py 產生 T_SLX_Cockpit_v05_{BaseColor,ORM,Emissive}（寫入貼圖資料夾），
#     材質 M_SLX_Cockpit_v03 改名 M_SLX_Cockpit_v05 並換上新貼圖。
#   - 中央台上表面與兩個 KCCU 上表面改為旋轉 90° 的 UV（依頂點座標重算），其餘面 UV 不變。
# 幾何、節點與 extras 與 v04 相同。
import os
import sys

import bpy
from mathutils import Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cockpit_textures_v05 as CT  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials

# ---------------------------------------------------------------------------
# 1. 貼圖與材質
# ---------------------------------------------------------------------------
print('[v05] 產生座艙貼圖集…')
tex_base, tex_orm, tex_emis = CT.build(FONT_DIR, TEX_DIR)

m = MAT.get('M_SLX_Cockpit_v03')
if m is None:
    raise SystemExit('找不到 M_SLX_Cockpit_v03（輸入須為 v03 以後的 .blend）')
m.name = 'M_SLX_Cockpit_v05'
swap = {
    'T_SLX_Cockpit_v03_BaseColor': (tex_base, False),
    'T_SLX_Cockpit_v03_ORM': (tex_orm, True),
    'T_SLX_Cockpit_v03_Emissive': (tex_emis, False),
}
done = set()
for node in m.node_tree.nodes:
    if node.type != 'TEX_IMAGE' or node.image is None:
        continue
    key = node.image.name
    if key not in swap:
        continue
    path, non_color = swap[key]
    img = bpy.data.images.load(path, check_existing=True)
    img.name = os.path.splitext(os.path.basename(path))[0]
    if non_color:
        img.colorspace_settings.name = 'Non-Color'
    node.image = img
    done.add(key)
missing = set(swap) - done
if missing:
    raise SystemExit(f'材質缺少貼圖節點：{sorted(missing)}')

# ---------------------------------------------------------------------------
# 2. 中央台與 KCCU 上表面：旋轉 UV
# ---------------------------------------------------------------------------
def in_region(uv, name):
    x0, y0, x1, y1 = CT.REGIONS[name]
    px, py = uv.x * CT.SIZE, (1 - uv.y) * CT.SIZE
    return x0 - 0.5 <= px <= x1 + 0.5 and y0 - 0.5 <= py <= y1 + 0.5


ped = OBJ['SLX_A350_Cockpit_Pedestal']
me = ped.data
uvl = me.uv_layers.active
mw = ped.matrix_world
changed = {'PED': 0, 'KEYS': 0}
for poly in me.polygons:
    loops = list(poly.loop_indices)
    uvs = [uvl.data[li].uv.copy() for li in loops]
    centroid = sum(uvs, Vector((0, 0))) / len(uvs)
    region = next((n for n in ('PED', 'KEYS') if in_region(centroid, n)), None)
    if region is None:
        continue
    # 只處理朝上的面（上表面）
    if (mw.to_3x3() @ poly.normal).z < 0.9:
        continue
    pts = [mw @ me.vertices[me.loops[li].vertex_index].co for li in loops]
    xs, ys = [p.x for p in pts], [p.y for p in pts]
    xmin, xmax, ymin, ymax = min(xs), max(xs), min(ys), max(ys)
    for li, p in zip(loops, pts):
        cx = (p.x - xmin) / (xmax - xmin)
        cy_up = (p.y - ymin) / (ymax - ymin)
        uvl.data[li].uv = CT.rotated_region_uv(region, cx, cy_up)
    changed[region] += 1
print('[v05] 旋轉 UV 的面：', changed)
if changed['PED'] != 1 or changed['KEYS'] != 2:
    raise SystemExit(f'中央台／KCCU 上表面數量不符：{changed}')

# ---------------------------------------------------------------------------
# 3. 存檔與匯出
# ---------------------------------------------------------------------------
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
    export_materials='EXPORT', export_image_format='AUTO')
print('[v05] 完成', DST_BLEND, DST_GLB)
