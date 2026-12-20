# A350-1000 v03（精細化 F4）：在 v02 外觀上新增駕駛艙。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_cockpit_v03.py -- <參數>）：
#   python -I build_a350_cockpit_v03.py <v02 .blend> <輸出 v03 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 內容（全部掛在 SLX_A350_Cockpit_Root 下，物件名稱含 _Cockpit_，預算以座艙群組計）：
#   內殼（沿機鼻內側 5 cm、六片窗開口與窗框側壁）、地板、後隔艙壁與前封板、
#   主儀表板＋6 面 15 吋螢幕（上排 5 面、EWD 下方 SD）、遮光罩與飛航控制面板（FCU）、中央台（推力桿、襟翼桿、減速板桿、KCCU）、
#   頂板、側控制台與側桿、兩張座椅、方向舵踏板、起落架桿。
#   移除 v01 的 SLX_A350_Cockpit_Interior（36 面遮擋片）。
#
# 螢幕：SLX_A350_Cockpit_{PFD_L, ND_L, EWD, ND_R, PFD_R, SD}，0.305 × 0.229 m（15 吋 4:3），
#   UV 0–1、U 向右、V 向上（駕駛視角），遊戲端以即時繪製貼圖取代材質。
# 可動件：<名稱>_Hinge 為鉸鏈座標系（本地 X 沿轉軸），子物件繞本地 X 旋轉，行程寫在鉸鏈 extras
#   （travel_min_deg／travel_max_deg）；側桿為 _Hinge_Pitch（X 朝右）→ _Hinge_Roll（X 朝前）兩層。
# 配置與尺寸依公開照片的相對位置推估，非 Airbus 圖面（需驗證）；眼位 Ref_Pilot_Eye 不變。
import math
import os
import sys

import bpy  # noqa: F401（bpy 需先載入才有 bmesh）
import bmesh
from mathutils import Matrix, Vector
from mathutils.geometry import delaunay_2d_cdt

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..', 'a350_v02'))
import a350_shape as S  # noqa: E402
import cockpit_textures as CT  # noqa: E402

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
col = bpy.data.collections['07_STARLUX_A350_1000']
ROOT = OBJ['STARLUX_A350_1000_Root']
fus = S.Fuselage(os.path.join(HERE, '..', 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))

# 移除舊座艙與前次產生的物件
old = [o for o in OBJ if o.name == 'SLX_A350_Cockpit_Interior' or o.name.startswith('SLX_A350_Cockpit_') and
       o.name != 'SLX_A350_Cockpit_Windshield']
for o in old:
    bpy.data.objects.remove(o, do_unlink=True)

# ---------------------------------------------------------------------------
# 尺寸（Blender 座標：+Y 機頭、+Z 上、+X 右翼；機長在 x < 0）
# ---------------------------------------------------------------------------
EYE = Vector((-0.52, 32.1, 5.65))
Z_FLOOR = 4.45
Y_BULKHEAD = 30.05
Y_FRONT = 33.95
SHELL_INSET = 0.05
SCREEN_W, SCREEN_H = 0.305, 0.229
# 主儀表板面：下緣 (y 32.865, z 4.62) → 上緣 (y 33.00, z 5.33)，螢幕面向駕駛；SD 在中央下方（EWD 正下）
PANEL_B = (32.865, 4.62)
PANEL_T = (33.00, 5.33)
PANEL_HALF_W = 0.98
SCREEN_X = {'PFD_L': -0.67, 'ND_L': -0.335, 'EWD': 0.0, 'ND_R': 0.335, 'PFD_R': 0.67}
SCREEN_Z = 5.12          # 上排 5 面螢幕中心高度
SD_Z = 4.845             # SD 螢幕中心高度


def s_at(z):
    return (z - PANEL_B[1]) / (PANEL_T[1] - PANEL_B[1])


SCREEN_S = s_at(SCREEN_Z)

# ---------------------------------------------------------------------------
# 材質與貼圖
# ---------------------------------------------------------------------------
tex_base, tex_orm, tex_emis = CT.build(FONT_DIR, TEX_DIR)


def image(path, non_color):
    img = bpy.data.images.load(path, check_existing=True)
    img.name = os.path.splitext(os.path.basename(path))[0]
    if non_color:
        img.colorspace_settings.name = 'Non-Color'
    return img


def panel_material():
    m = MAT.get('M_SLX_Cockpit_v03') or MAT.new('M_SLX_Cockpit_v03')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    tb = nt.nodes.new('ShaderNodeTexImage')
    tb.image = image(tex_base, False)
    nt.links.new(tb.outputs['Color'], bsdf.inputs['Base Color'])
    to = nt.nodes.new('ShaderNodeTexImage')
    to.image = image(tex_orm, True)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(to.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    # 夜間背光（F5）：發光貼圖匯出為 emissiveTexture，遊戲端依時段調整強度（白天為 0）
    te = nt.nodes.new('ShaderNodeTexImage')
    te.image = image(tex_emis, False)
    nt.links.new(te.outputs['Color'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 1.0
    return m


def screen_material():
    m = MAT.get('M_SLX_Cockpit_Screen') or MAT.new('M_SLX_Cockpit_Screen')
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (0.01, 0.012, 0.015, 1)
    b.inputs['Roughness'].default_value = 0.15
    b.inputs['Emission Color'].default_value = (0.02, 0.05, 0.08, 1)
    b.inputs['Emission Strength'].default_value = 1.0
    return m


M_PANEL = panel_material()
M_SCREEN = screen_material()
SW = CT.swatch_uv


# ---------------------------------------------------------------------------
# 網格累加器
# ---------------------------------------------------------------------------
class MB:
    def __init__(self):
        self.v, self.f, self.uv = [], [], []

    def poly(self, pts, uvs):
        b = len(self.v)
        self.v += [tuple(p) for p in pts]
        self.f.append(tuple(range(b, b + len(pts))))
        self.uv += list(uvs)

    def quad(self, p0, p1, p2, p3, sw='panel', region=None):
        """p0..p3 逆時針（由外側看）。region＝(名稱, u0, v0, u1, v1) 時貼圖集區塊。"""
        if region:
            name, u0, v0, u1, v1 = region
            uvs = [CT.region_uv(name, u0, v0), CT.region_uv(name, u1, v0), CT.region_uv(name, u1, v1),
                   CT.region_uv(name, u0, v1)]
        else:
            uvs = [SW(sw)] * 4
        self.poly([p0, p1, p2, p3], uvs)

    def box(self, c, ax, ay, az, sx, sy, sz, sw='panel', faces=None):
        """以中心與三軸（單位向量）建盒；faces：{'+x'|'-x'|'+y'|'-y'|'+z'|'-z': region}。"""
        c, ax, ay, az = Vector(c), Vector(ax), Vector(ay), Vector(az)
        hx, hy, hz = ax * sx / 2, ay * sy / 2, az * sz / 2
        P = lambda i, j, k: c + hx * i + hy * j + hz * k
        faces = faces or {}
        spec = {
            '+x': (P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1)),
            '-x': (P(-1, 1, -1), P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1)),
            '+y': (P(1, 1, -1), P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1)),
            '-y': (P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)),
            '+z': (P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)),
            '-z': (P(-1, 1, -1), P(1, 1, -1), P(1, -1, -1), P(-1, -1, -1)),
        }
        for k, pts in spec.items():
            self.quad(*pts, sw=sw, region=faces.get(k))

    def cyl(self, p0, p1, r, n=16, sw='knob', cap=True):
        p0, p1 = Vector(p0), Vector(p1)
        a = (p1 - p0).normalized()
        u = a.orthogonal().normalized()
        w = a.cross(u)
        ring = lambda p: [p + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * r
                          for k in range(n)]
        r0, r1 = ring(p0), ring(p1)
        for k in range(n):
            k2 = (k + 1) % n
            self.quad(r0[k], r0[k2], r1[k2], r1[k], sw=sw)
        if cap:
            self.poly(list(reversed(r0)), [SW(sw)] * n)
            self.poly(r1, [SW(sw)] * n)

    def obj(self, name, parent, mat=None, smooth=False):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        layer = me.uv_layers.new(name='UVMap')
        k = 0
        for poly in me.polygons:
            for li in poly.loop_indices:
                layer.data[li].uv = self.uv[k]
                k += 1
        me.materials.append(mat or M_PANEL)
        me.validate(clean_customdata=False)
        if smooth:
            me.shade_smooth()
        o = bpy.data.objects.new(name, me)
        col.objects.link(o)
        o.parent = parent
        o.matrix_parent_inverse = Matrix.Identity(4)
        return o


def empty(name, parent, matrix=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = 'ARROWS'
    e.empty_display_size = 0.08
    col.objects.link(e)
    e.parent = parent
    e.matrix_parent_inverse = Matrix.Identity(4)
    e.matrix_world = matrix or Matrix.Identity(4)
    return e


def frame(origin, xa, ya):
    xa = Vector(xa).normalized()
    ya = Vector(ya)
    ya = (ya - xa * ya.dot(xa)).normalized()
    za = xa.cross(ya)
    M = Matrix((xa, ya, za)).transposed().to_4x4()
    M.translation = Vector(origin)
    return M


def hinged(name, parent, M, build, extras):
    """build(mb, to_world) 以世界座標建網格；網格頂點轉到鉸鏈本地。"""
    h = empty(name + '_Hinge', parent, M)
    for k, v in extras.items():
        h[k] = v
    mb = MB()
    build(mb)
    inv = M.inverted()
    mb.v = [tuple(inv @ Vector(p)) for p in mb.v]
    o = mb.obj(name, h)
    o.matrix_world = M
    return h, o


COCKPIT = empty('SLX_A350_Cockpit_Root', ROOT)


# ---------------------------------------------------------------------------
# 1. 內殼（含窗開口）
# ---------------------------------------------------------------------------
def surf_normal(y, t):
    e = 1e-3
    p = Vector(fus.point(y, t))
    a = Vector(fus.point(y + e, t)) - Vector(fus.point(y - e, t))
    b = Vector(fus.point(y, t + e)) - Vector(fus.point(y, t - e))
    n = a.cross(b).normalized()
    if n.dot(Vector((p.x, 0, p.z - 5.0))) < 0:
        n = -n
    return n


def inner_point(y, t, inset=SHELL_INSET):
    return Vector(fus.point(y, t)) - surf_normal(y, t) * inset


def point_in_poly(x, y, poly):
    inside = False
    n = len(poly)
    for i in range(n):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % n]
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
            inside = not inside
    return inside


print('[v03] 內殼…')
panes = S.make_cockpit_panes(fus)
holes = []
for poly in panes.values():
    holes.append(poly)
    holes.append([(y, 1 - t) for y, t in reversed(poly)])
SCALE_T = fus.perimeter(32.0)
T_LO, T_HI = 0.19, 0.81


def densify(poly, step):
    out = []
    for (y0, t0), (y1, t1) in zip(poly, poly[1:] + poly[:1]):
        L = math.hypot(y1 - y0, (t1 - t0) * SCALE_T)
        n = max(1, int(L / step))
        out += [(y0 + (y1 - y0) * k / n, (t0 + (t1 - t0) * k / n) * SCALE_T) for k in range(n)]
    return out


outer = densify([(Y_BULKHEAD, T_LO), (Y_FRONT, T_LO), (Y_FRONT, T_HI), (Y_BULKHEAD, T_HI)], 0.07)
hole_pts = [densify(h, 0.025) for h in holes]
pts = list(outer)
faces_in = [list(range(len(outer)))]
edges = []
for hp in hole_pts:
    b = len(pts)
    pts += hp
    faces_in.append(list(range(b, b + len(hp))))
hole_polys2 = [[(y, t) for y, t in hp] for hp in hole_pts]
yy = Y_BULKHEAD + 0.07
while yy < Y_FRONT - 0.03:
    tt = T_LO * SCALE_T + 0.07
    while tt < T_HI * SCALE_T - 0.03:
        if not any(point_in_poly(yy, tt, hp) for hp in hole_polys2) and \
                all(min(math.hypot(yy - a, tt - b) for a, b in hp) > 0.03 for hp in hole_polys2):
            pts.append((yy, tt))
        tt += 0.07
    yy += 0.07
res = delaunay_2d_cdt([Vector(p) for p in pts], edges, faces_in, 2, 1e-7)
sv, sf = res[0], res[2]
shell = MB()
for f in sf:
    P = [inner_point(sv[i].x, sv[i].y / SCALE_T) for i in f]
    shell.poly(list(reversed(P)), [SW('trim')] * len(P))
# 窗框側壁（內殼開口到外表面）
for h in holes:
    d = densify(h, 0.025)
    for (y0, s0), (y1, s1) in zip(d, d[1:] + d[:1]):
        t0, t1 = s0 / SCALE_T, s1 / SCALE_T
        a0, a1 = inner_point(y0, t0), inner_point(y1, t1)
        b0, b1 = inner_point(y0, t0, 0.0), inner_point(y1, t1, 0.0)
        shell.quad(a0, a1, b1, b0, sw='trim_dark')
shell_obj = shell.obj('SLX_A350_Cockpit_Shell', COCKPIT, smooth=True)
# 內殼法線朝內（朝座艙中心）
bm = bmesh.new()
bm.from_mesh(shell_obj.data)
bm.normal_update()
for f in bm.faces:
    c = f.calc_center_median()
    if f.normal.dot(Vector((0, 31.8, 5.4)) - c) < 0:
        f.normal_flip()
bm.to_mesh(shell_obj.data)
bm.free()


# ---------------------------------------------------------------------------
# 2. 地板、後隔艙壁、前封板
# ---------------------------------------------------------------------------
def section_ring(y, z_min, inset=SHELL_INSET + 0.005, n=96):
    """截面上 z ≥ z_min 的內側輪廓（左→右，經頂部）。"""
    ring = []
    for k in range(n + 1):
        t = T_LO + (T_HI - T_LO) * k / n
        p = inner_point(y, t, inset)
        if p.z >= z_min:
            ring.append(p)
    return ring


def half_width_at(y, z):
    best = 0.0
    for k in range(0, 721):
        t = k / 1440
        p = inner_point(y, t)
        if abs(p.z - z) < 0.02:
            best = max(best, abs(p.x))
    return best


print('[v03] 地板與隔艙壁…')
env = MB()
ys = [Y_BULKHEAD + (Y_FRONT - Y_BULKHEAD) * k / 12 for k in range(13)]
hw = [half_width_at(y, Z_FLOOR) for y in ys]
for (y0, w0), (y1, w1) in zip(zip(ys, hw), zip(ys[1:], hw[1:])):
    env.quad((-w0, y0, Z_FLOOR), (w0, y0, Z_FLOOR), (w1, y1, Z_FLOOR), (-w1, y1, Z_FLOOR), sw='floor')
for y, facing in ((Y_BULKHEAD + 0.005, 1), (Y_FRONT - 0.005, -1)):
    ring = section_ring(y, Z_FLOOR)
    c = Vector((0, y, (Z_FLOOR + max(p.z for p in ring)) / 2))
    for a, b in zip(ring, ring[1:]):
        tri = [c, a, b] if facing > 0 else [c, b, a]
        env.poly(tri, [SW('trim')] * 3)
    env.poly([ring[0], ring[-1], c] if facing > 0 else [ring[-1], ring[0], c], [SW('trim')] * 3)
# 駕駛艙門（後隔艙壁上的門框）
yb = Y_BULKHEAD + 0.012
env.quad((-0.42, yb, Z_FLOOR), (0.42, yb, Z_FLOOR), (0.42, yb, Z_FLOOR + 1.95), (-0.42, yb, Z_FLOOR + 1.95),
         sw='trim_dark')
env.quad((-0.38, yb + 0.004, Z_FLOOR + 0.02), (0.38, yb + 0.004, Z_FLOOR + 0.02),
         (0.38, yb + 0.004, Z_FLOOR + 1.91), (-0.38, yb + 0.004, Z_FLOOR + 1.91), sw='trim')
env.obj('SLX_A350_Cockpit_Floor_Walls', COCKPIT)


# ---------------------------------------------------------------------------
# 3. 主儀表板、螢幕、遮光罩與 FCU
# ---------------------------------------------------------------------------
print('[v03] 主儀表板…')


def panel_pt(x, s, off=0.0):
    """主儀表板面上的點：x 橫向、s 0（下緣）～1（上緣），off 沿面法線朝駕駛。"""
    y = PANEL_B[0] + (PANEL_T[0] - PANEL_B[0]) * s
    z = PANEL_B[1] + (PANEL_T[1] - PANEL_B[1]) * s
    n = Vector((0, -(PANEL_T[1] - PANEL_B[1]), (PANEL_T[0] - PANEL_B[0]))).normalized()
    return Vector((x, y, z)) + n * off


PANEL_H = (Vector(PANEL_T) - Vector(PANEL_B)).length
panel = MB()
# 面板正面（貼 PANEL 區塊）、上下側與背面
NX = 8
for i in range(NX):
    x0 = -PANEL_HALF_W + 2 * PANEL_HALF_W * i / NX
    x1 = -PANEL_HALF_W + 2 * PANEL_HALF_W * (i + 1) / NX
    u0, u1 = i / NX, (i + 1) / NX
    panel.quad(panel_pt(x0, 0), panel_pt(x1, 0), panel_pt(x1, 1), panel_pt(x0, 1), region=('PANEL', u0, 0, u1, 1))
D = 0.14   # 面板厚度（往前）
back = Vector((0, D, 0))
for x0, x1 in ((-PANEL_HALF_W, PANEL_HALF_W),):
    panel.quad(panel_pt(x1, 0), panel_pt(x0, 0), panel_pt(x0, 0) + back, panel_pt(x1, 0) + back, sw='panel')
    panel.quad(panel_pt(x0, 1), panel_pt(x1, 1), panel_pt(x1, 1) + back, panel_pt(x0, 1) + back, sw='panel')
for x, sgn in ((-PANEL_HALF_W, -1), (PANEL_HALF_W, 1)):
    q = [panel_pt(x, 0), panel_pt(x, 0) + back, panel_pt(x, 1) + back, panel_pt(x, 1)]
    panel.quad(*(q if sgn > 0 else q[::-1]), sw='panel')
# 外側斜板（主儀表板兩端往內牆收）
for sgn in (-1, 1):
    a0, a1 = panel_pt(sgn * PANEL_HALF_W, 0), panel_pt(sgn * PANEL_HALF_W, 1)
    wall_x = half_width_at(32.85, 5.05) - 0.06
    b0 = Vector((sgn * wall_x, 32.66, PANEL_B[1]))
    b1 = Vector((sgn * wall_x, 32.78, 5.30))
    q = [a0, b0, b1, a1]
    panel.quad(*(q if sgn > 0 else q[::-1]), sw='panel')
# 螢幕外框（每面 4 條）
bezel = MB()
SCREENS = [(nm, cx, SCREEN_S) for nm, cx in SCREEN_X.items()] + [('SD', 0.0, s_at(SD_Z))]
for nm, cx, sc in SCREENS:
    s0 = sc - SCREEN_H / PANEL_H / 2
    s1 = sc + SCREEN_H / PANEL_H / 2
    m = 0.016
    ds = m / PANEL_H
    for (xa, xb, sa, sb) in ((cx - SCREEN_W / 2 - m, cx + SCREEN_W / 2 + m, s1, s1 + ds),
                             (cx - SCREEN_W / 2 - m, cx + SCREEN_W / 2 + m, s0 - ds, s0),
                             (cx - SCREEN_W / 2 - m, cx - SCREEN_W / 2, s0, s1),
                             (cx + SCREEN_W / 2, cx + SCREEN_W / 2 + m, s0, s1)):
        bezel.box((panel_pt((xa + xb) / 2, (sa + sb) / 2, 0.008)),
                  (1, 0, 0), (panel_pt(0, 1) - panel_pt(0, 0)).normalized(),
                  (panel_pt(0, 0, 1) - panel_pt(0, 0)).normalized(),
                  xb - xa, (sb - sa) * PANEL_H, 0.016, sw='bezel')
panel.obj('SLX_A350_Cockpit_MainPanel', COCKPIT)
bezel.obj('SLX_A350_Cockpit_Bezels', COCKPIT)


def screen_obj(name, corners):
    """corners：左下、右下、右上、左上（駕駛視角）。"""
    mb = MB()
    mb.poly(corners, [(0, 0), (1, 0), (1, 1), (0, 1)])
    return mb.obj(name, COCKPIT, M_SCREEN)


for nm, cx, sc in SCREENS:
    s0 = sc - SCREEN_H / PANEL_H / 2
    s1 = sc + SCREEN_H / PANEL_H / 2
    screen_obj('SLX_A350_Cockpit_' + nm, [panel_pt(cx - SCREEN_W / 2, s0, 0.004), panel_pt(cx + SCREEN_W / 2, s0, 0.004),
                                         panel_pt(cx + SCREEN_W / 2, s1, 0.004), panel_pt(cx - SCREEN_W / 2, s1, 0.004)])

# 遮光罩：前緣（朝駕駛）y 32.80、z 5.33 → 後端 y 33.42、z 5.17
print('[v03] 遮光罩與 FCU…')
gs = MB()
GS_FRONT_Y, GS_TOP_Z, GS_REAR_Y, GS_REAR_Z, GS_LIP = 32.80, 5.345, 33.42, 5.17, 0.09
nseg = 10
for i in range(nseg):
    x0 = -1.25 + 2.5 * i / nseg
    x1 = -1.25 + 2.5 * (i + 1) / nseg
    gs.quad((x0, GS_FRONT_Y, GS_TOP_Z), (x1, GS_FRONT_Y, GS_TOP_Z), (x1, GS_REAR_Y, GS_REAR_Z),
            (x0, GS_REAR_Y, GS_REAR_Z), sw='black')
    gs.quad((x1, GS_FRONT_Y, GS_TOP_Z - GS_LIP), (x0, GS_FRONT_Y, GS_TOP_Z - GS_LIP),
            (x0, PANEL_T[0], GS_TOP_Z - GS_LIP), (x1, PANEL_T[0], GS_TOP_Z - GS_LIP), sw='panel')
# 前緣面：中央 FCU、兩側 EFIS
for x0, x1, reg in ((-0.56, 0.56, 'FCU'), (-1.02, -0.60, 'EFIS_L'), (0.60, 1.02, 'EFIS_R'), (-1.25, -1.02, None),
                    (-0.60, -0.56, None), (0.56, 0.60, None), (1.02, 1.25, None)):
    region = None
    if reg == 'FCU':
        region = ('FCU', 0, 0, 1, 1)
    elif reg == 'EFIS_L':
        region = ('EFIS', 0, 0, 0.5, 1)
    elif reg == 'EFIS_R':
        region = ('EFIS', 0.5, 0, 1, 1)
    gs.quad((x0, GS_FRONT_Y, GS_TOP_Z - GS_LIP), (x1, GS_FRONT_Y, GS_TOP_Z - GS_LIP), (x1, GS_FRONT_Y, GS_TOP_Z),
            (x0, GS_FRONT_Y, GS_TOP_Z), sw='panel', region=region)
for sgn in (-1, 1):
    x = sgn * 1.25
    q = [(x, GS_FRONT_Y, GS_TOP_Z - GS_LIP), (x, GS_REAR_Y, GS_REAR_Z - GS_LIP), (x, GS_REAR_Y, GS_REAR_Z),
         (x, GS_FRONT_Y, GS_TOP_Z)]
    gs.quad(*(q if sgn > 0 else q[::-1]), sw='black')
gs.obj('SLX_A350_Cockpit_Glareshield', COCKPIT)
# FCU 旋鈕
knobs = MB()
for x in (-0.42, -0.14, 0.14, 0.42):
    knobs.cyl((x, GS_FRONT_Y, GS_TOP_Z - 0.052), (x, GS_FRONT_Y - 0.03, GS_TOP_Z - 0.052), 0.019, 20)
for x in (-0.92, -0.70, 0.70, 0.92):
    knobs.cyl((x, GS_FRONT_Y, GS_TOP_Z - 0.055), (x, GS_FRONT_Y - 0.022, GS_TOP_Z - 0.055), 0.016, 16)
knobs.obj('SLX_A350_Cockpit_FCU_Knobs', COCKPIT)

# ---------------------------------------------------------------------------
# 4. 中央台（推力桿、襟翼桿、減速板桿、KCCU）
# ---------------------------------------------------------------------------
print('[v03] 中央台…')
ped = MB()
PED_HW, PED_TOP, PED_FRONT_TOP_Y, PED_REAR_Y = 0.29, 4.98, 32.55, 31.30
# 上表面（PED 區塊）
ped.quad((-PED_HW, PED_REAR_Y, PED_TOP), (PED_HW, PED_REAR_Y, PED_TOP), (PED_HW, PED_FRONT_TOP_Y, PED_TOP),
         (-PED_HW, PED_FRONT_TOP_Y, PED_TOP), region=('PED', 0, 0, 1, 1))
# 側面與後面
for sgn in (-1, 1):
    x = sgn * PED_HW
    q = [(x, PED_REAR_Y, Z_FLOOR), (x, PED_FRONT_TOP_Y, Z_FLOOR), (x, PED_FRONT_TOP_Y, PED_TOP), (x, PED_REAR_Y, PED_TOP)]
    ped.quad(*(q if sgn > 0 else q[::-1]), sw='panel')
ped.quad((PED_HW, PED_REAR_Y, Z_FLOOR), (-PED_HW, PED_REAR_Y, Z_FLOOR), (-PED_HW, PED_REAR_Y, PED_TOP),
         (PED_HW, PED_REAR_Y, PED_TOP), sw='panel')
ped.quad((-PED_HW, PED_FRONT_TOP_Y, Z_FLOOR), (PED_HW, PED_FRONT_TOP_Y, Z_FLOOR), (PED_HW, PED_FRONT_TOP_Y, PED_TOP),
         (-PED_HW, PED_FRONT_TOP_Y, PED_TOP), sw='panel')
# 推力桿座（兩側擋板）與 KCCU 鍵盤
for x in (-0.13, 0.13):
    ped.box((x, 32.08, PED_TOP + 0.03), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.02, 0.30, 0.06, sw='panel')
for x in (-0.145, 0.145):
    ped.box((x, 31.55, PED_TOP + 0.015), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.27, 0.42, 0.03, sw='panel',
            faces={'+z': ('KEYS', 0, 0, 1, 1)})
ped.obj('SLX_A350_Cockpit_Pedestal', COCKPIT)


def lever_build(base, length, knob_w, knob_sw='black'):
    def build(mb):
        b = Vector(base)
        mb.box(b + Vector((0, 0, length / 2)), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.016, 0.022, length, sw='metal')
        mb.box(b + Vector((0, 0, length)), (1, 0, 0), (0, 1, 0), (0, 0, 1), knob_w, 0.04, 0.035, sw=knob_sw)
    return build


# 推力桿：0＝慢車、−45°≈ 起飛推力（桿頭往前）
for side, x in (('L', -0.065), ('R', 0.065)):
    base = (x, 32.02, PED_TOP)
    M = frame(base, (1, 0, 0), (0, 1, 0))
    hinged('SLX_A350_Cockpit_ThrustLever_' + side, COCKPIT, M, lever_build(base, 0.17, 0.06),
           {'travel_min_deg': -50, 'travel_max_deg': 25})
# 襟翼桿（右側）與減速板桿（左側）：正角＝桿頭往後
base = (0.22, 31.92, PED_TOP)
hinged('SLX_A350_Cockpit_FlapLever', COCKPIT, frame(base, (1, 0, 0), (0, 1, 0)), lever_build(base, 0.11, 0.05, 'white'),
       {'travel_min_deg': 0, 'travel_max_deg': 45})
base = (-0.22, 31.96, PED_TOP)
hinged('SLX_A350_Cockpit_SpeedbrakeLever', COCKPIT, frame(base, (1, 0, 0), (0, 1, 0)), lever_build(base, 0.10, 0.04),
       {'travel_min_deg': 0, 'travel_max_deg': 45})
# 起落架桿（主儀表板中央下方、SD 右側）：0＝放下、−60°＝收起
gb = panel_pt(0.25, s_at(4.80), 0.02)
hinged('SLX_A350_Cockpit_GearLever', COCKPIT, frame(gb, (1, 0, 0), (0, 1, 0)),
       lambda mb: (mb.box(gb + Vector((0, -0.05, 0)), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.012, 0.10, 0.012, sw='metal'),
                   mb.cyl(gb + Vector((0, -0.10, 0)), gb + Vector((0, -0.13, 0)), 0.02, 16, sw='white')),
       {'travel_min_deg': -60, 'travel_max_deg': 0})

# ---------------------------------------------------------------------------
# 5. 頂板
# ---------------------------------------------------------------------------
print('[v03] 頂板…')
ov = MB()
OV_F = (31.95, 6.22)
OV_R = (30.55, 6.58)
OV_HW = 0.42
ov.quad((-OV_HW, OV_R[0], OV_R[1]), (OV_HW, OV_R[0], OV_R[1]), (OV_HW, OV_F[0], OV_F[1]), (-OV_HW, OV_F[0], OV_F[1]),
        region=('OVHD', 0, 0, 1, 1))
up = Vector((0, 0, 0.10))
for sgn in (-1, 1):
    x = sgn * OV_HW
    q = [(x, OV_R[0], OV_R[1]), (x, OV_F[0], OV_F[1]), Vector((x, OV_F[0], OV_F[1])) + up,
         Vector((x, OV_R[0], OV_R[1])) + up]
    ov.quad(*(q if sgn < 0 else q[::-1]), sw='panel')
ov.quad((-OV_HW, OV_F[0], OV_F[1]), (OV_HW, OV_F[0], OV_F[1]), Vector((OV_HW, OV_F[0], OV_F[1])) + up,
        Vector((-OV_HW, OV_F[0], OV_F[1])) + up, sw='panel')
ov.obj('SLX_A350_Cockpit_Overhead', COCKPIT)
# 頂板旋鈕與護蓋（少量立體件，其餘為貼圖）
ovk = MB()
ov_dir = (Vector((0, *OV_F)) - Vector((0, *OV_R))).normalized()
ov_n = Vector((1, 0, 0)).cross(ov_dir)
if ov_n.z > 0:
    ov_n = -ov_n
for i in range(4):
    for j in range(4):
        u = (j + 0.5) / 4
        v = (i + 0.85) / 4
        base = Vector((-OV_HW + 2 * OV_HW * u, OV_R[0] + (OV_F[0] - OV_R[0]) * v, OV_R[1] + (OV_F[1] - OV_R[1]) * v))
        ovk.cyl(base, base + ov_n * 0.018, 0.011, 12)
ovk.obj('SLX_A350_Cockpit_Overhead_Knobs', COCKPIT)

# ---------------------------------------------------------------------------
# 6. 側控制台、側桿、座椅、踏板
# ---------------------------------------------------------------------------
print('[v03] 側控制台、座椅…')
cons = MB()
for sgn in (-1, 1):
    wall = half_width_at(32.1, 4.95) - 0.04
    xi = sgn * 0.88
    xo = sgn * wall
    xc = (xi + xo) / 2
    cons.box((xc, 32.10, (Z_FLOOR + 4.95) / 2), (1, 0, 0), (0, 1, 0), (0, 0, 1), abs(xo - xi), 1.0, 4.95 - Z_FLOOR,
             sw='panel')
    # 側邊折疊桌（收起）
    cons.box((sgn * 0.80, 32.45, 4.93), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.10, 0.36, 0.03, sw='trim_dark')
cons.obj('SLX_A350_Cockpit_SideConsoles', COCKPIT)

for side, sgn in (('L', -1), ('R', 1)):
    base = Vector((sgn * 1.00, 32.30, 4.95))
    hp = empty(f'SLX_A350_Cockpit_Sidestick_{side}_Hinge_Pitch', COCKPIT, frame(base, (1, 0, 0), (0, 1, 0)))
    hp['travel_min_deg'], hp['travel_max_deg'] = -16, 16
    hr = empty(f'SLX_A350_Cockpit_Sidestick_{side}_Hinge_Roll', hp, frame(base, (0, 1, 0), (-1, 0, 0)))
    hr['travel_min_deg'], hr['travel_max_deg'] = -20, 20
    mb = MB()
    mb.cyl(base, base + Vector((0, 0, 0.04)), 0.035, 16, sw='black')           # 防塵套
    mb.cyl(base + Vector((0, 0, 0.04)), base + Vector((0, -0.01, 0.15)), 0.017, 14, sw='black')
    mb.box(base + Vector((0, -0.012, 0.17)), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.04, 0.05, 0.06, sw='black')
    Mr = hr.matrix_world.copy()
    inv = Mr.inverted()
    mb.v = [tuple(inv @ Vector(p)) for p in mb.v]
    st = mb.obj(f'SLX_A350_Cockpit_Sidestick_{side}', hr)
    st.matrix_world = Mr


def rounded_box(name, parts, parent, sw='seat', bevel=0.035):
    """parts：[(中心, 尺寸, 繞 X 傾角度)]；合併為一個物件，邊緣倒角。"""
    bm = bmesh.new()
    for c, size, tilt in parts:
        geom = bmesh.ops.create_cube(bm, size=1.0)
        verts = geom['verts']
        bmesh.ops.scale(bm, vec=Vector(size), verts=verts)
        bmesh.ops.rotate(bm, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(math.radians(tilt), 3, 'X'), verts=verts)
        bmesh.ops.translate(bm, vec=Vector(c), verts=verts)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=3, affect='EDGES', profile=0.5)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    layer = me.uv_layers.new(name='UVMap')
    for li in range(len(me.loops)):
        layer.data[li].uv = SW(sw)
    me.materials.append(M_PANEL)
    me.shade_smooth()
    o = bpy.data.objects.new(name, me)
    col.objects.link(o)
    o.parent = parent
    o.matrix_parent_inverse = Matrix.Identity(4)
    return o


for side, sgn in (('L', -1), ('R', 1)):
    x = sgn * 0.52
    rounded_box(f'SLX_A350_Cockpit_Seat_{side}', [
        ((x, 32.08, 4.93), (0.50, 0.50, 0.11), 0),            # 坐墊
        ((x, 31.76, 5.33), (0.50, 0.11, 0.72), -12),          # 椅背
        ((x, 31.68, 5.78), (0.30, 0.10, 0.17), -12),          # 頭枕
        ((x - 0.28, 31.98, 5.10), (0.06, 0.40, 0.06), 0),     # 扶手
        ((x + 0.28, 31.98, 5.10), (0.06, 0.40, 0.06), 0),
    ], COCKPIT)
    rounded_box(f'SLX_A350_Cockpit_SeatBase_{side}', [
        ((x, 32.02, 4.66), (0.30, 0.42, 0.30), 0),
        ((x, 32.02, Z_FLOOR + 0.02), (0.46, 0.60, 0.04), 0),
    ], COCKPIT, sw='metal', bevel=0.01)

ped_mb = MB()
for sgn in (-1, 1):
    for dx in (-0.10, 0.10):
        x = sgn * 0.52 + dx
        ped_mb.box((x, 32.72, 4.60), (1, 0, 0), (0, math.cos(0.5), math.sin(0.5)), (0, -math.sin(0.5), math.cos(0.5)),
                   0.09, 0.26, 0.03, sw='black')
ped_mb.obj('SLX_A350_Cockpit_RudderPedals', COCKPIT)

# ---------------------------------------------------------------------------
# 7. 夜間燈光掛點（F5）：尾翼標誌燈、機翼檢查燈、翼根著陸燈（位置依公開照片推估，需驗證）
# ---------------------------------------------------------------------------
print('[v03] 燈光掛點…')
for n in [o.name for o in OBJ if o.name.startswith(('FX_SLX_Logo_', 'FX_SLX_WingInsp_', 'FX_SLX_Landing_'))]:
    bpy.data.objects.remove(OBJ[n], do_unlink=True)


def fx(name, loc):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = 'SPHERE'
    e.empty_display_size = 0.15
    col.objects.link(e)
    e.parent = ROOT
    e.matrix_parent_inverse = Matrix.Identity(4)
    e.location = Vector(loc)
    return e


def mesh_extreme(obj_name, keep, score):
    o = OBJ[obj_name]
    best = None
    for v in o.data.vertices:
        p = o.matrix_world @ v.co
        if keep(p) and (best is None or score(p) > score(best)):
            best = p
    return best


# 尾翼標誌燈：水平尾翼上表面、翼根外側約 0.6 m，朝上照向垂直尾翼
for side, sgn in (('L', -1), ('R', 1)):
    tail = 'SLX_A350_Horizontal_Tail_' + side
    p = mesh_extreme(tail, lambda q: 2.2 < abs(q.x) < 3.2, lambda q: q.z)
    fx(f'FX_SLX_Logo_{side}', (p.x, p.y, p.z + 0.05))
# 機翼檢查燈：機身側面、機翼前緣翼根上方，朝外照向前緣與發動機
for side, sgn in (('L', -1), ('R', 1)):
    y = 10.6
    t = fus.t_at(y, 4.55, sgn, 720)
    q = Vector(fus.point(y, t))
    fx(f'FX_SLX_WingInsp_{side}', (q.x + sgn * 0.03, q.y, q.z))
# 翼根著陸燈：翼根前緣下方整流罩
for side, sgn in (('L', -1), ('R', 1)):
    fx(f'FX_SLX_Landing_{side}', (sgn * 3.1, 8.3, 2.95))
for o in OBJ:
    if o.name.startswith(('FX_SLX_Logo_', 'FX_SLX_WingInsp_', 'FX_SLX_Landing_')):
        print('   ', o.name, tuple(round(v, 2) for v in o.location))

# ---------------------------------------------------------------------------
# 8. 統計、存檔、匯出
# ---------------------------------------------------------------------------
tot = 0
for o in OBJ:
    if o.type == 'MESH' and o.name.startswith('SLX_A350_Cockpit_') and o.name != 'SLX_A350_Cockpit_Windshield':
        tot += sum(len(p.vertices) - 2 for p in o.data.polygons)
print('[v03] 座艙三角面（不含風擋）', tot)
for m in list(MAT):
    if m.users == 0:
        MAT.remove(m)
for im in list(bpy.data.images):
    if im.users == 0:
        bpy.data.images.remove(im)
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
print('[v03] 完成', DST_BLEND, DST_GLB)
