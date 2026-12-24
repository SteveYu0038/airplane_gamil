# A350-1000 v50（精細化 F56）：駕駛座椅皮革、車縫線與安全帶。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v50.py -- <參數>）：
#   python -I build_a350_v50.py <v49 .blend> <輸出 v50 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾要有 v49 的 T_SLX_Cockpit_v49_*。
#
# 以 v49 為底，外觀不動：
#   1. 座椅軟墊原本是單色；改為皮革顆粒紋，中央嵌片為打孔皮革（seat_v50.py）。
#   2. 橫向與兩側縫線旁加立體車縫線。
#   3. 安全帶改用織紋；腰帶繞過椅墊側邊接到錨點、胯帶繞過椅墊前緣，扣具旁加金屬舌片。
#   4. 中央台外殼的單色面改指到圖集一小格，騰出 1024×512 的空位。
# 位置、尺寸與材質為遊戲用推估，不是 Airbus 圖面（需驗證）。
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
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402
import seat_v50 as ST  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)       # v11 圖集已含此色塊（第 13 格）

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    return ((CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE,
            1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE)


class Editor:
    """在既有網格上加面（世界座標建形，存回本地座標）；clear=True 時先清空原有面。"""

    def __init__(self, ob, clear=False):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        if not clear:
            self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active or self.bm.loops.layers.uv.new(ob.data.uv_layers.active.name)
        self.mat = list(ob.data.materials).index(MAT['M_SLX_Cockpit_v05'])
        self.old_faces = len(self.bm.faces)
        self.added = 0

    def loft(self, rings, swatch, smooth=True, caps=(True, True), closed=False):
        """依序連接同點數的環；closed＝最後一環接回第一環。封閉形體的法線一律朝外。"""
        uv = swatch_uv(swatch)
        vr = [[self.bm.verts.new(self.inv @ p) for p in ring] for ring in rings]
        faces, n = [], len(rings[0])
        for a, b in list(zip(vr[:-1], vr[1:])) + ([(vr[-1], vr[0])] if closed else []):
            for k in range(n):
                faces.append(self.bm.faces.new([a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]]))
        if not closed:
            for flag, ring in zip(caps, (vr[0], vr[-1])):
                if flag:
                    faces.append(self.bm.faces.new(ring))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        # 開口形體（缺底蓋）recalc 可能整體朝內：用有號體積檢查
        c = sum((v.co for r in vr for v in r), Vector()) / (n * len(vr))
        vol = sum((f.calc_center_median() - c).dot(f.normal) * f.calc_area() for f in faces)
        for f in faces:
            if vol < 0:
                f.normal_flip()
            f.smooth = smooth and len(f.verts) == 4
            f.material_index = self.mat
            for loop in f.loops:
                loop[self.uv].uv = uv
            self.added += len(f.verts) - 2
        # 平滑面與端蓋分開頂點，避免端蓋邊緣被平滑
        if smooth and not closed:
            edges = [e for f in faces if len(f.verts) != 4 or n == 4 for e in f.edges]
            bmesh.ops.split_edges(self.bm, edges=list(set(edges)))

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        return self.added


def rrect(hx, hy, r, n=4):
    """圓角矩形輪廓（逆時針）。"""
    out = []
    for cx, cy, a0 in ((hx - r, hy - r, 0), (-hx + r, hy - r, 90), (-hx + r, -hy + r, 180), (hx - r, -hy + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * k / n)), cy + r * math.sin(math.radians(a0 + 90 * k / n)))
                for k in range(n + 1)]
    return out


def stack(o, u, v, w, levels):
    """levels：[(沿 w 高度, 輪廓點列)] → 世界座標環。"""
    return [[o + u * x + v * y + w * h for x, y in sec] for h, sec in levels]


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


class Pad:
    """超橢圓體軟墊。局部座標 a（寬，−1～1）、t（長，−1～1），N 為乘坐面方向。"""

    def __init__(self, centre, u, v, n, hw, hl, ht, bolster=0.0, inset=0.6, grooves=(), exp=4.0):
        self.c, self.u, self.v, self.n = Vector(centre), Vector(u), Vector(v), Vector(n)
        self.hw, self.hl, self.ht = hw, hl, ht
        self.bolster, self.inset, self.grooves, self.exp = bolster, inset, grooves, exp

    def scale(self, t):
        return max(0.0, 1 - abs(t) ** self.exp) ** (1 / self.exp)

    def relief(self, a, t):
        """乘坐面的起伏：兩側隆起、嵌片邊界與橫向縫線凹槽。"""
        k = max(0.0, (abs(a) - self.inset) / (1 - self.inset))
        h = self.bolster * math.sin(math.pi * min(k, 1.0))
        if self.bolster:
            h -= 0.004 * math.exp(-((abs(a) - self.inset) / 0.035) ** 2)
        if abs(a) < self.inset:
            for g in self.grooves:
                h -= 0.004 * math.exp(-((t - g) * self.hl / 0.007) ** 2)
        return h

    def at(self, a, z, t):
        s = self.scale(t)
        w = self.hw * (0.80 + 0.20 * s) if s > 0 else self.hw * 0.80
        top = max(0.0, z)
        return self.c + self.u * (a * w) + self.v * (t * self.hl) + self.n * (z * self.ht * s + self.relief(a, t) * top * s)

    def surface(self, a, t, lift=0.0):
        z = max(0.0, 1 - abs(a) ** self.exp) ** (1 / self.exp)
        return self.at(a, z, t) + self.n * lift


def tree_of(names):
    verts, faces = [], []
    for name in names:
        o = OBJ[PREFIX + name]
        off = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        faces += [[off + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(verts, faces)


NAMES = [o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX)]
START = sum(tris(OBJ[PREFIX + n]) for n in NAMES)


def islands(ob):
    """依位置合併頂點後的連通零件：[(面索引, 最小角, 最大角)]，世界座標。"""
    key, parent = {}, []

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    vid = []
    for v in ob.data.vertices:
        k = tuple(round(c, 5) for c in v.co)
        if k not in key:
            key[k] = len(parent)
            parent.append(len(parent))
        vid.append(key[k])
    for p in ob.data.polygons:
        r = find(vid[p.vertices[0]])
        for i in p.vertices[1:]:
            parent[find(vid[i])] = r
    out = {}
    for p in ob.data.polygons:
        out.setdefault(find(vid[p.vertices[0]]), []).append(p.index)
    res = []
    for faces in out.values():
        ps = [ob.matrix_world @ ob.data.vertices[i].co for f in faces for i in ob.data.polygons[f].vertices]
        res.append((faces, [min(q[i] for q in ps) for i in range(3)], [max(q[i] for q in ps) for i in range(3)]))
    return res


def drop_faces(ob, index):
    index = set(index)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in index], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def px_uv(x, y):
    return (x / ST.SIZE, 1 - y / ST.SIZE)


# ---------------------------------------------------------------------------
# 1. 騰出圖集空位：中央台外殼共用的單色面縮到 KEEP 一小格
# ---------------------------------------------------------------------------
moved = 0
kx, ky, kn = ST.KEEP
for name in NAMES:
    ob = OBJ[PREFIX + name]
    if ob.data.uv_layers.active is None:
        continue
    layer = ob.data.uv_layers.active.data
    for poly in ob.data.polygons:
        if ob.data.materials[poly.material_index].name != 'M_SLX_Cockpit_v05':
            continue
        q = [(layer[i].uv.x * ST.SIZE, (1 - layer[i].uv.y) * ST.SIZE) for i in poly.loop_indices]
        lo, hi = [min(c[k] for c in q) for k in (0, 1)], [max(c[k] for c in q) for k in (0, 1)]
        if hi[0] <= 1024.5 or hi[1] <= 512.5 or lo[1] >= 1023.5:                 # 在區外，或只碰到邊線
            continue
        if lo[0] < 1023.5 or lo[1] < 511.5 or hi[1] > 1024.5:
            raise SystemExit(f'{name} 有面跨出單色區，不能直接縮')
        for i in poly.loop_indices:
            layer[i].uv = px_uv(kx + kn / 2, ky + kn / 2)
        moved += 1
print(f'[v50] 單色面改指 KEEP：{moved} 面')

# ---------------------------------------------------------------------------
# 2. 座椅：皮革 UV、車縫線、安全帶
# ---------------------------------------------------------------------------
TILT = math.radians(12)
UP = Vector((0, -math.sin(TILT), math.cos(TILT)))        # 椅背往上
FRONT = Vector((0, math.cos(TILT), math.sin(TILT)))      # 椅背乘坐面方向
BACK_C = Vector((0, 31.745, 5.32))
CELL = 0.120                                             # 每格共用同一段紋理（公尺），邊界外留 4 cm


def leather_uv(ob, s):
    """依面的朝向選投影平面；同一格的面連續取樣，跨格才換起點。回傳 (改動面數, 過大略過面數)。"""
    layer = ob.data.uv_layers.active.data
    swatch = {k: Vector(swatch_uv(k)) for k in ('seat', 'panel')}
    done = skip = 0
    for faces, lo, hi in islands(ob):
        tilted = (lo[2] + hi[2]) / 2 > 5.13
        frame = (X, UP, FRONT) if tilted else (X, Y, Z)
        origin = Vector((s * 0.52, 0, 0)) + (BACK_C if tilted else Vector((0, 32.075, 4.935)))
        for i in faces:
            poly = ob.data.polygons[i]
            uv0 = layer[poly.loop_start].uv
            kind = next((k for k, v in swatch.items() if (uv0 - v).length < 0.01), None)
            if kind is None:
                continue
            ps = [ob.matrix_world @ ob.data.vertices[v].co - origin for v in poly.vertices]
            n = ob.matrix_world.to_3x3() @ poly.normal
            axis = max(range(3), key=lambda k: abs(n.dot(frame[k])) + (0.15 if k == 2 else 0))
            e1, e2 = [frame[k] for k in range(3) if k != axis]
            q = [(p.dot(e1), p.dot(e2)) for p in ps]
            cell = [math.floor(sum(c[k] for c in q) / len(q) / CELL) * CELL for k in (0, 1)]
            margin = (ST.BLOCK / ST.PPM - CELL) / 2
            local = [(c[0] - cell[0] + margin, c[1] - cell[1] + margin) for c in q]
            if any(not 0.002 < v < ST.BLOCK / ST.PPM - 0.002 for c in local for v in c):
                skip += 1
                continue
            bx, by = ST.AT['perf' if kind == 'panel' and axis == 2 else 'grain']
            for li, (u, v) in zip(poly.loop_indices, local):
                layer[li].uv = px_uv(bx + u * ST.PPM, by + v * ST.PPM)
            done += 1
    return done, skip


def ribbon(ed, rings):
    """織帶：rings 為 [(左, 中, 右, 法線)]，底面省略（貼著椅墊看不到）；沿長度取織紋。"""
    thick, x0, y0 = 0.0026, ST.WEB_AT[0] + ST.WEB_PAD, ST.WEB_AT[1]
    run, seg = 0.0, []
    for i, ring in enumerate(rings):
        if i:
            run += (ring[1] - rings[i - 1][1]).length
        seg.append(run)
    span = (ST.WEB_H - 24) / ST.WEB_PPM
    lanes = (lambda r: (r[0], r[0] + r[3] * thick), lambda r: (r[0] + r[3] * thick, r[1] + r[3] * thick, r[2] + r[3] * thick),
             lambda r: (r[2] + r[3] * thick, r[2]))
    us = ((0, 2), (0, ST.WEB_W / 2, ST.WEB_W), (ST.WEB_W - 2, ST.WEB_W))
    for lane, u in zip(lanes, us):
        vr = [[ed.bm.verts.new(ed.inv @ p) for p in lane(r)] for r in rings]
        faces, start = [], 0.0
        for i in range(len(vr) - 1):
            if seg[i + 1] - start > span:
                start = seg[i]
            for k in range(len(u) - 1):
                f = ed.bm.faces.new([vr[i][k], vr[i][k + 1], vr[i + 1][k + 1], vr[i + 1][k]])
                for loop, (a, b) in zip(f.loops, ((i, k), (i, k + 1), (i + 1, k + 1), (i + 1, k))):
                    loop[ed.uv].uv = px_uv(x0 + u[b], y0 + 12 + (seg[a] - start) * ST.WEB_PPM)
                f.material_index, f.smooth = ed.mat, True
                faces.append(f)
                ed.added += 2
        ed.bm.normal_update()
        mid = rings[len(rings) // 2]
        want = mid[3] if len(u) == 3 else (mid[0] - mid[1]) * (1 if u[0] == 0 else -1)
        if faces[len(faces) // 2].normal.dot(want) < 0:
            for f in faces:
                f.normal_flip()


def drape(tree, pad, path, width=0.044, step=0.009):
    """繃緊的織帶路徑（算法與 v48 相同）：左、中、右三線各取椅墊高度，再拉直跨過縫線凹槽。"""
    pts = []
    for (a0, t0), (a1, t1) in zip(path[:-1], path[1:]):
        n = max(2, round(math.hypot((a1 - a0) * pad.hw, (t1 - t0) * pad.hl) / step))
        pts += [(a0 + (a1 - a0) * k / n, t0 + (t1 - t0) * k / n) for k in range(n)]
    pts.append(path[-1])
    for _ in range(12):
        pts = [pts[0]] + [tuple((pts[i - 1][c] + 2 * pts[i][c] + pts[i + 1][c]) / 4 for c in (0, 1)) for i in range(1, len(pts) - 1)] + [pts[-1]]
    lanes = [[], [], []]
    for i, (a, t) in enumerate(pts):
        (a0, t0), (a1, t1) = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        dx, dy = (a1 - a0) * pad.hw, (t1 - t0) * pad.hl
        ln = math.hypot(dx, dy)
        px, py = -dy / ln * width / 2, dx / ln * width / 2
        for lane, k in zip(lanes, (-1, 0, 1)):
            hs = []
            for d in (-0.25, 0.0, 0.25):
                q = pad.surface(a + px * (k + d) / pad.hw, t + py * (k + d) / pad.hl)
                q0 = pad.c + pad.u * (q - pad.c).dot(pad.u) + pad.v * (q - pad.c).dot(pad.v)
                hit = tree.ray_cast(q0 + pad.n * 0.3, -pad.n)[0]
                hs.append((hit - pad.c).dot(pad.n) if hit else -1.0)
                if d == 0.0:
                    flat_p = q0
            lane.append([flat_p, max(hs)])
    for lane in lanes:
        h = [q[1] for q in lane]
        low = [v for v in h if v > -0.5]
        h = [v if v > -0.5 else min(low) for v in h]
        for _ in range(40):
            for w in (2, 4):
                h = [max(h[i], (h[max(0, i - w)] + h[min(len(h) - 1, i + w)]) / 2) if w <= i < len(h) - w else h[i] for i in range(len(h))]
        for q, v in zip(lane, h):
            q[1] = v
    out = []
    for (l, hl), (m, hm), (r, hr) in zip(*lanes):
        hm = max(hm, (hl + hr) / 2)
        out.append((l + pad.n * (hl + 0.0010), m + pad.n * (hm + 0.0010), r + pad.n * (hr + 0.0010), pad.n))
    return out


def extend(rings, knots, half):
    """把織帶末端沿 knots［(中心, 寬度方向, 法線)］以平滑曲線接下去。"""
    l, m, r, n = rings[-1]
    prev = rings[-3][1]
    pts = [prev, m] + [k[0] for k in knots]
    pts.append(pts[-1] * 2 - pts[-2])
    ws = [(r - l).normalized()] + [k[1].normalized() for k in knots]
    ws = [w if w.dot(ws[0]) > 0 else -w for w in ws]
    ns = [n] + [k[2] for k in knots]
    for i in range(len(knots)):
        p0, p1, p2, p3 = pts[i:i + 4]
        count = max(2, round((p2 - p1).length / 0.006))
        for k in range(1, count + 1):
            t = k / count
            c = (p1 * 2 + (p2 - p0) * t + (p0 * 2 - p1 * 5 + p2 * 4 - p3) * t * t + (p1 * 3 - p0 - p2 * 3 + p3) * t ** 3) / 2
            w, nn = ws[i].lerp(ws[i + 1], t).normalized(), ns[i].lerp(ns[i + 1], t).normalized()
            nn = (nn - w * nn.dot(w)).normalized()
            rings.append((c - w * half, c, c + w * half, nn))
    return rings


def stitches(ed, tree, block, pad, lines):
    """車縫線：每 8 mm 一針、針長 5 mm，浮出皮面 0.5 mm；被織帶蓋住的不做。"""
    tx, ty, tn = ST.THREAD
    uv, count = px_uv(tx + tn / 2, ty + tn / 2), 0
    for (a0, t0), (a1, t1) in lines:
        length = math.hypot((a1 - a0) * pad.hw, (t1 - t0) * pad.hl)
        for k in range(int(length / 0.008)):
            ends = []
            for d in (0.0015, 0.0065):
                f = (k * 0.008 + d) / length
                q = pad.surface(a0 + (a1 - a0) * f, t0 + (t1 - t0) * f)
                hit, normal, _, dist = tree.ray_cast(q + pad.n * 0.06, -pad.n)
                top = block.ray_cast(q + pad.n * 0.30, -pad.n)[0]
                if hit is None or top is None or (top - hit).dot(pad.n) > 0.0008:
                    break
                ends.append((hit, normal if normal.dot(pad.n) > 0 else -normal))
            if len(ends) < 2:
                continue
            (p, n0), (q, n1) = ends
            side = (q - p).cross(n0 + n1).normalized() * 0.00065
            f = ed.bm.faces.new([ed.bm.verts.new(ed.inv @ v) for v in
                                 (p - side + n0 * 0.0005, q - side + n1 * 0.0005, q + side + n1 * 0.0005, p + side + n0 * 0.0005)])
            f.normal_update()
            if f.normal.dot(pad.n) < 0:
                f.normal_flip()
            f.material_index, f.smooth = ed.mat, False
            for loop in f.loops:
                loop[ed.uv].uv = uv
            ed.added += 2
            count += 1
    return count


fresh = {}
for side, s in (('L', -1), ('R', 1)):
    ob = OBJ[f'{PREFIX}Seat_{side}']
    cx = s * 0.52
    cushion = Pad((cx, 32.075, 4.935), X, Y, Z, 0.222, 0.255, 0.050, bolster=0.022, grooves=(-0.35, 0.1, 0.55))
    back = Pad(BACK_C + X * cx, X, UP, FRONT, 0.222, 0.355, 0.048, bolster=0.026, grooves=(-0.55, -0.2, 0.15, 0.5))
    head = Pad(BACK_C + X * cx + UP * 0.462 + FRONT * 0.006, X, UP, FRONT, 0.135, 0.080, 0.045, bolster=0.012, inset=0.62)
    # 2a. 移除 v48 的五條安全帶
    dark, layer = Vector(swatch_uv('black')), ob.data.uv_layers.active.data
    gone, old = [], 0
    for faces, lo, hi in islands(ob):
        if (layer[ob.data.polygons[faces[0]].loop_start].uv - dark).length < 0.01 and max(hi[i] - lo[i] for i in range(3)) > 0.17:
            gone += faces
            old += 1
    if old != 5:
        raise SystemExit(f'座椅 {side} 舊安全帶數不符：{old}（預期 5）')
    drop_faces(ob, gone)
    # 2b. 皮革
    done, skip = leather_uv(ob, s)
    # 2c. 織帶：先對只含軟墊的樹取高度
    soft = {k: Vector(swatch_uv(k)) for k in ('metal', 'black', 'knob', 'red', 'bezel')}
    layer = ob.data.uv_layers.active.data
    pads = [p for p in ob.data.polygons if not any((layer[p.loop_start].uv - v).length < 0.01 for v in soft.values())]
    verts = [ob.matrix_world @ v.co for v in ob.data.vertices]
    tree = BVHTree.FromPolygons(verts, [list(p.vertices) for p in pads])
    first = len(ob.data.polygons)
    ed = Editor(ob)
    belts = []
    for q in (-1, 1):
        belts.append(drape(tree, back, [(q * 0.30, 0.955), (q * 0.27, 0.2), (q * 0.22, -0.44)]))
        lap = drape(tree, cushion, [(q * 0.10, 0.02), (q * 0.55, -0.22), (q * 0.86, -0.49)])
        edge = Vector((cx + q * 0.2235, 31.930, 4.962))
        d = Vector((0, -0.45, -0.9)).normalized()
        belts.append(extend(lap, [(edge, X.cross(d), (X * q + Z * 0.7).normalized()), (edge + d * 0.022 + X * q * 0.0035, X.cross(d), X * q),
                                  (edge + d * 0.050 + X * q * 0.0035, X.cross(d), X * q)], 0.022))
    crotch = drape(tree, cushion, [(0.0, 0.06), (0.0, 0.90)], width=0.036)
    belts.append(extend(crotch, [(Vector((cx, 32.3335, 4.950)), X, (Y + Z * 0.5).normalized()), (Vector((cx, 32.3345, 4.925)), X, Y),
                                 (Vector((cx, 32.3180, 4.898)), X, (Y - Z).normalized())], 0.018))
    for rings in belts:
        ribbon(ed, rings)
    # 2d. 金屬舌片：扣具三個方向
    for rings in (belts[1], belts[3], belts[4]):
        hub = cushion.surface(0.0, 0.02)
        ring = min(rings, key=lambda r: abs((r[1] - hub).dot(X) ** 2 + (r[1] - hub).dot(Y) ** 2 - 0.050 ** 2))
        i = rings.index(ring)
        along = (rings[i + 2][1] - rings[i - 2][1]).normalized()
        across = (ring[2] - ring[0]).normalized()
        up = across.cross(along).normalized()
        up = up if up.z > 0 else -up
        o = ring[1] + up * 0.0030
        ed.loft(stack(o, across, along, up, [(0.0, rrect(0.0175, 0.021, 0.005)), (0.0022, rrect(0.0175, 0.021, 0.005)), (0.0030, rrect(0.0167, 0.0202, 0.005))]),
                'metal', smooth=False, caps=(False, True))
        ed.loft(stack(o + along * 0.011 + up * 0.0031, across, along, up, [(0.0, rrect(0.0125, 0.0028, 0.001)), (0.0004, rrect(0.0125, 0.0028, 0.001))]),
                'black', smooth=False, caps=(False, True))
    # 2e. 車縫線
    ed.bm.normal_update()
    ed.bm.verts.index_update()
    block = BVHTree.FromPolygons([ob.matrix_world @ v.co for v in ed.bm.verts], [[v.index for v in f.verts] for f in ed.bm.faces])
    count = 0
    for pad in (cushion, back, head):
        off = 0.010 / pad.hl
        lines = [((-(pad.inset - 0.05), g + k * off), (pad.inset - 0.05, g + k * off)) for g in pad.grooves for k in (-1, 1)]
        lines += [((q * (pad.inset + 0.010 / pad.hw), -0.90), (q * (pad.inset + 0.010 / pad.hw), 0.90)) for q in (-1, 1)]
        count += stitches(ed, tree, block, pad, lines)
    ed.finish()
    fresh[f'Seat_{side}'] = set(range(first, len(ob.data.polygons)))
    print(f'[v50] Seat_{side}：皮革 {done} 面（略過 {skip}）、車縫線 {count} 針，合計 {tris(ob)} 三角面')
bpy.context.view_layer.update()

# ---------------------------------------------------------------------------
# 3. 環境遮蔽頂點色（算法與 v25 相同）
# ---------------------------------------------------------------------------
MOVING = ('Lever', 'ParkBrake', 'Sidestick', 'RudderPedal_', 'Tiller')
NEAR, RAYS = 0.60, 96
tree = tree_of([n for n in NAMES if n not in ('Annunciators', 'FCU_Display', 'AuxDisplays', 'Windshield', 'RudderPedals')
                and not any(k in n for k in MOVING)])
GOLD = math.pi * (3 - math.sqrt(5))
DIRS = []
for k in range(RAYS):
    r = math.sqrt((k + .5) / RAYS)
    DIRS.append((r * math.cos(k * GOLD), r * math.sin(k * GOLD), math.sqrt(1 - r * r)))


def shade(p, n):
    t = n.cross(X if abs(n.x) < 0.7 else Y).normalized()
    b = n.cross(t)
    occ = sky = 0.0
    for x, y, z in DIRS:
        d = tree.ray_cast(p + n * 0.004, t * x + b * y + n * z)[3]
        if d is None:
            sky += 1
        elif d < NEAR:
            occ += 1 - d / NEAR
    q = min(1.0, sky / RAYS / 0.22)
    q = q * q * (3 - 2 * q)
    return max(0.34, min(1.0, (0.30 + 0.70 * (1 - occ / RAYS)) * (0.70 + 0.30 * q) * 1.06))


for name, new in fresh.items():
    ob = OBJ[PREFIX + name]
    me, rot = ob.data, ob.matrix_world.to_3x3()
    ca = me.color_attributes['AO']
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = list(me.color_attributes).index(ca)
    normals, cache = me.corner_normals, {}
    for li in (i for poly in me.polygons if poly.index in new for i in poly.loop_indices):
        lp = me.loops[li]
        p = ob.matrix_world @ me.vertices[lp.vertex_index].co
        nn = (rot @ normals[li].vector).normalized()
        k = tuple(round(c, 3) for c in (*p, *nn))
        if k not in cache:
            cache[k] = shade(p, nn)
        ca.data[li].color = (cache[k],) * 3 + (1.0,)
    q = sorted(cache.values())
    print(f'[v50] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')
print(f'[v50] 座艙合計 {START} → {sum(tris(OBJ[PREFIX + n]) for n in NAMES)} 三角面')

# ---------------------------------------------------------------------------
# 4. 貼圖
# ---------------------------------------------------------------------------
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


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v49_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = ST.build(TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v49_BaseColor': (base, False), 'T_SLX_Cockpit_v49_ORM': (orm, True), 'T_SLX_Cockpit_v49_Emissive': (emis, False)})

# ── 5. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v50] 完成', DST_BLEND, DST_GLB)
