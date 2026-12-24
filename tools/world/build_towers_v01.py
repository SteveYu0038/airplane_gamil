#!/usr/bin/env python3
# 高塔、纜車、摩天輪與雲霄飛車（world/towers_v01.json）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）
#       base/infrastructure（通訊塔、水塔、筒倉、雷達、觀景塔、纜車路線與車站、雲霄飛車軌道；OpenStreetMap，ODbL-1.0，© OpenStreetMap contributors）
#       buildings/building（氣象雷達站、纜車站、商場與煙囪的位置；OpenStreetMap，ODbL-1.0）
#       摩天輪的高度、直徑與車廂數：見 docs/towers-r6zf.md 的來源表
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件；須在 build_sports_v01.py 之後執行）：
#   python3 -I tools/world/build_towers_v01.py <infrastructure.parquet> <buildings.parquet> <public/world>
#
# 內容：
#   1. 高塔：種類依圖資的構造標示，沒有標示者依周圍環境推估；高度大多為推估，並受機場進場面限制。
#   2. 纜車：沿實際路線設塔柱，塔高由地形求得，鋼索離地至少 13 m；車廂間距與速度為遊戲設定。
#   3. 雲霄飛車：平面為實際軌道，高低起伏為推估。
#   4. 軍用雷達與發射站不納入，只保留氣象、航管與學術用途者。
import json, math, os, re, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.geometry import LineString, Point

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rail_lines import ROAD_W, railways, tile_lines  # noqa: E402
from site_common import PORT, facility_items, frames, rect_at, rng_of, sample, site_shapes, station_rings, tiled_shapes  # noqa: E402

INFRA, BLD, OUT = sys.argv[1:]
L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
# 種類（與 src/scene/towers/towerData.ts 的 TowerKind 一致）
LATTICE, GUYED, MONO, RADAR, WATER, SILO, LOOKOUT, STACK = range(110, 118)
NAMES = {LATTICE: '自立式鐵塔', GUYED: '拉索式天線塔', MONO: '單管塔', RADAR: '雷達', WATER: '水塔', SILO: '筒倉', LOOKOUT: '觀景塔', STACK: '煙囪'}
ROOF = 1

t = pq.read_table(INFRA, columns=['class', 'geometry', 'source_tags'])
cls = np.array([c or '' for c in t.column('class').to_pylist()])
keep = np.nonzero(np.isin(cls, ('communication_tower', 'mobile_phone_tower', 'water_tower', 'silo', 'radar', 'observation', 'watchtower', 'gondola', 'cable_car', 'aerialway_station', 'roller_coaster')))[0]
geo = dict(zip(keep, shapely.from_wkb(t.column('geometry').take(keep).to_numpy(zero_copy_only=False))))
tag = dict(zip(keep, (dict(v or []) for v in t.column('source_tags').take(keep).to_pylist())))
b = pq.read_table(BLD, columns=['class', 'geometry', 'names', 'height'])
bname = [(n or {}).get('primary') or '' for n in b.column('names').to_pylist()]
hit = [i for i, n in enumerate(bname) if re.search('氣象雷達站|降雨雷達站|航路雷達站|松山雷達站|纜車.*站|煙囪|夢時代購物中心|義大世界購物廣場|天空之夢摩天輪|射日塔', n)]
bgeo = dict(zip(hit, shapely.from_wkb(b.column('geometry').take(hit).to_numpy(zero_copy_only=False))))
btall = dict(zip(hit, b.column('height').take(hit).to_pylist()))

taken = [g for q in ('power_sites_v02.bin', 'power_plants_v01.bin') for g in site_shapes(os.path.join(OUT, q))] + list(station_rings(OUT)) + list(tiled_shapes(OUT, 'temples/v01'))
large = list(facility_items(OUT))
large_tree = STRtree([q for q, _ in large])
taken_tree = STRtree(taken)
ways = [(ROAD_W[k], g) for k, bridge, g in tile_lines(OUT, ROAD_W)] + list(railways(OUT))
way_tree = STRtree([g for _, g in ways])
marks = STRtree([Point(m['x'], m['z']) for m in L['landmarks']])


def metres(v):
    """圖資的高度標示（可能是英呎）；離譜的值視為誤植"""
    m = re.match(r"([\d.]+)\s*('|ft)?", v or '')
    h = float(m[1]) * (0.3048 if m[2] else 1) if m else 0
    return h if 3 <= h <= 200 else 0


def clear(c, r):
    """離道路、鐵路與既有設施夠遠；不夠時在 24 m 內找空處，找不到回傳 None"""
    for k in range(25):
        q = Point(c[0] + 1.0 * k * math.cos(k * 2.4), c[1] + 1.0 * k * math.sin(k * 2.4)).buffer(r)
        if any(ways[j][1].distance(q) < ways[j][0] / 2 + 0.5 for j in way_tree.query(q, predicate='dwithin', distance=7)):
            continue
        if len(taken_tree.query(q, predicate='intersects')) or len(large_tree.query(q, predicate='intersects')) or any(q.intersects(p) for p in built):
            continue
        built.append(q)
        return q.centroid.x, q.centroid.y
    return None


built = []
items = []      # (種類, x, z, 寬, 深, 高, 角度, 亂數, 旗標, 屋頂高程或 None)
ropes, coasters = [], []
where = {}      # 建物名稱 → 遊戲座標的外形


def add(kind, c, w, d, h, a=0.0, r=None):
    """設施落在大型建物上時改為屋頂設施，否則找一處空地"""
    on = [large[j] for j in large_tree.query(Point(c), predicate='intersects')]
    seed = rng_of(*c, 7)
    if on and kind != STACK:
        if kind in (LATTICE, MONO, GUYED):
            items.append((LATTICE, *c, min(w, 2.6), min(w, 2.6), min(h, 12 + 10 * seed), a, seed, ROOF, on[0][1]))
        elif kind == RADAR:
            items.append((RADAR, *c, min(w, 5.0), d, 4.0, a, seed, ROOF, on[0][1]))
        return
    q = clear(c, r or max(w, d) * 0.6)
    if q:
        items.append((kind, *q, w, d, h, a, seed, 0, None))


def box_of(g):
    """外接矩形：中心、長、寬、角度"""
    e = np.asarray(shapely.oriented_envelope(g).exterior.coords)[:4] if g.area > 0 else np.repeat([np.asarray(g.centroid.coords[0])], 4, 0)
    u, v = e[1] - e[0], e[2] - e[1]
    if np.hypot(*u) < np.hypot(*v):
        u, v = v, u
    return e.mean(0), float(np.hypot(*u)), float(np.hypot(*v)), math.atan2(u[1], u[0])


def spread(c, gap, done):
    """同一處的多筆標示只取一座"""
    if any(math.hypot(c[0] - p[0], c[1] - p[1]) < gap for p in done):
        return False
    done.append(c)
    return True


for fid, scale, proj, bounds in frames(L):
    inside = lambda g: bounds[0] < g.centroid.x < bounds[2] and bounds[1] < g.centroid.y < bounds[3]
    here = [(cls[i], shapely.transform(geo[i], proj), tag[i]) for i in keep if inside(geo[i])]
    for i in hit:
        if inside(bgeo[i]):
            where[bname[i]] = (shapely.transform(bgeo[i], proj), btall[i] or 0)
    done = {}
    for c, g, tags in here:
        p = g.centroid.coords[0]
        r = [rng_of(*p, j) for j in range(1, 7)]
        size = math.sqrt(g.area)
        how = tags.get('tower:construction', '')
        if c in ('communication_tower', 'mobile_phone_tower'):
            if not spread(p, 14, done.setdefault('mast', [])) or tags.get('mimics') or 'concealed' in how:
                continue
            tall = metres(tags.get('height'))
            if how == 'dish':
                continue
            if 'guyed' in how:
                add(GUYED, p, 1.6, 1.6, tall or 60 + 45 * r[0], r[1] * 6.28, 3)
            elif c == 'mobile_phone_tower' or how in ('pole', 'mast'):
                add(MONO if r[2] < 0.7 or how in ('pole', 'mast') else LATTICE, p, 1.2 if r[2] < 0.7 else 3, 1.2, max(16, tall) if tall else 20 + 14 * r[0], r[1] * 6.28)
            else:
                h = max(18, tall) if tall else 32 + 30 * r[0] ** 1.5
                add(LATTICE, p, h * 0.13 + 1.2, h * 0.13 + 1.2, h, r[1] * 6.28)
        elif c == 'water_tower' and spread(p, 12, done.setdefault('water', [])):
            w = float(np.clip(size if size > 0 else 6 + 5 * r[0], 4.5, 15))
            add(WATER, p, w, w, metres(tags.get('height')) or w * 0.9 + 12 + 10 * r[1], r[2] * 6.28)
        elif c == 'silo' and spread(p, 6, done.setdefault('silo', [])):
            o, w, d, a = box_of(g)
            w, d = max(4.5, w), max(4.5, d)
            if w < 70 and w * d < 1800:
                add(SILO, o, w, d, min(30, 9 + 1.1 * min(w, d) + 7 * r[0]), a)
        elif c in ('observation', 'watchtower') and spread(p, 20, done.setdefault('view', [])):
            if where.get('射日塔') and where['射日塔'][0].distance(Point(p)) < 30:
                add(LOOKOUT, p, 13, 13, 62, r[1] * 6.28)
            else:
                add(LOOKOUT, p, float(np.clip(size, 4, 9)), float(np.clip(size, 4, 9)), metres(tags.get('height')) or (9 if c == 'watchtower' else 13) + 8 * r[0], r[1] * 6.28)

    # ---- 纜車 ----
    halts = [shapely.transform(geo[i], proj).centroid for i in keep if cls[i] == 'aerialway_station' and inside(geo[i])] + [q.centroid for n, (q, _) in where.items() if '纜車' in n]
    for c, g, tags in here:
        if c not in ('gondola', 'cable_car') or g.geom_type != 'LineString' or g.length < 100:
            continue
        s = sorted({0.0, g.length} | {g.project(q) for q in halts if g.distance(q) < 25})
        s = [v for k, v in enumerate(s) if k == 0 or v - s[k - 1] > 40]
        s[-1] = g.length
        # 塔柱：路線的轉折點，太長的跨距再等分；離車站 22 m 內不設
        jig = c == 'cable_car'
        at = [] if jig else [g.project(Point(q)) for q in g.coords[1:-1]]
        at = sorted(v for v in at if min(abs(v - q) for q in s) > 22)
        at = [v for k, v in enumerate(at) if k == 0 or v - at[k - 1] > 24]
        full = sorted([*s, *at])
        if not jig:
            full = sorted({*full, *(p + (q - p) * m / n for p, q in zip(full, full[1:]) for n in [math.ceil((q - p) / 105)] for m in range(1, n))})
        ropes.append({'line': g, 'stops': s, 'at': full, 'jig': jig})

    # ---- 雲霄飛車 ----
    # 同一座飛車在圖資中分成許多段：由最長的一段開始，把端點相接的段落接成一圈
    left = [np.asarray(g.coords) for c, g, _ in here if c == 'roller_coaster' and g.geom_type == 'LineString']
    while left:
        left.sort(key=lambda c: LineString(c).length)
        ring = left.pop()
        while left and np.hypot(*(ring[0] - ring[-1])) > 1:
            k, back = min(((k, e) for k in range(len(left)) for e in (0, 1)), key=lambda q: np.hypot(*(left[q[0]][-q[1]] - ring[-1])))
            if np.hypot(*(left[k][-back] - ring[-1])) > 7 * scale:
                break
            c = left.pop(k)
            ring = np.vstack((ring, c[::-1] if back else c))
        size = LineString(ring).length
        if size > 100 * scale and np.hypot(*(ring[0] - ring[-1])) < 0.45 * size:
            m = ring.mean(0)
            # 本島平面為實際的一半，放大一些才容得下軌道
            coasters.append(LineString(m + (ring - m) * (1.4 if scale < 1 else 1)))

# ---- 雷達、煙囪與摩天輪：有名稱的建物 ----
for n, (g, tall) in where.items():
    o, w, d, a = box_of(g)
    if '雷達站' in n:
        # 塔樓寬、天線罩直徑、塔高
        big = '氣象' in n
        add(RADAR, o, float(np.clip(d, 7, 13)), 11.5 if big else 7.5, 24 if big else 16, a)
    elif '煙囪' in n and tall:
        add(STACK, o, tall * 0.075, tall * 0.075, tall, a)
for lon, lat in ((121.7813, 25.0713),):
    # 五分山氣象雷達站在圖資中只有一點
    add(RADAR, (float((lon - 121.2328) * 111320 * math.cos(math.radians(24.6)) * 0.5), 1380 + (25.0777 - lat) * 55287), 12.0, 11.5, 22, 0.4)

def mall(name):
    """商場屋頂：取與外形重疊最多的大型建物"""
    g = where[name][0].buffer(0)
    q = max((large[j][0] for j in large_tree.query(g, predicate='intersects')), key=lambda q: q.intersection(g).area, default=g)
    return box_of(q)


# 摩天輪：位置、直徑、總高、車廂數（來源見說明文件）；屋頂上的以商場樓高為基準
PARK = lambda lon, lat: ((lon - 121.2328) * 111320 * math.cos(math.radians(24.6)) * 0.5, 1380 + (25.0777 - lat) * 55287)
wheels = [
    (box_of(where['天空之夢摩天輪'][0]), 116, 126, 60, 0),
    (mall('義大世界購物廣場'), 80, 120, 40, 1),
    (mall('夢時代購物中心'), 50, 102.5, 36, 2),
    ((np.array(PARK(120.5772, 23.6178)), 0, 0, 0.5), 80, 88, 50, 3),
]

# ---- 地面高度 ----
pts = [(q[1] + dx, q[2] + dz) for q in items for dx, dz in ((0, 0), (q[3] / 2, 0), (-q[3] / 2, 0), (0, q[4] / 2), (0, -q[4] / 2))]
# 拉索塔的三處錨座：離塔 0.34 倍塔高、相隔 120°（與 src/scene/towers/towerData.ts 的 guyAnchors 一致）
anchors = {}
for n, q in enumerate(items):
    if q[0] == GUYED:
        anchors[n] = len(pts)
        pts += [(q[1] + 0.34 * q[5] * math.cos(q[6] + k * math.tau / 3), q[2] + 0.34 * q[5] * math.sin(q[6] + k * math.tau / 3)) for k in range(3)]
STEP = 6.0
for r in ropes:
    r['s'] = np.linspace(0, r['line'].length, max(2, math.ceil(r['line'].length / STEP) + 1))
    r['from'] = len(pts)
    pts += [r['line'].interpolate(v).coords[0] for v in r['s']]
tracks = []


def round_track(p):
    """圖資的段落相接處常有折角：把轉彎半徑不到 2.8 公尺的地方磨圓，再以等距重新取點"""
    n = len(p)
    for _ in range(600):
        a, b = p - np.roll(p, 1, 0), np.roll(p, -1, 0) - p
        turn = np.abs(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(1)))
        tight = turn / np.maximum(0.5, (np.hypot(*a.T) + np.hypot(*b.T)) / 2) > 1 / 2.8
        if not tight.any():
            break
        k = np.convolve(np.concatenate((tight[-2:], tight, tight[:2])), np.ones(5), 'valid') > 0
        p = np.where(k[:, None], (np.roll(p, 1, 0) + 2 * p + np.roll(p, -1, 0)) / 4, p)
        p = np.array([LineString(np.vstack((p, p[:1]))).interpolate(i / n, normalized=True).coords[0] for i in range(n)]) if _ % 20 == 19 else p
    return p


# 範圍重疊的兩座只留較長的一座
coasters.sort(key=lambda g: -g.length)
coasters = [g for k, g in enumerate(coasters) if not any(g.convex_hull.intersection(q.convex_hull).area > 0.2 * g.convex_hull.area for q in coasters[:k])]
for g in coasters:
    c = np.asarray(g.coords)
    c = c if np.hypot(*(c[0] - c[-1])) < 0.5 else np.vstack((c, c[:1]))
    # 每 2.5 m 一點，轉角以移動平均磨圓
    ring = LineString(c)
    m = max(24, round(ring.length / 2.5))
    p = np.array([ring.interpolate(i / m, normalized=True).coords[0] for i in range(m)])
    for _ in range(3):
        p = (np.roll(p, 1, 0) + p * 2 + np.roll(p, -1, 0)) / 4
    p = round_track(p)
    tracks.append((p, len(pts)))
    pts += [tuple(q) for q in p]
wheel_from = len(pts)
pts += [tuple(w[0][0]) for w in wheels]
hh, bad, cover, ceil = sample(np.array(pts))

out = {'version': 'v01', 'items': [], 'ropes': [], 'coasters': [], 'wheels': []}
f1 = lambda v: round(float(v), 1)
f2 = lambda v: round(float(v), 2)
lost = {}
for n, (k, x, z, w, d, h, a, seed, flags, roof) in enumerate(items):
    g = hh[n * 5:n * 5 + 5]
    y, low = (roof, 0.0) if roof is not None else (float(g.max()), float(g.max() - g.min()))
    top = ceil[n * 5]
    if bad[n * 5:n * 5 + 5].any() or cover[n * 5] == PORT and k != SILO or g.min() < 0.4 or low > 7 or y + h * 0.55 > top or len(marks.query(Point(x, z), predicate='dwithin', distance=40)):
        lost[k] = lost.get(k, 0) + 1
        continue
    row = [k, f1(x), f1(z), f2(y), f1(w), f1(d), f1(min(h, top - y)), f2(a % (2 * math.pi)), f2(seed), f1(low), flags]
    out['items'].append(row + [[f1(v) for v in hh[anchors[n]:anchors[n] + 3]]] if n in anchors else row)

SAG_K = 7600.0      # 垂度＝跨距² ÷ 此值
for r in ropes:
    s, g = r['s'], hh[r['from']:r['from'] + len(r['s'])]
    at = r['at']
    ground = np.interp(at, s, g)
    stop = np.array([min(abs(v - q) for q in r['stops']) < 0.5 for v in at])
    high = np.where(stop, 5.5, 13.0)
    # 鋼索離地：車站旁 5.5 m，向外 35 m 內增加到 13 m
    near = np.min([np.abs(s - q) for q in r['stops']], axis=0)
    need = g + 5.3 + 7.7 * np.clip((near - 6) / 32, 0, 1)
    for _ in range(400):
        moved = False
        for i in range(len(at) - 1):
            m = (s > at[i]) & (s < at[i + 1])
            if not m.any():
                continue
            u = (s[m] - at[i]) / (at[i + 1] - at[i])
            rope = (ground[i] + high[i]) * (1 - u) + (ground[i + 1] + high[i + 1]) * u - 4 * u * (1 - u) * (at[i + 1] - at[i]) ** 2 / SAG_K
            miss = need[m] - rope
            j = int(np.argmax(miss))
            if miss[j] > 0.05:
                for e, k in ((i, 1 - u[j]), (i + 1, u[j])):
                    if not stop[e] and high[e] < 48:
                        high[e] += miss[j] * max(0.25, k)
                        moved = True
        if not moved:
            break
    p = np.array([r['line'].interpolate(v).coords[0] for v in at])
    out['ropes'].append({'jig': int(r['jig']), 'p': [[f1(x), f1(z), f2(y), f1(h), int(k)] for (x, z), y, h, k in zip(p, ground, high, stop)]})
    print('纜車', round(r['line'].length), 'm', '車站', len(r['stops']), '塔柱', int((~stop).sum()), '塔高', np.round(high[~stop]).astype(int).tolist(), '禁建', int(bad[r['from']:r['from'] + len(s)].sum()))

for p, o in tracks:
    g = hh[o:o + len(p)]
    if bad[o:o + len(p)].any() or g.min() < 0.4 or g.max() - g.min() > 16:
        print('雲霄飛車略過', p[0].round(), g.min().round(1), g.max().round(1))
        continue
    n = len(p)
    run = np.hypot(*np.diff(np.vstack((p, p[:1])), axis=0).T).sum()
    H = float(np.clip(run * 0.16, 7, 27))
    # 起伏：月台、爬升段、俯衝後一峰比一峰低，最後回到月台
    key = [(0, 2.2), (0.07, 2.2), (0.25, H), (0.33, 2.4), (0.43, H * 0.70), (0.51, 2.6), (0.61, H * 0.50), (0.69, 2.6), (0.78, H * 0.34), (0.87, 2.6), (0.94, 2.2), (1, 2.2)]
    i = np.arange(n) / n
    k = np.searchsorted([q[0] for q in key], i, side='right') - 1
    a, c = np.array([key[j] for j in k]), np.array([key[j + 1] for j in k])
    e = (i - a[:, 0]) / (c[:, 0] - a[:, 0])
    ring = lambda v, m: np.concatenate((v[-m:], v, v[:m]))
    smooth = lambda v, m: np.convolve(ring(v, m), np.hanning(2 * m + 3)[1:-1] / np.hanning(2 * m + 3)[1:-1].sum(), 'valid')
    # 基準面為附近地面的上緣，磨平後軌道不隨地面的小起伏抖動
    base = smooth(np.max([np.roll(g, q) for q in range(-6, 7)], axis=0), 8)
    y = smooth(base + a[:, 1] + (c[:, 1] - a[:, 1]) * (3 * e ** 2 - 2 * e ** 3), 3)
    # 軌道上下交會處至少相隔 3.6 公尺：把其中一段平緩抬高；月台與爬升段起點維持原高
    apart = np.abs(np.arange(n)[:, None] - np.arange(n))
    near = (np.hypot(*(p[:, None] - p[None]).transpose(2, 0, 1)) < 3.0) & (np.minimum(apart, n - apart) > 7)
    low = (i < 0.10) | (i > 0.92)
    for _ in range(60):
        miss = np.where(near, 3.6 - np.abs(y[:, None] - y[None]), 0)
        u, v = np.unravel_index(int(np.argmax(miss)), miss.shape)
        if miss[u, v] < 0.1:
            break
        if (low[u], -y[u]) > (low[v], -y[v]):
            u, v = v, u
        far = np.minimum(np.abs(np.arange(n) - u), n - np.abs(np.arange(n) - u))
        y += (3.7 - (y[u] - y[v])) * np.where(far < 12, np.cos(far / 12 * math.pi / 2) ** 2, 0)
    y = np.maximum(y, g + 1.8)
    print('軌道交會最小間距', round(float(np.abs(y[:, None] - y[None])[near].min()), 1) if near.any() else '無交會', '最大坡度', round(math.degrees(math.atan(np.abs(np.roll(y, -1) - y).max() / (run / n)))))
    out['coasters'].append([[f1(q[0]), f2(v), f1(q[1]), f2(b)] for q, v, b in zip(p, y, g)])
    print('雲霄飛車', p[0].round(), f'{run:.0f} m 高 {H:.0f}')

for n, ((o, w, d, a), dia, total, cabins, style) in enumerate(wheels):
    on = [large[j] for j in large_tree.query(Point(o), predicate='intersects')]
    y, no = float(hh[wheel_from + n]), bad[wheel_from + n]
    roof = on[0][1] if on else y
    # 屋頂上的摩天輪：商場的樓高若低於實際，摩天輪跟著降低，支架才不會過長
    hub = min(y + total - dia / 2, roof + dia / 2 + (14 if on else 10))
    out['wheels'].append({'x': f1(o[0]), 'z': f1(o[1]), 'y': f2(roof), 'hub': f2(hub), 'r': dia / 2, 'n': cabins, 'a': f2(a % math.pi), 'style': style})
    print('摩天輪', o.round(), '地面', f1(y), '屋頂', f1(roof), '輪心', f1(hub), '禁建', bool(no), '限高', ceil[wheel_from + n].round())

json.dump(out, open(os.path.join(OUT, 'towers_v01.json'), 'w', encoding='utf-8'), separators=(',', ':'))
print('、'.join(f"{NAMES[k]} {sum(1 for q in out['items'] if q[0] == k)}" for k in NAMES), '剔除', {NAMES[k]: n for k, n in lost.items()})
print(round(os.path.getsize(os.path.join(OUT, 'towers_v01.json')) / 1024), 'KiB')
