#!/usr/bin/env python3
# 輸電鐵塔與電力線（world/power_v01.bin）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）base/infrastructure，class = power_line、minor_line、power_tower、power_pole，
#       只採用來源為 OpenStreetMap 的圖徵（ODbL-1.0，© OpenStreetMap contributors）。
#       以 pyarrow 匿名讀取 AWS 公開資料桶 overturemaps-us-west-2，先存成本機 parquet 再執行本腳本。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_power_v01.py <infrastructure.parquet> <public/world>
# 須在 build_railway_v01.py（roads/v07）、build_islands_v02.py 之後執行：塔位要避開路面與水路，塔高依地形決定，道路或地形改版時一併重建。
#
# 內容：
#   1. 線路的每個頂點為一座塔（頂點有八成以上與標註的電塔、電桿重合）。投影與道路相同：本島水平 0.5 倍，離島依 world_layout。
#   2. 電壓、回線數取自標籤；沒有標籤的依相接的線路與檔距推定，檔距短的視為配電線的電桿。
#      水平距離只有實際的一半，檔距過短的塔與電桿抽掉（轉角與分歧處保留）。
#   3. 塔型依電壓、回線數與地表分類決定：市區的 69 kV、161 kV 用鋼管桿，其餘用角鋼塔。
#   4. 塔高＝基本高度＋加高量：導線以拋物線下垂，離地不足時兩端的塔加高。
#   5. 機場、港區、地標場地內與進場面以上的塔不放；落在路面或水路上的塔往旁邊移。
#   塔型、尺寸、弧垂與加高量為推估值，不是實測。
#
# 格式（little endian）：'PW01' | 分塊數 u32 | 塔數 u32 | 線數 u32 | 分塊 ×（ix i16 | iz i16 | 塔數 u32）
#   | 塔 ×（int16 x, int16 z〔0.5 m，相對 10 km 分塊中心〕| 塔型 u8 | 加高量 u8〔0.25 m〕| 橫擔方向 u8〔0～255 對應 0～π〕| 旗標 u8〔1＝耐張、2＝紅白標示、4＝橫擔方向再轉 180 度〕）
#   | 線 ×（塔數 u16 | 回線數 u8 | 水平比例 u8〔1＝0.5、2＝1.0〕| 塔編號 u16 × 塔數）
import json, math, os, struct, subprocess, sys, tempfile
from collections import Counter, defaultdict
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree

SRC, OUT = sys.argv[1:3]
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
TILE_M, UNIT_M = 10000.0, 0.5
URBAN = 3

POLE, L69, L161, L345, M69, M161, SINGLE = range(7)
NAMES = ['電桿', '69 kV 角鋼塔', '161 kV 角鋼塔', '345 kV 角鋼塔', '69 kV 鋼管桿', '161 kV 鋼管桿', '單回線角鋼塔']
# 與 src/scene/power/towerSpec.ts 相同（遊戲公尺，約為實際的 0.75 倍）：最低一層導線的離地高、塔高、塔腳半寬
LOW = [10.3, 15.4, 20.2, 23.0, 15.2, 19.8, 17.2]
HEIGHT = [11.0, 27.0, 36.0, 44.0, 25.0, 33.0, 30.0]
FOOT = [0.2, 2.2, 3.0, 4.4, 0.5, 0.65, 2.4]
MAX_EXTRA_M = 26.0
CLEAR_M = [4.5, 6.0, 6.5, 8.0, 6.0, 6.5, 6.0]   # 導線最低點離地（遊戲公尺；實際規定更高）
SAG_PER_M2 = 6.7e-5                             # 弧垂＝係數 × 實際檔距平方：檔距 300 m 約 8 m，乘垂直比例 0.75
SAG_MAX = 0.06                                  # 弧垂不超過遊戲檔距的比例
TENSION_DEG = 6.0
MARK_M = 45.0                                   # 高度達實際 60 m（遊戲約 45 m）的塔塗紅白標示（航空障礙物標誌與障礙燈設置標準第 2、13 條）
ROAD_W = {1: 11, 2: 10, 3: 10, 4: 8, 5: 6.5, 6: 4.5, 7: 4, 10: 5, 11: 4.4, 12: 9.4, 13: 8.4, 14: 11, 15: 5, 16: 5.8, 17: 9.4, 20: 16, 21: 8, 22: 5}  # 道路、軌道與水路（含岸邊）的寬度

# ---- 線路 ----
t = pq.read_table(SRC, columns=['class', 'geometry', 'sources', 'source_tags'])
cls = np.array(t.column('class').to_pylist())
t = t.take(np.nonzero(np.isin(cls, ['power_line', 'minor_line', 'power_pole']))[0])
cls = np.array(t.column('class').to_pylist())
osm = np.array([s[0]['dataset'] == 'OpenStreetMap' for s in t.column('sources').to_pylist()])
tags = [dict(v or []) for v in t.column('source_tags').to_pylist()]
geo = shapely.from_wkb(np.array(t.column('geometry').to_pylist(), dtype=object))

FRAMES = [('main', 0.5, 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0, (0.0, 1380.0, 121.2328, 25.0777), (119.95, 21.8, 122.1, 25.4))]
for r in L['regions']:
    if r['id'] in ('kinmen', 'penghu'):
        p = r['projection']
        FRAMES.append((r['id'], p['horizontal_scale'], 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale'],
                       (p['anchor_game_x'], p['anchor_game_z'], p['anchor_lon'], p['anchor_lat']), (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))


def frame_of(c):
    for f in FRAMES:
        b = f[5]
        if (c[:, 0] > b[0]).all() and (c[:, 0] < b[2]).all() and (c[:, 1] > b[1]).all() and (c[:, 1] < b[3]).all():
            return f
    return None


def numbers(s):
    out = []
    for v in str(s or '').replace(',', ';').split(';'):
        try:
            out.append(float(v))
        except ValueError:
            pass
    return out


ids, at, scale = {}, [], []
lines = []                      # [塔編號…], 電壓等級（None＝未知）, 回線數（None＝未知）, 平均檔距（實際公尺）
poles = {tuple(np.round(shapely.get_coordinates(g)[0], 7)) for g, c in zip(geo, cls) if c == 'power_pole'}
skipped = Counter()
for g, c, ok, tag in zip(geo, cls, osm, tags):
    if c == 'power_pole' or not ok:
        continue
    if tag.get('location') in ('underground', 'underwater', 'indoor'):
        skipped['地下'] += 1
        continue
    for part in shapely.get_parts(g):
        if part.geom_type != 'LineString':          # 變電所內的匯流排框架
            continue
        ll = shapely.get_coordinates(part)
        f = frame_of(ll)
        if f is None:
            skipped['範圍外'] += 1
            continue
        _, k, mx, mz, (gx, gz, lon, lat), _ = f
        xz = np.column_stack((gx + (ll[:, 0] - lon) * mx, gz + (lat - ll[:, 1]) * mz))
        seq = []
        for q, p in zip(np.round(ll, 7), xz):
            i = ids.setdefault(tuple(q), len(at))
            if i == len(at):
                at.append(p)
                scale.append(k)
            if not seq or seq[-1] != i:
                seq.append(i)
        if len(seq) < 2:
            continue
        kv = max(numbers(tag.get('voltage')), default=0) / 1000
        level = 3 if kv > 300 else 2 if kv > 100 else 1 if kv > 40 else 0 if kv > 0 else None
        circuits = sum(numbers(tag.get('circuits'))) or sum(numbers(tag.get('cables'))) / 3 or None
        lines.append([seq, level, circuits, tag.get('line') == 'bay' or tag.get('line') == 'busbar'])
at, scale = np.array(at), np.array(scale)
ispole = np.zeros(len(at), bool)
for q, i in ids.items():
    ispole[i] = q in poles
lines = [q for q in lines if not q[3]]
print('線路', len(lines), '塔位', len(at), '略過', dict(skipped))

# ---- 沒有標示電壓的線路：先看相接的線路，再依檔距 ----
real = lambda a, b: math.hypot(*(at[a] - at[b])) / scale[a]
span = [np.median([real(a, b) for a, b in zip(s, s[1:])]) for s, *_ in lines]
for _ in range(6):
    known = defaultdict(int)
    for s, lv, *_ in lines:
        if lv:
            for i in (s[0], s[-1]):
                known[i] = max(known[i], lv)
    for q, m in zip(lines, span):
        if q[1] is None and m > 110 and not ispole[q[0]].mean() > 0.5:
            near = [known[i] for i in (q[0][0], q[0][-1]) if known.get(i)]
            if near:
                q[1] = min(near)
for q, m in zip(lines, span):
    if q[1] is None:
        q[1] = 0 if ispole[q[0]].mean() > 0.5 or m < 110 else 1
    if q[2] is None:
        q[2] = [1, 1, 2, 2][q[1]]
    q[2] = max(1, min(2, round(q[2])))
print('電壓等級（公里）', {k: round(sum(sum(real(a, b) for a, b in zip(s, s[1:])) for s, lv, *_ in lines if lv == k) / 1000) for k in range(4)})

# ---- 水平距離只有實際的一半：檔距過短的塔、電桿抽掉，留下轉角與分歧處 ----
SPACING_M = [22.0, 55.0, 65.0, 75.0]    # 各電壓等級的最小檔距（遊戲公尺）
OFFSET_M = 4.0                          # 抽掉的塔位離新線路的最大偏移
uses = Counter(i for q in lines for i in set(q[0]))
before = sum(len(q[0]) for q in lines)


def offset(p, a, b):
    u = at[b] - at[a]
    n = math.hypot(*u)
    return abs(float(u[0] * (at[p] - at[a])[1] - u[1] * (at[p] - at[a])[0])) / n if n > 0.1 else 99.0


for q in lines:
    s, least = q[0], SPACING_M[q[1]]
    out, dropped = [s[0]], []
    for k in range(1, len(s) - 1):
        i, far = s[k], math.hypot(*(at[s[k]] - at[out[-1]]))
        last = k == len(s) - 2 and math.hypot(*(at[s[k]] - at[s[-1]])) < least * 0.6
        if uses[i] == 1 and (far < least or last) and all(offset(j, out[-1], s[k + 1]) < OFFSET_M for j in dropped + [i]):
            dropped.append(i)
            continue
        out.append(i)
        dropped = []
    q[0] = out + [s[-1]]
print('抽稀', before, '→', sum(len(q[0]) for q in lines))

# ---- 地形、場地與地表分類 ----


def sample(xy):
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        return np.fromfile(b).reshape(-1, 4)


# ---- 塔型與橫擔方向 ----
adj = defaultdict(list)         # 塔 → [(鄰塔, 電壓等級, 回線數)]
for s, lv, n, _ in lines:
    for a, b in zip(s, s[1:]):
        adj[a].append((b, lv, n))
        adj[b].append((a, lv, n))
N = len(at)
info = sample(at)
kind, head, tension = np.zeros(N, int), np.zeros(N), np.zeros(N, bool)
for i in range(N):
    e = adj[i]
    if not e:
        continue
    lv = max(v for _, v, _ in e)
    main = [q for q in e if q[1] == lv]
    n = max(q[2] for q in main)
    if len(main) > 2 and n < 2:
        n = 2
    urban = info[i, 3] == URBAN
    kind[i] = POLE if lv == 0 else L345 if lv == 3 else SINGLE if n < 2 else (M161 if urban else L161) if lv == 2 else (M69 if urban else L69)
    d = [(at[b] - at[i]) / max(1e-6, math.hypot(*(at[b] - at[i]))) for b, *_ in main]
    best, axis, cosine = 2.0, d[0], -1.0
    for a in range(len(d)):
        for b in range(a + 1, len(d)):
            c = float(d[a] @ d[b])
            if c < best:
                best, axis, cosine = c, d[a] - d[b], c
    # 橫擔垂直於線路；轉角處為兩側的角平分線
    head[i] = math.atan2(axis[0], -axis[1]) % math.pi
    turn = 180 - math.degrees(math.acos(max(-1, min(1, cosine)))) if len(d) > 1 else 180
    tension[i] = len(e) != 2 or turn > TENSION_DEG or len({v for _, v, _ in e}) > 1

# ---- 避開路面與水路：塔腳離邊緣至少 1 公尺 ----


def road_lines():
    for folder in ('v07', 'islands_v02'):
        M = json.load(open(os.path.join(OUT, 'roads', folder, 'manifest.json'), encoding='utf-8'))
        s = M['tile_size_m']
        for key in M['tiles']:
            ix, iz = map(int, key.split('_'))
            c = np.array([M['origin_x'] + (ix + .5) * s, M['origin_z'] + (iz + .5) * s])
            b = open(os.path.join(OUT, 'roads', folder, f'r_{key}.bin'), 'rb').read()
            n, o = struct.unpack_from('<I', b, 4)[0], 16
            for _ in range(n):
                k, m = b[o], struct.unpack_from('<H', b, o + 2)[0]
                if (k & 0x7f) in ROAD_W:
                    yield ROAD_W[k & 0x7f] / 2, c + np.frombuffer(b, '<i2', m * 2, o + 4).reshape(-1, 2) * M['unit_m']
                o += 4 + m * 4 + ((m * 2 + (2 if m % 2 else 0)) if k & 0x80 else 0)


pairs = [(w, p) for w, p in road_lines() if len(p) > 1]
half = np.array([w for w, _ in pairs])
geom = np.array([shapely.linestrings(p) for _, p in pairs])
tree = STRtree(geom)
foot = np.array(FOOT)[kind]


def gap(p, f):
    """塔腳與最近路面邊緣的距離"""
    j = tree.query(shapely.box(p[0] - 14, p[1] - 14, p[0] + 14, p[1] + 14))
    return min((shapely.distance(geom[j], shapely.points(p)) - half[j]).min() - f, 99) if len(j) else 99.0


moved = stuck = 0
hits = tree.query(shapely.box(at[:, 0] - 10, at[:, 1] - 10, at[:, 0] + 10, at[:, 1] + 10))
for i in np.unique(hits[0]):
    g0 = gap(at[i], foot[i])
    if g0 > 0.8 or not adj[i]:
        continue
    best, where = g0, at[i]
    for r in (2, 4, 6, 8, 10, 12, 15):
        for a in range(16):
            p = at[i] + r * np.array([math.cos(a * math.pi / 8), math.sin(a * math.pi / 8)])
            g = gap(p, foot[i])
            if g > best + 0.3:
                best, where = g, p
        if best > 0.8:
            break
    moved += where is not at[i]
    stuck += best <= 0
    at[i] = where
print('移到路旁', moved, '仍壓到路面', stuck)

# ---- 不放塔的位置，並在該處截斷線路 ----
info = sample(at)
ground = info[:, 0]
keep = (info[:, 2] < 0.5) & (ground + np.array(HEIGHT)[kind] + 6 < info[:, 1]) & (ground > -0.5)
runs = []
for s, lv, n, _ in lines:
    cur = []
    for i in s + [None]:
        if i is not None and keep[i]:
            cur.append(i)
            continue
        if len(cur) > 1:
            runs.append((cur, n))
        cur = []
print('場地內或進場面以上不放', int((~keep).sum()), '線段', len(runs))

# ---- 加高量：弧垂後離地不足的檔，兩端加高 ----
spans = sorted({(min(a, b), max(a, b)) for s, _ in runs for a, b in zip(s, s[1:])})
A, B = np.array(spans).T
length = np.hypot(*(at[A] - at[B]).T)
sag = np.minimum(SAG_PER_M2 * (length / scale[A]) ** 2, SAG_MAX * length)
low = np.array(LOW)[kind]
clear = np.minimum(np.array(CLEAR_M)[kind][A], np.array(CLEAR_M)[kind][B])
count = np.clip(np.ceil(length / 20).astype(int), 2, 60)
who = np.repeat(np.arange(len(A)), count - 1)
f = np.concatenate([np.arange(1, c) / c for c in count])
pts = at[A][who] * (1 - f)[:, None] + at[B][who] * f[:, None]
under = np.maximum(sample(pts)[:, 0], 0)
extra = np.zeros(N)
for _ in range(40):
    hang = (ground + low + extra)
    y = hang[A][who] * (1 - f) + hang[B][who] * f - 4 * sag[who] * f * (1 - f)
    need = under + clear[who] - y
    worst = np.zeros(len(A))
    np.maximum.at(worst, who, need)
    if worst.max() < 0.1:
        break
    pick = need > 0.05
    w = (1 - f) ** 2 + f ** 2
    push = np.zeros(N)
    np.maximum.at(push, A[who[pick]], (need * (1 - f) / w)[pick])
    np.maximum.at(push, B[who[pick]], (need * f / w)[pick])
    # 電桿最多加高 6 公尺
    extra = np.minimum(extra + push * 0.7, np.where(kind == POLE, 6, MAX_EXTRA_M))
extra = np.ceil(extra * 4) / 4
# 加高後仍碰到山頭的檔（多為跨越稜線、實際走隧道或地下的路段）不架線
bad = {spans[i] for i in np.nonzero(worst > 1.5)[0]}
cut = []
for s, n in runs:
    cur = [s[0]]
    for a, b in zip(s, s[1:]):
        if (min(a, b), max(a, b)) in bad:
            if len(cur) > 1:
                cut.append((cur, n))
            cur = []
        cur.append(b)
    if len(cur) > 1:
        cut.append((cur, n))
runs = cut
print('不架線的檔', len(bad), '加高 >0', int((extra > 0).sum()), '分位', np.percentile(extra[keep], [50, 75, 90, 99, 100]), '離地仍不足', int((worst > 1).sum()), '檔，最多', round(float(worst.max()), 1))
# 橫擔的 +X 端都在行進方向的右側，單回線塔左右不對稱，電線才不會在兩塔之間交叉
flip = np.zeros(N, int) - 1
for s, _ in runs:
    for j, i in enumerate(s):
        if flip[i] < 0:
            d = at[s[min(j + 1, len(s) - 1)]] - at[s[max(j - 1, 0)]]
            flip[i] = int(math.cos(head[i]) * -d[1] + math.sin(head[i]) * d[0] < 0)
tension |= np.isin(np.arange(N), [i for s, _ in runs for i in (s[0], s[-1])])
flags = tension.astype(int) + 4 * np.maximum(flip, 0) + 2 * ((np.array(HEIGHT)[kind] + extra >= MARK_M) & (kind != POLE))

# ---- 輸出 ----
used = np.zeros(N, bool)
for s, _ in runs:
    used[s] = True
order = np.nonzero(used)[0]
cell = np.floor(at[order] / TILE_M).astype(int)
order = order[np.lexsort((at[order, 0], cell[:, 0], cell[:, 1]))]
cell = np.floor(at[order] / TILE_M).astype(int)
new = np.full(N, -1)
new[order] = np.arange(len(order))
keys, start = np.unique(cell[:, ::-1], axis=0, return_index=True)
size = np.diff(np.append(start, len(order)))
assert len(order) < 65536
out = [b'PW01', struct.pack('<III', len(keys), len(order), len(runs))]
out += [struct.pack('<hhI', int(k[1]), int(k[0]), int(n)) for k, n in zip(keys, size)]
rel = np.round((at[order] - (cell + 0.5) * TILE_M) / UNIT_M).astype('<i2')
rec = np.zeros(len(order), dtype=[('p', '<i2', 2), ('k', 'u1'), ('e', 'u1'), ('h', 'u1'), ('f', 'u1')])
rec['p'], rec['k'], rec['e'], rec['f'] = rel, kind[order], extra[order] * 4, flags[order]
rec['h'] = np.round(head[order] / math.pi * 256).astype(int) % 256
out.append(rec.tobytes())
for s, n in runs:
    out.append(struct.pack('<HBB', len(s), n, round(scale[s[0]] * 2)) + new[s].astype('<u2').tobytes())
path = os.path.join(OUT, 'power_v01.bin')
open(path, 'wb').write(b''.join(out))
print({NAMES[k]: int(v) for k, v in sorted(Counter(kind[order]).items())}, '耐張', int((flags[order] & 1).sum()), '紅白', int((flags[order] >> 1 & 1).sum()))
print('分塊', len(keys), '塔', len(order), '線', len(runs), '檔', len(spans), '總長', round(float((length / scale[A]).sum() / 1000)), 'km（實際）', os.path.getsize(path), 'bytes')
