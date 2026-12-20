# A350-1000 v06（精細化 F8）：發動機重建（短艙、反推套筒、風扇、核心排氣、吊架）。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_engine_v06.py -- <參數>）：
#   python -I build_a350_engine_v06.py <v05 .blend> <輸出 v06 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v05 為底，移除 v01 的 SLX_A350_EngineNacelle／Fan／Exhaust／Pylon（左右），改建：
#   - 短艙：沿用 v01 的外形站位（y 1.83～7.67 m、外徑 1.44～1.87 m、水平／垂直 1.031 的橢圓截面）以平滑曲線
#     重建，96 等分。材質分區同 v01：進氣口唇緣鍍鉻、外殼珍珠白、金色飾帶 y 2.95～3.85、涵道內壁深灰。
#     y 3.95 以前為固定的風扇罩 SLX_A350_Engine6_Cowl_<側>；以後為反推套筒 SLX_A350_Engine6_Sleeve_<側>，
#     掛在 SLX_A350_Engine6_Reverser_<側>_Slide（extras travel_m：全開時往後平移距離；slide_axis：Blender 本地方向）。
#   - 反推葉柵 SLX_A350_Engine6_Cascade_<側>：收起時藏在套筒內，套筒後移後露出（遊戲端收起時隱藏）。
#   - 風扇 22 片寬弦後掠扭轉葉片 SLX_A350_Engine6_Fan_<側> 與整流錐 SLX_A350_Engine6_Spinner_<側>，掛在
#     既有的 SLX_EngineFan_<側>_Pivot（樞軸移到短艙軸心 z 2.67，遊戲端繞本地 Z 轉動不變）。
#   - 出口導流葉片 SLX_A350_Engine6_OGV_<側>（40 片）、核心罩與排氣噴嘴、尾錐 SLX_A350_Engine6_Core_<側>。
#   - 吊架 SLX_A350_Engine6_Pylon_<側>：上緣貼合主翼下表面（光線投射），後段整流罩蓋在核心噴嘴上方。
#   - 既有發動機字樣 SLX_A350_EngineDecal_<側> 重新貼合新外殼（外 5 mm）。
# 葉片數、反推型式與尺寸依公開照片與一般大涵道比發動機比例推估，非原廠圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
col = bpy.data.collections['07_STARLUX_A350_1000']

CZ = 2.67          # 短艙軸心高度（v01 短艙截面中心）
ELL = 1.031        # 水平半徑／垂直半徑
Y_SPLIT = 3.95     # 風扇罩與反推套筒分界
REV_TRAVEL = 0.55  # 反推套筒全開後移距離（推估）
N_NAC = 96

REMOVE = []
for s in 'LR':
    REMOVE += [f'SLX_A350_Engine{p}_{s}' for p in ('Nacelle', 'Fan', 'Exhaust', 'Pylon')]
for o in list(OBJ):
    if o.name in REMOVE or o.name.startswith('SLX_A350_Engine6_'):
        OBJ.remove(o, do_unlink=True)


def mat(name):
    m = MAT.get(name)
    if m is None:
        raise SystemExit(f'找不到材質 {name}')
    return m


M_WHITE = mat('M_SLX_PearlWhite')
M_CHROME = mat('M_SLX_ChromeLip')
M_GOLD = mat('M_SLX_EarthGold')
M_DUCT = mat('M_SLX_DarkDuct')
M_TI = mat('M_SLX_Titanium')
M_FAN = mat('M_SLX_FanBlades')
M_GREY = mat('M_SLX_WingGrey')


# ---------------------------------------------------------------------------
# 網格累加器（世界座標）
# ---------------------------------------------------------------------------
class MB:
    def __init__(self):
        self.v, self.f, self.mi, self.mats = [], [], [], []

    def _m(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def poly(self, pts, m):
        b = len(self.v)
        self.v += [Vector(p) for p in pts]
        self.f.append(tuple(range(b, b + len(pts))))
        self.mi.append(self._m(m))

    def revolve(self, cx, prof, mats, n, ell=1.0, closed=False):
        """繞平行世界 Y 軸（x=cx、z=CZ）旋轉 (y, r) 輪廓；mats[i] 為第 i 段材質。
        輪廓沿外表面往後、內表面往前走時法線朝外（朝空氣）。r=0 的端點產生三角形。"""
        pts = list(prof) + ([prof[0]] if closed else [])
        ring = lambda y, r: [Vector((cx + r * math.cos(2 * math.pi * k / n), y,
                                     CZ + r / ell * math.sin(2 * math.pi * k / n))) for k in range(n)]
        R = [ring(y, r) for (y, r) in pts]
        for i in range(len(pts) - 1):
            m = mats[i % len(mats)] if isinstance(mats, list) else mats
            A, B = R[i], R[i + 1]
            for k in range(n):
                k2 = (k + 1) % n
                if pts[i][1] < 1e-6:
                    self.poly([A[0], B[k2], B[k]], m)
                elif pts[i + 1][1] < 1e-6:
                    self.poly([A[k], A[k2], B[0]], m)
                else:
                    self.poly([A[k], A[k2], B[k2], B[k]], m)

    def flip_if_inside_out(self):
        vol = 0.0
        for f in self.f:
            a = self.v[f[0]]
            for j in range(1, len(f) - 1):
                vol += a.dot(self.v[f[j]].cross(self.v[f[j + 1]]))
        if vol < 0:
            self.f = [tuple(reversed(f)) for f in self.f]
        return vol

    def obj(self, name, parent, sharp_deg=40, merge=True):
        bpy.context.view_layer.update()
        inv = parent.matrix_world.inverted()
        me = bpy.data.meshes.new(name)
        me.from_pydata([tuple(inv @ p) for p in self.v], [], self.f)
        for m in self.mats:
            me.materials.append(m)
        for poly, i in zip(me.polygons, self.mi):
            poly.material_index = i
        if merge:
            # 每個面各自建頂點，合併重合頂點後平滑著色才會連續
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bm.to_mesh(me)
            bm.free()
        uv = me.uv_layers.new(name='UVMap')
        for d in uv.data:
            d.uv = (0.5, 0.5)
        me.validate(clean_customdata=False)
        me.shade_smooth()
        if hasattr(me, 'set_sharp_from_angle'):
            me.set_sharp_from_angle(angle=math.radians(sharp_deg))
        o = OBJ.new(name, me)
        col.objects.link(o)
        o.parent = parent
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Identity(4)
        return o


def empty(name, parent, M, **extras):
    e = OBJ.new(name, None)
    e.empty_display_type = 'ARROWS'
    e.empty_display_size = 0.4
    col.objects.link(e)
    e.parent = parent
    e.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    e.matrix_basis = parent.matrix_world.inverted() @ M
    for k, v in extras.items():
        e[k] = v
    return e


# ---------------------------------------------------------------------------
# 輪廓工具
# ---------------------------------------------------------------------------
def pchip(xs, ys):
    """單調三次 Hermite 插值（xs 遞增）。"""
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        x = min(max(x, xs[0]), xs[-1])
        i = max(0, min(n - 2, next((k for k in range(n - 1) if x <= xs[k + 1]), n - 2)))
        t = (x - xs[i]) / h[i]
        h00, h10 = 2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t
        h01, h11 = -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2
        return h00 * ys[i] + h10 * h[i] * m[i] + h01 * ys[i + 1] + h11 * h[i] * m[i + 1]
    return f


def stations(y0, y1, n, must=()):
    """y0→y1 之間 n 段的取樣點（兩端加密），並插入必要站位。"""
    out = [y0 + (y1 - y0) * (0.5 - 0.5 * math.cos(math.pi * i / n)) for i in range(n + 1)]
    for m in must:
        if min(y0, y1) < m < max(y0, y1):
            out.append(m)
    out = sorted(set(round(v, 5) for v in out), reverse=y1 < y0)
    return out


# v01 短艙外形站位（水平半徑）
R_OUT = pchip([1.83, 2.25, 2.95, 3.85, 4.95, 6.35, 7.20, 7.57], [1.44, 1.55, 1.69, 1.80, 1.86, 1.87, 1.84, 1.74])
R_IN = pchip([1.89, 4.00, 6.15, 6.90, 7.30, 7.57], [1.35, 1.455, 1.51, 1.505, 1.53, 1.58])
LIP_C, LIP_A, LIP_B = (7.57, 1.66), 0.10, 0.08   # 唇緣橢圓弧（中心、軸向半軸、徑向半軸）
GOLD = (2.95, 3.85)
CHROME_Y = 7.42


def nacelle_profiles():
    """回傳（風扇罩封閉輪廓, 材質）與（套筒封閉輪廓, 材質）。輪廓方向：外表面往後、內表面往前。"""
    outer_f = [(y, R_OUT(y)) for y in stations(7.57, Y_SPLIT, 26, must=(CHROME_Y, 7.2, 6.35, 4.95))]
    outer_s = [(y, R_OUT(y)) for y in stations(Y_SPLIT, 1.83, 16, must=GOLD + (2.25,))]
    inner_s = [(y, R_IN(y)) for y in stations(1.89, Y_SPLIT, 10)]
    inner_f = [(y, R_IN(y)) for y in stations(Y_SPLIT, 7.57, 20, must=(6.15, 6.9, 7.3, CHROME_Y))]
    nose = []
    for i in range(1, 12):
        a = -math.pi / 2 + math.pi * i / 12       # 由內側（-90°）經前緣（0°）到外側（+90°）
        nose.append((LIP_C[0] + LIP_A * math.cos(a), LIP_C[1] + LIP_B * math.sin(a)))
    # 風扇罩：內壁（往前）→ 唇緣 → 外殼（往後）→ 封板回內壁
    cowl = inner_f + nose + outer_f
    sleeve = outer_s + [(1.86, 1.395)] + inner_s

    def mats_for(prof, closed_seg_mat):
        ms = []
        for i in range(len(prof)):
            (y0, r0), (y1, r1) = prof[i], prof[(i + 1) % len(prof)]
            ym, rm = (y0 + y1) / 2, (r0 + r1) / 2
            if i == len(prof) - 1:
                ms.append(closed_seg_mat)
                continue
            is_outer = rm > R_IN(ym) + 0.08 or ym > 7.5
            if ym > CHROME_Y:
                ms.append(M_CHROME)
            elif is_outer and GOLD[0] <= ym <= GOLD[1]:
                ms.append(M_GOLD)
            elif is_outer:
                ms.append(M_WHITE)
            elif ym < 6.05:
                ms.append(M_DUCT)
            else:
                ms.append(M_WHITE)
        return ms
    return (cowl, mats_for(cowl, M_DUCT)), (sleeve, mats_for(sleeve, M_DUCT))


def fan_blades(mb, cx, y0, n_blades=22):
    r_root, r_tip = 0.46, 1.44
    NS, NC = 11, 8
    for b in range(n_blades):
        phi0 = 2 * math.pi * b / n_blades
        secs = []
        for i in range(NS + 1):
            s = i / NS
            r = r_root + (r_tip - r_root) * s
            c = 0.30 + 0.30 * s - 0.08 * s * s                 # 弦長（寬弦）
            beta = math.radians(28 + 34 * s ** 0.9)             # 與軸線夾角（扭轉）
            yc = y0 + 0.02 - 0.09 * s * s                       # 後掠
            tc = 0.06 * s * s                                   # 切向前傾（弧長，公尺）
            thick = c * (0.10 * (1 - s) + 0.035 * s)
            camber = c * (0.05 * (1 - s) + 0.02 * s)
            d = (math.sin(beta), -math.cos(beta))               # 弦向（切向, 軸向）：前緣→後緣
            nrm = (math.cos(beta), math.sin(beta))
            ring = []
            xs = [0.5 - 0.5 * math.cos(math.pi * k / NC) for k in range(NC + 1)]
            upper = []
            lower = []
            for x in xs:
                t = 5 * thick * (0.2969 * math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4)
                cam = camber * 4 * x * (1 - x)
                for sgn, lst in ((1, upper), (-1, lower)):
                    h = cam + sgn * t
                    tt = tc + (x - 0.5) * c * d[0] + h * nrm[0]
                    yy = yc + (x - 0.5) * c * d[1] + h * nrm[1]
                    lst.append((tt, yy))
            pts2 = upper + list(reversed(lower[1:-1]))
            for (tt, yy) in pts2:
                ang = phi0 + tt / r
                ring.append(Vector((cx + r * math.cos(ang), yy, CZ + r * math.sin(ang))))
            secs.append(ring)
        m = len(secs[0])
        for i in range(NS):
            A, B = secs[i], secs[i + 1]
            for k in range(m):
                k2 = (k + 1) % m
                mb.poly([A[k], A[k2], B[k2], B[k]], M_FAN)
        mb.poly(list(reversed(secs[0])), M_FAN)
        mb.poly(secs[-1], M_FAN)


def build_engine(side, cx):
    eng = OBJ[f'SLX_Engine_{side}_Pivot']
    fan_pivot = OBJ[f'SLX_EngineFan_{side}_Pivot']
    # 風扇樞軸移到短艙軸心（v01 在 z 2.62，與短艙軸心差 5 cm，轉動時葉尖會擦到涵道）
    bpy.context.view_layer.update()
    fw = fan_pivot.matrix_world.copy()
    fw.translation = Vector((cx, 6.40, CZ))
    fan_pivot.matrix_basis = eng.matrix_world.inverted() @ fw
    bpy.context.view_layer.update()

    (cowl, cowl_m), (sleeve, sleeve_m) = nacelle_profiles()
    mb = MB()
    mb.revolve(cx, cowl, cowl_m, N_NAC, ELL, closed=True)
    vol = mb.flip_if_inside_out()
    mb.obj(f'SLX_A350_Engine6_Cowl_{side}', eng)

    slide = empty(f'SLX_A350_Engine6_Reverser_{side}_Slide', eng, Matrix.Translation((cx, Y_SPLIT, CZ)),
                  travel_m=REV_TRAVEL, slide_axis=[0.0, -1.0, 0.0])
    mb = MB()
    mb.revolve(cx, sleeve, sleeve_m, N_NAC, ELL, closed=True)
    mb.flip_if_inside_out()
    mb.obj(f'SLX_A350_Engine6_Sleeve_{side}', slide)

    # 反推葉柵：6 道斜向導流環＋32 根軸向肋（雙面），頂部 ±16° 為吊架區不設
    mb = MB()
    y_hi, y_lo = Y_SPLIT - 0.04, Y_SPLIT - REV_TRAVEL + 0.04
    r_in, r_out = 1.56, 1.74
    n = 72
    th0, th1 = math.radians(90 + 16), math.radians(90 - 16 + 360)
    angs = [th0 + (th1 - th0) * k / n for k in range(n + 1)]
    P = lambda y, r, a: Vector((cx + r * math.cos(a), y, CZ + r / ELL * math.sin(a)))
    for j in range(6):
        y = y_hi - (y_hi - y_lo) * (j + 0.5) / 6
        for k in range(n):
            a0, a1 = angs[k], angs[k + 1]
            q = [P(y + 0.035, r_in, a0), P(y + 0.035, r_in, a1), P(y - 0.035, r_out, a1), P(y - 0.035, r_out, a0)]
            mb.poly(q, M_DUCT)
            mb.poly(list(reversed(q)), M_DUCT)
    for k in range(0, n + 1, max(1, n // 32)):
        a = angs[k]
        q = [P(y_hi, r_in, a), P(y_lo, r_in, a), P(y_lo, r_out, a), P(y_hi, r_out, a)]
        mb.poly(q, M_GREY)
        mb.poly(list(reversed(q)), M_GREY)
    mb.obj(f'SLX_A350_Engine6_Cascade_{side}', eng, sharp_deg=30, merge=False)

    # 風扇與整流錐（掛風扇樞軸）
    mb = MB()
    fan_blades(mb, cx, 6.40)
    mb.flip_if_inside_out()
    mb.obj(f'SLX_A350_Engine6_Fan_{side}', fan_pivot, sharp_deg=60)
    mb = MB()
    sp = [(7.14, 0.0)] + [(7.14 - 0.84 * (1 - math.cos(math.pi / 2 * t)), 0.49 * math.sin(math.pi / 2 * t) ** 0.85)
                          for t in [i / 14 for i in range(1, 15)]] + [(5.98, 0.50), (5.98, 0.0)]
    mb.revolve(cx, sp, M_TI, 48)
    mb.flip_if_inside_out()
    mb.obj(f'SLX_A350_Engine6_Spinner_{side}', fan_pivot)

    # 核心罩、排氣噴嘴、尾錐
    core_out = pchip([1.35, 2.2, 3.2, 4.2, 5.0, 5.6, 5.98], [0.88, 1.06, 1.11, 1.06, 0.92, 0.70, 0.50])
    front = [(5.98, 0.0)]
    cowl_p = [(y, core_out(y)) for y in stations(5.98, 1.35, 30, must=(3.1,))]
    nozzle = [(1.33, 0.86), (1.36, 0.83), (1.9, 0.80), (2.2, 0.79), (2.2, 0.56)]
    plug = pchip([-0.20, 0.0, 0.4, 0.9, 1.35, 2.2], [0.0, 0.10, 0.31, 0.50, 0.58, 0.56])
    plug_p = [(y, plug(y)) for y in stations(2.2, -0.20, 18)][1:]
    prof = front + cowl_p + nozzle + plug_p
    ms = []
    n_cowl_end = len(front) + len(cowl_p) - 1           # 最後一個外罩點的索引
    n_nozzle_end = n_cowl_end + len(nozzle)
    for i in range(len(prof) - 1):
        ym = (prof[i][0] + prof[i + 1][0]) / 2
        if i < n_cowl_end:
            ms.append(M_GREY if ym > 3.1 else M_TI)       # 前段（涵道內可見）灰、後段鈦色
        elif i < n_nozzle_end:
            ms.append(M_DUCT)                            # 噴嘴唇緣內側、內壁、渦輪面
        else:
            ms.append(M_TI)                              # 尾錐
    mb = MB()
    mb.revolve(cx, prof, ms, 64)
    mb.flip_if_inside_out()
    mb.obj(f'SLX_A350_Engine6_Core_{side}', eng)

    # 出口導流葉片（40 片，薄板 10° 交錯）
    mb = MB()
    for k in range(40):
        a = 2 * math.pi * (k + 0.5) / 40
        ca, sa = math.cos(a), math.sin(a)
        r0 = core_out(5.45) - 0.02
        r1 = R_IN(5.45) / math.sqrt(ca * ca + (ELL * sa) ** 2) * 1.0 + 0.01   # 橢圓內壁沿此方向的半徑
        st = math.radians(10)
        pts = []
        for (r, ) in ((r0,), (r1,)):
            for (dy, dt) in ((0.15, 0.006), (-0.15, 0.006), (-0.15, -0.006), (0.15, -0.006)):
                yy = 5.45 + dy * math.cos(st)
                tt = dy * math.sin(st) + dt
                ang = a + tt / r
                pts.append(Vector((cx + r * math.cos(ang), yy, CZ + r * math.sin(ang))))
        A, B = pts[:4], pts[4:]
        for i in range(4):
            i2 = (i + 1) % 4
            mb.poly([A[i], A[i2], B[i2], B[i]], M_TI)
        mb.poly(list(reversed(A)), M_TI)
        mb.poly(B, M_TI)
    mb.flip_if_inside_out()
    mb.obj(f'SLX_A350_Engine6_OGV_{side}', eng, sharp_deg=30)

    # 吊架：上緣貼主翼下表面
    wing = OBJ[f'SLX_A350_Wing_{side}']
    dg = bpy.context.evaluated_depsgraph_get()
    we = wing.evaluated_get(dg)
    wm = we.to_mesh()
    bvh = BVHTree.FromPolygons([tuple(we.matrix_world @ v.co) for v in wm.vertices], [tuple(p.vertices) for p in wm.polygons])
    we.to_mesh_clear()

    def wing_low(y):
        hit = bvh.ray_cast(Vector((cx, y, 3.0)), Vector((0, 0, 1)), 6.0)
        return hit[0].z if hit[0] is not None else None

    ys = stations(5.92, 0.05, 44, must=(Y_SPLIT, 1.95))
    secs = []
    for y in ys:
        w = 0.32
        if y > 5.35:
            w *= math.sqrt(max(0.0, min(1.0, (5.92 - y) / 0.57))) * 0.95 + 0.05
        if y < 1.3:
            w *= 0.25 + 0.75 * max(0.0, (y - 0.05) / 1.25)
        zl = wing_low(y)
        z_top = (zl + 0.10) if zl is not None else None
        nose_top = 4.62 + (5.15 - 4.62) * min(1.0, max(0.0, (5.92 - y) / 2.4)) ** 0.7
        z_top = nose_top if z_top is None else max(min(z_top, 5.30), nose_top if y > 3.6 else 0)
        z_bot = 4.30 if y >= 1.95 else 4.30 + (4.90 - 4.30) * ((1.95 - y) / 1.90) ** 1.3
        if z_top - z_bot < 0.12:
            z_top = z_bot + 0.12
        zm, hh = (z_top + z_bot) / 2, (z_top - z_bot) / 2
        ring = []
        for k in range(20):
            a = 2 * math.pi * k / 20
            ca, sa = math.cos(a), math.sin(a)
            ex = 0.5   # 超橢圓（|x|^4 + |z|^4 = 1）
            px = math.copysign(abs(ca) ** ex, ca) * max(w, 0.02)
            pz = math.copysign(abs(sa) ** ex, sa) * hh
            ring.append(Vector((cx + px, y, zm + pz)))
        secs.append(ring)
    mb = MB()
    for i in range(len(secs) - 1):
        A, B = secs[i], secs[i + 1]
        for k in range(20):
            k2 = (k + 1) % 20
            mb.poly([A[k], A[k2], B[k2], B[k]], M_GREY)
    mb.poly(list(reversed(secs[0])), M_GREY)
    mb.poly(secs[-1], M_GREY)
    mb.flip_if_inside_out()
    mb.obj(f'SLX_A350_Engine6_Pylon_{side}', eng, sharp_deg=50)

    # 發動機字樣：重新貼合新外殼（外 5 mm）
    dec = OBJ.get(f'SLX_A350_EngineDecal_{side}')
    if dec is not None:
        mw = dec.matrix_world
        inv = mw.inverted()
        wpts = [mw @ v.co for v in dec.data.vertices]
        rho = [math.hypot(p.x - cx, (p.z - CZ) * ELL) for p in wpts]
        base = {}
        for p, r in zip(wpts, rho):
            key = round(p.y, 2)
            base[key] = min(base.get(key, 9), r)
        for v, p, r in zip(dec.data.vertices, wpts, rho):
            a = math.atan2((p.z - CZ) * ELL, p.x - cx)
            rn = R_OUT(p.y) + 0.005 + (r - base[round(p.y, 2)])
            v.co = inv @ Vector((cx + rn * math.cos(a), p.y, CZ + rn / ELL * math.sin(a)))
    return vol


for side, cx in (('L', -10.65), ('R', 10.65)):
    build_engine(side, cx)

# ---------------------------------------------------------------------------
# 存檔與匯出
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
tris = lambda pre: sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in OBJ
                       if o.type == 'MESH' and o.name.startswith(pre))
for part in ('Cowl', 'Sleeve', 'Cascade', 'Fan', 'Spinner', 'Core', 'OGV', 'Pylon'):
    print(f'[v06] {part}', tris(f'SLX_A350_Engine6_{part}_'))
print('[v06] 發動機合計', tris('SLX_A350_Engine6_'))
print('[v06] 完成', DST_BLEND, DST_GLB)
