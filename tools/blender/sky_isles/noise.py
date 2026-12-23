"""浮光群島建模用的向量化雜訊函式（numpy；固定種子，可重現）。"""
import numba
import numpy as np

F = np.float32
_G = np.array([[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
               [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1], [1, 1, 0], [-1, 1, 0], [0, -1, 1], [0, -1, -1]], F)


def _perm(seed):
    p = np.random.default_rng(seed).permutation(256).astype(np.int32)
    return np.concatenate([p, p, p])


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


@numba.njit(parallel=True, fastmath=True, cache=True)
def _perlin_flat(x, y, z, p, g, m, out):
    for n in numba.prange(x.size):
        xi, yi, zi = int(np.floor(x[n])), int(np.floor(y[n])), int(np.floor(z[n]))
        xf, yf, zf = x[n] - xi, y[n] - yi, z[n] - zi
        u = xf * xf * xf * (xf * (xf * 6 - 15) + 10)
        v = yf * yf * yf * (yf * (yf * 6 - 15) + 10)
        w = zf * zf * zf * (zf * (zf * 6 - 15) + 10)
        r = 0.0
        for i in range(2):
            a = p[((xi + i) % m) & 255]
            wu = u if i else 1 - u
            for j in range(2):
                b = p[a + (((yi + j) % m) & 255)]
                wv = v if j else 1 - v
                for k in range(2):
                    h = p[b + ((zi + k) & 255)] & 15
                    ww = w if k else 1 - w
                    r += wu * wv * ww * (g[h, 0] * (xf - i) + g[h, 1] * (yf - j) + g[h, 2] * (zf - k))
        out[n] = r


def perlin(x, y, z, seed=0, period=None):
    """三維 Perlin 雜訊，約 −1～1；period 指定時在 x、y 方向無縫（貼圖用）"""
    x, y, z = np.broadcast_arrays(np.asarray(x, F), np.asarray(y, F), np.asarray(z, F))
    out = np.empty(x.size, F)
    _perlin_flat(np.ascontiguousarray(x).ravel(), np.ascontiguousarray(y).ravel(), np.ascontiguousarray(z).ravel(),
                 _perm(seed), _G, 256 if period is None else period, out)
    return out.reshape(x.shape)


def fbm(x, y, z, seed=0, octaves=4, gain=0.5, lac=2.0):
    s, a, n, f = 0, 1.0, 0.0, 1.0
    for o in range(octaves):
        s = s + a * perlin(np.asarray(x) * f, np.asarray(y) * f, np.asarray(z) * f, seed + o * 17)
        n += a
        a *= gain
        f *= lac
    return s / n


def ridged(x, y, z, seed=0, octaves=4, gain=0.5, lac=2.0):
    """0～1，脊線處為 1"""
    s, a, n, f = 0, 1.0, 0.0, 1.0
    for o in range(octaves):
        r = 1 - np.abs(perlin(np.asarray(x) * f, np.asarray(y) * f, np.asarray(z) * f, seed + o * 17)) * 1.6
        s = s + a * np.clip(r, 0, 1) ** 2
        n += a
        a *= gain
        f *= lac
    return s / n


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)
