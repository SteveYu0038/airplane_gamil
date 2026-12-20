"""A350-1000 v02 外形共用定義（純 Python，Blender 建置腳本與貼圖產生腳本共用）。

座標：Blender 單位公尺，+Y 機頭、+Z 上、+X 右翼（左側為 x<0）。
機身截面參數 t ∈ [0,1)：0 = 機腹中線，往左側（x<0）遞增，0.5 = 機背中線，再經右側回到機腹。
"""
import json
import math
import os

NOSE_TIP_Y = 36.9
TAIL_END_Y = -36.895

# ---------------------------------------------------------------------------
# 單調三次內插（PCHIP），避免控制點之間過衝
# ---------------------------------------------------------------------------


def pchip(xs, ys):
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0] = d[0]
    m[-1] = d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1 = 2 * h[i] + h[i - 1]
            w2 = h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        lo, hi = 0, n - 1
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if xs[mid] <= x:
                lo = mid
            else:
                hi = mid
        t = (x - xs[lo]) / h[lo]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[lo] + (t3 - 2 * t2 + t) * h[lo] * m[lo]
                + (-2 * t3 + 3 * t2) * ys[lo + 1] + (t3 - t2) * h[lo] * m[lo + 1])

    return f


# ---------------------------------------------------------------------------
# 機鼻新輪廓（y 由後往前）。眼位 Ref_Pilot_Eye (±0.52, 32.1, 5.65) 不變。
# 風擋下緣約 y 33.45、z 5.22；風擋上緣約 y 32.35、z 6.20（傾角約 42°；越過機鼻下視角約 18°）。
# ---------------------------------------------------------------------------
_NOSE_Y = [22.0, 23.0, 25.0, 27.0, 28.5, 30.0, 31.0, 32.3, 33.4, 34.3, 35.2, 35.9, 36.4, 36.75, 36.9]
_NOSE_W = [2.98, 2.98, 2.958, 2.93, 2.87, 2.76, 2.67, 2.52, 2.32, 2.10, 1.80, 1.45, 1.05, 0.62, 0.0]
_NOSE_ZB = [2.2464, 2.2464, 2.249, 2.27, 2.31, 2.38, 2.42, 2.47, 2.56, 2.66, 2.80, 2.98, 3.18, 3.45, 3.85]
# 風擋區（31～33.4）輪廓不是單調凸曲線，改用分段控制點
nose_w = pchip(_NOSE_Y, _NOSE_W)
nose_zb = pchip(_NOSE_Y, _NOSE_ZB)
_ZT_Y = [22.0, 23.0, 25.0, 27.0, 28.5, 30.0, 31.5, 32.35, 32.9, 33.45, 34.3, 35.2, 35.9, 36.4, 36.75, 36.9]
_ZT_Z = [8.245, 8.245, 8.197, 8.08, 7.82, 7.33, 6.68, 6.20, 5.71, 5.22, 5.00, 4.72, 4.45, 4.22, 4.02, 3.85]
nose_zt = pchip(_ZT_Y, _ZT_Z)

BLEND_Y0, BLEND_Y1 = 22.5, 24.5   # 由 v01 截面平滑過渡到新機鼻（v01 尺寸表為折線，提早接手避免反光折痕）

# 尾錐（y < -15）：v01 尺寸表間距不均、折線內插造成機腹波浪，改用平滑控制點（取自 v01 數值）
_AFT_Y = [-38.0, -36.9, -35.0, -32.0, -28.0, -24.0, -20.0, -16.5, -15.0, -14.0]
_AFT_W = [0.0, 0.16, 0.75, 1.40, 2.13, 2.62, 2.905, 2.98, 2.98, 2.98]
_AFT_ZB = [6.90, 6.505, 5.70, 4.74, 3.60, 2.84, 2.39, 2.2464, 2.2464, 2.2464]
_AFT_ZT = [6.60, 6.86, 7.32, 7.74, 8.06, 8.21, 8.245, 8.245, 8.245, 8.245]
aft_w = pchip(_AFT_Y, _AFT_W)
aft_zb = pchip(_AFT_Y, _AFT_ZB)
aft_zt = pchip(_AFT_Y, _AFT_ZT)
AFT_Y_START = -14.0
SHAPE_Y0, SHAPE_Y1 = 28.0, 31.5   # 截面形狀由 v01 樣板過渡到橢圓


def smoothstep(a, b, x):
    if x <= a:
        return 0.0
    if x >= b:
        return 1.0
    t = (x - a) / (b - a)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------------------
# v01 截面資料（由 export_rings.py 自 v01 .blend 匯出）
# ---------------------------------------------------------------------------
_HERE = os.path.dirname(os.path.abspath(__file__))
SHAPE_SAMPLES = 512


def _resample_ring(pts, w, zb, zt):
    """把 v01 環狀點正規化並依弧長重取樣為 SHAPE_SAMPLES 點（t = 0 機腹）。"""
    zc = (zb + zt) / 2
    h = (zt - zb) / 2
    q = [((x / w) if w > 1e-6 else 0.0, (z - zc) / h if h > 1e-6 else 0.0) for x, z in pts]
    # 起點設在最接近機腹中線的點
    start = min(range(len(q)), key=lambda i: abs(q[i][0]) + (q[i][1] + 1) * 2)
    q = q[start:] + q[:start]
    q = q + [q[0]]
    acc = [0.0]
    for i in range(1, len(q)):
        acc.append(acc[-1] + math.dist(q[i], q[i - 1]))
    total = acc[-1]
    out = []
    j = 0
    for k in range(SHAPE_SAMPLES):
        s = total * k / SHAPE_SAMPLES
        while acc[j + 1] < s:
            j += 1
        f = (s - acc[j]) / max(acc[j + 1] - acc[j], 1e-9)
        out.append((q[j][0] + (q[j + 1][0] - q[j][0]) * f, q[j][1] + (q[j + 1][1] - q[j][1]) * f))
    return out


class Fuselage:
    def __init__(self, rings_json=None):
        path = rings_json or os.path.join(_HERE, 'data', 'a350_v01_fuselage_rings.json')
        if not os.path.exists(path):
            path = os.path.join(_HERE, '..', 'data_v01_rings.json')
        rings = json.load(open(path))
        rings = [r for r in rings if r['w'] > 0.05]
        self.ys = [r['y'] for r in rings]
        self.ws = [r['w'] for r in rings]
        self.zbs = [r['zb'] for r in rings]
        self.zts = [r['zt'] for r in rings]
        self.shapes = [_resample_ring(r['pts'], r['w'], r['zb'], r['zt']) for r in rings]
        mid = min(range(len(self.ys)), key=lambda i: abs(self.ys[i]))
        self.template = self.shapes[mid]

    # --- v01 內插 ---------------------------------------------------------
    def _v01(self, y):
        ys = self.ys
        if y <= ys[0]:
            i, f = 0, 0.0
        elif y >= ys[-1]:
            i, f = len(ys) - 2, 1.0
        else:
            i = max(k for k in range(len(ys) - 1) if ys[k] <= y)
            f = (y - ys[i]) / (ys[i + 1] - ys[i])
        L = lambda a: a[i] + (a[i + 1] - a[i]) * f
        return L(self.ws), L(self.zbs), L(self.zts), i, f

    def section(self, y):
        """回傳 (w, zb, zt) 與正規化形狀取樣函式 shape(t) -> (X, Z)。"""
        w0, zb0, zt0, i, f = self._v01(y)
        if y < AFT_Y_START:
            w0, zb0, zt0 = aft_w(y), aft_zb(y), aft_zt(y)
        b = smoothstep(BLEND_Y0, BLEND_Y1, y)
        w = w0 + (nose_w(y) - w0) * b
        zb = zb0 + (nose_zb(y) - zb0) * b
        zt = zt0 + (nose_zt(y) - zt0) * b
        e = smoothstep(SHAPE_Y0, SHAPE_Y1, y)
        A, B = self.shapes[i], self.shapes[i + 1]
        N = SHAPE_SAMPLES

        def shape(t):
            t = t % 1.0
            k = t * N
            k0 = int(k) % N
            k1 = (k0 + 1) % N
            g = k - int(k)
            ax = A[k0][0] + (A[k1][0] - A[k0][0]) * g
            az = A[k0][1] + (A[k1][1] - A[k0][1]) * g
            bx = B[k0][0] + (B[k1][0] - B[k0][0]) * g
            bz = B[k0][1] + (B[k1][1] - B[k0][1]) * g
            X = ax + (bx - ax) * f
            Z = az + (bz - az) * f
            if e > 0:
                ang = 2 * math.pi * t
                ex, ez = -math.sin(ang), -math.cos(ang)
                X = X + (ex - X) * e
                Z = Z + (ez - Z) * e
            return X, Z

        return w, zb, zt, shape

    def point(self, y, t):
        w, zb, zt, shape = self.section(y)
        X, Z = shape(t)
        return (X * w, y, (zb + zt) / 2 + Z * (zt - zb) / 2)

    def perimeter(self, y, n=128):
        pts = [self.point(y, k / n) for k in range(n)]
        return sum(math.dist(pts[k], pts[(k + 1) % n]) for k in range(n))

    def t_at(self, y, z, side=-1, n=720):
        """左側（side=-1）或右側（+1）表面上高度為 z 的截面參數 t。"""
        best, bt = 1e9, 0.0
        rng = range(0, n // 2 + 1) if side < 0 else range(n // 2, n + 1)
        for k in rng:
            t = k / n
            p = self.point(y, t)
            d = abs(p[2] - z)
            if d < best:
                best, bt = d, t
        return bt


def stations():
    """機身縱向站位：尾錐與機鼻加密，等截面段放寬。"""
    ys = []
    y = TAIL_END_Y
    while y < -20.0:
        ys.append(y)
        y += 0.22 if y < -34 else 0.32
    y = -20.0
    while y < 24.0:
        ys.append(y)
        y += 0.8
    y = 24.0
    while y < 35.6:
        ys.append(y)
        y += 0.22 if y < 31 else 0.12
    # 機鼻尖端以幾何級數加密
    d = NOSE_TIP_Y - 35.6
    k = 0
    while True:
        s = d * (1 - (0.82 ** k))
        yy = 35.6 + s
        if NOSE_TIP_Y - yy < 0.004:
            break
        ys.append(yy)
        k += 1
    ys.append(0.0)
    return sorted(set(round(v, 4) for v in ys))


# ---------------------------------------------------------------------------
# 駕駛艙窗（6 片）：以 (y, t) 參數空間多邊形定義，左側 t<0.5；右側鏡射 t' = 1 - t。
# 由 make_cockpit_panes() 以表面反解建立。
# ---------------------------------------------------------------------------

def make_cockpit_panes(fus):
    """回傳左側各窗多邊形 [(y, t), ...]，以實際 3D 規格反解。"""
    panes = {}
    # 前窗：下緣 z 5.36、上緣 z 6.22；內側中柱 |x| 0.05、外側 |x| 由 1.30 收到 1.05
    def front_point(x_abs, z):
        # 在機鼻前方表面上找 |x| = x_abs、高度 z 的點：沿 y 搜尋
        best = None
        for k in range(0, 400):
            y = 31.6 + k * 0.006
            t = fus.t_at(y, z, -1, 360)
            p = fus.point(y, t)
            d = abs(abs(p[0]) - x_abs) + abs(p[2] - z) * 2
            if best is None or d < best[0]:
                best = (d, y, t)
        return best[1], best[2]

    fp = [front_point(0.05, 5.27), front_point(1.30, 5.27), front_point(1.04, 6.10), front_point(0.05, 6.13)]
    panes['Front'] = fp
    # 側窗 1（可開啟滑窗）與側窗 2：側視 (y, z) 四邊形
    def side_quad(y0, y1, z0, z1, slant_top=0.0):
        pts = [(y1, z0), (y1 - slant_top, z1), (y0, z1), (y0, z0)]
        return [(y, fus.t_at(y, z, -1, 720)) for y, z in pts]

    panes['Side1'] = side_quad(31.40, 32.22, 5.32, 5.92, 0.16)
    panes['Side2'] = side_quad(30.40, 31.24, 5.38, 5.90, 0.08)
    return panes


# ---------------------------------------------------------------------------
# 機翼平面形狀（右翼；左翼以 x → -x 鏡射）
# ---------------------------------------------------------------------------
WING_ROOT_X = 2.35
WING_KINK_X = 10.4
WING_TIP_X = 29.79
WING_LE = [(2.35, 8.85), (29.79, -10.50)]
WING_TE = [(2.35, -5.60), (10.4, -6.95), (29.79, -13.00)]
WING_Z = [(2.35, 3.30), (29.79, 6.215)]          # 弦線高度（上反約 6°）
WING_TC = [(2.35, 0.145), (10.4, 0.115), (29.79, 0.105)]
WING_TWIST = [(2.35, 2.6), (10.4, 1.0), (29.79, -0.6)]   # 度，前緣上仰為正


def _lerp_tab(tab, x):
    if x <= tab[0][0]:
        return tab[0][1]
    for (x0, v0), (x1, v1) in zip(tab, tab[1:]):
        if x <= x1:
            return v0 + (v1 - v0) * (x - x0) / (x1 - x0)
    return tab[-1][1]


def wing_le(x):
    return _lerp_tab(WING_LE, x)


def wing_te(x):
    return _lerp_tab(WING_TE, x)


def wing_chord(x):
    return wing_le(x) - wing_te(x)


# 操縱面分區（|x| 範圍、弦向比例）
FLAP_IN = (3.15, 10.25, 0.27)
FLAP_OUT = (10.55, 22.05, 0.28)
AILERON = (22.25, 28.70, 0.25)
SPOILERS = [(6.2 + i * 2.2, 6.2 + i * 2.2 + 2.12) for i in range(7)]   # 7 片（數量需驗證）
SPOILER_CHORD = 0.12
DROOP = (3.40, 9.70, 0.15)
SLATS = [(11.0 + i * 2.95, 11.0 + i * 2.95 + 2.88) for i in range(6)]  # 6 片
SLAT_CHORD = 0.14


def te_frac(x):
    """該翼展位置後緣操縱面弦向比例（0 = 無）。"""
    for a, b, f in (FLAP_IN, FLAP_OUT, AILERON):
        if a <= x <= b:
            return f
    return 0.0


# ---------------------------------------------------------------------------
# 翼型：超臨界翼型近似（上表面平坦、後段載荷）
# ---------------------------------------------------------------------------

def airfoil_thickness(xc, tc):
    # NACA 4 位數厚度分布（後緣閉合版）
    return 5 * tc * (0.2969 * math.sqrt(max(xc, 0)) - 0.1260 * xc - 0.3516 * xc ** 2
                     + 0.2843 * xc ** 3 - 0.1036 * xc ** 4)


def airfoil_camber(xc, m=0.018):
    # 後段載荷：最大彎度在 0.72 c，前段平緩
    p = 0.72
    if xc < p:
        return m / p ** 2 * (2 * p * xc - xc ** 2)
    return m / (1 - p) ** 2 * ((1 - 2 * p) + 2 * p * xc - xc ** 2)


def airfoil_upper_lower(xc, tc, camber=0.018):
    yt = airfoil_thickness(xc, tc)
    yc = airfoil_camber(xc, camber)
    # 超臨界：上表面較平、下表面前段較飽滿
    return yc + yt * 0.92, yc - yt * 1.08


# ---------------------------------------------------------------------------
# 水平尾翼與垂直尾翼
# ---------------------------------------------------------------------------
HT_LE = [(0.92, -28.0), (9.70, -34.70)]
HT_TE = [(0.92, -34.2), (9.70, -37.00)]
HT_Z = [(0.92, 6.52), (9.70, 7.66)]
HT_TC = [(0.92, 0.105), (9.70, 0.085)]
ELEVATOR = (1.35, 9.35, 0.30)

VT_LE = [(7.2, -21.2), (8.4, -25.2), (11.0, -26.8), (14.0, -29.85), (17.08, -33.25)]
VT_TE = [(7.2, -35.0), (17.08, -36.35)]
VT_TC = [(7.2, 0.06), (8.4, 0.105), (17.08, 0.095)]
RUDDER = (8.0, 16.75, 0.31)
