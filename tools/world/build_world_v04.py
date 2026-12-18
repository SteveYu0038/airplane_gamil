# 世界資料 v04（世界地圖計畫 W2）：在 v03 上加入中南部城市、地標、高雄小港機場與澎湖區域
#
# 用法：python3 build_world_v04.py <glo30_N23_E119.tif> <runways.csv> <world_dir>
#   需要：pip install numpy tifffile imagecodecs（不需 Blender）
#   <glo30_N23_E119.tif>：Copernicus DEM GLO-30
#     https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N23_00_E119_00_DEM/Copernicus_DSM_COG_10_N23_00_E119_00_DEM.tif
#   <runways.csv>：OurAirports runways.csv（https://github.com/davidmegginson/ourairports-data ，Public Domain）
#   <world_dir>：public/world（讀 world_layout_v03.json 與 v03 分塊；輸出 world_layout_v04.json、region_penghu_*_v01.bin）
#   [preview_dir]：選填，輸出澎湖預覽圖 region_penghu_preview_v01.png（不放進 public/world）
#
# 規則：
#   1. v03 的分塊、總覽網格與金門區域完全不動（資料升版不原地修改）；v04 只新增配置與澎湖區域檔。
#   2. 高雄小港在台灣本島分塊範圍內（投影 0.5 倍、跑道 1:1），地形壓平改由遊戲端依機場 site 欄位執行，
#      不重寫分塊；標高取跑道範圍內分塊高度的中位數，使壓平前後落差最小。
#   3. 澎湖比照金門：錨點（馬公機場 ARP）位置依台灣投影，區域內部 1:1（水平、垂直都不縮），
#      範圍只含澎湖本島、白沙、西嶼與周邊海域（七美、望安等南方島嶼不含）。
#   4. 城市、地標、鄉鎮座標為公開地理資料概略值（需驗證）；中南部城市與 v03 地表分類「城市」格的中心一致。
import csv, json, math, os, sys
import numpy as np
import tifffile

DEM_PATH, RUNWAYS_CSV, WORLD = sys.argv[1], sys.argv[2], sys.argv[3]

# ---- 台灣投影（必須與 build_world_v03.py 相同） ----
H_SCALE, V_SCALE = 0.5, 0.8
REF_LON, REF_LAT = 121.2328, 25.0777
REF_X, REF_Z = 0.0, 1380.0
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE
MZ = 110.574 * 1000 * H_SCALE
def tw_game(lon, lat): return (REF_X + (lon - REF_LON) * MX, REF_Z + (REF_LAT - lat) * MZ)

L = json.load(open(os.path.join(WORLD, 'world_layout_v03.json'), encoding='utf-8'))
T = L['terrain']['tiles']
TILES = os.path.join(WORLD, T['path'])
N = T['samples']

def tile_height(x, z):
    """v03 分塊高度（雙線性）；缺塊視為海 −45 m"""
    ix = int((x - T['origin_x']) // T['tile_size_m']); iz = int((z - T['origin_z']) // T['tile_size_m'])
    p = os.path.join(TILES, f't_{ix}_{iz}.bin')
    if not os.path.exists(p): return -45.0
    a = np.fromfile(p, '<u2', count=N * N).reshape(N, N).astype(np.float64) / 10 - 100
    fx = (x - T['origin_x'] - ix * T['tile_size_m']) / T['spacing_m']; fz = (z - T['origin_z'] - iz * T['tile_size_m']) / T['spacing_m']
    j = min(int(fx), N - 2); i = min(int(fz), N - 2); u = fx - j; v = fz - i
    return float(a[i, j] * (1 - u) * (1 - v) + a[i, j + 1] * u * (1 - v) + a[i + 1, j] * (1 - u) * v + a[i + 1, j + 1] * u * v)

def runway(icao):
    for r in csv.DictReader(open(RUNWAYS_CSV, encoding='utf-8')):
        if r['airport_ident'] == icao and r['closed'] == '0':
            return r
    raise SystemExit(f'找不到 {icao} 跑道')

def runway_entry(icao, to_game, ident, length_m, width_m, elev_m, extra):
    r = runway(icao)
    le = to_game(float(r['le_longitude_deg']), float(r['le_latitude_deg']))
    he = to_game(float(r['he_longitude_deg']), float(r['he_latitude_deg']))
    cx, cz = (le[0] + he[0]) / 2, (le[1] + he[1]) / 2
    hdg = (math.degrees(math.atan2(he[0] - le[0], -(he[1] - le[1]))) + 360) % 360
    return {'id': ident, 'x': round(cx, 1), 'z': round(cz, 1), 'heading_deg': round(hdg, 1), 'length_m': length_m,
            'width_m': width_m, 'elevation_m': elev_m, 'designators': [r['le_ident'], r['he_ident']], **extra}, r

def papi_for(apt):
    """ICAO 一般配置暫定值（與 add_papi_v02.py、build_region_kinmen_v01.py 相同規則；需驗證）：
    跑道頭內 300 m、跑道左側、4 燈間距 9 m、3°"""
    out = []
    for k, rwy in enumerate(apt['designators']):
        hd = apt['heading_deg'] if k == 0 else (apt['heading_deg'] + 180) % 360
        t = math.radians(hd); fx, fz = math.sin(t), -math.cos(t); lx, lz = fz, -fx
        thx, thz = apt['x'] - fx * apt['length_m'] / 2, apt['z'] - fz * apt['length_m'] / 2
        px, pz = thx + fx * 300, thz + fz * 300
        W = apt['width_m']
        units = [{'id': i + 1, 'x': round(px + lx * (W / 2 + 15 + (3 - i) * 9), 2), 'z': round(pz + lz * (W / 2 + 15 + (3 - i) * 9), 2)} for i in range(4)]
        out.append({'airport': apt['id'], 'runway': rwy, 'x': round((units[1]['x'] + units[2]['x']) / 2, 2),
                    'z': round((units[1]['z'] + units[2]['z']) / 2, 2), 'y': round(apt['elevation_m'] + 0.5, 2),
                    'approach_heading_deg': round(hd, 1), 'glide_deg': 3.0, 'units': units})
    return out

# =============================================================================
# 1. 高雄小港（RCKH 09/27，3,150 m × 60 m；OurAirports，需驗證）
# =============================================================================
kh, kh_raw = runway_entry('RCKH', tw_game, 'kaohsiung', 3150, 60, 0.0,
                          {'taxiway_side': -1, 'icao': 'RCKH', 'iata': 'KHH',
                           # 遊戲端壓平與場站範圍（跑道座標：cross＝航向右側、along＝沿航向）；航廈在跑道北側（推估，需驗證）
                           'site': {'cross': [-640, 110], 'along': [-1900, 1900], 'flatten': True}})
t = math.radians(kh['heading_deg']); fx, fz = math.sin(t), -math.cos(t)
samples = [tile_height(kh['x'] + fx * s, kh['z'] + fz * s) for s in np.linspace(-1500, 1500, 31)]
kh['elevation_m'] = round(max(2.0, float(np.median(samples))), 1)

# =============================================================================
# 2. 澎湖區域（1:1，GLO-30）
# =============================================================================
QC = runway('RCQC')
# 錨點：馬公機場 ARP（OurAirports airports.csv 23.568701N 119.627998E，需驗證）
ARP_LON, ARP_LAT = 119.627998, 23.568701
AX, AZ = tw_game(ARP_LON, ARP_LAT)
RX = 111.320 * math.cos(math.radians(ARP_LAT)) * 1000
RZ = 110.574 * 1000
def ph_game(lon, lat): return (AX + (lon - ARP_LON) * RX, AZ + (ARP_LAT - lat) * RZ)
def ph_geo(x, z): return (ARP_LON + (x - AX) / RX, ARP_LAT - (z - AZ) / RZ)
LON0, LON1, LAT0, LAT1 = 119.42, 119.74, 23.47, 23.75
SP = 50.0
gx0, gz0 = ph_game(LON0, LAT1); gx1, gz1 = ph_game(LON1, LAT0)
X0 = math.floor(gx0 / SP) * SP; Z0 = math.floor(gz0 / SP) * SP
cols = int((gx1 - X0) / SP) + 1; rows = int((gz1 - Z0) / SP) + 1

dem = tifffile.imread(DEM_PATH).astype(np.float64)
xs = X0 + np.arange(cols) * SP; zs = Z0 + np.arange(rows) * SP
X, Z = np.meshgrid(xs, zs)
lon, lat = ph_geo(X, Z)
r = (24.0 - lat) * 3600 - 0.5; c = (lon - 119.0) * 3600 - 0.5
r0 = np.clip(np.floor(r).astype(int), 0, dem.shape[0] - 2); c0 = np.clip(np.floor(c).astype(int), 0, dem.shape[1] - 2)
fr = np.clip(r - r0, 0, 1); fc = np.clip(c - c0, 0, 1)
e = (dem[r0, c0] * (1 - fr) * (1 - fc) + dem[r0 + 1, c0] * fr * (1 - fc) + dem[r0, c0 + 1] * (1 - fr) * fc + dem[r0 + 1, c0 + 1] * fr * fc)

def blur(a, k):
    p = np.pad(a, k, mode='edge'); s = p.cumsum(0).cumsum(1); s = np.pad(s, ((1, 0), (1, 0)))
    n = 2 * k + 1; return (s[n:, n:] - s[:-n, n:] - s[n:, :-n] + s[:-n, :-n]) / (n * n)

land = (e > 0.5).astype(np.float64)
land = (blur(land, 1) > 0.5).astype(np.float64)
# 區域外框 1.5 km 內的陸地（南方望安等島嶼的北緣）去除，避免在網格邊界被直線切斷
ex = np.minimum(np.arange(cols), cols - 1 - np.arange(cols))[None, :] * SP
ez = np.minimum(np.arange(rows), rows - 1 - np.arange(rows))[:, None] * SP
land = np.where(np.minimum(ex, ez) < 1500, 0.0, land)
lb = blur(land, 20)
h = np.where(land > 0.5, np.maximum(e, 0.6), -2 - 38 * (1 - lb) ** 1.3)   # 澎湖周邊海域較淺（最深約 −40 m）
h = np.where(land > 0.5, h, np.minimum(h, -1.5))
hs = blur(h, 1); h = np.where(land > 0.5, np.maximum(hs, 0.6), h)

ELEV = round((float(QC['le_elevation_ft']) + float(QC['he_elevation_ft'])) / 2 * 0.3048, 1)   # 兩端跑道頭平均（需驗證）
ph, _ = runway_entry('RCQC', ph_game, 'penghu', 3000, 45, ELEV,
                     {'region': 'penghu', 'taxiway_side': -1, 'taxiway_offset_m': 182.5, 'icao': 'RCQC', 'iata': 'MZG'})
t = math.radians(ph['heading_deg']); fx, fz = math.sin(t), -math.cos(t)
dx = X - ph['x']; dz = Z - ph['z']
along = dx * fx + dz * fz; across = -dx * fz + dz * fx                   # across > 0＝航向右側（東）
ra = np.abs(along) - (ph['length_m'] / 2 + 350)
rc = np.maximum(-560 - across, across - 130)                            # 西側（左側）含平行滑行道、停機坪、航廈（推估）
dist = np.maximum(np.maximum(ra, rc), 0)
f = np.clip(1 - dist / 400.0, 0, 1); f = f * f * (3 - 2 * f)
h = h * (1 - f) + ELEV * f
apt_mask = np.maximum(ra, rc) < 0
land = np.maximum(land, (f > 0.5).astype(np.float64))

gzz, gxx = np.gradient(h, SP); slope = np.hypot(gxx, gzz)
rng = np.random.default_rng(20261218)
noise = blur(rng.random(h.shape), 4); noise = (noise - noise.min()) / (noise.max() - noise.min())
TOWNS = [  # (名稱, 經度, 緯度, 半徑 m（1:1））：公開地理資料概略值，需驗證
    ('馬公', 119.5660, 23.5660, 1400), ('湖西', 119.6600, 23.5830, 500), ('白沙', 119.5960, 23.6650, 450), ('西嶼', 119.5080, 23.6000, 400)]
urban = np.zeros(h.shape)
for name, lo, la, rad in TOWNS:
    gx, gz = ph_game(lo, la); d = np.hypot(X - gx, Z - gz) / rad
    urban = np.maximum(urban, np.clip(1.15 - d + (noise - 0.5) * 1.2, 0, 1))
urban *= (land > 0.5) & (h < 40)
LC = np.full(h.shape, 2, np.uint8)                                      # 2 農田（澎湖以旱作、菜宅、草地為主，一般印象）
LC[(land > 0.5) & (noise > 0.7) & (h > 8)] = 4                          # 4 防風林、灌叢
LC[(land > 0.5) & (lb < 0.9) & (h < 4)] = 1                             # 1 海岸
LC[urban > 0.35] = 3
LC[apt_mask] = 7
LC[land < 0.5] = 0
enc = np.clip(np.round((h + 100.0) * 10.0), 0, 65535).astype('<u2')
enc.tofile(os.path.join(WORLD, 'region_penghu_height_v01.bin'))
LC.tofile(os.path.join(WORLD, 'region_penghu_landcover_v01.bin'))

def ph_h(x, z):
    j = int(round((x - X0) / SP)); i = int(round((z - Z0) / SP))
    return float(h[min(max(i, 0), rows - 1), min(max(j, 0), cols - 1)])

def ph_land(x, z):
    j = int(round((x - X0) / SP)); i = int(round((z - Z0) / SP))
    return 0 <= i < rows and 0 <= j < cols and land[i, j] > 0.5 and h[i, j] > 1.5

# 澎湖跨海大橋（白沙—西嶼，跨吼門水道）：以概略中心找連接兩岸最近海岸的直線（中心座標與全長需驗證）
bx, bz = ph_game(119.5460, 23.6470)
best = None
for ang in np.arange(0, 180, 1.0):
    ux, uz = math.sin(math.radians(ang)), -math.cos(math.radians(ang))
    ends = []
    for sgn in (1, -1):
        for s in np.arange(0, 4000, 25.0):
            x, z = bx + ux * s * sgn, bz + uz * s * sgn
            if ph_land(x, z): ends.append((x, z, s)); break
    if len(ends) == 2:
        Lb = ends[0][2] + ends[1][2]
        if best is None or Lb < best[0]: best = (Lb, ang, ends)
bridges_new = []
if best and 600 <= best[0] <= 3200:
    Lb, b_ang, ends = best
    bridges_new.append({'id': 'penghu_bridge', 'name': '澎湖跨海大橋', 'region': 'penghu', 'style': 'girder',
                        'a': {'x': round(ends[0][0], 1), 'z': round(ends[0][1], 1), 'ground_m': round(ph_h(ends[0][0], ends[0][1]), 1)},
                        'b': {'x': round(ends[1][0], 1), 'z': round(ends[1][1], 1), 'ground_m': round(ph_h(ends[1][0], ends[1][1]), 1)},
                        'sea_span_m': round(Lb, 0), 'deck_width_m': 13.0, 'towers': 0, 'tower_spacing_m': 0,
                        'note': '白沙島—西嶼，跨吼門水道；全長約 2.5 km（一般資料），端點為海岸線推算，橋型以連續梁簡化（需驗證）'})

# =============================================================================
# 3. 中南部城市（與 build_world_v03.py 的 CITIES 相同；半徑＝真實半徑 × 0.5）
# =============================================================================
CITIES_S = [('新竹', 120.968, 24.804, 4.0), ('苗栗', 120.820, 24.560, 2.0), ('台中', 120.670, 24.150, 8.0),
            ('彰化', 120.540, 24.080, 3.0), ('南投', 120.690, 23.910, 2.0), ('斗六', 120.540, 23.710, 2.0),
            ('嘉義', 120.450, 23.480, 3.0), ('新營', 120.320, 23.310, 2.0), ('台南', 120.210, 23.000, 6.0),
            ('高雄', 120.310, 22.630, 8.0), ('屏東', 120.490, 22.670, 3.0), ('台東', 121.140, 22.760, 3.0)]
zones = [z for z in L['sound_zones'] if not (z['id'].startswith('city_s_') or z['id'].startswith('city_penghu_')
                                             or z['id'] in ('airport_kaohsiung', 'airport_penghu'))]
zones.append({'id': 'airport_kaohsiung', 'type': 'airport', 'x': kh['x'], 'z': kh['z'], 'radius_m': 1800})
for i, (name, lo, la, rk) in enumerate(CITIES_S):
    x, z = tw_game(lo, la)
    zones.append({'id': f'city_s_{i}', 'type': 'city', 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'radius_m': rk * 1000 * H_SCALE})
zones.append({'id': 'airport_penghu', 'type': 'airport', 'x': ph['x'], 'z': ph['z'], 'radius_m': 1800, 'region': 'penghu'})
for i, (name, lo, la, rad) in enumerate(TOWNS):
    x, z = ph_game(lo, la)
    zones.append({'id': f'city_penghu_{i}', 'type': 'city', 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'radius_m': rad, 'region': 'penghu'})

# =============================================================================
# 4. 地標（座標為公開資料概略值，需驗證）
# =============================================================================
LM_TW = [('yushan', '玉山', 120.9572, 23.4700), ('sun_moon_lake', '日月潭', 120.9130, 23.8570),
         ('kaohsiung_85', '高雄 85 大樓', 120.3005, 22.6119), ('kaohsiung_port', '高雄港', 120.2800, 22.6000),
         ('eluanbi_lighthouse', '鵝鑾鼻燈塔', 120.8566, 21.9022)]
LM_PH = [('magong_port', '馬公港', 119.5640, 23.5620), ('penghu_bridge', '澎湖跨海大橋', 119.5460, 23.6470)]
lms = [l for l in L['landmarks'] if l['id'] not in {k for k, *_ in LM_TW + LM_PH}]
for code, name, lo, la in LM_TW:
    x, z = tw_game(lo, la)
    item = {'id': code, 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'ground_m': round(tile_height(x, z), 1), 'lon': lo, 'lat': la}
    if code == 'sun_moon_lake':
        # 湖面：DSM 水面平坦，遊戲端在此高度、此半徑內不加地形細部起伏並鋪水面（半徑為遊戲距離）
        item.update({'water_level_m': item['ground_m'], 'water_radius_m': 3500})
    lms.append(item)
for code, name, lo, la in LM_PH:
    if code == 'penghu_bridge' and bridges_new:
        b = bridges_new[0]; x, z = (b['a']['x'] + b['b']['x']) / 2, (b['a']['z'] + b['b']['z']) / 2
    else:
        x, z = ph_game(lo, la)
    lms.append({'id': code, 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'ground_m': round(ph_h(x, z), 1), 'lon': lo, 'lat': la, 'region': 'penghu'})

# =============================================================================
# 5. 寫出 world_layout_v04.json
# =============================================================================
L['version'] = 'world_v04'
L['generated'] = '2026-12-18'
L['airports'] = [a for a in L['airports'] if a['id'] not in ('kaohsiung', 'penghu')] + [kh, ph]
L['papi'] = [p for p in L['papi'] if p['airport'] not in ('kaohsiung', 'penghu')] + papi_for(kh) + papi_for(ph)
L['sound_zones'] = zones
L['landmarks'] = lms
L['bridges'] = [b for b in L.get('bridges', []) if b['id'] != 'penghu_bridge'] + bridges_new
region = {'id': 'penghu', 'name': '澎湖', 'version': 'region_penghu_v01', 'generated': '2026-12-18',
          'grid': {'origin_x': X0, 'origin_z': Z0, 'spacing_m': SP, 'cols': cols, 'rows': rows},
          'height_file': 'region_penghu_height_v01.bin', 'landcover_file': 'region_penghu_landcover_v01.bin',
          'projection': {'anchor_lon': ARP_LON, 'anchor_lat': ARP_LAT, 'anchor_game_x': round(AX, 1), 'anchor_game_z': round(AZ, 1),
                         'horizontal_scale': 1.0, 'vertical_scale': 1.0,
                         'note': '錨點（馬公機場 ARP）位置依台灣投影（水平 0.5 倍）；區域內部 1:1，高度不縮（比照金門）'},
          'bounds_geo': [LON0, LAT0, LON1, LAT1],
          'source': {'dem': 'Copernicus DEM GLO-30（ESA，Copernicus 計畫）', 'access': 'https://registry.opendata.aws/copernicus-dem/', 'accessed': '2026-12-18',
                     'attribution': 'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
                     'runway': 'OurAirports runways.csv（Public Domain），2026-12-18 下載'}}
L['regions'] = [g for g in L['regions'] if g['id'] != 'penghu'] + [region]
L['source']['w2'] = '高雄小港、澎湖跑道：OurAirports（Public Domain，2026-12-18）；澎湖地形：Copernicus DEM GLO-30；城市、地標、鄉鎮座標為公開資料概略值（需驗證）'
json.dump(L, open(os.path.join(WORLD, 'world_layout_v04.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

PREVIEW = sys.argv[4] if len(sys.argv) > 4 else None
try:
    if not PREVIEW: raise ImportError
    from PIL import Image
    pal = {0: (51, 107, 158), 1: (217, 204, 158), 2: (160, 170, 100), 3: (158, 153, 148), 4: (70, 110, 60), 7: (40, 40, 40)}
    rgb = np.zeros(h.shape + (3,), np.float64)
    for k, v in pal.items(): rgb[LC == k] = v
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(os.path.join(PREVIEW, 'region_penghu_preview_v01.png'))
except ImportError:
    pass
print('W2', json.dumps({'kaohsiung': kh, 'penghu': ph, 'region': {'cols': cols, 'rows': rows, 'origin': [X0, Z0]},
                        'bridge': bridges_new[0]['sea_span_m'] if bridges_new else None,
                        'h_range': [float(h.min()), float(h.max())]}, ensure_ascii=False))
