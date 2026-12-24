# A350-1000 v55（精細化 F63）：內襯接縫的凹縫改為灰色，內襯改為均勻底色。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v55.py -- <參數>）：
#   python -I build_a350_v55.py <v54 .blend> <輸出 v55 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾要有 v54 的 T_SLX_Cockpit_v54_*
#
# 以 v54 為底：
#   1. v49 接縫的凹縫用霧黑色塊，在淺灰內襯上看起來像黑色膠條；改用比內襯暗一階的灰色色塊。
#   2. 換座艙圖集的兩塊內襯。
# 幾何與外觀不動。
from collections import Counter, defaultdict
import os
import sys

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), 'a350_v05')]
import cockpit_textures_v05 as CT  # noqa: E402
import lining_v55 as LE  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
MAT = bpy.data.materials


# ── 1. 接縫凹縫換色 ──────────────────────────────────────────────────────
def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    return ((CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE,
            1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE)


def swatch_of(uv):
    i, j = int((uv[0] * CT.SIZE - CT.SW_X0) // CT.SW_CELL), int(((1 - uv[1]) * CT.SIZE - CT.SW_Y0) // CT.SW_CELL)
    k = j * 16 + i
    return list(CT.SWATCHES)[k] if j >= 0 and k < len(CT.SWATCHES) else None


shell = bpy.data.objects['SLX_A350_Cockpit_Shell'].data
uvl = shell.uv_layers.active.data
root = list(range(len(shell.vertices)))


def find(a):
    while root[a] != a:
        root[a] = root[root[a]]
        a = root[a]
    return a


for p in shell.polygons:
    for v in p.vertices[1:]:
        root[find(v)] = find(p.vertices[0])
islands = defaultdict(list)
for p in shell.polygons:
    islands[find(p.vertices[0])].append(p)

painted = Counter()
for faces in islands.values():
    kinds = Counter(swatch_of(uvl[p.loop_start].uv) for p in faces)
    # v49 接縫截面 7 段：凸緣 4 段、凹縫 3 段；窗框沒有淺灰凸緣，不會選到
    if not set(kinds) <= {'black', 'trim', 'trim_dark'} or not kinds['trim'] or abs(kinds['black'] / len(faces) - 3 / 7) > 0.02:
        continue
    rim = {v: swatch_of(uvl[p.loop_start].uv) for p in faces for v in p.vertices if swatch_of(uvl[p.loop_start].uv) != 'black'}
    neighbours = defaultdict(set)
    grooves = [p for p in faces if swatch_of(uvl[p.loop_start].uv) == 'black']
    for p in grooves:
        for v in p.vertices:
            neighbours[v].add(p.index)
    for p in grooves:
        near = {rim[v] for q in {q for v in p.vertices for q in neighbours[v]} for v in shell.polygons[q].vertices if v in rim}
        tone = 'trim_dark' if 'trim' in near else 'panel'                     # 下段深色內襯用更暗的灰
        for li in p.loop_indices:
            uvl[li].uv = swatch_uv(tone)
        painted[tone] += 1
print(f'[v55] 接縫凹縫換色：{dict(painted)}')
if sum(painted.values()) != 606:
    raise SystemExit(f'接縫凹縫面數不符：{sum(painted.values())}')


# ── 2. 內襯貼圖 ──────────────────────────────────────────────────────────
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


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v54_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = LE.build(TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v54_BaseColor': (base, False), 'T_SLX_Cockpit_v54_ORM': (orm, True), 'T_SLX_Cockpit_v54_Emissive': (emis, False)})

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
print('[v55] 完成', DST_BLEND, DST_GLB)
