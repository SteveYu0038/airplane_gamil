# 由 Overture Maps（OpenStreetMap 來源）產生高雄小港、澎湖馬公的機場實際配置，供 build_airport_kit.py 的 APT_Site_<機場> 使用
# 用法：python3 -I tools/blender/data/make_airport_layout_south.py <快取資料夾>
#   快取資料夾內需有 <機場>_infra.parquet（base/infrastructure，subtype=airport）與 <機場>_bldg.parquet（buildings/building），
#   取自 Overture Maps release 2026-12-16.0（s3://overturemaps-us-west-2，匿名讀取）。
# 輸出：tools/blender/data/airport_layout_south_osm.json
# 授權：只採用 sources.dataset = OpenStreetMap 的圖徵（© OpenStreetMap contributors，ODbL 1.0）；
#   Overture 建物中來自其他資料集（例如機器學習偵測建物）的一律排除。
# 座標：以 OSM 跑道中點為原點的跑道座標（公尺）：cross＝航向右側、along＝沿航向；
#   經緯度換算採等距近似（東西 111320·cos(緯度)、南北 110574 m/度），誤差約 1 m 等級。
# 樓高、塔台位置等未在 OSM 標示的欄位為推估值，需驗證。
import json, math, os, sys
import pyarrow.parquet as pq
import shapely
from shapely import wkb

CACHE = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'airport_layout_south_osm.json')
AIRPORTS = {'kaohsiung': '09/27', 'penghu': '02/20'}


def osm_only(r):
    return any(s.get('dataset') == 'OpenStreetMap' for s in (r.get('sources') or []))


def layout(name, ref):
    inf = [r for r in pq.read_table(os.path.join(CACHE, f'{name}_infra.parquet')).to_pylist() if osm_only(r)]
    bl = [r for r in pq.read_table(os.path.join(CACHE, f'{name}_bldg.parquet')).to_pylist() if osm_only(r)]
    for r in inf + bl:
        r['g'] = wkb.loads(r['geometry'])
    rws = [r['g'] for r in inf if r['class'] == 'runway']
    allpts = [c for g in rws for c in g.coords]
    lat0 = sum(p[1] for p in allpts) / len(allpts)
    lon0 = sum(p[0] for p in allpts) / len(allpts)
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
    tom = lambda g: shapely.transform(g, lambda c: [[(x - lon0) * kx, (y - lat0) * ky] for x, y in c])
    # 跑道軸：所有跑道線段點的主軸方向（OSM 跑道可能分成數段）
    pts = [((x - lon0) * kx, (y - lat0) * ky) for x, y in allpts]
    sxx = sum(p[0] * p[0] for p in pts); syy = sum(p[1] * p[1] for p in pts); sxy = sum(p[0] * p[1] for p in pts)
    a = 0.5 * math.atan2(2 * sxy, sxx - syy)
    ux, uy = math.cos(a), math.sin(a)
    proj = [p[0] * ux + p[1] * uy for p in pts]
    p0 = (ux * min(proj), uy * min(proj)); p1 = (ux * max(proj), uy * max(proj))
    hdg = (math.degrees(math.atan2(ux, uy)) + 360) % 360
    want = int(ref.split('/')[0]) * 10
    if abs(((hdg - want + 180) % 360) - 180) > 90:                   # 讓航向與第一個跑道編號一致
        ux, uy, p0, p1 = -ux, -uy, p1, p0
        hdg = (hdg + 180) % 360
    mx, my = (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2
    rx, ry = uy, -ux                                                   # 航向右側
    f = lambda p: [round((p[0] - mx) * rx + (p[1] - my) * ry, 1), round((p[0] - mx) * ux + (p[1] - my) * uy, 1)]
    ring = lambda g: [f(p) for p in g.exterior.coords]
    o = {'runway_ref': ref, 'osm_runway_length_m': round(math.dist(p0, p1)), 'osm_true_heading_deg': round(hdg, 1),
         'aprons': [], 'taxiways': [], 'gates': [], 'buildings': []}
    site = None
    for r in inf:
        g = tom(r['g']); c = r['class']; nm = (r.get('names') or {}).get('primary')
        if c in ('international_airport', 'airport', 'military_airport') and g.geom_type in ('Polygon', 'MultiPolygon'):
            site = g if site is None else site.union(g)
        elif c == 'apron' and g.geom_type == 'Polygon':
            o['aprons'].append({'name': nm, 'poly': ring(g.simplify(1.0))})
        elif c in ('taxiway', 'stopway') and g.geom_type == 'LineString':
            o['taxiways'].append({'kind': c, 'length_m': round(g.length), 'line': [f(p) for p in g.simplify(1.0).coords]})
        elif c == 'airport_gate' and g.geom_type == 'Point':
            o['gates'].append(f(g.coords[0]))
        elif c == 'helipad' and g.geom_type == 'Polygon':
            o['aprons'].append({'name': 'helipad', 'poly': ring(g.simplify(1.0))})
    # 最長的滑行道視為平行滑行道（遊戲端自行繪製），記下它相對跑道中心線的平均距離
    par = max(o['taxiways'], key=lambda t: t['length_m'])
    o['parallel_taxiway_cross_m'] = round(sum(p[0] for p in par['line']) / len(par['line']), 1)
    par['parallel'] = True
    for r in bl:
        g = tom(r['g'])
        if g.geom_type != 'Polygon' or g.area < 300 or not site.buffer(30).contains(g.centroid):
            continue
        o['buildings'].append({'name': (r.get('names') or {}).get('primary'), 'class': r.get('class'),
                               'floors': r.get('num_floors'), 'height': r.get('height'),
                               'area_m2': round(g.area), 'poly': ring(g.simplify(1.0))})
    o['buildings'].sort(key=lambda b: -b['area_m2'])
    return o


out = {'_來源': '© OpenStreetMap contributors（ODbL 1.0），經 Overture Maps release 2026-12-16.0 取得（只採 OSM 來源圖徵）；'
               '座標為跑道座標（公尺）：cross=航向右側、along=沿跑道航向，原點=OSM 跑道中點。精度約數公尺，需驗證。'}
for k, ref in AIRPORTS.items():
    out[k] = layout(k, ref)
    d = out[k]
    print(k, d['osm_runway_length_m'], d['osm_true_heading_deg'], 'aprons', len(d['aprons']), 'taxiways', len(d['taxiways']),
          'gates', len(d['gates']), 'buildings', len(d['buildings']), 'parallel', d['parallel_taxiway_cross_m'])
json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(OUT, os.path.getsize(OUT))
