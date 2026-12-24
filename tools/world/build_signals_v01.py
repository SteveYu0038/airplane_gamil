#!/usr/bin/env python3
# 設有號誌的道路節點（world/signals_v01.bin）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/infrastructure，class = traffic_signals，
#       只採用來源為 OpenStreetMap 的圖徵（ODbL-1.0，© OpenStreetMap contributors）。
#       以 pyarrow 匿名讀取 AWS 公開資料桶 overturemaps-us-west-2，先存成本機 parquet 再執行本腳本。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_signals_v01.py <infrastructure.parquet> <public/world>
# 須在 build_railway_v01.py（roads/v07）、build_islands_v02.py 之後執行：號誌要對應到道路分塊的節點，道路改版時一併重建。
#
# 內容：
#   1. 投影與道路相同：本島水平 0.5 倍，離島沿用 world_layout 的 regions[].projection。
#   2. 號誌多半標在路口的節點上（NODE_M 內直接採用）。標在停止線位置的，路口若已有號誌（SAME_M 內）就是同一組，
#      否則歸到 APPROACH_M 內最近的路口。其餘是路段中的行人號誌，道路資料在該處沒有節點，不採用。
#   3. 每個分塊列出號誌節點的座標，與道路線的端點完全相同；路口範圍、停止線與時相在執行期計算（src/scene/roads/signalPlan.ts）。
#
# 格式（little endian）：'SG01' | 分塊數 u32 | 分塊數 ×（ix i16 | iz i16 | 節點數 u32）| 節點 ×（int16 x, int16 z，單位 0.5 m，相對分塊中心）
import json, math, os, struct, sys
from collections import Counter
import numpy as np
import pyarrow.parquet as pq
import shapely
from scipy.spatial import cKDTree

SRC, OUT = sys.argv[1:3]
NODE_M, SAME_M, APPROACH_M = 2.5, 28.0, 22.0
FIRST_KIND, LAST_KIND = 2, 7      # 快速道路～巷道；國道沒有路口
REF_X, REF_Z, REF_LON, REF_LAT, H_SCALE = 0.0, 1380.0, 121.2328, 25.0777, 0.5
MX, MZ = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE, 110.574 * 1000 * H_SCALE

L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
t = pq.read_table(SRC, columns=['class', 'geometry', 'sources']).to_pylist()
sig = [r for r in t if r['class'] == 'traffic_signals' and r['sources'][0]['dataset'] == 'OpenStreetMap']
lon, lat = shapely.get_coordinates(shapely.from_wkb([r['geometry'] for r in sig])).T
at = np.column_stack((REF_X + (lon - REF_LON) * MX, REF_Z + (REF_LAT - lat) * MZ))
for r in L['regions']:
    p, g = r.get('projection'), r['grid']
    if r['id'] not in ('kinmen', 'penghu'):
        continue
    mx, mz = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale']
    x, z = p['anchor_game_x'] + (lon - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - lat) * mz
    inside = (x > g['origin_x']) & (x < g['origin_x'] + (g['cols'] - 1) * g['spacing_m']) & (z > g['origin_z']) & (z < g['origin_z'] + (g['rows'] - 1) * g['spacing_m'])
    at[inside] = np.column_stack((x, z))[inside]
    print(r['id'], '號誌', int(inside.sum()))


def nodes_of(path):
    """道路線的端點（int16 座標）與相接的線數"""
    b = open(path, 'rb').read()
    n, o, ends = struct.unpack_from('<I', b, 4)[0], 16, Counter()
    for _ in range(n):
        k, m = b[o], struct.unpack_from('<H', b, o + 2)[0]
        if FIRST_KIND <= (k & 0x7f) <= LAST_KIND:
            for q in (o + 4, o + m * 4):
                ends[struct.unpack_from('<hh', b, q)] += 1
        o += 4 + m * 4 + ((m * 2 + (2 if m % 2 else 0)) if k & 0x80 else 0)
    return ends


tiles, used = {}, np.zeros(len(at), int)
for folder in ('v07', 'islands_v02'):
    M = json.load(open(os.path.join(OUT, 'roads', folder, 'manifest.json'), encoding='utf-8'))
    s = M['tile_size_m']
    for key in M['tiles']:
        if key in tiles:
            continue
        ix, iz = map(int, key.split('_'))
        cx, cz = M['origin_x'] + (ix + .5) * s, M['origin_z'] + (iz + .5) * s
        near = np.nonzero((abs(at[:, 0] - cx) <= s / 2) & (abs(at[:, 1] - cz) <= s / 2))[0]
        if not len(near):
            continue
        ends = nodes_of(os.path.join(OUT, 'roads', folder, f'r_{key}.bin'))
        every = np.array(list(ends))
        cross = np.array([k for k, c in ends.items() if c >= 3])
        rel = (at[near] - [cx, cz]) / M['unit_m']
        d, i = cKDTree(every).query(rel)
        hit = d * M['unit_m'] < NODE_M
        picked = {tuple(every[j]) for j in i[hit]}
        used[near[hit]] = 1
        rest = np.nonzero(~hit)[0]
        if picked and len(rest):
            same = cKDTree(np.array(list(picked))).query(rel[rest])[0] * M['unit_m'] < SAME_M
            used[near[rest[same]]] = 2
            rest = rest[~same]
        if len(cross) and len(rest):
            d, i = cKDTree(cross).query(rel[rest])
            ok = d * M['unit_m'] < APPROACH_M
            picked |= {tuple(cross[j]) for j in i[ok]}
            used[near[rest[ok]]] = 3
        if picked:
            tiles[key] = sorted(picked)
print('號誌', len(at), '在節點上', int((used == 1).sum()), '同一路口', int((used == 2).sum()), '歸到附近路口', int((used == 3).sum()), '未採用', int((used == 0).sum()))
out = [b'SG01', struct.pack('<I', len(tiles))]
out += [struct.pack('<hhI', *map(int, k.split('_')), len(v)) for k, v in tiles.items()]
out += [struct.pack('<hh', *map(int, p)) for v in tiles.values() for p in v]
path = os.path.join(OUT, 'signals_v01.bin')
open(path, 'wb').write(b''.join(out))
print('分塊', len(tiles), '節點', sum(map(len, tiles.values())), os.path.getsize(path), 'bytes')
