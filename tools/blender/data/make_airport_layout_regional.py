# 由 Overture Maps（OpenStreetMap 來源）產生松山、花蓮、金門、高雄、澎湖五座機場的實際配置，
# 供 tools/blender/airport_regional_site.py 使用（第四輪第四批；取代 v03～v05 的三份舊配置檔）
# 用法：python3 -I tools/blender/data/make_airport_layout_regional.py <快取資料夾>
#   快取資料夾內需有 <機場>_infra.parquet（base/infrastructure）、<機場>_bldg.parquet（buildings/building）、
#   <機場>_road.parquet（transportation/segment），取自 Overture Maps release 2026-12-16.0
#   （s3://overturemaps-us-west-2，匿名讀取）。
# 輸出：tools/blender/data/airport_layout_regional_osm.json
# 授權：只採用 sources.dataset = OpenStreetMap 的圖徵（© OpenStreetMap contributors，ODbL 1.0）；
#   Overture 建物中來自其他資料集（例如機器學習偵測建物）的一律排除。
# 座標：以 OSM 跑道中點為原點的跑道座標（公尺）：cross＝航向右側、along＝沿航向；
#   經緯度換算採等距近似（東西 111320·cos(緯度)、南北 110574 m/度），誤差約 1 m 等級。
import json, math, os, sys
import pyarrow.parquet as pq
import shapely
from shapely import wkb
from shapely.geometry import LineString, box

CACHE = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'airport_layout_regional_osm.json')
# ref＝跑道編號；lon／lat＝主跑道附近一點（花蓮範圍內另有佳山基地跑道，需排除）；
# clip＝取用範圍（cross0, along0, cross1, along1）：只取民航場站與跑道之間，軍方與跑道另一側的設施不建；
# land＝陸側道路與停車場的取用範圍
AIRPORTS = {
    'songshan': dict(ref='10/28', at=(121.5525, 25.0696), clip=(20, -1330, 620, 1330), land=(300, -720, 780, 1200)),
    'hualien': dict(ref='03/21', at=(121.6169, 24.0237), clip=(-620, -1500, -20, 1500), land=(-640, -450, -300, 1050)),
    'kinmen': dict(ref='06/24', at=(118.3600, 24.4285), clip=(-620, -1560, -20, 1560), land=(-620, -300, -250, 1400)),
    'kaohsiung': dict(ref='09/27', at=(120.3488, 22.5771), clip=(20, -1650, 1000, 1650), land=(330, -1500, 1000, 700)),
    'penghu': dict(ref='02/20', at=(119.6283, 23.5687), clip=(20, -1900, 820, 1700), land=(300, -1900, 820, -200)),
}
ROAD_W = {'motorway': 11.0, 'trunk': 11.0, 'primary': 10.5, 'secondary': 9.0, 'tertiary': 7.5, 'unclassified': 6.5,
          'residential': 6.0, 'service': 5.5, 'motorway_link': 7.0, 'trunk_link': 7.0, 'primary_link': 7.0}


def osm_only(r):
    return any(s.get('dataset') == 'OpenStreetMap' for s in (r.get('sources') or []))


name_of = lambda r: (r.get('names') or {}).get('primary')
R = lambda cs: [[round(p[0], 1), round(p[1], 1)] for p in cs]


def parts(g, kind):
    """取出（多重）幾何中的指定類型"""
    if g.is_empty: return []
    if g.geom_type == kind: return [g]
    return [q for q in getattr(g, 'geoms', []) if q.geom_type == kind]


def layout(k, A):
    def load(t):
        rows = [r for r in pq.read_table(os.path.join(CACHE, f'{k}_{t}.parquet')).to_pylist() if osm_only(r)]
        for r in rows: r['g'] = wkb.loads(r['geometry'])
        return rows
    inf, bl, rd = load('infra'), load('bldg'), load('road')
    at = shapely.Point(A['at'])
    rw = [r['g'] for r in inf if r['class'] == 'runway' and r['g'].geom_type == 'LineString']
    main = max((g for g in rw if g.distance(at) < 0.012), key=lambda g: g.length)
    # OSM 跑道可能分成數段：把與主段同方向且相接者併入
    same = [main]; grow = True
    while grow:
        grow = False
        for g in rw:
            if g not in same and any(g.distance(q) < 2e-4 for q in same): same.append(g); grow = True
    pts = [c for g in same for c in g.coords]
    lat0 = sum(p[1] for p in pts) / len(pts); lon0 = sum(p[0] for p in pts) / len(pts)
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
    a = max(((p, q) for p in pts for q in pts), key=lambda t: math.hypot((t[0][0] - t[1][0]) * kx, (t[0][1] - t[1][1]) * ky))
    P = [((p[0] - lon0) * kx, (p[1] - lat0) * ky) for p in a]
    want = int(A['ref'].split('/')[0]) * 10
    hd = lambda p, q: (math.degrees(math.atan2(q[0] - p[0], q[1] - p[1])) + 360) % 360
    if abs((hd(*P) - want + 180) % 360 - 180) > 90: P = P[::-1]
    (ax, ay), (bx, by) = P; L = math.hypot(bx - ax, by - ay); ux, uy = (bx - ax) / L, (by - ay) / L; rx, ry = uy, -ux
    mx, my = (ax + bx) / 2, (ay + by) / 2

    def tom(g):
        def f(c):
            out = []
            for x, y in c:
                X, Y = (x - lon0) * kx - mx, (y - lat0) * ky - my
                out.append([X * rx + Y * ry, X * ux + Y * uy])
            return out
        return shapely.transform(g, f)

    clip, land = box(*A['clip']), box(*A['land'])
    # 機場範圍（OSM 面）：建物只取範圍內（含 30 m 緩衝），排除機場外的市區建物
    site = shapely.union_all([tom(r['g']).buffer(0) for r in inf if r['class'] in ('international_airport', 'airport', 'military_airport')
                              and r['g'].geom_type in ('Polygon', 'MultiPolygon')]).buffer(30)
    o = {'runway_ref': A['ref'], 'osm_runway_length_m': round(L), 'osm_true_heading_deg': round(hd(*P), 1),
         'center_lonlat': [round(lon0 + mx / kx, 6), round(lat0 + my / ky, 6)],
         'aprons': [], 'taxiways': [], 'gates': [], 'buildings': [], 'roads': [], 'parking': []}
    for r in inf:
        g = tom(r['g']); c = r['class']
        if c in ('apron', 'helipad'):
            for q in parts(g.intersection(clip), 'Polygon'):
                if q.area > (500 if c == 'helipad' else 800):
                    o['aprons'].append({'name': 'helipad' if c == 'helipad' else name_of(r), 'poly': R(q.simplify(1.0).exterior.coords)})
        elif c == 'taxiway':
            for q in parts(g.intersection(clip), 'LineString'):
                if q.length > 12: o['taxiways'].append({'ref': name_of(r), 'length_m': round(q.length), 'line': R(q.simplify(0.6).coords)})
        elif c == 'airport_gate' and g.geom_type == 'Point' and clip.contains(g):
            o['gates'].append({'ref': name_of(r) or (r.get('source_tags') and dict(r['source_tags']).get('ref')), 'at': R([g.coords[0]])[0]})
        elif c == 'parking' and land.contains(g.centroid):
            for q in parts(g, 'Polygon'):
                if q.area > 400: o['parking'].append(R(q.simplify(1.0).exterior.coords))
    for r in bl:
        g = tom(r['g'])
        if not clip.contains(g.centroid) or not site.contains(g.centroid): continue
        for q in parts(g, 'Polygon'):
            if q.area < 120: continue
            o['buildings'].append({'name': name_of(r), 'class': r.get('class'), 'floors': r.get('num_floors'), 'height': r.get('height'),
                                   'area_m2': round(q.area), 'poly': R(q.simplify(0.8).exterior.coords)})
    o['buildings'].sort(key=lambda q: -q['area_m2'])
    for r in rd:
        if r.get('subtype') != 'road' or r.get('class') not in ROAD_W: continue
        fl = [f for rule in (r.get('road_flags') or []) for f in (rule.get('values') or [])]
        if 'is_tunnel' in fl: continue
        for q in parts(tom(r['g']).intersection(land), 'LineString'):
            if q.length >= 15: o['roads'].append({'class': r['class'], 'w': ROAD_W[r['class']], 'bridge': 'is_bridge' in fl, 'line': R(q.simplify(0.8).coords)})
    return o


out = {'_來源': '© OpenStreetMap contributors（ODbL 1.0），經 Overture Maps release 2026-12-16.0 取得（只採 OSM 來源圖徵）；'
               '座標為跑道座標（公尺）：cross=航向右側、along=沿跑道航向，原點=OSM 跑道中點。精度約數公尺，需驗證。'}
for k, A in AIRPORTS.items():
    out[k] = layout(k, A)
    print(k, {q: (len(v) if isinstance(v, list) and q != 'center_lonlat' else v) for q, v in out[k].items()})
json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(OUT, os.path.getsize(OUT))
