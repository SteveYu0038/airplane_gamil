# 枝葉貼圖集（第五輪第四批；第六輪補修五加第三列）：以程序化葉片畫出近景樹木用的枝葉卡片與樹皮
# 用法：python3 bake_foliage_atlas.py <輸出資料夾>（需要 numpy、Pillow）
# 輸出：foliage_v02.webp（2048×1536，RGB＝相對明暗與色相、A＝葉片輪廓）、foliage_n_v02.webp（1024×768，RG＝法線、B＝透光厚度）
# 版面（4 欄 × 3 列，每格 512²，與 src/scene/vegetation/treeModels.ts 的 TILE 一致）：
#   0 闊葉枝叢（大葉） 1 闊葉枝叢（小葉） 2 針葉枝條（底部＝近樹幹） 3 松針束
#   4 羽狀葉（底部＝葉柄） 5 竹葉枝 6 灌木、草叢（底部＝地面） 7 樹皮（左右可接）
#   8 木麻黃枝（底部＝近樹幹，細長小枝下垂） 9 相思樹枝叢（鐮刀狀假葉） 10 林投葉叢（底部＝莖頂） 11 椰子葉（底部＝葉柄）
# 顏色：每格正規化到線性平均 MEAN，著色器除以 MEAN 後乘上樹種與衛星色調。葉形為概括外形，不是特定樹種的掃描
import os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
T, SS = 512, 2; S = T * SS
MEAN = 0.30


class Tile:
    def __init__(self, seed):
        self.rng = np.random.default_rng(seed)
        self.c = Image.new('RGB', (S, S)); self.a = Image.new('L', (S, S)); self.n = Image.new('RGB', (S, S), (128, 128, 128))
        self.dc, self.da, self.dn = map(ImageDraw.Draw, (self.c, self.a, self.n))

    def poly(self, pts, col, nor, thick=0.5):
        """pts：格內座標 0..1，y 向上"""
        p = [(x * S, (1 - y) * S) for x, y in pts]
        self.dc.polygon(p, fill=tuple(int(np.clip(v, 0, 1) * 255) for v in col))
        self.da.polygon(p, fill=255)
        self.dn.polygon(p, fill=(int(np.clip(nor[0] * .5 + .5, 0, 1) * 255), int(np.clip(nor[1] * .5 + .5, 0, 1) * 255), int(thick * 255)))

    def leaf(self, x, y, ang, L, W, col, tilt, taper=1.0, thick=0.35):
        """一片葉：中肋兩側各一半，兩半的法線與明暗略有不同"""
        d = np.array([np.cos(ang), np.sin(ang)]); q = np.array([-d[1], d[0]])
        t = np.linspace(0, 1, 7); w = np.sin(np.pi * t ** (0.75 * taper)) * W / 2
        mid = [np.array([x, y]) + d * L * k for k in t]
        for s in (1, -1):
            edge = [m + q * s * v for m, v in zip(mid, w)]
            n = np.array([tilt[0], tilt[1]]) + q * s * 0.28
            self.poly([tuple(m) for m in mid] + [tuple(e) for e in edge[::-1]], np.array(col) * (1.07 if s > 0 else 0.93), n, thick)

    def stem(self, pts, w0, w1, col=(0.36, 0.30, 0.22)):
        pts = [np.array(p) for p in pts]
        for i in range(len(pts) - 1):
            d = pts[i + 1] - pts[i]; q = np.array([-d[1], d[0]]) / (np.hypot(*d) + 1e-9)
            a, b = (w0 + (w1 - w0) * k / (len(pts) - 1) for k in (i, i + 1))
            self.poly([tuple(pts[i] - q * a / 2), tuple(pts[i] + q * a / 2), tuple(pts[i + 1] + q * b / 2), tuple(pts[i + 1] - q * b / 2)], col, (0, 0), 1.0)

    def hue(self, dark=1.0):
        """葉色：偏黃到偏青的小幅變化（sRGB）"""
        r = self.rng; k = r.normal(0, 1); v = dark * (1 + r.normal(0, 0.09))
        return np.array([0.47 + 0.040 * k, 0.60 + 0.015 * k, 0.33 - 0.018 * k]) * v


def broad(seed, count, L, W, reach):
    t = Tile(seed); r = t.rng
    # 幾個小枝叢，叢內葉片由枝端向外張開；由後往前畫，後方較暗
    clumps = [(0.5, 0.5, 0.20)] + [(0.5 + reach * np.cos(a) * k, 0.5 + reach * np.sin(a) * k, r.uniform(.12, .17)) for a, k in zip(np.arange(9) * 2.4 + r.uniform(0, 6), r.uniform(.55, 1, 9))]
    for cx, cy, _ in clumps[1:]: t.stem([(0.5, 0.5), ((0.5 + cx) / 2 + r.normal(0, .02), (0.5 + cy) / 2 + r.normal(0, .02)), (cx, cy)], 0.012, 0.005)
    leaves = []
    for i in range(count):
        cx, cy, cr = clumps[r.integers(len(clumps))]; a = r.uniform(0, 2 * np.pi); d = np.sqrt(r.uniform(0, 1)) * cr
        z = r.uniform(0, 1); leaves.append((z, cx + np.cos(a) * d, cy + np.sin(a) * d, a + r.normal(0, .7)))
    for z, x, y, a in sorted(leaves):
        l = L * r.uniform(.75, 1.25); x -= np.cos(a) * l * .3; y -= np.sin(a) * l * .3
        ex, ey = x + np.cos(a) * l, y + np.sin(a) * l
        if not (.015 < ex < .985 and .015 < ey < .985 and .015 < x < .985 and .015 < y < .985): continue
        out = np.array([x - .5, y - .5]) * 1.1
        t.leaf(x, y, a, l, W * l, t.hue(0.50 + 0.62 * z), out + r.normal(0, .32, 2), thick=0.25 + 0.3 * (1 - z))
    return t


def conifer(seed):
    t = Tile(seed); r = t.rng
    def twig(p0, ang, L, w):
        n = max(3, int(L / .035)); p = np.array(p0, float); pts = [p.copy()]; a = ang
        for _ in range(n): p = p + np.array([np.cos(a), np.sin(a)]) * L / n; a += r.normal(0, .05); pts.append(p.copy())
        t.stem(pts, w, w * .4, (0.33, 0.27, 0.20))
        m = int(L / .0042)
        for i in range(m):
            k = i / m; q = pts[min(n - 1, int(k * n))] * (1 - (k * n) % 1) + pts[min(n, int(k * n) + 1)] * ((k * n) % 1)
            for s in (1, -1):
                l = r.uniform(.016, .025) * (1 - .45 * k); aa = a + s * r.uniform(.55, 1.05)
                t.leaf(q[0], q[1], aa, l, .0062, t.hue(r.uniform(.62, 1.08)) * (.86, 1.0, 1.12), (np.cos(aa) * .4, np.sin(aa) * .4 + .1), thick=.5)
        return pts
    main = [(0.5 + .015 * np.sin(k * 3), .01 + .95 * k) for k in np.linspace(0, 1, 9)]
    side = []
    for i in range(18):
        k = .05 + .90 * i / 17; s = 1 if i % 2 else -1; L = .47 * (1 - k) ** .75 * (.35 + .65 * min(1, k * 3.2)) + .05
        side.append((r.uniform(), .5 + .015 * np.sin(k * 3), .01 + .95 * k, np.pi / 2 - s * r.uniform(.80, 1.05), L))
    for _, x, y, a, L in sorted(side):
        pts = twig((x, y), a, L, .006)
        for j in range(1, int(L / .07)):
            q = pts[min(len(pts) - 1, int(j * .07 / L * len(pts)))]
            for s in (1, -1): twig(q, a + s * .70, min(.085, (L - j * .07) * .40 + .015), .004)
    twig((.5, .02), np.pi / 2, .95, .012)
    t.stem(main, .014, .004, (0.33, 0.27, 0.20))
    return t


def pine(seed):
    t = Tile(seed); r = t.rng
    c = [(0.5, 0.5)] + [(0.5 + .31 * np.cos(a) * k, .5 + .31 * np.sin(a) * k) for a, k in zip(np.arange(13) * 2.4, r.uniform(.55, 1, 13))]
    for x, y in c[1:]: t.stem([(0.5, 0.5), (x, y)], .014, .006)
    for i, (x, y) in enumerate(c[::-1]):
        v = .62 + .45 * i / len(c)
        for _ in range(130):
            a = r.uniform(0, 2 * np.pi); l = r.uniform(.10, .165)
            if .01 < x + np.cos(a) * l < .99 and .01 < y + np.sin(a) * l < .99:
                t.leaf(x, y, a, l, .0068, t.hue(v * r.uniform(.8, 1.15)) * (.88, 1.0, 1.05), (np.cos(a) * .55, np.sin(a) * .55), thick=.5)
    return t


def frond(seed):
    t = Tile(seed); r = t.rng
    for i in range(62):
        k = i / 61
        for s in (1, -1):
            L = .47 * np.sin(np.pi * (.10 + .86 * k)) ** .55 * (1 - .28 * k); a = np.pi / 2 - s * (1.22 - .72 * k + r.normal(0, .05)); y = .03 + .90 * k
            L = min(L, (.985 - y) / max(np.sin(a), .05), .485 / max(abs(np.cos(a)), .05))
            t.leaf(.5, y, a, L, .024, t.hue(r.uniform(.72, 1.1)), (np.cos(a) * .35, .1), taper=.75, thick=.3)
    t.stem([(.5, .0), (.5, .5), (.5, .97)], .02, .005, (.52, .55, .30))
    return t


def bamboo(seed):
    t = Tile(seed); r = t.rng; it = []
    for j in range(17):
        a = r.uniform(0, 2 * np.pi); d = r.uniform(.05, .34); x, y = .5 + np.cos(a) * d, .56 + np.sin(a) * d * .95; t.stem([(.5, .6), (x, y)], .008, .004, (.5, .5, .28))
        for _ in range(30): it.append((r.uniform(), x + r.normal(0, .045), y + r.normal(0, .045)))
    for z, x, y in sorted(it):
        a = -np.pi / 2 + r.normal(0, .75); l = r.uniform(.075, .125)
        if .02 < x < .98 and .02 < x + np.cos(a) * l < .98 and .02 < y + np.sin(a) * l < .98 and y < .98:
            t.leaf(x, y, a, l, .0165, t.hue(.52 + .6 * z) * (1.04, 1, .9), (np.cos(a) * .4 + r.normal(0, .2), r.normal(0, .25)), taper=.7, thick=.25)
    return t


def shrub(seed):
    t = Tile(seed); r = t.rng; it = []
    for _ in range(260): it.append((r.uniform(), 'g', r.uniform(.06, .94)))
    for _ in range(520): it.append((r.uniform(), 'l', r.uniform(.10, .90)))
    for z, kind, x in sorted(it):
        top = .80 * (1 - (2 * abs(x - .5)) ** 2.6)
        if kind == 'g':
            h = r.uniform(.25, .75) * top + .08; lean = r.normal(0, .16); w = .011; c = t.hue(.55 + .55 * z) * (1.1, 1, .8)
            t.poly([(x - w / 2, 0), (x + w / 2, 0), (x + lean * h * .6 + w * .3, h * .62), (np.clip(x + lean * h * 1.3, .01, .99), h)], c, (lean, .2), .3)
        else:
            y = r.uniform(.05, 1) * top; a = r.uniform(0, 2 * np.pi); l = r.uniform(.045, .075)
            if .02 < x + np.cos(a) * l < .98 and .01 < y + np.sin(a) * l < .98: t.leaf(x, y, a, l, .55 * l, t.hue(.48 + .5 * z + .12 * y), (x - .5 + r.normal(0, .3), .2 + r.normal(0, .3)))
    return t


def strand(t, x, y, a, L, w, col, bend, thick, n=5, tip=.25):
    """一條細長、向下彎的小枝或帶狀葉：a 為起始方向，bend 為末端轉向正下方的比例（0～1）"""
    pts = [np.array([x, y])]; d = np.array([np.cos(a), np.sin(a)])
    for i in range(n):
        v = d * (1 - bend * (i + 1) / n) + np.array([0, -1.]) * bend * (i + 1) / n
        pts.append(pts[-1] + v / (np.hypot(*v) + 1e-6) * L / n)
    if any(not (.008 < p[0] < .992 and .008 < p[1] < .992) for p in pts): return False
    for s in (1, -1):
        edge = []
        for i, p in enumerate(pts):
            e = pts[min(n, i + 1)] - pts[max(0, i - 1)]; q = np.array([-e[1], e[0]]) / (np.hypot(*e) + 1e-9)
            k = i / n; edge.append(p + q * s * w / 2 * (1 - (1 - tip) * k ** 1.5))
        nx = (-d[1] * s * .5, d[0] * s * .5 + .1)
        t.poly([tuple(p) for p in pts] + [tuple(e) for e in edge[::-1]], np.array(col) * (1.06 if s > 0 else .94), nx, thick)
    return True


def casuarina(seed):
    """木麻黃：主枝斜上，兩側細枝各成一束羽狀的綠色小枝，向外張開後下垂；束與束之間留空，縮小後仍看得出疏鬆的輪廓"""
    t = Tile(seed); r = t.rng; it = []
    main = [np.array([.5 + .035 * np.sin(k * 4.2), .01 + .80 * k]) for k in np.linspace(0, 1, 12)]
    t.stem(main, .011, .003, (.40, .34, .27))
    def plume(pts, a, spread, n, lo, hi):
        t.stem(pts, .005, .002, (.40, .35, .27)); m = len(pts) - 1
        for j in range(1, m + 1):
            for _ in range(n): it.append((r.uniform(), *(pts[j] + r.normal(0, .006, 2)), a + r.normal(0, spread), r.uniform(lo, hi)))
    for i in range(11):
        k = .06 + .88 * i / 10; s = 1 if i % 2 else -1; o = main[min(11, int(k * 11))]
        L = (.13 + .25 * np.sin(np.pi * min(1, .22 + .70 * k)) ** .9) * r.uniform(.75, 1.2); a = np.pi / 2 - s * r.uniform(.70, 1.10)
        pts = [o]
        for j in range(7): a += s * .02 + r.normal(0, .05); pts.append(pts[-1] + np.array([np.cos(a), np.sin(a)]) * L / 7)
        plume(pts[1:], a, .42, 11, .07, .16)
    plume(main[7:], np.pi / 2, .40, 12, .08, .16)
    for z, x, y, a, L in sorted(it):
        strand(t, x, y, a, L, .0066, t.hue(.52 + .58 * z) * (1.05, .97, 1.36), r.uniform(.35, .85), .45, n=6)
    return t


def acacia(seed):
    """相思樹：鐮刀狀細長假葉成叢，略下垂；葉叢較闊葉樹細密"""
    t = Tile(seed); r = t.rng; it = []
    cl = [(.5, .5, .17)] + [(.5 + .33 * np.cos(a) * k, .5 + .30 * np.sin(a) * k, r.uniform(.10, .15)) for a, k in zip(np.arange(11) * 2.4 + 1.1, r.uniform(.5, 1, 11))]
    for cx, cy, _ in cl[1:]: t.stem([(.5, .5), ((.5 + cx) / 2 + r.normal(0, .02), (.5 + cy) / 2 + r.normal(0, .02)), (cx, cy)], .011, .004)
    for _ in range(1000):
        cx, cy, cr = cl[r.integers(len(cl))]; a = r.uniform(0, 2 * np.pi); d = np.sqrt(r.uniform(0, 1)) * cr
        it.append((r.uniform(), cx + np.cos(a) * d, cy + np.sin(a) * d, a + r.normal(0, .8)))
    for z, x, y, a in sorted(it):
        strand(t, x, y, a, r.uniform(.055, .085), .0125, t.hue(.50 + .60 * z) * (1.02, 1, .92), r.uniform(.25, .7), .35, n=4, tip=.1)
    return t


def pandanus(seed):
    """林投：莖頂叢生的長帶狀葉，向四周張開、葉尖下折；莖頂下方留有枯葉"""
    t = Tile(seed); r = t.rng
    for _ in range(16): strand(t, .5 + r.normal(0, .02), .28, -np.pi / 2 + r.normal(0, .75), r.uniform(.10, .24), .020, np.array((.50, .43, .30)) * r.uniform(.6, .95), .6, .9, n=4)
    for i in range(92):
        z = i / 91; a = np.pi / 2 + r.uniform(-1.8, 1.8) * (1 - .5 * z); L = r.uniform(.46, .66) * (1 - .10 * abs(a - np.pi / 2))
        strand(t, .5 + r.normal(0, .022), .28 + r.normal(0, .015), a, L, .030, t.hue(.50 + .62 * z) * (.95, 1, .95), r.uniform(.45, .85), .55, n=10, tip=.05)
    return t


def coconut(seed):
    """椰子葉：羽片較長且間隔較疏，末端下垂"""
    t = Tile(seed); r = t.rng
    for i in range(50):
        k = i / 49
        for s in (1, -1):
            y = .06 + .87 * k; L = .47 * np.sin(np.pi * (.16 + .80 * k)) ** .6; a = np.pi / 2 - s * (1.30 - .85 * k + r.normal(0, .06))
            L = min(L, (.985 - y) / max(np.sin(a), .05)) * r.uniform(.88, 1.0)
            t.leaf(.5, y, a, L, .019, t.hue(r.uniform(.66, 1.12)) * (1.05, 1, .85), (np.cos(a) * .35, .1), taper=.8, thick=.3)
    t.stem([(.5, .0), (.5, .5), (.5, .97)], .026, .005, (.56, .55, .30))
    return t


def bark(seed):
    r = np.random.default_rng(seed); h = np.zeros((T, T)); y, x = np.mgrid[0:T, 0:T] / T
    for f, fy, amp in ((13, .8, .5), (27, 1.6, .32), (59, 4, .18), (120, 26, .06)):
        g = r.random((int(fy * 4) + 3, f)); yy = y * fy * 4; i = yy.astype(int); u = yy - i; u = u * u * (3 - 2 * u); xx = x * f + .25 * np.sin(y * 9 + f); j = np.floor(xx).astype(int); v = xx - j; v = v * v * (3 - 2 * v)
        s = lambda a, b: g[a, b % f]
        h += amp * ((s(i, j) * (1 - v) + s(i, j + 1) * v) * (1 - u) + (s(i + 1, j) * (1 - v) + s(i + 1, j + 1) * v) * u)
    h = np.abs(h - h.mean()) ** .6; h /= h.max(); c = np.stack([.30 + .38 * h, .27 + .34 * h, .23 + .30 * h], -1)
    gx = np.roll(h, -1, 1) - np.roll(h, 1, 1); gy = np.roll(h, -1, 0) - np.roll(h, 1, 0)
    n = np.stack([.5 - gx * 2.2, .5 + gy * 2.2, np.full_like(h, 1.)], -1)
    return c, np.ones((T, T)), n


def finish(t):
    """縮小、把葉色往透明處擴張（避免 mipmap 邊緣發黑）、正規化平均亮度"""
    if isinstance(t, tuple): c, a, n = t
    else:
        A = np.asarray(t.a, np.float32) / 255; C = np.asarray(t.c, np.float32) / 255; N = np.asarray(t.n, np.float32) / 255
        d = lambda v: v.reshape(T, SS, T, SS, -1).mean((1, 3))
        a = d(A)[..., 0]; w = np.maximum(a, 1e-4)[..., None]; c = d(C * A[..., None]) / w; n = d(N * A[..., None]) / w
        bg_c = (c * a[..., None]).sum((0, 1)) / a.sum(); bg_n = np.array([.5, .5, .35])
        for arr, bg in ((c, bg_c), (n, bg_n)):
            num = arr * a[..., None]; den = a.copy(); fill = np.broadcast_to(bg, arr.shape).copy(); have = np.zeros((T, T))
            for rad in (2, 6, 16):
                im = [np.asarray(Image.fromarray((ch * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(rad)), np.float32) / 255 for ch in np.moveaxis(num, -1, 0)]
                dd = np.asarray(Image.fromarray((den * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(rad)), np.float32) / 255
                ok = (dd > .03) & (have == 0); have[ok] = 1
                for k in range(3): fill[..., k][ok] = (im[k] / np.maximum(dd, 1e-3))[ok]
            m = a > .25; arr[~m] = fill[~m]
    lin = np.clip(c, 0, 1) ** 2.2; k = MEAN / ((lin @ [.2126, .7152, .0722]) * a).sum() * a.sum()
    return np.clip(lin * k, 0, 1) ** (1 / 2.2), a, n


tiles = [broad(3, 620, .074, .50, .33), broad(8, 1150, .047, .46, .34), conifer(5), pine(9), frond(12), bamboo(15), shrub(18), bark(21),
         casuarina(24), acacia(27), pandanus(30), coconut(33)]
ROWS = len(tiles) // 4
col = np.zeros((ROWS * T, 4 * T, 4), np.float32); nor = np.zeros((ROWS * T, 4 * T, 3), np.float32)
for i, t in enumerate(tiles):
    c, a, n = finish(t); y, x = (i // 4) * T, (i % 4) * T
    col[y:y + T, x:x + T, :3] = c; col[y:y + T, x:x + T, 3] = a; nor[y:y + T, x:x + T] = n
    print(i, '覆蓋率', round(float((a > .5).mean()), 3))
Image.fromarray((col * 255 + .5).astype(np.uint8), 'RGBA').save(f'{OUT}/foliage_v02.webp', quality=86, alpha_quality=90, method=6, exact=True)
Image.fromarray((nor * 255 + .5).astype(np.uint8)).resize((2 * T, ROWS * T // 2), Image.LANCZOS).save(f'{OUT}/foliage_n_v02.webp', quality=88, method=6)
