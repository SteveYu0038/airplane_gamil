#!/usr/bin/env python3
# 變電所（world/power_sites_v02.bin）：整地平台、圍牆、開關場、變壓器與控制大樓的配置
# v02：地形改為 v08（發電廠廠區整平）後重建，內容與 v01 相同。
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/infrastructure，class = substation，
#       只採用來源為 OpenStreetMap 的圖徵（ODbL-1.0，© OpenStreetMap contributors）；
#       範圍內的建物輪廓取自 buildings/building，來源為 OpenStreetMap 與
#       Shi 等人（2023），Zenodo，doi:10.5281/zenodo.8174931（CC BY 4.0）。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_power_sites_v02.py <infrastructure.parquet> <buildings.parquet> <public/world>
# 須在 build_railway_v01.py（roads/v07）、build_islands_v02.py、build_power_v01.py 之後執行：設備要讓出道路、水路與電塔。
#
# 內容：
#   1. 範圍：扣除道路、軌道與水路；主要城市的市區、機場、港區與地標場地內的不做（市區高樓不會讓出空間）。
#   2. 屋外型（標示為屋外，或 345 kV、面積較大者）：依坡向分成幾排，每排各自整平；排列開關場間隔、變壓器列、控制大樓與場內道路。
#   3. 屋內型：設備大樓採用實際建物輪廓的外接矩形，沒有輪廓時依範圍推估；旁邊視空間放變壓器。
#   設備種類、間隔寬度、排列與大樓尺寸為推估的示意配置，不代表實際變電所。
#
# 格式（little endian）：'PS01' | 平台數 u32 | 設施數 u32 | 場內道路數 u32
#   | 平台 ×（x f32 | z f32 | 頂面高 f32 | 往下延伸 f32〔公尺〕| 點數 u16 | 變電所編號 u16 | 點 ×（int16 x, int16 z〔0.1 m〕） | 每邊旗標 u8 ×點數〔1＝圍牆〕，補齊 4 位元組）
#   | 設施 ×（x f32 | z f32 | 地面高 f32 | 種類 u8 | 亂數 u8 | 方向 u16〔一圈 65536〕| 長 u16 | 寬 u16 | 高 u16〔0.05 m〕| 0 u16）
#   | 場內道路 ×（x f32 | z f32 | 平台頂面高 f32 | 點數 u16 | 0 u16 | 點 ×（int16 x, int16 z〔0.1 m〕））
import json, math, os, struct, subprocess, sys, tempfile
from collections import Counter
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.ops import unary_union

SRC, BLD, OUT = sys.argv[1:4]
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
L = json.load(open(os.path.join(OUT, 'world_layout_v17.json'), encoding='utf-8'))
MIN_AREA_M2 = 150.0                 # 遊戲面積；更小的不做
CITY_KEEP = 1.05                    # 離城市中心超過半徑的這個倍數才做
WIDTH = {1: 11, 2: 10, 3: 10, 4: 8, 5: 6.5, 6: 4.5, 7: 4, 10: 5, 11: 4.4, 12: 9.4, 13: 8.4, 14: 11, 15: 5, 16: 5.8, 17: 9.4, 20: 16, 21: 8, 22: 5}
# 設施種類，與 src/scene/power/siteData.ts 一致
BLOCK, MAST, BAY345, BAY161, TRAFO, HALL = 1, 6, 20, 21, 22, 23
NAMES = {BLOCK: '控制大樓', MAST: '高桿燈', BAY345: '345 kV 間隔', BAY161: '161 kV 間隔', TRAFO: '變壓器', HALL: '設備大樓'}
# 開關場間隔的寬、深、門型架高（遊戲公尺，約為實際的 0.6～0.75 倍）
BAY = {BAY345: (14.0, 44.0, 15.0), BAY161: (7.5, 26.0, 9.5)}
TRAFO_SIZE = {'big': (12.0, 9.0, 7.5), 'small': (8.0, 6.5, 5.2)}
ROAD_M = 5.0
ROAD_HALF_M = 2.0                   # 排與排之間走道的半寬
WALL_M = 2.5                        # 設備離圍牆；面積夠大的留環場道路
WALL_ROAD_M = 6.6

FRAMES = [(0.5, 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0, (0.0, 1380.0, 121.2328, 25.0777), (119.95, 21.8, 122.1, 25.4))]
for r in L['regions']:
    if r['id'] in ('kinmen', 'penghu'):
        p = r['projection']
        FRAMES.append((p['horizontal_scale'], 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale'],
                       (p['anchor_game_x'], p['anchor_game_z'], p['anchor_lon'], p['anchor_lat']), (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))


def project(g):
    x0, y0, x1, y1 = g.bounds
    for _, mx, mz, (gx, gz, lon, lat), b in FRAMES:
        if x0 > b[0] and x1 < b[2] and y0 > b[1] and y1 < b[3]:
            return shapely.transform(g, lambda c: np.column_stack((gx + (c[:, 0] - lon) * mx, gz + (lat - c[:, 1]) * mz)))
    return None


def sample(xy):
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        return np.fromfile(b).reshape(-1, 4)


busy_hit = lambda busy, r: busy is not None and r.intersects(busy)
rng = lambda x, z, k=0: (math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453) % 1.0

# ---- 變電所範圍 ----
t = pq.read_table(SRC, columns=['class', 'geometry', 'sources', 'source_tags'])
t = t.take(np.nonzero(np.array(t.column('class').to_pylist()) == 'substation')[0])
osm = [s[0]['dataset'] == 'OpenStreetMap' for s in t.column('sources').to_pylist()]
tags = [dict(v or []) for v in t.column('source_tags').to_pylist()]
geo = shapely.from_wkb(np.array(t.column('geometry').to_pylist(), dtype=object))
cities = [(z['x'], z['z'], z['radius_m']) for z in L['sound_zones'] if z['type'] == 'city']


def volts(tag):
    v = [int(s) for s in tag.get('voltage', '').replace(',', ';').split(';') if s.strip().isdigit()]
    return max(v, default=0) // 1000


sites, skip = [], Counter()
for g, ok, tag in zip(geo, osm, tags):
    if not ok or g.geom_type == 'Point':
        continue
    p = project(g)
    if p is None:
        skip['範圍外'] += 1
    elif p.area < MIN_AREA_M2 or tag.get('location') == 'underground':
        skip['過小或地下'] += 1
    elif min(math.hypot(p.centroid.x - x, p.centroid.y - z) / r for x, z, r in cities) < CITY_KEEP:
        skip['市區'] += 1
    else:
        sites.append((p.buffer(0), tag, volts(tag)))
print('變電所', len(geo), '→', len(sites), dict(skip))


# ---- 道路、水路與電塔 ----
def tiles():
    for folder in ('v07', 'islands_v02'):
        M = json.load(open(os.path.join(OUT, 'roads', folder, 'manifest.json'), encoding='utf-8'))
        s = M['tile_size_m']
        for key in M['tiles']:
            ix, iz = map(int, key.split('_'))
            yield M, np.array([M['origin_x'] + (ix + .5) * s, M['origin_z'] + (iz + .5) * s]), open(os.path.join(OUT, 'roads', folder, f'r_{key}.bin'), 'rb').read()


lines = []
for M, c, b in tiles():
    n = struct.unpack_from('<I', b, 4)[0]
    o = 16
    for _ in range(n):
        k, m = b[o], struct.unpack_from('<H', b, o + 2)[0]
        if (k & 0x7f) in WIDTH and m > 1:
            lines.append((WIDTH[k & 0x7f] / 2, shapely.linestrings(c + np.frombuffer(b, '<i2', m * 2, o + 4).reshape(-1, 2) * M['unit_m'])))
        o += 4 + m * 4 + ((m * 2 + (2 if m % 2 else 0)) if k & 0x80 else 0)
ltree = STRtree([g for _, g in lines])


def towers():
    b = open(os.path.join(OUT, 'power_v01.bin'), 'rb').read()
    n = struct.unpack_from('<I', b, 4)[0]
    o = 16 + n * 8
    for i in range(n):
        ix, iz, count = struct.unpack_from('<hhI', b, 16 + i * 8)
        for _ in range(count):
            x, z, kind = struct.unpack_from('<hhB', b, o)
            o += 8
            yield (ix + 0.5) * 10000 + x * 0.5, (iz + 0.5) * 10000 + z * 0.5, kind


t = pq.read_table(BLD, columns=['geometry', 'height', 'num_floors', 'sources'])
bld = []
for g, h, f, src in zip(shapely.from_wkb(np.array(t.column('geometry').to_pylist(), dtype=object)), t.column('height').to_pylist(), t.column('num_floors').to_pylist(), t.column('sources').to_pylist()):
    if src[0]['dataset'] == 'OpenStreetMap' or 'zenodo' in json.dumps(src[0]).lower() or src[0]['dataset'] not in ('Microsoft ML Buildings', 'Google Open Buildings'):
        g = project(g)
        if g is not None:
            bld.append((g.buffer(0), h or (f or 0) * 3.4))
btree = STRtree([g for g, _ in bld])
print('建物輪廓', len(bld), '／', t.num_rows)

T = list(towers())
CLEAR = [0.8, 3.6, 4.6, 6.2, 1.2, 1.4, 4.0]       # 依 src/scene/power/towerSpec.ts 的塔型順序
pads = [shapely.box(x - CLEAR[k], z - CLEAR[k], x + CLEAR[k], z + CLEAR[k]) for x, z, k in T]
ptree = STRtree(pads)

# 來源有重複繪製或互相重疊的範圍（例如大型變電所內另畫一座）：由大到小保留，後者扣掉已使用的部分
sites.sort(key=lambda o: -o[0].area)
clean, taken, overlap = [], [], 0
for p, tag, kv in sites:
    hit = [o for o in taken if o.intersects(p)]
    if hit:
        rest = p.difference(unary_union(hit).buffer(1.0))
        overlap += 1
        if rest.area < 0.4 * p.area:
            continue
        p = rest
    taken.append(p)
    cuts = [lines[j][1].buffer(lines[j][0] + 1.0, cap_style='flat') for j in ltree.query(p.buffer(12), predicate='intersects')]
    if cuts:
        p = p.difference(unary_union(cuts))
    # 去掉細長的突出部分；只留最大的一塊與面積超過四成的其他塊
    q = [s for s in shapely.get_parts(p.buffer(-1.5, join_style='mitre').buffer(1.5, join_style='mitre').simplify(0.6)) if s.geom_type == 'Polygon']
    q.sort(key=lambda s: -s.area)
    for i, s in enumerate(q):
        if s.area > MIN_AREA_M2 and (i == 0 or s.area > 0.4 * q[0].area):
            clean.append((shapely.Polygon(s.exterior), tag, kv))
sites = clean
print('範圍重疊', overlap)

# 地形：每處約 6 公尺取樣
pts, owner = [], []
for i, (p, *_) in enumerate(sites):
    x0, z0, x1, z1 = p.bounds
    st = max(4.0, math.sqrt(p.area) / 14)
    xs, zs = np.meshgrid(np.arange(x0, x1 + st, st), np.arange(z0, z1 + st, st))
    q = np.column_stack((xs.ravel(), zs.ravel()))
    q = np.vstack((q[shapely.contains_xy(p, q[:, 0], q[:, 1])], shapely.get_coordinates(p)))
    pts.append(q)
    owner += [i] * len(q)
info, owner = sample(np.vstack(pts)), np.array(owner)
pts = np.vstack(pts)

out_pads, out_items, out_roads = [], [], []
stat, drop = Counter(), Counter()


def simple(g):
    '''把有洞的多邊形切成沒有洞的，供執行期直接三角化'''
    for s in shapely.get_parts(g):
        if s.geom_type != 'Polygon' or s.area < 12:
            continue
        if not s.interiors:
            yield s
            continue
        c = shapely.Polygon(s.interiors[0]).centroid
        x0, z0, x1, z1 = s.bounds
        yield from simple(s.intersection(shapely.box(x0 - 1, z0 - 1, c.x, z1 + 1)))
        yield from simple(s.intersection(shapely.box(c.x, z0 - 1, x1 + 1, z1 + 1)))


def item(kind, x, z, y, ang, w, d, h, k=0):
    out_items.append((x, z, y, kind, int(rng(x, z, k) * 255.99), ang, w, d, h))
    stat[NAMES[kind]] += 1


for i, (p, tag, kv) in enumerate(sites):
    q, h = pts[owner == i], info[owner == i]
    if (h[:, 2] > 0.5).mean() > 0.1 or np.isin(h[:, 3], (7, 8)).mean() > 0.3:
        drop['場地或港區內'] += 1
        continue
    if (h[:, 0] < 0.3).mean() > 0.2:
        drop['海面'] += 1
        continue
    outdoor = tag.get('location') in ('outdoor', 'surface') or (tag.get('location') != 'indoor' and (kv >= 345 or p.area > 2600))
    if np.ptp(h[:, 0]) > (28 if p.area > 5000 else 9):
        drop['坡度過大'] += 1
        continue
    # 長邊方向；有坡度時改以等高線方向為列向，讓每一排的高差最小
    c = shapely.get_coordinates(p.minimum_rotated_rectangle)
    e = c[1] - c[0] if np.hypot(*(c[1] - c[0])) >= np.hypot(*(c[2] - c[1])) else c[2] - c[1]
    u = e / np.hypot(*e)
    ctr = np.array([p.centroid.x, p.centroid.y])
    rel = q - ctr
    if np.ptp(h[:, 0]) > 2.5:
        g = np.linalg.lstsq(np.column_stack((rel, np.ones(len(rel)))), h[:, 0], rcond=None)[0][:2]
        if abs(g @ u) > abs(g @ np.array([-u[1], u[0]])):
            u = np.array([-u[1], u[0]])
    v = np.array([-u[1], u[0]])
    ang = math.atan2(u[1], u[0])
    a, b = rel @ u, rel @ v
    b0, b1 = b.min(), b.max()
    at = lambda s, r: ctr + s * u + r * v
    rect = lambda s0, s1, r0, r1: shapely.Polygon([at(s0, r0), at(s1, r0), at(s1, r1), at(s0, r1)])
    gap = WALL_ROAD_M if p.area > 5000 else WALL_M
    inner = p.buffer(-gap)
    near = [pads[j] for j in ptree.query(p, predicate='intersects')]
    busy = unary_union(near) if near else None
    # 實際建物：外接矩形，太小的不計
    houses = []
    for j in btree.query(p, predicate='intersects'):
        g, gh = bld[j]
        if g.area > 30 and g.intersection(p).area > 0.7 * g.area:
            c = shapely.get_coordinates(g.minimum_rotated_rectangle)
            e1, e2 = c[1] - c[0], c[2] - c[1]
            if np.hypot(*e1) < np.hypot(*e2):
                e1, e2 = e2, e1
            m = c[:4].mean(0)
            r = g.minimum_rotated_rectangle
            if not any(r.intersection(o[0]).area > 0.2 * min(r.area, o[0].area) for o in houses):
                houses.append((r, m, math.atan2(e1[1], e1[0]), float(np.hypot(*e1)), float(np.hypot(*e2)), gh))
    houses.sort(key=lambda o: -o[0].area)
    if houses:
        busy = unary_union([o[0].buffer(1.5) for o in houses] + ([busy] if busy is not None else []))
    free = lambda r: inner.contains(r) and not (busy is not None and r.intersects(busy))

    # ---- 各排 ----
    rows = []                       # (種類, 起點, 深度)
    if outdoor and b1 - b0 > 16 and p.area > 700:
        room = b1 - b0 - gap * 2
        big = kv >= 345 and room > 56
        cycle = [BAY345, 'T', BAY161, BAY345, BAY161, 'T'] if big else [BAY161, 'T', BAY161, BAY161, 'T']
        used, k = 0.0, 0
        while k < (7 if big else 4):
            kind = cycle[k % len(cycle)]
            d = {BAY345: 44.0, BAY161: 26.0, 'T': 13.0 if big else 9.0}[kind]
            if used + d > room:
                # 放不下大的，改試小的
                if kind == BAY345 and used + 26 <= room:
                    kind, d = BAY161, 26.0
                elif used + 9 <= room and kind != 'T' and not any(r[0] == 'T' for r in rows):
                    kind, d = 'T', 9.0
                else:
                    break
            rows.append((kind, used, d))
            used += d + ROAD_M
            k += 1
        shift = b0 + gap + (room - (used - ROAD_M)) / 2
        rows = [(k, shift + s, d) for k, s, d in rows]
    # ---- 整地：高差大時每排一階 ----
    cutsb = [b0 - 1]
    if len(rows) > 1 and np.ptp(h[:, 0]) > 2.5:
        cutsb += [(r0[1] + r0[2] + r1[1]) / 2 for r0, r1 in zip(rows, rows[1:])]
    cutsb.append(b1 + 1)
    level = []
    for lo, hi in zip(cutsb, cutsb[1:]):
        m = (b >= lo - 2) & (b <= hi + 2)
        level.append([h[m, 0].max() + 0.25 if m.any() else h[:, 0].max() + 0.25, h[m, 0].min() if m.any() else h[:, 0].min()])
    for k in range(1, len(level)):
        # 高差不到 1 公尺的合併
        if abs(level[k][0] - level[k - 1][0]) < 1.0:
            level[k][0] = level[k - 1][0] = max(level[k][0], level[k - 1][0])
    a0, a1 = a.min() - 5, a.max() + 5
    edge = p.exterior
    for (lo, hi), (y, low) in zip(zip(cutsb, cutsb[1:]), level):
        for s in shapely.get_parts(p.intersection(rect(a0, a1, lo, hi)) if len(level) > 1 else p):
            if s.geom_type != 'Polygon' or s.area < 20:
                continue
            ring = shapely.get_coordinates(shapely.geometry.polygon.orient(s))[:-1]
            mid = (ring + np.roll(ring, -1, 0)) / 2
            wall = shapely.distance(shapely.points(mid), edge) < 0.05
            out_pads.append((ring, y, y - low + 1.5, wall, i))
    mark = len(out_items)
    height = lambda r: next(l[0] for (lo, hi), l in zip(zip(cutsb, cutsb[1:]), level) if lo <= r <= hi)

    # ---- 設備 ----
    placed = 0
    blocks = []
    for _, m, hang, hw, hd, hh in houses[:12] if rows else []:
        y = height(float(np.clip((m - ctr) @ v, b0, b1)))
        item(HALL if hw * hd > 330 else BLOCK, m[0], m[1], y, hang, hw, hd, hh * 0.8 if hh else (11.0 if hw * hd > 330 else 6.6 if hw * hd > 90 else 3.6))
        blocks.append(m)
    for kind, r0, d in rows:
        y = height(r0 + d / 2)
        if kind == 'T':
            w, dd, hh = TRAFO_SIZE['big' if d > 10 else 'small']
            step = w + (2.0 if d > 10 else 1.5)
            slots = [s for s in np.arange(a.min() + gap + w / 2, a.max(), step) if free(rect(s - w / 2, s + w / 2, r0, r0 + dd))]
            limit = min(len(slots), max(2, int(p.area / (5200 if d > 10 else 2600)) + 1))
            first = (len(slots) - limit) // 2
            for s in slots[first:first + limit]:
                x, z = at(s, r0 + dd / 2)
                item(TRAFO, x, z, y, ang, w, dd, hh)
                placed += 1
            # 控制大樓放在這一排的末端
            if not blocks:
                for bw, bd, bh in ((26.0, 9.0, 7.4), (18.0, 8.0, 7.2), (12.0, 7.0, 4.2)):
                    got = next((s for s in np.arange(a.max() - gap - bw / 2, a.min(), -2.0) if free(rect(s - bw / 2, s + bw / 2, r0 + d / 2 - bd / 2, r0 + d / 2 + bd / 2))
                                and all(abs(s - t) > (bw + w) / 2 + 1.5 for t in slots[first:first + limit])), None)
                    if got is not None and bd <= d + 0.1:
                        x, z = at(got, r0 + d / 2)
                        item(BLOCK, x, z, y, ang, bw, bd, bh)
                        blocks.append(got)
                        break
            continue
        w, dd, hh = BAY[kind]
        ok = [s for s in np.arange(a.min() + gap + w / 2, a.max(), w) if free(rect(s - w / 2, s + w / 2, r0, r0 + dd))]
        # 部分位置保留為擴建空地：每排留下八成左右，兩端先空出來
        keep = max(2, round(len(ok) * (0.72 + 0.28 * rng(*ctr, 11 + r0))))
        skipn = int((len(ok) - keep) * rng(*ctr, 5 + r0))
        ok = ok[skipn:skipn + keep]
        # 單獨一個間隔不放
        ok = [s for s in ok if any(abs(abs(s - o) - w) < 0.1 for o in ok)]
        for s in ok:
            x, z = at(s, r0 + dd / 2)
            item(kind, x, z, y, ang, w, dd, hh)
            placed += 1
    if rows and placed:
        # 高桿燈：放在兩排之間的走道
        for (k0, r0, d0) in rows:
            r = r0 + d0 + ROAD_M / 2
            for s in np.arange(a.min() + 20, a.max() - 10, 62.0):
                m = rect(s - 0.8, s + 0.8, r - 0.8, r + 0.8)
                if free(m):
                    x, z = at(s, r)
                    item(MAST, x, z, height(min(r, b1)), ang, 1.0, 1.0, 24.0)
        # 場內道路：沿圍牆一圈，加上各排之間的走道；讓開設備與鐵塔
        lanes = [p.buffer(-1.7, join_style='mitre').difference(p.buffer(-5.7, join_style='mitre'))]
        for k0, r0, d0 in rows[:-1]:
            m = r0 + d0 + ROAD_M / 2
            lanes.append(rect(a0, a1, m - ROAD_HALF_M, m + ROAD_HALF_M))
        solid = []
        for x, z, _, kind, _, th, w, d, _ in out_items[mark:]:
            if kind != MAST:
                c, s = math.cos(th), math.sin(th)
                solid.append(shapely.Polygon([(x + e * w / 2 * c - f * d / 2 * s, z + e * w / 2 * s + f * d / 2 * c) for e, f in ((-1, -1), (1, -1), (1, 1), (-1, 1))]).buffer(0.4))
        road = unary_union(lanes).intersection(p.buffer(-1.6)).difference(unary_union(solid + ([busy] if busy is not None else [])))
        road = road.buffer(-1.3, join_style='mitre').buffer(1.3, join_style='mitre')
        # 高度相同的相鄰平台合併，道路才不會在交界處斷開
        steps = []
        for lo, hi, (y, _) in zip(cutsb, cutsb[1:], level):
            if steps and steps[-1][2] == y:
                steps[-1][1] = hi
            else:
                steps.append([lo, hi, y])
        for lo, hi, y in steps:
            for s in simple(road.intersection(rect(a0, a1, lo + 0.3, hi - 0.3)).simplify(0.15)):
                out_roads.append((shapely.get_coordinates(shapely.geometry.polygon.orient(s))[:-1], y))
        stat['屋外型'] += 1
        continue
    # ---- 屋內型：設備大樓與變壓器 ----
    y = level[0][0]
    H = {345: 17.0, 161: 13.5, 69: 9.5}.get(kv, 13.0 if p.area > 900 else 8.5) * (0.9 + 0.2 * rng(*ctr, 3))
    if houses and sum(o[0].area for o in houses) > 0.12 * p.area or tag.get('building'):
        own = houses[:6]
        if not own:
            w0, d0 = np.ptp(a) * 0.94, np.ptp(b) * 0.94
            own = [(p, at((a.min() + a.max()) / 2, (b0 + b1) / 2), ang, w0, d0, 0)]
            for q in out_pads:
                if q[4] == i:
                    q[3][:] = False
        for k, (_, m, hang, hw, hd, hh) in enumerate(own):
            item(HALL if k == 0 or hw * hd > 250 else BLOCK, m[0], m[1], y, hang, hw, hd, hh * 0.8 if hh else H if k == 0 else min(H, 7.0))
        w, dd, hh = TRAFO_SIZE['small']
        slots = [(s, r) for r in np.arange(b0 + dd / 2 + 1, b1, 2.5) for s in np.arange(a.min() + w / 2 + 1, a.max(), w + 0.6)
                 if shapely.contains(p.buffer(-0.6), rect(s - w / 2, s + w / 2, r - dd / 2, r + dd / 2)) and not busy_hit(busy, rect(s - w / 2, s + w / 2, r - dd / 2, r + dd / 2))]
        if slots:
            line = max({r for _, r in slots}, key=lambda r: sum(q[1] == r for q in slots))
            for s, r in [q for q in slots if q[1] == line][:4 if p.area > 600 else 2]:
                x, z = at(s, r)
                item(TRAFO, x, z, y, ang, w, dd, hh)
        stat['屋內型（實際輪廓）'] += 1
        continue
    best = None
    for f in (0.8, 0.72, 0.64, 0.56, 0.48, 0.4):
        W, D = (a.max() - a.min()) * f, (b1 - b0) * min(0.78, f)
        W, D = min(W, 46.0), min(D, 22.0)
        for ds in (0, -0.12, 0.12, -0.24, 0.24):
            for dr in (0, -0.1, 0.1, -0.2, 0.2):
                s, r = (a.min() + a.max()) / 2 + ds * (a.max() - a.min()), (b0 + b1) / 2 + dr * (b1 - b0)
                if W > 5 and D > 4 and shapely.contains(p.buffer(-0.8), rect(s - W / 2, s + W / 2, r - D / 2, r + D / 2)) and not (busy is not None and busy.intersects(rect(s - W / 2, s + W / 2, r - D / 2, r + D / 2))):
                    if best is None or W * D > best[0] + 1:
                        best = (W * D, s, r, W, D)
        if best:
            break
    if best is None:
        # 放不下建物的零碎範圍整處不做
        drop['放不下設備'] += 1
        out_pads = [q for q in out_pads if q[4] != i]
        continue
    _, s, r, W, D = best
    x, z = at(s, r)
    item(HALL, x, z, y, ang, W, D, H)
    body = rect(s - W / 2, s + W / 2, r - D / 2, r + D / 2)
    w, dd, hh = TRAFO_SIZE['small']
    count = 0
    for rr in (r + D / 2 + 1.2 + dd / 2, r - D / 2 - 1.2 - dd / 2):
        for ss in np.arange(s - W / 2 + w / 2, s + W / 2, w + 0.6):
            m = rect(ss - w / 2, ss + w / 2, rr - dd / 2, rr + dd / 2)
            if count < 4 and shapely.contains(p.buffer(-0.6), m) and not m.intersects(body) and not (busy is not None and m.intersects(busy)):
                x, z = at(ss, rr)
                item(TRAFO, x, z, y, ang, w, dd, hh)
                count += 1
        if count:
            break
    stat['屋內型'] += 1
print('略過', dict(drop), '｜', dict(stat))

# ---- 輸出 ----
buf = bytearray(struct.pack('<4sIII', b'PS01', len(out_pads), len(out_items), len(out_roads)))
for ring, y, depth, wall, i in out_pads:
    c = ring.mean(0).round(1)
    q = np.round((ring - c) * 10)
    assert np.abs(q).max() < 32767
    buf += struct.pack('<ffffHH', c[0], c[1], y, depth, len(q), i) + q.astype('<i2').tobytes() + bytes(int(w) for w in wall)
    buf += bytes(-len(buf) % 4)
for x, z, y, kind, seed, ang, w, d, h in out_items:
    buf += struct.pack('<fffBBHHHHH', x, z, y, kind, seed, round(ang / (2 * math.pi) * 65536) % 65536, round(w * 20), round(d * 20), round(h * 20), 0)
for ring, y in out_roads:
    c = ring.mean(0).round(1)
    q = np.round((ring - c) * 10)
    buf += struct.pack('<fffHH', c[0], c[1], y, len(q), 0) + q.astype('<i2').tobytes()
with open(os.path.join(OUT, 'power_sites_v02.bin'), 'wb') as f:
    f.write(buf)
print('平台', len(out_pads), '設施', len(out_items), '場內道路', len(out_roads), '位元組', len(buf))
