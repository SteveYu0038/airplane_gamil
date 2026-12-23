"""逐頂點烘焙：環境遮蔽與三個時段（日間、黃昏、月光）的日照可見度。"""
import numpy as np
from embreex import rtcore_scene as rs
from embreex.mesh_construction import TriangleMesh
from numba import njit, prange

# 與遊戲 src/config 的時段光源方向一致，換成建模座標（x 東、y 北、z 上）
SUN = {'day': (0.62, 0.58, 0.52), 'dusk': (-0.66, 0.73, 0.16), 'moon': (0.35, -0.45, 0.62)}


class Scene:
    def __init__(self, parts):
        self.s = rs.EmbreeScene()
        self.keep = [TriangleMesh(self.s, np.asarray(v, np.float32)[np.asarray(t)]) for v, t in parts]
        self.balls = None

    def canopy(self, c, r, density):
        """樹冠以半透光球團近似，光線穿越越長越暗"""
        self.balls = (np.asarray(c, np.float64), np.asarray(r, np.float64), density)

    def clear(self, o, d):
        h = self.s.run(np.asarray(o, np.float32), np.asarray(d, np.float32), query='OCCLUDED') < 0
        k = h.astype(np.float32)
        if self.balls is not None:
            k *= np.exp(-chord(o.astype(np.float64), d.astype(np.float64), *self.balls[:2]) * self.balls[2])
        return k

    def bake(self, p, n, eps, rays=40, soft=0.05, sun_rays=5, seed=0, skip_canopy=False):
        """回傳 N×4：環境遮蔽、日間、黃昏、月光"""
        balls = self.balls
        if skip_canopy:
            self.balls = None
        rng = np.random.default_rng(seed)
        o = np.asarray(p + n * eps, np.float32)
        out = np.zeros((len(p), 4), np.float32)
        for i in range(rays):
            e = rng.normal(size=p.shape)
            e /= np.linalg.norm(e, axis=1, keepdims=True)
            d = e + n * 1.02
            d /= np.linalg.norm(d, axis=1, keepdims=True)
            out[:, 0] += self.clear(o, d)
        out[:, 0] /= rays
        for k, s in enumerate(SUN.values()):
            s = np.array(s) / np.linalg.norm(s)
            for i in range(sun_rays):
                d = s + rng.normal(0, soft, (len(p), 3))
                d /= np.linalg.norm(d, axis=1, keepdims=True)
                out[:, 1 + k] += self.clear(o, d)
            out[:, 1 + k] /= sun_rays
        self.balls = balls
        return out


@njit(parallel=True, fastmath=True, cache=True)
def chord(o, d, c, r):
    out = np.zeros(len(o))
    for i in prange(len(o)):
        s = 0.0
        for j in range(len(c)):
            x, y, z = c[j, 0] - o[i, 0], c[j, 1] - o[i, 1], c[j, 2] - o[i, 2]
            b = x * d[i, 0] + y * d[i, 1] + z * d[i, 2]
            q = r[j] * r[j] - (x * x + y * y + z * z - b * b)
            if q > 0:
                h = np.sqrt(q)
                t1 = b + h
                if t1 > 0:
                    s += t1 - max(b - h, 0.0)
        out[i] = s
    return out
