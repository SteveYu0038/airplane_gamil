# A350-1000 v23（精細化 F26）：起落架支柱、轉向架與支柱艙門細節。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v23.py -- <參數>）：
#   python -I build_a350_v23.py <v22 .blend> <輸出 v23 .blend> <貼圖資料夾> <輸出 .glb>
#
# v04 的支柱與轉向架用方塊和圓柱拼成（每件約 150～290 面），俯仰阻尼器沒有接到支柱，支柱艙門是平板。
# v23 只換這些節點的網格：外筒加凸緣與耳座、撐桿改為兩端帶叉耳的桿件、三角形扭力臂、彎曲的液壓管與束夾、
# 轉向架樑改為圓角截面並加頂點座與煞車拉桿、艙門改為圓角薄板加內側肋條與連桿。
# 機腹主輪艙暗面與艙門重新取樣，貼合整流罩（原本部分沉進蒙皮，邊緣呈鋸齒）。
# 節點名稱、樞軸、extras、機輪與動作都不變。輪框由鏡面鉻改用支柱的淺灰烤漆。
# 形狀與尺寸為遊戲用推估（需驗證）。不加貼圖。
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
OBJ, MAT = bpy.data.objects, bpy.data.materials
P = 'SLX_A350_'
STRUT, STEEL, HOSE = 'M_SLX_GearStrut', 'M_SLX_Titanium', 'M_SLX_HydHose'
GREY = 'M_SLX_WingGrey'
SHARP_DEG = 38


class Mesh:
    """世界座標網格。sx＝−1 時以 x＝cx 為中心鏡射，左右件共用同一組尺寸（局部 x 正向為外側）。"""

    def __init__(self, cx=0.0, cy=0.0, sx=1):
        self.v, self.f, self.m, self.mats = [], [], [], []
        self.cx, self.cy, self.sx = cx, cy, sx

    def pt(self, p):
        return Vector((self.cx + self.sx * p[0], self.cy + p[1], p[2]))

    def mat(self, name):
        if name not in self.mats:
            self.mats.append(name)
        return self.mats.index(name)

    def shell(self, rows, mat, caps=True):
        """rows：每列為封閉截面，相鄰列相接；首尾列加蓋。"""
        b, n, mi = len(self.v), len(rows[0]), self.mat(mat)
        for r in rows:
            self.v += [self.pt(p) for p in r]
        faces = [(b + i * n + j, b + i * n + (j + 1) % n, b + (i + 1) * n + (j + 1) % n, b + (i + 1) * n + j)
                 for i in range(len(rows) - 1) for j in range(n)]
        if caps:
            faces += [tuple(range(b + n - 1, b - 1, -1)), tuple(range(b + (len(rows) - 1) * n, b + len(rows) * n))]
        self.f += faces
        self.m += [mi] * len(faces)

    @staticmethod
    def frame(d):
        d = d.normalized()
        ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((0, 1, 0))
        u = ref.cross(d).normalized()
        return u, d.cross(u)

    def lathe(self, p0, p1, prof, mat, n=16):
        """沿 p0→p1 的旋轉體；prof：[(距 p0 的公尺數, 半徑), …]。"""
        p0, p1 = Vector(p0), Vector(p1)
        d = (p1 - p0).normalized()
        u, w = self.frame(d)
        self.shell([[p0 + d * t + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * r
                     for k in range(n)] for t, r in prof], mat)

    def cyl(self, p0, p1, r, mat, n=12, bevel=0.0):
        length = (Vector(p1) - Vector(p0)).length
        c = min(bevel, r * 0.5, length * 0.3)
        self.lathe(p0, p1, [(0, r - c), (c, r), (length - c, r), (length, r - c)] if c else [(0, r), (length, r)], mat, n)

    def tube(self, pts, r, mat, n=5, sub=3):
        """通過各點的平滑管線（Catmull-Rom）。"""
        q = [Vector(p) for p in pts]
        q = [q[0] * 2 - q[1]] + q + [q[-1] * 2 - q[-2]]
        path = []
        for i in range(1, len(q) - 2):
            for s in range(sub):
                t = s / sub
                path.append(0.5 * (2 * q[i] + (q[i + 1] - q[i - 1]) * t + (2 * q[i - 1] - 5 * q[i] + 4 * q[i + 1] - q[i + 2]) * t * t
                                   + (3 * q[i] - q[i - 1] - 3 * q[i + 1] + q[i + 2]) * t ** 3))
        path.append(q[-2])
        rows = []
        for i, p in enumerate(path):
            u, w = self.frame(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
            rows.append([p + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * r for k in range(n)])
        self.shell(rows, mat)

    def beam(self, p0, p1, w, h, mat, ends=(1.0, 1.0), bevel=0.25, axis=None):
        """圓角矩形截面桿。w 沿 axis（預設水平橫向），h 垂直於桿與 axis；ends 為兩端縮放，中段為 1。"""
        p0, p1 = Vector(p0), Vector(p1)
        d = p1 - p0
        if axis is None:
            u, v = self.frame(d)
        else:
            u = (Vector(axis) - d * Vector(axis).dot(d) / d.length_squared).normalized()
            v = d.normalized().cross(u)
        c = min(w, h) * bevel
        sec = [(-w / 2 + c, -h / 2), (w / 2 - c, -h / 2), (w / 2, -h / 2 + c), (w / 2, h / 2 - c),
               (w / 2 - c, h / 2), (-w / 2 + c, h / 2), (-w / 2, h / 2 - c), (-w / 2, -h / 2 + c)]
        stations = [(0.0, ends[0]), (0.16, 1.0), (0.84, 1.0), (1.0, ends[1])] if ends != (1.0, 1.0) else [(0.0, 1.0), (1.0, 1.0)]
        self.shell([[p0 + d * t + u * a * k + v * b * k for a, b in sec] for t, k in stations], mat)

    def lug(self, c, axis, r, w, mat=STEEL, n=10):
        """銷接耳座：以 c 為中心、沿 axis 的短圓柱。"""
        a = Vector(axis).normalized() * (w / 2)
        self.cyl(Vector(c) - a, Vector(c) + a, r, mat, n, bevel=0.008)

    def plate(self, outline, axis, t, mat):
        """任意多邊形板（outline 為同平面點列），沿 axis 厚 t。"""
        a = Vector(axis).normalized() * (t / 2)
        self.shell([[Vector(p) - a for p in outline], [Vector(p) + a for p in outline]], mat)

    def brace(self, p0, p1, w, h, axis, r):
        """撐桿：桿身加兩端銷接耳座。"""
        self.beam(p0, p1, w, h, STRUT, ends=(0.7, 0.7), axis=axis)
        for p in (p0, p1):
            self.lug(p, axis, r, w * 1.35)


def write(name, m, closed=True):
    """換掉節點的網格，材質依 m.mats；節點、父子關係與 extras 不動。"""
    ob = OBJ[P + name]
    before = tris(ob)
    inv, old = ob.matrix_world.inverted(), ob.data
    me = bpy.data.meshes.new(old.name)
    me.from_pydata([tuple(inv @ p) for p in m.v], [], m.f)
    for n in m.mats:
        me.materials.append(MAT[n])
    me.polygons.foreach_set('material_index', m.m)
    bm = bmesh.new()
    bm.from_mesh(me)
    if closed:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2 and math.degrees(e.calc_face_angle(0)) > SHARP_DEG:
            e.smooth = False
    uv = bm.loops.layers.uv.new('UVMap')               # 這些材質沒有貼圖，UV 只是佔位
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = (0.5, 0.5)
    bm.to_mesh(me)
    bm.free()
    keep = old.name
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    me.name = keep
    print(f'[v23] {name}：{before} → {tris(ob)} 三角面')
    return tris(ob) - before


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
added = 0


def torque_links(m, z_top, z_mid, z_bot, r_top, r_bot, reach, w, sign=-1):
    """上下兩片三角形扭力臂，頂點在支柱後方 reach 處以銷相接。"""
    apex = (0, sign * reach, z_mid)
    for z, r in ((z_top, r_top), (z_bot, r_bot)):
        y = sign * (r - 0.02)
        for s in (-1, 1):                               # 兩側臂
            m.beam((s * w / 2, y, z), (s * w * 0.18, sign * (reach - 0.02), z_mid), 0.035, 0.07, STRUT, axis=X)
        m.beam((0, (y + apex[1]) / 2, (z + z_mid) / 2), (0, apex[1], z_mid), w * 0.45, 0.03, STRUT, axis=X)
        m.lug((0, y, z), X, 0.045, w * 1.15)
    m.lug(apex, X, 0.04, w * 0.65)


# ---------------------------------------------------------------------------
# 1. 前起落架
# ---------------------------------------------------------------------------
np_ = OBJ['SLX_Gear_Nose_Pivot'].matrix_world.translation
steer = OBJ[P + 'NoseGear_Steer_Pivot'].matrix_world.translation
rn = float(OBJ[P + 'NoseWheel_L_Axle']['radius_m'])
zt, zs = np_.z + 0.05, steer.z                         # 2.65、1.55
m = Mesh(np_.x, np_.y)
m.lathe((0, 0, zt), (0, 0, zs), [(0, .13), (.02, .15), (.16, .15), (.18, .135), (.62, .135), (.64, .165), (.70, .165),
                                 (.72, .14), (.86, .14), (.88, .175), (1.0, .175), (1.02, .15), (1.05, .15)], STRUT, 16)
m.cyl((-.27, 0, np_.z - .02), (.27, 0, np_.z - .02), .065, STRUT, 12, .01)
for s in (-1, 1):
    m.lug((s * .27, 0, np_.z - .02), X, .09, .05)
    # 轉向致動器：橫置於轉向環兩側，活塞桿接到支柱前方
    m.cyl((s * .20, -.12, zs + .24), (s * .20, .12, zs + .24), .048, STEEL, 12, .008)
    m.cyl((s * .20, .12, zs + .24), (s * .09, .20, zs + .24), .022, STEEL, 8)
    # 著陸燈燈筒與支架（燈面沿用 NoseGear_Lights）
    m.lathe((s * .12, .06, zs), (s * .12, .195, zs), [(0, .035), (.03, .06), (.10, .088), (.135, .088)], STRUT, 14)
    m.beam((s * .12, .08, zs + .02), (s * .06, .06, zs + .22), .03, .04, STRUT, axis=X)
# 阻力撐桿：由支柱兩側叉臂合到前方樞軸，並有鎖定連桿
for s in (-1, 1):
    m.beam((s * .14, .06, np_.z - .56), (s * .05, .72, np_.z - .31), .045, .08, STRUT, axis=X)
m.brace((0, .70, np_.z - .315), (0, 1.35, np_.z - .05), .10, .10, X, .06)
m.lug((0, .06, np_.z - .56), X, .06, .36)
m.brace((0, .70, np_.z - .315), (0, .30, np_.z - .02), .05, .05, X, .035)
for s in (-1, 1):                                       # 液壓管與束夾
    m.tube([(s * .10, -.13, zt - .05), (s * .11, -.15, 2.2), (s * .09, -.165, 1.95), (s * .12, -.17, zs + .10)], .012, HOSE)
for z in (2.30, 2.05):
    m.beam((-.13, -.135, z), (.13, -.135, z), .05, .02, STEEL, axis=Z)
added += write('Gear4_NoseStrut', m)

m = Mesh(steer.x, steer.y)
m.lathe((0, 0, zs + .10), (0, 0, rn - .02), [(0, .10), (.16, .10), (.17, .115), (.20, .115), (.21, .095), (.86, .095),
                                             (.88, .12), (zs + .10 - rn + .02, .12)], STEEL, 18)
m.cyl((-.225, 0, rn), (.225, 0, rn), .07, STRUT, 14, .01)
for s in (-1, 1):
    m.cyl((s * .10, 0, rn), (s * .15, 0, rn), .095, STRUT, 14, .01)
torque_links(m, zs - .02, (zs + rn) / 2 + .02, rn + .14, .11, .11, .30, .18)
m.beam((0, .06, rn + .10), (0, .20, rn + .02), .10, .05, STRUT, axis=X)          # 拖車接頭
m.lug((0, .20, rn + .02), X, .035, .16)
m.tube([(.06, -.11, zs - .02), (.09, -.20, zs - .25), (.09, -.19, rn + .35), (.08, -.05, rn + .12)], .010, HOSE)
added += write('NoseGear_Steer_Strut', m)

# ---------------------------------------------------------------------------
# 2. 主起落架
# ---------------------------------------------------------------------------
rm = float(OBJ[P + 'MainWheel_F_In_L_Axle']['radius_m'])
AXLE_DY = 1.48
for side, sx in (('L', -1), ('R', 1)):
    q = OBJ[f'SLX_Gear_Main_{side}_Pivot'].matrix_world.translation
    m = Mesh(q.x, q.y, sx)
    top = q.z + .10                                    # 3.55
    m.lathe((0, 0, top), (0, 0, 1.52), [(0, .19), (.02, .21), (.55, .21), (.60, .19), (.80, .19), (.82, .235), (.94, .235),
                                        (.96, .195), (1.42, .195), (1.44, .235), (1.54, .235), (1.56, .20), (1.92, .20),
                                        (1.95, .22), (2.03, .22)], STRUT, 16)
    m.lathe((0, 0, 1.54), (0, 0, rm + .16), [(0, .145), (.42, .145), (.44, .175), (1.54 - rm - .16, .185)], STEEL, 16)
    m.lathe((0, -.47, q.z), (0, .47, q.z), [(0, .08), (.02, .10), (.12, .10), (.16, .125), (.78, .125), (.82, .10), (.92, .10),
                                            (.94, .08)], STRUT, 12)
    # 側撐桿（兩節，中間肘節）與鎖定連桿
    e0, e1, e2 = Vector((-.16, 0, 2.56)), Vector((-1.02, 0, 2.98)), Vector((-1.9, 0, q.z - .05))
    m.brace(e0, e1, .13, .13, Y, .075)
    m.brace(e1, e2, .13, .12, Y, .075)
    m.brace(e1, (-.62, 0, q.z - .08), .06, .06, Y, .04)
    m.cyl((-.95, .11, 3.02), (-.45, .11, q.z - .12), .035, STEEL, 10, .006)       # 下鎖致動器
    # 阻力撐桿：由支柱兩側叉臂合到前方
    f1 = Vector((0, .95, 2.99))
    for s in (-1, 1):
        m.beam((s * .20, .05, 2.36), (s * .07, .97, 3.0), .05, .11, STRUT, axis=X)
    m.lug((0, .05, 2.36), X, .075, .50)
    m.brace(f1, (0, 1.6, q.z - .05), .12, .12, X, .07)
    torque_links(m, 1.60, 1.24, rm + .30, .20, .15, .46, .26)
    # 收放致動器：外筒上段到內側機翼結構
    m.cyl((-.18, -.18, 3.05), (-.75, -.30, 3.32), .055, STRUT, 12, .01)
    m.cyl((-.75, -.30, 3.32), (-1.15, -.38, q.z + .02), .03, STEEL, 10)
    for s in (-1, 1):                                   # 液壓管：沿外筒後側下行，在扭力臂旁留鬆弛彎
        m.tube([(s * .10, -.20, 3.45), (s * .11, -.215, 2.9), (s * .13, -.225, 2.2), (s * .14, -.23, 1.75),
                (s * .19, -.33, 1.40), (s * .16, -.24, rm + .42), (s * .07, -.16, rm + .30)], .016, HOSE)
    for z in (2.95, 2.35, 1.88):
        m.beam((-.17, -.205, z), (.17, -.205, z), .06, .025, STEEL, axis=Z)
    added += write(f'Gear4_MainStrut_{side}', m)

    m = Mesh(q.x, q.y, sx)
    zb = rm + .03
    ys = (-1.72, -1.60, -1.30, -.35, 0.0, .35, 1.30, 1.60, 1.72)
    hs = (.12, .20, .22, .26, .32, .26, .22, .20, .12)
    rows = []
    for y, h in zip(ys, hs):                           # 轉向架樑：圓角截面，中央加高
        w = .20 if abs(y) < 1.7 else .13
        rows.append([Vector((w / 2 * math.copysign(abs(math.cos(a)) ** .55, math.cos(a)), y,
                             zb + h / 2 * math.copysign(abs(math.sin(a)) ** .55, math.sin(a))))
                     for a in (2 * math.pi * (k + .5) / 12 for k in range(12))])
    m.shell(rows, STRUT)
    m.cyl((-.19, 0, rm + .10), (.19, 0, rm + .10), .125, STEEL, 16, .012)          # 轉向架樞軸
    for dy in (-AXLE_DY, 0.0, AXLE_DY):
        m.cyl((-.60, dy, rm), (.60, dy, rm), .08, STRUT, 12)
        for s in (-1, 1):
            m.cyl((s * .10, dy, rm), (s * .21, dy, rm), .125, STRUT, 10, .012)     # 輪軸凸緣
    for s in (-1, 1):                                   # 頂升座（前後端）與煞車拉桿
        m.lathe((0, s * 1.50, rm - .06), (0, s * 1.50, rm - .17), [(0, .06), (.05, .05), (.11, .025)], STEEL, 10)
        for a, b in ((-AXLE_DY + .16, -.14), (.14, AXLE_DY - .16)):
            m.cyl((s * .16, a, rm - .13), (s * .16, b, rm - .13), .018, STEEL, 8)
        # 煞車油管：由支柱下端分到前後輪軸
        for e in (-1, 1):
            m.tube([(s * .08, e * .12, rm + .22), (s * .13, e * .45, rm + .17), (s * .13, e * 1.05, rm + .14),
                    (s * .20, e * 1.38, rm + .10)], .010, HOSE)
    # 俯仰阻尼器：上端埋入支柱，轉向架傾斜時仍相接
    m.lug((0, .92, rm + .16), X, .055, .16)
    m.cyl((0, .92, rm + .16), (0, .46, rm + .40), .05, STRUT, 12, .01)
    m.cyl((0, .46, rm + .40), (0, .04, rm + .62), .028, STEEL, 10)
    added += write(f'MainGear_Bogie_{side}', m)

    # 支柱艙門：外側圓角薄板、內側肋條與兩支連桿（固定在支柱上，隨起落架收放）
    m = Mesh(q.x, q.y, sx)

    def door_pt(y, z, d):                              # 微向外鼓，前後緣略內收
        return Vector((.315 + .025 * (1 - (y / .68) ** 2) - d, y, z))
    outline = []
    y0, y1, z0, z1, rc = -.67, .68, 1.67, 3.53, .16
    for cy, cz, a0 in ((y1 - rc, z0 + rc, -90), (y1, z1, 0), (y0, z1, 90), (y0 + rc, z0 + rc, 180)):
        outline += [(cy, cz)] if a0 in (0, 90) else [(cy + rc * math.cos(math.radians(a0 + k * 22.5)),
                                                      cz + rc * math.sin(math.radians(a0 + k * 22.5))) for k in range(5)]
    n = 7
    zs_ = [z0 + (z1 - z0) * t for t in (0, .02, .045, .087, .5, 1)]

    def half(z):                                       # 該高度的前後緣（下緣圓角）
        k = max(0.0, 1 - (z - z0) / rc)
        c = rc * (1 - math.sqrt(max(0.0, 1 - k * k)))
        return y0 + c, y1 - c
    rows_o = [[door_pt(half(z)[0] + (half(z)[1] - half(z)[0]) * i / n, z, 0) for i in range(n + 1)] for z in zs_]
    rows_i = [[p - Vector((.03, 0, 0)) for p in r] for r in rows_o]
    m.shell([o + i[::-1] for o, i in zip(rows_o, rows_i)], GREY)
    for z in (1.95, 2.55, 3.15):
        m.beam((.29, -.58, z), (.29, .60, z), .05, .035, GREY, axis=Z)
    for y in (-.36, .38):
        m.beam((.285, y, 1.82), (.285, y, 3.45), .05, .04, GREY, axis=Y)
    for z in (1.98, 2.70):
        m.beam((.27, .02, z), (.14, .02, z - .03), .05, .05, GREY, axis=Y)
    added += write(f'MainGear_Door_{side}', m)

# ---------------------------------------------------------------------------
# 3. 前起落架支柱艙門（左右各一片）
# ---------------------------------------------------------------------------
m = Mesh(np_.x, np_.y)
for s in (-1, 1):
    y0, y1, z0, z1, rc, n = -.52, 1.02, 1.92, 2.77, .14, 7
    zs_ = [z0, z0 + .02, z0 + .06, z0 + rc, z1]
    rows = []
    for z in zs_:
        k = max(0.0, 1 - (z - z0) / rc)
        c = rc * (1 - math.sqrt(max(0.0, 1 - k * k)))
        a, b = y0 + c, y1 - c
        o = [Vector((s * (.625 + .018 * (1 - ((2 * i / n) - 1) ** 2) - .03 * (z1 - z)), a + (b - a) * i / n, z)) for i in range(n + 1)]
        rows.append(o + [p - Vector((s * .028, 0, 0)) for p in o[::-1]])
    m.shell(rows, 'M_SLX_EarthGold')
    for z in (2.08, 2.30):
        m.beam((s * .588, -.42, z), (s * .588, .92, z), .04, .03, GREY, axis=Z)
    for y in (-.25, .25, .75):
        m.beam((s * .585, y, 1.98), (s * .60, y, 2.45), .04, .03, GREY, axis=Y)
    m.cyl((s * .58, .05, 2.20), (s * .13, .02, 2.32), .02, STEEL, 8)               # 連桿
    m.lug((s * .58, .05, 2.20), Y, .035, .08)
added += write('NoseGear_Doors', m)

# ---------------------------------------------------------------------------
# 4. 機腹主輪艙暗面與艙門：範圍、鉸鏈與開度不變，兩者共用取樣線，間距固定
# ---------------------------------------------------------------------------
trees = []
for n in ('Fuselage', 'Belly_Fairing'):
    o = OBJ[P + n]
    trees.append(BVHTree.FromPolygons([o.matrix_world @ v.co for v in o.data.vertices], [list(f.vertices) for f in o.data.polygons]))


def skin(x, y):
    hits = [h for h in (t.ray_cast(Vector((x, y, -1.0)), Z) for t in trees) if h[0]]
    if not hits:
        raise SystemExit(f'({x:.2f}, {y:.2f}) 沒有打到機腹')
    p, nor = min(hits, key=lambda h: h[0].z)[:2]
    return p, (nor if nor.z < 0 else -nor)


WELL_LIFT, DOOR_LIFT, DOOR_T = .007, .018, .035
XD = [.9 + 1.5 * i / 8 for i in range(9)]              # 艙門寬 0.9～2.4 m
XW = XD + [2.6, 2.8, 3.0]                              # 輪艙再往外 0.6 m（支柱通道，維持開口）
YS = [-5.4 + 4.6 * j / 22 for j in range(23)]


def sheet(m, xs, sx, lift, mat, up=False):
    """貼蒙皮的曲面格點；up＝True 時朝機身內側。回傳起始頂點編號。"""
    b, n, mi = len(m.v), len(xs), m.mat(mat)
    for y in YS:
        for x in xs:
            p, nor = skin(sx * x, y)
            m.v.append(p + nor * lift)
    for j in range(len(YS) - 1):
        for i in range(n - 1):
            k = b + j * n + i
            q = (k, k + n, k + n + 1, k + 1)
            m.f.append(q if (sx > 0) != up else q[::-1])
            m.m.append(mi)
    return b


low = 9.0
for side, sx in (('L', -1), ('R', 1)):
    m = Mesh()
    sheet(m, XW, sx, WELL_LIFT, 'M_SLX_DarkDuct')
    for f in m.f:                                      # 面中心與邊中點都要在蒙皮外
        pts = [m.v[k] for k in f]
        for c in [sum(pts, Vector()) / 4] + [(pts[k] + pts[(k + 1) % 4]) / 2 for k in range(4)]:
            low = min(low, skin(c.x, c.y)[0].z - c.z)
    added += write(f'MainWell_{side}', m, closed=False)

    outer = OBJ[P + f'MainDoor_{side}'].data.materials[0].name
    m = Mesh()
    a = sheet(m, XD, sx, DOOR_LIFT, outer)
    b = sheet(m, XD, sx, DOOR_LIFT - DOOR_T, GREY, up=True)
    n, r, mi = len(XD), len(YS), m.mat(GREY)
    rim = [i for i in range(n)] + [j * n + n - 1 for j in range(1, r)] + \
          [(r - 1) * n + i for i in range(n - 2, -1, -1)] + [j * n for j in range(r - 2, 0, -1)]
    for k, i in enumerate(rim):
        j = rim[(k + 1) % len(rim)]
        q = (a + i, a + j, b + j, b + i)
        m.f.append(q if sx > 0 else q[::-1])
        m.m.append(mi)
    added += write(f'MainDoor_{side}', m)
print(f'[v23] 輪艙暗面離蒙皮最小 {low * 1000:.1f} mm')
if low < .001:
    raise SystemExit('輪艙暗面沉進蒙皮')

# ---------------------------------------------------------------------------
# 5. 輪框：鏡面鉻 → 淺灰烤漆
# ---------------------------------------------------------------------------
rims = 0
for o in OBJ:
    if o.type == 'MESH' and o.name.startswith((P + 'MainWheel_', P + 'NoseWheel_')):
        for slot in o.material_slots:
            if slot.material and slot.material.name == 'M_SLX_ChromeLip':
                slot.material = MAT[STRUT]
                rims += 1
if rims != 14:
    raise SystemExit(f'輪框應為 14 個，實際 {rims}')
print(f'[v23] 起落架增加 {added} 三角面；輪框換材質 {rims} 個')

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
print('[v23] 完成', DST_BLEND, DST_GLB)
