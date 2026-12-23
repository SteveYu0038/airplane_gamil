# A350-1000 v26（精細化 F29）：增升裝置重建（襟翼、縫翼、固定翼前後緣、滑軌整流罩）。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v26.py -- <參數>）：
#   python -I build_a350_v26.py <v25 .blend> <輸出 v26 .blend> <貼圖資料夾> <輸出 .glb>
#
# v02 起縫翼與襟翼的切口都是平面，放下時像方塊分離，襟翼與機翼間留下約 0.8 m 的空縫。v26：
#   1. 襟翼 4 片重建：圓弧前緣收在擾流板下方；改為下垂鉸鏈（鉸鏈在下表面下方），不再另外向後平移。
#   2. 縫翼 12 片重建：新月形剖面與後方凹槽；固定翼補上圓弧前緣。放出一半時貼合，全放才有縫隙。
#   3. 固定翼重新放樣：外形與 UV 不變，只改前後切口；下垂前緣後方加圓弧封板，轉動時沒有開口。
#   4. 襟翼滑軌整流罩加深為船形，在鉸鏈處分成兩段，後段併入襟翼網格一起轉動。
#   5. 擾流板 14 片依新的分段重建並加上隨襟翼下垂的參數（flap_droop_deg），由 controlSurfaceRig.ts 使用；
#      翼根沒有擾流板的一段新增下垂面板（DroopPanel），內外襟翼之間不再留固定後緣。
# 剖面定義與機構依據見 highlift_shape.py。節點名稱、材質與每件單一 primitive 不變，不增加貼圖。
import math
import os
import re
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), 'a350_v02')]
import a350_shape as S  # noqa: E402
import highlift_shape as H  # noqa: E402

P = 'SLX_A350_'
GAP = 0.02                                   # 舵面兩端與固定翼的間隙（同 v02）
STEP = 0.55                                  # 翼展方向取樣間距（同 v02）
SHARP_DEG = 50                               # 銳邊門檻（同 v17）
SLOT_TINT, CAP_TINT = 0.18, 0.45             # 開槽側壁與端面的壓暗值（線性）
PLAIN_UV = (256 / 4096, 1 - 64 / 4096)       # 機翼圖集的素色區，給整流罩使用
V_PAD, V_SPAN = 0.004, 0.492                 # 機翼圖集排版（同 a350_textures.py）
PODS = (7.2, 13.0, 18.6)                     # 襟翼滑軌整流罩位置（沿用 v02）
AILERON_POD = 23.8
KINK = S.WING_KINK_X
FLAP_IN, FLAP_OUT = (S.FLAP_IN[0], KINK, S.FLAP_IN[2]), (KINK, S.FLAP_OUT[1], S.FLAP_OUT[2])
SLIDE = {'Flap_In': 0.5, 'Flap_Out': 1.0}       # 沿軸補償比例；內外側不同，放下時兩片襟翼才不會互撞
SEAM = 0.006                                 # 相鄰擾流板的半縫

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects


def wing_uv(x, y, upper):
    return ((x - S.WING_ROOT_X) / (S.WING_TIP_X - S.WING_ROOT_X) * 0.78,
            (0.5 if upper else 0.0) + V_PAD + (8.95 - y) / 22.05 * V_SPAN)


def cosine(a, b, n):
    return [a + (b - a) * (0.5 - 0.5 * math.cos(math.pi * k / (n - 1))) for k in range(n)]


def stations(a, b, step=STEP):
    """翼展取樣點；外形表的折點一定取樣，固定翼與舵面才會落在同一條曲線上。"""
    n = max(2, int(abs(b - a) / step) + 2)
    xs = [a + (b - a) * k / (n - 1) for k in range(n)]
    knots = {x for tab in (S.WING_LE, S.WING_TE, S.WING_Z, S.WING_TC, S.WING_TWIST) for x, _ in tab if a + 0.02 < x < b - 0.02}
    return sorted([x for x in xs if all(abs(x - k) > 0.1 for k in knots) or x in (a, b)] + list(knots))


class Part:
    """右側（x>0）世界座標的網格；write() 時依左右鏡射並換成物件本地座標。"""

    def __init__(self):
        self.v, self.f, self.uv, self.tint, self.flat = [], [], [], [], []

    def poly(self, pts, uvs, tint=1.0, flat=False):
        b = len(self.v)
        self.v += pts
        self.f.append(tuple(range(b, b + len(pts))))
        self.uv.append(uvs)
        self.tint.append(tint)
        self.flat.append(flat)

    def loft(self, xs, ring, caps=(True, True), cap_tint=1.0):
        """ring(x) → [(y, z, 是否上表面, 該段壓暗值)…] 封閉剖面；同位置頂點最後焊接。"""
        rows = [ring(x) for x in xs]
        m = len(rows[0])
        if any(len(r) != m for r in rows):
            raise SystemExit('剖面點數不一致')
        for i in range(len(xs) - 1):
            for j in range(m):
                k = (j + 1) % m
                quad = [(xs[i], rows[i][j]), (xs[i], rows[i][k]), (xs[i + 1], rows[i + 1][k]), (xs[i + 1], rows[i + 1][j])]
                up = rows[i][j][2]
                self.poly([Vector((x, q[0], q[1])) for x, q in quad], [wing_uv(x, q[0], up) for x, q in quad], rows[i][j][3])
        for on, i in zip(caps, (0, -1)):
            if on:
                self.poly([Vector((xs[i], q[0], q[1])) for q in rows[i]], [wing_uv(xs[i], q[0], q[2]) for q in rows[i]],
                          cap_tint, True)

    def grid(self, rows, cap0=True, cap1=True):
        """整流罩：各圈為封閉點列，UV 固定在素色區。"""
        m = len(rows[0])
        for a, b in zip(rows, rows[1:]):
            for j in range(m):
                k = (j + 1) % m
                self.poly([a[j], a[k], b[k], b[j]], [PLAIN_UV] * 4)
        for on, r in ((cap0, rows[0]), (cap1, rows[-1])):
            if on:
                self.poly(list(r), [PLAIN_UV] * m)

    def write(self, ob, mirror, tinted=False):
        inv = ob.matrix_world.inverted()
        bm = bmesh.new()
        uvl = bm.loops.layers.uv.new('UVMap')
        col = bm.loops.layers.float_color.new('SlotShade') if tinted else None
        for face, uvs, tint, flat in zip(self.f, self.uv, self.tint, self.flat):
            pts = [self.v[i] for i in face]
            if mirror:
                pts, uvs = [Vector((-p.x, p.y, p.z)) for p in reversed(pts)], list(reversed(uvs))
            f = bm.faces.new([bm.verts.new(inv @ p) for p in pts])
            f.smooth = not flat
            for lp, uv in zip(f.loops, uvs):
                lp[uvl].uv = uv
                if col:
                    lp[col] = (tint, tint, tint, 1.0)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for e in bm.edges:
            if len(e.link_faces) != 2 or math.degrees(e.calc_face_angle(0)) > SHARP_DEG:
                e.smooth = False
        old = ob.data
        me = bpy.data.meshes.new(old.name)
        bm.to_mesh(me)
        bm.free()
        for mat in old.materials:
            me.materials.append(mat)
        name = old.name
        ob.data = me
        bpy.data.meshes.remove(old)
        me.name = name
        if tinted:
            me.color_attributes.active_color = me.color_attributes['SlotShade']
            me.color_attributes.render_color_index = me.color_attributes.find('SlotShade')
        me.update()


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def pts(line, upper, tint=1.0):
    return [(y, z, upper, tint) for y, z in line]


# ---------------------------------------------------------------------------
# 1. 剖面
# ---------------------------------------------------------------------------
def flap_ring(hf):
    def ring(x):
        join, nose = H.flap_nose(x, hf)
        up = [H.surf(x, q, True) for q in cosine(1.0, join, 11)]
        lo = [H.surf(x, q, False) for q in cosine(hf, 1.0, 12)[1:-1]]
        return pts(up + nose, True) + pts(lo, False)
    return ring


def spoiler_ring(hf):
    def ring(x):
        qs = [hf - S.SPOILER_CHORD + (S.SPOILER_CHORD - 0.002) * k / 6 for k in range(7)]
        return pts([H.surf(x, q, True) for q in qs], True) + pts([H.spoiler_under(x, hf, q) for q in qs[::-1]], True, 0.6)
    return ring


def slat_ring(x):
    up = [H.surf(x, q, True) for q in cosine(S.SLAT_CHORD, 0.0, 16)]
    lo = [H.surf(x, S_LO * (k / 8) ** 2, False) for k in range(1, 9)]
    _, cv = H.slat_curves(x)
    return pts(up, True) + pts(lo, False) + pts(cv[::-1], True)[1:]


S_LO = H.SLAT_LOWER


def droop_seal(x):
    """下垂前緣後方的封板：以下垂前緣鉸鏈為圓心，由機翼上緣往前的圓弧。"""
    f = S.DROOP[2]
    top = H.surf(x, f + H.CUT, True)
    a, b = H.surf(x, f, False), H.surf(x, f, True)
    h = H.lerp(a, b, 0.25)
    arc = [H.rotate(top, h, -20.0 * k / 6) for k in range(7)]
    arc = [arc[0]] + [H.lerp(p, h, 0.012) for p in arc[1:]]
    return arc + [h]


def wing_ring(front, rear, hf):
    """固定翼剖面。front：full／slat／droop；rear：full／aileron／spoiler。"""
    ff = {'full': 0.0, 'slat': S.SLAT_CHORD + H.CUT, 'droop': S.DROOP[2] + H.CUT}[front]
    fl0 = {'full': 0.0, 'slat': H.SLAT_LOWER + H.CUT, 'droop': S.DROOP[2] + H.CUT}[front]
    fu = {'full': 1.0, 'aileron': hf - H.CUT, 'spoiler': hf - S.SPOILER_CHORD - H.CUT}[rear]
    fl1 = 1.0 if rear == 'full' else hf - H.CUT

    def ring(x):
        out = pts([H.surf(x, q, True) for q in cosine(ff, fu, 18)], True)
        if rear == 'spoiler':
            out[-1] = out[-1][:3] + (SLOT_TINT,)
            out += pts(H.cove(x, hf)[:-1], True, SLOT_TINT)
        elif rear == 'aileron':
            out[-1] = out[-1][:3] + (SLOT_TINT,)
        lo = [H.surf(x, q, False) for q in cosine(fl1, fl0, 18)]
        if rear == 'full':
            lo = lo[1:]
        if front == 'full':
            lo = lo[:-1]
        out += pts(lo, False)
        if front == 'slat':
            out += pts(H.slat_curves(x)[0][::-1][1:-1], True)
        elif front == 'droop':
            out += pts(droop_seal(x)[::-1][:-1], True)
        return out
    return ring


# ---------------------------------------------------------------------------
# 2. 滑軌整流罩
# ---------------------------------------------------------------------------
def pod_rows(x0, hf, moving):
    """船形整流罩。moving None＝整支固定；False＝鉸鏈前的固定段；True＝鉸鏈後的可動段（含圓弧接頭）。"""
    c = S.wing_chord(x0)
    f0, f1 = (hf - 0.21, 1.055) if moving is not None else (hf - 0.12, 0.99)
    depth = (H.HINGE_DOWN + 0.024) * c if moving is not None else 0.042 * c
    half = 0.034 * c if moving is not None else 0.026 * c
    fh = hf - H.HINGE_FWD
    th = (fh - f0) / (f1 - f0)

    def prof(t):
        return math.sin(math.pi / 2 * min(1, t / th)) ** 0.75 if t < th else max(0.0, 1 - ((t - th) / (1 - th)) ** 1.9)

    def ring(t, scale=1.0, n=24):
        f = f0 + (f1 - f0) * t
        g = min(f, 0.995)
        y, z = H.surf(x0, g, False)
        y -= (f - g) * c
        thick = H.surf(x0, g, True)[1] - z
        embed = min(0.022 * c, 0.55 * thick) if f < 0.97 else 0.0
        q = prof(t)
        d, w = max(0.004, depth * q) * scale, max(0.004, half * q ** 0.8) * scale
        zc = z + (embed - d) / 2
        r = (embed + d) / 2
        rows = []
        for k in range(n):
            a = 2 * math.pi * k / n
            s, co = math.sin(a), math.cos(a)
            rows.append(Vector((x0 + w * math.copysign(abs(co) ** 0.8, co), y, zc + r * math.copysign(abs(s) ** 0.85, s))))
        return rows

    if moving is None:
        return [ring(t) for t in cosine(0.004, 0.996, 22)]
    if not moving:
        return [ring(t) for t in [0.004 + (th - 0.004) * (k / 11) ** 1.3 for k in range(12)]]
    tail = [ring(th + (0.996 - th) * (1 - (1 - k / 15) ** 1.4), 1.0 if k else 0.975) for k in range(16)]
    hy, hz = H.flap_hinge(x0, hf)
    dome = []                                        # 圓弧接頭：放下時填住分段處的楔形開口
    for a in (44, 33, 22, 11):
        r = []
        for p in tail[0]:
            y, z = H.rotate((p.y, p.z), (hy, hz), -a)
            r.append(Vector((p.x, y, z)))
        dome.append(r)
    return dome + tail


# ---------------------------------------------------------------------------
# 3. 建置
# ---------------------------------------------------------------------------
flaps = {'Flap_In': FLAP_IN, 'Flap_Out': FLAP_OUT}
cuts = [(a[1] + b[0]) / 2 for a, b in zip(S.SPOILERS, S.SPOILERS[1:])]
cuts[1] = KINK                               # 第 2、3 片在後緣折點分界，與內外襟翼一致
edges = [S.FLAP_IN[0], S.SPOILERS[0][0], *cuts, S.FLAP_OUT[1]]
lids = {('DroopPanel' if i == 0 else f'Spoiler_{i}'): r for i, r in enumerate(zip(edges, edges[1:]))}
for s in 'LR':                                # 新增翼根下垂面板與鉸鏈空物件，比照擾流板 1 的父節點與集合
    ref = OBJ[f'{P}Spoiler_1_{s}']
    h = bpy.data.objects.new(f'{P}DroopPanel_{s}_Hinge', None)
    h.empty_display_size = ref.parent.empty_display_size
    h.parent = ref.parent.parent
    o = bpy.data.objects.new(f'{P}DroopPanel_{s}', ref.data.copy())
    o.data.name = f'{P}DroopPanel_{s}'
    o.parent = h
    for new, old in ((h, ref.parent), (o, ref)):
        for c in old.users_collection:
            c.objects.link(new)
parts = [f'{n}_{s}' for s in 'LR' for n in ['Wing', *flaps, *lids, 'FlapFairings', *(f'Slat_{i}' for i in range(1, 7))]]
before = sum(tris(OBJ[P + n]) for n in parts if 'DroopPanel' not in n)

breaks = {S.WING_ROOT_X, S.WING_TIP_X, S.WING_KINK_X}
# 縫翼之間原本留 7 cm 的固定前緣，放下時會卡到相鄰縫翼；v26 固定翼前緣改為連續圓弧，縫翼加寬到只留 1.2 cm 縫
SLAT_X = [(a - (0.029 if i else 0), b + (0.029 if i < len(S.SLATS) - 1 else 0)) for i, (a, b) in enumerate(S.SLATS)]
fronts = [(S.DROOP[0], S.DROOP[1], 'droop'), (S.SLATS[0][0], S.SLATS[-1][1], 'slat')]
rears = [(FLAP_IN, 'spoiler'), (FLAP_OUT, 'spoiler'), (S.AILERON, 'aileron')]
for a, b, *_ in fronts + [r[0] for r in rears]:
    breaks |= {a, b}
breaks = sorted(breaks)


def wing_kind(x):
    front = next((k for a, b, k in fronts if a <= x <= b), 'full')
    for (a, b, f), k in rears:
        if a <= x <= b:
            return front, k, 1 - f
    return front, 'full', 1.0


wing = Part()
segs = [(a, b, wing_kind((a + b) / 2)) for a, b in zip(breaks, breaks[1:])]
for i, (a, b, kind) in enumerate(segs):
    caps = (i == 0 or segs[i - 1][2] != kind, i == len(segs) - 1 or segs[i + 1][2] != kind)
    wing.loft(stations(a, b), wing_ring(*kind), caps, CAP_TINT)

pods = Part()
for x in PODS:
    pods.grid(pod_rows(x, 1 - S.te_frac(x), False))
pods.grid(pod_rows(AILERON_POD, 1 - S.te_frac(AILERON_POD), None))


def set_hinge(hinge, ends, mirror):
    """鉸鏈本地 X 沿兩端連線（左右翼都朝 +x），Z 朝上。"""
    if mirror:
        ends = [Vector((-p.x, p.y, p.z)) for p in reversed(ends)]
    xa = (ends[1] - ends[0]).normalized()
    ya = Vector((0, 0, 1)).cross(xa).normalized()
    M = Matrix((xa, ya, xa.cross(ya))).transposed().to_4x4()
    M.translation = (ends[0] + ends[1]) / 2
    hinge.matrix_world = M
    bpy.context.view_layer.update()
    return xa, ya


for side in 'RL':
    mirror = side == 'L'
    wing.write(OBJ[f'{P}Wing_{side}'], mirror, tinted=True)
    ff = OBJ[f'{P}FlapFairings_{side}']
    pods.write(ff, mirror)
    ff.data.materials.clear()
    ff.data.materials.append(bpy.data.materials['M_SLX_Wing_v02'])

    for name, (a, b, f) in flaps.items():
        hf = 1 - f
        ob, hinge = OBJ[f'{P}{name}_{side}'], OBJ[f'{P}{name}_{side}_Hinge']
        xa, ya = set_hinge(hinge, [Vector((x, *H.flap_hinge(x, hf))) for x in (a + GAP, b - GAP)], mirror)
        # 鉸鏈軸有後掠，單純旋轉會讓襟翼往翼根偏，依 SLIDE 沿軸補償
        xm = (a + b) / 2
        lift = (H.HINGE_DOWN + 0.045) * S.wing_chord(xm) * math.sin(math.radians(H.FLAP_MAX))
        hinge['slide_aft_m'] = 0.0
        hinge['slide_axis_m'] = round(SLIDE[name] * lift * ya.x / xa.x, 4)
        part = Part()
        part.loft(stations(a + GAP, b - GAP), flap_ring(hf))
        for x in PODS:
            if a < x < b:
                part.grid(pod_rows(x, hf, True))
        part.write(ob, mirror)

    for i, (a, b) in enumerate(SLAT_X, 1):
        ob, hinge = OBJ[f'{P}Slat_{i}_{side}'], OBJ[f'{P}Slat_{i}_{side}_Hinge']
        c = S.wing_chord((a + b) / 2)
        X, Y = hinge.matrix_world.col[0], hinge.matrix_world.col[1]
        fwd = 0.050 * c                              # 沿軸補償，讓縫翼順著氣流方向前伸
        hinge['deploy_translate_local_m'] = [round(-fwd * Y.x / X.x, 4), round(fwd, 4), round(-0.020 * c, 4)]
        part = Part()
        lo, hi = a + (GAP if i == 1 else 0), b - (GAP if i == 6 else 0)
        part.loft(stations(lo, hi), slat_ring)
        part.write(ob, mirror)

    for name, (a, b) in lids.items():
        ob, hinge = OBJ[f'{P}{name}_{side}'], OBJ[f'{P}{name}_{side}_Hinge']
        hf = 1 - (FLAP_IN if (a + b) / 2 < KINK else FLAP_OUT)[2]
        lo = a + (GAP if name == 'DroopPanel' else SEAM)
        hi = b - (GAP if name == 'Spoiler_7' else SEAM)
        set_hinge(hinge, [Vector((x, *H.surf(x, hf - S.SPOILER_CHORD, True))) for x in (lo, hi)], mirror)
        part = Part()
        part.loft(stations(lo, hi), spoiler_ring(hf))
        part.write(ob, mirror)
        hinge['travel_min_deg'] = 0 if name == 'DroopPanel' else -50      # 下垂面板只隨襟翼往下，不參與減速
        hinge['travel_max_deg'] = 12
        hinge['flap_droop_deg'] = H.SPOILER_DROOP
bpy.context.view_layer.update()

after = sum(tris(OBJ[P + n]) for n in parts)
for n in ('Wing_R', 'DroopPanel_R', 'Spoiler_2_R', 'Flap_In_R', 'Flap_Out_R', 'FlapFairings_R', 'Slat_1_R'):
    ob = OBJ[P + n]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bad = sum(len(e.link_faces) != 2 for e in bm.edges)
    bm.free()
    print(f'[v26] {n}：{tris(ob)} 三角面，非二鄰邊 {bad}')
print(f'[v26] 增升裝置 {before} → {after} 三角面')

# ---------------------------------------------------------------------------
# 4. 動作檢查：從收上到全放，移動件不得穿過固定件
# ---------------------------------------------------------------------------
def pose(ob, t):
    h = ob.parent
    n = ob.name
    if 'Flap_' in n:
        a = H.FLAP_MAX * t
        L = Matrix.Translation((h['slide_axis_m'] * math.sin(math.radians(a)) / math.sin(math.radians(H.FLAP_MAX)), 0, 0)) \
            @ Matrix.Rotation(math.radians(a), 4, 'X')
    elif 'Spoiler' in n or 'DroopPanel' in n:
        L = Matrix.Rotation(math.radians(h['flap_droop_deg'] * t), 4, 'X')
    else:
        L = Matrix.Translation(Vector(h['deploy_translate_local_m']) * t) @ Matrix.Rotation(math.radians(h['deploy_rot_deg'] * t), 4, 'X')
    return h.matrix_world @ L @ ob.matrix_local


def bvh(ob, M, keep=None):
    vs = [M @ v.co for v in ob.data.vertices]
    fs = [tuple(p.vertices) for p in ob.data.polygons if keep is None or keep(ob, p)]
    return BVHTree.FromPolygons(vs, fs), vs, fs


def skin(ob, p):                                      # 排除整流罩（素色 UV）
    uv = ob.data.uv_layers.active.data[p.loop_start].uv
    return abs(uv.x - PLAIN_UV[0]) > 1e-4 or abs(uv.y - PLAIN_UV[1]) > 1e-4


# 主起落架支柱位在襟翼前緣下方，支柱頂端原本藏在機翼內；襟翼放下後頂端會露出上表面，壓到襟翼上表面以下 2 cm
for side in 'LR':
    trees = []
    for n in ('Flap_In', 'DroopPanel'):
        ob = OBJ[f'{P}{n}_{side}']
        trees += [bvh(ob, pose(ob, t))[0] for t in ((k / 16 for k in range(17)) if n == 'Flap_In' else (0.0, 1.0))]
    for n in ('Gear4_MainStrut', 'MainGear_Door'):
        ob = OBJ[f'{P}{n}_{side}']
        M, inv, moved = ob.matrix_world, ob.matrix_world.inverted(), 0
        for v in ob.data.vertices:
            w = M @ v.co
            tops = [h[0].z for h in (tr.ray_cast(Vector((w.x, w.y, 20.0)), Vector((0, 0, -1))) for tr in trees) if h[0]]
            if tops and w.z > min(tops) - 0.02:
                w.z = min(tops) - 0.02
                v.co = inv @ w
                moved += 1
        ob.data.update()
        print(f'[v26] {n}_{side}：{moved} 個頂點壓到襟翼上表面以下')

fixed, _, ffs = bvh(OBJ[P + 'Wing_R'], OBJ[P + 'Wing_R'].matrix_world)
ail, _, _ = bvh(OBJ[P + 'Aileron_R'], OBJ[P + 'Aileron_R'].matrix_world)
worst = 0
for t in (0.0, 0.15, 0.3, 0.5, 0.75, 1.0):
    row = []
    sp = [bvh(OBJ[f'{P}{i}_R'], pose(OBJ[f'{P}{i}_R'], t))[0] for i in lids]
    for n in ('Flap_In_R', 'Flap_Out_R'):
        tree, vs, fs = bvh(OBJ[P + n], pose(OBJ[P + n], t), skin)
        hit = tree.overlap(fixed)
        hs = sum(len(tree.overlap(q)) for q in sp)
        ha = len(tree.overlap(ail))
        where = sorted({round(vs[fs[i][0]].x, 1) for i, _ in hit})
        row.append(f'{n} 機翼 {len(hit)}{where[:6] if where else ""}／擾流板 {hs}／副翼 {ha}')
        worst = max(worst, len(hit) + hs + ha)
    sl, at = 0, set()
    for i in range(1, 7):
        tree, vs, fs = bvh(OBJ[f'{P}Slat_{i}_R'], pose(OBJ[f'{P}Slat_{i}_R'], t))
        hit = tree.overlap(fixed)
        sl += len(hit)
        at |= {round(vs[fs[k][0]].x, 1) for k, _ in hit}
    worst = max(worst, sl)
    two = bvh(OBJ[P + 'Flap_In_R'], pose(OBJ[P + 'Flap_In_R'], t))[0].overlap(bvh(OBJ[P + 'Flap_Out_R'], pose(OBJ[P + 'Flap_Out_R'], t))[0])
    row.append(f'內外襟翼 {len(two)}')
    print(f'[v26] 行程 {t:.0%}：{"；".join(row)}；縫翼 {sl} {sorted(at)[:8]}')
if worst and '--allow-overlap' not in sys.argv:
    print(f'[v26] 注意：最多 {worst} 組面相交')

# ---------------------------------------------------------------------------
# 5. 存檔與匯出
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
    export_materials='EXPORT', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
    export_active_vertex_color_when_no_material=False, export_image_format='AUTO')
print('[v26] 完成', DST_BLEND, DST_GLB)
