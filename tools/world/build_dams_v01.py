#!/usr/bin/env python3
# 水庫大壩與攔河堰：壩體資料 public/world/dams_v01.json，並整理壩址附近的地形（分塊 v07、總覽網格 v07、world_layout_v15.json）
#
# 來源：
#   壩址：Overture Maps Foundation（release 2026-12-16.0）base/infrastructure 的 dam、weir 與 base/water，
#         範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#   主要水壩的型式與壩高：經濟部水利署「全國現有水庫壩堰統計」。
#   tools/world/data/dam_sites_v01.json：依上述資料人工整理的壩軸（遊戲座標）、型式與溢洪道路線。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_dams_v01.py <infrastructure.parquet> <water.parquet> <來源 world 資料夾> public/world
#   infrastructure.parquet：欄位 class, geometry
#   <來源 world 資料夾>：build_rivers_v01.py 的輸出（world_layout_v14.json、v06 分塊與 overview_v06.bin）
#   在 build_rivers_v01.py 之後、build_roads_v06.py 之前執行。
#
# 水平比例 0.5、垂直比例 0.8：壩軸長度取自地圖，壩高乘 0.8；上下游坡比因此約為實際的 0.6 倍。
#   1. 壩頂高＝水庫水位加上超高。土石壩範圍內的地形降到壩面以下，壩面往下延伸到地面。
#   2. 混凝土壩的下游沿最低的路線挖出河谷，直到自然地面低於河床；壩體兩端的地形不低於壩頂。
#      來源高程的格點是 50 m，峽谷段比實際淺，因此露出的壩面仍比官方壩高小。
#   3. 水面多邊形沒有貼到壩面的空隙補上，超出壩軸的部分切除（data/dam_water_v01.json，由道路腳本套用）。
#   4. 其餘的堰與固床工自動產生：只有低矮的堰體與白水。
#   壩頂高、坡比、閘門數量與挖掘範圍是推估值，不是實測。
import heapq, json, math, os, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
from scipy import ndimage as ndi
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon

INFRA, WATER, SRC, OUT = sys.argv[1:5]
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
SP = 50.0
AIRPORT, PORT = 7, 8
YSCALE = 0.8

STEP_M = 12.0                                   # 壩軸取樣間距
FREEBOARD = {'earth': 4.5, 'arch': 3.0, 'gravity': 3.0}
TOP_W = {'earth': 8.0, 'arch': 4.5, 'gravity': 5.0, 'barrage': 6.0, 'rubber': 3.0}
UP_M, DOWN_M = 1.5, 1.3                         # 土石壩上、下游坡（水平：垂直，遊戲座標）
FACE_M = {'arch': 0.12, 'gravity': 0.48}        # 混凝土壩下游面坡
COVER_M = 1.2                                   # 地形至少低於壩面多少
FOUND = 0.93                                    # 官方壩高含基礎開挖，露出的部分約占多少
BED_M = 26.0                                    # 挖出的河床半寬：至少涵蓋一個 50 m 格點
REAR_M = 72.0                                   # 壩軸上游這個範圍內的格點也要降低：一格的對角線，否則地形三角形會穿出壩面
NEAR_BED_M = 52.0                               # 壩腳附近的河床半寬：整格都要降到河床，往下游 90 m 內縮回 BED_M
MIN_LEN_M = 110.0                               # 混凝土壩的最短長度：50 m 的地形格做不出更窄的峽谷，較短的壩依中點放大（仍不超過實際長度）
MIN_FACE_M = 14.0                               # 沒有官方壩高時，壩頂至少高出下游河床多少
WALL = 1.5                                      # 挖出的河谷兩側坡度（垂直：水平）
REACH_M = 700.0                                 # 往下游尋找較低地面的距離
WEIR_MIN_M = 20.0
POOL_M = 130.0                                  # 攔河堰上游水平水面的長度
WEIR_H = 0.9                                    # 低堰高出河床多少

MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * 0.5
MZ = 110.574 * 1000 * 0.5
to_game = lambda g: shapely.transform(g, lambda a: np.column_stack(((a[:, 0] - 121.2328) * MX, 1380.0 + (25.0777 - a[:, 1]) * MZ)))
enc = lambda a: np.clip(np.round((a + 100.0) * 10.0), 0, 65535).astype('<u2')
dec = lambda a: a.astype(np.float32) / 10 - 100
r1 = lambda v: round(float(v), 1)

L = json.load(open(os.path.join(SRC, 'world_layout_v14.json'), encoding='utf-8'))
T = L['terrain']['tiles']
n, N = T['samples'], T['samples'] - 1
rows, cols = T['tile_rows'] * N + 1, T['tile_cols'] * N + 1
X0, Z0 = T['origin_x'], T['origin_z']
h = np.full((rows, cols), -60, np.float32)
c = np.zeros((rows, cols), np.uint8)
cells = lambda key: tuple(slice(i * N, i * N + n) for i in map(int, reversed(key.split('_'))))
for key in T['available']:
    raw = open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    s = cells(key)
    h[s] = dec(np.frombuffer(raw, '<u2', n * n).reshape(n, n))
    c[s] = np.frombuffer(raw, np.uint8, n * n, n * n * 2).reshape(n, n)
h0 = h.copy()
keep = ndi.binary_dilation((c == AIRPORT) | (c == PORT) | (h < 0), np.ones((3, 3), bool))


def ground(x, z, a=None):
    """地形高度：與畫面上的網格相同，以左下到右上的對角線切成兩個三角形"""
    a = h if a is None else a
    fx, fz = (np.asarray(x, float) - X0) / SP, (np.asarray(z, float) - Z0) / SP
    ix, iz = np.clip(np.floor(fx).astype(int), 0, cols - 2), np.clip(np.floor(fz).astype(int), 0, rows - 2)
    tx, tz = fx - ix, fz - iz
    p, q, r, t = a[iz, ix], a[iz, ix + 1], a[iz + 1, ix], a[iz + 1, ix + 1]
    return np.where(tx + tz <= 1, p + (q - p) * tx + (r - p) * tz, t + (r - t) * (1 - tx) + (q - t) * (1 - tz))


def window(x0, z0, x1, z1):
    """範圍內的格點：(切片, x, z)"""
    a, b = max(0, int((x0 - X0) / SP)), min(cols, int((x1 - X0) / SP) + 2)
    e, d = max(0, int((z0 - Z0) / SP)), min(rows, int((z1 - Z0) / SP) + 2)
    gx, gz = np.meshgrid(X0 + np.arange(a, b) * SP, Z0 + np.arange(e, d) * SP)
    return (slice(e, d), slice(a, b)), gx, gz


# ---- 來源圖徵 ----
t = pq.read_table(WATER, columns=['subtype', 'class', 'geometry'])
polys, poly_lake, streams = [], [], []
for s, k, g in zip(*(t.column(q).to_pylist() for q in ('subtype', 'class', 'geometry'))):
    if s not in ('water', 'river', 'canal', 'lake', 'reservoir', 'stream') or k in ('drain', 'ditch', 'wastewater', 'basin'):
        continue
    g = shapely.from_wkb(g)
    if g.geom_type in ('Polygon', 'MultiPolygon'):
        for q in shapely.get_parts(to_game(g)):
            polys.append(q if q.is_valid else q.buffer(0))
            poly_lake.append(s in ('lake', 'reservoir'))
    elif s == 'river':
        streams.extend(shapely.get_parts(to_game(g)))
ptree, stree = STRtree(polys), STRtree(streams)
LEVELS = json.load(open(os.path.join(DATA, 'lake_levels_v01.json'), encoding='utf-8'))
level_of = {}
for v in LEVELS:
    hit = [i for i in ptree.query(Point(v[0], v[1]), predicate='within') if poly_lake[i]]
    if hit:
        level_of[min(hit, key=lambda i: abs(polys[i].area - v[3]))] = v[2]
own = [l for l in L['landmarks'] if l.get('water_level_m') is not None]  # 已有專屬湖面的湖泊（日月潭）


def resample(a, step):
    """保留轉折點，每段再等分"""
    out = [a[0]]
    for p, q in zip(a, a[1:]):
        k = max(1, round(math.hypot(*(q - p)) / step))
        out += [p + (q - p) * i / k for i in range(1, k + 1)]
    return np.array(out)


def arc(a):
    """拱壩：以兩端與矢高最大的點決定圓弧"""
    u = (a[-1] - a[0]) / np.hypot(*(a[-1] - a[0]))
    off = (a - a[0]) @ np.array([-u[1], u[0]])
    m = a[np.abs(off).argmax()]
    (ax, az), (bx, bz), (cx, cz) = a[0], m, a[-1]
    d = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz))
    o = np.array([((ax**2 + az**2) * (bz - cz) + (bx**2 + bz**2) * (cz - az) + (cx**2 + cz**2) * (az - bz)) / d,
                  ((ax**2 + az**2) * (cx - bx) + (bx**2 + bz**2) * (ax - cx) + (cx**2 + cz**2) * (bx - ax)) / d])
    r = np.hypot(*(a[0] - o))
    t0, tm, t1 = (math.atan2(*(p - o)[::-1]) for p in (a[0], m, a[-1]))
    wrap = lambda v: (v + math.pi) % (2 * math.pi) - math.pi
    span = wrap(tm - t0) + wrap(t1 - tm)
    k = max(8, round(abs(span) * r / 6))
    return np.array([o + r * np.array([math.cos(t0 + span * i / k), math.sin(t0 + span * i / k)]) for i in range(k + 1)])


def normals(a):
    """各點指向上游側的單位向量（前進方向的左側）；轉折處取平均並保持寬度"""
    d = np.diff(a, axis=0)
    d /= np.hypot(*d.T)[:, None]
    m = np.column_stack([d[:, 1], -d[:, 0]])
    p, q = np.vstack([m[:1], m]), np.vstack([m, m[-1:]])
    s = p + q
    return s * np.minimum(2 / np.maximum((s**2).sum(1), 1e-6), 1.6 / np.maximum(np.hypot(*s.T), 1e-6))[:, None]


def project(a, gx, gz):
    """到壩軸的最近點：(沿軸距離（兩端外側延伸為負或超過全長）, 離軸距離（下游為正）)"""
    p, d = a[:-1], np.diff(a, axis=0)
    ln = np.hypot(*d.T)
    u = d / ln[:, None]
    s0 = np.r_[0, np.cumsum(ln)[:-1]]
    best = np.full(gx.shape, np.inf)
    S, D = np.zeros(gx.shape), np.zeros(gx.shape)
    for i in range(len(p)):
        rx, rz = gx - p[i, 0], gz - p[i, 1]
        q = rx * u[i, 0] + rz * u[i, 1]
        lo, hi = (-1e9 if i == 0 else 0), (1e9 if i == len(p) - 1 else ln[i])
        k = np.clip(q, lo, hi)
        side = rx * -u[i, 1] + rz * u[i, 0]
        e = np.hypot(q - k, side)
        m = e < best
        best = np.where(m, e, best)
        S, D = np.where(m, s0[i] + k, S), np.where(m, np.where(side >= 0, e, -e), D)
    return S, D


def descend(p, blocked):
    """由壩腳沿最低的路線往下游走到範圍內最低的格點：[(x, z, 自然高度)]"""
    s, gx, gz = window(p[0] - REACH_M, p[1] - REACH_M, p[0] + REACH_M, p[1] + REACH_M)
    a = h[s].astype(float)
    ok = ~blocked(gx, gz) & (np.hypot(gx - p[0], gz - p[1]) < REACH_M) & (a > 0)
    st = np.unravel_index(np.where(ok, np.hypot(gx - p[0], gz - p[1]), 1e9).argmin(), a.shape)
    cost, prev, todo = {st: 0.0}, {}, [(0.0, st)]
    while todo:
        w, k = heapq.heappop(todo)
        if w > cost[k]:
            continue
        for dr in (-1, 0, 1):
            for dq in (-1, 0, 1):
                j = (k[0] + dr, k[1] + dq)
                if j == k or not (0 <= j[0] < a.shape[0] and 0 <= j[1] < a.shape[1]) or not ok[j]:
                    continue
                v = w + math.hypot(dr, dq) * (1 + max(0.0, a[j] - a[ok].min()) ** 1.5)
                if v < cost.get(j, np.inf):
                    cost[j], prev[j] = v, k
                    heapq.heappush(todo, (v, j))
    end = min(cost, key=lambda k: a[k])
    path = [end]
    while path[-1] != st:
        path.append(prev[path[-1]])
    return [(gx[k], gz[k], a[k]) for k in reversed(path)]


def lower(s, cap):
    m = (cap < h[s]) & ~keep[s]
    h[s] = np.where(m, cap, h[s])
    return int(m.sum())


def pool(a, m, width, level, joint=30.0):
    """堰體上游的水平水面：壩軸往上游 width 公尺、落在河面多邊形內的部分"""
    b = Polygon([*a, *(a + m * width)[::-1]]).buffer(0)
    wet = shapely.union_all([polys[i] for i in ptree.query(b, predicate='intersects') if not poly_lake[i]]).buffer(0)
    near = Polygon([*a, *(a + m * joint)[::-1]]).buffer(0)     # 緊鄰堰體的部分填滿兩岸之間
    for q in shapely.get_parts(b.intersection(wet).union(near if wet.intersects(near) else Polygon()).simplify(1.0)):
        if isinstance(q, Polygon) and q.area > 150:
            pools.append([r1(level), [[r1(x), r1(z)] for x, z in q.exterior.coords[:-1]]])


SITES = json.load(open(os.path.join(DATA, 'dam_sites_v01.json'), encoding='utf-8'))
dams, fills, cuts, pools, done = [], [], [], [], []
for site in SITES:
    kind, H = site['kind'], (site['height_m'] or 0) * YSCALE
    a = np.array(site['axis'], float)
    a = arc(a) if kind == 'arch' else resample(a, STEP_M)
    if kind in ('arch', 'gravity'):
        size = float(np.hypot(*np.diff(a, axis=0).T).sum())
        a = a.mean(0) + (a - a.mean(0)) * min(2.0, max(1.0, MIN_LEN_M / size))
    line = LineString(a)
    done.append(line)
    # 1. 上游側：有水位的水庫在哪一邊；沒有水庫的看哪邊地形高
    nm = normals(a)
    vote = []
    for sg in (1, -1):
        near = {}
        for off in (12, 25, 40, 60):
            for p, m in zip(a, nm):
                for i in ptree.query(Point(p + m * sg * off), predicate='within'):
                    if i in level_of:
                        near[i] = near.get(i, 0) + 1
        far = [ground(*(p + m * sg * off)) for off in (80, 140, 200) for p, m in zip(a, nm)]
        vote.append((max(near.items(), key=lambda v: v[1]) if near else (None, 0), float(np.median(far))))
    up = 1 if (vote[0][0][1], vote[0][1]) >= (vote[1][0][1], vote[1][1]) else -1
    if vote[0][0][1] and vote[1][0][1]:
        up = 1 if vote[0][1] + (level_of[vote[0][0][0]] - level_of[vote[1][0][0]]) * 10 >= vote[1][1] else -1
    if up < 0:
        a, nm = a[::-1], normals(a[::-1])
    if site.get('shift'):        # 道路橋就在堰軸上：堰體移到道路上游
        a = a + nm * site['shift']
    lake = vote[0 if up > 0 else 1][0][0]
    length = LineString(a).length
    along = np.r_[0, np.cumsum(np.hypot(*np.diff(a, axis=0).T))]
    in_water = lambda pts, off: [any(True for _ in ptree.query(Point(p + m * off), predicate='within')) for p, m in pts]
    mid_p = a[len(a) // 2]
    big = next((l for l in own if math.hypot(mid_p[0] - l['x'], mid_p[1] - l['z']) < l.get('water_radius_m', 3000)
                and abs(float(ground(*mid_p)) - l['water_level_m']) < 30), None)
    if lake is not None:
        U = level_of[lake]
    elif big:
        U = big['water_level_m']
    else:
        U = float(np.percentile([ground(*(p + m * off)) for off in (30, 60) for p, m in zip(a, nm)], 40)) + 0.3
        # 水庫沒有水位資料（原本的地形高低不一）：由壩前的地形決定，整座水庫改為水平
        for i in ptree.query(LineString(a + nm * 40), predicate='intersects'):
            if poly_lake[i] and polys[i].area > 2000:
                lake = int(i)
                level_of[lake] = U
                # 湖底降到水面以下，水面才不會被地形蓋住
                ls, lx, lz = window(*polys[lake].bounds)
                lower(ls, np.where(shapely.contains_xy(polys[lake], lx, lz), U - 4.0, np.inf))
    rec = dict(id=site['id'], name=site['name'], kind=kind, level=r1(U), topW=TOP_W.get(kind, 0))
    for k in ('gates', 'thick'):
        if k in site:
            rec[k] = site[k]
    pad = 260 if kind == 'earth' else REACH_M + 60
    bx = LineString(a).bounds
    s, gx, gz = window(bx[0] - pad, bx[1] - pad, bx[2] + pad, bx[3] + pad)
    S, D = project(a, gx, gz)
    inside = np.maximum(np.maximum(-S, S - length), 0)      # 超出壩軸兩端多少
    mid = np.clip(np.abs(S / length * 2 - 1), 0, 1)
    changed = 0

    if kind == 'earth':
        crest = U + FREEBOARD[kind]
        hw = TOP_W[kind] / 2
        # 各測站的壩底：官方壩高依河谷形狀往兩端縮小，且不低於下游自然地面
        off = np.arange(20, DOWN_M * max(H, 20) + 70, 10.0)
        nat = np.array([ground(*(p[:, None] - m[:, None] * off)).min() for p, m in zip(a, nm)])
        nat = ndi.uniform_filter1d(nat, 3, mode='nearest')
        prof = 1 - np.abs(along / length * 2 - 1) ** 2.2
        base = np.maximum(crest - np.where(H > 0, H * FOUND, 1e3) * np.maximum(prof, 0.02), nat)
        base = np.minimum(base, crest - 1)
        b = np.interp(S, along, base)
        toe = hw + DOWN_M * (crest - b)
        down = crest - np.maximum(D - hw, 0) / DOWN_M - COVER_M
        upper = crest - np.maximum(-D - hw, 0) / UP_M - COVER_M
        cap = np.where((D >= 0) & (D < toe) & (inside == 0), down, np.where((D < 0) & (D > -hw - UP_M * 14) & (inside == 0), upper, np.inf))
        changed = lower(s, cap)
        # 兩端接到高於壩頂的地面
        ends = []
        for i, sg in ((0, -1), (-1, 1)):
            u = a[i] - a[i + (1 if i == 0 else -1)]
            u /= np.hypot(*u)
            k = next((d for d in range(6, 73, 6) if ground(*(a[i] + u * d)) > crest + 0.3), 72)
            ends.append(a[i] + u * k)
        a = np.vstack([ends[0], a, ends[1]])
        nm = normals(a)
        base = np.r_[crest - 1, base, crest - 1]
        rec.update(crest=r1(crest), up=UP_M, down=DOWN_M)
    elif kind in ('arch', 'gravity'):
        crest = U + FREEBOARD[kind]
        toe_m = 8 + FACE_M[kind] * max(H, 25)
        i = len(a) // 2
        start = a[i] - nm[i] * (toe_m + 25)
        side = lambda x, z: project(a, x, z)[1] < 15
        path = descend(start, side)
        low = min(v[2] for v in path)
        d = np.r_[0, np.cumsum([math.hypot(q[0] - p[0], q[1] - p[1]) for p, q in zip(path, path[1:])])]
        nat = np.minimum.accumulate([v[2] for v in path])
        # 河床：壩腳取自然地面與官方壩高兩者較高的，往下游以 1.2% 的坡度降到自然地面以下為止
        floor0 = max(crest - (H * FOUND if H else crest - low), low + 0.012 * d[-1])
        floor0 = min(floor0, crest - (H * FOUND if H else MIN_FACE_M) * 0.8)
        floor = np.maximum(floor0 - 0.012 * d, low)
        end = next((k for k in range(len(path)) if path[k][2] <= floor[k] + 0.5 and k > 1), len(path) - 1)
        px, pz, pf = np.array([start[0], *(v[0] for v in path[:end + 1])]), np.array([start[1], *(v[1] for v in path[:end + 1])]), np.r_[floor0, floor[:end + 1]]
        half = length * 0.16
        dense = resample(np.column_stack([px, pz]), 10.0)
        t_ = np.r_[0, np.cumsum(np.hypot(*np.diff(np.column_stack([px, pz]), axis=0).T))]
        td = np.r_[0, np.cumsum(np.hypot(*np.diff(dense, axis=0).T))]
        # 壩軸上游的格點取壩面正下方的高度：水庫底看不到，地形才不會在壩身兩側有高差
        f_ = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(a, axis=0).T))])
        rear = (D <= 0) & (D > -REAR_M) & (inside == 0)
        qx, qz = (np.where(rear, np.interp(S, f_, a[:, k]) - np.interp(S, f_, nm[:, k]) * 10, g) for k, g in ((0, gx), (1, gz)))
        cap = np.full(gx.shape, np.inf)
        for (x, z), f, b in zip(dense, np.interp(td, t_, pf), np.interp(td, [0, 90], [NEAR_BED_M, BED_M])):
            cap = np.minimum(cap, f + np.maximum(np.hypot(qx - x, qz - z) - b, 0) * WALL)
        cap = np.where((D > 0) | rear, cap, np.inf)
        # 壩軸前後一格內：V 形河谷，兩端升到壩頂
        valley = floor0 + (crest - floor0) * np.clip((np.abs(S - length / 2) - half * 0.4) / (length / 2 - half * 0.4), 0, 1) ** 1.15
        band = (D > -REAR_M) & (D < toe_m + 72) & (inside == 0)
        cap = np.where(band, np.minimum(cap, valley), cap)
        # 壩前屬於水庫的格點一律低於水面，兩端才不會冒出一條湖底
        if lake is not None:
            wet = shapely.contains_xy(polys[lake].buffer(15), gx, gz) & (D < -8) & (D > -170) & (inside < 40)
            cap = np.where(wet, np.minimum(cap, U - 3), cap)
        changed = lower(s, np.maximum(cap, floor0 - 12))
        # 兩端的山坡：一格以內略高於壩頂，再往外才逐漸升高，避免高出許多的格點把地形拉過壩頂
        side = (inside > 0) & (inside < 110) & (np.abs(D) < REAR_M)
        changed += lower(s, np.where(side, crest + 2 + np.maximum(inside - 36, 0) * 1.2, np.inf))
        rise = side & (inside < 75) & (np.abs(D) < 40) & ~keep[s] & (h[s] < crest + 2)
        h[s] = np.where(rise, crest + 2, h[s])
        # 河面比挖出的河谷寬時，貼在谷壁上的部分切除
        line_ = LineString(dense)
        for i in ptree.query(line_.buffer(40), predicate='intersects'):
            if poly_lake[i]:
                continue
            q = polys[i].representative_point()
            for v in shapely.get_parts(polys[i].intersection(line_.buffer(170, cap_style='flat')).difference(line_.buffer(40))):
                if isinstance(v, Polygon) and v.area > 100:
                    cuts.append([r1(q.x), r1(q.y), round(polys[i].area), [[r1(x), r1(z)] for x, z in v.simplify(0.5).exterior.coords[:-1]]])
        # 兩端埋進山坡
        ends = []
        for i in (0, -1):
            u = a[i] - a[i + (1 if i == 0 else -1)]
            u /= np.hypot(*u)
            ends.append(a[i] + u * 26)
        a = np.vstack([ends[0], a, ends[1]])
        nm = normals(a)
        off = np.arange(0, toe_m + 40, 5.0)
        foot = [min(float(ground(p[0] - m[0] * off, p[1] - m[1] * off).min()), crest - 2) - 3 for p, m in zip(a, nm)]
        rec.update(crest=r1(crest), down=FACE_M[kind], foot=[r1(v) for v in foot], floor=r1(floor0))
        print(f'   河谷：壩頂 {crest:.0f} 河床 {floor0:.0f}（自然最低 {low:.0f}，官方壩高換算 {H:.0f}）沿下游挖 {t_[-1]:.0f} m')
    elif kind in ('barrage', 'rubber'):
        core = [(p, m) for p, m, q in zip(a, nm, along) if 0.12 * length < q < 0.88 * length]
        v = np.array([ground(*(p - m * off)) for off in (40, 80, 120, 160, 200) for p, m in core])
        drop = max(1.2, min((site['height_m'] or 10) * YSCALE * 0.6, 12)) if kind == 'barrage' else 1.6
        lo = float(np.percentile(v, 15))
        DL = float(np.clip(lo, U - drop, U - 1.2))
        bank = [float(ground(*(p + (p - q) / np.hypot(*(p - q)) * 25))) for p, q in ((a[0], a[1]), (a[-1], a[-2]))]
        deck = max(U + (3.0 if kind == 'barrage' else 1.0), min(np.mean(bank) + 0.5, U + 6))
        # 堰體上下游各一格內的河床降到下游高程；上游的水面由水平的水池多邊形蓋住，不沿著河床傾斜
        # 林地的坡面執行期會再加上約 ±3 m 的細部起伏，多降一些，堰址才不會露出河床
        spare = np.where((c[s] == 4) | (c[s] == 5), 1.6, 0.6) if U > 40 else 0.6
        cap = np.where((D > -REAR_M) & (D < 130) & (inside < 60), DL - spare + inside * WALL + np.maximum(D - 80, 0) * 0.02, np.inf)
        cap = np.where((D <= -REAR_M) & (D > -POOL_M) & (inside == 0), U - 0.8, cap)
        changed = lower(s, cap)
        for rise, y in (((inside > 0) & (inside < 60) & (D > -POOL_M) & (D < 0), U + 0.8), ((inside > 0) & (inside < 60) & (np.abs(D) < 40), deck - 0.2)):
            h[s] = np.where(rise & ~keep[s] & (h[s] < y), y, h[s])
        rec.update(crest=r1(deck), tail=r1(DL))
        if lake is None:
            pool(a, nm, POOL_M, U)
        # 來源沒有下游河面的，補一段到河床高過水面為止的水平水面
        q = Point(a[len(a) // 2] - nm[len(a) // 2] * 40)
        if not any(not poly_lake[i] or i != lake for i in ptree.query(q, predicate='within')):
            # 寬度由堰體逐漸縮到 28 m，接上河道的線
            far = a - nm * 130
            low = far[int(np.argmin(ground(far[:, 0], far[:, 1])))]
            u = (a[-1] - a[0]) / np.hypot(*(a[-1] - a[0]))
            v = Polygon([*(a - nm), *(a[2:-2] - nm[2:-2] * 45)[::-1][:1], low + u * 14, low - u * 14, a[2] - nm[2] * 45]).buffer(0)
            pools.append([None, [[r1(x), r1(z)] for x, z in max(shapely.get_parts(v), key=lambda k: k.area).exterior.coords[:-1]]])
            print(f'   補上下游水面 {v.area:.0f} 平方公尺')
    if 'chute' in site:
        w = site['chute']['width']
        p = resample(np.array(site['chute']['path'], float), 8.0)
        m = normals(p)
        ld = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        g = np.array([max(float(ground(*(q + k * o))) for o in np.linspace(-w / 2, w / 2, 5)) for q, k in zip(p, m)])
        sill = U + 0.4 if not site['chute']['gates'] else U - 3.5
        end = float(min(g[-1], sill - 3))
        # 槽底：由堰頂到出口的直線與地形上緣取高者，由出口往回保持遞增；高過堰頂的地形挖除
        y = np.maximum(sill + (end - sill) * np.clip((ld - 14) / (ld[-1] - 14), 0, 1) ** 1.1, np.minimum(g + 0.6, sill))
        y = np.minimum.accumulate(np.maximum.accumulate(y[::-1])[::-1])
        cs, cd = project(p, gx, gz)
        near = (np.abs(cd) < w / 2 + 28) & (cs > -30) & (cs < ld[-1])
        changed += lower(s, np.where(near, np.interp(cs, ld, y) - 0.8 + np.maximum(np.abs(cd) - w / 2 - 4, 0) * 1.0, np.inf))
        rec['chute'] = dict(path=[[r1(q[0]), r1(q[1]), r1(v)] for q, v in zip(p, y)], width=w, gates=site['chute']['gates'], sill=r1(sill))
        if site['chute'].get('labyrinth'):
            rec['chute']['labyrinth'] = True
    if kind == 'earth':
        # 坡腳：坡面與地面相接的位置；溢洪道挖過之後才計算，槽邊的坡腳才接得到地面
        foot, toes = [], []
        for p, m, b in zip(a, nm, base):
            d = hw + np.arange(0, DOWN_M * (crest - b) + 90, 2.0)
            y = crest - (d - hw) / DOWN_M
            under = y < ground(p[0] - m[0] * d, p[1] - m[1] * d)
            i = len(d) - 1 - int(np.argmax(~under[::-1])) if (~under).any() else 0
            i = min(i + 2, len(d) - 1)
            foot.append(y[i] - 1.5)
            toes.append(d[i])
        rec.update(foot=[r1(v) for v in foot], toe=[round(float(v)) for v in toes])
    if kind != 'chute':
        rec['axis'] = [[r1(x), r1(z)] for x, z in a]
        # 2. 水面補到壩面、切除越過壩軸的部分
        strip = lambda d0, d1: Polygon([*(p + m * d0 for p, m in zip(a, nm)), *(p + m * d1 for p, m in zip(a[::-1], nm[::-1]))]).buffer(0)
        core = a if kind in ('barrage', 'rubber') else a[1:-1]
        nc = normals(core)
        band = lambda d0, d1: Polygon([*(p + m * d0 for p, m in zip(core, nc)), *(p + m * d1 for p, m in zip(core[::-1], nc[::-1]))]).buffer(0)
        for sg, near in ((1, 45), (-1, 45)) if kind in ('barrage', 'rubber') else ((1, 45),):
            b = band(0, near * sg)
            hit = [int(i) for i in ptree.query(b, predicate='intersects') if polys[i].area > 2000 and (kind in ('barrage', 'rubber') or i == lake)]
            if sg > 0 and lake is not None:
                hit = [lake] if lake in hit or polys[lake].distance(b) < 1 else hit
            for i in hit[:1] if hit else []:
                q = polys[i].representative_point()
                # 水面邊緣與補上的範圍之間的窄縫一併填滿，否則壩前會露出一條湖底
                zone = band(0, 170 * sg).buffer(45).difference(strip(0, -200))
                part = [v for v in shapely.get_parts(polys[i].union(b).buffer(20).buffer(-20).intersection(zone).union(b)) if v.intersects(b)]
                b = max(part, key=lambda v: v.area).simplify(1.0) if kind in ('arch', 'gravity') and part else b
                fills.append([r1(q.x), r1(q.y), round(polys[i].area), [[r1(x), r1(z)] for x, z in b.exterior.coords[:-1]]])
        if lake is not None:
            b = strip(0, -60 if kind != 'earth' else -30)
            q = polys[lake].representative_point()
            # 水庫多邊形跨過壩軸往下游延伸：下游的部分改用下游水位
            below = [v for v in shapely.get_parts(polys[lake].difference(LineString([a[0] + (a[0] - a[1]) * 1.5, *a, a[-1] + (a[-1] - a[-2]) * 1.5]).buffer(3))) if v.intersects(LineString(a[2:-2] - nm[2:-2] * 20)) and not v.intersects(LineString(a[2:-2] + nm[2:-2] * 20))]
            for v in below:
                if v.area > 2000 and 'tail' in rec:
                    b = b.union(v.buffer(4))
                    pools.append([rec['tail'], [[r1(x), r1(z)] for x, z in v.exterior.coords[:-1]]])
                    print(f'   壩軸下游的水面 {v.area:.0f} 平方公尺改為 {rec["tail"]}')
            cuts.append([r1(q.x), r1(q.y), round(polys[lake].area), [[r1(x), r1(z)] for x, z in b.exterior.coords[:-1]]])
    dams.append(rec)
    print(f"{site['name']} {kind} 上游={'左' if up > 0 else '右'} 水庫={'有' if lake is not None else '無'} 水位 {U:.1f} 壩頂 {rec.get('crest')} 長 {length:.0f} 壩腳 {min(rec['foot']) if 'foot' in rec else rec.get('tail')} 改動格點 {changed}", flush=True)

# ---- 其餘的堰與固床工 ----
weirs = []
near_done = shapely.union_all([d.buffer(110) for d in done])
t = pq.read_table(INFRA, columns=['class', 'geometry'])
for k, g in zip(t.column('class').to_pylist(), t.column('geometry').to_pylist()):
    if k not in ('dam', 'weir'):
        continue
    for g in shapely.get_parts(to_game(shapely.from_wkb(g))):
        if g.geom_type == 'Polygon':
            b = np.asarray(shapely.minimum_rotated_rectangle(g).exterior.coords)
            e = [math.hypot(*(b[i + 1] - b[i])) for i in (0, 1)]
            i = int(np.argmax(e))
            if e[i] < WEIR_MIN_M or e[1 - i] > e[i] * 0.5:
                continue
            g = LineString([(b[i] + b[(i + 3) % 4]) / 2, (b[i + 1] + b[i + 2]) / 2])
        if g.geom_type != 'LineString' or g.length < WEIR_MIN_M or g.intersects(near_done):
            continue
        x0, z0, x1, z1 = g.bounds
        if not (X0 + 100 < x0 and x1 < X0 + (cols - 1) * SP - 100 and Z0 + 100 < z0 and z1 < Z0 + (rows - 1) * SP - 100):
            continue
        g = g.simplify(2.0)
        p = resample(np.asarray(g.coords)[:, :2], 10.0)
        wet = np.array([any(not poly_lake[i] for i in ptree.query(Point(q), predicate='within')) for q in p])
        river = wet.mean() > 0.4 or any(streams[i].crosses(g) for i in stree.query(g, predicate='intersects'))
        if not river or (ground(p[:, 0], p[:, 1]) < 0.5).any():
            continue
        if wet.mean() > 0.4:          # 兩端伸進岸上的部分裁掉，只留一個取樣間距接岸
            k = np.flatnonzero(wet)
            i, j = max(k[0] - 1, 0), min(k[-1] + 2, len(p))
            p, wet = p[i:j], wet[i:j]
            if len(p) < 3:
                continue
        m = normals(p)
        up = np.median(ground(*(p + m * 70).T)) - np.median(ground(*(p - m * 70).T))
        if up < 0:
            p, m = p[::-1], normals(p[::-1])
        y = ground(p[:, 0], p[:, 1])
        base = float(np.percentile(y[wet if wet.mean() > 0.4 else slice(None)], 30))
        q = np.asarray(LineString(p).simplify(1.0).coords)
        below = ground(*(p - m * 8).T)
        tail = min(float(np.median(below[wet] if wet.mean() > 0.4 else below)), base) + 0.35      # 下游水面的大約高度
        weirs.append([r1(base + WEIR_H), r1(min(y.min(), float(ground(*(p - m * 14).T).min())) - 0.8), r1(tail), *(r1(v) for v in q.reshape(-1))])
        pool(p, m, 45.0, base + WEIR_H - 0.25, 5.0)
print('其餘堰體', len(weirs), '合計長度', round(sum(LineString(np.reshape(w[3:], (-1, 2))).length for w in weirs)), 'm', flush=True)

# ---- 水位：補上原本沒有的；地形降低後，壩下游的水池跟著降低 ----
shapely.prepare(polys)
moved = 0
low = (h0 - h) > 4
for i in np.flatnonzero(poly_lake):
    x0, z0, x1, z1 = polys[i].bounds
    s, gx, gz = window(x0 - SP, z0 - SP, x1, z1)
    if polys[i].area > 60000 or not low[s].any():
        continue
    pts = np.asarray(polys[i].exterior.segmentize(8.0).coords)[:, :2]
    y0, y1 = float(np.median(ground(pts[:, 0], pts[:, 1], h0))), float(np.median(ground(pts[:, 0], pts[:, 1])))
    if y0 - y1 > 3:
        level_of[i] = float(np.percentile(ground(pts[:, 0], pts[:, 1]), 25)) + 1.0
        moved += 1
        print(f'   水池水位 {y0:.0f} → {level_of[i]:.0f}（{polys[i].area:.0f} 平方公尺）')
with open(os.path.join(DATA, 'lake_levels_v02.json'), 'w', encoding='utf-8') as f:
    row = lambda i: json.dumps([*(r1(v) for v in polys[i].representative_point().coords[0]), r1(level_of[i]), round(polys[i].area)])
    f.write('[\n' + ',\n'.join(row(i) for i in sorted(level_of)) + '\n]\n')
print('水位', len(level_of), '處，降低', moved, flush=True)

# ---- 輸出 ----
with open(os.path.join(OUT, 'dams_v01.json'), 'w', encoding='utf-8') as f:
    q = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    f.write('{"version":"dams_v01",\n"dams":[\n' + ',\n'.join(map(q, dams)) + '\n],\n"weirs":[\n' + ',\n'.join(map(q, weirs)) + '\n]}\n')
with open(os.path.join(DATA, 'dam_water_v01.json'), 'w', encoding='utf-8') as f:
    q = lambda v: '[\n' + ',\n'.join(json.dumps(r, separators=(',', ':')) for r in v) + '\n]'
    f.write('{"fill":' + q(fills) + ',\n"cut":' + q(cuts) + ',\n"pool":' + q(pools) + '}\n')
dst = os.path.join(OUT, 'v07', 'tiles')
os.makedirs(dst, exist_ok=True)
e = enc(h)
changed = 0
for key in T['available']:
    s = cells(key)
    data = np.ascontiguousarray(e[s]).tobytes() + np.ascontiguousarray(c[s]).tobytes()
    changed += data != open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    with open(os.path.join(dst, f't_{key}.bin'), 'wb') as f:
        f.write(data)
print('分塊', len(T['available']), '內容改變', changed, '格點', int((np.abs(h - h0) > 0.05).sum()), flush=True)
O = L['terrain']['overview']
raw = open(os.path.join(SRC, O['file']), 'rb').read()
m = O['rows'] * O['cols']
ov = np.frombuffer(raw, '<u2', m).reshape(O['rows'], O['cols']).copy()
diff = (h != h0)[::10, ::10]
ov[diff] = e[::10, ::10][diff]
with open(os.path.join(OUT, 'overview_v07.bin'), 'wb') as f:
    f.write(ov.tobytes() + raw[m * 2:])
L['version'] = 'world_layout_v15'
L['generated'] = '2026-12-24'
T['path'] = 'v07/tiles/'
O['file'] = 'overview_v07.bin'
L['source']['dams'] = '壩址：Overture Maps release 2026-12-16.0 base/infrastructure（OpenStreetMap 衍生，ODbL-1.0）；型式與壩高：經濟部水利署「全國現有水庫壩堰統計」；壩頂高、坡比與壩址地形為推估值（tools/world/build_dams_v01.py）'
with open(os.path.join(OUT, 'world_layout_v15.json'), 'w', encoding='utf-8') as f:
    json.dump(L, f, ensure_ascii=False, indent=1)
if os.environ.get('DAM_DEBUG'):
    np.savez_compressed('/tmp/world7.npz', h=h, c=c)
