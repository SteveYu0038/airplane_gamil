#!/usr/bin/env python3
# 台灣本島的地表分類：輸出分塊 v09、總覽網格 v09、world_layout_v18.json
#
# 先前的分類是推估的：低而平的地方一律是農地，市街是以市中心畫的圓，埔里盆地等較高的平地則成了森林。
# 改用衛星判釋的地表覆蓋，城市與村落的外形、平原上的農地與樹林、河床與內陸盆地都依實際位置。
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/land_cover，
#       衍生自 ESA WorldCover 10 m 2021（CC BY 4.0，© ESA WorldCover project 2021，含 Copernicus Sentinel 資料）。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_landcover_v01.py <land_cover.parquet> <來源 world 資料夾> <public/world>
#   land_cover.parquet：台灣範圍、cartography.max_zoom = 15 的圖徵，需要的欄位：subtype, geometry
#   <來源 world 資料夾>：build_plant_ground_v01.py 的輸出（world_layout_v16.json、v08 分塊與 overview_v08.bin）
#
# 做法：
#   每個 50 公尺格點取周圍 4×4 小格（實地約 25 公尺）的多數；市街占四成以上即為市街，村落才不會被農地淹沒。
#   寬度不到兩格的市街多半是公路與鐵路，不算市街（沿路的農舍由房屋系統依農地規則配置）。
#   crop＝農地、urban＝市街；forest、shrub、grass、barren（河床、崩塌地）與濕地＝森林與荒地，由影像的裸露程度決定地面畫法。
#   港區填海地的草地常被判為作物，周圍以水面與港區為主的小塊農地改為荒地。
#   海面、機場、港區、高山，以及離海 400 公尺內的沙灘不變；來源沒有資料的水面保留原分類。
#   高度不變。執行期會在森林與高山的坡地加上細部起伏（terrainData.ts 的 hasRelief），分類改變後若跟著改變，
#   離線算好的橋面、壩頂與整地高度就會與地面不符；因此以分類位元組的最高位元（0x80）標記「與分類的原則相反」的格點。
import json, math, os, sys
import numpy as np
import pyarrow.parquet as pq
import scipy.ndimage as ndi
import shapely
from PIL import Image, ImageDraw

COVER, SRC, OUT = sys.argv[1:4]
SEA, BEACH, FARM, URBAN, FOREST, ALPINE, AIRPORT, PORT = 0, 1, 2, 3, 4, 5, 7, 8
SUB = 4                             # 每格點的小格數（每邊）
URBAN_SHARE = 0.4
BEACH_KEEP_M = 400.0                # 執行期把離海 320 公尺內的沙灘視為海岸草地（terrainData.ts 的 COASTAL_REACH_M）
RELIEF_H = 40.0                     # 細部起伏只加在 40 公尺以上
MX, MZ = 111.320 * math.cos(math.radians(24.6)) * 1000 * 0.5, 110.574 * 1000 * 0.5

L = json.load(open(os.path.join(SRC, 'world_layout_v16.json'), encoding='utf-8'))
T = L['terrain']['tiles']
n, N = T['samples'], T['samples'] - 1
rows, cols = T['tile_rows'] * N + 1, T['tile_cols'] * N + 1
X0, Z0, SP = T['origin_x'], T['origin_z'], T['tile_size_m'] / N
q = np.zeros((rows, cols), '<u2')
c = np.zeros((rows, cols), np.uint8)
cells = lambda key: tuple(slice(i * N, i * N + n) for i in map(int, reversed(key.split('_'))))
for key in T['available']:
    raw = open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    q[cells(key)] = np.frombuffer(raw, '<u2', n * n).reshape(n, n)
    c[cells(key)] = np.frombuffer(raw, np.uint8, n * n, n * n * 2).reshape(n, n)
h = q.astype(np.float32) / 10 - 100


def rasterize():
    """各類別在每個格點周圍小格中的比例（農地、市街、森林與荒地）"""
    kind = {'crop': 1, 'urban': 2, 'forest': 3, 'shrub': 3, 'grass': 3, 'barren': 3, 'wetland': 3, 'mangrove': 3, 'moss': 3}
    t = pq.read_table(COVER, columns=['subtype', 'geometry'])
    geo = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
    sub = t['subtype'].to_pylist()
    px, W, H = SP / SUB, cols * SUB, rows * SUB
    to_px = lambda p: np.column_stack((((p[:, 0] - 121.2328) * MX - X0) / px + SUB / 2, (1380 + (25.0777 - p[:, 1]) * MZ - Z0) / px + SUB / 2))
    fine = np.zeros((H, W), np.uint8)
    # 圖徵互不重疊，由大到小畫，化簡造成的細縫由較小的圖徵蓋過
    for i in np.argsort(-shapely.area(geo)):
        if sub[i] not in kind:
            continue
        for p in shapely.get_parts(shapely.transform(geo[i], to_px)):
            x0, y0, x1, y1 = p.bounds
            x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(W, int(x1) + 2), min(H, int(y1) + 2)
            if x1 <= x0 or y1 <= y0:
                continue
            m = Image.new('L', (x1 - x0, y1 - y0))
            d = ImageDraw.Draw(m)
            ring = lambda r: [(a - x0, b - y0) for a, b in np.asarray(r.coords) - 0.5]
            d.polygon(ring(p.exterior), fill=1)
            for r in p.interiors:
                d.polygon(ring(r), fill=0)
            fine[y0:y1, x0:x1][np.asarray(m) > 0] = kind[sub[i]]
    return [(fine == k).reshape(rows, SUB, cols, SUB).mean(axis=(1, 3)) for k in (1, 2, 3)]


farm, urban, wild = rasterize()
far_sea = ndi.distance_transform_edt(c != SEA) * SP > BEACH_KEEP_M
edit = np.isin(c, (FARM, URBAN, FOREST)) | ((c == BEACH) & (far_sea | (urban >= 0.5)))
new = np.where((c == URBAN) | (c == BEACH), FARM, c)             # 來源沒有資料的水面與縫隙
new = np.where(wild > 0, FOREST, new)
new = np.where((farm > 0) & (farm >= wild), FARM, new)
new = np.where(ndi.binary_opening(urban >= URBAN_SHARE, np.ones((2, 2))), URBAN, new)
new = np.where(edit, new, c).astype(np.uint8)
# 周圍八格都不同類的孤立格點，改為周圍最多的類別
ring = np.ones((3, 3), int)
ring[1, 1] = 0
share = {k: ndi.convolve((new == k).astype(np.int8), ring, mode='nearest') for k in (FARM, URBAN, FOREST)}
alone = edit & (np.select([new == k for k in share], list(share.values()), 9) == 0)
most = np.array(list(share))[np.argmax(np.stack(list(share.values())), axis=0)]
new = np.where(alone & (np.maximum.reduce(list(share.values())) > 0), most, new).astype(np.uint8)
# 港區填海地上的零碎農地多半是草地的誤判：周圍以水面與港區為主的小塊農地改為荒地
lab, m = ndi.label(new == FARM, np.ones((3, 3)))
around = lambda a: np.append(False, ndi.mean(ndi.uniform_filter(a.astype(np.float32), 21), lab, np.arange(1, m + 1)))
fill = (np.bincount(lab.ravel()) < 400) & (around(np.isin(new, (SEA, BEACH, PORT))) > 0.3) & (around(new == PORT) > 0.05)
fill[0] = False
new = np.where(fill[lab] & edit, FOREST, new).astype(np.uint8)
# 細部起伏的有無不變：改變了「是否為森林或高山」的格點，以最高位元標記
woody = lambda a: (a == FOREST) | (a == ALPINE)
flip = (woody(new) != woody(c)) & (ndi.maximum_filter(h, 3) > RELIEF_H)

names = {SEA: '海', BEACH: '沙灘', FARM: '農地', URBAN: '市街', FOREST: '森林與荒地', ALPINE: '高山', AIRPORT: '機場', PORT: '港區'}
for k, name in names.items():
    print(f'{name:6s} {int((c == k).sum()):8d} → {int((new == k).sum()):8d}')
print('孤立格點', int(alone.sum()), '港區零碎農地', int((fill[lab] & edit).sum()), '標記細部起伏', int(flip.sum()))

out = new | (flip.astype(np.uint8) << 7)
dst = os.path.join(OUT, 'v09', 'tiles')
os.makedirs(dst, exist_ok=True)
for key in T['available']:
    s = cells(key)
    with open(os.path.join(dst, f't_{key}.bin'), 'wb') as f:
        f.write(np.ascontiguousarray(q[s]).tobytes() + np.ascontiguousarray(out[s]).tobytes())

# 總覽網格：每格取周圍 500 公尺內最多的類別（海面、海岸、機場與港區不變）
O = L['terrain']['overview']
raw = open(os.path.join(SRC, O['file']), 'rb').read()
m = O['rows'] * O['cols']
ov = np.frombuffer(raw, np.uint8, m, m * 2).reshape(O['rows'], O['cols']).copy()
step = (rows - 1) // (O['rows'] - 1)
near = {k: ndi.uniform_filter((new == k).astype(np.float32), step)[::step, ::step] for k in (FARM, URBAN, FOREST, ALPINE)}
top = np.array(list(near))[np.argmax(np.stack(list(near.values())), axis=0)]
land = (np.isin(ov, (FARM, URBAN, FOREST, ALPINE)) | ((ov == BEACH) & (new[::step, ::step] != BEACH))) & (np.maximum.reduce(list(near.values())) > 0)
was = ov.copy()
ov[land] = top[land]
# 分塊載入前以總覽網格取高度，細部起伏同樣要標記
ovh = np.frombuffer(raw, '<u2', m).reshape(O['rows'], O['cols']) / 10 - 100
ov |= ((woody(ov) != woody(was)) & (ndi.maximum_filter(ovh, 3) > RELIEF_H)).astype(np.uint8) << 7
with open(os.path.join(OUT, 'overview_v09.bin'), 'wb') as f:
    f.write(raw[:m * 2] + ov.tobytes())
L['version'] = 'world_layout_v18'
T['path'] = 'v09/tiles/'
O['file'] = 'overview_v09.bin'
L['source']['landcover'] = '台灣本島地表分類：Overture Maps release 2026-12-16.0 base/land_cover，衍生自 ESA WorldCover 10 m 2021（CC BY 4.0，© ESA WorldCover project 2021，含 Copernicus Sentinel 資料）；取樣為 50 m 格點，海面、海岸、機場、港區與高山沿用原分類（tools/world/build_landcover_v01.py）'
with open(os.path.join(OUT, 'world_layout_v18.json'), 'w', encoding='utf-8') as f:
    json.dump(L, f, ensure_ascii=False, indent=1)
