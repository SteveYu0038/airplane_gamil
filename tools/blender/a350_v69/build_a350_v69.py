# A350-1000 v69（精細化 F79）：客艙窗的遮光板。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v69.py -- <參數>）：
#   python -I build_a350_v69.py <v68 .blend> <輸出 v69 .blend> <貼圖資料夾> <輸出 .glb>
#
# 原本每扇客艙窗都是相同的深藍色圓片。v69 讓一部分窗戶的遮光板拉下：
# 每扇窗片由上往下是 12 列橫條，把上方幾列移到新零件 SLX_A350_Window_Shades 並改用遮光板材質，
# 總面數不變、不增加貼圖。艙門上的觀察窗不處理。拉下的比例與位置為遊戲用設定，沒有對應實際班機。
import os
import random
import sys

import bpy
import bmesh  # 必須在 bpy 之後匯入

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials

SHADE = MAT['M_SLX_WindowBezel'].copy()
SHADE.name = 'M_SLX_WindowShade'
bsdf = next(n for n in SHADE.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Base Color'].default_value = (0.27, 0.26, 0.245, 1)   # 隔著窗玻璃看，比實際板面暗
bsdf.inputs['Metallic'].default_value = 0.0
bsdf.inputs['Roughness'].default_value = 0.10                      # 最外層仍是窗玻璃的反光

panes = OBJ['SLX_A350_Cabin_Windows']
bezels = OBJ['SLX_A350_Window_Bezels']
mw = panes.matrix_world


def islands(me):
    """依共用頂點把面分組，一組就是一扇窗。"""
    parent = list(range(len(me.vertices)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for p in me.polygons:
        for i in p.vertices[1:]:
            parent[find(i)] = find(p.vertices[0])
    groups = {}
    for p in me.polygons:
        groups.setdefault(find(p.vertices[0]), []).append(p.index)
    return list(groups.values())


def centre(me, matrix, faces):
    pts = [matrix @ me.vertices[i].co for f in faces for i in me.polygons[f].vertices]
    return [(min(p[k] for p in pts) + max(p[k] for p in pts)) / 2 for k in range(3)]


# 有窗框的才是客艙窗（艙門觀察窗沒有窗框）
framed = {(c[0] > 0, round(c[1], 1)) for c in (centre(bezels.data, bezels.matrix_world, g) for g in islands(bezels.data))}
windows = []
for g in islands(panes.data):
    x, y, _ = centre(panes.data, mw, g)
    if (x > 0, round(y, 1)) in framed:
        g.sort(key=lambda f: -panes.data.polygons[f].center.z)     # 由上往下
        windows.append(((x > 0, -y), g))
windows.sort()
if not 90 <= len(windows) <= len(framed):
    raise SystemExit(f'客艙窗數量不符：{len(windows)}，窗框 {len(framed)}')

rng = random.Random(350)
moved, tally = [], {'全開': 0, '部分': 0, '全關': 0}
for _, g in windows:
    r = rng.random()
    if r < 0.60:
        tally['全開'] += 1
    elif r < 0.86:
        moved += g[:rng.choice((4, 5, 6, 7, 8))]
        tally['部分'] += 1
    else:
        moved += g
        tally['全關'] += 1

shades = panes.copy()
shades.data = panes.data.copy()
shades.name = shades.data.name = 'SLX_A350_Window_Shades'
panes.users_collection[0].objects.link(shades)
shades.data.materials.clear()
shades.data.materials.append(SHADE)
total, chosen = len(panes.data.polygons), set(moved)
for obj, keep in ((panes, False), (shades, True)):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if (f.index in chosen) != keep], context='FACES')
    bm.to_mesh(obj.data)
    bm.free()
assert len(panes.data.polygons) + len(shades.data.polygons) == total
print(f'[v69] 客艙窗 {len(windows)} 扇：{tally}，遮光板 {len(shades.data.polygons)} 面')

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
print('[v69] 完成', DST_BLEND, DST_GLB)
