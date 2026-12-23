# 地標套件共用函式庫：貼圖產生、材質、幾何工具與中式屋頂產生器。
# 由 build_landmarks_north.py 等腳本匯入（bpy 5.x 純腳本，另需 numpy、shapely）。
# 座標：Blender +X 東、+Y 北、+Z 上；1 單位 = 1 m；各地標原點在地面錨點。
# 顏色一律以頂點色（COLOR_0）調色：貼圖為中性色，同一套材質可做出不同色系，遊戲端可依材質合併。
import bpy, math, os
import numpy as np

R1 = 1024
rng = np.random.default_rng(404)

# ---------------------------------------------------------------------------
# 貼圖（列 0 = UV v=0）
# ---------------------------------------------------------------------------
def noise(h, w, cells, seed):
    """可接縫的低頻雜訊（雙線性內插的週期格點）"""
    r = np.random.default_rng(seed); out = np.zeros((h, w), np.float32); amp = 1.0; tot = 0
    for c in cells:
        g = r.random((c, c), np.float32)
        y = np.arange(h) / h * c; x = np.arange(w) / w * c
        y0 = y.astype(int); x0 = x.astype(int); fy = (y - y0)[:, None]; fx = (x - x0)[None, :]
        fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
        a = g[np.ix_(y0 % c, x0 % c)]; b = g[np.ix_(y0 % c, (x0 + 1) % c)]
        d = g[np.ix_((y0 + 1) % c, x0 % c)]; e = g[np.ix_((y0 + 1) % c, (x0 + 1) % c)]
        out += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy); tot += amp; amp *= 0.55
    return out / tot

def nrm(hgt, k):
    dy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * 0.5; dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * 0.5
    n = np.dstack([-dx * k, -dy * k, np.ones_like(hgt)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    return (n * 0.5 + 0.5).astype(np.float32)

def uvgrid(h, w=None):
    w = w or h
    return np.meshgrid((np.arange(w) + 0.5) / w, (np.arange(h) + 0.5) / h)

def rgb(a, c=(1, 1, 1)): return np.dstack([a * c[0], a * c[1], a * c[2]]).astype(np.float32)

def tex_glass(R=R1):
    """玻璃帷幕：12 m × 8 m（8 格 1.5 m × 2 層 4 m）；層間板、豎梃、逐窗反光差異與夜間窗光"""
    U, V = uvgrid(R); fu = (U * 8) % 1; fv = (V * 2) % 1
    cu = (U * 8).astype(int); cv = (V * 2).astype(int)
    r = np.random.default_rng(11); tone = r.random((2, 8), np.float32)[cv, cu]; lit = (r.random((2, 8)) < 0.55)[cv, cu]
    mull = (fu < 0.05) | (fu > 0.95); span = fv < 0.22; bar = (np.abs(fv - 0.22) < 0.012) | (fv > 0.985) | (fv < 0.012)
    frame = mull | bar
    g = 0.60 + 0.16 * tone + 0.06 * (fv - 0.5)
    base = np.where(span, 0.52, g); base = np.where(frame, 0.82, base)
    bc = rgb(base, (0.92, 0.98, 1.0))
    ao = np.ones_like(base); rough = np.where(frame, 0.42, np.where(span, 0.35, 0.10 + 0.05 * tone)); met = np.where(frame, 0.7, 0.55)
    h = np.where(frame, 1.0, 0.0).astype(np.float32)
    blind = (r.random((2, 8), np.float32) * 0.5)[cv, cu]
    win = (~frame) & (~span) & lit & (fv < 1 - blind)
    warm = np.where((cu * 7 + cv * 3) % 5 == 0, 0.0, 1.0)
    em = np.dstack([np.where(win, 0.95, 0), np.where(win, 0.72 + 0.16 * (1 - warm), 0), np.where(win, 0.42 + 0.42 * (1 - warm), 0)]).astype(np.float32) * (0.45 + 0.4 * tone)[..., None]
    return bc, np.dstack([ao, rough, met]).astype(np.float32), nrm(h, 1.6), em

def tex_window(R=R1):
    """開窗牆面：12 m × 7 m（4 跨 × 2 層 3.5 m）；牆面中性白，頂點色決定牆色"""
    U, V = uvgrid(R); fu = (U * 4) % 1; fv = (V * 2) % 1; cu = (U * 4).astype(int); cv = (V * 2).astype(int)
    r = np.random.default_rng(12); lit = (r.random((2, 4)) < 0.5)[cv, cu]
    win = (np.abs(fu - 0.5) < 0.31) & (fv > 0.27) & (fv < 0.80)
    fr = win & ((np.abs(fu - 0.5) > 0.285) | (fv < 0.295) | (fv > 0.775) | (np.abs(fu - 0.5) < 0.012) | (np.abs(fv - 0.62) < 0.010))
    sill = (np.abs(fu - 0.5) < 0.35) & (fv > 0.235) & (fv <= 0.27); joint = (fv < 0.02) | (np.abs(fu) < 0.008)
    n = noise(R, R, (4, 16, 64), 3)
    base = 0.86 + 0.10 * (n - 0.5); base = np.where(joint, base * 0.86, base); base = np.where(sill, 0.97, base)
    base = np.where(win, 0.13 + 0.10 * (fv - 0.3), base); base = np.where(fr, 0.55, base)
    streak = noise(R, R, (24,), 9) ; base = np.where(~win & (fv < 0.24) & (np.abs(fu - 0.5) < 0.33), base * (0.93 + 0.05 * streak), base)
    rough = np.where(win & ~fr, 0.12, 0.82); met = np.where(win & ~fr, 0.35, 0.0)
    ao = np.where(win & (fv > 0.74), 0.6, 1.0)
    h = np.where(win & ~fr, 0.0, np.where(sill, 1.25, 1.0)).astype(np.float32)
    k = win & ~fr & lit
    em = np.dstack([np.where(k, 0.95, 0), np.where(k, 0.74, 0), np.where(k, 0.45, 0)]).astype(np.float32) * 0.75
    return rgb(base, (1, 0.995, 0.98)), np.dstack([ao, rough, met]).astype(np.float32), nrm(h, 2.2), em

def tex_redbrick(R=R1):
    """紅磚白飾帶立面（辰野式）：8 m × 5 m（2 跨 × 1 層）：拱窗、白色水平飾帶"""
    U, V = uvgrid(R); x = U * 8; y = V * 5; fx = (x % 4) - 2
    row = np.floor(y / 0.085); off = (row % 2) * 0.125; br = ((x + off) % 0.25 < 0.018) | (y % 0.085 < 0.014)
    n = noise(R, R, (8, 32), 5); idx = (np.floor((x + off) / 0.25).astype(int) * 13 + row.astype(int) * 7) % 11
    c = np.zeros((R, R, 3), np.float32); t = 0.86 + 0.022 * idx + 0.12 * (n - 0.5)
    c[...] = np.array([0.52, 0.20, 0.145], np.float32); c *= t[..., None]; c[br] = (0.60, 0.42, 0.35)
    white = ((y > 0.55) & (y < 0.80)) | ((y > 1.75) & (y < 1.95)) | ((y > 2.85) & (y < 3.05)) | (y > 4.55)
    arch = (np.abs(fx) < 0.85) & (y > 0.95) & (y < 3.05) | ((fx ** 2 + (y - 3.05) ** 2) < 0.85 ** 2) & (y >= 3.05)
    ring = (np.abs(fx) < 1.12) & (y > 0.80) & (y < 3.05) | ((fx ** 2 + (y - 3.05) ** 2) < 1.12 ** 2) & (y >= 3.05)
    vous = ring & ~arch & ((np.floor((np.arctan2(y - 3.05, fx) + 7) / 0.32) % 2 == 0) & (y > 3.05) | (y <= 3.05) & (np.abs((y % 0.6) - 0.3) < 0.13))
    stone = np.array([0.86, 0.83, 0.76], np.float32) * (0.94 + 0.12 * (n - 0.5))[..., None]
    m = (white & ~arch) | vous; c[m] = stone[m]
    fr = arch & ((np.abs(fx) > 0.76) | (np.abs(fx) < 0.05) | (np.abs(y - 2.35) < 0.05) | (y < 1.05) | (np.abs(y - 1.65) < 0.03))
    c[arch] = (0.10, 0.12, 0.14); c[fr] = (0.80, 0.78, 0.72)
    glass = arch & ~fr
    h = np.where(glass, -1.2, np.where(m, 0.8, 0.0)) + np.where(br & ~m & ~arch, -0.25, 0)
    orm = np.dstack([np.where(arch & (y > 3.4), 0.65, 1.0), np.where(glass, 0.15, 0.85), np.where(glass, 0.3, 0.0)]).astype(np.float32)
    lit = glass & (x < 4); em = np.dstack([np.where(lit, 0.95, 0), np.where(lit, 0.70, 0), np.where(lit, 0.38, 0)]).astype(np.float32) * 0.7
    return c, orm, nrm(h.astype(np.float32), 1.6), em

def tex_tile(R=R1):
    """筒瓦屋面：4 m × 4 m（10 壟，瓦長 0.4 m）；中性灰，頂點色決定琉璃顏色"""
    U, V = uvgrid(R); fu = (U * 10) % 1; fv = (V * 10) % 1
    tube = np.clip(1 - ((fu - 0.5) / 0.30) ** 2, 0, 1) ** 0.5; pan = np.abs(fu - 0.5) > 0.30
    n = noise(R, R, (6, 40), 7); idx = np.random.default_rng(8).random((10, 10), np.float32)[(V * 10).astype(int), (U * 10).astype(int)]
    b = 0.70 + 0.24 * tube + 0.10 * (idx - 0.5) + 0.10 * (n - 0.5); b = np.where(pan, b * 0.62, b); b = np.where(fv < 0.07, b * 0.72, b)
    h = tube + 0.22 * (1 - fv)
    return rgb(b), nrm(h.astype(np.float32), 5.0)

def tex_stone(R=512):
    """石材分格：6 m × 6 m（1.5 × 0.75 m）；中性白"""
    U, V = uvgrid(R); x = U * 6; y = V * 6; row = np.floor(y / 0.75); off = (row % 2) * 0.75
    j = (((x + off) % 1.5) < 0.03) | ((y % 0.75) < 0.03); n = noise(R, R, (5, 20, 90), 21)
    idx = np.random.default_rng(22).random((8, 5), np.float32)[row.astype(int) % 8, (np.floor((x + off) / 1.5).astype(int)) % 4]
    b = 0.88 + 0.07 * (idx - 0.5) + 0.10 * (n - 0.5); b = np.where(j, b * 0.74, b)
    return rgb(b, (1, 0.995, 0.985)), nrm(np.where(j, 0.0, 1.0).astype(np.float32) + 0.1 * n, 1.2)

def tex_paving(R=R1):
    """廣場鋪面：12 m × 12 m（1.2 m 方格、每 6 m 深色分割帶）；中性"""
    U, V = uvgrid(R); x = U * 12; y = V * 12
    j = ((x % 1.2) < 0.03) | ((y % 1.2) < 0.03); band = ((x % 6) < 0.6) | ((y % 6) < 0.6); n = noise(R, R, (3, 9, 60), 31)
    idx = np.random.default_rng(32).random((10, 10), np.float32)[(y / 1.2).astype(int) % 10, (x / 1.2).astype(int) % 10]
    b = 0.80 + 0.07 * (idx - 0.5) + 0.14 * (n - 0.5); b = np.where(band, b * 0.91, b); b = np.where(j, b * 0.86, b)
    return rgb(b, (1, 0.985, 0.955))

def tex_panel(R=512):
    """金屬屋面板：4 m × 4 m（立縫每 0.5 m、橫接縫每 2 m）；中性"""
    U, V = uvgrid(R); fu = (U * 8) % 1; fv = (V * 2) % 1; s = (fu < 0.08); j = fv < 0.012; n = noise(R, R, (4, 24), 41)
    b = 0.84 + 0.10 * (n - 0.5); b = np.where(s, 1.0, b); b = np.where(j, 0.62, b)
    return rgb(b), nrm(np.where(s, 1.0, 0.0).astype(np.float32) - np.where(j, 0.5, 0), 2.0)

def tex_grass(R=512):
    n = noise(R, R, (6, 24, 110), 51); m = noise(R, R, (3, 9), 52)
    c = np.zeros((R, R, 3), np.float32); c[...] = (0.215, 0.31, 0.115); c *= (0.72 + 0.62 * n)[..., None]
    c[..., 0] *= 0.88 + 0.3 * m; return np.clip(c, 0, 1)

def tex_frieze(R=512, W=1024):
    """彩畫額枋與斗栱：4 m × 1.6 m；下半額枋（青綠金線），上半斗栱。貼圖自帶顏色"""
    U, V = uvgrid(R, W); c = np.zeros((R, W, 3), np.float32); blue = np.array([0.05, 0.17, 0.36]); green = np.array([0.03, 0.30, 0.24]); gold = np.array([0.83, 0.62, 0.20]); red = np.array([0.55, 0.09, 0.05])
    c[...] = blue; bay = (U * 2) % 1
    c[(np.abs(bay - 0.5) < 0.30)] = green; lens = (np.abs(bay - 0.5) / 0.30) ** 2 + ((V - 0.27) / 0.11) ** 2 < 1; c[lens] = red
    dot = ((bay - 0.5) ** 2 * 4 + (V - 0.27) ** 2) < 0.0022; c[dot] = gold
    for a in (0.03, 0.13, 0.41, 0.50): c[np.abs(V - a) < 0.012] = gold
    c[(np.abs(np.abs(bay - 0.5) - 0.30) < 0.010) & (V < 0.5)] = gold
    low = V < 0.12; tri = np.abs(((U * 16) % 1) - 0.5) * 2; c[low & (tri > V / 0.12)] = green; c[low & (tri <= V / 0.12)] = blue * 1.3
    up = V > 0.52; f = (U * 8) % 1; v = (V - 0.52) / 0.48
    c[up] = np.array([0.16, 0.05, 0.03]); arm = up & (np.abs(f - 0.5) < 0.10 + 0.34 * (np.floor(v * 3) / 3 + 0.15)) & ((v * 3) % 1 > 0.30)
    alt = ((U * 8).astype(int) % 2) == 0; c[arm & alt] = blue * 1.35; c[arm & ~alt] = green * 1.25
    c[up & (np.abs((v * 3) % 1 - 0.30) < 0.05) & (np.abs(f - 0.5) < 0.42)] = gold * 0.95
    h = np.where(arm, 0.6 + v, 0.0).astype(np.float32)
    return c.astype(np.float32), nrm(h, 2.0)

def tex_lattice(R=512):
    """朱紅格扇門窗：6 m × 5 m（4 扇）；含夜間透光"""
    U, V = uvgrid(R); x = U * 4; fu = x % 1; c = np.zeros((R, R, 3), np.float32); c[...] = (0.40, 0.07, 0.045)
    pane = (np.abs(fu - 0.5) < 0.40) & (V > 0.36) & (V < 0.93); g = pane & (((fu * 10) % 1 < 0.22) | ((V * 26) % 1 < 0.22))
    c[pane] = (0.20, 0.13, 0.08); c[g] = (0.52, 0.13, 0.07); low = (np.abs(fu - 0.5) < 0.36) & (V > 0.06) & (V < 0.30); c[low] = (0.48, 0.09, 0.05)
    edge = low & ((np.abs(np.abs(fu - 0.5) - 0.34) < 0.015) | (np.abs(V - 0.075) < 0.010) | (np.abs(V - 0.285) < 0.010)); c[edge] = (0.80, 0.60, 0.20)
    k = pane & ~g; em = np.dstack([k * 1.0, k * 0.68, k * 0.32]).astype(np.float32) * 0.6
    return c, em

IM = {}
def save(name, arr, noncolor, tex_dir, blend):
    h, w = arr.shape[:2]; a = np.ones((h, w, 4), np.float32); a[..., :3] = np.clip(arr, 0, 1)
    im = bpy.data.images.new(name, w, h, alpha=False)
    if noncolor: im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(a.ravel()); im.filepath_raw = os.path.join(tex_dir, name + '.png'); im.file_format = 'PNG'; im.save()
    im.filepath = '//' + os.path.relpath(os.path.join(tex_dir, name + '.png'), os.path.dirname(os.path.abspath(blend)))
    IM[name] = im; return im

# 材質索引與世界尺寸 UV（公尺／貼圖格）
NAMES = ['Plain', 'Metal', 'Glass', 'Window', 'RedBrick', 'Tile', 'Stone', 'Paving', 'Panel', 'Grass', 'Frieze', 'Lattice', 'Water', 'Light', 'Beacon', 'Gloss']
PLAIN, METAL, GLASS, WINDOW, BRICK, TILE, STONE, PAVE, PANEL, GRASS, FRIEZE, LATTICE, WATER, LIGHT, BEACON, GLOSS = range(16)
UVS = {GLASS: (12, 8), WINDOW: (12, 7), BRICK: (8, 5), TILE: (4, 4), STONE: (6, 6), PAVE: (12, 12), PANEL: (4, 4), GRASS: (14, 14), FRIEZE: (4, 1.6), LATTICE: (6, 5)}
MATS = []

def setup(blend, tex_dir):
    os.makedirs(tex_dir, exist_ok=True)
    for coll in (bpy.data.objects, bpy.data.collections, bpy.data.materials, bpy.data.images, bpy.data.meshes):
        for o in list(coll): coll.remove(o)
    P = 'T_LMK_'
    def put(tag, arrs, kinds):
        for a, kd in zip(arrs, kinds): save(P + tag + '_' + kd, a, kd in ('ORM', 'Normal'), tex_dir, blend)
    put('Glass', tex_glass(), ('BaseColor', 'ORM', 'Normal', 'Emission')); put('Window', tex_window(), ('BaseColor', 'ORM', 'Normal', 'Emission'))
    put('RedBrick', tex_redbrick(), ('BaseColor', 'ORM', 'Normal', 'Emission')); put('Tile', tex_tile(), ('BaseColor', 'Normal')); put('Stone', tex_stone(), ('BaseColor', 'Normal'))
    put('Paving', (tex_paving(),), ('BaseColor',)); put('Panel', tex_panel(), ('BaseColor', 'Normal')); put('Grass', (tex_grass(),), ('BaseColor',))
    put('Frieze', tex_frieze(), ('BaseColor', 'Normal')); put('Lattice', tex_lattice(), ('BaseColor', 'Emission'))
    def mat(tag, metal=0.0, rough=0.6, emit=None, k=1.0, col=(1, 1, 1)):
        m = bpy.data.materials.new('M_LMK_' + tag); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
        def tx(kd):
            im = IM.get(P + tag + '_' + kd)
            if not im: return None
            t = nt.nodes.new('ShaderNodeTexImage'); t.image = im; return t.outputs['Color']
        c = tx('BaseColor'); o = tx('ORM'); n = tx('Normal'); e = tx('Emission')
        if c: nt.links.new(c, b.inputs['Base Color'])
        if o:
            s = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(o, s.inputs['Color']); nt.links.new(s.outputs['Green'], b.inputs['Roughness']); nt.links.new(s.outputs['Blue'], b.inputs['Metallic'])
        if n:
            nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(n, nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
        if e: nt.links.new(e, b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1.0
        if emit: b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = k
        MATS.append(m)
    MATS.clear()
    for tag, kw in [('Plain', dict(rough=0.75)), ('Metal', dict(metal=0.75, rough=0.35)), ('Glass', {}), ('Window', {}), ('RedBrick', {}), ('Tile', dict(rough=0.38)), ('Stone', dict(rough=0.78)),
                    ('Paving', dict(rough=0.85)), ('Panel', dict(metal=0.55, rough=0.42)), ('Grass', dict(rough=0.95)), ('Frieze', dict(rough=0.6)), ('Lattice', dict(rough=0.55)),
                    ('Water', dict(rough=0.08, metal=0.1)), ('Light', dict(rough=0.5, emit=(1.0, 0.78, 0.45), k=1.0)), ('Beacon', dict(rough=0.5, emit=(1.0, 0.08, 0.03), k=3.0, col=(1, 0.12, 0.06))), ('Gloss', dict(rough=0.22, metal=0.15))]:
        mat(tag, **kw)

# ---------------------------------------------------------------------------
# 幾何
# ---------------------------------------------------------------------------
def srgb(h):
    if isinstance(h, str):
        h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    else: c = h
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)
_cc = {}
def col(h):
    if h not in _cc: _cc[h] = srgb(h)
    return _cc[h]

def rect(w, d, cx=0, cy=0): return [(cx - w / 2, cy - d / 2), (cx + w / 2, cy - d / 2), (cx + w / 2, cy + d / 2), (cx - w / 2, cy + d / 2)]
def ngon(n, r, cx=0, cy=0, a0=0.0, ry=None): return [(cx + r * math.cos(a0 + i * 2 * math.pi / n), cy + (ry or r) * math.sin(a0 + i * 2 * math.pi / n)) for i in range(n)]
def ccw(P): return P if sum(P[i][0] * P[(i + 1) % len(P)][1] - P[(i + 1) % len(P)][0] * P[i][1] for i in range(len(P))) > 0 else P[::-1]
def offset(P, d):
    from shapely.geometry import Polygon
    q = Polygon(P).buffer(d, join_style=2)
    if q.geom_type != 'Polygon': q = max(q.geoms, key=lambda g: g.area)
    return ccw(list(q.exterior.coords)[:-1])

class K:
    """網格組裝器：一個地標一個 LOD 一份；at() 推入區域座標（平移＋繞 Z 旋轉，可巢狀）"""
    def __init__(self, lod=0):
        self.lod = lod; self.v = []; self.f = []; self.m = []; self.c = []; self.uv = []; self.s = []; self.stack = [(1.0, 0.0, 0.0, 0.0, 0.0)]
    # --- 座標框 ---
    class _At:
        def __init__(s, k, fr): s.k, s.fr = k, fr
        def __enter__(s): s.k.stack.append(s.fr); return s.k
        def __exit__(s, *a): s.k.stack.pop()
    def at(self, x=0, y=0, z=0, deg=0):
        c0, s0, X, Y, Z = self.stack[-1]; a = math.radians(deg); c, s = math.cos(a), math.sin(a)
        return K._At(self, (c0 * c - s0 * s, s0 * c + c0 * s, X + c0 * x - s0 * y, Y + s0 * x + c0 * y, Z + z))
    def w(self, p):
        c, s, X, Y, Z = self.stack[-1]; return (X + c * p[0] - s * p[1], Y + s * p[0] + c * p[1], Z + p[2])
    # --- 基本面 ---
    def mesh(self, pts, faces, mat, color='#ffffff', uvs=None, smooth=False, z0=None):
        """共用頂點的面組；uvs=None 時依各面方向以公尺投影（水平切線為 u、坡向為 v）"""
        base = len(self.v); self.v += [self.w(p) for p in pts]; cc = col(color) if isinstance(color, str) else color
        su, sv = UVS.get(mat, (4, 4))
        for fi, f in enumerate(faces):
            if uvs is not None: uv = [uvs[i] for i in f] if not isinstance(uvs[0], list) else uvs[fi]
            else:
                a, b, d = (np.array(pts[i], float) for i in (f[0], f[1], f[2])); n = np.cross(b - a, d - a)
                if len(f) > 3 and np.dot(n, n) < 1e-9: n = np.cross(np.array(pts[f[2]], float) - a, np.array(pts[f[3]], float) - a)
                L = math.sqrt(n @ n) or 1; n /= L; hz = math.hypot(n[0], n[1])
                if hz < 0.05: uv = [(pts[i][0] / su, pts[i][1] / sv) for i in f]
                else:
                    t = np.array([-n[1] / hz, n[0] / hz, 0]); bt = np.cross(n, t); o = z0 if z0 is not None else 0
                    uv = [((pts[i][0] * t[0] + pts[i][1] * t[1]) / su, ((pts[i][2] - o) if hz > 0.98 else (pts[i][0] * bt[0] + pts[i][1] * bt[1] + pts[i][2] * bt[2])) / sv) for i in f]
            self.f.append(tuple(base + i for i in f)); self.m.append(mat); self.c.append(cc); self.uv.append(uv); self.s.append(smooth)
    def quad(self, a, b, c, d, mat, color='#ffffff', uvs=None): self.mesh([a, b, c, d], [(0, 1, 2, 3)], mat, color, uvs)
    def poly(self, P, z, mat, color='#ffffff', holes=(), up=True):
        """水平多邊形（可含洞），以 shapely 限制三角化"""
        P = ccw([tuple(p) for p in P])
        if not holes: self.mesh([(x, y, z) for x, y in P], [tuple(range(len(P))) if up else tuple(range(len(P)))[::-1]], mat, color); return
        import shapely
        from shapely.geometry import Polygon
        idx = {}; pts = []; fs = []
        for t in shapely.constrained_delaunay_triangles(Polygon(P, holes)).geoms:
            q = ccw(list(t.exterior.coords)[:3]); q = q if up else q[::-1]; f = []
            for x, y in q:
                kk = (round(x, 3), round(y, 3))
                if kk not in idx: idx[kk] = len(pts); pts.append((x, y, z))
                f.append(idx[kk])
            fs.append(tuple(f))
        self.mesh(pts, fs, mat, color)
    def wall(self, P, z0, z1, mat, color='#ffffff', closed=True, fitv=False, P1=None, inward=False):
        """沿路徑的立面；fitv 時 v 由底到頂為 0～1（額枋、格扇），否則以 z0 起算公尺。P1 可給頂部路徑（斜牆）"""
        P1 = P1 or P; n = len(P); su, sv = UVS.get(mat, (4, 4)); d = 0.0
        for i in range(n if closed else n - 1):
            a, b = P[i], P[(i + 1) % n]; e, f = P1[i], P1[(i + 1) % n]; L = math.hypot(b[0] - a[0], b[1] - a[1])
            if L < 1e-3: continue
            if fitv: r = max(1, round(L / su)); u0, u1, v0, v1 = 0, r, 0, 1
            else: u0, u1, v0, v1 = d / su, (d + L) / su, 0, (z1 - z0) / sv
            q = [(a[0], a[1], z0), (b[0], b[1], z0), (f[0], f[1], z1), (e[0], e[1], z1)]; uv = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
            if inward: q = q[::-1]; uv = uv[::-1]
            self.quad(*q, mat, color, uv); d += L
    def prism(self, P, z0, z1, mat, color='#ffffff', top=None, topc=None, holes=(), fitv=False, bottom=False):
        P = ccw([tuple(p) for p in P]); self.wall(P, z0, z1, mat, color, fitv=fitv)
        for h in holes: self.wall(ccw([tuple(p) for p in h]), z0, z1, mat, color, inward=True)
        if top is not False: self.poly(P, z1, top if top is not None else mat, topc or color, holes)
        if bottom: self.poly(P, z0, mat, color, holes, up=False)
    def box(self, cx, cy, z0, w, d, h, mat=PLAIN, color='#ffffff', deg=0, top=None, topc=None, bottom=False):
        with self.at(cx, cy, 0, deg): self.prism(rect(w, d), z0, z0 + h, mat, color, top, topc, bottom=bottom)
    def loft(self, rings, mat, color='#ffffff', closed=True, smooth=True, cap0=False, cap1=False, uvm=None):
        """多圈 3D 點（同數量）放樣；uvm=(橫向公尺, 縱向公尺) 時以累計長度給 UV"""
        n = len(rings[0]); pts = [p for r in rings for p in r]; fs = []; uvs = [] if uvm else None; su, sv = uvm or (1, 1)
        if uvm:
            cu = []
            for r in rings:
                acc = [0.0]
                for i in range(n): acc.append(acc[-1] + math.dist(r[i], r[(i + 1) % n]))
                cu.append(acc)
            big = max(range(len(rings)), key=lambda i: cu[i][-1]); cv = [0.0]
            for j in range(1, len(rings)): cv.append(cv[-1] + sum(math.dist(rings[j][i], rings[j - 1][i]) for i in range(n)) / n)
        for j in range(len(rings) - 1):
            for i in range(n if closed else n - 1):
                k = (i + 1) % n; fs.append((j * n + i, j * n + k, (j + 1) * n + k, (j + 1) * n + i))
                if uvm: uvs.append([(cu[big][i] / su, cv[j] / sv), (cu[big][i + 1] / su, cv[j] / sv), (cu[big][i + 1] / su, cv[j + 1] / sv), (cu[big][i] / su, cv[j + 1] / sv)])
        self.mesh(pts, fs, mat, color, uvs, smooth)
        if cap0: self.mesh(rings[0], [tuple(range(n))[::-1]], mat, color)
        if cap1: self.mesh(rings[-1], [tuple(range(n))], mat, color)
    def cyl(self, cx, cy, z0, r0, h, mat=PLAIN, color='#ffffff', seg=12, r1=None, cap=True, smooth=True, a0=0.0):
        r1 = r0 if r1 is None else r1; seg = seg if self.lod == 0 else max(5, seg // 2)
        A = [(x, y, z0) for x, y in ngon(seg, r0, cx, cy, a0)]; B = [(x, y, z0 + h) for x, y in ngon(seg, max(r1, 1e-3), cx, cy, a0)]
        self.loft([A, B], mat, color, smooth=smooth, cap1=cap and r1 > 0.02, uvm=UVS.get(mat, (4, 4)))
    def lathe(self, cx, cy, prof, mat, color='#ffffff', seg=24, smooth=True, a0=0.0, ell=1.0):
        """旋轉體：prof = [(半徑, z)]；ell 為 y 向縮放（橢圓）"""
        seg = seg if self.lod == 0 else max(8, seg // 2)
        rings = [[(cx + max(r, 1e-3) * math.cos(a0 + i * 2 * math.pi / seg), cy + ell * max(r, 1e-3) * math.sin(a0 + i * 2 * math.pi / seg), z) for i in range(seg)] for r, z in prof]
        self.loft(rings, mat, color, smooth=smooth, uvm=UVS.get(mat, (4, 4)))
    def sphere(self, cx, cy, cz, r, mat=PLAIN, color='#ffffff', seg=24, rows=12, rz=None):
        rows = rows if self.lod == 0 else max(4, rows // 2)
        self.lathe(cx, cy, [(r * math.sin(math.pi * j / rows), cz - (rz or r) * math.cos(math.pi * j / rows)) for j in range(rows + 1)], mat, color, seg)
    def beam(self, a, b, w, h=None, mat=PLAIN, color='#ffffff', up=(0, 0, 1)):
        """兩點間方桿（斷面 w × h）"""
        a, b = np.array(a, float), np.array(b, float); d = b - a; L = np.linalg.norm(d)
        if L < 1e-6: return
        d /= L; h = h or w; s = np.cross(d, up); ns = np.linalg.norm(s)
        s = np.array([1.0, 0, 0]) if ns < 1e-3 else s / ns; t = np.cross(s, d)
        ring = lambda o: [tuple(o + s * x * w / 2 + t * y * h / 2) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        p = ring(a) + ring(b); self.mesh(p, [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (3, 2, 1, 0), (4, 5, 6, 7)], mat, color)
    def tube(self, pts, r, mat=PLAIN, color='#ffffff', seg=6):
        """沿折線的圓管（纜線、欄杆）"""
        P = [np.array(p, float) for p in pts]; rings = []; seg = seg if self.lod == 0 else 3
        for i, p in enumerate(P):
            d = P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]; d /= np.linalg.norm(d) or 1
            s = np.cross(d, (0, 0, 1)); ns = np.linalg.norm(s); s = np.array([1.0, 0, 0]) if ns < 1e-3 else s / ns; t = np.cross(s, d)
            rings.append([tuple(p + r * (math.cos(a) * s + math.sin(a) * t)) for a in (k * 2 * math.pi / seg for k in range(seg))])
        self.loft(rings, mat, color)
    def tree(self, x, y, z=0, h=8.0, r=3.0, color='#c3d3a0', trunk=True):
        """喬木：樹幹＋兩團樹冠"""
        if self.lod: self.lathe(x, y, [(0.1, z + h * 0.25), (r, z + h * 0.6), (0.1, z + h)], GRASS, color, 8); return
        if trunk: self.cyl(x, y, z, 0.25, h * 0.45, PLAIN, '#5b4632', 5, cap=False)
        j = (math.sin(x * 12.9 + y * 78.2) * 43758.5) % 1
        self.lathe(x, y, [(0.1, z + h * 0.28), (r * 0.85, z + h * 0.42), (r, z + h * 0.62), (r * 0.62, z + h * 0.86), (0.1, z + h)], GRASS, color, 8, a0=j * 3)
    # --- 輸出 ---
    def obj(self, name, collection):
        me = bpy.data.meshes.new(name); me.from_pydata(self.v, [], self.f)
        used = sorted(set(self.m)); remap = {o: i for i, o in enumerate(used)}
        for u in used: me.materials.append(MATS[u])
        me.polygons.foreach_set('material_index', [remap[m] for m in self.m]); me.polygons.foreach_set('use_smooth', self.s)
        uv = me.uv_layers.new(name='UVMap'); uv.data.foreach_set('uv', [x for f in self.uv for p in f for x in p])
        ca = me.color_attributes.new('Color', 'BYTE_COLOR', 'CORNER'); flat = np.array([(*c, 1.0) for c, f in zip(self.c, self.f) for _ in f], np.float32)
        ca.data.foreach_set('color', flat.ravel()); me.color_attributes.active_color = ca; me.color_attributes.render_color_index = 0
        me.validate(); me.update(); me.set_sharp_from_angle(angle=math.radians(38))
        o = bpy.data.objects.new(name, me); collection.objects.link(o); return o

def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)

# ---------------------------------------------------------------------------
# 中式屋頂與殿堂
# ---------------------------------------------------------------------------
def _prof(s, H, sag): return H * ((1 - sag) * s + sag * s * s)

def cn_roof(k, W, D, z, H, kind='hip', color='#d49a1e', ridge='#e0b23c', lift=None, sag=0.45, lr=None, s1=0.52, eave=0.5, gable='#8f1d14', soffit='#5e2015', flat=None):
    """中式屋頂：W（沿 X）× D 為簷口外緣尺寸、z 為簷口高、H 為屋頂高。
    kind：'hip' 廡殿（單簷四坡）、'xs' 歇山、'skirt' 下簷（圍繞上層，flat=(內寬, 內深)）、'pyr' 攢尖。角隅起翹 lift。"""
    lo = k.lod; nt = 10 if lo == 0 else 2; ns = 6 if lo == 0 else 2; lift = 0.09 * min(W, D) ** 0.8 if lift is None else lift
    hw, hd = W / 2, D / 2
    if kind == 'pyr': tw, td = 0.02, 0.02
    elif kind == 'skirt': tw, td = flat[0] / 2, flat[1] / 2
    elif kind == 'hip': tw, td = (lr / 2 if lr is not None else hw - hd * 0.82), 0.0
    else: tw, td = hw - hd * s1 + 0.0, hd * (1 - s1)               # 歇山下段收到山花位置
    Hs = H if kind != 'xs' else _prof(s1, H, sag)
    def edge(t):                                                # t∈[-1,1]：起翹量
        return lift * abs(t) ** 3.2
    def side(ax):                                               # ax=0：前後坡；1：左右坡
        for sg in (-1, 1):
            rows = []
            for j in range(ns + 1):
                s = j / ns; row = []
                for i in range(nt + 1):
                    t = -1 + 2 * i / nt; t = math.copysign(abs(t) ** 0.8, t)
                    a = (hw if ax == 0 else hd) * (1 - s) + (tw if ax == 0 else td) * s; b = (hd if ax == 0 else hw) * (1 - s) + (td if ax == 0 else tw) * s
                    zz = z + (_prof(s * s1, H, sag) if kind == 'xs' else _prof(s, H, sag)) + edge(t) * (1 - s) ** 2; out = edge(t) * 0.35 * (1 - s) ** 2
                    p = (a * t + math.copysign(out, t) * abs(t), sg * (b + out)) if ax == 0 else (sg * (b + out), a * t + math.copysign(out, t) * abs(t)); row.append((p[0], p[1], zz))
                rows.append(row)
            flip = (sg > 0) if ax == 0 else (sg < 0); L = 2 * (hw if ax == 0 else hd); S = math.hypot(b := ((hd if ax == 0 else hw) - (td if ax == 0 else tw)), Hs)
            pts = [p for r in rows for p in r]; fs = []; uvs = []
            for j in range(ns):
                for i in range(nt):
                    q = [j * (nt + 1) + i, j * (nt + 1) + i + 1, (j + 1) * (nt + 1) + i + 1, (j + 1) * (nt + 1) + i]
                    uv = [((pts[x][ax]) / 4, (j if x < (j + 1) * (nt + 1) else j + 1) / ns * S / 4) for x in q]
                    if flip: q = q[::-1]; uv = uv[::-1]
                    fs.append(tuple(q)); uvs.append(uv)
            k.mesh(pts, fs, TILE, color, uvs, True)
            e0 = rows[0]                                           # 簷口封簷板與簷底
            low = [(p[0], p[1], p[2] - eave) for p in e0]; seq = range(nt)
            for i in seq:
                q = [low[i], low[i + 1], e0[i + 1], e0[i]]; k.quad(*(q[::-1] if flip else q), PLAIN, ridge)
            inw = 0.80 if kind != 'skirt' else max(0.0, tw / hw if ax == 0 else td / hd)
            dz = eave + 0.02
            for i in seq:
                f = lambda p: ((p[0] * (tw / hw if kind == 'skirt' else 0.82), p[1] * (td / hd if kind == 'skirt' else 0.82), z - dz))
                q = [low[i + 1], low[i], f(e0[i]), f(e0[i + 1])]; k.quad(*(q[::-1] if flip else q), PLAIN, soffit)
    side(0); side(1)
    rw = max(0.35, 0.012 * W)
    def ridge_line(P, w=rw):                                      # 屋脊：方桿串接
        if lo and len(P) > 2: P = [P[0], P[-1]]
        for a, b in zip(P, P[1:]): k.beam(a, b, w, w * 1.5, GLOSS, ridge)
    for sx in (-1, 1):                                            # 垂脊／戧脊
        for sy in (-1, 1):
            P = []
            for j in range(ns + 1):
                s = j / ns; o = lift * 0.35 * (1 - s) ** 2; P.append((sx * (hw * (1 - s) + tw * s + o), sy * (hd * (1 - s) + td * s + o), z + (_prof(s * s1, H, sag) if kind == 'xs' else _prof(s, H, sag)) + lift * (1 - s) ** 2 + rw * 0.4))
            ridge_line(P)
            if lo == 0 and kind != 'pyr':                          # 仙人走獸：簡化為三個小塊
                for q in range(3):
                    f = 0.10 + q * 0.16; a, b = P[0], P[1]; k.box(a[0] + (b[0] - a[0]) * f * 2, a[1] + (b[1] - a[1]) * f * 2, a[2] + (b[2] - a[2]) * f * 2 + rw * 0.6, rw * 0.7, rw * 0.7, rw * 1.3, GLOSS, ridge)
    def owl(x, y, zz, s, d):                                      # 正吻
        k.mesh([(x, y - s * .22, zz), (x + d * s, y - s * .22, zz), (x + d * s * 1.05, y - s * .22, zz + s * 1.5), (x + d * s * .55, y - s * .22, zz + s * 1.15), (x, y - s * .22, zz + s * .8),
                (x, y + s * .22, zz), (x + d * s, y + s * .22, zz), (x + d * s * 1.05, y + s * .22, zz + s * 1.5), (x + d * s * .55, y + s * .22, zz + s * 1.15), (x, y + s * .22, zz + s * .8)],
               [f if d > 0 else f[::-1] for f in [(0, 1, 2, 3, 4), (9, 8, 7, 6, 5), (0, 5, 6, 1), (1, 6, 7, 2), (2, 7, 8, 3), (3, 8, 9, 4), (4, 9, 5, 0)]], GLOSS, ridge)
    if kind == 'hip':
        k.beam((-tw - rw, 0, z + H + rw * .6), (tw + rw, 0, z + H + rw * .6), rw * 1.2, rw * 2.4, GLOSS, ridge)
        for d in (-1, 1): owl(d * (tw - rw), 0, z + H + rw, rw * 2.4, d)
    if kind == 'xs':                                              # 上段兩坡＋山花
        n2 = 5 if lo == 0 else 1; gx = tw + 0.9
        for sg in (-1, 1):
            P = [(hd * (1 - s), z + _prof(s, H, sag)) for s in (s1 + (1 - s1) * j / n2 for j in range(n2 + 1))]
            for (y0, a), (y1, b) in zip(P, P[1:]):
                L = math.hypot(y0 - y1, b - a); q = [(-gx, sg * y0, a), (gx, sg * y0, a), (gx, sg * y1, b), (-gx, sg * y1, b)]; uv = [(-gx / 4, 0), (gx / 4, 0), (gx / 4, L / 4), (-gx / 4, L / 4)]
                k.quad(*(q if sg < 0 else q[::-1]), TILE, color, uv if sg < 0 else uv[::-1])
            for sx in (-1, 1): ridge_line([(sx * (gx - 0.1), sg * y, zz + rw * .5) for y, zz in P])
        for sx in (-1, 1):
            b = hd * (1 - s1) - 0.4; zb = z + _prof(s1, H, sag); q = [(sx * (tw - 0.6), -b, zb - 0.6), (sx * (tw - 0.6), b, zb - 0.6), (sx * (tw - 0.6), 0, z + H - 0.4)]
            k.mesh(q, [(0, 1, 2) if sx > 0 else (2, 1, 0)], PLAIN, gable)
            if lo == 0: k.lathe(0, 0, [(0.01, 0)], PLAIN) if False else None
        k.beam((-gx - .2, 0, z + H + rw * .6), (gx + .2, 0, z + H + rw * .6), rw * 1.2, rw * 2.4, GLOSS, ridge)
        for d in (-1, 1): owl(d * (gx - rw * 2), 0, z + H + rw, rw * 2.4, d)
    if kind == 'pyr':
        k.lathe(0, 0, [(rw * 1.6, z + H - .5), (rw * 1.1, z + H + rw), (rw * 1.9, z + H + rw * 2.2), (rw * 1.2, z + H + rw * 3.6), (0.02, z + H + rw * 5.5)], GLOSS, ridge, 10)

def poly_roof(k, P0, P1, z, H, color, ridge, lift=1.0, sag=0.45, eave=0.5, soffit='#e8e4d8', sofz=None, ridges=True, rw=0.5):
    """任意凸多邊形屋頂：簷口 P0 收到 P1（同頂點數），每面內凹、角隅起翹"""
    n = len(P0); lo = k.lod; nt = 6 if lo == 0 else 1; ns = 6 if lo == 0 else 2
    for i in range(n):
        a0, b0, a1, b1 = P0[i], P0[(i + 1) % n], P1[i], P1[(i + 1) % n]; rows = []; L = math.dist(a0, b0)
        for j in range(ns + 1):
            s = j / ns; row = []
            for t in range(nt + 1):
                u = t / nt; e = lift * abs(2 * u - 1) ** 3 * (1 - s) ** 2
                q0 = (a0[0] + (b0[0] - a0[0]) * u, a0[1] + (b0[1] - a0[1]) * u); q1 = (a1[0] + (b1[0] - a1[0]) * u, a1[1] + (b1[1] - a1[1]) * u)
                row.append((q0[0] * (1 - s) + q1[0] * s, q0[1] * (1 - s) + q1[1] * s, z + _prof(s, H, sag) + e))
            rows.append(row)
        S = math.hypot(math.dist(((a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2), ((a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2)), H); pts = [p for r in rows for p in r]; fs = []; uvs = []
        for j in range(ns):
            for t in range(nt):
                q = (j * (nt + 1) + t, j * (nt + 1) + t + 1, (j + 1) * (nt + 1) + t + 1, (j + 1) * (nt + 1) + t); fs.append(q)
                w = lambda jj, tt: ((tt / nt - .5) * L * (1 - jj / ns * (1 - math.dist(a1, b1) / L)) / 4, jj / ns * S / 4); uvs.append([w(j, t), w(j, t + 1), w(j + 1, t + 1), w(j + 1, t)])
        k.mesh(pts, fs, TILE, color, uvs, True)
        for t in range(nt):
            p, q = rows[0][t], rows[0][t + 1]; pl, ql = (p[0], p[1], p[2] - eave), (q[0], q[1], q[2] - eave); k.quad(pl, ql, q, p, PLAIN, ridge)
            c = 0.80; f = lambda v: (v[0] * c, v[1] * c, (sofz if sofz is not None else z - eave)); k.quad(ql, pl, f(p), f(q), PLAIN, soffit)
        if ridges:
            R = [(r[0][0], r[0][1], r[0][2] + rw * .4) for r in rows]
            if lo: R = [R[0], R[-1]]
            for a, b in zip(R, R[1:]): k.beam(a, b, rw, rw * 1.5, GLOSS, ridge)

def colonnade(k, W, D, z, h, bay, color='#a5281c', r=0.55, base='#d9d3c4', inset=0.0, sides=(1, 1, 1, 1), seg=10):
    """矩形周圍列柱；bay 為目標柱距"""
    if k.lod: seg = 4
    def run(ax, sg, L, off):
        n = max(1, round(L / bay))
        for i in range(n + (1 if ax == 0 else 0)):
            if ax == 1 and i == 0: continue
            t = -L / 2 + L * i / n; x, y = (t, sg * off) if ax == 0 else (sg * off, t)
            k.cyl(x, y, z, r, h, PLAIN, color, seg, cap=False)
            if k.lod == 0: k.box(x, y, z, r * 2.6, r * 2.6, 0.45, STONE, base)
    if sides[0]: run(0, -1, W - 2 * inset, D / 2 - inset)
    if sides[1]: run(0, 1, W - 2 * inset, D / 2 - inset)
    if sides[2]: run(1, -1, D - 2 * inset, W / 2 - inset)
    if sides[3]: run(1, 1, D - 2 * inset, W / 2 - inset)

def balustrade(k, P, z, h=1.1, color='#efece2', closed=True, bay=3.0, post=0.32):
    """石欄杆：望柱＋欄板"""
    n = len(P)
    for i in range(n if closed else n - 1):
        a, b = P[i], P[(i + 1) % n]; L = math.dist(a, b)
        if L < 0.6: continue
        k.beam((*a, z + h * .82), (*b, z + h * .82), 0.22, 0.22, PLAIN, color)
        if k.lod: continue
        k.beam((*a, z + h * .35), (*b, z + h * .35), 0.12, h * .5, PLAIN, color)
        m = max(1, round(L / bay))
        for j in range(m + (0 if closed else 1)): k.box(a[0] + (b[0] - a[0]) * j / m, a[1] + (b[1] - a[1]) * j / m, z, post, post, h * 1.25, PLAIN, color)

def steps(k, cx, y0, z0, y1, z1, w, mat=STONE, color='#e9e5da', cheek=True):
    """朝 −Y 下行的階梯：頂端 (y0, z0)，底端 (y1, z1)（y1 < y0、z1 < z0）"""
    n = max(2, round((z0 - z1) / (0.45 if k.lod == 0 else 2.5))); dy = (y1 - y0) / n; dz = (z0 - z1) / n; a, b = cx - w / 2, cx + w / 2
    for i in range(n):
        y, z = y0 + dy * i, z0 - dz * i; k.quad((a, y + dy, z - dz), (b, y + dy, z - dz), (b, y + dy, z), (a, y + dy, z), mat, color) if False else None
        k.quad((a, y, z - dz), (b, y, z - dz), (b, y, z), (a, y, z), mat, color); k.quad((a, y + dy, z - dz), (b, y + dy, z - dz), (b, y, z - dz), (a, y, z - dz), mat, color)
    if cheek:
        for x in (a - 0.5, b + 0.5):
            p = [(x - .5, y0, z0 + .9), (x - .5, y1, z1 + .9), (x - .5, y1, z1 - .5), (x - .5, y0, z1 - .5)]; q = [(x + .5, *v[1:]) for v in p]
            k.mesh(p + q, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2)], mat, color)

def plinth(k, P, top=0.35, skirt=14.0, mat=STONE, color='#cfcabf', topm=PAVE, topc='#d8d2c6', holes=()):
    """場地基座：頂面高 top，側裙向下延伸 skirt 以容納地形起伏"""
    k.prism(P, -skirt, top, mat, color, topm, topc, holes=holes)

# ---------------------------------------------------------------------------
# 共用色彩與植栽
# ---------------------------------------------------------------------------
def local(P, x, y, deg):
    a = math.radians(-deg); c, s = math.cos(a), math.sin(a); return [((px - x) * c - (py - y) * s, (px - x) * s + (py - y) * c) for px, py in P]

GOLD, GRIDGE = '#d8981c', '#e3b440'
RED, WHITE, MARBLE = '#a3261b', '#f3f1ea', '#ece8de'
TREE = ['#c3d3a0', '#d2dba6', '#b3c794', '#dbe0ae']                       # 乘上草地貼圖後才是樹色，所以取淺色
def grove(k, pts, h=8, r=3.2):
    for i, (x, y) in enumerate(pts):
        if k.lod and i % 3: continue
        j = ((x * 7.3 + y * 3.1) % 1 + 1) % 1; k.tree(x, y, 0.3, h * (0.8 + 0.45 * j), r * (0.8 + 0.4 * j), TREE[i % 4])
def scatter(P, step, seed, inset=3):
    """多邊形內以抖動格點散布"""
    from shapely.geometry import Polygon, Point
    r = np.random.default_rng(seed); g = Polygon(P).buffer(-inset); out = []
    if g.is_empty: return out
    x0, y0, x1, y1 = g.bounds
    for x in np.arange(x0, x1, step):
        for y in np.arange(y0, y1, step):
            q = (float(x + r.uniform(-.35, .35) * step), float(y + r.uniform(-.35, .35) * step))
            if g.contains(Point(q)): out.append(q)
    return out
