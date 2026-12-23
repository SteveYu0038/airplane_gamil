"""A350-1000 v02 外觀貼圖程序化產生（晨星航空塗裝，沿用 v01 塗裝設計）。

產出（皆 PNG，供 Blender 建置腳本載入，遊戲端再由 tools/assets/optimize 轉 KTX2）：
- T_SLX_Fuselage_v02_BaseColor / _ORM / _Normal（4096²；上半＝前半機身、下半＝後半機身）
- T_SLX_Wing_v02_BaseColor / _ORM / _Normal（4096²；主翼上下表面＋水平尾翼）
- T_SLX_Decal_v02_BaseColor（2048×512 RGBA；發動機短艙字樣）

塗裝色塊取自 v01 機身貼圖（T_SLX_Fuselage_BaseColor.png，側視投影），文字改為晨星航空。
面板接縫、鉚釘、檢修口位置為視覺設計推估，非實機圖面（需驗證）。
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

import a350_shape as S

FUS_SIZE = 4096
WING_SIZE = 4096
V_PAD = 0.004
V_SPAN = 0.492

# v01 塗裝色票（sRGB）
WHITE = np.array([250, 250, 248], np.float32)
GOLD = np.array([221, 197, 153], np.float32)
ROSE = np.array([231, 192, 170], np.float32)
DARK = np.array([52, 55, 62], np.float32)
MASK = np.array([18, 19, 23], np.float32)
BRIGHT_GOLD = (241, 221, 170)
EARTH_GOLD = (221, 196, 153)
SEAM_GREY = (150, 148, 145)

REGISTRATION = 'B-35010'   # 虛構註冊號（不得對應實際航空器，需驗證）
WORDMARK = 'MORNINGSTAR'
WORDMARK_ZH = '晨星航空'


# ---------------------------------------------------------------------------
# 機身參數網格
# ---------------------------------------------------------------------------

class FuselageGrid:
    """把 4096² 圖集每個像素對應到 (y, t) 與 3D 位置 (x, z)。"""

    def __init__(self, fus, size=FUS_SIZE):
        self.size = size
        half = size // 2
        cols = (np.arange(size) + 0.5) / size
        rows = np.arange(size)
        v = 1.0 - (rows + 0.5) / size          # PIL 第 0 列 = v 1
        fwd = v >= 0.5
        vloc = np.where(fwd, v - 0.5, v)
        t = np.clip((vloc - V_PAD) / V_SPAN, 0.0, 1.0)
        self.t = np.broadcast_to(t[:, None], (size, size))
        y_fwd = cols * S.NOSE_TIP_Y
        y_aft = -S.NOSE_TIP_Y + cols * S.NOSE_TIP_Y
        self.y = np.where(fwd[:, None], y_fwd[None, :], y_aft[None, :])
        self.fwd = np.broadcast_to(fwd[:, None], (size, size))
        # 每一欄計算截面
        X = np.zeros((size, size), np.float32)
        Z = np.zeros((size, size), np.float32)
        P = np.zeros((size,), np.float32)     # 周長（依欄、上下半各一）
        P2 = np.zeros((size,), np.float32)
        ts = np.linspace(0, 1, 513)
        for half_fwd in (False, True):
            rsel = fwd if half_fwd else ~fwd
            tt = t[rsel]
            ys = y_fwd if half_fwd else y_aft
            for c in range(size):
                y = float(ys[c])
                w_, zb_, zt_, shape = fus.section(y)
                zc_, hh_ = (zb_ + zt_) / 2, (zt_ - zb_) / 2
                pts = np.array([(shape(float(s))[0] * w_, 0.0, zc_ + shape(float(s))[1] * hh_) for s in ts[::8]])
                px = np.interp(tt, ts[::8], pts[:, 0])
                pz = np.interp(tt, ts[::8], pts[:, 2])
                X[rsel, c] = px
                Z[rsel, c] = pz
                per = float(np.sum(np.hypot(np.diff(pts[:, 0]), np.diff(pts[:, 2]))))
                (P2 if half_fwd else P)[c] = per
        self.x = X
        self.z = Z
        self.per_aft = P
        self.per_fwd = P2

    # 圖集座標換算
    def uv_to_px(self, y, t):
        size = self.size
        fwd = y >= 0
        u = (y / S.NOSE_TIP_Y) if fwd else (y + S.NOSE_TIP_Y) / S.NOSE_TIP_Y
        v = (0.5 if fwd else 0.0) + V_PAD + t * V_SPAN
        return u * size, (1.0 - v) * size



def catmull_rom(pts, sub):
    """開放折線的 Catmull-Rom 加密（每段 sub 點），端點保留。"""
    out = []
    n = len(pts)
    for i in range(n - 1):
        p0 = pts[max(i - 1, 0)]
        p1, p2 = pts[i], pts[i + 1]
        p3 = pts[min(i + 2, n - 1)]
        for k in range(sub):
            t = k / sub
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t
                                    + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2
                                    + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(2)))
    out.append(pts[-1])
    return out


def t_precise(fus, y, z, side):
    """先粗搜再以二分法求表面高度為 z 的 t（左側 t 0～0.5 上 z 單調遞增）。"""
    t0 = fus.t_at(y, z, side, 360)
    lo, hi = max(t0 - 1 / 360, 0.0 if side < 0 else 0.5), min(t0 + 1 / 360, 0.5 if side < 0 else 1.0)
    zf = lambda t: fus.point(y, t)[2]
    inc = zf(hi) > zf(lo)
    for _ in range(30):
        mid = (lo + hi) / 2
        if (zf(mid) < z) == inc:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2

def sample_bilinear(img, u, v):
    """img: HxWxC float；u, v ∈ [0,1]（v=0 在影像底部）。"""
    h, w = img.shape[:2]
    fx = np.clip(u, 0, 1) * (w - 1)
    fy = (1 - np.clip(v, 0, 1)) * (h - 1)
    x0 = np.floor(fx).astype(int)
    y0 = np.floor(fy).astype(int)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)
    ax = (fx - x0)[..., None]
    ay = (fy - y0)[..., None]
    return (img[y0, x0] * (1 - ax) * (1 - ay) + img[y0, x1] * ax * (1 - ay)
            + img[y1, x0] * (1 - ax) * ay + img[y1, x1] * ax * ay)


def height_to_normal(H, strength):
    gx = np.zeros_like(H)
    gy = np.zeros_like(H)
    gx[:, 1:-1] = (H[:, 2:] - H[:, :-2]) * 0.5
    gy[1:-1, :] = (H[:-2, :] - H[2:, :]) * 0.5     # 影像往上 = +v
    n = np.dstack([-gx * strength, -gy * strength, np.ones_like(H)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return ((n * 0.5 + 0.5) * 255).astype(np.uint8)


def groove_lines(shape, segments, width=1.6, depth=1.0):
    """在高度圖上畫凹槽（以 PIL 線段，再柔化）。segments：[(x0,y0,x1,y1), ...] 像素座標。"""
    img = Image.new('L', (shape[1], shape[0]), 0)
    d = ImageDraw.Draw(img)
    for seg in segments:
        d.line(seg, fill=255, width=max(1, int(round(width))))
    img = img.filter(ImageFilter.GaussianBlur(0.7))
    return np.asarray(img, np.float32) / 255.0 * depth


def font(path, size):
    return ImageFont.truetype(path, size)


def render_text_rgba(text, font_obj, color, spacing=0.0, pad=8):
    """單行文字轉 RGBA（含字距）。"""
    widths = [font_obj.getlength(ch) for ch in text]
    asc, desc = font_obj.getmetrics()
    total = sum(widths) + spacing * (len(text) - 1)
    img = Image.new('RGBA', (int(total) + pad * 2, asc + desc + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    x = pad
    for ch, wch in zip(text, widths):
        d.text((x, pad), ch, font=font_obj, fill=color)
        x += wch + spacing
    bbox = img.getbbox()
    return img.crop(bbox) if bbox else img


# ---------------------------------------------------------------------------
# 機身圖集
# ---------------------------------------------------------------------------

# 機身文字位置 (y 前緣, y 後緣, z 下緣, z 上緣)；v07 起可由呼叫端覆寫（例如移開「1000」與客艙窗重疊）
FUSELAGE_TEXT_LAYOUT = {
    'num': (-18.40, -14.40, 4.70, 6.15),
}


def _smooth_classes(w, radius):
    """把塗裝分類權重先模糊再收斂，交界變成平滑曲線、寬度約 2 像素。
    圖集上下兩半是機身前後段，分開處理才不會互相滲色。"""
    half = w.shape[0] // 2
    out = np.empty_like(w)
    for rows in (slice(0, half), slice(half, None)):
        for k in range(w.shape[-1]):
            im = Image.fromarray(np.clip(w[rows, :, k] * 255 + 0.5, 0, 255).astype(np.uint8))
            out[rows, :, k] = np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), np.float32) / 255
    # 只收斂白／金／深色三大區的交界；金與玫瑰金之間保留原本的混色比例，塗裝顏色才不會變
    gold = out[..., 1] + out[..., 2]
    rose = out[..., 2] / np.maximum(gold, 1e-6)
    area = np.stack([out[..., 0], gold, out[..., 3]], -1) ** 6
    area /= np.maximum(area.sum(-1, keepdims=True), 1e-9)
    return np.stack([area[..., 0], area[..., 1] * (1 - rose), area[..., 1] * rose, area[..., 2]], -1)


def make_fuselage(fus, v01_tex, fonts, out_dir, log=print, layout=None, tag='v02', panels=None, wear=None, lettering=True,
                  edge_blur=0.0, twill_gain=1.0):
    """panels：覆寫面板線 {'joints': [y], 'longis': [(t, y0, y1)], 'rects': [(y0, y1, t0, t1)]}（v21 起避開艙門）。
    wear：髒污 {'streaks': [(y, t, 長度比例, 寬 m, 強度)], 'rough': 粗糙度變化幅度}；None 時輸出與 v02／v07 相同。
    lettering：False 時不畫文字（v35 起改為網格）。edge_blur：塗裝交界平滑半徑（像素），消除來源圖的階梯。
    twill_gain：深色區斜紋的強度倍率。"""
    lay = dict(FUSELAGE_TEXT_LAYOUT, **(layout or {}))
    log('機身參數網格…')
    G = FuselageGrid(fus)
    size = G.size
    y, t, x, z = G.y, G.t, G.x, G.z

    # 1. 塗裝色塊：取樣 v01 側視貼圖並依色票軟分類
    log('塗裝色塊…')
    src = np.asarray(Image.open(v01_tex).convert('RGB'), np.float32)
    u01 = (y + 36.9) / 73.8
    v01 = (z - 2.246) / 6.0
    pal = np.stack([WHITE, GOLD, ROSE, DARK])
    w = np.zeros((size, size, 4), np.float32)
    for r0 in range(0, size, 256):
        col = sample_bilinear(src, u01[r0:r0 + 256], v01[r0:r0 + 256])
        d2 = ((col[..., None, :] - pal[None, None]) ** 2).sum(-1)
        ww = np.exp(-(d2 - d2.min(-1, keepdims=True)) / (2 * 18.0 ** 2))
        w[r0:r0 + 256] = ww / ww.sum(-1, keepdims=True)
    if edge_blur:
        w = _smooth_classes(w, edge_blur)
    # v01 機鼻區（y > 32.6）為白色；機腹金色延伸到新機鼻輪廓前緣
    base = np.einsum('hwk,kc->hwc', w, pal)
    dark_w = w[..., 3]
    gold_w = w[..., 1] + w[..., 2]

    # 碳纖維斜紋（深色區，週期約 7 cm，低對比）
    py, px = np.mgrid[0:size, 0:size]
    twill = (((px // 4) + (py // 4)) % 4 < 2).astype(np.float32)
    twill = np.asarray(Image.fromarray((twill * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8)),
                       np.float32) / 255.0
    base = base * (1 - dark_w[..., None] * 0.045 * twill_gain * (twill[..., None] - 0.5) * 2)

    # 2. 駕駛艙眼罩（黑色）與風擋
    log('駕駛艙眼罩…')
    panes = S.make_cockpit_panes(fus)
    mask_img = Image.new('L', (size, size), 0)
    md = ImageDraw.Draw(mask_img)
    # 眼罩輪廓（左側 y, z）：下緣平直、後端收成向上後掠的尖尾，以 Catmull-Rom 加密後精確求 t
    lower = [(33.47, 5.17), (33.2, 5.17), (32.9, 5.17), (32.5, 5.18), (32.0, 5.20), (31.5, 5.22),
             (31.0, 5.24), (30.5, 5.27), (30.1, 5.33), (29.7, 5.46), (29.35, 5.65), (29.1, 5.83)]
    tip = [(29.0, 5.90)]
    upper = [(29.2, 5.95), (29.6, 5.985), (30.0, 6.0), (30.4, 6.02), (31.0, 6.03), (31.6, 6.04),
             (32.05, 6.06), (32.22, 6.17)]
    left_yz = catmull_rom(lower + tip + upper, 10)
    left = [(yy, t_precise(fus, yy, zz, -1)) for yy, zz in left_yz]
    left.append((32.30, 0.5))
    left.append((33.47, 0.5))
    for side in (-1, 1):
        poly = []
        for yy, tt in left:
            tt2 = tt if side < 0 else 1 - tt
            poly.append(G.uv_to_px(yy, tt2))
        md.polygon(poly, fill=255)
    # 窗框外擴 6 cm
    for name, poly in panes.items():
        for side in (-1, 1):
            pts = [G.uv_to_px(yy, tt if side < 0 else 1 - tt) for yy, tt in poly]
            md.polygon(pts, fill=255)
            md.line(pts + [pts[0]], fill=255, width=12)
    mask_img = mask_img.filter(ImageFilter.GaussianBlur(1.2))
    mask = np.asarray(mask_img, np.float32)[..., None] / 255.0
    base = base * (1 - mask) + MASK * mask
    gold_w = gold_w * (1 - mask[..., 0])
    dark_w = dark_w * (1 - mask[..., 0])

    # 3. 面板接縫與鉚釘（高度圖）
    log('面板接縫…')
    segs = []
    def ring(yy, t0=0.0, t1=1.0):
        a = G.uv_to_px(yy, t0)
        b = G.uv_to_px(yy, t1)
        segs.append((a[0], a[1], b[0], b[1]))
    def longi(tt, y0, y1):
        if y0 < 0 < y1:
            longi(tt, y0, -0.001)
            longi(tt, 0.001, y1)
            return
        a = G.uv_to_px(y0, tt)
        b = G.uv_to_px(y1, tt)
        segs.append((a[0], a[1], b[0], b[1]))
    joints_y = [34.70, 28.80, 18.30, 5.60, -4.60, -12.60, -23.60, -30.80]
    longis = [(tt, -30.8, 28.8) for tt in (0.14, 0.36, 0.64, 0.86)] + [(0.5, -23.6, 18.3)]
    if panels:
        joints_y, longis = panels['joints'], panels['longis']
    for jy in joints_y:
        ring(jy)
    for tt, ya, yb in longis:
        longi(tt, ya, yb)
    # 檢修口與貨艙門（右側下方：t 0.62～0.80）
    rects = [
        (16.0, 18.8, 0.700, 0.800),   # 前貨艙門（右側）
        (-10.6, -8.0, 0.700, 0.800),  # 後貨艙門（右側）
        (-15.2, -14.2, 0.715, 0.785), # 散貨艙門（右側）
        (29.3, 30.6, 0.975, 1.0),     # 電子艙檢修口（機腹）
        (29.3, 30.6, 0.0, 0.025),
        (-33.5, -32.6, 0.94, 1.0),    # APU 檢修口
        (-33.5, -32.6, 0.0, 0.06),
        (24.4, 25.0, 0.10, 0.14),     # 地面服務口（左前）
        (-27.8, -27.2, 0.86, 0.90),   # 地面服務口（右後）
    ]
    if panels:
        rects = panels['rects']
    for y0, y1, t0, t1 in rects:
        a = G.uv_to_px(y0, t0)
        b = G.uv_to_px(y1, t1)
        x0, x1 = sorted([a[0], b[0]])
        y0p, y1p = sorted([a[1], b[1]])
        segs += [(x0, y0p, x1, y0p), (x1, y0p, x1, y1p), (x1, y1p, x0, y1p), (x0, y1p, x0, y0p)]
    riv_segs = list(segs)   # 風擋窗框不打鉚釘（窗框另有金屬框條）
    # 風擋窗框
    for name, poly in panes.items():
        for side in (-1, 1):
            pts = [G.uv_to_px(yy, tt if side < 0 else 1 - tt) for yy, tt in poly]
            for a, b in zip(pts, pts[1:] + pts[:1]):
                segs.append((a[0], a[1], b[0], b[1]))
    H = -groove_lines((size, size), segs, width=2.0, depth=1.0)
    # 鉚釘：接縫兩側各一排點（3.6 cm 間距）
    riv = Image.new('L', (size, size), 0)
    rd = ImageDraw.Draw(riv)
    for x0, y0, x1, y1 in riv_segs:
        L = math.hypot(x1 - x0, y1 - y0)
        if L < 8:
            continue
        nx, ny = -(y1 - y0) / L, (x1 - x0) / L
        n = int(L / 4)
        for k in range(n + 1):
            fx = x0 + (x1 - x0) * k / max(n, 1)
            fy = y0 + (y1 - y0) * k / max(n, 1)
            for off in (3.2, -3.2):
                cx, cy = fx + nx * off, fy + ny * off
                rd.ellipse((cx - 0.8, cy - 0.8, cx + 0.8, cy + 0.8), fill=255)
    H += np.asarray(riv.filter(ImageFilter.GaussianBlur(0.5)), np.float32) / 255.0 * 0.18
    # 靜壓孔（機鼻兩側）
    sp = Image.new('L', (size, size), 0)
    sd = ImageDraw.Draw(sp)
    for yy, zz in ((30.9, 4.55), (30.6, 4.40)):
        for side in (-1, 1):
            tt = fus.t_at(yy, zz, side, 1440)
            cx, cy = G.uv_to_px(yy, tt)
            sd.ellipse((cx - 6, cy - 6, cx + 6, cy + 6), outline=255, width=2)
    H -= np.asarray(sp.filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255.0 * 0.6

    # 接縫輕微加深底色、模擬髒污
    groove = np.clip(-H, 0, 1)
    base = base * (1 - groove[..., None] * 0.10)
    belly = np.clip((0.5 - np.abs(t - 0.0) * 6), 0, 1) + np.clip((0.5 - np.abs(t - 1.0) * 6), 0, 1)
    grime = belly * np.clip(1 - np.abs(y - 2.0) / 22.0, 0, 1) * 0.06
    base = base * (1 - grime[..., None])
    dirt = np.zeros((size, size), np.float32)
    if wear:                                           # 沿機身往下流的水痕：起點最深、往下變淡變細
        for ys_, ts_, dt, wid, amp in wear['streaks']:
            c0, r0 = G.uv_to_px(ys_, ts_)
            r1 = G.uv_to_px(ys_, ts_ + dt)[1]
            half = max(wid * size / S.NOSE_TIP_Y / 2, 1.0)
            x0, x1 = int(c0 - 4 * half), int(c0 + 4 * half) + 1
            lo, hi = sorted((int(r0), int(r1)))
            x0, x1, lo, hi = max(x0, 0), min(x1, size), max(lo, 0), min(hi, size)
            if x0 >= x1 or lo >= hi:
                continue
            f = np.clip(np.abs(np.arange(lo, hi) - r0) / max(abs(r1 - r0), 1), 0, 1)[:, None]
            g = np.exp(-((np.arange(x0, x1)[None, :] - c0) / (half * (1.0 - 0.45 * f))) ** 2)
            dirt[lo:hi, x0:x1] = np.maximum(dirt[lo:hi, x0:x1], amp * g * (1 - f) ** 1.5 * np.clip(f * 30, 0, 1))
        base = base * (1 - dirt[..., None] * np.array([0.85, 0.95, 1.10], np.float32))

    # 4. 文字（晨星航空）
    log('文字…')
    canvas = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')
    metal_layer = Image.new('L', (size, size), 0)

    def place(text_img, y_start, y_end, z_lo, z_hi, side, align_end_nose):
        """把文字貼到 (y, z) 範圍。text_img 為一般閱讀方向；依左右側翻轉。"""
        yc = (y_start + y_end) / 2
        tl = fus.t_at(yc, z_lo, side, 1440)
        th = fus.t_at(yc, z_hi, side, 1440)
        u0, v0 = G.uv_to_px(min(y_start, y_end), tl)
        u1, v1 = G.uv_to_px(max(y_start, y_end), th)
        wpx = int(round(abs(u1 - u0)))
        hpx = int(round(abs(v1 - v0)))
        img = text_img.resize((max(wpx, 1), max(hpx, 1)), Image.LANCZOS)
        if side < 0:
            img = img.transpose(Image.FLIP_LEFT_RIGHT)
        else:
            img = img.transpose(Image.FLIP_TOP_BOTTOM)
        ox, oy = int(min(u0, u1)), int(min(v0, v1))
        canvas.alpha_composite(img, (ox, oy))
        a = img.getchannel('A')
        metal_layer.paste(255, (ox, oy), a)

    # 主字樣：v01 STARLUX 位置 y 14.8～21.5、z 6.31～7.28
    wm = render_text_rgba(WORDMARK, fonts['latin600'], EARTH_GOLD + (255,), spacing=fonts['latin600'].size * 0.18)
    star = Image.new('RGBA', (256, 256), (0, 0, 0, 0))
    sdr = ImageDraw.Draw(star)
    c = 128
    pts = []
    for k in range(8):
        r = 124 if k % 2 == 0 else 30
        a = math.pi / 2 + k * math.pi / 4
        pts.append((c + r * math.cos(a), c - r * math.sin(a)))
    sdr.polygon(pts, fill=BRIGHT_GOLD + (255,))
    for side in (-1, 1) if lettering else ():
        place(wm, 14.85, 21.50, 6.36, 7.20, side, True)
        if side < 0:
            place(star, 13.40, 14.05, 6.95, 7.60, side, True)
        else:
            place(star, 22.30, 22.95, 6.95, 7.60, side, True)
        zh = render_text_rgba(WORDMARK_ZH, fonts['zh700'], EARTH_GOLD + (255,), spacing=fonts['zh700'].size * 0.12)
        place(zh, 26.55, 29.10, 6.30, 6.90, side, True)
        num = render_text_rgba('1000', fonts['latin700'], BRIGHT_GOLD + (255,), spacing=fonts['latin700'].size * 0.05)
        place(num, *lay['num'], side, True)
        reg = render_text_rgba(REGISTRATION, fonts['serif_latin'], BRIGHT_GOLD + (255,), spacing=fonts['serif_latin'].size * 0.06)
        place(reg, -25.75, -23.80, 6.20, 6.56, side, True)
        model = render_text_rgba('A350-1000', fonts['latin600'], SEAM_GREY + (255,), spacing=fonts['latin600'].size * 0.10)
        place(model, 21.70, 23.95, 4.94, 5.13, side, True)

    base_img = canvas.convert('RGB')
    base_img.save(os.path.join(out_dir, f'T_SLX_Fuselage_{tag}_BaseColor.png'))

    # 5. ORM
    log('ORM…')
    text_metal = np.asarray(metal_layer, np.float32) / 255.0
    rough = 0.15 * (1 - gold_w - dark_w) + 0.18 * gold_w + (0.26 + 0.05 * twill_gain * (twill - 0.5)) * dark_w
    metal = 0.04 * (1 - gold_w - dark_w) + 0.85 * gold_w + 0.42 * dark_w
    m0 = mask[..., 0]
    rough = rough * (1 - m0) + 0.12 * m0
    metal = metal * (1 - m0) + 0.06 * m0
    rough = rough * (1 - text_metal) + 0.16 * text_metal
    metal = metal * (1 - text_metal) + 0.92 * text_metal
    rough = rough + groove * 0.25
    if wear:                                           # 低頻粗糙度變化，讓大面積反光不會完全均勻
        rng = np.random.default_rng(21)
        lo_ = rng.random((64, 64), np.float32)
        noise = np.asarray(Image.fromarray((lo_ * 255).astype(np.uint8)).resize((size, size), Image.BICUBIC), np.float32) / 255.0
        rough = rough + (noise - 0.5) * 2 * wear['rough'] + dirt * 0.6
    ao = 1.0 - groove * 0.35
    orm = np.dstack([ao, rough, metal])
    Image.fromarray((np.clip(orm, 0, 1) * 255).astype(np.uint8), 'RGB').save(
        os.path.join(out_dir, f'T_SLX_Fuselage_{tag}_ORM.png'))

    # 6. 法線
    log('法線…')
    nrm = height_to_normal(H, strength=1.4)
    Image.fromarray(nrm, 'RGB').save(os.path.join(out_dir, f'T_SLX_Fuselage_{tag}_Normal.png'))
    return G


# ---------------------------------------------------------------------------
# 主翼＋水平尾翼圖集
# ---------------------------------------------------------------------------

def wing_uv(xa, y, upper):
    u = (xa - S.WING_ROOT_X) / (S.WING_TIP_X - S.WING_ROOT_X) * 0.78
    v = (0.5 if upper else 0.0) + V_PAD + (8.95 - y) / 22.05 * V_SPAN
    return u, v


def ht_uv(xa, y, upper):
    u = 0.80 + (xa - 0.92) / 8.78 * 0.19
    v = (0.5 if upper else 0.0) + V_PAD + (-27.9 - y) / 9.2 * V_SPAN
    return u, v


def make_wing(out_dir, log=print):
    size = WING_SIZE
    base = np.zeros((size, size, 3), np.float32)
    base[:] = np.array([206, 208, 212], np.float32)
    rough = np.full((size, size), 0.30, np.float32)
    metal = np.full((size, size), 0.16, np.float32)
    segs = []
    le_strip = Image.new('L', (size, size), 0)
    led = ImageDraw.Draw(le_strip)
    walk = []
    fuel = []

    def P(fn, xa, y, upper):
        u, v = fn(xa, y, upper)
        return (u * size, (1 - v) * size)

    def chord_pt(xa, frac):
        le = S.wing_le(xa)
        return le - frac * S.wing_chord(xa)

    xs = np.linspace(S.WING_ROOT_X, S.WING_TIP_X, 80)
    for upper in (True, False):
        # 前緣金屬帶（前 7%）
        poly = [P(wing_uv, xa, chord_pt(xa, 0.0), upper) for xa in xs]
        poly += [P(wing_uv, xa, chord_pt(xa, 0.07), upper) for xa in xs[::-1]]
        led.polygon(poly, fill=255)
        # 翼梁線（前梁 15%、後梁 62%）
        for frac in (0.15, 0.62):
            pts = [P(wing_uv, xa, chord_pt(xa, frac), upper) for xa in xs]
            segs += [(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:])]
        # 弦向蒙皮接縫（每 1.8 m）
        xa = S.WING_ROOT_X + 1.2
        while xa < S.WING_TIP_X - 0.4:
            a = P(wing_uv, xa, chord_pt(xa, 0.07), upper)
            b = P(wing_uv, xa, chord_pt(xa, 0.62), upper)
            segs.append((a[0], a[1], b[0], b[1]))
            xa += 1.8
        # 操縱面邊界
        for (x0, x1, f) in (S.FLAP_IN, S.FLAP_OUT, S.AILERON):
            pts = [P(wing_uv, xx, chord_pt(xx, 1 - f), upper) for xx in np.linspace(x0, x1, 12)]
            segs += [(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:])]
            for xx in (x0, x1):
                a = P(wing_uv, xx, chord_pt(xx, 1 - f), upper)
                b = P(wing_uv, xx, chord_pt(xx, 1.0), upper)
                segs.append((a[0], a[1], b[0], b[1]))
        for (x0, x1, f) in (S.DROOP,) + tuple((a, b, S.SLAT_CHORD) for a, b in S.SLATS):
            pts = [P(wing_uv, xx, chord_pt(xx, f), upper) for xx in np.linspace(x0, x1, 8)]
            segs += [(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:])]
            for xx in (x0, x1):
                a = P(wing_uv, xx, chord_pt(xx, 0.0), upper)
                b = P(wing_uv, xx, chord_pt(xx, f), upper)
                segs.append((a[0], a[1], b[0], b[1]))
        if upper:
            for (x0, x1) in S.SPOILERS:
                f = S.te_frac((x0 + x1) / 2)
                for xx in (x0, x1):
                    a = P(wing_uv, xx, chord_pt(xx, 1 - f - S.SPOILER_CHORD), upper)
                    b = P(wing_uv, xx, chord_pt(xx, 1 - f), upper)
                    segs.append((a[0], a[1], b[0], b[1]))
                pts = [P(wing_uv, xx, chord_pt(xx, 1 - f - S.SPOILER_CHORD), upper) for xx in np.linspace(x0, x1, 6)]
                segs += [(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:])]
            # 翼根走道（黑框）
            xw0, xw1 = 3.4, 7.8
            walk = [P(wing_uv, xw0, chord_pt(xw0, 0.20), True), P(wing_uv, xw1, chord_pt(xw1, 0.20), True),
                    P(wing_uv, xw1, chord_pt(xw1, 0.55), True), P(wing_uv, xw0, chord_pt(xw0, 0.55), True)]
        else:
            # 下表面油箱檢修口（40% 弦長，每 1.5 m）
            xa = 4.0
            while xa < 26.0:
                cx, cy = P(wing_uv, xa, chord_pt(xa, 0.40), False)
                fuel.append((cx, cy))
                xa += 1.5

    # 水平尾翼
    hx = np.linspace(0.92, 9.70, 30)
    ht_le = lambda xa: S._lerp_tab(S.HT_LE, xa)
    ht_te = lambda xa: S._lerp_tab(S.HT_TE, xa)
    for upper in (True, False):
        poly = [P(ht_uv, xa, ht_le(xa), upper) for xa in hx]
        poly += [P(ht_uv, xa, ht_le(xa) - 0.07 * (ht_le(xa) - ht_te(xa)), upper) for xa in hx[::-1]]
        led.polygon(poly, fill=255)
        e0, e1, f = S.ELEVATOR
        ex = np.linspace(e0, e1, 10)
        pts = [P(ht_uv, xa, ht_te(xa) + f * (ht_le(xa) - ht_te(xa)), upper) for xa in ex]
        segs += [(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:])]
        for xa in (e0, e1):
            a = P(ht_uv, xa, ht_te(xa) + f * (ht_le(xa) - ht_te(xa)), upper)
            b = P(ht_uv, xa, ht_te(xa), upper)
            segs.append((a[0], a[1], b[0], b[1]))
        for frac in (0.18, 0.65):
            pts = [P(ht_uv, xa, ht_le(xa) - frac * (ht_le(xa) - ht_te(xa)), upper) for xa in hx]
            segs += [(a[0], a[1], b[0], b[1]) for a, b in zip(pts, pts[1:])]

    H = -groove_lines((size, size), segs, width=2.0, depth=1.0)
    fp = Image.new('L', (size, size), 0)
    fd = ImageDraw.Draw(fp)
    for cx, cy in fuel:
        fd.ellipse((cx - 16, cy - 9, cx + 16, cy + 9), outline=255, width=2)
    H -= np.asarray(fp.filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255.0 * 0.8
    groove = np.clip(-H, 0, 1)
    le = np.asarray(le_strip.filter(ImageFilter.GaussianBlur(1.5)), np.float32) / 255.0
    base = base * (1 - le[..., None]) + np.array([214, 216, 220], np.float32) * le[..., None]
    rough = rough * (1 - le) + 0.16 * le
    metal = metal * (1 - le) + 0.62 * le
    base = base * (1 - groove[..., None] * 0.12)
    img = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), 'RGB')
    d = ImageDraw.Draw(img)
    if walk:
        d.polygon(walk, outline=(40, 42, 46), width=5)
    img.save(os.path.join(out_dir, 'T_SLX_Wing_v02_BaseColor.png'))
    orm = np.dstack([1 - groove * 0.35, np.clip(rough + groove * 0.25, 0, 1), metal])
    Image.fromarray((np.clip(orm, 0, 1) * 255).astype(np.uint8), 'RGB').save(
        os.path.join(out_dir, 'T_SLX_Wing_v02_ORM.png'))
    Image.fromarray(height_to_normal(H, 1.4), 'RGB').save(os.path.join(out_dir, 'T_SLX_Wing_v02_Normal.png'))


def make_decal(fonts, out_dir):
    img = Image.new('RGBA', (2048, 512), (0, 0, 0, 0))
    txt = render_text_rgba(WORDMARK, fonts['latin600'], EARTH_GOLD + (255,), spacing=fonts['latin600'].size * 0.16)
    tw = 1900
    th = int(txt.height * tw / txt.width)
    txt = txt.resize((tw, th), Image.LANCZOS)
    img.alpha_composite(txt, ((2048 - tw) // 2, (512 - th) // 2))
    img.save(os.path.join(out_dir, 'T_SLX_Decal_v02_BaseColor.png'))


def build_all(v01_fuselage_png, font_dir, out_dir, rings_json=None, log=print):
    os.makedirs(out_dir, exist_ok=True)
    fonts = {
        'latin600': font(os.path.join(font_dir, 'CormorantGaramond-600.ttf'), 220),
        'latin700': font(os.path.join(font_dir, 'CormorantGaramond-700.ttf'), 260),
        'serif_latin': font(os.path.join(font_dir, 'NotoSerifTC-latin-600.ttf'), 160),
        'zh700': font(os.path.join(font_dir, 'NotoSerifTC-700.ttf'), 200),
    }
    fus = S.Fuselage(rings_json)
    make_fuselage(fus, v01_fuselage_png, fonts, out_dir, log)
    log('主翼圖集…')
    make_wing(out_dir, log)
    make_decal(fonts, out_dir)


if __name__ == '__main__':
    import sys
    build_all(sys.argv[1], sys.argv[2], sys.argv[3])
