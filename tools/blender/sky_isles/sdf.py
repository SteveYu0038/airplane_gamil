"""以膠囊體聯集產生樹幹、枝條等有機造型。"""
import numpy as np
from scipy import ndimage
from skimage import measure
import fast_simplification

from noise import F


def capsules(segs, h, pad, k, detail=None, lods=((1.0, 0),)):
    """segs：[(p0, p1, r0, r1)]，平滑聯集後取等值面；detail(X, Y, Z) 為附加位移（公尺，正值外凸）"""
    P = np.array([[*a, *b] for a, b, _, _ in segs], float)
    rm = max(max(s[2], s[3]) for s in segs)
    lo = np.minimum(P[:, :3], P[:, 3:]).min(0) - rm - pad
    hi = np.maximum(P[:, :3], P[:, 3:]).max(0) + rm + pad
    n = np.ceil((hi - lo) / h).astype(int) + 1
    ax = [lo[i] + h * np.arange(n[i]) for i in range(3)]
    acc = np.zeros(n, np.float64)
    cut = 6 * k
    for a, b, r0, r1 in segs:
        a, b = np.asarray(a, float), np.asarray(b, float)
        r = max(r0, r1) + cut
        i0 = np.maximum(((np.minimum(a, b) - r - lo) / h).astype(int), 0)
        i1 = np.minimum(((np.maximum(a, b) + r - lo) / h).astype(int) + 2, n)
        X, Y, Z = np.meshgrid(*(ax[i][i0[i]:i1[i]] for i in range(3)), indexing='ij')
        ab = b - a
        t = np.clip(((X - a[0]) * ab[0] + (Y - a[1]) * ab[1] + (Z - a[2]) * ab[2]) / max(ab @ ab, 1e-9), 0, 1)
        d = np.sqrt((X - a[0] - t * ab[0]) ** 2 + (Y - a[1] - t * ab[1]) ** 2 + (Z - a[2] - t * ab[2]) ** 2) - (r0 + (r1 - r0) * t)
        acc[i0[0]:i1[0], i0[1]:i1[1], i0[2]:i1[2]] += np.exp(-np.clip(d, -40 * k, cut) / k)
    f = k * np.log(np.maximum(acc, 1e-12))
    if detail is not None:
        X, Y, Z = np.meshgrid(*ax, indexing='ij')
        near = f > -4 * h
        dv = np.zeros_like(f)
        dv[near] = detail(X[near], Y[near], Z[near])
        f = f + dv
    v, t, _, _ = measure.marching_cubes(f, 0.0)
    grad = np.stack(np.gradient(ndimage.gaussian_filter(f, 0.6)), -1)

    def normals(p):
        c = ((p - lo) / h).T
        nn = np.stack([ndimage.map_coordinates(grad[..., i], c, order=1, mode='nearest') for i in range(3)], -1)
        return (-nn / np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9)).astype(F)

    v = v * h + lo
    nf = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    if (nf * normals(v[t[:, 0]])).sum() < 0:
        t = t[:, ::-1]
    v, t = np.ascontiguousarray(v, F), np.ascontiguousarray(t, np.int32)
    out = []
    for target in lods:
        vv, tt = fast_simplification.simplify(v, t, target_count=int(target)) if target < len(t) else (v, t)
        out.append((np.asarray(vv, F), normals(vv), np.asarray(tt, np.uint32)))
    return out
