# A350-1000 v48（精細化 F54）：座艙後段修正與精簡。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v48.py -- <參數>）：
#   python -I build_a350_v48.py <v47 .blend> <輸出 v48 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾要有 v47 的 T_SLX_Cockpit_v47_*。
#
# 以 v47 為底，只動座艙，外觀不動：
#   1. 後艙壁底緣停在 z 4.52，與地板（z 4.45）之間有 7 cm 縫隙，回頭看會透出外景；補踢腳板並加邊條。
#   2. 安全帶原本只有 14 段，遇到椅墊縫線會陷入、邊緣呈鋸齒；改為繃緊跨過縫線的織帶。
#   3. 側台分割條原本是固定高度，被略微拱起的側台表面蓋掉一半；改為貼著表面，並加固定螺絲。
#   4. 側桿底座改為圓角飾板、螺絲與波紋護套。
#   5. 後艙壁加檢修蓋板、掛鉤與手電筒；地板改用地毯紋理（carpet_v48.py，畫在座艙圖集空白處）。
#   6. 刪除艙內、機外都看不到的面（以射線判定），面數淨減少。
# 物件位置與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）。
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
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v05'))
import carpet_v48 as CP  # noqa: E402
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)       # v11 圖集已含此色塊（第 13 格）
FLOOR = 4.45
BULK = 30.055                                          # 後艙壁表面 y
DOOR = 0.458                                           # 駕駛艙門框外緣 |x|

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


def circle(r, n):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rect(hx, hy):
    return [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]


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


MOVING = ('Lever', 'ParkBrake', 'Sidestick', 'RudderPedal_', 'Tiller')
rnd = random.Random(7)

# ---------------------------------------------------------------------------
# 1. 後艙壁：踢腳板、邊條、檢修蓋板、掛鉤、手電筒；地板地毯
# ---------------------------------------------------------------------------
fw = OBJ[PREFIX + 'Floor_Walls']
shell = tree_of(['Shell'])
fresh = {}


def plate(ed, x, z, hx, hz, d, swatch, r=0.006, base=0.0, bevel=0.002):
    """貼在後艙壁上的圓角板；法線朝機頭。"""
    o = Vector((x, BULK, z))
    ed.loft(stack(o, -X, Z, Y, [(base - 0.004, rrect(hx, hz, r)), (base + d - bevel, rrect(hx, hz, r)),
                                (base + d, rrect(hx - bevel, hz - bevel, max(r - bevel, 0.0005)))]),
            swatch, smooth=False, caps=(False, True))


# 地板：平面部分重切成 12 cm 方格（對齊世界座標），UV 對到地毯圖樣；看不到的格子最後一步刪除
layer = fw.data.uv_layers.active.data
floor_uv = Vector(swatch_uv('floor'))
flat = [p for p in fw.data.polygons if all(abs((fw.matrix_world @ fw.data.vertices[i].co).z - FLOOR) < 2e-4 for i in p.vertices)
        and (layer[p.loop_start].uv - floor_uv).length < 0.03]
seen_floor = BVHTree.FromPolygons([fw.matrix_world @ v.co for v in fw.data.vertices], [list(p.vertices) for p in flat])
CELL = 0.12


def edge_x(y):
    """地板在 y 處的半寬（取原地板可見範圍的外緣；左右對稱）。"""
    k = 2.76
    while k > 0.5 and seen_floor.ray_cast(Vector((k, y, 5)), -Z)[0] is None and seen_floor.ray_cast(Vector((-k, y, 5)), -Z)[0] is None:
        k -= 0.002
    return k


y0 = min((fw.matrix_world @ fw.data.vertices[i].co).y for p in flat for i in p.vertices)
y1 = max((fw.matrix_world @ fw.data.vertices[i].co).y for p in flat for i in p.vertices)
rows = [y0] + [k * CELL for k in range(math.ceil((y0 + 0.01) / CELL), math.floor((y1 - 0.01) / CELL) + 1)] + [y1]
wide = [edge_x(min(max(y, y0 + 0.003), y1 - 0.003)) for y in rows]
drop_faces(fw, [p.index for p in flat])
bm = bmesh.new()
bm.from_mesh(fw.data)
uvl = bm.loops.layers.uv.active
inv = fw.matrix_world.inverted()
grid = {}
mi = list(fw.data.materials).index(MAT['M_SLX_Cockpit_v05'])
for (ya, wa), (yb, wb) in zip(zip(rows, wide), zip(rows[1:], wide[1:])):
    n = math.floor((min(wa, wb) - 0.01) / CELL)                                # 最後一條完整格線
    ka = [-wa] + [k * CELL for k in range(-n, n + 1)] + [wa]
    kb = [-wb] + [k * CELL for k in range(-n, n + 1)] + [wb]
    for i in range(len(ka) - 1):
        q = [(ka[i], ya), (ka[i + 1], ya), (kb[i + 1], yb), (kb[i], yb)]
        cx0, cx1 = max(q[0][0], q[3][0]), min(q[1][0], q[2][0])
        if not any(seen_floor.ray_cast(Vector((cx0 + (cx1 - cx0) * (u + .5) / 6, ya + (yb - ya) * (v + .5) / 6, 5)), -Z)[0]
                   for u in range(6) for v in range(6)):
            continue
        vs = []
        for x, y in q:
            key = (round(x, 5), round(y, 5))
            if key not in grid:
                grid[key] = bm.verts.new(inv @ Vector((x, y, FLOOR)))
            vs.append(grid[key])
        f = bm.faces.new(vs)
        f.material_index = mi
        f.smooth = False
        inner = (n * CELL + 0.001) if q[1][0] > n * CELL + 0.001 else None      # 最外側的格子以靠內的角決定方格
        mx = inner if inner else (-(n * CELL) - 0.001 if q[0][0] < -(n * CELL) - 0.001 else (cx0 + cx1) / 2)
        cx, cy = math.floor(mx / CP.TILE_M) * CP.TILE_M, math.floor((ya + yb) / 2 / CP.TILE_M) * CP.TILE_M
        for loop, (x, y) in zip(f.loops, q):
            loop[uvl].uv = CP.uv(x, y, cx, cy)
bm.normal_update()
bm.to_mesh(fw.data)
bm.free()
fw.data.update()
carpet = [p for p in fw.data.polygons if (fw.data.uv_layers.active.data[p.loop_start].uv - Vector(CP.uv(0.12, 0.12, 0, 0))).length < 0.12
          and all(abs((fw.matrix_world @ fw.data.vertices[i].co).z - FLOOR) < 2e-4 for i in p.vertices)]
if not carpet or min(p.normal.z for p in carpet) < 0.99:
    raise SystemExit('地毯面不符')
print(f'[v48] 地毯：{len(carpet)} 格，{sum(p.area for p in carpet):.2f} 平方公尺，半寬 {min(wide):.2f}～{max(wide):.2f}，y {y0:.2f}～{y1:.2f}')
carpet = {p.index for p in carpet}

first = len(fw.data.polygons)
ed = Editor(fw)


def half_width(z, y=BULK + 0.02):
    hit = shell.ray_cast(Vector((0.0, y, z)), X)
    return hit[0].x


# 踢腳板：底緣埋進地板，外端埋進側壁內殼 1 cm（離蒙皮仍有約 4 cm）
hw = min(half_width(4.52), half_width(4.56)) + 0.010
for s in (-1, 1):
    x0, x1 = DOOR, hw
    plate(ed, s * (x0 + x1) / 2, 4.500, (x1 - x0) / 2, 0.062, 0.014, 'trim_dark', r=0.003, bevel=0.004)
plate(ed, 0.0, 4.470, DOOR + 0.004, 0.030, 0.012, 'metal', r=0.003, bevel=0.003)          # 門檻板
# 邊條：沿後艙壁與內殼的交線，從兩側踢腳板上緣繞過頂部
path = []
for k in range(97):
    a = math.radians(-31 + 242 * k / 96)
    d = Vector((math.cos(a), 0, math.sin(a)))
    c = Vector((0, BULK + 0.004, 5.55))
    hit = shell.ray_cast(c, d)[0]
    path.append((hit - d * 0.002, d))
ring = []
for i, (p, d) in enumerate(path):
    ring.append([p + d * 0.004 - Y * 0.006, p - d * 0.016 - Y * 0.006, p - d * 0.016 + Y * 0.004, p - d * 0.009 + Y * 0.013,
                 p + d * 0.004 + Y * 0.014])
ed.loft(ring, 'trim_dark')
# 檢修蓋板：滅火器外側，圓角框、面板、四顆固定釦與拉環
PX, PZ = 1.86, 5.33
plate(ed, PX, PZ, 0.300, 0.430, 0.006, 'trim_dark', r=0.030)
plate(ed, PX, PZ, 0.288, 0.418, 0.011, 'trim', r=0.024, bevel=0.003)
for i in (-1, 1):
    for j in (-1, 1):
        o = Vector((PX + i * 0.262, BULK + 0.011, PZ + j * 0.392))
        ed.loft(stack(o, -X, Z, Y, [(-0.001, circle(0.0085, 14)), (0.0015, circle(0.0085, 14)), (0.0025, circle(0.0070, 14))]), 'metal', caps=(False, True))
        ed.loft(stack(o + Y * 0.0022, -X, Z, Y, [(0.0, rect(0.0050, 0.0008)), (0.0006, rect(0.0050, 0.0008))]), 'black', smooth=False, caps=(False, True))
plate(ed, PX - 0.215, PZ, 0.016, 0.045, 0.0135, 'metal', r=0.005)
plate(ed, PX - 0.215, PZ, 0.011, 0.038, 0.0140, 'black', r=0.004, bevel=0.0005)
# 掛鉤兩支
for x in (1.52, 2.20):
    plate(ed, x, 5.98, 0.014, 0.030, 0.005, 'metal', r=0.005)
    arm = [Vector((x, BULK + q, z)) for q, z in ((0.003, 5.972), (0.026, 5.966), (0.040, 5.972), (0.046, 5.988))]
    rings = []
    for i, p in enumerate(arm):
        t = (arm[min(i + 1, 3)] - arm[max(i - 1, 0)]).normalized()
        n = t.cross(X)
        rings.append([p + X * (0.0045 * math.cos(q)) + n * (0.0045 * math.sin(q)) for q in (2 * math.pi * k / 10 for k in range(10))])
    ed.loft(rings, 'metal')
# 緊急手電筒：座夾、筒身、燈頭
TX_, TZ = 1.36, 5.62
plate(ed, TX_, TZ, 0.026, 0.085, 0.010, 'bezel', r=0.006)
o = Vector((TX_, BULK + 0.034, TZ - 0.105))
ed.loft(stack(o, X, Y, Z, [(0.0, circle(0.0165, 20)), (0.003, circle(0.0185, 20)), (0.130, circle(0.0185, 20)), (0.150, circle(0.0255, 20)),
                           (0.190, circle(0.0265, 20)), (0.193, circle(0.0245, 20))]), 'knob')
for z in (0.045, 0.110):
    ed.loft(stack(o + Z * z, X, Y, Z, [(0.0, circle(0.0195, 20)), (0.0005, circle(0.0205, 20)), (0.0125, circle(0.0205, 20)), (0.013, circle(0.0195, 20))]), 'metal')
ed.finish()
fresh['Floor_Walls'] = set(range(first, len(fw.data.polygons))) | carpet

# ---------------------------------------------------------------------------
# 2. 側台：分割條、螺絲、側桿底座
# ---------------------------------------------------------------------------
con = OBJ[PREFIX + 'SideConsoles']
gone, seams, base = [], 0, 0
for faces, lo, hi in islands(con):
    mid = abs(lo[0] + hi[0]) / 2
    if hi[2] < 4.9512 and hi[1] - lo[1] < 0.0045 and hi[0] - lo[0] > 1.0:       # 舊分割條
        gone += faces
        seams += 1
    elif abs(mid - 1.0) < 0.002 and abs((lo[1] + hi[1]) / 2 - 32.30) < 0.002 and hi[0] - lo[0] < 0.18 and lo[2] > 4.949 and hi[2] < 4.9635:
        gone += faces                                                           # 側桿方形底板與底環
        base += 1
if seams != 6 or base < 4:
    raise SystemExit(f'側台舊零件數不符：分割條 {seams}、側桿底座 {base}')
drop_faces(con, gone)
# 分割條沿線取樣用的表面：只取側台本體（最大的兩塊），不含放在上面的物件
main = sorted(islands(con), key=lambda r: -len(r[0]))[:2]
top_faces = [i for r in main for i in r[0]]
surface = BVHTree.FromPolygons([con.matrix_world @ v.co for v in con.data.vertices], [list(con.data.polygons[i].vertices) for i in top_faces])


def top_z(x, y):
    hit = surface.ray_cast(Vector((x, y, 5.5)), -Z)
    return hit[0].z if hit[0] else None


first = len(con.data.polygons)
ed = Editor(con)
strips, boot = 0, set()
for s in (-1, 1):
    for y in (31.665, 32.035, 32.52):
        run = []
        for k in range(29):
            x = 0.925 + 0.045 * k
            zs = [top_z(s * x, y + d) for d in (-0.0015, 0.0015)]
            if None in zs or max(zs) > 4.972:
                break
            run.append(Vector((s * x, y, max(zs))))
        if len(run) < 12:
            raise SystemExit(f'側台分割條取樣不足：{s} {y} {len(run)}')
        ed.loft([[p + Y * 0.0015 - Z * 0.001, p + Y * 0.0015 + Z * 0.0005, p - Y * 0.0015 + Z * 0.0005, p - Y * 0.0015 - Z * 0.001] for p in run],
                'black', smooth=False)
        strips += 1
        for k in (1, 11, 21):                                                   # 固定螺絲
            if k >= len(run) or (y == 32.035 and k == 11):
                continue
            q = run[k] - Y * 0.016
            zq = top_z(q.x, q.y)
            o = Vector((q.x, q.y, zq))
            ed.loft(stack(o, X, Y, Z, [(-0.001, circle(0.0052, 12)), (0.0009, circle(0.0052, 12)), (0.0015, circle(0.0042, 12))]), 'metal', caps=(False, True))
            ed.loft(stack(o + Z * 0.0013, X, Y, Z, [(0.0, rect(0.0030, 0.0006)), (0.0005, rect(0.0030, 0.0006))]), 'black', smooth=False, caps=(False, True))
    # 側桿底座：圓角飾板、螺絲、三層波紋護套（內徑比桿身大，側桿擺動時不相碰）
    o = Vector((s * 1.0, 32.30, max(top_z(s * 1.0 + i * 0.07, 32.30 + j * 0.07) for i in (-1, 0, 1) for j in (-1, 0, 1))))
    ed.loft(stack(o, X, Y, Z, [(-0.004, rrect(0.082, 0.092, 0.022, 6)), (0.0028, rrect(0.082, 0.092, 0.022, 6)), (0.0045, rrect(0.0800, 0.0900, 0.0205, 6))]),
            'bezel', smooth=False, caps=(False, True))
    for i in (-1, 1):
        for j in (-1, 1):
            q = o + X * (i * 0.066) + Y * (j * 0.076) + Z * 0.0045
            ed.loft(stack(q, X, Y, Z, [(-0.001, circle(0.0045, 12)), (0.0008, circle(0.0045, 12)), (0.0013, circle(0.0036, 12))]), 'metal', caps=(False, True))
    prof = [(0.0045, 0.0625), (0.0085, 0.0625), (0.0100, 0.0605), (0.0090, 0.0580), (0.0125, 0.0575), (0.0150, 0.0550), (0.0140, 0.0525),
            (0.0175, 0.0520), (0.0200, 0.0495), (0.0185, 0.0470), (0.0100, 0.0450)]
    n0 = len(ed.bm.faces)
    ed.loft(stack(o, X, Y, Z, [(z, circle(r, 32)) for z, r in prof]), 'knob', caps=(False, False))
    boot |= set(range(n0, len(ed.bm.faces)))
ed.finish()
fresh['SideConsoles'] = set(range(first, len(con.data.polygons)))

# ---------------------------------------------------------------------------
# 3. 安全帶
# ---------------------------------------------------------------------------
TILT = math.radians(12)
UP = Vector((0, -math.sin(TILT), math.cos(TILT)))        # 椅背往上
FRONT = Vector((0, math.cos(TILT), math.sin(TILT)))      # 椅背乘坐面方向
BACK_C = Vector((0, 31.745, 5.32))


def strap(ed, tree, pad, path, width=0.044, thick=0.0026, step=0.007):
    """繃緊的織帶：左、中、右三條線各自取椅墊實際網格的高度，再拉直跨過縫線凹槽。"""
    pts = []
    for (a0, t0), (a1, t1) in zip(path[:-1], path[1:]):
        n = max(2, round(math.hypot((a1 - a0) * pad.hw, (t1 - t0) * pad.hl) / step))
        pts += [(a0 + (a1 - a0) * k / n, t0 + (t1 - t0) * k / n) for k in range(n)]
    pts.append(path[-1])
    for _ in range(12):                                   # 轉折處修圓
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
        for _ in range(40):                               # 只往上拉，不低於椅墊
            for w in (2, 5):
                h = [max(h[i], (h[max(0, i - w)] + h[min(len(h) - 1, i + w)]) / 2) if w <= i < len(h) - w else h[i] for i in range(len(h))]
        for q, v in zip(lane, h):
            q[1] = v
    rings = []
    for (l, hl), (m, hm), (r, hr) in zip(*lanes):
        hm = max(hm, (hl + hr) / 2)
        low = [l + pad.n * (hl + 0.0010), m + pad.n * (hm + 0.0010), r + pad.n * (hr + 0.0010)]
        rings.append([p for p in low] + [p + pad.n * thick for p in reversed(low)])
    ed.loft(rings, 'black', smooth=False)


for side, s in (('L', -1), ('R', 1)):
    ob = OBJ[f'{PREFIX}Seat_{side}']
    cx = s * 0.52
    cushion = Pad((cx, 32.075, 4.935), X, Y, Z, 0.222, 0.255, 0.050, bolster=0.022, grooves=(-0.35, 0.1, 0.55))
    back = Pad(BACK_C + X * cx, X, UP, FRONT, 0.222, 0.355, 0.048, bolster=0.026, grooves=(-0.55, -0.2, 0.15, 0.5))
    parts = islands(ob)
    big = sorted(parts, key=lambda r: -len(r[0]))[:2]                            # 椅背與坐墊
    pads = [BVHTree.FromPolygons([ob.matrix_world @ v.co for v in ob.data.vertices], [list(ob.data.polygons[i].vertices) for i in r[0]])
            for r in sorted(big, key=lambda r: -r[2][2])]
    dark = Vector(swatch_uv('black'))
    layer = ob.data.uv_layers.active.data
    gone, straps = [], 0
    for faces, lo, hi in parts:
        if (layer[ob.data.polygons[faces[0]].loop_start].uv - dark).length < 0.01 and max(hi[i] - lo[i] for i in range(3)) > 0.17:
            gone += faces
            straps += 1
    if straps != 5:
        raise SystemExit(f'座椅 {side} 舊安全帶數不符：{straps}（預期 5）')
    drop_faces(ob, gone)
    first = len(ob.data.polygons)
    ed = Editor(ob)
    for q in (-1, 1):
        strap(ed, pads[0], back, [(q * 0.30, 0.955), (q * 0.27, 0.2), (q * 0.22, -0.44)])
        strap(ed, pads[1], cushion, [(q * 0.93, -0.55), (q * 0.55, -0.22), (q * 0.10, 0.02)])
    strap(ed, pads[1], cushion, [(0.0, 0.93), (0.0, 0.06)], width=0.036)
    # 長度調整扣：肩帶中段
    for q in (-1, 1):
        a, t = q * 0.255, 0.02
        p = back.surface(a, t)
        hit = pads[0].ray_cast(p + FRONT * 0.3, -FRONT)[0]
        ed.loft(stack(hit + FRONT * 0.0075, X, UP, FRONT, [(-0.0045, rrect(0.027, 0.016, 0.003)), (0.0015, rrect(0.027, 0.016, 0.003)),
                                                       (0.0027, rrect(0.0255, 0.0145, 0.003))]), 'metal', smooth=False, caps=(False, True))
        ed.loft(stack(hit + FRONT * 0.0100, X, UP, FRONT, [(0.0, rrect(0.021, 0.0035, 0.001)), (0.0006, rrect(0.021, 0.0035, 0.001))]), 'black', smooth=False, caps=(False, True))
    ed.finish()
    fresh[f'Seat_{side}'] = set(range(first, len(ob.data.polygons)))

# ---------------------------------------------------------------------------
# 4. 檢查：側桿全行程不碰護套
# ---------------------------------------------------------------------------
bpy.context.view_layer.update()
from mathutils import Matrix  # noqa: E402
boots = BVHTree.FromPolygons([con.matrix_world @ v.co for v in con.data.vertices],
                                   [list(p.vertices) for p in con.data.polygons if p.index in boot])
for side in 'LR':
    st = OBJ[f'{PREFIX}Sidestick_{side}']
    piv = OBJ[f'{PREFIX}Sidestick_{side}_Hinge_Pitch'].matrix_world.translation
    for pit in (-16, 0, 16):
        for rol in (-20, 0, 20):
            m = Matrix.Translation(piv) @ Matrix.Rotation(math.radians(pit), 4, 'X') @ Matrix.Rotation(math.radians(rol), 4, 'Y') @ Matrix.Translation(-piv)
            t = BVHTree.FromPolygons([m @ (st.matrix_world @ v.co) for v in st.data.vertices], [list(p.vertices) for p in st.data.polygons])
            if t.overlap(boots):
                raise SystemExit(f'側桿 {side} {pit}/{rol} 碰到護套')
print('[v48] 側桿行程檢查通過')

# ---------------------------------------------------------------------------
# 5. 環境遮蔽頂點色（算法與 v25 相同；先算再刪面，遮蔽物才完整）
# ---------------------------------------------------------------------------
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
    print(f'[v48] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')
# ---------------------------------------------------------------------------
# 6. 刪除看不到的面，並確認沒有透空
# ---------------------------------------------------------------------------
# 視點：艙內可活動空間 260 點、機外環繞機鼻 260 點；每面取中心與靠近各角的點，任何一條視線未被擋就保留。
# 會動的零件不當遮蔽物。
whole = tree_of(NAMES)
whole_mid = [OBJ[PREFIX + n].matrix_world @ p.center for n in NAMES for p in OBJ[PREFIX + n].data.polygons]
V, F, own = [], [], []
for name in [n for n in NAMES if n not in ('Windshield', 'Overhead_Buttons') and not any(k in n for k in MOVING)] + ['']:
    ob = OBJ[PREFIX + name] if name else OBJ['SLX_A350_Fuselage']
    off = len(V)
    V += [ob.matrix_world @ v.co for v in ob.data.vertices]
    for p in ob.data.polygons:
        F.append([off + i for i in p.vertices])
        own.append((name, p.index))
scene = BVHTree.FromPolygons(V, F)
# 座艙視角時遊戲會隱藏機身蒙皮（airbusModel.ts），所以艙內視點不把蒙皮當遮蔽物；機身排在最後，面編號不變
inside = BVHTree.FromPolygons(V, [f for f, (name, k) in zip(F, own) if name])
INNER = 260
eyes = []
while len(eyes) < INNER:
    e = Vector((rnd.uniform(-1.9, 1.9), rnd.uniform(30.3, 32.9), rnd.uniform(4.6, 6.3)))
    near = [scene.ray_cast(e, d)[3] for d in (X, -X, Z, -Z)]
    if all(d is not None and d > 0.03 for d in near):
        eyes.append(e)
for _ in range(260):
    a, r = rnd.uniform(-2.6, 2.6), rnd.choice((1.2, 2.5, 6, 14))
    eyes.append(Vector((math.sin(a) * (r + 2.2), 32.3 + math.cos(a) * (r + 1.6), 5.8 + rnd.uniform(-1.0, 4.5) * r / 4)))


def visible(i):
    c = [V[k] for k in F[i]]
    mid = sum(c, Vector()) / len(c)
    pts = [mid] + [mid.lerp(k, 0.7) for k in c]
    for n in range(0, len(eyes), 3):
        e, view = eyes[n], inside if n < INNER else scene
        for q in pts:
            d = q - e
            hit = view.ray_cast(e, d.normalized(), d.length + 0.01)
            if hit[2] is None or hit[2] == i or hit[3] > d.length - 0.0015:
                return True
    return False


# 先用隨機視線打一輪：第一個打到的面一定看得到（窄縫後面的面用取樣點容易漏判）
struck = set()
for _ in range(2_400_000):
    n = rnd.randrange(INNER) if _ % 6 else INNER + rnd.randrange(len(eyes) - INNER)
    k = (inside if n < INNER else scene).ray_cast(eyes[n], Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))))[2]
    if k is not None:
        struck.add(k)
hidden = {}
for i, (name, k) in enumerate(own):
    mid = sum((V[j] for j in F[i]), Vector()) / len(F[i])
    if abs(mid.x) < 1.75 and mid.y < 30.12:               # 駕駛艙門、置物櫃門片之間是窄縫，後面的襯板全部保留
        continue
    if name and i not in struck and not visible(i):
        hidden.setdefault(name, set()).add(k)
for name, faces in hidden.items():                          # 平滑面保留一圈鄰面，可見面的法線才不變
    ob = OBJ[PREFIX + name]
    link = {}
    for p in ob.data.polygons:
        for i in p.vertices:
            link.setdefault(i, []).append(p.index)
    hidden[name] = {k for k in faces if all(g in faces or not ob.data.polygons[g].use_smooth for i in ob.data.polygons[k].vertices for g in link[i])}


def through(kept, back, n):
    """隨機視線中，原本有擋、刪面後沒擋的面（依 back 的面編號回傳）。"""
    out = []
    for k in range(n):
        e = eyes[k % INNER]
        d = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized()
        if kept.ray_cast(e, d)[0] is None and kept.ray_cast(e + Vector((1e-4, 2e-4, -1e-4)), d)[0] is None:
            hit = back.ray_cast(e, d)
            if hit[0] is not None:
                out.append(hit[2])
    return out


for turn in range(6):                                       # 補回漏判的面
    kept = BVHTree.FromPolygons(V, [f for f, (name, k) in zip(F, own) if name and k not in hidden.get(name, ())])
    lost = [own[i] for i in through(kept, inside, 1_000_000)]
    for name, k in lost:
        hidden[name].discard(k)
    print(f'[v48] 刪面複查第 {turn + 1} 次：補回 {len(lost)} 面')
    if not lost:
        break
cut = 0
for name, faces in hidden.items():
    before = tris(OBJ[PREFIX + name])
    drop_faces(OBJ[PREFIX + name], faces)
    cut += before - tris(OBJ[PREFIX + name])
print(f'[v48] 刪除看不到的面 {cut} 三角面')

seal = tree_of(NAMES)
miss = through(seal, whole, 600_000)
print('[v48] 未擋位置', [tuple(round(c, 2) for c in whole_mid[i]) for i in miss])
opened = len(miss)
aft = 0
for x in range(-52, 53):                                    # 從機長、副駕駛眼位逐格掃過後艙壁與地板交界
    for z in range(0, 60):
        q = Vector((x * 0.05, BULK - 0.01, 4.40 + z * 0.01))
        for e in (Vector((-0.52, 31.95, 5.75)), Vector((0.52, 31.95, 5.75)), Vector((0, 31.0, 5.9))):
            aft += seal.ray_cast(e, (q - e).normalized())[0] is None
print(f'[v48] 透空檢查：刪面後新增 {opened} 條、後艙壁底緣 {aft} 條')
if opened > 6 or aft:                                       # 容許十萬分之一：視線剛好落在三角形接縫上的數值誤差
    raise SystemExit('座艙仍有透空縫隙')
for name in NAMES:
    print(f'[v48] {name}：{tris(OBJ[PREFIX + name])}')
print(f'[v48] 座艙合計 {START} → {sum(tris(OBJ[PREFIX + n]) for n in NAMES)} 三角面')

# ---------------------------------------------------------------------------
# 7. 貼圖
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


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v47_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = CP.build(TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v47_BaseColor': (base, False), 'T_SLX_Cockpit_v47_ORM': (orm, True), 'T_SLX_Cockpit_v47_Emissive': (emis, False)})

# ── 8. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v48] 完成', DST_BLEND, DST_GLB)
