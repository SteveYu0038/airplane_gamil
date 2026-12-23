"""天鯨：以距離場融合身軀、胸鰭、尾鰭與背脊帆，頭朝 +y，體長約 180 m。"""
import numpy as np
from scipy import ndimage
from skimage import measure
import fast_simplification

from noise import F, fbm, smin, smooth


def _wing(X, Y, Z, root, tip, sweep, chord0, chord1, th, curl):
    """薄翼片：沿翼展內插翼弦與厚度，回傳正值在內的近似距離"""
    span = tip[0] - root[0]
    t = np.clip((X - root[0]) / span, 0, 1)
    yc = root[1] + (tip[1] - root[1]) * t + sweep * t * t
    zc = root[2] + (tip[2] - root[2]) * t + curl * t * t
    ch = chord0 + (chord1 - chord0) * t ** 0.8
    ch = ch * np.sqrt(np.clip(1 - t ** 6, 0.0, 1))
    u = (Y - yc) / np.maximum(ch, 1e-3)
    prof = np.sqrt(np.clip(1 - np.clip(u, -1, 1) ** 2, 0, 1))
    thick = (th * (1 - 0.86 * t) + 0.45) * prof
    dz = thick - np.abs(Z - zc)
    dy = (1 - np.abs(u)) * ch
    dx = np.minimum(X - root[0] + 8, tip[0] - X)
    return np.minimum(np.minimum(dz, dy * 0.6), dx)


def build(lods=(15000, 5000, 1500)):
    h = 0.92
    xs = np.arange(-1.2, 88, h, F)
    ys = np.arange(-108, 92, h * 1.35, F)
    zs = np.arange(-34, 44, h, F)
    X, Y, Z = np.meshgrid(xs, ys, zs, indexing='ij')
    # 身軀：半寬、半高、中心線
    sy = np.array([-98, -88, -70, -45, -15, 15, 40, 58, 70, 79, 85.0])
    hw = np.array([0.6, 2.2, 4.4, 8.6, 14.6, 18.2, 18.6, 16.4, 13.0, 8.2, 1.2])
    hh = np.array([0.8, 3.0, 5.0, 8.6, 13.4, 16.2, 15.6, 12.8, 9.4, 5.6, 0.9])
    zc = np.array([7.0, 6.0, 4.0, 1.8, 0.2, -0.6, -0.6, -0.4, 0.4, 1.4, 2.4])
    from scipy.interpolate import PchipInterpolator as P
    y1 = np.clip(ys, -98, 85)
    W, H, C = P(sy, hw)(y1)[None, :, None], P(sy, hh)(y1)[None, :, None], P(sy, zc)(y1)[None, :, None]
    dz = Z - C
    H2 = np.where(dz > 0, H * 0.92, H * 1.06)
    q = ((np.abs(X) / W) ** 2.25 + (np.abs(dz) / H2) ** 2.25) ** (1 / 2.25)
    f = (1 - q) * np.minimum(W, H) - np.maximum(0, np.abs(Y + 6.5) - 91.5) * 1.0
    # 喉腹褶
    belly = smooth(0.15, 0.5, -dz / H) * smooth(-28, 8, Y) * smooth(80, 62, Y)
    f = f + belly * 0.85 * np.cos(np.arctan2(X, -dz) * 26)
    # 嘴線與眼眶
    lip = np.exp(-((dz - 1.2 - 0.085 * (70 - Y)) / 0.9) ** 2) * smooth(32, 42, Y)
    f = f - 0.9 * lip
    eye = np.sqrt((X - 15.4) ** 2 + (Y - 41) ** 2 + (dz + 4.6) ** 2)
    f = np.maximum(f, 2.4 - eye)
    k = 2.6
    # 胸鰭：寬大如翼；第二對為小鰭；尾鰭與背帆
    f = -smin(-f, -_wing(X, Y, Z, (12, 22, -5), (84, -14, 4), -22, 15, 2.6, 3.2, 7), k)
    f = -smin(-f, -_wing(X, Y, Z, (8, -34, 0), (32, -58, 1), -8, 7.5, 1.4, 1.7, 3), k * 0.7)
    f = -smin(-f, -_wing(X, Y, Z, (1, -90, 6.4), (36, -97, 9), -7, 8.8, 1.6, 1.9, 3), k * 0.7)
    t = np.clip((Z - 8) / 26, 0, 1)
    fin = np.minimum(np.minimum(0.55 + 1.2 * (1 - t) - np.abs(X), (13 * (1 - t) ** 0.7 + 1.0 - np.abs(Y + 8 + 26 * t ** 1.4)) * 0.6), Z - 8 + 6)
    f = -smin(-f, -fin, 1.6)
    f = f + 0.25 * fbm(X / 7, Y / 7, Z / 7, 3, 2)
    # 只算右半，對映左半
    f = np.concatenate([f[:0:-1], f], 0) if abs(xs[0]) < 1e-6 else f
    i0 = int(np.argmin(np.abs(xs)))
    f = f[i0:]
    full = np.concatenate([f[:0:-1], f], 0)
    x0 = -(f.shape[0] - 1) * h
    v, tr, _, _ = measure.marching_cubes(full.astype(F), 0.0)
    grad = np.stack(np.gradient(ndimage.gaussian_filter(full.astype(F), 0.7), h, h * 1.35, h), -1)

    def normals(p):
        c = np.stack([(p[:, 0] - x0) / h, (p[:, 1] - ys[0]) / (h * 1.35), (p[:, 2] - zs[0]) / h])
        n = np.stack([ndimage.map_coordinates(grad[..., i], c, order=1, mode='nearest') for i in range(3)], -1)
        return (-n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)).astype(F)
    v = v * [h, h * 1.35, h] + [x0, ys[0], zs[0]]
    nf = np.cross(v[tr[:, 1]] - v[tr[:, 0]], v[tr[:, 2]] - v[tr[:, 0]])
    if (nf * normals(v[tr[:, 0]])).sum() < 0:
        tr = tr[:, ::-1]
    v, tr = np.ascontiguousarray(v, F), np.ascontiguousarray(tr, np.int32)
    out = []
    for target in lods:
        vv, tt = fast_simplification.simplify(v, tr, target_count=target)
        vv = np.asarray(vv, F)
        n = normals(vv)
        # 遮罩：r＝腹部淺色、g＝眼、b＝發光斑紋、a＝鰭膜
        cz = np.interp(vv[:, 1], sy, zc)
        hz = np.interp(vv[:, 1], sy, hh)
        ax = np.abs(vv[:, 0])
        wx = np.interp(vv[:, 1], sy, hw)
        out_w = np.clip((ax - wx * 1.05) / 14, 0, 1)
        m = np.zeros((len(vv), 4), F)
        m[:, 0] = np.clip(0.5 - (vv[:, 2] - cz) / hz * 0.9 - 0.25, 0, 1) * (1 - out_w * 0.5)
        m[:, 1] = np.exp(-(((ax - 16) / 2.2) ** 2 + ((vv[:, 1] - 41) / 2.2) ** 2 + ((vv[:, 2] - cz + 4.6) / 2.2) ** 2))
        m[:, 3] = np.maximum(out_w, np.clip((vv[:, 2] - 15) / 14, 0, 1))
        out.append((vv, n, np.asarray(tt, np.uint32), m))
    return out
