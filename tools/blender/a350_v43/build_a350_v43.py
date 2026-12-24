# A350-1000 v43（精細化 F49）：頂板重新排版並重建操作件。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v43.py -- <參數>）：
#   python -I build_a350_v43.py <v42 .blend> <輸出 v43 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#   字型資料夾要有 Inter-SemiBold.otf（SIL OFL 1.1，只烘進貼圖）
#
# 以 v42 為底，只動頂板：
#   1. 頂板貼圖換成 v43 版面（overhead_layout_v43.py；尺寸不變，貼圖記憶體不變）。
#   2. SLX_A350_Cockpit_Overhead_Buttons：依版面重建按鍵與滅火按鍵，頂面 UV 對回頂板貼圖。
#   3. SLX_A350_Cockpit_Overhead_Knobs：依版面重建旋鈕、撥動開關、護蓋與滅火按鍵護框。
#   4. 新建的面重算環境遮蔽頂點色（算法與 v25 相同）。
#   5. 前窗上方兩片收起的遮陽板：原本是平板，改為圓角板、包邊、滑軌、鎖緊旋鈕與拉片（在 SLX_A350_Cockpit_Shell）。
# 節點名稱、材質名稱與頂板外殼不變。尺寸與排列為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v02'))
import a350_shape as S  # noqa: E402
import overhead_layout_v43 as OL  # noqa: E402
CT = OL.TX.CT

PREFIX = 'SLX_A350_Cockpit_'
EYE = Vector((-0.52, 31.95, 5.71))          # 遊戲機長眼位（F45 起）
PB_H, FIRE_H = 0.0025, 0.0060               # 按鍵、滅火按鍵凸出面板
GUARD_H = 0.0060                            # 護蓋側框高度
RED_GUARDS = {'COMMAND', 'RAT MAN ON', 'EMER GEN', 'JETTISON', 'RAM AIR', 'DITCHING', 'DRIVE 1', 'DRIVE 2', 'FWD AGENT', 'AFT AGENT'}
CAPTION_VISIBLE_MIN = 0.90
SHELL_INSET = 0.05                          # 內壁離機身外表面（與 v03 相同）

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


# ---------------------------------------------------------------------------
# 1. 頂板平面：版面公尺座標（左上原點，下＝機頭）→ 世界座標
# ---------------------------------------------------------------------------
ovhd = OBJ[PREFIX + 'Overhead']
panel_mat = MAT['M_SLX_Cockpit_Ovhd_v08']
slot = list(ovhd.data.materials).index(panel_mat)
corners = [ovhd.matrix_world @ ovhd.data.vertices[i].co for p in ovhd.data.polygons if p.material_index == slot for i in p.vertices]
y_fwd, y_aft = max(p.y for p in corners), min(p.y for p in corners)
z_of = {y: sum(p.z for p in corners if abs(p.y - y) < 1e-4) / sum(abs(p.y - y) < 1e-4 for p in corners) for y in (y_fwd, y_aft)}
ORIGIN = Vector((min(p.x for p in corners), y_aft, z_of[y_aft]))          # 左後角＝版面原點
DOWN = (Vector((ORIGIN.x, y_fwd, z_of[y_fwd])) - ORIGIN)
if abs(DOWN.length - OL.H) > 0.002 or abs(max(p.x for p in corners) - ORIGIN.x - OL.W) > 0.002:
    raise SystemExit('頂板尺寸與版面不符')
DOWN.normalize()
OUT = X.cross(DOWN).normalized()
OUT = OUT if OUT.z < 0 else -OUT                                           # 朝下＝朝向駕駛艙
if max(abs((p - ORIGIN).dot(OUT)) for p in corners) > 0.001:
    raise SystemExit('頂板不是平面')


def at(x, y, h=0.0):
    return ORIGIN + X * x + DOWN * y + OUT * h


# UV 核對：既有頂板面的 UV 必須與版面換算一致，否則按鍵會與貼圖錯位
uvs = ovhd.data.uv_layers.active.data
for p in ovhd.data.polygons:
    if p.material_index != slot:
        continue
    for li in p.loop_indices:
        d = ovhd.matrix_world @ ovhd.data.vertices[ovhd.data.loops[li].vertex_index].co - ORIGIN
        if (uvs[li].uv - Vector(OL.uv(d.dot(X), d.dot(DOWN)))).length > 0.002:
            raise SystemExit('頂板 UV 與版面不符')

controls = [c for panel in OL.layout() for row in panel[5] for c in row]


# ---------------------------------------------------------------------------
# 2. 按鍵（頂板貼圖）
# ---------------------------------------------------------------------------
def fresh(name):
    """清空既有網格的面，保留物件、材質與頂點色設定。"""
    ob = OBJ[PREFIX + name]
    ed = Editor.__new__(Editor)
    ed.ob, ed.inv, ed.bm = ob, ob.matrix_world.inverted(), bmesh.new()
    ed.uv = ed.bm.loops.layers.uv.new(ob.data.uv_layers.active.name)
    ed.mat = ed.old_faces = ed.added = 0
    return ed


ed = fresh('Overhead_Buttons')
rot3 = ed.ob.matrix_world.to_3x3()


def key(cx, cy, hx, hy, h, cut=0.0018, bevel=0.0008, inset=0.0022):
    """截角矩形按鍵；頂面 UV 對回貼圖，側面取框內的本體色。"""
    def outline(d):
        a, b = hx - d, hy - d
        return [(-a + cut, -b), (a - cut, -b), (a, -b + cut), (a, b - cut), (a - cut, b), (-a + cut, b), (-a, b - cut), (-a, -b + cut)]
    lo, hi = outline(0.0), outline(bevel)

    def face(pts, uv, want):
        f = ed.bm.faces.new([ed.bm.verts.new(ed.inv @ p) for p in pts])
        for lp, q in zip(f.loops, uv):
            lp[ed.uv].uv = q
        f.normal_update()
        if (rot3 @ f.normal).dot(want) < 0:
            f.normal_flip()
        ed.added += len(pts) - 2

    face([at(cx + x, cy + y, h) for x, y in hi], [OL.uv(cx + x, cy + y) for x, y in hi], OUT)
    body = OL.uv(cx - hx + inset, cy - hy + inset + 0.0006)
    for k in range(8):
        j = (k + 1) % 8
        face([at(cx + lo[k][0], cy + lo[k][1]), at(cx + lo[j][0], cy + lo[j][1]), at(cx + hi[j][0], cy + hi[j][1], h), at(cx + hi[k][0], cy + hi[k][1], h)],
             [body] * 4, X * (lo[k][0] + lo[j][0]) + DOWN * (lo[k][1] + lo[j][1]))


for kind, cap, opt, cx, cy in controls:
    if kind in ('pb', 'guard', 'fire'):
        w, h = OL.SIZE[kind]
        key(cx, cy, w / 2, h / 2, FIRE_H if kind == 'fire' else PB_H)
print(f'[v43] 按鍵 {sum(c[0] in ("pb", "guard", "fire") for c in controls)} 顆，{ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 3. 旋鈕、撥動開關、護蓋（座艙圖集色塊）
# ---------------------------------------------------------------------------
ed = fresh('Overhead_Knobs')
for kind, cap, opt, cx, cy in controls:
    o = at(cx, cy)
    if kind == 'rot':
        stops, pos = opt
        a = math.radians(OL.stop_angles(len(stops))[pos])
        fwd = X * math.sin(a) - DOWN * math.cos(a)                          # 指標方向
        side = fwd.cross(OUT)
        ed.loft(stack(o, side, fwd, OUT, [(0.0, circle(0.0150, 24)), (0.0025, circle(0.0150, 24)), (0.0032, circle(0.0142, 24))]), 'bezel', caps=(False, True))
        # 握柄：圓底加一道長條把手，指標在把手頂面
        ed.loft(stack(o, side, fwd, OUT, [(0.0030, circle(0.0112, 20)), (0.0068, circle(0.0106, 20)), (0.0074, circle(0.0098, 20))]), 'knob', caps=(False, True))
        ed.loft(stack(o, side, fwd, OUT, [(0.0070, rrect(0.0036, 0.0118, 0.0016, 2)), (0.0125, rrect(0.0030, 0.0112, 0.0014, 2)),
                                          (0.0131, rrect(0.0024, 0.0106, 0.0012, 2))]), 'knob', smooth=False, caps=(False, True))
        ed.loft(stack(o + fwd * 0.0062, side, fwd, OUT, [(0.0130, rect(0.0009, 0.0040)), (0.0134, rect(0.0009, 0.0040))]), 'white', smooth=False, caps=(False, True))
    elif kind == 'tog':
        a = math.radians(24 if opt[2] else -24)                             # 正＝撥向上方（機尾）
        axis = (OUT * math.cos(a) - DOWN * math.sin(a)).normalized()
        v = axis.cross(X)
        ed.loft(stack(o, X, DOWN, OUT, [(0.0, circle(0.0066, 6)), (0.0022, circle(0.0066, 6)), (0.0026, circle(0.0060, 6))]), 'metal', smooth=False, caps=(False, True))
        ed.loft(stack(o, X, DOWN, OUT, [(0.0024, circle(0.0046, 16)), (0.0052, circle(0.0044, 16)), (0.0060, circle(0.0036, 16))]), 'metal', caps=(False, True))
        ed.loft(stack(o + OUT * 0.0030, X, v, axis, [(0.0010, circle(0.0019, 12)), (0.0110, circle(0.0027, 12)), (0.0140, circle(0.0029, 12)),
                                                     (0.0154, circle(0.0023, 12)), (0.0160, circle(0.0010, 12))]), 'metal', caps=(False, True))
    elif kind in ('guard', 'fire'):
        hx, hy = OL.SIZE[kind][0] / 2 + 0.0022, OL.SIZE[kind][1] / 2 + 0.0018
        color = 'red' if cap in RED_GUARDS else 'trim_dark'
        height = GUARD_H if kind == 'guard' else FIRE_H + 0.0020
        for s in (-1, 1):                                                   # 兩側立框；機尾側只留矮橫桿，避免擋住標字
            ed.loft(stack(o + X * (s * hx), X, DOWN, OUT, [(0.0, rect(0.0011, hy)), (height - 0.0008, rect(0.0011, hy)), (height, rect(0.0006, hy - 0.0008))]),
                    color, smooth=False, caps=(False, True))
        ed.loft(stack(o + DOWN * hy, X, DOWN, OUT, [(0.0, rect(hx, 0.0011)), (height - 0.0008, rect(hx, 0.0011)), (height, rect(hx - 0.0004, 0.0006))]),
                color, smooth=False, caps=(False, True))
        ed.loft(stack(o - DOWN * hy, X, DOWN, OUT, [(0.0, rect(hx, 0.0009)), (0.0012, rect(hx, 0.0009))]), color, smooth=False, caps=(False, True))
n = {k: sum(c[0] == k for c in controls) for k in ('rot', 'tog', 'guard', 'fire')}
print(f'[v43] 旋鈕 {n["rot"]}、撥動開關 {n["tog"]}、護蓋 {n["guard"]}、滅火按鍵 {n["fire"]}，{ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 4. 遮陽板（內壁參數式與 v16 相同；y＝機身縱向、s＝沿截面的公尺數、h＝離內壁高度）
# ---------------------------------------------------------------------------
fus = S.Fuselage(os.path.join(os.path.dirname(HERE), 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
PERI = fus.perimeter(32.0)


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


Y0, Y1 = 32.03, 32.20
S0, S1 = 0.445 * PERI, 0.482 * PERI
shell = OBJ[PREFIX + 'Shell']
ed = Editor(shell)
# 舊的遮陽板與兩個夾座：整個相連區塊都落在原位置的範圍內才刪
box = [wall(y, S0 + (S1 - S0) * k / 10, h) for y in (Y0, Y1) for k in range(11) for h in (0.0, 0.03)]
box = [Vector((abs(p.x), p.y, p.z)) for p in box]
lo, hi = [min(p[i] for p in box) - 0.004 for i in range(3)], [max(p[i] for p in box) + 0.004 for i in range(3)]
left, drop, parts_found = set(ed.bm.verts), [], 0
while left:
    todo, island = [left.pop()], []
    while todo:
        v = todo.pop()
        island.append(v)
        for e in v.link_edges:
            w = e.other_vert(v)
            if w in left:
                left.discard(w)
                todo.append(w)
    pts = [shell.matrix_world @ v.co for v in island]
    if all(lo[0] <= abs(p.x) <= hi[0] and lo[1] <= p.y <= hi[1] and lo[2] <= p.z <= hi[2] for p in pts):
        drop += island
        parts_found += 1
print(f'[v43] 刪除舊遮陽板 {parts_found} 個區塊、{len({f for v in drop for f in v.link_faces})} 面')
if not drop:
    raise SystemExit('找不到舊遮陽板')
bmesh.ops.delete(ed.bm, geom=drop, context='VERTS')
ed.bm.faces.ensure_lookup_table()
shell_first = len(ed.bm.faces)


def both(rings, swatch, **kw):
    """左右對稱各建一份。"""
    for sx in (1, -1):
        ed.loft([[Vector((p.x * sx, p.y, p.z)) for p in ring] for ring in rings], swatch, **kw)


def local(y, s, h):
    """內壁局部座標：原點、U（往前）、V（沿截面往中線）、N（往座艙內）。"""
    nn = -surf_normal(y, s / PERI)
    u = wall(y + 0.01, s) - wall(y - 0.01, s)
    u = (u - nn * u.dot(nn)).normalized()
    v = nn.cross(u)
    if v.dot(wall(y, s + 0.01) - wall(y, s - 0.01)) < 0:
        v = -v
    return wall(y, s, h), u, v, nn


CORNER, H0, H1 = 0.030, 0.020, 0.025
ys, ye = Y0, Y1 - 0.022                                                     # 前緣留給滑軌


def extent(s):
    """圓角板在 s 處的前後範圍。"""
    d = min(s - S0, S1 - s)
    cut = CORNER - math.sqrt(max(0.0, CORNER ** 2 - (CORNER - d) ** 2)) if d < CORNER else 0.0
    return ys + cut, ye - cut


stations = sorted({S0 + CORNER * (1 - math.cos(math.pi / 2 * k / 6)) for k in range(7)} | {S1 - CORNER * (1 - math.cos(math.pi / 2 * k / 6)) for k in range(7)}
                  | {S0 + CORNER + (S1 - S0 - 2 * CORNER) * k / 12 for k in range(13)})
plate = []
for s_ in stations:
    a, b = extent(s_)
    a, b = (a, b) if b - a > 0.004 else ((a + b) / 2 - 0.002, (a + b) / 2 + 0.002)
    line = [a + (b - a) * k / 6 for k in range(7)]
    plate.append([wall(y, s_, H1) for y in line] + [wall(y, s_, H0) for y in reversed(line)])
both(plate, 'bezel', smooth=False)


def tube(path, r, n=10, closed=True):
    rings, up = [], None
    for i, p in enumerate(path):
        a, b = (path[i - 1], path[(i + 1) % len(path)]) if closed else (path[max(i - 1, 0)], path[min(i + 1, len(path) - 1)])
        t = (b - a).normalized()
        up = t.orthogonal() if up is None else up - t * up.dot(t)
        up.normalize()
        e = t.cross(up)
        rings.append([p + (up * math.cos(q) + e * math.sin(q)) * r for q in (2 * math.pi * k / n for k in range(n))])
    return rings


# 包邊：沿外緣一圈
edge = [(extent(s_)[0], s_) for s_ in stations] + [(extent(s_)[1], s_) for s_ in reversed(stations)]
loop = [edge[0]]
for q in edge[1:]:
    if math.hypot(q[0] - loop[-1][0], q[1] - loop[-1][1]) > 0.002:
        loop.append(q)
dense = []
for a, b in zip(loop, loop[1:] + loop[:1]):
    m = max(1, round(math.hypot(b[0] - a[0], b[1] - a[1]) / 0.03))
    dense += [(a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m) for k in range(m)]
path = [wall(y, s_, (H0 + H1) / 2) for y, s_ in dense]
both(tube(path, 0.0042, 8), 'trim_dark', closed=True)
# 滑軌與兩端支座
rail_y = Y1 - 0.004
rail = [wall(rail_y, S0 - 0.006 + (S1 - S0 + 0.012) * k / 14, 0.024) for k in range(15)]
both(tube(rail, 0.0045, 10, closed=False), 'metal')
for s_ in (S0 - 0.002, (S0 + S1) / 2, S1 + 0.002):
    o, u, v, nn = local(rail_y, s_, -0.002)
    both(stack(o, u, v, nn, [(0.0, rrect(0.0085, 0.0075, 0.002, 2)), (0.028, rrect(0.0075, 0.0060, 0.002, 2)), (0.031, rrect(0.0060, 0.0045, 0.0015, 2))]),
         'trim_dark', smooth=False, caps=(False, True))
# 吊臂：滑座、連到板子的短臂、鎖緊旋鈕
for s_ in (S0 + 0.075, S1 - 0.075):
    o, u, v, nn = local(rail_y, s_, 0.0165)
    both(stack(o, u, v, nn, [(0.0, rrect(0.0080, 0.0130, 0.003, 3)), (0.0140, rrect(0.0080, 0.0130, 0.003, 3)), (0.0155, rrect(0.0068, 0.0118, 0.003, 3))]),
         'metal', smooth=False)
    o, u, v, nn = local(rail_y - 0.028, s_, H1 - 0.0010)
    both(stack(o, u, v, nn, [(0.0, rrect(0.0260, 0.0085, 0.003, 3)), (0.0045, rrect(0.0260, 0.0085, 0.003, 3)), (0.0052, rrect(0.0252, 0.0077, 0.003, 3))]),
         'metal', smooth=False)
    o, u, v, nn = local(rail_y - 0.040, s_, H1 + 0.0035)
    both(stack(o, u, v, nn, [(0.0, circle(0.0095, 16)), (0.0085, circle(0.0095, 16)), (0.0100, circle(0.0080, 16))]), 'knob')
# 拉片
o, u, v, nn = local(ys - 0.004, (S0 + S1) / 2, H0 + 0.0005)
both(stack(o, u, v, nn, [(0.0, rrect(0.0090, 0.0260, 0.004, 3)), (0.0040, rrect(0.0090, 0.0260, 0.004, 3))]), 'trim_dark', smooth=False)
print(f'[v43] 遮陽板 {ed.finish()} 三角面')


# ---------------------------------------------------------------------------
# 5. 檢查：標字從機長眼位看得到；操作件沒有伸進座椅或側牆
# ---------------------------------------------------------------------------
bpy.context.view_layer.update()
def tree_of(names, first=None):
    verts, faces = [], []
    for name in names:
        o = OBJ[PREFIX + name]
        off = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        faces += [[off + i for i in p.vertices] for p in o.data.polygons
                  if first is None or p.index >= first]
    return BVHTree.FromPolygons(verts, faces)


parts = tree_of(['Overhead_Buttons', 'Overhead_Knobs'])
seen = total = 0
worst = []
for kind, cap, opt, cx, cy in controls:
    if kind not in OL.CAPTION_DY:
        continue
    half, got = min(0.014, len(cap) * 0.0016), 0
    for i in range(7):
        p = at(cx + half * (i - 3) / 3, cy + OL.CAPTION_DY[kind], 0.0002)
        d = EYE - p
        got += parts.ray_cast(p, d.normalized(), d.length)[0] is None
    seen += got
    total += 7
    if got < 5:
        worst.append(f'{cap}({got}/7)')
print(f'[v43] 標字從機長眼位可見 {seen / total:.0%}；較差：{"、".join(worst) or "無"}')
if seen / total < CAPTION_VISIBLE_MIN:
    raise SystemExit('標字被操作件擋住過多')
for other in ('Seat_L', 'Seat_R', 'Shell', 'MainPanel'):
    if parts.overlap(tree_of([other])):
        raise SystemExit(f'頂板操作件與 {other} 重疊')

# ---------------------------------------------------------------------------
# 6. 環境遮蔽頂點色（算法與 v25 相同）
# ---------------------------------------------------------------------------
NEAR, RAYS = 0.60, 96
SKIP = {'Annunciators', 'Windshield', 'FlapLever', 'GearLever', 'SpeedbrakeLever', 'ThrustLever_L', 'ThrustLever_R', 'Sidestick_L',
        'Sidestick_R', 'RudderPedals'}
tree = tree_of([o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX)
                and o.name[len(PREFIX):] not in SKIP])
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


for name, start in (('Overhead_Buttons', 0), ('Overhead_Knobs', 0), ('Shell', shell_first)):
    ob = OBJ[PREFIX + name]
    me, rot = ob.data, ob.matrix_world.to_3x3()
    ca = me.color_attributes.get('AO') or me.color_attributes.new('AO', 'BYTE_COLOR', 'CORNER')
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = list(me.color_attributes).index(ca)
    normals, cache = me.corner_normals, {}
    for li in (i for poly in me.polygons if poly.index >= start for i in poly.loop_indices):
        lp = me.loops[li]
        p = ob.matrix_world @ me.vertices[lp.vertex_index].co
        nn = (rot @ normals[li].vector).normalized()
        k = tuple(round(c, 3) for c in (*p, *nn))
        if k not in cache:
            cache[k] = shade(p, nn)
        ca.data[li].color = (cache[k],) * 3 + (1.0,)
    q = sorted(cache.values())
    print(f'[v43] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')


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


base, emis = OL.build(FONT_DIR, TEX_DIR)
swap_images('M_SLX_Cockpit_Ovhd_v08', {'T_SLX_Cockpit_Ovhd_v34_BaseColor': (base, False), 'T_SLX_Cockpit_Ovhd_v34_Emissive': (emis, False)})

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
print('[v43] 完成', DST_BLEND, DST_GLB)
