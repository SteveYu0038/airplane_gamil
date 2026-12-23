# 世界資料 v09（第四輪）：由 v08 複製，landmarks 新增各地特色建築，並加上 model 欄位（模型套件、節點、場地圓）
#   - 位置：經緯度依本島投影換算（與 build_world_v03.py 相同）；離島用區域投影。建物 1:1、地理水平 0.5 倍，
#     所以相鄰很近的地標（例如台北101 與南山廣場）改用相對位置 near（公尺，1:1）避免重疊。
#   - shift：跑道為 1:1、地理位置為 0.5 倍，離機場近的地標會比實際更貼近跑道；圓山大飯店與北藝中心北移約 200 m，
#     總統府西移 110 m（與 1:1 的中正紀念堂園區拉開距離）。
#     圓山北移讓 87 m 高的主樓離松山 10 跑道中心線約 590 m（實際約 800 m，由經緯度估算，需驗證）。
#   - model.clear：場地圓 [東, 北, 半徑]（公尺，以地標原點起算），範圍內不放城市建築、樹木、道路。
#   - model.pad_m：場地壓平高度（公尺）；由分塊高度在場地圓內取樣的中位數算出。沒有此欄位＝不壓平（例如橋梁）。
# 用法：python3 -I tools/world/build_world_v09.py public/world
# 世界資料升版，不原地修改 v08。
import json, math, os, struct, sys

WORLD = sys.argv[1]
L = json.load(open(os.path.join(WORLD, 'world_layout_v08.json'), encoding='utf-8'))
P = L['projection']; HS = P['horizontal_scale']
MX = 111320 * math.cos(math.radians(24.6)) * HS; MZ = 110574 * HS
def tw(lon, lat): return P['ref_game_x'] + (lon - P['ref_lon']) * MX, P['ref_game_z'] + (P['ref_lat'] - lat) * MZ
T = L['terrain']['tiles']; _c = {}
def tile(ix, iz):
    if (ix, iz) not in _c:
        f = os.path.join(WORLD, T['path'], f't_{ix}_{iz}.bin')
        _c[(ix, iz)] = open(f, 'rb').read() if os.path.exists(f) else None
    return _c[(ix, iz)]
def ground(x, z):
    n = T['samples']; ts = T['tile_size_m']; sp = T['spacing_m']; ix, iz = int((x - T['origin_x']) // ts), int((z - T['origin_z']) // ts); b = tile(ix, iz)
    if b is None: return None, 0
    fx, fz = (x - T['origin_x'] - ix * ts) / sp, (z - T['origin_z'] - iz * ts) / sp; i, j = min(n - 2, int(fx)), min(n - 2, int(fz)); u, v = fx - i, fz - j
    h = lambda a, c: struct.unpack_from('<H', b, 2 * (c * n + a))[0] / 10 - 100
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v, b[2 * n * n + round(fz) * n + round(fx)]

# 代號, 名稱, 經度, 緯度, 套件, 建物總高, 場地圓, 其他
NORTH = [
    ('grand_hotel', '圓山大飯店', 121.5262, 25.0786, 'north', 87, [[5, 0, 90], [70, 110, 75], [-10, 110, 65]], {'shift': (0, 220)}),
    ('cks_memorial', '中正紀念堂', 121.5218, 25.0357, 'north', 70, [[0, -118, 190], [-132, -48, 190], [-265, 23, 190], [-371, 79, 135]], {}),
    ('presidential_office', '總統府', 121.5119, 25.0400, 'north', 60, [[14, 50, 92], [14, -50, 92]], {'shift': (-110, 0)}),
    ('taipei_dome', '臺北大巨蛋', 121.5600, 25.0430, 'north', 64, [[-130, -70, 150], [-130, 110, 150], [40, -80, 130], [130, 130, 150], [30, -325, 130]], {}),
    ('miramar', '美麗華摩天輪', 121.5575, 25.0833, 'north', 100, [[-50, -3, 88], [45, -3, 88]], {}),
    ('taipei_arena', '臺北小巨蛋', 121.5500, 25.0513, 'north', 38, [[8, -66, 100]], {}),
    ('nanshan_plaza', '南山廣場', 121.5660, 25.0343, 'north', 273, [[30, 10, 72], [110, 10, 70], [185, 10, 72]], {'near': ('taipei_101', 120, 70)}),
    ('taipei_station', '臺北車站與新光摩天大樓', 121.5152, 25.0460, 'north', 244, [[34, -5, 82], [193, 190, 130]], {}),
    ('npm', '國立故宮博物院', 121.5485, 25.1024, 'north', 43, [[6, -24, 105], [50, -118, 60], [-14, -166, 55], [2, -267, 58]], {}),
    ('tpac', '臺北表演藝術中心', 121.5247, 25.0847, 'north', 63, [[-49, 45, 85]], {'shift': (0, 200)}),
    ('danjiang_bridge', '淡江大橋', 121.4164, 25.1728, 'north', 211.4, [[round(math.sin(math.radians(23.5)) * y), round(math.cos(math.radians(23.5)) * y), 45] for y in range(-600, 541, 60)], {'pad': False}),
    ('lanyang_museum', '蘭陽博物館', 121.8325, 24.8690, 'north', 28, [[-50, -28, 90], [45, -28, 90]], {}),
]
by = {l['id']: l for l in L['landmarks']}
for lid, name, lon, lat, kit, height, clear, opt in NORTH:
    x, z = tw(lon, lat)
    if 'near' in opt: b, e, n = opt['near']; x, z = by[b]['x'] + e, by[b]['z'] - n
    if 'shift' in opt: x, z = x + opt['shift'][0], z - opt['shift'][1]
    hs = []; cv = {}
    for cx, cy, r in clear:
        for i in range(-6, 7):
            for j in range(-6, 7):
                if i * i + j * j <= 36:
                    g, c = ground(x + cx + r * i / 6, z - cy - r * j / 6)
                    if g is not None: hs.append(g); cv[c] = cv.get(c, 0) + 1
    m = {'kit': kit, 'node': 'LM_' + lid, 'height_m': height, 'clear': clear}
    if opt.get('pad', True): m['pad_m'] = round(max(1.5, sorted(hs)[len(hs) // 2]), 1)
    e = {'id': lid, 'name': name, 'x': round(x, 1), 'z': round(z, 1), 'ground_m': round(ground(x, z)[0], 1), 'lon': lon, 'lat': lat, 'model': m}
    if lid in by: L['landmarks'][L['landmarks'].index(by[lid])] = e
    else: L['landmarks'].append(e)
    print(lid, e['x'], e['z'], '高度 min/中位/max', round(min(hs), 1), round(sorted(hs)[len(hs) // 2], 1), round(max(hs), 1), '地表', cv)
L['version'] = 'world_layout_v09'; L['generated'] = '2026-12-23'
out = os.path.join(WORLD, 'world_layout_v09.json'); json.dump(L, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1); print(out, os.path.getsize(out))
