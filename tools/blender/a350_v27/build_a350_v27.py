# A350-1000 v27（精細化 F30）：操縱面圓弧前緣，消除鉸鏈處的黑色虛線。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v27.py -- <參數>）：
#   python -I build_a350_v27.py <v26 .blend> <輸出 v27 .blend> <貼圖資料夾> <輸出 .glb>
#
# 副翼、升降舵、方向舵與固定翼面之間有 2～4 cm 的切口，看進去是壓暗的平面側壁。鏡頭拉遠後切口不到一個像素，
# 只有部分像素畫到黑色側壁，鉸鏈線就變成一格一格的黑點。v27：
#   1. 三種操縱面的平面側壁改成以鉸鏈軸為圓心的圓弧前緣，弧面從上表面邊緣接到下表面邊緣，伸進固定翼面內。
#      切口裡看到的是同色、略暗的弧面；轉動時弧面留在原位，不會露出開口。
#   2. 擾流板與翼根下垂面板的前緣往前延伸，切口由弦長 0.4% 縮到約 0.1%。
#   3. 固定翼面靠縫翼、下垂前緣與襟翼下緣的切口同樣縮小。
#   4. 機腹面板細縫拆成 Belly_Seams，執行期依距離淡出。
# 節點與動作參數不變；方向舵側壁併入方向舵網格，原本的 Rudder_Slot 節點移除。不增加貼圖。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(os.path.dirname(HERE), d) for d in ('a350_v26', 'a350_v02')]
import a350_shape as S  # noqa: E402
import highlift_shape as H  # noqa: E402

P = 'SLX_A350_'
GROOVE = 0.003                              # 弧面低於固定翼面後緣的深度（公尺）
SEG = 12                                    # 圓弧段數
EDGE_TINT, DEEP_TINT = 0.8, 0.45            # 弧面壓暗值（線性）：靠近表面、最深處
SHARP_DEG = 50

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def round_nose(ob, cap_ob, fixed, axis, forward):
    """把前側壁換成圓弧。axis：厚度方向（鉸鏈本地 1＝y、2＝z）；forward：朝前方向（另一軸的正負號）。"""
    hinge = OBJ[ob.name + '_Hinge']
    fa = 3 - axis                            # 朝前的座標軸
    H, HI = hinge.matrix_world, hinge.matrix_world.inverted()
    inv = ob.matrix_world.inverted()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uvl = bm.loops.layers.uv.active
    col = bm.loops.layers.float_color.get('SlotShade')
    M = HI @ ob.matrix_world

    def key(p):
        return tuple(round(c, 3) for c in p)

    ribs = []
    caps = []                                # 每片側壁的四個角（鉸鏈座標）
    if cap_ob is ob:
        front = [f for f in bm.faces if (M.to_3x3() @ f.normal).normalized()[fa] * forward > 0.6]
        caps = [[M @ v.co for v in f.verts] for f in front]
        bmesh.ops.delete(bm, geom=front, context='FACES_ONLY')
    else:
        C = HI @ cap_ob.matrix_world
        polys = [[C @ cap_ob.data.vertices[i].co for i in p.vertices] for p in cap_ob.data.polygons]
        caps = [p for p in polys if len(p) == 4]
        ribs = [p for p in polys if len(p) != 4]          # 兩端端面
    skin = {}                                # 角點在外表面的 UV
    for f in bm.faces:
        for lp in f.loops:
            skin.setdefault(key(M @ lp.vert.co), []).append((lp[uvl].uv.copy(), abs((M.to_3x3() @ f.normal).normalized()[axis])))

    def uv_at(p):
        best = skin.get(key(p)) or min(((sum((a - b) ** 2 for a, b in zip(k, p)), v) for k, v in skin.items()), key=lambda t: t[0])[1]
        return max(best, key=lambda t: t[1])[0]

    stations = {}
    for quad in caps:
        if len(quad) != 4:
            raise SystemExit(f'{ob.name} 側壁不是四邊形')
        hi = sorted((p for p in quad if p[axis] > 0), key=lambda p: p.x)
        lo = sorted((p for p in quad if p[axis] <= 0), key=lambda p: p.x)
        if len(hi) != 2 or len(lo) != 2:
            raise SystemExit(f'{ob.name} 側壁角點不在鉸鏈兩側')
        for a, b in zip(hi, lo):
            stations[key(a)] = (a, b)

    F = HI @ fixed.matrix_world
    hold = math.radians(max(abs(hinge['travel_min_deg']), abs(hinge['travel_max_deg'])) + 3)
    tree = BVHTree.FromPolygons([F @ v.co for v in fixed.data.vertices], [tuple(p.vertices) for p in fixed.data.polygons])

    def lip(p):
        """固定翼面在角點前方的後緣：回傳（朝前座標, 厚度座標），往外側打射線找到第一個碰到表面的位置。"""
        sg = 1 if p[axis] > 0 else -1
        for mm in range(2, 90):
            o = Vector((p.x, 0, 0))
            o[fa], o[axis] = p[fa] + forward * mm / 1000, sg * 3.0
            d = Vector((0, 0, 0))
            d[axis] = -sg
            hit = tree.ray_cast(o, d)[0]
            if hit and hit[axis] * sg > abs(p[axis]) * 0.6:
                return o[fa] * forward, hit[axis]
        return None

    def arc(a, b, ea, eb):
        """以鉸鏈軸為圓心的弧。半徑取固定翼面後緣內側 GROOVE，轉到任何角度都不會凸出固定翼面。"""
        ends = []
        for (f, h) in (ea, eb):
            h -= math.copysign(GROOVE, h)
            ends.append((math.atan2(h, f), math.hypot(h, f)))
        (t0, r0), (t1, r1) = ends
        out = [a.copy()]
        for k in range(SEG - 1):
            t = k / (SEG - 2)
            th = t0 + (t1 - t0) * t
            # 鉸鏈不在厚度正中央時上下半徑不同；轉動時會露出來的範圍各自維持固定半徑，只在中段過渡
            u = min(1.0, max(0.0, (abs(th - t0) - hold) / max(1e-6, abs(t1 - t0) - 2 * hold)))
            r = r0 + (r1 - r0) * u * u * (3 - 2 * u)
            p = Vector((a.x + (b.x - a.x) * t, 0, 0))
            p[axis], p[fa] = r * math.sin(th), r * math.cos(th) * forward
            out.append(p)
        return out + [b.copy()]

    rows = []
    order = sorted(stations.values(), key=lambda s: s[0].x)
    lips = [[lip(p) for p in st] for st in order]
    for n in (0, 1):                         # 兩端正好落在端肋上時射線會打空，改用鄰站相對角點的位移
        good = [i for i, l in enumerate(lips) if l[n]]
        for i, l in enumerate(lips):
            if not l[n]:
                g = min(good, key=lambda q: abs(q - i))
                l[n] = tuple(order[i][n][c] * m + lips[g][n][q] - order[g][n][c] * m for q, (c, m) in enumerate(((fa, forward), (axis, 1))))
    for (a, b), (ea, eb) in zip(order, lips):
        ua, ub = uv_at(a), uv_at(b)
        rows.append([(p, ua if k <= SEG / 2 else ub, EDGE_TINT + (DEEP_TINT - EDGE_TINT) * math.sin(math.pi * k / SEG))
                     for k, p in enumerate(arc(a, b, ea, eb))])

    def face(items, outward):
        vs = [bm.verts.new(inv @ (H @ p)) for p, _, _ in items]
        f = bm.faces.new(vs)
        f.normal_update()
        if (M.to_3x3() @ f.normal).dot(outward) < 0:
            f.normal_flip()
        data = {v: (uv, t) for v, (_, uv, t) in zip(vs, items)}
        f.smooth = True
        for lp in f.loops:
            uv, t = data[lp.vert]
            lp[uvl].uv = uv
            if col:
                lp[col] = (t, t, t, 1.0)

    for r, s in zip(rows, rows[1:]):
        for k in range(SEG):
            items = [r[k], r[k + 1], s[k + 1], s[k]]
            # 上下兩半的 UV 不同，跨越的那一段統一用第一個角的 UV，避免貼圖拉過整張圖集
            if r[k][1] != r[k + 1][1]:
                items = [(p, r[k][1] if i < 2 else s[k][1], t) for i, (p, _, t) in enumerate(items)]
            mid = sum((p for p, _, _ in items), Vector()) / 4
            face(items, Vector((0, mid.y, mid.z)))
    for r, sx in ((rows[0], -1), (rows[-1], 1)):
        face([(p, r[0][1], DEEP_TINT) for p, _, _ in r], Vector((sx, 0, 0)))

    mid_x = (rows[0][0][0].x + rows[-1][0][0].x) / 2
    for r in ribs:
        face([(p, uv_at(p), EDGE_TINT) for p in r], Vector((1 if r[0].x > mid_x else -1, 0, 0)))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    for e in bm.edges:
        e.smooth = len(e.link_faces) == 2 and math.degrees(e.calc_face_angle(0)) <= SHARP_DEG
    # 切口看得到的第一段沿用外表面的法線，與後方彎進翼內的弧面分開；否則法線往前傾，會反射天空變成亮點
    ring = {key(r[1][0]) for r in rows} | {key(r[-2][0]) for r in rows}
    for e in bm.edges:
        if all(key(M @ v.co) in ring for v in e.verts) and (M @ e.verts[0].co)[axis] * (M @ e.verts[1].co)[axis] > 0:
            e.smooth = False
    open_edges = sum(len(e.link_faces) != 2 for e in bm.edges)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    # 轉到行程兩端都不得凸出固定翼面
    worst = 0.0
    for deg in range(int(hinge['travel_min_deg']), int(hinge['travel_max_deg']) + 1, 3):
        co, si = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        for row, (ea, _) in zip(rows[1:-1], lips[1:-1]):
            for q, _, _ in row:
                w = Vector((q.x, q.y * co - q.z * si, q.y * si + q.z * co))
                if w[fa] * forward < ea[0]:
                    continue
                sg = 1 if w[axis] > 0 else -1
                o, d = w.copy(), Vector((0, 0, 0))
                o[axis], d[axis] = sg * 3.0, -sg
                hit = tree.ray_cast(o, d)[0]
                if hit:
                    worst = max(worst, (w[axis] - hit[axis]) * sg)
    reach = max(max(p[fa] * forward for p, _, _ in r) for r in rows)
    print(f'[v27] {ob.name}：{len(rows)} 站，弧面最前 {reach * 100:.1f} cm，{tris(ob)} 三角面，非二鄰邊 {open_edges}，轉動時最多凸出 {worst * 1000:.1f} mm')
    if worst > 0.004:
        raise SystemExit(f'{ob.name} 弧面凸出固定翼面')


parts = [OBJ[P + n] for n in ('Aileron_R', 'Aileron_L', 'Elevator_R', 'Elevator_L', 'Rudder', 'Rudder_Slot')]
before = sum(tris(o) for o in parts)
for o, fixed in zip(parts[:4], ('Wing_R', 'Wing_L', 'Horizontal_Tail_R', 'Horizontal_Tail_L')):
    round_nose(o, o, OBJ[P + fixed], 2, 1)
round_nose(parts[4], parts[5], OBJ[P + 'Vertical_Tail'], 1, -1)
old = parts.pop()
me = old.data
bpy.data.objects.remove(old)
bpy.data.meshes.remove(me)
print(f'[v27] 操縱面 {before} → {sum(tris(o) for o in parts)} 三角面')

# 擾流板與下垂面板：最前一排頂點沿表面往前延伸
for side in 'LR':
    for n in ['DroopPanel', *(f'Spoiler_{i}' for i in range(1, 8))]:
        ob = OBJ[f'{P}{n}_{side}']
        M = ob.parent.matrix_world.inverted() @ ob.matrix_world
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        pos = {v: M @ v.co for v in bm.verts}
        front = [v for v in bm.verts if pos[v].y > -0.02]
        move = {}
        for v in front:
            back = max((e.other_vert(v) for e in v.link_edges), key=lambda q: pos[v].y - pos[q].y)
            d = pos[v] - pos[back]
            move[v] = pos[v] + d * (0.003 / (0.118 / 6))      # 擾流板弦向每格 0.118/6 弦長，往前 0.3% 弦長
        for v, p in move.items():
            v.co = M.inverted() @ p
        bm.to_mesh(ob.data)
        bm.free()
        ob.data.update()
        if side == 'R':
            print(f'[v27] {ob.name}：{len(front)} 個前緣頂點往前 {max((move[v] - pos[v]).length for v in front) * 100:.1f} cm')

# 固定翼面靠縫翼、下垂前緣與襟翼下緣的切口邊：由 0.4% 弦長縮到 0.1%
KINK = S.WING_KINK_X
LINES = [(S.DROOP[0], S.DROOP[1], S.DROOP[2], 1, (True, False)),
         (S.SLATS[0][0], S.SLATS[-1][1], S.SLAT_CHORD, 1, (True,)),
         (S.SLATS[0][0], S.SLATS[-1][1], H.SLAT_LOWER, 1, (False,)),
         (S.FLAP_IN[0], KINK, 1 - S.FLAP_IN[2], -1, (False,)),
         (KINK, S.FLAP_OUT[1], 1 - S.FLAP_OUT[2], -1, (False,))]
for side, sx in (('L', -1), ('R', 1)):
    ob = OBJ[f'{P}Wing_{side}']
    M, inv, moved = ob.matrix_world, ob.matrix_world.inverted(), [0] * len(LINES)
    for v in ob.data.vertices:
        w = M @ v.co
        x = w.x * sx
        for i, (a, b, f, sg, sides) in enumerate(LINES):
            if not a - 1e-3 <= x <= b + 1e-3:
                continue
            for up in sides:
                y, z = H.surf(x, f + sg * H.CUT, up)
                if abs(w.y - y) < 2e-3 and abs(w.z - z) < 2e-3:
                    y, z = H.surf(x, f + sg * 0.001, up)
                    v.co = inv @ Vector((w.x, y, z))
                    moved[i] += 1
    ob.data.update()
    print(f'[v27] Wing_{side} 切口縮小：{moved} 個頂點')

# 機腹面板縫與進排氣口暗部原本同一個零件；把細縫拆成 Belly_Seams，執行期才能依距離淡出而不影響進氣口
src = OBJ[P + 'Belly_Panels']
seam = src.copy()
seam.data = src.data.copy()
seam.name = seam.data.name = P + 'Belly_Seams'
for c in src.users_collection:
    c.objects.link(seam)
counts = []
for ob, want in ((src, False), (seam, True)):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    seen, drop = set(), []
    for f0 in bm.faces:
        if f0 in seen:
            continue
        isl, stack = [], [f0]
        seen.add(f0)
        while stack:
            f = stack.pop()
            isl.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g not in seen:
                        seen.add(g)
                        stack.append(g)
        rim = sum(e.calc_length() for f in isl for e in f.edges if len(e.link_faces) == 1)
        width = 2 * sum(f.calc_area() for f in isl) / max(rim, 1e-6)      # 細長條：面積 ÷ 半周長
        if (width < 0.02) != want:
            drop += isl
        elif want:
            counts.append(width)
    bmesh.ops.delete(bm, geom=drop, context='FACES')
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
print(f'[v27] 機腹細縫 {len(counts)} 條，寬 {min(counts) * 1000:.0f}～{max(counts) * 1000:.0f} mm，{tris(seam)} 面；其餘暗部 {tris(src)} 面')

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
print('[v27] 完成', DST_BLEND, DST_GLB)
