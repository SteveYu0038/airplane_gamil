# 停放客機圖集 v01：版面、UV 投影與貼圖繪製（由 build_apron_fleet.py 呼叫）
#
# 做法：外形零件先簡化，再依零件類別用解析投影指定 UV（機身＝圓柱展開、機翼／尾翼＝平面、發動機罩＝圓柱、
# 風扇與輪轂＝正面投影、其餘＝色票），因此 LOD0、LOD1 共用同一張圖集，貼圖可直接在「公尺」座標上繪製。
# 左右對稱零件共用同一塊貼圖。塗裝顏色不畫在貼圖內：遊戲端依機身座標計算圖樣（src/scene/apronFleet.ts）。
# 圖集為 W×H＝4096×2048；RECT 為 (x, y, 寬, 高) 像素，原點左上。遊戲端 FLEET_ATLAS 與此相同（單元測試核對）。
import numpy as np

W, H = 4096, 2048
RECT = {
    'fus': (0, 0, 4096, 700),
    'wt': (0, 716, 1700, 640), 'wb': (0, 1372, 1700, 640),
    'fin': (1716, 716, 780, 760), 'st': (2512, 716, 780, 330), 'sb': (2512, 1062, 780, 330),
    'nac': (3308, 716, 788, 660),
    'wl': (1716, 1492, 390, 540), 'fan': (2122, 1492, 540, 540), 'whl': (2678, 1492, 300, 300),
    'sw': (3308, 1492, 788, 540),
}
# 色票：名稱 →（底色 sRGB, 粗糙度, 金屬度）
SWATCH = {
    'wing': ((0.66, 0.68, 0.69), 0.42, 0.0), 'white': ((0.90, 0.91, 0.91), 0.32, 0.0),
    'dark': ((0.045, 0.048, 0.052), 0.70, 0.0), 'rubber': ((0.055, 0.055, 0.057), 0.88, 0.0),
    'steel': ((0.62, 0.63, 0.64), 0.38, 0.9), 'titanium': ((0.40, 0.37, 0.34), 0.42, 0.9),
    'gear': ((0.74, 0.76, 0.77), 0.45, 0.1), 'chrome': ((0.80, 0.81, 0.82), 0.22, 1.0),
    'red': ((0.75, 0.05, 0.04), 0.25, 0.0), 'green': ((0.03, 0.55, 0.20), 0.25, 0.0),
    'glass': ((0.03, 0.035, 0.04), 0.08, 0.0), 'cover': ((0.80, 0.10, 0.06), 0.80, 0.0),
}
SW_NAMES = list(SWATCH); SW_COLS, SW_ROWS = 4, 3


def swatch_uv(name):
    """色票中心的 UV"""
    x, y, w, h = RECT['sw']; i = SW_NAMES.index(name)
    return ((x + (i % SW_COLS + 0.5) * w / SW_COLS) / W, 1 - (y + (i // SW_COLS + 0.5) * h / SW_ROWS) / H)


def to_uv(rect, a, b):
    """區塊內正規化座標（a 向右、b 向下，0–1）→ UV；邊緣內縮 2 像素避免滲色"""
    x, y, w, h = RECT[rect]
    a = np.clip(a, 0, 1); b = np.clip(b, 0, 1)
    return (x + 2 + a * (w - 4)) / W, 1 - (y + 2 + b * (h - 4)) / H


def rect_grid(rect):
    """區塊每個像素中心的正規化座標 (A, B)"""
    x, y, w, h = RECT[rect]
    return np.meshgrid((np.arange(w) + 0.5 - 2) / (w - 4), (np.arange(h) + 0.5 - 2) / (h - 4))


def fbm(shape, cells, rng, octaves=4):
    """可任意長寬比的雜訊（雙線性內插，0–1）"""
    h, w = shape; out = np.zeros(shape, np.float32); amp = 1.0; tot = 0
    for _ in range(octaves):
        gy, gx = max(2, int(cells[0])), max(2, int(cells[1]))
        g = rng.random((gy + 1, gx + 1)).astype(np.float32)
        yy = np.linspace(0, gy - 1e-3, h); xx = np.linspace(0, gx - 1e-3, w)
        y0 = yy.astype(int); x0 = xx.astype(int); fy = (yy - y0)[:, None]; fx = (xx - x0)[None]
        fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
        a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
        out += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy); tot += amp
        amp *= 0.5; cells = (cells[0] * 2, cells[1] * 2)
    return out / tot


class Canvas:
    """底色 RGB＋窗光遮罩 A、高度（公尺）、粗糙度、金屬度、遮蔽"""
    def __init__(self):
        self.rgb = np.zeros((H, W, 3), np.float32) + 0.5; self.emit = np.zeros((H, W), np.float32)
        self.hgt = np.zeros((H, W), np.float32); self.rough = np.zeros((H, W), np.float32) + 0.5
        self.metal = np.zeros((H, W), np.float32); self.ao = np.ones((H, W), np.float32)
        self.mpp = np.ones((H, W, 2), np.float32)                                # 每像素公尺（u、v 方向）

    def view(self, rect):
        x, y, w, h = RECT[rect]; s = (slice(y, y + h), slice(x, x + w))
        return self.rgb[s], self.emit[s], self.hgt[s], self.rough[s], self.metal[s], self.ao[s], self.mpp[s]

    def normal(self):
        """高度圖 → 切線空間法線（OpenGL：綠＝v 向上）。各區塊像素尺寸不同，梯度以公尺計"""
        gx = (np.roll(self.hgt, -1, 1) - np.roll(self.hgt, 1, 1)) / (2 * self.mpp[..., 0])
        gy = (np.roll(self.hgt, 1, 0) - np.roll(self.hgt, -1, 0)) / (2 * self.mpp[..., 1])
        g = np.clip(np.stack([gx, gy], -1), -1.2, 1.2)
        for x, y, w, h in RECT.values():                                         # 區塊邊緣不取鄰塊
            g[y:y + h, [x, x + 1, x + w - 2, x + w - 1]] = 0; g[[y, y + 1, y + h - 2, y + h - 1], x:x + w] = 0
        n = np.dstack([-g, np.ones((H, W), np.float32)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
        return n * 0.5 + 0.5


def band(d, half, aa):
    """線條遮罩：|d| ≤ half，aa 為抗鋸齒寬度（同單位）"""
    return np.clip((half - np.abs(d)) / aa + 0.5, 0, 1)


def rrect(dx, dy, hw, hh, r):
    """圓角矩形有號距離（內負外正）"""
    qx = np.abs(dx) - hw + r; qy = np.abs(dy) - hh + r
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r


def seam(c, dist, width, aa, depth=0.004, dark=0.35):
    """接縫：壓低高度、略暗"""
    rgb, _, hgt, rough, _, ao, _ = c
    m = band(dist, width / 2, aa)
    hgt -= depth * m; rgb *= (1 - dark * m)[..., None]; rough += 0.12 * m; ao *= 1 - 0.2 * m


def mix(a, b, m):
    a[...] = a * (1 - m[..., None]) + np.asarray(b, np.float32) * m[..., None] if a.ndim == 3 else a * (1 - m) + b * m


def paint_fuselage(cv, S, rng):
    """機身展開圖：S 由 build_apron_fleet.py 量出（nose＝機鼻 0、length、z(y,θ)、窗與門位置、駕駛艙玻璃遮罩）"""
    c = cv.view('fus'); rgb, emit, hgt, rough, metal, ao, mpp = c
    A, B = rect_grid('fus'); d = A * S['length']                                # d＝距機鼻（公尺）
    z = S['zmap']; arc = S['half_arc']; aa = S['length'] / 4096 * 1.2
    mpp[..., 0] = S['length'] / 4096; mpp[..., 1] = arc / 700
    n1 = fbm(rgb.shape[:2], (6, 60), rng); n2 = fbm(rgb.shape[:2], (3, 200), rng)
    rgb[...] = np.array([0.905, 0.912, 0.915]) * (0.985 + 0.03 * n1)[..., None]
    rough[...] = 0.30 + 0.10 * n1
    # 機腹髒污：由最低處往上漸淡，往機尾加重；沿流向拉長的條紋
    low = np.clip((S['z_belly'] - z) / 0.9, 0, 1); aft = np.clip(d / S['length'] * 1.6 - 0.25, 0, 1)
    grime = low * (0.10 + 0.16 * aft) * (0.45 + 0.9 * n2)
    rgb *= (1 - grime)[..., None] * np.array([1, 0.985, 0.955]) ** (grime * 6)[..., None]; rough += 0.25 * grime
    # 機身段接縫（環向）與縱向接縫；間距為推估
    v = B * arc                                                                  # 由最高處往下的弧長
    for x in S['frames']: seam(c, d - x, 0.012, aa, 0.002, 0.16)
    for t in (0.16, 0.42, 0.63, 0.86): seam(c, v - t * arc, 0.010, aa, 0.0015, 0.10)
    # 鉚釘列（只留極淡的高度變化）
    riv = (np.abs((d / 0.10) % 1 - 0.5) < 0.18) & (np.abs((v / (arc / 9)) % 1 - 0.5) * (arc / 9) < 0.012)
    hgt[riv] += 0.0006
    inside = d < S['length'] * 0.995
    # 客艙窗：深色玻璃＋淺灰窗框，窗光遮罩隨機亮暗
    wz, ww, wh = S['win_z'], S['win_w'] / 2, S['win_h'] / 2
    for x in S['windows']:
        i0 = max(0, int((x - 0.4) / S['length'] * 4092)); s = np.s_[:, i0:i0 + int(0.8 / S['length'] * 4092) + 2]
        q = rrect(d[s] - x, (z[s] - wz), ww, wh, ww * 0.85)
        m = np.clip(-q / aa + 0.5, 0, 1); f = np.clip(-(q - 0.035) / aa + 0.5, 0, 1) - m
        mix(rgb[s], (0.70, 0.71, 0.72), f * 0.7); hgt[s] -= 0.004 * m
        shade = rng.random() < 0.22                                              # 遮光板拉下
        mix(rgb[s], (0.62, 0.62, 0.60) if shade else (0.035, 0.042, 0.052), m); rough[s] = rough[s] * (1 - m) + (0.45 if shade else 0.07) * m
        emit[s] = np.maximum(emit[s], m * (0.12 if shade else 0.45 + 0.55 * rng.random()))
    # 艙門：外框接縫、把手、門上小窗
    for x, zc, dw, dh, kind in S['doors']:
        i0 = max(0, int((x - 1.2) / S['length'] * 4092)); s = np.s_[:, i0:i0 + int(2.4 / S['length'] * 4092) + 2]
        q = rrect(d[s] - x, z[s] - zc, dw / 2, dh / 2, 0.14)
        m = band(q, 0.011, aa); hgt[s] -= 0.006 * m; rgb[s] *= (1 - 0.62 * m)[..., None]
        m = band(q - 0.05, 0.02, aa); mix(rgb[s], (0.55, 0.57, 0.59), m * 0.6)
        if kind == 'door':
            q = rrect(d[s] - x, z[s] - (zc + dh * 0.20), 0.10, 0.13, 0.07); m = np.clip(-q / aa + 0.5, 0, 1); mix(rgb[s], (0.035, 0.042, 0.052), m); emit[s] = np.maximum(emit[s], m * 0.8)
            q = rrect(d[s] - x - dw * 0.18, z[s] - (zc - dh * 0.02), 0.13, 0.05, 0.03); m = np.clip(-q / aa + 0.5, 0, 1); mix(rgb[s], (0.45, 0.46, 0.48), m); hgt[s] -= 0.01 * m
    for x, zc, dw, dh in S['cargo']:                                             # 貨艙門（右舷才有；左右共用貼圖，僅以細接縫表示）
        i0 = max(0, int((x - 2.4) / S['length'] * 4092)); s = np.s_[:, i0:i0 + int(4.8 / S['length'] * 4092) + 2]
        q = rrect(d[s] - x, z[s] - zc, dw / 2, dh / 2, 0.12); m = band(q, 0.010, aa); hgt[s] -= 0.005 * m; rgb[s] *= (1 - 0.42 * m)[..., None]
    # 駕駛艙玻璃
    g = S['cockpit']; mix(rgb, (0.022, 0.026, 0.032), g); rough[...] = rough * (1 - g) + 0.06 * g; emit[...] = np.maximum(emit, g * 0.10)
    # APU 排氣口周圍
    s0, s1 = S['soot']; m = np.clip((d / S['length'] - s0) / (s1 - s0), 0, 1); mix(rgb, (0.36, 0.34, 0.32), m); mix(metal, 0.7, m)
    del inside


def paint_wing(cv, rect, P, rng, top, tail=False):
    """機翼／水平尾翼：P＝chart 參數（x0、x1 翼展範圍；shear 前緣斜率；c0、c1 弦向範圍）"""
    c = cv.view(rect); rgb, _, hgt, rough, metal, ao, mpp = c
    A, B = rect_grid(rect); x = P['x0'] + A * (P['x1'] - P['x0']); v = B * (P['c1'] - P['c0'])   # v＝由前緣線往後的距離
    mpp[..., 0] = (P['x1'] - P['x0']) / RECT[rect][2]; mpp[..., 1] = (P['c1'] - P['c0']) / RECT[rect][3]; aa = float(mpp[0, 0].max()) * 1.2
    n1 = fbm(rgb.shape[:2], (5, 13), rng); n2 = fbm(rgb.shape[:2], (3, 90), rng)
    rgb[...] = np.array([0.64, 0.66, 0.675] if top else [0.70, 0.715, 0.725]) * (0.94 + 0.10 * n1)[..., None]
    rough[...] = 0.40 + 0.14 * n1
    lead = np.interp(x[0], P['bx'], P['le']); trail = np.interp(x[0], P['bx'], P['te']); ch = np.maximum(trail - lead, 0.3)
    f = (v - lead[None]) / ch[None]                                             # 弦向比例 0＝前緣、1＝後緣
    streak = np.clip(f - 0.25, 0, 1) * (n2 - 0.35)
    rgb *= (1 - 0.16 * np.clip(streak, 0, 1))[..., None]
    span = P['x1'] - P['x0']
    for q in np.arange(0.04, 1.0, 0.055 if not tail else 0.12): seam(c, x - (P['x0'] + q * span), 0.012, aa, 0.002, 0.20)
    for q in (0.16, 0.32, 0.50, 0.68): seam(c, (f - q) * ch[None], 0.012, aa, 0.002, 0.22)
    # 前緣縫翼（裸金屬）；後緣操縱面接縫已由幾何分件呈現
    if not tail:
        m = np.clip((0.09 - f) / 0.004 + 0.5, 0, 1); mix(rgb, (0.70, 0.71, 0.72), m * 0.85); mix(metal, 0.6, m); mix(rough, 0.38, m)
        if top:                                                                  # 止滑走道標線（內翼段）
            w = (x < P['x0'] + span * 0.30)
            for q in (0.20, 0.66): mix(rgb, (0.30, 0.31, 0.32), band((f - q) * ch[None], 0.03, aa) * w * 0.7)
        else:                                                                    # 油箱檢修口蓋
            k = (x - P['x0']) / 0.95; m = band(np.hypot((k % 1 - 0.5) * 0.95 / 0.24, (f - 0.42) * ch[None] / 0.15) - 1, 0.05, 0.05) * (x < P['x0'] + span * 0.86) * (x > P['x0'] + span * 0.08)
            hgt -= 0.003 * m; rgb *= (1 - 0.25 * m)[..., None]
    else:
        m = np.clip((0.06 - f) / 0.006 + 0.5, 0, 1); mix(rgb, (0.72, 0.73, 0.74), m); mix(metal, 0.6, m)


def paint_fin(cv, P, rng, rect='fin'):
    c = cv.view(rect); rgb, _, hgt, rough, metal, ao, mpp = c
    A, B = rect_grid(rect); y = P['a0'] + A * (P['a1'] - P['a0']); z = P['b0'] + B * (P['b1'] - P['b0'])
    mpp[..., 0] = abs(P['a1'] - P['a0']) / RECT[rect][2]; mpp[..., 1] = abs(P['b1'] - P['b0']) / RECT[rect][3]; aa = float(mpp[0, 0].max()) * 1.2
    n1 = fbm(rgb.shape[:2], (12, 12), rng)
    rgb[...] = np.array([0.905, 0.912, 0.915]) * (0.97 + 0.05 * n1)[..., None]; rough[...] = 0.30 + 0.10 * n1
    lo, hi = min(P['b0'], P['b1']), max(P['b0'], P['b1'])
    for q in (0.22, 0.42, 0.62, 0.82): seam(c, z - (lo + q * (hi - lo)), 0.012, aa, 0.002, 0.14)
    if rect == 'fin': seam(c, (y - P['hinge'][0]) - (z - P['hinge'][1]) * P['hinge'][2], 0.03, aa, 0.006, 0.45)   # 方向舵轉軸線


def paint_nacelle(cv, P, rng):
    c = cv.view('nac'); rgb, _, hgt, rough, metal, ao, mpp = c
    A, B = rect_grid('nac'); L = P['length']; s = A * L; arc = P['arc']; v = B * arc
    mpp[..., 0] = L / RECT['nac'][2]; mpp[..., 1] = arc / RECT['nac'][3]; aa = float(mpp[0, 0].max()) * 1.2
    n1 = fbm(rgb.shape[:2], (8, 8), rng); n2 = fbm(rgb.shape[:2], (40, 5), rng)
    rgb[...] = np.array([0.905, 0.912, 0.915]) * (0.97 + 0.04 * n1)[..., None]; rough[...] = 0.28 + 0.10 * n1
    lip = np.clip((P['lip'] - s) / 0.01 + 0.5, 0, 1); mix(rgb, (0.80, 0.81, 0.82), lip); mix(metal, 1.0, lip); mix(rough, 0.24, lip)
    ex = np.clip((s - P['cowl']) / 0.01 + 0.5, 0, 1); mix(rgb, (0.42, 0.39, 0.36), ex); mix(metal, 0.9, ex); mix(rough, 0.45, ex)
    rgb *= (1 - 0.35 * np.clip((s - P['cowl'] * 0.8) / L, 0, 1) * n2)[..., None]
    for q in (P['lip'], P['cowl'] * 0.52, P['cowl']): seam(c, s - q, 0.016, aa, 0.004, 0.4)
    seam(c, v - arc * 0.985, 0.02, aa, 0.004, 0.4); seam(c, np.where(s < P['cowl'] * 0.52, v - arc * 0.07, 9), 0.014, aa, 0.003, 0.35)
    q = rrect(s - P['cowl'] * 0.40, v - arc * 0.45, 0.22, 0.16, 0.05); m = band(q, 0.009, aa); hgt -= 0.003 * m; rgb *= (1 - 0.4 * m)[..., None]     # 滑油檢查口
    q = rrect(s - P['cowl'] * 0.33, v - arc * 0.72, 0.16, 0.20, 0.04); m = np.clip(-q / aa + 0.5, 0, 1); mix(rgb, (0.75, 0.12, 0.08), band(q, 0.012, aa) * 0.8); del m


def paint_fan(cv, blades, rng):
    """發動機正面：扇葉、機匣內壁、螺旋標記（LOD1 以圓盤呈現，LOD0 的整流錐也取用中心區）"""
    c = cv.view('fan'); rgb, _, hgt, rough, metal, ao, mpp = c
    A, B = rect_grid('fan'); x, y = A * 2 - 1, B * 2 - 1; r = np.hypot(x, y); t = np.arctan2(y, x)
    tw = t + 0.75 * r; k = (tw * blades / (2 * np.pi)) % 1
    sh = 0.10 + 0.42 * np.clip(1 - np.abs(k - 0.42) * 1.9, 0, 1) ** 1.4
    rgb[...] = (sh * (0.55 + 0.45 * r))[..., None] * np.array([0.80, 0.83, 0.87]); metal[...] = 0.6; rough[...] = 0.42
    hub = np.clip((0.30 - r) / 0.01 + 0.5, 0, 1); mix(rgb, (0.10, 0.105, 0.11), hub); mix(metal, 0.0, hub)
    sp = band((r - 0.03 - 0.24 * ((t / (2 * np.pi)) % 1)), 0.016, 0.01) * (r < 0.28); mix(rgb, (0.92, 0.92, 0.92), sp)
    rim = np.clip((r - 0.965) / 0.01 + 0.5, 0, 1); mix(rgb, (0.05, 0.05, 0.055), rim); mix(metal, 0.0, rim)


def paint_wheel(cv):
    c = cv.view('whl'); rgb, _, hgt, rough, metal, ao, mpp = c
    A, B = rect_grid('whl'); x, y = A * 2 - 1, B * 2 - 1; r = np.hypot(x, y); t = np.arctan2(y, x)
    rgb[...] = (0.055, 0.055, 0.057); rough[...] = 0.88
    rgb += (0.03 * band(r - 0.80, 0.015, 0.01))[..., None]
    rim = np.clip((0.56 - r) / 0.012 + 0.5, 0, 1); mix(rgb, (0.66, 0.67, 0.68), rim); mix(metal, 0.5, rim); mix(rough, 0.4, rim)
    hole = np.clip((0.085 - np.hypot(r - 0.40, ((t * 9 / (2 * np.pi)) % 1 - 0.5) * 2 * np.pi / 9 * 0.40)) / 0.012 + 0.5, 0, 1); mix(rgb, (0.05, 0.05, 0.05), hole)
    hub = np.clip((0.17 - r) / 0.012 + 0.5, 0, 1); mix(rgb, (0.40, 0.41, 0.43), hub)
    ring = band(r - 0.56, 0.02, 0.01); mix(rgb, (0.12, 0.12, 0.12), ring)


def paint_swatches(cv, rng):
    x, y, w, h = RECT['sw']; cw, chh = w / SW_COLS, h / SW_ROWS
    for i, n in enumerate(SW_NAMES):
        s = np.s_[int(y + (i // SW_COLS) * chh):int(y + (i // SW_COLS + 1) * chh), int(x + (i % SW_COLS) * cw):int(x + (i % SW_COLS + 1) * cw)]
        col, ro, me = SWATCH[n]; cv.rgb[s] = col; cv.rough[s] = ro; cv.metal[s] = me
