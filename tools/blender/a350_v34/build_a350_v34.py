# A350-1000 v34（精細化 F37）：修正第 5 次 Mac 檢核列出的問題。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v34.py -- <參數>）：
#   python -I build_a350_v34.py <v33 .blend> <輸出 v34 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 1. 機腹面板縫：取樣點太疏，兩點之間沉到弧面下，遠看剩斷續黑點。細分後逐點貼回最外層表面。
# 2. 右側尾翼標誌：原本是左側的鏡像，「S」左右相反。改為正向，並保留隨尾翼後掠的傾斜。
# 3. 方向舵底緣與垂尾平台的間隙由 2 cm 縮到 5 mm，平台頂面改為縫隙暗色。
# 4. 遮光罩 FCU 四個顯示窗加上獨立平面，數值由遊戲即時繪製。
# 5. 貼圖：座艙標字與夜間背光、頂板故障燈、碳纖斜紋、機翼污痕（見 textures_v34.py）。
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import textures_v34 as X  # noqa: E402

P = 'SLX_A350_'
REPEAT_M = 11.0 / 3                         # 碳纖貼圖一張涵蓋的公尺數（同 v22）
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials


def world_tree(names):
    """多個物件合成一棵世界座標的碰撞樹。"""
    vs, fs = [], []
    for n in names:
        o = OBJ[P + n]
        o.data.calc_loop_triangles()
        k = len(vs)
        vs += [o.matrix_world @ v.co for v in o.data.vertices]
        fs += [[k + i for i in t.vertices] for t in o.data.loop_triangles]
    return BVHTree.FromPolygons(vs, fs, all_triangles=True)


# ── 1. 機腹面板縫 ──────────────────────────────────────────────────────────
SEAM_EDGE, SEAM_LIFT = 0.05, 0.005
seams = OBJ[P + 'Belly_Seams']
skin = world_tree(('Fuselage', 'Belly_Fairing'))
mw, inv = seams.matrix_world.copy(), seams.matrix_world.inverted()


def outer(p):
    """p 附近最外層表面的位置與朝外法線：由外往內射線，兩層重疊處取外側那層。"""
    near, n, _, _ = skin.find_nearest(p)
    axis = Vector((0, p.y, 5.0))
    if n.dot(near - axis) < 0:
        n = -n
    hit, hn, _, _ = skin.ray_cast(p + n * 0.4, -n, 0.9)
    if hit is None:
        return near, n
    return hit, (hn if hn.dot(n) > 0 else -hn)


def sunk(bm):
    """面上取樣點落在表面下的比例。"""
    bad = total = 0
    for f in bm.faces:
        c = f.calc_center_median()
        for q in [c] + [(c + v.co) / 2 for v in f.verts]:
            hit, n = outer(mw @ q)
            total += 1
            bad += ((mw @ q) - hit).dot(n) < 0.0005
    return bad / total


bm = bmesh.new()
bm.from_mesh(seams.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
before, faces0 = sunk(bm), len(bm.faces)
for _ in range(5):
    edges = [e for e in bm.edges if e.calc_length() > SEAM_EDGE]
    if not edges:
        break
    bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=False)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
for v in bm.verts:
    hit, n = outer(mw @ v.co)
    v.co = inv @ (hit + n * SEAM_LIFT)
bm.normal_update()
for f in bm.faces:
    if (mw.to_3x3() @ f.normal).dot(outer(mw @ f.calc_center_median())[1]) < 0:
        f.normal_flip()
    f.smooth = True
after = sunk(bm)
print(f'[v34] 機腹面板縫：{faces0} → {len(bm.faces)} 面，沉到表面下 {before:.1%} → {after:.1%}')
if after > 0.002:
    raise SystemExit('機腹面板縫仍有部分沉到表面下')
bm.to_mesh(seams.data)
bm.free()
seams.data.update()

# ── 2. 右側尾翼標誌 ────────────────────────────────────────────────────────
LOGO_LIFT, LOGO_SLANT = 0.006, 0.75      # 離表面高度；傾斜占尾翼後掠的比例（全跟隨會把字拉得太斜）
fin = world_tree(('Vertical_Tail', 'Rudder'))
logo = OBJ[P + 'TailLogo_R']
mw, inv = logo.matrix_world.copy(), logo.matrix_world.inverted()


def chord(z):
    """該高度尾翼右側表面的前後緣（以射線量測）。"""
    ys = [y for y in np.arange(-37.0, -21.0, 0.05) if fin.ray_cast(Vector((3, y, z)), Vector((-1, 0, 0)))[0]]
    return max(ys), min(ys)


bm = bmesh.new()
bm.from_mesh(logo.data)
world = [mw @ v.co for v in bm.verts]
z0, z1 = min(p.z for p in world), max(p.z for p in world)
# 翻轉軸：標誌在兩個高度的中線連成斜線，傾斜隨尾翼後掠
mids = []
for z in (z0 + 0.25 * (z1 - z0), z0 + 0.75 * (z1 - z0)):
    le, te = chord(z)
    mids.append((z, (le + te) / 2))
slope = LOGO_SLANT * (mids[1][1] - mids[0][1]) / (mids[1][0] - mids[0][0])
zc, yc = (z0 + z1) / 2, (min(p.y for p in world) + max(p.y for p in world)) / 2
axis_y = [yc + slope * (p.z - zc) for p in world]
flip = [2 * a - p.y for a, p in zip(axis_y, world)]
edges = {}
for p in world:
    k = round(p.z, 1)
    if k not in edges:
        edges[k] = chord(k)
lo = max(edges[round(p.z, 1)][1] - y for p, y in zip(world, flip))
hi = min(edges[round(p.z, 1)][0] - y for p, y in zip(world, flip))
shift = (lo + hi) / 2                                    # 距前緣、後緣最近處留一樣的邊距
if hi - lo < 1.0:
    raise SystemExit(f'右側標誌邊距不足：{(hi - lo) / 2:.2f} m')
missed = 0
for v, p, y in zip(bm.verts, world, flip):
    hit = fin.ray_cast(Vector((3, y + shift, p.z)), Vector((-1, 0, 0)))[0]
    if hit is None:
        missed += 1
        continue
    v.co = inv @ Vector((hit.x + LOGO_LIFT, y + shift, p.z))
if missed:
    raise SystemExit(f'右側標誌有 {missed} 個頂點超出尾翼')
bm.normal_update()
for f in bm.faces:
    if (mw.to_3x3() @ f.normal).x < 0:
        f.normal_flip()
bm.to_mesh(logo.data)
bm.free()
logo.data.update()
print(f'[v34] 右側標誌翻正：斜率 {slope:.3f}，位移 {shift:.3f} m，距前後緣最近 {(hi - lo) / 2:.2f} m')

# ── 3. 方向舵底縫 ──────────────────────────────────────────────────────────
SHELF_Z, RUDDER_DROP = 8.0, 0.015
rud = OBJ[P + 'Rudder']
mw, inv = rud.matrix_world.copy(), rud.matrix_world.inverted()
n = 0
for v in rud.data.vertices:
    p = mw @ v.co
    if p.z < SHELF_Z + 0.1:
        v.co = inv @ Vector((p.x, p.y, max(SHELF_Z + 0.005, p.z - RUDDER_DROP)))
        n += 1
rud.data.update()
tail, slot = OBJ[P + 'Vertical_Tail'], OBJ[P + 'Vertical_Tail_Slot']
bm, bs = bmesh.new(), bmesh.new()
bm.from_mesh(tail.data)
bs.from_mesh(slot.data)
mw, to_slot = tail.matrix_world, slot.matrix_world.inverted() @ tail.matrix_world
top = [f for f in bm.faces if all(abs((mw @ v.co).z - SHELF_Z) < 0.003 for v in f.verts)]
print(f'[v34] 方向舵底緣下移 {n} 點，平台頂面 {len(top)} 面改為縫隙暗色')
if not top:
    raise SystemExit('找不到垂尾平台頂面')
for f in top:
    bs.faces.new([bs.verts.new(to_slot @ v.co) for v in f.verts])
bmesh.ops.delete(bm, geom=top, context='FACES')
bs.normal_update()
bm.to_mesh(tail.data)
bs.to_mesh(slot.data)
bm.free()
bs.free()
tail.data.update()
slot.data.update()

# ── 4. FCU 顯示窗 ──────────────────────────────────────────────────────────
CP = P + 'Cockpit_'
GLARE_SHIFT = Vector((0, 0.11, 0.022))      # 同 v25


def fcu_point(x, y, h=0.0):
    """FCU 面板公尺座標（左上原點）→ 世界座標；h 為朝駕駛凸出。"""
    return Vector((-0.56 + x, 32.8 - h, 5.345 - y)) + GLARE_SHIFT


ref = OBJ[CP + 'EWD']
me = bpy.data.meshes.new(CP + 'FCU_Display')
ob = bpy.data.objects.new(CP + 'FCU_Display', me)
for c in ref.users_collection:
    c.objects.link(ob)
ob.parent = ref.parent
bpy.context.view_layer.update()
inv = ob.matrix_world.inverted()
ww, wh, wy = X.FCU_WIN
bm = bmesh.new()
uvl = bm.loops.layers.uv.new('UVMap')
for k, (_, kx) in enumerate(X.FCU_WINDOWS):
    cx, hw, hh = X.CT.PHYS['FCU'][0] / 2 + kx, ww / 2 - 0.0012, wh / 2 - 0.0012
    pts = [(cx - hw, wy + hh), (cx + hw, wy + hh), (cx + hw, wy - hh), (cx - hw, wy - hh)]
    f = bm.faces.new([bm.verts.new(inv @ fcu_point(*p, 0.001)) for p in pts])
    for lp, uv in zip(f.loops, ((k / 4, 0), ((k + 1) / 4, 0), ((k + 1) / 4, 1), (k / 4, 1))):
        lp[uvl].uv = uv
bm.normal_update()
if any((ob.matrix_world.to_3x3() @ f.normal).y > -0.9 for f in bm.faces):
    raise SystemExit('FCU 顯示窗沒有朝向駕駛')
bm.to_mesh(me)
bm.free()
me.materials.append(ref.material_slots[0].material)
print(f'[v34] FCU 顯示窗 4 片，父節點 {ob.parent.name if ob.parent else None}')


# ── 5. 貼圖 ────────────────────────────────────────────────────────────────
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


def metres_per_uv(names, mat_name):
    """以三角形面積加權，求 u、v 方向每 1 單位對應的公尺數（同 v22）。"""
    su = sv = area = 0.0
    for name in names:
        o = OBJ[name]
        o.data.calc_loop_triangles()
        uv = o.data.uv_layers.active.data
        slots = [s.material.name if s.material else '' for s in o.material_slots]
        for t in o.data.loop_triangles:
            if slots[t.material_index] != mat_name:
                continue
            p = np.array([o.matrix_world @ o.data.vertices[i].co for i in t.vertices])
            q = np.array([uv[i].uv for i in t.loops])
            e, d = (p[1:] - p[0]).T, (q[1:] - q[0]).T
            if abs(np.linalg.det(d)) < 1e-7 or t.area < 1e-4:
                continue
            j = e @ np.linalg.inv(d)
            su += np.linalg.norm(j[:, 0]) * t.area
            sv += np.linalg.norm(j[:, 1]) * t.area
            area += t.area
    return su / area, sv / area


def tex(name):
    return os.path.join(TEX_DIR, f'T_SLX_{name}.png')


base, orm, emis = X.cockpit(FONT_DIR, TEX_DIR)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v25_BaseColor': (base, False), 'T_SLX_Cockpit_v25_ORM': (orm, True),
                                  'T_SLX_Cockpit_v25_Emissive': (emis, False)})
base, emis = X.overhead(FONT_DIR, TEX_DIR)
swap_images('M_SLX_Cockpit_Ovhd_v08', {'T_SLX_Cockpit_Ovhd_v08_BaseColor': (base, False),
                                       'T_SLX_Cockpit_Ovhd_v08_Emissive': (emis, False)})
base, orm = X.fuselage(tex('Fuselage_v21_BaseColor'), tex('Fuselage_v21_ORM'), TEX_DIR)
swap_images('M_SLX_Fuselage_v02', {'T_SLX_Fuselage_v21_BaseColor': (base, False), 'T_SLX_Fuselage_v21_ORM': (orm, True)})
base, orm, yarns = X.carbon(TEX_DIR, REPEAT_M)
swap_images('M_SLX_CarbonObsidian', {'T_SLX_Carbon_v22_BaseColor': (base, False), 'T_SLX_Carbon_v22_ORM': (orm, True)})
base, orm = X.winglet(TEX_DIR, *metres_per_uv((P + 'Winglet_L', P + 'Winglet_R'), 'M_SLX_Winglet_Master'))
swap_images('M_SLX_Winglet_Master', {'T_SLX_Winglet_v22_BaseColor': (base, False), 'T_SLX_Winglet_v22_ORM': (orm, True)})
base, orm = X.wing(TEX_DIR, tex('Wing_v02_BaseColor'), tex('Wing_v02_ORM'))
swap_images('M_SLX_Wing_v02', {'T_SLX_Wing_v22_BaseColor': (base, False), 'T_SLX_Wing_v22_ORM': (orm, True)})
print(f'[v34] 貼圖完成，碳纖一張 {yarns} 束紗')

# ── 6. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v34] 完成', DST_BLEND, DST_GLB)
