# A350-1000 v08（精細化 F11，Mac 檢核 3 回饋）：頂板改用獨立高解析貼圖。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v08.py -- <參數>）：
#   python -I build_a350_v08.py <v07 .blend> <輸出 v08 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 以 v07 為底，只改頂板面：
#   - 以 overhead_textures_v08.py 產生 T_SLX_Cockpit_Ovhd_v08_{BaseColor,Emissive}（2048 × 4096，寫入貼圖資料夾）。
#   - 新材質 M_SLX_Cockpit_Ovhd_v08（由 M_SLX_Cockpit_v05 複製）：換底色與發光貼圖；ORM 改為常數
#     （粗糙度 0.6、金屬度 0，與 v05 頂板區塊相同），省一張 2048 × 4096 貼圖。
#   - SLX_A350_Cockpit_Overhead 上原本指向圖集 OVHD 區塊的那一面改用新材質，UV 依頂點座標重算。
#     其餘面（色塊）與座艙圖集不變；圖集內 OVHD 區塊不再被引用。
# 幾何、節點與 extras 與 v07 相同。
import os
import sys

import bpy
from mathutils import Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402
import overhead_textures_v08 as OT  # noqa: E402

OVHD_ROUGHNESS = 0.6

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials

# ---------------------------------------------------------------------------
# 1. 貼圖與材質
# ---------------------------------------------------------------------------
print('[v08] 產生頂板貼圖…')
tex_base, tex_emis = OT.build(FONT_DIR, TEX_DIR)

src = MAT.get('M_SLX_Cockpit_v05')
if src is None:
    raise SystemExit('找不到 M_SLX_Cockpit_v05（輸入須為 v05 以後的 .blend）')
mat = src.copy()
mat.name = 'M_SLX_Cockpit_Ovhd_v08'
nt = mat.node_tree
bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')


def load(path):
    img = bpy.data.images.load(path, check_existing=True)
    img.name = os.path.splitext(os.path.basename(path))[0]
    return img


found = set()
for node in list(nt.nodes):
    if node.type == 'TEX_IMAGE' and node.image is not None:
        key = os.path.splitext(node.image.name)[0]
        if key.endswith('_BaseColor'):
            node.image = load(tex_base)
            found.add('base')
        elif key.endswith('_Emissive'):
            node.image = load(tex_emis)
            found.add('emis')
        elif key.endswith('_ORM'):
            nt.nodes.remove(node)
            found.add('orm')
    elif node.type == 'SEPARATE_COLOR':
        nt.nodes.remove(node)
if found != {'base', 'emis', 'orm'}:
    raise SystemExit(f'M_SLX_Cockpit_v05 貼圖節點不符：{sorted(found)}')
bsdf.inputs['Roughness'].default_value = OVHD_ROUGHNESS
bsdf.inputs['Metallic'].default_value = 0.0

# ---------------------------------------------------------------------------
# 2. 頂板面改用新材質並重算 UV
# ---------------------------------------------------------------------------
ob = OBJ['SLX_A350_Cockpit_Overhead']
me = ob.data
uvl = me.uv_layers.active
ob.data.materials.append(mat)
slot = len(ob.data.materials) - 1
x0, y0, x1, y1 = CT.REGIONS['OVHD']
mw = ob.matrix_world
changed = 0
for poly in me.polygons:
    if me.materials[poly.material_index] is not src:
        continue
    loops = list(poly.loop_indices)
    uvs = [uvl.data[li].uv.copy() for li in loops]
    c = sum(uvs, Vector((0, 0))) / len(uvs)
    px, py = c.x * CT.SIZE, (1 - c.y) * CT.SIZE
    if not (x0 <= px <= x1 and y0 <= py <= y1):
        continue
    # 頂板面：x 向右、沿面往機頭（y 增加）為貼圖上方
    pts = [mw @ me.vertices[me.loops[li].vertex_index].co for li in loops]
    xs, ys = [p.x for p in pts], [p.y for p in pts]
    xmin, xmax, ymin, ymax = min(xs), max(xs), min(ys), max(ys)
    for li, p in zip(loops, pts):
        uvl.data[li].uv = OT.overhead_uv((p.x - xmin) / (xmax - xmin), (p.y - ymin) / (ymax - ymin))
    poly.material_index = slot
    changed += 1
print('[v08] 頂板改用新材質的面：', changed)
if changed != 1:
    raise SystemExit(f'頂板面數量不符：{changed}')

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
print('[v08] 完成', DST_BLEND, DST_GLB)
