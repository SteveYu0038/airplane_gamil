# A350-1000 v20（精細化 F23）：艙門配件、發動機短艙面板細節、機身等截面段精簡。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v20.py -- <參數>）：
#   python -I build_a350_v20.py <v19 .blend> <輸出 v20 .blend> <貼圖資料夾> <輸出 .glb>
#
# 1. 機身中段截面幾乎不變，v02 起每 0.8 m 一圈頂點，拿掉後外形差距不到 1 mm、UV 不變；騰出的面數用在 2、3。
#    建置時量測刪去頂點到新表面的距離與 UV 內插誤差，超過門檻就中止。
# 2. 客艙門：門縫、把手凹槽、門檻飾板、洩壓活門；貨艙門：門縫、鉸鏈、把手與鎖扣檢視孔；散貨艙門。
# 3. 發動機短艙：進氣道與風扇整流罩接縫、底部對開縫與卡扣、鉸鏈線、滑油檢查門、內側渦流片。
# 位置與尺寸為遊戲用推估（需驗證）。不加貼圖，沿用既有材質。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
P = 'SLX_A350_'
GROUP = OBJ[P + 'Fuselage'].parent
SHARP_DEG = 40
LIFT = 0.006                     # 貼面零件離蒙皮的距離，避免深度衝突（同 v18）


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


def new_part(name, mat, m, parent=None):
    me = bpy.data.meshes.new(P + name)
    me.materials.append(MAT[mat])
    ob = bpy.data.objects.new(P + name, me)
    GROUP.users_collection[0].objects.link(ob)
    ob.parent = parent or GROUP
    bpy.context.view_layer.update()
    n = write_mesh(ob, m)
    print(f'[v20] {name}：{n} 三角面')
    return n


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def bvh(names):
    v, f = [], []
    for n in names:
        o = OBJ[P + n]
        b = len(v)
        v += [o.matrix_world @ x.co for x in o.data.vertices]
        f += [[b + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(v, f)


class Surface:
    """把零件貼到既有外表面。子類別的 at(a, b) 傳回表面點與朝外法線。"""

    def on(self, a, b, h=LIFT):
        p, n = self.at(a, b)
        return p + n * h

    def frame(self, a, b):
        """局部座標：U 沿 a 增加方向、V 沿 b 增加方向、N 朝外。"""
        p, n = self.at(a, b)
        v = self.at(a, b + self.EPS)[0] - self.at(a, b - self.EPS)[0]
        v = (v - n * v.dot(n)).normalized()
        u = v.cross(n)
        w = self.at(a + 0.02, b)[0] - p
        return p, (u if u.dot(w) > 0 else -u).normalized(), v, n

    def ribbon(self, m, path, w, closed=False, h=LIFT):
        """沿 (a, b) 折線鋪設寬 w 的貼面帶；寬度在切平面上量。"""
        pts = [self.at(*q) for q in path]
        k = len(pts)
        rows = []
        for i in range(k + (1 if closed else 0)):
            p, n = pts[i % k]
            q0 = pts[(i - 1) % k if closed else max(i - 1, 0)][0]
            q1 = pts[(i + 1) % k if closed else min(i + 1, k - 1)][0]
            s = n.cross(q1 - q0).normalized() * (w / 2)
            rows.append([p - s + n * h, p + s + n * h])
        m.grid(rows)

    def solid(self, m, a, b, sa, sb, h, r=0.01, base=-0.004, top=0.75, seg=3, da=0.0, db=0.0):
        """圓角凸塊：底在表面下、頂面收小；da、db 為切平面上的位移（公尺）。"""
        p, u, v, n = self.frame(a, b)
        p = p + u * da + v * db
        def loop(k, z):
            out = []
            for cx, cy, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
                for i in range(seg + 1):
                    t = math.radians(a0 + 90 * i / seg)
                    out.append(p + u * (cx * (sa / 2 * k - r) + r * math.cos(t)) + v * (cy * (sb / 2 * k - r) + r * math.sin(t)) + n * z)
            return out
        t = 1 - (1 - top) * min(1.0, h / min(sa, sb))
        m.grid([loop(1.0, base), loop(1.0, h * 0.7), loop(t, h)], closed=True)
        m.cap(loop(t, h))


class Skin(Surface):
    """機身側面：a 為 y、b 為高度 z，水平朝機身投射。"""
    EPS = 0.02

    def __init__(self, tree, side):
        self.tree, self.side = tree, side

    def at(self, y, z):
        d = Vector((-self.side, 0, 0))
        p, n, _, _ = self.tree.ray_cast(Vector((self.side * 8, y, z)), d, 8)
        if p is None:
            raise SystemExit(f'機身投射落空 y={y} z={z}')
        return p, (-n if n.dot(d) > 0 else n)


class Cowl(Surface):
    """短艙外表：a 為 y、b 為繞軸角度（度；0 為正上方，朝機身外側為正）。"""
    EPS = 0.8

    def __init__(self, tree, side):
        self.tree, self.side, self.c = tree, side, Vector((side * 10.65, 0, 2.67))

    def at(self, y, deg):
        t = math.radians(deg)
        d = Vector((self.side * math.sin(t), 0, math.cos(t)))
        c = Vector((self.c.x, y, self.c.z))
        for e in (0.0, 1e-4, -1e-4, 3e-4):             # 正好落在網格邊線上時射線會漏接，偏 0.1 mm 重試
            p, n, _, _ = self.tree.ray_cast(c + d * 4 + Vector((e, e, e)), -d, 4)
            if p is not None:
                break
        if p is None:
            raise SystemExit(f'短艙投射落空 y={y} deg={deg}')
        return p, (n if n.dot(d) > 0 else -n)


def line(a, b, n):
    return [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n + 1)]


def round_rect(a0, a1, b0, b1, ra, rb, step_a, step_b, seg=5):
    """圓角矩形（曲面座標）；直邊細分，否則弦線會沉到弧面下。"""
    pts = []
    for ca, cb, t0 in ((a1 - ra, b1 - rb, 0), (a0 + ra, b1 - rb, 90), (a0 + ra, b0 + rb, 180), (a1 - ra, b0 + rb, 270)):
        for i in range(seg + 1):
            t = math.radians(t0 + 90 * i / seg)
            pts.append((ca + ra * math.cos(t), cb + rb * math.sin(t)))
    out = []
    for p, q in zip(pts, pts[1:] + pts[:1]):
        k = max(1, math.ceil(max(abs(q[0] - p[0]) / step_a, abs(q[1] - p[1]) / step_b)))
        out += [(p[0] + (q[0] - p[0]) * i / k, p[1] + (q[1] - p[1]) * i / k) for i in range(k)]
    return out


# ---------------------------------------------------------------------------
# 1. 機身等截面段精簡
# ---------------------------------------------------------------------------
fus = OBJ[P + 'Fuselage']
n0 = tris(fus)
MAX_GAP, POS_TOL, UV_TOL = 4.0, 0.0008, 1e-4
bm = bmesh.new()
bm.from_mesh(fus.data)
bm.transform(fus.matrix_world)
uvl = bm.loops.layers.uv.active
rings = {}
for v in bm.verts:
    rings.setdefault(round(v.co.y, 3), []).append(v)
ys = sorted(k for k, r in rings.items() if -17.0 < k < 22.6 and abs(k) > 0.05 and len(r) > 150)


def key(v):
    return math.atan2(v.co.z - 5.0, v.co.x)


def ring_of(y):
    r = sorted(rings[y], key=key)
    return [v.co.copy() for v in r]


cols = {y: ring_of(y) for y in ys}
keep, drop = [ys[0]], []
for i in range(1, len(ys) - 1):
    a, b = keep[-1], ys[i + 1]
    ok = b - a <= MAX_GAP and a * b > 0 and len({len(cols[y]) for y in ys if a <= y <= b}) == 1
    if ok:                                             # 兩端直線內插要落在每個被略過的圈上
        for y in (q for q in ys if a < q < b):
            t = (y - a) / (b - a)
            if max((p.lerp(q, t) - r).length for p, q, r in zip(cols[a], cols[b], cols[y])) > POS_TOL:
                ok = False
                break
    if ok:
        drop.append(ys[i])
    else:
        keep.append(ys[i])
gone = [c for y in drop for c in cols[y]]
edges = {e for y in drop for v in rings[y] for e in v.link_edges if abs(e.verts[0].co.y - e.verts[1].co.y) < 1e-3}
# UV 在 y 方向須為線性，刪圈後貼圖才不會位移
uv_err = 0.0
for y in drop:
    for v in rings[y]:
        near = [(e.other_vert(v).co.y, e.other_vert(v)) for e in v.link_edges if abs(e.other_vert(v).co.y - y) > 1e-3]
        if len(near) != 2:
            raise SystemExit(f'圈 y={y} 的頂點不是單純四邊形格點')
for f in bm.faces:                                     # 每個面：dU/dy 應為定值
    ls = sorted(f.loops, key=lambda q: q.vert.co.y)
    if ls[0].vert.co.y >= ys[0] - 1e-3 and ls[-1].vert.co.y <= ys[-1] + 1e-3 and ls[0].vert.co.y * ls[-1].vert.co.y > 0:
        for lp in f.loops:
            y = lp.vert.co.y
            u = y / 36.9 if y > 0 else (y + 36.9) / 36.9
            uv_err = max(uv_err, abs(lp[uvl].uv.x - u))
if uv_err > UV_TOL:
    raise SystemExit(f'機身 UV 沿 y 不是線性（誤差 {uv_err:.5f}）')
bmesh.ops.dissolve_edges(bm, edges=list(edges), use_verts=True, use_face_split=False)
bm.transform(fus.matrix_world.inverted())
bm.to_mesh(fus.data)
bm.free()
fus.data.update()
skin = bvh(['Fuselage'])
dev = max(skin.find_nearest(p)[3] for p in gone)
bad = sum(len(p.vertices) != 4 for p in fus.data.polygons)
print(f'[v20] 機身：刪 {len(drop)} 圈，{n0} → {tris(fus)} 三角面；與舊外形最大差距 {dev * 1000:.2f} mm、UV 誤差 {uv_err:.6f}、非四邊形 {bad}')
if dev > 0.001:
    raise SystemExit('機身外形改變')

# ---------------------------------------------------------------------------
# 2. 艙門配件
# ---------------------------------------------------------------------------
shade, fit = Mesh(), Mesh()
CABIN_Y = (25.60, 11.20, -5.80, -22.20)                # 門框中心（v01 起的位置）
for side in (-1, 1):
    s = Skin(skin, side)
    for y in CABIN_Y:
        # 門縫：門框內側一圈暗縫
        s.ribbon(shade, round_rect(y - 0.475, y + 0.475, 4.565, 6.395, 0.10, 0.10, 0.4, 0.05), 0.014, closed=True)
        # 把手凹槽與把手（原本只有一片貼面，凹槽放在它的外圍）
        s.ribbon(shade, line((y - 0.19, 5.43), (y + 0.19, 5.43), 4), 0.115, h=0.004)
        s.solid(fit, y, 5.43, 0.30, 0.030, 0.026, r=0.012)
        s.solid(fit, y + 0.12, 5.43, 0.045, 0.060, 0.032, r=0.015)
        # 門檻飾板與門下方排水槽
        s.solid(fit, y, 4.475, 1.02, 0.050, 0.008, r=0.010)
        s.ribbon(shade, line((y - 0.40, 4.425), (y + 0.40, 4.425), 6), 0.010)
        # 上方洩壓活門與兩側導輪蓋
        s.ribbon(shade, round_rect(y - 0.16, y + 0.16, 6.20, 6.30, 0.02, 0.02, 0.4, 0.05, 3), 0.008, closed=True)
        for dy in (-0.50, 0.50):
            for z in (4.95, 5.95):
                s.solid(fit, y + dy, z, 0.030, 0.110, 0.014, r=0.010)
s = Skin(skin, 1)
for y0, y1 in ((17.20, 19.80), (-14.50, -11.90)):      # 前、後貨艙門（右側）
    c = (y0 + y1) / 2
    s.ribbon(shade, round_rect(y0 + 0.06, y1 - 0.06, 2.90, 4.41, 0.08, 0.08, 0.4, 0.05), 0.014, closed=True)
    for i in range(7):                                 # 上緣鉸鏈
        s.solid(fit, y0 + 0.25 + (y1 - y0 - 0.5) * i / 6, 4.485, 0.16, 0.050, 0.022, r=0.012)
    for i in range(6):                                 # 下緣鎖扣檢視孔
        a = y0 + 0.30 + (y1 - y0 - 0.6) * i / 5
        s.ribbon(shade, line((a - 0.030, 3.03), (a + 0.030, 3.03), 2), 0.060)
    s.ribbon(shade, line((c - 0.17, 3.36), (c + 0.17, 3.36), 4), 0.120, h=0.004)
    s.solid(fit, c, 3.36, 0.26, 0.032, 0.024, r=0.012)
    for dy in (-0.75, 0.75):                           # 洩壓活門
        s.ribbon(shade, round_rect(c + dy - 0.14, c + dy + 0.14, 3.62, 3.80, 0.02, 0.02, 0.4, 0.05, 3), 0.008, closed=True)
    s.solid(fit, c, 2.775, y1 - y0 - 0.10, 0.045, 0.008, r=0.010)
    s.ribbon(shade, round_rect(y0 - 0.42, y0 - 0.14, 3.30, 3.62, 0.03, 0.03, 0.4, 0.05, 3), 0.008, closed=True)   # 艙門控制面板
# 散貨艙門（右側，沿用貼圖上的位置）
s.ribbon(shade, round_rect(-16.35, -15.40, 3.05, 4.05, 0.08, 0.08, 0.4, 0.05), 0.014, closed=True)
s.ribbon(shade, line((-16.00, 3.50), (-15.75, 3.50), 3), 0.090, h=0.004)
s.solid(fit, -15.875, 3.50, 0.19, 0.028, 0.022, r=0.011)
for i in range(3):
    s.solid(fit, -16.15 + 0.275 * i, 4.10, 0.12, 0.040, 0.020, r=0.010)
added = new_part('Door_Seams', 'M_SLX_SlotShade', shade) + new_part('Door_Fittings', 'M_SLX_Titanium', fit)

# ---------------------------------------------------------------------------
# 3. 發動機短艙細節（掛在發動機樞軸下，跟著機翼彎曲）
# ---------------------------------------------------------------------------
INLET, REAR = 6.62, 4.02                               # 進氣道接縫、風扇整流罩後緣（後方是反推套筒）
for tag, side in (('L', -1), ('R', 1)):
    c = Cowl(bvh([f'Engine6_Cowl_{tag}']), side)
    sh, ti, wh = Mesh(), Mesh(), Mesh()
    ring = [(INLET, 360 * i / 120) for i in range(120)]
    c.ribbon(sh, ring, 0.012, closed=True)
    c.ribbon(sh, line((INLET, 180), (REAR, 180), 24), 0.014)                           # 底部對開縫
    for a in (-19, 19):                                                               # 吊架兩側鉸鏈線
        c.ribbon(sh, line((INLET, a), (REAR, a), 24), 0.010)
    for i in range(4):                                                                # 鉸鏈
        for a in (-19, 19):
            c.solid(ti, 4.35 + 0.65 * i, a, 0.17, 0.050, 0.012, r=0.012)
    for i in range(5):                                                                # 底部卡扣
        y = 4.25 + 0.52 * i
        c.ribbon(sh, round_rect(y - 0.085, y + 0.085, 180 - 1.7, 180 + 1.7, 0.02, 0.6, 0.4, 1.0, 3), 0.007, closed=True)
        c.solid(ti, y, 180, 0.13, 0.055, 0.007, r=0.010)
    # 滑油檢查門（外側偏下）、起動機活門檢修蓋（內側偏下）
    for a0, a1, y0, y1 in ((116, 131, 4.75, 5.20), (-134, -122, 5.35, 5.70)):
        c.ribbon(sh, round_rect(y0, y1, a0, a1, 0.04, 1.2, 0.4, 1.5), 0.009, closed=True)
        for y in (y0 + 0.10, y1 - 0.10):
            c.solid(ti, y, a1 - 1.6 if a0 > 0 else a0 + 1.6, 0.060, 0.030, 0.005, r=0.008)
    # 進氣道外表的面板縫與後緣防磨條
    for a in (90, 180, 270):
        c.ribbon(sh, line((INLET, a), (7.30, a), 10), 0.009)
    # 底部排放桅
    p, u, v, n = c.frame(4.18, 171)
    ti.box(p + n * 0.055, u, v, n, 0.115, 0.022, 0.13, taper=0.75)
    # 內側渦流片（薄翼形板，前緣後掠）
    rows = []
    N = 14
    for i in range(N + 1):
        t = i / N
        y = 6.05 - 1.15 * t                            # 由前往後
        hgt = 0.30 * min(1.0, t / 0.62) ** 0.85 * (1 - 0.25 * max(0.0, (t - 0.8) / 0.2))
        p, u, v, n = c.frame(y, -48)
        th = 0.012 * math.sin(math.pi * min(1.0, 0.08 + 0.92 * t) ** 0.7) + 0.003
        rows.append([p - n * 0.02 + v * (th + 0.006), p + n * hgt * 0.55 + v * th, p + n * max(hgt, 0.004) + v * 0.002,
                     p + n * max(hgt, 0.004) - v * 0.002, p + n * hgt * 0.55 - v * th, p - n * 0.02 - v * (th + 0.006)])
    wh.grid(rows)
    wh.cap(rows[0])
    wh.cap(rows[-1], flip=True)
    pivot = OBJ[f'{P}Engine6_Cowl_{tag}'].parent
    added += new_part(f'Engine6_CowlSeams_{tag}', 'M_SLX_SlotShade', sh, pivot)
    added += new_part(f'Engine6_CowlFittings_{tag}', 'M_SLX_Titanium', ti, pivot)
    added += new_part(f'Engine6_Strake_{tag}', 'M_SLX_PearlWhite', wh, pivot)
print(f'[v20] 新增 {added} 三角面、機身減少 {n0 - tris(fus)}')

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
print('[v20] 完成', DST_BLEND, DST_GLB)
