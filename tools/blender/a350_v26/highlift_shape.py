"""A350-1000 v26 增升裝置剖面（襟翼前緣、固定翼後艙、縫翼凹槽、固定翼前緣、滑軌整流罩）。

剖面在固定翼展位置 x 的 (y, z) 平面定義，單位公尺，+y 朝機頭、+z 朝上；外形沿用 v02 的翼型函式。
機構依據：Airbus 於 2011 年德國航太年會論文 "Functional Flexibility of the A350XWB High Lift System"
（C. Lulla）與 2017 年 HAW Hamburg 演講稿說明 A350 採下垂鉸鏈襟翼（ADHF）、擾流板隨襟翼下垂控制縫隙、
外側 6 片縫翼、內側無縫下垂前緣。論文沒有給角度與尺寸，以下數值都是遊戲用推估（需驗證）。
"""
import math

import a350_shape as S

CAMBER = 0.016
FLAP_MAX = 40.0            # 襟翼全放角度
SPOILER_DROOP = 9.0        # 襟翼全放時擾流板下垂角度
HINGE_FWD = 0.030          # 襟翼鉸鏈在襟翼切口前方（弦長比例）
HINGE_DOWN = 0.062         # 襟翼鉸鏈在下表面下方（弦長比例）
SLAT_LOWER = 0.055         # 縫翼下緣的弦向位置（上緣沿用 S.SLAT_CHORD）
CUT = 0.004                # v02 固定翼與舵面的切口間隙（弦長比例）


def place(x, frac, h):
    """v02 wing_place＋扭轉：弦向比例與高度（弦長比例）→ (y, z)。"""
    tw = math.radians(S._lerp_tab(S.WING_TWIST, x))
    cx = frac - 0.25
    c = S.wing_chord(x)
    return (S.wing_le(x) - (cx * math.cos(tw) + h * math.sin(tw) + 0.25) * c,
            S._lerp_tab(S.WING_Z, x) + (-cx * math.sin(tw) + h * math.cos(tw)) * c)


def surf(x, frac, upper):
    up, lo = S.airfoil_upper_lower(frac, S._lerp_tab(S.WING_TC, x), CAMBER)
    return place(x, frac, up if upper else lo)


def add(p, dy, dz):
    return (p[0] + dy, p[1] + dz)


def lerp(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def bezier(p0, p1, p2, p3, n):
    out = []
    for k in range(n):
        t = k / (n - 1)
        a, b, c, d = (1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3
        out.append((a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]))
    return out


def spoiler_under(x, hf, frac):
    """擾流板（或同形狀的固定遮板）下表面：後緣厚 4 mm，往前線性加厚到 1.8% 弦長（同 v02 擾流板）。"""
    t = min(1.0, max(0.0, (hf - frac) / S.SPOILER_CHORD))
    y, z = surf(x, frac, True)
    return (y, z - 0.004 - 0.018 * S.wing_chord(x) * t)


def flap_nose(x, hf, n=11):
    """襟翼前段：由上表面接合點經圓弧前緣到下表面前緣。回傳 (接合點弦向比例, 點列)。"""
    c = S.wing_chord(x)
    join = hf + 0.075
    top = [surf(x, join, True)]
    gap = 0.018                                   # 與擾流板下表面的間隙
    a = spoiler_under(x, hf, hf - 0.002)
    t0 = add(a, 0, -gap)
    ref = spoiler_under(x, hf, hf - S.SPOILER_CHORD * 0.62)
    t1 = add(ref, 0, -gap - 0.004 * c)
    b = surf(x, hf, False)
    q = spoiler_under(x, hf, hf - S.SPOILER_CHORD)
    p1 = add(lerp(b, q, 0.62), -0.012 * c, 0)
    mid = lerp(top[0], t0, 0.55)
    return join, [add(mid, 0, 0.0015 * c)] + bezier(t0, t1, p1, b, n)


def cove(x, hf, n=8):
    """固定翼後艙：擾流板下方的斜面。回傳由上到下的點列（端點在 v02 切口上）。"""
    q = spoiler_under(x, hf, hf - S.SPOILER_CHORD - CUT)
    return [lerp(q, surf(x, hf - CUT, False), k / (n - 1)) for k in range(n)]


def flap_hinge(x, hf):
    return add(surf(x, hf, False), HINGE_FWD * S.wing_chord(x), -HINGE_DOWN * S.wing_chord(x))


def slat_curves(x, n=12):
    """回傳（固定翼前緣點列, 縫翼凹槽點列），都由上到下。"""
    c = S.wing_chord(x)
    f = S.SLAT_CHORD
    up, lo = surf(x, f + CUT, True), surf(x, SLAT_LOWER + CUT, False)
    u_mid, l_mid = surf(x, 0.055, True), surf(x, 0.014, False)
    nose = bezier(add(up, 0, 0), add(u_mid, 0, -0.020 * c), add(l_mid, -0.010 * c, 0.016 * c), lo, n)
    sup, slo = surf(x, f, True), surf(x, SLAT_LOWER, False)
    cv = bezier(add(sup, 0, -0.004), add(u_mid, 0.006 * c, -0.013 * c), add(l_mid, 0.000 * c, 0.013 * c), slo, n)
    return nose, cv


def rotate(p, h, deg):
    """繞 h 旋轉；正值＝後緣向下。"""
    a = math.radians(deg)
    y, z = p[0] - h[0], p[1] - h[1]
    return (h[0] + y * math.cos(a) - z * math.sin(a), h[1] + y * math.sin(a) + z * math.cos(a))
