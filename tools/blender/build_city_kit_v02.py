# 台灣城市建築套件 v02（Q3）：2048² 圖集（底色＋夜間窗光），所有元件單一材質
# 用法：python3 build_city_kit_v02.py <out_blend> <out_glb> <tex_dir> <report_json>   （需 bpy 模組；或 blender -b -P … -- 同參數）
# 座標：Blender +Z 上；元件原點在地面中心；正面（臨街）朝 -Y；1 單位 = 1 m
#
# v02 相對 v01：
# - 圖集 1024²（每格 128 px）→ 2048²（每格 256 px），新增南部磚紅／土黃磁磚、洗石子、鐵捲門、鐵皮廠房、紅磚與紅瓦等材質。
# - 立面加上實體凹凸：冷氣室外機、外凸鐵窗、陽台樓板與欄杆、一樓雨遮、女兒牆、直立招牌（v01 只有平面貼圖）。
# - 新增元件：華廈 8F／12F、南部透天厝一排、南部騎樓街屋、巴洛克立面街屋（以風格呈現，不複製特定建築）、鐵皮工廠、三合院。
# - 既有 9 個元件名稱不變（城市選型沿用），細節同步提升；每棟三角面 ≤ 8,000（效能預算 v2，C 級）。
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector

OUT_BLEND, OUT_GLB, TEX, REP = sys.argv[-4], sys.argv[-3], sys.argv[-2], sys.argv[-1]
os.makedirs(TEX, exist_ok=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
col = bpy.data.collections.new('CityKit'); bpy.context.scene.collection.children.link(col)
rng = np.random.default_rng(2026)

# ---------------------------------------------------------------------------
# 圖集：8 × 8 格，每格 256 px；每格對應一種立面模組（1 層 × 1 開間）或材料
# ---------------------------------------------------------------------------
N, T = 8, 256
S = N * T
base = np.zeros((S, S, 3), np.float32)
emis = np.zeros((S, S, 3), np.float32)
yy, xx = np.mgrid[0:T, 0:T] / T          # 0..1（y 由上而下）
TILES = {}
Z3 = lambda: np.zeros((T, T, 3), np.float32)

def tile(name, r, c, fn):
    b, e = fn()
    base[r * T:(r + 1) * T, c * T:(c + 1) * T] = b
    emis[r * T:(r + 1) * T, c * T:(c + 1) * T] = e
    TILES[name] = (r, c)

def solid(rgb, noise=0.03):
    a = np.ones((T, T, 3), np.float32) * np.array(rgb, np.float32)
    # 低頻髒污＋高頻顆粒
    low = np.kron(rng.random((8, 8)), np.ones((T // 8, T // 8)))[..., None].astype(np.float32)
    return a * (0.94 + 0.08 * low) + (rng.random((T, T, 1)).astype(np.float32) - 0.5) * noise

def tiles_wall(rgb, nx=16, ny=24):
    a = solid(rgb, 0.025); grout = ((xx * nx) % 1 < 0.07) | ((yy * ny) % 1 < 0.07)
    a[grout] *= 0.88
    a *= (1 - 0.10 * yy ** 3)[..., None]          # 下緣雨水污漬
    return a

def brick(rgb):
    a = solid(rgb, 0.05); row = (yy * 28).astype(int)
    off = np.where(row % 2 == 0, 0.0, 0.5)
    mortar = ((yy * 28) % 1 < 0.12) | (((xx * 9) + off) % 1 < 0.06)
    a[mortar] = (0.72, 0.68, 0.62)
    return a

def window(wall_rgb, grille=False, balcony=False, glass=(0.22, 0.28, 0.33), arch=False, wall=None, alu=False):
    a = wall(wall_rgb) if wall else tiles_wall(wall_rgb); e = Z3()
    win = (xx > 0.18) & (xx < 0.82) & (yy > 0.2) & (yy < 0.72)
    if arch:  # 拱形窗頂
        cx, r = 0.5, 0.32
        win = (xx > 0.18) & (xx < 0.82) & (yy < 0.72) & ((yy > 0.36) | (((xx - cx) ** 2 + (yy - 0.36) ** 2) < r ** 2))
        trim = (((xx - cx) ** 2 + (yy - 0.36) ** 2) < (r + 0.05) ** 2) & ~win & (yy < 0.4)
        a[trim] = np.array(wall_rgb) * 1.12
    a[win] = glass
    # 玻璃反光漸層與窗簾
    a[win] += (0.10 * (1 - yy) * (xx > 0.5))[win][:, None]
    curtain_side = rng.random() < 0.5
    cur = win & ((xx < 0.34) if curtain_side else (xx > 0.66)) & (rng.random() < 0.6)
    a[cur] = rng.choice([(0.78, 0.74, 0.62), (0.62, 0.70, 0.78), (0.80, 0.80, 0.80)])
    if rng.random() < 0.62:
        warm = rng.choice([(1.0, 0.82, 0.55), (0.95, 0.95, 1.0), (1.0, 0.9, 0.7)])
        e[win] = warm; e[cur] = np.array(warm) * 0.6
    frame = win & (((xx - 0.18) % (0.32 if not alu else 0.21) < 0.025) | (yy > 0.695))
    a[frame] = (0.78, 0.78, 0.76) if not alu else (0.62, 0.64, 0.66); e[frame] = 0
    if grille:
        g = win & (((xx * 20) % 1 < 0.16) | ((yy * 10) % 1 < 0.14))
        a[g] = (0.35, 0.36, 0.38); e[g] *= 0.2
    if balcony:
        rail = (yy > 0.72) & (yy < 0.9); a[rail] = np.array(wall_rgb) * 0.82
        a[(yy > 0.72) & (yy < 0.75)] = (0.5, 0.5, 0.5)
    a[yy > 0.93] = np.array(wall_rgb) * 0.7        # 樓板線
    a[(yy > 0.72) & (yy < 0.75) & (xx > 0.15) & (xx < 0.85)] *= 0.8   # 窗台
    return a, e

def plain(rgb, wall=None): return (wall(rgb) if wall else tiles_wall(rgb)), Z3()

def shopfront(wall_rgb, sign=None):
    a = tiles_wall(wall_rgb); e = Z3()
    shutter = (xx > 0.06) & (xx < 0.94) & (yy > 0.32)
    a[shutter] = (0.55, 0.57, 0.6); a[shutter & ((yy * 40) % 1 < 0.25)] = (0.42, 0.44, 0.47)
    # 半開鐵捲門露出店內燈光
    open_ = shutter & (yy > 0.62) & (xx > 0.2) & (xx < 0.8)
    a[open_] = (0.35, 0.3, 0.25); e[open_] = (1.0, 0.86, 0.6)
    sg = (yy > 0.05) & (yy < 0.27) & (xx > 0.04) & (xx < 0.96)
    sc = sign or tuple(rng.choice([(0.8, 0.15, 0.12), (0.1, 0.4, 0.75), (0.95, 0.75, 0.1), (0.15, 0.6, 0.3)]))
    a[sg] = sc; e[sg] = np.array(sc) * 0.9
    # 招牌上的抽象字塊（無文字）
    for k in range(4):
        blk = sg & (xx > 0.14 + k * 0.19) & (xx < 0.27 + k * 0.19) & (yy > 0.09) & (yy < 0.23)
        a[blk] = (0.97, 0.97, 0.95); e[blk] = (1.0, 1.0, 0.95)
    return a, e

def shutter_full(rgb=(0.62, 0.64, 0.66)):
    a = solid(rgb, 0.02); a[(yy * 44) % 1 < 0.3] *= 0.8; a[yy < 0.08] = (0.5, 0.5, 0.5); return a, Z3()

def arcade(wall_rgb, wall=None):
    a = (wall(wall_rgb) if wall else tiles_wall(wall_rgb)); e = Z3()
    opening = (xx > 0.12) & (xx < 0.88) & (yy > 0.22); a[opening] = (0.12, 0.12, 0.13)
    inner = opening & (yy > 0.42) & (xx > 0.2) & (xx < 0.8); a[inner] = (0.32, 0.28, 0.22); e[inner] = (0.95, 0.75, 0.5)
    lamp = opening & (yy > 0.24) & (yy < 0.28) & (np.abs(xx - 0.5) < 0.08); e[lamp] = (1, 1, 0.9)
    return a, e

def curtain(tint):
    a = solid(tint, 0.02); e = Z3()
    m = ((xx * 4) % 1 < 0.04) | (yy % 1 > 0.92); a[m] = (0.7, 0.72, 0.74)
    a[~m] += (0.12 * (1 - yy))[~m][:, None]
    pane = ~m; lit = rng.random((4,)) < 0.55; col_i = np.minimum((xx * 4).astype(int), 3)
    e[pane & lit[col_i]] = (0.9, 0.88, 0.78); return a, e

def corrugated(rgb, n=24):
    a = solid(rgb, 0.01) * (0.85 + 0.15 * np.sin(xx * math.pi * n)[..., None])
    a *= (1 - 0.12 * yy)[..., None]
    rust = (rng.random((T, T)) < 0.004); a[rust] = np.array(rgb) * 0.55
    return a, Z3()

def roof_tiles(rgb, rows=12):
    a = solid(rgb, 0.04) * (0.78 + 0.22 * ((yy * rows) % 1)[..., None])
    a *= (0.92 + 0.08 * np.sin(xx * math.pi * 18))[..., None]; return a, Z3()

def track():
    a = solid((0.72, 0.28, 0.22), 0.03); lines = (yy * 8) % 1 < 0.04; a[lines] = (0.95, 0.95, 0.95); return a, Z3()

def ridge():
    a = solid((0.85, 0.3, 0.2), 0.05)
    for k, c in enumerate([(0.1, 0.55, 0.4), (0.95, 0.75, 0.15), (0.2, 0.4, 0.8)]):
        band = (yy > k / 3) & (yy < k / 3 + 0.12); a[band] = c
    return a, Z3()

def ac_unit():
    a = solid((0.86, 0.86, 0.84), 0.02)
    fan = ((xx - 0.36) ** 2 + (yy - 0.5) ** 2) < 0.09
    a[fan] = (0.25, 0.26, 0.27); a[fan & (((xx * 30) % 1) < 0.5)] = (0.4, 0.4, 0.4)
    a[(xx > 0.75) & (xx < 0.92) & (yy > 0.2) & (yy < 0.8)] = (0.7, 0.7, 0.68)
    return a, Z3()

def cage():
    a = solid((0.30, 0.32, 0.34), 0.03)
    holes = ((xx * 14) % 1 > 0.2) & ((yy * 7) % 1 > 0.18)
    a[holes] = (0.16, 0.19, 0.22)                      # 透出後方暗窗
    a[yy < 0.06] = (0.45, 0.46, 0.48); return a, Z3()

def baroque_top(rgb):
    """山牆裝飾（洗石子＋浮雕框、花草紋以幾何簡化）"""
    a = solid(rgb, 0.03); e = Z3()
    frame = ((xx > 0.08) & (xx < 0.92) & (yy > 0.25) & (yy < 0.85)) & ~((xx > 0.14) & (xx < 0.86) & (yy > 0.31) & (yy < 0.79))
    a[frame] = np.array(rgb) * 1.15
    med = ((xx - 0.5) ** 2 / 0.06 + (yy - 0.55) ** 2 / 0.03) < 1
    a[med] = np.array(rgb) * 0.82
    a[yy < 0.12] = np.array(rgb) * 1.1
    return a, e

def sign_v():
    a = solid((0.1, 0.1, 0.12), 0.01); e = Z3()
    face = (xx > 0.1) & (xx < 0.9) & (yy > 0.03) & (yy < 0.97)
    c = np.array((0.9, 0.2, 0.15)); a[face] = c; e[face] = c * 0.9
    for k in range(5):
        blk = face & (yy > 0.08 + k * 0.18) & (yy < 0.2 + k * 0.18) & (xx > 0.25) & (xx < 0.75)
        a[blk] = (1, 0.95, 0.8); e[blk] = (1, 0.95, 0.8)
    return a, e

def factory_door():
    a, _ = shutter_full((0.70, 0.72, 0.74)); a[(xx < 0.05) | (xx > 0.95)] = (0.4, 0.42, 0.45); return a, Z3()

def factory_win():
    a, _ = corrugated((0.78, 0.80, 0.82)); e = Z3()
    w = (yy > 0.1) & (yy < 0.35) & (xx > 0.1) & (xx < 0.9); a[w] = (0.3, 0.38, 0.42); e[w] = np.array((0.85, 0.9, 1.0)) * float(rng.random() < 0.5)
    return a, e

def sanhe_door():
    a = brick((0.66, 0.26, 0.18)); e = Z3()
    d = (xx > 0.3) & (xx < 0.7) & (yy > 0.25); a[d] = (0.42, 0.24, 0.14)
    a[d & ((xx * 10) % 1 < 0.08)] = (0.3, 0.17, 0.1)
    w = ((xx > 0.06) & (xx < 0.22) | (xx > 0.78) & (xx < 0.94)) & (yy > 0.3) & (yy < 0.6)
    a[w] = (0.2, 0.22, 0.2); a[w & ((xx * 30) % 1 < 0.3)] = (0.45, 0.28, 0.16)
    e[w] = np.array((0.9, 0.7, 0.45)) * 0.6
    return a, e

def courtyard():
    a = solid((0.62, 0.42, 0.34), 0.05)
    a[((xx * 10) % 1 < 0.04) | ((yy * 10) % 1 < 0.04)] *= 0.85; return a, Z3()

def glass_rail():
    a = solid((0.55, 0.62, 0.66), 0.02); a[yy < 0.08] = (0.7, 0.7, 0.7); a[(xx * 6) % 1 < 0.03] = (0.6, 0.6, 0.6); return a, Z3()

def eave():
    a = solid((0.70, 0.78, 0.80), 0.02); a[(xx * 12) % 1 < 0.06] = (0.55, 0.6, 0.62); return a, Z3()

BEIGE, WHITE, GRAY, PINK = (0.80, 0.73, 0.60), (0.88, 0.87, 0.84), (0.62, 0.62, 0.61), (0.82, 0.70, 0.68)
BRICKR, OCHRE, MINT = (0.66, 0.36, 0.28), (0.80, 0.64, 0.40), (0.66, 0.78, 0.70)
WASH = (0.74, 0.70, 0.62)          # 洗石子
HUASHA = (0.78, 0.76, 0.72)
# 列 0
tile('beige_win', 0, 0, lambda: window(BEIGE)); tile('beige_grille', 0, 1, lambda: window(BEIGE, grille=True))
tile('beige_balc', 0, 2, lambda: window(BEIGE, balcony=True)); tile('beige_wall', 0, 3, lambda: plain(BEIGE))
tile('pink_win', 0, 4, lambda: window(PINK, grille=True)); tile('pink_wall', 0, 5, lambda: plain(PINK))
tile('brick_win', 0, 6, lambda: window(BRICKR)); tile('brick_wall', 0, 7, lambda: plain(BRICKR))
# 列 1
tile('white_win', 1, 0, lambda: window(WHITE)); tile('white_grille', 1, 1, lambda: window(WHITE, grille=True))
tile('white_balc', 1, 2, lambda: window(WHITE, balcony=True)); tile('white_wall', 1, 3, lambda: plain(WHITE))
tile('ochre_win', 1, 4, lambda: window(OCHRE)); tile('ochre_grille', 1, 5, lambda: window(OCHRE, grille=True))
tile('ochre_wall', 1, 6, lambda: plain(OCHRE)); tile('mint_win', 1, 7, lambda: window(MINT, grille=True))
# 列 2
tile('gray_win', 2, 0, lambda: window(GRAY)); tile('gray_grille', 2, 1, lambda: window(GRAY, grille=True))
tile('shop', 2, 2, lambda: shopfront(GRAY)); tile('arcade', 2, 3, lambda: arcade(GRAY))
tile('shutter', 2, 4, shutter_full); tile('shop_b', 2, 5, lambda: shopfront(OCHRE, sign=(0.95, 0.75, 0.1)))
tile('arcade_s', 2, 6, lambda: arcade(OCHRE)); tile('baroque_top', 2, 7, lambda: baroque_top(WASH))
# 列 3
tile('curtain_a', 3, 0, lambda: curtain((0.30, 0.42, 0.50))); tile('curtain_b', 3, 1, lambda: curtain((0.42, 0.48, 0.52)))
tile('office_band', 3, 2, lambda: window((0.55, 0.56, 0.58), glass=(0.25, 0.32, 0.38)))
tile('huasha_win', 3, 3, lambda: window(HUASHA, alu=True, glass=(0.28, 0.34, 0.36)))
tile('huasha_balc', 3, 4, lambda: window(HUASHA, alu=True, balcony=True)); tile('huasha_wall', 3, 5, lambda: plain(HUASHA, wall=lambda c: tiles_wall(c, 10, 14)))
tile('concrete', 3, 6, lambda: plain((0.66, 0.66, 0.64), wall=lambda c: solid(c, 0.04))); tile('glass_rail', 3, 7, glass_rail)
# 列 4
tile('metal_blue', 4, 0, lambda: corrugated((0.20, 0.42, 0.68))); tile('metal_green', 4, 1, lambda: corrugated((0.24, 0.55, 0.40)))
tile('metal_red', 4, 2, lambda: corrugated((0.55, 0.28, 0.20))); tile('roof_concrete', 4, 3, lambda: plain((0.55, 0.55, 0.53), wall=lambda c: solid(c, 0.05)))
tile('tank', 4, 4, lambda: corrugated((0.82, 0.84, 0.86), 40)); tile('metal_gray', 4, 5, lambda: corrugated((0.66, 0.68, 0.70)))
tile('metal_white', 4, 6, lambda: corrugated((0.86, 0.87, 0.86))); tile('ac', 4, 7, ac_unit)
# 列 5
tile('temple_wall', 5, 0, lambda: plain((0.62, 0.16, 0.12), wall=lambda c: solid(c, 0.03))); tile('temple_roof', 5, 1, lambda: roof_tiles((0.88, 0.48, 0.15)))
tile('temple_ridge', 5, 2, ridge); tile('stone', 5, 3, lambda: plain((0.66, 0.64, 0.60), wall=lambda c: tiles_wall(c, 6, 6)))
tile('sanhe_brick', 5, 4, lambda: plain((0.66, 0.26, 0.18), wall=brick)); tile('sanhe_roof', 5, 5, lambda: roof_tiles((0.70, 0.30, 0.20), 16))
tile('sanhe_door', 5, 6, sanhe_door); tile('courtyard', 5, 7, courtyard)
# 列 6
tile('track', 6, 0, track); tile('field', 6, 1, lambda: plain((0.30, 0.55, 0.26), wall=lambda c: solid(c, 0.06)))
tile('school_win', 6, 2, lambda: window((0.92, 0.86, 0.70), balcony=True)); tile('school_wall', 6, 3, lambda: plain((0.92, 0.86, 0.70)))
tile('factory_door', 6, 4, factory_door); tile('factory_win', 6, 5, factory_win); tile('sign_v', 6, 6, sign_v); tile('cage', 6, 7, cage)
# 列 7
tile('baroque_win', 7, 0, lambda: window(WASH, arch=True, wall=lambda c: solid(c, 0.04)))
tile('baroque_wall', 7, 1, lambda: plain(WASH, wall=lambda c: solid(c, 0.04)))
tile('baroque_shop', 7, 2, lambda: arcade(WASH, wall=lambda c: solid(c, 0.04)))
tile('parapet', 7, 3, lambda: plain((0.72, 0.72, 0.70), wall=lambda c: solid(c, 0.04)))
tile('roof_dark', 7, 4, lambda: roof_tiles((0.32, 0.33, 0.35))); tile('eave', 7, 5, eave)
tile('brick_grille', 7, 6, lambda: window(BRICKR, grille=True)); tile('ochre_balc', 7, 7, lambda: window(OCHRE, balcony=True))

def save(name, arr):
    im = bpy.data.images.new(name, S, S, alpha=False)
    px = np.ones((S, S, 4), np.float32); px[..., :3] = np.clip(arr, 0, 1)
    im.pixels.foreach_set(np.ascontiguousarray(px[::-1]).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save(); return im
IB = save('T_City_Atlas_v02_BaseColor', base); IE = save('T_City_Atlas_v02_Emission', emis)
MAT = bpy.data.materials.new('M_City_Atlas'); MAT.use_nodes = True
nt = MAT.node_tree; b = nt.nodes['Principled BSDF']
tb = nt.nodes.new('ShaderNodeTexImage'); tb.image = IB
te = nt.nodes.new('ShaderNodeTexImage'); te.image = IE
nt.links.new(tb.outputs['Color'], b.inputs['Base Color']); nt.links.new(te.outputs['Color'], b.inputs['Emission Color'])
b.inputs['Emission Strength'].default_value = 1.0; b.inputs['Roughness'].default_value = 0.78

def uv_rect(name):
    r, c = TILES[name]; pad = 3.0 / S
    u0, u1 = c / N + pad, (c + 1) / N - pad
    v1, v0 = 1 - r / N - pad, 1 - (r + 1) / N + pad
    return u0, v0, u1, v1

# ---------------------------------------------------------------------------
# 幾何工具
# ---------------------------------------------------------------------------
class Kit:
    def __init__(self, seed):
        self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('UVMap'); self.r = np.random.default_rng(seed)

    def quad(self, p0, p1, p2, p3, tname, uv=None):
        vs = [self.bm.verts.new(p) for p in (p0, p1, p2, p3)]
        f = self.bm.faces.new(vs); u0, v0, u1, v1 = uv_rect(tname)
        if uv:  # 局部 UV（0..1）映射到格內
            pts = [(u0 + (u1 - u0) * a, v0 + (v1 - v0) * c) for a, c in uv]
        else:
            pts = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
        for l, t in zip(f.loops, pts): l[self.uv].uv = t
        return f

    def tri(self, p0, p1, p2, tname):
        vs = [self.bm.verts.new(p) for p in (p0, p1, p2)]
        f = self.bm.faces.new(vs); u0, v0, u1, v1 = uv_rect(tname)
        for l, t in zip(f.loops, ((u0, v0), (u1, v0), ((u0 + u1) / 2, v1))): l[self.uv].uv = t

    def wall_box(self, p, q, za, zb, depth, side, front, top=None, bottom=None):
        """沿牆面 p→q（逆時針朝外）往外凸出 depth 的盒子（無背面）"""
        p, q = Vector(tuple(p)[:2]), Vector(tuple(q)[:2]); d = (q - p).normalized(); n = Vector((d.y, -d.x))
        p2, q2 = p + n * depth, q + n * depth
        self.quad((p2.x, p2.y, za), (q2.x, q2.y, za), (q2.x, q2.y, zb), (p2.x, p2.y, zb), front)
        self.quad((p.x, p.y, za), (p2.x, p2.y, za), (p2.x, p2.y, zb), (p.x, p.y, zb), side)
        self.quad((q2.x, q2.y, za), (q.x, q.y, za), (q.x, q.y, zb), (q2.x, q2.y, zb), side)
        self.quad((p2.x, p2.y, zb), (q2.x, q2.y, zb), (q.x, q.y, zb), (p.x, p.y, zb), top or side)
        if bottom: self.quad((p.x, p.y, za), (q.x, q.y, za), (q2.x, q2.y, za), (p2.x, p2.y, za), bottom)

    def facade(self, a, bpt, z0, floors, fh, bays, pick, detail):
        a, bpt = Vector(a), Vector(bpt)
        for fl in range(floors):
            for k in range(bays):
                p = a.lerp(bpt, k / bays); q = a.lerp(bpt, (k + 1) / bays)
                za, zb = z0 + fl * fh, z0 + (fl + 1) * fh
                t = pick(fl, k)
                self.quad((p.x, p.y, za), (q.x, q.y, za), (q.x, q.y, zb), (p.x, p.y, zb), t)
                if detail: self.bay_detail(p, q, za, zb, fh, t, fl, detail)

    def bay_detail(self, p, q, za, zb, fh, t, fl, det):
        p, q = p.to_2d(), q.to_2d()
        r = self.r; w = (q - p).length
        if w < 2.2: return
        if t.endswith('_balc') and det.get('balcony', True):
            # 陽台樓板＋欄杆（下一層樓板高度）
            self.wall_box(p.lerp(q, 0.06), p.lerp(q, 0.94), za, za + 0.16, 1.05, 'concrete', 'concrete', 'concrete', 'concrete')
            d = (q - p).normalized(); n = Vector((d.y, -d.x)) * 1.05
            a2, b2 = p.lerp(q, 0.06) + n, p.lerp(q, 0.94) + n
            self.quad((a2.x, a2.y, za + 0.16), (b2.x, b2.y, za + 0.16), (b2.x, b2.y, za + 1.15), (a2.x, a2.y, za + 1.15), det.get('rail', 'glass_rail'))
        elif t.endswith('_grille') and r.random() < det.get('cage', 0.8):
            # 外凸鐵窗
            self.wall_box(p.lerp(q, 0.15), p.lerp(q, 0.85), za + 0.55, za + 0.55 + fh * 0.62, 0.38, 'cage', 'cage', 'metal_gray', 'metal_gray')
        if t.endswith(('_win', '_grille', '_balc')) and r.random() < det.get('ac', 0.35):
            # 冷氣室外機（窗下或窗側）
            s = 0.04 if r.random() < 0.5 else 0.7
            z = za + (0.25 if not t.endswith('_balc') else 1.3)
            self.wall_box(p.lerp(q, s), p.lerp(q, min(0.96, s + 0.85 / w)), z, z + 0.58, 0.32, 'concrete', 'ac', 'concrete')
        if fl == 0 and t in ('shop', 'shop_b', 'shutter') and det.get('eave', True):
            # 一樓雨遮
            self.wall_box(p, q, zb - 0.45, zb - 0.3, 1.2, 'eave', 'eave', 'eave', 'eave')
        if fl == 0 and t in ('shop', 'shop_b') and r.random() < det.get('sign', 0.3):
            # 直立招牌（凸出牆面，夜間發光）
            m = p.lerp(q, 0.5); d = (q - p).normalized(); n = Vector((d.y, -d.x))
            c0, c1 = m + n * 0.2, m + n * 1.1
            for s in (1, -1):
                o = d * 0.08 * s
                self.quad((c0.x + o.x, c0.y + o.y, zb + 0.3), (c1.x + o.x, c1.y + o.y, zb + 0.3), (c1.x + o.x, c1.y + o.y, zb + 3.3), (c0.x + o.x, c0.y + o.y, zb + 3.3), 'sign_v')

    def block(self, cx, cy, w, d, z0, floors, fh, pick, roof='roof_concrete', bay_w=3.4, detail=None, sides=(1, 1, 1, 1)):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
        edges = (((x0, y0), (x1, y0), w), ((x1, y0), (x1, y1), d), ((x1, y1), (x0, y1), w), ((x0, y1), (x0, y0), d))
        for (a, b2, length), on in zip(edges, sides):
            self.facade((*a, 0), (*b2, 0), z0, floors, fh, max(1, round(length / bay_w)), pick, detail if on else None)
        zt = z0 + floors * fh
        self.quad((x0, y0, zt), (x1, y0, zt), (x1, y1, zt), (x0, y1, zt), roof)
        return zt

    def parapet(self, cx, cy, w, d, z, h=1.0, t=0.22, tex='parapet'):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
        for a, b2 in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            self.wall_box(a, b2, z, z + h, -t, tex, tex, tex)     # 向內凸出（牆頂一圈）
            av, bv = Vector(a), Vector(b2)
            self.quad((av.x, av.y, z), (bv.x, bv.y, z), (bv.x, bv.y, z + h), (av.x, av.y, z + h), tex)

    def box(self, cx, cy, z0, w, d, h, side, top):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; z1 = z0 + h
        for a, b2 in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            self.quad((*a, z0), (*b2, z0), (*b2, z1), (*a, z1), side)
        self.quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), top)

    def cylinder(self, cx, cy, z0, r, h, tex, seg=10):
        pts = [(cx + r * math.cos(2 * math.pi * i / seg), cy + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)]
        for i in range(seg):
            a, b2 = pts[i], pts[(i + 1) % seg]
            self.quad((*a, z0), (*b2, z0), (*b2, z0 + h), (*a, z0 + h), tex, uv=((i / seg, 0), ((i + 1) / seg, 0), ((i + 1) / seg, 1), (i / seg, 1)))
        top = [self.bm.verts.new((*p, z0 + h)) for p in pts]
        f = self.bm.faces.new(top); u0, v0, u1, v1 = uv_rect(tex)
        for l in f.loops: l[self.uv].uv = ((u0 + u1) / 2, (v0 + v1) / 2)

    def gable(self, cx, cy, z0, w, d, rise, roof, wall, swallow=0.0, ridge='temple_ridge', ov=1.2):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; zr = z0 + rise
        self.quad((x0 - ov, y0 - ov, z0), (x1 + ov, y0 - ov, z0), (x1 + ov, cy, zr), (x0 - ov, cy, zr), roof)
        self.quad((x1 + ov, y1 + ov, z0), (x0 - ov, y1 + ov, z0), (x0 - ov, cy, zr), (x1 + ov, cy, zr), roof)
        for xe, s in ((x0, -1), (x1, 1)):
            v = [(xe, y0, z0), (xe, y1, z0), (xe, cy, zr)]
            if s < 0: v = [v[1], v[0], v[2]]
            self.tri(*v, wall)
        if ridge:
            self.box(cx, cy, zr - 0.2, w + 2 * ov - 1.0, 0.7, 0.9 if swallow else 0.5, ridge, ridge)
        if swallow > 0:
            for xe in (x0 - ov, x1 + ov):
                sx = -1 if xe < cx else 1
                p = [(xe - sx * 1.2, cy - 0.35, zr + 0.4), (xe + sx * swallow, cy - 0.35, zr + 0.4 + swallow * 0.9),
                     (xe + sx * swallow, cy + 0.35, zr + 0.4 + swallow * 0.9), (xe - sx * 1.2, cy + 0.35, zr + 0.4)]
                self.quad(*(p if sx > 0 else list(reversed(p))), 'temple_ridge')

    def done(self, name):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=0.001)
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free(); me.materials.append(MAT)
        o = bpy.data.objects.new(name, me); col.objects.link(o); return o

FH = 3.2
def rooftop(k, cx, cy, zt, w, d, metal, tank=True, shed=True, parapet=True):
    if parapet: k.parapet(cx, cy, w, d, zt)
    if shed:  # 頂樓鐵皮加蓋（斜屋頂）
        sw, sd = w * 0.72, d * 0.66; sx, sy = cx + w * 0.05, cy + d * 0.06
        k.box(sx, sy, zt, sw, sd, 2.7, metal, metal)
        k.gable(sx, sy, zt + 2.7, sw, sd, 0.9, metal, metal, ridge=None, ov=0.35)
    if tank:  # 不鏽鋼圓筒水塔＋鐵架
        tz = zt + (2.7 if shed else 0)
        tx, ty = cx - w * 0.3, cy - d * 0.26
        k.box(tx, ty, tz, 2.0, 1.4, 0.6, 'metal_gray', 'metal_gray')
        k.cylinder(tx, ty, tz + 0.6, 0.75, 2.1, 'tank')

DET = {'ac': 0.35, 'cage': 0.8, 'sign': 0.3}
parts = {}
seed = iter(range(100, 999))

# ---- 北部（v01 名稱沿用） ----
k = Kit(next(seed)); zt = k.block(0, 0, 16, 13, 0, 5, FH, lambda f, b: 'shop' if f == 0 else ('beige_grille' if (f + b) % 2 else 'beige_balc'), detail=DET)
rooftop(k, 0, 0, zt, 16, 13, 'metal_blue'); parts['TW_Apartment_5F_A'] = k.done('TW_Apartment_5F_A')
k = Kit(next(seed)); zt = k.block(0, 0, 18, 14, 0, 6, FH, lambda f, b: 'white_grille' if b % 3 else 'white_balc', detail=DET)
rooftop(k, 0, 0, zt, 18, 14, 'metal_green'); parts['TW_Apartment_6F_B'] = k.done('TW_Apartment_6F_B')
k = Kit(next(seed)); zt = k.block(0, 0, 15, 12, 0, 4, FH, lambda f, b: 'pink_win' if f else 'shop', detail=DET)
rooftop(k, 0, 0, zt, 15, 12, 'metal_red'); parts['TW_Apartment_4F_C'] = k.done('TW_Apartment_4F_C')

def townhouse_row(k, heights, picks, metal, south=False):
    for i, fl in enumerate(heights):
        cx = -9 + i * 6
        zt = k.block(cx, 0, 6, 14, 0, fl, FH, picks[i % len(picks)], bay_w=3.0, detail=DET, sides=(1, 0, 1, 0))
        k.parapet(cx, 0, 6, 14, zt, 0.9)
        k.box(cx, 3, zt, 3.0, 3.5, 2.8, 'white_wall' if not south else 'ochre_wall', 'roof_concrete')   # 樓梯間
        if i % 2 == 0:
            k.box(cx - 1.2, -4, zt, 1.4, 1.4, 0.5, 'metal_gray', 'metal_gray'); k.cylinder(cx - 1.2, -4, zt + 0.5, 0.65, 1.8, 'tank')
        if south and i % 2 == 1:  # 南部頂樓鐵皮棚
            k.box(cx, -2.5, zt, 5.6, 6, 2.6, metal, metal)

k = Kit(next(seed))
townhouse_row(k, (4, 3, 4, 5), [lambda f, b: 'shop' if f == 0 else ('gray_grille' if b % 2 else 'white_balc')], 'metal_blue')
parts['TW_Townhouse_Row'] = k.done('TW_Townhouse_Row')
k = Kit(next(seed)); w, d = 24, 14
zt = k.block(0, 0.0, w, d, 0, 1, 3.8, lambda f, b: 'arcade', bay_w=4.0)
zt = k.block(0, 0.0, w, d, zt, 3, FH, lambda f, b: 'gray_win' if b % 2 else 'gray_grille', bay_w=4.0, detail=DET)
rooftop(k, 0, 0, zt, w, d, 'metal_blue'); parts['TW_Arcade_Row'] = k.done('TW_Arcade_Row')
k = Kit(next(seed)); zt = k.block(0, 0, 30, 22, 0, 20, FH, lambda f, b: 'white_balc' if f % 2 else 'white_win', bay_w=3.8,
                                  detail={'ac': 0.18, 'cage': 0.0, 'sign': 0.0, 'eave': False})
k.parapet(0, 0, 30, 22, zt, 1.2)
k.box(0, 0, zt, 10, 8, 4.5, 'white_wall', 'roof_concrete'); k.cylinder(6, 3, zt, 1.4, 3.0, 'tank'); k.cylinder(-6, 3, zt, 1.4, 3.0, 'tank')
parts['TW_Residential_20F'] = k.done('TW_Residential_20F')
k = Kit(next(seed)); zt = k.block(0, 0, 32, 32, 0, 28, 3.8, lambda f, b: 'curtain_a' if f % 7 else 'office_band', bay_w=4.0)
k.parapet(0, 0, 32, 32, zt, 1.4, tex='curtain_b')
k.box(0, 0, zt, 14, 14, 5, 'curtain_b', 'roof_concrete')
for sx in (-1, 1):  # 頂樓空調機組
    k.box(sx * 9, 9, zt, 4, 3, 1.8, 'metal_gray', 'metal_gray')
parts['TW_Office_28F'] = k.done('TW_Office_28F')

# ---- 華廈（中高樓，常見於台中、高雄、新北） ----
k = Kit(next(seed)); zt = k.block(0, 0, 22, 16, 0, 1, 4.0, lambda f, b: 'shop_b' if b % 2 else 'shop', bay_w=3.6, detail=DET)
zt = k.block(0, 0, 22, 16, zt, 7, FH, lambda f, b: 'huasha_balc' if b % 2 else 'huasha_win', bay_w=3.6, detail={'ac': 0.4, 'cage': 0.5, 'rail': 'huasha_wall'})
rooftop(k, 0, 0, zt, 22, 16, 'metal_gray'); parts['TW_Apartment_8F_D'] = k.done('TW_Apartment_8F_D')
k = Kit(next(seed)); zt = k.block(0, 0, 26, 18, 0, 1, 4.2, lambda f, b: 'shop', bay_w=3.8, detail=DET)
zt = k.block(0, 0, 26, 18, zt, 11, FH, lambda f, b: 'huasha_balc' if (b + f) % 3 == 0 else ('huasha_win' if b % 2 else 'huasha_wall'), bay_w=3.8,
             detail={'ac': 0.32, 'cage': 0.3, 'sign': 0.0, 'rail': 'huasha_wall'})
k.parapet(0, 0, 26, 18, zt, 1.2); k.box(0, 2, zt, 8, 6, 3.6, 'huasha_wall', 'roof_concrete'); k.cylinder(6, -4, zt, 1.2, 2.6, 'tank')
parts['TW_Huasha_12F'] = k.done('TW_Huasha_12F')

# ---- 南部（台南、高雄、嘉義常見） ----
k = Kit(next(seed))
townhouse_row(k, (4, 5, 4, 3), [
    lambda f, b: 'shutter' if f == 0 else ('brick_grille' if b % 2 else 'brick_win'),
    lambda f, b: 'shop_b' if f == 0 else ('ochre_balc' if b % 2 else 'ochre_grille'),
    lambda f, b: 'shutter' if f == 0 else ('mint_win' if b % 2 else 'white_balc')], 'metal_red', south=True)
parts['TW_South_Townhouse_Row'] = k.done('TW_South_Townhouse_Row')
k = Kit(next(seed)); w, d = 24, 14
zt = k.block(0, 0.0, w, d, 0, 1, 3.8, lambda f, b: 'arcade_s', bay_w=4.0)
zt = k.block(0, 0.0, w, d, zt, 2, FH, lambda f, b: 'ochre_grille' if b % 2 else 'ochre_win', bay_w=4.0, detail=DET)
rooftop(k, 0, 0, zt, w, d, 'metal_red', shed=True); parts['TW_South_Arcade_Row'] = k.done('TW_South_Arcade_Row')

# 巴洛克立面街屋（洗石子山牆、拱窗；風格化，不複製特定老街建築）
k = Kit(next(seed))
for i in range(4):
    cx = -9 + i * 6
    zt = k.block(cx, 0, 6, 16, 0, 1, 3.8, lambda f, b: 'baroque_shop', bay_w=6.0)
    zt = k.block(cx, 0, 6, 16, zt, 1 + (i % 2), FH, lambda f, b: 'baroque_win' if b % 2 == 0 else 'baroque_wall', bay_w=3.0, sides=(1, 0, 1, 0), detail={'ac': 0.15, 'cage': 0})
    # 立面山牆（女兒牆升高，中央梯形頂）
    y = -8.0
    k.quad((cx - 3, y, zt), (cx + 3, y, zt), (cx + 3, y, zt + 1.4), (cx - 3, y, zt + 1.4), 'baroque_top')
    k.quad((cx - 1.6, y, zt + 1.4), (cx + 1.6, y, zt + 1.4), (cx + 0.7, y, zt + 2.6), (cx - 0.7, y, zt + 2.6), 'baroque_wall',
           uv=((0, 0), (1, 0), (0.78, 1), (0.22, 1)))
    k.wall_box((cx - 3, y), (cx + 3, y), zt + 1.3, zt + 1.5, 0.25, 'baroque_wall', 'baroque_wall', 'baroque_wall', 'baroque_wall')  # 線腳
    for px in (-2.9, 2.9):  # 壁柱
        k.wall_box((cx + px - 0.25, y), (cx + px + 0.25, y), 0, zt + 1.6, 0.3, 'baroque_wall', 'baroque_wall', 'baroque_wall')
    k.gable(cx, 2, zt, 6, 12, 1.6, 'roof_dark', 'baroque_wall', ridge=None, ov=0.3)
parts['TW_Baroque_Row'] = k.done('TW_Baroque_Row')

# 鐵皮工廠（城郊、工業區）
k = Kit(next(seed)); W, D, H = 28, 20, 7.5
k.block(0, 0, W, D, 0, 1, H, lambda f, b: 'factory_door' if b in (1, 4) else 'factory_win', roof='metal_white', bay_w=4.6)
k.gable(0, 0, H, W, D, 2.2, 'metal_white', 'metal_gray', ridge=None, ov=0.5)
k.box(-W / 2 + 4, -D / 2 - 3, 0, 8, 6, 3.2, 'metal_blue', 'metal_blue')        # 前方辦公小屋
k.box(W / 2 - 2, D / 2 - 2, H, 1.2, 1.2, 5.0, 'metal_gray', 'metal_gray')  # 排氣管
k.wall_box((-W / 2, -D / 2), (W / 2, -D / 2), H - 0.6, H - 0.4, 1.4, 'metal_gray', 'metal_gray', 'metal_gray', 'metal_gray')
parts['TW_Factory_Metal'] = k.done('TW_Factory_Metal')

# 三合院（紅磚、紅瓦、曬穀場；鄉間與金門、澎湖聚落周邊）
k = Kit(next(seed))
k.quad((-13, -15, 0.08), (13, -15, 0.08), (13, 3, 0.08), (-13, 3, 0.08), 'courtyard')
def wing(cx, cy, w, d, rot):
    # rot = 0：正身（長邊朝 -Y）；1／-1：護龍（長邊朝 ±X）
    k.block(cx, cy, w, d, 0, 1, 3.4, lambda f, b: 'sanhe_door' if b % 2 == 0 else 'sanhe_brick', roof='sanhe_roof', bay_w=3.2)
    if rot == 0: k.gable(cx, cy, 3.4, w, d, 2.2, 'sanhe_roof', 'sanhe_brick', ridge='roof_dark', ov=0.6)
    else:
        # 沿 Y 的雙坡：交換長寬後以 90° 方式手動建立
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; zr = 3.4 + 1.8; ov = 0.5
        k.quad((x1 + ov, y0 - ov, 3.4), (x1 + ov, y1 + ov, 3.4), (cx, y1 + ov, zr), (cx, y0 - ov, zr), 'sanhe_roof')
        k.quad((x0 - ov, y1 + ov, 3.4), (x0 - ov, y0 - ov, 3.4), (cx, y0 - ov, zr), (cx, y1 + ov, zr), 'sanhe_roof')
        k.tri((x1, y0, 3.4), (x0, y0, 3.4), (cx, y0, zr), 'sanhe_brick'); k.tri((x0, y1, 3.4), (x1, y1, 3.4), (cx, y1, zr), 'sanhe_brick')
        k.box(cx, cy, zr - 0.15, 0.5, d + 2 * ov - 0.6, 0.4, 'roof_dark', 'roof_dark')
wing(0, 8, 26, 8, 0)
wing(-10, -5, 6, 18, 1); wing(10, -5, 6, 18, -1)
parts['TW_Sanheyuan'] = k.done('TW_Sanheyuan')

# ---- 廟宇與校園（v01 名稱沿用，細節提升） ----
k = Kit(next(seed))
k.box(0, -10, 0, 30, 40, 0.4, 'stone', 'stone')
k.box(0, 0, 0.4, 22, 10, 6, 'temple_wall', 'temple_wall')
k.gable(0, 0, 6.4, 22, 10, 4.0, 'temple_roof', 'temple_wall', swallow=2.2)
k.box(0, 14, 0.4, 26, 14, 7.5, 'temple_wall', 'temple_wall')
k.gable(0, 14, 7.9, 26, 14, 5.0, 'temple_roof', 'temple_wall', swallow=2.8)
k.box(0, 14, 7.9 + 5.0 + 0.5, 6, 3, 2.0, 'temple_ridge', 'temple_ridge')
for x in (-8, -3, 3, 8):
    k.cylinder(x, -5.6, 0.4, 0.42, 6, 'temple_wall', seg=8)
for x in (-10.5, 10.5):  # 兩側護室
    k.box(x, 14, 0.4, 4, 12, 5.0, 'temple_wall', 'temple_wall'); k.gable(x, 14, 5.4, 4, 12, 1.6, 'temple_roof', 'temple_wall', ridge=None, ov=0.6)
k.box(0, -18, 0.4, 2.2, 2.2, 1.6, 'stone', 'stone')
parts['TW_Temple'] = k.done('TW_Temple')
k = Kit(next(seed))
for cx, cy, w, d in ((0, 40, 90, 14), (-38, 15, 14, 50), (38, 15, 14, 50)):
    zt = k.block(cx, cy, w, d, 0, 4, 3.4, lambda f, b: 'school_win' if b % 3 else 'school_wall', bay_w=4.0,
                 detail={'ac': 0.12, 'cage': 0, 'sign': 0, 'eave': False, 'rail': 'school_wall'})
    k.box(cx, cy, zt, w, d, 0.5, 'metal_green', 'metal_red')
k.quad((-60, -95, 0.15), (60, -95, 0.15), (60, -5, 0.15), (-60, -5, 0.15), 'track')
k.quad((-48, -85, 0.2), (48, -85, 0.2), (48, -15, 0.2), (-48, -15, 0.2), 'field')
parts['TW_School'] = k.done('TW_School')

def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
def dims(o):
    vs = [v.co for v in o.data.vertices]
    return [round(max(v[i] for v in vs) - min(v[i] for v in vs), 1) for i in range(3)]
rep = {'tris': {k2: tris(o) for k2, o in parts.items()}, 'dims': {k2: dims(o) for k2, o in parts.items()}}
x = 0
for o in parts.values(): o.location = (x, 0, 0); x += 160
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
for o in parts.values(): o.location = (0, 0, 0)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
json.dump(rep, open(REP, 'w'), ensure_ascii=False, indent=1)
print('REPORT', json.dumps(rep['tris']), rep['glb_bytes'])
