# A350-1000 v64（精細化 F74）：前輪艙後段艙門改為掛在機身的獨立鉸鏈。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v64.py -- <參數>）：
#   python -I build_a350_v64.py <v63 .blend> <輸出 v64 .blend> <貼圖資料夾> <輸出 .glb>
#
# 原本的 SLX_A350_NoseGear_Doors 掛在前起落架上，收輪時跟著支柱往前轉，會劃過機身蒙皮（收到底時凸出 0.34 m）。
# 改為 SLX_A350_NoseAftDoor_{L,R}：左右各一片，蓋住開口 y 28.9～29.9，鉸鏈在開口外緣；放輪後維持打開。
# 另外移除主輪艙外側壁的直樑：機輪收起後留在艙內，直樑會穿過輪胎。
# 艙門尺寸依遊戲模型的開口決定，不代表實機（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # 要在 bpy 之後載入
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials
P = 'SLX_A350_'
ROOT = OBJ['STARLUX_A350_1000_Root']
GOLD, GREY = MAT['M_SLX_EarthGold'], MAT['M_SLX_WingGrey']
X_HINGE, Y0, Y1 = 0.5, 28.9, 29.9
LIFT, THICK, GAP = 0.015, 0.035, 0.004                 # 與前段艙門相同；GAP 為左右兩片與前後門之間的縫
RIM_SHADE = 0.12                                       # 窄邊當作深色密封邊（同 v63）
OPEN_DEG = abs(OBJ[P + 'NoseDoor_L_Hinge']['open_deg'])
NU, NV = 6, 6

skins = [BVHTree.FromPolygons([o.matrix_world @ v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons])
         for o in (OBJ[P + 'Fuselage'], OBJ[P + 'NoseHatch'])]


def skin(x, y):
    hits = [h for h in (t.ray_cast(Vector((x, y, 0)), Vector((0, 0, 1))) for t in skins) if h[0]]
    p, n = min(hits, key=lambda h: h[0].z)[:2]
    return p, (n if n.z < 0 else -n)


old = OBJ[P + 'NoseGear_Doors']
removed = sum(len(p.vertices) - 2 for p in old.data.polygons)
bpy.data.objects.remove(old, do_unlink=True)

for side, sx in (('L', -1), ('R', 1)):
    hinge_z = skin(sx * X_HINGE, (Y0 + Y1) / 2)[0].z + 0.015
    # 本地 X 沿鉸鏈線（世界 +Y），與既有艙門相同
    M = Matrix(((0, 1, 0, sx * X_HINGE), (-1, 0, 0, (Y0 + Y1) / 2), (0, 0, 1, hinge_z), (0, 0, 0, 1)))
    name = f'{P}NoseAftDoor_{side}'
    hinge = bpy.data.objects.new(name + '_Hinge', None)
    hinge.empty_display_size = 0.4
    v, f, mi, rim = [], [], [], []

    def face(pts, toward, mat, is_rim=False):
        nor = (pts[1] - pts[0]).cross(pts[2] - pts[0])
        pts = pts if nor.dot(Vector(toward)) > 0 else pts[::-1]
        f.append(tuple(range(len(v), len(v) + len(pts))))
        v.extend(pts)
        mi.append(mat)
        rim.append(is_rim)

    xs = [GAP / 2 + (X_HINGE - GAP / 2) * i / NU for i in range(NU + 1)]
    ys = [Y0 + (Y1 - GAP - Y0) * j / NV for j in range(NV + 1)]
    grid = [[skin(sx * x, y) for x in xs] for y in ys]
    outer = [[p + n * LIFT for p, n in r] for r in grid]
    inner = [[p + n * (LIFT - THICK) for p, n in r] for r in grid]
    for j in range(NV):
        for i in range(NU):
            for g, up, m in ((outer, -1, 0), (inner, 1, 1)):
                face([g[j][i], g[j][i + 1], g[j + 1][i + 1], g[j + 1][i]], (0, 0, up), m)
    for i in range(NU):
        for j, d in ((0, -1), (NV, 1)):
            face([outer[j][i], outer[j][i + 1], inner[j][i + 1], inner[j][i]], (0, d, 0), 0, True)
    for j in range(NV):
        for i, d in ((0, -sx), (NU, sx)):
            face([outer[j][i], outer[j + 1][i], inner[j + 1][i], inner[j][i]], (d, 0, 0), 0, True)

    def rib(a, b, w, h):
        """內面加強條：a、b 為 (x, y)，沿內面拉直。"""
        pa, pb = (skin(sx * q[0], q[1])[0] + Vector((0, 0, THICK - LIFT)) for q in (a, b))
        t = (pb - pa).normalized()
        s, up = t.cross(Vector((0, 0, 1))).normalized() * (w / 2), Vector((0, 0, h))
        face([pa - s + up, pb - s + up, pb + s + up, pa + s + up], (0, 0, 1), 1)
        for k in (-1, 1):
            face([pa + s * k, pb + s * k, pb + s * k + up, pa + s * k + up], s * k, 1)
        for q, d in ((pa, -t), (pb, t)):
            face([q - s, q + s, q + s + up, q - s + up], d, 1)

    for x in (.13, .36):
        rib((x, Y0 + .08), (x, Y1 - .08), .035, .028)
    for y in (29.12, 29.4, 29.68):
        rib((.06, y), (.44, y), .03, .022)

    me = bpy.data.meshes.new(name)
    inv = M.inverted()
    me.from_pydata([inv @ p for p in v], [], f)
    me.materials.append(GOLD)
    me.materials.append(GREY)
    me.polygons.foreach_set('material_index', mi)
    col = me.color_attributes.new('Weathering', 'BYTE_COLOR', 'CORNER')
    for poly, r in zip(me.polygons, rim):
        for i in poly.loop_indices:
            col.data[i].color = (*[RIM_SHADE if r else 1.0] * 3, 1)
    me.color_attributes.active_color = col
    door = bpy.data.objects.new(name, me)
    for o in (hinge, door):
        for c in OBJ[P + 'NoseDoor_L'].users_collection:
            c.objects.link(o)
    hinge.parent = ROOT
    hinge.matrix_world = M
    door.parent = hinge
    door.matrix_parent_inverse = Matrix()
    centre = inv @ (sum(v, Vector()) / len(v))
    turned = M @ (Matrix.Rotation(math.radians(OPEN_DEG), 3, 'X') @ centre)
    hinge['open_deg'] = OPEN_DEG if turned.z < (M @ centre).z else -OPEN_DEG
    # 外表面平滑著色：同一蒙皮的法線，相鄰面之間不出現折線
    nor = []
    for poly, m, r in zip(me.polygons, mi, rim):
        for i in poly.vertices:
            n = M.to_3x3().inverted() @ skin(*(M @ me.vertices[i].co).xy)[1] if m == 0 and not r else poly.normal
            nor.append(n)
    me.normals_split_custom_set(nor)
    print(f'[v64] {name} {sum(len(q) - 2 for q in f)} 面、open_deg {hinge["open_deg"]}')
print(f'[v64] 移除 NoseGear_Doors {removed} 面')

FRAMES = [-4.75, -4.1, -3.45, -2.8, -2.15, -1.5]       # v63 主輪艙隔框位置
for side in 'LR':
    me = OBJ[f'{P}MainWell_{side}'].data
    bm = bmesh.new()
    bm.from_mesh(me)
    hit = [q for q in bm.faces if all(abs(c.co.x) > 2.935 and min(abs(c.co.y - y) for y in FRAMES) < .031 for c in q.verts)]
    if len(hit) != 5 * len(FRAMES):
        raise SystemExit(f'MainWell_{side} 外側直樑應為 {5 * len(FRAMES)} 面，找到 {len(hit)} 面')
    bmesh.ops.delete(bm, geom=hit, context='FACES')
    bm.to_mesh(me)
    bm.free()
print('[v64] 已移除主輪艙外側直樑')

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
print('[v64] 完成', DST_BLEND, DST_GLB)
