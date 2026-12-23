#!/usr/bin/env python3
# 碼頭岸線：由陸域輪廓找出港區內平直、受遮蔽的岸線，輸出碼頭線、碼頭面與港池
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/land、base/water、base/land_use、base/infrastructure 與
#       transportation/segment，範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#
# 用法（在 find_moles_v01.py 之後、build_coast_v02.py 之前執行）：
#   python3 -I tools/world/find_quays_v01.py <land.parquet> <water.parquet> <works.parquet> <landuse.parquet> <輸出 quays.parquet> <roads.parquet>…
#   land.parquet：欄位 geometry；water.parquet、landuse.parquet、roads.parquet：欄位 class, geometry
#   works.parquet：防波堤、突堤與岸壁（find_moles_v01.py 的輸出），欄位 class, geometry
#
# 來源很少標示碼頭（man_made=quay 全台只有約 5.6 公里），但港池的輪廓就是碼頭線。判斷方式：
#   1. 範圍：離防波堤、突堤或岸壁 NEAR_M 以內，或臨海的工業區、遊艇港與軍港旁。
#   2. 平直：輪廓簡化 4 公尺後，長 EDGE_M 以上的直邊（中間可夾短邊）相連達 CHAIN_M。
#      轉折平緩、一路往同一側彎的是防波堤之間的弧形沙灘，不是碼頭（碼頭由直線與明顯的轉角組成）。
#   3. 遮蔽：向水面的 7 條射線（±70 度、2.6 公里）大多碰到陸地或與陸地相連的防波堤；面向外海的海堤不算。
#   離岸堤不算遮蔽物，沙岸才不會被當成碼頭。長度一律為實際公尺；碼頭面寬度是推估值，不是實測。
#
# 輸出的類別：front 碼頭線、apron 碼頭面、basin 港池、yard 碼頭後方的工業區（鋪面範圍）
import sys
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.prepared import prep

LAND, WATER, WORKS, USE, OUT, *ROADS = sys.argv[1:]
KX, KY = 111320 * np.cos(np.radians(24.0)), 110700.0
to_m = lambda a: np.column_stack((a[:, 0] * KX, a[:, 1] * KY))
to_deg = lambda a: np.column_stack((a[:, 0] / KX, a[:, 1] / KY))
NEAR_M, EDGE_M, SHORT_M, CHAIN_M, RUN_M = 450.0, 45.0, 22.0, 130.0, 90.0
RAY_M, RAYS = 2600.0, np.radians([-70, -45, -20, 0, 20, 45, 70])
SHELTER, BASIN_M2 = 0.6, 3e4
CORNER, ARC, ARC_M = 38.0, 50.0, 160.0      # 轉角與弧形的判斷（度）、弧形中視為直線碼頭的邊長（公尺）
YARD_TOUCH_M, YARD_M = 60.0, 800.0          # 工業區離碼頭線多近算港區、往內最多多深
# 範圍（經緯度）、水平比例與碼頭面寬度（遊戲公尺）：本島縮小為 0.5，離島 1:1
FRAMES = [((119.95, 21.85, 122.1, 25.4), 0.5, 26.0), ((118.15, 24.35, 118.52, 24.56), 1.0, 20.0), ((119.35, 23.15, 119.75, 23.85), 1.0, 20.0)]
# 道路從碼頭面扣除（道路貼著地形繪製，會被蓋住）：遊戲中的路寬（公尺）再加兩側各 1 公尺
ROAD_W = {'motorway': 11, 'trunk': 10, 'primary': 10, 'secondary': 8, 'tertiary': 6.5, 'residential': 4.5, 'unclassified': 4, 'living_street': 4,
          'standard_gauge': 5, 'narrow_gauge': 5}


def parts(g, kind='Polygon'):
    return [g] if g.geom_type == kind and not g.is_empty else [q for x in getattr(g, 'geoms', []) for q in parts(x, kind)]


def straight_runs(line):
    """在明顯的轉角切開，去掉弧形的部分"""
    c = np.asarray(line.simplify(5).coords)
    d = np.diff(c, axis=0)
    turn = (np.degrees(np.diff(np.arctan2(d[:, 1], d[:, 0]))) + 180) % 360 - 180
    cut = [0, *(np.flatnonzero(np.abs(turn) > CORNER) + 1), len(d)]
    keep = []
    for a, b in zip(cut[:-1], cut[1:]):
        gentle = turn[a:b - 1]
        l = np.hypot(*d[a:b].T)
        if abs(gentle.sum()) > ARC and l[l > ARC_M].sum() < 0.5 * l.sum():
            continue
        if keep and keep[-1][1] == a:
            keep[-1][1] = b
        else:
            keep.append([a, b])
    return [shapely.LineString(c[a:b + 1]) for a, b in keep]


def read(path, want=None):
    t = pq.read_table(path, columns=['geometry'] if want is None else ['class', 'geometry'])
    cls = t['class'].to_pylist() if want else [None] * len(t)
    return [(c, shapely.transform(shapely.from_wkb(b), to_m)) for c, b in zip(cls, t['geometry'].to_pylist()) if want is None or c in want]


frames = [shapely.box(b[0] * KX, b[1] * KY, b[2] * KX, b[3] * KY) for b, _, _ in FRAMES]
inside = prep(shapely.union_all(frames))
works = [(c, g) for c, g in read(WORKS, ('breakwater', 'pier', 'quay')) if g.geom_type != 'Point' and inside.intersects(g)]
near = shapely.union_all([g.buffer(NEAR_M).simplify(20) for _, g in works])
use = [shapely.make_valid(g) for _, g in read(USE, ('industrial', 'marina', 'base', 'works')) if 'Polygon' in g.geom_type and g.area > 4e4 and inside.intersects(g)]
industry = [shapely.make_valid(g) for _, g in read(USE, ('industrial', 'works')) if 'Polygon' in g.geom_type and g.area > 4e4 and inside.intersects(g)]
zone = shapely.union_all([near] + [g.buffer(40).simplify(10) for g in use])
hit_near, hit_zone = prep(near), prep(zone)
basins = [shapely.make_valid(g) for _, g in read(WATER, ('water', 'dock', 'basin')) if 'Polygon' in g.geom_type and g.area > BASIN_M2 and hit_near.intersects(g)]

# 陸域：來源有互相重疊的多邊形（整座島與縣市各一份），先合併再扣除港池
raw = [q for _, g in read(LAND) for q in parts(g) if inside.intersects(q)]
raw = [shapely.make_valid(q) for q in raw if hit_zone.intersects(q)]
land = shapely.union_all(raw).difference(shapely.union_all(basins))
rings = [np.asarray(r.simplify(4).coords) for p in parts(land) if hit_zone.intersects(p) for r in [p.exterior, *p.interiors]]
print('陸域', len(parts(land)), '環', len(rings), '港池', len(basins), flush=True)

# ---- 平直的岸線段 ----
chains = []
for s in rings:
    # 由第一個長邊開始，環的起點才不會切斷直線
    L = np.hypot(*np.diff(s, axis=0).T)
    if len(L) < 3 or L.max() < EDGE_M:
        continue
    k = int(np.argmax(L))
    s = np.vstack([s[k:-1], s[:k + 1]])
    L = np.roll(L, -k)
    cur = []
    for i in range(len(L) + 1):
        if i < len(L) and (L[i] >= EDGE_M or (cur and L[i] < SHORT_M)):
            cur.append(i)
            continue
        while cur and L[cur[-1]] < EDGE_M:
            cur.pop()
        if cur and L[cur].sum() >= CHAIN_M:
            chains.append(s[cur[0]:cur[-1] + 2])
        cur = []

# ---- 遮蔽程度：逐段向水面打射線 ----
solid = land.buffer(12)
walls = [g if 'Polygon' in g.geom_type else g.buffer(6) for c, g in works if c == 'breakwater']
walls = [w for w in walls if w.intersects(solid)]
ring_seg = []
for p in parts(land):
    for r in [p.exterior, *p.interiors]:
        c = np.asarray(r.simplify(2).coords)
        ring_seg.append(np.stack([c[:-1], c[1:]], 1))
for w in walls:
    for p in parts(w):
        c = np.asarray(p.exterior.coords)
        ring_seg.append(np.stack([c[:-1], c[1:]], 1))
SEG = np.vstack(ring_seg)
tree = STRtree(shapely.linestrings(SEG))
P, N, own, at = [], [], [], []
for i, c in enumerate(chains):
    q = np.asarray(shapely.segmentize(shapely.LineString(c), 60).coords)
    d = np.diff(q, axis=0)
    l = np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-6)
    P.append((q[:-1] + q[1:]) / 2)
    N.append(np.column_stack((-d[:, 1] / l, d[:, 0] / l)))
    own.append(np.full(len(d), i))
    at.append(np.stack([q[:-1], q[1:]], 1))
P, N, own, at = np.vstack(P), np.vstack(N), np.concatenate(own), np.concatenate(at)
shapely.prepare(land)
left, right = shapely.contains_xy(land, P + N * 5), shapely.contains_xy(land, P - N * 5)
W = N * np.where(left & ~right, -1, np.where(right & ~left, 1, 0))[:, None]
O = P + W * 7
D = np.stack([np.column_stack((W[:, 0] * np.cos(a) - W[:, 1] * np.sin(a), W[:, 0] * np.sin(a) + W[:, 1] * np.cos(a))) for a in RAYS], 1)
dist = np.full(D.shape[:2], RAY_M)
flat = D.reshape(-1, 2)
base = np.repeat(O, len(RAYS), 0)
ray = shapely.linestrings(np.stack([base, base + flat * RAY_M], 1))
for a in range(0, len(ray), 20000):
    r, s = tree.query(ray[a:a + 20000], 'intersects')
    r += a
    e = SEG[s, 1] - SEG[s, 0]
    w = SEG[s, 0] - base[r]
    den = flat[r, 0] * e[:, 1] - flat[r, 1] * e[:, 0]
    t = np.where(np.abs(den) > 1e-9, (w[:, 0] * e[:, 1] - w[:, 1] * e[:, 0]) / np.where(np.abs(den) > 1e-9, den, 1), 0)
    np.minimum.at(dist.reshape(-1), r, np.maximum(t, 0))
score = (dist < RAY_M * .99).mean(1) * (np.hypot(*W.T) > 0) * (np.median(dist, 1) < 1500)
# 沿線平滑：前後各兩段（約 300 公尺）的平均
quays = []
in_zone = shapely.contains_xy(zone, P)
for i in range(len(chains)):
    k = np.flatnonzero(own == i)
    f = np.convolve(np.pad(score[k], 2, mode='edge'), np.ones(5) / 5, 'valid') >= SHELTER
    f &= in_zone[k] & (np.hypot(*W[k].T) > 0)
    j = 0
    while j < len(k):
        if not f[j]:
            j += 1
            continue
        e = j
        while e + 1 < len(k) and f[e + 1]:
            e += 1
        quays += [q for q in straight_runs(shapely.LineString(np.vstack([at[k[j]][:1], at[k[j:e + 1], 1]])).simplify(1)) if q.length >= RUN_M]
        j = e + 1
# 防波堤本身的輪廓不是碼頭
cover = shapely.union_all([w.buffer(14) for w in walls])
quays = [q for l in quays for q in parts(l.difference(cover), 'LineString') if q.length >= RUN_M / 2]
print('碼頭線', len(quays), '長', round(sum(q.length for q in quays) / 1000, 1), '公里', flush=True)

# ---- 碼頭面：碼頭線往陸側的帶狀範圍，扣除道路 ----
rows = [('front', q) for q in quays] + [('basin', p) for b in basins for p in parts(b)]
front, deep = prep(shapely.union_all([q.buffer(YARD_TOUCH_M) for q in quays])), shapely.union_all([q.buffer(YARD_M).simplify(20) for q in quays])
rows += [('yard', p) for g in industry if front.intersects(g) for p in parts(g.intersection(deep))]
roads = [g for f in ROADS for g in read(f, set(ROAD_W))]
road_tree = STRtree([g for _, g in roads])
line_tree = STRtree(quays)
for fr, (_, scale, width) in zip(frames, FRAMES):
    mine = [q for q in quays if fr.contains(q)]
    band = shapely.union_all([q.buffer(width / scale, cap_style='flat', join_style='mitre', mitre_limit=2) for q in mine]).intersection(land)
    band = band.buffer(-1.5, join_style='mitre').buffer(1.5, join_style='mitre')
    n = 0
    for p in parts(band):
        cut = [roads[i][1].buffer((ROAD_W[roads[i][0]] / 2 + 1) / scale, cap_style='flat') for i in road_tree.query(p, 'intersects')]
        for q in parts(p.difference(shapely.union_all(cut)) if cut else p):
            q = q.buffer(-2 / scale, join_style='mitre').buffer(2 / scale, join_style='mitre')
            for r in parts(q.simplify(1.2)):
                touch = line_tree.query(r.buffer(2.5), 'intersects')
                if r.area * scale * scale > 60 and len(touch) and shapely.length(shapely.intersection(r.buffer(2.5), shapely.union_all([quays[i] for i in touch]))) > 20:
                    rows.append(('apron', shapely.Polygon(r.exterior, [h for h in r.interiors if shapely.Polygon(h).area * scale * scale > 40])))
                    n += 1
    print('範圍', _, '碼頭線', len(mine), round(sum(q.length for q in mine) / 1000, 1), '公里，碼頭面', n, flush=True)
src = [[{'property': '', 'dataset': 'OpenStreetMap'}]] * len(rows)
pq.write_table(pa.table({'class': [c for c, _ in rows], 'geometry': [shapely.to_wkb(shapely.transform(g, to_deg)) for _, g in rows], 'sources': src}), OUT)
