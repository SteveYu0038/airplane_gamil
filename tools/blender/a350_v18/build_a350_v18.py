# A350-1000 v18（精細化 F21）：機身附件──機腹整流罩、進排氣口、面板縫、天線、排水桿、襟翼滑軌整流罩、雨刷。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v18.py -- <參數>）：
#   python -I build_a350_v18.py <v17 .blend> <輸出 v18 .blend> <貼圖資料夾> <輸出 .glb>
#
# 既有零件（名稱、父節點不變，只換網格）：
#   Belly_Fairing：v01 只有 9 圈，沿機身方向看得出折面 → 以單調三次內插重新取樣，並刪去藏在機身內的面。
#   FlapFairings_L/R：6 圈 → 同樣重新取樣。
#   Antennas_SATCOM：薄片天線 → 有翼型截面與底座的刀形天線；衛星通訊罩貼合機背。
#   Nose_Probes_Wipers：移除單根細管雨刷（皮托管、攻角感測器保留）。
# 新增零件（各用一個既有材質，都掛在 SLX_Fuselage_Group 下）：
#   Belly_Panels（面板縫、進排氣口暗部）、Belly_Fittings（進氣口唇、排氣百葉、排水桿）、Wipers。
# 另修正 v03 起座艙零件（遮光罩、主儀表板、側邊控制台）前外角穿出機身的問題。
# 附件都以射線投射到實際外表面定位。位置與尺寸為遊戲用推估（需驗證），沒有依據實機圖面。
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
TOOLS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v02'))
import a350_shape as S  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
P = 'SLX_A350_'
GROUP = OBJ['SLX_Fuselage_Group']
SHARP_DEG = 40
AXIS_Z = 5.0                     # 投射用的機身中心高度
ARC_R = 3.2                      # 弧長 s（公尺）換算角度的半徑
LIFT = 0.006                     # 貼面零件離蒙皮的距離，避免深度衝突（同 v07 尾翼標誌）


# ---------------------------------------------------------------------------
# 網格工具
# ---------------------------------------------------------------------------
class Mesh:
    def __init__(self):
        self.v, self.f = [], []

    def grid(self, rows, closed=False, flip=False):
        """rows：等長的點列；closed 表示每列首尾相接。"""
        b, n = len(self.v), len(rows[0])
        for r in rows:
            self.v += [tuple(p) for p in r]
        for i in range(len(rows) - 1):
            for j in range(n if closed else n - 1):
                k = (j + 1) % n
                q = (b + i * n + j, b + i * n + k, b + (i + 1) * n + k, b + (i + 1) * n + j)
                self.f.append(q[::-1] if flip else q)
        return b

    def cap(self, pts, flip=False):
        b = len(self.v)
        self.v += [tuple(p) for p in pts]
        idx = list(range(b, b + len(pts)))
        self.f.append(tuple(idx[::-1] if flip else idx))

    def box(self, c, ax, ay, az, sx, sy, sz, taper=1.0):
        """以三軸定義的方塊；taper 為 +az 端的 x、y 縮放。"""
        b = len(self.v)
        for dz, k in ((-1, 1.0), (1, taper)):
            for dx, dy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                self.v.append(tuple(c + ax * (dx * sx * k / 2) + ay * (dy * sy * k / 2) + az * (dz * sz / 2)))
        for q in ((3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            self.f.append(tuple(b + i for i in q))

    def tube(self, path, radii, n=10):
        rows = []
        for i, p in enumerate(path):
            d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
            u = d.cross(ref).normalized()
            w = d.cross(u)
            rows.append([p + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * radii[i]
                         for k in range(n)])
        self.grid(rows, closed=True)
        self.cap(rows[0], flip=True)
        self.cap(rows[-1])


def write_mesh(ob, m):
    """換掉物件的網格資料；m 的座標為世界座標。"""
    old = ob.data
    mats = [x for x in old.materials]
    inv = ob.matrix_world.inverted()
    me = bpy.data.meshes.new(old.name)
    me.from_pydata([tuple(inv @ Vector(p)) for p in m.v], [], m.f)
    me.validate()
    for x in mats:
        me.materials.append(x)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2 and math.degrees(e.calc_face_angle(0)) > SHARP_DEG:
            e.smooth = False
    uv = bm.loops.layers.uv.new('UVMap')               # 材質沒有貼圖，UV 只是佔位
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = (0.0, 0.0)
    bm.to_mesh(me)
    bm.free()
    name = old.name
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    me.name = name
    return tris(ob)


def new_part(name, mat, m):
    me = bpy.data.meshes.new(P + name)
    me.materials.append(MAT[mat])
    ob = bpy.data.objects.new(P + name, me)
    GROUP.users_collection[0].objects.link(ob)
    ob.parent = GROUP
    bpy.context.view_layer.update()
    return write_mesh(ob, m)


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def bvh(names):
    v, f, owner = [], [], []
    for n in names:
        o = OBJ[P + n]
        b = len(v)
        v += [o.matrix_world @ x.co for x in o.data.vertices]
        for p in o.data.polygons:
            f.append([b + i for i in p.vertices])
            owner.append(n)
    return BVHTree.FromPolygons(v, f), owner


def rings_of(points, n):
    """把同一 y 的頂點分成圈，圈內依角度排序；回傳 [(y, [點…])…]（y 遞增）。"""
    g = defaultdict(list)
    for p in points:
        g[round(p.y, 3)].append(p)
    out = []
    for y in sorted(g):
        ring = g[y]
        if len(ring) != n:
            raise SystemExit(f'y={y} 的頂點數 {len(ring)} 不是 {n}')
        cx = sum(p.x for p in ring) / n
        cz = sum(p.z for p in ring) / n
        out.append((y, sorted(ring, key=lambda p: math.atan2(p.z - cz, p.x - cx))))
    return out


def resample(rings, count, around=1):
    """沿 y 以 PCHIP 內插成 count 圈（兩端加密），圈內每段再以圓滑曲線細分 around 倍。"""
    ys = [y for y, _ in rings]
    n = len(rings[0][1])
    fx = [S.pchip(ys, [r[k].x for _, r in rings]) for k in range(n)]
    fz = [S.pchip(ys, [r[k].z for _, r in rings]) for k in range(n)]
    rows = []
    for i in range(count):
        u = (1 - math.cos(math.pi * i / (count - 1))) / 2
        u = 0.5 * u + 0.5 * i / (count - 1)
        y = ys[0] + (ys[-1] - ys[0]) * u
        base = [Vector((fx[k](y), y, fz[k](y))) for k in range(n)]
        row = []
        for k in range(n):
            p0, p1, p2, p3 = (base[(k + d) % n] for d in (-1, 0, 1, 2))
            for a in range(around):                     # Catmull-Rom
                t = a / around
                row.append(p1 + 0.5 * t * ((p2 - p0) + t * ((2 * p0 - 5 * p1 + 4 * p2 - p3) + t * (3 * (p1 - p2) + p3 - p0))))
        rows.append(row)
    return rows


# ---------------------------------------------------------------------------
# 1. 機腹整流罩
# ---------------------------------------------------------------------------
before = {o.name: tris(o) for o in OBJ if o.type == 'MESH'}
skin, _ = bvh(['Fuselage'])


def radial(y, s, tree, r=8.0):
    """在 y 截面上，從外側朝機身中心投射；s 為離機腹中線的弧長（右為正）。"""
    a = s / ARC_R - math.pi / 2
    d = Vector((math.cos(a), 0, math.sin(a)))
    loc, n, i, _ = tree.ray_cast(Vector((0, y, AXIS_Z)) + d * r, -d, r)
    if loc is None:
        raise SystemExit(f'投射落空 y={y} s={s}')
    return loc, (n if n.dot(d) > 0 else -n), i


belly = OBJ[P + 'Belly_Fairing']
rows = resample(rings_of([belly.matrix_world @ v.co for v in belly.data.vertices], 48), 56, 2)
m = Mesh()
m.grid(rows, closed=True)


def buried(p):
    d = Vector((p[0], 0, p[2] - AXIS_Z))
    r = d.length
    d.normalize()
    loc = skin.ray_cast(Vector((0, p[1], AXIS_Z)) + d * 8, -d, 8)[0]
    return loc is not None and (loc - Vector((0, p[1], AXIS_Z))).length > r + 0.05


hidden = [buried(p) for p in m.v]
m.f = [f for f in m.f if not all(hidden[i] for i in f)]
# 內插後的外形要通過原本的控制圈
old_tree, _ = bvh(['Belly_Fairing'])
dev = max((old_tree.find_nearest(Vector(p))[3] for p, h in zip(m.v, hidden) if not h), default=0)
print(f'[v18] 機腹整流罩：與舊折面最大距離 {dev * 100:.1f} cm')
if dev > 0.30:
    raise SystemExit('機腹整流罩外形偏離過大')
write_mesh(belly, m)

# ---------------------------------------------------------------------------
# 2. 襟翼滑軌整流罩
# ---------------------------------------------------------------------------
for side in 'LR':
    ob = OBJ[f'{P}FlapFairings_{side}']
    pts = [ob.matrix_world @ v.co for v in ob.data.vertices]
    m = Mesh()
    for k in range(0, len(pts), 144):                   # 每支 6 圈 × 24 點
        rows = resample(rings_of(pts[k:k + 144], 24), 26)
        m.grid(rows, closed=True)
        m.cap(rows[0])
        m.cap(rows[-1])
    write_mesh(ob, m)

# ---------------------------------------------------------------------------
# 3. 貼面零件工具
# ---------------------------------------------------------------------------
tree, owner = bvh(['Fuselage', 'Belly_Fairing'])


def on(y, s, h=LIFT):
    loc, n, _ = radial(y, s, tree)
    return loc + n * h


def frame(y, s):
    """表面局部座標：原點、U（往機頭）、V（s 增加方向）、N（朝外）。"""
    loc, n, _ = radial(y, s, tree)
    v = on(y, s + 0.02, 0) - on(y, s - 0.02, 0)
    v = (v - n * v.dot(n)).normalized()
    u = v.cross(n)
    return loc, (u if u.y > 0 else -u).normalized(), v, n


def ribbon(m, path, w, h=LIFT):
    """沿 (y, s) 折線鋪設寬 w 的貼面帶。"""
    rows = []
    for i, (y, s) in enumerate(path):
        a, b = path[max(i - 1, 0)], path[min(i + 1, len(path) - 1)]
        dy, ds = b[0] - a[0], b[1] - a[1]
        k = w / 2 / math.hypot(dy, ds)
        rows.append([on(y - ds * k, s + dy * k, h), on(y + ds * k, s - dy * k, h)])
    m.grid(rows)


def line(a, b, n):
    return [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n + 1)]


def round_rect(y, s, ly, ls, r, seg=5):
    pts = []
    for cy, cs, a0 in ((y + ly / 2 - r, s + ls / 2 - r, 0), (y - ly / 2 + r, s + ls / 2 - r, 90),
                       (y - ly / 2 + r, s - ls / 2 + r, 180), (y + ly / 2 - r, s - ls / 2 + r, 270)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((cy + r * math.cos(a), cs + r * math.sin(a)))
    out = []                                            # 直邊細分，否則弦線會沉到弧面下
    for a, b in zip(pts, pts[1:] + pts[:1]):
        k = max(1, math.ceil(math.dist(a, b) / 0.05))
        out += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(k)]
    return out


def outline(m, y, s, ly, ls, r=0.05, w=0.012):
    """圓角矩形面板縫。"""
    pts = round_rect(y, s, ly, ls, r)
    n = len(pts)
    rows = []
    for i in range(n + 1):
        a, b, c = pts[(i - 1) % n], pts[i % n], pts[(i + 1) % n]
        dy, ds = c[0] - a[0], c[1] - a[1]
        k = w / 2 / math.hypot(dy, ds)
        rows.append([on(b[0] - ds * k, b[1] + dy * k), on(b[0] + ds * k, b[1] - dy * k)])
    m.grid(rows)


def patch(m, y0, y1, width, s, ny=8, ns=6, h=LIFT):
    """y0（前）到 y1（後）的貼面片，寬度 width(u) 隨位置改變。"""
    m.grid([[on(y0 + (y1 - y0) * i / ny, s + width(i / ny) * (j / ns - 0.5), h) for j in range(ns + 1)]
            for i in range(ny + 1)])


seams, fit, white = Mesh(), Mesh(), Mesh()

# ---------------------------------------------------------------------------
# 4. 機腹：面板縫、空調進氣口、排氣百葉、檢修蓋、排水桿、外流閥
# ---------------------------------------------------------------------------


def belly_extent(y):
    """整流罩在該截面露出機身外的最大弧長。"""
    s = 0.0
    while s < 4.2 and owner[radial(y, s + 0.05, tree)[2]] == 'Belly_Fairing':
        s += 0.05
    return s


for y in (10.9, 7.0, 4.4, 1.6, -5.6, -8.2, -10.8):
    e = belly_extent(y) - 0.08
    if e > 0.5:
        ribbon(seams, line((y, -e), (y, e), max(12, int(e * 14))), 0.014)
for s in (-1.85, 1.85):
    ribbon(seams, line((10.9, s), (1.6, s), 60), 0.014)
    ribbon(seams, line((-5.6, s), (-8.2, s), 18), 0.014)

for sd in (-1, 1):
    # 空調組件衝壓進氣口：前窄後寬的下凹斜面，後緣有凸唇
    y0, y1, s = 9.7, 8.0, sd * 1.0
    w = lambda u: 0.10 + 0.56 * (u * u * (3 - 2 * u)) ** 0.8       # noqa: E731
    patch(seams, y0, y1, w, s, 16, 8)
    lip = []
    for i in range(13):                                            # 後緣凸唇：半月形截面
        q = s + 0.70 * (i / 12 - 0.5)
        k = math.sin(math.pi * i / 12) ** 0.35 if 0 < i < 12 else 0.0
        lip.append([on(y1 + 0.03, q, 0.002), on(y1 + 0.035, q, 0.055 * k + 0.003), on(y1 - 0.02, q, 0.062 * k + 0.003),
                    on(y1 - 0.16, q, 0.030 * k + 0.002), on(y1 - 0.34, q, 0.001)])
    fit.grid(lip)
    for e in (-1, 1):                                              # 兩側導流脊
        path = [(y0 + (y1 - y0) * i / 14, s + e * (w(i / 14) / 2 + 0.012)) for i in range(15)]
        fit.grid([[on(y, q - 0.012, 0.002), on(y, q, 0.018), on(y, q + 0.012, 0.002)] for y, q in path])
    # 衝壓空氣排氣口：暗部＋向後傾斜的百葉
    yc, sc, ly, ls = 3.0, sd * 1.05, 1.10, 0.78
    patch(seams, yc + ly / 2, yc - ly / 2, lambda u: ls, sc, 8, 6)
    for i in range(7):
        y = yc + ly / 2 - (i + 0.5) * ly / 7
        rows = [[on(y + 0.055, sc + (j / 6 - 0.5) * (ls - 0.03), 0.012) for j in range(7)],
                [on(y - 0.050, sc + (j / 6 - 0.5) * (ls - 0.03), 0.040) for j in range(7)],
                [on(y - 0.055, sc + (j / 6 - 0.5) * (ls - 0.03), 0.034) for j in range(7)],
                [on(y + 0.050, sc + (j / 6 - 0.5) * (ls - 0.03), 0.007) for j in range(7)]]
        fit.grid(rows, closed=False)
    pts = round_rect(yc, sc, ly + 0.10, ls + 0.10, 0.07)           # 框
    inn = [(yc + (a - yc) * ly / (ly + 0.10), sc + (b - sc) * ls / (ls + 0.10)) for a, b in pts]
    fit.grid([[on(*a, 0.002), on(*a, 0.016), on(*b, 0.016), on(*b, 0.004)] for a, b in
              zip(pts + pts[:1], inn + inn[:1])])
    # 檢修蓋
    for y, s, a, b in ((6.0, 0.75, 0.9, 0.55), (5.6, 2.55, 0.5, 0.5), (-6.8, 0.8, 1.1, 0.8), (-9.4, 0.7, 0.7, 0.5)):
        outline(seams, y, sd * s, a, b)
    # 外流閥（前艙與後艙各一）：暗框＋兩片閥板
for y, s in ((20.4, 1.15), (-20.6, 1.15)):
    patch(seams, y + 0.24, y - 0.24, lambda u: 0.34, s, 4, 4)
    for k in (-1, 1):
        patch(fit, y + k * 0.115 + 0.10, y + k * 0.115 - 0.10, lambda u: 0.30, s, 3, 4, 0.012)
# 機身下方服務面板（飲用水、污水、地面電源、高壓地面氣源）
for y, s, a, b in ((25.6, 0.55, 0.40, 0.34), (14.6, -0.7, 0.5, 0.36), (-17.2, 0.5, 0.45, 0.4), (-24.5, -0.35, 0.5, 0.42)):
    outline(seams, y, s, a, b, 0.04)


def blade(m, y, s, height, chord, thick, sweep, base=True, n=16, levels=5):
    """刀形天線／排水桿：翼型截面、後掠、頂端收圓，根部加橢圓底座。"""
    o, u, v, nn = frame(y, s)
    prof = []
    for k in range(n):
        a = 2 * math.pi * k / n
        x = math.cos(a)                                 # +1 前緣、−1 後緣
        t = math.sin(a) * (1 + 0.35 * x) * 0.5
        prof.append((x * 0.5, t))
    rows = []
    for i in range(levels + 1):
        q = i / levels
        h = height * q
        k = 1 - 0.42 * q if i < levels else 0.34
        rows.append([o + nn * (h - 0.02 * (i == 0)) + u * (x * chord * k - sweep * q) + v * (t * thick * (k if i < levels else 0.3))
                     for x, t in prof])
    m.grid(rows, closed=True)
    m.cap(rows[-1])
    if base:
        rr = []
        for k, h in ((1.0, -0.01), (1.0, 0.008), (0.86, 0.014)):
            rr.append([on(y + math.cos(2 * math.pi * j / 20) * chord * 0.72 * k,
                          s + math.sin(2 * math.pi * j / 20) * (thick * 1.2 + 0.05) * k, h) for j in range(20)])
        m.grid(rr, closed=True)
        m.cap(rr[-1])


blade(fit, 17.4, 0.30, 0.24, 0.17, 0.035, 0.16)         # 排水桿（前、後）
blade(fit, -18.9, -0.25, 0.24, 0.17, 0.035, 0.16)

# ---------------------------------------------------------------------------
# 5. 天線與衛星通訊罩
# ---------------------------------------------------------------------------
TOP = math.pi * ARC_R                                   # 機背中線的 s
old = [OBJ[P + 'Antennas_SATCOM'].matrix_world @ v.co for v in OBJ[P + 'Antennas_SATCOM'].data.vertices]
dome = [p for p in old if p.y < 0]
y_lo, y_hi, half = min(p.y for p in dome), max(p.y for p in dome), max(p.x for p in dome)
NY, NX = 40, 20
rows = []
for i in range(NY + 1):
    u = i / NY                                          # 0＝前端
    y = y_hi + (y_lo - y_hi) * (u * u * (3 - 2 * u) * 0.35 + u * 0.65)
    uu = (y_hi - y) / (y_hi - y_lo)
    env = max(0.0, 1 - abs(2 * (uu ** 0.72) - 1) ** 2.6)  # 前鈍後尖
    w = half * max(env, 0.0) ** 0.5
    hh = 0.36 * env ** 0.8
    rows.append([on(y, TOP + w * math.sin(math.pi / 2 * (2 * j / NX - 1)),
                    hh * max(0.0, 1 - (2 * j / NX - 1) ** 2) ** 0.55 - 0.012) for j in range(NX + 1)])
white.grid(rows)
# 機背：VHF 1、VHF 3、空中防撞、GPS、緊急定位；機腹：VHF 2、DME ×2、ATC ×2
for y, s, h, c, t in ((19.5, TOP, 0.36, 0.42, 0.05), (4.5, TOP, 0.36, 0.42, 0.05), (22.6, TOP, 0.10, 0.20, 0.05),
                      (15.6, 0.0, 0.36, 0.42, 0.05), (22.0, 0.32, 0.09, 0.14, 0.03), (22.0, -0.32, 0.09, 0.14, 0.03),
                      (23.4, 0.0, 0.09, 0.14, 0.03), (-15.9, 0.0, 0.09, 0.14, 0.03)):
    blade(white, y, s, h, c, t, h * 0.62)
for y in (13.4, 12.7):                                  # GPS 扁圓罩
    rr = [[on(y + math.cos(2 * math.pi * j / 24) * r, TOP + math.sin(2 * math.pi * j / 24) * r * 0.8, h) for j in range(24)]
          for r, h in ((0.17, -0.005), (0.165, 0.012), (0.13, 0.026), (0.07, 0.032))]
    white.grid(rr, closed=True)
    white.cap(rr[-1])
write_mesh(OBJ[P + 'Antennas_SATCOM'], white)

# ---------------------------------------------------------------------------
# 6. 雨刷：樞軸座、刷臂、刷片
# ---------------------------------------------------------------------------
fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
probes = OBJ[P + 'Nose_Probes_Wipers']
bm = bmesh.new()
bm.from_mesh(probes.data)
seen, drop = set(), []
for v0 in bm.verts:                                     # v02 雨刷是 12 頂點的六角管
    if v0 in seen:
        continue
    isl, st = [], [v0]
    seen.add(v0)
    while st:
        v = st.pop()
        isl.append(v)
        for e in v.link_edges:
            w = e.other_vert(v)
            if w not in seen:
                seen.add(w)
                st.append(w)
    if len(isl) == 12:
        drop += isl
if len(drop) != 24:
    raise SystemExit(f'v02 雨刷頂點數不符：{len(drop)}')
bmesh.ops.delete(bm, geom=drop, context='VERTS')
bm.to_mesh(probes.data)
bm.free()

wip = Mesh()
fp = S.make_cockpit_panes(fus)['Front']


def glass(y, t, h, side):
    t = t if side < 0 else 1 - t
    e = 1e-3
    p = Vector(fus.point(y, t))
    a = Vector(fus.point(y + e, t)) - Vector(fus.point(y - e, t))
    b = Vector(fus.point(y, t + e)) - Vector(fus.point(y, t - e))
    n = a.cross(b).normalized()
    if n.dot(Vector((p.x, 0, p.z - 5))) < 0:
        n = -n
    return p + n * h, n


for side in (-1, 1):
    def sill(f, up, h):
        """前窗下緣 f（0 中柱、1 外側），往上 up 比例，離玻璃 h。"""
        lo = [fp[0][k] + (fp[1][k] - fp[0][k]) * f for k in (0, 1)]
        hi = [fp[3][k] + (fp[2][k] - fp[3][k]) * f for k in (0, 1)]
        return glass(lo[0] + (hi[0] - lo[0]) * up, lo[1] + (hi[1] - lo[1]) * up, h, side)

    # 刷片：沿下緣停放，截面為金屬背條＋橡膠
    blade_rows = []
    for i in range(13):
        p, n = sill(0.10 + 0.78 * i / 12, 0.045, 0.0)
        q, _ = sill(0.10 + 0.78 * i / 12, 0.065, 0.0)
        a = (q - p).normalized()
        blade_rows.append([p + n * 0.006 - a * 0.004, p + n * 0.034 - a * 0.012, p + n * 0.046, p + n * 0.034 + a * 0.012,
                           p + n * 0.006 + a * 0.004])
    wip.grid(blade_rows, closed=True)
    wip.cap(blade_rows[0])
    wip.cap(blade_rows[-1])
    # 樞軸座在窗框下方；刷臂由樞軸斜接到刷片中段
    base, n0 = sill(0.86, -0.10, 0.0)
    wip.tube([base - n0 * 0.02, base + n0 * 0.045, base + n0 * 0.060], [0.045, 0.040, 0.022], 16)
    mid, n1 = sill(0.48, 0.055, 0.050)
    st = base + n0 * 0.050
    d = (mid - st).normalized()
    sidev = d.cross((n0 + n1).normalized()).normalized()
    up = sidev.cross(d)
    arm = []
    for i in range(9):
        q = i / 8
        c = st.lerp(mid, q) + (n0 + n1).normalized() * (0.022 * math.sin(math.pi * q))
        w = 0.017 - 0.007 * q
        arm.append([c - sidev * w - up * 0.006, c + sidev * w - up * 0.006, c + sidev * w * 0.7 + up * 0.008, c - sidev * w * 0.7 + up * 0.008])
    wip.grid(arm, closed=True)
    wip.cap(arm[0])
    wip.cap(arm[-1])

# ---------------------------------------------------------------------------
# 7. 座艙零件穿出機身：v03 的遮光罩、主儀表板、側邊控制台前外角超出蒙皮，從外面看得到
# ---------------------------------------------------------------------------
hull, _ = bvh(['Fuselage', 'Cockpit_Windshield'])
INSET = 0.02


def protrusion(p):
    """從座艙中心往外，點超出外表面的距離（公尺）與朝外方向。"""
    c = Vector((0, min(p.y, 32.2), 5.3))
    d = p - c
    r = d.length
    d.normalize()
    loc = hull.ray_cast(c + d * 8, -d, 8)[0]
    return (r - (loc - c).length if loc is not None else -1.0), d


for name in ('Glareshield', 'MainPanel', 'SideConsoles'):
    ob = OBJ[f'{P}Cockpit_{name}']
    mw, inv = ob.matrix_world, ob.matrix_world.inverted()
    n = worst = 0
    for v in ob.data.vertices:
        p = mw @ v.co
        e, d = protrusion(p)
        if e > 0:
            v.co = inv @ (p - d * (e + INSET))
            n += 1
            worst = max(worst, e)
    if any(protrusion(mw @ v.co)[0] > 0 for v in ob.data.vertices):
        raise SystemExit(f'{name} 仍穿出機身')
    print(f'[v18] Cockpit_{name}：收回 {n} 個頂點（原本最多穿出 {worst * 100:.1f} cm）')

new_part('Belly_Panels', 'M_SLX_SlotShade', seams)
new_part('Belly_Fittings', 'M_SLX_Titanium', fit)
new_part('Wipers', 'M_SLX_RubberTire', wip)

# ---------------------------------------------------------------------------
# 8. 統計、存檔與匯出
# ---------------------------------------------------------------------------
total = 0
for o in OBJ:
    if o.type == 'MESH' and tris(o) != before.get(o.name):
        d = tris(o) - before.get(o.name, 0)
        total += d
        print(f'[v18] {o.name}：{before.get(o.name, 0):,} → {tris(o):,} 三角面')
print(f'[v18] 外觀合計 {total:+,} 三角面')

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
print('[v18] 完成', DST_BLEND, DST_GLB)
