#!/usr/bin/env python3
# 用地範圍（world/zones/v01/）：校園、醫院、工業區、公園、墓園、高爾夫球場、運動場、球場與跑道等
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/land_use，全部為 OpenStreetMap 圖徵（ODbL-1.0，© OpenStreetMap contributors）
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件；須在 build_facilities_v01.py 之後執行）：
#   python3 -I tools/world/build_zones_v01.py <zones.parquet> <public/world>
#   zones.parquet：欄位 class, geometry, names, source_tags
#
# 內容：
#   1. 範圍依遊戲比例縮放（本島 0.5、離島 1:1）並簡化；地面圖樣由執行期的著色器繪製（src/scene/zones/）。
#   2. 每個範圍附局部座標（外接矩形的中心、方向與長寬；棒球場為本壘位置與中線方向）與一個參數（建物占地比例等）。
#   3. 機場、港區、地標場地內與海上不放；以森林為主的公園維持原有樹林。
import json, math, os, struct, subprocess, sys, tempfile
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.geometry import Polygon

SRC, OUT = sys.argv[1:]
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
DEST = os.path.join(OUT, 'zones/v01')
L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
FOREST, ALPINE, AIRPORT, PORT = 4, 5, 7, 8
TILE_M = 20000.0
# 種類代碼與 src/scene/zones/zoneData.ts 的 ZoneKind 一致；數字小的先畫
CAMPUS, HOSPITAL, INDUSTRIAL, PARK, GRASS, CEMETERY, GOLF, THEME, BARE, DRIVING, STADIUM, PLAZA, FAIRWAY, GREEN, BUNKER, TEE, WATER, RANGE, FIELD, BASEBALL, TRACK, COURT, TENNIS, SAND, PLAY = range(1, 26)
NAMES = {CAMPUS: '校園', HOSPITAL: '醫院', INDUSTRIAL: '工業區', PARK: '公園', GRASS: '草地', CEMETERY: '墓園', GOLF: '高爾夫球場', THEME: '樂園與動物園', BARE: '裸露地與工地', DRIVING: '駕訓場', STADIUM: '體育場', PLAZA: '廣場', FAIRWAY: '球道', GREEN: '果嶺', BUNKER: '沙坑', TEE: '發球台', WATER: '球場水池', RANGE: '練習場', FIELD: '草地球場', BASEBALL: '棒壘球場', TRACK: '跑道', COURT: '硬地球場', TENNIS: '網球場', SAND: '沙地球場', PLAY: '遊戲場'}
CLASS = {
    **dict.fromkeys(('school', 'university', 'college', 'kindergarten', 'education', 'military_school'), CAMPUS),
    'hospital': HOSPITAL, 'industrial': INDUSTRIAL, 'works': INDUSTRIAL,
    **dict.fromkeys(('park', 'garden', 'village_green', 'recreation_ground'), PARK), 'grass': GRASS,
    'cemetery': CEMETERY, 'grave_yard': CEMETERY, 'golf_course': GOLF, 'driving_range': RANGE,
    **dict.fromkeys(('theme_park', 'water_park', 'zoo'), THEME),
    **dict.fromkeys(('quarry', 'landfill', 'construction', 'brownfield'), BARE),
    'driving_school': DRIVING, 'stadium': STADIUM, 'plaza': PLAZA, 'fairway': FAIRWAY, 'green': GREEN, 'bunker': BUNKER, 'tee': TEE, 'water_hazard': WATER, 'track': TRACK, 'playground': PLAY,
}
# 實際面積的下限與上限（平方公尺）
MIN_REAL = {CAMPUS: 700, HOSPITAL: 700, INDUSTRIAL: 2500, PARK: 250, GRASS: 500, CEMETERY: 400, GOLF: 20000, THEME: 3000, BARE: 3000, DRIVING: 1500, STADIUM: 1500, PLAZA: 400, TRACK: 700, COURT: 90, FIELD: 500, PLAY: 100}
MAX_REAL = {PARK: 1.6e6, GRASS: 6e5, THEME: 2.5e6, BARE: 3e6, TRACK: 26000, COURT: 14000, TENNIS: 14000, FIELD: 60000, BASEBALL: 40000, PLAZA: 80000, INDUSTRIAL: 4e7}
BASE = {CAMPUS, HOSPITAL, INDUSTRIAL, PARK, GRASS, CEMETERY, GOLF, THEME, BARE, DRIVING, STADIUM, PLAZA, RANGE}


def pitch_kind(tags, surface):
    s = (tags.get('sport') or '').lower()
    if 'baseball' in s or 'softball' in s:
        return BASEBALL
    if 'tennis' in s and 'table' not in s:
        return TENNIS
    if 'beach' in s or tags.get('surface') == 'sand':
        return SAND
    if any(k in s for k in ('soccer', 'football', 'rugby', 'archery', 'equestrian', 'croquet', 'cricket', 'field_hockey', 'model_aerodrome', 'shooting', 'frisbee', 'golf')) or tags.get('surface') in ('grass', 'artificial_turf'):
        return FIELD
    if any(k in s for k in ('motocross', 'karting', 'paintball', 'climbing')):
        return None
    return COURT


def sample(xy):
    """以遊戲本身的地形函式取樣：高度、是否為不放建物的場地、畫面用的地表分類"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover', 'all'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        o = np.fromfile(b).reshape(-1, 4)
        return o[:, 0], o[:, 2] > 0.5, o[:, 3].astype(int)


# ---- 投影（同 build_facilities_v01.py） ----
MX, MZ = 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0
FRAMES = [(0.5, lambda c: np.column_stack(((c[:, 0] - 121.2328) * MX, 1380 + (25.0777 - c[:, 1]) * MZ)), (119.95, 21.8, 122.1, 25.4))]
for r in L['regions']:
    if r['id'] in ('kinmen', 'penghu'):
        p = r['projection']
        mx, mz = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale']
        f = lambda c, p=p, mx=mx, mz=mz: np.column_stack((p['anchor_game_x'] + (c[:, 0] - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - c[:, 1]) * mz))
        FRAMES.append((p['horizontal_scale'], f, (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))


def facility_rects():
    """大型建物的外框中心與占地，用來估計各範圍的建物比例"""
    base = os.path.join(OUT, 'facilities/v01')
    out = []
    for ix, iz in json.load(open(os.path.join(base, 'manifest.json')))['tiles']:
        b = open(os.path.join(base, f'f_{ix}_{iz}.bin'), 'rb').read()
        np_, ni, nr = struct.unpack_from('<III', b, 4)
        o = 16
        for _ in range(np_):
            n = struct.unpack_from('<H', b, o + 16)[0]
            o += 20 + n * 4 + n + (-n % 4)
        for _ in range(ni):
            x, z, _, _, _, _, w, d = struct.unpack_from('<fffBBHHH', b, o)
            out.append((x, z, w * d / 400))
            o += 24
        for _ in range(nr):
            x, z, _, n, _ = struct.unpack_from('<fffHH', b, o)
            n &= 255
            q = np.frombuffer(b, '<i2', n * 2, o + 16).reshape(-1, 2) / 10
            out.append((x, z, abs(np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1])) / 2))
            o += 16 + n * 4
    return np.array(out)


def home_plate(c):
    """棒球場：找出本壘（兩條邊線夾角接近直角，且角平分線通過場地中心）；回傳本壘、中線方向、外野距離"""
    m = np.asarray(Polygon(c).centroid.coords[0])
    best = (9.0, None)
    n = len(c)
    for i in range(n):
        a, b = c[(i - 1) % n] - c[i], c[(i + 1) % n] - c[i]
        la, lb = np.hypot(*a), np.hypot(*b)
        far = np.hypot(*(m - c[i]))
        if min(la, lb) < 0.35 * far:
            continue
        a, b = a / la, b / lb
        ang = math.degrees(math.acos(np.clip(a @ b, -1, 1)))
        u = a + b
        if np.hypot(*u) < 0.2:
            continue
        off = math.degrees(math.acos(np.clip(u @ (m - c[i]) / np.hypot(*u) / far, -1, 1)))
        s = abs(ang - 90) / 45 + off / 20
        if s < best[0]:
            best = (s, i)
    if best[1] is None or best[0] > 1.6:
        return None
    h = c[best[1]]
    d = (m - h) / np.hypot(*(m - h))
    return h, d, float(((c - h) @ d).max())


t = pq.read_table(SRC, columns=['class', 'geometry', 'names', 'surface', 'source_tags'])
cls = t.column('class').to_pylist()
raw = shapely.from_wkb(t.column('geometry').to_numpy(zero_copy_only=False))
surf = t.column('surface').to_pylist()
tags = [dict(x or []) for x in t.column('source_tags').to_pylist()]
kind = np.array([(pitch_kind(tags[i], surf[i]) if c == 'pitch' else CLASS.get(c)) or 0 for i, c in enumerate(cls)])
poly = np.isin(shapely.get_type_id(raw), [3, 6])
KX, KY = 111320 * math.cos(math.radians(24.0)), 110700.0
area = shapely.area(raw) * KX * KY
keep = poly & (kind > 0) & (area >= [MIN_REAL.get(k, 60) for k in kind]) & (area <= [MAX_REAL.get(k, 1e9) for k in kind])
lonlat = np.zeros((len(raw), 2))
lonlat[poly] = shapely.get_coordinates(shapely.centroid(raw[poly]))
fac = facility_rects()
fac_tree = STRtree(shapely.points(fac[:, :2]))

tiles, count, used = {}, dict.fromkeys(NAMES, 0), dict.fromkeys(NAMES, 0.0)
for scale, proj, bounds in FRAMES:
    inside = (lonlat[:, 0] > bounds[0]) & (lonlat[:, 0] < bounds[2]) & (lonlat[:, 1] > bounds[1]) & (lonlat[:, 1] < bounds[3])
    sel = np.nonzero(inside & keep)[0]
    g = shapely.make_valid(shapely.transform(raw[sel], proj))
    parts = []
    for i, q in zip(sel, g):
        k = int(kind[i])
        for v in getattr(q, 'geoms', [q]):
            if v.geom_type != 'Polygon' or v.area < (MIN_REAL.get(k, 60) * 0.5) * scale ** 2:
                continue
            v = v.simplify(0.5 if v.area < 20000 else 1.0)
            holes = [h for h in v.interiors if Polygon(h).area > max(30, v.area * 0.01)] if k in BASE else []
            v = Polygon(v.exterior, holes)
            if v.is_valid and v.area > 0:
                parts.append((k, v))
    fair_tree = STRtree([v for k, v in parts if k == FAIRWAY])
    # 地形：形心與外框內的取樣點
    grids, ends = [], []
    for k, v in parts:
        x0, y0, x1, y1 = v.bounds
        n = int(np.clip(max(x1 - x0, y1 - y0) / 60, 2, 9))
        q = np.stack(np.meshgrid(np.linspace(x0, x1, n + 2)[1:-1], np.linspace(y0, y1, n + 2)[1:-1]), -1).reshape(-1, 2)
        q = np.vstack([q[shapely.contains_xy(v, q[:, 0], q[:, 1])], np.asarray(v.representative_point().coords)])
        grids.append(q)
        ends.append(len(q))
    hh, bad, cover = sample(np.vstack(grids))
    o = 0
    for (k, v), n in zip(parts, ends):
        s = slice(o, o + n)
        o += n
        cv = cover[s]
        if (bad[s] | (hh[s] < 0.4) | (cv == PORT) | (cv == AIRPORT)).mean() > 0.3:
            continue
        # 以森林為主的公園、草地維持原有的樹林
        if k in (PARK, GRASS, THEME) and np.isin(cv, [FOREST, ALPINE]).mean() > 0.6 or k == INDUSTRIAL and np.isin(cv, [FOREST, ALPINE]).mean() > 0.8:
            continue
        c = np.asarray(shapely.orient_polygons(v).exterior.coords)[:-1]
        ev = np.asarray(shapely.oriented_envelope(v).exterior.coords)[:4]
        e0, e1 = ev[1] - ev[0], ev[2] - ev[1]
        w, d = np.hypot(*e0), np.hypot(*e1)
        if w < d:
            w, d, e0 = d, w, e1
        m, a, param = ev.mean(0), math.atan2(e0[1], e0[0]), 0.0
        if k == TRACK and (d < 9 * scale * 2 or w / d > 4.2 or v.area / (w * d) < 0.25):
            continue
        if k == BASEBALL:
            hp = home_plate(c)
            if hp is None:
                k = FIELD
            else:
                m, a, w, d = hp[0], math.atan2(hp[1][1], hp[1][0]), hp[2], hp[2]
        if k == GOLF:
            # 圖資沒有畫球道時，由著色器產生示意的球道
            j = fair_tree.query(v, predicate='intersects')
            param = 0.0 if len(j) >= 5 else 1.0
        if k in (CAMPUS, HOSPITAL, INDUSTRIAL, THEME):
            j = fac_tree.query(v, predicate='contains')
            param = float(fac[j, 2].sum() / v.area) if len(j) else 0.0
        count[k] += 1
        used[k] += v.area
        b0 = (c.min(0) + c.max(0)) / 2
        rings = [c] + [np.asarray(h.coords)[:-1] for h in v.interiors]
        unit = 10 if np.ptp(c, 0).max() < 6400 else 4
        body = struct.pack('<BBBBffffHHHH', k, len(rings), int(np.clip(param, 0, 1) * 255), unit, *b0, *m, round((a % (2 * math.pi)) / (2 * math.pi) * 65536) % 65536, min(65535, round(w * 10)), min(65535, round(d * 10)), int((math.sin(m[0] * 12.9898 + m[1] * 78.233) * 43758.5453) % 1.0 * 65536) % 65536)
        body += struct.pack(f'<{len(rings)}H', *map(len, rings)) + (b'\0\0' if len(rings) % 2 else b'')
        body += b''.join(np.round((q - b0) * unit).astype('<i2').tobytes() for q in rings)
        tiles.setdefault((math.floor(b0[0] / TILE_M), math.floor(b0[1] / TILE_M)), []).append((k, -v.area, body))
os.makedirs(DEST, exist_ok=True)
total, worst = 0, 0
for (ix, iz), z in sorted(tiles.items()):
    z.sort(key=lambda q: q[:2])
    b = struct.pack('<4sI', b'ZN01', len(z)) + b''.join(q[2] for q in z)
    total, worst = total + len(b), max(worst, len(b))
    open(os.path.join(DEST, f'z_{ix}_{iz}.bin'), 'wb').write(b)
json.dump({'version': 'v01', 'tileM': TILE_M, 'tiles': [list(k) for k in sorted(tiles)]}, open(os.path.join(DEST, 'manifest.json'), 'w', encoding='utf-8'), separators=(',', ':'))
print('、'.join(f'{NAMES[k]} {n}（{used[k] / 1e6:.1f} km²）' for k, n in count.items()))
print('合計', sum(count.values()), '分塊', len(tiles), f'{total / 1024:.0f} KiB，最大 {worst / 1024:.0f} KiB')
