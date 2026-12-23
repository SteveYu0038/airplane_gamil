#!/usr/bin/env python3
# 道路、鐵路與水系向量分塊 v02（world/roads/v02/）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）transportation/segment 與 base/water，
#       台灣本島範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#       以 pyarrow 匿名讀取 AWS 公開資料桶 overturemaps-us-west-2，先存成本機 parquet 再執行本腳本。
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件）：
#   python3 -I tools/world/build_roads_v02.py <roads.parquet> <v01 分塊資料夾> <public/world>
#   roads.parquet 需要的欄位：subtype, class, geometry, road_flags, rail_flags, level_rules
#   水系線與水面多邊形與 v01 相同，直接從 v01 分塊讀取。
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
import json, math, os, struct, subprocess, sys, tempfile
from collections import Counter, defaultdict
import numpy as np
import pyarrow.parquet as pq
import shapely
from scipy import sparse
from scipy.sparse import csgraph
from scipy.sparse.linalg import spsolve
from shapely import STRtree
from shapely.geometry import LineString, MultiLineString, GeometryCollection, box
from shapely.ops import substring

ROADS, V01, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
OUT_DIR = os.path.join(OUT, 'roads', 'v02')
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
os.makedirs(OUT_DIR, exist_ok=True)

# ---- 投影（必須與 build_world_v03.py 相同） ----
H_SCALE = 0.5
REF_LON, REF_LAT = 121.2328, 25.0777
REF_X, REF_Z = 0.0, 1380.0
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE
MZ = 110.574 * 1000 * H_SCALE

old = json.load(open(os.path.join(V01, 'manifest.json'), encoding='utf-8'))
OX, OZ, TS = old['origin_x'], old['origin_z'], old['tile_size_m']

# 類別代碼（與 src/scene/roads/roadTiles.ts 的 RoadKind 一致）
ROAD_KIND = {'motorway': 1, 'trunk': 2, 'primary': 3, 'secondary': 4, 'tertiary': 5,
             'residential': 6, 'unclassified': 7, 'living_street': 7}
RAIL_KIND = {'standard_gauge': 10, 'narrow_gauge': 10, 'unknown': 10, 'light_rail': 11}
ELEVATED_ONLY = {'subway': 11, 'monorail': 11}
# 只用來判斷橋梁在哪裡接回地面，不輸出
OTHER_DRIVABLE = {'service', 'track', 'unknown'}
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


# ---- 讀取並分段 ----
t = pq.read_table(ROADS, columns=['subtype', 'class', 'geometry', 'road_flags', 'rail_flags', 'level_rules'])
sub, cls = t.column('subtype').to_pylist(), t.column('class').to_pylist()
flags = [(a or []) + (b or []) for a, b in zip(t.column('road_flags').to_pylist(), t.column('rail_flags').to_pylist())]
rules = t.column('level_rules').to_pylist()
geoms = project(shapely.from_wkb(t.column('geometry').to_numpy(zero_copy_only=False)))
# v01 只涵蓋本島分塊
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

with tempfile.TemporaryDirectory() as td:
    a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
    XY.tofile(a)
    subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b], check=True, cwd=REPO)
    G, CEIL, CUT = np.fromfile(b).reshape(-1, 3).T
# 執行期在機場、港區與地標場地內不鋪路：橋面在進入前先降到地面，不會懸空截斷
fixed |= CUT > 0
LIMIT = np.where(CEIL <= -1e8, G + 0.8, np.maximum(CEIL - 4.0, G + 0.8))

cond = 1 / el
L = sparse.coo_matrix((np.concatenate((cond, cond)), (np.concatenate((ei, ej)), np.concatenate((ej, ei)))), shape=(N, N)).tocsr()
L = sparse.diags(np.asarray(L.sum(axis=1)).ravel()) - L
mass = (np.bincount(ei, el, N) + np.bincount(ej, el, N)) / 2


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


AVAILABLE = set(old['tiles'])
buckets = defaultdict(lambda: {'lines': [], 'piers': []})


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


# ---- v01 的水系 ----
def read_water(path, cx, cz):
    b = open(path, 'rb').read()
    _, nl, npoly = struct.unpack_from('<4sII', b, 0)
    o = 12
    lines = []
    for _ in range(nl):
        k, _, n = struct.unpack_from('<BBH', b, o)
        if 20 <= (k & 127) < 30:
            lines.append(b[o:o + 4 + n * 4])
        o += 4 + n * 4
    return lines, npoly, b[o:]


Q = 2.0   # 水平座標單位 0.5 m（相對分塊中心，int16）
YQ = 10.0  # 橋面高度單位 0.1 m


def write_tile(key):
    ix, iz = map(int, key.split('_'))
    c = np.array([OX + (ix + 0.5) * TS, OZ + (iz + 0.5) * TS])
    data = buckets[key]
    wl, npoly, polys = read_water(os.path.join(V01, f'r_{key}.bin'), *c)
    out = bytearray(struct.pack('<4sIII', b'RD02', len(data['lines']) + len(wl), npoly, len(data['piers'])))
    for kind, ends, pts in data['lines']:
        q = np.round((pts[:, :2] - c) * Q).astype('<i2')
        out += struct.pack('<BBH', kind, ends, len(q)) + q.tobytes()
        if kind & BRIDGE:
            out += np.round(pts[:, 2] * YQ).astype('<i2').tobytes()
            if len(q) % 2:
                out += b'\0\0'
    for w in wl:
        out += w
    for x, z, dx, dz, y, kind in data['piers']:
        out += struct.pack('<hhbbhBBH', round((x - c[0]) * Q), round((z - c[1]) * Q), round(dx * 127), round(dz * 127), round(y * YQ), kind, 0, 0)
    out += polys
    with open(os.path.join(OUT_DIR, f'r_{key}.bin'), 'wb') as f:
        f.write(out)
    return len(out)


total = sum(write_tile(k) for k in old['tiles'])
manifest = {
    'version': 2,
    'tiles': old['tiles'],
    'origin_x': OX, 'origin_z': OZ, 'tile_size_m': TS, 'unit_m': 1 / Q,
    'source': 'Overture Maps Foundation release 2026-12-16.0（transportation/segment、base/water），OpenStreetMap 衍生資料；橋面高度與橋墩位置為遊戲推估',
    'license': 'ODbL-1.0',
    'attribution': '© OpenStreetMap contributors；Overture Maps Foundation',
}
with open(os.path.join(OUT_DIR, 'manifest.json'), 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False, indent=1)
print('分塊', len(old['tiles']), '合計', round(total / 1048576, 2), 'MiB')
