"""天穹古樹（世界樹）與島上小樹：樹幹以膠囊體聯集成形，枝葉為圖集卡片。"""
import numpy as np

from noise import F, fbm, ridged
from sdf import capsules

# 枝葉圖集：4 欄 × 2 列（u 向右、v 向下）
CELLS = dict(jade0=(0, 0), jade1=(1, 0), blossom0=(2, 0), blossom1=(3, 0), leaf0=(0, 1), leaf1=(1, 1), vine=(2, 1), fern=(3, 1))


def _unit(v):
    return v / max(np.linalg.norm(v), 1e-9)


def grow(rng, p, d, length, r, depth, segs, tips, spread, up, shrink=0.72, max_depth=4, z_min=None):
    """遞迴枝條：每段帶彎曲，末端分成 2～3 枝"""
    n = 3
    q = np.array(p, float)
    d = _unit(np.array(d, float))
    for i in range(n):
        d = _unit(d + rng.normal(0, 0.13, 3) + np.array([0, 0, up * 0.16]))
        e = q + d * length / n
        r1 = r * (1 - 0.30 * (i + 1) / n)
        segs.append((q.copy(), e.copy(), r * (1 - 0.30 * i / n), r1))
        q = e
        if depth >= max_depth - 1:
            tips.append((q.copy(), depth))
    if depth >= max_depth:
        return
    k = 3 if depth < 2 or rng.random() < 0.45 else 2
    base = rng.uniform(0, 6.283)
    side = _unit(np.cross(d, [0.3, 0.2, 1.0]))
    oth = np.cross(d, side)
    for j in range(k):
        a = base + j * 6.283 / k + rng.normal(0, 0.25)
        s = spread * rng.uniform(0.75, 1.2)
        nd = _unit(d * np.cos(s) + (side * np.cos(a) + oth * np.sin(a)) * np.sin(s))
        grow(rng, q, nd, length * shrink * rng.uniform(0.82, 1.15), r * 0.64, depth + 1, segs, tips, spread, up, shrink, max_depth)


def cards(rng, centers, radii, per, size, cells, canopy_c, droop=0.25, shell=0.9):
    """在各葉團球面附近放置卡片；法線取葉團外向與樹冠外向的混合，受光柔和"""
    V, N, UV, T, C = [], [], [], [], []
    for ci, (c, rad) in enumerate(zip(centers, radii)):
        for _ in range(per):
            o = _unit(rng.normal(size=3))
            o[2] = abs(o[2]) * 0.9 + o[2] * 0.1 if rng.random() < 0.62 else o[2]
            pos = c + o * rad * shell * rng.uniform(0.45, 1.0) ** 0.6 * np.array([1, 1, 0.72])
            face = _unit(o + rng.normal(0, 0.55, 3))
            t1 = _unit(np.cross(face, _unit(rng.normal(size=3))))
            t2 = _unit(np.cross(face, t1) + np.array([0, 0, -droop]))
            s = size * rng.uniform(0.75, 1.25)
            nn = _unit(0.75 * o + 0.55 * _unit(pos - canopy_c) + np.array([0, 0, 0.25]))
            cell = CELLS[cells[rng.integers(len(cells))]]
            b = len(V) * 1
            for (sx, sy) in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                bend = -0.16 * s * (sx * sx * 0.5 + sy * sy * 0.5)
                V.append(pos + (t1 * sx + t2 * sy) * s * 0.5 + face * bend)
                N.append(_unit(nn + 0.35 * (t1 * sx + t2 * sy)))
                UV.append(((cell[0] + 0.5 + sx * 0.485) / 4, (cell[1] + 0.5 + sy * 0.485) / 2))
                C.append(ci)
            T += [(b, b + 1, b + 2), (b, b + 2, b + 3)]
    return np.array(V, F), np.array(N, F), np.array(UV, F), np.array(T, np.uint32), np.array(C)


def world_tree(H, ground, seed=5):
    """回傳 wood lods、leaf lods、葉團（中心、半徑）。原點在樹基，ground(x, y) 為相對高度"""
    rng = np.random.default_rng(seed)
    segs, tips = [], []
    # 主幹：九股扭轉合抱
    top = 0.36 * H
    for i in range(9):
        a0 = i * 6.283 / 9
        prev = None
        for j in range(15):
            t = j / 14
            a = a0 + 1.9 * t + 0.25 * np.sin(5 * t + i)
            rad = H * (0.074 * (1 - t) ** 1.9 + 0.034 + 0.020 * t * t)
            p = np.array([np.cos(a) * rad, np.sin(a) * rad, -8 + (top + 8) * t])
            r = H * (0.036 * (1 - 0.35 * t))
            if prev is not None:
                segs.append((prev[0], p, prev[1], r))
            prev = (p, r)
        # 每股往上成為一根主枝
        d = np.array([np.cos(a) * 0.95, np.sin(a) * 0.95, 0.50 + 0.50 * (i % 3)])
        grow(rng, prev[0], d, H * rng.uniform(0.20, 0.27), H * 0.0235, 0, segs, tips, 0.58, 0.55, 0.74, 3)
    # 盤根：沿島面起伏往外延伸
    for i in range(13):
        a = i * 6.283 / 13 + rng.normal(0, 0.12)
        r = H * rng.uniform(0.024, 0.036)
        q = np.array([np.cos(a) * H * 0.085, np.sin(a) * H * 0.085, H * 0.075])
        L, n = H * rng.uniform(0.26, 0.50), 12
        for j in range(1, n + 1):
            t = j / n
            a += rng.normal(0, 0.10)
            e = q + np.array([np.cos(a), np.sin(a), 0]) * L / n
            g = float(ground(e[0], e[1])[0])
            arch = H * 0.030 * max(0.0, np.sin(t * 9 + i)) * (1 - t)
            e[2] = max(g - 60, g + arch - 0.3 * r) if t > 0.25 else (H * 0.075 * (1 - t / 0.25) + (g + arch) * (t / 0.25))
            r1 = r * (1 - 0.075)
            segs.append((q.copy(), e.copy(), r, r1))
            q, r = e, r1

    def bark(x, y, z):
        s = H / 430
        return (ridged(x / (9 * s), y / (9 * s), z / (58 * s), 3, 2) - 0.45) * 3.4 * s + fbm(x / (26 * s), y / (26 * s), z / (40 * s), 8, 2) * 2.4 * s

    wood = capsules(segs, H / 118, 6, H * 0.0042, bark, lods=(30000, 9500, 2600))
    pts = np.array([t[0] for t in tips])
    rad = np.array([H * rng.uniform(0.062, 0.092) for _ in tips])
    cc = pts.mean(0) - [0, 0, 0.10 * H]
    leaves = []
    for per, size, keep in ((15, 0.066, 1.0), (6, 0.105, 1.0), (4, 0.155, 0.5)):
        r2 = np.random.default_rng(seed + 9)
        sel = r2.random(len(pts)) < keep
        leaves.append(cards(r2, pts[sel], rad[sel] * (1.0 if keep == 1 else 1.25), per, size * H, ['jade0', 'jade1'], cc))
    # 垂藤：從樹冠下緣垂落
    V, N, UV, T = [], [], [], []
    r3 = np.random.default_rng(seed + 19)
    for i in r3.permutation(len(pts))[:150]:
        p = pts[i] + r3.normal(0, 0.02 * H, 3)
        L, w, a = H * r3.uniform(0.09, 0.24), H * 0.020, r3.uniform(0, 3.14)
        d = np.array([np.cos(a), np.sin(a), 0]) * w * 0.5
        c = CELLS['vine']
        for turn in (0, 1):
            dd = d if not turn else np.array([-d[1], d[0], 0])
            b = len(V)
            for sx, z, v in ((-1, 0, 0), (1, 0, 0), (1, -L, 1), (-1, -L, 1)):
                V.append(p + dd * sx + [0, 0, z])
                N.append(_unit(np.array([*(p[:2] / H), 0.7])))
                UV.append(((c[0] + 0.5 + sx * 0.22) / 4, (c[1] + 0.02 + 0.96 * v) / 2))
            T += [(b, b + 1, b + 2), (b, b + 2, b + 3)]
    vines = (np.array(V, F), np.array(N, F), np.array(UV, F), np.array(T, np.uint32))
    return wood, leaves, vines, pts, rad


def small_tree(kind, seed):
    """島上小樹（單位高度約 1，遊戲端縮放）：kind＝blossom 花樹、round 闊葉、cypress 尖塔"""
    rng = np.random.default_rng(seed)
    segs, tips = [], []
    if kind == 'cypress':
        segs.append((np.array([0, 0, -0.06]), np.array([0.01, 0, 0.9]), 0.026, 0.006))
        cen = np.array([[0.012 * np.sin(i * 2.1), 0.012 * np.cos(i * 1.7), 0.17 + 0.085 * i] for i in range(10)])
        rad = np.array([0.145 * (1 - (i / 10) ** 1.5) + 0.028 for i in range(10)])
        cell, per, size = ['leaf1', 'fern'], 5, 0.20
    else:
        lean = rng.uniform(-0.12, 0.12, 2)
        p = np.array([0, 0, -0.05])
        q = np.array([lean[0], lean[1], 0.30])
        segs.append((p, q, 0.042, 0.030))
        for j in range(4):
            a = j * 1.571 + rng.uniform(-0.4, 0.4)
            grow(rng, q, [np.cos(a), np.sin(a), 0.75], 0.21, 0.021, 0, segs, tips, 0.6, 0.35, 0.72, 1)
        cen = np.array([t[0] for t in tips])
        sel = rng.permutation(len(cen))[:13]
        cen = cen[sel]
        rad = rng.uniform(0.13, 0.20, len(cen))
        cell, per, size = (['blossom0', 'blossom1'] if kind == 'blossom' else ['leaf0', 'leaf1']), 5, 0.24
    wood = capsules(segs, 0.018, 0.04, 0.006, None, lods=(260, 60))
    c0 = cen.mean(0) - [0, 0, 0.12]
    near = cards(np.random.default_rng(seed + 1), cen, rad, per, size, cell, c0)
    pick = np.random.default_rng(seed + 2).permutation(len(cen))[:7]
    far = cards(np.random.default_rng(seed + 3), cen[pick], rad[pick] * 1.1, 2, size * 1.75, cell, c0)
    return wood, [near, far], cen, rad
