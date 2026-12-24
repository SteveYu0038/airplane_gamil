#!/usr/bin/env python3
# 大型橋梁的橋軸（src/sim/greatBridgeData.json）：金門大橋、澎湖跨海大橋、高屏溪斜張橋
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）transportation/segment，只採用來源為 OpenStreetMap 的圖徵
#      （ODbL-1.0，© OpenStreetMap contributors）。以 pyarrow 匿名讀取 AWS 公開資料桶 overturemaps-us-west-2。
#
# 用法（在 repo 根目錄執行；須在 build_islands_v02.py 之後）：
#   python3 -I tools/world/build_great_bridges_v01.py <金門.parquet> <澎湖.parquet> <public/world>
#   parquet 為各橋附近的 transportation/segment（金門 118.255–118.32E、24.42–24.475N；澎湖 119.525–119.57E、23.62–23.675N）
#
# 內容：
#   1. 金門大橋：全橋中心線；主橋段來源分成兩個方向繞過中央橋塔，取兩線的平均。
#   2. 澎湖跨海大橋：中心線（含兩端海堤）；來源標為橋梁的範圍即跨水道的橋梁段與海堤上的通水口。
#   3. 高屏溪斜張橋：沿用本島道路資料（v07）國道 3 號兩個方向的中心線平均，兩端與既有路面同高。
#   4. 將 world_layout 的 bridges 端點改成實際位置；移除離島分塊中接到舊端點的引道。
# 橋面高度、墩位與造型由 src/sim/greatBridges.ts 決定。
import glob, json, math, os, struct, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely.geometry import LineString
from shapely.ops import substring

KINMEN, PENGHU, OUT = sys.argv[1:4]
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
LAYOUT = os.path.join(OUT, 'world_layout_v18.json')
raw = open(LAYOUT, encoding='utf-8').read()
L = json.loads(raw)
BRIDGE = 0x80


def project(region, c):
    p = next(r['projection'] for r in L['regions'] if r['id'] == region)
    mx = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale']
    return np.column_stack((p['anchor_game_x'] + (c[:, 0] - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - c[:, 1]) * 110574 * p['horizontal_scale']))


def named(path, name, region):
    """名稱含 name 的路段：（公開道路類別、橋梁範圍、遊戲座標折線）"""
    out = []
    for r in pq.read_table(path).to_pylist():
        n = (r['names'] or {}).get('primary') if r['names'] else None
        if not n or name not in n or r['sources'][0]['dataset'] != 'OpenStreetMap':
            continue
        spans = [f['between'] or [0, 1] for f in r['road_flags'] or [] if 'is_bridge' in (f['values'] or [])]
        out.append((r['class'], spans, project(region, np.asarray(shapely.from_wkb(r['geometry']).coords)[:, :2])))
    return out


def middle(a, b, step=20.0):
    """兩條反向並行線的中線"""
    p, q = LineString(a), LineString(b[::-1])
    n = max(2, int(round(p.length / step)))
    return np.array([(np.array(p.interpolate(k / n, normalized=True).coords[0]) + q.interpolate(k / n, normalized=True).coords[0]) / 2 for k in range(n + 1)])


def tidy(c, tol):
    return np.asarray(LineString(c).simplify(tol).coords)


def read_tile(path):
    """讀 RD02 分塊：各線的原始位元組與世界座標，其餘內容原樣保留"""
    b = open(path, 'rb').read()
    m = json.load(open(os.path.join(os.path.dirname(path), 'manifest.json'), encoding='utf-8'))
    ix, iz = map(int, os.path.basename(path)[2:-4].split('_'))
    c = np.array([m['origin_x'] + (ix + 0.5) * m['tile_size_m'], m['origin_z'] + (iz + 0.5) * m['tile_size_m']])
    n_line, n_poly, n_pier = struct.unpack_from('<III', b, 4)
    o, lines = 16, []
    for _ in range(n_line):
        kind, ends, n = struct.unpack_from('<BBH', b, o)
        size = 4 + 4 * n + ((2 * n + (2 if n % 2 else 0)) if kind & BRIDGE else 0)
        pts = np.frombuffer(b, '<i2', 2 * n, o + 4).reshape(-1, 2) * m['unit_m'] + c
        y = np.frombuffer(b, '<i2', n, o + 4 + 4 * n) * 0.1 if kind & BRIDGE else None
        lines.append((kind & 0x7F, bool(kind & BRIDGE), ends, pts, y, b[o:o + size]))
        o += size
    piers = [b[o + 12 * k:o + 12 * k + 12] for k in range(n_pier)]
    return c, m['unit_m'], lines, n_poly, piers, b[o + 12 * n_pier:]


data = {}

# ---- 金門大橋 ----
seg = [s for s in named(KINMEN, '金門大橋', 'kinmen') if s[0] == 'primary']
east = next(s for s in seg if np.hypot(*(s[2][0] - (-43389, -5680))) < 5)[2]
west = next(s for s in seg if np.hypot(*(s[2][-1] - (-48255, -4774))) < 5)[2]
out = next(s for s in seg if np.hypot(*(s[2][0] - east[-1])) < 5 and np.hypot(*(s[2][-1] - west[0])) < 5)[2]
back = next(s for s in seg if np.hypot(*(s[2][0] - west[0])) < 5 and np.hypot(*(s[2][-1] - east[-1])) < 5)[2]
split = LineString(east).length
axis = np.vstack((east, middle(out, back)[1:-1], west))
data['kinmen_bridge'] = {'axis': tidy(axis, 0.4), 'split': [round(split, 1), round(split + LineString(middle(out, back)).length, 1)]}

# ---- 澎湖跨海大橋 ----
_, spans, line = max((s for s in named(PENGHU, '澎湖跨海大橋', 'penghu')), key=lambda s: LineString(s[2]).length)
ls = LineString(line)
FROM, TO = 51.0, 2539.0          # 來源橋梁輪廓（含海堤）的起訖位置
cut = substring(ls, FROM, TO)
data['penghu_bridge'] = {'axis': tidy(np.asarray(cut.coords), 0.4), 'open': [[round(a * ls.length - FROM, 1), round(b * ls.length - FROM, 1)] for a, b in spans]}

# ---- 高屏溪斜張橋 ----
two = []
for path in glob.glob(os.path.join(OUT, 'roads', 'v07', 'r_3_14.bin')):
    for kind, bridge, _, pts, y, _ in read_tile(path)[2]:
        if kind == 1 and bridge and LineString(pts).length > 1500 and LineString(pts).distance(shapely.Point(-39050, 129450)) < 50:
            two.append((pts, y))
go, ret = sorted(two, key=lambda t: t[0][0][0])           # go 由西岸往東、ret 由東岸往西
data['kaoping_bridge'] = {'axis': tidy(middle(go[0], ret[0]), 0.4), 'ends': [ret[0][-1].tolist(), go[0][0].tolist(), go[0][-1].tolist(), ret[0][0].tolist()], 'level': [float((go[1][0] + ret[1][-1]) / 2), float((go[1][-1] + ret[1][0]) / 2)]}

for v in data.values():
    v['axis'] = [round(float(q), 1) for q in np.asarray(v['axis']).reshape(-1)]
dst = os.path.join(REPO, 'src', 'sim', 'greatBridgeData.json')
json.dump({'source': 'Overture Maps Foundation release 2026-12-16.0（transportation/segment），OpenStreetMap 衍生資料', 'license': 'ODbL-1.0', 'bridges': data}, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
for k, v in data.items():
    a = np.array(v['axis']).reshape(-1, 2)
    print(k, len(a), '點', round(LineString(a).length), 'm', {q: r for q, r in v.items() if q != 'axis'})

# ---- 舊端點的引道 ----
old = {b['id']: b for b in L['bridges']}
stubs = [np.array([b[e]['x'], b[e]['z']]) for b in old.values() for e in ('a', 'b') if np.hypot(*(np.array([b[e]['x'], b[e]['z']]) - np.array(data[b['id']]['axis'][:2] if e == 'a' else data[b['id']]['axis'][-2:]))) > 20]
for path in sorted(glob.glob(os.path.join(OUT, 'roads', 'islands_v02', 'r_*.bin'))) if stubs else []:
    c, unit, lines, n_poly, piers, rest = read_tile(path)
    drop = set()
    for i, (kind, bridge, ends, pts, _, _) in enumerate(lines):
        # 引道由舊端點開始，只有終點接地；其後的接路從引道終點接到路網
        if kind == 3 and bridge and ends == 2 and any(np.hypot(*(pts[0] - s)) < 1.5 for s in stubs):
            drop.add(i)
            drop |= {j for j, q in enumerate(lines) if q[0] == 3 and not q[1] and np.hypot(*(q[3][0] - pts[-1])) < 1.5}
    if not drop:
        continue
    ramps = [LineString(lines[i][3]) for i in drop if lines[i][1]]
    keep_pier = [p for p in piers if not any(r.distance(shapely.Point(np.frombuffer(p, '<i2', 2) * unit + c)) < 2 for r in ramps)]
    keep = [q for i, q in enumerate(lines) if i not in drop]
    open(path, 'wb').write(struct.pack('<4sIII', b'RD02', len(keep), n_poly, len(keep_pier)) + b''.join(q[5] for q in keep) + b''.join(keep_pier) + rest)
    print(os.path.basename(path), '移除引道與接路', len(drop), '段、橋墩', len(piers) - len(keep_pier))

# ---- 世界配置的端點 ----
for b in L['bridges']:
    a = data[b['id']]['axis']
    for e, k in (('a', 0), ('b', -2)):
        b[e]['x'], b[e]['z'] = a[k], a[k + 1] if k == 0 else a[-1]
    b['note'] = '橋軸為 OpenStreetMap 的實際線形（經 Overture Maps），尺寸依據見 docs/bridges-r7.md'
    b['sea_span_m'] = round(LineString(np.array(a).reshape(-1, 2)).length)
assert json.dumps(json.loads(raw), ensure_ascii=False, indent=1) == raw, '世界配置的排版與預期不同'
open(LAYOUT, 'w', encoding='utf-8').write(json.dumps(L, ensure_ascii=False, indent=1))
print([(b['id'], b['a'], b['b']) for b in L['bridges']])
