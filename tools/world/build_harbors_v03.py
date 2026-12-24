#!/usr/bin/env python3
# 人工岸線（world/harbors_v03.bin）：防波堤、突堤與碼頭面的平面、向海側與靠船側標記、堤頭燈塔
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/infrastructure，
#       範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件；須在 build_coast_v02.py、build_rivers_v01.py 之後執行）：
#   python3 -I tools/world/build_harbors_v03.py <works.parquet> <quays.parquet> <public/world>
#   works.parquet：防波堤、突堤與岸壁（find_moles_v01.py 的輸出），欄位 class, geometry, sources
#   quays.parquet：碼頭線與碼頭面（find_quays_v01.py 的輸出），欄位相同
#
# 內容：
#   1. 線狀的堤與突堤依類別給寬度，面狀的沿用輪廓；太窄的補到最小寬度，同類相接的合併。
#   2. 只留海邊的（離海面 SEA_NEAR_M 以內）；機場、高雄港貨櫃碼頭與地標場地內的略過。
#   3. 每段外緣由朝外的扇形射線量到陸地或其他防波堤的距離，平均超過 FETCH_M 為向海側（擺消波塊與胸牆）。
#   4. 堤頭：防波堤伸入海中的端點放燈塔。臺灣屬 IALA 海上浮標制度 B 區，進港時右側為紅、左側為綠；
#      兩個堤頭成對時依此上色，單獨的堤頭一律用紅色（需驗證）；離岸堤不放。
#   5. 碼頭面（v02 新增）：由岸線推算的碼頭面與標示的岸壁合併；寬闊的突堤碼頭視為碼頭面，與相鄰的碼頭同高。
#      沿碼頭線、或外側是海面的邊標記為靠船側（畫護舷、車擋與路燈）。
#   堤頂高度、寬度與胸牆是推估值，不是實測。
import ast, json, math, os, struct, subprocess, sys, tempfile
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapely
from shapely.geometry import LineString, Point, Polygon, box

INFRA, QUAYS, OUT = sys.argv[1:4]
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
BREAKWATER, PIER, QUAY = 0, 1, 2
KIND = {'breakwater': BREAKWATER, 'pier': PIER, 'quay': QUAY, 'apron': QUAY}
MIN_W = {BREAKWATER: 4.0, PIER: 2.4, QUAY: 3.0}
CROWN = {BREAKWATER: 3.0, PIER: 1.9, QUAY: 2.2}      # 頂面海拔；長而面海的防波堤另加高
BIG_CROWN, BIG_M = 4.2, 260.0
SEA_NEAR_M, SEG_M, FETCH_M, RAY_M, STEP_M = 90.0, 40.0, 560.0, 1500.0, 50.0
HEAD_CLEAR_M, HEAD_GAP_M, PAIR_M, LONE_M = 60.0, 90.0, 480.0, 250.0
GAP_M, RUN_M = 130.0, 30.0
BERTH_M = 60.0                 # 高雄港貨櫃碼頭岸線外的船席淨空
TERMINAL_M = 300.0             # 高雄港貨櫃碼頭周圍不鋪碼頭面（場地由遊戲另外鋪設，地形也維持原樣）
WHARF_W = 9.0                  # 平均寬度超過此值的突堤視為碼頭面（公尺）
RED, GREEN = 0, 1
UNIT = 0.2                     # 座標單位（公尺），int16 相對於各自原點


def sample(xy):
    """以遊戲本身的地形函式取樣：高度、是否為不鋪設的場地"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        o = np.fromfile(b).reshape(-1, 3)
        return o[:, 0], o[:, 2] > 0.5


def polys_of(g):
    if g.geom_type == 'Polygon':
        return [] if g.is_empty else [g]
    return [q for x in getattr(g, 'geoms', []) for q in polys_of(x)]


# ---- 投影：本島與離島區域 ----
t = pa.concat_tables([pq.read_table(f, columns=['class', 'geometry', 'sources']) for f in (INFRA, QUAYS)], promote_options='permissive')
cls = t['class'].to_pylist()
raw = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
osm = [s[0].get('dataset') == 'OpenStreetMap' for s in t['sources'].to_pylist()]
MX, MZ = 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0
FRAMES = [(None, lambda g: shapely.transform(g, lambda c: np.column_stack(((c[:, 0] - 121.2328) * MX, 1380 + (25.0777 - c[:, 1]) * MZ))), box(119.95, 21.8, 122.1, 25.4))]
for r in L['regions']:
    if r['id'] not in ('kinmen', 'penghu'):
        continue
    p, q = r['projection'], r['grid']
    mx, mz = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale']
    f = lambda g, p=p, mx=mx, mz=mz: shapely.transform(g, lambda c: np.column_stack((p['anchor_game_x'] + (c[:, 0] - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - c[:, 1]) * mz)))
    FRAMES.append((box(q['origin_x'], q['origin_z'], q['origin_x'] + (q['cols'] - 1) * q['spacing_m'], q['origin_z'] + (q['rows'] - 1) * q['spacing_m']), f, box(118.0, 23.1, 119.8, 24.6)))

# 船席淨空：貨櫃碼頭線取自 build_coast_v02.py
src = open(os.path.join(REPO, 'tools/world/build_coast_v02.py'), encoding='utf-8').read()
lines = next(ast.literal_eval(n.value) for n in ast.parse(src).body if isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') == 'KEEP_LINES')
berths = shapely.union_all([LineString(l).buffer(BERTH_M, cap_style='flat') for l in lines])
terminals = shapely.union_all([LineString(l).buffer(TERMINAL_M) for l in lines])

shapes = {BREAKWATER: [], PIER: [], QUAY: []}
fronts = []
for c, g, ok in zip(cls, raw, osm):
    # 碼頭線只用來判斷靠船側，不產生結構
    front = c == 'front'
    k = QUAY if front else KIND.get(c)
    if k is None or not ok or g.geom_type == 'Point':
        continue
    for area, proj, lonlat in FRAMES:
        if not lonlat.contains(g.centroid):
            continue
        q = proj(g)
        if area is not None and not area.contains(q):
            continue
        if front:
            fronts.append(q)
            break
        if q.geom_type == 'LineString':
            w = (7.0 if q.length > BIG_M else 5.0) if k == BREAKWATER else 3.0 if k == PIER else 4.0
            q = q.simplify(0.6).buffer(w / 2, cap_style='flat', join_style='mitre', mitre_limit=2)
        else:
            q = shapely.make_valid(q)
            w = 2 * q.area / max(q.length, 1)
            if w < MIN_W[k]:
                q = q.buffer((MIN_W[k] - w) / 2, join_style='mitre', mitre_limit=2)
        if k == PIER and 2 * q.area / max(q.length, 1) > WHARF_W:
            k = QUAY
        q = q.difference(terminals if c == 'apron' else berths)
        shapes[k] += [x for x in polys_of(q) if x.area > 12]
        break
print({k: len(v) for k, v in shapes.items()})
solids = []
walls = shapely.union_all(shapes[BREAKWATER])
for k in (BREAKWATER, PIER, QUAY):
    u = shapely.union_all(shapes[k])
    if k != BREAKWATER:
        u = u.difference(walls)
    for p in polys_of(u.simplify(0.4)):
        # 小孔洞填滿
        p = Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area > (40 if k == QUAY else 6)])
        if p.is_valid and p.area > 12:
            solids.append((k, p))

# ---- 只留海邊的 ----
probe, off = [], [0]
for _, p in solids:
    c = np.asarray(shapely.segmentize(p.exterior, 25).coords)[:, :2]
    a = np.linspace(0, 2 * math.pi, 9)[:-1]
    ring = np.column_stack((np.cos(a), np.sin(a))) * SEA_NEAR_M
    mid = c[:: max(1, len(c) // 6)][:6]
    pts = np.vstack([c, (mid[:, None] + ring[None]).reshape(-1, 2)])
    probe.append(pts)
    off.append(off[-1] + len(pts))
h, bad = sample(np.vstack(probe))
keep = []
for i, (k, p) in enumerate(solids):
    a, b = off[i], off[i + 1]
    if (h[a:b] < -0.3).mean() > 0.06 and bad[a:b].mean() < 0.25 and h[a:b].min() < -0.5 and np.median(h[a:b]) < 8:
        keep.append((k, p))
print('海邊', len(keep), '／', len(solids))
# 陸域輪廓的零星碎片：四周都是海、不與其他結構相接的小塊碼頭面不畫
alone = shapely.STRtree([p for _, p in keep])
islet = [k == QUAY and p.area < 900 and len(alone.query(p, 'dwithin', distance=4)) == 1 for k, p in keep]
if any(islet):
    q = [np.asarray(shapely.segmentize(p.buffer(12).exterior, 12).coords) for (_, p), f in zip(keep, islet) if f]
    hi, _ = sample(np.vstack(q))
    dry = np.split(hi > 0, np.cumsum([len(c) for c in q])[:-1])
    drop = iter([not d.any() for d in dry])
    keep = [s for s, f in zip(keep, islet) if not (f and next(drop))]
print('去掉孤立碎片後', len(keep))
solids = keep

# ---- 向海側 ----
rings, mids, normals = [], [], []
for k, p in solids:
    rs = []
    for r in [p.exterior, *p.interiors]:
        r = shapely.segmentize(r, SEG_M) if k == BREAKWATER else r
        c = np.asarray(r.coords)[:-1, :2]
        s = np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1])
        # 外環逆時針、內環順時針（x 向右、z 向上看）：朝外法線一律為 (dz, −dx)
        if (s > 0) != (r is not None and len(rs) == 0):
            c = c[::-1]
        rs.append(c)
        if k == BREAKWATER:
            d = np.roll(c, -1, 0) - c
            l = np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-6)
            mids.append((c + np.roll(c, -1, 0)) / 2)
            normals.append(np.column_stack((d[:, 1] / l, -d[:, 0] / l)))
    rings.append(rs)
M, N = np.vstack(mids), np.vstack(normals)
ANG = np.radians([-56, -28, 0, 28, 56])
tree = shapely.STRtree([p for k, p in solids if k == BREAKWATER])
bw = [p for k, p in solids if k == BREAKWATER]
S = np.arange(STEP_M, RAY_M + 1, STEP_M)
dirs = np.stack([np.column_stack((N[:, 0] * math.cos(a) - N[:, 1] * math.sin(a), N[:, 0] * math.sin(a) + N[:, 1] * math.cos(a))) for a in ANG], 1)
pts = (M + N * 4)[:, None, None, :] + dirs[:, :, None, :] * S[None, None, :, None]
hh, _ = sample(pts.reshape(-1, 2))
hh = hh.reshape(len(M), len(ANG), len(S))
land = hh > 0.1
first = np.where(land.any(2), S[land.argmax(2)], RAY_M)
start = (M + N * 4)[:, None, :] + dirs * 1.0
rays = shapely.linestrings(np.stack([start, (M + N * 4)[:, None, :] + dirs * RAY_M], 2).reshape(-1, 2, 2))
ri, pi = tree.query(rays, predicate='intersects')
near = np.full(len(rays), RAY_M)
o = shapely.points(start.reshape(-1, 2))
hit = shapely.distance(o[ri], shapely.intersection(rays[ri], np.asarray(bw, dtype=object)[pi]))
np.minimum.at(near, ri, hit)
fetch = np.minimum(first, near.reshape(first.shape)).mean(1)
wet = hh[:, :, 0].min(1) < -0.2
exposed = (fetch > FETCH_M) & wet
# 堤的兩側都開闊時，只有明顯較開闊的一側是向海側（另一側是港池）
seg_tree = shapely.STRtree(shapely.points(M))
for i in np.flatnonzero(exposed):
    j = seg_tree.query(Point(M[i]).buffer(45))
    rel = M[j] - M[i]
    j = j[(N[j] @ N[i] < -0.7) & (rel @ N[i] < 0) & (np.abs(rel @ np.array([-N[i][1], N[i][0]])) < 25)]
    if len(j) and fetch[j].max() > fetch[i] * 1.15:
        exposed[i] = False
# 沿外緣平滑：補滿 GAP_M 以內的中斷，去掉不到 RUN_M 的零星段（兩端轉角量到的開闊度會跳動）
def runs(flag):
    """環狀旗標的連續區段：（起點, 長度）"""
    n = len(flag)
    if flag.all() or not flag.any():
        return [(0, n)] if n else []
    st = [i for i in range(n) if flag[i] and not flag[i - 1]]
    return [(i, next(k for k in range(1, n + 1) if not flag[(i + k) % n])) for i in st]


e0 = 0
for (k, _), rs in zip(solids, rings):
    for c in rs if k == BREAKWATER else []:
        n = len(c)
        seg = np.hypot(*(np.roll(c, -1, 0) - c).T)
        f = exposed[e0:e0 + n]
        for want, limit in ((False, GAP_M), (True, RUN_M)):
            for i, m in runs(f == want):
                j = (i + np.arange(m)) % n
                # 補上的一段也要臨海；整圈相同時不動
                if m < n and seg[j].sum() < limit and (want or wet[e0 + j].all()):
                    f[j] = not want
        e0 += n
print('防波堤外緣', len(M), '段，向海側', int(exposed.sum()))

# ---- 靠船側 ----
# 沿碼頭線的邊，或外側 4 公尺是海面、而且不在其他結構內的邊
qm, qn = [], []
for (k, _), rs in zip(solids, rings):
    for c in rs if k == QUAY else []:
        d = np.roll(c, -1, 0) - c
        l = np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-6)
        qm.append((c + np.roll(c, -1, 0)) / 2)
        qn.append(np.column_stack((d[:, 1] / l, -d[:, 0] / l)))
qm, qn = np.vstack(qm), np.vstack(qn)
near_front = np.zeros(len(qm), bool)
i, _ = shapely.STRtree(fronts).query(shapely.points(qm), predicate='dwithin', distance=2.0)
near_front[i] = True
hq, _ = sample(qm + qn * 4)
blocked = np.zeros(len(qm), bool)
i, _ = shapely.STRtree([p for _, p in solids]).query(shapely.points(qm + qn * 2.5), predicate='intersects')
blocked[i] = True
berth = (near_front | (hq < -0.2)) & ~blocked
print('碼頭面外緣', len(qm), '段，靠船側', int(berth.sum()))

# ---- 堤頭 ----
# 是否與陸地相連：任一段外緣 STEP_M 以內就是陸地
cut = np.cumsum([0] + [sum(len(c) for c in rs) for (k, _), rs in zip(solids, rings) if k == BREAKWATER])
anchored = [first[a:b].min() <= STEP_M for a, b in zip(cut[:-1], cut[1:])]
heads = []
for i, p in enumerate(bw):
    # 端點＝外緣上轉角大、四周是海、離陸地夠遠的一端
    c = np.asarray(p.exterior.coords)[:-1, :2]
    if p.length < 120:
        continue
    axis = shapely.minimum_rotated_rectangle(p)
    far = [c[np.argmax(((c - np.array(p.centroid.coords[0])) @ np.array([math.cos(a), math.sin(a)])))] for a in np.linspace(0, 2 * math.pi, 25)[:-1]]
    for q in {tuple(np.round(v, 1)) for v in far}:
        body = p.intersection(Point(q).buffer(14))
        if body.is_empty or body.area > 14 * 14:
            continue
        # 周圍 28 m 的圓只能被堤穿過一次，否則是堤身中段或兩道堤相接處
        arcs = shapely.line_merge(walls.intersection(Point(q).buffer(28).exterior))
        if len(getattr(arcs, 'geoms', [arcs])) > 1:
            continue
        heads.append((q, i, body.representative_point().coords[0] if body.geom_type != 'Polygon' else body.centroid.coords[0]))
if heads:
    a = np.linspace(0, 2 * math.pi, 17)[:-1]
    ring = np.column_stack((np.cos(a), np.sin(a)))
    P = np.array([q for _, _, q in heads])
    hr, _ = sample(np.concatenate([(P[:, None] + ring[None] * r).reshape(-1, 2) for r in (HEAD_CLEAR_M, 140.0)]))
    hr = hr.reshape(2, len(P), 16)
    score = (hr < -0.4).mean((0, 2))
    picked = []
    for j in np.argsort(-score):
        if score[j] < 0.70:
            break
        if all(np.hypot(*(P[j] - P[m])) > HEAD_GAP_M for m in picked):
            picked.append(j)
    owner = [heads[j][1] for j in picked]
    P = P[picked]
    # 單獨的堤頭由最靠外海的先放：取附近外緣的平均開闊距離
    rank = np.array([fetch[np.hypot(*(M - q).T) < 60].mean() if (np.hypot(*(M - q).T) < 60).any() else 0 for q in P])
    # 成對的堤頭：由兩者中點往兩側量開闊程度，較開闊的一側為外海
    color = np.full(len(P), RED)
    paired = 0
    order = sorted((np.hypot(*(P[i] - P[j])), i, j) for i in range(len(P)) for j in range(i + 1, len(P)) if np.hypot(*(P[i] - P[j])) < PAIR_M)
    used = set()
    for d, i, j in order:
        # 分屬兩道堤、中間沒有其他堤擋住，才是同一個港口的左右堤頭
        if i in used or j in used or owner[i] == owner[j] or shapely.LineString([P[i] + (P[j] - P[i]) * 0.15, P[j] + (P[i] - P[j]) * 0.15]).intersects(walls):
            continue
        m, v = (P[i] + P[j]) / 2, (P[j] - P[i]) / d
        n = np.array([-v[1], v[0]])
        side = []
        for s in (1, -1):
            q = m + n * s * S[:, None]
            hq, _ = sample(q)
            side.append(S[np.argmax(hq > 0.1)] if (hq > 0.1).any() else RAY_M * 2)
        if side[0] == side[1]:
            continue
        inward = -n if side[0] > side[1] else n
        right = np.array([-inward[1], inward[0]])      # x 向東、z 向南：面向 inward 時右手邊
        color[i], color[j] = (RED, GREEN) if np.dot(P[i] - m, right) > 0 else (GREEN, RED)
        used |= {i, j}
        paired += 1
    # 不成對的堤頭：離岸堤沒有燈塔；與陸地相連的堤每道最多一座，且離其他燈塔 LONE_M 以上
    lit = sorted(used)
    for i in np.argsort(-rank):
        if i in used or not anchored[owner[i]] or any(owner[i] == owner[m] or np.hypot(*(P[i] - P[m])) < LONE_M for m in lit):
            continue
        lit.append(int(i))
    P, color = P[lit], color[lit]
    print('堤頭', len(P), '成對', paired)
else:
    P, color = np.zeros((0, 2)), np.zeros(0)

# ---- 輸出 ----
out, e, eq, nv_total, ni_total = bytearray(), 0, 0, 0, 0
for (k, p), rs in zip(solids, rings):
    flags = []
    for c in rs:
        if k == BREAKWATER:
            flags.append(exposed[e:e + len(c)])
            e += len(c)
        elif k == QUAY:
            flags.append(berth[eq:eq + len(c)] * 2)
            eq += len(c)
        else:
            flags.append(np.zeros(len(c), bool))
    v = np.vstack(rs)
    if len(v) > 65000:
        raise SystemExit('頂點過多')
    org = np.round((v.min(0) + v.max(0)) / 2)
    q = np.round((v - org) / UNIT)
    assert np.abs(q).max() < 32767
    index = {}
    for i, c in enumerate(map(tuple, np.round(v, 3))):
        index.setdefault(c, i)
    poly = Polygon(rs[0], rs[1:])
    tri = []
    for f in shapely.constrained_delaunay_triangles(poly if poly.is_valid else poly.buffer(0)).geoms:
        ids = [index.get(tuple(np.round(c, 3))) for c in list(f.exterior.coords)[:3]]
        if None not in ids and len(set(ids)) == 3:
            tri += ids
    fl = np.concatenate(flags)
    big = k == BREAKWATER and p.length / 2 > BIG_M and fl.any()
    crown = BIG_CROWN if big else CROWN[k]
    ends = np.cumsum([len(c) for c in rs])
    out += struct.pack('<BBHHHI2f', k, 1 if big else 0, len(v), len(rs), round(crown * 100), len(tri), *org)
    out += q.astype('<i2').tobytes() + ends.astype('<u2').tobytes() + np.asarray(tri, '<u2').tobytes() + fl.astype(np.uint8).tobytes()
    out += b'\0' * (-len(out) % 4)
    nv_total += len(v)
    ni_total += len(tri)
head = bytearray()
for (x, z), c in zip(P, color):
    head += struct.pack('<2fI', x, z, int(c))
data = struct.pack('<4sII', b'HB01', len(solids), len(P)) + bytes(out) + bytes(head)
open(os.path.join(OUT, 'harbors_v03.bin'), 'wb').write(data)
km = lambda k: round(sum(p.length / 2 for q, p in solids if q == k) / 1000, 1)
print(f'防波堤 {km(BREAKWATER)} km、突堤 {km(PIER)} km、碼頭面 {sum(k == QUAY for k, _ in solids)} 片、靠船側 {np.hypot(*(np.vstack([np.roll(c, -1, 0) - c for (k, _), rs in zip(solids, rings) if k == QUAY for c in rs])[berth]).T).sum() / 1000:.1f} km；頂點 {nv_total}、三角形 {ni_total // 3}；{len(data) / 1024:.0f} KiB')
