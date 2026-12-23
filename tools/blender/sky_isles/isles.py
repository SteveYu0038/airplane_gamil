"""浮空島：以三維密度場產生（島面起伏、湖盆、出水口、倒掛岩峰、直向溝槽、岩層），再取等值面並簡化。

座標：建模用 x＝東、y＝北、z＝上，原點在島心、z＝0 為島面海拔。輸出時再換成遊戲座標。
"""
import numpy as np
from scipy import ndimage
from skimage import measure
import fast_simplification

from noise import F, fbm, perlin, ridged, smin, smooth


def lake_of(spec):
    lk = spec.get('lake')
    if not lk:
        return None
    a = np.radians(lk['angle'])
    # 角度以方位表示（0＝北、順時針）
    d = np.array([np.sin(a), np.cos(a)])
    c = d * lk['q'] * spec['r']
    return dict(c=c, d=d, r=lk['r'], zw=-0.012 * spec['r'])


def maps(spec, xs):
    """二維圖：q（0 島心～1 島緣）、島面高度 top、島底深度 depth"""
    R, D, seed = spec['r'], spec['depth'], spec['seed']
    k = min(1.0, (R / 300) ** 0.5)
    X, Y = np.meshgrid(xs, xs, indexing='ij')
    # 外形：先扭曲座標再取半徑，形成海灣與岬角
    wx = X + R * (0.17 * fbm(X / (0.8 * R), Y / (0.8 * R), 1.3, seed + 1, 3) + 0.05 * fbm(X / (0.2 * R), Y / (0.2 * R), 5.3, seed + 2, 3))
    wy = Y + R * (0.17 * fbm(X / (0.8 * R), Y / (0.8 * R), 8.9, seed + 3, 3) + 0.05 * fbm(X / (0.2 * R), Y / (0.2 * R), 2.3, seed + 4, 3))
    rr = np.hypot(wx, wy) + 1e-3
    lob = 1 + 0.30 * fbm(wx / rr * 1.15 + 7, wy / rr * 1.15, 0.3, seed, 2)
    q = rr / (R * lob)

    # 島面：緩丘＋階狀台地＋岩峰
    hill = fbm(X / (0.55 * R), Y / (0.55 * R), 0, seed + 31, 4)
    inner = 1 - smooth(0.62, 0.98, q)
    top = R * (0.05 * (1 - np.clip(q, 0, 1.2) ** 2) + 0.10 * hill * (0.35 + 0.65 * inner) - (0.05 + 0.05 * hill) * smooth(0.80, 1.05, q))
    mesa = fbm(X / (0.36 * R), Y / (0.36 * R), 4, seed + 77, 3)
    step = 0.055 * R
    lift = np.clip(mesa * 3.2 - 0.35, 0, 1.6)
    top = top + step * (np.floor(lift * 2) + smooth(0.55, 1.0, lift * 2 - np.floor(lift * 2))) * 0.5 * smooth(1.0, 0.72, q)
    # 岩峰群：沿一段圓弧排列的尖峭石峰（張家界式石柱），稜線由脊狀雜訊決定
    rng = np.random.default_rng(seed + 900)
    a0 = np.radians(spec.get('peaks_deg', rng.uniform(0, 360)))
    for i in range(spec.get('peaks', 5 + int(R > 200) * 4 + int(R > 600) * 9)):
        an, rd = a0 + rng.normal(0, 0.62), rng.uniform(0.40, 0.84) * R
        cx, cy = rd * np.sin(an), rd * np.cos(an)
        cw = R * rng.uniform(0.055, 0.125) * (0.8 if R > 600 else 1)
        ch = R * rng.uniform(0.12, 0.42) * (1 - 0.45 * abs(an - a0) / 1.2)
        d = np.hypot(X - cx, Y - cy) / (cw * (1 + 0.7 * fbm((X - cx) / cw * 0.8, (Y - cy) / cw * 0.8, i * 0.71, seed + 90, 3)))
        prof = 0.55 * np.clip(1 - d ** 3.2, 0, 1) ** 0.6 + 0.3 * np.clip(1 - d, 0, 1) + 0.22 * np.clip(1 - d / 2.6, 0, 1) ** 2
        top = top + np.where(q < 0.95, np.maximum(0, ch * prof - 0.35 * np.maximum(0, top)), 0)
    for plate in spec.get('plates', []):
        d = np.hypot(X - plate['x'], Y - plate['y'])
        w = 1 - smooth(plate['r'], plate['r'] * 1.5, d)
        top = top * (1 - w) + plate['z'] * w
    lk = lake_of(spec)
    if lk:
        dx, dy = X - lk['c'][0], Y - lk['c'][1]
        d = np.hypot(dx, dy)
        wob = 1 + 0.22 * fbm(X / (0.8 * lk['r']), Y / (0.8 * lk['r']), 9, seed + 3, 3)
        shore = lk['zw'] - 7 * k + np.maximum(0, d - lk['r'] * wob * 0.86) * 0.42
        top = smin(top, shore, 6 * k)
        # 湖岸以外的低地抬高到水面以上，湖水才不會溢出
        top = np.where(d > lk['r'] * wob, np.maximum(top, lk['zw'] + 2.5 * k), top)
        for f in spec.get('falls', []):
            a = np.radians(f['angle'])
            fx, fy = np.sin(a), np.cos(a)
            along = dx * fx + dy * fy
            across = dx * fy - dy * fx - 0.25 * f['width'] * perlin(along / 90, 0.5, 0.5, seed + 9)
            ch = lk['zw'] - 4.5 * k + np.maximum(0, np.abs(across) - f['width'] * 0.5) * 0.9
            top = np.minimum(top, np.where(along > 0, ch, 1e3))

    # 島底：厚實的崖壁，下方是成群的倒掛石柱，中央最長、往外漸短
    bowl = 0.24 * D * np.clip(1 - q * q, 0, 1) ** 0.7
    depth = bowl
    rng = np.random.default_rng(seed)
    n = 13 + int(R > 200) * 10 + int(R > 600) * 20
    for i in range(n):
        an, rd = i * 2.39996 + rng.uniform(-0.6, 0.6), 0.84 * R * np.sqrt(i / n) * rng.uniform(0.82, 1.1)
        cx, cy = rd * np.cos(an), rd * np.sin(an)
        w = R * rng.uniform(0.12, 0.25) * (1.5 if i < 4 else 1) * (0.72 if R > 600 else 1)
        ln = D * (1.0 - 0.74 * (rd / (0.86 * R)) ** 0.8) * rng.uniform(0.45, 1.0) if i else D
        ang = fbm((X - cx) / w * 0.9, (Y - cy) / w * 0.9, i * 0.37, seed + 200, 2)
        d = np.hypot(X - cx, Y - cy) / (w * (1 + 0.6 * ang))
        prof = 0.70 * np.clip(1 - d ** 3.0, 0, 1) ** 0.65 + 0.30 * np.clip(1 - d, 0, 1) ** 1.2
        depth = np.maximum(depth, ln * prof)
    rim = R * (0.22 + 0.22 * fbm(X / (0.34 * R), Y / (0.34 * R), 6.1, seed + 13, 2)) if R > 200 else R * 0.26
    depth = depth + rim * np.clip((1.03 - q) * 14, 0, 1)
    return q, top, depth


def field(spec, xs, zs):
    R, seed, h = spec['r'], spec['seed'], float(xs[1] - xs[0])
    k = min(1.0, (R / 300) ** 0.5)  # 細部尺度隨島的大小
    q, top, depth = maps(spec, xs)
    gx, gy = np.gradient(ndimage.gaussian_filter(depth, 1.0), h)
    slope = np.sqrt(1 + np.minimum(gx * gx + gy * gy, 60.0))
    X, Y, Z = np.meshgrid(xs, xs, zs, indexing='ij')
    top3, q3 = top[:, :, None], q[:, :, None]
    tx, ty = np.gradient(ndimage.gaussian_filter(top, 0.8), h)
    ts = np.sqrt(1 + np.minimum(tx * tx + ty * ty, 30.0))
    f_top = (top3 - Z) / ts[:, :, None]
    # 除以坡度換算成近似距離，岩面細節在陡峭的石柱上才有同樣的深度
    f_bot = (Z + depth[:, :, None]) / slope[:, :, None]
    # 崖壁往下內收，並以大尺度三維雜訊推出扶壁與凹谷
    big = fbm(X / (0.30 * R), Y / (0.30 * R), Z / (0.55 * R), seed + 44, 2)
    down = np.maximum(0, top3 - Z)
    f_side = (1.0 - q3) * R * 0.9 - 0.30 * np.minimum(down, 0.5 * R) + 0.16 * R * big * smooth(0, 0.10 * R, down)
    f = smin(smin(f_bot, f_side, 0.03 * R), f_top, 2.0 * k)

    # 岩面細節作用於島面以下與島面的岩峰，其餘島面保持平緩可長草
    w = np.maximum(smooth(2 * k, 26 * k, f_top), 0.8 * smooth(1.35, 2.3, ts)[:, :, None])
    s = 40 * k
    warp = 14 * k * perlin(X / (95 * k), Y / (95 * k), Z / (95 * k), seed + 41)
    flute = ridged((X + warp) / s, (Y - warp) / s, Z / (s * 6.5), seed + 51, 3)
    f = f + w * (flute - 0.5) * 24 * k
    s2 = max(0.15 * R, 2.2 * s)
    f = f + w * (ridged((X + 2 * warp) / s2, (Y + warp) / s2, Z / (s2 * 5), seed + 52, 2) - 0.5) * 0.085 * R
    # 岩層：每層約 26 m，上緣外凸、下緣內收
    layer = (Z + 0.9 * warp + 10 * k * perlin(X / (160 * k), Y / (160 * k), 0.2, seed + 61)) / (26 * k)
    saw = layer - np.floor(layer)
    f = f + w * (np.where(saw < 0.75, saw / 0.75, (1 - saw) / 0.25) - 0.5) * 11.0 * k
    n1, n2 = max(16 * k, 3.4 * h), max(22 * k, 3.4 * h)
    f = f + w * fbm(X / n1, Y / n1, Z / n1, seed + 71, 1) * 6 * k
    f = f + (1 - w) * fbm(X / n2, Y / n2, Z / n2, seed + 73, 1) * 1.6 * k
    return f.astype(F)


def build(spec):
    """回傳 dict：lods＝[(頂點, 法線, 三角面)]，並附湖面、瀑布出口與高度場取樣函式"""
    R, D, h = spec['r'], spec['depth'], spec['cell']
    ext = R * 1.46
    zt, zb = 0.62 * R + 14, -(D * 1.03 + 0.34 * R)
    xs = np.arange(-ext, ext + h, h, F)
    zs = np.arange(zb, zt + h, h, F)
    f = field(spec, xs, zs)
    lab, cnt = ndimage.label(f > 0)
    if cnt > 1:
        sizes = ndimage.sum_labels(np.ones_like(lab), lab, np.arange(1, cnt + 1))
        keep = 1 + int(np.argmax(sizes))
        f = np.where((lab == keep) | (f <= 0), f, -0.3 * h)
    v, t, _, _ = measure.marching_cubes(f, 0.0)
    grad = np.stack(np.gradient(ndimage.gaussian_filter(f, 0.55)), -1)

    def normals(p):
        c = ((p - [xs[0], xs[0], zs[0]]) / h).T
        n = np.stack([ndimage.map_coordinates(grad[..., i], c, order=1, mode='nearest') for i in range(3)], -1)
        return (-n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)).astype(F)

    v = v * h + [xs[0], xs[0], zs[0]]
    # marching_cubes 的面朝向：統一為外法線
    n0 = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    if (n0 * normals(v[t[:, 0]])).sum() < 0:
        t = t[:, ::-1]
    v, t = np.ascontiguousarray(v, F), np.ascontiguousarray(t, np.int32)
    lods = []
    for ratio in (1.0, 0.36, 0.105):
        target = int(spec['tris'] * ratio)
        vv, tt = fast_simplification.simplify(v, t, target_count=target) if target < len(t) else (v, t)
        lods.append((vv.astype(F), normals(vv), tt.astype(np.uint32)))
    out = dict(spec=spec, lods=lods)

    # 島面高度場（種樹、放置建築用）
    solid = f > 0
    idx = solid.shape[2] - 1 - np.argmax(solid[:, :, ::-1], axis=2)
    has = solid.any(axis=2)
    i, j = np.indices(has.shape)
    up = np.minimum(idx + 1, solid.shape[2] - 1)
    f0, f1 = f[i, j, idx], f[i, j, up]
    hz = zs[0] + (idx + np.clip(f0 / np.maximum(f0 - f1, 1e-4), 0, 1)) * h
    hmap = np.where(has, hz, -1e4).astype(F)

    def height(x, y):
        c = np.array([(np.atleast_1d(x) - xs[0]) / h, (np.atleast_1d(y) - xs[0]) / h])
        return ndimage.map_coordinates(hmap, c, order=1, mode='nearest')

    out['height'] = height
    lk = lake_of(spec)
    if lk:
        out['lake'] = dict(x=float(lk['c'][0]), y=float(lk['c'][1]), z=float(lk['zw']), r=float(lk['r']))
        falls = []
        for fl in spec['falls']:
            a = np.radians(fl['angle'])
            d = np.array([np.sin(a), np.cos(a)])
            s = np.arange(lk['r'] * 0.8, R * 1.45, 1.0)
            px, py = lk['c'][0] + d[0] * s, lk['c'][1] + d[1] * s
            c = np.array([(px - xs[0]) / h, (py - xs[0]) / h, np.full_like(px, (lk['zw'] - 9 * min(1, (R / 300) ** 0.5) - zs[0]) / h)])
            inside = ndimage.map_coordinates(f, c, order=1, mode='nearest') > 0
            edge = s[np.nonzero(~inside)[0][0]] if (~inside).any() else s[-1]
            falls.append(dict(x=float(lk['c'][0] + d[0] * edge), y=float(lk['c'][1] + d[1] * edge), z=float(lk['zw']),
                              dx=float(d[0]), dy=float(d[1]), width=float(fl['width']), run=float(edge)))
        out['falls'] = falls
    return out
