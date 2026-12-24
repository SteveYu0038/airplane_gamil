#!/usr/bin/env python3
# 各地大型建物（world/facilities/v01/）：廠房與倉庫、科技廠、校舍、醫院與辦公樓、賣場、體育館、溫室
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）buildings/building 與 base/land_use，內容為下列兩個來源：
#       OpenStreetMap（ODbL-1.0，© OpenStreetMap contributors）與
#       Shi 等人（2023）「A first high-quality vector data of buildings in East Asian countries based on a comprehensive
#       large-scale mapping framework」，Zenodo，doi:10.5281/zenodo.8174931（CC BY 4.0）。
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件；須在 build_power_plants_v01.py、build_power_v01.py、build_energy_v01.py、build_stations_v01.py 之後執行）：
#   python3 -I tools/world/build_facilities_v01.py <buildings.parquet> <land_use.parquet> <public/world> <roads.parquet>…
#   buildings.parquet：欄位 class, geometry, height, num_floors, names；全台占地 700 平方公尺以上或有名稱的建物
#
# 內容：
#   1. 位置與平面輪廓取自來源，依遊戲比例縮放（本島 0.5、離島 1:1），扣除道路。接近矩形的以外接矩形表示，其餘保留多邊形。
#   2. 類別依來源標示、名稱與所在的土地使用判斷；高度取來源標示，沒有標示的依類別與面積推估（需驗證）。
#   3. 不在市街上的廠區另有整地平台與圍牆（範圍為建物外擴，非實際地界）。
#   4. 坡地上的建物依坡度分階，以擋土牆撐起平台（見 hillside.py）；機場進場面內的建物降低高度。
#   住宅、廟宇、車站、體育場、軍事與機場用地不在此處理；港區、發電廠、變電所、車站、地標場地內不放。
import ast, json, math, os, re, struct, subprocess, sys, tempfile
import numpy as np
import pyarrow.parquet as pq
import shapely
import shapely.affinity
from shapely import STRtree
from shapely.geometry import Polygon

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hillside import Lot, settle  # noqa: E402
from rail_lines import railways  # noqa: E402

BLD, LAND, OUT, *ROADS = sys.argv[1:]
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
DEST = os.path.join(OUT, 'facilities/v01')
L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
FARM, URBAN, PORT = 2, 3, 8
# 種類代碼與 src/scene/facility/facilityData.ts 的 FacilityKind 一致；0（廠房倉庫）沿用 YardKind
SHED, FAB, SCHOOL, OFFICE, RETAIL, HALL, GREEN = 0, 40, 41, 42, 43, 44, 45
NAMES = {SHED: '廠房倉庫', FAB: '科技廠', SCHOOL: '校舍', OFFICE: '醫院與辦公樓', RETAIL: '賣場', HALL: '體育館與禮堂', GREEN: '溫室'}
TILE_M = 20000.0
FILL = 0.84                     # 輪廓占外接矩形的比例超過此值時以矩形表示
ROAD_GAP_M = 1.2
PAD_M = 5.0                     # 廠區平台比建物外擴的距離
PAD_RISE_M = 0.12
HOME = {'apartments', 'residential', 'house', 'terrace', 'detached', 'dormitory', 'semidetached_house', 'bungalow', 'farm', 'garage', 'garages', 'roof', 'carport', 'shelter', 'parking'}
SKIP = HOME | {'temple', 'church', 'mosque', 'monastery', 'shrine', 'chapel', 'cathedral', 'religious', 'train_station', 'transportation', 'stadium', 'grandstand', 'pavilion', 'bunker', 'military', 'bridge_structure', 'toilets', 'storage_tank', 'silo', 'ruins'}
CLASS_KIND = {
    **dict.fromkeys(('industrial', 'warehouse', 'factory', 'manufacture', 'hangar', 'farm_auxiliary', 'shed', 'barn', 'service', 'cowshed', 'sty', 'stable', 'garage', 'agricultural'), SHED),
    **dict.fromkeys(('school', 'university', 'college', 'kindergarten', 'library'), SCHOOL),
    **dict.fromkeys(('hospital', 'public', 'government', 'office', 'civic', 'commercial', 'hotel', 'fire_station', 'post_office', 'courthouse', 'bank'), OFFICE),
    **dict.fromkeys(('retail', 'supermarket', 'kiosk'), RETAIL),
    **dict.fromkeys(('sports_hall', 'sports_centre'), HALL),
    'greenhouse': GREEN,
}
LAND_KIND = {'industrial': SHED, 'works': SHED, 'farmyard': SHED, 'school': SCHOOL, 'university': SCHOOL, 'college': SCHOOL, 'kindergarten': SCHOOL, 'hospital': OFFICE, 'commercial': OFFICE, 'retail': RETAIL, 'greenhouse_horticulture': GREEN, 'plant_nursery': GREEN}
LAND_SKIP = {'military', 'base', 'airfield', 'barracks', 'range', 'naval_base', 'railway', 'religious', 'cemetery', 'grave_yard', 'stadium', 'track', 'pitch', 'water_hazard'}
MIN_REAL = {SHED: 700, FAB: 700, SCHOOL: 500, OFFICE: 700, RETAIL: 1200, HALL: 500, GREEN: 700}
RE_HALL = re.compile('體育館|活動中心|運動中心|巨蛋|禮堂|球館|球場館|游泳|集會堂')
RE_HOTEL = re.compile('飯店|酒店|旅館|會館|度假村')
RE_SKIP = re.compile('地下街|地下|停車|田徑場|棒球場|足球場|體育場|宮$|廟$|寺$|殿$|堂$|車站|火車站|高鐵|捷運|塔$|摩天輪|營區|軍')
RE_FAB = re.compile('台積|臺積|TSMC|聯電|聯華電子|友達|群創|力晶|力積|美光|華邦|旺宏|世界先進|日月光|矽品|南亞科|瀚宇|彩晶|^P[0-9]|[Ff]ab|晶圓|光電|半導體|電子')
# 科學園區（實際中心與半徑，公里；依一般地理位置設定，需驗證）：大型廠房多為科技廠
PARKS = [(121.005, 24.775, 2.6), (120.615, 24.212, 2.6), (120.275, 23.105, 3.6), (120.272, 22.885, 2.2), (121.19, 24.885, 1.6), (120.905, 24.70, 1.6), (120.62, 24.285, 1.6), (120.465, 23.72, 1.4), (121.62, 25.06, 1.4)]

rng_of = lambda x, z, k=0: (math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453) % 1.0


def sample(xy):
    """以遊戲本身的地形函式取樣：高度、是否為不放建物的場地、畫面用的地表分類"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover', 'all'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        o = np.fromfile(b).reshape(-1, 4)
        return o[:, 0], o[:, 2] > 0.5, o[:, 3].astype(int), o[:, 1]


# ---- 投影 ----
MX, MZ = 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0
FRAMES = [('main', 0.5, lambda c: np.column_stack(((c[:, 0] - 121.2328) * MX, 1380 + (25.0777 - c[:, 1]) * MZ)), (119.95, 21.8, 122.1, 25.4))]
for r in L['regions']:
    if r['id'] in ('kinmen', 'penghu'):
        p = r['projection']
        mx, mz = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale']
        f = lambda c, p=p, mx=mx, mz=mz: np.column_stack((p['anchor_game_x'] + (c[:, 0] - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - c[:, 1]) * mz))
        FRAMES.append((r['id'], p['horizontal_scale'], f, (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))

tree = ast.parse(open(os.path.join(REPO, 'tools/world/find_quays_v01.py'), encoding='utf-8').read())
ROAD_W = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') == 'ROAD_W')


def site_rings(name):
    """變電所、發電廠的場地範圍（PS01 格式的平台）"""
    b = open(os.path.join(OUT, name), 'rb').read()
    o = 16
    for _ in range(struct.unpack_from('<I', b, 4)[0]):
        x, z, _, _, n, _ = struct.unpack_from('<ffffHH', b, o)
        yield Polygon(np.frombuffer(b, '<i2', n * 2, o + 20).reshape(-1, 2) / 10 + [x, z]).buffer(6)
        o += 20 + n * 4 + n + (-n % 4)


def station_rings():
    """車站的月台、高架大廳與站房範圍（build_stations_v01.py 的輸出）"""
    for st in json.load(open(os.path.join(OUT, 'stations_v01.json'), encoding='utf-8'))['stations']:
        o = np.array([st['x'], st['z']])
        for v in [q[1:] for q in st['p']] + ([st['h']] if 'h' in st else []):
            e = np.array(v).reshape(-1, 4) / 10
            yield Polygon(np.concatenate((e[:, :2], e[::-1, 2:])) + o).buffer(3)
        for _, *v in st.get('b', []):
            yield Polygon(np.array(v).reshape(-1, 2) / 10 + o).buffer(4)



# ---- 讀取與分類 ----
t = pq.read_table(BLD, columns=['class', 'geometry', 'height', 'num_floors', 'names'])
raw = shapely.from_wkb(t.column('geometry').to_numpy(zero_copy_only=False))
cls = np.array([c or '' for c in t.column('class').to_pylist()])
name = [(n or {}).get('primary') or '' for n in t.column('names').to_pylist()]
high = np.nan_to_num(t.column('height').to_numpy(zero_copy_only=False).astype(float))
floors = np.nan_to_num(t.column('num_floors').to_numpy(zero_copy_only=False).astype(float))
lonlat = shapely.get_coordinates(shapely.centroid(raw))
KX, KY = 111320 * math.cos(math.radians(24.0)), 110700.0
flat = shapely.transform(raw, lambda c: c * [KX, KY])
area = shapely.area(flat)
env = shapely.get_coordinates(shapely.get_exterior_ring(shapely.oriented_envelope(flat))).reshape(-1, 5, 2)
e = np.hypot(*(env[:, 1:3] - env[:, 0:2]).transpose(2, 0, 1))
short, long = e.min(1), e.max(1)

lt = pq.read_table(LAND, columns=['class', 'geometry'])
lc = np.array([c or '' for c in lt.column('class').to_pylist()])
want = np.nonzero(np.isin(lc, [*LAND_KIND, *LAND_SKIP, 'residential', 'farmland', 'orchard']))[0]
lg = shapely.from_wkb(lt.column('geometry').to_numpy(zero_copy_only=False)[want])
poly = np.isin(shapely.get_type_id(lg), [3, 6])
lg, lc = lg[poly], lc[want][poly]
la = shapely.area(lg)
use = np.full(len(raw), '', dtype=object)
best = np.full(len(raw), np.inf)
for i, j in zip(*STRtree(lg).query(shapely.points(lonlat), predicate='within')):
    if la[j] < best[i]:
        best[i], use[i] = la[j], lc[j]


def classify(i):
    """回傳種類；None＝不放"""
    c, n, u, a = cls[i], name[i], use[i], area[i]
    # 過大的輪廓是誤標為建物的整個廠區
    if c in SKIP or RE_SKIP.search(n) or u in LAND_SKIP or a > 160000 or long[i] > 900:
        return None
    if RE_HALL.search(n):
        return HALL
    if c in CLASS_KIND:
        k = CLASS_KIND[c]
    elif c:
        return None
    elif u in LAND_KIND:
        k = LAND_KIND[u]
    elif u in ('farmland', 'orchard'):
        k = SHED if a >= 1100 else None
    elif u == 'residential':
        # 住宅區內沒有標示的大面積輪廓多半是連棟住宅合在一起
        k = SHED if short[i] >= 45 and a >= 3000 else None
    else:
        k = SHED if short[i] >= 30 and a >= 1800 or a >= 5000 else None
    if k is None or a < MIN_REAL[k]:
        return None
    # 只有名稱、沒有類別的飯店
    if k == SHED and not c and RE_HOTEL.search(n):
        return OFFICE
    if k == SHED and (a > 5000 and RE_FAB.search(n) or a > 6000 and any(math.hypot((lonlat[i][0] - lo) * KX, (lonlat[i][1] - la_) * KY) < r * 1000 for lo, la_, r in PARKS)):
        return FAB
    # 工業區內的高樓是廠辦大樓；高度遠大於寬度的是煙囪或塔架
    if k == SHED and (high[i] > 22 or floors[i] >= 5):
        return OFFICE if short[i] > 11 and high[i] < short[i] * 6 else None
    # 高樓型百貨與校舍以大樓表示
    if k in (RETAIL, SCHOOL, HALL) and (high[i] > 45 or floors[i] > 11):
        return OFFICE
    if k == SCHOOL and 26 < short[i] < 75 and long[i] < 2.0 * short[i] and a > 0.8 * short[i] * long[i] and a > 900:
        return HALL
    if k == OFFICE and not c and a > 6000 and u == 'commercial':
        return RETAIL
    return k


kind = np.array([-1 if (k := classify(i)) is None else k for i in range(len(raw))])
print('分類：', '、'.join(f'{n} {(kind == k).sum()}' for k, n in NAMES.items()), flush=True)


def height_of(i, k, real):
    """實際高度（公尺）：有標示的照標示，否則依類別與面積推估"""
    r = rng_of(*(lonlat[i] * 1000))
    if high[i] > 3:
        return min(high[i], 9.0 if k == GREEN else 60.0 if k in (FAB, SCHOOL, RETAIL, HALL) else 160.0)
    if floors[i] > 0:
        # 離島沒有超高層建物，來源偶有誤植的樓層數
        return min(floors[i], 45 if lonlat[i][0] > 119.9 else 10) * (4.6 if k in (SHED, FAB, RETAIL) else 3.7) + 1.0
    if k == SHED:
        return 4.2 if short[i] < 18 and use[i] in ('farmland', 'farmyard') else 6.0 + min(9.0, math.sqrt(real) / 9) + r * 2
    if k == FAB:
        return 17 + min(16.0, math.sqrt(real) / 11) + r * 5
    if k == SCHOOL:
        return 3.7 * (1 + (real > 400) + (real > 800) + (r > 0.45) + (r > 0.85)) + 1.2
    if k == OFFICE:
        big = cls[i] in ('hospital', 'office', 'hotel') or RE_HOTEL.search(name[i]) or use[i] in ('hospital', 'commercial')
        return 3.7 * round((5 + min(7, real / 900) + r * 4) if big else (2.6 + min(2.5, real / 1200) + r * 2.4)) + 1.5
    if k == RETAIL:
        return 7.5 + min(16.0, real / 1500) + r * 4
    if k == HALL:
        return 11 + min(12.0, math.sqrt(real) / 9)
    return 5.0


site = [g for f in ('power_sites_v02.bin', 'power_plants_v01.bin') for g in site_rings(f)] + list(station_rings())
site_tree = STRtree(site)
roads_raw = []
for f in ROADS:
    r = pq.read_table(f, columns=['class', 'geometry'])
    c = np.array([v or '' for v in r.column('class').to_pylist()])
    ok = np.nonzero(np.isin(c, list(ROAD_W)))[0]
    g = shapely.from_wkb(r.column('geometry').to_numpy(zero_copy_only=False)[ok])
    roads_raw.append((np.array([ROAD_W[v] for v in c[ok]]), g, shapely.bounds(g)))


def terraces(steps, lines, widths, line_tree, solid):
    """坡地各階的平台：比建物外擴數公尺，讓開道路、鄰棟與較高的平台；下坡側即為擋土牆"""
    shape = [q['shape'] for q in steps]
    own, near, flat = STRtree(shape), STRtree(solid), STRtree([Polygon(p[0]) for p in pads])
    done, todo = {}, []
    for i in sorted((i for i in range(len(steps)) if steps[i]['low'] > 0.3), key=lambda i: -steps[i]['y']):
        q = steps[i]
        margin = 1.3 if q['cover'] == URBAN else 6.0 if q['k'] == FAB else 1.6 if q['k'] == GREEN else 4.0
        # 擋土牆很高時平台收窄，避免懸在陡坡上
        margin = max(1.0, margin * min(1.0, 6.0 / max(q['low'], 0.1)))
        p = shapely.make_valid(shape[i].buffer(margin, join_style='mitre', mitre_limit=2.0))
        js = line_tree.query(p, predicate='dwithin', distance=7.0)
        lane = shapely.union_all(shapely.buffer(lines[js], widths[js] / 2 + 0.6, cap_style='flat')) if len(js) else Polygon()
        cut = [shape[j].buffer(0.15) for j in own.query(p, predicate='intersects') if j != i] + [solid[j].buffer(0.6) for j in near.query(p, predicate='intersects')]
        cut += [flat.geometries[j].buffer(0.1) for j in flat.query(p, predicate='intersects')]
        cut += [done[j] for j in own.query(p, predicate='dwithin', distance=8.0) if j in done]
        v = shapely.make_valid(p.difference(shapely.union_all(shapely.make_valid([lane, *cut])))).buffer(-0.4).buffer(0.4, join_style='mitre')
        v = max((g for g in getattr(v, 'geoms', [v]) if g.geom_type == 'Polygon'), key=lambda g: g.intersection(shape[i]).area, default=None)
        v = Polygon(v.exterior).simplify(0.3) if v is not None else None
        if v is None or not v.is_valid or v.intersection(shape[i]).area < 0.6 * shape[i].area or not 4 <= len(v.exterior.coords) <= 120:
            v = shape[i].buffer(0.3, join_style='mitre')
        done[i] = v
        todo.append((i, np.asarray(shapely.orient_polygons(Polygon(v.exterior)).exterior.coords)[:-1], lane))
    if not todo:
        return
    dense = [np.vstack([c + (np.roll(c, -1, 0) - c) * f for f in (0, 0.33, 0.66)]) for _, c, _ in todo]
    ends = np.cumsum([len(c) for c in dense])
    hh, _, _, _ = sample(np.vstack(dense))
    for (i, c, lane), b, dn in zip(todo, ends, dense):
        q, y = steps[i], hh[b - len(dn):b].reshape(3, -1)
        top = q['y'] + PAD_RISE_M
        # 廠區與校園在擋土牆上緣設圍牆，臨路處留出入口
        side = np.minimum(y[0], np.roll(y[0], -1))
        fence = (top - side > 1.0) & (q['k'] in (SHED, FAB, SCHOOL)) & (q['cover'] != URBAN)
        if not lane.is_empty:
            fence &= shapely.distance(shapely.points((c + np.roll(c, -1, 0)) / 2), lane) > 3.0
        pads.append((c, top, float(min(top - y.min(), q['low'] + 7)) + 0.7, fence))


rails = list(railways(OUT))
# rects：(x, z, 種類, 寬, 深, 高, 角度, 地面高度, 擋土牆高, 亂數)；polys：(環, 種類, 高, 地面高度, 擋土牆高, 亂數)；pads：(環, 頂面高度, 深度, 圍牆)
# 擋土牆高為 None 者立在平地上，地面高度可再由廠區平台墊高
rects, polys, pads = [], [], []
for fid, scale, proj, bounds in FRAMES:
    inside = (lonlat[:, 0] > bounds[0]) & (lonlat[:, 0] < bounds[2]) & (lonlat[:, 1] > bounds[1]) & (lonlat[:, 1] < bounds[3])
    sel = np.nonzero(inside & (kind >= 0))[0]
    sel = sel[np.argsort(-area[sel])]
    g = shapely.make_valid(shapely.transform(raw[sel], proj))
    cen = shapely.get_coordinates(shapely.centroid(g))
    _, bad, cover, _ = sample(cen)
    ok = ~bad & (cover != PORT) & (cover != 0)
    sel, g, cen, cover = sel[ok], g[ok], cen[ok], cover[ok]
    widths, lines = [], []
    for w, rg, b in roads_raw:
        k = (b[:, 2] > bounds[0]) & (b[:, 0] < bounds[2]) & (b[:, 3] > bounds[1]) & (b[:, 1] < bounds[3])
        widths.append(w[k])
        lines.append(shapely.transform(rg[k], proj))
    if scale < 1:
        widths.append(np.array([w for w, _ in rails]))
        lines.append(np.array([v for _, v in rails]))
    widths, lines = np.concatenate(widths), np.concatenate(lines)
    line_tree = STRtree(lines)
    near = [[] for _ in sel]
    for i, j in zip(*line_tree.query(g, predicate='dwithin', distance=6.5 + ROAD_GAP_M + PAD_M)):
        near[i].append(j)
    lanes_of = lambda js, gap: shapely.union_all(shapely.buffer(lines[js], widths[js] / 2 + gap, cap_style='flat')) if len(js) else Polygon()
    placed, kept = [], []
    grid = {}

    def crowded(p, pad=0.0):
        """與已放置的建物重疊（面積較大的先放）"""
        x0, y0, x1, y1 = p.bounds
        keys = {(a, b) for a in range(int((x0 - 1) // 60), int((x1 + 1) // 60) + 1) for b in range(int((y0 - 1) // 60), int((y1 + 1) // 60) + 1)}
        return any(placed[m].distance(p) < pad if pad else placed[m].intersects(p) for m in {m for q in keys for m in grid.get(q, ())}), keys

    in_site = {i for i in site_tree.query(g, predicate='intersects')[0]}
    for n, (i, p) in enumerate(zip(sel, g)):
        if n in in_site:
            continue
        p = max((q for q in getattr(p, 'geoms', [p]) if q.geom_type == 'Polygon'), key=lambda q: q.area, default=None)
        if p is None:
            continue
        k, real = int(kind[i]), p.area / scale ** 2
        lanes = lanes_of(near[n], ROAD_GAP_M)
        q = p.difference(lanes)
        q = max(getattr(q, 'geoms', [q]), key=lambda v: v.area)
        if q.geom_type != 'Polygon' or q.area < max(60.0 if scale < 1 else 150.0, p.area * 0.55):
            continue
        hit, keys = crowded(q.buffer(-0.4))
        if hit:
            continue
        # 平面縮小一半時，高度只縮約兩成，與場景中 1:1 的房屋相稱
        h = height_of(i, k, real) * (0.62 + 0.38 * scale)
        ev = shapely.oriented_envelope(q)
        c = np.asarray(ev.exterior.coords)[:4]
        e0, e1 = c[1] - c[0], c[2] - c[1]
        w, d = np.hypot(*e0), np.hypot(*e1)
        s = math.sqrt(q.area / ev.area)
        m = ev.centroid.coords[0]
        if q.area / ev.area > FILL or k == HALL and q.area / ev.area > 0.7:
            if w < d:
                w, d, e0 = d, w, e1
            w, d, a = w * s, d * s, math.atan2(e0[1], e0[0])
            u, v = np.array([math.cos(a), math.sin(a)]), np.array([-math.sin(a), math.cos(a)])
            box = lambda w, d: Polygon([np.array(m) + u * w / 2 * a + v * d / 2 * b for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
            # 校舍與小型樓房縮小後過薄：加深到約 9 公尺，但不壓到道路與鄰棟
            deep = max(d, min(d * 1.6, 9.0)) if k in (SCHOOL, OFFICE) else d
            while deep > d + 0.3 and (lanes.intersects(box(w, deep)) or crowded(box(w, deep), 1.0)[0]):
                deep -= 0.8
            d = max(d, deep)
            shape = box(w, d)
            if lanes.intersects(shape.buffer(-0.5)):
                shape = None
            else:
                item = (m[0], m[1], k, w, d, h, a)
        else:
            shape = None
        if shape is None:
            shape = Polygon(q.simplify(0.7).exterior)
            if not shape.is_valid or len(shape.exterior.coords) > 80 or shape.area < 60:
                continue
            item = None
        for key in keys:
            grid.setdefault(key, []).append(len(placed))
        placed.append(shape)
        kept.append((item, k, h, int(cover[n]), n))
    # 地面高度：四角與中心；水面上或場地內的不放，坡度太大或高過進場面的另外處理
    corners = [np.asarray(p.exterior.coords)[:-1] for p in placed]
    ends = np.cumsum([len(c) for c in corners])
    hh, bad, cv, ceil = sample(np.vstack(corners))
    good, lots = [], []
    for m, ((item, k, h, cover0, n), c, b) in enumerate(zip(kept, corners, ends)):
        s = slice(b - len(c), b)
        lo, rise = hh[s].min(), np.ptp(hh[s])
        site_ok = not bad[s].any() and lo > 0.5 and (cv[s] != PORT).all()
        good.append(site_ok and rise < max(2.5, h * 0.4) and lo + h + rise < ceil[s].min())
        mid = item[:2] if item else (c.min(0) + c.max(0)) / 2
        seed = rng_of(*mid, 9)
        if good[-1]:
            if item:
                rects.append((*item[:5], h + rise * 0.5, item[6], lo, None, seed))
            else:
                polys.append((c, k, h + rise * 0.5, lo, None, seed))
        elif site_ok:
            lots.append(Lot(placed[m], k, h, seed, cover0, item))
    steps = settle(lots, sample)
    for q in steps:
        if q['rect']:
            x, z, w, d, a = q['rect']
            rects.append((x, z, q['k'], w, d, q['h'], a, q['y'], q['low'], q['seed']))
        else:
            polys.append((np.asarray(q['shape'].exterior.coords)[:-1], q['k'], q['h'], q['y'], q['low'], q['seed']))
    step_shape = [q['shape'] for q in steps]
    step_tree = STRtree(step_shape)
    # 不在市街上的廠區：外擴後合併成平台，扣除道路
    off = [m for m, (it, k, h, c, n) in enumerate(kept) if good[m] and c != URBAN and k != GREEN]
    grown = [placed[m].buffer(PAD_M, join_style='mitre', mitre_limit=2.0) for m in off]
    union = shapely.union_all(grown) if grown else Polygon()
    parts = [q for q in getattr(union, 'geoms', [union]) if q.area]
    js = line_tree.query(parts, predicate='dwithin', distance=7.0)
    by = {}
    for a, b in zip(*js):
        by.setdefault(a, []).append(b)
    solid = STRtree([p for p, ok in zip(placed, good) if ok])
    pieces = []
    for a, q in enumerate(parts):
        lane = lanes_of(by.get(a, []), 0.6)
        q = Polygon(q.exterior).difference(lane)
        near_step = step_tree.query(q, predicate='dwithin', distance=1.0)
        if len(near_step):
            q = q.difference(shapely.union_all([step_shape[m].buffer(1.5, join_style='mitre') for m in near_step]))
        q = q.buffer(-1.2).buffer(1.2, join_style='mitre')
        for v in getattr(q, 'geoms', [q]):
            v = Polygon(v.exterior).simplify(0.8) if v.geom_type == 'Polygon' and v.area > 120 else None
            if v is None or not v.is_valid or not 4 <= len(v.exterior.coords) <= 180 or not len(solid.query(v, predicate='intersects')):
                continue
            pieces.append((np.asarray(shapely.orient_polygons(v).exterior.coords)[:-1], lane))
    if pieces:
        dense = [np.vstack([c + (np.roll(c, -1, 0) - c) * f for f in (0, 0.33, 0.66)] + [c.mean(0)[None]]) for c, _ in pieces]
        ends = np.cumsum([len(c) for c in dense])
        hh, bad, cv, _ = sample(np.vstack(dense))
        for (c, lane), b, dn in zip(pieces, ends, dense):
            s = slice(b - len(dn), b)
            if bad[s].any() or np.ptp(hh[s]) > 1.8 or hh[s].min() < 0.5 or (cv[s] == PORT).any():
                continue
            mid = (c + np.roll(c, -1, 0)) / 2
            wall = shapely.distance(shapely.points(mid), lane) > 3.0 if not lane.is_empty else np.ones(len(c), bool)
            if wall.all():
                wall[int(np.argmax(np.hypot(*(np.roll(c, -1, 0) - c).T)))] = False
            pads.append((c, hh[s].max() + PAD_RISE_M, np.ptp(hh[s]) + 0.7, wall))
    terraces(steps, lines, widths, line_tree, [p for p, ok in zip(placed, good) if ok])
    print(fid, '坡地或限高', len(lots), '棟分為', len(steps), '階', end='　')
    print(fid, '候選', len(sel), '放置', len(placed), '矩形累計', len(rects), '多邊形累計', len(polys), '平台累計', len(pads), flush=True)

# 平台上的建物：地面改為平台頂面
pad_poly = [Polygon(p[0]) for p in pads]
pad_tree = STRtree(pad_poly)


def ground(x, z, lo):
    for j in pad_tree.query(shapely.Point(x, z), predicate='intersects'):
        return max(lo, pads[j][1])
    return lo


# ---- 分塊寫檔（PS01 格式，見 src/scene/power/siteData.ts） ----
tiles = {}
at = lambda x, z: tiles.setdefault((math.floor(x / TILE_M), math.floor(z / TILE_M)), ([], [], [], []))
count = dict.fromkeys(NAMES, 0)
for c, y, depth, wall in pads:
    m = (c.min(0) + c.max(0)) / 2
    n = len(c)
    b = struct.pack('<ffffHH', m[0], m[1], y, depth, n, int(rng_of(*m, 3) * 1000)) + np.round((c - m) * 10).astype('<i2').tobytes() + bytes(wall.astype(np.uint8)) + b'\0' * (-n % 4)
    at(*m)[0].append(b)
byte = lambda v: int(min(255, max(0, v)))
for x, z, k, w, d, h, a, y, low, seed in rects:
    count[k] += 1
    y = ground(x, z, y) if low is None else y
    at(x, z)[1].append(struct.pack('<fffBBHHHHH', x, z, y, k, byte(seed * 256), round((a % (2 * math.pi)) / (2 * math.pi) * 65536) % 65536, round(w * 20), round(d * 20), round(h * 20), round((low or 0) * 20)))
for c, k, h, y, low, seed in polys:
    count[k] += 1
    m = (c.min(0) + c.max(0)) / 2
    y = ground(*Polygon(c).representative_point().coords[0], y) if low is None else y
    q = at(*m)
    q[2].append(struct.pack('<fffHH', m[0], m[1], y, len(c) | (k or 63) << 8, round(h * 20)) + np.round((c - m) * 10).astype('<i2').tobytes())
    # 檔尾另存每個多邊形的亂數與擋土牆高（1/8 公尺）
    q[3].append(bytes((byte(seed * 256), byte(math.ceil((low or 0) * 8)))))
os.makedirs(DEST, exist_ok=True)
total = 0
for (ix, iz), (p, i, r, e) in sorted(tiles.items()):
    b = struct.pack('<4sIII', b'PS01', len(p), len(i), len(r)) + b''.join(p) + b''.join(i) + b''.join(r) + b''.join(e)
    total += len(b)
    open(os.path.join(DEST, f'f_{ix}_{iz}.bin'), 'wb').write(b)
json.dump({'version': 'v01', 'tileM': TILE_M, 'tiles': [list(k) for k in sorted(tiles)]}, open(os.path.join(DEST, 'manifest.json'), 'w', encoding='utf-8'), separators=(',', ':'))
print('、'.join(f'{NAMES[k]} {n}' for k, n in count.items()), '平台', len(pads), '分塊', len(tiles), f'{total / 1024:.0f} KiB，最大 {max(sum(map(len, a + b + c + d)) for a, b, c, d in tiles.values()) / 1024:.0f} KiB')
