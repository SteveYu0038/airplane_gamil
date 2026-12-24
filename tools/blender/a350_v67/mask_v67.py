# 駕駛艙窗周圍黑色面罩的輪廓與邊線細帶（A350-1000 v67）。
#
# 面罩原本只畫在機身貼圖上，每像素約 18 mm，近看邊緣糊成波浪狀。這裡沿同一條設計輪廓
# （a350_v02/a350_textures.py 的眼罩控制點）做一圈貼合蒙皮的細帶，蓋住貼圖上的模糊邊緣。
# 細帶沿用機身材質，UV 取面罩內側的位置，因此顏色、粗糙度與貼圖上的面罩一致。
import math

from mathutils import Vector
from mathutils.bvhtree import BVHTree

# 左側輪廓控制點（y, z），與 v02 貼圖相同
LOWER = [(33.47, 5.17), (33.2, 5.17), (32.9, 5.17), (32.5, 5.18), (32.0, 5.20), (31.5, 5.22),
         (31.0, 5.24), (30.5, 5.27), (30.1, 5.33), (29.7, 5.46), (29.35, 5.65), (29.1, 5.83)]
TIP = [(29.0, 5.90)]
UPPER = [(29.2, 5.95), (29.6, 5.985), (30.0, 6.0), (30.4, 6.02), (31.0, 6.03), (31.6, 6.04),
         (32.05, 6.06), (32.22, 6.17)]


def catmull_rom(pts, sub):
    out, n = [], len(pts)
    for i in range(n - 1):
        p0, p1, p2, p3 = pts[max(i - 1, 0)], pts[i], pts[i + 1], pts[min(i + 2, n - 1)]
        for k in range(sub):
            t = k / sub
            out.append(tuple(0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t
                                    + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                                    + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in range(2)))
    return out + [pts[-1]]


class Skin:
    """機身蒙皮：由位置查詢表面點、平滑法線與 UV。"""

    def __init__(self, obj):
        me = obj.data
        self.me = me
        self.uv = me.uv_layers.active.data
        self.tree = BVHTree.FromPolygons([v.co[:] for v in me.vertices], [p.vertices[:] for p in me.polygons])

    def side(self, y, z):
        """左側（x < 0）由外往內投射。"""
        return self.tree.ray_cast(Vector((-6, y, z)), Vector((1, 0, 0)))[0]

    def top(self, x, y):
        return self.tree.ray_cast(Vector((x, y, 9)), Vector((0, 0, -1)))[0]

    def at(self, p):
        """最近表面點的（位置, 平滑法線, UV）。"""
        co, _, index, _ = self.tree.find_nearest(p)
        poly = self.me.polygons[index]
        corners = list(poly.loop_indices)
        pos = [self.me.vertices[self.me.loops[i].vertex_index].co for i in corners]
        w = polygon_weights(co, pos, poly.normal)
        n, uv = Vector(), Vector((0, 0))
        for i, k in zip(corners, w):
            n += self.me.corner_normals[i].vector * k
            uv += self.uv[i].uv * k
        return co, n.normalized(), uv


def polygon_weights(p, pos, normal):
    """凸多邊形的平均值座標（mean value coordinates）。"""
    n = len(pos)
    d = [q - p for q in pos]
    r = [v.length for v in d]
    for i in range(n):
        if r[i] < 1e-7:
            return [1.0 if k == i else 0.0 for k in range(n)]
    tan = []
    for i in range(n):
        j = (i + 1) % n
        s = d[i].cross(d[j]).dot(normal)
        c = d[i].dot(d[j])
        if abs(s) < 1e-10:
            if c < 0:                                   # 落在邊上：兩端線性內插
                w = [0.0] * n
                w[i], w[j] = r[j] / (r[i] + r[j]), r[i] / (r[i] + r[j])
                return w
            tan.append(0.0)
        else:
            tan.append((r[i] * r[j] - c) / s)
    w = [(tan[i - 1] + tan[i]) / r[i] for i in range(n)]
    total = sum(w)
    return [k / total for k in w]


CHIN_ARCH = 0.115      # 前緣中央往機鼻方向的拱高（公尺），使兩側轉角相切
CROWN_FLAT = 0.5       # 上緣中央只保留原本前移量的一半，收掉中線的小凹口


def outline(skin, step, smooth=True):
    """整圈輪廓（左、右對稱的封閉折線），每段約 step 公尺；回傳位置清單。

    smooth＝False 為貼圖上原本的輪廓；True 為修順前緣與上緣後的輪廓，只往外擴、不往內縮。
    兩者點數相同、逐點對應。
    """
    left = [skin.side(y, z) for y, z in catmull_rom(LOWER + TIP + UPPER, 24)]
    tip = len(LOWER) * 24
    x0, x1 = left[0].x, left[-1].x
    cols = 32

    def crown(gain, arch):
        return [skin.top(x1 * (1 - k / cols), 32.22 + 0.08 * (gain * (1 - (1 - k / cols) ** 2) if arch else k / cols))
                for k in range(1, cols + 1)]

    def chin(arch):
        return [skin.top(x0 * k / cols, 33.47 + arch * (1 - (k / cols) ** 2)) for k in range(cols)]

    def parts(on):
        return [chin(CHIN_ARCH if on else 0) + [left[0]], left[:tip + 1],
                [left[-1]] + crown(CROWN_FLAT, on)], left[tip:]

    (a0, b0, c0), up = parts(False)
    (a1, b1, c1), _ = parts(smooth)
    half = []
    for flat, used in ((a0, a1), (b0, b1), (up, up), (c0, c1)):
        half += resample(used, max(1, round(length(flat) / step)))[:-1]
    half.append(c1[-1])
    return half + [Vector((-p.x, p.y, p.z)) for p in half[1:-1]][::-1]


def length(pts):
    return sum((b - a).length for a, b in zip(pts, pts[1:]))


def resample(pts, n):
    """依弧長等分成 n 段。"""
    run = [0.0]
    for a, b in zip(pts, pts[1:]):
        run.append(run[-1] + (b - a).length)
    out, j = [], 0
    for k in range(n + 1):
        s = run[-1] * k / n
        while j < len(pts) - 2 and run[j + 1] < s:
            j += 1
        span = run[j + 1] - run[j]
        out.append(pts[j].lerp(pts[j + 1], (s - run[j]) / span if span else 0))
    return out


def outward(skin, ring):
    """每個輪廓點在蒙皮切面上朝外的方向（尖角處含斜接倍率，上限 1.6）。"""
    n = len(ring)
    out = []
    for i in range(n):
        p = ring[i]
        a, b = (p - ring[i - 1]).normalized(), (ring[(i + 1) % n] - p).normalized()
        nor = skin.at(p)[1]
        na, nb = a.cross(nor).normalized(), b.cross(nor).normalized()
        m = (na + nb).normalized()
        out.append(m / max(1 / 1.6, m.dot(na)))
    # 走向若相反，整圈反向：以中線機鼻點（應朝 +y）判斷
    return out if out[0].y > 0 else [-v for v in out]


INSIDE, OUTSIDE = 0.030, 0.036                         # 細帶在貼圖邊界內、外側的寬度
LIFT = 0.003                                           # 離開蒙皮的距離，與機身文字相同
STEP = 0.07


def edge_band(skin):
    """回傳細帶的（頂點, 法線, UV, 面）。三排：貼圖面罩內側、修順後的輪廓、輪廓外側。"""
    drawn, ring = outline(skin, STEP, smooth=False), outline(skin, STEP)
    inward, out = outward(skin, drawn), outward(skin, ring)
    verts, normals, uvs = [], [], []
    for p0, p1, d0, d1 in zip(drawn, ring, inward, out):
        # 顏色取自貼圖面罩內側，避開 6 cm 外的窗框刻痕；尖尾附近太窄，改取前方較寬處的中線
        if p0.y < 29.45:
            sample = skin.side(29.5, 5.77)
            sample.x = math.copysign(sample.x, p0.x)
        else:
            sample = p0 - d0 * 0.040
        uv = skin.at(sample)[2]
        for q, lift in ((p0 - d0 * INSIDE, LIFT), (p1, LIFT), (p1 + d1 * OUTSIDE, LIFT * 0.6)):
            co, nor, _ = skin.at(q)
            verts.append(co + nor * lift)
            normals.append(nor)
            uvs.append(uv)
    faces, n = [], len(ring)
    for i in range(n):
        j = (i + 1) % n
        for r in (0, 1):
            f = [i * 3 + r, j * 3 + r, j * 3 + r + 1, i * 3 + r + 1]
            a, b, c = (verts[k] for k in f[:3])
            if (b - a).cross(c - a).dot(normals[f[0]]) < 0:
                f.reverse()
            faces.append(f)
    return verts, normals, uvs, faces
