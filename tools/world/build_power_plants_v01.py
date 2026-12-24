#!/usr/bin/env python3
# 發電廠（world/power_plants_v01.bin）：廠區地面、機組、煙囪、煤倉、儲槽與廠內道路的配置
#
# 來源：Overture Maps Foundation（release 2026-12-16.0），只採用來源為 OpenStreetMap（ODbL-1.0，© OpenStreetMap contributors）
#       與 Shi 等人（2023），Zenodo，doi:10.5281/zenodo.8174931（CC BY 4.0）的圖徵：
#       base/infrastructure 的 plant（廠區範圍）與 generator（機組範圍）、buildings/building（建物輪廓）、
#       transportation/segment 的 service（廠內道路）。
#       各建物是鍋爐房、汽機房或煙囪，以及高度與煙囪尺寸，由 data/power_plants_v01.json 指定（人工判讀，來源註明於該檔）。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_power_plants_v01.py <infrastructure.parquet> <buildings.parquet> <segments.parquet> <public/world>
#   加上第五個參數 ground 時，只輸出廠區地面範圍（data/plant_ground_v01.json），供 build_plant_ground_v01.py 整平地形。
# 順序：build_roads_v06.py、build_islands_v02.py → 本程式 ground → build_plant_ground_v01.py（地形 v08）
#       → build_power_sites_v02.py → 本程式 → build_port_yard_v03.py。
#
# 內容：
#   1. 範圍：廠區範圍內、建物周圍約 25 公尺；扣除公共道路、水路、變電所與海面。
#   2. 港區以外的部分整平成平台；有坡度時沿等高線方向分階。港區內沿用港區地面，只記錄範圍供房屋與樹木避讓。
#   3. 建物：指定的部位依種類建模；其餘依輪廓分為油槽、圓頂煤倉、廠房、辦公樓與多邊形建物。
#   本島水平比例為 0.5：建物高度取實際的 0.7、煙囪直徑取 0.7、煙囪高度取 0.8；沒有來源的高度為推估，需驗證。
#
# 格式與 power_sites_v02.bin 相同（'PS01'），另外：
#   平台「往下延伸」為 0 者只記錄範圍，不繪製。
#   場內道路的最後一個 u16 不為 0 時為多邊形建物：該值為高度（0.05 m），點數的高 8 位元為種類（0＝一般建物）。
#   設施的最後一個 u16 為輸煤廊道低端的高度（0.05 m）；煙囪（種類 30～34）的長為底部直徑、寬為頂部直徑。
import json, math, os, struct, subprocess, sys, tempfile
from collections import Counter
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.ops import unary_union

SRC, BLD, SEG, OUT = sys.argv[1:5]
GROUND = sys.argv[5:] == ['ground']
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
PLANTS = json.load(open(os.path.join(HERE, 'data', 'power_plants_v01.json'), encoding='utf-8'))['plants']
# 重建時本步驟早於廠區整平（v16）與地表分類（v17），先讀水壩步驟輸出的 v15
LAYOUT_FILE = next(p for p in (os.path.join(OUT, f'world_layout_{v}.json') for v in ('v17', 'v16', 'v15')) if os.path.exists(p))
L = json.load(open(LAYOUT_FILE, encoding='utf-8'))
WIDTH = {1: 11, 2: 10, 3: 10, 4: 8, 5: 6.5, 6: 4.5, 7: 4, 10: 5, 11: 4.4, 12: 9.4, 13: 8.4, 14: 11, 15: 5, 16: 5.8, 17: 9.4, 20: 16, 21: 8, 22: 5}
# 設施種類，與 src/scene/power/siteData.ts、plantData.ts 一致
SHED, BLOCK, TANK, SILO, PILE, MAST, BUND, POLY = 0, 1, 2, 3, 5, 6, 7, -1
BAND, COLOR, PLAIN, STEEL, GIRAFFE = 30, 31, 32, 33, 34
BOILER, TURBINE, DOME, CONTAIN, ESP, HRSG, BELT, GALLERY, DUCT, REACTOR = 40, 41, 42, 43, 44, 45, 46, 47, 48, 49
NAMES = {SHED: '廠房', BLOCK: '辦公樓', TANK: '油槽', SILO: '筒倉', PILE: '煤堆', MAST: '高桿燈', BUND: '防溢堤', POLY: '多邊形建物', BAND: '煙囪（紅白）', COLOR: '煙囪（彩色）',
         PLAIN: '煙囪（混凝土）', STEEL: '煙囪（鋼）', GIRAFFE: '煙囪（長頸鹿）', BOILER: '鍋爐房', TURBINE: '汽機房', DOME: '圓頂煤倉', CONTAIN: '圍阻體', ESP: '集塵與脫硫設備',
         HRSG: '廢熱回收鍋爐', BELT: '輸煤廊道（斜）', GALLERY: '輸煤廊道（平）', DUCT: '煙道', REACTOR: '反應器廠房'}
STYLE = {'band': BAND, 'color': COLOR, 'plain': PLAIN, 'steel': STEEL, 'giraffe': GIRAFFE}
PART = {'boiler': BOILER, 'unit': BOILER, 'hall': TURBINE, 'esp': ESP, 'hrsg': HRSG, 'duct': DUCT, 'reactor': REACTOR, 'containment': CONTAIN}
TRAFO = 22
NAMES[TRAFO] = '主變壓器'
SOLID = {BAND, COLOR, PLAIN, STEEL, GIRAFFE}
V_STACK, D_STACK = 0.8, 0.7
D_CONTAIN = 0.65                    # 圍阻體直徑的比例：照水平比例 0.5 會顯得過瘦
CORE_M = 13.0                       # 建物周圍納入廠區地面的寬度（遊戲公尺）
STEP_M = 3.0                        # 平台內的地形高差超過時分階

FRAMES = [(0.5, 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0, (0.0, 1380.0, 121.2328, 25.0777), (119.95, 21.8, 122.1, 25.4))]
for r in L['regions']:
    if r['id'] in ('kinmen', 'penghu'):
        p = r['projection']
        FRAMES.append((p['horizontal_scale'], 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale'],
                       (p['anchor_game_x'], p['anchor_game_z'], p['anchor_lon'], p['anchor_lat']), (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))


def frame(lon, lat):
    return next(f for f in FRAMES if f[4][0] < lon < f[4][2] and f[4][1] < lat < f[4][3])


def project(g, f):
    _, mx, mz, (gx, gz, lon, lat), _ = f
    return shapely.transform(g, lambda c: np.column_stack((gx + (c[:, 0] - lon) * mx, gz + (lat - c[:, 1]) * mz)))


def sample(xy):
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        return np.fromfile(b).reshape(-1, 4)


rng = lambda x, z, k=0: (math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453) % 1.0
polys = lambda g: [s for s in shapely.get_parts(g) if s.geom_type == 'Polygon']
opened = lambda g, r: g.buffer(-r, join_style='mitre').buffer(r, join_style='mitre')


def near_plants(table, reach=0.02):
    '''只留下電廠附近的圖徵'''
    g = shapely.from_wkb(np.array(table.column('geometry').to_pylist(), dtype=object))
    k = np.unique(STRtree(g).query([shapely.box(*[p['at'][0] - reach, p['at'][1] - reach, p['at'][0] + reach, p['at'][1] + reach]) for p in PLANTS], predicate='intersects')[1])
    return table.take(k), g[k]


# ---- 來源圖徵 ----
t = pq.read_table(SRC, columns=['class', 'geometry', 'sources', 'source_tags'])
t = t.filter(np.isin(np.array(t.column('class').to_pylist()), ['plant', 'generator']))
t, geo = near_plants(t)
kinds = t.column('class').to_pylist()
osm = [s[0]['dataset'] == 'OpenStreetMap' for s in t.column('sources').to_pylist()]
tags = [dict(v or []) for v in t.column('source_tags').to_pylist()]
ranges = [g for g, k, o, tag in zip(geo, kinds, osm, tags) if k == 'plant' and o and g.geom_type != 'Point' and not any(s in tag.get('plant:source', '') for s in ('solar', 'wind', 'hydro'))]
gens = [g for g, k, o in zip(geo, kinds, osm) if k == 'generator' and o and g.geom_type != 'Point']

t, bgeo = near_plants(pq.read_table(BLD, columns=['geometry', 'height', 'num_floors', 'sources']))
ok = [s[0]['dataset'] == 'OpenStreetMap' or 'zenodo' in json.dumps(s[0]).lower() for s in t.column('sources').to_pylist()]
bh = [h or (f or 0) * 3.4 for h, f in zip(t.column('height').to_pylist(), t.column('num_floors').to_pylist())]
btree = STRtree(bgeo)
print('廠區範圍', len(ranges), '機組範圍', len(gens), '建物', sum(ok), '／', len(ok))

t = pq.read_table(SEG, columns=['class', 'geometry', 'sources'])
t = t.filter(np.array(t.column('class').to_pylist()) == 'service')
t, sgeo = near_plants(t)
sgeo = sgeo[[s[0]['dataset'] == 'OpenStreetMap' for s in t.column('sources').to_pylist()]]
stree = STRtree(sgeo)


# ---- 公共道路、水路、電塔與變電所 ----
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


CLEAR = [0.8, 3.6, 4.6, 6.2, 1.2, 1.4, 4.0]       # 依 src/scene/power/towerSpec.ts 的塔型順序
pylons = [shapely.box(x - CLEAR[k], z - CLEAR[k], x + CLEAR[k], z + CLEAR[k]) for x, z, k in towers()]
ptree = STRtree(pylons)


def substations():
    b = open(os.path.join(OUT, 'power_sites_v02.bin'), 'rb').read()
    o = 16
    for _ in range(struct.unpack_from('<I', b, 4)[0]):
        x, z, _, _, n, _ = struct.unpack_from('<ffffHH', b, o)
        yield shapely.Polygon(np.frombuffer(b, '<i2', n * 2, o + 20).reshape(-1, 2) / 10 + [x, z]).buffer(0)
        o += 20 + n * 4 + n + (-n % 4)


# 只輸出範圍時變電所的資料還沒依新地形重建，不扣除
subs = [] if GROUND else list(substations())
utree = STRtree(subs)

out_pads, out_items, out_roads = [], [], []
stat, note = Counter(), []


def oriented(g):
    '''最小外接矩形：中心、長軸方向、長、寬'''
    c = shapely.get_coordinates(g.minimum_rotated_rectangle)
    e1, e2 = c[1] - c[0], c[2] - c[1]
    if np.hypot(*e1) < np.hypot(*e2):
        e1, e2 = e2, e1
    return c[:4].mean(0), math.atan2(e1[1], e1[0]), float(np.hypot(*e1)), float(np.hypot(*e2))


def quad(m, ang, w, d):
    c, s = math.cos(ang), math.sin(ang)
    return shapely.Polygon([(m[0] + e * w / 2 * c - f * d / 2 * s, m[1] + e * w / 2 * s + f * d / 2 * c) for e, f in ((-1, -1), (1, -1), (1, 1), (-1, 1))])


def simple(g):
    '''把有洞的多邊形切成沒有洞的，供執行期直接三角化'''
    for s in polys(g):
        if s.area < 12:
            continue
        if not s.interiors:
            yield s
            continue
        c = shapely.Polygon(s.interiors[0]).centroid
        x0, z0, x1, z1 = s.bounds
        yield from simple(s.intersection(shapely.box(x0 - 1, z0 - 1, c.x, z1 + 1)))
        yield from simple(s.intersection(shapely.box(c.x, z0 - 1, x1 + 1, z1 + 1)))


for no, plant in enumerate(PLANTS):
    lon, lat = plant['at']
    F = frame(lon, lat)
    hs = F[0]
    V = 0.7 if hs < 1 else 0.85     # 建物高度比例
    at = shapely.Point(lon, lat)
    P = lambda q: np.array(shapely.get_coordinates(project(shapely.Point(q), F))[0])
    zone_ll = min(ranges, key=lambda g: g.distance(at))
    zone = project(zone_ll, F).buffer(0)
    items = []                      # (種類, 占地, 中心, 方向, 長, 寬, 高, 亂數或 None, 是否指定)
    used = set()

    def add(kind, m, ang, w, d, h, seed=None, fixed=True, foot=None, ring=None):
        items.append(dict(kind=kind, m=np.asarray(m, float), ang=ang, w=w, d=d, h=h, seed=seed, fixed=fixed, ring=ring,
                          foot=foot if foot is not None else (shapely.Point(m).buffer(w / 2) if kind in SOLID or kind in (TANK, SILO, DOME, CONTAIN) else quad(m, ang, w, d))))

    def pick(pt):
        hit = [j for j in btree.query(shapely.Point(pt), predicate='within')]
        if hit:
            used.add(int(hit[0]))
            return project(bgeo[hit[0]], F).buffer(0)
        return None

    around = [project(bgeo[j], F).buffer(0) for j in btree.query(zone_ll, predicate='intersects')]
    atree = STRtree(around)

    def clearer(options):
        '''候選位置中離其他建物最遠、且在廠區內的一個'''
        far = []
        for q in options:
            pt = shapely.Point(q)
            far.append((min(20.0, pt.distance(around[atree.nearest(pt)])) if zone.contains(pt) else -1.0) - (30 if any(o['foot'].distance(pt) < 1 for o in items) else 0))
        return int(np.argmax(np.round(far, 1)))

    def body(kind, g, h):
        '''輪廓接近矩形時用矩形，否則保留多邊形'''
        m, ang, w, d = oriented(g)
        if g.area / (w * d) > 0.86:
            add(kind, m, ang, w, d, h)
        else:
            ring = shapely.get_coordinates(shapely.geometry.polygon.orient(shapely.Polygon(g.exterior).simplify(0.5)))[:-1]
            add(kind, g.centroid.coords[0], 0, 0, 0, h, foot=g, ring=ring)

    halls = []
    for part in plant.get('parts', []):
        shapes = []
        for q in part.get('at', []):
            g = pick(q)
            if g is None:
                note.append(f"{plant['id']}：{part['kind']} {q} 不在任何建物內")
            else:
                shapes.append(g)
        for q in part.get('generator', []):
            g = min((g for g in gens), key=lambda g: g.distance(shapely.Point(q)))
            if g.distance(shapely.Point(q)) > 1e-4:
                note.append(f"{plant['id']}：找不到機組範圍 {q}")
            shapes.append(project(g, F).buffer(0))
        for g in shapes:
            m, ang, w, d = oriented(g)
            k, h = part['kind'], part['h'] * V
            if k == 'hall':
                halls.append((m, ang, w, d))
            if k == 'containment':
                r = math.sqrt(g.area / math.pi) * 2 * D_CONTAIN / hs
                add(CONTAIN, m, 0, r, r, h)
            elif k == 'ccgt':
                # 複循環機組：一側為汽機房，另一側為並排的廢熱回收鍋爐，各有一支鋼煙囪
                c, s = math.cos(ang), math.sin(ang)
                e = 1 if clearer([m + np.array([-s, c]) * d * 0.56, m - np.array([-s, c]) * d * 0.56]) == 0 else -1
                put = lambda a, b: m + np.array([a * c - e * b * s, a * s + e * b * c])
                add(TURBINE, put(0, -d * 0.24), ang, w * 0.96, d * 0.46, h * 0.85)
                halls.append((put(0, -d * 0.24), ang, w * 0.96, d * 0.46))
                n = max(2, min(5, round(w / hs / 45)))
                for i in range(n):
                    a = (i + 0.5) / n * w - w / 2
                    add(HRSG, put(a, d * 0.18), ang + e * math.pi / 2, d * 0.38, min(w / n * 0.6, 14.0), h * 1.05)
                    add(STEEL, put(a, d * 0.44), 0, 4.4, 4.2, 62 * V_STACK)
            elif k == 'train':
                # 整組機組為一個範圍：由汽機房側依序為鍋爐房、集塵設備、脫硫設備
                front = shapely.Point(P(part['front']))
                c, s = math.cos(ang), math.sin(ang)
                e = 1 if (front.x - m[0]) * c + (front.y - m[1]) * s > 0 else -1
                put = lambda a: m + e * w * a * np.array([c, s])
                add(BOILER, put(0.26), ang, w * 0.42, d * 0.8, h)
                add(ESP, put(-0.08), ang, w * 0.2, d * 0.75, 30 * V)
                add(ESP, put(-0.33), ang, w * 0.24, d * 0.6, 40 * V)
            elif k == 'hrsg':
                n = max(1, round(w / d / 1.6)) if w / hs > 45 else 1
                ends = [np.array([c, s]) * (w * 0.5 + 2.8), np.array([c, s]) * (-w * 0.5 - 2.8)] if n == 1 else [np.array([-s, c]) * (d * 0.45 + 2.8), np.array([s, -c]) * (d * 0.45 + 2.8)]
                e = clearer([m + v for v in ends])
                c, s = math.cos(ang), math.sin(ang)
                for i in range(n):
                    a = (i + 0.5) / n * w - w / 2
                    q = m + a * np.array([c, s])
                    add(HRSG, q, (ang if n == 1 else ang + math.pi / 2) + e * math.pi, w * 0.96 if n == 1 else d * 0.9, d * 0.92 if n == 1 else w / n * 0.7, h)
                    add(STEEL, q + ends[e], 0, 4.4, 4.2, 60 * V_STACK)
            elif k == 'aux':
                body(REACTOR, g, h)
            elif k in ('hall', 'reactor'):
                body(PART[k], g, h)
            else:
                add(PART[k], m, ang, w, d, h)
    for part in plant.get('add', []):
        g = pick(part['along'])
        m0, ang, w, d = oriented(g)
        u = np.array([math.cos(ang), math.sin(ang)])
        v = np.array([-u[1], u[0]])
        if part['side'] == 'west' and v[0] > 0:
            v = -v
        for q in part['at']:
            a = (P(q) - m0) @ u
            add(PART[part['kind']], m0 + a * u + v * (d / 2 + part['offset'] * hs * 0.72), ang, part['w'] * hs, part['d'] * hs, part['h'] * V)
    for s in plant.get('stacks', []):
        pick(s['at'])
        add(STYLE[s['style']], P(s['at']), 0, s['base'] * D_STACK, s['top'] * D_STACK, s['h'] * V_STACK)

    # ---- 其餘建物 ----
    rest = []
    for j in btree.query(zone_ll, predicate='intersects'):
        j = int(j)
        if j in used or not ok[j]:
            continue
        g = project(bgeo[j], F).buffer(0)
        if g.geom_type == 'MultiPolygon':
            g = max(g.geoms, key=lambda s: s.area)
        if g.area < 14 or not zone.contains(g.representative_point()):
            continue
        rest.append((g, bh[j]))
    rest.sort(key=lambda o: -o[0].area)
    auto = plant.get('auto')
    stack_h = plant.get('stack_h')
    round_ = lambda g: 4 * math.pi * g.area / g.length ** 2 > 0.93
    # 圖資標示的高度遠大於寬度：是煙囪，不是大樓
    slim = lambda o: bool(o[1]) and o[1] > 60 and o[1] > 3 * math.sqrt(o[0].area) / hs
    tall = [o for o in rest if slim(o)]
    rest = [o for o in rest if not slim(o)]
    for g, real in tall:
        note.append(f"{plant['id']}：建物輪廓標示高 {real:.0f} m、面積 {g.area / hs ** 2:.0f} m²，視為煙囪")
        base = min(12.0, max(5.0, math.sqrt(g.area * 4 / math.pi) / hs)) * D_STACK
        add(STYLE[plant.get('stack_style', 'plain')], g.centroid.coords[0], 0, base, base * 0.72, (stack_h or real) * V_STACK)
    if auto in ('ccgt', 'waste', 'cogen', 'reactor') and rest:
        main = next(o for o in rest if not round_(o[0]))
        rest = [o for o in rest if o is not main]
        m, ang, w, d = oriented(main[0])
        c, s = math.cos(ang), math.sin(ang)
        put = lambda a, b: m + np.array([a * c - b * s, a * s + b * c])
        # 主建物外側的位置
        def beside(gap):
            spots = [put(a, b) for a, b in ((0, d / 2 + gap), (0, -d / 2 - gap), (w / 2 + gap, 0), (-w / 2 - gap, 0), (w * 0.3, d / 2 + gap), (-w * 0.3, d / 2 + gap), (w * 0.3, -d / 2 - gap), (-w * 0.3, -d / 2 - gap))]
            return spots[clearer(spots)]
        if auto == 'ccgt':
            body(TURBINE, main[0], 28 * V)
            halls.append((m, ang, w, d))
            side = 1 if clearer([put(0, d / 2 + 14), put(0, -d / 2 - 14)]) == 0 else -1
            n = max(2, min(4, round(w / 24)))
            for i in range(n):
                a = (i + 0.5) / n * w * 0.9 - w * 0.45
                add(HRSG, put(a, side * (d / 2 + 11.5)), ang + side * math.pi / 2, 21.0, 9.0, 30 * V)
                add(STEEL, put(a, side * (d / 2 + 24.6)), 0, 4.4, 4.2, 60 * V_STACK)
        elif auto == 'waste':
            body(TURBINE, main[0], 34 * V)
            add(BOILER, put(w * 0.08, 0), ang, w * 0.42, d * 0.62, 48 * V)
            dot = [o for o in rest if round_(o[0]) and o[0].distance(main[0]) < 12 and o[0].area < 160]
            q = dot[0][0].centroid.coords[0] if dot else beside(6.0)
            rest = [o for o in rest if not (dot and o is dot[0])]
            if not tall:
                add(STYLE[plant.get('stack_style', 'plain')], q, 0, 7.4, 5.6, (stack_h or 120) * V_STACK)
        elif auto == 'cogen':
            add(BOILER, m, ang, min(w, 46), min(d, 40), 52 * V)
            if not tall:
                add(PLAIN, beside(8.0), 0, 7.4, 5.0, 100 * V_STACK)
        else:
            two = [main] + [o for o in rest if not round_(o[0])][:1]
            rest = [o for o in rest if not any(o is q for q in two)]
            for o in two:
                add(REACTOR, *oriented(o[0]), 52 * V)
            add(PLAIN, beside(9.0), 0, 5.6, 3.4, 100 * V_STACK)
    if auto == 'diesel' and halls:
        # 柴油機組：汽機房旁一排細鋼煙囪，每兩部機組一支
        m, ang, w, d = halls[0]
        c, s = math.cos(ang), math.sin(ang)
        n = 6 if plant['id'] == 'jianshan' else 4
        side = 1 if clearer([m + np.array([-s, c]) * (d / 2 + 8), m - np.array([-s, c]) * (d / 2 + 8)]) == 0 else -1
        for i in range(n):
            a = ((i + 0.5) / n - 0.5) * w * 0.8
            add(STEEL, m + np.array([a * c - side * (d / 2 + 5) * s, a * s + side * (d / 2 + 5) * c]), 0, 3.6, 3.4, 60 * V_STACK)
    for g, real in rest:
        m, ang, w, d = oriented(g)
        size = g.area / hs ** 2
        r = rng(*m, 4)
        if round_(g):
            D = math.sqrt(g.area * 4 / math.pi)
            real_d = D / hs
            if real_d > 95:
                add(DOME, m, 0, D, D, 0.42 * real_d * V, fixed=False)
            elif real_d > 15:
                add(TANK, m, r * 6.28, D, D, (real or min(20.0, max(11.0, 0.33 * real_d))) * V, fixed=False)
            else:
                add(TANK, m, r * 6.28, D, D, (real or max(5.0, real_d * 0.85)) * V, fixed=False)
            continue
        h = (real or (20 if size > 6000 else 15.5 if size > 2500 else 12 if size > 900 else 8.5 if size > 300 else 5)) * V
        if g.area / (w * d) < 0.8:
            if g.area > 40:
                add(POLY, g.centroid.coords[0], 0, 0, 0, h, fixed=False, foot=g, ring=shapely.get_coordinates(shapely.geometry.polygon.orient(g.simplify(0.4)))[:-1])
            continue
        if w / d > 8 and w / hs > 80 and plant['fuel'] == 'coal':
            add(GALLERY, m, ang, w, min(d, 4.0), 17 * V, fixed=False)
        elif size > 1500 or (size > 420 and r < 0.6):
            add(SHED, m, ang, w, d, h, fixed=False)
        else:
            add(BLOCK, m, ang, w, d, h, fixed=False)
    for p in plant.get('piles', []):
        g = pick(p['along'])
        _, ang, _, _ = oriented(g)
        v = np.array([-math.sin(ang), math.cos(ang)])
        for i in range(p['count']):
            q = P(p['at']) + v * (i - (p['count'] - 1) / 2) * (p['width'] + p['gap']) * hs
            add(PILE, q, ang, p['length'] * hs, p['width'] * hs, p['h'] * V, seed=0.12 + 0.05 * i, fixed=False)

    # ---- 避讓：公共道路、變電所、電塔與彼此重疊 ----
    ways = [lines[j][1].buffer(lines[j][0] + 0.4, cap_style='flat') for j in ltree.query(zone.buffer(20), predicate='intersects')]
    way = unary_union(ways) if ways else shapely.Polygon()
    sub = unary_union([subs[j].buffer(0.8) for j in utree.query(zone.buffer(5), predicate='intersects')] or [shapely.Polygon()])
    pyl = unary_union([pylons[j] for j in ptree.query(zone.buffer(5), predicate='intersects')] or [shapely.Polygon()])
    keep, lost = [], Counter()
    items.sort(key=lambda o: (not o['fixed'], -o['foot'].area))
    for it in items:
        f = it['foot']
        why = '道路' if f.intersection(way).area > (0.25 if it['fixed'] else 0.02) * f.area else '變電所' if f.intersection(sub).area > 0.03 * f.area else '電塔' if not it['fixed'] and f.intersects(pyl) else None
        if why is None:
            for o in keep:
                share = o['foot'].intersection(f).area / min(f.area, o['foot'].area)
                # 指定的部位可以相接或部分重疊（煙道接煙囪、反應器廠房高出汽機房）；其餘不可
                if share > (0.08 if not (it['fixed'] and o['fixed']) else 1.1 if DUCT in (it['kind'], o['kind']) or {it['kind'], o['kind']} <= {TURBINE, BOILER, REACTOR, CONTAIN} else 0.6):
                    why = '重疊'
                    break
        if why:
            lost[why] += 1
            if it['fixed']:
                note.append(f"{plant['id']}：{NAMES[it['kind']]} 因{why}略過")
        else:
            keep.append(it)
    items = keep
    # ---- 廠區地面 ----
    feet = unary_union([o['foot'] for o in items])
    core = feet.buffer(CORE_M).buffer(12).buffer(-12).intersection(zone.buffer(2)).difference(way).difference(sub)
    core = unary_union([s for s in polys(opened(core, 2.0).simplify(0.8)) if s.area > 250])
    core = unary_union([shapely.Polygon(s.exterior, [r for r in s.interiors if shapely.Polygon(r).area > 6000]) for s in polys(core)]).difference(way).difference(sub)
    core = unary_union([s for s in polys(opened(core, 2.0)) if s.area > 250])
    plant['_'] = (items, core, zone, way, sub, F)
    print(f"{plant['id']:11s} 面積 {core.area:8.0f} 項目 {len(items)} 略過 {dict(lost)}")
for s in note:
    print('  ', s)
if GROUND:
    rows = []
    for p in PLANTS:
        if p['_'][5][0] < 1:            # 金門與澎湖為 1:1 的高度網格，廠區平坦，不處理
            rows.append(json.dumps(dict(id=p['id'], rings=[[[round(v, 1) for v in q] for q in s.exterior.coords[:-1]] for s in polys(p['_'][1].simplify(2.0))]), separators=(',', ':')))
    with open(os.path.join(HERE, 'data', 'plant_ground_v01.json'), 'w', encoding='utf-8') as f:
        f.write('[\n' + ',\n'.join(rows) + '\n]\n')
    sys.exit()

def ortho(core, q, h):
    '''依坡度方向分階：回傳 [(多邊形, 頂面高, 最低地面)]'''
    out = []
    for s in polys(core):
        near = shapely.dwithin(s, shapely.points(q), 5.0)
        if not near.any():
            continue
        p, y = q[near], h[near]
        if np.ptp(y) <= STEP_M:
            out.append((s, y.max() + 0.2, y.min()))
            continue
        c = p.mean(0)
        g = np.linalg.lstsq(np.column_stack((p - c, np.ones(len(p)))), y, rcond=None)[0][:2]
        g = g / (np.hypot(*g) or 1)
        r = (p - c) @ g
        # 沿坡向切成寬度相近的幾階；每階寬度至少 26 公尺
        k = int(min(math.ceil(np.ptp(y) / STEP_M), max(1, np.ptp(r) // 26)))
        e = np.linspace(r.min() - 8, r.max() + 8, k + 1)
        t = np.array([-g[1], g[0]])
        steps = []
        for lo, hi in zip(e, e[1:]):
            m = (r >= lo - 5) & (r <= hi + 5)
            if m.any():
                steps.append([lo, hi, y[m].max() + 0.2, y[m].min()])
        # 高差不到 1 公尺的相鄰兩階合併
        merged = [steps[0]]
        for b in steps[1:]:
            a = merged[-1]
            if abs(a[2] - b[2]) < 1.0:
                a[1], a[2], a[3] = b[1], max(a[2], b[2]), min(a[3], b[3])
            else:
                merged.append(b)
        for lo, hi, top, low in merged:
            box = shapely.Polygon([c + lo * g - 2000 * t, c + hi * g - 2000 * t, c + hi * g + 2000 * t, c + lo * g + 2000 * t])
            out += [(b, top, low) for b in polys(s.intersection(box)) if b.area > 20]
    return out


def cells_of(mask, xs, zs, st):
    '''格點遮罩轉為多邊形，去除鋸齒'''
    b = [shapely.box(x - st / 2, z - st / 2, x + st / 2, z + st / 2) for x, z in zip(xs[mask], zs[mask])]
    return unary_union(b).buffer(st).buffer(-st).simplify(st * 1.2) if b else shapely.Polygon()


def store(it, y, seed=None, low=0.0):
    x, z = it['m']
    k = it['kind']
    if it['ring'] is not None:
        out_roads.append((it['ring'], y, it['h'], k if k != POLY else 0))
    else:
        out_items.append((x, z, y, k, int((it['seed'] if it['seed'] is not None else rng(x, z)) * 255.99), it['ang'], it['w'], it['d'], it['h'], low))
    stat[NAMES[k]] += 1


FENCE_M = 3.0
for no, plant in enumerate(PLANTS):
    items, core, zone, way, sub, F = plant['_']
    hs = F[0]
    x0, z0, x1, z1 = core.bounds
    st = 6.0
    xs, zs = (v.ravel() for v in np.meshgrid(np.arange(x0 - st, x1 + st * 2, st), np.arange(z0 - st, z1 + st * 2, st)))
    k = shapely.dwithin(core, shapely.points(xs, zs), 9.0)
    xs, zs = xs[k], zs[k]
    info = sample(np.column_stack((xs, zs)))
    h, cov = info[:, 0], info[:, 3]
    port = cells_of((cov == 8) | (info[:, 2] > 0.5), xs, zs, st)
    wet = cells_of(((h < 0.4) | (cov == 0)) & (cov != 8), xs, zs, st)
    land = unary_union([s for s in polys(opened(core.difference(port).difference(wet.buffer(2)), 2.5)) if s.area > 250])
    q = np.vstack((np.column_stack((xs, zs)), shapely.get_coordinates(land)))
    hq = np.concatenate((h, sample(shapely.get_coordinates(land))[:, 0])) if not land.is_empty else h
    pads = ortho(land, q, hq) if not land.is_empty else []
    # 港區內只記錄範圍
    for s in simple(core.intersection(port).simplify(1.5)):
        if s.area > 60:
            ring = shapely.get_coordinates(shapely.geometry.polygon.orient(s))[:-1]
            out_pads.append((ring, 0.0, 0.0, np.zeros(len(ring), bool), no))
    fence = zone.boundary
    for s, top, low in pads:
        for b in simple(s):
            ring = shapely.get_coordinates(shapely.geometry.polygon.orient(b))[:-1]
            mid = (ring + np.roll(ring, -1, 0)) / 2
            out_pads.append((ring, top, top - low + 1.5, shapely.distance(shapely.points(mid), fence) < FENCE_M, no))
    ptree_ = STRtree([s for s, _, _ in pads])
    ground = STRtree(shapely.points(np.column_stack((xs, zs))))

    def base(f):
        '''建物底部：所在平台中最低的一階；港區內為占地範圍的最低地面'''
        hit = [pads[j] for j in ptree_.query(f, predicate='intersects') if pads[j][0].intersection(f).area > 0.04 * f.area]
        if hit and sum(s.intersection(f).area for s, _, _ in hit) > 0.5 * f.area:
            return min(t for _, t, _ in hit)
        j = ground.query(f.buffer(5), predicate='intersects')
        return float(np.percentile(h[j], 10)) if len(j) else float(h[ground.nearest(f.centroid)])

    drop = 0
    for it in items:
        it['y'] = base(it['foot'])
        if it['y'] < 0.4 and not it['fixed']:
            drop += 1
            it['y'] = None
    items = [it for it in items if it['y'] is not None]
    # ---- 輸煤廊道：圓頂煤倉到最近的鍋爐房，由低到高 ----
    boilers = [o for o in items if o['kind'] == BOILER]
    if plant['fuel'] == 'coal' and boilers:
        for o in [o for o in items if o['kind'] == DOME]:
            t = min(boilers, key=lambda b: np.hypot(*(b['m'] - o['m'])))
            v = t['m'] - o['m']
            D = float(np.hypot(*v))
            v = v / D
            a, b = o['m'] + v * o['d'] * 0.42, t['m'] - v * min(t['w'], t['d']) * 0.42
            l = float(np.hypot(*(b - a)))
            belt = dict(kind=BELT, m=(a + b) / 2, ang=math.atan2(v[1], v[0]), w=l, d=2.6, h=t['y'] + t['h'] * 0.72 - o['y'], seed=None, ring=None, fixed=False, y=o['y'], foot=quad((a + b) / 2, math.atan2(v[1], v[0]), l, 2.6))
            tall = [q for q in items if q is not o and q is not t and q['foot'].intersects(belt['foot']) and q['h'] > 11]
            if 30 < l < 420 and not tall:
                store(belt, belt['y'], low=o['h'] * 0.5)
    # ---- 主變壓器：汽機房外側 ----
    feet = unary_union([o['foot'].buffer(0.8) for o in items])
    for o in [o for o in items if o['kind'] == TURBINE and o['ring'] is None and plant['fuel'] != 'waste']:
        c, s = math.cos(o['ang']), math.sin(o['ang'])
        rows = []
        for e in (1, -1):
            row = []
            for a in np.arange(-o['w'] / 2 + 7, o['w'] / 2 - 6, 13.0 if hs < 1 else 18.0):
                m = o['m'] + np.array([a * c - e * (o['d'] / 2 + 6.2) * s, a * s + e * (o['d'] / 2 + 6.2) * c])
                f = quad(m, o['ang'], 8.4, 6.8)
                if core.contains(f) and not f.intersects(feet):
                    row.append((m, f))
            rows.append(row)
        row = max(rows, key=len)[:10]
        for m, f in row:
            store(dict(kind=TRAFO, m=m, ang=o['ang'], w=8.0, d=6.5, h=5.2, seed=None, ring=None), base(f))
        if row:
            feet = unary_union([feet] + [f.buffer(0.8) for _, f in row])
    for it in items:
        store(it, it['y'])
    # ---- 廠內道路與高桿燈 ----
    half = 2.1 if hs < 1 else 3.0
    drives = [project(sgeo[j], F) for j in stree.query(shapely.box(*min(ranges, key=lambda g: g.distance(shapely.Point(plant['at']))).bounds), predicate='intersects')]
    drives = [g for g in drives if g.intersects(core)]
    n_mast = 0
    lamps = []
    if sum(g.intersection(core).length for g in drives) < 0.004 * core.area:
        # 圖資沒有廠內道路：沿主要廠房外圍補一圈
        main = unary_union([o['foot'] for o in items if o['fixed'] and o['foot'].area > 60] or [feet]).buffer(9).buffer(-9)
        drives += [shapely.LineString(s.buffer(6.0, join_style='mitre').exterior.coords) for s in polys(main) if s.area > 400]
    if drives:
        lane = unary_union([g.buffer(half, cap_style='flat', join_style='mitre') for g in drives]).difference(feet)
        for s, top, _ in pads:
            for b in simple(opened(lane.intersection(s.buffer(-0.6)), 1.0).simplify(0.2)):
                out_roads.append((shapely.get_coordinates(shapely.geometry.polygon.orient(b))[:-1], top, 0, 0))
        for g in shapely.get_parts(shapely.line_merge(unary_union(drives).intersection(core.buffer(-2)))):
            if g.geom_type != 'LineString':
                continue
            for a in np.arange(20.0, g.length, 58.0):
                p0, p1 = np.array(g.interpolate(a - 1).coords[0]), np.array(g.interpolate(a + 1).coords[0])
                v = p1 - p0
                m = p0 + np.array([-v[1], v[0]]) / (np.hypot(*v) or 1) * (half + 1.4)
                f = shapely.Point(m).buffer(1.0)
                if core.contains(f) and not f.intersects(feet) and not f.intersects(lane) and all(np.hypot(*(m - o)) > 48 for o in lamps):
                    lamps.append(m)
                    store(dict(kind=MAST, m=m, ang=math.atan2(v[1], v[0]), w=1.0, d=1.0, h=24.0, seed=None, ring=None), base(f))
    print(f"{plant['id']:11s} 平台 {len(pads):3d} 階高 {min((t for _, t, _ in pads), default=0):6.1f}～{max((t for _, t, _ in pads), default=0):6.1f} 最大墊高 {max((t - l for _, t, l in pads), default=0):5.1f} 港區 {core.intersection(port).area / core.area:.2f} 水面 {core.intersection(wet).area / core.area:.2f} 略過 {drop} 高桿燈 {len(lamps)}")
print(dict(stat))

# ---- 輸出 ----
buf = bytearray(struct.pack('<4sIII', b'PS01', len(out_pads), len(out_items), len(out_roads)))
for ring, y, depth, wall, i in out_pads:
    c = ring.mean(0).round(1)
    q = np.round((ring - c) * 10)
    assert np.abs(q).max() < 32767
    buf += struct.pack('<ffffHH', c[0], c[1], y, depth, len(q), i) + q.astype('<i2').tobytes() + bytes(int(w) for w in wall)
    buf += bytes(-len(buf) % 4)
for x, z, y, kind, seed, ang, w, d, h, low in out_items:
    buf += struct.pack('<fffBBHHHHH', x, z, y, kind, seed, round(ang / (2 * math.pi) * 65536) % 65536, round(w * 20), round(d * 20), round(h * 20), round(low * 20))
for ring, y, h, kind in out_roads:
    c = ring.mean(0).round(1)
    q = np.round((ring - c) * 10)
    assert len(q) < (256 if h else 65536) and np.abs(q).max() < 32767
    buf += struct.pack('<fffHH', c[0], c[1], y, len(q) | kind << 8, round(h * 20)) + q.astype('<i2').tobytes()
with open(os.path.join(OUT, 'power_plants_v01.bin'), 'wb') as f:
    f.write(buf)
print('平台', len(out_pads), '設施', len(out_items), '場內道路與多邊形建物', len(out_roads), '位元組', len(buf))
