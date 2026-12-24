#!/usr/bin/env python3
# 發電廠廠區的地形整平：輸出分塊 v08、總覽網格 v08、world_layout_v16.json
#
# 來源高程（Copernicus GLO-30）是含建物的地表高度，大型廠房與煤堆會在 50 公尺網格上形成 10～20 公尺的突起；
# 廠房改以模型呈現後，要先把這些突起移除，平台才不會被墊得過高。
#
# 用法（在 repo 根目錄執行）：
#   python3 -I tools/world/build_plant_ground_v01.py <來源 world 資料夾> <public/world>
#   <來源 world 資料夾>：build_dams_v01.py 的輸出（world_layout_v15.json、v07 分塊與 overview_v07.bin；git a9fe9f6）
# 須在 build_power_plants_v01.py ground 之後執行（讀取 data/plant_ground_v01.json）。
#
# 做法：
#   面積較大的廠區以形態學開運算（先取最小、再取最大，窗寬 250 公尺）去除突起，保留原有坡度；
#   面積較小的廠區整成單一高度（廠區內的 40 百分位數）。外圍 60 公尺漸變回原地形。
#   海面、沙灘、機場、港區，以及橋梁與隧道（道路分塊中帶有高度的線）旁的格點不變：橋面高度是依原地形離線計算的。
import json, os, struct, sys
import numpy as np
import scipy.ndimage as ndi
import shapely

SRC, OUT = sys.argv[1:3]
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
SEA, BEACH, AIRPORT, PORT = 0, 1, 7, 8
INNER_M, BLEND_M = 28.0, 60.0
SMALL_M2 = 24000.0
DECK_M = 72.0                       # 大於一格的對角線，橋面下的地形才完全不變
RAISE_M, CUT_M = 4.0, 18.0          # 墊高與挖低的上限：超過的多半是山坡，不是建物造成的突起
enc = lambda a: np.clip(np.round((a + 100.0) * 10.0), 0, 65535).astype('<u2')
dec = lambda a: a.astype(np.float32) / 10 - 100

L = json.load(open(os.path.join(SRC, 'world_layout_v15.json'), encoding='utf-8'))
T = L['terrain']['tiles']
n, N = T['samples'], T['samples'] - 1
rows, cols = T['tile_rows'] * N + 1, T['tile_cols'] * N + 1
X0, Z0, SP = T['origin_x'], T['origin_z'], T['tile_size_m'] / N
h = np.full((rows, cols), -60, np.float32)
c = np.zeros((rows, cols), np.uint8)
cells = lambda key: tuple(slice(i * N, i * N + n) for i in map(int, reversed(key.split('_'))))
for key in T['available']:
    raw = open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read()
    h[cells(key)] = dec(np.frombuffer(raw, '<u2', n * n).reshape(n, n))
    c[cells(key)] = np.frombuffer(raw, np.uint8, n * n, n * n * 2).reshape(n, n)
h0 = h.copy()


def decks():
    folder = os.path.join(OUT, 'roads', 'v06')
    M = json.load(open(os.path.join(folder, 'manifest.json'), encoding='utf-8'))
    for key in M['tiles']:
        o0 = [M[k] + (int(i) + .5) * M['tile_size_m'] for k, i in zip(('origin_x', 'origin_z'), key.split('_'))]
        b = open(os.path.join(folder, f'r_{key}.bin'), 'rb').read()
        o = 16
        for _ in range(struct.unpack_from('<I', b, 4)[0]):
            k, m = b[o], struct.unpack_from('<H', b, o + 2)[0]
            if k & 0x80 and m > 1:
                yield shapely.linestrings(o0 + np.frombuffer(b, '<i2', m * 2, o + 4).reshape(-1, 2) * M['unit_m'])
            o += 4 + m * 4 + ((m * 2 + (2 if m % 2 else 0)) if k & 0x80 else 0)


bridges = shapely.STRtree(list(decks()))
for plant in json.load(open(os.path.join(DATA, 'plant_ground_v01.json'), encoding='utf-8')):
    core = shapely.union_all([shapely.Polygon(r).buffer(0) for r in plant['rings']])
    x0, z0, x1, z1 = core.buffer(400).bounds
    a, b = max(0, int((x0 - X0) / SP)), min(cols, int((x1 - X0) / SP) + 2)
    e, d = max(0, int((z0 - Z0) / SP)), min(rows, int((z1 - Z0) / SP) + 2)
    gx, gz = np.meshgrid(X0 + np.arange(a, b) * SP, Z0 + np.arange(e, d) * SP)
    s = (slice(e, d), slice(a, b))
    far = shapely.distance(core, shapely.points(gx, gz))
    old, cov = h[s], c[s]
    fixed = (cov == SEA) | (cov == BEACH) | (cov == AIRPORT) | (cov == PORT) | (old < 0.5)
    pts = shapely.points(gx, gz)
    fixed |= np.isin(np.arange(pts.size), bridges.query(pts.ravel(), predicate='dwithin', distance=DECK_M)[0]).reshape(pts.shape)
    near = (far < INNER_M) & ~fixed
    if not near.any():
        continue
    if core.area < SMALL_M2:
        flat = np.full_like(old, np.percentile(old[near], 40))
    else:
        disk = np.hypot(*np.mgrid[-2:3, -2:3]) < 2.5
        # 不列入的格點以大值代替，開運算才不會被海面拉低
        v = np.where(fixed, 1e4, old)
        low = ndi.minimum_filter(v, footprint=disk)
        low = np.where(low > 9e3, old, low)
        flat = np.minimum(ndi.maximum_filter(low, footprint=disk), old)
        # 平滑時只使用有效的格點
        w = ndi.gaussian_filter((~fixed).astype(np.float32), 1.0)
        flat = ndi.gaussian_filter(np.where(fixed, 0, flat), 1.0) / np.maximum(w, 1e-3)
    t = np.clip((far - INNER_M) / BLEND_M, 0, 1)
    t = t * t * (3 - 2 * t)
    new = np.where(fixed, old, np.clip(flat, old - CUT_M, old + RAISE_M) * (1 - t) + old * t)
    print(f"{plant['id']:11s} 面積 {core.area:7.0f} 原高度 {old[near].min():6.1f}～{old[near].max():6.1f} → {new[near].min():6.1f}～{new[near].max():6.1f}")
    h[s] = np.where(np.abs(new - old) > 0.05, new, old)

dst = os.path.join(OUT, 'v08', 'tiles')
os.makedirs(dst, exist_ok=True)
q = enc(h)
changed = []
for key in T['available']:
    s = cells(key)
    data = np.ascontiguousarray(q[s]).tobytes() + np.ascontiguousarray(c[s]).tobytes()
    if data != open(os.path.join(SRC, T['path'], f't_{key}.bin'), 'rb').read():
        changed.append(key)
    with open(os.path.join(dst, f't_{key}.bin'), 'wb') as f:
        f.write(data)
print('分塊', len(T['available']), '內容改變', len(changed), '格點', int((np.abs(h - h0) > 0.05).sum()))
O = L['terrain']['overview']
raw = open(os.path.join(SRC, O['file']), 'rb').read()
m = O['rows'] * O['cols']
ov = np.frombuffer(raw, '<u2', m).reshape(O['rows'], O['cols']).copy()
step = (rows - 1) // (O['rows'] - 1)
diff = (h != h0)[::step, ::step]
ov[diff] = q[::step, ::step][diff]
with open(os.path.join(OUT, 'overview_v08.bin'), 'wb') as f:
    f.write(ov.tobytes() + raw[m * 2:])
L['version'] = 'world_layout_v16'
T['path'] = 'v08/tiles/'
O['file'] = 'overview_v08.bin'
L['source']['plants'] = '發電廠廠區範圍：Overture Maps release 2026-12-16.0 base/infrastructure（OpenStreetMap 衍生，ODbL-1.0）；整平後的高度為推估值（tools/world/build_plant_ground_v01.py）'
with open(os.path.join(OUT, 'world_layout_v16.json'), 'w', encoding='utf-8') as f:
    json.dump(L, f, ensure_ascii=False, indent=1)
