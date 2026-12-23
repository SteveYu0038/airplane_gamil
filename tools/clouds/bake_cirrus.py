# 卷雲貼圖烘焙（第五輪第三批）：把細雜訊沿彎曲的高空風場拉成纖維（線積分卷積），再乘上雲塊分布
# 用法：python3 bake_cirrus.py <輸出 .png> [邊長＝1024]（需要 numpy、scipy、Pillow）
# 輸出為可平鋪的灰階圖：R＝纖維狀卷雲、G＝雲塊分布（低頻）、B＝高積雲小塊（魚鱗狀）
# 貼圖 +X 為風向。形狀為視覺調校，不是實測雲
import sys
import numpy as np
from scipy import ndimage as ndi
from PIL import Image

OUT = sys.argv[1]; N = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
rng = np.random.default_rng(505)


def noise(cx, cy, octaves=5, gain=0.5):
    """可平鋪的分形值雜訊（0..1）"""
    out = np.zeros((N, N), np.float32); amp = tot = 1.0; tot = 0.0
    for _ in range(octaves):
        g = rng.random((cy, cx)).astype(np.float32); y = np.arange(N) / N * cy; x = np.arange(N) / N * cx
        iy, ix = y.astype(int), x.astype(int); fy, fx = y - iy, x - ix; fy = (fy * fy * (3 - 2 * fy))[:, None]; fx = (fx * fx * (3 - 2 * fx))[None]
        a, b = g[iy][:, ix], g[iy][:, (ix + 1) % cx]; c, d = g[(iy + 1) % cy][:, ix], g[(iy + 1) % cy][:, (ix + 1) % cx]
        out += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy); tot += amp; amp *= gain; cx *= 2; cy *= 2
    out /= tot; lo, hi = np.percentile(out, [0.5, 99.5]); return np.clip((out - lo) / (hi - lo), 0, 1)


# 風場：主風向 +X，疊上低頻的旋轉擾動（流函數的旋度，纖維因此有鉤狀彎曲）
psi = noise(3, 4, 3) * N * 0.10
v = np.stack([1.0 + (np.roll(psi, -1, 0) - np.roll(psi, 1, 0)) * 0.5, -(np.roll(psi, -1, 1) - np.roll(psi, 1, 1)) * 0.5]); v /= np.hypot(*v)
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
src = 0.45 * noise(48, 80, 2) ** 2.2 + 0.55 * noise(150, 220, 2) ** 2; fib = np.zeros((N, N), np.float32); tot = 0.0
for sgn, steps in ((1, 90), (-1, 30)):
    px, py = xx.copy(), yy.copy()
    for k in range(steps):
        w = (1 - k / steps) ** 1.3; fib += w * ndi.map_coordinates(src, [py, px], order=1, mode='grid-wrap'); tot += w
        ux = ndi.map_coordinates(v[0], [py, px], order=1, mode='grid-wrap'); uy = ndi.map_coordinates(v[1], [py, px], order=1, mode='grid-wrap'); px += sgn * ux * 1.6; py += sgn * uy * 1.6
fib /= tot; lo, hi = np.percentile(fib, [2, 99.7]); fib = np.clip((fib - lo) / (hi - lo), 0, 1)
patch = noise(3, 5, 5, 0.55)
# 高積雲：細胞雜訊的小塊，沿風向略為壓扁
c = 64; g = np.stack(np.meshgrid(np.arange(c), np.arange(c), indexing='ij'), -1).reshape(-1, 2); p = (g + rng.uniform(0.15, 0.85, g.shape)) * N / c
pad = N // 8; M = np.ones((N + 2 * pad,) * 2, bool)
for oy in (-1, 0, 1):
    for ox in (-1, 0, 1):
        q = np.round(p + np.array([oy, ox]) * N + pad).astype(int); q = q[((q >= 0) & (q < N + 2 * pad)).all(1)]; M[tuple(q.T)] = False
cell = 1 - np.clip(ndi.distance_transform_edt(M)[pad:pad + N, pad:pad + N] / (N / c) / 0.72, 0, 1); cell = np.clip(cell * 1.35 - noise(40, 40, 4) * 0.5, 0, 1)
Image.fromarray((np.dstack([fib, patch, cell]) * 255 + 0.5).astype(np.uint8), 'RGB').save(OUT); print('ok', N)
