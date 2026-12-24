#!/usr/bin/env python3
"""第六輪補修二十六：車站（月台、雨棚與站房）。

用法：python -I tools/world/build_stations_v01.py <軌道取樣.npz> <infrastructure.parquet> <building.parquet> <輸出 public/world> [檢視用.pkl]
   軌道取樣.npz 為 build_railway_v01.py 第五個參數的輸出（軌道的原位置與整理後的位置）
   infrastructure.parquet：Overture base/infrastructure（class, geometry, source_tags），取月台與車站位置
   building.parquet：Overture buildings（class, geometry, height, num_floors），取站房輪廓

軌道整理時站場已向外展開，月台不能直接用原位置：
   1. 月台沿長軸切片，依原位置找出左右兩側相鄰的軌道，再換算到這兩條軌道整理後的位置之間。
   2. 長度不足以停靠列車的向兩端延長；軌道靠攏或遇到平面道路時截短。
   3. 來源沒有月台的車站，依軌道數補上側式月台。
   4. 站房取來源輪廓（水平比例 0.5），壓到軌道或月台時整棟向外平移；沒有輪廓的地面車站補一座小站房。
   5. 停靠位置改為月台中央（改寫 roads/v07/trains.json 的 stops）。
輸出 stations_v01.json。寬度、高度、雨棚型式為推估。
"""
import collections
import json
import math
import os
import sys

import numpy as np
import pyarrow.parquet as pq
import shapely
import shapely.affinity
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
from shapely import STRtree
from shapely.geometry import LineString, Polygon

NPZ, INFRA, BLD, OUT = sys.argv[1:5]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rail_lines import ground_roads  # noqa: E402

LON0, LAT0, KX, KZ = 121.2328, 25.0777, 50608, 55287
STEP = 5.0
# 車型：h 高鐵、s 台鐵、d 柴油車支線、m 捷運、l 中運量、t 輕軌
CLEAR = {'h': 1.82, 's': 1.6, 'd': 1.6, 'm': 1.75, 'l': 1.5, 't': 1.45}    # 軌道中心到月台邊緣
LEAST_M = {'h': 212, 's': 172, 'd': 60, 'm': 100, 'l': 60, 't': 42}        # 停得下遊戲編組的長度
WIDE_M = {'h': 5.5, 's': 4.2, 'd': 3.0, 'm': 4.2, 'l': 3.6, 't': 2.6}      # 沒有來源寬度時的側式月台寬
MIN_W, MAX_W = 1.9, 11.0
ADJ_M = 1.7             # 來源月台邊緣到軌道中心的最大距離（遊戲公尺）
TRAIN_M = 2.1           # 月台背側與其他軌道中心的最小距離
JOIN_M = 220            # 月台歸屬於這個範圍內最近的車站
MEDIUM, DIESEL = ('文湖', '環狀', '三鶯', '臺中捷運'), ('集集', '平溪', '內灣')      # 與 build_railway_v01.py 相同


def project(c):
    return np.column_stack(((c[:, 0] - LON0) * KX, 1380 + (LAT0 - c[:, 1]) * KZ))


def right(v):
    """行進方向的右側（x 向東、z 向南）"""
    return np.column_stack((-v[..., 1], v[..., 0])) if v.ndim > 1 else np.array([-v[1], v[0]])


def runs(mask):
    d = np.diff(np.r_[0, mask.astype(int), 0])
    return list(zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1)))


T = np.load(NPZ)
Q, V, REAL, VC, SHOWN, TID, FAM, BR, RID, RS, NAME = (T[k] for k in ('q', 'v', 'real', 'vc', 'shown', 'tid', 'fam', 'bridge', 'route', 's', 'name'))
TRAINS = os.path.join(OUT, 'roads/v07/trains.json')
trains = json.load(open(TRAINS, encoding='utf-8'))
SH = np.flatnonzero(SHOWN)
old_tree, new_tree = cKDTree(Q[SH]), cKDTree(REAL[SH])


def type_of(i):
    f, n = chr(FAM[i]), str(NAME[i])
    if f == 'm':
        return 't' if '輕軌' in n else 'l' if any(k in n for k in MEDIUM) else 'm'
    return 'd' if f == 'n' or any(k in n for k in DIESEL) else f


def beside(p, v, sg):
    """位置 p（方向 v）的 sg 側最近的平行軌道有多遠；沒有則為無限大"""
    dd, jj = new_tree.query(p, k=40, distance_upper_bound=20)
    j = SH[jj[np.isfinite(dd)]]
    w = REAL[j] - p
    lat = (w @ right(v)) * sg
    ok = (np.abs(VC[j] @ v) > .85) & (np.abs(w @ v) < 3.2) & (lat > 1.2)
    return float(lat[ok].min()) if ok.any() else math.inf


print('讀取道路', flush=True)
roads = [q.buffer(w / 2 + .6, cap_style='flat') for w, q in ground_roads(OUT)]
road_tree = STRtree(roads)


def on_road(g):
    return len(road_tree.query(g, predicate='intersects')) > 0


def make(i, sg, half, island, width, why):
    """沿 i 所在軌道的 sg 側（+1 右）做月台：half 為中心前後的取樣點數；island 為兩側都有軌道"""
    k = type_of(i)
    c = CLEAR[k]
    lo, hi = i, i
    while lo > 0 and i - lo < half and TID[lo - 1] == TID[i] and SHOWN[lo - 1] and BR[lo - 1] == BR[i]:
        lo -= 1
    while hi + 1 < len(Q) and hi - i < half and TID[hi + 1] == TID[i] and SHOWN[hi + 1] and BR[hi + 1] == BR[i]:
        hi += 1
    x = np.arange(lo, hi + 1)
    if len(x) < 5:
        why['太短'] += 1
        return None
    gap = np.array([beside(REAL[j], VC[j], sg) for j in x])
    w = np.full(len(x), float(width))
    between = np.isfinite(gap) & (gap - 2 * c < MAX_W)
    faces = island and between.mean() > .5
    if faces:
        w = np.where(between, gap - 2 * c, np.median(gap[between]) - 2 * c)
    else:
        w = np.minimum(w, gap - c - TRAIN_M)
    ok = w >= MIN_W
    w = gaussian_filter1d(np.minimum(np.maximum(w, MIN_W), MAX_W), 2, mode='nearest')
    w = np.where(np.isfinite(gap), np.minimum(w, gap - c - (c if faces else TRAIN_M)), w)
    ok &= w >= MIN_W * .9
    n = right(VC[x]) * sg
    a = REAL[x] + n * c
    b = a + n * w[:, None]
    if not BR[i]:
        for m in np.flatnonzero(ok):
            if on_road(LineString([a[m], b[m]]).buffer(2.4, cap_style='flat')):
                ok[m] = False
    # 取最靠近中心的一段
    seg = [(0 if u <= i - lo < v else min(abs(u - i + lo), abs(v - 1 - i + lo)), u - v, u, v) for u, v in runs(ok)]
    if not seg:
        why['沒有空間或壓到道路'] += 1
        return None
    _, _, u, v = min(seg)
    if v - u < (4 if k in 'tdl' else 7):
        why['截短後過短'] += 1
        return None
    return {'i': x[u:v], 'a': a[u:v], 'b': b[u:v], 'faces': bool(faces), 'k': k, 'br': bool(BR[i]), 'sg': sg, 'g': Polygon(np.vstack((a[u:v], b[u:v][::-1]))).buffer(0)}


# ---- 月台 ----
transit = pq.read_table(INFRA, columns=['class', 'geometry', 'source_tags'], filters=[('subtype', '=', 'transit')]).to_pylist()
source, points = [], []
for r in transit:
    tag = dict(r['source_tags'] or [])
    g = shapely.from_wkb(r['geometry'])
    if r['class'] in ('railway_station', 'railway_halt', 'subway_station'):
        points.append(project(np.array([[g.centroid.x, g.centroid.y]]))[0])
    if r['class'] == 'platform' and (tag.get('railway') == 'platform' or any(tag.get(k) == 'yes' for k in ('train', 'subway', 'light_rail', 'tram'))):
        if 'disused:railway' in tag or g.geom_type == 'Point':
            continue
        for q in getattr(g, 'geoms', [g]):
            source.append(shapely.transform(q, project))
points = np.array(points)
why = collections.Counter()
found = []
for g in source:
    env = shapely.get_coordinates(shapely.oriented_envelope(g))
    if g.geom_type == 'LineString':
        c = shapely.get_coordinates(g)
        ax = c[-1] - c[0]
        if g.is_ring or np.hypot(*ax) < 1:
            why['環狀'] += 1
            continue
        L = g.length
        mid = [np.asarray(g.interpolate(t).coords[0]) for t in np.arange(2, L - 1, 4)]
        wid = [0.0] * len(mid)
        ax = ax / np.hypot(*ax)
    else:
        e = np.diff(env[:3], axis=0)
        l = np.hypot(*e.T)
        ax, L = e[l.argmax()] / l.max(), float(l.max())
        o, s = np.asarray(g.centroid.coords[0]), right(ax)
        mid, wid = [], []
        for t in np.arange(-L / 2 + 2, L / 2, 4):
            h = g.intersection(LineString([o + ax * t - s * 40, o + ax * t + s * 40]))
            h = max((q for q in getattr(h, 'geoms', [h]) if q.geom_type == 'LineString' and q.length > .2), key=lambda q: q.length, default=None)
            if h is not None:
                mid.append(np.asarray(h.interpolate(.5, normalized=True).coords[0]))
                wid.append(h.length)
    if len(mid) < 3:
        why['來源過短'] += 1
        continue
    mid, wid = np.array(mid), np.array(wid)
    dd, jj = old_tree.query(mid, k=50, distance_upper_bound=13)
    ok = np.isfinite(dd)
    j = SH[np.where(ok, jj, 0)]
    w = Q[j] - mid[:, None]
    lat = w[:, :, 0] * -ax[1] + w[:, :, 1] * ax[0]
    ok &= (np.abs((V[j] * ax).sum(2)) > .85) & (np.abs((w * ax).sum(2)) < 3.2) & (np.abs(lat) - wid[:, None] / 2 < ADJ_M)
    votes = {}
    for sd in (1, -1):
        best = np.where(ok & (lat * sd > 0), np.abs(lat), np.inf)
        m = best.argmin(1)
        hit = np.isfinite(best.min(1))
        if hit.any():
            ids = j[np.arange(len(m)), m][hit]
            tid, n = collections.Counter(TID[ids].tolist()).most_common(1)[0]
            votes[sd] = (int(hit.sum()), np.sort(ids[TID[ids] == tid]))
    votes = {s: v for s, v in votes.items() if v[0] >= len(mid) * .35}
    if not votes:
        why['旁邊沒有收錄的軌道'] += 1
        continue
    sd, (_, ids) = max(votes.items(), key=lambda t: t[1][0])
    i = int(ids[len(ids) // 2])
    c = mid[np.hypot(*(mid - Q[i]).T).argmin()]
    sg = 1 if (c - Q[i]) @ right(V[i]) > 0 else -1
    k = type_of(i)
    half = max(L / 2, LEAST_M[k] / 2) / STEP
    real_w = float(np.clip(np.median(wid) * 2 * .8, 2.6, 6.5)) if wid.max() > 0 else WIDE_M[k]
    p = make(i, sg, int(math.ceil(half)), len(votes) == 2, real_w, why)
    if p:
        found.append(p)
found.sort(key=lambda p: -p['g'].area)
plats = []


def add(p):
    if any(q['g'].intersection(p['g']).area > .12 * min(q['g'].area, p['g'].area) for q in plats if q['g'].distance(p['g']) < 1):
        return False
    plats.append(p)
    return True


for p in found:
    why['重複或重疊'] += not add(p)
print('來源月台', len(source), '採用', len(plats), dict(why), flush=True)

# ---- 沒有月台資料的車站：補側式月台 ----
extra = collections.Counter()
dd, jj = new_tree.query(points)
for p, d, j in sorted(zip(points, dd, jj), key=lambda t: t[1]):
    if d > 40:
        continue
    i = int(SH[j])
    if any(np.abs(q['a'] - p).sum(1).min() < 190 for q in plats if (q['k'] in 'mlt') == (type_of(i) in 'mlt')):
        continue
    k = type_of(i)
    done = 0
    for sg in (1, -1):
        g = beside(REAL[i], VC[i], sg)
        t, side = i, sg
        if g < 6:       # 這一側是雙線的另一條：月台放在另一條的外側
            near, cand = new_tree.query(REAL[i] + right(VC[i]) * sg * g, k=1)
            t = int(SH[cand])
            side = sg * (1 if VC[t] @ VC[i] > 0 else -1)
        q = make(t, side, int(LEAST_M[k] / 2 / STEP) + 1, False, WIDE_M[k], extra)
        if q and add(q):
            done += 1
        if done and k == 'd':
            break
    extra[f'補上 {k}'] += done > 0
print('補月台', dict(extra), flush=True)

# ---- 歸屬車站 ----
groups = {}
pt = cKDTree(points)
for p in plats:
    m = p['a'][len(p['a']) // 2]
    d, j = pt.query(m, distance_upper_bound=JOIN_M)
    fam = p['k'] if p['k'] in 'hmlt' else 's'
    key = (int(j), fam, p['br']) if np.isfinite(d) else None
    if key is None:
        key = next((q for q, v in groups.items() if q[1:] == (fam, p['br']) and min(np.hypot(*(o['a'][len(o['a']) // 2] - m)) for o in v) < JOIN_M), (-1 - len(groups), fam, p['br']))
    groups.setdefault(key, []).append(p)
print('月台長度中位數', {k: round(float(np.median([len(p['a']) * STEP for p in plats if p['k'] == k]))) for k in 'hsdmlt'}, '島式', sum(p['faces'] for p in plats), '側式', sum(not p['faces'] for p in plats))


def split(items):
    """同一車站內方向不同（交會的另一條線）或相距過遠的月台分成不同組"""
    out = []
    for p in sorted(items, key=lambda q: -len(q['a'])):
        m, v = p['a'][len(p['a']) // 2], VC[p['i'][len(p['i']) // 2]]
        for grp in out:
            o = grp[0]
            w = m - o['a'][len(o['a']) // 2]
            u = VC[o['i'][len(o['i']) // 2]]
            if abs(u @ v) > .93 and abs(w @ right(u)) < 45 and abs(w @ u) < 90:
                grp.append(p)
                break
        else:
            out.append([p])
    return out


stations = [g for v in groups.values() for g in split(v)]
print('車站', len(stations), dict(collections.Counter((v[0]['k'] + ('高架' if v[0]['br'] else '地面')) for v in stations)))

# ---- 站房來源輪廓 ----
houses = []
for r in pq.read_table(BLD, columns=['class', 'geometry', 'height', 'num_floors'], filters=[('class', '=', 'train_station')]).to_pylist():
    g = shapely.make_valid(shapely.transform(shapely.from_wkb(r['geometry']), project))
    g = max((q for q in getattr(g, 'geoms', [g]) if q.geom_type == 'Polygon'), key=lambda q: q.area, default=None)
    if g is not None and g.area > 18:
        houses.append((g, r['height'] or 0, r['num_floors'] or 0))
house_tree = STRtree([h[0] for h in houses])
used = set()
all_plats = STRtree([p['g'] for p in plats])


def obstacles(c, reach):
    """車站附近不可放站房的範圍：軌道、月台與道路"""
    box = shapely.box(*(c - reach), *(c + reach))
    near = SH[new_tree.query_ball_point(c, reach * 1.42)]
    parts = [shapely.MultiPoint(REAL[near]).buffer(3.7, quad_segs=3)] if len(near) else []
    parts += [plats[j]['g'].buffer(.4) for j in all_plats.query(box)]
    parts += [roads[j] for j in road_tree.query(box)]
    return shapely.union_all(parts)


def slide(g, v, block, reach):
    """沿垂直軌道的方向平移到不壓障礙物的最近位置"""
    n = right(v)
    for t in sorted(np.arange(-reach, reach + 1), key=abs):
        q = shapely.affinity.translate(g, *(n * t))
        if q.intersection(block).area < .5:
            return q
    return None


def smooth(p, sigma):
    """平滑折線；兩端以點對稱延伸，端點位置不縮短"""
    n = min(len(p) - 1, 4 * sigma)
    q = np.vstack((2 * p[0] - p[n:0:-1], p, 2 * p[-1] - p[-2:-n - 2:-1]))
    return gaussian_filter1d(q, sigma, axis=0)[n:n + len(p)]


def tall(real, h, floors):
    """站房高度：平面縮小一半時高度約縮兩成，與大型建物一致"""
    v = h if h > 3 else floors * 3.8 + 1 if floors else 4.6 if real < 200 else 6.5 if real < 800 else 10.5
    return float(np.clip(v * .81, 3.6, 26))


tally = collections.Counter()
data = []
blocks = []
for g in stations:
    main = g[0]
    idx = main['i']
    mid = idx[len(idx) // 2]
    k, elevated = collections.Counter(p['k'] for p in g).most_common(1)[0][0], main['br']
    o = np.round(REAL[mid], 1)
    rel = lambda q: [int(v) for v in np.round((np.asarray(q).reshape(-1, 2) - o) * 10).ravel()]
    rec = {'t': k, 'x': float(o[0]), 'z': float(o[1]), 'e': int(elevated), 'p': []}
    for p in g:
        # 每 10 m 一點；兩端保留
        m = np.unique(np.r_[np.arange(0, len(p['a']), 2), len(p['a']) - 1])
        rec['p'].append([int(p['faces']), *rel(np.hstack((p['a'][m], p['b'][m])))])
    if elevated and k != 't':
        # 高架車站的大廳：涵蓋全部月台的寬度與長度
        pts = []
        for p in g:
            # 月台面向的軌道也在大廳內
            n = (p['a'] - p['b']) / np.hypot(*(p['a'] - p['b']).T)[:, None] * (CLEAR[p['k']] * 2 + .3)
            pts += [p['a'] + n, p['b'] - n if p['faces'] else p['b']]
        pts = np.vstack(pts)
        lo, hi = idx[0], idx[-1]
        grow = lambda j, d: 0 <= j + d < len(Q) and TID[j + d] == TID[mid] and SHOWN[j + d] and BR[j + d]
        along = lambda j: (pts - REAL[j]) @ VC[j]
        while grow(lo, -1) and (along(lo) < -3).any() and idx[0] - lo < 16:
            lo -= 1
        while grow(hi, 1) and (along(hi) > 3).any() and hi - idx[-1] < 16:
            hi += 1
        # 中心線與方向先平滑：道岔處單點的方向可能偏轉，斷面會歪斜
        axis = smooth(REAL[lo:hi + 1], 3)
        ahead = np.gradient(axis, axis=0)
        ahead /= np.hypot(*ahead.T)[:, None]
        side = np.column_stack((-ahead[:, 1], ahead[:, 0]))
        x = np.arange(len(axis))
        lat = []
        for j in x:
            w = pts - axis[j]
            near = np.abs(w @ ahead[j]) < 7
            l = (w @ side[j])[near]
            lat.append((l.min(), l.max()) if len(l) else (np.nan, np.nan))
        lat = np.array(lat)
        ok = np.isfinite(lat[:, 0])
        lat = np.column_stack([np.interp(np.arange(len(x)), np.flatnonzero(ok), lat[ok, c]) for c in (0, 1)])
        # 單側月台時大廳也要蓋住軌道
        c = CLEAR[k] + .3
        lat = np.column_stack((np.minimum(lat[:, 0], -c), np.maximum(lat[:, 1], c)))
        lat = np.column_stack([gaussian_filter1d(lat[:, c], 3, mode='nearest') for c in (0, 1)]) + [-.5, .5]
        L, R = axis + side * lat[:, :1], axis + side * lat[:, 1:]
        m = np.unique(np.r_[np.arange(0, len(x), 2), len(x) - 1])
        L, R = L[m], R[m]
        bits = []
        for j in range(len(m)):
            a, b = L[j], R[j]
            n = (b - a) / np.hypot(*(b - a))
            q = min(j + 1, len(m) - 1)
            bay = Polygon([L[j], R[j], R[q], L[q]]) if q > j else LineString([a, b])
            bits.append(int(not on_road(shapely.Point(a + n * .9).buffer(.8))) + 2 * int(not on_road(shapely.Point(b - n * .9).buffer(.8))) + 4 * int(on_road(bay)))
        rec['h'] = rel(np.hstack((L, R)))
        rec['c'] = bits
        tally[f'{k} 高架大廳'] += 1
    elif k in 'sdh':
        c = REAL[mid]
        v = VC[mid]
        block = None
        got = []
        for j in house_tree.query(shapely.box(*(c - 130), *(c + 130))):
            h, height, floors = houses[j]
            if j in used or h.distance(shapely.Point(c)) > 110:
                continue
            used.add(j)
            block = obstacles(c, 170) if block is None else block
            q = slide(h.simplify(.5), v, block, 34)
            if q is None:
                tally['站房沒有空間'] += 1
                continue
            q = shapely.geometry.polygon.orient(q.buffer(0), 1)
            if q.geom_type != 'Polygon':
                continue
            block = shapely.union_all([block, q.buffer(1)])
            got.append((q, tall(h.area * 4, height, floors)))
            tally['站房'] += 1
        if not got:
            w, d, h = (17, 7.5, 5.0) if k == 's' else (9.5, 5.6, 4.0)
            block = obstacles(c, 110)
            best = None
            for p in g:
                for s_ in (0, 22, -22, 44, -44):
                    j = min(max(len(p['i']) // 2 + int(s_ / STEP), 0), len(p['i']) - 1)
                    t = VC[p['i'][j]]
                    n = p['b'][j] - p['a'][j]
                    n = n / np.hypot(*n)
                    for off in (1.2, 5, 10):
                        c0 = p['b'][j] + n * (off + d / 2)
                        q = Polygon([c0 + t * w / 2 + n * d / 2, c0 - t * w / 2 + n * d / 2, c0 - t * w / 2 - n * d / 2, c0 + t * w / 2 - n * d / 2])
                        if q.intersection(block).area < .5 and (best is None or abs(s_) + off * 3 < best[0]):
                            best = (abs(s_) + off * 3, q)
            if best:
                got.append((shapely.geometry.polygon.orient(best[1], 1), h))
                tally['補上站房'] += 1
            else:
                tally['沒有站房'] += 1
        rec['b'] = [[round(h * 10), *rel(np.asarray(q.exterior.coords)[:-1])] for q, h in got]
        # 天橋：連接相鄰的月台，以及與站房之間隔著軌道的月台
        n = right(v)
        lat = sorted(((float((((p['a'] + p['b']) / 2)[np.abs(((p['a'] + p['b']) / 2 - c) @ v).argmin()] - c) @ n), a) for a, p in enumerate(g)))
        if k == 's' and len(g) > 1 and lat[-1][0] - lat[0][0] > 6:
            at = min(len(idx) // 4, 9)
            j = idx[at]
            nodes = []
            for _, a in lat:
                e = (g[a]['a'] + g[a]['b']) / 2
                m = np.abs((e - REAL[j]) @ VC[j]).argmin()
                if abs((e[m] - REAL[j]) @ VC[j]) < 6 and 14 < m * STEP < (len(e) - 1) * STEP - 2 or len(e) * STEP > 60 and abs((e[m] - REAL[j]) @ VC[j]) < 6:
                    w = np.hypot(*(g[a]['b'][m] - g[a]['a'][m]))
                    nodes.append([*e[m], w])
            if len(nodes) > 1:
                rec['f'] = [v_ for x_, z_, w in nodes for v_ in (*rel((x_, z_)), round(w * 10))]
                rec['d'] = [round(float(q) * 1000) for q in VC[j]]
                tally['天橋'] += 1
    data.append(rec)
print(dict(tally))

# ---- 停靠位置對準月台中央 ----
moved = added = 0
want = collections.defaultdict(list)
for p in plats:
    h = len(p['a']) // 2
    v = VC[p['i'][h]]
    dd, jj = new_tree.query((p['a'][h] + p['b'][h]) / 2, k=40, distance_upper_bound=12)
    for d, j in zip(dd, jj):
        if np.isfinite(d) and RID[SH[j]] >= 0 and abs(VC[SH[j]] @ v) > .9 and BR[SH[j]] == p['br']:
            want[int(RID[SH[j]])].append((float(d), float(RS[SH[j]]), len(p['a'])))
for r, route in enumerate(trains['routes']):
    best = {}
    for d, s, _ in sorted(want[r]):
        if np.isfinite(s) and all(abs(s - q) > 250 for q in best):
            best[s] = d
    st = list(best)
    for q in route['stops']:
        if all(abs(q - s) > 250 for s in best):
            st.append(q)
        else:
            moved += 1
    added += len(st) - len(route['stops'])
    route['stops'] = sorted(int(min(max(0, s), route['len'])) for s in st)
json.dump(trains, open(TRAINS, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('停靠點', sum(len(r['stops']) for r in trains['routes']), '對準月台', moved, '新增', added)

dest = os.path.join(OUT, 'stations_v01.json')
json.dump({'version': 1, 'stations': data, 'source': trains['source'], 'license': trains['license']}, open(dest, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('車站', len(data), '月台', sum(len(d['p']) for d in data), 'KiB', round(os.path.getsize(dest) / 1024, 1))
if len(sys.argv) > 5:
    import pickle
    pickle.dump((plats, data), open(sys.argv[5], 'wb'))
