# A350-1000 v36（精細化 F39）：客艙窗與窗框改為圓滑輪廓並貼合機身，機身中段精簡。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v36.py -- <參數>）：
#   python -I build_a350_v36.py <v35 .blend> <輸出 v36 .blend> <貼圖資料夾> <輸出 .glb>
#
#   1. 客艙窗原本是 14 邊（艙門窗 10 邊）的平面，浮在機身外約 15 mm，部分窗片局部沉到表面下。
#      改為 24 邊、以水平條狀三角形貼合機身弧面，離面 3 mm；位置與大小不變。
#   2. 窗框改為 24 邊，內緣略高於外緣，與窗片搭接。
#   3. 機身等截面段落中，拿掉後外形偏差在 0.5 mm 以內的站位予以移除，抵銷新增的面數。
import math
import os
import sys
from collections import defaultdict

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
P = 'SLX_A350_'
SEG = 24                                  # 每片窗的邊數（4 的倍數，上下左右對稱）
GLASS_LIFT, GLASS_LAP = 0.003, 0.006      # 窗片離面高度；伸入窗框下方的寬度
FRAME_IN, FRAME_OUT = 0.009, 0.002        # 窗框內緣、外緣的離面高度
RING_TOL = 0.0005                         # 移除機身站位的容許偏差
RING_RANGE = (-12.0, 21.0)                # 只在等截面段落精簡
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects
body, glass, frame = (OBJ[P + n] for n in ('Fuselage', 'Cabin_Windows', 'Window_Bezels'))
for ob in (body, glass, frame):
    if ob.matrix_world != ob.matrix_world.Identity(4):
        raise SystemExit(f'{ob.name} 的變換不是單位矩陣')


def tris(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


before = {ob.name: tris(ob.data) for ob in (body, glass, frame)}
skin = BVHTree.FromPolygons([v.co for v in body.data.vertices], [tuple(p.vertices) for p in body.data.polygons])


def islands(me):
    """網格的連通塊，各回傳頂點座標清單。"""
    link = list(range(len(me.vertices)))

    def root(a):
        while link[a] != a:
            link[a] = link[link[a]]
            a = link[a]
        return a
    for e in me.edges:
        link[root(e.vertices[0])] = root(e.vertices[1])
    out = defaultdict(list)
    for v in me.vertices:
        out[root(v.index)].append(v.co.copy())
    return list(out.values())


def box(points):
    """塊的側別、中心 (y, z) 與前後、上下半徑。"""
    ys, zs = [p.y for p in points], [p.z for p in points]
    side = -1 if points[0].x < 0 else 1
    return side, (min(ys) + max(ys)) / 2, (min(zs) + max(zs)) / 2, (max(ys) - min(ys)) / 2, (max(zs) - min(zs)) / 2


def on_skin(side, y, z, lift):
    """由外側水平射向機身，取得表面點並沿法線抬高。"""
    hit, n, _, _ = skin.ray_cast(Vector((side * 6, y, z)), Vector((-side, 0, 0)), 5)
    if hit is None:
        raise SystemExit(f'窗片投影落空：y={y:.2f} z={z:.2f}')
    if n.x * side < 0:
        n = -n
    return hit + n * lift


def outline(side, y, z, a, b, lift):
    return [on_skin(side, y + a * math.sin(k * 2 * math.pi / SEG), z + b * math.cos(k * 2 * math.pi / SEG), lift)
            for k in range(SEG)]


def add_face(bm, verts, side):
    f = bm.faces.new(verts)
    f.smooth = True
    f.normal_update()
    if f.normal.x * side < 0:
        f.normal_flip()
    return f


frames = [box(p) for p in islands(frame.data)]
panes = [box(p) for p in islands(glass.data)]
bm_glass, bm_frame = bmesh.new(), bmesh.new()
framed = 0
for side, y, z, a, b in panes:
    match = [f for f in frames if f[0] == side and abs(f[1] - y) < 0.05 and abs(f[2] - z) < 0.05]
    lap = GLASS_LAP if match else 0.0
    ring = [bm_glass.verts.new(p) for p in outline(side, y, z, a + lap, b + lap, GLASS_LIFT)]
    # 同高度的左右兩點連成水平條，條高最多約 5 cm，才能貼合機身的垂直弧面
    for k in range(SEG // 2):
        r0, r1, l1, l0 = ring[k], ring[k + 1], ring[(-k - 1) % SEG], ring[-k % SEG]
        add_face(bm_glass, list(dict.fromkeys((r0, r1, l1, l0))), side)
    if match:
        framed += 1
        _, fy, fz, fa, fb = match[0]
        inner = [bm_frame.verts.new(p) for p in outline(side, y, z, a, b, FRAME_IN)]
        outer = [bm_frame.verts.new(p) for p in outline(side, fy, fz, fa, fb, FRAME_OUT)]
        for k in range(SEG):
            m = (k + 1) % SEG
            add_face(bm_frame, (inner[k], inner[m], outer[m], outer[k]), side)
if framed != len(frames):
    raise SystemExit(f'窗框 {len(frames)} 個，只配對到 {framed} 個')
for ob, bm in ((glass, bm_glass), (frame, bm_frame)):
    bm.to_mesh(ob.data)
    bm.free()
print(f'[v36] 窗片 {len(panes)}、窗框 {framed}')

# ── 機身站位精簡 ───────────────────────────────────────────────────────────
bm = bmesh.new()
bm.from_mesh(body.data)
uv = bm.loops.layers.uv.active
rings = defaultdict(list)
for v in bm.verts:
    rings[round(v.co.y, 3)].append(v)
stations = sorted(rings)


def removable(ys):
    """整圈頂點都位在前後兩站連線上（位置與 UV），且沒有缺面，才可移除。"""
    y = ys[1]
    for v in rings[y]:
        ends = {}
        for e in v.link_edges:
            o = e.other_vert(v)
            if abs(o.co.y - ys[0]) < 0.002:
                ends[0] = o
            elif abs(o.co.y - ys[2]) < 0.002:
                ends[2] = o
            elif abs(o.co.y - y) > 0.002:
                return False
        if len(ends) != 2 or len(v.link_faces) != 4 or any(len(f.verts) != 4 for f in v.link_faces):
            return False
        t = (y - ys[0]) / (ys[2] - ys[0])
        if (ends[0].co.lerp(ends[2].co, t) - v.co).length > RING_TOL:
            return False
        for f in v.link_faces:                          # UV 以同一條縱線上的迴圈比較
            far = [lp for lp in f.loops if lp.vert in ends.values()][0]
            here = [lp for lp in f.loops if lp.vert is v][0]
            y1 = far.vert.co.y
            rate = (far[uv].uv - here[uv].uv) / (y1 - y)
            if v not in slope:
                slope[v] = rate
            elif (rate - slope[v]).length * 4 > 2 / 4096:   # 4 m 內差距不到 2 像素
                return False
    return True


removed, slope = [], {}
i = 1
while i < len(stations) - 1:
    ys = stations[i - 1:i + 2]
    slope.clear()
    if RING_RANGE[0] < ys[1] < RING_RANGE[1] and removable(ys):
        ring = set(rings[ys[1]])
        edges = [e for v in ring for e in v.link_edges if e.other_vert(v) in ring]
        bmesh.ops.dissolve_edges(bm, edges=list(set(edges)), use_verts=True, use_face_split=False)
        removed.append(ys[1])
        stations.pop(i)
    else:
        i += 1
bm.to_mesh(body.data)
bm.free()
new = BVHTree.FromPolygons([v.co for v in body.data.vertices], [tuple(p.vertices) for p in body.data.polygons])
old = bpy.data.objects[P + 'Fuselage_Lettering'].data
worst = min((v.co - new.find_nearest(v.co)[0]).length for v in old.vertices)
print(f'[v36] 移除站位 {[round(y, 2) for y in removed]}；文字離面最小 {worst * 1000:.2f} mm')
if worst < 0.002:
    raise SystemExit('機身文字離面不足 2 mm')

# 窗片與窗框的每個面中心都要在機身表面外
for ob in (glass, frame):
    low = 1.0
    for p in ob.data.polygons:
        c = p.center
        hit, n, _, _ = new.find_nearest(c)
        s = -1 if c.x < 0 else 1
        low = min(low, (c - hit).length * (1 if (c - hit).x * s > 0 else -1))
    print(f'[v36] {ob.name} 面中心離面最小 {low * 1000:.2f} mm')
    if low < 0.001:
        raise SystemExit(f'{ob.name} 有面沉入機身')
for ob in (body, glass, frame):
    print(f'[v36] {ob.name}：{before[ob.name]} → {tris(ob.data)} 面')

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
print('[v36] 完成', DST_BLEND, DST_GLB)
