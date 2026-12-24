#!/usr/bin/env python3
# 港區設施（world/port_yard_v03.bin）：倉庫、廠房、辦公樓、油槽、筒倉、貨櫃堆、散裝貨堆與高桿燈
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）buildings/building，範圍內為下列兩個來源：
#       OpenStreetMap（ODbL-1.0，© OpenStreetMap contributors）與
#       Shi 等人（2023）「A first high-quality vector data of buildings in East Asian countries based on a comprehensive
#       large-scale mapping framework」，Zenodo，doi:10.5281/zenodo.8174931（CC BY 4.0）。
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件；須在 build_coast_v02.py、build_rivers_v01.py、build_harbors_v03.py、build_power_plants_v01.py 之後執行）：
#   python3 -I tools/world/build_port_yard_v03.py <buildings.parquet> <quays.parquet> <public/world> <roads.parquet>…
#   buildings.parquet：欄位 class, geometry, height, num_floors, sources；quays.parquet：find_quays_v01.py 的輸出
#
# 內容：
#   1. 建物：形心落在港區（地表分類 8）的輪廓，扣除道路。接近矩形的以外接矩形表示，其餘保留多邊形（平屋頂）。
#      平面依遊戲比例（本島 0.5、離島 1:1）；高度取來源標示，沒有標示的依面積與類別推估。
#   2. 圓形輪廓與標示為油槽、筒倉者以圓柱表示；相鄰的油槽外圍有防溢堤。
#   3. 主要商港與工業港的空地依碼頭線方向排列貨櫃堆與散裝貨堆，每隔一段放高桿燈。
#      位置、種類與比例為推估的示意配置，不代表實際堆場。
#   高雄港貨櫃碼頭、機場與地標場地內不放；發電廠範圍內的建物改由 power_plants_v01.bin 表示（v03 起）。
import ast, json, math, os, struct, subprocess, sys, tempfile
import numpy as np
import pyarrow.parquet as pq
import shapely
import shapely.affinity
from shapely import STRtree
from shapely.geometry import Polygon

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rail_lines import railways  # noqa: E402

BLD, QUAYS, OUT, *ROADS = sys.argv[1:]
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
L = json.load(open(os.path.join(OUT, 'world_layout_v17.json'), encoding='utf-8'))
PORT = 8
SHED, BLOCK, TANK, SILO, BOXES, PILE, MAST, BUND = range(8)
NAMES = ['倉庫廠房', '樓房', '油槽', '筒倉', '貨櫃堆', '散裝貨堆', '高桿燈', '防溢堤']
MIN_AREA = 14.0                 # 遊戲面積下限（平方公尺）
FILL = 0.84                     # 輪廓占外接矩形的比例超過此值時以矩形表示
QUAY_CLEAR_M = 13.0             # 離碼頭線的淨空（路燈在 7 公尺處）
ROAD_GAP_M = 1.0
PLOTS = ((42.0, 24.0), (29.0, 17.0))      # 堆場的長、寬：先放大的，剩下的空地再放小的
PLOT_GAP = 9.0
# 主要商港與工業港：中心、半徑（實際公里）、貨櫃堆與散裝貨堆的比例。
# 依一般理解：基隆、臺北、臺中、高雄有貨櫃作業，其餘以散裝與工業原料為主（比例為遊戲設定，需驗證）
PORTS = [('基隆', 121.752, 25.142, 4.5, .60, .02), ('臺北', 121.385, 25.155, 5, .42, .22), ('臺中', 120.52, 24.262, 7, .30, .28),
         ('麥寮', 120.18, 23.79, 7, .0, .32), ('安平', 120.165, 22.975, 4, .15, .22), ('高雄', 120.30, 22.575, 10, .45, .16),
         ('花蓮', 121.625, 23.98, 4, .04, .42), ('蘇澳', 121.86, 24.595, 4, .12, .30), ('和平', 121.757, 24.305, 3, .0, .45)]

rng_of = lambda x, z, k=0: (math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453) % 1.0


def sample(xy):
    """以遊戲本身的地形函式取樣：高度、是否為不放建物的場地、畫面上是否為港區"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        o = np.fromfile(b).reshape(-1, 4)
        return o[:, 0], o[:, 2] > 0.5, o[:, 3] == PORT


# ---- 投影與地表分類 ----
MX, MZ = 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0
FRAMES = [('main', 0.5, lambda c: np.column_stack(((c[:, 0] - 121.2328) * MX, 1380 + (25.0777 - c[:, 1]) * MZ)), (119.95, 21.8, 122.1, 25.4))]
T = L['terrain']['tiles']
grids = {}
for r in L['regions']:
    if r['id'] not in ('kinmen', 'penghu'):
        continue
    p, q = r['projection'], r['grid']
    mx, mz = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale']
    f = lambda c, p=p, mx=mx, mz=mz: np.column_stack((p['anchor_game_x'] + (c[:, 0] - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - c[:, 1]) * mz))
    FRAMES.append((r['id'], p['horizontal_scale'], f, (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))
    grids[r['id']] = (q, np.fromfile(os.path.join(OUT, r['landcover_file']), np.uint8).reshape(q['rows'], q['cols']))
tiles = {}


def cover(frame, xy):
    out = np.zeros(len(xy), np.uint8)
    if frame != 'main':
        q, g = grids[frame]
        j = np.round((xy[:, 0] - q['origin_x']) / q['spacing_m']).astype(int)
        i = np.round((xy[:, 1] - q['origin_z']) / q['spacing_m']).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < q['rows']) & (j < q['cols'])
        out[ok] = g[i[ok], j[ok]]
        return out
    n, size = T['samples'], T['tile_size_m']
    ix = np.floor((xy[:, 0] - T['origin_x']) / size).astype(int)
    iz = np.floor((xy[:, 1] - T['origin_z']) / size).astype(int)
    for k in set(zip(ix.tolist(), iz.tolist())):
        if k not in tiles:
            f = os.path.join(OUT, T['path'], f't_{k[0]}_{k[1]}.bin')
            tiles[k] = np.fromfile(f, np.uint8)[n * n * 2:].reshape(n, n) & 0x7f if os.path.exists(f) else None
        if tiles[k] is None:
            continue
        s = (ix == k[0]) & (iz == k[1])
        j = np.round((xy[s, 0] - T['origin_x'] - k[0] * size) / T['spacing_m']).astype(int)
        i = np.round((xy[s, 1] - T['origin_z'] - k[1] * size) / T['spacing_m']).astype(int)
        out[s] = tiles[k][i, j]
    return out


def in_box(b, lonlat):
    return (lonlat[:, 0] > b[0]) & (lonlat[:, 0] < b[2]) & (lonlat[:, 1] > b[1]) & (lonlat[:, 1] < b[3])


tree = ast.parse(open(os.path.join(REPO, 'tools/world/find_quays_v01.py'), encoding='utf-8').read())
ROAD_W = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') == 'ROAD_W')

t = pq.read_table(BLD, columns=['class', 'geometry', 'height', 'num_floors']).to_pydict()
raw = shapely.from_wkb(t['geometry'])
lonlat = shapely.get_coordinates(shapely.centroid(raw))
qt = pq.read_table(QUAYS, columns=['class', 'geometry']).to_pydict()
fronts_raw = [shapely.from_wkb(b) for c, b in zip(qt['class'], qt['geometry']) if c == 'front']
roads_raw = []
for f in ROADS:
    r = pq.read_table(f, columns=['class', 'geometry']).to_pydict()
    roads_raw.append(([c for c in r['class']], shapely.from_wkb(r['geometry'])))



def plants():
    '''發電廠的廠區範圍'''
    b = open(os.path.join(OUT, 'power_plants_v01.bin'), 'rb').read()
    o = 16
    for _ in range(struct.unpack_from('<I', b, 4)[0]):
        x, z, _, _, n, _ = struct.unpack_from('<ffffHH', b, o)
        yield Polygon(np.frombuffer(b, '<i2', n * 2, o + 20).reshape(-1, 2) / 10 + [x, z]).buffer(0)
        o += 20 + n * 4 + n + (-n % 4)


plant = list(plants())
plant_tree = STRtree(plant)
rects, polys = [], []           # rects：(x, z, 種類, 寬, 深, 高, 角度)；polys：(環, 高)
stats = {}
for fid, scale, proj, bounds in FRAMES:
    sel = np.nonzero(in_box(bounds, lonlat))[0]
    g = shapely.transform(raw[sel], proj)
    cen = shapely.get_coordinates(shapely.centroid(g))
    ok = cover(fid, cen) == PORT
    sel, g = sel[ok], shapely.make_valid(g[ok])
    # 外框四角也要在港區：伸到市街的留給市郊房屋配置，才不會重疊
    b = shapely.bounds(g)
    inside = np.mean([cover(fid, b[:, [i, j]]) == PORT for i, j in ((0, 1), (2, 1), (2, 3), (0, 3))], 0) > 0.99
    sel, g = sel[inside], g[inside]
    # 道路：只取港區建物與碼頭附近的
    fronts = [shapely.transform(f, proj) for f in fronts_raw if in_box(bounds, np.array([f.centroid.coords[0]]))[0]]
    zone = shapely.union_all([f.buffer(500).simplify(20) for f in fronts])
    shapely.prepare(zone)
    lanes = []
    for cls, rg in roads_raw:
        keep = np.array([c in ROAD_W for c in cls])
        b = shapely.bounds(rg)
        keep &= (b[:, 2] > bounds[0]) & (b[:, 0] < bounds[2]) & (b[:, 3] > bounds[1]) & (b[:, 1] < bounds[3])
        for i in np.nonzero(keep)[0]:
            q = shapely.transform(rg[i], proj)
            if zone.intersects(q):
                lanes.append(q.buffer(ROAD_W[cls[i]] / 2 + ROAD_GAP_M, cap_style='flat'))
    if scale < 1:
        # 本島鐵路取整理後的軌道；離島沒有鐵路
        lanes += [q.buffer(w / 2 + ROAD_GAP_M, cap_style='flat') for w, q in railways(OUT) if zone.intersects(q)]
    lane_tree = STRtree(lanes)
    front_tree = STRtree(fronts)
    clear = lambda p: p.difference(shapely.union_all([lanes[i] for i in lane_tree.query(p, predicate='intersects')] or [Polygon()]))

    placed = []
    round_ = []
    for i, p in zip(sel, g):
        cls = t['class'][i] or ''
        p = max((q for q in getattr(p, 'geoms', [p]) if q.geom_type == 'Polygon'), key=lambda q: q.area, default=None)
        if p is None or p.area < MIN_AREA or fronts[front_tree.nearest(p)].distance(p) < QUAY_CLEAR_M * 0.4:
            continue
        if len(plant_tree.query(p, predicate='intersects')):
            continue
        real = p.area / scale ** 2
        circ = 4 * math.pi * p.area / p.length ** 2
        x, z = p.centroid.coords[0]
        h = t['height'][i] or (t['num_floors'][i] or 0) * 3.3
        if circ > 0.95 and real > 60 or cls in ('storage_tank', 'silo'):
            r = math.sqrt(p.area / math.pi)
            if len(lane_tree.query(p, predicate='intersects')):
                continue
            tall = cls == 'silo' or (r / scale < 5 and cls != 'storage_tank')
            h = h or (18 if tall else min(17, 7 + r / scale * 0.42))
            round_.append((x, z, SILO if tall else TANK, 2 * r, 2 * r, h * (0.62 + 0.38 * scale), 0.0))
            placed.append(p)
            continue
        q = clear(p)
        q = max(getattr(q, 'geoms', [q]), key=lambda v: v.area)
        if q.area < max(MIN_AREA, p.area * 0.5):
            continue
        home = cls in ('residential', 'house', 'apartments', 'terrace', 'dormitory', 'office', 'commercial', 'retail', 'public', 'government', 'school', 'hotel')
        shed = cls in ('industrial', 'warehouse', 'manufacture', 'hangar', 'factory') or not home and real > 260
        if not h:
            h = 5.2 + min(7.0, math.sqrt(real) / 7) if shed else 3.4 * (1 + int(rng_of(x, z) * (4 if real > 120 else 2.4)))
        env = shapely.oriented_envelope(q)
        c = np.asarray(env.exterior.coords)[:4]
        e0, e1 = c[1] - c[0], c[2] - c[1]
        w, d = np.hypot(*e0), np.hypot(*e1)
        # 平面縮小一半時，高度只縮約兩成，與場景中 1:1 的房屋相稱
        h *= 0.62 + 0.38 * scale
        k = math.sqrt(q.area / env.area)
        m = env.centroid.coords[0]
        # 被道路切掉一角的，外接矩形會壓到路面：改用多邊形
        fits = not len(lane_tree.query(shapely.affinity.scale(env, k * 0.98, k * 0.98, origin='centroid'), predicate='intersects'))
        if q.area / env.area > FILL and fits:
            if w < d:
                w, d, e0 = d, w, e1
            rects.append((m[0], m[1], SHED if shed else BLOCK, w * k, d * k, h, math.atan2(e0[1], e0[0])))
        else:
            q = q.simplify(0.8)
            q = Polygon(q.exterior)
            if not q.is_valid or len(q.exterior.coords) > 60:
                continue
            polys.append((np.asarray(shapely.orient_polygons(q).exterior.coords)[:-1], h))
        placed.append(q)
    rects += round_

    # 防溢堤：彼此 6 公尺以內的油槽為一組
    group = [shapely.Point(x, z).buffer(w / 2 + 3.5) for x, z, k, w, *_ in round_ if k == TANK]
    for u in getattr(shapely.union_all(group), 'geoms', [shapely.union_all(group)]) if group else []:
        n = len(STRtree(group).query(u, predicate='intersects'))
        env = shapely.oriented_envelope(u)
        if n < 2 or env.area > 16000 or u.area / env.area < 0.55:
            continue
        c = np.asarray(env.exterior.coords)[:4]
        e0, e1 = c[1] - c[0], c[2] - c[1]
        m = env.centroid.coords[0]
        if len(lane_tree.query(env, predicate='intersects')):
            continue
        rects.append((m[0], m[1], BUND, np.hypot(*e0), np.hypot(*e1), 1.1, math.atan2(e0[1], e0[0])))

    # ---- 空地：依碼頭線方向排列的堆場 ----
    if fid != 'main':
        continue
    taken = STRtree(placed + plant)
    ports = [(proj(np.array([[lo, la]]))[0], r * 1000 * scale, a, b) for _, lo, la, r, a, b in PORTS]
    done, plots = [], []
    for PLOT_L, PLOT_D in PLOTS:
        cand = []
        for f in fronts:
            c = np.asarray(f.coords)
            for a, b in zip(c[:-1], c[1:]):
                n_len = np.hypot(*(b - a))
                if n_len < PLOT_L + 4:
                    continue
                u = (b - a) / n_len
                count = int((n_len + PLOT_GAP) // (PLOT_L + PLOT_GAP))
                start = (n_len - count * (PLOT_L + PLOT_GAP) + PLOT_GAP) / 2 + PLOT_L / 2
                for side in (1, -1):
                    v = np.array([-u[1], u[0]]) * side
                    for row in range(int(480 / (PLOT_D + PLOT_GAP))):
                        t0 = 30 + PLOT_D / 2 + row * (PLOT_D + PLOT_GAP)
                        for k in range(count):
                            cand.append((a + u * (start + k * (PLOT_L + PLOT_GAP)) + v * t0, u, v, row, k))
        C = np.array([c[0] for c in cand])
        U = np.array([c[1] for c in cand])
        V = np.array([c[2] for c in cand])
        corner = [C + U * a * PLOT_L / 2 + V * b * PLOT_D / 2 for a in (-1, 0, 1) for b in (-1, 0, 1)]
        port_ok = np.all([cover(fid, q) == PORT for q in corner], 0)
        use = []
        for p, (x, z) in enumerate(C):
            best = next(((a, b) for m, r, a, b in ports if np.hypot(*(C[p] - m)) < r), None)
            use.append(best)
        keep = [i for i in np.nonzero(port_ok)[0] if use[i]]
        hc, bad, _ = sample(np.vstack([q[keep] for q in corner]))
        hc = hc.reshape(9, -1)
        bad = bad.reshape(9, -1).any(0)
        for m, i in enumerate(keep):
            if bad[m] or np.ptp(hc[:, m]) > 1.2 or hc[:, m].min() < 1.2:
                continue
            x, z = C[i]
            box = Polygon([C[i] + U[i] * a * PLOT_L / 2 + V[i] * b * PLOT_D / 2 for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
            if len(taken.query(box.buffer(3), predicate='intersects')) or len(lane_tree.query(box, predicate='intersects')):
                continue
            if any(box.distance(q) < PLOT_GAP - 2 for q in done if abs(q.centroid.x - x) < 70 and abs(q.centroid.y - z) < 70):
                continue
            # 種類以約 220 公尺見方為一區，同一區堆同一類貨物
            zone_r = rng_of(round(x / 220), round(z / 220), 3)
            a, b = use[i]
            ang = math.atan2(U[i][1], U[i][0])
            if zone_r < a and rng_of(x, z, 5) < 0.86:
                plots.append((x, z, BOXES, PLOT_L, PLOT_D, 0.0, ang))
            elif zone_r > 1 - b and rng_of(x, z, 5) < 0.72:
                plots.append((x, z, PILE, PLOT_L * 0.9, PLOT_D * 0.9, PLOT_D * 0.45 * (0.45 + 0.23 * rng_of(x, z, 6)), ang))
            else:
                continue
            done.append(box)
            if cand[i][4] % 3 == 1 and cand[i][3] % 2 == 0:
                e = C[i] - V[i] * (PLOT_D / 2 + PLOT_GAP / 2)
                if not len(taken.query(shapely.Point(e).buffer(2), predicate='intersects')) and not len(lane_tree.query(shapely.Point(e).buffer(1), predicate='intersects')):
                    plots.append((e[0], e[1], MAST, 1.0, 1.0, 24.0, ang))
    rects += plots
    stats['堆場'] = len(done)

# ---- 地面高度：四角與中心的最低值；場地內、水面上或坡度太大的不放 ----
R = np.array([r[:2] + (r[3], r[4], r[6]) for r in rects])
ca, sa = np.cos(R[:, 4]), np.sin(R[:, 4])
pts = [np.column_stack((R[:, 0] + ca * R[:, 2] * a / 2 - sa * R[:, 3] * b / 2, R[:, 1] + sa * R[:, 2] * a / 2 + ca * R[:, 3] * b / 2)) for a, b in ((0, 0), (-1, -1), (1, -1), (1, 1), (-1, 1))]
h, bad, port = sample(np.vstack(pts))
h, bad = h.reshape(5, -1), bad.reshape(5, -1).any(0) | ~port.reshape(5, -1)[0]
out_r = [(r, h[:, i].min(), np.ptp(h[:, i])) for i, r in enumerate(rects) if not bad[i] and h[:, i].min() > 0.9 and np.ptp(h[:, i]) < max(2.5, r[5] * 0.45)]
hp, badp, _ = sample(np.vstack([p for p, _ in polys]))
pp = sample(np.array([p.mean(0) for p, _ in polys]))[2]
out_p, k = [], 0
for (p, ph), port in zip(polys, pp):
    a, b = hp[k:k + len(p)], badp[k:k + len(p)]
    k += len(p)
    if port and not b.any() and a.min() > 0.9 and np.ptp(a) < max(2.5, ph * 0.45):
        out_p.append((p, ph + np.ptp(a) * 0.5, a.min()))

buf = bytearray(struct.pack('<4sIII', b'PY01', len(out_r), len(out_p), sum(len(p) for p, _, _ in out_p)))
count = [0] * 8
for (x, z, k, w, d, hh, a), y, rise in out_r:
    count[k] += 1
    buf += struct.pack('<ffBBhHHHH', x, z, k, int(rng_of(x, z, 9) * 256), round(y * 100), min(65535, round(w * 20)), min(65535, round(d * 20)), round((hh + (rise * 0.5 if k < BOXES else 0)) * 20), round((a % (2 * math.pi)) / (2 * math.pi) * 65536) % 65536)
for p, hh, y in out_p:
    c = p.mean(0)
    buf += struct.pack('<ffBBhHH', c[0], c[1], len(p), int(rng_of(*c, 9) * 256), round(y * 100), round(hh * 20), 0)
    buf += np.round((p - c) * 20).astype('<i2').tobytes()
open(os.path.join(OUT, 'port_yard_v03.bin'), 'wb').write(buf)
print('、'.join(f'{n} {c}' for n, c in zip(NAMES, count)), '、多邊形', len(out_p), stats, f'{len(buf) / 1024:.0f} KiB')
