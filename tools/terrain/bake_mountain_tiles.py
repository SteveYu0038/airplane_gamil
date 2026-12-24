# 山區地表圖磚烘焙（第七輪第二批）：林冠與岩壁兩張可無縫拼接的圖磚
# 用法：python3 bake_mountain_tiles.py <輸出資料夾> [邊長像素＝1024]（需要 numpy、scipy、Pillow）
#       之後以 basisu 壓成 KTX2（指令見 docs/mountain-r7.md）
# 輸出（兩張格式相同，線性資料，不是顏色貼圖）：
#   T_MTN_Canopy.png  林冠俯視，一張涵蓋 CANOPY_M 公尺見方
#   T_MTN_Rock.png    岩壁正視（上緣＝高處），一張涵蓋 ROCK_M 公尺見方
#   R、G＝切線空間法線的 x、y（0.5＝0；y 朝貼圖上方）
#   B＝相對明暗（含縫隙遮蔽），0.5＝平均亮度
#   A＝林冠：每棵樹的色相差異（0.5＝平均）；岩壁：表面高低（給與植被的交界使用）
# 作法：以程式產生高度場（樹冠取最高者的聯集；岩塊為各自傾斜的節理面），再由高度場算法線與遮蔽。
# 樹冠直徑、岩塊大小與明暗為視覺調校值（需驗證）；src/scene/terrainMountain.ts 的涵蓋公尺數需與此一致
import os, sys
import numpy as np
from scipy import ndimage as ndi
from PIL import Image

OUT = sys.argv[1]; N = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
os.makedirs(OUT, exist_ok=True)
CANOPY_M = 128.0
ROCK_M = 48.0


def pnoise(rng, cells, octaves=4, gain=0.5, cy=None):
    """週期性分形雜訊（平均 0、約 −1..1）；cells＝最低頻的橫向格數、cy＝縱向格數"""
    out = np.zeros((N, N)); amp, tot = 1.0, 0.0; cx, cy = cells, cy or cells
    for _ in range(octaves):
        if max(cx, cy) > N // 2: break
        g = rng.random((cy, cx)) * 2 - 1
        u = np.arange(N) / N * cx; v = np.arange(N) / N * cy
        i, j = np.floor(u).astype(int), np.floor(v).astype(int)
        fu, fv = u - i, v - j; fu = fu * fu * (3 - 2 * fu); fv = (fv * fv * (3 - 2 * fv))[:, None]
        a = g[np.ix_(j % cy, i % cx)] * (1 - fu) + g[np.ix_(j % cy, (i + 1) % cx)] * fu
        b = g[np.ix_((j + 1) % cy, i % cx)] * (1 - fu) + g[np.ix_((j + 1) % cy, (i + 1) % cx)] * fu
        out += (a * (1 - fv) + b * fv) * amp; tot += amp; amp *= gain; cx *= 2; cy *= 2
    return out / tot


def bilinear(img, x, y):
    """週期性取樣（x、y 為像素座標）"""
    return ndi.map_coordinates(img, [y % N, x % N], order=1, mode='grid-wrap')


def normals(h, px_m, strength=1.0):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * px_m) * strength
    dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) / (2 * px_m) * strength  # 朝貼圖上方為正
    inv = 1 / np.sqrt(dx * dx + dy * dy + 1)
    return -dx * inv, -dy * inv


def occlusion(h, px_m, radii):
    """縫隙遮蔽：比周圍平均低多少（多個半徑相乘），回傳 0～1"""
    o = np.ones_like(h)
    for r_m, depth in radii:
        s = r_m / px_m
        o *= np.clip(1 - np.maximum(0, ndi.gaussian_filter(h, s, mode='wrap') - h) / depth, 0.12, 1) ** 0.9
    return o


def pack(name, nx, ny, luma, a):
    luma = luma / luma.mean() * 0.5
    rgba = np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, luma, a], -1)
    Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA').save(os.path.join(OUT, name))
    print(name, '明暗 5／50／95 百分位', np.percentile(luma, [5, 50, 95]).round(3), '超出範圍', float((luma > 1).mean().round(4)))


def canopy():
    rng = np.random.default_rng(7); px = CANOPY_M / N
    h = np.full((N, N), -9.0); tone = np.ones((N, N)); hue = np.full((N, N), 0.5)
    # 由大到小散布樹冠；同尺寸之間保留間距，縫隙由較小的樹填滿
    pts = []
    for r0, r1, count, gap in ((4.6, 6.4, 90, 0.72), (3.4, 4.6, 420, 0.66), (2.3, 3.3, 1300, 0.60), (1.5, 2.1, 900, 0.62)):
        for _ in range(count):
            p = rng.random(2) * CANOPY_M; r = rng.uniform(r0, r1)
            if pts:
                q = np.array(pts); d = np.abs(q[:, :2] - p); d = np.minimum(d, CANOPY_M - d)
                if (np.hypot(d[:, 0], d[:, 1]) < (q[:, 2] + r) * gap).any(): continue
            pts.append((p[0], p[1], r))
    wx, wy = pnoise(rng, 64, 4) * 1.1, pnoise(rng, 64, 4) * 1.1

    def blob(x, y, z, r, t, u):
        """一團枝葉：扁球；取最高者"""
        k = int(np.ceil(r * 1.5 / px)); ix = np.arange(int(x / px) - k, int(x / px) + k + 1); iy = np.arange(int(y / px) - k, int(y / px) + k + 1)
        s = np.ix_(iy % N, ix % N)
        d2 = (((ix * px - x)[None, :] + wx[s]) ** 2 + ((iy * px - y)[:, None] + wy[s]) ** 2) / (r * r)
        e = z + np.sqrt(np.clip(1 - d2, 0, 1)) * r * 0.9; m = (d2 < 1) & (e > h[s])
        h[s] = np.where(m, e, h[s]); tone[s] = np.where(m, t, tone[s]); hue[s] = np.where(m, u, hue[s])

    for x, y, r in pts:
        # 樹高隨樹冠大小略增；每棵樹由十餘團枝葉堆成，外緣較低，輪廓不規則
        top = (r - 3) * 0.7 + rng.normal(0, 1.0); t = rng.normal(1, 0.085); u = np.clip(rng.normal(0.5, 0.15), 0, 1)
        lean = rng.normal(0, 0.12 * r, 2); n = int(9 + r * 2.6)
        for i in range(n):
            f = np.sqrt((i + 0.4) / n); a = i * 2.39996 + rng.normal(0, 0.35); rr = r * f * rng.uniform(0.78, 1.0)
            c = r * rng.uniform(0.26, 0.40) * (1.12 - 0.35 * f)
            blob(x + lean[0] * (1 - f) + np.cos(a) * rr * 0.84, y + lean[1] * (1 - f) + np.sin(a) * rr * 0.84,
                 top - r * 0.62 * f ** 2.0 - c * 0.5 + rng.normal(0, 0.16 * r * 0.5), c, t * rng.normal(1, 0.05), u)
    h = np.maximum(h, -4.5 + pnoise(rng, 40, 4) * 1.2)
    # 葉叢：小尺度起伏
    h += pnoise(rng, 150, 3, 0.65) * 0.75
    h = ndi.gaussian_filter(h, 0.6, mode='wrap')
    nx, ny = normals(h, px, 0.62)
    ao = occlusion(h, px, ((0.7, 1.6), (2.4, 5.0)))
    # 樹冠頂端的嫩葉較亮，內側枝葉較暗
    luma = ao * tone * (0.78 + 0.44 * np.clip((h + 4) / 9, 0, 1)) * (1 + pnoise(rng, 256, 2) * 0.22)
    pack('T_MTN_Canopy.png', nx, ny, luma, hue + pnoise(rng, 6, 3) * 0.16)


def crags(rng, cx, cy, tilt, warp):
    """節理面：每格一個傾斜平面，鄰近平面取最高者，得到稜角分明的凸出岩塊；回傳高度（−1～1 上下）與岩塊亂數"""
    yy, xx = np.mgrid[0:N, 0:N].astype(float)
    u = (xx + warp[0]) / N * cx; v = (yy + warp[1]) / N * cy
    ci, cj = np.floor(v).astype(int), np.floor(u).astype(int)
    c = rng.random((cy, cx, 2)); g = rng.normal(0, 1, (cy, cx, 2)); rnd = rng.random((cy, cx))
    h = np.full((N, N), -9.0); rid = np.zeros((N, N))
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            ii, jj = (ci + a) % cy, (cj + b) % cx
            ey = v - (ci + a + c[ii, jj, 0]); ex = u - (cj + b + c[ii, jj, 1])
            # 離中心越遠下降越快（四面斜率不同），相鄰岩塊自然相交
            pl = (rnd[ii, jj] - 0.5) * 1.1 + (g[ii, jj, 0] * ey + g[ii, jj, 1] * ex) * tilt - 1.5 * np.maximum(np.maximum(np.abs(ex * 1.1), np.abs(ey)) - 0.34, 0) ** 1.25 * 1.6
            m = pl > h; h = np.where(m, pl, h); rid = np.where(m, rnd[ii, jj], rid)
    return h, rid


def rock():
    rng = np.random.default_rng(19); px = ROCK_M / N
    w = lambda c, a: (pnoise(rng, c, 6, 0.55) * a / px, pnoise(rng, c, 6, 0.55) * a / px)
    H = np.zeros((N, N)); tone = np.ones((N, N))
    # 大（約 10 × 14 m）、中（約 4 × 5 m）、小（約 1.6 × 1.6 m）三級岩塊；縱向節理較發達，岩塊略呈直長形
    for cx, cy, amp, tilt, wa, kt in ((5, 4, 4.2, 0.55, 2.6, 0.10), (12, 10, 1.9, 0.70, 1.1, 0.09), (30, 31, 0.72, 0.75, 0.42, 0.06), (72, 74, 0.24, 0.8, 0.2, 0.04)):
        h, r = crags(rng, cx, cy, tilt, w(max(4, cx), wa)); H += h * amp; tone *= 1 + (r - 0.5) * 2 * kt
    # 少數貫穿的縱向裂隙：雜訊等值線附近凹陷
    for c, cy, d, wd in ((4, 1, 1.0, 0.040), (8, 2, 0.5, 0.030)):
        q = np.abs(pnoise(rng, c, 5, 0.5, cy=cy)); H -= np.exp(-(q / wd) ** 2) * d * np.clip(pnoise(rng, 4, 2) * 3 + 0.6, 0, 1)
    # 近水平的層理：高度沿層面成小台階
    y = np.arange(N)[:, None] / N; s = (y + pnoise(rng, 3, 4) * 0.06) * 16
    f = s % 1; H += (np.where(f < 0.82, f / 0.82, (1 - f) / 0.18) - 0.5) * -0.42 * np.clip(pnoise(rng, 5, 4) * 2.4 + 0.25, 0, 1)
    H += pnoise(rng, 18, 7, 0.60) * 0.62
    H = ndi.gaussian_filter(H, 0.6, mode='wrap')
    nx, ny = normals(H, px, 0.62)
    ao = occlusion(H, px, ((0.2, 0.42), (0.8, 1.3), (2.6, 3.4)))
    # 雨水沿岩面流下的深色條痕（縱向拉長的雜訊）與大片風化色差
    streak = np.clip(pnoise(rng, 40, 5, 0.6, cy=3) * 1.5 + pnoise(rng, 5, 3) * 0.8, 0, 1)
    stain = np.clip(pnoise(rng, 6, 6, 0.62) * 1.7, -1, 1)
    luma = ao * tone * (1 - 0.34 * streak) * (1 + 0.17 * stain) * (1 + pnoise(rng, 200, 2) * 0.10)
    a = (H - H.min()) / (H.max() - H.min())
    pack('T_MTN_Rock.png', nx, ny, luma, a)


canopy()
rock()
