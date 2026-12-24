#!/usr/bin/env python3
# 道路、鐵路與水系向量分塊 v06（world/roads/v06/）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）transportation/segment 與 base/water，
#       台灣本島範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#       以 pyarrow 匿名讀取 AWS 公開資料桶 overturemaps-us-west-2，先存成本機 parquet 再執行本腳本。
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件）：
#   python3 -I tools/world/build_roads_v06.py <roads.parquet> <water.parquet> <public/world>
#   roads.parquet 需要的欄位：subtype, class, geometry, road_flags, rail_flags, level_rules
#   water.parquet 需要的欄位：subtype, class, geometry
#
# 與 v01 的差別：
#   1. 讀取鐵路的 rail_flags（v01 只讀 road_flags，鐵路橋沒有標記、鐵路隧道畫在山坡上）。
#   2. 切除施工中、廢棄與停用的線段。
#   3. 捷運與單軌的高架段（只取橋梁部分）；來源類別不明、兩端接主要道路的橋梁沿用該道路的類別。
#   4. 橋梁與高架附橋面高度：依層級抬高、兩端以坡度接回地面、跨越河谷時保持平順，且不超出機場進場面。
#      夾在兩座橋之間的短平面段（道路 60 m、鐵路 160 m 以內）併入橋梁。
#   5. 橋墩位置：沿橋約每 40 m 一座，避開下方的道路與鐵路。
#   橋面高度、坡度與橋墩間距是依一般橋梁比例推估的遊戲設定，不是實測值。
#   6. 二進位格式 RD02，見 src/scene/roads/roadTiles.ts（與本腳本 write_tile 一致）。
#
# v03 與 v02 的差別（格式不變）：
#   1. 遊戲的地形不含部分海埔新生地與港區填土，來源道路會落在海面上：平面道路切除海面段，
#      兩岸之間 SEA_BRIDGE_M 以內的短水道改為橋梁。
#   2. 高架橋往海上延伸卻沒有接到陸地的部分切除（v02 會在海面上露出一截斷頭的橋面）。
#   3. 跨海段以海面（而非海床）作為橋下地面，橋面不會沉到水下。
#   4. 並行且幾乎等高的橋面（雙向車道、匝道匯入處）對齊高度，路面不會被旁邊的橋面蓋住。
#
# v04 與 v03 的差別（格式不變）：
#   1. 地形改用實際岸線（build_coast_v02.py），原本因為落在海面而切除的西南沿海道路重新鋪上。
#   2. 水系改由來源重新產生（規則同 v01），並加入魚塭、鹽田與埤塘（類別 33，遊戲面積 400 平方公尺以上）。
#
# v05 與 v04 的差別：
#   1. 地形改用整理過河谷與水庫的版本（build_rivers_v01.py），橋面高度重新計算。
#   2. 湖泊與水庫的多邊形附上水位（data/lake_levels_v01.json），同一座水庫跨分塊時水面等高。
#
# v06 與 v05 的差別：
#   1. 地形改用整理過壩址的版本（build_dams_v01.py），水位改用 data/lake_levels_v02.json。
#   2. 依 data/dam_water_v01.json 把水庫水面補到壩面、切除越過壩軸的部分，並加上堰體上游的水平水面
#      （疊在河面上，水位旗標為 2：邊緣不是岸，不畫岸邊帶）。
import json, math, os, struct, subprocess, sys, tempfile
from collections import Counter, defaultdict
import numpy as np
import pyarrow.parquet as pq
import shapely
from scipy import sparse
from scipy.sparse import csgraph
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree
from shapely import STRtree
from shapely.geometry import LineString, MultiLineString, GeometryCollection, Polygon, box
from shapely.ops import substring

ROADS, WATER, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
OUT_DIR = os.path.join(OUT, 'roads', 'v06')
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
os.makedirs(OUT_DIR, exist_ok=True)

# ---- 投影（必須與 build_world_v03.py 相同） ----
H_SCALE = 0.5
REF_LON, REF_LAT = 121.2328, 25.0777
REF_X, REF_Z = 0.0, 1380.0
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE
MZ = 110.574 * 1000 * H_SCALE

# 廠區整平（build_plant_ground_v01.py，輸出 v16）之前先讀水壩步驟輸出的 v15
LAYOUT_FILE = next(p for p in (os.path.join(OUT, f'world_layout_{v}.json') for v in ('v16', 'v15')) if os.path.exists(p))
LAYOUT = json.load(open(LAYOUT_FILE, encoding='utf-8'))['terrain']['tiles']
OX, OZ, TS = LAYOUT['origin_x'], LAYOUT['origin_z'], LAYOUT['tile_size_m']
AVAILABLE = set(LAYOUT['available'])

# 類別代碼（與 src/scene/roads/roadTiles.ts 的 RoadKind 一致）
ROAD_KIND = {'motorway': 1, 'trunk': 2, 'primary': 3, 'secondary': 4, 'tertiary': 5,
             'residential': 6, 'unclassified': 7, 'living_street': 7}
RAIL_KIND = {'standard_gauge': 10, 'narrow_gauge': 10, 'unknown': 10, 'light_rail': 11}
ELEVATED_ONLY = {'subway': 11, 'monorail': 11}
# 只用來判斷橋梁在哪裡接回地面，不輸出
OTHER_DRIVABLE = {'service', 'track', 'unknown'}
WATER_LINE_KIND = {'river': 20, 'canal': 21, 'stream': 22}
WATER_POLY_KIND = {'water': 30, 'river': 30, 'canal': 30, 'lake': 31, 'reservoir': 31, 'pond': 33}
SALT_KIND = 33
WATER_MIN_M2 = 400.0   # 比這小的水面不收錄
BRIDGE = 0x80
DROP_FLAGS = ('is_tunnel', 'is_under_construction', 'is_abandoned', 'is_disused')
WIDTH = {1: 11, 2: 10, 3: 10, 4: 8, 5: 6.5, 6: 4.5, 7: 4, 10: 5, 11: 4}
# 坡度上限（遊戲公尺；水平比例 0.5，實際坡度約為一半）
GRADE = {1: .05, 2: .055, 3: .06, 4: .07, 5: .08, 6: .09, 7: .09, 10: .032, 11: .05}
CLEAR_M = 6.5          # 第一層高架的橋面離地高度
CLEAR_RAIL_M = 7.5
CLEAR_LEVEL_M = 4.5    # 每多一層增加
GIRDER_M = 1.7         # 梁深（與 bridgeMesh.ts 的 GIRDER_DEPTH_M 一致）
PIER_STEP_M = 40.0
STEP_M = 12.0
SEA_H = 0.05           # 地面低於此高度（m）視為海面
SEA_STEP_M = 10.0
SEA_KEEP_M = 25.0      # 比這短的海面段（地形誤差、溝渠）保留原樣
SEA_BRIDGE_M = 260.0   # 兩岸之間不超過此長度的水道改為橋梁（鄉道等級以上與鐵路；巷道只切除）


def project(g):
    return shapely.transform(g, lambda c: np.column_stack((REF_X + (c[:, 0] - REF_LON) * MX, REF_Z + (REF_LAT - c[:, 1]) * MZ)))


def ranges(flags, names):
    out = []
    for f in flags or []:
        if any(v in names for v in (f.get('values') or [])):
            b = f.get('between')
            out.append((0.0, 1.0) if not b else (float(b[0]), float(b[1])))
    return out


def level_at(rules, m):
    lv = 0
    for r in rules or []:
        b = r.get('between') or (0.0, 1.0)
        if b[0] <= m <= b[1]:
            lv = max(lv, r.get('value') or 0)
    return lv


def split(line, drop, bridge, rules):
    """切除 drop 區間並切出橋梁；回傳 [(LineString, 是否為橋, 層級)]"""
    if not drop and not bridge:
        return [(line, False, 0)]
    cuts = sorted({0.0, 1.0, *[v for r in drop + bridge for v in r], *([v for r in rules or [] if r.get('between') for v in r['between']] if bridge else [])})
    out = []
    for a, b in zip(cuts[:-1], cuts[1:]):
        if b - a < 1e-6:
            continue
        m = (a + b) / 2
        if any(p <= m <= q for p, q in drop):
            continue
        seg = substring(line, a, b, normalized=True)
        if seg.length > 0.05:
            br = any(p <= m <= q for p, q in bridge)
            out.append((seg, br, max(1, level_at(rules, m)) if br else 0))
    return out


def key_of(p):
    return (round(p[0] * 20), round(p[1] * 20))


def sample_terrain(xy):
    """以遊戲本身的地形函式取樣：地面高度、高度上限、執行期是否不鋪路"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b], check=True, cwd=REPO)
        return np.fromfile(b).reshape(-1, 3).T


# ---- 讀取並分段 ----
t = pq.read_table(ROADS, columns=['subtype', 'class', 'geometry', 'road_flags', 'rail_flags', 'level_rules'])
sub, cls = t.column('subtype').to_pylist(), t.column('class').to_pylist()
flags = [(a or []) + (b or []) for a, b in zip(t.column('road_flags').to_pylist(), t.column('rail_flags').to_pylist())]
rules = t.column('level_rules').to_pylist()
geoms = project(shapely.from_wkb(t.column('geometry').to_numpy(zero_copy_only=False)))
pieces = []        # (kind, LineString, 橋, 層級, 是否輸出)
unknown = []       # 類別不明的橋梁，之後再決定
dropped = Counter()
for s, c, g, f, r in zip(sub, cls, geoms, flags, rules):
    if g.geom_type != 'LineString' or s not in ('road', 'rail'):
        continue
    kind = ROAD_KIND.get(c) if s == 'road' else RAIL_KIND.get(c)
    elevated_only = s == 'rail' and c in ELEVATED_ONLY
    if elevated_only:
        kind = ELEVATED_ONLY[c]
    show = kind is not None
    if not show and not (s == 'road' and c in OTHER_DRIVABLE):
        continue
    drop = ranges(f, DROP_FLAGS)
    if show and drop:
        for x in f:
            for v in x.get('values') or []:
                if v in DROP_FLAGS:
                    dropped[(s, v)] += 1
    group = 'rail' if s == 'rail' else 'road'
    for seg, br, lv in split(g, drop, ranges(f, ('is_bridge',)), r):
        if not show and br and c == 'unknown':
            unknown.append((seg, lv))
        pieces.append([kind if show else 0, seg, br, lv, show and (br or not elevated_only), group])

# 類別不明的橋梁：兩端都接主要道路時沿用較低一級的類別（例如重建中的省道橋梁）
end_kind = defaultdict(int)
for kind, seg, br, lv, show, group in pieces:
    if show and 1 <= kind <= 5:
        for p in (seg.coords[0], seg.coords[-1]):
            end_kind[key_of(p)] = max(end_kind[key_of(p)], kind)
adopted = 0
for p in pieces:
    if p[0] == 0 and p[2]:
        a, b = end_kind.get(key_of(p[1].coords[0])), end_kind.get(key_of(p[1].coords[-1]))
        if a and b and any(p[1] is u[0] for u in unknown):
            p[0], p[4] = max(a, b), True
            adopted += 1
pieces = [p for p in pieces if p[4] or not p[2]]
# 夾在兩座橋之間的短平面段（高架中的短路堤或漏標）視為橋，否則橋面會在中間降到地面再升起
JOIN_M = {'road': 60.0, 'rail': 160.0}
joined = 0
for _ in range(2):
    ends = {(p[5], *key_of(q)): p[3] for p in pieces if p[2] for q in (p[1].coords[0], p[1].coords[-1])}
    for p in pieces:
        if p[2] or not p[4] or p[1].length > JOIN_M[p[5]]:
            continue
        a, b = (ends.get((p[5], *key_of(p[1].coords[i]))) for i in (0, -1))
        if a and b:
            p[2], p[3] = True, min(a, b)
            joined += 1
print('併入橋梁的短平面段', joined)
print('切除的線段', dict(dropped), '沿用相鄰類別的橋梁', adopted)

# ---- 海面上的道路 ----
def runs(flag):
    """連續相同值的區間 [(起, 迄（不含）, 值)]"""
    e = np.flatnonzero(np.diff(flag.astype(np.int8))) + 1
    b = np.r_[0, e, len(flag)]
    return [(int(p), int(q), bool(flag[p])) for p, q in zip(b[:-1], b[1:])]


dense = [np.asarray(shapely.segmentize(p[1], SEA_STEP_M).coords)[:, :2] for p in pieces]
offs = np.r_[0, np.cumsum([len(d) for d in dense])]
ground_h = sample_terrain(np.vstack(dense))[0]
sea_len = sea_bridge = 0.0
land_pieces, sea_parts = [], []     # sea_parts：(piece, LineString)
for i, p in enumerate(pieces):
    sea = ground_h[offs[i]:offs[i + 1]] < SEA_H
    if p[2] or not sea.any():
        land_pieces.append(p)
        continue
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(dense[i], axis=0).T))]
    # 線段中間短的海面段視為陸地、夾在海中的小塊陸地視為海面（碰到線段端點的留到下面與相鄰線段一起判斷）
    for want_sea in (True, False):
        for a, b, v in runs(sea):
            inner = a > 0 and b < len(sea)
            if v == want_sea and inner and d[min(b, len(d) - 1)] - d[max(a - 1, 0)] < SEA_KEEP_M:
                sea[a:b] = not v
    for a, b, v in runs(sea):
        # 交界點歸陸地：海面段往兩側各延伸到最後一個陸地取樣點
        lo, hi = (max(a - 1, 0), min(b, len(d) - 1)) if v else (a, b - 1)
        if hi <= lo:
            continue
        g = LineString(dense[i][lo:hi + 1])
        if v:
            sea_len += g.length
            sea_parts.append((p, g))
        else:
            land_pieces.append([p[0], g, False, 0, p[4], p[5]])
# 相連的海面段：總長不超過 SEA_BRIDGE_M 且接到兩處以上陸地時改為橋梁，其餘切除
land_keys = {(p[5], *key_of(q)) for p in land_pieces for q in p[1].coords}
parent = list(range(len(sea_parts)))


def find(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i


seen = {}
for i, (p, g) in enumerate(sea_parts):
    for q in g.coords:
        k = (p[5], *key_of(q))
        if k in seen:
            parent[find(i)] = find(seen[k])
        else:
            seen[k] = i
group_len, group_land = Counter(), defaultdict(set)
for i, (p, g) in enumerate(sea_parts):
    group_len[find(i)] += g.length
    group_land[find(i)] |= {k for k in ((p[5], *key_of(q)) for q in (g.coords[0], g.coords[-1])) if k in land_keys}
for i, (p, g) in enumerate(sea_parts):
    f = find(i)
    if group_len[f] < SEA_KEEP_M and len(group_land[f]) >= 2:
        land_pieces.append([p[0], g, False, 0, p[4], p[5]])
    elif p[4] and (p[0] <= 5 or p[5] == 'rail') and group_len[f] <= SEA_BRIDGE_M and len(group_land[f]) >= 2:
        land_pieces.append([p[0], g, True, 1, True, p[5]])
        sea_bridge += g.length
pieces = land_pieces
print('海面上的平面道路 km', round(sea_len / 1000, 1), '改為橋梁 km', round(sea_bridge / 1000, 1))

# 高架橋往海上延伸卻沒有接到陸地：由懸空的端點往回切到陸地或與其他路段相接的節點
dense = {i: np.asarray(shapely.segmentize(p[1], SEA_STEP_M).coords)[:, :2] for i, p in enumerate(pieces) if p[2]}
order = list(dense)
offs = np.r_[0, np.cumsum([len(dense[i]) for i in order])]
bridge_h = sample_terrain(np.vstack([dense[i] for i in order]))[0]
wet = {i: bridge_h[offs[k]:offs[k + 1]] < SEA_H for k, i in enumerate(order)}
users = defaultdict(set)
for i, p in enumerate(pieces):
    for q in p[1].coords:
        users[(p[5], *key_of(q))].add(i)
span = {i: [0, len(dense[i]) - 1] for i in order}
queue, cut_len = list(order), 0.0
while queue:
    i = queue.pop()
    if i not in span:
        continue
    lo, hi = span[i]
    keys = [(pieces[i][5], *key_of(q)) for q in dense[i]]
    free = lambda j: wet[i][j] and len(users.get(keys[j], ())) <= 1
    a, b = lo, hi
    while a < b and free(a):
        a += 1
    while b > a and free(b):
        b -= 1
    if (a, b) == (lo, hi):
        continue
    cut_len += float(np.hypot(*np.diff(dense[i][lo:a + 1], axis=0).T).sum() + np.hypot(*np.diff(dense[i][b:hi + 1], axis=0).T).sum())
    if b <= a:
        del span[i]
        gone = range(lo, hi + 1)
    else:
        span[i] = [a, b]
        gone = [*range(lo, a), *range(b + 1, hi + 1)]
    for j in gone:
        u = users.get(keys[j])
        if u and i in u:
            u.discard(i)
            queue.extend(k for k in u if k in span)
# 剩下的跨海段依相連關係分組。真正的跨海橋，兩端的接岸處隔著水道；來回車道在海上接成一圈的斷頭路，
# 接岸處都擠在同一邊：海上最遠點離岸的距離大於接岸處之間的距離。後者與完全沒有接岸的組切除
wet_runs, label = [], []            # (piece, 起, 迄（含）)
at = {}


def root(i):
    while label[i] != i:
        label[i] = label[label[i]]
        i = label[i]
    return i


for i, (lo, hi) in span.items():
    for a, b, v in runs(wet[i][lo:hi + 1]):
        if not v:
            continue
        r = len(wet_runs)
        wet_runs.append((i, lo + a, lo + b - 1))
        label.append(r)
        for q in dense[i][lo + a:lo + b]:
            k = (pieces[i][5], *key_of(q))
            if k in at:
                label[root(r)] = root(at[k])
            else:
                at[k] = r
shore, far = defaultdict(list), defaultdict(list)
for r, (i, a, b) in enumerate(wet_runs):
    g = root(r)
    lo, hi = span[i]
    far[g] += [dense[i][k] for k in range(a, b + 1)]
    shore[g] += [dense[i][k] for k in (a - 1, b + 1) if lo <= k <= hi]
    shore[g] += [dense[i][k] for k in range(a, b + 1) if any(not pieces[u][2] for u in users.get((pieces[i][5], *key_of(dense[i][k])), ()))]
dead = set()
for g, pts in far.items():
    sh = np.asarray(shore[g])
    if len(sh) == 0:
        dead.add(g)
        continue
    pts = np.asarray(pts)
    reach = np.sqrt(((pts[:, None] - sh[None]) ** 2).sum(axis=2)).min(axis=1).max()
    width = np.hypot(*(sh.max(axis=0) - sh.min(axis=0)))
    if reach > max(width, SEA_KEEP_M):
        dead.add(g)
drop_runs = defaultdict(list)
for r, (i, a, b) in enumerate(wet_runs):
    if root(r) in dead:
        drop_runs[i].append((a, b))
kept = []
for i, p in enumerate(pieces):
    if not p[2]:
        kept.append(p)
    elif i in span:
        lo, hi = span[i]
        keep_pt = np.zeros(len(dense[i]), bool)
        keep_pt[lo:hi + 1] = True
        for a, b in drop_runs.get(i, ()):
            keep_pt[a:b + 1] = False
        if keep_pt.all():
            kept.append(p)
            continue
        for a, b, v in runs(keep_pt):
            if v and b - a >= 2:
                kept.append([p[0], LineString(dense[i][a:b]), *p[2:]])
        cut_len += sum(float(np.hypot(*np.diff(dense[i][max(a - 1, 0):b + 2], axis=0).T).sum()) for a, b in drop_runs.get(i, ()))
pieces = kept
print('跨海段', len(far), '組，其中沒有接到對岸', len(dead), '組')
print('切除懸在海上的橋梁 km', round(cut_len / 1000, 1))

# ---- 橋面高度 ----
nodes, xy, node_kind, node_c = {}, [], [], []
ei, ej, el, eg = [], [], [], []
bridge_nodes = {}   # pieces 索引 -> 節點序列
bridges = [i for i, p in enumerate(pieces) if p[2]]


def node(group, p, kind, clear):
    k = (group, *key_of(p))
    i = nodes.get(k)
    if i is None:
        i = nodes[k] = len(xy)
        xy.append(p[:2])
        node_c.append(clear)
    else:
        node_c[i] = max(node_c[i], clear)
    return i


for i in bridges:
    kind, seg, _, lv, _, group = pieces[i]
    clear = (CLEAR_RAIL_M if group == 'rail' else CLEAR_M) + CLEAR_LEVEL_M * (min(lv, 5) - 1)
    pts = np.asarray(shapely.segmentize(seg, STEP_M).coords)
    ids = [node(group, p, kind, clear) for p in pts]
    d = np.hypot(*np.diff(pts, axis=0).T)
    for a, b, l in zip(ids[:-1], ids[1:], d):
        if a != b:
            ei.append(a); ej.append(b); el.append(max(l, 0.05)); eg.append(GRADE[kind])
    bridge_nodes[i] = ids
XY = np.asarray(xy, dtype=np.float64)
N = len(XY)
ei, ej, el, eg = np.asarray(ei), np.asarray(ej), np.asarray(el), np.asarray(eg)
deg = np.bincount(np.concatenate((ei, ej)), minlength=N)
fixed = deg <= 1
through = 0
for kind, seg, br, lv, show, group in pieces:
    if br:
        continue
    cs = seg.coords
    for q, p in enumerate(cs):
        j = nodes.get((group, *key_of(p)))
        if j is None:
            continue
        # 橋梁在此通過（兩側都是橋）、只有小路接上：多半是平面道路接到橋上的節點，橋面不降到地面
        if deg[j] >= 2 and (not show or kind >= 5):
            through += 1
            continue
        fixed[j] = True
print('橋梁段', len(bridges), '節點', N, '接地點', int(fixed.sum()), '通過不接地', through, '橋梁總長 km', round(el.sum() / 1000, 1))

G, CEIL, CUT = sample_terrain(XY)
G = np.maximum(G, 0.0)   # 跨海段以海面為準
# 執行期在機場、港區與地標場地內不鋪路：橋面在進入前先降到地面，不會懸空截斷
fixed |= CUT > 0
LIMIT = np.where(CEIL <= -1e8, G + 0.8, np.maximum(CEIL - 4.0, G + 0.8))

cond = 1 / el
L = sparse.coo_matrix((np.concatenate((cond, cond)), (np.concatenate((ei, ej)), np.concatenate((ej, ei)))), shape=(N, N)).tocsr()
L = sparse.diags(np.asarray(L.sum(axis=1)).ravel()) - L
mass = np.maximum((np.bincount(ei, el, N) + np.bincount(ej, el, N)) / 2, 1e-3)


def smooth(target, length, pin=None):
    """沿橋平滑（長度尺度 length 公尺）；pin 為兩端固定值"""
    A = sparse.diags(mass) + (length ** 2) * L
    rhs = mass * target
    if pin is None:
        return spsolve(A.tocsc(), rhs)
    keep = np.flatnonzero(~fixed)
    fx = np.flatnonzero(fixed)
    A = A.tocsr()
    h = pin.astype(float).copy()
    h[keep] = spsolve(A[keep][:, keep].tocsc(), rhs[keep] - A[keep][:, fx] @ pin[fx])
    return h


def cone(start, sign, at=None):
    """離 at 指定的點（預設為接地點）越遠可以越高（sign=1）或越低（sign=−1）的坡度限制"""
    fx = np.flatnonzero(fixed if at is None else at)
    v = sign * start[fx]
    base = v.min() - 1
    w = el * eg
    rows = np.concatenate((ei, ej, np.full(len(fx), N)))
    cols = np.concatenate((ej, ei, fx))
    vals = np.concatenate((w, w, v - base))
    # 兩節點間有多條線時取最小坡度成本
    order = np.lexsort((vals, cols, rows))
    rows, cols, vals = rows[order], cols[order], vals[order]
    first = np.r_[True, (np.diff(rows) != 0) | (np.diff(cols) != 0)]
    m = sparse.csr_matrix((vals[first], (rows[first], cols[first])), shape=(N + 1, N + 1))
    d = csgraph.dijkstra(m, indices=N)[:N]
    return sign * np.where(np.isfinite(d), d + base, 1e6)


C = smooth(np.asarray(node_c), 60)
ground_ref = smooth(G, 90, G)
want = np.minimum(np.maximum(ground_ref + C, cone(G, -1)), cone(G, 1))
# 進場面限制同樣以坡度銜接，不在邊界突然下降
bound = cone(LIMIT, 1, LIMIT < 1e8)
across = smooth(G, 260, G)                       # 跨越河谷：兩端高度之間保持平順
H = smooth(np.maximum(want, across), 22, G)
H = np.minimum(H, bound)
gr = np.abs(H[ei] - H[ej]) / el
print('對齊前坡度：P99', round(float(np.percentile(gr, 99)), 3), '超過 0.15 的長度 km', round(float(el[gr > .15].sum() / 1000), 2))
# 並行且幾乎等高的橋面（中心線距離小於半寬之和）取平均高度，再沿橋平滑
tan = np.zeros((N, 2))
v = (XY[ej] - XY[ei]) / el[:, None]
v[(v[:, 0] < 0) | ((v[:, 0] == 0) & (v[:, 1] < 0))] *= -1
np.add.at(tan, ei, v)
np.add.at(tan, ej, v)
tan /= np.maximum(np.hypot(*tan.T), 1e-6)[:, None]
half = np.zeros(N)
for i in bridges:
    ids = np.asarray(bridge_nodes[i])
    half[ids] = np.maximum(half[ids], WIDTH[pieces[i][0]] / 2)
pairs = cKDTree(XY).query_pairs(12.0, output_type='ndarray')
pa, pb = pairs.T
ok = (np.hypot(*(XY[pa] - XY[pb]).T) < half[pa] + half[pb]) & (np.abs((tan[pa] * tan[pb]).sum(axis=1)) > 0.94) & (np.abs(H[pa] - H[pb]) < 2.5) & ~fixed[pa] & ~fixed[pb]
pa, pb = pa[ok], pb[ok]
print('並行橋面對齊：節點對', len(pa), '高差 P95 m', round(float(np.percentile(np.abs(H[pa] - H[pb]), 95)), 2), end=' → ')
# 一次解完（高度偏離、沿線起伏、並行高差的加權最小平方），平均高度不變
LP = sparse.coo_matrix((np.ones(2 * len(pa)), (np.r_[pa, pb], np.r_[pb, pa])), shape=(N, N)).tocsr()
LP = sparse.diags(np.asarray(LP.sum(axis=1)).ravel()) - LP
A = (sparse.diags(mass) + 12.0 ** 2 * L + 20.0 * LP).tocsr()
keep, fx = np.flatnonzero(~fixed), np.flatnonzero(fixed)
rhs = mass * H + 12.0 ** 2 * (L @ H)              # 沿線起伏以對齊前為準，只移動不壓平
H[keep] = spsolve(A[keep][:, keep].tocsc(), rhs[keep] - A[keep][:, fx] @ H[fx])
H = np.minimum(H, bound)
print(round(float(np.percentile(np.abs(H[pa] - H[pb]), 95)), 2))
near = np.minimum(1.0, (cone(np.zeros(N), 1)) / 0.6)   # 接地點附近不強制抬高
H = np.maximum(H, G + 0.8 * near)
H[fixed] = G[fixed]
rise = H - G
print('橋面離地 m：中位', round(float(np.median(rise)), 1), 'P95', round(float(np.percentile(rise, 95)), 1), '最大', round(float(rise.max()), 1))
gr = np.abs(H[ei] - H[ej]) / el
print('坡度：P50', round(float(np.percentile(gr, 50)), 3), 'P99', round(float(np.percentile(gr, 99)), 3), '超過 0.15 的長度 km', round(float(el[gr > .15].sum() / 1000), 2))


def simplify3(p, tol_xz, tol_y):
    """Douglas–Peucker：水平與高度分別有容許誤差"""
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        v = p[b] - p[a]
        q = p[a + 1:b] - p[a]
        n2 = v[0] ** 2 + v[1] ** 2
        f = np.clip((q[:, 0] * v[0] + q[:, 1] * v[1]) / n2, 0, 1) if n2 > 0 else np.zeros(len(q))
        e = np.maximum(np.hypot(q[:, 0] - f * v[0], q[:, 1] - f * v[1]) / tol_xz, np.abs(q[:, 2] - f * v[2]) / tol_y)
        k = int(e.argmax())
        if e[k] > 1:
            keep[a + 1 + k] = True
            stack += [(a, a + 1 + k), (a + 1 + k, b)]
    return p[keep]


# ---- 分塊 ----
def tile_of(x, z):
    return int(math.floor((x - OX) / TS)), int(math.floor((z - OZ) / TS))


buckets = defaultdict(lambda: {'lines': [], 'piers': [], 'water': [], 'polys': []})


def parts(g):
    if g.is_empty:
        return
    if isinstance(g, LineString):
        yield g
    elif isinstance(g, (MultiLineString, GeometryCollection)):
        for x in g.geoms:
            yield from parts(x)


def add_line(line, kind, ends=0):
    x0, z0, x1, z1 = line.bounds
    a, b = tile_of(x0, z0), tile_of(x1, z1)
    single = a == b
    first, last = line.coords[0][:2], line.coords[-1][:2]
    for ix in range(a[0], b[0] + 1):
        for iz in range(a[1], b[1] + 1):
            k = f'{ix}_{iz}'
            if k not in AVAILABLE:
                continue
            got = [line] if single else parts(line.intersection(box(OX + ix * TS, OZ + iz * TS, OX + (ix + 1) * TS, OZ + (iz + 1) * TS)))
            for p in got:
                if not (kind & BRIDGE):
                    p = p.simplify(1.5)
                if p.length < (0.5 if kind & BRIDGE else 2):
                    continue
                c = np.asarray(p.coords)
                e = 0
                if ends & 1 and np.hypot(*(c[0][:2] - first)) < 0.01:
                    e |= 1
                if ends & 2 and np.hypot(*(c[-1][:2] - last)) < 0.01:
                    e |= 2
                buckets[k]['lines'].append((kind, e, c))


ground_lines = [(p[1], WIDTH[p[0]]) for p in pieces if p[4] and not p[2]]
low = [(pieces[i][1], WIDTH[pieces[i][0]], pieces[i][3]) for i in bridges]
gt = STRtree([g for g, _ in ground_lines])
bt = STRtree([g for g, _, _ in low])


def blocked(x, z, lv):
    p = shapely.Point(x, z)
    for j in gt.query(p, predicate='dwithin', distance=8):
        if ground_lines[j][0].distance(p) < ground_lines[j][1] / 2 + 1.4:
            return True
    for j in bt.query(p, predicate='dwithin', distance=8):
        if low[j][2] < lv and low[j][0].distance(p) < low[j][1] / 2 + 1.4:
            return True
    return False


n_pier = moved = lost = 0
for kind, seg, br, lv, show, group in pieces:
    if show and not br:
        add_line(seg, kind)
for i in bridges:
    kind, seg, _, lv, _, group = pieces[i]
    ids = np.asarray(bridge_nodes[i])
    p = np.column_stack((XY[ids], H[ids]))
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))]
    total = d[-1]
    if total < 0.05:
        continue
    q = simplify3(p, 1.0, 0.25)
    add_line(LineString(q), kind | BRIDGE, int(fixed[ids[0]]) | (int(fixed[ids[-1]]) << 1))
    if total < 18:
        continue
    n = max(1, round(total / PIER_STEP_M))
    g = G[ids]
    for k in range(n):
        s0 = (k + 0.5) / n * total
        for off in (0, 4, -4, 8, -8, 12, -12):
            s = s0 + off
            if s < 2 or s > total - 2:
                continue
            x, z, h, gy = (np.interp(s, d, v) for v in (p[:, 0], p[:, 1], p[:, 2], g))
            if h - GIRDER_M - gy < 1.6:
                break
            if blocked(x, z, lv):
                continue
            j = min(int(np.searchsorted(d, s, side='right')), len(d) - 1)
            v = p[j, :2] - p[j - 1, :2]
            v = v / (np.hypot(*v) or 1)
            ix, iz = tile_of(x, z)
            if f'{ix}_{iz}' in AVAILABLE:
                buckets[f'{ix}_{iz}']['piers'].append((x, z, v[0], v[1], h, kind))
                n_pier += 1
                moved += off != 0
            break
        else:
            lost += 1
print('橋墩', n_pier, '其中移位避開道路', moved, '放不下', lost)


# ---- 水系 ----
def tiles_of(g):
    x0, z0, x1, z1 = g.bounds
    a, b = tile_of(x0, z0), tile_of(x1, z1)
    for ix in range(a[0], b[0] + 1):
        for iz in range(a[1], b[1] + 1):
            if f'{ix}_{iz}' in AVAILABLE:
                yield f'{ix}_{iz}', box(OX + ix * TS, OZ + iz * TS, OX + (ix + 1) * TS, OZ + (iz + 1) * TS)


LEVELS = json.load(open(os.path.join(REPO, 'tools/world/data/lake_levels_v02.json'), encoding='utf-8'))
level_tree = STRtree(shapely.points([v[:2] for v in LEVELS]))
# 水壩旁的水面：fill 併入、cut 切除 [x, z, 原多邊形面積, 範圍]；pool 是另外加上的水平水面 [水位, 範圍]，沒有水位的貼地
DAMS = json.load(open(os.path.join(REPO, 'tools/world/data/dam_water_v01.json'), encoding='utf-8'))
edits = [(k, *v) for k in ('fill', 'cut') for v in DAMS[k]]
edit_tree = STRtree(shapely.points([v[1:3] for v in edits]))
edited = set()


def add_water(poly, kind, level=None):
    """水面多邊形：依分塊裁切、簡化並三角化；頂點以 0.5 m 合併"""
    pool = level is not None
    hit = level_tree.query(poly, predicate='contains') if kind == 31 and not pool else []
    if len(hit):
        level = min((LEVELS[i] for i in hit), key=lambda v: abs(v[3] - poly.area))[2]
    area = poly.area
    for i in sorted(edit_tree.query(poly, predicate='intersects')) if not pool else []:
        how, _, _, size, ring = edits[i]
        if abs(size - area) < 1:
            edited.add(int(i))
            poly = poly.union(Polygon(ring).buffer(0)) if how == 'fill' else poly.difference(Polygon(ring).buffer(0))
    for key, tb in tiles_of(poly):
        for part in shapely.get_parts(poly.intersection(tb)):
            if not isinstance(part, Polygon):
                continue
            part = part.simplify(1.0 if pool else 2.0 if kind == 33 else 3.0)
            if part.is_empty or part.area < (100 if pool else WATER_MIN_M2):
                continue
            verts, index, idx = [], {}, []
            for tri in shapely.constrained_delaunay_triangles(part).geoms:
                for q in list(tri.exterior.coords)[:3]:
                    k = (round(q[0] * 2), round(q[1] * 2))
                    if k not in index:
                        index[k] = len(verts)
                        verts.append(q)
                    idx.append(index[k])
            if 3 <= len(verts) < 65535:
                buckets[key]['polys'].append((kind, np.asarray(verts), np.asarray(idx, dtype='<u2'), level, pool))


t = pq.read_table(WATER, columns=['subtype', 'class', 'geometry'])
n_water = Counter()
for s, c, g in zip(t.column('subtype').to_pylist(), t.column('class').to_pylist(), t.column('geometry').to_pylist()):
    line_kind, poly_kind = WATER_LINE_KIND.get(s), SALT_KIND if c == 'salt_pond' else WATER_POLY_KIND.get(s)
    if (line_kind is None and poly_kind is None) or c in ('drain', 'ditch', 'wastewater', 'basin'):
        continue
    g = shapely.from_wkb(g)
    if g.geom_type in ('LineString', 'MultiLineString') and line_kind:
        for ln in parts(project(g)):
            for key, tb in tiles_of(ln):
                for seg in parts(ln.intersection(tb)):
                    seg = seg.simplify(1.5)
                    if seg.length >= 2:
                        buckets[key]['water'].append((line_kind, np.asarray(seg.coords)[:, :2]))
            n_water[line_kind] += 1
    elif g.geom_type in ('Polygon', 'MultiPolygon') and poly_kind:
        for pg in shapely.get_parts(project(g)):
            add_water(pg if pg.is_valid else pg.buffer(0), poly_kind)
            n_water[poly_kind] += 1
for level, ring in DAMS['pool']:
    add_water(Polygon(ring).buffer(0), 30 if level is None else 31, level)
print('水系', dict(n_water), '水壩旁的水面修正', len(edited), '/', len(edits), '水平水面', len(DAMS['pool']))


Q = 2.0   # 水平座標單位 0.5 m（相對分塊中心，int16）
YQ = 10.0  # 橋面高度單位 0.1 m


def write_tile(key):
    ix, iz = map(int, key.split('_'))
    c = np.array([OX + (ix + 0.5) * TS, OZ + (iz + 0.5) * TS])
    data = buckets[key]
    out = bytearray(struct.pack('<4sIII', b'RD02', len(data['lines']) + len(data['water']), len(data['polys']), len(data['piers'])))
    for kind, ends, pts in data['lines']:
        q = np.round((pts[:, :2] - c) * Q).astype('<i2')
        out += struct.pack('<BBH', kind, ends, len(q)) + q.tobytes()
        if kind & BRIDGE:
            out += np.round(pts[:, 2] * YQ).astype('<i2').tobytes()
            if len(q) % 2:
                out += b'\0\0'
    for kind, pts in data['water']:
        q = np.round((pts - c) * Q).astype('<i2')
        out += struct.pack('<BBH', kind, 0, len(q)) + q.tobytes()
    for x, z, dx, dz, y, kind in data['piers']:
        out += struct.pack('<hhbbhBBH', round((x - c[0]) * Q), round((z - c[1]) * Q), round(dx * 127), round(dz * 127), round(y * YQ), kind, 0, 0)
    for kind, verts, idx, level, pool in data['polys']:
        q = np.round((verts[:, :2] - c) * Q).astype('<i2')
        out += struct.pack('<BBHI', kind, 0 if level is None else 2 if pool else 1, len(q), len(idx))
        if level is not None:
            out += struct.pack('<HH', round(level * YQ), 0)
        out += q.tobytes() + idx.tobytes()
        if len(idx) % 2:
            out += b'\0\0'
    with open(os.path.join(OUT_DIR, f'r_{key}.bin'), 'wb') as f:
        f.write(out)
    return len(out)


KEYS = sorted(k for k, v in buckets.items() if any(v.values()))
total = sum(write_tile(k) for k in KEYS)
manifest = {
    'version': 2,
    'tiles': KEYS,
    'origin_x': OX, 'origin_z': OZ, 'tile_size_m': TS, 'unit_m': 1 / Q,
    'source': 'Overture Maps Foundation release 2026-12-16.0（transportation/segment、base/water），OpenStreetMap 衍生資料；橋面高度與橋墩位置為遊戲推估',
    'license': 'ODbL-1.0',
    'attribution': '© OpenStreetMap contributors；Overture Maps Foundation',
}
with open(os.path.join(OUT_DIR, 'manifest.json'), 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False, indent=1)
print('分塊', len(KEYS), '合計', round(total / 1048576, 2), 'MiB')
