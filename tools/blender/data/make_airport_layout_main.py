# 由 Overture Maps（OpenStreetMap 來源）產生主機場（桃園國際機場 05L/23R 側）的實際配置，供 build_airport_main.py 使用
# 用法：python3 -I tools/blender/data/make_airport_layout_main.py <快取資料夾>
#   快取資料夾內需有 taoyuan_infra.parquet（base/infrastructure）、taoyuan_bldg.parquet（buildings/building）、
#   taoyuan_road.parquet（transportation/segment），取自 Overture Maps release 2026-12-16.0
#   （s3://overturemaps-us-west-2，匿名讀取；範圍 121.205–121.252E、25.058–25.102N）。
# 輸出：tools/blender/data/airport_layout_main_osm.json
# 授權：只採用 sources.dataset = OpenStreetMap 的圖徵（© OpenStreetMap contributors，ODbL 1.0）。
# 座標：以 05L/23R 跑道中點為原點的跑道座標（公尺）：cross＝航向右側、along＝沿航向；
#   經緯度換算採等距近似（東西 111320·cos(緯度)、南北 110574 m/度），誤差約 1 m 等級。
# 遊戲取捨（與實際不同）：遊戲主跑道長 3,000 m（實際約 3,660 m）、航向轉為 360°；只取 CLIP 範圍內的圖徵，
#   超出遊戲跑道兩端的貨運區北段、維修棚廠南區與第二條跑道（05R/23L）不建。
import json, math, os, sys
import pyarrow.parquet as pq
import shapely
from shapely import wkb
from shapely.geometry import box

CACHE = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'airport_layout_main_osm.json')
CLIP = box(24.0, -1500.0, 1275.0, 1490.0)
ROAD_W = {'motorway': 11.0, 'trunk': 11.0, 'primary': 10.5, 'secondary': 9.0, 'tertiary': 7.5, 'unclassified': 6.5,
          'residential': 6.5, 'service': 6.0, 'motorway_link': 7.0, 'trunk_link': 7.0, 'primary_link': 7.0}


def osm_only(r):
    return any(s.get('dataset') == 'OpenStreetMap' for s in (r.get('sources') or []))


def load(name):
    rows = [r for r in pq.read_table(os.path.join(CACHE, f'taoyuan_{name}.parquet')).to_pylist() if osm_only(r)]
    for r in rows:
        r['g'] = wkb.loads(r['geometry'])
    return rows


inf, bl, rd = load('infra'), load('bldg'), load('road')
name_of = lambda r: (r.get('names') or {}).get('primary')
rw = [r['g'] for r in inf if r['class'] == 'runway' and r['g'].geom_type == 'LineString']
# 05L/23R＝兩條跑道中靠西北的一條：取端點中點「西北向」最大者
west = max(rw, key=lambda g: g.centroid.y - g.centroid.x)
same = [g for g in rw if g.distance(west) < 1e-4]
pts = [c for g in same for c in g.coords]
a, b = min(pts), max(pts)                                              # 西南端 → 東北端（航向約 049°）
lon0, lat0 = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
dx, dy = (b[0] - a[0]) * kx, (b[1] - a[1]) * ky
length = math.hypot(dx, dy); ux, uy = dx / length, dy / length; rx, ry = uy, -ux


def tom(g):
    return shapely.transform(g, lambda c: [[((x - lon0) * kx) * rx + ((y - lat0) * ky) * ry,
                                            ((x - lon0) * kx) * ux + ((y - lat0) * ky) * uy] for x, y in c])


def parts(g, kind):
    """取出（多重）幾何中的指定類型"""
    if g.is_empty: return []
    if g.geom_type == kind: return [g]
    return [q for q in getattr(g, 'geoms', []) if q.geom_type == kind]


R = lambda cs: [[round(p[0], 1), round(p[1], 1)] for p in cs]
o = {'runway_ref': '05L/23R', 'osm_runway_length_m': round(length), 'osm_true_heading_deg': round(math.degrees(math.atan2(ux, uy)), 1),
     'aprons': [], 'taxiways': [], 'gates': [], 'buildings': [], 'roads': [], 'parking': []}
for r in inf:
    g = tom(r['g']); c = r['class']
    if c == 'apron':
        for q in parts(g.intersection(CLIP), 'Polygon'):
            if q.area > 800: o['aprons'].append({'name': name_of(r), 'poly': R(q.simplify(1.0).exterior.coords)})
    elif c == 'taxiway':
        for q in parts(g.intersection(CLIP), 'LineString'):
            if q.length > 12: o['taxiways'].append({'ref': name_of(r), 'length_m': round(q.length), 'line': R(q.simplify(0.6).coords)})
    elif c == 'airport_gate' and g.geom_type == 'Point' and CLIP.contains(g):
        o['gates'].append({'ref': name_of(r), 'at': R([g.coords[0]])[0]})
    elif c == 'parking' and CLIP.contains(g.centroid):
        for q in parts(g, 'Polygon'):
            if q.area > 600: o['parking'].append(R(q.simplify(1.0).exterior.coords))
for r in bl:
    g = tom(r['g'])
    if not CLIP.contains(g.centroid) or g.bounds[3] > 1500: continue
    for q in parts(g, 'Polygon'):
        if q.area < 150: continue
        o['buildings'].append({'name': name_of(r), 'class': r.get('class'), 'floors': r.get('num_floors'), 'height': r.get('height'),
                               'area_m2': round(q.area), 'poly': R(q.simplify(0.8).exterior.coords)})
o['buildings'].sort(key=lambda q: -q['area_m2'])
land = box(430.0, -1480.0, 1040.0, 1480.0)                              # 陸側道路只取兩排登機廊廳之間與南北作業區
for r in rd:
    if r.get('subtype') != 'road' or r.get('class') not in ROAD_W: continue
    for q in parts(tom(r['g']).intersection(land), 'LineString'):
        if q.length < 15: continue
        fl = [f for rule in (r.get('road_flags') or []) for f in (rule.get('values') or [])]
        if 'is_tunnel' in fl: continue
        o['roads'].append({'class': r['class'], 'w': ROAD_W[r['class']], 'bridge': 'is_bridge' in fl, 'line': R(q.simplify(0.8).coords)})
out = {'_來源': '© OpenStreetMap contributors（ODbL 1.0），經 Overture Maps release 2026-12-16.0 取得（只採 OSM 來源圖徵）；'
               '座標為跑道座標（公尺）：cross=航向右側、along=沿跑道航向，原點=05L/23R 跑道中點。精度約數公尺，需驗證。', 'main': o}
json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(OUT, os.path.getsize(OUT), {k: (len(v) if isinstance(v, list) else v) for k, v in o.items()})
