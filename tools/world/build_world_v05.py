# 世界資料 v05（世界地圖計畫 W4）：在 v04 上加入兩座試作虛構主題島（風車島、藍灣島）
#
# 用法：python3 -I build_world_v05.py <world_dir> [preview_dir]
#   需要：numpy（不需外部地理資料；島嶼地形全部由本腳本以固定亂數種子產生，可重現）
#   <world_dir>：public/world（讀 world_layout_v04.json；輸出 world_layout_v05.json、region_isl_*_v01.bin）
#   [preview_dir]：選填，輸出兩座島的地表分類預覽圖（不放進 public/world）
#
# 規則：
#   1. v04 的分塊、金門與澎湖區域完全不動（資料升版不原地修改）；v05 只新增島嶼區域、機場與配置。
#   2. 島嶼為虛構地形（fictional: true），區域內部 1:1；海岸線由設計形狀＋雜訊產生，跑道範圍壓平。
#   3. 建物配置（islands[].placements）引用 island_kit.glb 的元件名稱；遊戲端依地形高度放置。
#   4. 位置依計畫三初步配置，並檢查與金門、澎湖、台灣本島與主要航線保持距離（見 docs/world-v05.md）。
import json, math, os, sys
import numpy as np

WORLD = sys.argv[1]
PREVIEW = sys.argv[2] if len(sys.argv) > 2 else None
L = json.load(open(os.path.join(WORLD, 'world_layout_v04.json'), encoding='utf-8'))
SP = 50.0

def blur(a, k):
    p = np.pad(a, k, mode='edge'); s = p.cumsum(0).cumsum(1); s = np.pad(s, ((1, 0), (1, 0)))
    n = 2 * k + 1; return (s[n:, n:] - s[:-n, n:] - s[n:, :-n] + s[:-n, :-n]) / (n * n)

def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

def papi_for(apt):
    """ICAO 一般配置暫定值（與 build_world_v04.py 相同規則）：跑道頭內 300 m、跑道左側、4 燈間距 9 m、3°"""
    out = []
    for k, rwy in enumerate(apt['designators']):
        hd = apt['heading_deg'] if k == 0 else (apt['heading_deg'] + 180) % 360
        t = math.radians(hd); fx, fz = math.sin(t), -math.cos(t); lx, lz = fz, -fx
        thx, thz = apt['x'] - fx * apt['length_m'] / 2, apt['z'] - fz * apt['length_m'] / 2
        px, pz = thx + fx * 300, thz + fz * 300
        W = apt['width_m']
        units = [{'id': i + 1, 'x': round(px + lx * (W / 2 + 15 + (3 - i) * 9), 2), 'z': round(pz + lz * (W / 2 + 15 + (3 - i) * 9), 2)} for i in range(4)]
        out.append({'airport': apt['id'], 'runway': rwy, 'x': round((units[1]['x'] + units[2]['x']) / 2, 2),
                    'z': round((units[1]['z'] + units[2]['z']) / 2, 2), 'y': round(apt['elevation_m'] + 0.5, 2),
                    'approach_heading_deg': round(hd, 1), 'glide_deg': 3.0, 'units': units})
    return out

def designators(hdg):
    a = round(hdg / 10) % 36 or 36; b = round(((hdg + 180) % 360) / 10) % 36 or 36
    return [f'{a:02d}', f'{b:02d}']

class Island:
    """島嶼網格：本地座標 u＝沿跑道航向、v＝航向右側；遊戲座標 x 東、z 南"""
    def __init__(self, ident, cx, cz, hdg, half_extent, seed):
        self.id, self.cx, self.cz, self.hdg = ident, cx, cz, hdg
        t = math.radians(hdg); self.fx, self.fz = math.sin(t), -math.cos(t)    # 前方
        self.rx, self.rz = -self.fz, self.fx                                   # 右方
        self.rng = np.random.default_rng(seed)
        self.X0 = math.floor((cx - half_extent) / SP) * SP; self.Z0 = math.floor((cz - half_extent) / SP) * SP
        self.n = int(2 * half_extent / SP) + 1
        xs = self.X0 + np.arange(self.n) * SP; zs = self.Z0 + np.arange(self.n) * SP
        self.X, self.Z = np.meshgrid(xs, zs)
        dx, dz = self.X - cx, self.Z - cz
        self.U = dx * self.fx + dz * self.fz; self.V = dx * self.rx + dz * self.rz
    def game(self, u, v): return (self.cx + u * self.fx + v * self.rx, self.cz + u * self.fz + v * self.rz)
    def local(self, x, z):
        dx, dz = x - self.cx, z - self.cz; return (dx * self.fx + dz * self.fz, dx * self.rx + dz * self.rz)
    def noise(self, k):
        a = blur(self.rng.random(self.U.shape), k); return (a - a.min()) / (a.max() - a.min()) - 0.5
    def at(self, arr, x, z):
        j = int(round((x - self.X0) / SP)); i = int(round((z - self.Z0) / SP))
        if not (0 <= i < self.n and 0 <= j < self.n): return None
        return arr[i, j]
    def height(self, x, z):
        fx = (x - self.X0) / SP; fz = (z - self.Z0) / SP
        j = min(max(int(fx), 0), self.n - 2); i = min(max(int(fz), 0), self.n - 2); u = fx - j; v = fz - i
        h = self.h
        return float(h[i, j] * (1 - u) * (1 - v) + h[i, j + 1] * u * (1 - v) + h[i + 1, j] * (1 - u) * v + h[i + 1, j + 1] * u * v)

def finish(isl, land_shape, land_h, rwy_v, rwy_len, elev, site_cross, sea_depth=40.0):
    """land_shape：>0 為陸地的連續場；land_h：陸地高度；跑道中心 (0, rwy_v)，沿 u 軸"""
    land = (land_shape > 0).astype(np.float64)
    land = (blur(land, 1) > 0.5).astype(np.float64)
    lb = blur(land, 16)
    h = np.where(land > 0.5, np.maximum(land_h, 0.8), -2 - sea_depth * (1 - lb) ** 1.4)
    h = np.where(land > 0.5, h, np.minimum(h, -1.5))
    # 跑道與場站壓平（cross＝航向右側為正）
    ra = np.abs(isl.U) - (rwy_len / 2 + 350)
    across = isl.V - rwy_v
    rc = np.maximum(site_cross[0] - across, across - site_cross[1])
    dist = np.maximum(np.maximum(ra, rc), 0)
    f = smoothstep(0, 1, 1 - dist / 350.0)
    h = h * (1 - f) + elev * f
    land = np.maximum(land, (f > 0.5).astype(np.float64))
    isl.h, isl.land, isl.apt = h, land, np.maximum(ra, rc) < 0
    isl.site_cross, isl.rwy_v, isl.rwy_len, isl.elev = site_cross, rwy_v, rwy_len, elev
    return h, land, lb

def airport_entry(isl, ident, name, short, width, extra):
    x, z = isl.game(0, isl.rwy_v)
    return {'id': ident, 'x': round(x, 1), 'z': round(z, 1), 'heading_deg': float(isl.hdg), 'length_m': isl.rwy_len,
            'width_m': width, 'elevation_m': isl.elev, 'designators': designators(isl.hdg), 'region': isl.id,
            'name': name, 'short_name': short, 'fictional': True,
            'site': {'cross': list(isl.site_cross), 'along': [-(isl.rwy_len / 2 + 350), isl.rwy_len / 2 + 350], 'flatten': False}, **extra}

# =============================================================================
# 1. 風車島（荷蘭風，平坦圩田；計畫三：約 6 × 4 km、跑道 2,200 m）
# =============================================================================
W = Island('isl_windmill', -62000.0, 30000.0, 75.0, 5500.0, 20261219)
nW = W.noise(6) * 260 + W.noise(2) * 60
shape_w = 1 - (np.abs(W.U / 3200.0) ** 3 + np.abs((W.V - 150) / 2050.0) ** 3) ** (1 / 3) + nW / 3200.0
coast_d = np.clip(shape_w, 0, None) * 2600                        # 約略離岸距離（m）
dike = smoothstep(20, 90, coast_d) * (1 - smoothstep(110, 200, coast_d))
polder = 1.6 + W.noise(8) * 1.6 + W.noise(3) * 0.6
land_h_w = np.where(coast_d < 40, 0.9 + coast_d / 40 * 1.5, polder + dike * 3.6)
hW, landW, lbW = finish(W, shape_w, land_h_w, rwy_v=-750.0, rwy_len=2200, elev=3.0, site_cross=(-130.0, 520.0), sea_depth=30.0)
# 運河：島內兩條直線（沿 u 與 v），水面略低於海平面以上 0.2 m，由 ISL_Common_Canal 鋪水面
lcW = np.full(hW.shape, 2, np.uint8)                              # 2 農田（圩田）
lcW[(landW > 0.5) & (coast_d < 90)] = 1                           # 1 海岸、堤外沙地
nfor = W.noise(5)
lcW[(landW > 0.5) & (nfor > 0.28) & (lbW > 0.95)] = 4            # 4 防風林
lcW[W.apt] = 7
lcW[landW < 0.5] = 0

# =============================================================================
# 2. 藍灣島（地中海風，丘陵與南側海灣；計畫三：約 5 × 4 km、跑道 2,000 m）
# =============================================================================
B = Island('isl_bluebay', -75000.0, 55000.0, 110.0, 5000.0, 20261220)
nB = B.noise(6) * 300 + B.noise(2) * 80
shape_b = 1 - np.hypot(B.U / 3000.0, (B.V - 100) / 2150.0) + nB / 3000.0
BAY_U, BAY_V, BAY_R = -450.0, 2300.0, 900.0
bay = 1 - np.hypot((B.U - BAY_U) / BAY_R, (B.V - BAY_V) / (BAY_R * 1.05))      # 南側（航向右側）海灣
shape_b = np.minimum(shape_b, -bay * 0.8 + 0.02 * (bay < 0))
coast_b = np.clip(shape_b, 0, None) * 2400
hill = 175 * np.exp(-(((B.U - 500) / 950.0) ** 2 + ((B.V - 650) / 700.0) ** 2))
hill2 = 95 * np.exp(-(((B.U + 1900) / 700.0) ** 2 + ((B.V - 150) / 650.0) ** 2))
cliff = smoothstep(0, 260, coast_b)
land_h_b = 1.2 + cliff * (6 + 14 * smoothstep(200, 900, coast_b)) + (hill + hill2) * smoothstep(40, 400, coast_b) + B.noise(3) * 6 * cliff
hB, landB, lbB = finish(B, shape_b, land_h_b, rwy_v=-700.0, rwy_len=2000, elev=22.0, site_cross=(-130.0, 520.0), sea_depth=45.0)
gzz, gxx = np.gradient(hB, SP); slopeB = np.hypot(gxx, gzz)
lcB = np.full(hB.shape, 2, np.uint8)                              # 2 旱作、草地
nb2 = B.noise(4)
lcB[(landB > 0.5) & ((slopeB > 0.16) | (nb2 > 0.22))] = 4         # 4 灌叢（地中海馬奎斯植被，以森林色呈現）
lcB[(landB > 0.5) & (hB > 120)] = 5                               # 5 裸岩高地
lcB[(landB > 0.5) & (coast_b < 110) & (hB < 6)] = 1               # 1 海灘
lcB[B.apt] = 7
lcB[landB < 0.5] = 0

# =============================================================================
# 3. 建物配置（island_kit 元件；on＝ground 依地形高度、sea 放在海平面）
# =============================================================================
def placer(isl, lc):
    used = []
    gz, gx = np.gradient(isl.h, SP); slope = np.hypot(gx, gz)
    def ok(x, z, r, max_slope=0.12, min_h=1.2, allow_apt=False):
        u, v = isl.local(x, z)
        if not allow_apt and abs(u) < isl.rwy_len / 2 + 450 and isl.site_cross[0] - 120 < v - isl.rwy_v < isl.site_cross[1] + 120:
            return False
        # 跑道延長線（進場走廊 3 km、寬 ±250 m）不放建物
        if abs(v - isl.rwy_v) < 250 and abs(u) < isl.rwy_len / 2 + 3000: return False
        for k in range(8):
            a = 2 * math.pi * k / 8
            px, pz = x + math.cos(a) * r, z + math.sin(a) * r
            hh = isl.at(isl.h, px, pz)
            if hh is None or hh < min_h: return False
        if isl.at(slope, x, z) > max_slope: return False
        for (ux, uz, ur) in used:
            if math.hypot(ux - x, uz - z) < ur + r: return False
        return True
    def add(lst, part, x, z, rot, r, on='ground'):
        used.append((x, z, r)); lst.append({'part': part, 'x': round(x, 1), 'z': round(z, 1), 'rot_deg': round(math.degrees(rot) % 360, 1), 'on': on})
    def scatter(lst, part, n, area, r, rng, tries=4000, **kw):
        placed = 0
        for _ in range(tries):
            if placed >= n: break
            u = rng.uniform(*area[0]); v = rng.uniform(*area[1]); x, z = isl.game(u, v)
            if ok(x, z, r, **kw):
                add(lst, part, x, z, rng.uniform(0, 2 * math.pi), r); placed += 1
        return placed
    return ok, add, scatter, used

rngW = np.random.default_rng(1)
plW = []
okW, addW, scatW, usedW = placer(W, lcW)
# rot_deg：繞 Y 軸旋轉（three.js），0 時元件正面朝 +Z（南）；正面朝 (dx, dz) 時 rot = atan2(dx, dz)
def toward(dx, dz): return math.atan2(dx, dz)
def along_u(isl): return toward(isl.fx, isl.fz)
def along_v(isl, sign=1.0): return toward(isl.rx * sign, isl.rz * sign)
WIND_FACE = toward(1.0, -1.0)                                      # 風車正面朝東北（東北季風）
# 港口與小鎮：島南岸（右側）中段
# 運河兩岸各一排：北岸面向運河（朝南）、南岸背向（朝北），沿 u 方向錯落
for u in range(-480, 300, 110):
    for v, sign in ((1185 + (u // 110 % 2) * 20, 1.0), (1560 - (u // 110 % 2) * 15, -1.0)):
        x, z = W.game(u, v)
        if okW(x, z, 16): addW(plW, 'ISL_NL_Canal_Row', x, z, along_v(W, sign), 16)
cx_, cz_ = W.game(-60, 1380)
addW(plW, 'ISL_Common_Canal', cx_, cz_, along_v(W), 1, on='canal')
for u in (-900, 600):
    x, z = W.game(u, 400); addW(plW, 'ISL_Common_Canal', x, z, along_u(W), 1, on='canal')
# 稜堡（東端海岸）
for u, v in ((2250, 500), (2100, 700), (2350, 300)):
    x, z = W.game(u, v)
    if okW(x, z, 62):
        addW(plW, 'ISL_NL_Fort', x, z, along_u(W), 62); break
# 風車：沿南北兩側堤岸一排，跑道兩端保持距離
mills = 0
for u in np.linspace(-2600, 2600, 18):
    for v in (1650, -1500, 1500, -1350):
        x, z = W.game(u, v)
        if mills < 7 and okW(x, z, 26, max_slope=0.2):
            addW(plW, 'ISL_NL_Windmill', x, z, WIND_FACE, 26); mills += 1; break
# 農舍與鬱金香田（圩田中央）
scatW(plW, 'ISL_NL_TulipField', 8, ((-2400, 2200), (-200, 1000)), 70, rngW)
for p in plW:
    if p['part'] == 'ISL_NL_TulipField': p['rot_deg'] = round(math.degrees(along_u(W) + rngW.choice([0.0, math.pi / 2])) % 360, 1)
scatW(plW, 'ISL_NL_Farmhouse', 8, ((-2600, 2600), (-300, 1500)), 22, rngW)
scatW(plW, 'ISL_Tree_Broadleaf', 70, ((-2900, 2900), (-1800, 1900)), 6, rngW, max_slope=0.3)
# 海上：棧橋與小船（港口外）
x, z = W.game(-40, 1720); addW(plW, 'ISL_Common_Pier', x, z, along_v(W), 1, on='sea')
for k, (u, v) in enumerate([(-160, 1900), (120, 1860), (300, 2050)]):
    # 由預定點往外海推，直到水深 2 m 以上（避免小船擱在岸上）
    for dv in range(0, 1200, 20):
        x, z = W.game(u, v + dv)
        hh = W.at(W.h, x, z)
        if hh is None or hh < -2.0: break
    addW(plW, 'ISL_Common_Boat_Sail', x, z, rngW.uniform(0, 6.28), 1, on='sea')
x, z = W.game(3050, 120)
for du in (0, -100, -200, -300):
    xx, zz = W.game(3050 + du, 150)
    if W.at(W.h, xx, zz) is not None and W.at(W.h, xx, zz) > 1.0:
        addW(plW, 'ISL_Common_Lighthouse', xx, zz, along_u(W), 8); break

rngB = np.random.default_rng(2)
plB = []
okB, addB, scatB, usedB = placer(B, lcB)
# 聚落：海灣北岸山坡（白屋群朝海灣）
bay_c = B.game(BAY_U, BAY_V)
for k in range(90):
    a = math.radians(188 + (k // 3) * 5.5); r = BAY_R + 180 + (k % 3) * 110
    u, v = BAY_U + math.cos(a) * r, BAY_V + math.sin(a) * r * 1.05
    x, z = B.game(u, v)
    if okB(x, z, 24, max_slope=0.3, min_h=3):
        addB(plB, 'ISL_GR_House_Cluster', x, z, toward(bay_c[0] - x, bay_c[1] - z), 24)   # 正面朝海灣
    if sum(p['part'] == 'ISL_GR_House_Cluster' for p in plB) >= 18: break
# 小禮拜堂：山頂一座、聚落邊一座
hx, hz = B.game(500, 650)
for d in range(0, 400, 40):
    if okB(hx + d, hz, 9, max_slope=0.35, min_h=3): addB(plB, 'ISL_GR_Chapel', hx + d, hz, rngB.uniform(0, 6.28), 9); break
scatB(plB, 'ISL_GR_Chapel', 1, ((-1600, 600), (1000, 1600)), 9, rngB, max_slope=0.3)
# 風車：沿山脊
mills = 0
for u in np.linspace(-1200, 1800, 14):
    x, z = B.game(u, 900 - 0.12 * u)
    if mills < 4 and okB(x, z, 10, max_slope=0.35, min_h=20):
        addB(plB, 'ISL_GR_Windmill', x, z, WIND_FACE, 10); mills += 1
# 港灣（海灣內，正面朝灣心）
for r in np.arange(200, BAY_R + 400, 10):      # 由灣心往北找第一個陸地格，碼頭原點放在岸線上
    u, v = BAY_U, BAY_V - r
    x, z = B.game(u, v)
    hh = B.at(B.h, x, z)
    if hh is not None and hh > 0.5:
        x, z = B.game(u, v + 15)
        addB(plB, 'ISL_GR_Harbor', x, z, toward(bay_c[0] - x, bay_c[1] - z), 40, on='sea'); break
for k in range(6):
    a = rngB.uniform(0, 6.28); r = rngB.uniform(150, BAY_R - 250)
    x, z = B.game(BAY_U + math.cos(a) * r, BAY_V + math.sin(a) * r)
    hh = B.at(B.h, x, z)
    if hh is not None and hh < -3:
        addB(plB, 'ISL_Common_Boat_Fishing' if k % 2 else 'ISL_Common_Boat_Sail', x, z, rngB.uniform(0, 6.28), 1, on='sea')
# 燈塔：海灣東側岬角
for k in range(40):
    a = math.radians(330 + k * 2); r = BAY_R + 250 - k * 8
    x, z = B.game(BAY_U + math.cos(a) * r, BAY_V + math.sin(a) * r)
    if okB(x, z, 7, max_slope=0.5, min_h=4):
        addB(plB, 'ISL_Common_Lighthouse', x, z, rngB.uniform(0, 6.28), 7); break
scatB(plB, 'ISL_Tree_Broadleaf', 36, ((-2700, 2700), (-1600, 1900)), 6, rngB, max_slope=0.45)
scatB(plB, 'ISL_Tree_Palm', 14, ((-1800, 700), (1000, 1500)), 6, rngB, max_slope=0.45)

# =============================================================================
# 4. 寫出區域檔與 world_layout_v05.json
# =============================================================================
def write_region(isl, lc, name, theme):
    enc = np.clip(np.round((isl.h + 100.0) * 10.0), 0, 65535).astype('<u2')
    hf, cf = f'region_{isl.id}_height_v01.bin', f'region_{isl.id}_landcover_v01.bin'
    enc.tofile(os.path.join(WORLD, hf)); lc.tofile(os.path.join(WORLD, cf))
    return {'id': isl.id, 'name': name, 'version': f'region_{isl.id}_v01', 'generated': '2026-12-19', 'fictional': True, 'theme': theme,
            'grid': {'origin_x': isl.X0, 'origin_z': isl.Z0, 'spacing_m': SP, 'cols': isl.n, 'rows': isl.n},
            'height_file': hf, 'landcover_file': cf,
            'projection': {'anchor_game_x': isl.cx, 'anchor_game_z': isl.cz, 'horizontal_scale': 1.0, 'vertical_scale': 1.0,
                           'note': '虛構島嶼：地形由 tools/world/build_world_v05.py 程序化產生，非真實地理'},
            'source': {'dem': '程序化產生（虛構島嶼，無外部資料）', 'attribution': ''}}

regW = write_region(W, lcW, '風車島', 'NL'); regB = write_region(B, lcB, '藍灣島', 'GR')
apW = airport_entry(W, 'windmill', '風車島機場', '風車島', 45, {'taxiway_side': 1})
apB = airport_entry(B, 'bluebay', '藍灣島機場', '藍灣島', 45, {'taxiway_side': 1})

def island_entry(isl, reg, ap, theme, name, placements, desc):
    land_cells = int((isl.land > 0.5).sum())
    return {'id': isl.id, 'name': name, 'theme': theme, 'fictional': True, 'region': reg['id'], 'airport': ap['id'],
            'x': isl.cx, 'z': isl.cz, 'radius_m': round(math.sqrt(land_cells * SP * SP / math.pi) * 1.6, 0),
            'kit': 'island_kit.glb', 'description': desc, 'placements': placements}

islands = [
    island_entry(W, regW, apW, 'NL', '風車島', plW, '荷蘭風：風車群、運河屋、紅磚稜堡、鬱金香田（呼應台灣荷蘭時期歷史）'),
    island_entry(B, regB, apB, 'GR', '藍灣島', plB, '地中海風：白牆藍頂聚落、海灣港口、山脊風車、燈塔'),
]
L['version'] = 'world_v05'
L['generated'] = '2026-12-19'
L['airports'] = [a for a in L['airports'] if a['id'] not in ('windmill', 'bluebay')] + [apW, apB]
L['papi'] = [p for p in L['papi'] if p['airport'] not in ('windmill', 'bluebay')] + papi_for(apW) + papi_for(apB)
L['regions'] = [g for g in L['regions'] if g['id'] not in (regW['id'], regB['id'])] + [regW, regB]
L['sound_zones'] = [z for z in L['sound_zones'] if z['id'] not in ('airport_windmill', 'airport_bluebay')] + [
    {'id': 'airport_windmill', 'type': 'airport', 'x': apW['x'], 'z': apW['z'], 'radius_m': 1500, 'region': regW['id']},
    {'id': 'airport_bluebay', 'type': 'airport', 'x': apB['x'], 'z': apB['z'], 'radius_m': 1500, 'region': regB['id']}]
L['islands'] = islands
L['source']['w4'] = '風車島、藍灣島為虛構島嶼：地形、跑道與建物配置由 tools/world/build_world_v05.py 程序化產生（無外部資料）'
json.dump(L, open(os.path.join(WORLD, 'world_layout_v05.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

if PREVIEW:
    from PIL import Image
    pal = {0: (51, 107, 158), 1: (217, 204, 158), 2: (160, 170, 100), 3: (158, 153, 148), 4: (70, 110, 60), 5: (150, 140, 120), 7: (40, 40, 40)}
    for isl, lc in ((W, lcW), (B, lcB)):
        rgb = np.zeros(isl.h.shape + (3,), np.float64)
        for k, v in pal.items(): rgb[lc == k] = v
        shade = np.clip(1 + np.gradient(isl.h, axis=1) * 0.04, 0.7, 1.3)[..., None]
        img = np.clip(rgb * shade, 0, 255).astype(np.uint8)
        for p in (plW if isl is W else plB):
            j = int((p['x'] - isl.X0) / SP); i = int((p['z'] - isl.Z0) / SP)
            if 0 <= i < isl.n and 0 <= j < isl.n: img[max(0, i - 1):i + 2, max(0, j - 1):j + 2] = (230, 40, 40)
        Image.fromarray(img).resize((isl.n * 3, isl.n * 3), Image.NEAREST).save(os.path.join(PREVIEW, f'{isl.id}_preview_v01.png'))

def count(pl):
    out = {}
    for p in pl: out[p['part']] = out.get(p['part'], 0) + 1
    return out
print('W4', json.dumps({'windmill': {'airport': apW, 'h': [float(hW.min()), float(hW.max())], 'parts': count(plW)},
                        'bluebay': {'airport': apB, 'h': [float(hB.min()), float(hB.max())], 'parts': count(plB)}}, ensure_ascii=False))
