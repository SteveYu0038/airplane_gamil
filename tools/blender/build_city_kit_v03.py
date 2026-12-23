# 台灣城市建築套件 v03：新增現代高樓、集合住宅、百貨、閩南古厝、洋樓；圖集改為 2048 × 4096 並加上粗糙度／金屬度
# 用法：python3 build_city_kit_v03.py <out_blend> <out_glb> <tex_dir> <report_json>   （需 bpy 模組；或 blender -b -P … -- 同參數）
# 座標：Blender +Z 上；元件原點在地面中心；正面（臨街）朝 -Y；1 單位 = 1 m
#
# v03 相對 v02：
# - 圖集 8 × 16 格（每格 256 px）：底色 2048 × 4096，夜間窗光與粗糙度／金屬度 1024 × 2048。玻璃會反射天空，牆面維持粗糙。
# - 開窗重畫：窗框內緣陰影、鋁框、窗簾皺褶、窗下雨漬；同一種外牆有兩個以上的變化，避免整面同一扇窗。
# - 新增元件：玻璃帷幕辦公大樓、石材辦公大樓、住宅大樓 30F、集合住宅 15F、百貨商場、閩南古厝、洋樓、咾咕石古厝。
# - v02 的 16 個元件名稱、尺寸與幾何不變（辦公大樓 28F 的帷幕換新貼圖並加上豎向飾條）。
# 造型皆為類型化設計，不複製特定建築；閩南古厝、洋樓的比例與配色依一般印象，需驗證。
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector

OUT_BLEND, OUT_GLB, TEX, REP = sys.argv[-4], sys.argv[-3], sys.argv[-2], sys.argv[-1]
os.makedirs(TEX, exist_ok=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
col = bpy.data.collections.new('CityKit'); bpy.context.scene.collection.children.link(col)
rng = np.random.default_rng(2026)

# ---------------------------------------------------------------------------
# 圖集：8 欄 × 16 列，每格 256 px；每格對應一種立面模組（1 層 × 1 開間）或材料
# ---------------------------------------------------------------------------
N, ROWS, T = 8, 16, 256
SW, SH = N * T, ROWS * T
base = np.full((SH, SW, 3), 0.5, np.float32)
emis = np.zeros((SH, SW, 3), np.float32)
orm = np.zeros((SH, SW, 3), np.float32); orm[..., 0] = 1; orm[..., 1] = 0.85
yy, xx = np.mgrid[0:T, 0:T] / T          # 0..1（y 由上而下）
TILES = {}
Z3 = lambda: np.zeros((T, T, 3), np.float32)
WALL_ROUGH, GLASS_ROUGH = 0.86, 0.13

def tile(name, r, c, fn):
    """fn 回傳（底色、窗光）或（底色、窗光、玻璃遮罩）或（底色、窗光、玻璃遮罩、金屬遮罩）"""
    out = fn(); b, e = out[:2]
    s = np.s_[r * T:(r + 1) * T, c * T:(c + 1) * T]
    base[s] = b; emis[s] = e
    g = out[2].astype(np.float32) if len(out) > 2 else np.zeros((T, T), np.float32)
    m = out[3].astype(np.float32) if len(out) > 3 else np.zeros((T, T), np.float32)
    orm[s + (1,)] = WALL_ROUGH * (1 - g) * (1 - m) + GLASS_ROUGH * g + 0.42 * m
    orm[s + (2,)] = 0.45 * g + 0.65 * m
    TILES[name] = (r, c)

def lowfreq(n, seed=None):
    """平滑低頻雜訊 0..1"""
    r = np.random.default_rng(seed) if seed is not None else rng
    g = r.random((n + 1, n + 1)).astype(np.float32); u = xx * n; v = yy * n
    i, j = v.astype(int), u.astype(int); fu, fv = u - j, v - i; fu = fu * fu * (3 - 2 * fu); fv = fv * fv * (3 - 2 * fv)
    return ((g[i, j] * (1 - fu) + g[i, j + 1] * fu) * (1 - fv) + (g[i + 1, j] * (1 - fu) + g[i + 1, j + 1] * fu) * fv).astype(np.float32)

def solid(rgb, noise=0.03):
    a = np.ones((T, T, 3), np.float32) * np.array(rgb, np.float32)
    return a * (0.93 + 0.10 * lowfreq(5) + 0.04 * lowfreq(17))[..., None] + (rng.random((T, T, 1)).astype(np.float32) - 0.5) * noise

def tiles_wall(rgb, nx=16, ny=24):
    a = solid(rgb, 0.02); cell = rng.random((ny, nx)).astype(np.float32)
    a *= (0.965 + 0.07 * cell[(yy * ny).astype(int), (xx * nx).astype(int)])[..., None]
    grout = ((xx * nx) % 1 < 0.08) | ((yy * ny) % 1 < 0.08); a[grout] *= 0.87
    streak = lowfreq(3) * (np.sin(xx * 57 + 9 * lowfreq(4)) * 0.5 + 0.5)
    a *= (1 - 0.13 * yy ** 2 * streak - 0.05 * yy ** 3)[..., None]       # 雨水污漬
    return a

def brick(rgb):
    a = solid(rgb, 0.03); row = (yy * 28).astype(int); off = np.where(row % 2 == 0, 0.0, 0.5)
    c = rng.random((28, 11)).astype(np.float32)[row, ((xx * 9) + off).astype(int)]
    a *= (0.84 + 0.30 * c)[..., None]
    mortar = ((yy * 28) % 1 < 0.13) | (((xx * 9) + off) % 1 < 0.06)
    a[mortar] = np.array((0.60, 0.54, 0.47)) * 0.95
    return a

CURTAINS = [(0.70, 0.66, 0.56), (0.55, 0.60, 0.64), (0.74, 0.73, 0.70), (0.58, 0.47, 0.38), (0.45, 0.50, 0.46)]
def glaze(a, e, win, x0, x1, y0, y1, panes=2, frame=(0.62, 0.63, 0.63), glass=(0.10, 0.125, 0.14), fw=0.018, lit=0.62, curtain=0.55):
    """在 win 範圍畫出玻璃、窗簾、窗框與內緣陰影；回傳玻璃遮罩"""
    u = np.clip((xx - x0) / (x1 - x0), 0, 0.9999); v = np.clip((yy - y0) / (y1 - y0), 0, 1); p = (u * panes).astype(int)
    a[win] = glass; a[win] *= (1.25 - 0.55 * v)[win][:, None]
    # 窗光一律發亮，哪幾扇亮燈由遊戲的著色器逐窗決定（windowLights.ts）
    g = win.astype(np.float32); on = rng.random() < 1.0
    warm = np.array([(1.0, 0.80, 0.52), (0.95, 0.96, 1.0), (1.0, 0.89, 0.70)][rng.integers(3)], np.float32)
    if on: e[win] = warm * 0.85
    for i in range(panes):
        if rng.random() > curtain: continue
        c = np.array(CURTAINS[rng.integers(len(CURTAINS))]) * 0.72; side = rng.random(); f = (u * panes) % 1
        m = win & (p == i) & (f < 0.35 + 0.65 * rng.random() if side < 0.5 else f > 0.65 * rng.random()) & (v < (1 if rng.random() < 0.7 else 0.35 + 0.4 * rng.random()))
        fold = 0.82 + 0.18 * np.sin(xx * 210 + 3 * np.sin(xx * 47))
        a[m] = c * fold[m][:, None]; g[m] = 0.45
        if on: e[m] = warm * (0.55 * fold)[m][:, None]
    fx = (u * panes) % 1; w = fw / (x1 - x0) * panes
    fr = win & ((fx < w) | (fx > 1 - w) | (yy < y0 + fw) | (yy > y1 - fw))
    a[fr] = frame; e[fr] = 0; g[fr] = 0
    sh = win & ((yy < y0 + 0.05) | (xx < x0 + 0.02)); a[sh] *= 0.55; e[sh] *= 0.7      # 窗洞內緣陰影
    return g

def window(wall_rgb, grille=False, balcony=False, arch=False, wall=None, alu=False, frame=None, panes=None, glass=(0.10, 0.125, 0.14)):
    a = wall(wall_rgb) if wall else tiles_wall(wall_rgb); e = Z3()
    win = (xx > 0.18) & (xx < 0.82) & (yy > 0.2) & (yy < 0.72)
    if arch:
        win = (xx > 0.18) & (xx < 0.82) & (yy < 0.72) & ((yy > 0.36) | (((xx - 0.5) ** 2 + (yy - 0.36) ** 2) < 0.32 ** 2))
        a[(((xx - 0.5) ** 2 + (yy - 0.36) ** 2) < 0.38 ** 2) & ~win & (yy < 0.4)] = np.array(wall_rgb) * 1.12
    drip = (yy > 0.75) & (xx > 0.14) & (xx < 0.86); a[drip] *= (1 - 0.22 * lowfreq(24) * (1.0 - (yy - 0.75) / 0.25))[drip][:, None]  # 窗台下的雨漬
    fr = frame or ((0.60, 0.62, 0.64) if not alu else (0.24, 0.22, 0.20))
    g = glaze(a, e, win, 0.18, 0.82, 0.2 if not arch else 0.04, 0.72, panes or (3 if alu else 2), fr, glass)
    if grille:
        q = win & (((xx * 20) % 1 < 0.16) | ((yy * 10) % 1 < 0.14)); a[q] = (0.35, 0.36, 0.37); e[q] *= 0.2; g[q] = 0
    if balcony:
        rail = (yy > 0.72) & (yy < 0.9); a[rail] = np.array(wall_rgb) * 0.82; a[(yy > 0.72) & (yy < 0.75)] = (0.5, 0.5, 0.5)
    a[yy > 0.93] *= 0.74                                                          # 樓板線
    a[(yy > 0.72) & (yy < 0.745) & (xx > 0.15) & (xx < 0.85)] = np.array(wall_rgb) * 1.06   # 窗台
    a[(yy > 0.745) & (yy < 0.765) & (xx > 0.15) & (xx < 0.85)] *= 0.6
    return a, e, g

def plain(rgb, wall=None): return (wall(rgb) if wall else tiles_wall(rgb)), Z3()

def glyphs(m, x0, x1, y0, y1, n, vertical=False):
    """仿招牌文字的筆畫塊（隨機橫豎線，不是文字）"""
    out = np.zeros((T, T), bool); u = (xx - x0) / (x1 - x0); v = (yy - y0) / (y1 - y0); q = (v if vertical else u) * n
    ok = m & (u > 0) & (u < 1) & (v > 0) & (v < 1); i = np.clip(q.astype(int), 0, n - 1); fu = u if vertical else q % 1; fv = q % 1 if vertical else v
    for k in range(n):
        c = ok & (i == k) & (np.abs(fu - 0.5) < 0.42) & (np.abs(fv - 0.5) < 0.42)
        for h in rng.choice([0.14, 0.32, 0.5, 0.68, 0.86], 3, replace=False): out |= c & (np.abs(fv - h) < 0.055) & (fu > 0.1 + 0.25 * rng.random()) & (fu < 0.65 + 0.25 * rng.random())
        for h in rng.choice([0.2, 0.5, 0.8], 2, replace=False): out |= c & (np.abs(fu - h) < 0.06) & (fv > 0.1 + 0.3 * rng.random()) & (fv < 0.6 + 0.3 * rng.random())
    return out

def signs(a, e, m, rgb, n=4, y=(0.09, 0.23)):
    """招牌底色與抽象字塊（無文字）"""
    a[m] = rgb; e[m] = np.array(rgb) * 0.9
    blk = glyphs(m, 0.12, 0.88, y[0], y[1], n); a[blk] = (0.95, 0.95, 0.92); e[blk] = (1.0, 1.0, 0.95)

def shelf():
    """店內貨架：小色塊"""
    c = rng.random((11, 40, 3)).astype(np.float32)[(yy * 11).astype(int), (xx * 40).astype(int)]; k = c.mean(2, keepdims=True)
    return (k + (c - k) * 0.45) * 0.55 + 0.04

def shopfront(wall_rgb, sign=None):
    a = tiles_wall(wall_rgb); e = Z3(); g = np.zeros((T, T), np.float32)
    shutter = (xx > 0.05) & (xx < 0.95) & (yy > 0.32)
    a[shutter] = (0.50, 0.52, 0.54); a[shutter & ((yy * 40) % 1 < 0.25)] = (0.38, 0.40, 0.42)
    open_ = shutter & (yy > 0.40) & (xx > 0.36)                                # 店門：玻璃與店內燈光
    a[open_] = (0.17, 0.15, 0.13); e[open_] = (1.0, 0.86, 0.6); g[open_] = 0.6
    goods = open_ & (yy > 0.55) & ((yy * 11) % 1 > 0.18); cc = shelf()
    a[goods] = cc[goods]; e[goods] = cc[goods] * np.array((1.0, 0.86, 0.6)); g[goods] = 0.3
    fr = open_ & (((xx - 0.36) % 0.295 < 0.02) | (yy < 0.42)); a[fr] = (0.55, 0.56, 0.57); e[fr] = 0; g[fr] = 0
    a[(yy >= 0.27) & (yy <= 0.32)] *= 0.45
    signs(a, e, (yy > 0.05) & (yy < 0.27) & (xx > 0.04) & (xx < 0.96), sign or tuple(rng.choice([(0.62, 0.14, 0.11), (0.12, 0.30, 0.52), (0.75, 0.58, 0.14), (0.14, 0.42, 0.24)])))
    return a, e, g

def shutter_full(rgb=(0.55, 0.57, 0.58)):
    a = solid(rgb, 0.02); a[(yy * 44) % 1 < 0.3] *= 0.8; a[yy < 0.08] = (0.45, 0.45, 0.45); a *= (1 - 0.2 * yy * lowfreq(6))[..., None]
    return a, Z3(), np.zeros((T, T)), np.full((T, T), 0.35)

def arcade(wall_rgb, wall=None):
    a = (wall(wall_rgb) if wall else tiles_wall(wall_rgb)); e = Z3()
    opening = (xx > 0.12) & (xx < 0.88) & (yy > 0.22); a[opening] = (0.07, 0.07, 0.075)
    inner = opening & (yy > 0.42) & (xx > 0.2) & (xx < 0.8); a[inner] = (0.22, 0.19, 0.15); e[inner] = (0.95, 0.75, 0.5)
    goods = inner & (yy > 0.6) & ((yy * 11) % 1 > 0.18); cc = shelf(); a[goods] = cc[goods]; e[goods] *= cc[goods] * 2
    lamp = opening & (yy > 0.24) & (yy < 0.28) & (np.abs(xx - 0.5) < 0.08); e[lamp] = (1, 1, 0.9)
    signs(a, e, (yy > 0.03) & (yy < 0.19) & (xx > 0.14) & (xx < 0.86), (0.16, 0.32, 0.36) if not wall else (0.40, 0.33, 0.24), 3, (0.06, 0.16))
    return a, e

def curtain(tint, panels=3, span=0.24, spandrel=0.72, mull=(0.55, 0.57, 0.58), mw=0.022, lit=0.5, blind=0.35, hbar=None):
    """玻璃帷幕：1 層 × 1 開間；層間板、豎梃、逐片反光差異、百葉簾"""
    a = np.ones((T, T, 3), np.float32) * np.array(tint, np.float32); e = Z3()
    f = (xx * panels) % 1; p = np.minimum((xx * panels).astype(int), panels - 1)
    a *= (0.88 + 0.24 * rng.random(panels).astype(np.float32)[p])[..., None]; a *= (1.12 - 0.22 * yy)[..., None]
    on = (rng.random(panels) < max(lit, 0.85))[p]; sp = yy > 1 - span
    vis = ~sp; g = np.full((T, T), 1.0, np.float32)
    e[vis & on] = np.array([(0.95, 0.92, 0.82), (1.0, 0.85, 0.62)][rng.integers(2)], np.float32) * 0.8
    for i in range(panels):
        if rng.random() < blind:
            h = 0.15 + 0.6 * rng.random(); m = vis & (p == i) & (yy < h * (1 - span)); a[m] = np.array((0.46, 0.46, 0.44)) * (0.85 + 0.15 * ((yy * 46) % 1 > 0.35))[m][:, None]; g[m] = 0.55; e[m] *= 0.55
    a[sp] = np.array(tint) * spandrel; g[sp] = 0.7
    mw2 = mw * panels; m = (f < mw2) | (f > 1 - mw2) | (np.abs(yy - (1 - span)) < 0.012) | (yy < 0.014)
    if hbar: m |= np.abs(yy - hbar) < 0.008
    a[m] = mull; e[m] = 0; g[m] = 0
    return a, e, g, m

def corrugated(rgb, n=24):
    a = solid(rgb, 0.01) * (0.82 + 0.18 * np.sin(xx * math.pi * n)[..., None]); a *= (1 - 0.14 * yy * lowfreq(4))[..., None]
    rust = (lowfreq(21) > 0.9) & (yy > 0.5); a[rust] = a[rust] * 0.6 + np.array((0.20, 0.10, 0.05)); return a, Z3(), np.zeros((T, T)), np.full((T, T), 0.4)

def roof_tiles(rgb, rows=12):
    a = solid(rgb, 0.03) * (0.72 + 0.28 * ((yy * rows) % 1)[..., None]); a *= (0.86 + 0.14 * np.sin(xx * math.pi * 24))[..., None]
    a *= (0.88 + 0.24 * rng.random((rows, 12)).astype(np.float32)[(yy * rows).astype(int), (xx * 12).astype(int)])[..., None]; return a, Z3()

def louvre(rgb=(0.40, 0.42, 0.43), n=22):
    a = solid(rgb, 0.01); a *= (0.45 + 0.55 * ((yy * n) % 1))[..., None]; a[(xx < 0.03) | (xx > 0.97)] = np.array(rgb) * 1.2; return a, Z3(), np.zeros((T, T)), np.full((T, T), 0.6)

def track():
    a = solid((0.58, 0.24, 0.19), 0.03); a[(yy * 8) % 1 < 0.04] = (0.85, 0.85, 0.85); return a, Z3()
def ridge():
    a = solid((0.72, 0.26, 0.17), 0.04)
    for k, c in enumerate([(0.1, 0.42, 0.32), (0.80, 0.60, 0.15), (0.18, 0.32, 0.6)]): a[(yy > k / 3) & (yy < k / 3 + 0.12)] = c
    return a, Z3()
def ac_unit():
    a = solid((0.76, 0.76, 0.74), 0.02); fan = ((xx - 0.36) ** 2 + (yy - 0.5) ** 2) < 0.09
    a[fan] = (0.20, 0.21, 0.22); a[fan & (((xx * 30) % 1) < 0.5)] = (0.36, 0.36, 0.36); a[(xx > 0.75) & (xx < 0.92) & (yy > 0.2) & (yy < 0.8)] = (0.6, 0.6, 0.58); return a, Z3()
def cage():
    a = solid((0.33, 0.34, 0.35), 0.03); holes = ((xx * 14) % 1 > 0.2) & ((yy * 7) % 1 > 0.18); a[holes] = (0.11, 0.13, 0.145)
    pot = (yy > 0.72) & (lowfreq(9) > 0.52); a[pot] = (0.16, 0.24, 0.10); a[yy < 0.06] = (0.45, 0.46, 0.48); return a, Z3()
def baroque_top(rgb):
    a = solid(rgb, 0.03)
    a[((xx > 0.08) & (xx < 0.92) & (yy > 0.25) & (yy < 0.85)) & ~((xx > 0.14) & (xx < 0.86) & (yy > 0.31) & (yy < 0.79))] = np.array(rgb) * 1.15
    a[((xx - 0.5) ** 2 / 0.06 + (yy - 0.55) ** 2 / 0.03) < 1] = np.array(rgb) * 0.82; a[yy < 0.12] = np.array(rgb) * 1.1; return a, Z3()
def sign_v():
    a = solid((0.1, 0.1, 0.12), 0.01); e = Z3(); face = (xx > 0.1) & (xx < 0.9) & (yy > 0.03) & (yy < 0.97); c = np.array((0.72, 0.18, 0.13)); a[face] = c; e[face] = c * 0.9
    blk = glyphs(face, 0.2, 0.8, 0.06, 0.94, 5, True); a[blk] = (0.95, 0.9, 0.76); e[blk] = (1, 0.95, 0.8)
    return a, e
def factory_door():
    a = shutter_full((0.62, 0.64, 0.66))[0]; a[(xx < 0.05) | (xx > 0.95)] = (0.4, 0.42, 0.45); return a, Z3()
def factory_win():
    a = corrugated((0.68, 0.70, 0.71))[0]; e = Z3(); w = (yy > 0.1) & (yy < 0.35) & (xx > 0.1) & (xx < 0.9)
    g = glaze(a, e, w, 0.1, 0.9, 0.1, 0.35, 5, (0.5, 0.52, 0.54), curtain=0.0); return a, e, g
def sanhe_door():
    a = brick((0.56, 0.235, 0.165)); e = Z3(); d = (xx > 0.3) & (xx < 0.7) & (yy > 0.25); a[d] = (0.30, 0.17, 0.10); a[d & ((xx * 10) % 1 < 0.08)] = (0.2, 0.11, 0.07)
    red = ((np.abs(xx - 0.27) < 0.02) | (np.abs(xx - 0.73) < 0.02)) & (yy > 0.3) & (yy < 0.75); a[red] = (0.70, 0.10, 0.08)      # 春聯
    w = ((xx > 0.05) & (xx < 0.21) | (xx > 0.79) & (xx < 0.95)) & (yy > 0.3) & (yy < 0.6); a[w] = (0.12, 0.13, 0.12); a[w & ((xx * 30) % 1 < 0.35)] = (0.42, 0.34, 0.25); e[w] = np.array((0.9, 0.7, 0.45)) * 0.6
    return a, e
def courtyard():
    a = solid((0.56, 0.40, 0.33), 0.04); a[((xx * 10) % 1 < 0.04) | ((yy * 10) % 1 < 0.04)] *= 0.82; return a, Z3()
def glass_rail():
    a = solid((0.36, 0.42, 0.44), 0.02); f = (yy < 0.08) | ((xx * 6) % 1 < 0.03); a[f] = (0.6, 0.6, 0.6); return a, Z3(), (~f) * 0.8
def eave():
    a = solid((0.56, 0.61, 0.62), 0.02); a[(xx * 12) % 1 < 0.06] = (0.45, 0.5, 0.52); a *= (1 - 0.25 * lowfreq(5))[..., None]; return a, Z3()

# ---- v03 新增材質 ----
def granite(rgb, nx=2, ny=3, joint=0.012):
    a = solid(rgb, 0.035); c = rng.random((ny, nx)).astype(np.float32); a *= (0.95 + 0.1 * c[(yy * ny).astype(int), (xx * nx).astype(int)])[..., None]
    a[((xx * nx) % 1 < joint * nx) | ((yy * ny) % 1 < joint * ny)] *= 0.62; return a
def punched(rgb, x=(0.22, 0.78), y=(0.16, 0.80), glass=(0.13, 0.115, 0.10), frame=(0.17, 0.14, 0.11), panes=2, lit=0.5):
    """石材牆面的深窗"""
    a = granite(rgb); e = Z3(); win = (xx > x[0]) & (xx < x[1]) & (yy > y[0]) & (yy < y[1])
    ring = (xx > x[0] - 0.035) & (xx < x[1] + 0.035) & (yy > y[0] - 0.03) & (yy < y[1] + 0.03) & ~win; a[ring] = np.array(rgb) * 1.1
    return a, e, glaze(a, e, win, x[0], x[1], y[0], y[1], panes, frame, glass, 0.014, lit, 0.4)
def lobby(rgb=(0.52, 0.49, 0.44)):
    a = granite(rgb); e = Z3(); win = (xx > 0.08) & (xx < 0.92) & (yy > 0.10); a[win] = (0.16, 0.15, 0.13); g = win * 0.9
    e[win] = np.array((1.0, 0.82, 0.56), np.float32) * (0.5 + 0.5 * yy)[win][:, None]
    fr = win & (((xx - 0.08) % 0.21 < 0.014) | (np.abs(yy - 0.45) < 0.008)); a[fr] = (0.38, 0.36, 0.33); e[fr] = 0; g = np.where(fr, 0, g); return a, e, g
def ribbon(rgb, glass=(0.12, 0.14, 0.15), y=(0.22, 0.70), panes=4, wall=None):
    """水平帶窗"""
    a = (wall or granite)(rgb); e = Z3(); win = (yy > y[0]) & (yy < y[1]); return a, e, glaze(a, e, win, 0.0, 1.0, y[0], y[1], panes, (0.42, 0.43, 0.44), glass, 0.012, 0.55, 0.45)
def mall_panel():
    a = np.ones((T, T, 3), np.float32) * np.array((0.70, 0.69, 0.67), np.float32); c = rng.random((3, 4)).astype(np.float32)
    a *= (0.95 + 0.1 * c[(yy * 3).astype(int), (xx * 4).astype(int)])[..., None]; j = ((xx * 4) % 1 < 0.03) | ((yy * 3) % 1 < 0.025); a[j] *= 0.6; return a, Z3(), np.zeros((T, T)), np.full((T, T), 0.25)
def billboard(seed):
    """廣告看板：抽象色塊，無文字與商標"""
    r = np.random.default_rng(seed); pal = [(0.62, 0.20, 0.14), (0.16, 0.30, 0.44), (0.66, 0.50, 0.20), (0.20, 0.36, 0.28), (0.72, 0.70, 0.64), (0.12, 0.13, 0.16), (0.50, 0.24, 0.30)]
    a = np.ones((T, T, 3), np.float32) * np.array(pal[r.integers(7)], np.float32)
    for _ in range(4):
        cx, cy, rr = r.random(), r.random(), 0.12 + 0.3 * r.random(); m = ((xx - cx) ** 2 + (yy - cy) ** 2 < rr ** 2) if r.random() < 0.5 else ((xx - cx) * r.normal() + (yy - cy) * r.normal() > 0.12)
        a[m] = a[m] * 0.3 + np.array(pal[r.integers(7)]) * 0.7
    a[glyphs(yy > 0, 0.06, 0.94, 0.80, 0.95, 7)] = (0.9, 0.9, 0.88); e = a * 0.8; f = (xx < 0.02) | (xx > 0.98) | (yy < 0.015) | (yy > 0.985); a[f] = (0.2, 0.2, 0.2); e[f] = 0; return a, e
def led_band():
    a = solid((0.30, 0.31, 0.33), 0.02); e = Z3(); m = (yy > 0.35) & (yy < 0.65); a[m] = (0.65, 0.68, 0.72); e[m] = (0.75, 0.88, 1.0); return a, e
def minnan_brick():
    """紅磚斗砌：斜紋與橫帶"""
    a = brick((0.60, 0.25, 0.17)); d = ((xx * 5 + yy * 5) % 1 < 0.12) & (yy > 0.12) & (yy < 0.88); a[d] *= 0.62; a[(np.abs(yy - 0.06) < 0.025) | (np.abs(yy - 0.94) < 0.025)] = (0.66, 0.62, 0.54); return a, Z3()
def minnan_base(rgb=(0.62, 0.60, 0.55)):
    a = solid(rgb, 0.05); a[((yy * 2) % 1 < 0.03) | (((xx + 0.25 * ((yy * 2).astype(int) % 2)) * 2) % 1 < 0.02)] *= 0.6; return a, Z3()
def minnan_win(wall):
    """石條窗：直向石柵"""
    a, e = wall(); w = (np.abs(xx - 0.5) < 0.17) & (yy > 0.28) & (yy < 0.68); ring = (np.abs(xx - 0.5) < 0.21) & (yy > 0.24) & (yy < 0.72) & ~w
    a[ring] = (0.64, 0.62, 0.57); a[w] = (0.06, 0.06, 0.06); e[w] = np.array((0.95, 0.72, 0.42)) * 0.7; bar = w & (((xx - 0.33) * 15) % 1 < 0.45); a[bar] = (0.58, 0.56, 0.51); e[bar] = 0; return a, e
def minnan_door(wall):
    """凹壽大門：石框、木門、春聯、門楣（無文字）"""
    a, e = wall(); d = (np.abs(xx - 0.5) < 0.20) & (yy > 0.22); fr = (np.abs(xx - 0.5) < 0.25) & (yy > 0.16) & ~d; a[fr] = (0.62, 0.60, 0.55)
    a[d] = (0.24, 0.085, 0.055); a[d & (np.abs(xx - 0.5) < 0.008)] = (0.08, 0.04, 0.03); a[d & (yy < 0.30)] = (0.10, 0.09, 0.08)
    a[d & (yy > 0.38) & (yy < 0.56) & (np.abs(np.abs(xx - 0.5) - 0.10) < 0.045)] = (0.66, 0.09, 0.07)
    a[(np.abs(np.abs(xx - 0.5) - 0.30) < 0.028) & (yy > 0.26) & (yy < 0.86)] = (0.68, 0.09, 0.07); pl = (np.abs(xx - 0.5) < 0.18) & (yy > 0.05) & (yy < 0.14); a[pl] = (0.60, 0.44, 0.16)
    lan = ((np.abs(xx - 0.5) - 0.34) ** 2 + (yy - 0.20) ** 2) < 0.002; a[lan] = (0.75, 0.13, 0.08); e[lan] = (1.0, 0.35, 0.18); return a, e
def minnan_gable(rgb):
    a = solid(rgb, 0.03); a[(np.abs(yy - 0.5) < 0.02)] *= 0.8; med = ((xx - 0.5) ** 2 + (yy - 0.35) ** 2) < 0.02; a[med] = (0.28, 0.42, 0.44); return a, Z3()
def coral():
    """咾咕石：灰白不規則塊石"""
    r = np.random.default_rng(77); pts = r.random((70, 2)); P = np.concatenate([pts + o for o in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1))])
    d = np.sqrt((xx[..., None] - P[:, 0]) ** 2 + (yy[..., None] - P[:, 1]) ** 2); o = np.argsort(d, -1)[..., :2]; d1, d2 = np.take_along_axis(d, o, -1).transpose(2, 0, 1); k = o[..., 0]
    a = solid((0.60, 0.58, 0.53), 0.05) * (0.78 + 0.42 * r.random(len(P))[k])[..., None]; a[d2 - d1 < 0.014] = (0.52, 0.49, 0.43); return a.astype(np.float32), Z3()
def yang_wall(rgb=(0.70, 0.62, 0.50)):
    a = solid(rgb, 0.03); a[(yy < 0.05) | (yy > 0.95)] = np.array(rgb) * 1.12; a[((yy * 4) % 1 < 0.02)] *= 0.86; a *= (1 - 0.16 * yy * lowfreq(7))[..., None]; return a, Z3()
def yang_win():
    a, e = yang_wall(); w = (np.abs(xx - 0.5) < 0.19) & (yy > 0.24) & (yy < 0.78); ring = (np.abs(xx - 0.5) < 0.25) & (yy > 0.17) & (yy < 0.83) & ~w; a[ring] = (0.76, 0.73, 0.66)
    a[w] = (0.10, 0.24, 0.20); a[w & ((yy * 34) % 1 < 0.4)] *= 0.6; a[w & (np.abs(xx - 0.5) < 0.01)] = (0.04, 0.08, 0.07); e[w & ((yy * 34) % 1 < 0.4)] = np.array((1.0, 0.76, 0.45)) * 0.6; return a, e
def yang_door():
    a, e = yang_wall(); d = (np.abs(xx - 0.5) < 0.24) & (yy > 0.16); a[(np.abs(xx - 0.5) < 0.30) & (yy > 0.10) & ~d] = (0.76, 0.73, 0.66); a[d] = (0.22, 0.13, 0.08); a[d & (yy < 0.28)] = (0.07, 0.07, 0.07); e[d & (yy < 0.28)] = (1.0, 0.76, 0.45); a[d & ((xx * 16) % 1 < 0.1)] *= 0.6; return a, e
def yang_pediment():
    a = solid((0.74, 0.68, 0.57), 0.03); a[(np.abs(yy - 0.12) < 0.03) | (np.abs(yy - 0.88) < 0.03)] = (0.80, 0.76, 0.67); p = (np.abs(xx - 0.5) < 0.30) & (np.abs(yy - 0.5) < 0.17); a[p] = (0.42, 0.55, 0.52)
    a[glyphs(p, 0.24, 0.76, 0.38, 0.62, 4)] = (0.80, 0.70, 0.42); flower = ((np.abs(xx - 0.5) - 0.40) ** 2 + (yy - 0.5) ** 2) < 0.004; a[flower] = (0.62, 0.34, 0.26); return a, Z3()
def baluster(rgb=(0.72, 0.67, 0.57)):
    a = solid(rgb, 0.03); f = (xx * 9) % 1; hole = (np.abs(f - 0.5) > 0.24 + 0.12 * np.sin(yy * math.pi * 2.5) ** 2) & (yy > 0.16) & (yy < 0.86); a[hole] = (0.09, 0.09, 0.09); return a, Z3()
def rooftop_plant():
    a = solid((0.58, 0.59, 0.59), 0.02); a[((xx * 3) % 1 < 0.04) | (yy < 0.05)] *= 0.6; g = (((xx * 3) % 1 - 0.5) ** 2 + (yy - 0.5) ** 2) < 0.11; a[g] = (0.16, 0.17, 0.18); return a, Z3(), np.zeros((T, T)), np.full((T, T), 0.3)
def solar():
    a = np.ones((T, T, 3), np.float32) * np.array((0.035, 0.05, 0.09), np.float32); m = ((xx * 6) % 1 < 0.04) | ((yy * 4) % 1 < 0.03); a[m] = (0.4, 0.42, 0.44); return a, Z3(), (~m) * 1.0
def green_roof():
    a = solid((0.20, 0.27, 0.12), 0.06) * (0.6 + 0.9 * lowfreq(16))[..., None]; return a, Z3()

BEIGE, WHITE, GRAY, PINK = (0.72, 0.655, 0.545), (0.79, 0.78, 0.755), (0.55, 0.55, 0.54), (0.72, 0.62, 0.60)
BRICKR, OCHRE, MINT = (0.56, 0.32, 0.255), (0.70, 0.57, 0.38), (0.58, 0.67, 0.61)
WASH = (0.66, 0.625, 0.56)          # 洗石子
HUASHA = (0.69, 0.67, 0.635)
GRANITE, LIMESTONE, MODERN = (0.42, 0.40, 0.38), (0.68, 0.63, 0.54), (0.80, 0.80, 0.785)
# 列 0–7：與 v02 相同的格位
tile('beige_win', 0, 0, lambda: window(BEIGE)); tile('beige_grille', 0, 1, lambda: window(BEIGE, grille=True))
tile('beige_balc', 0, 2, lambda: window(BEIGE, balcony=True)); tile('beige_wall', 0, 3, lambda: plain(BEIGE))
tile('pink_win', 0, 4, lambda: window(PINK, grille=True)); tile('pink_wall', 0, 5, lambda: plain(PINK))
tile('brick_win', 0, 6, lambda: window(BRICKR)); tile('brick_wall', 0, 7, lambda: plain(BRICKR))
tile('white_win', 1, 0, lambda: window(WHITE)); tile('white_grille', 1, 1, lambda: window(WHITE, grille=True))
tile('white_balc', 1, 2, lambda: window(WHITE, balcony=True)); tile('white_wall', 1, 3, lambda: plain(WHITE))
tile('ochre_win', 1, 4, lambda: window(OCHRE)); tile('ochre_grille', 1, 5, lambda: window(OCHRE, grille=True))
tile('ochre_wall', 1, 6, lambda: plain(OCHRE)); tile('mint_win', 1, 7, lambda: window(MINT, grille=True))
tile('gray_win', 2, 0, lambda: window(GRAY)); tile('gray_grille', 2, 1, lambda: window(GRAY, grille=True))
tile('shop', 2, 2, lambda: shopfront(GRAY)); tile('arcade', 2, 3, lambda: arcade(GRAY))
tile('shutter', 2, 4, shutter_full); tile('shop_b', 2, 5, lambda: shopfront(OCHRE, sign=(0.75, 0.58, 0.14)))
tile('arcade_s', 2, 6, lambda: arcade(OCHRE)); tile('baroque_top', 2, 7, lambda: baroque_top(WASH))
tile('curtain_a', 3, 0, lambda: curtain((0.27, 0.32, 0.34))); tile('curtain_b', 3, 1, lambda: curtain((0.36, 0.40, 0.42)))
tile('office_band', 3, 2, louvre)
tile('huasha_win', 3, 3, lambda: window(HUASHA, alu=True)); tile('huasha_balc', 3, 4, lambda: window(HUASHA, alu=True, balcony=True))
tile('huasha_wall', 3, 5, lambda: plain(HUASHA, wall=lambda c: tiles_wall(c, 10, 14)))
tile('concrete', 3, 6, lambda: plain((0.57, 0.57, 0.55), wall=lambda c: solid(c, 0.04))); tile('glass_rail', 3, 7, glass_rail)
tile('metal_blue', 4, 0, lambda: corrugated((0.19, 0.34, 0.52))); tile('metal_green', 4, 1, lambda: corrugated((0.24, 0.44, 0.34)))
tile('metal_red', 4, 2, lambda: corrugated((0.46, 0.25, 0.19))); tile('roof_concrete', 4, 3, lambda: plain((0.48, 0.48, 0.46), wall=lambda c: solid(c, 0.05) * (0.8 + 0.3 * lowfreq(4))[..., None]))
tile('tank', 4, 4, lambda: corrugated((0.72, 0.74, 0.75), 40)); tile('metal_gray', 4, 5, lambda: corrugated((0.58, 0.60, 0.61)))
tile('metal_white', 4, 6, lambda: corrugated((0.75, 0.76, 0.75))); tile('ac', 4, 7, ac_unit)
tile('temple_wall', 5, 0, lambda: plain((0.54, 0.15, 0.11), wall=lambda c: solid(c, 0.03))); tile('temple_roof', 5, 1, lambda: roof_tiles((0.76, 0.42, 0.14)))
tile('temple_ridge', 5, 2, ridge); tile('stone', 5, 3, lambda: plain((0.58, 0.565, 0.53), wall=lambda c: tiles_wall(c, 6, 6)))
tile('sanhe_brick', 5, 4, lambda: plain((0.56, 0.235, 0.165), wall=brick)); tile('sanhe_roof', 5, 5, lambda: roof_tiles((0.58, 0.26, 0.18), 16))
tile('sanhe_door', 5, 6, sanhe_door); tile('courtyard', 5, 7, courtyard)
tile('track', 6, 0, track); tile('field', 6, 1, lambda: plain((0.24, 0.40, 0.19), wall=lambda c: solid(c, 0.06)))
tile('school_win', 6, 2, lambda: window((0.80, 0.75, 0.62), balcony=True)); tile('school_wall', 6, 3, lambda: plain((0.80, 0.75, 0.62)))
tile('factory_door', 6, 4, factory_door); tile('factory_win', 6, 5, factory_win); tile('sign_v', 6, 6, sign_v); tile('cage', 6, 7, cage)
tile('baroque_win', 7, 0, lambda: window(WASH, arch=True, wall=lambda c: solid(c, 0.04), frame=(0.36, 0.25, 0.17)))
tile('baroque_wall', 7, 1, lambda: plain(WASH, wall=lambda c: solid(c, 0.04)))
tile('baroque_shop', 7, 2, lambda: arcade(WASH, wall=lambda c: solid(c, 0.04)))
tile('parapet', 7, 3, lambda: plain((0.62, 0.62, 0.60), wall=lambda c: solid(c, 0.04) * (1 - 0.25 * lowfreq(9) * (1 - yy))[..., None]))
tile('roof_dark', 7, 4, lambda: roof_tiles((0.28, 0.285, 0.30))); tile('eave', 7, 5, eave)
tile('brick_grille', 7, 6, lambda: window(BRICKR, grille=True)); tile('ochre_balc', 7, 7, lambda: window(OCHRE, balcony=True))
# 列 8–15：v03 新增
for i in range(3): tile(f'glassA{i}', 8, i, lambda: curtain((0.30, 0.37, 0.375), 3, 0.22, 0.62, (0.60, 0.62, 0.63), 0.014))      # 低反射藍綠
for i in range(3): tile(f'glassB{i}', 8, 3 + i, lambda: curtain((0.20, 0.215, 0.23), 2, 0.30, 0.9, (0.34, 0.35, 0.36), 0.012, hbar=0.12))   # 深灰
tile('louvre', 8, 6, louvre); tile('fin', 8, 7, lambda: (solid((0.66, 0.67, 0.67), 0.01), Z3(), np.zeros((T, T)), np.full((T, T), 0.7)))
for i in range(2): tile(f'glassC{i}', 9, i, lambda: curtain((0.30, 0.235, 0.175), 3, 0.26, 0.7, (0.30, 0.25, 0.20), 0.014))         # 茶色反射玻璃
for i in range(2): tile(f'granite_win{i}', 9, 2 + i, lambda: punched(GRANITE)); 
tile('granite', 9, 4, lambda: (granite(GRANITE), Z3()))
for i in range(2): tile(f'lime_win{i}', 9, 5 + i, lambda: punched(LIMESTONE, (0.16, 0.84), (0.10, 0.84), panes=3))
tile('lime', 9, 7, lambda: (granite(LIMESTONE), Z3()))
for i in range(2): tile(f'lime_balc{i}', 10, i, lambda: punched(LIMESTONE, (0.08, 0.92), (0.10, 0.92), panes=4, lit=0.6))
for i in range(2): tile(f'modern_win{i}', 10, 2 + i, lambda: ribbon(MODERN, wall=lambda c: tiles_wall(c, 8, 10)))
for i in range(2): tile(f'modern_balc{i}', 10, 4 + i, lambda: punched(MODERN, (0.06, 0.94), (0.08, 0.92), (0.11, 0.12, 0.125), (0.5, 0.5, 0.5), 4, 0.62))
tile('modern_wall', 10, 6, lambda: plain(MODERN, wall=lambda c: tiles_wall(c, 8, 10))); tile('lobby', 10, 7, lobby)
tile('mall_panel', 11, 0, mall_panel); tile('mall_glass', 11, 1, lambda: curtain((0.24, 0.27, 0.28), 4, 0.10, 0.8, (0.62, 0.62, 0.62), 0.01, lit=1.0, blind=0.0))
for i in range(4): tile(f'billboard{i}', 11, 2 + i, lambda: billboard(40 + i))
tile('led_band', 11, 6, led_band); tile('plant', 11, 7, rooftop_plant)
tile('beige_win2', 12, 0, lambda: window(BEIGE, panes=3)); tile('beige_grille2', 12, 1, lambda: window(BEIGE, grille=True, frame=(0.35, 0.28, 0.22)))
tile('white_win2', 12, 2, lambda: window(WHITE, panes=3)); tile('white_grille2', 12, 3, lambda: window(WHITE, grille=True, panes=3))
tile('pink_win2', 12, 4, lambda: window(PINK, panes=2)); tile('gray_win2', 12, 5, lambda: window(GRAY, panes=3, frame=(0.72, 0.73, 0.73)))
tile('huasha_win2', 12, 6, lambda: window(HUASHA, alu=True, panes=2)); tile('huasha_balc2', 12, 7, lambda: window(HUASHA, alu=True, balcony=True, panes=4))
tile('minnan_brick', 13, 0, minnan_brick); tile('minnan_base', 13, 1, minnan_base); tile('minnan_win', 13, 2, lambda: minnan_win(minnan_brick)); tile('minnan_door', 13, 3, lambda: minnan_door(minnan_brick))
tile('minnan_roof', 13, 4, lambda: roof_tiles((0.60, 0.25, 0.165), 10)); tile('minnan_gable', 13, 5, lambda: minnan_gable((0.62, 0.30, 0.20)))
tile('minnan_ridge', 13, 6, lambda: plain((0.70, 0.66, 0.58), wall=lambda c: solid(c, 0.04))); tile('green_roof', 13, 7, green_roof)
tile('coral', 14, 0, coral); tile('coral_win', 14, 1, lambda: minnan_win(coral)); tile('coral_door', 14, 2, lambda: minnan_door(coral)); tile('coral_gable', 14, 3, lambda: minnan_gable((0.70, 0.69, 0.65)))
tile('coral_roof', 14, 4, lambda: roof_tiles((0.40, 0.375, 0.35), 10)); tile('solar', 14, 5, solar)
tile('yang_wall', 15, 0, yang_wall); tile('yang_win', 15, 1, yang_win); tile('yang_door', 15, 2, yang_door); tile('yang_pediment', 15, 3, yang_pediment); tile('baluster', 15, 4, baluster)
tile('dark', 15, 5, lambda: (solid((0.07, 0.07, 0.07), 0.01), Z3()))

def half(a): return a.reshape(SH // 2, 2, SW // 2, 2, 3).mean((1, 3))
def save(name, arr, data=False):
    h, w = arr.shape[:2]; im = bpy.data.images.new(name, w, h, alpha=False)
    if data: im.colorspace_settings.name = 'Non-Color'
    px = np.ones((h, w, 4), np.float32); px[..., :3] = np.clip(arr, 0, 1)
    im.pixels.foreach_set(np.ascontiguousarray(px[::-1]).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save(); return im
IB = save('T_City_Atlas_v03_BaseColor', base); IE = save('T_City_Atlas_v03_Emission', half(emis)); IO = save('T_City_Atlas_v03_ORM', half(orm), True)
MAT = bpy.data.materials.new('M_City_Atlas'); MAT.use_nodes = True
nt = MAT.node_tree; b = nt.nodes['Principled BSDF']
def teximg(im):
    n = nt.nodes.new('ShaderNodeTexImage'); n.image = im; return n
nt.links.new(teximg(IB).outputs['Color'], b.inputs['Base Color']); nt.links.new(teximg(IE).outputs['Color'], b.inputs['Emission Color'])
sep = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(teximg(IO).outputs['Color'], sep.inputs['Color'])
nt.links.new(sep.outputs['Green'], b.inputs['Roughness']); nt.links.new(sep.outputs['Blue'], b.inputs['Metallic'])
b.inputs['Emission Strength'].default_value = 1.0

def uv_rect(name):
    r, c = TILES[name]; pu, pv = 3.0 / SW, 3.0 / SH
    return c / N + pu, 1 - (r + 1) / ROWS + pv, (c + 1) / N - pu, 1 - r / ROWS - pv

# ---------------------------------------------------------------------------
# 幾何工具
# ---------------------------------------------------------------------------
# 同一種外牆的第二種窗（貼圖不同、尺寸相同），隨機穿插
VARIANTS = {n: n + '2' for n in ('beige_win', 'beige_grille', 'white_win', 'white_grille', 'pink_win', 'gray_win', 'huasha_win', 'huasha_balc')}

class Kit:
    def __init__(self, seed):
        self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('UVMap'); self.r = np.random.default_rng(seed); self.rv = np.random.default_rng(seed + 5000)

    def quad(self, p0, p1, p2, p3, tname, uv=None):
        vs = [self.bm.verts.new(p) for p in (p0, p1, p2, p3)]
        f = self.bm.faces.new(vs); u0, v0, u1, v1 = uv_rect(tname)
        if uv:  # 局部 UV（0..1）映射到格內
            pts = [(u0 + (u1 - u0) * a, v0 + (v1 - v0) * c) for a, c in uv]
        else:
            pts = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
        for l, t in zip(f.loops, pts): l[self.uv].uv = t
        return f

    def tri(self, p0, p1, p2, tname):
        vs = [self.bm.verts.new(p) for p in (p0, p1, p2)]
        f = self.bm.faces.new(vs); u0, v0, u1, v1 = uv_rect(tname)
        for l, t in zip(f.loops, ((u0, v0), (u1, v0), ((u0 + u1) / 2, v1))): l[self.uv].uv = t

    def wall_box(self, p, q, za, zb, depth, side, front, top=None, bottom=None):
        """沿牆面 p→q（逆時針朝外）往外凸出 depth 的盒子（無背面）"""
        p, q = Vector(tuple(p)[:2]), Vector(tuple(q)[:2]); d = (q - p).normalized(); n = Vector((d.y, -d.x))
        p2, q2 = p + n * depth, q + n * depth
        self.quad((p2.x, p2.y, za), (q2.x, q2.y, za), (q2.x, q2.y, zb), (p2.x, p2.y, zb), front)
        self.quad((p.x, p.y, za), (p2.x, p2.y, za), (p2.x, p2.y, zb), (p.x, p.y, zb), side)
        self.quad((q2.x, q2.y, za), (q.x, q.y, za), (q.x, q.y, zb), (q2.x, q2.y, zb), side)
        self.quad((p2.x, p2.y, zb), (q2.x, q2.y, zb), (q.x, q.y, zb), (p.x, p.y, zb), top or side)
        if bottom: self.quad((p.x, p.y, za), (q.x, q.y, za), (q2.x, q2.y, za), (p2.x, p2.y, za), bottom)

    def facade(self, a, bpt, z0, floors, fh, bays, pick, detail):
        a, bpt = Vector(a), Vector(bpt)
        for fl in range(floors):
            for k in range(bays):
                p = a.lerp(bpt, k / bays); q = a.lerp(bpt, (k + 1) / bays)
                za, zb = z0 + fl * fh, z0 + (fl + 1) * fh
                t = pick(fl, k)
                if t in VARIANTS and self.rv.random() < 0.5: t = VARIANTS[t]
                self.quad((p.x, p.y, za), (q.x, q.y, za), (q.x, q.y, zb), (p.x, p.y, zb), t)
                if detail: self.bay_detail(p, q, za, zb, fh, t, fl, detail)

    def bay_detail(self, p, q, za, zb, fh, t, fl, det):
        p, q = p.to_2d(), q.to_2d(); t = t.rstrip('0123456789')
        r = self.r; w = (q - p).length
        if w < 2.2: return
        if t.endswith('_balc') and det.get('balcony', True):
            # 陽台樓板＋欄杆（下一層樓板高度）
            self.wall_box(p.lerp(q, 0.06), p.lerp(q, 0.94), za, za + 0.16, 1.05, 'concrete', 'concrete', 'concrete', 'concrete')
            d = (q - p).normalized(); n = Vector((d.y, -d.x)) * 1.05
            a2, b2 = p.lerp(q, 0.06) + n, p.lerp(q, 0.94) + n
            self.quad((a2.x, a2.y, za + 0.16), (b2.x, b2.y, za + 0.16), (b2.x, b2.y, za + 1.15), (a2.x, a2.y, za + 1.15), det.get('rail', 'glass_rail'))
        elif t.endswith('_grille') and r.random() < det.get('cage', 0.8):
            # 外凸鐵窗
            self.wall_box(p.lerp(q, 0.15), p.lerp(q, 0.85), za + 0.55, za + 0.55 + fh * 0.62, 0.38, 'cage', 'cage', 'metal_gray', 'metal_gray')
        if t.endswith(('_win', '_grille', '_balc')) and r.random() < det.get('ac', 0.35):
            # 冷氣室外機（窗下或窗側）
            s = 0.04 if r.random() < 0.5 else 0.7
            z = za + (0.25 if not t.endswith('_balc') else 1.3)
            self.wall_box(p.lerp(q, s), p.lerp(q, min(0.96, s + 0.85 / w)), z, z + 0.58, 0.32, 'concrete', 'ac', 'concrete')
        if fl == 0 and t in ('shop', 'shop_b', 'shutter') and det.get('eave', True):
            # 一樓雨遮
            self.wall_box(p, q, zb - 0.45, zb - 0.3, 1.2, 'eave', 'eave', 'eave', 'eave')
        if fl == 0 and t in ('shop', 'shop_b') and r.random() < det.get('sign', 0.3):
            # 直立招牌（凸出牆面，夜間發光）
            m = p.lerp(q, 0.5); d = (q - p).normalized(); n = Vector((d.y, -d.x))
            c0, c1 = m + n * 0.2, m + n * 1.1
            for s in (1, -1):
                o = d * 0.08 * s
                self.quad((c0.x + o.x, c0.y + o.y, zb + 0.3), (c1.x + o.x, c1.y + o.y, zb + 0.3), (c1.x + o.x, c1.y + o.y, zb + 3.3), (c0.x + o.x, c0.y + o.y, zb + 3.3), 'sign_v')

    def block(self, cx, cy, w, d, z0, floors, fh, pick, roof='roof_concrete', bay_w=3.4, detail=None, sides=(1, 1, 1, 1)):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
        edges = (((x0, y0), (x1, y0), w), ((x1, y0), (x1, y1), d), ((x1, y1), (x0, y1), w), ((x0, y1), (x0, y0), d))
        for (a, b2, length), on in zip(edges, sides):
            self.facade((*a, 0), (*b2, 0), z0, floors, fh, max(1, round(length / bay_w)), pick, detail if on else None)
        zt = z0 + floors * fh
        self.quad((x0, y0, zt), (x1, y0, zt), (x1, y1, zt), (x0, y1, zt), roof)
        return zt

    def parapet(self, cx, cy, w, d, z, h=1.0, t=0.22, tex='parapet'):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
        for a, b2 in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            self.wall_box(a, b2, z, z + h, -t, tex, tex, tex)     # 向內凸出（牆頂一圈）
            av, bv = Vector(a), Vector(b2)
            self.quad((av.x, av.y, z), (bv.x, bv.y, z), (bv.x, bv.y, z + h), (av.x, av.y, z + h), tex)

    def box(self, cx, cy, z0, w, d, h, side, top):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; z1 = z0 + h
        for a, b2 in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            self.quad((*a, z0), (*b2, z0), (*b2, z1), (*a, z1), side)
        self.quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), top)

    def cylinder(self, cx, cy, z0, r, h, tex, seg=10):
        pts = [(cx + r * math.cos(2 * math.pi * i / seg), cy + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)]
        for i in range(seg):
            a, b2 = pts[i], pts[(i + 1) % seg]
            self.quad((*a, z0), (*b2, z0), (*b2, z0 + h), (*a, z0 + h), tex, uv=((i / seg, 0), ((i + 1) / seg, 0), ((i + 1) / seg, 1), (i / seg, 1)))
        top = [self.bm.verts.new((*p, z0 + h)) for p in pts]
        f = self.bm.faces.new(top); u0, v0, u1, v1 = uv_rect(tex)
        for l in f.loops: l[self.uv].uv = ((u0 + u1) / 2, (v0 + v1) / 2)

    def gable(self, cx, cy, z0, w, d, rise, roof, wall, swallow=0.0, ridge='temple_ridge', ov=1.2):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; zr = z0 + rise
        self.quad((x0 - ov, y0 - ov, z0), (x1 + ov, y0 - ov, z0), (x1 + ov, cy, zr), (x0 - ov, cy, zr), roof)
        self.quad((x1 + ov, y1 + ov, z0), (x0 - ov, y1 + ov, z0), (x0 - ov, cy, zr), (x1 + ov, cy, zr), roof)
        for xe, s in ((x0, -1), (x1, 1)):
            v = [(xe, y0, z0), (xe, y1, z0), (xe, cy, zr)]
            if s < 0: v = [v[1], v[0], v[2]]
            self.tri(*v, wall)
        if ridge:
            self.box(cx, cy, zr - 0.2, w + 2 * ov - 1.0, 0.7, 0.9 if swallow else 0.5, ridge, ridge)
        if swallow > 0:
            for xe in (x0 - ov, x1 + ov):
                sx = -1 if xe < cx else 1
                p = [(xe - sx * 1.2, cy - 0.35, zr + 0.4), (xe + sx * swallow, cy - 0.35, zr + 0.4 + swallow * 0.9),
                     (xe + sx * swallow, cy + 0.35, zr + 0.4 + swallow * 0.9), (xe - sx * 1.2, cy + 0.35, zr + 0.4)]
                self.quad(*(p if sx > 0 else list(reversed(p))), 'temple_ridge')

    def done(self, name):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=0.001)
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free(); me.materials.append(MAT)
        o = bpy.data.objects.new(name, me); col.objects.link(o); return o

FH = 3.2
def rooftop(k, cx, cy, zt, w, d, metal, tank=True, shed=True, parapet=True):
    if parapet: k.parapet(cx, cy, w, d, zt)
    if shed:  # 頂樓鐵皮加蓋（斜屋頂）
        sw, sd = w * 0.72, d * 0.66; sx, sy = cx + w * 0.05, cy + d * 0.06
        k.box(sx, sy, zt, sw, sd, 2.7, metal, metal)
        k.gable(sx, sy, zt + 2.7, sw, sd, 0.9, metal, metal, ridge=None, ov=0.35)
    if tank:  # 不鏽鋼圓筒水塔＋鐵架
        tz = zt + (2.7 if shed else 0)
        tx, ty = cx - w * 0.3, cy - d * 0.26
        k.box(tx, ty, tz, 2.0, 1.4, 0.6, 'metal_gray', 'metal_gray')
        k.cylinder(tx, ty, tz + 0.6, 0.75, 2.1, 'tank')

def fins(k, cx, cy, w, d, z0, z1, bay, depth=0.35, width=0.22, tex='fin', sides=(1, 1, 1, 1)):
    """沿四面每個開間一道豎向飾條"""
    x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
    for (a, b2, ln), on in zip((((x0, y0), (x1, y0), w), ((x1, y0), (x1, y1), d), ((x1, y1), (x0, y1), w), ((x0, y1), (x0, y0), d)), sides):
        if not on: continue
        a, b2 = Vector(a), Vector(b2); n = max(1, round(ln / bay)); u = (b2 - a).normalized() * width / 2
        for i in range(n + 1):
            p = a.lerp(b2, i / n); k.wall_box(p - u, p + u, z0, z1, depth, tex, tex, tex)

DET = {'ac': 0.35, 'cage': 0.8, 'sign': 0.3}
parts = {}
seed = iter(range(100, 999))

# ---- 北部（v01 名稱沿用） ----
k = Kit(next(seed)); zt = k.block(0, 0, 16, 13, 0, 5, FH, lambda f, b: 'shop' if f == 0 else ('beige_grille' if (f + b) % 2 else 'beige_balc'), detail=DET)
rooftop(k, 0, 0, zt, 16, 13, 'metal_blue'); parts['TW_Apartment_5F_A'] = k.done('TW_Apartment_5F_A')
k = Kit(next(seed)); zt = k.block(0, 0, 18, 14, 0, 6, FH, lambda f, b: 'white_grille' if b % 3 else 'white_balc', detail=DET)
rooftop(k, 0, 0, zt, 18, 14, 'metal_green'); parts['TW_Apartment_6F_B'] = k.done('TW_Apartment_6F_B')
k = Kit(next(seed)); zt = k.block(0, 0, 15, 12, 0, 4, FH, lambda f, b: 'pink_win' if f else 'shop', detail=DET)
rooftop(k, 0, 0, zt, 15, 12, 'metal_red'); parts['TW_Apartment_4F_C'] = k.done('TW_Apartment_4F_C')

def townhouse_row(k, heights, picks, metal, south=False):
    for i, fl in enumerate(heights):
        cx = -9 + i * 6
        zt = k.block(cx, 0, 6, 14, 0, fl, FH, picks[i % len(picks)], bay_w=3.0, detail=DET, sides=(1, 0, 1, 0))
        k.parapet(cx, 0, 6, 14, zt, 0.9)
        k.box(cx, 3, zt, 3.0, 3.5, 2.8, 'white_wall' if not south else 'ochre_wall', 'roof_concrete')   # 樓梯間
        if i % 2 == 0:
            k.box(cx - 1.2, -4, zt, 1.4, 1.4, 0.5, 'metal_gray', 'metal_gray'); k.cylinder(cx - 1.2, -4, zt + 0.5, 0.65, 1.8, 'tank')
        if south and i % 2 == 1:  # 南部頂樓鐵皮棚
            k.box(cx, -2.5, zt, 5.6, 6, 2.6, metal, metal)

k = Kit(next(seed))
townhouse_row(k, (4, 3, 4, 5), [lambda f, b: 'shop' if f == 0 else ('gray_grille' if b % 2 else 'white_balc')], 'metal_blue')
parts['TW_Townhouse_Row'] = k.done('TW_Townhouse_Row')
k = Kit(next(seed)); w, d = 24, 14
zt = k.block(0, 0.0, w, d, 0, 1, 3.8, lambda f, b: 'arcade', bay_w=4.0)
zt = k.block(0, 0.0, w, d, zt, 3, FH, lambda f, b: 'gray_win' if b % 2 else 'gray_grille', bay_w=4.0, detail=DET)
rooftop(k, 0, 0, zt, w, d, 'metal_blue'); parts['TW_Arcade_Row'] = k.done('TW_Arcade_Row')
k = Kit(next(seed)); zt = k.block(0, 0, 30, 22, 0, 20, FH, lambda f, b: 'white_balc' if f % 2 else 'white_win', bay_w=3.8,
                                  detail={'ac': 0.18, 'cage': 0.0, 'sign': 0.0, 'eave': False})
k.parapet(0, 0, 30, 22, zt, 1.2)
k.box(0, 0, zt, 10, 8, 4.5, 'white_wall', 'roof_concrete'); k.cylinder(6, 3, zt, 1.4, 3.0, 'tank'); k.cylinder(-6, 3, zt, 1.4, 3.0, 'tank')
parts['TW_Residential_20F'] = k.done('TW_Residential_20F')
k = Kit(next(seed)); zt = k.block(0, 0, 32, 32, 0, 28, 3.8, lambda f, b: 'lobby' if f == 0 else 'office_band' if f % 9 == 0 else ('curtain_a' if (f * 5 + b * 3) % 7 < 4 else 'curtain_b'), bay_w=4.0)
fins(k, 0, 0, 32, 32, 3.8, zt, 4.0, 0.25, 0.5, 'parapet')
k.parapet(0, 0, 32, 32, zt, 1.4, tex='curtain_b')
k.box(0, 0, zt, 14, 14, 5, 'curtain_b', 'roof_concrete')
for sx in (-1, 1):  # 頂樓空調機組
    k.box(sx * 9, 9, zt, 4, 3, 1.8, 'metal_gray', 'metal_gray')
parts['TW_Office_28F'] = k.done('TW_Office_28F')

# ---- 華廈（中高樓，常見於台中、高雄、新北） ----
k = Kit(next(seed)); zt = k.block(0, 0, 22, 16, 0, 1, 4.0, lambda f, b: 'shop_b' if b % 2 else 'shop', bay_w=3.6, detail=DET)
zt = k.block(0, 0, 22, 16, zt, 7, FH, lambda f, b: 'huasha_balc' if b % 2 else 'huasha_win', bay_w=3.6, detail={'ac': 0.4, 'cage': 0.5, 'rail': 'huasha_wall'})
rooftop(k, 0, 0, zt, 22, 16, 'metal_gray'); parts['TW_Apartment_8F_D'] = k.done('TW_Apartment_8F_D')
k = Kit(next(seed)); zt = k.block(0, 0, 26, 18, 0, 1, 4.2, lambda f, b: 'shop', bay_w=3.8, detail=DET)
zt = k.block(0, 0, 26, 18, zt, 11, FH, lambda f, b: 'huasha_balc' if (b + f) % 3 == 0 else ('huasha_win' if b % 2 else 'huasha_wall'), bay_w=3.8,
             detail={'ac': 0.32, 'cage': 0.3, 'sign': 0.0, 'rail': 'huasha_wall'})
k.parapet(0, 0, 26, 18, zt, 1.2); k.box(0, 2, zt, 8, 6, 3.6, 'huasha_wall', 'roof_concrete'); k.cylinder(6, -4, zt, 1.2, 2.6, 'tank')
parts['TW_Huasha_12F'] = k.done('TW_Huasha_12F')

# ---- 南部（台南、高雄、嘉義常見） ----
k = Kit(next(seed))
townhouse_row(k, (4, 5, 4, 3), [
    lambda f, b: 'shutter' if f == 0 else ('brick_grille' if b % 2 else 'brick_win'),
    lambda f, b: 'shop_b' if f == 0 else ('ochre_balc' if b % 2 else 'ochre_grille'),
    lambda f, b: 'shutter' if f == 0 else ('mint_win' if b % 2 else 'white_balc')], 'metal_red', south=True)
parts['TW_South_Townhouse_Row'] = k.done('TW_South_Townhouse_Row')
k = Kit(next(seed)); w, d = 24, 14
zt = k.block(0, 0.0, w, d, 0, 1, 3.8, lambda f, b: 'arcade_s', bay_w=4.0)
zt = k.block(0, 0.0, w, d, zt, 2, FH, lambda f, b: 'ochre_grille' if b % 2 else 'ochre_win', bay_w=4.0, detail=DET)
rooftop(k, 0, 0, zt, w, d, 'metal_red', shed=True); parts['TW_South_Arcade_Row'] = k.done('TW_South_Arcade_Row')

# 巴洛克立面街屋（洗石子山牆、拱窗；風格化，不複製特定老街建築）
k = Kit(next(seed))
for i in range(4):
    cx = -9 + i * 6
    zt = k.block(cx, 0, 6, 16, 0, 1, 3.8, lambda f, b: 'baroque_shop', bay_w=6.0)
    zt = k.block(cx, 0, 6, 16, zt, 1 + (i % 2), FH, lambda f, b: 'baroque_win' if b % 2 == 0 else 'baroque_wall', bay_w=3.0, sides=(1, 0, 1, 0), detail={'ac': 0.15, 'cage': 0})
    # 立面山牆（女兒牆升高，中央梯形頂）
    y = -8.0
    k.quad((cx - 3, y, zt), (cx + 3, y, zt), (cx + 3, y, zt + 1.4), (cx - 3, y, zt + 1.4), 'baroque_top')
    k.quad((cx - 1.6, y, zt + 1.4), (cx + 1.6, y, zt + 1.4), (cx + 0.7, y, zt + 2.6), (cx - 0.7, y, zt + 2.6), 'baroque_wall',
           uv=((0, 0), (1, 0), (0.78, 1), (0.22, 1)))
    k.wall_box((cx - 3, y), (cx + 3, y), zt + 1.3, zt + 1.5, 0.25, 'baroque_wall', 'baroque_wall', 'baroque_wall', 'baroque_wall')  # 線腳
    for px in (-2.9, 2.9):  # 壁柱
        k.wall_box((cx + px - 0.25, y), (cx + px + 0.25, y), 0, zt + 1.6, 0.3, 'baroque_wall', 'baroque_wall', 'baroque_wall')
    k.gable(cx, 2, zt, 6, 12, 1.6, 'roof_dark', 'baroque_wall', ridge=None, ov=0.3)
parts['TW_Baroque_Row'] = k.done('TW_Baroque_Row')

# 鐵皮工廠（城郊、工業區）
k = Kit(next(seed)); W, D, H = 28, 20, 7.5
k.block(0, 0, W, D, 0, 1, H, lambda f, b: 'factory_door' if b in (1, 4) else 'factory_win', roof='metal_white', bay_w=4.6)
k.gable(0, 0, H, W, D, 2.2, 'metal_white', 'metal_gray', ridge=None, ov=0.5)
k.box(-W / 2 + 4, -D / 2 - 3, 0, 8, 6, 3.2, 'metal_blue', 'metal_blue')        # 前方辦公小屋
k.box(W / 2 - 2, D / 2 - 2, H, 1.2, 1.2, 5.0, 'metal_gray', 'metal_gray')  # 排氣管
k.wall_box((-W / 2, -D / 2), (W / 2, -D / 2), H - 0.6, H - 0.4, 1.4, 'metal_gray', 'metal_gray', 'metal_gray', 'metal_gray')
parts['TW_Factory_Metal'] = k.done('TW_Factory_Metal')

# 三合院（紅磚、紅瓦、曬穀場；鄉間與金門、澎湖聚落周邊）
k = Kit(next(seed))
k.quad((-13, -15, 0.08), (13, -15, 0.08), (13, 3, 0.08), (-13, 3, 0.08), 'courtyard')
def wing(cx, cy, w, d, rot):
    # rot = 0：正身（長邊朝 -Y）；1／-1：護龍（長邊朝 ±X）
    k.block(cx, cy, w, d, 0, 1, 3.4, lambda f, b: 'sanhe_door' if b % 2 == 0 else 'sanhe_brick', roof='sanhe_roof', bay_w=3.2)
    if rot == 0: k.gable(cx, cy, 3.4, w, d, 2.2, 'sanhe_roof', 'sanhe_brick', ridge='roof_dark', ov=0.6)
    else:
        # 沿 Y 的雙坡：交換長寬後以 90° 方式手動建立
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; zr = 3.4 + 1.8; ov = 0.5
        k.quad((x1 + ov, y0 - ov, 3.4), (x1 + ov, y1 + ov, 3.4), (cx, y1 + ov, zr), (cx, y0 - ov, zr), 'sanhe_roof')
        k.quad((x0 - ov, y1 + ov, 3.4), (x0 - ov, y0 - ov, 3.4), (cx, y0 - ov, zr), (cx, y1 + ov, zr), 'sanhe_roof')
        k.tri((x1, y0, 3.4), (x0, y0, 3.4), (cx, y0, zr), 'sanhe_brick'); k.tri((x0, y1, 3.4), (x1, y1, 3.4), (cx, y1, zr), 'sanhe_brick')
        k.box(cx, cy, zr - 0.15, 0.5, d + 2 * ov - 0.6, 0.4, 'roof_dark', 'roof_dark')
wing(0, 8, 26, 8, 0)
wing(-10, -5, 6, 18, 1); wing(10, -5, 6, 18, -1)
parts['TW_Sanheyuan'] = k.done('TW_Sanheyuan')

# ---- v03 新增：現代高樓、集合住宅、百貨 ----
def hvac(k, pts, z, w=3.6, d=2.6, h=2.2):
    for x, y in pts: k.box(x, y, z, w, d, h, 'plant', 'metal_gray')

def board(k, p, q, z0, z1, tex, depth=0.35):
    """外牆看板（逆時針 p→q 朝外）"""
    k.wall_box(p, q, z0, z1, depth, 'metal_gray', tex, 'metal_gray', 'metal_gray')

def alt(names): return lambda f, b, r=np.random.default_rng(71): names[r.integers(len(names))]
GA, GB, GC = alt(('glassA0', 'glassA1', 'glassA2')), alt(('glassB0', 'glassB1', 'glassB2')), alt(('glassC0', 'glassC1'))
NO = {'ac': 0, 'cage': 0, 'sign': 0, 'eave': False, 'balcony': False}

# 玻璃帷幕辦公大樓：裙樓＋塔樓，豎向飾條伸出屋頂成為透空屏
k = Kit(next(seed))
zt = k.block(0, 0, 40, 32, 0, 1, 6.0, lambda f, b: 'lobby', bay_w=4.0); zt = k.block(0, 0, 40, 32, zt, 2, 4.4, lambda f, b: 'mall_glass', roof='green_roof', bay_w=4.0)
k.wall_box((-9, -16), (9, -16), 4.6, 5.0, 3.2, 'fin', 'fin', 'fin', 'concrete'); k.parapet(0, 0, 40, 32, zt, 1.1, tex='fin')
z1 = k.block(0, 1, 32, 24, zt, 19, 4.0, lambda f, b: 'louvre' if f == 9 else GA(f, b), bay_w=4.0); fins(k, 0, 1, 32, 24, zt, z1 + 3.2, 4.0)
z2 = k.block(0, 1, 25, 17, z1, 1, 5.0, lambda f, b: 'louvre', bay_w=5.0); hvac(k, ((-6, 1), (0, 1), (6, 1)), z2)
for s, (p, q) in zip((0, 1, 2, 3), (((-16, -11), (16, -11)), ((16, -11), (16, 13)), ((16, 13), (-16, 13)), ((-16, 13), (-16, -11)))): k.wall_box(p, q, z1 + 2.9, z1 + 3.2, 0.35, 'fin', 'fin', 'fin', 'fin')
parts['TW_Office_Glass_24F'] = k.done('TW_Office_Glass_24F')

# 石材辦公大樓：柱列、深窗、頂部退縮（1980–90 年代商辦常見類型）
k = Kit(next(seed))
zt = k.block(0, 0, 28, 24, 0, 1, 5.4, lambda f, b: 'lobby', bay_w=4.0); z1 = k.block(0, 0, 28, 24, zt, 14, 3.8, lambda f, b: 'granite_win0' if (f * 5 + b * 3) % 7 < 4 else 'granite_win1', bay_w=4.0)
fins(k, 0, 0, 28, 24, 0, z1 + 0.8, 4.0, 0.55, 0.95, 'granite'); k.parapet(0, 0, 28, 24, z1, 1.0, tex='granite')
z2 = k.block(0, 1, 22, 17, z1, 2, 3.8, GC, bay_w=3.7); k.parapet(0, 1, 22, 17, z2, 1.0, tex='granite'); z3 = z2 + 4.4
k.box(0, 2, z2, 10, 8, 4.4, 'granite', 'roof_concrete'); hvac(k, ((-7.5, 4), (7.5, 4)), z2); k.cylinder(3, 3, z3, 1.1, 2.4, 'tank')
board(k, (-7, -7.5), (7, -7.5), z2 + 1.0, z2 + 4.6, 'billboard0'); parts['TW_Office_Stone_16F'] = k.done('TW_Office_Stone_16F')

# 住宅大樓 30F：石材立面、轉角窗、中央陽台、門框式屋頂造型
k = Kit(next(seed)); FL = 3.35
zt = k.block(0, 0, 30, 22, 0, 1, 6.2, lambda f, b: 'lobby' if b % 3 else 'lime', roof='green_roof', bay_w=3.8); k.parapet(0, 0, 30, 22, zt, 1.0, tex='lime'); tops = []
for cx, w, d, n in ((-9.2, 8.4, 20, 28), (9.2, 8.4, 20, 28), (0, 10.0, 16.5, 29)):
    side = abs(cx) > 1
    tops.append(k.block(cx, 0, w, d, zt, n, FL, (lambda f, b: 'lime_win0' if (f + b * 3) % 5 < 3 else 'lime_win1') if side else (lambda f, b: 'lime_balc0' if (f * 3 + b) % 5 < 3 else 'lime_balc1'), bay_w=4.2 if side else 5.0,
                        detail=NO if side else {'ac': 0.0, 'cage': 0, 'sign': 0, 'eave': False, 'rail': 'glass_rail'}, sides=(1, 1, 1, 1) if side else (1, 0, 1, 0)))
for cx in (-9.2, 9.2):
    z = tops[0]; k.parapet(cx, 0, 8.4, 20, z, 1.2, tex='lime')
    for y in (-8.9, 8.9):                                                                    # 門框造型
        for x in (cx - 3.7, cx + 3.7): k.box(x, y, z, 1.0, 1.0, 7.0, 'lime', 'lime')
        k.box(cx, y, z + 6.0, 8.4, 1.0, 1.0, 'lime', 'lime')
    for x in (cx - 3.7, cx + 3.7): k.box(x, 0, z + 6.0, 1.0, 18.8, 1.0, 'lime', 'lime')
    fins(k, cx, 0, 8.4, 20, zt, z, 8.4, 0.35, 0.7, 'lime', (1, 0, 1, 0))
k.box(0, 0, tops[2], 8, 9, 4.6, 'lime', 'roof_concrete'); k.cylinder(-1.5, 0, tops[2] + 4.6, 1.2, 2.6, 'tank'); parts['TW_Residential_30F'] = k.done('TW_Residential_30F')

# 集合住宅 15F：長板式，內凹採光槽分成三段，一樓店面
k = Kit(next(seed))
zt = k.block(0, 0, 46, 15, 0, 1, 4.4, lambda f, b: ('shop', 'shop_b', 'shop', 'shutter')[b % 4], bay_w=3.8, detail={'ac': 0, 'cage': 0, 'sign': 0.35}); k.parapet(0, 0, 46, 15, zt, 0.9, tex='modern_wall')
for i, cx in enumerate((-15.6, 0, 15.6)):
    z1 = k.block(cx, 0, 13.2, 14, zt, 14, 3.1, lambda f, b: ('modern_balc0', 'modern_win0', 'modern_balc1', 'modern_win1')[(b + f % 2 * 2) % 4], bay_w=3.4, detail={'ac': 0.12, 'cage': 0, 'sign': 0, 'eave': False, 'rail': 'modern_wall'}, sides=(1, 0, 1, 0))
    k.parapet(cx, 0, 13.2, 14, z1, 1.2, tex='modern_wall'); k.box(cx, 1.5, z1, 6, 6, 4.6, 'modern_wall', 'roof_concrete'); k.cylinder(cx - 1.4, 1.5, z1 + 4.6, 0.9, 2.0, 'tank'); k.cylinder(cx + 1.4, 1.5, z1 + 4.6, 0.9, 2.0, 'tank')
    k.box(cx, -5.8, z1, 9, 0.6, 3.4, 'modern_wall', 'modern_wall')
for cx in (-7.8, 7.8): k.block(cx, 0, 2.4, 11, zt, 14, 3.1, lambda f, b: 'gray_win', bay_w=2.4, sides=(0, 0, 0, 0))
parts['TW_Complex_15F'] = k.done('TW_Complex_15F')

# 百貨商場：大面積金屬板、看板、轉角玻璃與屋頂機房
k = Kit(next(seed))
zt = k.block(0, 0, 46, 38, 0, 1, 6.0, lambda f, b: 'lobby', bay_w=4.6); z1 = k.block(0, 0, 46, 38, zt, 7, 5.0, lambda f, b: 'mall_glass' if b in (0, 1) else 'mall_panel', bay_w=4.6)
k.wall_box((-23, -19), (23, -19), 5.4, 6.0, 2.6, 'led_band', 'led_band', 'metal_gray', 'concrete')
for z in (zt + 0.1, z1 - 1.4): 
    for p, q in (((-23, -19), (23, -19)), ((23, -19), (23, 19)), ((23, 19), (-23, 19)), ((-23, 19), (-23, -19))): k.wall_box(p, q, z, z + 1.2, 0.3, 'led_band', 'led_band', 'metal_gray', 'metal_gray')
for i, x in enumerate((-6, 3, 12)): board(k, (x, -19), (x + 7.4, -19), zt + 6, z1 - 5, f'billboard{i}', 0.5)
board(k, (23, -10), (23, 0), zt + 8, z1 - 4, 'billboard3', 0.5); board(k, (-23, 4), (-23, -6), zt + 8, z1 - 4, 'billboard1', 0.5)
k.parapet(0, 0, 46, 38, z1, 2.2, tex='mall_panel'); z2 = k.block(4, 4, 24, 18, z1, 1, 5.4, lambda f, b: 'louvre' if b % 2 else 'mall_panel', bay_w=4.0); hvac(k, [(x, y) for x in (-17, -12) for y in (-8, -2, 4, 10)], z1, 3.8, 4.6, 3.0); k.box(4, -9, z1, 26, 0.6, 8.0, 'led_band', 'metal_gray')
parts['TW_Mall_9F'] = k.done('TW_Mall_9F')

# ---- v03 新增：離島聚落（閩南古厝、洋樓、咾咕石古厝） ----
def curved_roof(k, cx, cy, z, w, d, rise, roof, ridge, gable, up=0.75, tail=1.5, ov=0.55, seg=8):
    """燕尾脊屋頂：屋脊兩端上揚、屋面微凹；山牆封到屋面下"""
    x0, x1, ye = cx - w / 2 - 0.25, cx + w / 2 + 0.25, d / 2 + ov; prof = ((0.0, 1.0), (0.45, 0.46), (1.0, 0.0))
    zu = lambda x: up * (abs(x - cx) / (w / 2 + 0.25)) ** 2.6
    P = lambda x, s, j: (x, cy + s * ye * prof[j][0], z + rise * prof[j][1] + zu(x) * (0.35 + 0.65 * prof[j][1]))
    xs = [x0 + (x1 - x0) * i / seg for i in range(seg + 1)]
    for i in range(seg):
        for j in range(2):
            uv = [((i % 2) / 2, 1 - (j + 1) / 2), ((i % 2) / 2 + 0.5, 1 - (j + 1) / 2), ((i % 2) / 2 + 0.5, 1 - j / 2), ((i % 2) / 2, 1 - j / 2)]
            k.quad(P(xs[i], -1, j + 1), P(xs[i + 1], -1, j + 1), P(xs[i + 1], -1, j), P(xs[i], -1, j), roof, uv)
            k.quad(P(xs[i + 1], 1, j + 1), P(xs[i], 1, j + 1), P(xs[i], 1, j), P(xs[i + 1], 1, j), roof, uv)
        a, b2 = P(xs[i], 1, 0), P(xs[i + 1], 1, 0); t, h = 0.2, 0.55                         # 脊身
        k.quad((a[0], cy - t, a[2] - 0.1), (b2[0], cy - t, b2[2] - 0.1), (b2[0], cy - t, b2[2] + h), (a[0], cy - t, a[2] + h), ridge)
        k.quad((b2[0], cy + t, b2[2] - 0.1), (a[0], cy + t, a[2] - 0.1), (a[0], cy + t, a[2] + h), (b2[0], cy + t, b2[2] + h), ridge)
        k.quad((a[0], cy - t, a[2] + h), (b2[0], cy - t, b2[2] + h), (b2[0], cy + t, b2[2] + h), (a[0], cy + t, a[2] + h), ridge)
    for s, x in ((-1, x0), (1, x1)):                                                          # 燕尾：兩股分岔上翹
        zz = P(x, 1, 0)[2]
        for o in (-0.2, 0.08):
            q = [(x, cy + o, zz + 0.1), (x + s * tail, cy + o * 2.4, zz + tail * 0.62), (x + s * tail, cy + o * 2.4 + 0.1, zz + tail * 0.62 + 0.12), (x, cy + o + 0.12, zz + 0.55)]
            k.quad(*q, ridge); k.quad(*reversed(q), ridge)
        xg = x - s * 0.25
        g = [(xg, cy - d / 2, z - 0.05), (xg, cy + d / 2, z - 0.05), (xg, cy + ye * 0.45, z + rise * 0.46 + up * 0.4), (xg, cy, z + rise + up * 0.7), (xg, cy - ye * 0.45, z + rise * 0.46 + up * 0.4)]
        if s < 0: g = [g[1], g[0], g[4], g[3], g[2]]
        k.quad(g[0], g[1], g[2], g[4], gable, ((0, 0), (1, 0), (0.75, 0.6), (0.25, 0.6))); k.tri(g[4], g[2], g[3], gable)

def minnan(name, wall, winn, door, roof, gable):
    """一落二櫸頭：後方大厝身、兩側櫸頭、前牆與大門圍出深井"""
    k = Kit(next(seed)); W, zb = 12.6, 0.9
    k.quad((-W / 2 - 0.4, -8.6, 0.12), (W / 2 + 0.4, -8.6, 0.12), (W / 2 + 0.4, 8.2, 0.12), (-W / 2 - 0.4, 8.2, 0.12), 'minnan_base')
    def body(cx, cy, w, d, h, pick, sides=(1, 1, 1, 1)):
        k.block(cx, cy, w, d, 0, 1, zb, lambda f, b: 'minnan_base', bay_w=3.4); k.block(cx, cy, w, d, zb, 1, h - zb, pick, bay_w=w / 3 if w > 8 else 4.2, roof=roof)
    body(0, 4.2, W, 7.4, 4.3, lambda f, b: door if b == 1 else winn if b in (0, 2) else wall); curved_roof(k, 0, 4.2, 4.3, W, 7.4, 2.3, roof, 'minnan_ridge', gable)
    for s in (-1, 1):
        cx = s * (W / 2 - 1.75); body(cx, -3.6, 3.5, 8.2, 3.3, lambda f, b: winn)
        x0, x1 = cx - 1.95, cx + 1.95; y0, y1 = -8.0, 0.75
        k.quad((x1, y0, 3.3), (x1, y1, 3.3), (cx, y1, 4.35), (cx, y0, 4.35), roof); k.quad((x0, y1, 3.3), (x0, y0, 3.3), (cx, y0, 4.35), (cx, y1, 4.35), roof)
        k.tri((x0 + 0.2, -7.7, 3.3), (x1 - 0.2, -7.7, 3.3), (cx, -7.7, 4.3), gable); k.box(cx, -3.6, 4.25, 0.36, 8.8, 0.3, 'minnan_ridge', 'minnan_ridge')
    k.box(0, -7.5, 0, W - 7.0, 0.5, zb, 'minnan_base', 'minnan_base'); w2 = (W - 7.0) / 2
    k.quad((-w2, -7.75, zb), (w2, -7.75, zb), (w2, -7.75, 3.7), (-w2, -7.75, 3.7), door); k.quad((w2, -7.25, zb), (-w2, -7.25, zb), (-w2, -7.25, 3.7), (w2, -7.25, 3.7), wall)
    k.quad((-w2 - 0.3, -8.2, 3.6), (w2 + 0.3, -8.2, 3.6), (w2 + 0.3, -7.5, 4.15), (-w2 - 0.3, -7.5, 4.15), roof); k.quad((w2 + 0.3, -6.8, 3.6), (-w2 - 0.3, -6.8, 3.6), (-w2 - 0.3, -7.5, 4.15), (w2 + 0.3, -7.5, 4.15), roof)
    parts[name] = k.done(name)
minnan('TW_Minnan_House', 'minnan_brick', 'minnan_win', 'minnan_door', 'minnan_roof', 'minnan_gable')
minnan('TW_Coral_House', 'coral', 'coral_win', 'coral_door', 'coral_roof', 'coral_gable')

# 洋樓：兩層拱廊（五腳基）、山頭、瓶式欄杆，後方四坡紅瓦
k = Kit(next(seed)); W, D, F2 = 15.0, 12.0, 4.2; yf, yw = -6.6, -4.2
k.box(0, -0.3, 0, W + 0.8, D + 1.6, 0.45, 'minnan_base', 'minnan_base')
z1 = k.block(0, (yw + 6) / 2, W, 6 - yw, 0.45, 2, F2, lambda f, b: 'yang_door' if b == 2 and f == 0 else 'yang_win' if b % 2 == 0 or f else 'yang_wall', bay_w=3.0)
def arches(x0, x1, n, z, h, zspring):
    """拱廊：柱子、半圓拱與拱上牆"""
    bw = (x1 - x0) / n; r = bw / 2 - 0.28; S2 = 6
    for i in range(n + 1): k.box(x0 + bw * i, yf + 0.25, z, 0.56, 0.5, zspring - z, 'yang_wall', 'yang_wall')
    for i in range(n):
        c = x0 + bw * (i + 0.5); pts = [(c - r * math.cos(math.pi * j / S2), zspring + r * 0.82 * math.sin(math.pi * j / S2)) for j in range(S2 + 1)]
        for j in range(S2):
            (xa, za), (xb, zb2) = pts[j], pts[j + 1]; xa2 = c - bw / 2 if j == 0 else xa; xb2 = c + bw / 2 if j == S2 - 1 else xb
            k.quad((xa, yf, za), (xb, yf, zb2), (xb2, yf, z + h), (xa2, yf, z + h), 'yang_wall', ((0.2, 0.2), (0.4, 0.2), (0.4, 0.8), (0.2, 0.8))); k.quad((xa, yf, za), (xa, yf + 0.5, za), (xb, yf + 0.5, zb2), (xb, yf, zb2), 'yang_wall')
        for xa in (c - bw / 2, c + r): k.quad((xa, yf, zspring), (xa + 0.28, yf, zspring), (xa + 0.28, yf, z + h), (xa, yf, z + h), 'yang_wall')
for f in (0, 1):
    z = 0.45 + f * F2; arches(-W / 2 + 0.28, W / 2 - 0.28, 5, z, F2, z + 2.5); k.box(0, (yf + yw) / 2, z + F2 - 0.3, W + 0.5, yw - yf + 0.5, 0.35, 'yang_wall', 'yang_wall')
k.wall_box((-W / 2, yf), (W / 2, yf), 0.45 + F2, 0.45 + F2 + 0.95, 0.12, 'baluster', 'baluster', 'yang_wall')
k.wall_box((-W / 2 - 0.2, yf), (W / 2 + 0.2, yf), z1 + 0.05, z1 + 1.1, 0.12, 'baluster', 'baluster', 'yang_wall')
k.quad((-3.4, yf - 0.14, z1 + 1.1), (3.4, yf - 0.14, z1 + 1.1), (3.4, yf - 0.14, z1 + 2.5), (-3.4, yf - 0.14, z1 + 2.5), 'yang_pediment'); k.quad((3.4, yf + 0.2, z1 + 1.1), (-3.4, yf + 0.2, z1 + 1.1), (-3.4, yf + 0.2, z1 + 2.5), (3.4, yf + 0.2, z1 + 2.5), 'yang_wall')
k.quad((-1.9, yf - 0.14, z1 + 2.5), (1.9, yf - 0.14, z1 + 2.5), (0.7, yf - 0.14, z1 + 3.7), (-0.7, yf - 0.14, z1 + 3.7), 'yang_wall', ((0, 0), (1, 0), (0.7, 1), (0.3, 1))); k.quad((1.9, yf + 0.2, z1 + 2.5), (-1.9, yf + 0.2, z1 + 2.5), (-0.7, yf + 0.2, z1 + 3.7), (0.7, yf + 0.2, z1 + 3.7), 'yang_wall')
e, zr, yc = 0.5, z1 + 2.4, (yw + 6) / 2; X, Y0, Y1 = W / 2 + e, yw - e, 6 + e; rx = X - (Y1 - Y0) / 2                       # 四坡屋頂
k.quad((-X, Y0, z1), (X, Y0, z1), (rx, yc, zr), (-rx, yc, zr), 'minnan_roof'); k.quad((X, Y1, z1), (-X, Y1, z1), (-rx, yc, zr), (rx, yc, zr), 'minnan_roof'); k.tri((X, Y0, z1), (X, Y1, z1), (rx, yc, zr), 'minnan_roof'); k.tri((-X, Y1, z1), (-X, Y0, z1), (-rx, yc, zr), 'minnan_roof')
parts['TW_Yanglou'] = k.done('TW_Yanglou')

# ---- 廟宇與校園（v01 名稱沿用） ----
k = Kit(next(seed))
k.box(0, -10, 0, 30, 40, 0.4, 'stone', 'stone')
k.box(0, 0, 0.4, 22, 10, 6, 'temple_wall', 'temple_wall')
k.gable(0, 0, 6.4, 22, 10, 4.0, 'temple_roof', 'temple_wall', swallow=2.2)
k.box(0, 14, 0.4, 26, 14, 7.5, 'temple_wall', 'temple_wall')
k.gable(0, 14, 7.9, 26, 14, 5.0, 'temple_roof', 'temple_wall', swallow=2.8)
k.box(0, 14, 7.9 + 5.0 + 0.5, 6, 3, 2.0, 'temple_ridge', 'temple_ridge')
for x in (-8, -3, 3, 8):
    k.cylinder(x, -5.6, 0.4, 0.42, 6, 'temple_wall', seg=8)
for x in (-10.5, 10.5):  # 兩側護室
    k.box(x, 14, 0.4, 4, 12, 5.0, 'temple_wall', 'temple_wall'); k.gable(x, 14, 5.4, 4, 12, 1.6, 'temple_roof', 'temple_wall', ridge=None, ov=0.6)
k.box(0, -18, 0.4, 2.2, 2.2, 1.6, 'stone', 'stone')
parts['TW_Temple'] = k.done('TW_Temple')
k = Kit(next(seed))
for cx, cy, w, d in ((0, 40, 90, 14), (-38, 15, 14, 50), (38, 15, 14, 50)):
    zt = k.block(cx, cy, w, d, 0, 4, 3.4, lambda f, b: 'school_win' if b % 3 else 'school_wall', bay_w=4.0,
                 detail={'ac': 0.12, 'cage': 0, 'sign': 0, 'eave': False, 'rail': 'school_wall'})
    k.box(cx, cy, zt, w, d, 0.5, 'metal_green', 'metal_red')
k.quad((-60, -95, 0.15), (60, -95, 0.15), (60, -5, 0.15), (-60, -5, 0.15), 'track')
k.quad((-48, -85, 0.2), (48, -85, 0.2), (48, -15, 0.2), (-48, -15, 0.2), 'field')
parts['TW_School'] = k.done('TW_School')

def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
def dims(o):
    vs = [v.co for v in o.data.vertices]
    return [round(max(v[i] for v in vs) - min(v[i] for v in vs), 1) for i in range(3)]
rep = {'tris': {k2: tris(o) for k2, o in parts.items()}, 'dims': {k2: dims(o) for k2, o in parts.items()}}
x = 0
for o in parts.values(): o.location = (x, 0, 0); x += 60 if len(o.data.vertices) and max(v.co.y for v in o.data.vertices) < 60 else 160
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
for o in parts.values(): o.location = (0, 0, 0)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='AUTO', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
json.dump(rep, open(REP, 'w'), ensure_ascii=False, indent=1)
print('REPORT', json.dumps(rep['tris']), rep['glb_bytes'])
