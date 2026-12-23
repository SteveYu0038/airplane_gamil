"""人造物與生物：星環門、光環、尖塔、聖殿、石橋、水晶、碎岩、天鯨、光羽。

遮罩（寫入 COLOR_1）：r＝青苔、g＝鎏金、b＝自發光、a＝色調變化。
座標：x＝東、y＝北、z＝上；星環門與光環以 y 軸為穿越方向。
"""
import numpy as np

from noise import F, fbm, ridged

STONE, GOLD, GLOW = (0.15, 0, 0), (0, 1, 0), (0, 0, 1)


class Kit:
    """累積多邊形；finish() 依折角合併法線"""

    def __init__(self):
        self.p, self.t, self.m, self.n = [], [], [], 0

    def add(self, v, faces, mask=STONE, tone=0.5, solid=True):
        v = np.asarray(v, float)
        tri = []
        for f in faces:
            tri += [(f[0], f[i], f[i + 1]) for i in range(1, len(f) - 1)]
        tri = np.asarray(tri, int)
        if solid:
            # 封閉實體以有號體積統一為外法線，截面給定的方向不影響結果
            q = v - v.mean(0)
            if np.einsum('ij,ij->i', q[tri[:, 0]], np.cross(q[tri[:, 1]], q[tri[:, 2]])).sum() < 0:
                tri = tri[:, ::-1]
        self.p.append(v)
        self.t.append(tri + self.n)
        self.m.append(np.tile([*mask, tone], (len(v), 1)))
        self.n += len(v)

    def merge(self, other, R=None, t=(0, 0, 0), s=1.0):
        for v, f, m in zip(other.p, other.t, other.m):
            q = v * s
            self.p.append((q @ np.asarray(R).T if R is not None else q) + t)
            self.m.append(m)
        off = 0
        for v, f in zip(other.p, other.t):
            self.t.append(f + self.n)
        self.n += other.n

    def box(self, c, size, R=None, bevel=0.0, mask=STONE, tone=0.5, taper=1.0):
        """倒角方塊：x、y 平面八角形截面，上下端各內縮一圈"""
        hx, hy, hz = np.asarray(size, float) / 2
        b = min(bevel, hx * 0.8, hy * 0.8, hz * 0.8)

        def ring(z, k, sc):
            x, y = (hx - k) * sc, (hy - k) * sc
            if b <= 0:
                return [(-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
            return [(-x + b, -y, z), (x - b, -y, z), (x, -y + b, z), (x, y - b, z), (x - b, y, z), (-x + b, y, z), (-x, y - b, z), (-x, -y + b, z)]
        rows = [ring(-hz, 0, 1), ring(hz, 0, taper)] if b <= 0 else [ring(-hz, b, 1), ring(-hz + b, 0, 1), ring(hz - b, 0, taper), ring(hz, b, taper)]
        k = len(rows[0])
        v = np.array([p for r in rows for p in r])
        f = [tuple(range(k))[::-1], tuple(range((len(rows) - 1) * k, len(rows) * k))]
        for i in range(len(rows) - 1):
            f += [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for j in range(k)]
        if R is not None:
            v = v @ np.asarray(R).T
        self.add(v + np.asarray(c, float), f, mask, tone)

    def lathe(self, prof, n, c=(0, 0, 0), mask=STONE, tone=0.5, a0=0.0, R=None):
        """繞 z 軸旋轉成形；prof＝[(半徑, 高度)]"""
        a = a0 + np.arange(n) * 2 * np.pi / n
        v = np.array([(r * np.cos(x), r * np.sin(x), z) for r, z in prof for x in a])
        f = []
        for i in range(len(prof) - 1):
            f += [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for j in range(n)]
        f += [tuple(range(n))[::-1], tuple(range((len(prof) - 1) * n, len(prof) * n))]
        if R is not None:
            v = v @ np.asarray(R).T
        self.add(v + np.asarray(c, float), f, mask, tone)

    def arc(self, sec, a0, a1, n, mask=STONE, tone=0.5, closed=False):
        """在 xz 平面沿圓弧掃掠；sec＝[(半徑, y)] 逆時針截面"""
        k = len(sec)
        a = np.linspace(a0, a1, n + 1)[: n if closed else n + 1]
        v = np.array([(r * np.sin(x), y, r * np.cos(x)) for x in a for r, y in sec])
        f = []
        for i in range(n):
            j = (i + 1) % len(a)
            f += [(i * k + s, i * k + (s + 1) % k, j * k + (s + 1) % k, j * k + s) for s in range(k)]
        if not closed:
            f += [tuple(range(k))[::-1], tuple(range((len(a) - 1) * k, len(a) * k))]
        self.add(v, f, mask, tone)

    def finish(self, crease=38):
        p, t, m = np.vstack(self.p), np.vstack(self.t), np.vstack(self.m)
        fn = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
        area = np.linalg.norm(fn, axis=1)
        ok = area > 1e-7
        t, fn = t[ok], fn[ok]
        un = fn / np.linalg.norm(fn, axis=1, keepdims=True)
        # 同位置、同遮罩的頂點視為相連
        _, key = np.unique(np.round(np.hstack([p, m]) * 1000).astype(np.int64), axis=0, return_inverse=True)
        key = key.ravel()
        ck = key[t].ravel()
        cf = np.repeat(np.arange(len(t)), 3)
        order = np.argsort(ck, kind='stable')
        starts = np.concatenate([[0], np.nonzero(np.diff(ck[order]))[0] + 1, [len(ck)]])
        N = np.zeros((len(ck), 3))
        cos = np.cos(np.radians(crease))
        for a, b in zip(starts[:-1], starts[1:]):
            idx = order[a:b]
            fs = cf[idx]
            same = (un[fs] @ un[fs].T) > cos
            N[idx] = same @ fn[fs]
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        P, M = p[t].reshape(-1, 3), m[t].reshape(-1, 4)
        q = np.round(np.hstack([P * 1000, N * 200, M * 255])).astype(np.int64)
        _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
        return P[first].astype(F), N[first].astype(F), inv.ravel().reshape(-1, 3).astype(np.uint32), M[first].astype(F)


def rot(axis, a):
    c, s = np.cos(a), np.sin(a)
    return np.array({'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis])


def rune(kit, rng, center, ex, ey, ez, size, depth=0.8):
    """符文：直線筆畫與小菱形，ez 為外凸方向"""
    c = np.asarray(center, float)
    R = np.stack([ex, ey, ez], 1)

    def stroke(x0, y0, x1, y1, w=0.11):
        d = np.array([x1 - x0, y1 - y0])
        L = np.linalg.norm(d) * size + w * size
        a = np.arctan2(d[1], d[0])
        mid = c + R @ np.array([(x0 + x1) / 2 * size, (y0 + y1) / 2 * size, 0])
        kit.box(mid, (L, w * size, depth), R @ rot('z', a), 0, GLOW, rng.uniform(0.3, 0.8))
    stroke(0, -0.5, 0, 0.5)
    for s in (-1, 1):
        k = rng.integers(0, 5)
        if k == 0:
            stroke(0, 0.5, 0.34 * s, 0.16)
            stroke(0.34 * s, 0.16, 0, -0.1)
        elif k == 1:
            stroke(0, 0.2, 0.36 * s, 0.46)
        elif k == 2:
            stroke(0, -0.5, 0.36 * s, -0.12)
            stroke(0.36 * s, -0.12, 0.36 * s, 0.34)
        elif k == 3:
            stroke(0.32 * s, -0.42, 0.32 * s, 0.05)
            stroke(0.32 * s, 0.05, 0, 0.3)
        else:
            stroke(0, 0.0, 0.38 * s, 0.0)
            stroke(0.38 * s, 0.0, 0.2 * s, -0.4)


def gate(rin=165.0, seg=12, lod=0):
    """星環門：鎏金內環＋12 段符文石環＋尖冠"""
    k = Kit()
    rng = np.random.default_rng(77)
    n = (96, 48, 24)[lod]
    k.arc([(rin, -5), (rin + 5, -8), (rin + 9, -5), (rin + 9, 5), (rin + 5, 8), (rin, 5)], 0, 2 * np.pi, n, GOLD, 0.6, True)
    k.arc([(rin - 1.6, -1.2), (rin + 0.4, -1.2), (rin + 0.4, 1.2), (rin - 1.6, 1.2)], 0, 2 * np.pi, n, GLOW, 0.4, True)
    r0, r1, w = rin + 10, rin + 46, 17.0
    da = 2 * np.pi / seg
    m = (7, 4, 2)[lod]
    for i in range(seg):
        a, h = i * da, da * 0.44
        big = i % 3 == 0
        o = 7 if big else 0
        tone = rng.uniform(0.3, 0.7)
        b = 3.5
        k.arc([(r0 + b, -w), (r0, -w + b), (r0, w - b), (r0 + b, w), (r1 + o - b, w), (r1 + o, w - b), (r1 + o, -w + b), (r1 + o - b, -w)], a - h, a + h, m, STONE, tone)
        # 前後面的凹框與符文
        for s in (-1, 1):
            if lod < 2:
                for rr in (r0 + 5.5, r1 + o - 7.5):
                    y0, y1 = sorted((s * w, s * (w + 1.5)))
                    k.arc([(rr, y0), (rr, y1), (rr + 2.4, y1), (rr + 2.4, y0)][::-1], a - h * 0.94, a + h * 0.94, m, GOLD, 0.5)
            if lod == 0:
                for j in (-1, 0, 1):
                    aa = a + j * h * 0.58
                    er, et = np.array([np.sin(aa), 0, np.cos(aa)]), np.array([np.cos(aa), 0, -np.sin(aa)])
                    rune(k, rng, er * (r0 + r1 + o) / 2 + [0, s * (w + 0.2), 0], et * -s, er, np.array([0, s, 0]), 19)
            elif lod == 1:
                y0, y1 = sorted((s * w, s * (w + 0.8)))
                rm = (r0 + r1 + o) / 2
                k.arc([(rm - 3, y0), (rm - 3, y1), (rm + 3, y1), (rm + 3, y0)][::-1], a - h * 0.7, a + h * 0.7, m, (0, 0, 0.5), 0.5)
        # 接縫的鎏金箍
        ah = a + da / 2
        R = rot('y', ah)
        k.box(R @ np.array([0, 0, (r0 + r1) / 2]), (10, w * 1.5, r1 - r0 - 12), R, 2 if lod == 0 else 0, GOLD, 0.6)
        # 尖冠
        R = rot('y', a)
        H = 62 if big else 30
        base = r1 + o - 2
        k.box(R @ np.array([0, 0, base + 5]), (34 if big else 22, w * 1.7, 12), R, 2.5 if lod == 0 else 0, STONE, tone)
        k.box(R @ np.array([0, 0, base + 11 + H / 2]), (18 if big else 11, w * 0.95, H), R, 2 if lod < 2 else 0, STONE, tone, 0.22)
        if big and lod < 2:
            for s in (-1, 1):
                k.box(R @ np.array([s * 14, 0, base + 11 + H * 0.24]), (7, w * 0.7, H * 0.5), R @ rot('y', -s * -0.16), 1, STONE, tone, 0.2)
        k.lathe([(0.1, -7), (4.2, 0), (0.1, 11)], 6 if lod < 2 else 4, R @ np.array([0, 0, base + 15 + H]), GLOW, 0.6, R=R)
    return k.finish()


def orbit(r=262.0, lod=0):
    """星環門外圍緩慢轉動的浮石與細環"""
    k = Kit()
    rng = np.random.default_rng(12)
    n = (120, 60, 20)[lod]
    k.arc([(r - 1.6, -1.6), (r - 1.6, 1.6), (r + 1.6, 1.6), (r + 1.6, -1.6)][::-1], 0, 2 * np.pi, n, GOLD, 0.6, True)
    for i in range(0, 24, 1 if lod < 2 else 2):
        a = i * 2 * np.pi / 24
        R = rot('y', a)
        L = 20 if i % 4 == 0 else rng.uniform(7, 12)
        k.box(R @ np.array([0, 0, r]), (9 if i % 4 else 14, 9, L), R, 1.6 if lod == 0 else 0, STONE if i % 2 else GOLD, rng.uniform(0.3, 0.7), 0.6)
        if i % 4 == 0 and lod < 2:
            k.box(R @ np.array([0, 0, r + L * 0.5 + 5]), (4, 4, 7), R @ rot('y', np.pi / 4), 0, GLOW, 0.5)
    return k.finish()


def ring(rin=120.0, lod=0):
    """航路光環：鎏金雙環夾發光環、六座水晶座"""
    k = Kit()
    n = (84, 42, 18)[lod]
    for y in (-5.5, 5.5) if lod < 2 else ():
        k.arc([(rin + 1, y - 2), (rin, y), (rin + 1, y + 2), (rin + 6, y + 2), (rin + 7, y), (rin + 6, y - 2)], 0, 2 * np.pi, n, GOLD, 0.6, True)
    if lod == 2:
        k.arc([(rin, -7), (rin, 7), (rin + 7, 7), (rin + 7, -7)], 0, 2 * np.pi, n, GOLD, 0.6, True)
    k.arc([(rin + 2, -3), (rin + 2, 3), (rin + 4.5, 3), (rin + 4.5, -3)] if lod < 2 else [(rin - 1, -2), (rin - 1, 2), (rin + 1, 0)], 0, 2 * np.pi, n, GLOW, 0.4, True)
    for i in range(12):
        R = rot('y', i * np.pi / 6)
        big = i % 2 == 0
        if lod == 2 and not big:
            continue
        k.box(R @ np.array([0, 0, rin + 6]), (16 if big else 7, 19, 14 if big else 10), R, 2 if lod == 0 else 0, STONE, 0.5)
        if big:
            k.box(R @ np.array([0, 0, rin + 24]), (9, 9, 24), R, 1.5 if lod == 0 else 0, STONE, 0.6, 0.35)
            k.lathe([(0.1, -6), (3.6, 0), (0.1, 10)], 6 if lod < 2 else 4, R @ np.array([0, 0, rin + 44]), GLOW, 0.5, R=R)
    return k.finish()


def spire(lod=0, seed=3, h=150.0):
    """尖塔：分節塔身、拱窗、挑簷、鎏金尖頂"""
    k = Kit()
    n = (16, 10, 6)[lod]
    r = h * 0.085
    k.lathe([(r * 1.7, -h * 0.10), (r * 1.6, 0), (r * 1.25, h * 0.03), (r * 1.18, h * 0.05)], n)
    z, levels = h * 0.05, 4
    for i in range(levels):
        L = h * (0.20 - 0.022 * i)
        ra, rb = r * (1.08 - 0.17 * i), r * (0.96 - 0.17 * i)
        k.lathe([(ra, z), (rb, z + L)], n, tone=0.4 + 0.08 * i)
        if lod < 2:
            k.lathe([(rb * 1.02, z + L - 1.5), (rb * 1.36, z + L + 1.6), (rb * 1.36, z + L + 3.0), (rb * 1.05, z + L + 3.6)], n, tone=0.65)
            k.lathe([(rb * 1.39, z + L + 1.9), (rb * 1.39, z + L + 2.6)], n, mask=GOLD)
        m = 6 if lod == 0 else 3
        if lod < 2:
            for j in range(m):
                a = j * 2 * np.pi / m + 0.3 * i
                rm = (ra + rb) / 2
                Rz = rot('z', a)
                wh, ww = L * 0.46, rm * 0.34
                k.box(Rz @ np.array([rm * 0.985, 0, z + L * 0.46]), (rm * 0.10, ww, wh), Rz, 0, GLOW, 0.25)
                if lod == 0:
                    for s in (-1, 1):
                        k.box(Rz @ np.array([rm * 1.02, s * ww * 0.62, z + L * 0.46]), (rm * 0.16, ww * 0.22, wh * 1.06), Rz, 0, STONE, 0.7)
                    for s in (-1, 1):
                        k.box(Rz @ np.array([rm * 1.02, s * ww * 0.33, z + L * 0.46 + wh * 0.60]), (rm * 0.16, ww * 0.86, ww * 0.2), Rz @ rot('x', -s * 0.75), 0, STONE, 0.7)
        z += L + 3.0
    k.lathe([(r * 0.66, z), (r * 0.80, z + h * 0.012), (r * 0.42, z + h * 0.08), (r * 0.17, z + h * 0.17), (0.12, z + h * 0.30)], n, mask=GOLD, tone=0.4)
    k.lathe([(0.1, 0), (r * 0.15, h * 0.02), (0.1, h * 0.055)], 6 if lod < 2 else 4, (0, 0, z + h * 0.30), GLOW, 0.5)
    if lod < 2:
        for j in range(4):
            Rz = rot('z', j * np.pi / 2 + 0.4)
            k.box(Rz @ np.array([r * 1.62, 0, h * 0.075]), (r * 0.34, r * 0.34, h * 0.20), Rz, 0.8 if lod == 0 else 0, STONE, 0.45, 0.6)
            k.box(Rz @ np.array([r * 1.62, 0, h * 0.20]), (r * 0.26, r * 0.26, h * 0.06), Rz, 0, GOLD, 0.5, 0.05)
    return k.finish()


def sanctuary(lod=0):
    """天穹聖殿：三階圓台、16 柱列與殘缺環樑、中央水晶祭壇、四道長階"""
    k = Kit()
    rng = np.random.default_rng(31)
    n = (56, 28, 12)[lod]
    for i, (r, z0, z1) in enumerate([(92, -26, 4), (82, 3, 9), (72, 8, 14)]):
        k.lathe([(r, z0), (r, z1 - 1.2), (r - 1.2, z1)], n, tone=0.42 + 0.08 * i)
        if lod < 2:
            k.lathe([(r + 0.35, z1 - 3.0), (r + 0.35, z1 - 2.1)], n, mask=GOLD)
    m = 16
    for i in range(m):
        a = i * 2 * np.pi / m
        c = np.array([np.cos(a) * 60, np.sin(a) * 60, 14])
        broken = i in (5, 6, 11)
        H = 44 * (rng.uniform(0.3, 0.62) if broken else 1)
        if lod < 2:
            k.box(c + [0, 0, 2], (10, 10, 4), rot('z', a), 0.6 if lod == 0 else 0)
        k.lathe([(3.9, 3.5), (3.5, 7), (3.0, H - 4), (3.4, H - 2.5)] if lod < 2 else [(3.9, 0), (3.2, H)], (12, 8, 4)[lod], c, tone=0.6)
        if not broken and lod < 2:
            k.box(c + [0, 0, H - 0.5], (9.5, 9.5, 4), rot('z', a), 0.5 if lod == 0 else 0, tone=0.65)
            if lod < 2:
                k.box(c + [0, 0, H - 2.9], (8, 8, 0.9), rot('z', a), 0, GOLD)
    R90 = rot('x', np.pi / 2)
    for i in range(m):
        if i in (5, 6, 4, 11, 10):
            continue
        a0, a1 = i * 2 * np.pi / m, (i + 1) * 2 * np.pi / m
        q = Kit()
        q.arc([(55, 0), (65, 0), (66, 5), (66, 8), (55, 8)], a0 - 0.02, a1 + 0.02, 3 if lod == 0 else 1, STONE, 0.6)
        if lod < 2:
            q.arc([(66, 5.4), (66.6, 5.4), (66.6, 6.8), (66, 6.8)], a0, a1, 3 if lod == 0 else 1, GOLD, 0.5)
        # arc 位於 xz 平面：轉到水平面，並讓角度與柱位一致
        P = [np.stack([v[:, 2], v[:, 0], v[:, 1] + 14 + 44 + 1.4], 1) for v in q.p]
        q.p = P
        k.merge(q)
    # 中央祭壇
    k.lathe([(26, 13), (26, 17), (20, 18.5), (20, 21), (13, 22.5), (11, 27)], (32, 16, 8)[lod], tone=0.55)
    k.lathe([(20.3, 18.9), (20.3, 20.2)], (32, 16, 8)[lod], mask=GOLD)
    if lod == 0:
        for i in range(12):
            a = i * np.pi / 6
            rune(k, rng, (np.cos(a) * 42, np.sin(a) * 42, 14.1), (-np.sin(a), np.cos(a), 0), (-np.cos(a), -np.sin(a), 0), (0, 0, 1), 9, 0.4)
    k.lathe([(48.5, 13.9), (48.5, 14.3), (50, 14.3), (50, 13.9)], n, mask=GLOW, tone=0.3) if lod < 2 else None
    # 四道長階
    st = (12, 5, 1)[lod]
    for j in range(4):
        Rz = rot('z', j * np.pi / 2)
        for s in range(st):
            z1 = 13.5 * (1 - s / st)
            x0 = 70 + 34 * s / st
            k.box(Rz @ np.array([x0 + 17 / st + 1, 0, z1 / 2 - 12]), (34 / st + 2, 22, z1 + 24), Rz, 0, STONE, 0.5)
        for s in (-1, 1):
            k.box(Rz @ np.array([100, s * 14, 2]), (7, 7, 30), Rz, 0.8 if lod == 0 else 0, STONE, 0.6, 0.75)
            k.lathe([(0.1, 0), (2.4, 4.5), (0.1, 11)], 6 if lod < 2 else 3, Rz @ np.array([100, s * 14, 19]), GLOW, 0.5)
    return k.finish()


def arch(lod=0):
    """殘破石拱（高約 60 m），散落各島"""
    k = Kit()
    rng = np.random.default_rng(8)
    n = (16, 9, 5)[lod]
    for s in (-1, 1):
        k.box((s * 26, 0, 12), (15, 17, 48), None, 1.6 if lod == 0 else 0, STONE, 0.45, 0.86)
        k.box((s * 26, 0, 37), (17, 18, 5), None, 1 if lod == 0 else 0, STONE, 0.6)
    q = Kit()
    q.arc([(20, -7), (20, 7), (33, 7), (33, -7)][::-1], -np.pi / 2, np.pi * 0.30, n, STONE, 0.5)
    if lod < 2:
        q.arc([(33, -7.6), (33, 7.6), (35, 7.6), (35, -7.6)][::-1], -np.pi / 2, np.pi * 0.27, n, GOLD, 0.5)
    k.merge(q, t=(0, 0, 39))
    if lod == 0:
        for s in (-1, 1):
            for j in range(3):
                rune(k, rng, (s * 26, -7.6, 8 + 9 * j), (1, 0, 0), (0, 0, 1), (0, -1, 0), 7, 2.4)
    for i in range(5 if lod < 2 else 2):
        k.box((rng.uniform(10, 46), rng.uniform(-22, 22), 1), rng.uniform(6, 13, 3), rot('z', rng.uniform(0, 3)) @ rot('x', rng.uniform(-0.6, 0.6)), 0.8 if lod == 0 else 0, STONE, rng.uniform(0.3, 0.7))
    return k.finish()


def bridge(p0, p1, lod=0, width=15.0):
    """拱形石橋（世界座標，p0、p1 為兩端橋面中心）：橋面、欄杆、倒掛石墩與燈柱"""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    d = p1 - p0
    L = np.hypot(d[0], d[1])
    yaw = np.arctan2(d[1], d[0])
    Rz = rot('z', yaw)
    k = Kit()
    rng = np.random.default_rng(int(L))
    n = max(4, int(L / (7 if lod == 0 else 16 if lod == 1 else 60)))
    s = np.linspace(-0.03, 1.03, n + 1)
    rise = L * 0.10
    zc = p0[2] + d[2] * s + rise * 4 * s * (1 - s)

    def put(x, y, z):
        return p0 * [1, 1, 0] + Rz @ np.array([x, y, 0]) + [0, 0, z]
    # 橋面與拱肋：截面沿 s 掃掠，拱腹在兩端加深
    rows = []
    for si, z in zip(s, zc):
        dep = 6 + L * 0.16 * (2 * abs(si - 0.5)) ** 2.4
        for y, zz in ((-width / 2, z), (width / 2, z), (width / 2, z - 3), (width * 0.36, z - dep), (-width * 0.36, z - dep), (-width / 2, z - 3)):
            rows.append(put(si * L, y, zz))
    f = []
    for i in range(n):
        f += [(i * 6 + j, i * 6 + (j + 1) % 6, (i + 1) * 6 + (j + 1) % 6, (i + 1) * 6 + j)[::-1] for j in range(6)]
    f += [tuple(range(6)), tuple(range(n * 6, n * 6 + 6))[::-1]]
    k.add(rows, f, STONE, 0.5)
    for y in (-1, 1):
        rr = []
        for si, z in zip(s, zc):
            yy = y * (width / 2 - 0.7)
            rr += [put(si * L, yy - 0.7, z), put(si * L, yy + 0.7, z), put(si * L, yy + 0.7, z + 3), put(si * L, yy - 0.7, z + 3)]
        f = []
        for i in range(n):
            f += [(i * 4 + j, i * 4 + (j + 1) % 4, (i + 1) * 4 + (j + 1) % 4, (i + 1) * 4 + j)[::-1] for j in range(4)]
        k.add(rr, f, STONE, 0.62)
        if lod < 2:
            m = max(3, int(L / 26))
            for i in range(m + 1):
                si = i / m
                z = p0[2] + d[2] * si + rise * 4 * si * (1 - si)
                k.box(put(si * L, y * (width / 2 + 0.4), z + 4), (3.4, 3.4, 14), Rz, 0.5 if lod == 0 else 0, STONE, 0.6, 0.8)
                k.lathe([(0.1, 0), (1.5, 2.6), (0.1, 6)], 6, put(si * L, y * (width / 2 + 0.4), z + 11.4), GLOW, 0.4)
    return k.finish()


def crystals(seed, lod=0):
    """水晶簇（高約 1，遊戲端縮放）：六角柱＋斜尖頂；遮罩 b＝由基部到尖端的發光量"""
    k = Kit()
    rng = np.random.default_rng(seed)
    cnt = (9, 4, 2)[lod]
    for i in range(cnt):
        L = 1.0 if i == 0 else rng.uniform(0.35, 0.8)
        r = L * rng.uniform(0.09, 0.14)
        a, t = rng.uniform(0, 6.283), 0 if i == 0 else rng.uniform(0.25, 0.95)
        R = rot('z', a) @ rot('y', t) @ rot('z', rng.uniform(0, 1))
        base = np.array([np.cos(a), np.sin(a), 0]) * (0 if i == 0 else rng.uniform(0.05, 0.16)) - [0, 0, 0.08]
        n = 6 if lod < 2 else 3
        ang = np.arange(n) * 2 * np.pi / n + rng.normal(0, 0.1, n)
        rad = r * rng.uniform(0.85, 1.15, n)
        tip = np.array([rng.uniform(-0.3, 0.3) * r, rng.uniform(-0.3, 0.3) * r, L])
        sh = L * rng.uniform(0.70, 0.84)
        v = [(rad[j] * 0.8 * np.cos(x), rad[j] * 0.8 * np.sin(x), 0) for j, x in enumerate(ang)]
        v += [(rad[j] * np.cos(x), rad[j] * np.sin(x), sh + rng.uniform(-0.06, 0.06) * L) for j, x in enumerate(ang)]
        v += [tuple(tip)]
        f = [(j, (j + 1) % n, n + (j + 1) % n, n + j) for j in range(n)] + [(n + j, n + (j + 1) % n, 2 * n) for j in range(n)]
        v = np.array(v) @ R.T + base
        k.add(v, f, (0, 0, 0.5), rng.uniform(0, 1))
        k.m[-1][:, 2] = np.concatenate([np.full(n, 0.95), np.full(n, 0.35), [0.75]])
    return k.finish(crease=12)


def rock(seed, lod=0):
    """碎岩（半徑約 1）"""
    import trimesh
    s = trimesh.creation.icosphere(subdivisions=(3, 2, 1)[lod])
    v, t = np.asarray(s.vertices), np.asarray(s.faces)
    rng = np.random.default_rng(seed)
    o = rng.uniform(0, 50, 3)
    d = 1 + 0.42 * fbm(v[:, 0] * 1.1 + o[0], v[:, 1] * 1.1, v[:, 2] * 0.8 + o[2], seed, 3) - 0.24 * ridged(v[:, 0] * 1.7, v[:, 1] * 1.7 + o[1], v[:, 2] * 0.7, seed + 1, 2)
    p = v * d[:, None] * np.array([1, 0.82, 1.0])
    # 上平下尖
    p[:, 2] = np.where(p[:, 2] > 0, p[:, 2] * 0.45, p[:, 2] * 1.35)
    lo = p[:, 2] < 0
    p[lo, :2] *= (1 - 0.55 * np.clip(-p[lo, 2:3] / 1.4, 0, 1))
    n = np.zeros_like(p)
    fn = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
    for i in range(3):
        np.add.at(n, t[:, i], fn)
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    m = np.zeros((len(p), 4))
    m[:, 0] = np.clip((n[:, 2] - 0.45) * 2.2, 0, 1)
    m[:, 3] = rng.uniform(0.2, 0.8)
    return p.astype(F), n.astype(F), t.astype(np.uint32), m.astype(F)


def light_wing():
    """光羽：成群飛行的發光生物（翼展 1），遊戲端以著色器拍翅"""
    pts = [(0, 0.34, 0), (0.05, 0.05, 0.02), (0, -0.30, 0), (-0.05, 0.05, 0.02), (0, -0.75, 0.0)]
    v = list(pts)
    f = [(0, 3, 1), (3, 2, 1), (3, 4, 2)]
    for s in (1, -1):
        b = len(v)
        v += [(s * 0.04, 0.16, 0), (s * 0.24, 0.20, 0.01), (s * 0.5, 0.02, 0), (s * 0.26, -0.03, 0), (s * 0.04, -0.12, 0)]
        q = [(b, b + 1, b + 3), (b, b + 3, b + 4), (b + 1, b + 2, b + 3)]
        f += q if s < 0 else [x[::-1] for x in q]
    k = Kit()
    k.add(v, f, GLOW, 0.5, solid=False)
    p, n, t, m = k.finish(80)
    m[:, 0] = np.clip(np.abs(p[:, 0]) * 2, 0, 1)
    return p, n, t, m
