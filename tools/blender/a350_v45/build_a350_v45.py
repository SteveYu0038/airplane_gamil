# A350-1000 v45（精細化 F51）：中央台推力桿區重建。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v45.py -- <參數>）：
#   python -I build_a350_v45.py <v44 .blend> <輸出 v45 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#   貼圖資料夾要有 v44 的 T_SLX_Cockpit_Ovhd_v44_*；字型資料夾要有 Inter-SemiBold.otf（SIL OFL 1.1，只烘進貼圖）
#
# 以 v44 為底，只動中央台上表面 y 31.8～32.25，外觀不動：
#   1. 刪除推力桿兩側的弧形擋板，改為三座弧面基座（推力、襟翼、減速板），桿件由滑槽伸出，槽內有毛刷。
#   2. 新節點 SLX_A350_Cockpit_PedestalPlates：貼合弧面的刻度片、停留煞車與方向舵配平面板，標字取自頂板貼圖的
#      空白帶（quadrant_layout_v45.py）；座艙圖集裡的舊標字留白。
#   3. 推力桿、襟翼桿、減速板桿重建。鉸鏈軸心下移到中央台表面以下，讓桿身沿弧面移動；行程不變。
#      襟翼桿與減速板桿的 0 行程改為前傾 20°。
#   4. 新的可動節點 SLX_A350_Cockpit_ParkBrake（_Hinge 繞垂直軸，0＝OFF、−90°＝ON）。
# 尺寸與排列為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import quadrant_layout_v45 as QL  # noqa: E402
CT = QL.CT

PREFIX = 'SLX_A350_Cockpit_'
PED_Z = 4.98                                # 中央台上表面
PLATE_T = 0.0025                            # 平面板厚度
SCALE_H = 0.0006                            # 刻度片離弧面高度
SLOT_D = 0.010                              # 滑槽深度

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


def on_arc(arc, a, x, r):
    """弧面座標 → 世界座標：a 為角度（往後為正）、r 為離軸心距離。"""
    q = math.radians(a)
    return Vector((x, arc['y'] - r * math.sin(q), arc['z'] + r * math.cos(q)))


def radial(a):
    q = math.radians(a)
    return Vector((0, -math.sin(q), math.cos(q)))


def sweep(ed, arc, profile, angs, swatch, closed=True):
    """截面（x, r）沿弧面掃掠。每一段截面各自成片：沿弧面平滑、截面轉折保持銳利。r 為 None＝中央台表面下 2 mm。"""
    def pt(q, a):
        x, r = q
        return on_arc(arc, a, x, (PED_Z - 0.002 - arc['z']) / math.cos(math.radians(a)) if r is None else r)
    uv = swatch_uv(swatch)
    cx = sum(q[0] for q in profile) / len(profile)
    solid = [q[1] for q in profile if q[1] is not None]
    cr = (min(solid) + max(solid)) / 2 - (0.02 if len(solid) < len(profile) else 0)
    faces = []
    for p, q in zip(profile, profile[1:] + (profile[:1] if closed else [])):
        rows = [[ed.bm.verts.new(ed.inv @ pt(k, a)) for k in (p, q)] for a in angs]
        for i, (r0, r1) in enumerate(zip(rows[:-1], rows[1:])):
            faces.append((ed.bm.faces.new([r0[0], r0[1], r1[1], r1[0]]), (angs[i] + angs[i + 1]) / 2, True))
    if closed:
        for a, s in ((angs[0], -1), (angs[-1], 1)):
            faces.append((ed.bm.faces.new([ed.bm.verts.new(ed.inv @ pt(k, a)) for k in profile]), a + s * 2, False))
    rot = ed.ob.matrix_world.to_3x3()
    for f, a, smooth in faces:
        f.normal_update()
        want = ed.ob.matrix_world @ f.calc_center_median() - on_arc(arc, a if smooth else a - math.copysign(4, a), cx, cr)
        if not closed:
            want = radial(a)
        if (rot @ f.normal).dot(want) < 0:
            f.normal_flip()
        f.smooth = smooth
        f.material_index = ed.mat
        for lp in f.loops:
            lp[ed.uv].uv = uv
        ed.added += len(f.verts) - 2


# ---------------------------------------------------------------------------
# 1. 中央台：刪除舊擋板，建三座弧面基座
# ---------------------------------------------------------------------------
ped = OBJ[PREFIX + 'Pedestal']
ed = Editor(ped)
left, drop = set(ed.bm.verts), []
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
    q = [ped.matrix_world @ v.co for v in island]
    if all(0.115 < abs(p.x) < 0.145 and 31.92 < p.y < 32.12 and p.z > PED_Z - 0.001 for p in q):
        drop += island
n_drop = len({f for v in drop for f in v.link_faces})
print(f'[v45] 刪除舊擋板 {n_drop} 面')
if not n_drop:
    raise SystemExit('找不到推力桿舊擋板')
bmesh.ops.delete(ed.bm, geom=drop, context='VERTS')
ed.bm.faces.ensure_lookup_table()
ped_first = len(ed.bm.faces)


def housing(arc, x0, x1, slots, half):
    """弧面基座：滑槽把表面分成幾條；最外側兩條的外緣倒圓。"""
    r = arc['r']
    n = 24
    angs = [-half + 2 * half * k / n for k in range(n + 1)]
    edges = [x0] + [x for s in slots for x in s] + [x1]
    for i, (a, b) in enumerate(zip(edges[::2], edges[1::2])):
        lo = [(a, r - 0.0045), (a + 0.0014, r - 0.0014), (a + 0.0045, r)] if i == 0 else [(a, r - 0.0008), (a + 0.0008, r)]
        hi = [(b - 0.0045, r), (b - 0.0014, r - 0.0014), (b, r - 0.0045)] if i == len(slots) else [(b - 0.0008, r), (b, r - 0.0008)]
        sweep(ed, arc, [(a, None)] + lo + hi + [(b, None)], angs, 'panel')
    for a, b in slots:                                                       # 槽底與兩側毛刷
        sweep(ed, arc, [(a, r - SLOT_D), (b, r - SLOT_D)], angs, 'black', closed=False)
        c = (a + b) / 2
        for u, v in ((a, c - 0.0046), (c + 0.0046, b)):
            sweep(ed, arc, [(u, r - 0.0016), (v, r - 0.0016)], angs, 'black', closed=False)


T, F, B = QL.THRUST, QL.FLAPS, QL.SPEEDBRAKE
LEVER_X = 0.065
housing(T, -0.125, 0.125, [(-LEVER_X - 0.0085, -LEVER_X + 0.0085), (LEVER_X - 0.0085, LEVER_X + 0.0085)], 53.5)
for arc, s in ((F, 1), (B, -1)):
    c = arc['x']
    slot = (c - 0.0075, c + 0.0075)
    housing(arc, c - (0.054 if s > 0 else 0.036), c + (0.036 if s > 0 else 0.054), [slot], 47.0)
    for d in (0, 10, 20, 30, 40) if s > 0 else (0, 20, 40):                  # 滑槽外側的定位刻槽
        a = arc['rest'] + d
        x0 = c + s * 0.0095
        sweep(ed, arc, [(min(x0, x0 + s * 0.012), arc['r'] - 0.0004), (min(x0, x0 + s * 0.012), arc['r'] + 0.0010),
                        (max(x0, x0 + s * 0.012), arc['r'] + 0.0010), (max(x0, x0 + s * 0.012), arc['r'] - 0.0004)],
              [a - 0.7, a + 0.7], 'metal')
# 方向舵配平旋鈕（固定，不連動）
px, py = QL.PLATES['trim'][:2]
o = Vector((px + QL.TRIM_KNOB[0], py + QL.TRIM_KNOB[1], PED_Z + PLATE_T))
knurl = [(0.0125 * q * math.cos(math.pi * i / 18), 0.0125 * q * math.sin(math.pi * i / 18)) for i in range(36) for q in ((1.0 if i % 2 else 0.94),)]
ed.loft(stack(o, X, Y, Z, [(0.0, circle(0.0138, 36)), (0.0015, circle(0.0138, 36)), (0.0020, knurl), (0.0125, knurl), (0.0140, circle(0.0108, 36))]), 'knob', smooth=False, caps=(False, True))
ed.loft(stack(o + Z * 0.0140 + Y * 0.0055, X, Y, Z, [(0.0, rrect(0.0008, 0.0045, 0.0003, 1)), (0.0003, rrect(0.0008, 0.0045, 0.0003, 1))]), 'white', smooth=False, caps=(False, True))
print(f'[v45] 中央台新增 {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 2. 刻度片與平面板（頂板貼圖）
# ---------------------------------------------------------------------------
ref = OBJ[PREFIX + 'FCU_Display']
ROOT = ref.parent


def new_object(name, material, parent):
    ob = bpy.data.objects.new(PREFIX + name, bpy.data.meshes.new(PREFIX + name))
    for c in ref.users_collection:
        c.objects.link(ob)
    ob.parent = parent
    ob.data.materials.append(MAT[material])
    bpy.context.view_layer.update()
    return ob


plates = new_object('PedestalPlates', 'M_SLX_Cockpit_Ovhd_v08', ROOT)
inv = plates.matrix_world.inverted()
bm = bmesh.new()
uvl = bm.loops.layers.uv.new('UVMap')


def face(pts, uvs, want, smooth=False):
    f = bm.faces.new([bm.verts.new(inv @ p) for p in pts])
    for lp, q in zip(f.loops, uvs):
        lp[uvl].uv = q
    f.smooth = smooth
    f.normal_update()
    if f.normal.dot(want) < 0:
        f.normal_flip()


for name, (arc, xc, w, (a0, a1), _, _) in QL.SCALES.items():
    n = max(8, round((a1 - a0) / 4))
    angs = [a0 + (a1 - a0) * k / n for k in range(n + 1)]
    rows = [[bm.verts.new(inv @ on_arc(arc, a, xc + t, arc['r'] + SCALE_H)) for t in (-w / 2, w / 2)] for a in angs]
    for i in range(n):
        quad = [(rows[i][0], angs[i], -w / 2), (rows[i][1], angs[i], w / 2), (rows[i + 1][1], angs[i + 1], w / 2), (rows[i + 1][0], angs[i + 1], -w / 2)]
        f = bm.faces.new([q[0] for q in quad])
        for lp, q in zip(f.loops, quad):
            lp[uvl].uv = QL.scale_uv(name, q[1], q[2])
        f.smooth = True
        f.normal_update()
        if f.normal.dot(radial(angs[i])) < 0:
            f.normal_flip()


def slab(name, cx, cy, hx, hy, h0, h1, cut, bevel, body):
    """截角矩形薄板；頂面 UV 對回面板貼圖，側面取 body 處的底色。"""
    ox, oy = QL.PLATES[name][:2]

    def outline(d):
        a, b = hx - d, hy - d
        return [(-a + cut, -b), (a - cut, -b), (a, -b + cut), (a, b - cut), (a - cut, b), (-a + cut, b), (-a, b - cut), (-a, -b + cut)]

    def at(q, h):
        return Vector((ox + cx + q[0], oy + cy + q[1], PED_Z + h))
    lo, hi = outline(0.0), outline(bevel)
    face([at(q, h1) for q in hi], [QL.plate_uv(name, cx + x, cy + y) for x, y in hi], Z)
    for k in range(8):
        j = (k + 1) % 8
        face([at(lo[k], h0), at(lo[j], h0), at(hi[j], h1), at(hi[k], h1)], [QL.plate_uv(name, *body)] * 4, X * (lo[k][0] + lo[j][0]) + Y * (lo[k][1] + lo[j][1]))


for name, (_, _, w, d, _, _) in QL.PLATES.items():
    slab(name, 0, 0, w / 2, d / 2, 0.0, PLATE_T, 0.0025, 0.0006, (w / 2 - 0.016, d / 2 - 0.004))
x, y, w, h = QL.TRIM_RESET
slab('trim', x, y, w / 2, h / 2, PLATE_T, PLATE_T + 0.0026, 0.0016, 0.0007, (x - w / 2 + 0.0024, y + h / 2 - 0.0024))
bm.to_mesh(plates.data)
bm.free()
print(f'[v45] PedestalPlates {tris(plates)} 三角面')

# ---------------------------------------------------------------------------
# 3. 桿件
# ---------------------------------------------------------------------------


def move_hinge(name, arc):
    """鉸鏈移到弧面軸心（x 不變）；桿件網格隨後清空重建。"""
    lever = OBJ[PREFIX + name]
    hinge = lever.parent
    x = hinge.matrix_world.translation.x
    delta = Vector((x, arc['y'], arc['z'])) - hinge.matrix_world.translation
    hinge.matrix_world = Matrix.Translation(delta) @ hinge.matrix_world
    bpy.context.view_layer.update()
    if (hinge.matrix_world.translation - Vector((x, arc['y'], arc['z']))).length > 1e-5:
        raise SystemExit(f'{name} 鉸鏈移動失敗')
    return lever, hinge.matrix_world.translation.copy()


def superellipse(hx, hy, n, p=2.6):
    out = []
    for k in range(n):
        c, s = math.cos(2 * math.pi * k / n), math.sin(2 * math.pi * k / n)
        out.append((hx * math.copysign(abs(c) ** (2 / p), c), hy * math.copysign(abs(s) ** (2 / p), s)))
    return out


def grip(ed, c, u, v, sec, half, swatch, round_=0.007):
    """沿 x 的握把：截面 sec（u, v 平面），兩端圓弧收尾。"""
    size = max(max(abs(a), abs(b)) for a, b in sec)
    ends = [(half - round_ * (1 - math.sin(q)), 1 - round_ * 0.75 * (1 - math.cos(q)) / size) for q in (math.pi / 2 * k / 5 for k in range(6))]
    levels = [(-x, k) for x, k in reversed(ends)] + ends
    ed.loft(stack(c, u, v, X, [(x, [(a * k, b * k) for a, b in sec]) for x, k in levels]), swatch)


levers = {}
for side, s in (('L', -1), ('R', 1)):
    lever, H = move_hinge(f'ThrustLever_{side}', T)
    ed = Editor(lever, clear=True)
    r = T['r']
    ed.loft(stack(H, X, Y, Z, [(r - 0.0060, rrect(0.0040, 0.0100, 0.0015, 2)), (r + 0.004, rrect(0.0040, 0.0140, 0.0015, 2)), (r + 0.030, rrect(0.0040, 0.0125, 0.0015, 2)), (r + 0.068, rrect(0.0040, 0.0105, 0.0015, 2))]), 'metal', smooth=False)
    # 握把：前高後低的圓角截面，外側端面為紅色自動推力解除鈕
    c = H + Vector((0, 0.001, r + 0.078))
    sec = [(a, b + 0.10 * a) for a, b in superellipse(0.0185, 0.0135, 28)]
    grip(ed, c, Y, Z, sec, 0.034, 'knob')
    e = c + X * (s * 0.034)
    ed.loft(stack(e, Y, Z, X * s, [(-0.0010, circle(0.0082, 20)), (0.0010, circle(0.0082, 20)), (0.0016, circle(0.0074, 20))]), 'bezel', caps=(False, True))
    ed.loft(stack(e, Y, Z, X * s, [(0.0012, circle(0.0058, 20)), (0.0040, circle(0.0056, 20)), (0.0048, circle(0.0044, 20))]), 'red', caps=(False, True))
    # 反推桿：握把前下方的橫桿，兩側臂接回桿身
    bar = H + Vector((0, 0.0270, r + 0.056))
    grip(ed, bar, Y, Z, superellipse(0.0046, 0.0085, 16), 0.0255, 'trim_dark', 0.004)
    for t in (-1, 1):
        a, b = H + Vector((t * 0.0065, 0.004, r + 0.040)), bar + X * (t * 0.0110) - Z * 0.002
        d = (b - a).normalized()
        ed.loft([[p + X * u + d.cross(X) * v for u, v in rrect(0.0016, 0.0042, 0.0008, 1)] for p in (a, b)], 'trim_dark', smooth=False)
    ed.loft([[H + Vector((x, 0.004, r + 0.040)) + Y * u + Z * v for u, v in circle(0.0062, 16)] for x in (-0.0092, 0.0092)], 'metal', smooth=False)
    levers[f'ThrustLever_{side}'] = (lever, H, (-46, -45, -30, -15, 0, 10, 20))
    print(f'[v45] ThrustLever_{side} {ed.finish()} 三角面')

for name, arc in (('FlapLever', F), ('SpeedbrakeLever', B)):
    lever, H = move_hinge(name, arc)
    ed = Editor(lever, clear=True)
    r, U = arc['r'], radial(arc['rest'])
    V = U.cross(X)                                                           # 往前
    V = V if V.y > 0 else -V
    ed.loft(stack(H, X, V, U, [(r - SLOT_D + 0.0012, rrect(0.0036, 0.0090, 0.0012, 2)), (r + 0.052, rrect(0.0036, 0.0070, 0.0012, 2))]), 'metal', smooth=False)
    ed.loft(stack(H, X, V, U, [(r + 0.0220, rrect(0.0075, 0.0115, 0.0030, 3)), (r + 0.0232, rrect(0.0090, 0.0130, 0.0035, 3)), (r + 0.0300, rrect(0.0090, 0.0130, 0.0035, 3)), (r + 0.0312, rrect(0.0075, 0.0115, 0.0030, 3))]), 'trim_dark', smooth=False)
    c = H + U * (r + 0.060)
    if name == 'FlapLever':                                                  # 翼形握把：前緣厚、後緣薄
        sec = []
        for k in range(28):
            q = 2 * math.pi * k / 28
            u = math.cos(q)
            sec.append((0.0200 * u if u > 0 else 0.0240 * u, 0.0115 * (0.32 + 0.68 * math.sqrt((1 + u) / 2)) * math.sin(q)))
        grip(ed, c, V, U, sec, 0.0280, 'trim_dark', 0.005)
    else:                                                                    # 圓角橫桿，頂面白色標線
        grip(ed, c, V, U, superellipse(0.0125, 0.0105, 24), 0.0280, 'knob', 0.006)
        ed.loft(stack(c + U * 0.0101, X, V, U, [(0.0, rrect(0.0190, 0.0011, 0.0005, 1)), (0.0007, rrect(0.0190, 0.0011, 0.0005, 1))]), 'white', smooth=False, caps=(False, True))
    levers[name] = (lever, H, (0, 10, 20, 30, 40))
    print(f'[v45] {name} {ed.finish()} 三角面')

# 停留煞車手柄：繞垂直軸，0＝OFF（指向左前 45°）、−90°＝ON（右前 45°）
px, py = QL.PLATES['park'][:2]
pivot = Vector((px + QL.PARK_HANDLE[0], py + QL.PARK_HANDLE[1], PED_Z + PLATE_T))
hinge = bpy.data.objects.new(PREFIX + 'ParkBrake_Hinge', None)
for c in ref.users_collection:
    c.objects.link(hinge)
hinge.parent = ROOT
hinge.matrix_basis = ROOT.matrix_world.inverted() @ Matrix.Translation(pivot)
hinge['travel_min_deg'], hinge['travel_max_deg'] = -90.0, 0.0
bpy.context.view_layer.update()
park = new_object('ParkBrake', 'M_SLX_Cockpit_v05', hinge)
park.data.uv_layers.new(name='UVMap')
ed = Editor(park, clear=True)
q = math.radians(45)
V, W = Vector((-math.sin(q), math.cos(q), 0)), Vector((math.cos(q), math.sin(q), 0))   # V＝指向、W＝橫向
ed.loft(stack(pivot, X, Y, Z, [(0.0003, circle(0.0190, 32)), (0.0030, circle(0.0190, 32)), (0.0045, circle(0.0172, 32))]), 'bezel', caps=(False, True))
ed.loft(stack(pivot, W, V, Z, [(0.0045, rrect(0.0072, 0.0165, 0.0040, 4)), (0.0070, rrect(0.0052, 0.0172, 0.0040, 4)), (0.0165, rrect(0.0046, 0.0178, 0.0040, 4)),
                               (0.0188, rrect(0.0036, 0.0168, 0.0030, 4)), (0.0194, rrect(0.0022, 0.0154, 0.0018, 4))]), 'knob', smooth=False, caps=(False, True))
ed.loft(stack(pivot + V * 0.0095 + Z * 0.0194, W, V, Z, [(0.0, rrect(0.0009, 0.0052, 0.0004, 1)), (0.0004, rrect(0.0009, 0.0052, 0.0004, 1))]), 'white', smooth=False, caps=(False, True))
print(f'[v45] ParkBrake {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 4. 檢查：桿件全行程不碰鄰近零件；刻度從機長眼位可見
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


def turned(ob, turn):
    m = ob.matrix_world @ turn
    return BVHTree.FromPolygons([m @ v.co for v in ob.data.vertices], [list(p.vertices) for p in ob.data.polygons])


still = {n: tree_of([n]) for n in ('Pedestal', 'PedestalPlates', 'ParkBrake', 'MainPanel', 'LowerPanel', 'SD', 'Seat_L', 'Seat_R', 'SeatBase_L', 'SeatBase_R')}
swept = {}
for name, (lever, _, degs) in levers.items():
    for deg in degs:
        t = turned(lever, Matrix.Rotation(math.radians(deg), 4, 'X'))
        swept[name, deg] = t
        for other, tree_ in still.items():
            if t.overlap(tree_):
                raise SystemExit(f'{name} 在 {deg}° 與 {other} 重疊')
for (n1, d1), t1 in swept.items():
    for (n2, d2), t2 in swept.items():
        if n1 < n2 and t1.overlap(t2):
            raise SystemExit(f'{n1} {d1}° 與 {n2} {d2}° 重疊')
for deg in (0, -45, -90):
    t = turned(park, Matrix.Rotation(math.radians(deg), 4, 'Z'))
    for other in ('Pedestal', 'PedestalPlates'):
        if t.overlap(still[other]):
            raise SystemExit(f'停留煞車手柄 {deg}° 與 {other} 重疊')
if tree_of(['Pedestal'], ped_first).overlap(tree_of(['Seat_L', 'Seat_R', 'SeatBase_L', 'SeatBase_R', 'SD'])):
    raise SystemExit('新基座與鄰近零件重疊')
print('[v45] 桿件全行程檢查通過')

# ---------------------------------------------------------------------------
# 5. 環境遮蔽頂點色（算法與 v25 相同）與貼圖
# ---------------------------------------------------------------------------
NEAR, RAYS = 0.60, 96
SKIP = {'Annunciators', 'AuxDisplays', 'Windshield', 'FlapLever', 'GearLever', 'SpeedbrakeLever', 'ThrustLever_L', 'ThrustLever_R', 'Sidestick_L',
        'Sidestick_R', 'RudderPedals', 'ParkBrake'}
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


for name, start in (('PedestalPlates', 0), ('Pedestal', ped_first)):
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
    print(f'[v45] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')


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


CT.DRAW['PANEL'] = (QL.LP.draw_blank_panel, CT.PANEL_BG)
CT.DRAW['PED'] = (QL.draw_ped, CT.DRAW['PED'][1])
base, orm, emis = QL.TX.cockpit(FONT_DIR, TEX_DIR, 'v45')
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v44_BaseColor': (base, False), 'T_SLX_Cockpit_v44_ORM': (orm, True), 'T_SLX_Cockpit_v44_Emissive': (emis, False)})
old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_Ovhd_v44_{k}.png') for k in ('BaseColor', 'Emissive')]
base, emis = QL.build(FONT_DIR, TEX_DIR, *old)
swap_images('M_SLX_Cockpit_Ovhd_v08', {'T_SLX_Cockpit_Ovhd_v44_BaseColor': (base, False), 'T_SLX_Cockpit_Ovhd_v44_Emissive': (emis, False)})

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
print('[v45] 完成', DST_BLEND, DST_GLB)
