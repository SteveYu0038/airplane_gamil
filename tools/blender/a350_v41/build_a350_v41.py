# A350-1000 v41（精細化 F47）：方向舵踏板與前輪轉向手輪改為可動件。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v41.py -- <參數>）：
#   python -I build_a350_v41.py <v40 .blend> <輸出 v41 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v40 為底，只把既有的面分到新節點，不加面、不加貼圖：
#   1. SLX_A350_Cockpit_RudderPedal_L／_R：左右踏板（兩位駕駛的同側踏板連動，同一物件），掛在同名 _Hinge 下，
#      繞本地 X 旋轉，負角＝踏板往前。地板罩與防塵套留在原本的 RudderPedals。
#   2. SLX_A350_Cockpit_Tiller_L／_R：左右側台的轉向手輪（輪圈、輪輻、輪轂、握柄），掛在同名 _Hinge 下，
#      繞本地 Z（glTF 的 Y）旋轉，負角＝順時針＝右轉。底座留在 SideConsoles。
# 行程寫在 _Hinge 的 extras travel_min_deg／travel_max_deg，為視覺推估（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
PREFIX = 'SLX_A350_Cockpit_'
PEDAL_PIVOT = Vector((0.0, 32.875, 4.48))     # 彎臂下端，兩位駕駛共用同一條橫向轉軸
PEDAL_TRAVEL = 13.0                           # 度；踏板中心前後約 5 cm
PEDALS = {'L': (-0.62, 0.42), 'R': (-0.42, 0.62)}
TILLER = (1.24, 32.34)
TILLER_BASE_TOP = 4.974                       # 手輪底座頂面
TILLER_TRAVEL = 75.0

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
ROOT = OBJ[PREFIX + 'Root']


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def split(src, name, pivot, pick, travel):
    """把 src 中 pick(世界座標點列) 為真的面移到新物件 name，掛在 pivot 的 <name>_Hinge 下。"""
    hinge = bpy.data.objects.new(PREFIX + name + '_Hinge', None)
    ob = bpy.data.objects.new(PREFIX + name, src.data.copy())
    ob.data.name = PREFIX + name
    for o in (hinge, ob):
        for c in src.users_collection:
            c.objects.link(o)
    hinge.parent, ob.parent = ROOT, hinge
    hinge['travel_min_deg'], hinge['travel_max_deg'] = -travel, travel
    place = Matrix.Translation(pivot)
    hinge.matrix_parent_inverse = Matrix.Identity(4)
    hinge.matrix_basis = ROOT.matrix_world.inverted() @ place
    mw = src.matrix_world.copy()
    counts = []
    for target, keep in ((ob, True), (src, False)):
        bm = bmesh.new()
        bm.from_mesh(target.data)
        drop = [f for f in bm.faces if pick([mw @ v.co for v in f.verts]) != keep]
        bmesh.ops.delete(bm, geom=drop, context='FACES')
        if target is ob:
            bm.transform(place.inverted() @ mw)
        bm.to_mesh(target.data)
        bm.free()
        target.data.update()
        counts.append(tris(target))
    bpy.context.view_layer.update()
    if counts[0] == 0:
        raise SystemExit(f'{name} 沒有選到任何面')
    print(f'[v41] {name}：{counts[0]} 三角面；{src.name} 剩 {counts[1]}')
    return ob


total = sum(tris(o) for o in OBJ if o.type == 'MESH')

# ── 1. 方向舵踏板 ──────────────────────────────────────────────────────────
pedals = OBJ[PREFIX + 'RudderPedals']


def is_pedal(xs):
    def pick(pts):
        c = sum(pts, Vector()) / len(pts)
        x = min((x for v in PEDALS.values() for x in v), key=lambda q: abs(q - c.x))
        # 地板罩與防塵套：全在轉軸周圍、低於防塵套頂；彎臂比防塵套細，用離軸距離分開
        still = all(p.z < 4.5175 and 0.0120 < math.hypot(p.x - x, p.y - PEDAL_PIVOT.y) < 0.095 for p in pts)
        return x in xs and not still
    return pick


moving = {}
for side, xs in PEDALS.items():
    moving[side] = split(pedals, f'RudderPedal_{side}', PEDAL_PIVOT, is_pedal(xs), PEDAL_TRAVEL)
if tris(moving['L']) != tris(moving['R']):
    raise SystemExit('左右踏板面數不同，分件選取有誤')

# ── 2. 轉向手輪 ────────────────────────────────────────────────────────────
wheels = {}
for side, s in (('L', -1), ('R', 1)):
    cx, cy = s * TILLER[0], TILLER[1]

    def pick(pts, cx=cx, cy=cy):
        return (all(math.hypot(p.x - cx, p.y - cy) < 0.082 and p.z > TILLER_BASE_TOP - 0.0005 for p in pts)
                and max(p.z for p in pts) > TILLER_BASE_TOP + 0.001)
    wheels[side] = split(OBJ[PREFIX + 'SideConsoles'], f'Tiller_{side}', Vector((cx, cy, TILLER_BASE_TOP)), pick, TILLER_TRAVEL)
if sum(tris(o) for o in OBJ if o.type == 'MESH') != total:
    raise SystemExit('分件前後總面數不同')

# ── 3. 行程檢查：踏板在兩端與中間都不碰其他零件 ────────────────────────────
def tree_of(ob, turn=None):
    m = ob.matrix_world if turn is None else ob.matrix_world @ turn
    return BVHTree.FromPolygons([m @ v.co for v in ob.data.vertices], [list(p.vertices) for p in ob.data.polygons])


others = {n: tree_of(OBJ[PREFIX + n]) for n in ('MainPanel', 'Floor_Walls', 'Pedestal', 'SideConsoles', 'SeatBase_L', 'SeatBase_R', 'Shell',
                                                'Seat_L', 'Seat_R', 'Bezels')}
for deg in (-PEDAL_TRAVEL, -PEDAL_TRAVEL / 2, 0.0, PEDAL_TRAVEL / 2, PEDAL_TRAVEL):
    for side, ob in moving.items():
        t = tree_of(ob, Matrix.Rotation(math.radians(deg), 4, 'X'))
        for name, other in others.items():
            n = len(t.overlap(other))
            if n:
                raise SystemExit(f'踏板 {side} 在 {deg}° 與 {name} 重疊 {n} 處')
for deg in range(-int(TILLER_TRAVEL), int(TILLER_TRAVEL) + 1, 25):
    for side, ob in wheels.items():
        t = tree_of(ob, Matrix.Rotation(math.radians(deg), 4, 'Z'))
        for name in ('MainPanel', 'Shell', 'Bezels'):
            if t.overlap(others[name]):
                raise SystemExit(f'手輪 {side} 在 {deg}° 與 {name} 重疊')
print('[v41] 踏板與手輪全行程沒有與鄰近零件重疊')

# ── 4. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v41] 完成', DST_BLEND, DST_GLB)
