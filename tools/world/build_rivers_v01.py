#!/usr/bin/env python3
# 河谷與水庫的地形整理：地形分塊 v06、總覽網格 v06（world_layout_v14.json）與水庫水位（tools/world/data/lake_levels_v01.json）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/water，
#       範圍內全部為 OpenStreetMap 衍生資料（ODbL-1.0，© OpenStreetMap contributors）。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_rivers_v01.py <water.parquet> <來源 world 資料夾> public/world
#   water.parquet：base/water（不含 ocean），欄位 subtype, class, geometry
#   <來源 world 資料夾>：world_layout_v13.json 與它引用的 v05 分塊（目前版本已不含這些檔案，可由 git 提交 c22310e 取得）
#   輸出後再執行 build_dams_v01.py（壩址地形與水位）與 build_roads_v06.py（橋面高度與水面）。
#
# 地形是 50 m 格（本島水平比例 0.5，等於實際 100 m），峽谷的河道常常不到一格寬，河面多邊形因此貼在山坡上：
#   1. 內陸的假海面：羅東溪三處河谷與彰化平原兩處小塊低於海平面，以周圍高度補平，地表分類（海面、港區）改為鄰近陸地的。
#   2. 水庫與湖泊：取範圍內最常出現的高度作為水位（來源高程的水面是平的），湖底降到水位以下，岸邊高於水位，兩者的比例使水陸交界落在水體邊界。
#      水位另外交給道路腳本，同一座水庫跨分塊時水面才會等高。
#   3. 河道：河面範圍取附近最低的地面並沿河平滑，峽谷段的河床與緊鄰的岸邊降到這個高度，
#      再往外依坡度上限修成谷壁；平原河段的起伏小，不改。
#   河床高度是推估值，不是實測。
import json, math, os, sys
from collections import Counter
import numpy as np
import pyarrow.parquet as pq
import shapely
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

WATER, SRC, OUT = sys.argv[1:4]
LEVELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'lake_levels_v01.json')
SP, PX = 50.0, 10.0
K = int(SP / PX)
SEA, AIRPORT, PORT = 0, 7, 8
RIVER_KIND, LAKE_KIND = 30, 31
BOX = np.ones((3, 3), bool)

HOLE_RING_M = 8.0              # 低於海平面的內陸窪地：周圍高於此值時視為資料錯誤
HOLE_SEA_M = 500.0             # 離海這麼近的不算內陸（例如海邊的進水口）
BED_MIN_M, BED_MAX_M = 1.2, 6.0  # 湖底低於水位多少：與岸邊高度搭配，使地形在水體邊界露出水面
SHORE_M = 0.8                  # 岸邊至少高於水位多少
INLET_M = 0.6                  # 窄水灣的地形低於水位多少
DAM_DROP_M = 6.0               # 岸邊低於水位這麼多時是壩體下游側，維持原高度
BANK_M = 4.0                   # 河岸（緊鄰河面的頂點）最多高出河面多少
CALM_M, STEEP_M = 2.5, 7.0     # 150 m 內高差小於前者的河段不改，大於後者的完全依河面高度
WALL_M, WALL_CELLS = 85.0, 12  # 谷壁每格（50 m）最多升高多少、往外影響幾格
LAKE_MIN_M2 = 2000.0
# 來源高程測於蓄水之前的水庫：水位改用官方滿水位標高 × 0.8（垂直比例）；座標為水庫內任一點
#   湖山水庫 2016 年開始蓄水，滿水位標高 211.5 m（https://news.pts.org.tw/article/435575）
FULL_LEVEL = [(-30424, 78204, 211.5 * 0.8)]


def read_water():
    t = pq.read_table(WATER, columns=['subtype', 'class', 'geometry'])
    rivers, lakes = [], []
    for s, c, g in zip(*(t.column(k).to_pylist() for k in ('subtype', 'class', 'geometry'))):
        if s not in ('water', 'river', 'canal', 'lake', 'reservoir') or c in ('drain', 'ditch', 'wastewater', 'basin'):
            continue
        g = shapely.from_wkb(g)
        if g.geom_type in ('Polygon', 'MultiPolygon'):
            (lakes if s in ('lake', 'reservoir') else rivers).extend(shapely.get_parts(g))
    return rivers, lakes


def raster(geoms, w, h):
    """多邊形轉成 PX 公尺的 0／1 影像；大的先畫，河中島才不會被蓋掉"""
    im = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(im)
    for p in sorted((p for g in geoms for p in shapely.get_parts(g)), key=lambda p: -p.area):
        for k, ring in enumerate([p.exterior, *p.interiors]):
            a = (np.asarray(ring.coords)[:, :2] - [X0, Z0]) / PX - 0.5
            d.polygon([tuple(v) for v in a], fill=0 if k else 1)
    return np.asarray(im, bool)


def on_grid(m10):
    """（頂點在範圍內, 頂點四周的格子碰到範圍）"""
    p = np.pad(m10, 1)
    r, c = np.arange(rows) * K, np.arange(cols) * K
    inside = p[np.ix_(r, c)].astype(np.uint8) + p[np.ix_(r + 1, c)] + p[np.ix_(r, c + 1)] + p[np.ix_(r + 1, c + 1)] >= 2
    cell = np.pad(m10.reshape(rows - 1, K, cols - 1, K).any((1, 3)), 1)
    return inside, cell[1:, 1:] | cell[:-1, 1:] | cell[1:, :-1] | cell[:-1, :-1]


def fill(h, hole):
    """窪地：由周圍向內逐圈取平均"""
    out = np.where(hole, 0, h)
    todo = hole.copy()
    while todo.any():
        known = (~todo).astype(np.float32)
        w = ndi.uniform_filter(known, 3)
        v = ndi.uniform_filter(out * known, 3)
        ring = todo & (w > 0.05)
        out[ring] = v[ring] / w[ring]
        todo &= ~ring
    for _ in range(20):
        out = np.where(hole, ndi.uniform_filter(out, 3), h)
    return out


enc = lambda a: np.clip(np.round((a + 100.0) * 10.0), 0, 65535).astype('<u2')
dec = lambda a: a.astype(np.float32) / 10 - 100
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))

L = json.load(open(os.path.join(SRC, 'world_layout_v13.json'), encoding='utf-8'))
T = L['terrain']['tiles']
n, N = T['samples'], T['samples'] - 1
rows, cols = T['tile_rows'] * N + 1, T['tile_cols'] * N + 1
X0, Z0 = T['origin_x'], T['origin_z']
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * 0.5
MZ = 110.574 * 1000 * 0.5
to_game = lambda g: shapely.transform(g, lambda a: np.column_stack(((a[:, 0] - 121.2328) * MX, 1380.0 + (25.0777 - a[:, 1]) * MZ)))
h = np.full((rows, cols), -60, np.float32)
c = np.zeros((rows, cols), np.uint8)
has = np.zeros((rows, cols), bool)
cells = lambda key: tuple(slice(i * N, i * N + n) for i in map(int, reversed(key.split('_'))))
for key in T['available']:
    raw = open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    s = cells(key)
    h[s] = dec(np.frombuffer(raw, '<u2', n * n).reshape(n, n))
    c[s] = np.frombuffer(raw, np.uint8, n * n, n * n * 2).reshape(n, n)
    has[s] = True
h0, c0 = h.copy(), c.copy()
area = shapely.box(X0, Z0, X0 + (cols - 1) * SP, Z0 + (rows - 1) * SP)
rivers, lakes = ([g for g in to_game(np.array(gs, object)) if g.intersects(area)] for gs in read_water())
print('河面多邊形', len(rivers), '湖泊與水庫', len(lakes), flush=True)

# 1. 內陸的假海面
lab, k = ndi.label(h < 0, BOX)
main = np.bincount(lab[h < 0]).argmax()
sea_m = ndi.distance_transform_edt(lab != main) * SP
holes = np.zeros_like(has)
for i, s in enumerate(ndi.find_objects(lab), 1):
    if i == main:
        continue
    big = tuple(slice(max(0, a.start - 4), a.stop + 4) for a in s)
    m = lab[big] == i
    ring = ndi.binary_dilation(m, BOX, iterations=3) & ~m
    if np.median(h[big][ring]) > HOLE_RING_M and sea_m[big][m].min() > HOLE_SEA_M:
        # 連同當時改成灘地的岸邊一起補
        holes[big] |= ndi.binary_dilation(m, BOX, iterations=2)
h = fill(h, holes)
if holes.any():
    near = ndi.distance_transform_edt(holes, return_distances=False, return_indices=True)
    c = np.where(holes, c[tuple(near)], c)
print('內陸假海面', ndi.label(holes, BOX)[1], '處', int(holes.sum()), '點', flush=True)

# 不改的範圍：機場與港區周圍、海面、已有專屬湖面的湖泊（日月潭等）
keep = ndi.binary_dilation((c == AIRPORT) | (c == PORT), BOX, iterations=3) | ndi.binary_dilation(h < 0, BOX) | ~has
own = [l for l in L['landmarks'] if l.get('water_level_m') is not None]
zz, xx = np.ogrid[:rows, :cols]
for l in own:
    keep |= np.hypot(X0 + xx * SP - l['x'], Z0 + zz * SP - l['z']) < l.get('water_radius_m', 3000)

# 2. 湖泊與水庫
W10, H10 = (cols - 1) * K, (rows - 1) * K
levels = np.full(len(lakes), np.nan)
level_at = np.full((rows, cols), np.nan, np.float32)
shores = np.zeros((rows, cols), bool)
kinds = Counter()
ground = h.copy()  # 來源有重疊的水體，水位一律由整理前的高度決定
for i in np.argsort([-g.area for g in lakes]):
    g = lakes[i]
    x0, z0, x1, z1 = g.bounds
    q0, r0 = max(0, int((x0 - X0) / SP) - 1), max(0, int((z0 - Z0) / SP) - 1)
    q1, r1 = min(cols, int((x1 - X0) / SP) + 3), min(rows, int((z1 - Z0) / SP) + 3)
    if g.area < LAKE_MIN_M2 or q1 <= q0 or r1 <= r0:
        continue
    s = (slice(r0, r1), slice(q0, q1))
    gx, gz = np.meshgrid(X0 + np.arange(q0, q1) * SP, Z0 + np.arange(r0, r1) * SP)
    inside = shapely.contains_xy(g, gx, gz)
    if inside.sum() < 3 or keep[s][inside].mean() > 0.5:
        kinds['太小或不改'] += 1
        continue
    v = ground[s][inside]
    b = np.round(v * 2).astype(int)
    count = np.bincount(b - b.min())
    flat = count.max() / len(v) > 0.25
    level = float(np.median(v[np.abs(v - (count.argmax() + b.min()) / 2) < 0.5]) if flat else np.percentile(v, 20))
    level = next((v for x, z, v in FULL_LEVEL if g.contains(shapely.Point(x, z))), level)
    if level < 1:
        kinds['潟湖'] += 1
        continue
    kinds['水面平坦' if flat else '推估水位'] += 1
    levels[i] = level
    shapely.prepare(g)
    corner = [shapely.intersects(g, shapely.box(gx + a, gz + d, gx + a + SP, gz + d + SP)) for a in (-SP, 0) for d in (-SP, 0)]
    touch = np.any(corner, 0) & ~keep[s] & np.isnan(level_at[s])
    hh = h[s]
    shore = touch & ~inside & (hh > level - DAM_DROP_M)
    sd = np.ones_like(hh)
    near = shore | (touch & inside)
    sd[near] = np.maximum(shapely.distance(g.boundary, shapely.points(gx[near], gz[near])), 2.0)
    # 頂點與八個鄰點：地形面在水體邊界處剛好升到水位，需要「岸高：水深＝岸到邊界：水中點到邊界」
    pad = lambda a: np.pad(a, 1, constant_values=0)
    around = [(slice(1 + dr, 1 + dr + hh.shape[0]), slice(1 + dq, 1 + dq + hh.shape[1])) for dr in (-1, 0, 1) for dq in (-1, 0, 1) if dr or dq]
    ps, pi, pd, ph = pad(shore), pad(inside), np.pad(sd, 1, constant_values=1.0), pad(np.maximum(hh - level, 0))
    n_shore = sum(ps[k] for k in around)
    want = sum(np.where(ps[k], ph[k] * np.clip(sd / pd[k], 0.15, 4), 0) for k in around)
    depth = np.where(inside, np.clip(want / np.maximum(n_shore, 1), BED_MIN_M, BED_MAX_M), 0)
    depth = np.where(inside & (n_shore == 0), BED_MAX_M, depth)
    pz = pad(depth)
    rise = np.maximum.reduce([np.where(pi[k], pz[k] * np.clip(sd / pd[k], 0.15, 4), 0) for k in around])
    bank = np.clip(hh - level, np.maximum(rise * 0.8, SHORE_M), rise * 1.1 + 1)
    # 比一格還窄的水灣四周沒有水中點：地形略低於水面，水面才看得到（邊緣由岸邊帶遮住）
    bank = np.where((rise == 0) & (sd < SP * 0.75), -INLET_M, bank)
    h[s] = np.where(touch & inside, level - depth, np.where(shore, level + bank, hh))
    shores[s] |= shore
    level_at[s] = np.where(touch & inside, level, level_at[s])
print('水庫與湖泊', dict(kinds), flush=True)

# 3. 河道
inside, touch = on_grid(raster(rivers, W10, H10))
lake = ~np.isnan(level_at)
river = touch & ~keep & ~lake & ~shores
fixed = lake | (ndi.binary_dilation(h < 0, BOX, iterations=2) & touch)
part = river | (fixed & ndi.binary_dilation(river, BOX, iterations=2))
base = np.where(lake, level_at, np.maximum(h, 0.3))
low = ndi.minimum_filter(np.where(part, base, 1e4), 3)
level = np.where(part, np.where(fixed, base, low), 0).astype(np.float32)
w = np.maximum(ndi.gaussian_filter(part.astype(np.float32), 1.2), 1e-6)
for _ in range(12):
    s = ndi.gaussian_filter(np.where(part, level, 0), 1.2) / w
    level = np.where(river, s, level)
span = ndi.maximum_filter(np.where(river, h, -1e4), 3) - ndi.minimum_filter(np.where(river, h, 1e4), 3)
gorge = np.where(river, step(CALM_M, STEEP_M, span), 0)
gorge = np.where(river, np.maximum(gorge, ndi.uniform_filter(ndi.maximum_filter(gorge, 3), 3)), 0)
target = np.where(inside, np.clip(h, level - 1, level + 1), np.clip(h, level - 1, level + BANK_M))
h = np.where(river, h + (target - h) * gorge, h)
# 降低後與兩側的高差過大時，由河岸往外逐格放寬上限，形成 V 形谷壁而不是一格寬的直壁
cap = np.where((river & (gorge > 0.5)) | shores, h, np.inf)
cap = np.where(river & inside, np.minimum(cap, level + BANK_M), cap)
for _ in range(WALL_CELLS):
    p = np.pad(cap, 1, constant_values=np.inf)
    side = np.minimum.reduce([p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:]])
    corner = np.minimum.reduce([p[:-2, :-2], p[:-2, 2:], p[2:, :-2], p[2:, 2:]])
    cap = np.minimum(cap, np.minimum(side + WALL_M, corner + WALL_M * 1.414))
walls = (h > cap) & ~river & ~keep & ~lake & ~shores
h = np.where(walls, cap, h)
print('河道頂點', int(river.sum()), '峽谷段', int((gorge > 0.5).sum()), '谷壁', int(walls.sum()), '降低超過 5 m', int((h0 - h > 5).sum()), '抬高超過 5 m', int((h - h0 > 5)[~holes].sum()), flush=True)

# ---- 輸出 ----
dst = os.path.join(OUT, 'v06', 'tiles')
os.makedirs(dst, exist_ok=True)
e = enc(h)
changed = 0
for key in T['available']:
    s = cells(key)
    data = np.ascontiguousarray(e[s]).tobytes() + np.ascontiguousarray(c[s]).tobytes()
    changed += data != open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    with open(os.path.join(dst, f't_{key}.bin'), 'wb') as f:
        f.write(data)
print('分塊', len(T['available']), '內容改變', changed, flush=True)
O = L['terrain']['overview']
raw = open(os.path.join(SRC, O['file']), 'rb').read()
m = O['rows'] * O['cols']
ov = np.frombuffer(raw, '<u2', m).reshape(O['rows'], O['cols']).copy()
oc = np.frombuffer(raw, np.uint8, m, m * 2).reshape(O['rows'], O['cols']).copy()
diff = (h != h0)[::10, ::10] | (c != c0)[::10, ::10]
ov[diff], oc[diff] = e[::10, ::10][diff], c[::10, ::10][diff]
with open(os.path.join(OUT, 'overview_v06.bin'), 'wb') as f:
    f.write(ov.tobytes() + oc.tobytes())

# 水位交給道路腳本寫進水面多邊形：[水體內一點的 x、z, 水位, 面積（平方公尺，用來分辨重疊的水體）]
os.makedirs(os.path.dirname(LEVELS), exist_ok=True)
with open(LEVELS, 'w', encoding='utf-8') as f:
    rows_ = []
    for i in np.flatnonzero(~np.isnan(levels)):
        q = lakes[i].representative_point()
        rows_.append(json.dumps([round(q.x, 1), round(q.y, 1), round(float(levels[i]), 1), round(lakes[i].area)]))
    f.write('[\n' + ',\n'.join(rows_) + '\n]\n')
print('水位', len(rows_), '處', flush=True)

L['version'] = 'world_layout_v14'
L['generated'] = '2026-12-24'
T['path'] = 'v06/tiles/'
O['file'] = 'overview_v06.bin'
L['source']['rivers'] = '河面與水庫範圍：Overture Maps release 2026-12-16.0 base/water（OpenStreetMap 衍生，ODbL-1.0）；河床與湖底高度為推估值（tools/world/build_rivers_v01.py）'
with open(os.path.join(OUT, 'world_layout_v14.json'), 'w', encoding='utf-8') as f:
    json.dump(L, f, ensure_ascii=False, indent=1)
if os.environ.get('RIVER_DEBUG'):
    np.savez_compressed('/tmp/world6.npz', h=h, c=c, level=level, river=river, gorge=gorge)
