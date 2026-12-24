#!/usr/bin/env python3
# 海岸線重建與港區填平：地形分塊 v05、總覽網格 v05、金門與澎湖區域（world_layout_v13.json）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/land 與 base/water，
#       範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_coast_v02.py <land.parquet> <water.parquet> <works.parquet> <quays.parquet> <v03 資料夾> public/world
#   land.parquet：base/land，subtype = land，欄位 subtype, class, geometry
#   water.parquet：base/water（不含 ocean），欄位 subtype, class, geometry
#   works.parquet：防波堤與突堤（find_moles_v01.py 的輸出），欄位 class, geometry
#   quays.parquet：碼頭線、港池與港區工業用地（find_quays_v01.py 的輸出），欄位 class, geometry
#   <v03 資料夾>：world_layout_v11.json 與它引用的分塊、區域檔（目前版本已不含這些檔案，可由 git 提交 9cb2cb7 取得）
#
# 原本的海陸界線由 DEM（GLO-90，海拔 0.5 m）判定，有兩個問題：
#   - 50 m 格的海面頂點直接降到約 −22 m，畫面上的岸線貼著格線，呈階梯狀。
#   - 西南沿海的地層下陷區海拔低於 0.5 m，整片魚塭與聚落被當成海。
# 這裡改用實際岸線：
#   1. 每個頂點算出到岸線的有號距離（陸地為正）。
#   2. 岸線兩側的高度依同一坡度給定，地形網格與海面的交線因此落在實際岸線上（格內內插）。
#   3. 海床坡度取自岸上的坡度：平原海岸平緩，斷崖陡降；離岸 900 m 以外沿用原本推估的海床。
#   4. 來源把防波堤與突堤也算進陸地；它們寬度遠小於地形格，會變成一條沙洲，因此先從陸地扣除（結構另由模型繪製）。
#   5. 港區（v02 新增）：碼頭線後方改為新的地表分類「港區」並填平，水面側改為陡降；地形網格與海面的交線退到碼頭面之下，
#      可見的岸線由碼頭面的模型負責（build_harbors_v03.py）。寬度不到一格的港池也保留水面。
#   海床深度、新增陸地與港區的高度是推估值，不是實測。
import json, math, os, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from shapely import STRtree

LAND, WATER, INFRA, QUAYS, SRC, OUT = sys.argv[1:7]
SP, PX = 50.0, 10.0            # 地形格距、岸線取樣格（公尺）
K = int(SP / PX)
SEA, BEACH, FARM, URBAN, FOREST, AIRPORT, PORT = 0, 1, 2, 3, 4, 7, 8

FLAT_SLOPE = 0.04              # 平緩海岸的灘面與近岸海床坡度
STEEP_SLOPE = 0.35
SHELF_M = 26.0                 # 近岸坡度推算的水深上限（更深處沿用原本推估的海床）
MIN_SHORE_M = 5.0              # 頂點離岸線的最小距離（避免高度為 0）
NEW_LAND_TOP = 1.8             # 新增低地的高度（地層下陷區，推估）
QUAY_TOP = 3.0                 # 新增港區填土的高度（推估）
# 填海的港區：中心與半徑（世界座標，公尺）
RECLAIMED = [(6650, -3300, 1500), (-46600, 142000, 2000)]
# 高雄港貨櫃碼頭（src/scene/portLayout.ts 的碼頭線）：碼頭依原本的岸線配置，周圍不改
KEEP_LINES = [[(-47516, 138785), (-47929, 138054)], [(-45975, 141181), (-45525, 141721)], [(-45577, 141137), (-45817, 140767)]]
KEEP_M = 320.0
# 防波堤與突堤：扣除時往外多扣的寬度，以及視為細長結構的最大平均寬度（公尺）
WORK_MARGIN_M, WORK_WIDTH_M = 9.0, 40.0
# 扣除後殘留在結構兩側的細條：寬度不到 SLIVER_M、離結構 SLIVER_NEAR_M 以內的改為海
SLIVER_M, SLIVER_NEAR_M = 60.0, 45.0
# 港區：碼頭線後方多寬改為港區鋪面、其中多寬連市街也改（碼頭通道，不放房屋）；鋪面高度與水面側坡度為推估值
PORT_M, APRON_M, PORT_TOP, PORT_SLOPE, PORT_RISE = 150.0, 42.0, 2.0, 0.25, 0.007
# 緊鄰碼頭的地標：場地壓平高度改與港區鋪面相同，否則周圍地面會高出碼頭面而把它蓋住（原值為推估的 2.8～7.6）
QUAY_PADS = ('kaohsiung_music', 'kaohsiung_85', 'kaohsiung_exhibition', 'lanyang_museum')
PORT_INSET_M = 6.0             # 地形與海面的交線退到碼頭線內側多遠（碼頭面寬 20 公尺以上，會蓋住）
# 算進海面的內陸水域：寬闊的河口、潟湖與港池（其餘由道路與水系分塊畫成水面多邊形）
OPEN_WATER = {'river', 'lake', 'water', 'canal', 'physical'}

Image.MAX_IMAGE_PIXELS = None


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def read(path, keep):
    t = pq.read_table(path, columns=['subtype', 'class', 'geometry'])
    out = []
    for s, c, g in zip(*(t.column(k).to_pylist() for k in ('subtype', 'class', 'geometry'))):
        if keep(s, c):
            g = shapely.from_wkb(g)
            if g.geom_type in ('Polygon', 'MultiPolygon'):
                out.append(g)
    return out


def read_works(path):
    t = pq.read_table(path, columns=['class', 'geometry'])
    g = [(c, shapely.from_wkb(b)) for c, b in zip(t.column('class').to_pylist(), t.column('geometry').to_pylist()) if c in ('breakwater', 'pier')]
    return [(c, q) for c, q in g if q.geom_type != 'Point']


def is_wharf(g, land10, x0, z0):
    """沿岸的碼頭（外緣有三成五以上緊鄰陸地）是陸地的一部分，不能從陸地扣除；伸入水中的突堤只有根部接陸"""
    p = np.vstack([np.asarray(shapely.segmentize(q.exterior, 8).coords) for q in shapely.get_parts(g.buffer(14))])
    j, i = ((p - [x0, z0]) / PX).astype(int).T
    ok = (i >= 0) & (j >= 0) & (i < land10.shape[0]) & (j < land10.shape[1])
    return ok.any() and land10[i[ok], j[ok]].mean() > 0.35


def read_port(path):
    t = pq.read_table(path, columns=['class', 'geometry'])
    out = {'front': [], 'basin': [], 'yard': []}
    for c, b in zip(t.column('class').to_pylist(), t.column('geometry').to_pylist()):
        if c in out:
            out[c].append(shapely.from_wkb(b))
    return out


def raster(geoms, tf, x0, z0, w, h):
    """多邊形轉成 PX 公尺的 0／1 影像；大的先畫，湖中島才不會被蓋掉"""
    im = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(im)
    for g in sorted(geoms, key=lambda g: -g.area):
        for p in shapely.get_parts(g):
            for k, ring in enumerate([p.exterior, *p.interiors]):
                a = (tf(np.asarray(ring.coords)[:, :2]) - [x0, z0]) / PX - 0.5
                d.polygon([tuple(v) for v in a], fill=0 if k else 1)
    return np.asarray(im)


def at_vertices(a, rows, cols):
    """頂點位於四個取樣格的交點：取平均"""
    p = np.pad(a, 1, mode='edge').astype(np.float32)
    r, c = np.arange(rows) * K, np.arange(cols) * K
    return (p[np.ix_(r, c)] + p[np.ix_(r + 1, c)] + p[np.ix_(r, c + 1)] + p[np.ix_(r + 1, c + 1)]) / 4


def big_parts(mask, n):
    """面積至少 n 格的相連區塊"""
    lab, k = ndi.label(mask, np.ones((3, 3)))
    size = np.bincount(lab.ravel(), minlength=k + 1)
    size[0] = 0
    return size[lab] >= n


def thick(mask, r, n):
    """去掉細長的部分，只留夠寬（約 2r+1 格）且夠大的區塊"""
    core = big_parts(ndi.binary_opening(mask, np.ones((2 * r + 1, 2 * r + 1))), n)
    return ndi.binary_dilation(core, np.ones((3, 3)), iterations=r) & mask


def tidy(m, was, free):
    """清掉網格解析不了的細節：寬度不到一格的水道與尖角、零星的新礁石（只改 free 範圍）"""
    m = m.copy()
    for _ in range(12):
        p = np.pad(m, 1, mode='edge')
        land = p[:-2, 1:-1].astype(int) + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]
        fill = ~m & free & (land >= 3)
        if not fill.any():
            break
        m |= fill
    lab, k = ndi.label(~m)
    size = np.bincount(lab.ravel(), minlength=k + 1)
    m |= ~m & free & (size[lab] < 12)
    fresh = m & ~was
    lab, k = ndi.label(m, np.ones((3, 3)))
    size = np.bincount(lab.ravel(), minlength=k + 1)
    return m & ~(fresh & free & (size[lab] < 4))


def signed_distance(m, limit):
    """有號距離（公尺，陸地為正），分段計算以節省記憶體"""
    h, w = m.shape
    out = np.empty((h, w), np.float32)
    pad, step = int(limit / PX) + 4, 2000
    for y in range(0, h, step):
        a, b = max(0, y - pad), min(h, y + step + pad)
        s = m[a:b]
        d = ndi.distance_transform_edt(s) - ndi.distance_transform_edt(~s)
        d = np.clip(d - np.sign(d) * 0.5, -limit / PX, limit / PX).astype(np.float32)
        # 取樣格造成的鋸齒：以約一格的高斯平滑成次格精度
        out[y:y + step] = ndi.gaussian_filter(d, 1.4)[y - a:y - a + step] * PX
    return out


def drop_slivers(land10, thin, x0, z0):
    """來源的陸地輪廓含堤腳與消波塊，扣除堤頂後會在兩側留下細條；逐座在附近範圍內清掉"""
    H, W = land10.shape
    k = int(SLIVER_M / PX / 2)
    yy, xx = np.mgrid[-k:k + 1, -k:k + 1]
    disc = yy * yy + xx * xx <= k * k + 1
    pad = int((SLIVER_NEAR_M + SLIVER_M) / PX) + 3
    src = land10.copy()
    for g in thin:
        b = g.bounds
        i0, i1 = max(0, int((b[1] - z0) / PX) - pad), min(H, int((b[3] - z0) / PX) + pad)
        j0, j1 = max(0, int((b[0] - x0) / PX) - pad), min(W, int((b[2] - x0) / PX) + pad)
        if i1 - i0 < 3 or j1 - j0 < 3:
            continue
        cut = src[i0:i1, j0:j1]
        near = raster([g.buffer(SLIVER_NEAR_M)], lambda a: a, x0 + j0 * PX, z0 + i0 * PX, j1 - j0, i1 - i0) > 0
        wide = ndi.binary_opening(np.pad(cut, k, mode='edge'), disc)[k:-k, k:-k]
        land10[i0:i1, j0:j1] &= wide | ~near
    return land10


def rebuild(h, c, x0, z0, land_g, water_g, river_g, works, tf, quays, port_g):
    """回傳新的高度、地表分類與統計"""
    rows, cols = h.shape
    H, W = (rows - 1) * K, (cols - 1) * K
    was = c > 0
    land10 = raster(land_g, tf, x0, z0, W, H) > 0
    water10 = raster(water_g, tf, x0, z0, W, H) > 0
    thin = [(c, shapely.transform(g, tf)) for c, g in works]
    thin = [g for c, g in thin if c == 'breakwater' or not is_wharf(g, land10, x0, z0)]
    thin = [g.buffer(WORK_MARGIN_M + (3 if g.geom_type == 'LineString' else 0)) for g in thin if 2 * g.area / max(g.length, 1) < WORK_WIDTH_M]
    works10 = raster(thin, lambda a: a, x0, z0, W, H) > 0
    land10 = drop_slivers(land10 & ~works10, thin, x0, z0)
    # 港區範圍：碼頭線兩側 PORT_M，加上相鄰的工業用地；港池一律為水面
    lines = [shapely.transform(g, tf) for g in port_g['front']]
    same = lambda a: a
    land10 &= ~(raster(port_g['basin'], tf, x0, z0, W, H) > 0)
    strip = at_vertices(raster([g.buffer(PORT_M) for g in lines], same, x0, z0, W, H), rows, cols) >= .5
    yard = at_vertices(raster(port_g['yard'], tf, x0, z0, W, H), rows, cols) >= .5
    dq = np.full(h.shape, 1e9, np.float32)
    if lines:
        vi, vj = np.nonzero(strip | yard)
        near_line = STRtree(lines).query_nearest(shapely.points(x0 + vj * SP, z0 + vi * SP), return_distance=True, all_matches=False)
        dq[vi[near_line[0][0]], vj[near_line[0][0]]] = near_line[1]
    real = at_vertices(land10, rows, cols) >= .5
    wet = at_vertices(water10, rows, cols) >= .5

    # 原本是海、實際是寬闊的潟湖、港池或通海的河口：維持海面
    lagoon = ~was & real & wet
    stream = lagoon & (at_vertices(raster(river_g, tf, x0, z0, W, H), rows, cols) >= .5)
    lab, _ = ndi.label(thick(stream, 1, 4), np.ones((3, 3)))
    mouth = np.isin(lab, np.setdiff1d(np.unique(lab[ndi.binary_dilation(~real, np.ones((3, 3)), iterations=3)]), [0]))
    open_water = thick(lagoon, 1, 50) | mouth
    # 原本是陸地、岸線資料是海：成片的沙洲與潮間帶保留，細條改為海
    near_works = ndi.binary_dilation(at_vertices(works10, rows, cols) > 0, np.ones((3, 3)), iterations=2) | (dq < PORT_M)
    flats = thick(was & ~real & ~near_works, 1, 30)
    # 機場周邊依遊戲場站配置（1:1），不跟隨實際岸線
    field = ndi.binary_dilation(c == AIRPORT, np.ones((3, 3)), iterations=6)
    X, Z = np.meshgrid(x0 + np.arange(cols) * SP, z0 + np.arange(rows) * SP)
    keep = np.zeros(h.shape, bool)
    for line in quays:
        keep |= shapely.distance(shapely.LineString(line), shapely.points(X, Z)) < KEEP_M
    m = np.where(open_water, False, np.where(flats, True, real))
    fixed = field | keep
    dq = np.where(fixed, 1e9, dq)
    # 港區內不清理：窄港池保留水面，鋸齒由碼頭面蓋住
    m = tidy(np.where(fixed, was, m), was, ~fixed & (dq > 60))

    # 岸線取樣：頂點判定與實際資料不同的地方，改用該頂點周圍一格
    up = np.repeat(np.repeat(m, K, 0), K, 1)[K // 2:K // 2 + H, K // 2:K // 2 + W]
    force = np.repeat(np.repeat(ndi.binary_dilation(m != real, np.ones((3, 3))), K, 0), K, 1)[K // 2:K // 2 + H, K // 2:K // 2 + W]
    soft = ndi.gaussian_filter(up.astype(np.float32), 3.2) > .5
    near_open = np.repeat(np.repeat(ndi.binary_dilation(open_water, np.ones((3, 3))), K, 0), K, 1)[K // 2:K // 2 + H, K // 2:K // 2 + W]
    m10 = np.where(near_open, land10 & ~water10, np.where(force, soft, land10))
    d = at_vertices(signed_distance(m10, 1200.0), rows, cols)
    d = np.where(m, np.maximum(d, MIN_SHORE_M), np.minimum(d, -MIN_SHORE_M))

    # 岸邊坡度：岸上 150 m 內的高度除以離岸距離，沿岸平滑；海側取最近岸邊的坡度
    old_land = was & m & (d < 150) & (h > 0)
    r = np.where(old_land, h / np.maximum(d, 25), 0)
    wsum = ndi.gaussian_filter(old_land.astype(np.float32), 5) + 1e-6
    slope = np.where(wsum > 1e-3, ndi.gaussian_filter(r.astype(np.float32), 5) / wsum * 0.8, 0)
    slope = np.clip(slope, FLAT_SLOPE, STEEP_SLOPE)
    near_shore = ndi.distance_transform_edt(~m, return_distances=False, return_indices=True)
    slope = ndi.gaussian_filter(slope[near_shore[0], near_shore[1]], 2)
    # 港區鋪面：離岸線的距離與離碼頭線相近才算（狹長陸地另一側的沙灘不變）；工業用地離岸 40 公尺以上才改
    apron = m & (dq < APRON_M) & (dq < d + 25)
    paved = m & ((dq < PORT_M) & (dq < d + 25) | yard & (dq < 1e8) & (d > 40))
    slope = np.where(~m & (dq < APRON_M * 2) & (dq < -d + 25), np.maximum(slope, PORT_SLOPE), slope)

    out = h.copy()
    # 陸地：平緩灘面依坡度，較高的岸維持原高度
    ramp = slope * d
    port = np.zeros(h.shape, bool)
    for px, pz, pr in RECLAIMED:
        port |= np.hypot(X - px, Z - pz) < pr
    fresh = m & ~was
    out = np.where(fresh, np.where(port, QUAY_TOP, np.minimum(ramp, NEW_LAND_TOP)), out)
    beach = m & was & (h < 6) & (h < ramp * 2 + 2.5) & ~field
    out = np.where(beach, ramp + (h - ramp) * smoothstep(40, 90, d), out)
    # 緊鄰岸線的頂點不高於 1:2 的坡面，否則網格會在水邊立起一道牆
    out = np.where(m & was & ~field & (d < 60), np.minimum(out, 0.5 + 0.5 * d), out)
    out = np.where(m, np.maximum(out, 0.15), out)
    # 港區填平：不低於鋪面高度，往內依 PORT_RISE 的坡度緩升（原始高程含建物與堆貨，起伏達數公尺）；
    # 碼頭面下方不高於鋪面
    paved &= out < 8
    out = np.where(paved, np.maximum(out, PORT_TOP * smoothstep(2, 14, d)), out)
    out = np.where(paved | apron, np.minimum(out, PORT_TOP + PORT_RISE * np.clip(d - 34, 0, None)), out)

    # 海床：近岸依坡度、坡度隨離岸距離放緩，900 m 外沿用原本的推估
    s = -d
    near = slope * np.minimum(s, 50) + 0.5 * slope * np.clip(s - 50, 0, None)
    near = -SHELF_M * (1 - np.exp(-near / SHELF_M))
    far = np.where(was, near, np.minimum(h, -0.15))
    out = np.where(m, out, near + (np.minimum(far, near) - near) * smoothstep(150, 900, s))
    # 緊鄰陸地的海面頂點：使網格各邊的零點落在岸線上
    cand = -np.geomspace(0.2, 60, 48).astype(np.float32)
    cost = np.zeros((len(cand),) + h.shape, np.float32)
    count = np.zeros(h.shape, np.float32)
    for dz, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, -1), (-1, 1)):
        nb = lambda a: np.roll(a, (-dz, -dx), (0, 1))
        e = ~m & nb(m)
        hl, dl = nb(out), nb(d)
        inset = np.where(e & nb(apron), np.minimum(PORT_INSET_M, dl * 0.6), 0)
        want = np.where(e, (dl - inset) / np.maximum(dl + s, 1), 0)
        count += e
        for i, v in enumerate(cand):
            cost[i] += np.where(e, (hl / (hl - v) - want) ** 2, 0)
    edge = count > 0
    out = np.where(edge, np.maximum(cand[np.argmin(cost, 0)], out * 2.5 - 3), out)
    out = np.where(keep, h, out)

    cover = np.where(m, np.where(was, c, np.where(port, URBAN, BEACH)), SEA).astype(np.uint8)
    cover = np.where(keep, c, cover)
    low = np.isin(cover, (BEACH, FARM, FOREST))
    cover = np.where((apron & (out < 8) & (cover != AIRPORT)) | (paved & low), PORT, cover).astype(np.uint8)
    stat = {'new_land_km2': round(float(((cover > 0) & ~was).sum()) * SP * SP / 1e6, 1),
            'new_sea_km2': round(float(((cover == 0) & was).sum()) * SP * SP / 1e6, 1),
            'port_km2': round(float((cover == PORT).sum()) * SP * SP / 1e6, 1),
            'shore_vertices': int(edge.sum())}
    return out.astype(np.float32), cover, stat


enc = lambda h: np.clip(np.round((h + 100.0) * 10.0), 0, 65535).astype('<u2')
dec = lambda a: a.astype(np.float32) / 10 - 100

L = json.load(open(os.path.join(SRC, 'world_layout_v11.json'), encoding='utf-8'))
land_all = read(LAND, lambda s, c: True)
river_all = read(WATER, lambda s, c: s in ('river', 'canal'))
water_all = read(WATER, lambda s, c: s in OPEN_WATER and c not in ('wastewater', 'waterfall', 'cape', 'shoal'))
works_all = read_works(INFRA)
port_all = read_port(QUAYS)
print('陸域多邊形', len(land_all), '水域多邊形', len(water_all), '防波堤與突堤', len(works_all), flush=True)
clip = lambda gs, b: [g for g in gs if shapely.intersects(g, shapely.box(*b))]
stats = {}

# ---- 台灣本島 ----
T = L['terrain']['tiles']
n, N = T['samples'], T['samples'] - 1
rows, cols = T['tile_rows'] * N + 1, T['tile_cols'] * N + 1
X0, Z0 = T['origin_x'], T['origin_z']
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * 0.5
MZ = 110.574 * 1000 * 0.5
main_tf = lambda a: np.column_stack((a[:, 0] * MX - 121.2328 * MX, 1380.0 + (25.0777 - a[:, 1]) * MZ))
# 沒有分塊的範圍（外海）取總覽網格，淺灘才不會在分塊邊界中斷
O = L['terrain']['overview']
raw = open(os.path.join(SRC, O['file']), 'rb').read()
ov = dec(np.frombuffer(raw, '<u2', O['rows'] * O['cols']).reshape(O['rows'], O['cols']))
h = np.minimum(ndi.zoom(ov, (rows / O['rows'], cols / O['cols']), order=1, grid_mode=False), -8).astype(np.float32)
c = np.zeros((rows, cols), np.uint8)
cells = lambda key: tuple(slice(i * N, i * N + n) for i in map(int, reversed(key.split('_'))))
for key in T['available']:
    raw = open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    s = cells(key)
    h[s] = dec(np.frombuffer(raw, '<u2', n * n).reshape(n, n))
    c[s] = np.frombuffer(raw, np.uint8, n * n, n * n * 2).reshape(n, n)
b = (119.8, 21.6, 122.3, 25.6)
h2, c2, stats['main'] = rebuild(h, c, X0, Z0, clip(land_all, b), clip(water_all, b), clip(river_all, b), [w for w in works_all if clip([w[1]], b)], main_tf, KEEP_LINES, {k: clip(v, b) for k, v in port_all.items()})
print('本島', stats['main'], flush=True)
dst = os.path.join(OUT, 'v05', 'tiles')
os.makedirs(dst, exist_ok=True)
e2 = enc(h2)
# 沙洲與淺灘延伸到原本沒有分塊的外海時補上分塊：海面在水深 18 m 以內會透出海床
old_keys = set(T['available'])
T['available'] = [f'{ix}_{iz}' for iz in range(T['tile_rows']) for ix in range(T['tile_cols'])
                  if f'{ix}_{iz}' in old_keys or h2[cells(f'{ix}_{iz}')].max() > -18]
print('新增分塊', [k for k in T['available'] if k not in old_keys])
changed = 0
for key in T['available']:
    s = cells(key)
    data = np.ascontiguousarray(e2[s]).tobytes() + np.ascontiguousarray(c2[s]).tobytes()
    changed += key not in old_keys or data != open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    with open(os.path.join(dst, f't_{key}.bin'), 'wb') as f:
        f.write(data)
print('分塊', len(T['available']), '內容改變', changed, flush=True)
with open(os.path.join(OUT, 'overview_v05.bin'), 'wb') as f:
    f.write(np.ascontiguousarray(e2[::10, ::10]).tobytes() + np.ascontiguousarray(c2[::10, ::10]).tobytes())

# ---- 金門與澎湖（區域內 1:1） ----
FILES = {'kinmen': ('region_kinmen_height_v04.bin', 'region_kinmen_landcover_v05.bin'),
         'penghu': ('region_penghu_height_v03.bin', 'region_penghu_landcover_v04.bin')}
for reg in L['regions']:
    if reg['id'] not in FILES:
        continue
    g, p = reg['grid'], reg['projection']
    rh = dec(np.fromfile(os.path.join(SRC, reg['height_file']), '<u2').reshape(g['rows'], g['cols']))
    rc = np.fromfile(os.path.join(SRC, reg['landcover_file']), np.uint8).reshape(g['rows'], g['cols'])
    kx, kz = 111320 * math.cos(math.radians(p['anchor_lat'])), 110574.0
    tf = lambda a: np.column_stack((p['anchor_game_x'] + (a[:, 0] - p['anchor_lon']) * kx, p['anchor_game_z'] - (a[:, 1] - p['anchor_lat']) * kz))
    lon = lambda x: p['anchor_lon'] + (x - p['anchor_game_x']) / kx
    lat = lambda z: p['anchor_lat'] - (z - p['anchor_game_z']) / kz
    x1, z1 = g['origin_x'] + (g['cols'] - 1) * SP, g['origin_z'] + (g['rows'] - 1) * SP
    b = (lon(g['origin_x']), lat(z1), lon(x1), lat(g['origin_z']))
    nh, nc, stats[reg['id']] = rebuild(rh, rc, g['origin_x'], g['origin_z'], clip(land_all, b), clip(water_all, b), clip(river_all, b), [w for w in works_all if clip([w[1]], b)], tf, [], {k: clip(v, b) for k, v in port_all.items()})
    print(reg['name'], stats[reg['id']], flush=True)
    reg['height_file'], reg['landcover_file'] = FILES[reg['id']]
    enc(nh).tofile(os.path.join(OUT, reg['height_file']))
    nc.tofile(os.path.join(OUT, reg['landcover_file']))
    reg['source']['coastline'] = '岸線：Overture Maps release 2026-12-16.0 base/land（OpenStreetMap 衍生，ODbL-1.0）'

for l in L['landmarks']:
    if l['id'] in QUAY_PADS:
        l['model']['pad_m'] = PORT_TOP
L['version'] = 'world_layout_v13'
L['generated'] = '2026-12-23'
T['path'] = 'v05/tiles/'
L['terrain']['overview']['file'] = 'overview_v05.bin'
L['source']['coastline'] = ('岸線與河口：Overture Maps release 2026-12-16.0 base/land、base/water（OpenStreetMap 衍生，ODbL-1.0）；'
                            '近岸海床、新增低地與港區的高度為推估值（tools/world/build_coast_v02.py）')
with open(os.path.join(OUT, 'world_layout_v13.json'), 'w', encoding='utf-8') as f:
    json.dump(L, f, ensure_ascii=False, indent=1)
print('完成', json.dumps(stats, ensure_ascii=False))
