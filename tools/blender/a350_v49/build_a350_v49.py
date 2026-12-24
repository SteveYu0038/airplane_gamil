# A350-1000 v49（精細化 F55）：座艙內壁飾板。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v49.py -- <參數>）：
#   python -I build_a350_v49.py <v48 .blend> <輸出 v49 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾要有 v48 的 T_SLX_Cockpit_v48_*。
#
# 以 v48 為底，只動 SLX_A350_Cockpit_Shell，外觀不動：
#   1. 分割縫原本是單片細條，有幾條在牆面中間就斷掉；改為兩側凸緣、中間凹縫的接縫，並接到窗框或另一條縫。
#   2. 內壁原本是單色；窗下飾條以下改為深灰平織布紋，以上為淺灰皮革紋（lining_v49.py）。
#   3. 兩側後段牆面加文件袋。
# 內壁座標沿用 v02／v16 的機身參數式 (y, t)，建置時先核對公式與現有網格一致。
# 分割位置、材質與文件袋為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import random
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
for folder in ('a350_v02', 'a350_v05'):
    sys.path.insert(0, os.path.join(TOOLS, folder))
sys.path.insert(0, HERE)
import a350_shape as S  # noqa: E402
import cockpit_textures_v05 as CT  # noqa: E402
import lining_v49 as LN  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)       # v11 圖集已含此色塊（第 13 格）
SHELL_INSET = 0.05                                     # 與 v03 相同
TUCK = 0.030                                           # 接縫離窗邊的距離：收進 3.6 cm 寬的窗框下

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
PERI = fus.perimeter(32.0)                             # t → 公尺的換算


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


def circle(r, n):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rect(hx, hy):
    return [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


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


def surf_normal(y, t):
    """機身外表面法線（朝外），同 v03、v16。"""
    e = 1e-3
    p = Vector(fus.point(y, t))
    a = Vector(fus.point(y + e, t)) - Vector(fus.point(y - e, t))
    b = Vector(fus.point(y, t + e)) - Vector(fus.point(y, t - e))
    n = a.cross(b).normalized()
    return -n if n.dot(Vector((p.x, 0, p.z - 5.0))) < 0 else n


def wall(y, t, h=0.0):
    """左側內壁上的點；h 為往座艙內的高度。"""
    return Vector(fus.point(y, t)) - surf_normal(y, t) * (SHELL_INSET + h)


def param(p):
    """內壁上的點 → t（0.2～0.5，左右共用）；以截面角度二分搜尋。"""
    q = Vector((-abs(p.x), p.y, p.z))
    mid = (wall(p.y, 0.25).z + wall(p.y, 0.5).z) / 2 - 0.6
    ang = lambda v: math.atan2(v.z - mid, -v.x)  # noqa: E731
    want, lo, hi = ang(q), 0.12, 0.5
    for _ in range(22):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if ang(wall(p.y, m)) < want else (lo, m)
    return (lo + hi) / 2


shell = OBJ[PREFIX + 'Shell']
layer = shell.data.uv_layers.active.data
TRIM, DARK = Vector(swatch_uv('trim')), Vector(swatch_uv('trim_dark'))
is_swatch = lambda i, s: (layer[shell.data.polygons[i].loop_start].uv - s).length < 0.02  # noqa: E731
parts = sorted(islands(shell), key=lambda r: -len(r[0]))
main = [i for i in range(len(shell.data.polygons)) if shell.data.polygons[i].use_smooth and is_swatch(i, TRIM)]
surface = BVHTree.FromPolygons([v.co for v in shell.data.vertices], [list(shell.data.polygons[i].vertices) for i in main])
worst = max(surface.find_nearest(wall(y, t))[3] for y, t in ((30.3, 0.36), (31.32, 0.30), (31.32, 0.40), (31.8, 0.45), (32.3, 0.37)))
if worst > 0.002:
    raise SystemExit(f'內壁公式與現有網格不一致：{worst * 1000:.1f} mm')

# ---------------------------------------------------------------------------
# 1. 移除舊分割縫；窗下分界線切面，並換成兩種內襯紋理
# ---------------------------------------------------------------------------
old = []
for faces, lo, hi in parts:
    if max(hi[i] - lo[i] for i in range(3)) < 3.4 and all(is_swatch(i, DARK) and not shell.data.polygons[i].use_smooth for i in faces):
        hs = [surface.find_nearest(shell.data.vertices[v].co)[3] for i in faces for v in shell.data.polygons[i].vertices]
        if max(hs) < 0.0045 and min(hs) > 0.0015:                             # 舊細條一律離內壁 3 mm
            old += faces
print(f'[v49] 移除舊分割縫 {sum(len(shell.data.polygons[i].vertices) - 2 for i in old)} 三角面')
if not 400 < len(old) < 1600:
    raise SystemExit(f'舊分割縫面數不符：{len(old)}')
SILL = [(29.9, 0.2766), (31.32, 0.290), (32.36, 0.302), (33.0, 0.318), (34.2, 0.348)]


def on(line, y):
    for (y0, t0), (y1, t1) in zip(line[:-1], line[1:]):
        if y <= y1:
            break
    return t0 + (t1 - t0) * (y - y0) / (y1 - y0)


main_set, old = set(main), set(old)
bm = bmesh.new()
bm.from_mesh(shell.data)
bm.faces.ensure_lookup_table()
uvl = bm.loops.layers.uv.active
lining = {bm.faces[i] for i in main_set}
bmesh.ops.delete(bm, geom=[bm.faces[i] for i in old], context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
level = {v: (param(v.co) - on(SILL, v.co.y)) * PERI for f in lining for v in f.verts}
for v, d in level.items():                                                  # 太靠近分界線的點直接視為在線上
    if abs(d) < 0.004:
        level[v] = 0.0
split = []
for e in {e for f in lining for e in f.edges}:
    a, b = (level[v] for v in e.verts)
    if a * b < 0:
        split.append((e, e.verts[0], abs(a) / (abs(a) + abs(b))))
for e, v, k in split:
    level[bmesh.utils.edge_split(e, v, k)[1]] = 0.0
for f in list(lining):
    zero = [v for v in f.verts if level[v] == 0.0]
    if len(zero) == 2 and any(level[v] > 0 for v in f.verts) and any(level[v] < 0 for v in f.verts):
        lining.add(bmesh.utils.face_split(f, *zero)[0])
loose = [f for f in lining if len(f.verts) > 3]
res = bmesh.ops.triangulate(bm, faces=loose)
lining = {f for f in lining if f.is_valid} | set(res['faces'])
groups = {}
for f in lining:
    c = f.calc_center_median()
    name = 'upper' if sum(level[v] for v in f.verts) > 0 else 'lower'
    side = 1 if c.x > 0 else -1
    groups.setdefault((name, side, math.floor(c.y / 0.12), math.floor(param(c) * PERI / 0.12)), []).append(f)
rnd = random.Random(49)
room = (LN.BLOCK - 2 * LN.PAD) / LN.PPM
arc = {v: param(v.co) * PERI for f in lining for v in f.verts}
for (name, side, _, _), faces in groups.items():
    ys, ss = [v.co.y for f in faces for v in f.verts], [arc[v] for f in faces for v in f.verts]
    dy, ds = max(ys) - min(ys), max(ss) - min(ss)
    if max(dy, ds) > room:
        raise SystemExit(f'內襯分塊超出紋理範圍：{dy:.3f} × {ds:.3f}')
    oy, os_ = rnd.uniform(0, room - dy) - min(ys), rnd.uniform(0, room - ds) - min(ss)
    for f in faces:
        for loop in f.loops:
            px = LN.AT[name][0] + LN.PAD + (loop.vert.co.y + oy) * LN.PPM
            py = LN.AT[name][1] + LN.PAD + (arc[loop.vert] + os_) * LN.PPM
            loop[uvl].uv = (px / LN.SIZE, 1 - py / LN.SIZE)
print(f'[v49] 內襯：{len(lining)} 三角面，{len(groups)} 塊，下段 {sum(f.calc_area() for k, q in groups.items() if k[0] == "lower" for f in q):.2f} 平方公尺')
bm.normal_update()
bm.to_mesh(shell.data)
bm.free()
shell.data.update()

# ---------------------------------------------------------------------------
# 2. 接縫與窗下飾條
# ---------------------------------------------------------------------------
panes = {k: [Vector((y, t * PERI)) for y, t in p] for k, p in S.make_cockpit_panes(fus).items()}


def blocked(p):
    """在窗開口內，或離窗邊不到 TUCK（已收進窗框下）。"""
    for poly in panes.values():
        inside = False
        for a, b in zip(poly, poly[1:] + poly[:1]):
            ab = b - a
            k = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
            if (p - a - ab * k).length < TUCK:
                return True
            if (a.y > p.y) != (b.y > p.y) and p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x:
                inside = not inside
        if inside:
            return True
    return False


UPPER = [(30.06, 0.363), (31.32, 0.394), (32.12, 0.425), (32.30, 0.446)]       # 窗上，前端收進前窗框
CEIL = 0.452
SEAMS = {
    '窗上': UPPER,
    '天花板': [(30.06, CEIL), (32.34, CEIL)],
    '側窗之間': [(31.32, 0.236), (31.32, CEIL)],
    '前柱': [(32.36, 0.262), (32.34, 0.332), (32.18, 0.392), (32.12, 0.425)],
    '後段上': [(30.70, on(UPPER, 30.70)), (30.70, CEIL)],
    '前段上': [(31.90, on(UPPER, 31.90)), (31.90, CEIL)],
    '天花板橫縫': [(30.42, CEIL), (30.42, 0.5)],
}
#  截面：(離中心線距離, 高度, 這一段到下一點的色塊)
JOINT = [(-0.0070, -0.0020, 'trim'), (-0.0055, 0.0026, 'trim'), (-0.0021, 0.0026, 'black'), (-0.0017, 0.0009, 'black'),
         (0.0017, 0.0009, 'black'), (0.0021, 0.0026, 'trim'), (0.0055, 0.0026, 'trim'), (0.0070, -0.0020, None)]
RAIL = [(-0.0130, -0.0020, 'trim_dark'), (-0.0120, 0.0060, 'trim_dark'), (-0.0060, 0.0095, 'trim_dark'), (0.0060, 0.0095, 'trim_dark'),
        (0.0120, 0.0060, 'trim_dark'), (0.0130, -0.0020, None)]
first = len(shell.data.polygons)
ed = Editor(shell)


def sweep(path, prof, step):
    """沿 (y, t) 折線掃掠開口截面，左右各一；遇到窗開口就斷開並收進窗框。"""
    pts = []
    for (y0, t0), (y1, t1) in zip(path[:-1], path[1:]):
        a, b = Vector((y0, t0 * PERI)), Vector((y1, t1 * PERI))
        n = max(1, math.ceil((b - a).length / step))
        fine = 6
        pts += [(a.lerp(b, k / (n * fine)), k % fine == 0) for k in range(n * fine)]
    pts.append((Vector((path[-1][0], path[-1][1] * PERI)), True))
    runs, run = [], []
    for i, (p, key) in enumerate(pts):
        if blocked(p):
            if run:
                runs.append(run)
            run = []
            continue
        edge = not run or i + 1 == len(pts) or blocked(pts[i + 1][0])
        if key or edge:
            run.append(p)
    if run:
        runs.append(run)
    count = 0
    for run in (r for r in runs if len(r) > 1):
        for s in (-1, 1):
            rings, turn = [], facing.setdefault(len(facing), [])
            for i, p in enumerate(run):
                d = (run[min(i + 1, len(run) - 1)] - run[max(i - 1, 0)]).normalized()
                side = Vector((-d.y, d.x))
                ring = []
                for off, h, _ in prof:
                    q = p + side * off
                    w = wall(q.x, min(q.y / PERI, 0.5), h)
                    ring.append(ed.bm.verts.new(ed.inv @ Vector((abs(w.x) * s, w.y, w.z))))
                rings.append(ring)
            for p, a, b in zip(run, rings[:-1], rings[1:]):
                low = p.y / PERI < on(SILL, p.x) - 0.001                          # 飾條以下的接縫凸緣用深色
                for k, (_, _, swatch) in enumerate(prof[:-1]):
                    swatch = 'trim_dark' if low and swatch == 'trim' else swatch
                    f = ed.bm.faces.new([a[k], a[k + 1], b[k + 1], b[k]])
                    f.normal_update()
                    c = f.calc_center_median()
                    level_face = abs(prof[k][1] - prof[k + 1][1]) < 1e-6       # 平行內壁的面才用來判斷面向
                    flip = f.normal.dot(Vector((-c.x, 0, 5.4 - c.z))) < 0 if level_face else None
                    f.smooth = False
                    f.material_index = ed.mat
                    for loop in f.loops:
                        loop[ed.uv].uv = swatch_uv(swatch)
                    turn.append((f, flip))
                    count += 2
    ed.added += count
    return count


facing = {}
for name, path in SEAMS.items():
    print(f'[v49] 接縫 {name}：{sweep(path, JOINT, 0.13)} 三角面')
print(f'[v49] 窗下飾條：{sweep([(30.06, on(SILL, 30.06))] + SILL[1:4] + [(33.25, on(SILL, 33.25))], RAIL, 0.13)} 三角面')
for faces in facing.values():                                              # 整條的繞行方向一致，用平行內壁的面決定要不要翻面
    votes = [flip for _, flip in faces if flip is not None]
    if any(votes) and not all(votes):
        raise SystemExit('接縫面向不一致')
    if votes[0]:
        for f, _ in faces:
            f.normal_flip()

# ---------------------------------------------------------------------------
# 3. 文件袋：貼著後段側牆，內插兩份文件
# ---------------------------------------------------------------------------
PY, PS, HY, HS = 30.80, 0.2475 * PERI, 0.200, 0.125
for s in (-1, 1):
    pos = lambda y, q, h: (lambda w: Vector((abs(w.x) * s, w.y, w.z)))(wall(y, q / PERI, h))  # noqa: E731
    rings = []
    for k in range(9):
        q = PS - HS + 2 * HS * k / 8
        depth = 0.006 + 0.034 * (k / 8) ** 0.8
        w = HY * (1 - 0.06 * (1 - k / 8) ** 3)
        front = [pos(PY + w * math.sin(a), q, 0.003 + depth * max(0.0, math.cos(a)) ** 0.35) for a in (math.radians(-90 + 180 * j / 14) for j in range(15))]
        rings.append([pos(PY - w, q, -0.003)] + front + [pos(PY + w, q, -0.003)])
    ed.loft(rings, 'seat', caps=(True, False))
    rim = [pos(PY + HY * 1.006 * math.sin(a), PS + HS - 0.004, 0.0045 + 0.041 * max(0.0, math.cos(a)) ** 0.35) for a in (math.radians(-90 + 180 * j / 14) for j in range(15))]
    tube = []
    for i, p in enumerate(rim):                                            # 袋口包邊
        d = (rim[min(i + 1, 14)] - rim[max(i - 1, 0)]).normalized()
        e = d.cross(Z).normalized()
        g = e.cross(d)
        tube.append([p + (e * math.cos(a) + g * math.sin(a)) * 0.0055 for a in (2 * math.pi * j / 8 for j in range(8))])
    ed.loft(tube, 'black')
    inner = [pos(PY + HY * 0.985 * math.sin(a), PS + HS - 0.020, 0.0035 + 0.036 * max(0.0, math.cos(a)) ** 0.35) for a in (math.radians(-90 + 180 * j / 14) for j in range(15))]
    ed.loft([inner, [p - Z * 0.0005 for p in inner]], 'black', smooth=False, caps=(True, False))
    for off, hw, top, h, swatch in ((-0.03, 0.125, 0.075, 0.010, 'trim'), (0.035, 0.110, 0.050, 0.020, 'leather')):   # 文件
        o, up = pos(PY + off, PS + HS - 0.03, h), (pos(PY + off, PS + HS + 0.10, h) - pos(PY + off, PS + HS - 0.03, h)).normalized()
        n = Y.cross(up).normalized()
        ed.loft(stack(o + up * ((top + 0.03) / 2), Y, up, n, [(0.0, rrect(hw, (top + 0.03) / 2, 0.004)), (0.006, rrect(hw, (top + 0.03) / 2, 0.004))]), swatch, smooth=False)
ed.finish()
fresh = {'Shell': set(range(first, len(shell.data.polygons)))}

# ---------------------------------------------------------------------------
# 4. 環境遮蔽頂點色（算法與 v25 相同）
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
    print(f'[v49] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')
print(f'[v49] Shell {tris(shell)}；座艙合計 {START} → {sum(tris(OBJ[PREFIX + n]) for n in NAMES)} 三角面')

# ---------------------------------------------------------------------------
# 5. 貼圖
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


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v48_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = LN.build(TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v48_BaseColor': (base, False), 'T_SLX_Cockpit_v48_ORM': (orm, True), 'T_SLX_Cockpit_v48_Emissive': (emis, False)})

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
print('[v49] 完成', DST_BLEND, DST_GLB)
