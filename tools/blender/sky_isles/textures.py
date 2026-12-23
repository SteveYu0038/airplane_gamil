"""浮光群島貼圖：可無縫拼接的岩石／草地細節圖，以及枝葉圖集。全部由程式產生，不含外部素材。"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

from tree import CELLS


def _pnoise(N, px, py, seed):
    """週期性梯度雜訊，px、py 為橫、縱向格數"""
    rng = np.random.default_rng(seed)
    a = rng.uniform(0, 2 * np.pi, (py, px))
    gx, gy = np.cos(a), np.sin(a)
    x = np.arange(N) * px / N
    y = np.arange(N) * py / N
    X, Y = np.meshgrid(x, y)
    i, j = X.astype(int), Y.astype(int)
    u, v = X - i, Y - j
    fu, fv = u * u * u * (u * (u * 6 - 15) + 10), v * v * v * (v * (v * 6 - 15) + 10)

    def g(di, dj):
        ii, jj = (i + di) % px, (j + dj) % py
        return gx[jj, ii] * (u - di) + gy[jj, ii] * (v - dj)
    a0 = g(0, 0) * (1 - fu) + g(1, 0) * fu
    a1 = g(0, 1) * (1 - fu) + g(1, 1) * fu
    return (a0 * (1 - fv) + a1 * fv) * 1.5


def _pfbm(N, px, py, seed, octaves, gain=0.5):
    out, amp = 0, 1.0
    for o in range(octaves):
        out = out + amp * _pnoise(N, px << o, py << o, seed + o)
        amp *= gain
    return out


def _voronoi(N, cells, seed, wx, wy):
    """週期性 Voronoi：回傳 F1、F2−F1 與胞元亂數"""
    rng = np.random.default_rng(seed)
    P = rng.uniform(0.1, 0.9, (cells, cells, 2))
    val = rng.uniform(0, 1, (cells, cells))
    x = (np.arange(N) + 0.5) * cells / N
    X, Y = np.meshgrid(x, x)
    X, Y = X + wx, Y + wy
    ci, cj = np.floor(X).astype(int), np.floor(Y).astype(int)
    f1, f2, vv = np.full((N, N), 9.0), np.full((N, N), 9.0), np.zeros((N, N))
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            ii, jj = ci + di, cj + dj
            q = P[jj % cells, ii % cells]
            d = np.hypot(ii + q[..., 0] - X, jj + q[..., 1] - Y)
            m = d < f1
            f2 = np.where(m, f1, np.minimum(f2, d))
            vv = np.where(m, val[jj % cells, ii % cells], vv)
            f1 = np.where(m, d, f1)
    return f1, f2 - f1, vv


def detail(N=1024):
    """RGBA：RG＝岩石切線空間法線、B＝岩石明暗（含裂縫）、A＝草叢高度"""
    wx, wy = _pfbm(N, 5, 5, 1, 4) * 0.5, _pfbm(N, 5, 5, 11, 4) * 0.5
    h = 0.55 * _pfbm(N, 4, 4, 21, 7, 0.52)
    # 直向裂隙較長，另有較短的橫向層理
    for cells, amp, s in ((5, 0.34, 3), (11, 0.20, 5), (23, 0.10, 7)):
        _, e, v = _voronoi(N, cells, s, wx * cells / 5, wy * cells / 5 * 0.6)
        h = h + amp * (np.clip(e * 3.2, 0, 1) ** 0.6 - 1) + amp * 0.7 * (v - 0.5)
    strata = _pfbm(N, 2, 14, 31, 4)
    h = h + 0.16 * np.tanh(strata * 4)
    h = h + 0.05 * _pfbm(N, 40, 40, 41, 3)
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * N / 2 * 0.030
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * N / 2 * 0.030
    n = np.stack([-gx, gy, np.ones_like(gx)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    cav = h - ndimage.gaussian_filter(h, 14, mode='wrap')
    alb = np.clip(0.55 + 0.9 * cav + 0.16 * h, 0, 1)
    g = 0.5 * _pfbm(N, 18, 18, 51, 5, 0.62) + 0.35 * _pfbm(N, 5, 5, 61, 4)
    blades = np.abs(_pfbm(N, 90, 46, 71, 2)) * 0.8
    gr = np.clip(0.42 + 0.55 * g + 0.3 * blades, 0, 1)
    img = np.stack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, alb, gr], -1)
    return Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')


def _leaf(d, x, y, a, L, W, col, shade, kind):
    """一片葉：左右兩半不同亮度＋葉脈"""
    ca, sa = np.cos(a), np.sin(a)
    t = np.linspace(0, 1, 9)
    if kind == 'petal':
        w = W * np.sin(np.pi * np.clip(t * 0.93 + 0.05, 0, 1)) ** 0.55 * (0.45 + 0.75 * t)
    elif kind == 'needle':
        w = W * (1 - t) ** 0.5 * np.minimum(1, t * 8)
    else:
        w = W * np.sin(np.pi * t ** 0.8) ** 0.9
    cx, cy = t * L, 0.10 * L * np.sin(t * 2.6)

    def pt(u, v):
        return [(x + p * ca - q * sa, y + p * sa + q * ca) for p, q in zip(u, v)]
    mid, up, lo = pt(cx, cy), pt(cx, cy + w), pt(cx, cy - w)
    c = np.array(col, float)
    f = lambda k: tuple(int(max(0, min(255, q))) for q in c * shade * k) + (255,)
    d.polygon(mid + up[::-1], fill=f(1.12))
    d.polygon(mid + lo[::-1], fill=f(0.86))
    d.line(mid, fill=f(1.35 if kind != 'petal' else 0.93), width=max(1, int(W * 0.09)))


def leaves(C=512, ss=2):
    """枝葉圖集 4×2 格；RGB 向外擴散填滿透明處，避免縮圖時出現暗邊"""
    S = C * ss
    atlas = Image.new('RGBA', (C * 4, C * 2))
    pal = dict(jade0=[(66, 170, 140), (96, 198, 150), (150, 214, 142), (44, 140, 130)], jade1=[(80, 186, 142), (128, 206, 134), (190, 222, 138), (52, 150, 128)],
               blossom0=[(250, 196, 218), (255, 224, 236), (240, 160, 198), (255, 238, 240)], blossom1=[(246, 180, 210), (255, 216, 230), (232, 146, 190), (252, 232, 214)],
               leaf0=[(98, 156, 62), (128, 178, 72), (72, 132, 58), (160, 190, 84)], leaf1=[(84, 146, 72), (112, 168, 78), (62, 120, 60), (142, 182, 88)],
               vine=[(80, 176, 128), (120, 200, 134), (58, 142, 112)], fern=[(56, 118, 74), (78, 142, 82), (44, 100, 68), (100, 162, 94)])
    for name, (cx, cy) in CELLS.items():
        im = Image.new('RGBA', (S, S))
        d = ImageDraw.Draw(im)
        rng = np.random.default_rng(sum(map(ord, name)))
        P = pal[name]
        c = S / 2
        if name == 'vine':
            for k in range(3):
                x0 = c + (k - 1) * S * 0.10
                L = S * (0.97, 0.78, 0.88)[k]
                ph = rng.uniform(0, 6)
                ys = np.linspace(0, L, 60)
                xs = x0 + np.sin(ys / S * 9 + ph) * S * 0.022
                d.line(list(zip(xs, ys)), fill=(74, 96, 62, 255), width=int(S * 0.007))
                for x, y in zip(xs, ys):
                    for s in (-1, 1):
                        _leaf(d, x, y, np.pi / 2 + s * rng.uniform(0.5, 1.2), S * rng.uniform(0.045, 0.075), S * 0.014, P[rng.integers(len(P))], rng.uniform(0.7, 1.1), 'leaf')
                for y in np.linspace(S * 0.15, L, 6):
                    r = S * 0.012
                    x = x0 + np.sin(y / S * 9 + ph) * S * 0.022
                    d.ellipse((x - r, y - r, x + r, y + r), fill=(214, 255, 214, 255))
        else:
            # 由外而內、由暗而亮分層鋪葉
            layers = dict(jade=5, blos=5, leaf=5, fern=5)[name[:4]]
            for ly in range(layers):
                sh = 0.52 + 0.56 * ly / (layers - 1)
                R = c * ((0.88 if name[0] == "b" else 0.80) - 0.11 * ly)
                cnt = (52, 48, 40, 30, 18)[ly]
                for i in range(cnt):
                    an = rng.uniform(0, 6.283)
                    lob = 0.80 + 0.20 * np.sin(an * 3 + len(name)) * np.cos(an * 2 + 1)
                    r = R * lob * rng.uniform(0, 1) ** 0.58
                    x, y = c + r * np.cos(an), c + r * np.sin(an)
                    col = P[rng.integers(len(P))]
                    v = sh * rng.uniform(0.86, 1.12)
                    if name.startswith('blossom'):
                        f0, sz = rng.uniform(0, 6), S * rng.uniform(0.040, 0.058)
                        for p in range(5):
                            _leaf(d, x, y, f0 + p * 1.2566, sz, sz * 0.46, col, v, 'petal')
                        q = sz * 0.20
                        d.ellipse((x - q, y - q, x + q, y + q), fill=(int(236 * min(1, v)), int(186 * min(1, v)), int(96 * min(1, v)), 255))
                    elif name == 'fern':
                        a0 = an + rng.normal(0, 0.4)
                        for p in range(7):
                            t = p / 6
                            px, py = x + np.cos(a0) * S * 0.11 * t, y + np.sin(a0) * S * 0.11 * t
                            for s in (-1, 1):
                                _leaf(d, px, py, a0 + s * 0.7, S * 0.052 * (1.1 - 0.7 * t), S * 0.0085, col, v, 'needle')
                    else:
                        big = name.startswith('jade')
                        _leaf(d, x, y, an + rng.normal(0, 0.65), S * rng.uniform(0.095, 0.15) * (1.12 if big else 0.92), S * (0.027 if big else 0.030), col, v, 'leaf')
        a = np.asarray(im.resize((C, C), Image.LANCZOS)).astype(np.float32) / 255
        w = a[..., 3:4]
        rgb, acc = a[..., :3] * w, w.copy()
        fill, wt = rgb.copy(), acc.copy()
        for s in (2, 6, 20, 80):
            b = np.stack([ndimage.gaussian_filter(rgb[..., i], s) for i in range(3)], -1)
            bw = ndimage.gaussian_filter(acc[..., 0], s)[..., None]
            k = np.clip(1 - wt * 4, 0, 1)
            fill, wt = fill + k * b, wt + k * bw
        rgb = np.where(w > 0.95, a[..., :3], fill / np.maximum(wt, 1e-4))
        out = np.concatenate([np.clip(rgb, 0, 1), w], -1)
        # 格子邊緣留 3 像素透明，避免相鄰格滲色
        out[:3, :, 3] = out[-3:, :, 3] = out[:, :3, 3] = out[:, -3:, 3] = 0
        atlas.paste(Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA'), (cx * C, cy * C))
    return atlas


if __name__ == '__main__':
    import sys
    detail().save(sys.argv[1] + '/sky_detail.png')
    leaves().save(sys.argv[1] + '/sky_leaves.png')
