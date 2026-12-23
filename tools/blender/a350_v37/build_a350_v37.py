# A350-1000 v37（精細化 F40）：尾翼前緣、發動機吊架與主起落架轉向架的曲面加密，尾翼展向精簡。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v37.py -- <參數>）：
#   python -I build_a350_v37.py <v36 .blend> <輸出 v37 .blend> <貼圖資料夾> <輸出 .glb>
#
#   1. 尾翼的展向剖面是直線遞減，拿掉後外形偏差在 0.5 mm 以內的中間站位予以移除。
#   2. 曲面上弦高誤差超過門檻的環帶對半細分，新頂點以相鄰四點的曲線內插，原有頂點不動。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
P = 'SLX_A350_'
FLAT_TOL = 0.0005                         # 移除站位的容許偏差
SHARP = math.radians(50)                  # 夾角超過此值視為稜線，不跨越內插
PASSES = 3
# 零件、弦高誤差門檻（公尺）、展向軸（精簡站位用；None 表示不精簡）
PARTS = [('Vertical_Tail', 0.0015, 2), ('Horizontal_Tail_L', 0.0015, 0), ('Horizontal_Tail_R', 0.0015, 0),
         ('Engine6_Pylon_L', 0.003, None), ('Engine6_Pylon_R', 0.003, None),
         ('MainGear_Bogie_L', 0.003, None), ('MainGear_Bogie_R', 0.003, None)]
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects


def tris(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def across(edge, vert):
    """從 vert 繼續往前的邊：四條邊的規則頂點上，與 edge 沒有共用面的那一條。"""
    if len(vert.link_edges) != 4 or len(vert.link_faces) != 4:
        return None
    mine = set(edge.link_faces)
    for e in vert.link_edges:
        if e is not edge and not mine & set(e.link_faces):
            return e
    return None


def smooth_at(edge, vert):
    """在 vert 處可否沿 edge 方向平滑延伸：兩側橫向的邊都不是稜線。"""
    nxt = across(edge, vert)
    if nxt is None:
        return None
    for e in vert.link_edges:
        if e is not edge and e is not nxt and (not e.smooth or e.calc_face_angle(math.pi) > SHARP):
            return None
    return nxt.other_vert(vert)


def curve_mid(edge):
    """邊中點在曲線上的位置：以相鄰點估切線的三次曲線；單側無法延伸時以對稱切線代替。"""
    a, b = edge.verts
    d = b.co - a.co
    size = d.length
    if size < 1e-6:
        return None
    pa, pb = smooth_at(edge, a), smooth_at(edge, b)
    if pa is None and pb is None:
        return None

    def tangent(prev, here, nxt):
        """非等距三點的切線（弦長參數化）。"""
        l0, l1 = (here - prev).length, (nxt - here).length
        if l0 < 1e-6 or l1 < 1e-6:
            return None
        return ((here - prev) / l0 * l1 + (nxt - here) / l1 * l0) / (l0 + l1)
    ta = tangent(pa.co, a.co, b.co) if pa else None
    tb = tangent(a.co, b.co, pb.co) if pb else None
    axis = d / size
    if ta is None and tb is None:
        return None
    if ta is None:                                      # 圓弧假設：另一端切線對弦鏡射
        ta = 2 * axis * axis.dot(tb) - tb
    if tb is None:
        tb = 2 * axis * axis.dot(ta) - ta
    return (a.co + b.co) / 2 + (ta - tb) * size / 8


def edge_strip(edge):
    """與 edge 平行、逐面相連的整條環帶。"""
    out, todo = {edge}, [edge]
    while todo:
        e = todo.pop()
        for f in e.link_faces:
            if len(f.verts) != 4:
                continue
            lp = [x for x in f.loops if x.edge is e][0]
            o = lp.link_loop_next.link_loop_next.edge
            if o not in out:
                out.add(o)
                todo.append(o)
    return out


def refine(bm, tol, axis):
    """細分一輪，回傳細分的環帶數；axis 不為 None 時只細分弦向，展向維持直線。同一輪中兩條相交的環帶只處理誤差較大者。"""
    seen, strips = set(), []
    for e in bm.edges:
        if e in seen:
            continue
        strip = edge_strip(e)
        seen |= strip
        if axis is not None and any(abs((x.verts[1].co - x.verts[0].co)[axis]) > 0.5 * x.calc_length() for x in strip):
            continue
        target = {x: curve_mid(x) for x in strip}
        err = max((((m - (x.verts[0].co + x.verts[1].co) / 2).length for x, m in target.items() if m)), default=0)
        if err > tol:
            strips.append((err, target))
    strips.sort(key=lambda s: -s[0])
    used, count = set(), 0
    for err, target in strips:
        faces = {f for e in target for f in e.link_faces if len(f.verts) == 4}
        if faces & used:
            continue
        used |= faces
        count += 1
        for e, mid in target.items():
            e.tag = True
            goal[e] = mid
    edges = [e for e in bm.edges if e.tag]
    want = {tuple(((e.verts[0].co + e.verts[1].co) / 2)[:]): goal[e] for e in edges if goal[e]}
    old = set(bm.verts)
    if edges:
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=True)
    for v in bm.verts:
        if v not in old:
            m = want.get(tuple(v.co[:]))
            if m is not None:
                v.co = m
    for e in bm.edges:
        e.tag = False
    goal.clear()
    return count


def drop_stations(bm, axis):
    """移除展向上位在前後兩站連線上的整圈頂點。"""
    dropped = 0
    changed = True
    while changed:
        changed = False
        seen = set()
        for e in list(bm.edges):
            if e in seen or not e.is_valid or abs(e.verts[0].co[axis] - e.verts[1].co[axis]) > 0.002:
                continue
            loop, todo = {e}, [e]                       # 沿弦向的整圈邊
            while todo:
                x = todo.pop()
                for v in x.verts:
                    n = across(x, v)
                    if n and n not in loop:
                        loop.add(n)
                        todo.append(n)
            seen |= loop
            ring = {v for x in loop for v in x.verts}
            # 封閉環，或兩端都落在開放邊界上（垂尾後緣接方向舵處）
            ends = [v for v in ring if len(v.link_edges) == 3 and len(v.link_faces) == 2]
            ok = len(ring) == len(loop) + len(ends) // 2 and len(ends) in (0, 2) and all(
                v in ends or len(v.link_edges) == 4 and len(v.link_faces) == 4 for v in ring)
            for v in ring if ok else ():
                o = [x.other_vert(v).co for x in v.link_edges if x not in loop]
                d = o[1] - o[0]
                t = (v.co - o[0]).dot(d) / d.length_squared
                if not 0 < t < 1 or (o[0] + d * t - v.co).length > FLAT_TOL:
                    ok = False
                    break
            if ok:
                bmesh.ops.dissolve_edges(bm, edges=list(loop), use_verts=True, use_face_split=False)
                dropped += 1
                changed = True
                break
    return dropped


goal = {}
for name, tol, axis in PARTS:
    ob = OBJ[P + name]
    n0 = tris(ob.data)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    dropped = drop_stations(bm, axis) if axis is not None else 0
    log = [refine(bm, tol, axis) for _ in range(PASSES)]
    bm.normal_update()
    bm.to_mesh(ob.data)
    bm.free()
    print(f'[v37] {name}：移除站位 {dropped}、細分環帶 {log}、{n0} → {tris(ob.data)} 面')

# ── 尾翼標誌離面 ───────────────────────────────────────────────────────────
LOGO_LIFT = 0.005


def tree(name):
    ob = OBJ[P + name]
    return BVHTree.FromPolygons([ob.matrix_world @ v.co for v in ob.data.vertices],
                                [tuple(p.vertices) for p in ob.data.polygons])


tail = [tree('Vertical_Tail'), tree('Rudder')]
for side, name in ((-1, 'TailLogo_L'), (1, 'TailLogo_R')):
    ob = OBJ[P + name]
    mw, inv = ob.matrix_world.copy(), ob.matrix_world.inverted()

    def surface(p):
        """由外側水平射向尾翼與方向舵，回傳最外層表面的 |x|；落在縫隙時為 None。"""
        hits = [t.ray_cast(Vector((side * 3, p.y, p.z)), Vector((-side, 0, 0)))[0] for t in tail]
        return max((h.x * side for h in hits if h), default=None)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    pos = {v: mw @ v.co for v in bm.verts}
    start = {v: p.x for v, p in pos.items()}
    # 先把每個頂點放到離面高度；落在縫隙裡的頂點取相鄰頂點的平均，才不會被拉進縫內
    gap = []
    for v, p in pos.items():
        sv = surface(p)
        if sv is None or sv < p.x * side - 0.02:
            gap.append(v)
        elif sv + LOGO_LIFT - p.x * side > 0.0003:
            p.x = side * (sv + LOGO_LIFT)
    for v in gap:
        near = [pos[e.other_vert(v)].x for e in v.link_edges if e.other_vert(v) not in gap]
        if near:
            pos[v].x = side * max(pos[v].x * side, sum(near) / len(near) * side)
    for _ in range(4):                                  # 弧面上面中心仍可能偏低，只補不足的量
        for f in bm.faces:
            c = sum((pos[v] for v in f.verts), Vector()) / len(f.verts)
            s = surface(c)
            lack = s + LOGO_LIFT * 0.8 - c.x * side if s is not None else 0
            if lack > 0.0003:
                for v in f.verts:
                    pos[v].x += side * lack
    rise = max((p.x - start[v]) * side for v, p in pos.items())
    for v, p in pos.items():
        v.co = inv @ p
    low = min((c.x * side - s for f in bm.faces for c in [mw @ f.calc_center_median()]
               for s in [surface(c)] if s is not None))
    bm.to_mesh(ob.data)
    bm.free()
    print(f'[v37] {name}：最多抬高 {rise * 1000:.1f} mm，面中心離面最小 {low * 1000:.1f} mm')
    if low < 0.003:
        raise SystemExit(f'{name} 離面不足 3 mm')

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
print('[v37] 完成', DST_BLEND, DST_GLB)
