# 坡地上的大型建物：依坡度分階，每一階以擋土牆撐起平台（build_facilities_v01.py 使用）
#
# 本島水平比例為 0.5，坡度是實際的兩倍；廠區、校園在現實中多已整地，圖資與地形卻沒有整地後的高度。
# 作法與一般坡地開發相同：長條的廠房、校舍沿坡向切成數階，科技廠等大型量體維持一整棟；
# 樓地板取該階地面高差的中段，下坡側由擋土牆撐起，上坡側埋入山坡，建物相應加高。
import math
import numpy as np
import shapely
from shapely.geometry import Polygon

SHED, FAB, SCHOOL, OFFICE, RETAIL, HALL, GREEN = 0, 40, 41, 42, 43, 44, 45
# 每階容許的地面高差、沿長邊與短邊的最小尺寸、最多階數、擋土牆最大高度（公尺）
RULES = {
    SHED: (3.6, 12, 11, 8, 6.0),
    FAB: (12.0, 60, 60, 2, 10.0),
    SCHOOL: (3.4, 13, 11, 6, 5.5),
    OFFICE: (5.0, 18, 14, 4, 6.5),
    RETAIL: (5.0, 24, 18, 6, 6.5),
    HALL: (8.0, 60, 60, 1, 7.0),
    GREEN: (2.0, 9, 8, 6, 3.0),
}
FLOOR_M = 3.3           # 上坡側至少露出一層樓
GREEN_FLOOR_M = 1.8
MAX_RISE_M = 24.0       # 分階後單階仍超過此值的不放
FILL = 0.84             # 與 build_facilities_v01.py 相同


class Lot:
    """一棟建物的輪廓與沿長短邊的取樣點"""

    def __init__(self, shape, kind, h, seed, cover, item):
        self.shape, self.kind, self.h, self.seed, self.cover = shape, kind, h, seed, cover
        if item:
            # 矩形建物沿用原本的方位
            self.m, a = np.array(item[:2]), item[6]
            self.u = np.array([math.cos(a), math.sin(a)])
            self.W, self.D = item[3], item[4]
        else:
            e = np.asarray(shapely.oriented_envelope(shape).exterior.coords)[:4]
            u, v = e[1] - e[0], e[2] - e[1]
            if np.hypot(*u) < np.hypot(*v):
                u, v = v, u
            self.m, self.W, self.D = e.mean(0), float(np.hypot(*u)), float(np.hypot(*v))
            self.u = u / self.W
        self.v = np.array([-self.u[1], self.u[0]])
        self.a = np.linspace(-self.W / 2, self.W / 2, int(np.clip(math.ceil(self.W / 4), 3, 40)) + 1)
        self.b = np.linspace(-self.D / 2, self.D / 2, int(np.clip(math.ceil(self.D / 4), 2, 24)) + 1)
        self.pts = self.m + self.a[:, None, None] * self.u + self.b[None, :, None] * self.v
        self.inside = shapely.contains_xy(shape.buffer(1.0), self.pts[..., 0], self.pts[..., 1])

    def cell(self, i, na, j, nb):
        """第 (i, j) 階的範圍，以及落在其中的取樣點"""
        a0, a1 = -self.W / 2 + self.W * i / na, -self.W / 2 + self.W * (i + 1) / na
        b0, b1 = -self.D / 2 + self.D * j / nb, -self.D / 2 + self.D * (j + 1) / nb
        ka = (self.a > a0 - (self.a[1] - self.a[0]) * 0.6) & (self.a < a1 + (self.a[1] - self.a[0]) * 0.6)
        kb = (self.b > b0 - (self.b[1] - self.b[0]) * 0.6) & (self.b < b1 + (self.b[1] - self.b[0]) * 0.6)
        return (a0, a1, b0, b1), self.inside & ka[:, None] & kb[None, :]

    def quad(self, a0, a1, b0, b1):
        return Polygon([self.m + self.u * a + self.v * b for a, b in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))])


def split(lot, y):
    """選擇階數最少、且每階高差都在目標內的切法；都不符合時取高差最小者"""
    target, la, lb, most, _ = RULES[lot.kind]
    ways = [(na * nb, na, nb) for na in range(1, most + 1) for nb in range(1, most + 1) if na * nb <= most and (na == 1 or lot.W / na >= la) and (nb == 1 or lot.D / nb >= lb)]
    best = None
    for _, na, nb in sorted(ways):
        rise = 0.0
        for i in range(na):
            for j in range(nb):
                k = lot.cell(i, na, j, nb)[1]
                if k.any():
                    rise = max(rise, float(np.ptp(y[k])))
        # 多切一階至少要讓高差減少一成以上才值得
        if best is None or rise < best[0] * 0.9:
            best = (rise, na, nb)
        if rise <= target:
            break
    return best[1], best[2]


def settle(lots, sample):
    """回傳各階：{'shape', 'rect', 'k', 'y', 'h', 'low', 'seed', 'cover', 'lot'}；rect 為 (x, z, 寬, 深, 角度) 或 None"""
    if not lots:
        return []
    ends = np.cumsum([q.pts.shape[0] * q.pts.shape[1] for q in lots])
    hh, bad, cv, ceil = sample(np.vstack([q.pts.reshape(-1, 2) for q in lots]))
    out = []
    for n, (q, e) in enumerate(zip(lots, ends)):
        s = slice(e - q.inside.size, e)
        y, no, top = hh[s].reshape(q.inside.shape), (bad[s] | (cv[s] == 8)).reshape(q.inside.shape), ceil[s].reshape(q.inside.shape)
        if no[q.inside].any() or y[q.inside].min() < 0.5:
            continue
        na, nb = split(q, y)
        prop = RULES[q.kind][4]
        floor = GREEN_FLOOR_M if q.kind == GREEN else FLOOR_M
        for i in range(na):
            for j in range(nb):
                (a0, a1, b0, b1), k = q.cell(i, na, j, nb)
                if not k.any():
                    continue
                part = q.shape if na * nb == 1 else q.shape.intersection(q.quad(a0, a1, b0, b1))
                part = max((g for g in getattr(part, 'geoms', [part]) if g.geom_type == 'Polygon'), key=lambda g: g.area, default=None)
                # 切剩的細條（寬度不到 4 公尺）不放
                if part is None or part.area < 45 or part.buffer(-2.0).is_empty:
                    continue
                lo, hi = float(y[k].min()), float(y[k].max())
                rise = hi - lo
                # 緩坡：只因限高而沒有放置的建物，直接立在地面
                flat = rise < 1.2
                base = lo if flat else lo + min(rise * 0.5, prop)
                buried = hi - base
                h = max(q.h, buried + floor + min(4.0, q.h * 0.3))
                h = min(h, float(top[k].min()) - base - 0.6)
                if rise > MAX_RISE_M or h < buried + floor or h < 2.6:
                    continue
                w, d = a1 - a0, b1 - b0
                rect = None
                if part.area / (w * d) > FILL:
                    f = math.sqrt(part.area / (w * d))
                    c = q.m + q.u * (a0 + a1) / 2 + q.v * (b0 + b1) / 2 if part.area / (w * d) > 0.985 else np.array(part.centroid.coords[0])
                    rect = (float(c[0]), float(c[1]), w * f, d * f, math.atan2(q.u[1], q.u[0]))
                else:
                    part = Polygon(part.simplify(0.7).exterior)
                    if not part.is_valid or len(part.exterior.coords) > 80:
                        continue
                out.append({'shape': part, 'rect': rect, 'k': q.kind, 'y': base, 'h': h, 'low': base - lo, 'seed': q.seed, 'cover': q.cover, 'lot': n})
    return out
