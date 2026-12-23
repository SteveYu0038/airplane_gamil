# 世界資料 v10（第四輪第三批）：由 v09 複製，landmarks 新增中南部與離島特色建築 16 處（model 欄位格式見 build_world_v09.py）
#   - 位置：本島用台灣投影（水平 0.5 倍），金門用區域投影（region 內 1:1）。建物 1:1。
#   - near：相對鄰近地標的位置（公尺）。高雄展覽館實際在 85 大樓西南約 460 m，0.5 倍投影後兩棟會重疊、
#     維持 1:1 距離則落入港區水面，所以取東岸陸地上不重疊的位置（南 270 m、東 20 m）。
#   - 高雄 85 大樓、鵝鑾鼻燈塔原為程序化簡化模型（southLandmarks.ts），本版改用精細模型，經緯度改為 OSM 建物中心。
#   - model.clear、model.pad_m 規則與 v09 相同；pad_m＝場地圓內地形高度中位數（至少 1.5 m），相鄰兩處（85 大樓、展覽館）過渡範圍重疊，以 pad 指定相同高度。
# 用法：python3 -I tools/world/build_world_v10.py public/world
# 世界資料升版，不原地修改 v09。
import json, math, os, struct, sys

WORLD = sys.argv[1]
L = json.load(open(os.path.join(WORLD, 'world_layout_v09.json'), encoding='utf-8'))
P = L['projection']; HS = P['horizontal_scale']; M_LAT = 110574
MX = 111320 * math.cos(math.radians(24.6)) * HS; MZ = M_LAT * HS
REGIONS = {r['id']: r for r in L['regions']}
def locate(lon, lat, region):
    if region is None: return P['ref_game_x'] + (lon - P['ref_lon']) * MX, P['ref_game_z'] + (P['ref_lat'] - lat) * MZ
    q = REGIONS[region]['projection']; s = q['horizontal_scale']
    return q['anchor_game_x'] + (lon - q['anchor_lon']) * 111320 * math.cos(math.radians(q['anchor_lat'])) * s, q['anchor_game_z'] + (q['anchor_lat'] - lat) * M_LAT * s

def bilinear(h, c, n_col, fx, fz, i, j):
    u, v = fx - i, fz - j
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v, c[round(fz) * n_col + round(fx)]
T = L['terrain']['tiles']; _c = {}
def ground(x, z, region):
    """地形高度與地表分類（0＝海）；分塊外回傳 None"""
    if region is not None:
        g = REGIONS[region]['grid']
        if region not in _c: _c[region] = [open(os.path.join(WORLD, REGIONS[region][k]), 'rb').read() for k in ('height_file', 'landcover_file')]
        b, c = _c[region]; n = g['cols']; fx, fz = (x - g['origin_x']) / g['spacing_m'], (z - g['origin_z']) / g['spacing_m']; i, j = min(n - 2, int(fx)), min(g['rows'] - 2, int(fz))
    else:
        n = T['samples']; ts = T['tile_size_m']; ix, iz = int((x - T['origin_x']) // ts), int((z - T['origin_z']) // ts)
        if (ix, iz) not in _c:
            f = os.path.join(WORLD, T['path'], f't_{ix}_{iz}.bin'); d = open(f, 'rb').read() if os.path.exists(f) else None; _c[(ix, iz)] = d and (d, d[2 * n * n:])
        if not _c[(ix, iz)]: return None, 0
        b, c = _c[(ix, iz)]; fx, fz = (x - T['origin_x'] - ix * ts) / T['spacing_m'], (z - T['origin_z'] - iz * ts) / T['spacing_m']; i, j = min(n - 2, int(fx)), min(n - 2, int(fz))
    return bilinear(lambda a, r: struct.unpack_from('<H', b, 2 * (r * n + a))[0] / 10 - 100, c, n, fx, fz, i, j)

# 代號, 名稱, 經度, 緯度, 套件, 建物總高, 場地圓 [東, 北, 半徑], 其他
SITES = [
    ('taichung_theater', '臺中國家歌劇院', 120.640518, 24.162927, 'central', 38, [[32, 45, 85], [-32, -45, 85]], {}),
    ('changhua_buddha', '八卦山大佛', 120.548797, 24.078554, 'central', 30, [[-65, -30, 65], [-5, 5, 62], [70, 35, 70]], {}),
    ('chungtai_monastery', '中台禪寺', 120.944482, 24.009227, 'central', 136, [[60, 50, 128], [-20, -70, 128], [-60, -150, 40]], {}),
    ('cien_pagoda', '慈恩塔', 120.9208, 23.841972, 'central', 48, [[0, 0, 38], [0, -55, 45], [0, -78, 30]], {}),
    ('chimei_museum', '奇美博物館', 120.226295, 22.934392, 'south', 60, [[40, 0, 130], [-70, 0, 130], [-175, 0, 115]], {}),
    ('chihkan_tower', '赤崁樓', 120.202617, 22.9975, 'south', 18, [[0, 15, 48], [0, -28, 50]], {}),
    ('anping_fort', '安平古堡', 120.16092, 23.001545, 'south', 31, [[0, 10, 75], [5, -40, 58], [-45, 5, 42], [45, -25, 42]], {}),
    ('eluanbi_lighthouse', '鵝鑾鼻燈塔', 120.852661, 21.902236, 'south', 23, [[0, -4, 78]], {}),
    ('kaohsiung_85', '高雄 85 大樓', 120.300164, 22.611619, 'kaohsiung', 378, [[-20, 48, 60], [0, 0, 60], [20, -48, 60]], {'pad': 5.0}),
    ('kaohsiung_exhibition', '高雄展覽館', 120.2984, 22.60782, 'kaohsiung', 27, [[-50, -20, 105], [50, 20, 110]], {'near': ('kaohsiung_85', 20, -270), 'pad': 5.0}),
    ('kaohsiung_music', '高雄流行音樂中心', 120.289919, 22.61841, 'kaohsiung', 107, [[-120, -60, 110], [-60, 60, 110], [60, 50, 115], [180, 50, 115]], {}),
    ('weiwuying', '衛武營國家藝術文化中心', 120.342393, 22.622919, 'kaohsiung', 35, [[-70, 25, 140], [70, -25, 140]], {}),
    ('kaohsiung_stadium', '國家體育場（世運主場館）', 120.294572, 22.702981, 'kaohsiung', 32, [[-25, 55, 135], [-30, -75, 60], [70, -60, 55], [105, -120, 50], [155, -165, 45], [200, -195, 45]], {}),
    ('dragon_tiger', '蓮池潭龍虎塔', 120.292472, 22.680479, 'kaohsiung', 39, [[-12, 6, 138]], {}),
    ('buddha_museum', '佛陀紀念館', 120.442156, 22.756804, 'kaohsiung', 108, [[-310, 105, 105], [-190, 70, 100], [-90, 35, 95], [10, 0, 85], [110, -40, 85], [210, -75, 85], [320, -120, 100]], {}),
    ('juguang_tower', '莒光樓', 118.319046, 24.42499, 'island', 28, [[10, 5, 55], [-12, -20, 62]], {'region': 'kinmen'}),
]
by = {l['id']: l for l in L['landmarks']}; placed = []
for lid, name, lon, lat, kit, height, clear, opt in SITES:
    region = opt.get('region'); x, z = locate(lon, lat, region)
    if 'near' in opt: b, e, n = opt['near']; x, z = by[b]['x'] + e, by[b]['z'] - n
    if 'shift' in opt: x, z = x + opt['shift'][0], z - opt['shift'][1]
    hs = []; cv = {}
    for cx, cy, r in clear:
        for i in range(-6, 7):
            for j in range(-6, 7):
                if i * i + j * j <= 36:
                    g, c = ground(x + cx + r * i / 6, z - cy - r * j / 6, region)
                    if g is not None: hs.append(g); cv[c] = cv.get(c, 0) + 1
    hs.sort(); pad = opt.get('pad', round(max(1.5, hs[len(hs) // 2]), 1))
    e = {'id': lid, 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'ground_m': round(ground(x, z, region)[0], 1), 'lon': lon, 'lat': lat,
         'model': {'kit': kit, 'node': 'LM_' + lid, 'height_m': height, 'clear': clear, 'pad_m': pad}}
    if region: e['region'] = region
    if lid in by: L['landmarks'][L['landmarks'].index(by[lid])] = e
    else: L['landmarks'].append(e)
    by[lid] = e; placed.append(e); print(lid, e['x'], e['z'], '高度 min/中位/max', round(hs[0], 1), round(hs[len(hs) // 2], 1), round(hs[-1], 1), '場地', pad, '地表', cv)

# 檢查：場地圓互不重疊、不碰跑道（中心線兩側 250 m、兩端外 1 km）
def discs(l): return [(l['x'] + a, l['z'] - b, r) for a, b, r in l['model']['clear']]
models = [l for l in L['landmarks'] if 'model' in l]
for a in placed:
    for b in models:
        if a is b: continue
        d = min(math.hypot(p[0] - q[0], p[1] - q[1]) - p[2] - q[2] for p in discs(a) for q in discs(b))
        if d < 150: print('注意 距離', a['id'], b['id'], round(d))
    for ap in L['airports']:
        t = math.radians(ap['heading_deg']); fx, fz = math.sin(t), -math.cos(t)
        for x, z, r in discs(a):
            al, cr = (x - ap['x']) * fx + (z - ap['z']) * fz, -(x - ap['x']) * fz + (z - ap['z']) * fx
            if abs(al) < ap['length_m'] / 2 + 1000 + r and abs(cr) < 250 + r: print('注意 跑道', a['id'], ap['id'], round(al), round(cr))
L['version'] = 'world_layout_v10'; L['generated'] = '2026-12-23'
out = os.path.join(WORLD, 'world_layout_v10.json'); json.dump(L, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1); print(out, os.path.getsize(out))
