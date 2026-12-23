# A350-1000 v39（精細化 F42）：襟翼內側端貼合機身，移除放襟翼後懸空的翼根後段。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v39.py -- <參數>）：
#   python -I build_a350_v39.py <v38 .blend> <輸出 v39 .blend> <貼圖資料夾> <輸出 .glb>
#
# v26 把襟翼與下垂面板切出來時，內側端停在 x = 3.17 m，機身旁的翼根（x 2.35～3.15 m）仍是含後緣的完整翼剖面。
# 襟翼放下後，這段後緣留在原位，看起來像一片懸空的尖片，與襟翼之間出現開口（Mac 檢核 5 的 A9）。
# 1. 翼根改成與外側相同的襟翼艙剖面，沿原本的翼根方向伸入機身。
# 2. 襟翼與下垂面板的內側端沿展向外插到機身表面；只移動既有頂點，不增加面數。
# 3. v33 刪掉的機腹整流罩面，有一部分原本由翼根遮住，翼根改小後會露出缺口；把看得到的補回來。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
P = 'SLX_A350_'
ROOT_X, CUT_X, FLAP_X = 2.35, 3.15, 3.17   # 翼根內側端、翼根段外側端、襟翼內側端
ROOT_IN = 2.20                             # 襟翼艙往機身內延伸到這裡，從艙口看不到末端
SINK = 0.04                                # 內側端伸入機身表面的深度
MAX_REACH = 0.95
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects


def world_tree(names):
    vs, fs = [], []
    for n in names:
        ob, base = OBJ[P + n], len(vs)
        vs += [ob.matrix_world @ v.co for v in ob.data.vertices]
        fs += [[i + base for i in p.vertices] for p in ob.data.polygons]
    return BVHTree.FromPolygons(vs, fs)


BODY = world_tree(('Fuselage', 'Belly_Fairing'))


def first_entry(p, d, s):
    """從 p 沿 d 到伸入機身表面 SINK 的距離；p 已在機身內時傳回 None。"""
    out = BODY.ray_cast(Vector((s * 9, p.y, p.z)), Vector((-s, 0, 0)))[0]
    if out and s * out.x > s * p.x:
        return None
    hit, _, _, dist = BODY.ray_cast(p, d)
    return min(MAX_REACH, dist + SINK) if hit else MAX_REACH


def faces_total(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


# ── 1. 翼根 ────────────────────────────────────────────────────────────────
def rebuild_root(side):
    ob = OBJ[f'{P}Wing_{side}']
    s = 1 if side == 'R' else -1
    M, inv, before = ob.matrix_world, ob.matrix_world.inverted(), faces_total(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv = bm.loops.layers.uv.active
    shade = bm.loops.layers.float_color['SlotShade']
    W = {v: M @ v.co for v in bm.verts}
    ax = {v: s * w.x for v, w in W.items()}
    stub = {f for f in bm.faces if all(ax[v] < CUT_X + 0.01 for v in f.verts)}
    ring = [e for e in bm.edges if len(e.link_faces) == 2 and sum(f in stub for f in e.link_faces) == 1]
    ring_v = {v for e in ring for v in e.verts}
    if len(ring) != len(ring_v):
        raise SystemExit(f'翼根斷面不是單一封閉環：{len(ring)} 邊、{len(ring_v)} 點')

    # 翼根段原本的展向位移（每公尺），用來延伸新的艙口剖面，機身旁可見的上、下表面才會與原本一致
    flow = []
    for e in bm.edges:
        a, b = e.verts
        if ax[a] < ax[b]:
            a, b = b, a
        if abs(ax[a] - CUT_X) < 0.01 and abs(ax[b] - 2.75) < 0.01:
            flow.append((W[a], (W[b] - W[a]) / (ax[a] - ax[b])))
    zmid = lambda y: sum(w.z for w, _ in sorted(flow, key=lambda it: abs(it[0].y - y))[:4]) / 4

    def drift(p):
        out = []
        for part in ([f for f in flow if f[0].z >= zmid(f[0].y)], [f for f in flow if f[0].z < zmid(f[0].y)]):
            part.sort(key=lambda it: it[0].y)
            lo = [f for f in part if f[0].y <= p.y] or part[:1]
            hi = [f for f in part if f[0].y >= p.y] or part[-1:]
            a, b = lo[-1], hi[0]
            t = (p.y - a[0].y) / (b[0].y - a[0].y) if b[0].y - a[0].y > 1e-6 else 0
            out.append((a[0].lerp(b[0], t), a[1].lerp(b[1], t)))
        (up, du), (dn, dd) = out
        t = min(1, max(0, (p.z - dn.z) / (up.z - dn.z))) if up.z - dn.z > 1e-6 else 0.5
        return dd.lerp(du, t)

    old = BVHTree.FromPolygons([W[v] for v in bm.verts], [[v.index for v in f.verts] for f in stub])
    keep_face = {e: next(f for f in e.link_faces if f not in stub) for e in ring}
    bmesh.ops.delete(bm, geom=list(stub), context='FACES')
    new, worst = {}, 0
    for v in ring_v:
        d = drift(W[v])
        span = CUT_X - ROOT_IN
        if W[v].y < 0:                             # 襟翼艙壁碰到機身就停，否則會從機腹整流罩另一側露出來
            t = first_entry(W[v], d.normalized(), s)
            span = min(span, (0.02 if t is None else t) / d.length)
        p = W[v] + d * span
        new[v] = bm.verts.new(inv @ p)
        q = W[v] + drift(W[v]) * (CUT_X - ROOT_X) * 0.5
        if W[v].y > 0:                             # 襟翼艙以前的上、下表面應維持原樣
            worst = max(worst, old.find_nearest(q)[3])
    made = []
    for e in ring:
        f = keep_face[e]
        la = next(l for l in f.loops if l.edge == e)
        a, b = la.vert, la.link_loop_next.vert
        lb = la.link_loop_next
        nf = bm.faces.new((b, a, new[a], new[b]))
        nf.smooth, nf.material_index = f.smooth, f.material_index
        # 貼圖座標沿展向外插：取同一面上展向相鄰的角
        def grow(l, other):
            d = (M @ other.vert.co) - (M @ l.vert.co)
            return l[uv].uv + (l[uv].uv - other[uv].uv) * ((CUT_X - ROOT_IN) / max(abs(d.x), 0.05))
        va, vb = grow(la, la.link_loop_prev), grow(lb, lb.link_loop_next)
        for l, u, c in zip(nf.loops, (lb[uv].uv, la[uv].uv, va, vb), (lb[shade], la[shade], la[shade], lb[shade])):
            l[uv].uv = u
            l[shade] = c
        made.append(nf)
    cap = bm.faces.new([new[v] for v in order(ring)])
    cap.material_index = made[0].material_index
    for l in cap.loops:
        l[uv].uv, l[shade] = made[0].loops[0][uv].uv, made[0].loops[0][shade]
    # 稜線：艙口邊緣沿用外側的標記
    for v in ring_v:
        outer = [e for e in v.link_edges if e.other_vert(v) not in ring_v and e.other_vert(v) not in new.values()]
        along = next(e for e in v.link_edges if e.other_vert(v) is new[v])
        along.smooth = all(e.smooth for e in outer)
    for e in cap.edges:
        e.smooth = False
    bmesh.ops.recalc_face_normals(bm, faces=made + [cap])
    bad = sum(1 for f, e in zip(made, ring) if f.normal.dot(keep_face[e].normal) < 0)
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')
    open_edges = sum(e.is_boundary for e in bm.edges)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    print(f'[v39] Wing_{side}：{before} → {faces_total(ob)} 三角面；前段偏差最大 {worst * 1000:.1f} mm；法線相反 {bad}；開放邊 {open_edges}')
    if bad or open_edges or worst > 0.02:               # 最大處在前緣，位在機身整流罩交界
        raise SystemExit('翼根重建不合格')


def order(edges):
    link = {}
    for e in edges:
        a, b = e.verts
        link.setdefault(a, []).append(b)
        link.setdefault(b, []).append(a)
    start = edges[0].verts[0]
    out, prev, cur = [start], None, start
    while True:
        nxt = next(v for v in link[cur] if v is not prev)
        if nxt is start:
            return out
        out.append(nxt)
        prev, cur = cur, nxt


# ── 2. 襟翼與下垂面板內側端 ────────────────────────────────────────────────
def reach_body(name, side):
    ob = OBJ[f'{P}{name}_{side}']
    s = 1 if side == 'R' else -1
    M, inv = ob.matrix_world, ob.matrix_world.inverted()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv = bm.loops.layers.uv.active
    W = {v: M @ v.co for v in bm.verts}
    ends = [v for v in bm.verts if abs(s * W[v].x - FLAP_X) < 0.02]
    end_set, plan = set(ends), []
    for v in ends:
        mate = [e.other_vert(v) for e in v.link_edges if e.other_vert(v) not in end_set]
        if len(mate) != 1:
            raise SystemExit(f'{name}_{side} 內側端頂點有 {len(mate)} 條展向邊')
        p, q = W[v], W[mate[0]]
        d = (p - q).normalized()
        t = first_entry(p, d, s)
        if t is not None:
            plan.append([v, mate[0], d, t])
    if name == 'DroopPanel':                     # 薄板：同一弦向位置的上、下緣齊平
        ys = {id(it): W[it[0]].y for it in plan}
        longest = {id(it): max(o[3] for o in plan if abs(ys[id(o)] - ys[id(it)]) < 0.03) for it in plan}
        for it in plan:
            it[3] = longest[id(it)]
    reach = [t for *_, t in plan]
    plan = [(v, q, W[v] + d * t, t / (W[v] - W[q]).length) for v, q, d, t in plan]
    for v, q, target, k in plan:                 # 先算貼圖座標再移動
        for f in v.link_faces:
            lv = next(l for l in f.loops if l.vert is v)
            lq = next((l for l in f.loops if l.vert is q), None)
            if lq:
                lv[uv].uv = lv[uv].uv + (lv[uv].uv - lq[uv].uv) * k
    for v, _, target, _ in plan:
        v.co = inv @ target
    bm.normal_update()
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    print(f'[v39] {name}_{side}：{len(plan)}／{len(ends)} 個端點延伸 {min(reach) * 100:.0f}～{max(reach) * 100:.0f} cm')


# ── 3. 機腹整流罩缺口 ──────────────────────────────────────────────────────
def refill_belly():
    ob = OBJ[P + 'Belly_Fairing']
    M, me = ob.matrix_world, ob.data
    # 整流罩是「每站一圈 96 點」的網格；翼根旁幾站少了幾點，依相鄰完整站的位置補上
    stations, start = [], 0
    ys = [round(v.co.y, 4) for v in me.vertices]
    for i in range(1, len(ys) + 1):
        if i == len(ys) or ys[i] != ys[start]:
            stations.append((start, i - start))
            start = i
    stations = [st for st in stations if -7 < ys[st[0]] < 0.7]
    co = {i: me.vertices[i].co.copy() for i in range(len(me.vertices))}
    rings, full = [], None
    for a, n in stations:
        if n == 96:
            ring = list(range(a, a + n))
        elif n < 96 and full:
            ring = [None] * 96
            for i in range(a, a + n):
                k = min(range(96), key=lambda j: (co[full[j]].x - co[i].x) ** 2 + (co[full[j]].z - co[i].z) ** 2)
                if ring[k] is not None:
                    raise SystemExit(f'整流罩站 y={ys[a]} 的頂點對應重複')
                ring[k] = i
            miss = [k for k in range(96) if ring[k] is None]
            for k in miss:                        # 位移量由兩側最近的既有點內插
                lo = next(j for j in range(1, 96) if ring[(k - j) % 96] is not None and (k - j) % 96 not in miss)
                hi = next(j for j in range(1, 96) if ring[(k + j) % 96] is not None and (k + j) % 96 not in miss)
                da = co[ring[(k - lo) % 96]] - co[full[(k - lo) % 96]]
                db = co[ring[(k + hi) % 96]] - co[full[(k + hi) % 96]]
                i = len(co)
                co[i] = co[full[k]] + da.lerp(db, lo / (lo + hi))
                ring[k] = i
        else:
            raise SystemExit(f'整流罩站 y={ys[a]} 有 {n} 點')
        rings.append(ring)
        full = ring
    have = {frozenset(p.vertices) for p in me.polygons}
    others = [f'{n}_{x}' for n in ('Wing', 'FlapFairings') for x in 'LR'] + ['Fuselage']
    dirs = [Vector((math.sqrt(1 - z * z) * math.cos(a), math.sqrt(1 - z * z) * math.sin(a), z))
            for z, a in ((1 - (2 * i + 1) / 300, i * 2.399963) for i in range(300))]
    missing = []
    for ra, rb in zip(rings, rings[1:]):
        for k in range(96):
            j = (k + 1) % 96
            q = (ra[k], rb[k], rb[j], ra[j])
            if frozenset(q) not in have:
                missing.append(q)

    def seen(q, tree):
        w = [M @ co[i] for i in q]
        n = (w[2] - w[0]).cross(w[3] - w[1]).normalized()
        c = sum(w, Vector()) / 4
        pts = [c + n * 0.002] + [x.lerp(c, 0.1) + n * 0.002 for x in w]
        return any(d.dot(n) > 0.02 and tree.ray_cast(x, d, 200)[0] is None for x in pts for d in dirs)

    # 從既有面的邊緣往內補，每補一圈重新判斷；缺口封住後，內側的面就看不到，不必補
    base_v, base_f = [], []
    for name in others:
        o, k = OBJ[P + name], len(base_v)
        base_v += [o.matrix_world @ v.co for v in o.data.vertices]
        base_f += [[i + k for i in p.vertices] for p in o.data.polygons]
    k = len(base_v)
    base_v += [M @ co[i] for i in range(len(co))]
    base_f += [[i + k for i in p.vertices] for p in me.polygons]
    side_of = lambda q: {frozenset((q[i], q[(i + 1) % 4])) for i in range(4)}
    border = {frozenset((p.vertices[i], p.vertices[i - 1])) for p in me.polygons for i in range(len(p.vertices))}
    pending = []
    while True:
        tree = BVHTree.FromPolygons(base_v, base_f)
        step = [q for q in missing if side_of(q) & border and seen(q, tree)]
        if not step:
            break
        pending += step
        for q in step:
            missing.remove(q)
            border |= side_of(q)
            base_f.append([i + k for i in q])
    bm = bmesh.new()
    bm.from_mesh(me)
    for i in range(len(me.vertices), len(co)):
        bm.verts.new(co[i])
    bm.verts.ensure_lookup_table()
    uv = bm.loops.layers.uv.active
    tint = bm.loops.layers.float_color.get('Weathering') or bm.loops.layers.color.get('Weathering')
    done = 0
    while pending:                                # 由既有面往內補，屬性沿用相鄰的角
        rest = []
        for q in pending:
            vs = [bm.verts[i] for i in q]
            near = [v for v in vs if v.link_loops]
            if not near:
                rest.append(q)
                continue
            src = {v: (v if v.link_loops else min(near, key=lambda o: (o.co - v.co).length)).link_loops[0] for v in vs}
            data = {v: (l[uv].uv.copy(), l[tint].copy() if tint else None) for v, l in src.items()}
            f = bm.faces.new(vs)
            f.smooth = True
            for l in f.loops:
                l[uv].uv = data[l.vert][0]
                if tint:
                    l[tint] = data[l.vert][1]
            done += 1
        if len(rest) == len(pending):
            raise SystemExit('整流罩補面沒有相鄰的既有面')
        pending = rest
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    flipped = sum(1 for e in bm.edges if len(e.link_faces) == 2 and not e.is_contiguous)
    bm.to_mesh(me)
    bm.free()
    me.update()
    print(f'[v39] 機腹整流罩補回 {done} 個四邊面；方向不一致的邊 {flipped}')
    if flipped or not done:
        raise SystemExit('整流罩補面不合格')


def pose(ob, t):
    """襟翼行程 t（0～1）的世界矩陣，與遊戲 controlSurfaceRig 的動作相同。"""
    h = ob.parent
    deg = h['flap_droop_deg'] if 'flap_droop_deg' in h else h['travel_max_deg']
    return h.matrix_world @ Matrix.Translation((h.get('slide_axis_m', 0.0) * t, 0, 0)) \
        @ Matrix.Rotation(math.radians(deg * t), 4, 'X') @ ob.matrix_local


def posed(ob, t):
    M = pose(ob, t)
    return BVHTree.FromPolygons([M @ v.co for v in ob.data.vertices], [list(p.vertices) for p in ob.data.polygons])


def clash():
    out = []
    for t in (0.0, 0.25, 0.5, 0.75, 1.0):
        flap, panel = posed(OBJ[P + 'Flap_In_R'], t), posed(OBJ[P + 'DroopPanel_R'], t)
        wing = posed_static('Wing_R')
        out.append((len(flap.overlap(wing)), len(panel.overlap(wing)), len(flap.overlap(panel))))
    return out


def posed_static(n):
    ob = OBJ[P + n]
    return BVHTree.FromPolygons([ob.matrix_world @ v.co for v in ob.data.vertices], [list(p.vertices) for p in ob.data.polygons])


print('[v39] 修改前相交（襟翼×機翼、面板×機翼、襟翼×面板；行程 0～100%）', clash())
for side in 'RL':
    rebuild_root(side)
    for n in ('Flap_In', 'DroopPanel'):
        reach_body(n, side)
refill_belly()
print('[v39] 修改後相交', clash())

# ── 3. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v39] 完成', DST_BLEND, DST_GLB)
