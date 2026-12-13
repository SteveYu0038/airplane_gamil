# 世界地形 v03（世界地圖計畫 W1）：台灣全島 10 km 分塊＋500 m 總覽網格，金門區域移到台灣正西方
#
# 用法：python3 build_world_v03.py <glo90_dir> <v02_dir> <out_dir>
#   需要：pip install numpy tifffile imagecodecs（不需 Blender）
#   <glo90_dir>：Copernicus DEM GLO-90 圖塊 Copernicus_DSM_COG_30_N{21..25}_00_E{119..121}_00_DEM.tif
#                （https://copernicus-dem-90m.s3.amazonaws.com/ ；海域沒有圖塊，缺檔視為海）
#   <v02_dir>：world_layout_v02.json、world_height_v02.bin、world_landcover_v02.bin 與金門 region v01（v03 起已不在 public/world，可由 git 歷史取出）
#   <out_dir>：輸出 world_layout_v03.json、overview_v03.bin、v03/tiles/t_<ix>_<iz>.bin、region_kinmen_*_v02.bin、預覽圖
#
# 規則：
#   1. 投影與 v02 完全相同（主機場為參考點、水平 0.5 倍、垂直 0.8 倍），50 m 格點與 v02 對齊。
#   2. v02 範圍（北台灣）原樣沿用 v02 的高度與地表分類（保留機場壓平、進場走廊、城市平滑），
#      邊界向內 2 km 與新資料平滑過渡，消除 v02 西緣（新竹苗栗山區）與南緣的斷崖。
#   3. v02 以外依 v02 相同規則處理（陸地遮罩、海床、城市平滑、地表分類）；中南部城市座標為公開資料概略值（需驗證）。
#   4. 只輸出含陸地或近岸（高度 > −8 m）的分塊；純海分塊由總覽網格提供（海床）。
#   5. 預留色彩層：分塊格式保留 color 欄位（Q4 衛星影像或程序化色彩），本版不產生。
#   6. 金門區域（1:1）整體平移，使尚義機場 ARP 約在 (−38 000, −3 000)（使用者 2026-12-13 定案：正西、約 6～8 分鐘），
#      並裁掉機場以東 16 km 以外的海域，避免區域矩形太靠近台灣海岸。高度資料不重算。
import json, math, os, sys
import numpy as np
import tifffile

DEM_DIR, WORLD_DIR, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
TILE_DIR = os.path.join(OUT, 'v03', 'tiles')
os.makedirs(TILE_DIR, exist_ok=True)

# ---- 投影（必須與 build_world_v02.py 相同） ----
H_SCALE, V_SCALE = 0.5, 0.8
REF_LON, REF_LAT = 121.2328, 25.0777
REF_X, REF_Z = 0.0, 1380.0
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE
MZ = 110.574 * 1000 * H_SCALE
def to_game(lon, lat): return (REF_X + (lon - REF_LON) * MX, REF_Z + (REF_LAT - lat) * MZ)
def to_geo(x, z): return (REF_LON + (x - REF_X) / MX, REF_LAT - (z - REF_Z) / MZ)

# ---- 範圍：10 km 分塊，50 m 格點（與 v02 原點 (−11800, −12000) 對齊） ----
SP = 50.0
TILE = 10000.0
N = int(TILE / SP)            # 每塊 200 格、201 個樣本點（相鄰分塊共用邊）
X0, Z0 = -70000.0, -20000.0   # 涵蓋 東經約 119.85～122.2、北緯約 21.8～25.5
TCOLS, TROWS = 12, 20
cols, rows = TCOLS * N + 1, TROWS * N + 1
assert ((X0 - (-11800.0)) / SP).is_integer() and ((Z0 - (-12000.0)) / SP).is_integer()

# ---- 讀 DEM 拼接（北緯 21～26、東經 119～122；列 0 = 北緯 26） ----
PX = 1200
mosaic = np.zeros((5 * PX, 3 * PX), np.float32)
for li, lat in enumerate(range(25, 20, -1)):
    for lj, lon in enumerate(range(119, 122)):
        p = os.path.join(DEM_DIR, f'Copernicus_DSM_COG_30_N{lat}_00_E{lon}_00_DEM.tif')
        if not os.path.exists(p): continue
        a = tifffile.imread(p).astype(np.float32)
        if a.shape != (PX, PX): raise SystemExit(f'{p} 尺寸 {a.shape} 非預期')
        mosaic[li * PX:(li + 1) * PX, lj * PX:(lj + 1) * PX] = a

xs = X0 + np.arange(cols) * SP
zs = Z0 + np.arange(rows) * SP
X, Z = np.meshgrid(xs, zs)
lon, lat = to_geo(X, Z)
r = (26.0 - lat) * PX - 0.5
c = (lon - 119.0) * PX - 0.5
r0 = np.clip(np.floor(r).astype(int), 0, mosaic.shape[0] - 2); c0 = np.clip(np.floor(c).astype(int), 0, mosaic.shape[1] - 2)
fr = np.clip(r - r0, 0, 1).astype(np.float32); fc = np.clip(c - c0, 0, 1).astype(np.float32)
e = (mosaic[r0, c0] * (1 - fr) * (1 - fc) + mosaic[r0 + 1, c0] * fr * (1 - fc)
     + mosaic[r0, c0 + 1] * (1 - fr) * fc + mosaic[r0 + 1, c0 + 1] * fr * fc)
# 拼接範圍外（東經 122 以東等）一律為海，避免邊緣像素被夾取延伸
e = np.where((lon >= 119.0) & (lon < 122.0) & (lat >= 21.0) & (lat < 26.0), e, 0.0).astype(np.float32)
del r, c, r0, c0, fr, fc

def blur(a, k):
    p = np.pad(a, k, mode='edge'); s = p.cumsum(0).cumsum(1); s = np.pad(s, ((1, 0), (1, 0)))
    n = 2 * k + 1; return (s[n:, n:] - s[:-n, n:] - s[n:, :-n] + s[:-n, :-n]) / (n * n)

# ---- 與 v02 相同的處理 ----
land = (e > 0.5).astype(np.float32)
land = (blur(land, 1) > 0.5).astype(np.float32)
h = e * V_SCALE
lb = blur(land, 24)
h = np.where(land > 0.5, np.maximum(h, 0.6), -3 - 42 * (1 - lb) ** 1.2).astype(np.float32)

# 城市（名稱, 經度, 緯度, 半徑 km（真實）, 城市所在最高地面 m）。北台灣沿用 v02；中南部為概略值（需驗證）
CITIES = [('台北盆地', 121.530, 25.050, 9.0, 60), ('板橋新莊', 121.450, 25.020, 5.0, 60), ('桃園', 121.310, 24.990, 5.0, 200),
          ('中壢', 121.220, 24.960, 4.0, 230), ('基隆', 121.740, 25.130, 2.5, 60), ('淡水', 121.445, 25.170, 2.0, 60),
          ('宜蘭', 121.750, 24.750, 3.0, 30), ('羅東', 121.770, 24.680, 2.5, 30), ('花蓮', 121.600, 23.980, 3.0, 60),
          ('新竹', 120.968, 24.804, 4.0, 120), ('苗栗', 120.820, 24.560, 2.0, 120), ('台中', 120.670, 24.150, 8.0, 250),
          ('彰化', 120.540, 24.080, 3.0, 80), ('南投', 120.690, 23.910, 2.0, 200), ('斗六', 120.540, 23.710, 2.0, 120),
          ('嘉義', 120.450, 23.480, 3.0, 80), ('新營', 120.320, 23.310, 2.0, 40), ('台南', 120.210, 23.000, 6.0, 40),
          ('高雄', 120.310, 22.630, 8.0, 60), ('屏東', 120.490, 22.670, 3.0, 60), ('台東', 121.140, 22.760, 3.0, 60)]
urban = np.zeros_like(h); low = blur(h, 6)
for name, lo, la, rk, emax in CITIES:
    gx, gz = to_game(lo, la); d = np.hypot(X - gx, Z - gz) / (rk * 1000 * H_SCALE)
    urban = np.maximum(urban, np.clip(1.4 - d, 0, 1) * (low < emax * V_SCALE))
urban *= (land > 0.5)
hs = blur(h, 4); h = np.where(urban > 0, h * (1 - urban) + np.minimum(hs, low + 8) * urban, h).astype(np.float32)
del low, hs

gzz, gxx = np.gradient(h, SP); slope = np.hypot(gxx, gzz)
LC = np.full(h.shape, 4, np.uint8)
LC[(h < 200) & (slope < 0.05)] = 2
LC[(land > 0.5) & (lb < 0.93) & (h < 6)] = 1
LC[urban > 0.35] = 3
LC[h > 2300] = 5
LC[land < 0.5] = 0
del gzz, gxx, slope, urban, lb

# ---- 套回 v02（北台灣），邊界 2 km 平滑過渡 ----
v2 = json.load(open(os.path.join(WORLD_DIR, 'world_layout_v02.json')))
g2 = v2['grid']
h2 = np.fromfile(os.path.join(WORLD_DIR, 'world_height_v02.bin'), '<u2').reshape(g2['rows'], g2['cols']).astype(np.float32) / 10 - 100
c2 = np.fromfile(os.path.join(WORLD_DIR, 'world_landcover_v02.bin'), np.uint8).reshape(g2['rows'], g2['cols'])
oi = int((g2['origin_z'] - Z0) / SP); oj = int((g2['origin_x'] - X0) / SP)
FEATHER = 2000.0
ii, jj = np.mgrid[0:g2['rows'], 0:g2['cols']]
edge = np.minimum.reduce([ii, jj, g2['rows'] - 1 - ii, g2['cols'] - 1 - jj]) * SP
w = np.clip(edge / FEATHER, 0, 1); w = w * w * (3 - 2 * w)
sub = (slice(oi, oi + g2['rows']), slice(oj, oj + g2['cols']))
h[sub] = h2 * w + h[sub] * (1 - w)
LC[sub] = np.where(w > 0.5, c2, LC[sub])
# v02 的機場地表（7）永遠保留
LC[sub] = np.where(c2 == 7, 7, LC[sub])
del h2, c2, ii, jj, edge, w

# ---- 輸出分塊 ----
enc = np.clip(np.round((h + 100.0) * 10.0), 0, 65535).astype('<u2')
tiles = []
for tz in range(TROWS):
    for tx in range(TCOLS):
        hs_ = enc[tz * N:tz * N + N + 1, tx * N:tx * N + N + 1]
        cs_ = LC[tz * N:tz * N + N + 1, tx * N:tx * N + N + 1]
        if not ((cs_ > 0).any() or (h[tz * N:tz * N + N + 1, tx * N:tx * N + N + 1] > -8).any()):
            continue
        with open(os.path.join(TILE_DIR, f't_{tx}_{tz}.bin'), 'wb') as f:
            f.write(np.ascontiguousarray(hs_).tobytes()); f.write(np.ascontiguousarray(cs_).tobytes())
        tiles.append(f'{tx}_{tz}')

# ---- 總覽網格（500 m，地圖與分塊載入前的備援） ----
OV = 10
ov_h = enc[::OV, ::OV]; ov_c = LC[::OV, ::OV]
with open(os.path.join(OUT, 'overview_v03.bin'), 'wb') as f:
    f.write(np.ascontiguousarray(ov_h).tobytes()); f.write(np.ascontiguousarray(ov_c).tobytes())

# ---- 金門區域：平移＋裁切 ----
reg = v2['regions'][0]
assert reg['id'] == 'kinmen'
rg = reg['grid']; rp = reg['projection']
TARGET_X, TARGET_Z = -38000.0, -3000.0
DX = round((TARGET_X - rp['anchor_game_x']) / SP) * SP
DZ = round((TARGET_Z - rp['anchor_game_z']) / SP) * SP
rh = np.fromfile(os.path.join(WORLD_DIR, reg['height_file']), '<u2').reshape(rg['rows'], rg['cols'])
rc = np.fromfile(os.path.join(WORLD_DIR, reg['landcover_file']), np.uint8).reshape(rg['rows'], rg['cols'])
EAST_KEEP = 16000.0
keep_cols = int((rp['anchor_game_x'] + EAST_KEEP - rg['origin_x']) / SP) + 1
keep_cols = min(keep_cols, rg['cols'])
rh = rh[:, :keep_cols]; rc = rc[:, :keep_cols]
rh.astype('<u2').tofile(os.path.join(OUT, 'region_kinmen_height_v02.bin'))
rc.tofile(os.path.join(OUT, 'region_kinmen_landcover_v02.bin'))

def shift_xz(o):
    if isinstance(o, dict):
        if 'x' in o and 'z' in o and isinstance(o['x'], (int, float)):
            o['x'] = round(o['x'] + DX, 1); o['z'] = round(o['z'] + DZ, 1)
        for k, v in o.items():
            if k in ('a', 'b') and isinstance(v, dict): shift_xz(v)
            if k == 'units' and isinstance(v, list):
                for u in v: shift_xz(u)
    return o

layout = json.loads(json.dumps(v2))
reg3 = layout['regions'][0]
reg3.update({'version': 'region_kinmen_v02', 'generated': '2026-12-13',
             'height_file': 'region_kinmen_height_v02.bin', 'landcover_file': 'region_kinmen_landcover_v02.bin'})
reg3['grid'] = {**rg, 'origin_x': rg['origin_x'] + DX, 'origin_z': rg['origin_z'] + DZ, 'cols': keep_cols}
reg3['projection'] = {**rp, 'anchor_game_x': round(rp['anchor_game_x'] + DX, 1), 'anchor_game_z': round(rp['anchor_game_z'] + DZ, 1),
                      'note': '區域內部 1:1，高度不縮。v02 起錨點不再依地理投影，而是放在台灣正西方（遊戲距離主機場約 38 km，使用者 2026-12-13 定案）'}
reg3['bounds_geo'] = [reg['bounds_geo'][0], reg['bounds_geo'][1], round(rp['anchor_lon'] + EAST_KEEP / (111320 * math.cos(math.radians(rp['anchor_lat']))), 3), reg['bounds_geo'][3]]
for key in ('airports', 'landmarks', 'sound_zones', 'papi', 'bridges'):
    for item in layout.get(key, []):
        is_kinmen = item.get('region') == 'kinmen' or item.get('airport') == 'kinmen'
        if is_kinmen: shift_xz(item)

layout['version'] = 'world_v03'
layout['generated'] = '2026-12-13'
del layout['grid'], layout['height_encoding'], layout['landcover_encoding']
layout['terrain'] = {
    'height_decode': 'height_m = uint16 / 10 - 100',
    'landcover_classes': v2['landcover_encoding']['classes'],
    'tiles': {
        'path': 'v03/tiles/', 'name': 't_<ix>_<iz>.bin', 'origin_x': X0, 'origin_z': Z0, 'tile_size_m': TILE,
        'spacing_m': SP, 'samples': N + 1, 'tile_cols': TCOLS, 'tile_rows': TROWS,
        'layout': 'uint16 LE 高度 samples×samples（列 0 = 北，欄 0 = 西）後接 uint8 地表分類 samples×samples；相鄰分塊共用邊界樣本',
        'available': tiles,
        'color': {'reserved': True, 'name': 't_<ix>_<iz>_color.bin', 'format': '預留：RGB565 little-endian samples×samples（Q4 衛星影像或程序化色彩），本版未提供'},
        'missing_tile': '不在 available 的分塊為海，取總覽網格',
    },
    'overview': {'file': 'overview_v03.bin', 'origin_x': X0, 'origin_z': Z0, 'spacing_m': SP * OV,
                 'cols': ov_h.shape[1], 'rows': ov_h.shape[0], 'layout': 'uint16 LE 高度 rows×cols 後接 uint8 地表分類 rows×cols'},
}
layout['source']['dem'] = 'Copernicus DEM GLO-90（ESA，Copernicus 計畫）：北緯 21～25、東經 119～121 共 12 個圖塊'
layout['source']['accessed'] = '2026-12-13'
layout['stats'] = {'height_min': float(h.min()), 'height_max': float(h.max()), 'tiles': len(tiles),
                   'land_ratio': float((LC > 0).mean()), 'urban_cells': int((LC == 3).sum())}
json.dump(layout, open(os.path.join(OUT, 'world_layout_v03.json'), 'w'), ensure_ascii=False, indent=1)

# ---- 預覽圖（PNG，總覽＋金門位置） ----
try:
    from PIL import Image
    pal = {0: (51, 107, 158), 1: (217, 204, 158), 2: (140, 179, 89), 3: (158, 153, 148), 4: (56, 107, 56), 5: (140, 133, 115), 7: (38, 38, 38)}
    rgb = np.zeros(ov_c.shape + (3,), np.uint8)
    for k, v in pal.items(): rgb[ov_c == k] = v
    Image.fromarray(rgb).resize((ov_c.shape[1] * 3, ov_c.shape[0] * 3), Image.NEAREST).save(os.path.join(OUT, 'world_preview_v03.png'))
except ImportError:
    pass
print('DONE tiles', len(tiles), 'grid', cols, rows, 'kinmen shift', DX, DZ, 'keep_cols', keep_cols, json.dumps(layout['stats']))
