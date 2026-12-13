# 金門區域地形 v01：由 Copernicus DEM GLO-30 產生金門（大金門、烈嶼）與周邊海域的遊戲高度圖、地表分類圖，
# 並把區域、尚義機場、地標、城鎮、PAPI 寫入 world_layout_v02.json（只增不改既有北台灣資料）。
#
# 用法：python3 build_region_kinmen_v01.py <glo30_N24_E118.tif> <world_layout_v02.json> <out_dir>
#   需要：pip install numpy tifffile imagecodecs（不需 Blender）
#   DEM：https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N24_00_E118_00_DEM/Copernicus_DSM_COG_10_N24_00_E118_00_DEM.tif
#
# 比例（2026-12-12 決定，見 docs/kinmen.md）：
#   - 區域「位置」沿用北台灣投影（主機場為參考點、水平 0.5 倍），所以台灣—金門的飛行距離與北台灣一致縮製。
#   - 區域「內部」為 1:1（水平、垂直都不縮），讓 3,000 m 跑道、海岸線、金門大橋與真實比例一致。
#     北台灣是 0.5 倍縮製 + 1:1 跑道；金門是獨立島嶼、四周為海，不會與北台灣網格接縫。
# 資料來源與可信度：
#   - 地形／海岸線：Copernicus DEM GLO-30（DSM，含樹冠與建物高度，已平滑）。
#   - 跑道：OurAirports runways.csv（RCBS 06/24 兩端跑道頭座標、3,000 m × 45 m），標高取兩端跑道頭平均（需驗證）。
#   - 城鎮、地標、金門大橋端點：公開地理資料與維基百科座標推估（需驗證）。
import json, math, os, sys
import numpy as np
import tifffile

DEM_PATH, LAYOUT_PATH, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)

# ---- 北台灣投影（必須與 build_world_v02.py 相同） ----
H_SCALE = 0.5
REF_LON, REF_LAT = 121.2328, 25.0777
REF_X, REF_Z = 0.0, 1380.0
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE
MZ = 110.574 * 1000 * H_SCALE

# ---- 區域錨點：金門機場 ARP（24°25′40″N 118°21′33″E，Wikipedia／AIP，需驗證） ----
ARP_LON, ARP_LAT = 118 + 21 / 60 + 33 / 3600, 24 + 25 / 60 + 40 / 3600
AX = REF_X + (ARP_LON - REF_LON) * MX
AZ = REF_Z + (REF_LAT - ARP_LAT) * MZ
# 區域內 1:1 的局部等距圓柱
RX = 111.320 * math.cos(math.radians(ARP_LAT)) * 1000
RZ = 110.574 * 1000
def to_game(lon, lat): return (AX + (lon - ARP_LON) * RX, AZ + (ARP_LAT - lat) * RZ)
def to_geo(x, z): return (ARP_LON + (x - AX) / RX, ARP_LAT - (z - AZ) / RZ)

# 區域範圍（經緯度）：大金門、烈嶼與周邊海域，含對岸海岸作為遠景
LON0, LON1, LAT0, LAT1 = 118.08, 118.62, 24.33, 24.62
SP = 50.0
gx0, gz0 = to_game(LON0, LAT1)                  # 西北角
gx1, gz1 = to_game(LON1, LAT0)                  # 東南角
X0 = math.floor(gx0 / SP) * SP; Z0 = math.floor(gz0 / SP) * SP
cols = int((gx1 - X0) / SP) + 1; rows = int((gz1 - Z0) / SP) + 1

# ---- 讀 DEM（GLO-30：3600×3600，列 0 = 北緯 25.0，欄 0 = 東經 118.0，像素中心偏半格） ----
dem = tifffile.imread(DEM_PATH).astype(np.float64)
xs = X0 + np.arange(cols) * SP; zs = Z0 + np.arange(rows) * SP
X, Z = np.meshgrid(xs, zs)
lon, lat = to_geo(X, Z)
r = (25.0 - lat) * 3600 - 0.5; c = (lon - 118.0) * 3600 - 0.5
r0 = np.clip(np.floor(r).astype(int), 0, dem.shape[0] - 2); c0 = np.clip(np.floor(c).astype(int), 0, dem.shape[1] - 2)
fr = np.clip(r - r0, 0, 1); fc = np.clip(c - c0, 0, 1)
e = (dem[r0, c0] * (1 - fr) * (1 - fc) + dem[r0 + 1, c0] * fr * (1 - fc) + dem[r0, c0 + 1] * (1 - fr) * fc + dem[r0 + 1, c0 + 1] * fr * fc)

def blur(a, k):
    p = np.pad(a, k, mode='edge'); s = p.cumsum(0).cumsum(1); s = np.pad(s, ((1, 0), (1, 0)))
    n = 2 * k + 1; return (s[n:, n:] - s[:-n, n:] - s[n:, :-n] + s[:-n, :-n]) / (n * n)

land = (e > 0.5).astype(np.float64)
land = (blur(land, 1) > 0.5).astype(np.float64)

# ---- 連通區塊：區分金門縣（大金門、烈嶼與離島）與對岸 ----
def components(mask):
    lab = np.zeros(mask.shape, np.int32); n = 0
    H, W = mask.shape
    for i0 in range(H):
        for j0 in np.nonzero(mask[i0] & (lab[i0] == 0))[0]:
            if lab[i0, j0]: continue
            n += 1; stack = [(i0, j0)]; lab[i0, j0] = n
            while stack:
                i, j = stack.pop()
                for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    a, b = i + di, j + dj
                    if 0 <= a < H and 0 <= b < W and mask[a, b] and not lab[a, b]:
                        lab[a, b] = n; stack.append((a, b))
    return lab, n
lab, ncomp = components(land > 0.5)
kinmen = np.zeros(land.shape, bool)
border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
for k in range(1, ncomp + 1):
    if k in border: continue
    m = lab == k
    clon, clat = lon[m].mean(), lat[m].mean()
    # 大嶝等北側島嶼屬對岸（質心北緯 24.525 以北）；鼓浪嶼等西側島嶼屬對岸（東經 118.20 以西）
    if clat < 24.525 and clon > 118.20: kinmen |= m
mainland = (land > 0.5) & ~kinmen

h = e.copy()
# 對岸：區域邊緣 2.5 km 內逐漸降到海床，避免陸地在網格邊界被直線切斷
ex = np.minimum(np.arange(cols), cols - 1 - np.arange(cols))[None, :] * SP
ez = np.minimum(np.arange(rows), rows - 1 - np.arange(rows))[:, None] * SP
edge = np.clip(np.minimum(ex, ez) / 2500.0, 0, 1)
edge = edge * edge * (3 - 2 * edge)
dmin = np.minimum(ex, ez); s_al = np.where(ex < ez, Z, X)
thr = 1100 + 500 * np.sin(s_al / 1900.0) + 280 * np.sin(s_al / 730.0 + 1.3)   # 以正弦擾動切線，讓遠景海岸不呈直線
fade_cut = (dmin < thr) & mainland
land = np.where(fade_cut, 0.0, land); mainland &= ~fade_cut
lb = blur(land, 20)
h = np.where(land > 0.5, np.maximum(h, 0.6), -2 - 28 * (1 - lb) ** 1.3)   # 金門周邊海域較淺（最深約 -30 m）
h = np.where(land > 0.5, h, np.minimum(h, -1.5))
# 平滑 DSM 中的樹冠與建物（金門造林與聚落在 GLO-30 DSM 中呈顆粒狀）
hs = blur(h, 1)
h = np.where(land > 0.5, np.maximum(hs, 0.6), h)

# ---- 尚義機場：OurAirports RCBS 06/24（需驗證） ----
THR06 = (118.346001, 24.421801)          # 06 跑道頭（西南端），標高 77 ft
THR24 = (118.372002, 24.433901)          # 24 跑道頭（東北端），標高 50 ft
t6 = to_game(*THR06); t24 = to_game(*THR24)
rcx, rcz = (t6[0] + t24[0]) / 2, (t6[1] + t24[1]) / 2
hdg = (math.degrees(math.atan2(t24[0] - t6[0], -(t24[1] - t6[1]))) + 360) % 360
thr_dist = math.hypot(t24[0] - t6[0], t24[1] - t6[1])
ELEV = round((77 + 50) / 2 * 0.3048, 1)  # 兩端跑道頭平均 ≈ 19.4 m（AIP 機場標高 28 m／93 ft 為最高點，需驗證）
RWY_LEN, RWY_W = 3000, 45
apt = {'id': 'kinmen', 'x': round(rcx, 1), 'z': round(rcz, 1), 'heading_deg': round(hdg, 1), 'length_m': RWY_LEN,
       'width_m': RWY_W, 'elevation_m': ELEV, 'region': 'kinmen', 'taxiway_side': -1, 'taxiway_offset_m': 182.5,
       'designators': ['06', '24'], 'icao': 'RCBS', 'iata': 'KNH'}
t = math.radians(apt['heading_deg']); fx, fz = math.sin(t), -math.cos(t)
dx = X - rcx; dz = Z - rcz
along = dx * fx + dz * fz; across = -dx * fz + dz * fx       # across > 0 = 航向右側（東南，海側）
ra = np.abs(along) - (RWY_LEN / 2 + 350)
rc = np.maximum(-560 - across, across - 130)                # 北側（左側）含平行滑行道、停機坪、航廈
dist = np.maximum(np.maximum(ra, rc), 0)
blend = np.where(across > 0, 220.0, 500.0)                  # 海側過渡較短，避免填出過多海埔地
f = np.clip(1 - dist / blend, 0, 1); f = f * f * (3 - 2 * f)
h = h * (1 - f) + ELEV * f
apt_mask = np.maximum(ra, rc) < 0
land = np.maximum(land, (f > 0.5).astype(np.float64)); kinmen |= f > 0.5

# ---- 地表分類 ----
gzz, gxx = np.gradient(h, SP); slope = np.hypot(gxx, gzz)
rng = np.random.default_rng(20261212)
noise = blur(rng.random(h.shape), 4); noise = (noise - noise.min()) / (noise.max() - noise.min())
TOWNS = [  # (名稱, 經度, 緯度, 半徑 m（1:1），是否顯示在地圖)
    ('金城', 118.3180, 24.4330, 1100, True), ('山外', 118.4180, 24.4440, 750, True),
    ('金沙', 118.4120, 24.4920, 600, True), ('金寧', 118.3340, 24.4560, 550, True),
    ('烈嶼', 118.2430, 24.4320, 500, True)]
urban = np.zeros(h.shape)
for name, lo, la, rad, _ in TOWNS:
    gx, gz = to_game(lo, la); d = np.hypot(X - gx, Z - gz) / rad
    urban = np.maximum(urban, np.clip(1.15 - d + (noise - 0.5) * 1.2, 0, 1))   # 不規則聚落邊緣
urban *= kinmen & (h < 60)
LC = np.full(h.shape, 4, np.uint8)                                          # 4 森林（金門造林）
LC[kinmen & (slope < 0.05) & (h < 45) & (noise < 0.62)] = 2                 # 2 農田（高粱、旱作）
LC[(land > 0.5) & (lb < 0.9) & (h < 5)] = 1                                 # 1 海岸沙灘
LC[urban > 0.35] = 3                                                        # 3 城鎮
LC[mainland & (h < 45) & (slope < 0.08) & (noise > 0.3)] = 3                # 對岸低地多為城市
LC[mainland & (h < 45) & (slope < 0.08) & (noise <= 0.3)] = 2
LC[apt_mask] = 7                                                            # 7 機場
LC[land < 0.5] = 0

# ---- 輸出二進位檔（編碼與北台灣網格相同） ----
enc = np.clip(np.round((h + 100.0) * 10.0), 0, 65535).astype('<u2')
enc.tofile(os.path.join(OUT, 'region_kinmen_height_v01.bin'))
LC.tofile(os.path.join(OUT, 'region_kinmen_landcover_v01.bin'))

def gh(x, z):
    j = int(round((x - X0) / SP)); i = int(round((z - Z0) / SP))
    return float(h[min(max(i, 0), rows - 1), min(max(j, 0), cols - 1)])

# ---- 地標（需驗證） ----
LANDMARKS = [('taiwu_mountain', '太武山', 118.4176, 24.4651), ('kinmen_bridge', '金門大橋', 118.28306, 24.45083),
             ('liaoluo_bay', '料羅灣', 118.4300, 24.4100), ('lieyu_island', '烈嶼（小金門）', 118.2546, 24.4390)]
lm = []
for code, name, lo, la in LANDMARKS:
    x, z = to_game(lo, la)
    lm.append({'id': code, 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'ground_m': round(gh(x, z), 1), 'lon': lo, 'lat': la, 'region': 'kinmen'})

# ---- 金門大橋：以維基百科中心座標為準，沿通過中心、連接兩岸最近海岸的直線找端點（需驗證） ----
bx, bz = to_game(118.28306, 24.45083)
best = None
for ang in np.arange(0, 180, 1.0):
    ux, uz = math.sin(math.radians(ang)), -math.cos(math.radians(ang))
    ends = []
    for sgn in (1, -1):
        for s in np.arange(0, 6000, 25.0):
            x, z = bx + ux * s * sgn, bz + uz * s * sgn
            j = int(round((x - X0) / SP)); i = int(round((z - Z0) / SP))
            if 0 <= i < rows and 0 <= j < cols and land[i, j] > 0.5 and h[i, j] > 2:
                ends.append((x, z, s)); break
    if len(ends) == 2:
        L = ends[0][2] + ends[1][2]
        if best is None or L < best[0]: best = (L, ang, ends)
L_sea, b_ang, ends = best
bridge = {'id': 'kinmen_bridge', 'name': '金門大橋', 'region': 'kinmen',
          'a': {'x': round(ends[0][0], 1), 'z': round(ends[0][1], 1), 'ground_m': round(gh(ends[0][0], ends[0][1]), 1)},
          'b': {'x': round(ends[1][0], 1), 'z': round(ends[1][1], 1), 'ground_m': round(gh(ends[1][0], ends[1][1]), 1)},
          'sea_span_m': round(L_sea, 0), 'deck_width_m': 15.0, 'towers': 5, 'tower_spacing_m': 200.0,
          'note': '中心座標 24.45083N 118.28306E、全長約 5.4 km、橋面寬 15 m、5 座橋塔（Wikipedia）；端點為海岸線推算，主跨 200 m 與 280 m 資料不一致，暫採 200 m（需驗證）'}

# ---- PAPI（ICAO 一般配置暫定值，與 add_papi_v02.py 相同規則；需驗證） ----
papi = []
for rwy, hd in (('06', apt['heading_deg']), ('24', (apt['heading_deg'] + 180) % 360)):
    tt = math.radians(hd); fx2, fz2 = math.sin(tt), -math.cos(tt); lx, lz = fz2, -fx2
    thx, thz = apt['x'] - fx2 * RWY_LEN / 2, apt['z'] - fz2 * RWY_LEN / 2
    px, pz = thx + fx2 * 300, thz + fz2 * 300
    units = [{'id': i + 1, 'x': round(px + lx * (RWY_W / 2 + 15 + (3 - i) * 9), 2), 'z': round(pz + lz * (RWY_W / 2 + 15 + (3 - i) * 9), 2)} for i in range(4)]
    papi.append({'airport': 'kinmen', 'runway': rwy, 'x': round((units[1]['x'] + units[2]['x']) / 2, 2), 'z': round((units[1]['z'] + units[2]['z']) / 2, 2),
                 'y': round(ELEV + 0.5, 2), 'approach_heading_deg': round(hd, 1), 'glide_deg': 3.0, 'units': units})

# ---- 寫回 world_layout（重複執行時先移除舊的金門資料） ----
L = json.load(open(LAYOUT_PATH, encoding='utf-8'))
L['airports'] = [a for a in L['airports'] if a.get('id') != 'kinmen'] + [apt]
L['landmarks'] = [l for l in L['landmarks'] if l.get('region') != 'kinmen'] + lm
L['sound_zones'] = [s for s in L['sound_zones'] if s.get('region') != 'kinmen']
L['sound_zones'].append({'id': 'airport_kinmen', 'type': 'airport', 'x': apt['x'], 'z': apt['z'], 'radius_m': 1800, 'region': 'kinmen'})
for i, (name, lo, la, rad, _) in enumerate(TOWNS):
    x, z = to_game(lo, la)
    L['sound_zones'].append({'id': f'city_kinmen_{i}', 'type': 'city', 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'radius_m': rad, 'region': 'kinmen'})
L['papi'] = [p for p in L.get('papi', []) if p['airport'] != 'kinmen'] + papi
L['bridges'] = [b for b in L.get('bridges', []) if b.get('id') != 'kinmen_bridge'] + [bridge]
region = {'id': 'kinmen', 'name': '金門', 'version': 'region_kinmen_v01', 'generated': '2026-12-12',
          'grid': {'origin_x': X0, 'origin_z': Z0, 'spacing_m': SP, 'cols': cols, 'rows': rows},
          'height_file': 'region_kinmen_height_v01.bin', 'landcover_file': 'region_kinmen_landcover_v01.bin',
          'projection': {'anchor_lon': ARP_LON, 'anchor_lat': ARP_LAT, 'anchor_game_x': round(AX, 1), 'anchor_game_z': round(AZ, 1),
                         'horizontal_scale': 1.0, 'vertical_scale': 1.0,
                         'note': '錨點（金門機場 ARP）位置依北台灣投影（水平 0.5 倍）；區域內部 1:1，高度不縮'},
          'bounds_geo': [LON0, LAT0, LON1, LAT1],
          'source': {'dem': 'Copernicus DEM GLO-30（ESA，Copernicus 計畫）', 'access': 'https://registry.opendata.aws/copernicus-dem/', 'accessed': '2026-12-12',
                     'attribution': 'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
                     'runway': 'OurAirports runways.csv（Public Domain），2026-12-12 下載'}}
L['regions'] = [g for g in L.get('regions', []) if g.get('id') != 'kinmen'] + [region]
json.dump(L, open(LAYOUT_PATH, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# ---- 預覽圖 ----
try:
    from PIL import Image
    pal = {0: (51, 107, 158), 1: (217, 204, 158), 2: (140, 178, 89), 3: (158, 153, 148), 4: (56, 107, 56), 7: (40, 40, 40)}
    rgb = np.zeros(h.shape + (3,), np.float64)
    for k, v in pal.items(): rgb[LC == k] = v
    nx = -gxx * 3; nz = -gzz * 3; n = np.sqrt(nx * nx + 1 + nz * nz)
    shade = np.clip((nx * -0.5 + 0.7 + nz * -0.5) / n / 0.86, 0, 1) * 0.7 + 0.4
    Image.fromarray(np.clip(rgb * shade[..., None], 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'region_kinmen_preview_v01.png'))
except ImportError:
    pass
print('REGION', json.dumps({'cols': cols, 'rows': rows, 'origin': [X0, Z0], 'anchor': [round(AX, 1), round(AZ, 1)],
                            'runway': apt, 'thr_dist_m': round(thr_dist, 1), 'bridge_sea_m': L_sea, 'bridge_ang': b_ang,
                            'h_min': float(h.min()), 'h_max': float(h.max())}, ensure_ascii=False))
