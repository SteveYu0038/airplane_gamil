# 積雲雲體貼圖烘焙（第五輪第三批）：以程序化 3D 密度場產生積雲，沿視線積分出六方向受光的雲體貼圖集
# 用法：python3 bake_cloud_heaps.py <輸出資料夾> [單格像素＝384] [只做第幾朵，逗號分隔]（需要 numpy、scipy、Pillow）
#       之後以 basisu 壓成 KTX2（指令見 docs/clouds-r5.md）
# 輸出：
#   T_CLOUD_Heaps_LightA.png  RGB＝光從右、上、前（相機側）來時的亮度；A＝不透明度
#   T_CLOUD_Heaps_LightB.png  RGB＝光從左、下、後（雲的背面）來時的亮度；A＝不透明度
# 版面：欄＝雲體（HEAPS 的順序）、列＝視角（VIEWS 的順序，由上到下）；src/scene/clouds/cloudAtlas.ts 需與此一致
# 作法：
#   1. 大小圓球堆出雲塔，取聯集的有號距離場；表面以四個尺度的細胞雜訊往外鼓（花椰菜狀），再以分形雜訊侵蝕；雲底切平
#   2. 每個光線方向沿軸累加光學厚度，以多階衰減近似雲內的多重散射（每一階的消光較弱、範圍較模糊）
#   3. 由相機往內積分穿透率，得到不透明度與六個方向的亮度
# 形狀與光學參數為視覺調校值，不是實測雲
import os, sys
import numpy as np
from scipy import ndimage as ndi
from PIL import Image

OUT = sys.argv[1]; N = int(sys.argv[2]) if len(sys.argv) > 2 else 384
os.makedirs(OUT, exist_ok=True)
# 名稱、寬、高（占單格邊長的比例）、主球數、亂數種子
HEAPS = [
    ('humilis_a', 0.86, 0.34, 9, 11), ('humilis_b', 0.84, 0.42, 8, 23),
    ('mediocris_a', 0.84, 0.58, 9, 37), ('mediocris_b', 0.80, 0.66, 8, 41),
    ('congestus_a', 0.76, 0.78, 9, 59), ('congestus_b', 0.70, 0.82, 8, 67),
]
# 相機仰角（度）：正值＝由上往下看
VIEWS = [-40, 0, 40, 90]
BASE = 0.09  # 雲底在單格內的高度
PAD = 0.09  # 圓球外圍也要算距離的範圍（表面會再往外鼓）
EXT = 0.30 * 256 / N  # 每個體素的消光係數（以 256 格為基準）


def fbm(rng, first, octaves, gain=0.5):
    """三維分形雜訊（約 −1..1）；first＝最低頻的格數"""
    out = np.zeros((N, N, N), np.float32); amp, tot, c = 1.0, 0.0, first
    for _ in range(octaves):
        g = rng.random((c + 3,) * 3, dtype=np.float32) * 2 - 1
        co = [np.linspace(1, c + 1, N, dtype=np.float32)] * 3
        # 先逐軸內插（可分離，省時間）
        a = g
        for ax in range(3):
            i = np.floor(co[ax]).astype(int); f = co[ax] - i; f = f * f * (3 - 2 * f)
            sh = [1, 1, 1]; sh[ax] = N; f = f.reshape(sh)
            a = np.take(a, i, ax) * (1 - f) + np.take(a, i + 1, ax) * f
        out += a * amp; tot += amp; amp *= gain; c *= 2
    return out / tot


def worley(rng, cells, rep):
    """細胞雜訊的「鼓起」量（特徵點處為 1、交界處趨近 0）：一塊含 cells/rep 格的週期圖磚重複 rep 次"""
    n = N // rep; c = cells // rep; step = n / c; pad = int(step * 1.6); M = np.ones((n + 2 * pad,) * 3, bool)
    g = np.stack(np.meshgrid(*[np.arange(c)] * 3, indexing='ij'), -1).reshape(-1, 3); p = (g + rng.uniform(0.08, 0.92, g.shape)) * step
    for off in np.ndindex(3, 3, 3):
        q = np.round(p + (np.array(off) - 1) * n + pad).astype(int); q = q[((q >= 0) & (q < n + 2 * pad)).all(1)]; M[tuple(q.T)] = False
    d = ndi.distance_transform_edt(M).astype(np.float32)[pad:pad + n, pad:pad + n, pad:pad + n] / step
    return np.tile(np.clip(1 - d, 0, 1), (rep,) * 3)


def heap(w, h, count, seed):
    """密度場 [y, x, z]，y 向上、z 朝相機"""
    rng = np.random.default_rng(seed); sdf = np.full((N, N, N), 1e3, np.float32)

    def ball(c, r):
        lo = np.maximum(0, np.floor((c - r - PAD) * N)).astype(int); hi = np.minimum(N, np.ceil((c + r + PAD) * N)).astype(int)
        if (hi <= lo).any(): return
        ax = [((np.arange(lo[i], hi[i], dtype=np.float32) + 0.5) / N - c[i]) ** 2 for i in range(3)]
        d = np.sqrt(ax[0][:, None, None] + ax[1][None, :, None] + ax[2][None, None, :]) - r
        s = np.s_[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]; np.minimum(sdf[s], d, out=sdf[s])

    level = []
    for i in range(count):
        # 主球：中央較高、外側較低，占滿寬度
        u = (i + 0.5) / count * 2 - 1 if i < count - 3 else rng.uniform(-0.45, 0.45)
        env = max(0.0, 1 - abs(u) ** 1.7) * rng.uniform(0.75, 1.0)
        r = w * rng.uniform(0.13, 0.17) * (0.7 + 0.5 * env)
        top = BASE + h * max(0.32, env); y = max(BASE + r * 0.35, top - r)
        x = 0.5 + u * (w / 2 - r); z = 0.5 + rng.uniform(-1, 1) * (w * 0.32) * (1 - 0.6 * abs(u))
        level.append((np.array([y, x, z]), r))
        # 高的雲塔往下補球，避免懸空
        yy = y - r * 0.9
        while yy > BASE + r * 0.3:
            r2 = r * rng.uniform(1.0, 1.2); level.append((np.array([yy, x + rng.uniform(-0.3, 0.3) * r, z + rng.uniform(-0.3, 0.3) * r]), r2)); yy -= r2 * 0.9
    for c, r in level: ball(c, r)
    nxt = []
    for c, r in level:
        for _ in range(12):
            d = rng.normal(size=3); d[0] = d[0] * 0.9 + 0.35; d /= np.linalg.norm(d); q = c + d * r * 0.8
            if q[0] > BASE: nxt.append((q, r * rng.uniform(0.32, 0.55)))
    for q, r in nxt: ball(q, r)
    n0 = fbm(rng, 3, 3); n1 = fbm(rng, 7, 6, 0.6); y = ((np.arange(N, dtype=np.float32) + 0.5) / N)[:, None, None]
    rel = np.clip((y - BASE) / h, 0, 1)
    # 花椰菜狀表面：四個尺度的細胞雜訊往外鼓；強弱隨低頻雜訊變化，避免整朵均勻
    k = np.clip(0.75 + n0 * 1.1, 0.25, 1.3) * (0.55 + 0.45 * rel)
    for cells, rep, amp in ((10, 2, 0.050), (20, 4, 0.026), (40, 4, 0.013), (80, 8, 0.0065)): sdf -= worley(rng, cells, rep) * (k * amp)
    # 侵蝕：雲底與側下方較鬆散，雲頂保留清楚的團塊
    sdf += 0.030 + n1 * (0.050 - 0.032 * rel) + np.clip(n0, 0, 1) * 0.03 * (1 - rel)
    # 平坦雲底（帶些微起伏）
    sdf = np.maximum(sdf, (BASE + 0.015 + n0 * 0.03 + n1 * 0.035) - y)
    edge = 0.014 + 0.036 * (1 - rel) ** 2 + 0.030 * np.clip(n0 + 0.1, 0, 1)
    d = np.clip(-sdf / edge, 0, 1); d = d * d * (3 - 2 * d)
    return d * (0.75 + 0.25 * np.clip(n1 + 0.5, 0, 1))


# 多重散射近似：每一階（權重、消光倍率、模糊半徑／256 格）
ORDERS = [(1.0, 1.0, 0.0), (0.62, 0.36, 1.2), (0.40, 0.13, 3.5), (0.26, 0.045, 8.0), (0.17, 0.015, 16.0)]


def soften(d, sigma):
    """高斯模糊；半徑大時先縮小四倍再放大（結果相近，快很多）"""
    if sigma == 0: return d
    if sigma < 5: return ndi.gaussian_filter(d, sigma, truncate=2.5)
    m = N // 4; g = ndi.gaussian_filter(d.reshape(m, 4, m, 4, m, 4).mean((1, 3, 5)), sigma / 4, truncate=2.5)
    return ndi.zoom(g, 4, order=1, grid_mode=True, mode='nearest')


def lights(d):
    """六個方向的入射亮度 [右, 上, 前, 左, 下, 後]，未受遮蔽＝1"""
    res = [np.zeros_like(d) for _ in range(6)]; tot = sum(o[0] for o in ORDERS)
    for wgt, ext, blur in ORDERS:
        s = soften(d, blur * N / 256)
        for k, (ax, rev) in enumerate(((1, True), (0, True), (2, True), (1, False), (0, False), (2, False))):
            t = np.flip(np.cumsum(np.flip(s, ax), ax, dtype=np.float32), ax) if rev else np.cumsum(s, ax, dtype=np.float32)
            res[k] += np.exp((t - s * 0.5) * (-EXT * ext)) * (wgt / tot)
    return res


def view(d):
    """由 +z 往內看：回傳 [6 張亮度, 不透明度]（列 0＝上緣）"""
    tau = np.flip(np.cumsum(np.flip(d, 2), 2, dtype=np.float32), 2) * EXT
    w = np.exp(-(tau - d * EXT)) * (1 - np.exp(-d * EXT)); a = 1 - np.exp(-tau[:, :, 0]); s = w.sum(2)
    im = [np.flipud((w * L).sum(2) / np.maximum(s, 1e-4)) for L in lights(d)]
    return im, np.flipud(a)


def fill(ch, a):
    """透明處以鄰近亮度補滿，避免縮小與雙線性內插時出現黑邊"""
    m = a > 0.02; v, w = np.where(m, ch, 0), m.astype(np.float32)
    out = np.where(m, ch, 0); done = m.copy()
    for r in (2, 5, 12, 30, 80):
        bw = ndi.gaussian_filter(w, r); bv = ndi.gaussian_filter(v, r); ok = (~done) & (bw > 1e-3); out[ok] = (bv / np.maximum(bw, 1e-6))[ok]; done |= ok
    out[~done] = v.sum() / max(1.0, w.sum()); return out


def tile(i):
    name, w, h, c, seed = HEAPS[i]; vol = heap(w, h, c, seed); col = []
    for el in VIEWS:
        d = vol
        if el:
            # 繞 x 軸旋轉體積：相機抬高 el 度
            e = np.radians(el); m = np.array([[np.cos(e), 0, np.sin(e)], [0, 1, 0], [-np.sin(e), 0, np.cos(e)]]); o = np.array([N / 2 - 0.5] * 3)
            d = np.clip(ndi.affine_transform(vol, m, o - m @ o, order=1, mode='constant'), 0, 1)
        im, a = view(d)
        # 單格邊緣淡出，避免 mipmap 滲到隔壁格
        r = np.minimum(np.arange(N), N - 1 - np.arange(N)) / (N * 0.02); f = np.clip(r, 0, 1); a = a * f[:, None] * f[None, :]
        col.append(np.dstack([fill(x, a) for x in im] + [a]))
        print(name, el, 'alpha', round(float(a.mean()), 3), 'light', [round(float(x[a > 0.9].mean()), 2) for x in im], flush=True)
    np.save(f'{OUT}/_heap{i}.npy', np.vstack(col).astype(np.float32))


only = [int(x) for x in sys.argv[3].split(',')] if len(sys.argv) > 3 else range(len(HEAPS))
for i in only: tile(i)
if all(os.path.exists(f'{OUT}/_heap{i}.npy') for i in range(len(HEAPS))) and len(sys.argv) <= 3 or 'join' in sys.argv:
    A = np.hstack([np.load(f'{OUT}/_heap{i}.npy') for i in range(len(HEAPS))]); q = lambda x: (np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8)
    # 亮度以平方根存放，暗部保留較多階
    for nm, ch in (('A', (0, 1, 2)), ('B', (3, 4, 5))):
        Image.fromarray(np.dstack([q(np.sqrt(np.clip(A[..., c], 0, 1))) for c in ch] + [q(A[..., 6])]), 'RGBA').save(f'{OUT}/T_CLOUD_Heaps_Light{nm}.png')
    print('atlas', A.shape)
