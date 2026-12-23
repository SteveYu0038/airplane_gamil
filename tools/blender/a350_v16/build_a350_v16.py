# A350-1000 v16（精細化 F19）：駕駛艙內壁、窗框與後隔艙壁。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v16.py -- <參數>）：
#   python -I build_a350_v16.py <v15 .blend> <輸出 v16 .blend> <貼圖資料夾> <輸出 .glb>
#
# v03 起內壁是單色曲面，窗開口沒有框，後隔艙壁只有一圈門框。v16 在既有網格上加面
# （不新增物件、不加貼圖；左側建形、右側鏡像）：
#   Cockpit_Shell：六片窗的窗框與黑色膠條、內飾板分割縫、遮陽簾軌、側窗上方把手、收起的遮陽板、
#                  出風口、閱讀燈、喇叭格柵。
#   Cockpit_Floor_Walls：駕駛艙門（門框、把手、鉸鏈、觀察孔、下方通氣格柵）、置物櫃、
#                  收合的觀察員座椅、滅火器。
# 內壁座標沿用 v02／v03 的機身參數式 (y, t)；建置時先核對公式與現有內壁網格一致，不一致就中止。
# 位置與尺寸為遊戲用推估（需驗證）。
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
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v02'))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import a350_shape as S  # noqa: E402
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)       # v11 圖集已含此色塊（第 13 格）
SHELL_INSET = 0.05                                     # 與 v03 相同
Y_BULK = 30.055                                        # 後隔艙壁表面
FLOOR = 4.45
SPLIT = 0.05                                           # 分割縫離窗邊的最小距離

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
PERI = fus.perimeter(32.0)                             # t → 公尺的換算（v03 SCALE_T）


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    u = (CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    v = 1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    return u, v


def surf_normal(y, t):
    """機身外表面法線（朝外），同 v03。"""
    e = 1e-3
    p = Vector(fus.point(y, t))
    a = Vector(fus.point(y + e, t)) - Vector(fus.point(y - e, t))
    b = Vector(fus.point(y, t + e)) - Vector(fus.point(y, t - e))
    n = a.cross(b).normalized()
    return -n if n.dot(Vector((p.x, 0, p.z - 5.0))) < 0 else n


def wall(y, s, h=0.0):
    """內壁上的點；s＝t × PERI（公尺），h 為往座艙內的高度。"""
    t = s / PERI
    return Vector(fus.point(y, t)) - surf_normal(y, t) * (SHELL_INSET + h)


def frame(y, s):
    """內壁局部座標：原點、U（往前）、V（沿截面往上）、N（往座艙內）。"""
    n = -surf_normal(y, s / PERI)
    u = wall(y + 0.01, s) - wall(y - 0.01, s)
    u = (u - n * u.dot(n)).normalized()
    v = n.cross(u)
    if v.dot(wall(y, s + 0.01) - wall(y, s - 0.01)) < 0:
        v = -v
    return wall(y, s), u, v, n


class Editor:
    """在既有網格上加面；所有形狀先建左側，mirror 時同時建右側。"""

    def __init__(self, ob):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active
        self.mat = list(ob.data.materials).index(MAT['M_SLX_Cockpit_v05'])
        self.count = {}

    def _face(self, verts, swatch, smooth):
        f = self.bm.faces.new(verts)
        f.smooth = smooth
        f.material_index = self.mat
        for loop in f.loops:
            loop[self.uv].uv = swatch_uv(swatch)
        return f

    def loft(self, label, rings, swatch, smooth=True, closed=False, pick=None, mirror=True):
        """連接同點數的封閉截面；closed＝首尾相接。面一律封閉，法線由 recalc 朝外。"""
        for sx in ((1, -1) if mirror else (1,)):
            vr = [[self.bm.verts.new(self.inv @ Vector((p.x * sx, p.y, p.z))) for p in ring] for ring in rings]
            n, faces = len(rings[0]), []
            for a, b in list(zip(vr[:-1], vr[1:])) + ([(vr[-1], vr[0])] if closed else []):
                for k in range(n):
                    k2 = (k + 1) % n
                    faces.append(self._face([a[k], a[k2], b[k2], b[k]], pick(k) if pick else swatch, smooth))
            if not closed:
                faces += [self._face(ring if smooth is False else
                                     [self.bm.verts.new(v.co) for v in ring], swatch, False) for ring in (vr[0], vr[-1])]
            bmesh.ops.recalc_face_normals(self.bm, faces=faces)
            self.count[label] = self.count.get(label, 0) + sum(len(f.verts) - 2 for f in faces)

    def box(self, label, o, axes, half, swatch, chamfer=0.002, mirror=True):
        """底面中心在 o 的倒角方塊，往 N 長出 2 × half[2]。"""
        u, v, n = axes
        hu, hv, hn = half
        rings = [[o + u * (a * (hu - d)) + v * (b * (hv - d)) + n * z
                  for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                 for z, d in ((0, 0), (2 * hn - chamfer, 0), (2 * hn, chamfer))]
        self.loft(label, rings, swatch, smooth=False, mirror=mirror)

    def lathe(self, label, o, axes, prof, swatch, n=24, mirror=True, pick=None):
        """繞 N 軸的迴轉體；prof：[(半徑, 高度)]，由底到頂。"""
        u, v, nn = axes
        rings = [[o + (u * math.cos(q) + v * math.sin(q)) * r + nn * z
                  for q in (2 * math.pi * k / n for k in range(n))] for r, z in prof]
        self.loft(label, rings, swatch, mirror=mirror)

    def tube(self, label, pts, r, swatch, n=10, mirror=True):
        rings = []
        ref = None
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            ref = d.orthogonal() if ref is None else ref - d * ref.dot(d)
            ref.normalize()
            e = d.cross(ref)
            rings.append([p + (ref * math.cos(q) + e * math.sin(q)) * r for q in (2 * math.pi * k / n for k in range(n))])
        self.loft(label, rings, swatch, mirror=mirror)

    def strip(self, label, path, width, h, swatch):
        """貼著內壁的薄片（單面，法線朝座艙）。path：[(y, s)]。"""
        for (y0, s0), (y1, s1) in zip(path[:-1], path[1:]):
            d = math.hypot(y1 - y0, s1 - s0)
            py, ps = -(s1 - s0) / d * width / 2, (y1 - y0) / d * width / 2
            q = [wall(y0 - py, s0 - ps, h), wall(y1 - py, s1 - ps, h), wall(y1 + py, s1 + ps, h), wall(y0 + py, s0 + ps, h)]
            nn = -surf_normal((y0 + y1) / 2, (s0 + s1) / 2 / PERI)
            for sx in (1, -1):
                f = self._face([self.bm.verts.new(self.inv @ Vector((p.x * sx, p.y, p.z))) for p in q], swatch, False)
                f.normal_update()
                if f.normal.dot(Vector((nn.x * sx, nn.y, nn.z))) < 0:
                    f.normal_flip()
                self.count[label] = self.count.get(label, 0) + 2

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        for k, v in self.count.items():
            print(f'[v16] {self.ob.name.replace(PREFIX, "")}／{k}：{v} 三角面')
        return sum(self.count.values())


# ---------------------------------------------------------------------------
# 0. 核對內壁公式
# ---------------------------------------------------------------------------
shell_ob = OBJ[PREFIX + 'Shell']
_bm = bmesh.new()
_bm.from_mesh(shell_ob.data)
_bm.transform(shell_ob.matrix_world)
bvh = BVHTree.FromBMesh(_bm)
_bm.free()
worst = 0.0
for y, t in ((30.3, 0.36), (31.32, 0.30), (31.32, 0.40), (31.8, 0.45), (32.3, 0.30), (32.3, 0.37), (33.5, 0.35)):
    worst = max(worst, bvh.find_nearest(wall(y, t * PERI))[3])
print(f'[v16] 內壁公式與網格最大差 {worst * 1000:.2f} mm')
if worst > 0.004:
    raise SystemExit('內壁公式與現有網格不一致')

# ---------------------------------------------------------------------------
# 1. 窗框
# ---------------------------------------------------------------------------
panes = {k: [(y, t * PERI) for y, t in p] for k, p in S.make_cockpit_panes(fus).items()}
S_MID = 0.5 * PERI


def rounded(poly, r_max=0.05, cut_max=0.022, step=0.03):
    """多邊形倒圓角並加密；圓角切掉的深度不超過 cut_max，確保窗框仍蓋住開口尖角。"""
    n, out = len(poly), []
    corners = []
    for i in range(n):
        p, a, b = Vector(poly[i]), Vector(poly[i - 1]), Vector(poly[(i + 1) % n])
        da, db = (a - p).normalized(), (b - p).normalized()
        half = math.acos(max(-1, min(1, da.dot(db)))) / 2
        r = min(r_max, cut_max / (1 / math.sin(half) - 1))
        c = p + (da + db).normalized() * (r / math.sin(half))
        q0, q1 = p + da * (r / math.tan(half)), p + db * (r / math.tan(half))
        a0, a1 = math.atan2(*(q0 - c).yx), math.atan2(*(q1 - c).yx)
        d = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        corners.append([c + Vector((math.cos(a0 + d * k / 6), math.sin(a0 + d * k / 6))) * r for k in range(7)])
    for i in range(n):
        out += corners[i]
        p, q = corners[i][-1], corners[(i + 1) % n][0]
        m = max(1, int((q - p).length / step))
        out += [p.lerp(q, k / m) for k in range(1, m)]
    return out


def offset_loops(loop):
    """每點的外法線（參數平面）。"""
    area = sum(a.x * b.y - b.x * a.y for a, b in zip(loop, loop[1:] + loop[:1]))
    sg = 1 if area > 0 else -1
    out = []
    for i in range(len(loop)):
        d = (loop[(i + 1) % len(loop)] - loop[i - 1]).normalized()
        out.append(Vector((d.y, -d.x)) * sg)
    return out


sh = Editor(shell_ob)
# 截面：(離窗邊距離, 高度)；前兩段是黑色膠條
PROFILE = [(-0.004, -0.012), (-0.004, 0.008), (0.003, 0.011), (0.006, 0.013), (0.030, 0.013), (0.036, 0.007),
           (0.036, -0.006)]
for name, poly in panes.items():
    loop = rounded(poly)
    nrm = offset_loops(loop)
    rings = []
    for p, n in zip(loop, nrm):
        ring = []
        for d, h in PROFILE:
            q = p + n * d
            ring.append(wall(q.x, min(q.y, S_MID), h))   # 左右前窗在中線相接
        rings.append(ring)
    sh.loft('窗框', rings, 'trim_dark', smooth=False, closed=True, pick=lambda k: 'black' if k < 3 or k == 6 else 'trim_dark')


def seg_dist(p, a, b):
    ab = b - a
    k = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - a - ab * k).length


def inside(p, poly):
    r = False
    for (x0, y0), (x1, y1) in zip(poly, poly[1:] + poly[:1]):
        if (y0 > p.y) != (y1 > p.y) and p.x < (x1 - x0) * (p.y - y0) / (y1 - y0) + x0:
            r = not r
    return r


def blocked(p):
    return any(inside(p, q) or min(seg_dist(p, Vector(a), Vector(b)) for a, b in zip(q, q[1:] + q[:1])) < SPLIT
               for q in panes.values())


# ---------------------------------------------------------------------------
# 2. 內飾板分割縫
# ---------------------------------------------------------------------------
SEAMS = [
    [(30.10, 0.278), (31.32, 0.290), (32.36, 0.302), (33.0, 0.318)],      # 窗下
    [(30.10, 0.364), (31.32, 0.394), (32.12, 0.425), (32.20, 0.440)],     # 窗上
    [(30.10, 0.452), (32.18, 0.452)],                                     # 頂板旁
    [(31.32, 0.250), (31.32, 0.452)],                                     # 兩片側窗之間
    [(32.36, 0.270), (32.34, 0.332), (32.18, 0.392), (32.12, 0.425)],     # 側窗與前窗之間的柱
    [(30.70, 0.364), (30.70, 0.452)], [(31.90, 0.418), (31.90, 0.452)],
]
for line in SEAMS:
    pts = []
    for (y0, t0), (y1, t1) in zip(line[:-1], line[1:]):
        a, b = Vector((y0, t0 * PERI)), Vector((y1, t1 * PERI))
        m = max(1, int((b - a).length / 0.04))
        pts += [a.lerp(b, k / m) for k in range(m)]
    pts.append(Vector((line[-1][0], line[-1][1] * PERI)))
    run = []
    for p in pts + [None]:
        if p is None or blocked(p):
            if len(run) > 1:
                sh.strip('分割縫', run, 0.005, 0.003, 'trim_dark')
            run = []
        else:
            run.append((p.x, p.y))


# ---------------------------------------------------------------------------
# 3. 遮陽簾軌、把手、遮陽板
# ---------------------------------------------------------------------------
def along(a, b, off, k0, k1, n):
    """沿 a→b 邊往上偏移 off 的點列（參數平面）。"""
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    nn = Vector((-d.y, d.x))
    if nn.y < 0:
        nn = -nn
    return [a.lerp(b, k0 + (k1 - k0) * k / n) + nn * off for k in range(n + 1)]


for key in ('Side1', 'Side2'):
    top = (panes[key][2], panes[key][1])                                  # 後上角 → 前上角
    rail = along(*top, 0.058, 0.02, 0.98, 14)
    sh.tube('遮陽簾軌', [wall(p.x, p.y, 0.020) for p in rail], 0.0045, 'metal')
    for k in (0, 7, 14):
        o, u, v, n = frame(*rail[k])
        sh.box('遮陽簾軌', o - n * 0.002, (u, v, n), (0.009, 0.007, 0.012), 'trim_dark')
grip = along(panes['Side1'][2], panes['Side1'][1], 0.125, 0.18, 0.72, 20)
pts = []
for k, p in enumerate(grip):
    q = min(k, 20 - k) / 4
    pts.append(wall(p.x, p.y, 0.048 * math.sin(math.pi / 2 * min(1.0, q)) - (0.002 if q == 0 else 0)))
sh.tube('把手', pts, 0.011, 'bezel', n=14)
for k in (0, 20):
    o, u, v, n = frame(*grip[k])
    sh.lathe('把手', o - n * 0.002, (u, v, n), [(0.022, 0), (0.022, 0.007), (0.018, 0.010)], 'trim_dark')

# 收起的遮陽板：貼著前窗上方天花板
grid_y = [32.03 + 0.17 * k / 6 for k in range(7)]
s0, s1 = 0.445 * PERI, 0.482 * PERI
rings = []
for y in grid_y:
    ss = [s0 + (s1 - s0) * k / 10 for k in range(11)]
    rings.append([wall(y, s, 0.012) for s in ss] + [wall(y, s, 0.020) for s in reversed(ss)])
sh.loft('遮陽板', rings, 'panel', smooth=False)
for s in (s0 + 0.04, s1 - 0.04):
    o, u, v, n = frame(32.05, s)
    sh.box('遮陽板', o - n * 0.002, (u, v, n), (0.012, 0.016, 0.013), 'metal')

# ---------------------------------------------------------------------------
# 4. 出風口、閱讀燈、喇叭格柵
# ---------------------------------------------------------------------------
o, u, v, n = frame(32.50, 0.340 * PERI)
o -= n * 0.004
sh.lathe('出風口', o, (u, v, n), [(0.052, 0), (0.052, 0.012), (0.046, 0.017), (0.038, 0.017), (0.036, 0.009)], 'bezel', n=28)
for k in range(-2, 3):
    w = math.sqrt(0.035 ** 2 - (k * 0.013) ** 2)
    sh.box('出風口', o + v * (k * 0.013) + n * 0.008, (u, v, n), (w, 0.0022, 0.004), 'trim_dark', 0.0005)
o, u, v, n = frame(31.60, 0.432 * PERI)
o -= n * 0.004
sh.lathe('閱讀燈', o, (u, v, n), [(0.034, 0), (0.034, 0.010), (0.030, 0.014)], 'trim_dark')
aim = (n + u * 0.35 - v * 0.15).normalized()
e1 = aim.cross(v).normalized()
sh.lathe('閱讀燈', o + n * 0.010, (e1, aim.cross(e1), aim), [(0.020, 0), (0.024, 0.012), (0.024, 0.034), (0.021, 0.038)], 'bezel', n=20)
sh.lathe('閱讀燈', o + n * 0.010 + aim * 0.037, (e1, aim.cross(e1), aim), [(0.018, 0), (0.018, 0.0015)], 'white', n=20)
o, u, v, n = frame(30.24, 0.325 * PERI)
o -= n * 0.004
sh.box('喇叭格柵', o, (u, v, n), (0.065, 0.085, 0.007), 'trim_dark', 0.003)
for k in range(-5, 6):
    sh.box('喇叭格柵', o + v * (k * 0.0135) + n * 0.0138, (u, v, n), (0.052, 0.0035, 0.0006), 'black', 0.0003)
added = sh.finish()

# ---------------------------------------------------------------------------
# 5. 後隔艙壁
# ---------------------------------------------------------------------------
fw = Editor(OBJ[PREFIX + 'Floor_Walls'])
AX = (Vector((-1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)))


def bk(label, x, z, hx, hz, d, swatch, base=0.0, chamfer=0.002):
    fw.box(label, Vector((x, Y_BULK + base, z)), AX, (hx, hz, d / 2), swatch, chamfer, mirror=False)


# 門：v03 門框貼片在 y +7 mm、門扇貼片在 +11 mm；這裡的底面埋進壁內
top = FLOOR + 1.95
for x in (-0.425, 0.425):
    bk('駕駛艙門', x, (FLOOR + top) / 2 + 0.02, 0.030, (top - FLOOR) / 2 + 0.02, 0.040, 'trim_dark', chamfer=0.006)
bk('駕駛艙門', 0, top + 0.030, 0.395, 0.030, 0.040, 'trim_dark', chamfer=0.006)
bk('駕駛艙門', 0, 5.90, 0.31, 0.38, 0.020, 'trim', chamfer=0.006)          # 上門板
bk('駕駛艙門', 0, 5.00, 0.31, 0.38, 0.020, 'trim', chamfer=0.006)          # 下門板
for k in range(9):                                                         # 通氣格柵
    bk('駕駛艙門', 0, 4.72 + k * 0.022, 0.20, 0.006, 0.006, 'bezel', base=0.018, chamfer=0.001)
bk('駕駛艙門', 0.345, 5.45, 0.022, 0.075, 0.022, 'metal', chamfer=0.003)    # 把手座與把手
fw.tube('駕駛艙門', [Vector((0.345, Y_BULK + 0.015, 5.47)), Vector((0.345, Y_BULK + 0.060, 5.47)),
                     Vector((0.335, Y_BULK + 0.066, 5.47)), Vector((0.235, Y_BULK + 0.066, 5.47))], 0.009, 'metal', mirror=False)
fw.lathe('駕駛艙門', Vector((0, Y_BULK + 0.016, 6.05)), AX, [(0.018, 0), (0.018, 0.010), (0.013, 0.013)], 'metal', mirror=False)
fw.lathe('駕駛艙門', Vector((0, Y_BULK + 0.028, 6.05)), AX, [(0.010, 0), (0.010, 0.002)], 'black', mirror=False)
for z in (4.75, 5.45, 6.15):                                               # 鉸鏈
    fw.tube('駕駛艙門', [Vector((-0.392, Y_BULK + 0.020, z - 0.05)), Vector((-0.392, Y_BULK + 0.020, z + 0.05))], 0.010,
            'metal', mirror=False)

# 置物櫃（機長後方）：外框＋ 2 × 3 門片與扣
LX, LZ, CW, CH = -1.16, 5.43, 0.52, 0.44
bk('置物櫃', LX, LZ, CW + 0.03, CH * 1.5 + 0.03, 0.030, 'trim_dark', chamfer=0.006)
for i in (-1, 1):
    for j in (-1, 0, 1):
        x, z = LX + i * CW / 2, LZ + j * CH
        bk('置物櫃', x, z, CW / 2 - 0.008, CH / 2 - 0.008, 0.012, 'trim', base=0.028, chamfer=0.005)
        bk('置物櫃', x - i * (CW / 2 - 0.045), z, 0.012, 0.028, 0.008, 'metal', base=0.038, chamfer=0.002)

# 收合的觀察員座椅（副駕駛後方）
JX = 0.86
bk('觀察員座椅', JX, 5.35, 0.235, 0.52, 0.020, 'bezel', chamfer=0.004)
for z, hz, d in ((5.60, 0.24, 0.055), (5.09, 0.22, 0.085)):                 # 椅背、上翻的坐墊
    rings = []
    for dd, m in ((0.0, 0.004), (d - 0.018, 0.0), (d - 0.006, 0.006), (d, 0.022)):
        ring = []
        for q in (2 * math.pi * k / 40 for k in range(40)):
            c, s = math.cos(q), math.sin(q)
            ring.append(Vector((JX + (0.205 - m) * math.copysign(abs(c) ** 0.35, c), Y_BULK + 0.018 + dd,
                                z + (hz - m) * math.copysign(abs(s) ** 0.35, s))))
        rings.append(ring)
    fw.loft('觀察員座椅', rings, 'seat', mirror=False)
for x in (JX - 0.09, JX + 0.09):
    bk('觀察員座椅', x, 5.59, 0.021, 0.20, 0.003, 'black', base=0.0725, chamfer=0.0008)
    bk('觀察員座椅', x, 5.375, 0.019, 0.022, 0.006, 'metal', base=0.0725, chamfer=0.001)

# 滅火器
EX, EY = 1.36, Y_BULK + 0.075
up = (Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)))
bk('滅火器', EX, 5.00, 0.045, 0.22, 0.016, 'metal')
fw.lathe('滅火器', Vector((EX, EY, 4.80)), up, [(0.050, 0), (0.057, 0.010), (0.057, 0.300), (0.048, 0.330), (0.022, 0.350),
                                               (0.020, 0.375)], 'red', n=28, mirror=False)
for z in (4.88, 5.05):
    fw.lathe('滅火器', Vector((EX, EY, z)), up, [(0.0575, 0), (0.0590, 0.001), (0.0590, 0.017), (0.0575, 0.018)], 'metal', n=28, mirror=False)
fw.box('滅火器', Vector((EX, EY + 0.012, 5.172)), up, (0.014, 0.045, 0.010), 'black', 0.003, mirror=False)
fw.box('滅火器', Vector((EX, EY + 0.018, 5.205)), up, (0.011, 0.050, 0.006), 'black', 0.003, mirror=False)
fw.tube('滅火器', [Vector((EX + 0.012, EY, 5.180)), Vector((EX + 0.060, EY + 0.010, 5.170)), Vector((EX + 0.078, EY + 0.012, 5.10)),
                   Vector((EX + 0.076, EY + 0.012, 4.92))], 0.008, 'black', mirror=False)
added += fw.finish()
print(f'[v16] 合計新增 {added} 三角面')

# ---------------------------------------------------------------------------
# 6. 存檔與匯出
# ---------------------------------------------------------------------------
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
    export_materials='EXPORT', export_image_format='AUTO')
print('[v16] 完成', DST_BLEND, DST_GLB)
