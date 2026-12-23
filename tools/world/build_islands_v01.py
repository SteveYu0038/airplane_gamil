#!/usr/bin/env python3
# 金門縣與澎湖縣的道路、水系與聚落範圍（world/roads/islands_v01/、region_*_landcover、world_layout_v11.json）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）transportation/segment、base/water、buildings/building，
#       只採用來源為 OpenStreetMap 的圖徵（ODbL-1.0，© OpenStreetMap contributors）。
#       以 pyarrow 匿名讀取 AWS 公開資料桶 overturemaps-us-west-2，先存成本機 parquet 再執行本腳本。
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件）：
#   python3 -I tools/world/build_islands_v01.py <roads.parquet> <water.parquet> <buildings.parquet> <public/world>
#
# 內容：
#   1. 投影沿用 world_layout 的 regions[].projection（區域內 1:1）。金門區域的地形含對岸海岸，道路與聚落只處理金門縣各島。
#   2. 聚落範圍：由住宅道路密度與建物覆蓋率推算，寫入地表分類的「都市」格（50 m），取代原本以圓形示意的城鎮。
#   3. 道路：與本島相同的類別，另加產業道路；聚落內的巷道（service）視為小路。跨海段在 SEA_BRIDGE_M 以內改為橋梁，其餘切除；
#      離岸 NEAR_M 以內的海面段（濱海道路，地形格 50 m 造成的偏差）用低橋面、不設橋墩。
#      金門大橋與澎湖跨海大橋由既有模型繪製，同向的來源路段切除，兩端補上引道與接到路網的路段。
#   4. 格式與分塊方式同 build_roads_v03.py（RD02、10 km 分塊、同一原點）。
#   橋面高度、聚落門檻值為遊戲推估，不是實測值。
import json, math, os, struct, subprocess, sys, tempfile
from collections import defaultdict
import numpy as np
import pyarrow.parquet as pq
import shapely
from scipy import ndimage as nd
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge, nearest_points, substring

ROADS, WATER, BUILDINGS, OUT = sys.argv[1:5]
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
OUT_DIR = os.path.join(OUT, 'roads', 'islands_v01')
os.makedirs(OUT_DIR, exist_ok=True)
L = json.load(open(os.path.join(OUT, 'world_layout_v10.json'), encoding='utf-8'))
M3 = json.load(open(os.path.join(OUT, 'roads', 'v03', 'manifest.json'), encoding='utf-8'))
OX, OZ, TS = M3['origin_x'], M3['origin_z'], M3['tile_size_m']

# 處理範圍（經緯度）；金門只含金門縣各島
AREAS = {'kinmen': [(118.20, 24.36, 118.517, 24.535), (118.14, 24.36, 118.20, 24.40)], 'penghu': [(119.30, 23.18, 119.74, 23.83)]}
COVER_OUT = {'kinmen': 'region_kinmen_landcover_v03.bin', 'penghu': 'region_penghu_landcover_v02.bin'}
ROAD_KIND = {'motorway': 1, 'trunk': 2, 'primary': 3, 'secondary': 4, 'tertiary': 5, 'residential': 6, 'unclassified': 7, 'living_street': 7, 'track': 7}
WATER_LINE_KIND = {'river': 20, 'canal': 21, 'stream': 22}
WATER_POLY_KIND = {'water': 30, 'river': 30, 'canal': 30, 'lake': 31, 'reservoir': 31}
DROP_FLAGS = ('is_tunnel', 'is_under_construction', 'is_abandoned', 'is_disused')
# 聚落：各類道路的權重；道路密度（m/m²）與建物覆蓋率各自除以門檻後相加，超過 1 為聚落
TOWN_WEIGHT = {'residential': 1, 'living_street': 1, 'unclassified': .5, 'service': .6, 'tertiary': .4, 'secondary': .3, 'pedestrian': .8, 'footway': .4}
TOWN_ROAD, TOWN_BUILT, TOWN_MIN_CELLS = 0.013, 0.075, 4
SEA, BEACH, FARM, URBAN, FOREST, AIRPORT = 0, 1, 2, 3, 4, 7
BRIDGE = 0x80
SEA_H, STEP_M, SEA_KEEP_M, SEA_BRIDGE_M = 0.05, 10.0, 25.0, 1100.0
MODEL_END_M = 6.0      # 既有大橋模型端點的橋面高出地面（與 kinmenScenery.ts 的 bridgeDeckHeight 一致）
DOCK_SEA = 0.08        # 水面邊界落在海上的比例超過此值視為港池
ORPHAN_M = 1200.0      # 獨立路段的最小總長（鄉道以上以 3 倍計）；小離島的環島路保留
DECK_M, LOW_DECK_M, NEAR_M, GRADE, GIRDER_M, PIER_STEP_M = 5.0, 2.2, 90.0, 0.05, 1.7, 40.0


def read(path, cols):
    t = pq.read_table(path, columns=[*cols, 'geometry', 'sources'])
    c = {k: t.column(k).to_pylist() for k in cols}
    g = shapely.from_wkb(t.column('geometry').to_numpy(zero_copy_only=False))
    src = [s[0].get('dataset') for s in t.column('sources').to_pylist()]
    keep = [i for i, s in enumerate(src) if s == 'OpenStreetMap']
    print(os.path.basename(path), len(src), '其中 OpenStreetMap', len(keep))
    return {k: [v[i] for i in keep] for k, v in c.items()}, g[keep]


def ranges(flags, names):
    out = []
    for f in flags or []:
        if any(v in names for v in (f.get('values') or [])):
            b = f.get('between')
            out.append((0.0, 1.0) if not b else (float(b[0]), float(b[1])))
    return out


def lines_of(g):
    if g.geom_type == 'LineString':
        return [] if g.is_empty else [g]
    return [q for x in getattr(g, 'geoms', []) for q in lines_of(x)]


def polys_of(g):
    if g.geom_type == 'Polygon':
        return [] if g.is_empty else [g]
    return [q for x in getattr(g, 'geoms', []) for q in polys_of(x)]


def heights(xy):
    """以遊戲本身的地形函式取樣"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b], check=True, cwd=REPO)
        return np.fromfile(b).reshape(-1, 3)[:, 0]


def runs(flag):
    e = np.flatnonzero(np.diff(flag.astype(np.int8))) + 1
    b = np.r_[0, e, len(flag)]
    return [(int(p), int(q), bool(flag[p])) for p, q in zip(b[:-1], b[1:])]


road_c, road_g = read(ROADS, ['subtype', 'class', 'road_flags'])
water_c, water_g = read(WATER, ['subtype', 'class'])
bld_c, bld_g = read(BUILDINGS, ['class'])
buckets = defaultdict(lambda: {'lines': [], 'piers': [], 'polys': []})
tile_of = lambda x, z: (int(math.floor((x - OX) / TS)), int(math.floor((z - OZ) / TS)))


def tiles_for(g):
    x0, z0, x1, z1 = g.bounds
    a, b = tile_of(x0, z0), tile_of(x1, z1)
    for ix in range(a[0], b[0] + 1):
        for iz in range(a[1], b[1] + 1):
            yield f'{ix}_{iz}', box(OX + ix * TS, OZ + iz * TS, OX + (ix + 1) * TS, OZ + (iz + 1) * TS)


def add_line(g, kind):
    for key, tb in tiles_for(g):
        for p in lines_of(g.intersection(tb)):
            p = p.simplify(1.0)
            if p.length >= 2:
                buckets[key]['lines'].append((kind, 0, np.asarray(p.coords)))


def add_poly(g, kind):
    for key, tb in tiles_for(g):
        for p in polys_of(g.intersection(tb)):
            p = p.simplify(2.0)
            if p.is_empty or p.area < 400:
                continue
            verts, index, idx = [], {}, []
            for t in shapely.constrained_delaunay_triangles(p).geoms:
                for q in list(t.exterior.coords)[:3]:
                    k = (round(q[0] * 2), round(q[1] * 2))
                    if k not in index:
                        index[k] = len(verts)
                        verts.append(q)
                    idx.append(index[k])
            if 3 <= len(verts) < 65535:
                buckets[key]['polys'].append((kind, np.asarray(verts), np.asarray(idx, dtype=np.uint16)))


def add_deck(p, s, y, kind, ends):
    """橋面折線：p 沿線距離 s 處高度 y；ends 位元 1／2＝起點／終點接地。橋墩每 PIER_STEP_M 一座"""
    c = np.array([p.interpolate(v).coords[0][:2] for v in s])
    m = tile_of(*c[len(s) // 2])
    # 整座橋歸中央所在的分塊；座標以 0.5 m 的 int16 儲存，可超出分塊約 11 km
    data = buckets[f'{m[0]}_{m[1]}']
    data['lines'].append((kind | BRIDGE, ends, np.column_stack((c, y))))
    k = max(1, round(p.length / PIER_STEP_M))
    for i in range(k):
        v = (i + 0.5) / k * p.length
        h = float(np.interp(v, s, y))
        if h - GIRDER_M < 1.6:
            continue
        a, b = np.array(p.interpolate(v - 1).coords[0][:2]), np.array(p.interpolate(v + 1).coords[0][:2])
        d = (b - a) / np.hypot(*(b - a))
        q = p.interpolate(v)
        data['piers'].append((q.x, q.y, d[0], d[1], h, kind))


def add_bridge(p, kind, h0, h1, deck):
    """跨海段：兩端接地，以坡度升到橋面高度"""
    s = np.linspace(0, p.length, max(2, int(math.ceil(p.length / 12)) + 1))
    add_deck(p, s, np.minimum(np.minimum(h0 + s * GRADE, h1 + (p.length - s) * GRADE), max(deck, h0, h1)), kind, 3)


for region in [r for r in L['regions'] if r['id'] in AREAS]:
    rid, pr, grid = region['id'], region['projection'], region['grid']
    MX, MZ = 111320 * math.cos(math.radians(pr['anchor_lat'])) * pr['horizontal_scale'], 110574 * pr['horizontal_scale']
    P = lambda g: shapely.transform(g, lambda c: np.column_stack((pr['anchor_game_x'] + (c[:, 0] - pr['anchor_lon']) * MX, pr['anchor_game_z'] + (pr['anchor_lat'] - c[:, 1]) * MZ)))
    x0, z0, sp, nx, nz = grid['origin_x'], grid['origin_z'], grid['spacing_m'], grid['cols'], grid['rows']
    area = P(shapely.union_all([box(*b) for b in AREAS[rid]])).intersection(box(x0, z0, x0 + (nx - 1) * sp, z0 + (nz - 1) * sp))
    cover = np.fromfile(os.path.join(OUT, region['landcover_file']), np.uint8).reshape(nz, nx)

    # ---- 聚落範圍 ----
    road = np.zeros((nz, nx))
    built = np.zeros((nz, nx))

    def accumulate(grid_, x, z, w):
        i, j = np.round((np.asarray(z) - z0) / sp).astype(int), np.round((np.asarray(x) - x0) / sp).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < nz) & (j < nx)
        np.add.at(grid_, (i[ok], j[ok]), np.broadcast_to(w, i.shape)[ok])

    local = []
    for s, c, f, g in zip(road_c['subtype'], road_c['class'], road_c['road_flags'], road_g):
        if s != 'road' or g.geom_type != 'LineString':
            continue
        q = P(g)
        if not q.intersects(area):
            continue
        local.append((c, f, q))
        if c in TOWN_WEIGHT:
            a = np.asarray(shapely.segmentize(q, 5).coords)
            accumulate(road, a[:, 0], a[:, 1], 5 * TOWN_WEIGHT[c])
    foot = [q for q in (P(g) for g in bld_g) if q.intersects(area)]
    accumulate(built, [q.centroid.x for q in foot], [q.centroid.y for q in foot], np.array([min(q.area, 600) for q in foot]))
    jj, ii = np.meshgrid(np.arange(nx), np.arange(nz))
    inside = shapely.contains_xy(area, x0 + jj * sp, z0 + ii * sp)
    open_land = inside & np.isin(cover, (BEACH, FARM, URBAN, FOREST))
    score = nd.gaussian_filter(road, 1.3) / sp ** 2 / TOWN_ROAD + nd.gaussian_filter(built, 1.3) / sp ** 2 / TOWN_BUILT
    town = nd.binary_closing((score > 1) & open_land) & open_land
    lab, n = nd.label(town, np.ones((3, 3)))
    size = nd.sum(town, lab, range(1, n + 1))
    town[np.isin(lab, 1 + np.flatnonzero(size < TOWN_MIN_CELLS))] = False
    before = int((inside & (cover == URBAN)).sum())
    new = cover.copy()
    new[inside & (cover == URBAN)] = FARM
    new[town] = URBAN
    new.tofile(os.path.join(OUT, COVER_OUT[rid]))
    region['landcover_file'] = COVER_OUT[rid]
    region['source']['settlements'] = '聚落範圍由 OpenStreetMap 住宅道路密度與建物輪廓推算（ODbL-1.0，經 Overture Maps release 2026-12-16.0）'
    print(f"{rid}：建物輪廓 {len(foot)}、聚落 {int((size >= TOWN_MIN_CELLS).sum())} 處 {town.sum() * sp ** 2 / 1e6:.2f} km²（原示意 {before * sp ** 2 / 1e6:.2f} km²）")
    near_town = nd.binary_dilation(town)
    in_town = lambda g: np.mean([near_town[min(nz - 1, max(0, round((p[1] - z0) / sp))), min(nx - 1, max(0, round((p[0] - x0) / sp)))] for p in shapely.segmentize(g, 20).coords]) > 0.6

    # ---- 道路 ----
    group = defaultdict(list)
    for c, f, q in local:
        kind = ROAD_KIND.get(c)
        if kind is None and c == 'service' and q.length >= (30 if in_town(q) else 80):
            kind = 7
        if kind is None:
            continue
        drop = ranges(f, DROP_FLAGS)
        cuts = sorted({0.0, 1.0, *[v for r in drop for v in r]})
        for a, b in zip(cuts[:-1], cuts[1:]):
            if b - a > 1e-6 and not any(p <= (a + b) / 2 <= r for p, r in drop):
                group[kind].append(substring(q, a, b, normalized=True))
    lines = [(k, p) for k, gs in group.items() for p in lines_of(linemerge(gs) if len(gs) > 1 else gs[0]) if p.length > 3]
    # 與路網不相連的短路段（來源以步道、田埂相接）在空中看起來像斷頭路，切除
    nets = polys_of(shapely.union_all([p.buffer(1.5, quad_segs=2) for _, p in lines]))
    tree, size = shapely.STRtree(nets), defaultdict(float)
    owner = [int(tree.query(Point(p.coords[0]), 'intersects')[0]) for _, p in lines]
    for (k, p), o in zip(lines, owner):
        size[o] += p.length * (3 if k <= 5 else 1)
    orphan = sum(p.length for (_, p), o in zip(lines, owner) if size[o] < ORPHAN_M)
    lines = [l for l, o in zip(lines, owner) if size[o] >= ORPHAN_M]
    dense = [np.asarray(shapely.segmentize(p, STEP_M).coords)[:, :2] for _, p in lines]
    off = np.r_[0, np.cumsum([len(d) for d in dense])]
    H = heights(np.vstack(dense))
    land, n_bridge, cut_km = [], 0, 0.0
    shore = nd.distance_transform_edt(cover == SEA) * sp       # 每格到最近陸地的距離
    models = [(np.array([b['a']['x'], b['a']['z']]), np.array([b['b']['x'], b['b']['z']])) for b in L['bridges'] if b['region'] == rid]

    def is_model(c):
        """與既有大橋模型同向且靠近"""
        d, m = c[-1] - c[0], (c[0] + c[-1]) / 2
        return any(LineString([a, b]).distance(Point(m)) < 800 and abs(np.dot(d, b - a)) > 0.8 * np.hypot(*d) * np.hypot(*(b - a)) for a, b in models)

    def add_road(kind, c, h, force=False):
        global n_bridge, cut_km
        sea = h < SEA_H
        d = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
        for want in (True, False):       # 太短的海面段（溝渠、地形誤差）視為陸地，海中的小塊陸地視為海面
            for a, b, v in runs(sea):
                if v == want and a > 0 and b < len(sea) and d[b] - d[a - 1] < SEA_KEEP_M:
                    sea[a:b] = not v
        for a, b, v in runs(sea):
            lo, hi = (max(a - 1, 0), min(b, len(d) - 1)) if v else (a, b - 1)
            if hi <= lo:
                continue
            g = LineString(c[lo:hi + 1])
            if not v:
                land.append((kind, g))
                add_line(g, kind)
            elif force or kind <= 5 and a > 0 and b < len(d) and g.length <= SEA_BRIDGE_M and not is_model(c[lo:hi + 1]):
                far = max(shore[min(nz - 1, max(0, round((q[1] - z0) / sp))), min(nx - 1, max(0, round((q[0] - x0) / sp)))] for q in c[lo:hi + 1])
                add_bridge(g, kind, max(h[lo], 0.3), max(h[hi], 0.3), DECK_M if far > NEAR_M else LOW_DECK_M)
                n_bridge += 1
            else:
                cut_km += g.length / 1000

    for i, (kind, _) in enumerate(lines):
        add_road(kind, dense[i], H[off[i]:off[i + 1]])
    # 既有大橋模型的兩端：橋面高出地面 MODEL_END_M，沿橋軸接一段引道下降到地面，再接到路網
    main = shapely.union_all([g for k, g in land if k <= 5])
    for b in [b for b in L['bridges'] if b['region'] == rid]:
        for e, o in (('a', 'b'), ('b', 'a')):
            s = np.array([b[e]['x'], b[e]['z']])
            u = s - (b[o]['x'], b[o]['z'])
            q = s + u / np.hypot(*u) * 70
            t = nearest_points(main, Point(q))[0]
            c = np.asarray(shapely.segmentize(LineString([s, q, (t.x, t.y)]), STEP_M).coords)
            h = heights(c)
            d = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
            y = max(b[e]['ground_m'], 0) + MODEL_END_M - d * GRADE
            down = np.flatnonzero((y <= h) & (h > SEA_H))
            k = int(down[0]) if len(down) else len(d) - 1
            y = np.maximum(y[:k + 1], np.maximum(h[:k + 1], 0.3))
            y[-1] = h[k]
            add_deck(LineString(c[:k + 1]), d[:k + 1], y, 3, 2)
            if k < len(d) - 1:
                add_road(3, c[k:], h[k:], True)
            print(f"  {b['name']} {e} 端：引道 {d[k]:.0f} m、接路 {d[-1] - d[k]:.0f} m，坡度最大 {np.abs(np.diff(y) / np.diff(d[:k + 1])).max():.3f}")
    print(f"  道路 {sum(g.length for _, g in land) / 1000:.0f} km、跨海橋 {n_bridge} 座、切除海面段 {cut_km:.1f} km、不相連的短路段 {orphan / 1000:.1f} km")

    # ---- 水系 ----
    n_line = n_poly = n_dock = 0
    for s, c, g in zip(water_c['subtype'], water_c['class'], water_g):
        q = P(g)
        if not q.intersects(area):
            continue
        if g.geom_type in ('LineString', 'MultiLineString'):
            if s in WATER_LINE_KIND and c not in ('drain', 'ditch'):
                for p in lines_of(q):
                    c = np.asarray(shapely.segmentize(p, STEP_M).coords)[:, :2]
                    for a, b, v in runs(heights(c) >= SEA_H):       # 出海口以外的部分切除
                        if v and b - a > 1:
                            add_line(LineString(c[a:b]), WATER_LINE_KIND[s])
                            n_line += 1
        elif s in WATER_POLY_KIND and c not in ('wastewater', 'basin'):
            for p in polys_of(q if q.is_valid else q.buffer(0)):
                # 港池、碼頭水域與海面相連：岸線以地形為準，不另外鋪水面
                if (heights(np.asarray(shapely.segmentize(p.exterior, STEP_M).coords)[:, :2]) < SEA_H).mean() > DOCK_SEA:
                    n_dock += 1
                    continue
                add_poly(p, WATER_POLY_KIND[s])
                n_poly += 1
    print(f'  水系線 {n_line}、水面 {n_poly}、與海面相連而略過 {n_dock}')

# ---- 輸出 ----
Q, YQ = 2.0, 10.0
total = 0
for key, data in sorted(buckets.items()):
    ix, iz = map(int, key.split('_'))
    c = np.array([OX + (ix + 0.5) * TS, OZ + (iz + 0.5) * TS])
    out = bytearray(struct.pack('<4sIII', b'RD02', len(data['lines']), len(data['polys']), len(data['piers'])))
    for kind, ends, pts in data['lines']:
        q = np.round((pts[:, :2] - c) * Q).astype('<i2')
        out += struct.pack('<BBH', kind, ends, len(q)) + q.tobytes()
        if kind & BRIDGE:
            out += np.round(pts[:, 2] * YQ).astype('<i2').tobytes() + (b'\0\0' if len(q) % 2 else b'')
    for x, z, dx, dz, y, kind in data['piers']:
        out += struct.pack('<hhbbhBBH', round((x - c[0]) * Q), round((z - c[1]) * Q), round(dx * 127), round(dz * 127), round(y * YQ), kind, 0, 0)
    for kind, verts, idx in data['polys']:
        q = np.round((verts - c) * Q).astype('<i2')
        out += struct.pack('<BBHI', kind, 0, len(q), len(idx)) + q.tobytes() + idx.astype('<u2').tobytes() + (b'\0\0' if len(idx) % 2 else b'')
    open(os.path.join(OUT_DIR, f'r_{key}.bin'), 'wb').write(out)
    total += len(out)
json.dump({
    'version': 1, 'tiles': sorted(buckets), 'origin_x': OX, 'origin_z': OZ, 'tile_size_m': TS, 'unit_m': 1 / Q,
    'source': 'Overture Maps Foundation release 2026-12-16.0（transportation/segment、base/water），OpenStreetMap 衍生資料；跨海橋的橋面高度與橋墩為遊戲推估',
    'license': 'ODbL-1.0', 'attribution': '© OpenStreetMap contributors；Overture Maps Foundation',
}, open(os.path.join(OUT_DIR, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
L['version'], L['generated'] = 'world_layout_v11', '2026-12-23'
json.dump(L, open(os.path.join(OUT, 'world_layout_v11.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('分塊', len(buckets), '合計', round(total / 1048576, 2), 'MiB')
