# 地勤設備套件 v01：推機車、行李車、餐勤車、加油車、升降平台、接駁車等，各有 LOD0（近景）與 LOD1（中景）
# 用法：python3 build_gse_kit.py <輸出 .blend> <輸出 raw.glb> <貼圖資料夾> [預覽.jpg]（pip 安裝 bpy 的環境）
# 節點：GSE_<種類>_LOD0／GSE_<種類>_LOD1，全部共用材質 M_GSE_Atlas（1024² 圖集）；遊戲端以 BatchedMesh 一次繪製
#       （src/scene/apronFleet.ts，配置規則見 apronLayout.ts）
# cateringW、stairsW 為廣體客機用（平台較高）；其餘種類兩型客機共用
# 座標：原點在地面中心，車頭朝 +Y（glTF −Z），+X 為右側；1 單位 = 1 m
# 外形為依通用地勤裝備比例建模的虛構車款，不對應特定廠牌；尺寸為推估（需驗證）
import bpy, bmesh, math, os, sys, json
import numpy as np
from mathutils import Vector, Matrix

OUT_BLEND, OUT_GLB, TEX = sys.argv[1:4]
PREVIEW = sys.argv[4] if len(sys.argv) > 4 else None
os.makedirs(TEX, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = np.random.default_rng(77)

# ---------------------------------------------------------------- 圖集（8×8 格，每格 128 px）
S, C = 1024, 128
CELL = {  # 名稱：(欄, 列, 寬, 高)
    'white': (0, 0, 1, 1), 'yellow': (1, 0, 1, 1), 'orange': (2, 0, 1, 1), 'blue': (3, 0, 1, 1), 'dark': (4, 0, 1, 1), 'grey': (5, 0, 1, 1), 'black': (6, 0, 1, 1), 'rubber': (7, 0, 1, 1),
    'steel': (0, 1, 1, 1), 'red': (1, 1, 1, 1), 'glass': (2, 1, 1, 1), 'amber': (3, 1, 1, 1), 'hazard': (4, 1, 2, 1), 'plate': (6, 1, 1, 1), 'green': (7, 1, 1, 1),
    'grille': (0, 2, 1, 1), 'front': (1, 2, 1, 1), 'rear': (2, 2, 1, 1), 'wheel': (3, 2, 1, 1), 'panel': (4, 2, 1, 1), 'bags': (5, 2, 1, 1), 'belt': (6, 2, 1, 1), 'door': (7, 2, 1, 1),
    'uld': (0, 3, 2, 2), 'curtain': (2, 3, 2, 1), 'box': (2, 4, 2, 1), 'busside': (4, 3, 4, 1), 'busfront': (4, 4, 1, 1), 'tank': (5, 4, 2, 1), 'hose': (7, 4, 1, 1),
}
rgb = np.zeros((S, S, 3), np.float32) + 0.5; ro = np.zeros((S, S), np.float32) + 0.6; me_ = np.zeros((S, S), np.float32)


def cell(n):
    x, y, w, h = CELL[n]; s = np.s_[y * C:(y + h) * C, x * C:(x + w) * C]; b, a = np.mgrid[0:h * C, 0:w * C]; return rgb[s], ro[s], me_[s], (a + 0.5) / C, (b + 0.5) / C, w, h


def noise(h, w, k):
    g = rng.random((k + 1, k + 1)); y = np.linspace(0, k - 1e-3, h); x = np.linspace(0, k - 1e-3, w); y0, x0 = y.astype(int), x.astype(int); fy, fx = (y - y0)[:, None], (x - x0)[None]
    return (g[y0][:, x0] * (1 - fx) + g[y0][:, x0 + 1] * fx) * (1 - fy) + (g[y0 + 1][:, x0] * (1 - fx) + g[y0 + 1][:, x0 + 1] * fx) * fy


def flat(n, col, r, m=0.0, dirt=0.16):
    c, rr, mm, a, b, w, h = cell(n); k = noise(h * C, w * C, 9) * 0.6 + noise(h * C, w * C, 28) * 0.4
    low = np.clip((b / h - 0.55) / 0.45, 0, 1)                                  # 格子下緣較髒（對應車身下緣）
    c[...] = np.array(col, np.float32) * (1 - dirt * (0.35 * k + 0.75 * low * (0.4 + k)))[..., None]; rr[...] = np.clip(r + 0.15 * k * low + 0.06 * (k - 0.5), 0.05, 1); mm[...] = m


flat('white', (0.86, 0.87, 0.87), 0.38); flat('yellow', (0.90, 0.62, 0.05), 0.42); flat('orange', (0.86, 0.30, 0.05), 0.45); flat('blue', (0.08, 0.20, 0.42), 0.42)
flat('dark', (0.085, 0.09, 0.095), 0.70); flat('grey', (0.42, 0.44, 0.45), 0.55); flat('black', (0.03, 0.03, 0.032), 0.80); flat('rubber', (0.05, 0.05, 0.052), 0.90, dirt=0.05)
flat('steel', (0.58, 0.59, 0.60), 0.45, 0.85); flat('red', (0.70, 0.06, 0.05), 0.42); flat('glass', (0.045, 0.06, 0.07), 0.08, dirt=0.02); flat('amber', (0.95, 0.45, 0.03), 0.25, dirt=0); flat('green', (0.10, 0.36, 0.18), 0.45)
c, r_, m_, a, b, w, h = cell('hazard'); k = ((a + b) * 3) % 1 < 0.5; c[...] = np.where(k[..., None], (0.92, 0.66, 0.04), (0.05, 0.05, 0.05)); r_[...] = 0.5
flat('plate', (0.50, 0.51, 0.52), 0.5, 0.7); c, r_, m_, a, b, w, h = cell('plate'); c *= (1 + 0.18 * (np.sin(a * 50 + b * 50) * np.sin(a * 50 - b * 50) > 0.4))[..., None]
flat('grille', (0.10, 0.10, 0.105), 0.6); c, r_, m_, a, b, w, h = cell('grille'); c *= (0.5 + 1.1 * ((b * 11) % 1 > 0.45))[..., None]; k = (a < 0.16) | (a > 0.84) | (b < 0.18) | (b > 0.80); c[k] = np.array((0.60, 0.61, 0.62)) * (1 - 0.25 * noise(C, C, 9)[k])[..., None]   # 百葉窗四周留外框


def disc(c, a, b, x, y, r, col): c[np.hypot(a - x, b - y) < r] = col
def bar(c, a, b, x0, y0, x1, y1, col): c[(a >= x0) & (a <= x1) & (b >= y0) & (b <= y1)] = col


for n, lamp in (('front', (0.95, 0.95, 0.88)), ('rear', (0.65, 0.03, 0.03))):    # 車頭／車尾：保險桿、燈組、水箱罩、反光條
    flat(n, (0.86, 0.87, 0.87), 0.38); c, r_, m_, a, b, w, h = cell(n)
    bar(c, a, b, 0, 0.72, 1, 1, (0.10, 0.10, 0.105)); bar(c, a, b, 0.06, 0.46, 0.24, 0.64, lamp); bar(c, a, b, 0.76, 0.46, 0.94, 0.64, lamp)
    if n == 'front':
        for q in np.arange(0.40, 0.66, 0.05): bar(c, a, b, 0.29, q, 0.71, q + 0.028, (0.07, 0.07, 0.075))
        bar(c, a, b, 0.40, 0.80, 0.60, 0.92, (0.80, 0.80, 0.78))
    else:
        bar(c, a, b, 0.10, 0.66, 0.90, 0.70, (0.85, 0.12, 0.05)); bar(c, a, b, 0.495, 0.02, 0.505, 0.62, (0.25, 0.26, 0.27)); bar(c, a, b, 0.42, 0.34, 0.47, 0.42, (0.15, 0.15, 0.15))
c, r_, m_, a, b, w, h = cell('wheel'); q = np.hypot(a - 0.5, b - 0.5) * 2; t = np.arctan2(b - 0.5, a - 0.5)
c[...] = (0.05, 0.05, 0.052); r_[...] = 0.9; c[(q < 0.60)] = (0.62, 0.63, 0.63); r_[q < 0.6] = 0.5; c[(q < 0.60) & (q > 0.55)] = (0.2, 0.2, 0.2); c[(np.hypot(q - 0.40, ((t * 8 / 6.2832) % 1 - 0.5) * 0.31) < 0.055)] = (0.08, 0.08, 0.08); c[q < 0.2] = (0.35, 0.36, 0.36)
flat('panel', (0.30, 0.31, 0.32), 0.55); c, r_, m_, a, b, w, h = cell('panel'); bar(c, a, b, 0.08, 0.10, 0.92, 0.55, (0.12, 0.125, 0.13))
for i in range(5): disc(c, a, b, 0.18 + i * 0.16, 0.24, 0.045, [(0.8, 0.1, 0.1), (0.1, 0.6, 0.2), (0.9, 0.6, 0.1), (0.7, 0.7, 0.7), (0.7, 0.7, 0.7)][i]); bar(c, a, b, 0.14 + i * 0.16, 0.36, 0.22 + i * 0.16, 0.47, (0.55, 0.56, 0.56))
flat('bags', (0.10, 0.10, 0.11), 0.75); c, r_, m_, a, b, w, h = cell('bags'); pal = [(0.10, 0.12, 0.20), (0.05, 0.05, 0.06), (0.32, 0.06, 0.07), (0.20, 0.21, 0.23), (0.07, 0.20, 0.18), (0.36, 0.30, 0.20), (0.45, 0.46, 0.48)]
yy = 0.02
while yy < 0.98:                                                                # 堆疊的行李
    hh = rng.uniform(0.17, 0.25); xx = 0.01
    while xx < 0.98:
        ww = rng.uniform(0.16, 0.34); col = np.array(pal[rng.integers(len(pal))]); bar(c, a, b, xx, yy, xx + ww - 0.012, yy + hh - 0.014, col); bar(c, a, b, xx + ww * 0.4, yy + 0.02, xx + ww * 0.6, yy + 0.035, col * 0.4 + 0.2); xx += ww
    yy += hh
flat('belt', (0.07, 0.07, 0.075), 0.85); c, r_, m_, a, b, w, h = cell('belt'); c *= (0.8 + 0.6 * ((b * 16) % 1 > 0.85))[..., None]
flat('door', (0.86, 0.87, 0.87), 0.38); c, r_, m_, a, b, w, h = cell('door'); bar(c, a, b, 0.10, 0.06, 0.90, 0.46, (0.05, 0.065, 0.075))
for x0, y0, x1, y1 in ((0.04, 0.02, 0.055, 0.97), (0.945, 0.02, 0.96, 0.97), (0.04, 0.02, 0.96, 0.035), (0.04, 0.955, 0.96, 0.97)): bar(c, a, b, x0, y0, x1, y1, (0.30, 0.31, 0.32))
bar(c, a, b, 0.76, 0.54, 0.90, 0.575, (0.12, 0.12, 0.12))
c, r_, m_, a, b, w, h = cell('uld'); flat('uld', (0.66, 0.67, 0.68), 0.42, 0.75, 0.22)                                                       # 航空貨櫃：鋁框、鉚釘、布簾門
for q in (0.0, 0.63, 1.31, 1.94): bar(c, a, b, q, 0, q + 0.06, 2, (0.78, 0.79, 0.80))
for q in (0.0, 1.0, 1.94): bar(c, a, b, 0, q, 2, q + 0.06, (0.78, 0.79, 0.80))
k = (((a * 16) % 1 - 0.5) ** 2 + ((b * 16) % 1 - 0.5) ** 2 < 0.03) & (((a % 0.655) < 0.06) | ((b % 0.97) < 0.06)); c[k] = (0.45, 0.46, 0.47)
bar(c, a, b, 0.74, 0.16, 1.24, 0.42, (0.90, 0.90, 0.88)); bar(c, a, b, 0.80, 0.22, 1.18, 0.27, (0.1, 0.1, 0.1)); bar(c, a, b, 0.80, 0.31, 1.05, 0.35, (0.1, 0.1, 0.1))
flat('curtain', (0.09, 0.19, 0.36), 0.75); c, r_, m_, a, b, w, h = cell('curtain'); c *= (0.82 + 0.30 * np.abs(np.sin(a * 22)))[..., None]; bar(c, a, b, 0, 0.90, 2, 1, (0.6, 0.61, 0.62)); bar(c, a, b, 0, 0, 2, 0.05, (0.6, 0.61, 0.62))
flat('box', (0.87, 0.88, 0.88), 0.40); c, r_, m_, a, b, w, h = cell('box'); bar(c, a, b, 0, 0.62, 2, 0.74, (0.08, 0.32, 0.46)); bar(c, a, b, 0, 0.76, 2, 0.79, (0.92, 0.55, 0.10))
for q in np.arange(0, 2, 0.25): bar(c, a, b, q, 0, q + 0.008, 1, (0.68, 0.69, 0.70))
flat('busside', (0.88, 0.89, 0.89), 0.36); c, r_, m_, a, b, w, h = cell('busside')
bar(c, a, b, 0.05, 0.10, 3.95, 0.56, (0.05, 0.065, 0.075)); r_[(b > 0.10) & (b < 0.56)] = 0.08; bar(c, a, b, 0, 0.66, 4, 0.72, (0.08, 0.32, 0.46))
for q in np.arange(0.45, 3.9, 0.5): bar(c, a, b, q, 0.10, q + 0.02, 0.56, (0.16, 0.17, 0.18))
for q in (0.72, 1.85, 2.98):                                                    # 三組雙開門
    bar(c, a, b, q, 0.08, q + 0.42, 0.92, (0.06, 0.075, 0.085)); bar(c, a, b, q + 0.20, 0.08, q + 0.22, 0.92, (0.75, 0.76, 0.76)); bar(c, a, b, q - 0.012, 0.06, q, 0.94, (0.55, 0.56, 0.56)); bar(c, a, b, q + 0.42, 0.06, q + 0.432, 0.94, (0.55, 0.56, 0.56))
flat('busfront', (0.88, 0.89, 0.89), 0.36); c, r_, m_, a, b, w, h = cell('busfront'); bar(c, a, b, 0.05, 0.06, 0.95, 0.60, (0.05, 0.065, 0.075)); bar(c, a, b, 0.06, 0.70, 0.22, 0.80, (0.95, 0.95, 0.88)); bar(c, a, b, 0.78, 0.70, 0.94, 0.80, (0.95, 0.95, 0.88)); bar(c, a, b, 0, 0.90, 1, 1, (0.10, 0.10, 0.105)); bar(c, a, b, 0.30, 0.09, 0.70, 0.15, (0.75, 0.42, 0.05))
flat('tank', (0.86, 0.87, 0.87), 0.34); c, r_, m_, a, b, w, h = cell('tank'); bar(c, a, b, 0, 0.44, 2, 0.54, (0.08, 0.32, 0.46)); bar(c, a, b, 0.84, 0.18, 1.16, 0.34, (0.92, 0.70, 0.06))
for q in (0.02, 0.66, 1.31, 1.95): bar(c, a, b, q, 0, q + 0.012, 1, (0.55, 0.56, 0.57))
flat('hose', (0.07, 0.07, 0.075), 0.8); c, r_, m_, a, b, w, h = cell('hose'); c *= (0.6 + 0.9 * ((b * 14) % 1 > 0.5))[..., None]
FLAT = {'white', 'yellow', 'orange', 'blue', 'dark', 'grey', 'black', 'rubber', 'steel', 'red', 'glass', 'amber', 'plate', 'green'}


def save_png(name, arr, noncolor):
    im = bpy.data.images.new(name, S, S, alpha=False)
    if noncolor: im.colorspace_settings.name = 'Non-Color'
    a4 = np.ones((S, S, 4), np.float32); a4[..., :3] = np.clip(arr, 0, 1); im.pixels.foreach_set(a4[::-1].ravel()); im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save(); return im


base = save_png('T_GSE_Atlas_BaseColor', rgb, False); orm = save_png('T_GSE_Atlas_ORM', np.dstack([np.ones_like(ro), ro, me_]), True)
mat = bpy.data.materials.new('M_GSE_Atlas'); mat.use_nodes = True; nt = mat.node_tree; bs = nt.nodes['Principled BSDF']
i0 = nt.nodes.new('ShaderNodeTexImage'); i0.image = base; nt.links.new(i0.outputs['Color'], bs.inputs['Base Color'])
i1 = nt.nodes.new('ShaderNodeTexImage'); i1.image = orm; sp = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(i1.outputs['Color'], sp.inputs['Color'])
nt.links.new(sp.outputs['Green'], bs.inputs['Roughness']); nt.links.new(sp.outputs['Blue'], bs.inputs['Metallic'])


# ---------------------------------------------------------------- 幾何
def uv_of(n, a, b):
    """格內座標（a 向右、b 向上，0–1）→ UV，內縮避免滲色"""
    x, y, w, h = CELL[n]; k = 0.03
    return ((x + (k + a * (1 - 2 * k) if w == 1 else 0.02 + a * (w - 0.04))) * C / S, 1 - (y + (k + (1 - b) * (1 - 2 * k) if h == 1 else 0.02 + (1 - b) * (h - 0.04))) * C / S)


class B:
    def __init__(self, lod): self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('UVMap'); self.lod = lod; self.M = Matrix()

    def quad(self, pts, n, uvs=((0, 0), (1, 0), (1, 1), (0, 1))):
        f = self.bm.faces.new([self.bm.verts.new(self.M @ Vector(p)) for p in pts])
        for l, t in zip(f.loops, uvs): l[self.uv].uv = uv_of(n, *t)
        return f

    def box(self, c, s, n, faces=None, bevel=0.03, taper=(1, 1), rot=0.0, tilt=0.0, shift=0.0):
        """倒角方塊：n＝預設格名；faces＝{'+y','-y','+x','-x','+z','-z'} 指定格名；taper＝頂面縮放；tilt 繞 X；shift＝頂面往 +Y 平移"""
        faces = faces or {}; hx, hy, hz = s[0] / 2, s[1] / 2, s[2] / 2; bv = min(bevel, hx * 0.45, hy * 0.45, hz * 0.45) if self.lod == 0 else 0
        R = Matrix.Translation(Vector(c)) @ Matrix.Rotation(rot, 4, 'Z') @ Matrix.Rotation(tilt, 4, 'X')
        def P(x, y, z): t = (z / hz + 1) / 2; return R @ Vector((x * (1 + (taper[0] - 1) * t), y * (1 + (taper[1] - 1) * t) + shift * t, z))
        X, Y, Z = hx, hy, hz; e = bv
        F = {'+z': [(-X + e, -Y + e, Z), (X - e, -Y + e, Z), (X - e, Y - e, Z), (-X + e, Y - e, Z)], '-z': [(-X + e, Y - e, -Z), (X - e, Y - e, -Z), (X - e, -Y + e, -Z), (-X + e, -Y + e, -Z)],
             '-y': [(-X + e, -Y, -Z + e), (X - e, -Y, -Z + e), (X - e, -Y, Z - e), (-X + e, -Y, Z - e)], '+y': [(X - e, Y, -Z + e), (-X + e, Y, -Z + e), (-X + e, Y, Z - e), (X - e, Y, Z - e)],
             '+x': [(X, -Y + e, -Z + e), (X, Y - e, -Z + e), (X, Y - e, Z - e), (X, -Y + e, Z - e)], '-x': [(-X, Y - e, -Z + e), (-X, -Y + e, -Z + e), (-X, -Y + e, Z - e), (-X, Y - e, Z - e)]}
        for k, q in F.items(): self.quad([P(*p) for p in q], faces.get(k, n))
        if e <= 0: return
        for sx in (-1, 1):                                                       # 12 條稜與 8 個角
            for sy in (-1, 1): self._bev([P(sx * X, sy * (Y - e), -Z + e), P(sx * (X - e), sy * Y, -Z + e), P(sx * (X - e), sy * Y, Z - e), P(sx * X, sy * (Y - e), Z - e)], sx * sy > 0, n)
            for sz in (-1, 1): self._bev([P(sx * X, -Y + e, sz * (Z - e)), P(sx * (X - e), -Y + e, sz * Z), P(sx * (X - e), Y - e, sz * Z), P(sx * X, Y - e, sz * (Z - e))], sx * sz < 0, n)
        for sy in (-1, 1):
            for sz in (-1, 1): self._bev([P(-X + e, sy * Y, sz * (Z - e)), P(-X + e, sy * (Y - e), sz * Z), P(X - e, sy * (Y - e), sz * Z), P(X - e, sy * Y, sz * (Z - e))], sy * sz > 0, n)
        for sx in (-1, 1):
            for sy in (-1, 1):
                for sz in (-1, 1):
                    q = [P(sx * X, sy * (Y - e), sz * (Z - e)), P(sx * (X - e), sy * Y, sz * (Z - e)), P(sx * (X - e), sy * (Y - e), sz * Z)]
                    self._bev(q, sx * sy * sz > 0, n)

    def _bev(self, q, ok, n):
        f = self.bm.faces.new([self.bm.verts.new(self.M @ p) for p in (q if ok else q[::-1])]); u = uv_of(n, 0.5, 0.7) if n in FLAT else uv_of('steel' if n in ('uld',) else 'white' if n not in ('grille', 'belt', 'hazard', 'panel', 'bags') else 'dark', 0.5, 0.7)
        for l in f.loops: l[self.uv].uv = u

    def cyl(self, a, b, r, n, seg=12, cap=None, r2=None, wrap=False):
        """圓柱：a→b；cap＝端面格名"""
        a, b = Vector(a), Vector(b); d = (b - a).normalized(); u = d.orthogonal().normalized(); v = d.cross(u); r2 = r if r2 is None else r2
        if self.lod: seg = max(6, seg // 3) if seg > 8 else 4
        ra = [a + (u * math.cos(2 * math.pi * i / seg) + v * math.sin(2 * math.pi * i / seg)) * r for i in range(seg)]; rb = [b + (u * math.cos(2 * math.pi * i / seg) + v * math.sin(2 * math.pi * i / seg)) * r2 for i in range(seg)]
        for i in range(seg):
            j = (i + 1) % seg; t0, t1 = (i / seg, (i + 1) / seg) if wrap else (0.5, 0.5)
            f = self.quad([ra[i], ra[j], rb[j], rb[i]], n, ((0.02, t0), (0.02, t1), (0.98, t1), (0.98, t0)) if wrap else ((0.5, 0.4), (0.5, 0.4), (0.5, 0.7), (0.5, 0.7))); f.smooth = True
        for ring, s in ((ra, -1), (rb, 1)):
            if (r if s < 0 else r2) < 1e-3: continue
            q = ring if s > 0 else ring[::-1]; f = self.bm.faces.new([self.bm.verts.new(self.M @ p) for p in q])
            for l, k in zip(f.loops, range(seg)): l[self.uv].uv = uv_of(cap or n, 0.5 + 0.49 * math.cos(2 * math.pi * k / seg), 0.5 + 0.49 * math.sin(2 * math.pi * k / seg)) if cap else uv_of(n, 0.5, 0.6)

    def wheel(self, x, y, r=0.42, w=0.28):
        self.cyl((x - w / 2, y, r), (x + w / 2, y, r), r, 'rubber', 18, cap='wheel')

    def wheels(self, xs, ys, r=0.42, w=0.28):
        for x in xs:
            for y in ys: self.wheel(x, y, r, w)

    def tube(self, pts, r=0.025, n='steel'):
        if self.lod: return
        for a, b in zip(pts[:-1], pts[1:]): self.cyl(a, b, r, n, 6)

    def rail(self, pts, h=1.0, n='yellow', step=1.2):
        """扶手：沿折線立柱與上、中橫桿"""
        if self.lod: return
        for a, b in zip(pts[:-1], pts[1:]):
            a, b = Vector(a), Vector(b); k = max(1, int((b - a).length / step)); up = Vector((0, 0, h))
            self.cyl(a + up, b + up, 0.024, n, 6); self.cyl(a + up * 0.55, b + up * 0.55, 0.018, n, 6)
            for i in range(k + 1): p = a.lerp(b, i / k); self.cyl(p, p + up, 0.022, n, 6)

    def beacon(self, x, y, z):
        if self.lod == 0: self.cyl((x, y, z), (x, y, z + 0.05), 0.09, 'dark', 10)
        self.cyl((x, y, z + 0.05), (x, y, z + 0.20), 0.075, 'amber', 10, r2=0.06)

    def lights(self, w, y, z, s=1, n='front'):
        """車頭燈（LOD0 小方塊）"""
        if self.lod == 0:
            for x in (-w, w): self.box((x, y, z), (0.24, 0.05, 0.14), 'white' if n == 'front' else 'red', bevel=0.01)

    def cab(self, y, z, w, L, H, color='white', rake=0.12, posts=0.09, seat=True):
        """四面玻璃駕駛室：下半車門、上半玻璃與四角立柱、車頂；車頭朝 +Y"""
        self.box((0, y, z + H * 0.24), (w, L, H * 0.48), color, {'+x': 'door' if color == 'white' else color, '-x': 'door' if color == 'white' else color})
        g0, g1 = z + H * 0.46, z + H * 0.95; gz, gh = (g0 + g1) / 2, g1 - g0
        self.box((0, y, gz), (w - 0.06, L - 0.06, gh), 'glass', bevel=0.02, taper=(0.93, 0.93), shift=-rake / 2)
        if self.lod == 0:
            for sx in (-1, 1):
                for sy, ln in ((1, -rake), (-1, 0.0)): self.cyl((sx * (w / 2 - 0.05), y + sy * (L / 2 - 0.05), g0), (sx * (w / 2 - 0.08), y + sy * (L / 2 - 0.09) + (ln if sy > 0 else 0), g1), posts / 2, color, 6)
        self.box((0, y - rake * 0.4, z + H * 0.98), (w * 0.98, L * 0.96 - rake * 0.5, 0.09), color)


def tug(b):
    """傳統拖桿式推機車（低矮車身、前後駕駛室擇一）"""
    b.box((0, 0, 0.92), (2.7, 6.4, 0.78), 'yellow', {'+y': 'grille', '-y': 'grille'}, bevel=0.07); b.box((0, 0, 0.46), (2.3, 6.0, 0.25), 'dark')
    b.box((0, 1.3, 1.36), (2.3, 2.9, 0.14), 'yellow', bevel=0.05); b.box((0, 3.22, 0.62), (2.72, 0.12, 0.26), 'hazard', bevel=0.02); b.box((0, -3.22, 0.62), (2.72, 0.12, 0.26), 'hazard', bevel=0.02)
    b.M = Matrix.Translation((0, -1.5, 1.28)); b.cab(0, 0, 2.0, 1.7, 1.25, 'yellow'); b.M = Matrix()
    b.wheels((-1.2, 1.2), (-1.95, 1.95), 0.56, 0.42); b.lights(1.0, 3.22, 0.98); b.lights(1.0, -3.22, 0.98, n='rear'); b.beacon(0, -1.6, 2.58)
    b.box((0.7, 1.4, 1.46), (0.5, 0.9, 0.08), 'grille', bevel=0.01); b.cyl((-0.9, 2.3, 1.4), (-0.9, 2.3, 1.85), 0.06, 'steel', 8)
    b.rail([(-1.2, 0.0, 1.42), (-1.2, 2.6, 1.42)], 0.35)


def towbar(b):
    b.cyl((0, -2.6, 0.42), (0, 2.6, 0.42), 0.075, 'yellow', 10); b.box((0, -2.7, 0.42), (0.55, 0.22, 0.16), 'red'); b.cyl((0, 2.6, 0.42), (0, 2.85, 0.42), 0.12, 'steel', 8)
    b.box((0, 0.9, 0.30), (0.75, 0.12, 0.10), 'dark'); b.wheels((-0.36, 0.36), (0.9,), 0.18, 0.1)


def belt(b):
    """行李輸送帶車：輸送帶斜舉，高端在車頭（朝機身貨艙門，離地約 2.3 m）"""
    b.box((0, 0, 0.74), (2.0, 6.6, 0.42), 'white', {'+y': 'front', '-y': 'rear'}, bevel=0.05); b.box((0, 0, 0.45), (1.5, 6.2, 0.2), 'dark'); b.wheels((-0.86, 0.86), (-2.2, 2.2), 0.40, 0.26)
    b.box((-0.68, -0.8, 1.25), (0.62, 1.1, 0.62), 'white', {'+y': 'panel'}); b.box((-0.68, -1.25, 1.75), (0.56, 0.14, 0.55), 'dark'); b.box((0.72, -0.2, 1.15), (0.5, 3.4, 0.4), 'white', {'+x': 'grille'})
    A = Matrix.Translation((0.05, 0.25, 1.50)) @ Matrix.Rotation(math.radians(10.0), 4, 'X'); b.M = A
    b.box((0, 0, 0), (0.92, 8.2, 0.20), 'white', {'+z': 'belt'}); b.box((-0.50, 0, 0.08), (0.08, 8.2, 0.30), 'yellow', bevel=0.015); b.box((0.50, 0, 0.08), (0.08, 8.2, 0.30), 'yellow', bevel=0.015)
    b.box((0, 4.12, 0.02), (1.05, 0.12, 0.26), 'rubber'); b.cyl((-0.46, -4.1, 0), (0.46, -4.1, 0), 0.12, 'steel', 10); b.rail([(0.55, 0.4, 0.2), (0.55, 4.0, 0.2)], 0.85)
    b.M = Matrix()
    for x in (-0.38, 0.38): b.cyl((x, 1.0, 0.95), (x, 2.5, 1.80), 0.05, 'steel', 8)
    if b.lod == 0:
        for k in range(3):                                                       # 帶上的行李
            q = Vector((0.05 + rng.uniform(-0.1, 0.1), -2.2 + k * 2.1, 0)); b.M = A @ Matrix.Translation((q.x, q.y, 0.22)); b.box((0, 0, 0), (0.45, 0.68, 0.26), ('blue', 'dark', 'red')[k]); b.M = Matrix()
    b.lights(0.8, 3.32, 0.80); b.beacon(-0.7, -1.3, 2.02)


def tractor(b):
    """行李拖車頭"""
    b.box((0, 0.62, 0.72), (1.30, 1.45, 0.62), 'white', {'+y': 'front'}, bevel=0.06, taper=(0.94, 0.96)); b.box((0, -0.75, 0.60), (1.35, 1.4, 0.40), 'white', {'-y': 'rear'}, bevel=0.05); b.box((0, 0, 0.36), (1.15, 2.8, 0.2), 'dark')
    b.box((-0.30, -0.45, 0.95), (0.46, 0.46, 0.14), 'dark'); b.box((-0.30, -0.70, 1.22), (0.46, 0.12, 0.5), 'dark'); b.box((0.30, -0.45, 0.95), (0.46, 0.46, 0.14), 'dark'); b.box((0.30, -0.70, 1.22), (0.46, 0.12, 0.5), 'dark')
    b.box((0, -0.35, 2.02), (1.35, 1.65, 0.07), 'white'); b.box((0, 0.40, 1.52), (1.22, 0.04, 0.90), 'glass', tilt=math.radians(8), bevel=0.01)
    for x in (-0.62, 0.62): b.cyl((x, 0.42, 1.0), (x, 0.34, 2.0), 0.03, 'dark', 6); b.cyl((x, -1.1, 0.8), (x, -1.1, 2.0), 0.03, 'dark', 6)
    b.wheels((-0.62, 0.62), (0.88, -0.92), 0.32, 0.22); b.cyl((0, -1.45, 0.45), (0, -1.7, 0.45), 0.05, 'steel', 6); b.beacon(0.4, -0.3, 2.05)


def cart(b):
    """有篷行李拖車"""
    b.box((0, 0, 0.52), (1.55, 3.3, 0.14), 'steel', {'+z': 'plate'}); b.wheels((-0.66, 0.66), (-1.12, 1.12), 0.24, 0.16)
    b.box((0, 0, 2.02), (1.62, 3.34, 0.08), 'white')
    b.box((0, 0, 1.12), (1.28, 2.95, 1.02), 'bags', {'+z': 'dark'}, bevel=0.0)
    for y in (-1.6, 1.6): b.box((0, y, 1.28), (1.5, 0.05, 1.42), 'curtain', bevel=0.0)
    for x in (-0.76, 0.76):
        for y in (-1.6, 0, 1.6): b.cyl((x, y, 0.58), (x, y, 2.0), 0.028, 'steel', 6)
        b.box((x, 0.82, 1.30), (0.03, 1.5, 1.38), 'curtain', bevel=0.0)
    b.cyl((0, 1.65, 0.45), (0, 2.25, 0.42), 0.04, 'steel', 6)


def dolly(b):
    """貨櫃拖車＋LD3 型貨櫃"""
    b.box((0, 0, 0.45), (1.75, 3.5, 0.16), 'yellow', {'+z': 'plate'}); b.wheels((-0.72, 0.72), (-1.2, 1.2), 0.24, 0.16)
    if b.lod == 0:
        for y in np.arange(-1.5, 1.6, 0.3): b.cyl((-0.78, y, 0.56), (0.78, y, 0.56), 0.035, 'steel', 6)
    z0, z1 = 0.60, 2.22; x = 0.76; y0, y1 = -1.00, 1.00; cut = 0.42
    P = [(y0 + cut, z0), (y1, z0), (y1, z1), (y0, z1), (y0, z0 + cut)]                # 斜切下角的側面輪廓
    for s in (-1, 1):
        q = [(s * x, a_, z_) for a_, z_ in P]; f = b.bm.faces.new([b.bm.verts.new(b.M @ Vector(p)) for p in (q if s > 0 else q[::-1])])
        for l, (a_, z_) in zip(f.loops, P if s > 0 else P[::-1]): l[b.uv].uv = uv_of('uld', (a_ - y0) / (y1 - y0), (z_ - z0) / (z1 - z0))
    for (a0, b0), (a1, b1) in zip(P, P[1:] + P[:1]): b.quad([(x, a0, b0), (-x, a0, b0), (-x, a1, b1), (x, a1, b1)], 'uld')
    b.cyl((0, 1.75, 0.42), (0, 2.35, 0.40), 0.04, 'steel', 6)


def loader(b):
    """廣體客機貨櫃升降平台：主平台升到貨艙門檻高度（約 2.75 m），前橋板朝機身"""
    b.box((0, -0.6, 0.62), (3.0, 8.6, 0.36), 'white', {'-y': 'rear'}, bevel=0.05); b.wheels((-1.25, 1.25), (-3.9, 2.6), 0.42, 0.34); b.wheels((-1.25, 1.25), (-3.0,), 0.42, 0.34)
    b.box((0, -1.4, 2.50), (2.9, 6.4, 0.28), 'white', {'+z': 'plate', '-y': 'hazard'}, bevel=0.03)
    for x in (-1.25, 1.25):
        for s in (-1, 1): b.box((x, -1.4, 1.58), (0.12, 5.6, 0.20), 'grey', tilt=s * math.radians(17), bevel=0.02)
    b.box((0, 3.1, 2.66), (3.3, 2.4, 0.22), 'white', {'+z': 'plate', '+y': 'rubber'}, bevel=0.03)
    for x in (-1.45, 1.45): b.box((x, 2.9, 1.65), (0.22, 0.4, 1.85), 'grey'); b.box((x, 3.3, 1.4), (0.14, 2.6, 0.18), 'steel', tilt=math.radians(28), bevel=0.02)
    b.M = Matrix.Translation((-1.95, 2.4, 2.45)); b.cab(0, 0, 0.95, 1.5, 1.9, 'white', rake=0.05); b.M = Matrix()
    if b.lod == 0:
        for y in np.arange(-4.3, 1.7, 0.42): b.cyl((-1.3, y, 2.66), (1.3, y, 2.66), 0.05, 'steel', 6)
    b.rail([(1.62, 2.0, 2.77), (1.62, 4.2, 2.77)], 1.0); b.box((1.35, -0.2, 0.95), (0.35, 2.2, 0.45), 'grille'); b.beacon(-1.95, 2.2, 4.35)


def truck_chassis(b, L, w=2.45, cab_y=None):
    """卡車底盤＋駕駛室（車頭朝 +Y）；回傳駕駛室後緣 y"""
    b.box((0, -0.3, 0.72), (0.9, L - 0.9, 0.26), 'dark'); yb = L / 2 - 1.0
    b.box((0, yb, 0.95), (w, 1.95, 0.72), 'white', {'+y': 'front'}, bevel=0.07); b.M = Matrix.Translation((0, 0, 1.25)); b.cab(yb - 0.05, 0, w - 0.04, 1.8, 1.35, 'white', rake=0.22); b.M = Matrix()
    b.box((0, L / 2 + 0.0, 0.50), (w, 0.16, 0.30), 'dark'); b.lights(0.95, L / 2 + 0.02, 0.82)
    if b.lod == 0:
        for x in (-w / 2 - 0.14, w / 2 + 0.14): b.box((x, yb + 0.75, 2.0), (0.10, 0.12, 0.40), 'dark')
    b.box((0, -L / 2 + 0.06, 0.62), (w, 0.10, 0.26), 'rear', {'-y': 'hazard'}); return yb - 0.98


def catering(b, z=2.70):
    """餐勤升降車：廂體由剪式機構升到艙門高度（z＝平台離地高），前平台越過駕駛室朝機身"""
    L = 8.2; truck_chassis(b, L); b.wheels((-1.05, 1.05), (2.75,), 0.48, 0.30); b.wheels((-1.0, 1.0), (-2.3,), 0.48, 0.46)
    zs = (0.95 + z) / 2; ts = math.atan2(z - 1.05, 4.6); ls = math.hypot(z - 1.05, 4.6)
    b.box((0, -1.0, z + 1.25), (2.5, 5.9, 2.45), 'white', {'+x': 'box', '-x': 'box', '+y': 'door', '-y': 'rear'}, bevel=0.05)
    for x in (-0.85, 0.85):
        for s in (-1, 1): b.box((x, -1.1, zs), (0.12, ls, 0.20), 'grey', tilt=s * ts, bevel=0.02)
    b.box((0, -1.1, 0.95), (2.0, 5.4, 0.18), 'dark'); b.box((0, 3.15, z + 0.06), (2.3, 2.5, 0.12), 'steel', {'+z': 'plate', '+y': 'rubber'}); b.rail([(-1.1, 1.95, z + 0.12), (-1.1, 4.3, z + 0.12)], 1.05); b.rail([(1.1, 1.95, z + 0.12), (1.1, 4.3, z + 0.12)], 1.05)
    for x in (-1.3, 1.3): b.cyl((x, -3.4, 0.05), (x, -3.4, 0.9), 0.06, 'steel', 8); b.cyl((x, 0.8, 0.05), (x, 0.8, 0.9), 0.06, 'steel', 8)
    b.beacon(0.8, 3.0, 2.66)


def fuel(b):
    """加油車（罐車）"""
    L = 10.4; y1 = truck_chassis(b, L); b.wheels((-1.05, 1.05), (3.75,), 0.50, 0.30); b.wheels((-1.0, 1.0), (-2.4, -3.7), 0.50, 0.46)
    y0 = -L / 2 + 0.45; b.cyl((0, y0, 2.02), (0, y1 - 0.75, 2.02), 1.13, 'tank', 24, cap='white', wrap=True); b.box((0, (y0 + y1) / 2 - 0.3, 0.98), (2.0, y1 - y0 - 0.9, 0.22), 'dark')
    b.box((0, y1 - 0.34, 1.75), (2.35, 0.62, 1.85), 'white', {'+x': 'panel', '-x': 'panel'})
    for s in (-1, 1): b.box((s * 1.12, -0.4, 0.82), (0.32, 2.3, 0.62), 'white', {'+x': 'panel' if s > 0 else 'white', '-x': 'panel' if s < 0 else 'white'})
    if b.lod == 0:
        for y in np.linspace(y0 + 0.9, y1 - 1.5, 3): b.cyl((0, y, 3.12), (0, y, 3.24), 0.28, 'steel', 12)
        b.box((0, (y0 + y1) / 2 - 0.3, 3.17), (0.62, y1 - y0 - 1.4, 0.04), 'plate'); b.rail([(0.42, y0 + 0.5, 3.16), (0.42, y1 - 1.0, 3.16)], 0.45, 'steel')
        b.cyl((1.05, 1.6, 1.35), (1.32, 1.6, 1.35), 0.34, 'hose', 14, cap='hose')
    b.beacon(-0.8, 4.0, 2.66)


def hydrant(b):
    """地下加油栓車（小型平台車）"""
    L = 6.6; y1 = truck_chassis(b, L, 2.2); b.wheels((-0.95, 0.95), (2.1,), 0.42, 0.26); b.wheels((-0.92, 0.92), (-1.9,), 0.42, 0.40)
    b.box((0, -1.1, 0.98), (2.15, 4.0, 0.16), 'white', {'+z': 'plate'}); b.box((0, 0.35, 1.65), (2.0, 0.85, 1.2), 'white', {'+x': 'panel', '-x': 'panel', '-y': 'panel'}); b.cyl((-0.55, -0.9, 1.75), (0.55, -0.9, 1.75), 0.42, 'hose', 16, cap='steel')
    b.box((0, -2.25, 1.95), (1.9, 1.3, 0.12), 'steel', {'+z': 'plate'}); b.rail([(-0.92, -2.85, 2.0), (-0.92, -1.65, 2.0)], 1.0); b.rail([(0.92, -2.85, 2.0), (0.92, -1.65, 2.0)], 1.0)
    for x in (-0.8, 0.8): b.cyl((x, -2.25, 1.0), (x, -2.25, 1.95), 0.07, 'steel', 8)
    b.beacon(0.7, 2.2, 2.66)


def gpu(b):
    """地面電源車（拖車式）"""
    b.box((0, 0, 1.02), (1.65, 3.0, 1.05), 'white', {'+x': 'grille', '-y': 'panel', '-x': 'door'}, bevel=0.06); b.box((0, 0, 0.40), (1.35, 2.9, 0.18), 'dark'); b.wheels((-0.72, 0.72), (-0.95, 0.95), 0.32, 0.2)
    b.cyl((0.4, 0.8, 1.54), (0.4, 0.8, 1.85), 0.07, 'steel', 8); b.cyl((0, 1.5, 0.45), (0, 2.3, 0.35), 0.045, 'yellow', 6); b.box((-0.84, -0.4, 0.95), (0.06, 0.9, 0.14), 'hazard', bevel=0.01)
    if b.lod == 0:
        b.cyl((0.84, -0.7, 0.9), (0.98, -0.7, 0.9), 0.30, 'hose', 14, cap='hose')
    b.beacon(-0.5, -1.0, 1.56)


def stairs(b, z1=2.62):
    """自走式登機梯：高端在車頭（平台離地 z1＋0.09 m）"""
    b.box((0, -0.4, 0.70), (2.1, 7.0, 0.36), 'white', {'-y': 'rear'}, bevel=0.05); b.wheels((-0.92, 0.92), (-2.8, 2.1), 0.40, 0.26); b.box((-0.55, -2.9, 1.25), (0.9, 1.0, 0.8), 'white', {'-y': 'panel'}); b.box((0.6, 1.2, 1.1), (0.7, 1.6, 0.5), 'white', {'+x': 'grille'})
    n = 15; y0, y1, z0 = -3.6, 2.9, 0.45
    for i in range(n if b.lod == 0 else 6):
        t = (i + 0.5) / (n if b.lod == 0 else 6); d = (y1 - y0) / (n if b.lod == 0 else 6); b.box((0.1, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t), (1.45, d * 1.05, 0.06 if b.lod == 0 else 0.3), 'plate', bevel=0.0)
    a_ = math.atan2(z1 - z0, y1 - y0); ln = math.hypot(y1 - y0, z1 - z0)
    for x in (-0.68, 0.88): b.box((x, (y0 + y1) / 2, (z0 + z1) / 2 - 0.05), (0.07, ln, 0.30), 'white', tilt=a_, bevel=0.015); b.box((x, (y0 + y1) / 2, (z0 + z1) / 2 + 0.55), (0.03, ln, 0.75), 'glass', tilt=a_, bevel=0.0); b.rail([(x, y0, z0 + 0.1), (x, y1, z1 + 0.1)], 1.0, 'steel', 2.0)
    zp = z1 + 0.03; b.box((0.1, 3.75, zp), (1.9, 1.8, 0.12), 'white', {'+z': 'plate', '+y': 'rubber'}); b.rail([(-0.8, 2.95, zp + 0.06), (-0.8, 4.6, zp + 0.06)], 1.05, 'steel'); b.rail([(1.0, 2.95, zp + 0.06), (1.0, 4.6, zp + 0.06)], 1.05, 'steel')
    for x in (-0.6, 0.8): b.cyl((x, 2.6, 0.8), (x, 3.4, z1 - 0.05), 0.07, 'steel', 8)
    b.beacon(-0.7, -3.0, 1.66)


def bus(b):
    """機坪接駁車"""
    b.box((0, 0, 1.72), (2.95, 13.2, 2.66), 'white', {'+x': 'busside', '-x': 'busside', '+y': 'busfront', '-y': 'busfront'}, bevel=0.10); b.box((0, 0, 0.36), (2.7, 12.6, 0.24), 'dark'); b.wheels((-1.28, 1.28), (4.9, -4.6), 0.46, 0.30)
    b.box((0, -1.5, 3.12), (1.9, 3.2, 0.22), 'white', bevel=0.05); b.box((0, 3.4, 3.10), (1.5, 1.6, 0.18), 'white', bevel=0.05); b.beacon(0.9, 5.6, 3.05)
    if b.lod == 0:
        for x in (-1.62, 1.62): b.box((x, 6.5, 2.3), (0.16, 0.14, 0.5), 'dark')


def van(b):
    """機坪巡場車（引導車）"""
    b.box((0, 0, 0.72), (1.85, 4.6, 0.62), 'yellow', {'+y': 'front', '-y': 'rear'}, bevel=0.10); b.box((0, -0.35, 1.36), (1.72, 3.3, 0.72), 'glass', bevel=0.08, taper=(0.86, 0.80)); b.box((0, -0.35, 1.76), (1.46, 2.6, 0.08), 'yellow', bevel=0.03)
    b.wheels((-0.82, 0.82), (1.45, -1.45), 0.35, 0.23); b.box((0, -0.3, 1.88), (1.2, 0.26, 0.13), 'amber', bevel=0.03); b.lights(0.68, 2.31, 0.80)
    if b.lod == 0:
        for sx in (-1, 1):
            for y in (1.05, -0.2, -1.7): b.cyl((sx * 0.86, y, 1.02), (sx * 0.74, y * 0.80 - 0.1, 1.72), 0.035, 'yellow', 6)


def cone(b):
    if b.lod: b.box((0, 0, 0.02), (0.36, 0.36, 0.04), 'dark'); b.cyl((0, 0, 0.04), (0, 0, 0.70), 0.13, 'orange', 10, r2=0.02); return
    b.box((0, 0, 0.02), (0.36, 0.36, 0.04), 'dark', bevel=0.0); b.cyl((0, 0, 0.04), (0, 0, 0.30), 0.13, 'orange', 10, r2=0.085); b.cyl((0, 0, 0.30), (0, 0, 0.46), 0.085, 'white', 10, r2=0.058); b.cyl((0, 0, 0.46), (0, 0, 0.70), 0.058, 'orange', 10, r2=0.02)


def chock(b):
    """一組輪擋：輪前與輪後各一，間距依輪徑約 1.2 m"""
    for s in (-1, 1): b.box((0, s * 0.60, 0.09), (0.95, 0.24, 0.18), 'yellow', bevel=0.02, taper=(1, 0.35), shift=-s * 0.02)
    b.tube([(0.5, -0.6, 0.03), (0.5, 0.6, 0.03)], 0.012, 'dark')


KINDS = dict(tug=tug, towbar=towbar, belt=belt, tractor=tractor, cart=cart, dolly=dolly, loader=loader, catering=catering, cateringW=lambda b: catering(b, 4.45), fuel=fuel, hydrant=hydrant, gpu=gpu, stairs=stairs, stairsW=lambda b: stairs(b, 4.40), bus=bus, van=van, cone=cone, chock=chock)
objs, rep = [], {}
for name, fn in KINDS.items():
    for lod in (0, 1):
        b = B(lod); fn(b); bmesh.ops.triangulate(b.bm, faces=b.bm.faces); me = bpy.data.meshes.new(f'GSE_{name}_LOD{lod}'); smooth = [f.smooth for f in b.bm.faces]; b.bm.to_mesh(me); b.bm.free()
        me.materials.append(mat); me.polygons.foreach_set('use_smooth', smooth); o = bpy.data.objects.new(me.name, me); bpy.context.scene.collection.objects.link(o); objs.append(o); rep[o.name] = len(me.polygons); o['version'] = 'v01'
print('GSE', json.dumps(rep), 'total', sum(rep.values()))
bpy.context.view_layer.update()
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', use_selection=True, export_extras=True, export_apply=True, export_image_format='AUTO', export_lights=False, export_cameras=False)
for i, o in enumerate(objs): o.location = ((i // 2) % 6 * 9, -(i // 12) * 17, 0) if i % 2 == 0 else ((i // 2) % 6 * 9, -(i // 12) * 17 - 70, 0)
if PREVIEW:
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 20; sc.render.resolution_x, sc.render.resolution_y = 1800, 1000
    wd = bpy.data.worlds.new('w'); sc.world = wd; wd.use_nodes = True; wd.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.62, 0.85, 1); sun = bpy.data.objects.new('s', bpy.data.lights.new('s', 'SUN')); sun.data.energy = 3.4; sun.rotation_euler = (0.8, 0.25, 0.7); sc.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=400); g = bpy.context.object; gm = bpy.data.materials.new('g'); gm.use_nodes = True; gm.node_tree.nodes['Principled BSDF'].inputs[0].default_value = (0.32, 0.32, 0.31, 1); g.data.materials.append(gm)
    cd = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cd); sc.collection.objects.link(co); sc.camera = co; cd.lens = 42
    p, t = Vector((44, 34, 26)), Vector((21, -14, 0)); co.location = p; co.rotation_euler = (t - p).to_track_quat('-Z', 'Y').to_euler(); sc.render.image_settings.file_format = 'JPEG'; sc.render.filepath = os.path.abspath(PREVIEW); bpy.ops.render.render(write_still=True)
    for o in (g, co, sun): bpy.data.objects.remove(o)
for im in (base, orm): im.filepath = '//' + os.path.relpath(os.path.abspath(bpy.path.abspath(im.filepath_raw)), os.path.dirname(os.path.abspath(OUT_BLEND)))
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT_BLEND), compress=True, relative_remap=False)
