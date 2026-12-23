#!/usr/bin/env python3
# 人工岸線來源整理：由陸域輪廓補出沒有單獨標示的防波堤，與已標示的防波堤、突堤、岸壁合併
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/land、base/water 與 base/infrastructure，
#       全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#
# 用法（在 build_coast_v02.py 與 build_harbors_v02.py 之前執行）：
#   python3 -I tools/world/find_moles_v01.py <land.parquet> <water.parquet> <infra.parquet> <輸出 works.parquet> <roads.parquet>…
#
# 部分大型港口的外堤只畫成陸地的一部分（例如花蓮港東堤）。陸域輪廓中符合下列條件的細長部分視為防波堤：
#   寬 84 公尺以下、長 200 公尺以上、長寬比 5 以上、輪廓平直，而且在港口設施 1.2 公里內。
# 有些港池在陸域輪廓內、另以水域標示（花蓮港），先扣除面積 3 公頃以上的水域；輪廓至少要有三成是海岸線。
# 兩端都接陸地、或有鄉道以上道路通過的是連島道路與海堤路，不是防波堤。
# 天然沙洲與礁岩的輪廓不平直，不會入選。長度一律為實際公尺。
import sys
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.prepared import prep

LAND, WATER, INFRA, OUT, *ROADS = sys.argv[1:]
HALF_W, MIN_L, MIN_RATIO, STRAIGHT_M, HARBOUR_M = 42.0, 200.0, 5.0, 55.0, 1200.0
KX, KY = 111320 * np.cos(np.radians(24.0)), 110700.0
to_m = lambda a: np.column_stack((a[:, 0] * KX, a[:, 1] * KY))
to_deg = lambda a: np.column_stack((a[:, 0] / KX, a[:, 1] / KY))


def parts(g):
    return [g] if g.geom_type == 'Polygon' else [q for x in getattr(g, 'geoms', []) for q in parts(x)]


t = pq.read_table(INFRA, columns=['class', 'geometry', 'sources'])
cls = t['class'].to_pylist()
known = [shapely.transform(shapely.from_wkb(b), to_m) for b in t['geometry'].to_pylist()]
works = [(c, g) for c, g in zip(cls, known) if c in ('breakwater', 'pier', 'quay') and g.geom_type != 'Point']
near = shapely.union_all([g.buffer(HARBOUR_M).simplify(100) for _, g in works])
known_bw = shapely.union_all([g.buffer(3) for c, g in works if c == 'breakwater'])
drawn = known_bw.buffer(22)
basins = []
w = pq.read_table(WATER, columns=['class', 'geometry'])
hit = prep(near)
for c, b in zip(w['class'].to_pylist(), w['geometry'].to_pylist()):
    if c not in ('water', 'dock', 'basin'):
        continue
    g = shapely.from_wkb(b)
    if g.geom_type in ('Polygon', 'MultiPolygon'):
        g = shapely.make_valid(shapely.transform(g, to_m))
        if g.area > 3e4 and hit.intersects(g):
            basins.append(g)
tree = STRtree(basins)
lines = []
for f in ROADS:
    r = pq.read_table(f, columns=['class', 'geometry'])
    lines += [shapely.transform(shapely.from_wkb(b), to_m) for c, b in zip(r['class'].to_pylist(), r['geometry'].to_pylist()) if c in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')]
lanes = STRtree(lines)
land = pq.read_table(LAND, columns=['geometry'])
found = []
for b in land['geometry'].to_pylist():
    g = shapely.from_wkb(b)
    if g.geom_type not in ('Polygon', 'MultiPolygon'):
        continue
    for p in parts(shapely.transform(g, to_m)):
        if not p.intersects(near):
            continue
        p = shapely.make_valid(p)
        coast = p.boundary
        if p.area > 1e8:
            p = shapely.intersection(p, near)
        wet = [basins[i] for i in tree.query(p, 'intersects')]
        for q in parts(p.difference(shapely.union_all(wet)) if wet else p):
            core = q.buffer(-HALF_W, quad_segs=4).buffer(HALF_W * 1.02, quad_segs=4)
            for s in parts(q.difference(core)):
                L = s.length / 2
                w = s.area / max(L, 1)
                if L < MIN_L or w < 6 or w > 45 or L / w < MIN_RATIO:
                    continue
                line = s.simplify(6)
                if s.length / max(len(line.exterior.coords) - 1, 1) < STRAIGHT_M:
                    continue
                if s.boundary.intersection(coast.buffer(2)).length < 0.3 * s.length:
                    continue
                if s.difference(drawn).area < 0.6 * s.area:
                    continue
                # 兩側都要是海：緊貼寬闊陸地的長度不能超過兩端
                if s.boundary.intersection(core.buffer(2)).length > max(3 * w, 0.15 * s.length):
                    continue
                ends = [e.centroid for e in parts(s.intersection(core.buffer(4)))]
                if any(e.distance(f) > 0.5 * L for e in ends for f in ends):
                    continue
                if sum(lines[i].intersection(s).length for i in lanes.query(s, 'intersects')) > 0.12 * L:
                    continue
                # 輪廓含堤腳的消波塊，往內縮成堤頂；接到已標示的防波堤為止，並去掉兩者之間的細條
                top = s.buffer(-min(8.0, w * 0.2), join_style='mitre').difference(known_bw)
                for r in parts(top.buffer(-2.5, join_style='mitre').buffer(2.6, join_style='mitre')):
                    if r.area > 400:
                        found.append(r)
u = parts(shapely.union_all(found)) if found else []
print('補出的防波堤', len(u), '合計公里', round(sum(p.length for p in u) / 2000, 1))
for p in sorted(u, key=lambda p: -p.length)[:40]:
    c = p.centroid
    print(f'  {c.y / KY:.4f},{c.x / KX:.4f} 長 {p.length / 2:.0f} 寬 {2 * p.area / p.length:.0f}')
src = [[{'dataset': 'OpenStreetMap'}]]
rows = [(c, shapely.to_wkb(shapely.transform(g, to_deg)), [{'dataset': s[0].get('dataset')}]) for (c, g), s in zip(zip(cls, known), t['sources'].to_pylist()) if c in ('breakwater', 'pier', 'quay')]
rows += [('breakwater', shapely.to_wkb(shapely.transform(p, to_deg)), src[0]) for p in u]
pq.write_table(pa.table({'class': [r[0] for r in rows], 'geometry': [r[1] for r in rows], 'sources': [r[2] for r in rows]}), OUT)
