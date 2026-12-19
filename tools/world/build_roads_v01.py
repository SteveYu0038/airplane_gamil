#!/usr/bin/env python3
# V5 道路、鐵路與水系向量分塊（world/roads/v01/）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）transportation/segment 與 base/water，
#       台灣本島範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#       以 pyarrow 匿名讀取 AWS 公開資料桶 overturemaps-us-west-2，先存成本機 parquet 再執行本腳本。
#
# 用法：python3 -I tools/world/build_roads_v01.py <roads.parquet> <water.parquet> <public/world>
#
# 規則：
#   1. 投影與 build_world_v03.py 相同（地理水平 0.5 倍）。只處理台灣本島 10 km 分塊範圍（金門、澎湖的區域投影不同，v01 不含）。
#   2. 道路：motorway～tertiary、residential、unclassified、living_street；隧道段（road_flags is_tunnel）切除，橋梁段標記。
#      鐵路：standard_gauge、narrow_gauge、light_rail、unknown（地下的 subway 與 monorail 不畫）。
#   3. 水系：river、canal（不含排水溝 drain、ditch）、stream 為中心線；water、river、lake、reservoir 多邊形三角化。
#   4. 依分塊外框裁切，避免相鄰分塊重複；線以 1.5 m、多邊形以 3 m 容差簡化（遊戲公尺）。
#   5. 二進位格式見 src/scene/roads/roadTiles.ts（與本腳本 write_tile 一致）。
import math, os, struct, sys, json
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import wkb
from shapely.geometry import box, LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection
from shapely.ops import substring

ROADS, WATER, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
OUT_DIR = os.path.join(OUT, 'roads', 'v01')
os.makedirs(OUT_DIR, exist_ok=True)

# ---- 投影（必須與 build_world_v03.py 相同） ----
H_SCALE = 0.5
REF_LON, REF_LAT = 121.2328, 25.0777
REF_X, REF_Z = 0.0, 1380.0
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE
MZ = 110.574 * 1000 * H_SCALE

layout = json.load(open(os.path.join(OUT, 'world_layout_v07.json'), encoding='utf-8'))
tiles = layout['terrain']['tiles']
OX, OZ, TS = tiles['origin_x'], tiles['origin_z'], tiles['tile_size_m']
AVAILABLE = set(tiles['available'])

# 類別代碼（與 src/scene/roads/roadTiles.ts 的 RoadKind 一致）
ROAD_KIND = {'motorway': 1, 'trunk': 2, 'primary': 3, 'secondary': 4, 'tertiary': 5,
             'residential': 6, 'unclassified': 7, 'living_street': 7}
RAIL_KIND = {'standard_gauge': 10, 'narrow_gauge': 10, 'unknown': 10, 'light_rail': 11}
WATER_LINE_KIND = {'river': 20, 'canal': 21, 'stream': 22}
WATER_POLY_KIND = {'water': 30, 'river': 30, 'canal': 30, 'lake': 31, 'reservoir': 31}
BRIDGE = 0x80

def project(geom):
    return shapely.transform(geom, lambda c: np.column_stack((REF_X + (c[:, 0] - REF_LON) * MX, REF_Z + (REF_LAT - c[:, 1]) * MZ)))

def flag_ranges(flags, name):
    """road_flags 中某旗標涵蓋的線性參考區間（0..1）；between 為 None 表示整段"""
    out = []
    for f in flags or []:
        if name in (f.get('values') or []):
            b = f.get('between')
            out.append((0.0, 1.0) if not b else (float(b[0]), float(b[1])))
    return out

def split_by_flags(line, tunnel, bridge):
    """切除隧道區間、切出橋梁區間；回傳 [(LineString, is_bridge)]"""
    cuts = sorted({0.0, 1.0, *[v for r in tunnel + bridge for v in r]})
    parts = []
    for a, b in zip(cuts[:-1], cuts[1:]):
        if b - a < 1e-6:
            continue
        m = (a + b) / 2
        if any(r0 <= m <= r1 for r0, r1 in tunnel):
            continue
        seg = substring(line, a, b, normalized=True)
        if seg.length > 0.5:
            parts.append((seg, any(r0 <= m <= r1 for r0, r1 in bridge)))
    return parts

def iter_lines(g):
    if g.is_empty:
        return
    if isinstance(g, LineString):
        yield g
    elif isinstance(g, (MultiLineString, GeometryCollection)):
        for x in g.geoms:
            yield from iter_lines(x)

def iter_polys(g):
    if g.is_empty:
        return
    if isinstance(g, Polygon):
        yield g
    elif isinstance(g, (MultiPolygon, GeometryCollection)):
        for x in g.geoms:
            yield from iter_polys(x)

def tile_of(x, z):
    return int(math.floor((x - OX) / TS)), int(math.floor((z - OZ) / TS))

buckets = {}  # key -> {'lines': [...], 'polys': [...]}
def bucket(key):
    return buckets.setdefault(key, {'lines': [], 'polys': []})

def add_line(line, kind):
    minx, minz, maxx, maxz = line.bounds
    for ix in range(tile_of(minx, minz)[0], tile_of(maxx, maxz)[0] + 1):
        for iz in range(tile_of(minx, minz)[1], tile_of(maxx, maxz)[1] + 1):
            key = f'{ix}_{iz}'
            if key not in AVAILABLE:
                continue
            tb = box(OX + ix * TS, OZ + iz * TS, OX + (ix + 1) * TS, OZ + (iz + 1) * TS)
            for part in iter_lines(line.intersection(tb)):
                part = part.simplify(1.5)
                if part.length >= 2 and len(part.coords) >= 2:
                    bucket(key)['lines'].append((kind, np.asarray(part.coords)))

def add_poly(poly, kind):
    minx, minz, maxx, maxz = poly.bounds
    for ix in range(tile_of(minx, minz)[0], tile_of(maxx, maxz)[0] + 1):
        for iz in range(tile_of(minx, minz)[1], tile_of(maxx, maxz)[1] + 1):
            key = f'{ix}_{iz}'
            if key not in AVAILABLE:
                continue
            tb = box(OX + ix * TS, OZ + iz * TS, OX + (ix + 1) * TS, OZ + (iz + 1) * TS)
            for part in iter_polys(poly.intersection(tb)):
                part = part.simplify(3.0)
                if part.is_empty or part.area < 400:
                    continue
                tris = shapely.constrained_delaunay_triangles(part)
                verts, index, idx = [], {}, []
                for t in tris.geoms:
                    c = list(t.exterior.coords)[:3]
                    for p in c:
                        k = (round(p[0] * 2), round(p[1] * 2))
                        if k not in index:
                            index[k] = len(verts)
                            verts.append(p)
                        idx.append(index[k])
                if len(verts) >= 3 and len(verts) < 65535:
                    bucket(key)['polys'].append((kind, np.asarray(verts), np.asarray(idx, dtype=np.uint16)))

# ---- 道路與鐵路 ----
rt = pq.read_table(ROADS, columns=['subtype', 'class', 'geometry', 'road_flags'])
n_road = 0
for sub, cls, geom, flags in zip(*(rt.column(c).to_pylist() for c in ('subtype', 'class', 'geometry', 'road_flags'))):
    kind = ROAD_KIND.get(cls) if sub == 'road' else RAIL_KIND.get(cls)
    if not kind:
        continue
    g = wkb.loads(geom)
    if not isinstance(g, LineString):
        continue
    # 先投影成遊戲公尺再切（長度門檻以公尺計；線性參考比例因 MX≠MZ 有些微差異，可忽略）
    for seg, is_bridge in split_by_flags(project(g), flag_ranges(flags, 'is_tunnel'), flag_ranges(flags, 'is_bridge')):
        add_line(seg, kind | (BRIDGE if is_bridge else 0))
        n_road += 1
print('道路／鐵路段', n_road)

# ---- 水系 ----
wt = pq.read_table(WATER, columns=['subtype', 'class', 'geometry'])
n_wl = n_wp = 0
for sub, cls, geom in zip(*(wt.column(c).to_pylist() for c in ('subtype', 'class', 'geometry'))):
    g = wkb.loads(geom)
    if g.geom_type in ('LineString', 'MultiLineString'):
        kind = WATER_LINE_KIND.get(sub)
        if not kind or cls in ('drain', 'ditch'):
            continue
        for ln in iter_lines(g):
            add_line(project(ln), kind)
            n_wl += 1
    elif g.geom_type in ('Polygon', 'MultiPolygon'):
        kind = WATER_POLY_KIND.get(sub)
        if not kind or cls in ('wastewater', 'basin'):
            continue
        for pg in iter_polys(g):
            pg = project(pg)
            if not pg.is_valid:
                pg = pg.buffer(0)
            add_poly(pg, kind)
            n_wp += 1
print('水系線', n_wl, '水系多邊形', n_wp)

# ---- 輸出 ----
Q = 2.0  # 座標單位：0.5 m（相對分塊中心，int16）
def write_tile(key, data):
    ix, iz = map(int, key.split('_'))
    cx, cz = OX + (ix + 0.5) * TS, OZ + (iz + 0.5) * TS
    out = bytearray()
    out += struct.pack('<4sII', b'RD01', len(data['lines']), len(data['polys']))
    for kind, pts in data['lines']:
        q = np.round((pts - [cx, cz]) * Q).astype('<i2')
        out += struct.pack('<BBH', kind, 0, len(q)) + q.tobytes()
    for kind, verts, idx in data['polys']:
        q = np.round((verts - [cx, cz]) * Q).astype('<i2')
        out += struct.pack('<BBHI', kind, 0, len(q), len(idx)) + q.tobytes() + idx.astype('<u2').tobytes()
        if len(idx) % 2:
            out += b'\0\0'  # 4 位元組對齊
    with open(os.path.join(OUT_DIR, f'r_{key}.bin'), 'wb') as f:
        f.write(out)
    return len(out)

total = 0
keys = sorted(buckets)
for key in keys:
    total += write_tile(key, buckets[key])
manifest = {
    'version': 1,
    'tiles': keys,
    'origin_x': OX, 'origin_z': OZ, 'tile_size_m': TS, 'unit_m': 1 / Q,
    'source': 'Overture Maps Foundation release 2026-12-16.0（transportation/segment、base/water），OpenStreetMap 衍生資料',
    'license': 'ODbL-1.0',
    'attribution': '© OpenStreetMap contributors；Overture Maps Foundation',
}
with open(os.path.join(OUT_DIR, 'manifest.json'), 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False, indent=1)
print('分塊', len(keys), '合計', round(total / 1048576, 2), 'MiB')
