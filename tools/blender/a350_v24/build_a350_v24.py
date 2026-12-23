# A350-1000 v24（精細化 F27）：精簡多餘頂點、後緣放電刷。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v24.py -- <參數>）：
#   python -I build_a350_v24.py <v23 .blend> <輸出 v24 .blend> <貼圖資料夾> <輸出 .glb>
#
# 1. 機身、發動機短艙、反推套筒、核心、襟翼滑軌整流罩：刪去幾乎不影響外形的頂點圈。
#    每一圈都檢查偏差與轉折角；刪完再量全部舊頂點到新表面的距離，超過上限就退回。
# 2. 副翼、升降舵、方向舵、翼尖小翼後緣加放電刷，併入原網格，不增加繪製次數。
# 位置與數量為遊戲用推估（需驗證）。不加貼圖。
import collections
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'a350_v02'))

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
P = 'SLX_A350_'


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


# ---------------------------------------------------------------------------
# 1. 刪圈
# ---------------------------------------------------------------------------
def find_rings(bm):
    """y 固定的封閉頂點圈；回傳圈列表與頂點所屬圈。"""
    adj = collections.defaultdict(list)
    for e in bm.edges:
        a, b = e.verts
        if abs(a.co.y - b.co.y) < 2e-4:
            adj[a].append((b, e))
            adj[b].append((a, e))
    seen, rings, owner = set(), [], {}
    for v in bm.verts:
        if v in seen or len(adj[v]) != 2:
            continue
        stack, comp, edges, closed = [v], [], set(), True
        while stack:
            x = stack.pop()
            if x in seen:
                continue
            seen.add(x)
            comp.append(x)
            closed &= len(adj[x]) == 2
            for y, e in adj[x]:
                edges.add(e)
                stack.append(y)
        if closed and len(comp) >= 12:
            for x in comp:
                owner[x] = len(rings)
            rings.append((comp, edges))
    return rings, owner


def slim(name, tol, max_deg, max_gap, uv_tol=1e-4):
    """重複刪去可由兩側直線內插的圈。tol：公尺；max_deg：該圈前後面的轉折角上限；max_gap：圈距上限。"""
    ob = OBJ[P + name]
    before = tris(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.transform(ob.matrix_world)
    uvl = bm.loops.layers.uv.active
    textured = any(n.type == 'TEX_IMAGE' for m in ob.data.materials for n in m.node_tree.nodes)
    original = [v.co.copy() for v in bm.verts]
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)   # 貼圖接縫處的重複頂點；貼圖座標存在面角，不受影響
    hist = collections.defaultdict(list)               # 保留頂點之間已刪去的原始點，供之後各輪一併檢查
    removed_rings = 0
    for _ in range(4):
        rings, owner = find_rings(bm)
        gone, kill = set(), set()
        for i in sorted(range(len(rings)), key=lambda k: rings[k][0][0].co.y):
            comp, edges = rings[i]
            if any(not e.smooth or len(e.link_faces) != 2 or e.link_faces[0].material_index != e.link_faces[1].material_index
                   for e in edges):
                continue                               # 銳邊、材質交界、開口邊不動
            ok, moves = True, []
            for v in comp:
                nb = [e.other_vert(v) for e in v.link_edges if e not in edges]
                if len(nb) != 2 or any(owner.get(x) in gone or owner.get(x) is None for x in nb):
                    ok = False
                    break
                a, b = nb
                d = b.co - a.co
                if d.length > max_gap or math.degrees((v.co - a.co).angle(b.co - v.co)) > max_deg:
                    ok = False
                    break
                pts = [v.co.copy()] + hist.get(frozenset((a, v)), []) + hist.get(frozenset((v, b)), [])
                if any((a.co + d * max(0, min(1, (p - a.co).dot(d) / d.length_squared)) - p).length > tol for p in pts):
                    ok = False
                    break
                if textured:                           # 貼圖座標也要能線性內插，刪圈後貼圖才不位移
                    t = (v.co - a.co).dot(d) / d.length_squared
                    for lp in v.link_loops:
                        f = {q.vert: q[uvl].uv for q in lp.face.loops}
                        other = next((q for q in lp.face.loops if q.vert in (a, b)), None)
                        far = b if other and other.vert is a else a
                        mate = [q for l2 in v.link_loops if (l2[uvl].uv - lp[uvl].uv).length < 1e-6
                                for q in l2.face.loops if q.vert is far]
                        if other is None or not mate:
                            ok = False
                            break
                        s = t if other.vert is a else 1 - t
                        if (f[other.vert].lerp(mate[0][uvl].uv, s) - lp[uvl].uv).length > uv_tol:
                            ok = False
                            break
                    if not ok:
                        break
                moves.append((frozenset((a, b)), pts))
            if ok:
                gone.add(i)
                kill |= edges
                for k, pts in moves:
                    hist[k] = pts
        if not gone:
            break
        removed_rings += len(gone)
        bmesh.ops.dissolve_edges(bm, edges=list(kill), use_verts=True, use_face_split=False)
        bm.verts.ensure_lookup_table()
    tree = BVHTree.FromBMesh(bm)
    dev = max(tree.find_nearest(p)[3] for p in original)
    bad = sum(len(f.verts) > 4 for f in bm.faces)
    if dev > tol * 1.05 or bad > sum(len(p.vertices) > 4 for p in ob.data.polygons):
        raise SystemExit(f'{name}：偏差 {dev * 1000:.2f} mm、多邊形 {bad}，超過上限')
    bm.transform(ob.matrix_world.inverted())
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    print(f'[v24] {name}：刪 {removed_rings} 圈，{before} → {tris(ob)} 三角面，最大偏差 {dev * 1000:.2f} mm')
    return before - tris(ob)


saved = slim('Fuselage', .0008, 4.0, 4.0)
for side in 'LR':
    saved += slim(f'Engine6_Cowl_{side}', .001, 6.0, 1.2)
    saved += slim(f'Engine6_Sleeve_{side}', .001, 6.0, 1.2)
    saved += slim(f'Engine6_Core_{side}', .001, 6.0, 1.2)
    saved += slim(f'FlapFairings_{side}', .001, 6.0, 1.2)


# ---------------------------------------------------------------------------
# 2. 放電刷
# ---------------------------------------------------------------------------
import a350_shape as S  # noqa: E402
import a350_textures as T  # noqa: E402

# 機翼圖集裡的深灰點：翼根走道外框（v22）
DARK_UV = T.wing_uv(5.6, S.wing_le(5.6) - .20 * S.wing_chord(5.6), True)


def trailing_edge(ob, axis, value):
    """在 axis（0＝x、2＝z）＝value 的平面上，網格最靠後（y 最小）的點。"""
    mw, best = ob.matrix_world, None
    co = [mw @ v.co for v in ob.data.vertices]
    for e in ob.data.edges:
        a, b = co[e.vertices[0]], co[e.vertices[1]]
        if (a[axis] - value) * (b[axis] - value) > 0 or abs(a[axis] - b[axis]) < 1e-9:
            continue
        p = a.lerp(b, (value - a[axis]) / (b[axis] - a[axis]))
        if best is None or p.y < best.y:
            best = p
    if best is None:
        raise SystemExit(f'{ob.name}：平面 {value} 沒有交點')
    return best


def add_wicks(name, axis, values, uv, length=.20, r=.007, n=5):
    ob = OBJ[P + name]
    before = tris(ob)
    pts = [trailing_edge(ob, axis, v) for v in values]
    inv = ob.matrix_world.inverted()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uvl = bm.loops.layers.uv.active
    for p in pts:
        rows = []
        for dy, k in ((.03, 1.0), (-.03, 1.0), (-.035, .55), (-length, .35)):    # 底座、刷桿
            rows.append([bm.verts.new(inv @ (p + Vector((math.cos(2 * math.pi * i / n) * r * k, dy,
                                                         math.sin(2 * math.pi * i / n) * r * k)))) for i in range(n)])
        faces = [bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i])) for a, b in zip(rows, rows[1:]) for i in range(n)]
        faces.append(bm.faces.new(rows[-1]))
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        if sum((f.normal.dot(f.calc_center_median() - (inv @ (p + Vector((0, -.08, 0)))))) for f in faces[:n]) < 0:
            bmesh.ops.reverse_faces(bm, faces=faces)
        for f in faces:
            f.smooth = True
            for lp in f.loops:
                lp[uvl].uv = uv
    start = len(ob.data.vertices)
    bm.to_mesh(ob.data)
    bm.free()
    for ca in ob.data.color_attributes:                # 側壁壓暗用的頂點色：放電刷設為白（不壓暗）
        idx = range(start, len(ob.data.vertices)) if ca.domain == 'POINT' else \
            [i for i, lp in enumerate(ob.data.loops) if lp.vertex_index >= start]
        for i in idx:
            ca.data[i].color = (1, 1, 1, 1)
    ob.data.update()
    print(f'[v24] {name}：放電刷 {len(pts)} 支，+{tris(ob) - before} 三角面')
    return tris(ob) - before


used = 0
for side, sx in (('L', -1), ('R', 1)):
    used += add_wicks(f'Aileron_{side}', 0, [sx * x for x in (23.2, 24.6, 26.0, 27.3, 28.4)], DARK_UV)
    used += add_wicks(f'Elevator_{side}', 0, [sx * x for x in (5.6, 6.8, 8.0, 9.0)], DARK_UV)
    used += add_wicks(f'Winglet_{side}', 2, (7.4, 8.4, 9.3), (.1, .1), length=.16)
used += add_wicks('Rudder', 2, (12.2, 13.4, 14.6, 15.7, 16.5), (.1, .1))
print(f'[v24] 精簡 {saved}、放電刷 {used}、淨減 {saved - used} 三角面')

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
print('[v24] 完成', DST_BLEND, DST_GLB)
