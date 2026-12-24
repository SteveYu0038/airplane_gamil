#!/usr/bin/env python3
# 太陽光電場與陸上風機（world/energy_v01.bin）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/infrastructure，class = plant（plant:source=solar）、
#       generator（generator:source=solar、wind），只採用來源為 OpenStreetMap 的圖徵（ODbL-1.0，© OpenStreetMap contributors）。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_energy_v01.py <infrastructure.parquet> <public/world>
# 須在 build_railway_v01.py（roads/v07）、build_islands_v02.py、build_power_v01.py 之後執行：光電板要讓出道路、水路與電塔，風機要避開路面。
#
# 內容：
#   1. 光電場範圍：案場內另有光電板輪廓時採用較精確的光電板輪廓；屋頂型與面積過小的不做。
#   2. 扣除道路、軌道、水路、電塔與風機的基座；落在埤塘、魚塭或湖面上的列為浮動式，湖泊附上水位。
#   3. 排列方向：板面朝南，列的走向順著場地邊緣，偏離正南不超過 30 度。
#   4. 陸上風機：扣除落在海上的（離岸風場另由 seaScenery.ts 處理），輪轂高與轉子直徑依標示的容量分級。
#   排列間距、傾角、風機尺寸為推估值，不是實測。
#
# 格式（little endian）：'EN01' | 光電場數 u32 | 風機數 u32
#   | 光電場 ×（原點 x f32 | 原點 z f32 | 水位 f32〔NaN＝貼地〕| 排列方向 i8〔度，板面朝向偏離正南，東為正〕| 種類 u8〔0 地面、1 浮動〕| 環數 u8 | 0 u8
#               | 每環：點數 u16 | 點 ×（int16 x, int16 z〔0.25 m，相對原點〕））
#   | 風機 ×（x f32 | z f32 | 分級 u8 | 0 u8 | 0 u16）
import json, math, os, struct, subprocess, sys, tempfile
from collections import Counter
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.ops import unary_union

SRC, OUT = sys.argv[1:3]
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
L = json.load(open(os.path.join(OUT, 'world_layout_v17.json'), encoding='utf-8'))
SEA, PORT = 0, 8
Q = 4                               # 0.25 m
MIN_AREA_M2 = 500.0                 # 遊戲面積；更小的不做
GAP_M = 2.5                         # 光電板離路面、水路邊緣
WIDTH = {1: 11, 2: 10, 3: 10, 4: 8, 5: 6.5, 6: 4.5, 7: 4, 10: 5, 11: 4.4, 12: 9.4, 13: 8.4, 14: 11, 15: 5, 16: 5.8, 17: 9.4, 20: 16, 21: 8, 22: 5}
POND, LAKE, WATER = 33, 31, 30
# 風機分級：實際輪轂高、轉子直徑（公尺）→ 執行期再換算遊戲比例。與 src/scene/energy/turbineMesh.ts 相同順序
CLASSES = [('900 kW 以下', 50, 44), ('2～2.5 MW', 72, 78), ('3 MW 以上', 95, 110)]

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


t = pq.read_table(SRC, columns=['class', 'geometry', 'sources', 'source_tags'])
cls = np.array(t.column('class').to_pylist())
t = t.take(np.nonzero(np.isin(cls, ['plant', 'generator']))[0])
cls = np.array(t.column('class').to_pylist())
osm = [s[0]['dataset'] == 'OpenStreetMap' for s in t.column('sources').to_pylist()]
tags = [dict(v or []) for v in t.column('source_tags').to_pylist()]
geo = shapely.from_wkb(np.array(t.column('geometry').to_pylist(), dtype=object))

# ---- 光電場 ----
ROOF = ('roof', 'rooftop', 'indoor')
plants, panels, wind = [], [], []
skipped = Counter()
for g, c, ok, tag in zip(geo, cls, osm, tags):
    src = tag.get('plant:source') or tag.get('generator:source') or ''
    if not ok or src not in ('solar', 'wind'):
        continue
    if src == 'wind':
        if c == 'generator':
            p = project(g.centroid)
            if p is not None:
                wind.append((p, tag))
        continue
    if tag.get('building') or tag.get('location') in ROOF or tag.get('generator:place') in ROOF:
        skipped['屋頂型'] += 1
        continue
    if g.geom_type not in ('Polygon', 'MultiPolygon'):
        skipped['只有點位'] += 1
        continue
    p = project(g)
    if p is None:
        skipped['範圍外'] += 1
        continue
    (plants if c == 'plant' else panels).append((p.buffer(0), tag.get('floating') == 'yes' or tag.get('location') == 'floating'))
tree = STRtree([p for p, _ in panels])
fields = []
used = set()
for p, fl in plants:
    inside = [j for j in tree.query(p) if panels[j][0].intersection(p).area > 0.6 * panels[j][0].area]
    if sum(panels[j][0].area for j in inside) > 0.25 * p.area:
        used.update(inside)
        fields += [(panels[j][0], panels[j][1] or fl) for j in inside]
    else:
        used.update(inside)
        fields.append((p, fl))
fields += [q for j, q in enumerate(panels) if j not in used]
print('光電場', len(plants), '光電板輪廓', len(panels), '合併後', len(fields), dict(skipped))

# ---- 道路、水路與水面 ----


def tiles():
    for folder in ('v07', 'islands_v02'):
        M = json.load(open(os.path.join(OUT, 'roads', folder, 'manifest.json'), encoding='utf-8'))
        s = M['tile_size_m']
        for key in M['tiles']:
            ix, iz = map(int, key.split('_'))
            yield M, np.array([M['origin_x'] + (ix + .5) * s, M['origin_z'] + (iz + .5) * s]), open(os.path.join(OUT, 'roads', folder, f'r_{key}.bin'), 'rb').read()


lines, water = [], []
for M, c, b in tiles():
    n, a, _ = struct.unpack_from('<III', b, 4)
    o = 16
    for _ in range(n):
        k, m = b[o], struct.unpack_from('<H', b, o + 2)[0]
        if (k & 0x7f) in WIDTH and m > 1:
            lines.append((WIDTH[k & 0x7f] / 2, shapely.linestrings(c + np.frombuffer(b, '<i2', m * 2, o + 4).reshape(-1, 2) * M['unit_m'])))
        o += 4 + m * 4 + ((m * 2 + (2 if m % 2 else 0)) if k & 0x80 else 0)
    o += struct.unpack_from('<I', b, 12)[0] * 12
    for _ in range(a):
        k, flag, nv, ni = struct.unpack_from('<BBHI', b, o)
        level = struct.unpack_from('<H', b, o + 8)[0] * 0.1 if flag else None
        o += 12 if flag else 8
        v = c + np.frombuffer(b, '<i2', nv * 2, o).reshape(-1, 2) * M['unit_m']
        o += nv * 4
        i = np.frombuffer(b, '<u2', ni, o).reshape(-1, 3)
        o += ni * 2 + (2 if ni % 2 else 0)
        poly = unary_union([q for q in (shapely.polygons(v[tri]) for tri in i) if q.is_valid and q.area > 0])
        if poly.area > 0:
            water.append((k, level, poly))
print('線', len(lines), '水面', len(water))
ltree, wtree = STRtree([g for _, g in lines]), STRtree([p for *_, p in water])

out = []
for p, fl in fields:
    near = wtree.query(p, predicate='intersects')
    # 浮動式：大半在水面上
    wet = sorted(((water[j][2].intersection(p).area, j) for j in near), reverse=True)
    cover = sum(a for a, _ in wet) / p.area
    floating = fl or cover > 0.6
    level = next((water[j][1] for _, j in wet if water[j][1] is not None), None) if floating else None
    if not floating and cover > 0.02:
        # 地面式：讓出河道與池塘
        p = p.difference(unary_union([water[j][2] for _, j in wet]).buffer(1.5))
    cuts = [lines[j][1].buffer(lines[j][0] + GAP_M, cap_style='flat') for j in ltree.query(p.buffer(12), predicate='intersects')]
    if cuts and not floating:
        p = p.difference(unary_union(cuts))
    p = p.buffer(-1).buffer(1, join_style='mitre').simplify(0.8)
    for q in shapely.get_parts(p):
        if q.geom_type == 'Polygon' and q.area > MIN_AREA_M2:
            out.append([q, floating, level])
# 重疊的範圍只留一份
out.sort(key=lambda q: -q[0].area)
tree = STRtree([q for q, *_ in out])
final = []
for i, (q, fl, lv) in enumerate(out):
    over = [out[j][0] for j in tree.query(q, predicate='intersects') if j < i]
    if over:
        q = q.difference(unary_union(over).buffer(0.5))
    final += [(s, fl, lv) for s in shapely.get_parts(q) if s.geom_type == 'Polygon' and s.area > MIN_AREA_M2]


def bearing(p):
    """板面朝向偏離正南的角度（度，東為正）：順著最小外接矩形的邊"""
    c = shapely.get_coordinates(p.minimum_rotated_rectangle)
    best = 0.0
    for a, b in ((c[0], c[1]), (c[1], c[2])):
        d = b - a
        # 列的走向 d 的法線
        deg = math.degrees(math.atan2(d[1], d[0])) % 180
        off = deg if deg <= 90 else deg - 180
        # 走向由正東往南轉 off 度時，板面朝向由正南往西轉同樣角度
        if abs(off) <= 30 and (best == 0.0 or abs(off) < abs(best)):
            best = -off
    return best


pts, owner = [], []
for i, (p, *_) in enumerate(final):
    q = [p.representative_point()] + [shapely.points(c) for c in shapely.get_coordinates(p)[::3]]
    pts += [(v.x, v.y) for v in q]
    owner += [i] * len(q)
info, owner = sample(pts), np.array(owner)
keep = []
drop = Counter()
for i, f in enumerate(final):
    v = info[owner == i]
    if (v[:, 2] > 0.5).mean() > 0.15:
        drop['場地或港區內'] += 1
    elif (v[:, 0] < 0.2).mean() > 0.3 and not f[1]:
        drop['海面'] += 1
    elif np.ptp(v[:, 0]) / max(30.0, math.sqrt(f[0].area)) > 0.35 and not f[1]:
        drop['坡度過大'] += 1
    else:
        keep.append(f)
print('光電場區塊', len(final), '→', len(keep), dict(drop), '浮動', sum(f for _, f, _ in keep), '有水位', sum(v is not None for *_, v in keep),
      '遊戲面積（公頃）', round(sum(p.area for p, *_ in keep) / 1e4))

# ---- 陸上風機 ----
xy = np.array([(p.x, p.y) for p, _ in wind])
info = sample(xy)
ltree = STRtree([g for _, g in lines])
turbines = []
drop = Counter()
for (p, tag), v in zip(wind, info):
    if tag.get('offshore') == 'yes' or v[3] == SEA or v[0] < 0.3:
        drop['海上'] += 1
        continue
    if v[2] > 0.5:
        drop['場地或港區內'] += 1
        continue
    s = (tag.get('generator:output:electricity') or '').lower().replace(' ', '')
    kw = 0.0
    try:
        kw = float(s.replace('mw', '')) * 1000 if 'mw' in s else float(s.replace('kw', '')) if s else 0
    except ValueError:
        pass
    if kw and kw < 100 or tag.get('height') in ('0', '2') or tag.get('rotor:diameter') == '1':
        drop['小型'] += 1
        continue
    k = 0 if 0 < kw <= 1000 else 2 if kw >= 3000 else 1
    # 塔基離路面 3 公尺以上
    q = np.array([p.x, p.y])
    best = None
    for r in (0, 4, 8, 12, 16):
        for a in range(1 if r == 0 else 16):
            c = q + r * np.array([math.cos(a * math.pi / 8), math.sin(a * math.pi / 8)])
            pt = shapely.points(c)
            d = min((shapely.distance(lines[j][1], pt) - lines[j][0] for j in ltree.query(pt.buffer(16))), default=99)
            if d > 5.5 and (best is None):
                best = c
        if best is not None:
            break
    if best is None or v[0] + 1.1 * (CLASSES[k][1] + CLASSES[k][2] / 2) > v[1]:
        drop['靠近道路或進場面'] += 1
        continue
    if any(math.hypot(*(best - np.array(w[:2]))) < 45 for w in turbines):
        drop['重複'] += 1
        continue
    turbines.append((float(best[0]), float(best[1]), k))
print('風機', len(wind), '→ 陸上', len(turbines), dict(drop), Counter(CLASSES[k][0] for *_, k in turbines))

# ---- 電塔與風機的基座留空 ----
TOWER_CLEAR_M = [1.2, 4.5, 5.5, 7.5, 1.8, 2.0, 5.0]   # 依 src/scene/power/towerSpec.ts 的塔型順序
TURBINE_CLEAR_M = 10.0


def towers():
    b = open(os.path.join(OUT, 'power_v01.bin'), 'rb').read()
    n = struct.unpack_from('<I', b, 4)[0]
    o = 16 + n * 8
    for i in range(n):
        ix, iz, count = struct.unpack_from('<hhI', b, 16 + i * 8)
        for _ in range(count):
            x, z, kind = struct.unpack_from('<hhB', b, o)
            o += 8
            r = TOWER_CLEAR_M[kind]
            x, z = (ix + 0.5) * 10000 + x * 0.5, (iz + 0.5) * 10000 + z * 0.5
            yield shapely.box(x - r, z - r, x + r, z + r)


pads = [*towers(), *(shapely.points(x, z).buffer(TURBINE_CLEAR_M, quad_segs=3) for x, z, _ in turbines)]
ptree = STRtree(pads)
cleared, hits = [], 0
for p, fl, lv in keep:
    near = ptree.query(p, predicate='intersects')
    hits += len(near)
    if len(near):
        p = p.difference(unary_union([pads[j] for j in near]))
    cleared += [(q, fl, lv) for q in shapely.get_parts(p) if q.geom_type == 'Polygon' and q.area > MIN_AREA_M2]
keep = cleared
print('光電場內的電塔與風機', hits, '→ 區塊', len(keep))

# ---- 輸出 ----
buf = bytearray(struct.pack('<4sII', b'EN01', len(keep), len(turbines)))
rings = 0
for p, fl, lv in keep:
    p = shapely.geometry.polygon.orient(p)
    a = np.array([p.centroid.x, p.centroid.y]).round(1)
    rs = [np.array(r.coords)[:-1] for r in (p.exterior, *p.interiors) if shapely.Polygon(r).area > 40]
    buf += struct.pack('<fffbBBB', a[0], a[1], math.nan if lv is None else lv, round(bearing(p)), int(fl), len(rs), 0)
    for r in rs:
        q = np.round((r - a) * Q)
        assert np.abs(q).max() < 32767
        buf += struct.pack('<H', len(q)) + q.astype('<i2').tobytes()
    rings += len(rs)
for x, z, k in turbines:
    buf += struct.pack('<ffBBH', x, z, k, 0, 0)
with open(os.path.join(OUT, 'energy_v01.bin'), 'wb') as f:
    f.write(buf)
print('環', rings, '位元組', len(buf))
