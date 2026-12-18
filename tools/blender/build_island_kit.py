# 虛構主題島建築套件 v01（P6-Q5）：8 種主題、共用一張 2048² 圖集（底色＋夜間窗光），所有元件單一材質
# 用法：python3 -I build_island_kit.py <out_blend> <out_glb> <tex_dir> <report_json> [preview_dir]
#       （亦可 blender -b --factory-startup -P build_island_kit.py -- 同上參數）
# 座標：Blender +Z 上；元件原點在地面中心；正面朝 -Y；1 單位 = 1 m
# 命名：ISL_<主題>_<元件>；主題代碼 NL 風車島、GR 藍灣島、EU 古堡島、SEA 金塔島、ME 沙丘島、
#       SP 椰影環礁、NO 峽灣島、JP 櫻嶼、Common 共用、Tree 植栽。
# 可動件：ISL_NL_Windmill_Sails、ISL_GR_Windmill_Sails 的節點位置＝輪轂中心，
#       葉片在 Blender XZ 平面，繞 Blender +Y（glTF／three.js 的 −Z）軸旋轉。
# 設計原則：以建築風格呈現各地特色，不複製任何特定、可辨識的現代建築或地標；不放宗教符號。
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector, Matrix

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
OUT_BLEND, OUT_GLB, TEX, REP = ARGS[0], ARGS[1], ARGS[2], ARGS[3]
PREVIEW = ARGS[4] if len(ARGS) > 4 else None
os.makedirs(TEX, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
col = bpy.data.collections.new('IslandKit'); bpy.context.scene.collection.children.link(col)
rng = np.random.default_rng(2026)

# ---------------------------------------------------------------------------
# 圖集：16 × 16 格，每格 128 px（2048²）
# ---------------------------------------------------------------------------
N, T = 16, 128
S = N * T
base = np.zeros((S, S, 3), np.float32)
emis = np.zeros((S, S, 3), np.float32)
yy, xx = np.mgrid[0:T, 0:T] / T          # 0..1（y 由上而下）
ZERO = np.zeros((T, T, 3), np.float32)
TILES = {}
_slot = [0]
def tile(name, fn):
    i = _slot[0]; _slot[0] += 1
    r, c = divmod(i, N)
    b, e = fn()
    base[r * T:(r + 1) * T, c * T:(c + 1) * T] = b
    emis[r * T:(r + 1) * T, c * T:(c + 1) * T] = e
    TILES[name] = (r, c)
def C(rgb): return np.array(rgb, np.float32)
def solid(rgb, noise=0.03):
    a = np.ones((T, T, 3), np.float32) * C(rgb)
    return a + (rng.random((T, T, 1)).astype(np.float32) - 0.5) * noise
def bricks(rgb, rows=16, cols=6, mortar=(0.72, 0.68, 0.62)):
    a = solid(rgb, 0.05)
    row = np.floor(yy * rows); off = (row % 2) * 0.5
    jit = rng.random((rows + 1, cols + 2)).astype(np.float32)
    ci = np.floor(xx * cols + off).astype(int); ri = row.astype(int)
    a *= (0.88 + 0.2 * jit[ri, ci])[..., None]
    m = ((yy * rows) % 1 < 0.12) | (((xx * cols + off) % 1) < 0.06)
    a[m] = C(mortar); return a
def stones(rgb, rows=6, cols=4):
    a = solid(rgb, 0.06)
    row = np.floor(yy * rows); off = (row % 2) * 0.5
    jit = rng.random((rows + 1, cols + 2)).astype(np.float32)
    a *= (0.85 + 0.25 * jit[row.astype(int), np.floor(xx * cols + off).astype(int)])[..., None]
    m = ((yy * rows) % 1 < 0.06) | (((xx * cols + off) % 1) < 0.04)
    a[m] *= 0.65; return a
def plaster(rgb): return solid(rgb, 0.035)
def boards(rgb, n=10, vertical=True):
    t = xx if vertical else yy
    a = solid(rgb, 0.03) * (0.9 + 0.1 * np.sin(t * math.pi * 2 * n) ** 2)[..., None]
    a[(t * n) % 1 < 0.06] *= 0.7; return a
def roof_rows(rgb, rows=10, scallop=False):
    a = solid(rgb, 0.05) * (0.78 + 0.22 * ((yy * rows) % 1))[..., None]
    if scallop:
        a *= (0.9 + 0.1 * np.cos(xx * math.pi * 16) ** 2)[..., None]
    return a
def window_on(wall, frame=(0.92, 0.92, 0.9), glass=(0.18, 0.22, 0.27), shutter=None, arch=False, lit_p=0.6,
              lit=(1.0, 0.8, 0.52), box=(0.25, 0.75, 0.2, 0.75)):
    a = wall.copy(); e = ZERO.copy()
    x0, x1, y0, y1 = box
    win = (xx > x0) & (xx < x1) & (yy > y0) & (yy < y1)
    if arch:
        cx, rr = (x0 + x1) / 2, (x1 - x0) / 2
        top = (yy < y0 + rr) & (((xx - cx) ** 2 + (yy - (y0 + rr)) ** 2) > rr ** 2)
        win &= ~top
    border = (xx > x0 - 0.05) & (xx < x1 + 0.05) & (yy > y0 - 0.05) & (yy < y1 + 0.05) & ~win
    if arch:
        cx, rr = (x0 + x1) / 2, (x1 - x0) / 2 + 0.05
        border &= ~((yy < y0 + rr - 0.05) & (((xx - cx) ** 2 + (yy - (y0 + rr - 0.05)) ** 2) > rr ** 2))
    a[border] = C(frame); a[win] = C(glass)
    if rng.random() < lit_p: e[win] = C(lit)
    mull = win & ((np.abs(xx - (x0 + x1) / 2) < 0.025) | (np.abs(yy - (y0 + y1) / 2) < 0.02))
    a[mull] = C(frame); e[mull] = 0
    if shutter is not None:
        for sx0 in (x0 - 0.17, x1 + 0.02):
            sh = (xx > sx0) & (xx < sx0 + 0.15) & (yy > y0) & (yy < y1)
            a[sh] = C(shutter) * (0.9 + 0.1 * ((yy[sh] * 20) % 1))[..., None]
    return a, e
def door_on(wall, rgb, arch=False, frame=None):
    a = wall.copy()
    d = (xx > 0.3) & (xx < 0.7) & (yy > 0.3)
    if arch:
        d &= ~((yy < 0.5) & (((xx - 0.5) ** 2 + (yy - 0.5) ** 2) > 0.04))
    if frame is not None:
        fr = (xx > 0.26) & (xx < 0.74) & (yy > 0.26) & ~d
        if arch: fr &= ~((yy < 0.5) & (((xx - 0.5) ** 2 + (yy - 0.5) ** 2) > 0.058))
        a[fr] = C(frame)
    a[d] = C(rgb) * (0.85 + 0.15 * ((xx[d] * 8) % 1))[..., None]
    return a, ZERO.copy()
def stripes(colors, n=8, soil=(0.32, 0.22, 0.14)):
    a = solid(soil, 0.05); k = np.floor(xx * n).astype(int)
    bed = ((xx * n) % 1 > 0.18) & ((xx * n) % 1 < 0.82)
    for i in range(n):
        m = bed & (k == i)
        speck = rng.random((T, T)) < 0.75
        a[m & speck] = C(colors[i % len(colors)]); a[m & ~speck] = C((0.22, 0.45, 0.18))
    return a
def leaves(rgb, rgb2=None, density=0.55):
    a = solid(rgb, 0.08)
    blob = rng.random((T // 4, T // 4)) < density
    blob = np.kron(blob, np.ones((4, 4), bool))
    a[blob] = C(rgb2 if rgb2 is not None else np.array(rgb) * 0.75)
    return a
def water(rgb):
    a = solid(rgb, 0.02) * (0.92 + 0.08 * np.sin((xx * 3 + yy * 9) * math.pi * 2))[..., None]; return a

# ---- 主題貼圖 ----
BRICK, BRICK_D, NL_WHITE = (0.55, 0.22, 0.15), (0.36, 0.16, 0.12), (0.90, 0.88, 0.82)
tile('nl_brick', lambda: (bricks(BRICK), ZERO))
tile('nl_brick_win', lambda: window_on(bricks(BRICK), frame=NL_WHITE, box=(0.22, 0.78, 0.15, 0.8)))
tile('nl_brick_door', lambda: door_on(bricks(BRICK), (0.12, 0.28, 0.18), frame=NL_WHITE))
tile('nl_brickd', lambda: (bricks(BRICK_D), ZERO))
tile('nl_brickd_win', lambda: window_on(bricks(BRICK_D), frame=NL_WHITE, box=(0.22, 0.78, 0.15, 0.8)))
tile('nl_white_win', lambda: window_on(plaster(NL_WHITE), frame=(0.15, 0.2, 0.17), box=(0.22, 0.78, 0.15, 0.8)))
tile('nl_trim', lambda: (plaster(NL_WHITE), ZERO))
tile('nl_roof_slate', lambda: (roof_rows((0.22, 0.24, 0.27), 12), ZERO))
tile('nl_roof_orange', lambda: (roof_rows((0.72, 0.33, 0.16), 10, True), ZERO))
tile('nl_mill_wood', lambda: (boards((0.18, 0.24, 0.2), 8), ZERO))
tile('nl_mill_win', lambda: window_on(boards((0.18, 0.24, 0.2), 8), frame=NL_WHITE, box=(0.35, 0.65, 0.3, 0.7), lit_p=0.5))
def sail_lattice():
    a = solid((0.42, 0.3, 0.2), 0.03)
    cloth = ((xx * 6) % 1 > 0.12) & ((yy * 14) % 1 > 0.18)
    a[cloth] = C((0.86, 0.82, 0.72)) * (0.92 + 0.08 * rng.random((T, T)))[cloth][..., None]; return a, ZERO
tile('nl_sail', sail_lattice)
tile('thatch', lambda: (roof_rows((0.56, 0.45, 0.26), 22) * (0.9 + 0.1 * rng.random((T, T, 1))), ZERO))
tile('tulip_a', lambda: (stripes([(0.85, 0.1, 0.12), (0.95, 0.85, 0.15), (0.95, 0.45, 0.65), (0.55, 0.2, 0.6)]), ZERO))
tile('tulip_b', lambda: (stripes([(0.95, 0.55, 0.1), (0.9, 0.15, 0.25), (0.98, 0.95, 0.9), (0.95, 0.85, 0.15)]), ZERO))
tile('grass', lambda: (leaves((0.33, 0.5, 0.22), (0.28, 0.44, 0.19), 0.4), ZERO))
tile('canal_water', lambda: (water((0.16, 0.26, 0.28)), ZERO))
GR_WHITE, GR_BLUE = (0.95, 0.94, 0.91), (0.10, 0.32, 0.62)
tile('gr_white', lambda: (plaster(GR_WHITE), ZERO))
tile('gr_white_win', lambda: window_on(plaster(GR_WHITE), frame=GR_WHITE, glass=(0.12, 0.18, 0.24), shutter=GR_BLUE, box=(0.32, 0.68, 0.25, 0.7)))
tile('gr_white_door', lambda: door_on(plaster(GR_WHITE), GR_BLUE, arch=True))
tile('gr_dome_blue', lambda: (roof_rows(GR_BLUE, 6) * 1.05, ZERO))
tile('gr_stone_quay', lambda: (stones((0.66, 0.62, 0.55), 5, 3), ZERO))
tile('terracotta', lambda: (roof_rows((0.68, 0.34, 0.2), 9, True), ZERO))
def gr_sail():
    a = solid((0.94, 0.92, 0.86), 0.04); a[(xx * 5) % 1 < 0.04] *= 0.8; return a, ZERO
tile('gr_sail', gr_sail)
tile('lh_white', lambda: (plaster((0.93, 0.93, 0.9)), ZERO))
def lh_band():
    a = plaster((0.93, 0.93, 0.9)); a[(yy > 0.3) & (yy < 0.7)] = C((0.72, 0.12, 0.1)); return a, ZERO
tile('lh_band', lh_band)
def lh_lamp():
    a = solid((0.85, 0.9, 0.8), 0.02); e = np.ones((T, T, 3), np.float32) * C((1.0, 0.95, 0.75))
    bar = (xx * 6) % 1 < 0.1; a[bar] = C((0.12, 0.12, 0.12)); e[bar] = 0; return a, e
tile('lh_lamp', lh_lamp)
tile('metal_dark', lambda: (solid((0.14, 0.15, 0.16), 0.02), ZERO))
EU_STONE = (0.58, 0.56, 0.52)
tile('eu_stone', lambda: (stones(EU_STONE), ZERO))
tile('eu_stone_win', lambda: window_on(stones(EU_STONE), frame=(0.42, 0.4, 0.37), glass=(0.08, 0.08, 0.1), arch=True, box=(0.4, 0.6, 0.2, 0.78), lit_p=0.45))
tile('eu_stone_door', lambda: door_on(stones(EU_STONE), (0.28, 0.18, 0.1), arch=True, frame=(0.45, 0.43, 0.4)))
tile('eu_stone_dark', lambda: (stones((0.4, 0.39, 0.37)), ZERO))
tile('eu_slate', lambda: (roof_rows((0.26, 0.28, 0.33), 14, True), ZERO))
def clock_face():
    a = stones(EU_STONE); e = ZERO.copy(); r = np.sqrt((xx - 0.5) ** 2 + (yy - 0.5) ** 2)
    face = r < 0.38; a[face] = C((0.92, 0.9, 0.82)); e[face] = C((0.9, 0.85, 0.6)) * 0.8
    ring = (r > 0.36) & (r < 0.42); a[ring] = C((0.75, 0.6, 0.2))
    ang = np.arctan2(yy - 0.5, xx - 0.5)
    ticks = face & (r > 0.3) & ((ang * 6 / math.pi) % 1 < 0.12); a[ticks] = C((0.1, 0.1, 0.1)); e[ticks] = 0
    hand = face & (((np.abs(xx - 0.5) < 0.02) & (yy < 0.5) & (yy > 0.24)) | ((np.abs(yy - 0.5) < 0.02) & (xx > 0.5) & (xx < 0.68)))
    a[hand] = C((0.08, 0.08, 0.08)); e[hand] = 0; return a, e
tile('eu_clock', clock_face)
def timber(win=False):
    a = plaster((0.9, 0.86, 0.76)); e = ZERO.copy()
    beam = (xx < 0.07) | (xx > 0.93) | (yy < 0.07) | (yy > 0.93) | (np.abs(xx - yy) < 0.05) & ~win
    a[beam] = C((0.22, 0.15, 0.1))
    if win:
        a, e = window_on(a, frame=(0.22, 0.15, 0.1), box=(0.3, 0.7, 0.25, 0.7))
    return a, e
tile('eu_timber', lambda: timber(False))
tile('eu_timber_win', lambda: timber(True))
GOLD = (0.86, 0.64, 0.2)
def gold_leaf():
    a = solid(GOLD, 0.05) * (0.85 + 0.15 * np.sin(yy * math.pi * 16) ** 2)[..., None]; return a, ZERO
tile('sea_gold', gold_leaf)
tile('sea_white', lambda: (plaster((0.9, 0.88, 0.82)), ZERO))
def sea_band():
    a = plaster((0.9, 0.88, 0.82)); a[(yy > 0.35) & (yy < 0.65)] = C(GOLD); a[(yy > 0.45) & (yy < 0.55)] = C((0.62, 0.18, 0.12)); return a, ZERO
tile('sea_band', sea_band)
tile('sea_teak', lambda: (boards((0.42, 0.27, 0.15), 6, vertical=False), ZERO))
tile('sea_bamboo', lambda: (boards((0.66, 0.55, 0.33), 14) * (0.9 + 0.1 * ((yy * 10) % 1 < 0.5))[..., None], ZERO))
tile('sea_bamboo_win', lambda: window_on(boards((0.66, 0.55, 0.33), 14), frame=(0.4, 0.28, 0.15), glass=(0.1, 0.08, 0.06), box=(0.3, 0.7, 0.3, 0.65), lit_p=0.5))
tile('sea_roof_red', lambda: (roof_rows((0.6, 0.18, 0.12), 8, True), ZERO))
tile('rice_green', lambda: (leaves((0.42, 0.62, 0.22), (0.36, 0.56, 0.2), 0.5) * (0.92 + 0.08 * ((xx * 20) % 1 < 0.5))[..., None], ZERO))
tile('rice_water', lambda: (water((0.32, 0.42, 0.36)) * (0.9 + 0.1 * ((xx * 20) % 1 < 0.4))[..., None], ZERO))
tile('earth', lambda: (solid((0.45, 0.33, 0.22), 0.06), ZERO))
tile('palm_trunk', lambda: (roof_rows((0.45, 0.36, 0.25), 16), ZERO))
def frond():
    a = leaves((0.22, 0.45, 0.16), (0.3, 0.55, 0.2), 0.5); a *= (0.8 + 0.2 * (np.abs(xx - 0.5) < 0.04))[..., None]; return a, ZERO
tile('palm_leaf', frond)
ME_SAND = (0.84, 0.72, 0.52)
tile('me_sand', lambda: (plaster(ME_SAND), ZERO))
tile('me_sand_win', lambda: window_on(plaster(ME_SAND), frame=(0.7, 0.58, 0.4), glass=(0.1, 0.12, 0.14), arch=True, box=(0.36, 0.64, 0.25, 0.75)))
tile('me_sand_door', lambda: door_on(plaster(ME_SAND), (0.35, 0.22, 0.12), arch=True, frame=(0.12, 0.45, 0.5)))
def mosaic(rgb, rgb2):
    a = solid(rgb, 0.03); chk = ((np.floor(xx * 12) + np.floor(yy * 12)) % 2) == 0
    a[chk] = C(rgb2); a[((xx * 12) % 1 < 0.08) | ((yy * 12) % 1 < 0.08)] *= 0.8; return a, ZERO
tile('me_dome_tq', lambda: mosaic((0.1, 0.55, 0.6), (0.14, 0.62, 0.66)))
tile('me_band', lambda: mosaic((0.12, 0.25, 0.6), (0.9, 0.85, 0.7)))
tile('me_gold', lambda: (solid((0.82, 0.62, 0.22), 0.04), ZERO))
tile('sand', lambda: (solid((0.86, 0.76, 0.56), 0.06), ZERO))
tile('oasis_water', lambda: (water((0.12, 0.38, 0.4)), ZERO))
tile('sp_thatch', lambda: (roof_rows((0.7, 0.6, 0.38), 24) * (0.9 + 0.1 * rng.random((T, T, 1))), ZERO))
tile('sp_deck', lambda: (boards((0.55, 0.42, 0.3), 8, vertical=False), ZERO))
tile('sp_wall_win', lambda: window_on(boards((0.7, 0.6, 0.42), 12), frame=(0.4, 0.3, 0.2), glass=(0.12, 0.14, 0.15), box=(0.25, 0.75, 0.3, 0.7)))
FALU, NO_WHITE = (0.5, 0.12, 0.09), (0.92, 0.92, 0.88)
def falu(win=False):
    a = boards(FALU, 10)
    a[(xx < 0.05) | (xx > 0.95)] = C(NO_WHITE)
    if win: return window_on(a, frame=NO_WHITE, box=(0.3, 0.7, 0.28, 0.72))
    return a, ZERO
tile('no_falu', lambda: falu(False))
tile('no_falu_win', lambda: falu(True))
tile('no_falu_door', lambda: door_on(boards(FALU, 10), (0.15, 0.25, 0.35), frame=NO_WHITE))
tile('no_roof_black', lambda: (roof_rows((0.12, 0.12, 0.13), 12), ZERO))
tile('no_roof_sod', lambda: (leaves((0.32, 0.42, 0.2), (0.4, 0.46, 0.24), 0.5), ZERO))
tile('rock', lambda: (stones((0.42, 0.42, 0.42), 4, 3), ZERO))
JP_VERM = (0.78, 0.2, 0.1)
tile('jp_vermilion', lambda: (solid(JP_VERM, 0.03), ZERO))
tile('jp_black', lambda: (solid((0.08, 0.08, 0.08), 0.02), ZERO))
tile('jp_wood', lambda: (boards((0.36, 0.24, 0.15), 6), ZERO))
tile('jp_kawara', lambda: (roof_rows((0.3, 0.32, 0.34), 14, True) * (0.85 + 0.15 * ((xx * 14) % 1 < 0.5))[..., None], ZERO))
def shoji():
    a = solid((0.92, 0.9, 0.82), 0.02); e = np.ones((T, T, 3), np.float32) * C((0.95, 0.82, 0.55)) * 0.85
    g = ((xx * 4) % 1 < 0.06) | ((yy * 5) % 1 < 0.06); a[g] = C((0.3, 0.2, 0.12)); e[g] = 0
    if rng.random() > 0.65: e[:] = 0
    return a, e
tile('jp_shoji', shoji)
tile('jp_plaster', lambda: (plaster((0.9, 0.89, 0.85)), ZERO))
tile('jp_stone', lambda: (stones((0.5, 0.5, 0.48), 4, 3), ZERO))
tile('onsen_water', lambda: (water((0.35, 0.55, 0.6)), ZERO))
tile('cherry', lambda: (leaves((0.96, 0.74, 0.82), (0.92, 0.62, 0.74), 0.5), ZERO))
tile('leaf_green', lambda: (leaves((0.24, 0.42, 0.16), (0.2, 0.36, 0.13), 0.5), ZERO))
tile('leaf_conifer', lambda: (leaves((0.13, 0.28, 0.16), (0.1, 0.22, 0.13), 0.5), ZERO))
tile('bark', lambda: (boards((0.32, 0.24, 0.18), 5), ZERO))
tile('wood_planks', lambda: (boards((0.5, 0.38, 0.26), 6, vertical=False), ZERO))
tile('concrete', lambda: (plaster((0.62, 0.62, 0.6)), ZERO))
tile('rope', lambda: (solid((0.6, 0.52, 0.36), 0.04), ZERO))
for i, hull in enumerate([(0.85, 0.85, 0.82), (0.15, 0.35, 0.6), (0.7, 0.18, 0.14), (0.2, 0.5, 0.35)]):
    def _hull(h=hull):
        a = solid(h, 0.03); a[yy < 0.18] = C((0.92, 0.92, 0.9)); a[yy > 0.85] = C((0.15, 0.15, 0.15)); return a, ZERO
    tile(f'hull_{i}', _hull)

def save(name, arr):
    im = bpy.data.images.new(name, S, S, alpha=False)
    px = np.ones((S, S, 4), np.float32); px[..., :3] = np.clip(arr, 0, 1)
    im.pixels.foreach_set(np.ascontiguousarray(px[::-1]).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save(); return im
IB = save('T_Island_Atlas_BaseColor', base); IE = save('T_Island_Atlas_Emission', emis)
MAT = bpy.data.materials.new('M_Island_Atlas'); MAT.use_nodes = True
nt = MAT.node_tree; bsdf = nt.nodes['Principled BSDF']
tb = nt.nodes.new('ShaderNodeTexImage'); tb.image = IB
te = nt.nodes.new('ShaderNodeTexImage'); te.image = IE
nt.links.new(tb.outputs['Color'], bsdf.inputs['Base Color']); nt.links.new(te.outputs['Color'], bsdf.inputs['Emission Color'])
bsdf.inputs['Emission Strength'].default_value = 1.0; bsdf.inputs['Roughness'].default_value = 0.8

PAD = 3.0 / S
def uv_rect(name):
    r, c = TILES[name]
    u0, u1 = c / N + PAD, (c + 1) / N - PAD
    v1, v0 = 1 - r / N - PAD, 1 - (r + 1) / N + PAD
    return u0, v0, u1, v1

# ---------------------------------------------------------------------------
# 幾何工具：所有基本形都以「由外側看逆時針」建立，法線不需重算
# ---------------------------------------------------------------------------
class Kit:
    def __init__(self):
        self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('UVMap'); self.M = Matrix.Identity(4)
    def at(self, x=0.0, y=0.0, z=0.0, rot=0.0):
        k = self; prev = self.M
        class _C:
            def __enter__(s): k.M = prev @ Matrix.Translation((x, y, z)) @ Matrix.Rotation(rot, 4, 'Z'); return k
            def __exit__(s, *a): k.M = prev
        return _C()
    def _v(self, p): return self.bm.verts.new(self.M @ Vector(p))
    def face(self, pts, tname, uvs):
        f = self.bm.faces.new([self._v(p) for p in pts]); u0, v0, u1, v1 = uv_rect(tname)
        for l, (s, t) in zip(f.loops, uvs): l[self.uv].uv = (u0 + (u1 - u0) * s, v0 + (v1 - v0) * t)
        return f
    def quad(self, p0, p1, p2, p3, tname): return self.face((p0, p1, p2, p3), tname, ((0, 0), (1, 0), (1, 1), (0, 1)))
    def tri(self, p0, p1, p2, tname): return self.face((p0, p1, p2), tname, ((0, 0), (1, 0), (0.5, 1)))
    def ngon(self, pts, tname):
        xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
        x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
        return self.face(pts, tname, [((p[0] - x0) / max(1e-6, x1 - x0), (p[1] - y0) / max(1e-6, y1 - y0)) for p in pts])
    def wall(self, a, b, z0, z1, tname, bays=1, floors=1, pick=None):
        """a→b 為牆底邊（由上看沿外輪廓逆時針）；切成 floors × bays 格，每格一張圖集格"""
        a, b = Vector(a), Vector(b); fh = (z1 - z0) / floors
        for fl in range(floors):
            for k in range(bays):
                p = a.lerp(b, k / bays); q = a.lerp(b, (k + 1) / bays); za, zb = z0 + fl * fh, z0 + (fl + 1) * fh
                self.quad((p.x, p.y, za), (q.x, q.y, za), (q.x, q.y, zb), (p.x, p.y, zb), pick(fl, k) if pick else tname)
    def box(self, cx, cy, z0, w, d, h, side, top=None, bay=None, floors=1, pick=None, bottom=None):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; z1 = z0 + h
        for a, b, L in (((x0, y0), (x1, y0), w), ((x1, y0), (x1, y1), d), ((x1, y1), (x0, y1), w), ((x0, y1), (x0, y0), d)):
            self.wall(a, b, z0, z1, side, max(1, round(L / bay)) if bay else 1, floors, pick)
        if top: self.quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), top)
        if bottom: self.quad((x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0), bottom)
        return z1
    def gable(self, cx, cy, z0, w, d, rise, roof, end, ov=0.5, axis='x'):
        """雙坡屋頂；axis='x' 屋脊沿 X，山牆朝 ±X；axis='y' 屋脊沿 Y，山牆朝 ±Y（正面）"""
        if axis == 'y':
            with self.at(cx, cy, 0, math.pi / 2): self.gable(0, 0, z0, d, w, rise, roof, end, ov, 'x')
            return
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; zr = z0 + rise
        dz = rise * ov / (d / 2)
        self.quad((x0 - ov, y0 - ov, z0 - dz), (x1 + ov, y0 - ov, z0 - dz), (x1 + ov, cy, zr), (x0 - ov, cy, zr), roof)
        self.quad((x1 + ov, y1 + ov, z0 - dz), (x0 - ov, y1 + ov, z0 - dz), (x0 - ov, cy, zr), (x1 + ov, cy, zr), roof)
        self.tri((x0, y1, z0), (x0, y0, z0), (x0, cy, zr), end)
        self.tri((x1, y0, z0), (x1, y1, z0), (x1, cy, zr), end)
    def frustum(self, cx, cy, z0, w0, d0, w1, d1, h, side, top=None):
        """矩形錐台（w1=d1=0 即金字塔／四坡屋頂）"""
        b = [(cx - w0 / 2, cy - d0 / 2), (cx + w0 / 2, cy - d0 / 2), (cx + w0 / 2, cy + d0 / 2), (cx - w0 / 2, cy + d0 / 2)]
        t = [(cx - w1 / 2, cy - d1 / 2), (cx + w1 / 2, cy - d1 / 2), (cx + w1 / 2, cy + d1 / 2), (cx - w1 / 2, cy + d1 / 2)]
        z1 = z0 + h
        for i in range(4):
            j = (i + 1) % 4
            if w1 <= 1e-6 and d1 <= 1e-6: self.tri((*b[i], z0), (*b[j], z0), (cx, cy, z1), side)
            else: self.quad((*b[i], z0), (*b[j], z0), (*t[j], z1), (*t[i], z1), side)
        if top and w1 > 1e-6: self.quad(*[(*p, z1) for p in t], top)
        return z1
    def hip(self, cx, cy, z0, w, d, rise, roof, ov=0.6):
        """四坡屋頂（屋脊沿長邊）"""
        W, D = w + 2 * ov, d + 2 * ov; ridge = max(0.0, W - D) if W >= D else 0.0
        x0, x1, y0, y1 = cx - W / 2, cx + W / 2, cy - D / 2, cy + D / 2; zr = z0 + rise
        if W >= D:
            r0, r1 = cx - ridge / 2, cx + ridge / 2
            self.quad((x0, y0, z0), (x1, y0, z0), (r1, cy, zr), (r0, cy, zr), roof)
            self.quad((x1, y1, z0), (x0, y1, z0), (r0, cy, zr), (r1, cy, zr), roof)
            self.tri((x1, y0, z0), (x1, y1, z0), (r1, cy, zr), roof)
            self.tri((x0, y1, z0), (x0, y0, z0), (r0, cy, zr), roof)
        else:
            with self.at(cx, cy, 0, math.pi / 2): self.hip(0, 0, z0, d, w, rise, roof, ov)
    def cyl(self, cx, cy, z0, r0, r1, h, n, side, top=None, tiles_around=None):
        z1 = z0 + h; pts = [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n)) for i in range(n)]
        for i in range(n):
            a, b = pts[i], pts[(i + 1) % n]
            if r1 <= 1e-6: self.tri((cx + r0 * a[0], cy + r0 * a[1], z0), (cx + r0 * b[0], cy + r0 * b[1], z0), (cx, cy, z1), side)
            else: self.quad((cx + r0 * a[0], cy + r0 * a[1], z0), (cx + r0 * b[0], cy + r0 * b[1], z0),
                            (cx + r1 * b[0], cy + r1 * b[1], z1), (cx + r1 * a[0], cy + r1 * a[1], z1),
                            tiles_around[i % len(tiles_around)] if tiles_around else side)
        if top and r1 > 1e-6: self.ngon([(cx + r1 * p[0], cy + r1 * p[1], z1) for p in pts], top)
        return z1
    def dome(self, cx, cy, z0, r, n, rings, tname, squash=1.0, onion=0.0):
        prof = []
        for k in range(rings + 1):
            t = (math.pi / 2) * k / rings
            rr = r * math.cos(t) * (1 + onion * math.sin(2 * t)); prof.append((rr, r * squash * math.sin(t)))
        pts = [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n)) for i in range(n)]
        for k in range(rings):
            (ra, za), (rb, zb) = prof[k], prof[k + 1]
            for i in range(n):
                a, b = pts[i], pts[(i + 1) % n]
                if k == rings - 1:
                    self.tri((cx + ra * a[0], cy + ra * a[1], z0 + za), (cx + ra * b[0], cy + ra * b[1], z0 + za), (cx, cy, z0 + zb), tname)
                else:
                    self.quad((cx + ra * a[0], cy + ra * a[1], z0 + za), (cx + ra * b[0], cy + ra * b[1], z0 + za),
                              (cx + rb * b[0], cy + rb * b[1], z0 + zb), (cx + rb * a[0], cy + rb * a[1], z0 + zb), tname)
        return z0 + prof[-1][1]
    def crenel(self, x0, y0, x1, y1, z, tname, step=2.4, size=1.1, h=1.2):
        L = math.hypot(x1 - x0, y1 - y0); n = max(1, int(L / step))
        for i in range(n):
            t = (i + 0.5) / n; self.box(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z, size, size, h, tname, tname)
    def plate(self, pts, z, tname):
        """水平面（由上看逆時針）"""
        self.ngon([(p[0], p[1], z) for p in pts], tname)
    def done(self, name, theme, **props):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=0.0005)
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free(); me.materials.append(MAT)
        o = bpy.data.objects.new(name, me); col.objects.link(o)
        o['theme'] = theme
        for k2, v in props.items(): o[k2] = v
        PARTS[name] = o; return o

PARTS = {}
FH = 3.0

# ---- 共用：樹木 ----
def tree_palm(k, x, y, h=11.0, lean=0.12, seed=0):
    r = np.random.default_rng(seed); segs = 5; px, py = x, y
    for s in range(segs):
        z0, z1 = h * s / segs, h * (s + 1) / segs
        nx, ny = x + lean * h * ((s + 1) / segs) ** 2, y
        k.cyl(px, py, z0, 0.34 - 0.03 * s, 0.31 - 0.03 * s, z1 - z0, 6, 'palm_trunk')
        px, py = nx, ny
    for i in range(8):
        a = 2 * math.pi * i / 8 + r.random() * 0.3; L = 4.6 + r.random() * 1.2
        ca, sa = math.cos(a), math.sin(a); w = 0.9
        tip = (px + ca * L, py + sa * L, h - 1.8 - r.random() * 0.8)
        mid = (px + ca * L * 0.5, py + sa * L * 0.5, h + 0.5)
        lx, ly = -sa * w, ca * w
        k.quad((px, py, h), (mid[0] - lx, mid[1] - ly, mid[2]), tip, (mid[0] + lx, mid[1] + ly, mid[2]), 'palm_leaf')
def tree_round(k, x, y, h=8.0, r=3.0, leaf='leaf_green', n=7):
    k.cyl(x, y, 0, 0.28, 0.2, h * 0.45, 5, 'bark')
    k.cyl(x, y, h * 0.35, r * 0.75, r, h * 0.2, n, leaf)
    k.cyl(x, y, h * 0.55, r, r * 0.8, h * 0.2, n, leaf)
    k.dome(x, y, h * 0.75, r * 0.8, n, 2, leaf, squash=(h * 0.25) / (r * 0.8))
def tree_conifer(k, x, y, h=12.0, r=2.6):
    k.cyl(x, y, 0, 0.3, 0.2, h * 0.25, 5, 'bark')
    for i, (zf, rf) in enumerate(((0.15, 1.0), (0.42, 0.78), (0.66, 0.55))):
        k.cyl(x, y, h * zf, r * rf, 0, h * 0.4, 7, 'leaf_conifer')

k = Kit(); tree_palm(k, 0, 0, seed=1); k.done('ISL_Tree_Palm', 'Tree')
k = Kit(); tree_round(k, 0, 0, 7.5, 3.2, 'cherry'); k.done('ISL_Tree_Cherry', 'Tree')
k = Kit(); tree_round(k, 0, 0, 9.0, 3.4, 'leaf_green'); k.done('ISL_Tree_Broadleaf', 'Tree')
k = Kit(); tree_conifer(k, 0, 0); k.done('ISL_Tree_Conifer', 'Tree')

# ---- 共用：碼頭、小帆船、燈塔、運河 ----
k = Kit()
k.box(0, 0, 1.6, 4.0, 40.0, 0.35, 'wood_planks', 'wood_planks')
for y in range(-18, 20, 6):
    for x in (-1.8, 1.8): k.box(x, y, -3.0, 0.35, 0.35, 4.6, 'bark')
for y in range(-18, 20, 9):
    k.cyl(1.7, y, 1.95, 0.18, 0.18, 0.7, 6, 'jp_black', 'jp_black')
k.done('ISL_Common_Pier', 'Common')
def boat(k, x, y, rot, hull='hull_0', L=7.0, W=2.4, mast=True):
    with k.at(x, y, 0, rot):
        hl, hw = L / 2, W / 2
        bow = (hl + 1.0, 0)
        # 船殼：上緣八角形、下緣收窄
        top = [(-hl, -hw), (hl * 0.6, -hw), (bow[0], 0), (hl * 0.6, hw), (-hl, hw)]
        bot = [(-hl * 0.8, -hw * 0.45), (hl * 0.5, -hw * 0.4), (bow[0] * 0.85, 0), (hl * 0.5, hw * 0.4), (-hl * 0.8, hw * 0.45)]
        zt, zb = 1.0, -0.5
        for i in range(5):
            j = (i + 1) % 5
            k.quad((*bot[i], zb), (*bot[j], zb), (*top[j], zt), (*top[i], zt), hull)
        k.ngon([(*p, zt) for p in top], 'wood_planks')
        k.box(-hl * 0.35, 0, zt, L * 0.32, W * 0.62, 1.2, 'lh_white', 'concrete')
        if mast:
            k.cyl(hl * 0.15, 0, zt, 0.09, 0.07, 7.5, 5, 'metal_dark')
            m0 = (hl * 0.15, 0)
            k.tri((m0[0] + 0.1, 0, zt + 1.2), (-hl + 0.4, 0, zt + 1.2), (m0[0] + 0.1, 0, zt + 7.2), 'gr_sail')
            k.tri((-hl + 0.4, 0.02, zt + 1.2), (m0[0] + 0.1, 0.02, zt + 1.2), (m0[0] + 0.1, 0.02, zt + 7.2), 'gr_sail')
k = Kit(); boat(k, 0, 0, 0, 'hull_1'); k.done('ISL_Common_Boat_Sail', 'Common')
k = Kit(); boat(k, 0, 0, 0, 'hull_2', 6.0, 2.2, mast=False); k.done('ISL_Common_Boat_Fishing', 'Common')
def lighthouse(k, x, y, h=18.0, r=2.4, banded=True):
    k.box(x + 5, y, 0, 7, 5, 3.4, 'lh_white', 'concrete')
    k.gable(x + 5, y, 3.4, 7, 5, 1.6, 'nl_roof_orange', 'lh_white', 0.3)
    n = 10; z = 0.0; seg = h / 4
    for i in range(4):
        z = k.cyl(x, y, z, r - 0.15 * i, r - 0.15 * (i + 1), seg, n, 'lh_band' if (banded and i % 2) else 'lh_white')
    k.cyl(x, y, z, r + 0.5, r + 0.5, 0.3, n, 'metal_dark', 'metal_dark'); z += 0.3
    k.cyl(x, y, z, 1.3, 1.3, 2.0, n, 'lh_lamp'); z += 2.0
    k.cyl(x, y, z, 1.6, 0, 1.4, n, 'metal_dark')
    return z
k = Kit(); hz = lighthouse(k, 0, 0); k.done('ISL_Common_Lighthouse', 'Common', lamp_z=round(hz, 2))
k = Kit()
k.plate([(-6, -100), (6, -100), (6, 100), (-6, 100)], 0.05, 'canal_water')
for sx in (-1, 1):
    a, b = ((sx * 6.0, -100.0), (sx * 6.0, 100.0)) if sx < 0 else ((sx * 6.0, 100.0), (sx * 6.0, -100.0))
    k.wall((a[0], a[1]), (b[0], b[1]), -1.5, 0.6, 'nl_brick', bays=20)
    k.plate([(sx * 6.0 - (0.0 if sx > 0 else 1.2), -100), (sx * 6.0 + (1.2 if sx > 0 else 0.0), -100),
             (sx * 6.0 + (1.2 if sx > 0 else 0.0), 100), (sx * 6.0 - (0.0 if sx > 0 else 1.2), 100)], 0.6, 'eu_stone')
k.done('ISL_Common_Canal', 'Common')

# ---- 風車島（NL）----
k = Kit()
k.cyl(0, 0, 0, 6.0, 6.0, 3.2, 8, 'nl_brick', tiles_around=['nl_brick', 'nl_brick_door', 'nl_brick', 'nl_brick', 'nl_brick_win', 'nl_brick', 'nl_brick', 'nl_brick_win'])
k.cyl(0, 0, 3.2, 6.0, 5.4, 0.6, 8, 'nl_trim')
k.cyl(0, 0, 5.4, 7.6, 7.6, 0.35, 8, 'wood_planks', 'wood_planks')   # 環形平台
for i in range(8):
    a = 2 * math.pi * (i + 0.5) / 8; k.box(7.2 * math.cos(a), 7.2 * math.sin(a), 3.8, 0.25, 0.25, 1.6, 'bark')
k.cyl(0, 0, 3.8, 5.4, 2.8, 15.0, 8, 'nl_mill_wood', tiles_around=['nl_mill_wood', 'nl_mill_win', 'nl_mill_wood', 'nl_mill_wood'])
k.box(0, 0.2, 18.8, 5.0, 6.6, 0.4, 'nl_trim', 'nl_trim')
k.gable(0, 0.2, 19.2, 5.0, 6.6, 2.6, 'thatch', 'nl_mill_wood', 0.3, axis='y')
k.box(0, -4.6, 19.9, 0.8, 3.0, 0.8, 'metal_dark', 'metal_dark')     # 主軸
k.done('ISL_NL_Windmill', 'NL', sails='ISL_NL_Windmill_Sails', hub=[0.0, -6.0, 20.3])
k = Kit()
for i in range(4):
    with k.at(0, 0, 0, 0):
        a = math.pi / 4 + i * math.pi / 2; ca, sa = math.cos(a), math.sin(a)
        # 葉柄（XZ 平面）
        def P(r, o, y=0.0): return (ca * r - sa * o, y, sa * r + ca * o)
        k.quad(P(0, -0.25, -0.2), P(13, -0.25, -0.2), P(13, 0.25, -0.2), P(0, 0.25, -0.2), 'bark')
        k.quad(P(0, 0.25, 0.2), P(13, 0.25, 0.2), P(13, -0.25, 0.2), P(0, -0.25, 0.2), 'bark')
        k.quad(P(2.2, 0.3, -0.1), P(12.6, 0.3, -0.1), P(12.6, 2.4, -0.1), P(2.2, 2.4, -0.1), 'nl_sail')
        k.quad(P(2.2, 2.4, 0.0), P(12.6, 2.4, 0.0), P(12.6, 0.3, 0.0), P(2.2, 0.3, 0.0), 'nl_sail')
k.box(0, 0, -0.7, 1.4, 0.8, 1.4, 'metal_dark', 'metal_dark')     # 輪轂
o = k.done('ISL_NL_Windmill_Sails', 'NL', pivot='hub', spin_axis_blender='+Y')
o.location = (0.0, -6.0, 20.3)
# 運河屋一排（階梯山牆、正面朝 −Y）
k = Kit()
specs = [(6.0, 4, 'nl_brick', 'nl_brick_win'), (5.0, 3, 'nl_brickd', 'nl_brickd_win'), (6.5, 4, 'nl_trim', 'nl_white_win'),
         (5.5, 5, 'nl_brick', 'nl_brick_win'), (6.0, 4, 'nl_brickd', 'nl_brickd_win')]
x = -sum(s[0] for s in specs) / 2
for w, fl, wall, win in specs:
    cx = x + w / 2; d = 11.0
    zt = k.box(cx, 0, 0, w, d, fl * FH, wall, None, bay=w / 2, floors=fl,
               pick=lambda f, b, win=win, wall=wall: ('nl_brick_door' if (f == 0 and b == 0) else win))
    rise = w * 0.75
    k.gable(cx, 0, zt, w, d, rise, 'nl_roof_slate', wall, 0.15, axis='y')
    for side in (-1, 1):   # 正面階梯山牆
        for s in range(3):
            sw = w * (0.5 - 0.15 * s) / 2
            k.box(cx + side * (w / 2 - sw / 2 - s * w * 0.08), -d / 2 + 0.35, zt + s * rise / 3.4, sw * 0.8, 0.7, rise / 3.0, wall, 'nl_trim')
    k.box(cx, -d / 2 + 0.35, zt + rise * 0.8, w * 0.28, 0.7, rise * 0.35, wall, 'nl_trim')
    x += w
k.done('ISL_NL_Canal_Row', 'NL')
# 紅磚城堡（十七世紀風格稜堡，泛用造型）
k = Kit()
Wf, Hf = 64.0, 8.0
for (a, b) in (((-Wf / 2, -Wf / 2), (Wf / 2, -Wf / 2)), ((Wf / 2, -Wf / 2), (Wf / 2, Wf / 2)), ((Wf / 2, Wf / 2), (-Wf / 2, Wf / 2)), ((-Wf / 2, Wf / 2), (-Wf / 2, -Wf / 2))):
    k.wall(a, b, 0, Hf, 'nl_brick', bays=12)
    ia, ib = (a[0] * 0.9, a[1] * 0.9), (b[0] * 0.9, b[1] * 0.9)
    k.wall(ib, ia, 0, Hf, 'nl_brickd', bays=10)
    k.quad((a[0], a[1], Hf), (b[0], b[1], Hf), (ib[0], ib[1], Hf), (ia[0], ia[1], Hf), 'grass')
    k.crenel(a[0], a[1], b[0], b[1], Hf, 'nl_brick', 3.2, 1.0, 1.0)
for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):   # 稜堡（菱形）
    cx, cy = sx * Wf / 2, sy * Wf / 2; r = 11.0
    pts = [(cx + r, cy), (cx, cy + r), (cx - r, cy), (cx, cy - r)]
    for i in range(4):
        j = (i + 1) % 4; k.wall(pts[i], pts[j], 0, Hf + 0.5, 'nl_brick', bays=4)
    k.plate(pts, Hf + 0.5, 'grass')
k.box(0, 6, 0, 30, 16, 10, 'nl_brick', None, bay=4, floors=2, pick=lambda f, b: 'nl_brick_door' if (f == 0 and b == 3) else ('nl_brick_win' if b % 2 else 'nl_brick'))
k.gable(0, 6, 10, 30, 16, 6, 'nl_roof_orange', 'nl_brick', 0.5)
k.box(-10, -8, 0, 7, 7, 18, 'nl_brick', 'nl_trim', bay=3.5, floors=4, pick=lambda f, b: 'nl_brick_win' if f % 2 else 'nl_brick')
k.frustum(-10, -8, 18, 8, 8, 0, 0, 6, 'nl_roof_slate')
k.box(0, -Wf / 2, 0, 8, 3, 9.5, 'nl_brick', 'nl_brick', pick=lambda f, b: 'nl_brick_door')
k.done('ISL_NL_Fort', 'NL')
# 農舍（長屋＋高聳茅草四坡頂）
k = Kit()
k.box(0, 0, 0, 22, 11, 3.4, 'nl_brick', None, bay=3.5, pick=lambda f, b: 'nl_brick_win' if b % 3 == 1 else ('nl_brick_door' if b == 0 else 'nl_brick'))
k.hip(0, 0, 3.4, 22, 11, 7.0, 'thatch', 0.8)
k.box(7, 0, 3.4, 1.2, 1.2, 8.5, 'nl_brick', 'nl_brick')
k.done('ISL_NL_Farmhouse', 'NL')
k = Kit()
for i in range(3):
    k.plate([(-60, -30 + i * 20), (60, -30 + i * 20), (60, -12 + i * 20), (-60, -12 + i * 20)], 0.08, 'tulip_a' if i % 2 == 0 else 'tulip_b')
k.done('ISL_NL_TulipField', 'NL', size_m=[120, 60])

# ---- 藍灣島（GR）----
k = Kit()
houses = [(-14, -6, 0, 8, 7, 6.0), (-5, -9, 0, 7, 6, 3.2), (4, -6, 0, 9, 7, 6.0), (13, -10, 0, 6, 6, 3.2),
          (-11, 4, 3, 9, 7, 3.2), (-1, 3, 3, 7, 7, 6.0), (9, 4, 3, 8, 6, 3.2), (-6, 12, 6, 8, 6, 3.2), (6, 13, 6, 9, 7, 3.2)]
for i, (cx, cy, z0, w, d, h) in enumerate(houses):
    if z0 > 0: k.box(cx, cy, 0, w, d, z0, 'gr_white', None)        # 下層台基
    k.box(cx, cy, z0, w, d, h, 'gr_white', 'gr_white', bay=3.2, floors=max(1, round(h / 3.2)),
          pick=lambda f, b, i=i: 'gr_white_door' if (f == 0 and b == (i % 2)) else ('gr_white_win' if (b + f + i) % 2 == 0 else 'gr_white'))
    k.box(cx, cy - d / 2 + 0.1, z0 + h, w, 0.2, 0.6, 'gr_white', 'gr_white')   # 女兒牆
    if i in (2, 5):   # 筒形拱頂
        for s in range(6):
            a0, a1 = math.pi * s / 6, math.pi * (s + 1) / 6; r = w * 0.35
            k.quad((cx + r * math.cos(a0), cy + d * 0.3, z0 + h + r * math.sin(a0)), (cx + r * math.cos(a1), cy + d * 0.3, z0 + h + r * math.sin(a1)),
                   (cx + r * math.cos(a1), cy - d * 0.3, z0 + h + r * math.sin(a1)), (cx + r * math.cos(a0), cy - d * 0.3, z0 + h + r * math.sin(a0)), 'gr_dome_blue')
k.done('ISL_GR_House_Cluster', 'GR')
k = Kit()
k.box(0, 0, 0, 7, 12, 5.5, 'gr_white', 'gr_white', pick=lambda f, b: 'gr_white_door')
k.cyl(0, 1.5, 5.5, 3.0, 3.0, 2.0, 12, 'gr_white')
k.dome(0, 1.5, 7.5, 3.1, 12, 4, 'gr_dome_blue')
k.box(0, -6.2, 5.5, 4.0, 0.6, 3.2, 'gr_white', 'gr_white')                 # 鐘牆
k.box(0, -6.2, 6.6, 1.2, 0.7, 1.2, 'metal_dark')
k.done('ISL_GR_Chapel', 'GR')
k = Kit()
k.cyl(0, 0, 0, 3.4, 3.1, 8.0, 12, 'gr_white', tiles_around=['gr_white', 'gr_white_door'] + ['gr_white'] * 4 + ['gr_white_win'] + ['gr_white'] * 5)
k.cyl(0, 0, 8.0, 3.5, 0, 3.2, 12, 'thatch')
k.box(0, -3.3, 8.25, 0.5, 2.0, 0.5, 'bark', 'bark')     # 主軸
k.done('ISL_GR_Windmill', 'GR', sails='ISL_GR_Windmill_Sails', hub=[0.0, -4.3, 8.5])
k = Kit()
for i in range(8):
    a = i * math.pi / 4; ca, sa = math.cos(a), math.sin(a)
    def P(r, o, y=0.0): return (ca * r - sa * o, y, sa * r + ca * o)
    k.quad(P(0, -0.08, -0.1), P(6.5, -0.08, -0.1), P(6.5, 0.08, -0.1), P(0, 0.08, -0.1), 'bark')
    k.quad(P(0, 0.08, 0.1), P(6.5, 0.08, 0.1), P(6.5, -0.08, 0.1), P(0, -0.08, 0.1), 'bark')
    k.tri(P(1.0, 0.1), P(6.3, 0.1), P(5.2, 1.9), 'gr_sail')
    k.tri(P(6.3, 0.1, 0.02), P(1.0, 0.1, 0.02), P(5.2, 1.9, 0.02), 'gr_sail')
k.box(0, 0, -0.45, 0.9, 0.5, 0.9, 'bark', 'bark')     # 輪轂
o = k.done('ISL_GR_Windmill_Sails', 'GR', pivot='hub', spin_axis_blender='+Y')
o.location = (0.0, -4.3, 8.5)
k = Kit()
k.box(0, 0, -2.0, 60, 8, 3.0, 'gr_stone_quay', 'gr_stone_quay')
k.box(26, 18, -2.0, 8, 28, 3.0, 'gr_stone_quay', 'gr_stone_quay')
for x in range(-26, 27, 8): k.cyl(x, -3.6, 1.0, 0.25, 0.22, 0.6, 6, 'metal_dark', 'metal_dark')
k.box(-14, 9, 1.0, 14, 8, 3.6, 'gr_white', 'gr_white', bay=3.5, pick=lambda f, b: 'gr_white_door' if b == 1 else 'gr_white_win')
for x in (-19.5, -14, -8.5):
    k.box(x, 4.0, 1.0, 0.25, 0.25, 2.8, 'bark')
k.box(-14, 4.0, 3.8, 14, 2.6, 0.15, 'wood_planks', 'leaf_green')       # 葡萄藤棚架
k.done('ISL_GR_Harbor', 'GR')

# ---- 古堡島（EU）----
k = Kit()
CW, CH = 70.0, 11.0
for (a, b) in (((-CW / 2, -CW / 2), (CW / 2, -CW / 2)), ((CW / 2, -CW / 2), (CW / 2, CW / 2)), ((CW / 2, CW / 2), (-CW / 2, CW / 2)), ((-CW / 2, CW / 2), (-CW / 2, -CW / 2))):
    k.wall(a, b, 0, CH, 'eu_stone', bays=14)
    ia, ib = (a[0] * 0.93, a[1] * 0.93), (b[0] * 0.93, b[1] * 0.93)
    k.wall(ib, ia, 0, CH, 'eu_stone_dark', bays=12)
    k.quad((a[0], a[1], CH), (b[0], b[1], CH), (ib[0], ib[1], CH), (ia[0], ia[1], CH), 'eu_stone_dark')
    k.crenel(a[0], a[1], b[0], b[1], CH, 'eu_stone', 2.6, 1.2, 1.3)
for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
    z = k.cyl(sx * CW / 2, sy * CW / 2, 0, 5.0, 4.6, 16.0, 12, 'eu_stone', tiles_around=['eu_stone', 'eu_stone', 'eu_stone_win'])
    k.cyl(sx * CW / 2, sy * CW / 2, z, 5.2, 0, 8.0, 12, 'eu_slate')
k.box(0, 8, 0, 20, 20, 24, 'eu_stone', 'eu_stone_dark', bay=4, floors=4, pick=lambda f, b: 'eu_stone_door' if (f == 0 and b == 2) else ('eu_stone_win' if f > 0 and b % 2 == 1 else 'eu_stone'))
for (a, b) in (((-10, -2), (10, -2)), ((10, -2), (10, 18)), ((10, 18), (-10, 18)), ((-10, 18), (-10, -2))):
    k.crenel(a[0], a[1], b[0], b[1], 24, 'eu_stone', 2.5, 1.1, 1.3)
k.box(0, -CW / 2, 0, 14, 8, 15, 'eu_stone', 'eu_stone_dark', bay=4.7, floors=2, pick=lambda f, b: 'eu_stone_door' if (f == 0 and b == 1) else 'eu_stone_win' if f == 1 else 'eu_stone')
k.done('ISL_EU_Castle', 'EU')
k = Kit()
z = k.box(0, 0, 0, 7, 7, 30, 'eu_stone', None, bay=3.5, floors=8, pick=lambda f, b: 'eu_stone_door' if (f == 0 and b == 0) else ('eu_stone_win' if f % 3 == 2 else 'eu_stone'))
k.box(0, 0, z, 7.6, 7.6, 0.5, 'eu_stone_dark', 'eu_stone_dark'); z += 0.5
k.box(0, 0, z, 7, 7, 5, 'eu_clock'); z += 5
k.box(0, 0, z, 7.6, 7.6, 0.5, 'eu_stone_dark', 'eu_stone_dark'); z += 0.5
k.frustum(0, 0, z, 7.6, 7.6, 0, 0, 12, 'eu_slate')
k.done('ISL_EU_ClockTower', 'EU')
k = Kit()
L, Wb, zt, spans = 66.0, 7.0, 9.0, 3
x0b = -L / 2; sl = L / spans; y0b, y1b = -Wb / 2, Wb / 2
for s in range(spans):
    xa, xb = x0b + s * sl + 2.0, x0b + (s + 1) * sl - 2.0; xc, r = (xa + xb) / 2, (xb - xa) / 2; zs = 0.0
    prof = [(xc - r * math.cos(math.pi * i / 10), zs + r * 0.75 * math.sin(math.pi * i / 10)) for i in range(11)]
    for i in range(10):
        (xa1, za1), (xb1, zb1) = prof[i], prof[i + 1]
        k.quad((xa1, y0b, za1), (xb1, y0b, zb1), (xb1, y0b, zt), (xa1, y0b, zt), 'eu_stone')
        k.quad((xb1, y1b, zb1), (xa1, y1b, za1), (xa1, y1b, zt), (xb1, y1b, zt), 'eu_stone')
        k.quad((xa1, y0b, za1), (xa1, y1b, za1), (xb1, y1b, zb1), (xb1, y0b, zb1), 'eu_stone_dark')
for px in [x0b + s * sl for s in range(spans + 1)]:   # 橋墩
    w2 = 4.0 if px not in (x0b, x0b + L) else 2.0
    cx = px + (1.0 if px == x0b else -1.0 if px == x0b + L else 0.0)
    k.box(cx, 0, -3.0, w2, Wb + 1.0, zt + 3.0, 'eu_stone', None)
k.quad((x0b, y0b, zt), (x0b + L, y0b, zt), (x0b + L, y1b, zt), (x0b, y1b, zt), 'concrete')
for y in (y0b + 0.3, y1b - 0.3): k.box(0, y, zt, L, 0.6, 1.1, 'eu_stone', 'eu_stone_dark')
k.done('ISL_EU_StoneBridge', 'EU')
k = Kit()
for i in range(4):
    cx = -15 + i * 10; fl = 2
    zt = k.box(cx, 0, 0, 9, 8, fl * FH, 'eu_timber', None, bay=3.0, floors=fl,
               pick=lambda f, b, i=i: 'eu_stone_door' if (f == 0 and b == 1) else ('eu_timber_win' if (b + i) % 2 == 0 else 'eu_timber'))
    k.gable(cx, 0, zt, 9, 8, 5.0, 'eu_slate' if i % 2 else 'thatch', 'eu_timber', 0.5)
    k.box(cx + 2.5, 2.0, zt, 1.0, 1.0, 5.5, 'eu_stone', 'eu_stone_dark')
k.done('ISL_EU_Cottage_Row', 'EU')

# ---- 金塔島（SEA）----
k = Kit()
z = 0.0
for i, (w, h) in enumerate(((44, 2.4), (36, 2.4), (28, 2.4))):
    k.box(0, 0, z, w, w, h, 'sea_white', 'sea_white'); k.box(0, -w / 2 - 1.5, z, 6, 3, h, 'sea_white', 'sea_white'); z += h
def spire(k, cx, cy, z, base, h, gold=True):
    t = 'sea_gold' if gold else 'sea_white'
    z = k.box(cx, cy, z, base, base, base * 0.5, 'sea_band', 'sea_white')
    w = base * 0.85
    for i in range(4):
        z = k.frustum(cx, cy, z, w, w, w * 0.82, w * 0.82, h * 0.08, t, t); w *= 0.8
    z = k.cyl(cx, cy, z, w * 0.55, w * 0.62, h * 0.1, 10, t)
    z = k.dome(cx, cy, z, w * 0.62, 10, 3, t, squash=1.1)
    z = k.cyl(cx, cy, z - 0.2, w * 0.2, 0.0, h * 0.42, 8, t)
    return z
spire(k, 0, 0, z, 12, 34)
for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
    spire(k, sx * 11, sy * 11, z, 4.5, 14, gold=False)
k.done('ISL_SEA_Spire_Group', 'SEA')
k = Kit()
k.box(0, -9, 2.0, 46, 2.4, 0.3, 'sp_deck', 'sp_deck')
for x in range(-22, 24, 4): k.box(x, -9, -2.5, 0.25, 0.25, 4.5, 'bark')
for i in range(4):
    cx = -16 + i * 11
    for px in (-3, 3):
        for py in (-2.5, 2.5): k.box(cx + px, py, -2.5, 0.3, 0.3, 4.7, 'bark')
    k.box(cx, 0, 2.2, 8, 6, 0.3, 'sea_teak', 'sea_teak')
    zt = k.box(cx, 0, 2.5, 7, 5, 3.0, 'sea_bamboo', None, bay=2.4, pick=lambda f, b: 'sea_bamboo_win' if b == 1 else 'sea_bamboo')
    k.gable(cx, 0, zt, 7, 5, 3.6, 'thatch' if i % 2 else 'sp_thatch', 'sea_bamboo', 0.9)
k.done('ISL_SEA_StiltHouse_Row', 'SEA')
k = Kit()
R0, steps, n = 30.0, 6, 10
for s in range(steps):
    r_out, r_in = R0 - s * 4.0, R0 - (s + 1) * 4.0; z = s * 1.6
    for i in range(n):
        a0, a1 = math.pi * (0.15 + 0.7 * i / n), math.pi * (0.15 + 0.7 * (i + 1) / n)
        po0, po1 = (r_out * math.cos(a0), -r_out * math.sin(a0)), (r_out * math.cos(a1), -r_out * math.sin(a1))
        pi0, pi1 = (r_in * math.cos(a0), -r_in * math.sin(a0)), (r_in * math.cos(a1), -r_in * math.sin(a1))
        k.quad((*po1, z), (*po0, z), (*po0, z + 1.6), (*po1, z + 1.6), 'earth')          # 擋土坎
        k.quad((*po1, z + 1.6), (*po0, z + 1.6), (*pi0, z + 1.6), (*pi1, z + 1.6), 'rice_water' if (s + i) % 3 == 0 else 'rice_green')
k.done('ISL_SEA_Terraces', 'SEA')

# ---- 沙丘島（ME）----
k = Kit()
z = k.box(0, 0, 0, 26, 26, 11, 'me_sand', None, bay=4.3, floors=2, pick=lambda f, b: 'me_sand_win' if b % 2 else 'me_sand')
k.box(0, 0, z, 26, 26, 1.2, 'me_band', 'me_sand'); z += 1.2
k.cyl(0, 0, z, 9.5, 9.5, 3.2, 16, 'me_sand', tiles_around=['me_sand', 'me_sand_win'])
k.dome(0, 0, z + 3.2, 10.0, 16, 6, 'me_dome_tq', squash=1.15, onion=0.12)
k.cyl(0, 0, z + 3.2 + 11.5, 0.35, 0.0, 3.0, 6, 'me_gold')
for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
    k.cyl(sx * 10, sy * 10, z, 2.6, 2.6, 1.5, 10, 'me_sand')
    k.dome(sx * 10, sy * 10, z + 1.5, 2.7, 10, 3, 'me_dome_tq')
k.box(0, -14.5, 0, 12, 3, 16, 'me_sand', 'me_band', pick=lambda f, b: 'me_sand_door')    # 入口拱門
k.done('ISL_ME_DomeHall', 'ME')
k = Kit()
z = k.box(0, 0, 0, 5, 5, 6, 'me_sand', 'me_sand')
z = k.cyl(0, 0, z, 2.2, 1.9, 18, 12, 'me_sand', tiles_around=['me_sand', 'me_sand', 'me_sand_win'])
k.cyl(0, 0, z, 2.9, 2.9, 0.8, 12, 'me_band', 'me_sand'); z += 0.8
z = k.cyl(0, 0, z, 1.7, 1.5, 8, 12, 'me_sand')
k.cyl(0, 0, z, 2.4, 2.4, 0.6, 12, 'me_band', 'me_sand'); z += 0.6
z = k.cyl(0, 0, z, 1.4, 1.4, 2.5, 12, 'me_sand_win')
k.dome(0, 0, z, 1.6, 12, 3, 'me_gold', squash=1.6, onion=0.15)
k.done('ISL_ME_Tower', 'ME')
k = Kit()
blocks = [(-12, -8, 10, 9, 6.4), (0, -9, 9, 8, 3.2), (11, -7, 10, 10, 6.4), (-11, 6, 9, 10, 3.2), (1, 7, 11, 9, 6.4), (12, 8, 8, 8, 3.2)]
for i, (cx, cy, w, d, h) in enumerate(blocks):
    k.box(cx, cy, 0, w, d, h, 'me_sand', 'me_sand', bay=3.2, floors=round(h / 3.2),
          pick=lambda f, b, i=i: 'me_sand_door' if (f == 0 and b == 1) else ('me_sand_win' if (b + i) % 2 else 'me_sand'))
    for (a, b) in (((cx - w / 2, cy - d / 2), (cx + w / 2, cy - d / 2)), ((cx + w / 2, cy + d / 2), (cx - w / 2, cy + d / 2))):
        k.box((a[0] + b[0]) / 2, a[1], h, w, 0.35, 0.8, 'me_sand', 'me_sand')
    if i in (0, 4):   # 捕風塔
        k.box(cx + w / 4, cy, h, 2.4, 2.4, 5.0, 'me_sand', 'me_sand', pick=lambda f, b: 'me_sand_win')
k.done('ISL_ME_Courtyard_Houses', 'ME')
k = Kit()
n = 18; ring = [(16 * math.cos(2 * math.pi * i / n) * (1 + 0.15 * math.sin(3 * 2 * math.pi * i / n)), 12 * math.sin(2 * math.pi * i / n)) for i in range(n)]
k.plate(ring, 0.05, 'oasis_water')
outer = [(p[0] * 1.2, p[1] * 1.25) for p in ring]
for i in range(n):
    j = (i + 1) % n; k.quad((*ring[i], 0.05), (*outer[i], 0.25), (*outer[j], 0.25), (*ring[j], 0.05), 'grass')
for i in range(n):
    j = (i + 1) % n; k.quad((*outer[i], 0.25), (outer[i][0] * 1.18, outer[i][1] * 1.18, 0.0), (outer[j][0] * 1.18, outer[j][1] * 1.18, 0.0), (*outer[j], 0.25), 'sand')
k.done('ISL_ME_Oasis', 'ME')

# ---- 椰影環礁（SP）----
k = Kit()
pts = [(-30 + 12 * i, 20 + 6 * math.sin(i * 0.9)) for i in range(6)]
k.box(0, -10, 1.8, 3.0, 40, 0.3, 'sp_deck', 'sp_deck')
for y in range(-28, 10, 5): k.box(0, y, -2.5, 0.3, 0.3, 4.4, 'bark')
k.box(0, 10.5, 1.8, 72, 3.0, 0.3, 'sp_deck', 'sp_deck')
for i, (cx, cy) in enumerate(pts):
    k.box(cx, (cy + 10.5) / 2, 1.8, 2.0, cy - 10.5, 0.3, 'sp_deck', 'sp_deck')
    for px in (-3.5, 3.5):
        for py in (-3.0, 3.0): k.box(cx + px, cy + py, -2.5, 0.35, 0.35, 4.6, 'bark')
    k.box(cx, cy, 2.0, 9, 8, 0.3, 'sp_deck', 'sp_deck')
    zt = k.box(cx, cy + 0.8, 2.3, 6.5, 5.5, 3.0, 'sp_wall_win', None, bay=3.2)
    k.hip(cx, cy + 0.8, zt, 6.5, 5.5, 3.8, 'sp_thatch', 1.0)
k.done('ISL_SP_Overwater_Bungalows', 'SP')
k = Kit()
for px in (-6, 0, 6):
    for py in (-4, 4): k.cyl(px, py, 0, 0.3, 0.26, 4.0, 6, 'bark')
k.box(0, 0, 4.0, 13, 9, 0.4, 'sp_deck', 'sp_deck')
k.hip(0, 0, 4.4, 13, 9, 5.5, 'sp_thatch', 1.4)
k.box(0, 0, 0.0, 14, 10, 0.3, 'sp_deck', 'sp_deck')
k.done('ISL_SP_Beach_Pavilion', 'SP')
k = Kit()
hl = 4.0
for (sy, ww) in ((0, 0.45), (1.8, 0.18)):
    k.box(0, sy, 0.0, 2 * hl if sy == 0 else 2 * hl * 0.8, ww * 2, 0.5, 'hull_3' if sy == 0 else 'bark', 'wood_planks')
for x in (-1.6, 1.6): k.box(x, 0.9, 0.45, 0.15, 1.8, 0.12, 'bark', 'bark')
k.done('ISL_SP_Outrigger', 'SP')

# ---- 峽灣島（NO）----
k = Kit()
cabins = [(-16, 0, 0, 8, 6, 1), (-6, 2, 1.2, 7, 6, 2), (4, 0, 0, 9, 7, 2), (14, 3, 1.8, 7, 6, 1), (23, 0, 0.6, 6, 5, 1)]
for i, (cx, cy, z0, w, d, fl) in enumerate(cabins):
    if z0 > 0: k.box(cx, cy, 0, w, d, z0, 'rock', None)
    zt = k.box(cx, cy, z0, w, d, fl * FH, 'no_falu', None, bay=2.6, floors=fl,
               pick=lambda f, b, i=i: 'no_falu_door' if (f == 0 and b == 1) else ('no_falu_win' if (b + i) % 2 == 0 else 'no_falu'))
    k.gable(cx, cy, zt, w, d, d * 0.55, 'no_roof_sod' if i % 2 else 'no_roof_black', 'no_falu', 0.4)
    k.box(cx - w * 0.3, cy + d * 0.15, zt, 0.9, 0.9, d * 0.6, 'lh_white', 'metal_dark')
k.done('ISL_NO_Cabin_Row', 'NO')
k = Kit()
k.box(0, 6, -2.5, 10, 16, 3.0, 'rock', 'wood_planks')
zt = k.box(0, 0, -1.0, 9, 8, 4.5, 'no_falu', None, bay=3.0, pick=lambda f, b: 'no_falu_door' if b == 1 else 'no_falu')
k.gable(0, 0, zt, 9, 8, 4.0, 'no_roof_black', 'no_falu', 0.4, axis='y')
k.done('ISL_NO_Boathouse', 'NO')
k = Kit()
k.box(0, 0, 0, 12, 12, 2.0, 'rock', 'rock')
hz = lighthouse(k, 0, 0, 14.0, 2.0, banded=True)
k.done('ISL_NO_Lighthouse', 'NO', lamp_z=round(hz, 2))

# ---- 櫻嶼（JP）----
k = Kit()
H, span = 16.0, 14.0
for sx in (-1, 1):
    k.cyl(sx * span / 2, 0, -3.0, 0.75, 0.62, H + 3.0, 10, 'jp_vermilion')
    k.cyl(sx * span / 2, 0, -3.0, 0.95, 0.95, 1.6, 10, 'jp_black', 'jp_black')
k.box(0, 0, H - 3.6, span + 2.0, 0.7, 1.0, 'jp_vermilion', 'jp_vermilion')                  # 貫
k.box(0, 0, H - 2.6, 1.0, 0.6, 1.6, 'jp_vermilion', 'jp_vermilion')                         # 額束
segs = 6; Lk = span + 7.0
for i in range(segs):     # 笠木（兩端上翹）
    x0k, x1k = -Lk / 2 + Lk * i / segs, -Lk / 2 + Lk * (i + 1) / segs
    def lift(xv): return 0.9 * (2 * abs(xv) / Lk) ** 2.2
    for (zb, hh, t) in ((H - 1.0, 0.8, 'jp_vermilion'), (H - 0.2, 0.7, 'jp_black')):
        za0, za1 = zb + lift(x0k), zb + lift(x1k)
        k.quad((x0k, -0.6, za0), (x1k, -0.6, za1), (x1k, -0.6, za1 + hh), (x0k, -0.6, za0 + hh), t)
        k.quad((x1k, 0.6, za1), (x0k, 0.6, za0), (x0k, 0.6, za0 + hh), (x1k, 0.6, za1 + hh), t)
        k.quad((x0k, -0.6, za0 + hh), (x1k, -0.6, za1 + hh), (x1k, 0.6, za1 + hh), (x0k, 0.6, za0 + hh), t)
        k.quad((x0k, 0.6, za0), (x1k, 0.6, za1), (x1k, -0.6, za1), (x0k, -0.6, za0), t)
for sx in (-1, 1):
    xe = sx * Lk / 2; ze0 = H - 1.0 + 0.9
    pts4 = [(xe, -0.6, ze0), (xe, 0.6, ze0), (xe, 0.6, ze0 + 1.5), (xe, -0.6, ze0 + 1.5)]
    k.quad(*(pts4 if sx > 0 else list(reversed(pts4))), 'jp_black')
k.done('ISL_JP_SeaGate', 'JP')
k = Kit()
z = k.box(0, 0, 0, 12, 12, 1.2, 'jp_stone', 'jp_stone')
w = 8.0
for i in range(5):
    zb = k.box(0, 0, z, w, w, 3.4 if i == 0 else 2.6, 'jp_shoji' if i == 0 else 'jp_wood', None, bay=w / 3,
               pick=lambda f, b: 'jp_shoji' if b == 1 else 'jp_vermilion')
    k.frustum(0, 0, zb, w * 1.75, w * 1.75, w * 0.82, w * 0.82, 1.4, 'jp_kawara', 'jp_wood')
    k.frustum(0, 0, zb - 0.5, w * 1.8, w * 1.8, w * 1.75, w * 1.75, 0.5, 'jp_wood')
    z = zb + 1.4; w *= 0.84
k.frustum(0, 0, z, w * 0.9, w * 0.9, 0.6, 0.6, 1.2, 'jp_kawara', 'jp_kawara'); z += 1.2
z2 = k.cyl(0, 0, z, 0.25, 0.18, 8.0, 8, 'me_gold')
for i in range(7): k.cyl(0, 0, z + 1.0 + i * 0.9, 0.55, 0.55, 0.18, 8, 'me_gold', 'me_gold')
k.done('ISL_JP_Pagoda', 'JP')
k = Kit()
zt = k.box(0, 0, 0, 36, 12, 2 * FH, 'jp_plaster', None, bay=3.0, floors=2,
           pick=lambda f, b: 'jp_wood' if b % 4 == 0 else ('jp_shoji' if f == 1 or b % 3 else 'jp_plaster'))
k.frustum(0, 0, FH, 39, 15, 36, 12, 0.8, 'jp_kawara')
k.hip(0, 0, zt, 36, 12, 4.5, 'jp_kawara', 1.6)
k.box(-12, -15, -0.6, 14, 10, 0.9, 'jp_stone', None)
k.plate([(-18, -19.4), (-6, -19.4), (-6, -10.6), (-18, -10.6)], 0.25, 'onsen_water')
k.done('ISL_JP_Ryokan', 'JP')

# ---------------------------------------------------------------------------
# 統計與輸出
# ---------------------------------------------------------------------------
def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
def dims(o):
    vs = [v.co for v in o.data.vertices]
    return [round(max(v[i] for v in vs) - min(v[i] for v in vs), 1) for i in range(3)]
T_ = {k2: tris(o) for k2, o in PARTS.items()}
# 示範組合（W4 試作島預估）：每座島的建物配置 × 面數，檢核 B 級預算 ≤ 60,000
SAMPLE = {
    'NL': {'ISL_NL_Windmill': 6, 'ISL_NL_Windmill_Sails': 6, 'ISL_NL_Canal_Row': 4, 'ISL_NL_Fort': 1, 'ISL_NL_Farmhouse': 3,
           'ISL_NL_TulipField': 6, 'ISL_Common_Canal': 2, 'ISL_Tree_Broadleaf': 40, 'ISL_Common_Pier': 1, 'ISL_Common_Boat_Sail': 3},
    'GR': {'ISL_GR_House_Cluster': 6, 'ISL_GR_Chapel': 2, 'ISL_GR_Windmill': 3, 'ISL_GR_Windmill_Sails': 3, 'ISL_GR_Harbor': 1,
           'ISL_Common_Lighthouse': 1, 'ISL_Common_Boat_Fishing': 4, 'ISL_Common_Boat_Sail': 3, 'ISL_Tree_Broadleaf': 20},
    'EU': {'ISL_EU_Castle': 1, 'ISL_EU_ClockTower': 1, 'ISL_EU_StoneBridge': 1, 'ISL_EU_Cottage_Row': 5, 'ISL_Tree_Broadleaf': 40},
    'SEA': {'ISL_SEA_Spire_Group': 1, 'ISL_SEA_StiltHouse_Row': 4, 'ISL_SEA_Terraces': 3, 'ISL_Tree_Palm': 40},
    'ME': {'ISL_ME_DomeHall': 1, 'ISL_ME_Tower': 2, 'ISL_ME_Courtyard_Houses': 6, 'ISL_ME_Oasis': 1, 'ISL_Tree_Palm': 24},
    'SP': {'ISL_SP_Overwater_Bungalows': 3, 'ISL_SP_Beach_Pavilion': 3, 'ISL_SP_Outrigger': 6, 'ISL_Tree_Palm': 60, 'ISL_Common_Pier': 1},
    'NO': {'ISL_NO_Cabin_Row': 4, 'ISL_NO_Boathouse': 3, 'ISL_NO_Lighthouse': 1, 'ISL_Tree_Conifer': 60},
    'JP': {'ISL_JP_SeaGate': 1, 'ISL_JP_Pagoda': 1, 'ISL_JP_Ryokan': 2, 'ISL_Tree_Cherry': 40, 'ISL_Tree_Conifer': 20, 'ISL_Common_Pier': 1},
}
sample_tris = {th: sum(T_[n] * c for n, c in comp.items()) for th, comp in SAMPLE.items()}
rep = {'tris': T_, 'dims': {k2: dims(o) for k2, o in PARTS.items()}, 'tiles_used': len(TILES),
       'sample_island_tris': sample_tris, 'sample_composition': SAMPLE, 'total_tris': sum(T_.values())}

# 預覽／.blend 佈局：同主題一列
ORDER = ['NL', 'GR', 'EU', 'SEA', 'ME', 'SP', 'NO', 'JP', 'Common', 'Tree']
home = {n: tuple(o.location) for n, o in PARTS.items()}
def layout():
    for row, th in enumerate(ORDER):
        x, y0, sub_d = 0.0, row * 400.0, 0.0     # 同主題超過 170 m 寬就換行（往 +Y 排）
        for n, o in PARTS.items():
            if o['theme'] != th or n.endswith('_Sails'): continue
            dd = dims(o); wdt = dd[0]
            if x > 0 and x + wdt > 170: x = 0.0; y0 += sub_d + 18; sub_d = 0.0
            x += wdt / 2; sub_d = max(sub_d, dd[1])
            o.location = (x, y0 + dd[1] / 2, 0)
            sn = o.get('sails')
            if sn:
                h = home[sn]; PARTS[sn].location = (x + h[0], y0 + dd[1] / 2 + h[1], h[2])
            x += wdt / 2 + 14
layout()
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 24; sc.cycles.use_denoising = False
    sc.render.resolution_x, sc.render.resolution_y = 1280, 720
    sc.render.image_settings.file_format = 'PNG'
    wd = bpy.data.worlds.new('W'); sc.world = wd; wd.use_nodes = True
    wd.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.7, 0.9, 1); wd.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN')); sc.collection.objects.link(sun)
    sun.data.energy = 3.2; sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
    gm = bpy.data.materials.new('Ground'); gm.use_nodes = True
    gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.42, 0.5, 0.32, 1)
    bpy.ops.mesh.primitive_plane_add(size=1); gnd = bpy.context.active_object; gnd.scale = (2000, 2000, 1); gnd.location = (400, 500, -0.02)
    gnd.data.materials.append(gm)
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.lens = 35
    hfov = 2 * math.atan(18 / cam.data.lens)
    for row, th in enumerate(ORDER):
        objs = [o for o in PARTS.values() if o['theme'] == th]
        for o in PARTS.values(): o.hide_render = o['theme'] != th
        bpy.context.view_layer.update()
        vs = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]
        lo = Vector([min(v[i] for v in vs) for i in range(3)]); hi = Vector([max(v[i] for v in vs) for i in range(3)])
        ctr = (lo + hi) / 2; span = max(hi.x - lo.x, (hi.z - lo.z) * 1.8, (hi.y - lo.y) * 1.35)
        dist = span / (2 * math.tan(hfov / 2)) * 1.08 + (hi.y - lo.y) / 2
        el = math.radians(28)
        gnd.location = (ctr.x, ctr.y, -0.02)
        cam.location = (ctr.x, ctr.y - dist * math.cos(el), ctr.z + dist * math.sin(el))
        cam.rotation_euler = (math.radians(90) - el, 0, 0)
        sc.render.filepath = os.path.join(PREVIEW, f'island_kit_{th}.png')
        bpy.ops.render.render(write_still=True)
    rep['previews'] = [f'island_kit_{th}.png' for th in ORDER]

    for ob in (gnd, sun, cam): bpy.data.objects.remove(ob)
    for o in PARTS.values(): o.hide_render = False
for n, o in PARTS.items(): o.location = home[n]
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True, use_selection=False,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
json.dump(rep, open(REP, 'w'), ensure_ascii=False, indent=1)
print('REPORT', json.dumps(sample_tris), rep['total_tris'], rep['glb_bytes'], len(TILES))
