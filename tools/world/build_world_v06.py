# 世界資料 v06（世界地圖計畫 W4 續）：在 v05 上加入其餘 6 座虛構主題島（無跑道）
#
# 用法：python3 -I build_world_v06.py <world_dir> [preview_dir]
#   需要：numpy（不需外部地理資料；地形全部以固定亂數種子程序化產生，可重現）
#   <world_dir>：public/world（讀 world_layout_v05.json；輸出 world_layout_v06.json、region_isl_*_v01.bin）
#   [preview_dir]：選填，輸出各島地表分類預覽圖（不放進 public/world）
#
# 規則：
#   1. v05 的內容（含風車島、藍灣島）完全不動（資料升版不原地修改）；v06 只新增 6 個島嶼區域與配置。
#   2. 島嶼為虛構地形（fictional: true），區域內部 1:1；6 座島都不設跑道（計畫 D7：只有試作兩島有跑道）。
#   3. 建物配置（islands[].placements）引用 island_kit.glb 的元件名稱；遊戲端依地形高度放置。
#   4. 位置與既有機場保持 20 km 以上、與台灣本島海岸保持約 12 km 以上，不擋既有任務航線的五邊（見 docs/world-v06.md）。
#   5. 宗教風格造型（穹頂大廳、細高塔、層疊尖塔、五重塔、海上門）只作為風景，不作為碰撞或任務目標。
import json, math, os, sys
import numpy as np

WORLD = sys.argv[1]
PREVIEW = sys.argv[2] if len(sys.argv) > 2 else None
L = json.load(open(os.path.join(WORLD, 'world_layout_v05.json'), encoding='utf-8'))
SP = 50.0
GENERATED = '2026-12-19'

def blur(a, k):
    p = np.pad(a, k, mode='edge'); s = p.cumsum(0).cumsum(1); s = np.pad(s, ((1, 0), (1, 0)))
    n = 2 * k + 1; return (s[n:, n:] - s[:-n, n:] - s[n:, :-n] + s[:-n, :-n]) / (n * n)

def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

def gauss(U, V, u0, v0, su, sv): return np.exp(-(((U - u0) / su) ** 2 + ((V - v0) / sv) ** 2))

# rot_deg：繞 Y 軸旋轉（three.js），0 時元件正面朝 +Z（南）；正面朝 (dx, dz) 時 rot = atan2(dx, dz)
def toward(dx, dz): return math.atan2(dx, dz)

class Island:
    """島嶼網格：本地座標 u＝沿 hdg 方向、v＝其右側；遊戲座標 x 東、z 南"""
    def __init__(self, ident, name, theme, cx, cz, hdg, half_extent, seed):
        self.id, self.name, self.theme, self.cx, self.cz = ident, name, theme, cx, cz
        t = math.radians(hdg); self.fx, self.fz = math.sin(t), -math.cos(t); self.rx, self.rz = -self.fz, self.fx
        self.rng = np.random.default_rng(seed)
        self.X0 = math.floor((cx - half_extent) / SP) * SP; self.Z0 = math.floor((cz - half_extent) / SP) * SP
        self.n = int(2 * half_extent / SP) + 1
        xs = self.X0 + np.arange(self.n) * SP; zs = self.Z0 + np.arange(self.n) * SP
        self.X, self.Z = np.meshgrid(xs, zs)
        dx, dz = self.X - cx, self.Z - cz
        self.U = dx * self.fx + dz * self.fz; self.V = dx * self.rx + dz * self.rz
        self.placements = []; self.used = []
    def game(self, u, v): return (self.cx + u * self.fx + v * self.rx, self.cz + u * self.fz + v * self.rz)
    def noise(self, k):
        a = blur(self.rng.random(self.U.shape), k); return (a - a.min()) / (a.max() - a.min()) - 0.5
    def at(self, arr, x, z):
        j = int(round((x - self.X0) / SP)); i = int(round((z - self.Z0) / SP))
        if not (0 <= i < self.n and 0 <= j < self.n): return None
        return arr[i, j]

    def height(self, x, z):
        """雙線性內插（與遊戲端 sampleTerrainHeight 相同），超出網格回傳 None"""
        fx = (x - self.X0) / SP; fz = (z - self.Z0) / SP
        if not (0 <= fx <= self.n - 1 and 0 <= fz <= self.n - 1): return None
        j = min(int(fx), self.n - 2); i = min(int(fz), self.n - 2); u = fx - j; v = fz - i
        h = self.h
        return float(h[i, j] * (1 - u) * (1 - v) + h[i, j + 1] * u * (1 - v) + h[i + 1, j] * (1 - u) * v + h[i + 1, j + 1] * u * v)

    def finish(self, shape, land_h, sea_depth=35.0):
        """shape：>0 為陸地的連續場；land_h：陸地高度"""
        land = (blur((shape > 0).astype(np.float64), 1) > 0.5).astype(np.float64)
        lb = blur(land, 14)
        h = np.where(land > 0.5, np.maximum(land_h, 0.8), -2 - sea_depth * (1 - lb) ** 1.4)
        self.h = np.where(land > 0.5, h, np.minimum(h, -1.5))
        self.land = land
        gz, gx = np.gradient(self.h, SP); self.slope = np.hypot(gx, gz)

    # ---- 配置 ----
    def ok(self, x, z, r, max_slope=0.15, min_h=1.2, max_h=1e9):
        for k in range(8):
            a = 2 * math.pi * k / 8
            hh = self.height(x + math.cos(a) * r, z + math.sin(a) * r)
            if hh is None or hh < min_h: return False
        hc = self.height(x, z)
        if hc is None or hc < min_h: return False
        if hc is None or hc > max_h or self.at(self.slope, x, z) > max_slope: return False
        return all(math.hypot(ux - x, uz - z) >= ur + r for (ux, uz, ur) in self.used)
    def add(self, part, x, z, rot, r, on='ground'):
        self.used.append((x, z, r))
        self.placements.append({'part': part, 'x': round(x, 1), 'z': round(z, 1), 'rot_deg': round(math.degrees(rot) % 360, 1), 'on': on})
    def scatter(self, part, n, area, r, tries=5000, face=None, **kw):
        placed = 0
        for _ in range(tries):
            if placed >= n: break
            u = self.rng.uniform(*area[0]); v = self.rng.uniform(*area[1]); x, z = self.game(u, v)
            if self.ok(x, z, r, **kw):
                rot = toward(face[0] - x, face[1] - z) if face else self.rng.uniform(0, 2 * math.pi)
                self.add(part, x, z, rot, r); placed += 1
        return placed
    def best(self, part, area, r, score, rot=None, **kw):
        """在 area 內挑 score 最高且可放置的格點"""
        cands = []
        for i in range(0, self.n, 2):
            for j in range(0, self.n, 2):
                u, v = self.U[i, j], self.V[i, j]
                if area[0][0] <= u <= area[0][1] and area[1][0] <= v <= area[1][1]:
                    cands.append((score(i, j), self.X[i, j], self.Z[i, j]))
        for _, x, z in sorted(cands, reverse=True):
            if self.ok(x, z, r, **kw):
                self.add(part, x, z, rot if rot is not None else self.rng.uniform(0, 2 * math.pi), r); return (x, z)
        return None
    def shore(self, u, v, du, dv, depth=0.3, step=10, limit=2500):
        """由 (u, v) 沿 (du, dv) 走到第一個水深 ≥ depth 的點；回傳 (x, z, 朝外方向) 或 None"""
        n = math.hypot(du, dv); du, dv = du / n, dv / n
        for s in range(0, limit, step):
            x, z = self.game(u + du * s, v + dv * s)
            hh = self.height(x, z)
            if hh is None: return None
            if hh <= -depth:
                ox, oz = self.game(u + du * (s + 100), v + dv * (s + 100))
                return x, z, toward(ox - x, oz - z)
        return None
    def sea_ring(self, part, n, r0, r1, min_depth=3.0, tries=400):
        """外海小船：島中心外 r0～r1 m、水深 ≥ min_depth"""
        placed = 0
        for _ in range(tries):
            if placed >= n: break
            a = self.rng.uniform(0, 2 * math.pi); rr = self.rng.uniform(r0, r1)
            x, z = self.cx + math.cos(a) * rr, self.cz + math.sin(a) * rr
            hh = self.height(x, z)
            if hh is not None and hh < -min_depth and all(math.hypot(ux - x, uz - z) >= ur + 40 for (ux, uz, ur) in self.used):
                self.add(part, x, z, self.rng.uniform(0, 2 * math.pi), 20, on='sea'); placed += 1
        return placed
    def lighthouse(self, part, u, v, r=8, min_h=2.0, max_slope=0.6):
        """燈塔：從指定方向的海岸點往內找第一個可放置點"""
        hit = self.shore(0, 0, u, v)
        if not hit: return False
        n = math.hypot(u, v)
        for back in range(40, 600, 20):
            x, z = hit[0] - u / n * back * self.fx - v / n * back * self.rx, hit[1] - u / n * back * self.fz - v / n * back * self.rz
            if self.ok(x, z, r, max_slope=max_slope, min_h=min_h):
                self.add(part, x, z, hit[2], r); return True
        return False

ISLANDS = []

# =============================================================================
# 1. 古堡島（英倫歐陸風，EU）：緩丘、城堡山、溪谷石橋、木構架村莊
# =============================================================================
E = Island('isl_castle', '古堡島', 'EU', -42000.0, 18000.0, 30.0, 3200.0, 20261221)
sh = 1 - np.hypot(E.U / 2400.0, E.V / 1750.0) + (E.noise(6) * 260 + E.noise(2) * 60) / 2400.0
cd = np.clip(sh, 0, None) * 2000
creek = np.exp(-((E.V - 0.25 * E.U - 350) / 70.0) ** 2) * smoothstep(-200, 300, E.U)      # 溪谷：東北向出海
land_h = 1.0 + smoothstep(0, 300, cd) * (6 + 18 * E.noise(5) + 10 * smoothstep(300, 1200, cd)) \
    + 72 * gauss(E.U, E.V, 900, -500, 420, 380) + 30 * gauss(E.U, E.V, -1100, -700, 600, 500)
land_h = land_h - creek * (land_h + 2.5)
E.finish(sh - creek * 0.6 * (E.U > 700), land_h)
lc = np.full(E.h.shape, 2, np.uint8)
lc[(E.land > 0.5) & ((E.noise(4) > 0.18) | (E.slope > 0.2))] = 4
lc[(E.land > 0.5) & (cd < 60) & (E.h < 4)] = 1
lc[(E.land > 0.5) & (gauss(E.U, E.V, -700, 500, 350, 300) > 0.5)] = 2                       # 聚落地面以農地色呈現（都市灰色在小島上過於突兀）
lc[E.land < 0.5] = 0
E.lc = lc
castle = E.best('ISL_EU_Castle', ((500, 1300), (-900, -100)), 48, lambda i, j: E.h[i, j] - 300 * E.slope[i, j], max_slope=0.22, min_h=20)
vx, vz = E.game(-700, 500)
E.best('ISL_EU_ClockTower', ((-800, -600), (400, 600)), 10, lambda i, j: -math.hypot(E.U[i, j] + 700, E.V[i, j] - 500), rot=toward(E.rx, E.rz))
for k in range(24):
    a = 2 * math.pi * k / 12 + (k // 12) * 0.26; rr = 120 + (k // 12) * 110
    x, z = E.game(-700 + math.cos(a) * rr, 500 + math.sin(a) * rr)
    if E.ok(x, z, 22, max_slope=0.16): E.add('ISL_EU_Cottage_Row', x, z, toward(vx - x, vz - z), 22)
# 石橋：跨溪（橋心在溪中央，水面高度）
for u in range(800, 1600, 50):
    v = 0.25 * u + 350
    x, z = E.game(u, v)
    hh = E.height(x, z)
    if hh is not None and hh < -0.5:
        E.add('ISL_EU_StoneBridge', x, z, toward(E.rx, E.rz), 25, on='sea'); break
E.scatter('ISL_Tree_Broadleaf', 50, ((-2300, 2300), (-1700, 1700)), 7, max_slope=0.35)
E.scatter('ISL_Tree_Conifer', 18, ((-2300, 2300), (-1700, 1700)), 6, max_slope=0.45, min_h=15)
E.lighthouse('ISL_Common_Lighthouse', -1, 0.4)
hit = E.shore(-700, 500, -0.2, 1)
if hit: E.add('ISL_Common_Pier', hit[0], hit[1], hit[2], 30, on='sea')
E.sea_ring('ISL_Common_Boat_Sail', 3, 2300, 3000)
E.desc = '英倫歐陸風：山丘古堡、鐘樓村莊、木構架農舍、溪口石拱橋'
ISLANDS.append(E)

# =============================================================================
# 2. 櫻嶼（日式風，JP）：中央森林山、南岸溫泉村、海上門、五重塔
# =============================================================================
J = Island('isl_sakura', '櫻嶼', 'JP', -48000.0, 47000.0, 120.0, 3000.0, 20261222)
sh = 1 - np.hypot(J.U / 2200.0, (J.V + 100) / 1600.0) + (J.noise(6) * 240 + J.noise(2) * 60) / 2200.0
cd = np.clip(sh, 0, None) * 1800
land_h = 1.2 + smoothstep(0, 200, cd) * (4 + 6 * J.noise(4)) + 150 * gauss(J.U, J.V, 200, -500, 900, 650) * smoothstep(60, 500, cd) \
    + 60 * gauss(J.U, J.V, -1300, -200, 450, 450) + 8 * J.noise(3) * smoothstep(100, 400, cd)
J.finish(sh, land_h)
lc = np.full(J.h.shape, 4, np.uint8)
lc[(J.land > 0.5) & (J.h < 14) & (J.V > 300)] = 2
lc[(J.land > 0.5) & (J.V > 650) & (J.h < 10) & (np.abs(J.U + 200) < 450)] = 2                       # 聚落地面以農地色呈現（都市灰色在小島上過於突兀）
lc[(J.land > 0.5) & (cd < 50) & (J.h < 3.5)] = 1
lc[J.land < 0.5] = 0
J.lc = lc
village = J.game(-200, 900)
for k in range(3):
    J.scatter('ISL_JP_Ryokan', 1, ((-650, 250), (650, 1150)), 24, face=J.game(-200, 2200), max_slope=0.2)
J.best('ISL_JP_Pagoda', ((-900, 600), (0, 700)), 12, lambda i, j: -abs(J.h[i, j] - 35) - 200 * J.slope[i, j], max_slope=0.25, min_h=15)
hit = J.shore(-200, 900, 0, 1, depth=1.5)
if hit:
    # 海上門：岸外約 60 m、水深約 1.5～4 m，正面朝岸
    x, z = hit[0] + 60 * J.rx, hit[1] + 60 * J.rz
    J.add('ISL_JP_SeaGate', x, z, toward(-J.rx, -J.rz), 12, on='sea')
hit = J.shore(400, 900, 0.3, 1)
if hit: J.add('ISL_Common_Pier', hit[0], hit[1], hit[2], 30, on='sea')
J.scatter('ISL_Tree_Cherry', 70, ((-1600, 1200), (-400, 1300)), 6, max_slope=0.4)
J.scatter('ISL_Tree_Conifer', 45, ((-2000, 2000), (-1500, 1200)), 6, max_slope=0.55, min_h=20)
J.lighthouse('ISL_Common_Lighthouse', 1, -0.2)
J.sea_ring('ISL_Common_Boat_Fishing', 4, 2000, 2800)
J.desc = '日式風：森林山、溫泉旅館村、海上門、五重塔、櫻花'
ISLANDS.append(J)

# =============================================================================
# 3. 峽灣島（北歐風，NO）：陡峭岩山、深入島內的峽灣、紅色木屋與船屋
# =============================================================================
N = Island('isl_fjord', '峽灣島', 'NO', 40000.0, -12000.0, 60.0, 3400.0, 20261223)
sh = 1 - np.hypot(N.U / 2600.0, N.V / 1800.0) + (N.noise(6) * 300 + N.noise(2) * 80) / 2600.0
fj = np.exp(-((N.V - 0.12 * N.U + 100) / (110 + 0.05 * np.clip(N.U, 0, None))) ** 2) * smoothstep(-900, -300, N.U)   # 由東北岸切入
sh = sh - fj * 1.2
cd = np.clip(sh, 0, None) * 2200
mount = 260 * gauss(N.U, N.V, -600, -800, 1100, 650) + 210 * gauss(N.U, N.V, 300, 900, 900, 600)
land_h = 1.5 + smoothstep(0, 120, cd) * 10 + mount * smoothstep(20, 350, cd) + 25 * N.noise(3) * smoothstep(50, 300, cd)
N.finish(sh, land_h, sea_depth=60.0)
lc = np.full(N.h.shape, 4, np.uint8)
lc[(N.land > 0.5) & ((N.h > 140) | (N.slope > 0.65))] = 5
lc[(N.land > 0.5) & (N.h < 12) & (N.slope < 0.12)] = 2
lc[N.land < 0.5] = 0
N.lc = lc
# 木屋：沿峽灣兩岸低處，面向水道
for u in np.linspace(-200, 2000, 24):
    for side in (-1, 1):
        for off in (150, 220, 300):
            vc = 0.12 * u - 100 + side * off
            x, z = N.game(u, vc)
            if N.ok(x, z, 22, max_slope=0.22, min_h=2.0, max_h=30):
                fx_, fz_ = N.game(u, 0.12 * u - 100); N.add('ISL_NO_Cabin_Row', x, z, toward(fx_ - x, fz_ - z), 22); break
    if sum(p['part'] == 'ISL_NO_Cabin_Row' for p in N.placements) >= 7: break
# 船屋：峽灣岸邊（原點在水線，正面朝水道）
for u in (300, 900, 1500):
    for side in (-1, 1):
        hit = N.shore(u, 0.12 * u - 100 + side * 450, 0, -side, depth=0.5)
        if hit and len([p for p in N.placements if p['part'] == 'ISL_NO_Boathouse']) < 4:
            N.add('ISL_NO_Boathouse', hit[0], hit[1], hit[2], 15, on='sea'); break
N.lighthouse('ISL_NO_Lighthouse', -1, 0.1, max_slope=1.2) or N.lighthouse('ISL_NO_Lighthouse', 0.2, -1, max_slope=1.2)
N.scatter('ISL_Tree_Conifer', 110, ((-2500, 2500), (-1700, 1700)), 6, max_slope=0.6, min_h=3, max_h=150)
N.sea_ring('ISL_Common_Boat_Fishing', 3, 2600, 3300)
N.desc = '北歐風：陡峭岩山、峽灣、紅色木屋群、臨水船屋、岩岬燈塔'
ISLANDS.append(N)

# =============================================================================
# 4. 椰影環礁（南太平洋風，SP）：環形低平沙洲、潟湖水上屋、椰林
# =============================================================================
S = Island('isl_atoll', '椰影環礁', 'SP', -66000.0, 128000.0, 20.0, 2600.0, 20261224)
R = np.hypot(S.U / 1.0, S.V / 0.82)
ring = 1 - np.abs(R - 1750 + S.noise(5) * 260) / (230 + 140 * S.noise(4))
gap = gauss(S.U, S.V, 1700, 300, 180, 220) + gauss(S.U, S.V, -900, -1300, 150, 200)      # 兩處水道
sh = ring - gap * 2
cd = np.clip(sh, 0, None) * 300
land_h = 0.9 + smoothstep(0, 120, cd) * 2.2 + S.noise(2) * 0.4
S.finish(sh, land_h, sea_depth=45.0)
lagoon = R < 1550
S.h = np.where((S.land < 0.5) & lagoon, np.maximum(S.h, -4.5 - 2 * smoothstep(1500, 0, R)), S.h)    # 潟湖較淺
gz, gx = np.gradient(S.h, SP); S.slope = np.hypot(gx, gz)
lc = np.full(S.h.shape, 1, np.uint8)
lc[(S.land > 0.5) & (cd > 90) & (S.noise(3) > -0.1)] = 4
lc[S.land < 0.5] = 0
S.lc = lc
# 水上屋：潟湖內、靠內岸，T 形棧道朝向岸邊
for a_deg in (200, 235, 270, 305):
    a = math.radians(a_deg)
    hit = S.shore(math.cos(a) * 1750, math.sin(a) * 1750 * 0.82, -math.cos(a), -math.sin(a), depth=2.0)
    if hit:
        x, z = hit[0] + (S.cx - hit[0]) * 0.06, hit[1] + (S.cz - hit[1]) * 0.06
        S.add('ISL_SP_Overwater_Bungalows', x, z, toward(hit[0] - x, hit[1] - z), 60, on='sea')
S.scatter('ISL_SP_Beach_Pavilion', 7, ((-2000, 2000), (-1700, 1700)), 10, max_slope=0.2, min_h=1.2)
for k in range(7):
    a = S.rng.uniform(0, 2 * math.pi); rr = S.rng.uniform(500, 1200)
    x, z = S.game(math.cos(a) * rr, math.sin(a) * rr * 0.82)
    if (S.height(x, z) or 0) < -2: S.add('ISL_SP_Outrigger', x, z, S.rng.uniform(0, 2 * math.pi), 10, on='sea')
S.scatter('ISL_Tree_Palm', 150, ((-2100, 2100), (-1800, 1800)), 5, max_slope=0.3, min_h=1.2)
S.best('ISL_Common_Lighthouse', ((-2200, 2200), (-2200, 2200)), 6, lambda i, j: -abs(S.U[i, j] - 1650) - abs(S.V[i, j] + 500), max_slope=0.4, min_h=1.0)   # 東側水道旁的沙洲
S.sea_ring('ISL_Common_Boat_Sail', 3, 2200, 2600)
S.desc = '南太平洋風：環形沙洲、潟湖水上屋、茅草涼亭、舷外浮桿獨木舟、椰林'
ISLANDS.append(S)

# =============================================================================
# 5. 金塔島（東南亞風，SEA）：丘陵梯田、山頭金色尖塔群、海灣高腳屋
# =============================================================================
T = Island('isl_spire', '金塔島', 'SEA', -72000.0, 108000.0, 150.0, 3000.0, 20261225)
sh = 1 - np.hypot(T.U / 2300.0, T.V / 1700.0) + (T.noise(6) * 260 + T.noise(2) * 60) / 2300.0
bay = 1 - np.hypot((T.U + 300) / 700.0, (T.V - 1650) / 650.0)
sh = np.minimum(sh, -bay * 0.7 + 0.02 * (bay < 0))
cd = np.clip(sh, 0, None) * 1900
land_h = 1.2 + smoothstep(0, 250, cd) * (5 + 8 * T.noise(4)) + 110 * gauss(T.U, T.V, 500, -300, 800, 650) * smoothstep(80, 450, cd) \
    + 45 * gauss(T.U, T.V, -900, 200, 380, 380)
T.finish(sh, land_h)
lc = np.full(T.h.shape, 4, np.uint8)
lc[(T.land > 0.5) & (T.h < 40) & (T.slope < 0.3) & (T.noise(4) > -0.15)] = 2
lc[(T.land > 0.5) & (cd < 60) & (T.h < 3.5)] = 1
lc[T.land < 0.5] = 0
T.lc = lc
T.best('ISL_SEA_Spire_Group', ((-1300, -500), (-200, 600)), 40, lambda i, j: T.h[i, j] - 400 * T.slope[i, j], max_slope=0.18, min_h=15)
# 高腳屋：海灣沿岸（原點在水線，棧道朝海）
for a_deg in range(200, 345, 18):
    a = math.radians(a_deg)
    u0, v0 = -300 + math.cos(a) * 1000, 1650 + math.sin(a) * 950
    hit = T.shore(u0, v0, -math.cos(a), -math.sin(a), depth=0.8)
    if hit and all(math.hypot(hit[0] - ux, hit[1] - uz) > 70 for (ux, uz, _) in T.used):
        T.add('ISL_SEA_StiltHouse_Row', hit[0], hit[1], hit[2], 30, on='sea')
T.scatter('ISL_SEA_Terraces', 10, ((-500, 1500), (-1300, 800)), 45, max_slope=0.32, min_h=12)
T.scatter('ISL_Tree_Palm', 60, ((-2200, 2200), (-1700, 1700)), 6, max_slope=0.35, max_h=30)
T.scatter('ISL_Tree_Broadleaf', 50, ((-2200, 2200), (-1700, 1700)), 7, max_slope=0.5, min_h=20)
T.lighthouse('ISL_Common_Lighthouse', 1, -0.3)
T.sea_ring('ISL_Common_Boat_Fishing', 4, 2200, 2900)
T.desc = '東南亞風：山頭金色層疊尖塔群、丘陵梯田、海灣高腳屋聚落'
ISLANDS.append(T)

# =============================================================================
# 6. 沙丘島（中東風，ME）：低矮沙丘、中央綠洲、穹頂大廳與土屋聚落
# =============================================================================
D = Island('isl_dune', '沙丘島', 'ME', -45000.0, 165000.0, 80.0, 2900.0, 20261226)
sh = 1 - np.hypot(D.U / 2200.0, D.V / 1500.0) + (D.noise(6) * 220 + D.noise(2) * 50) / 2200.0
cd = np.clip(sh, 0, None) * 1700
dunes = (np.sin((D.U * 0.6 + D.V) / 140.0 + D.noise(6) * 6) * 0.5 + 0.5) * 14 * smoothstep(150, 700, cd)
oasis = gauss(D.U, D.V, -200, 100, 260, 220)
land_h = 1.0 + smoothstep(0, 200, cd) * 5 + dunes * (1 - smoothstep(0.2, 0.6, oasis)) + 6 * D.noise(4) * smoothstep(100, 400, cd)
land_h = land_h * (1 - 0.6 * smoothstep(0.3, 0.9, oasis))
D.finish(sh, land_h, sea_depth=25.0)
lc = np.full(D.h.shape, 1, np.uint8)
lc[(D.land > 0.5) & (oasis > 0.35)] = 4
lc[(D.land > 0.5) & (gauss(D.U, D.V, 300, 500, 330, 260) > 0.5)] = 2                       # 聚落地面以農地色呈現（都市灰色在小島上過於突兀）
lc[D.land < 0.5] = 0
D.lc = lc
ox, oz = D.game(-200, 100)
D.best('ISL_ME_Oasis', ((-260, -140), (40, 160)), 30, lambda i, j: -math.hypot(D.U[i, j] + 200, D.V[i, j] - 100), rot=0.0, max_slope=0.3, min_h=1.0)
hall = D.best('ISL_ME_DomeHall', ((150, 500), (300, 650)), 30, lambda i, j: -D.slope[i, j] * 100 - math.hypot(D.U[i, j] - 300, D.V[i, j] - 450) / 200, rot=toward(ox - D.game(300, 450)[0], oz - D.game(300, 450)[1]), max_slope=0.2)
if hall:
    for du, dv in ((70, 0), (-70, 0)):
        x, z = hall[0] + du * D.fx + dv * D.rx, hall[1] + du * D.fz + dv * D.rz
        x, z = x + 45 * D.rx, z + 45 * D.rz
        if D.ok(x, z, 6, max_slope=0.3): D.add('ISL_ME_Tower', x, z, 0.0, 6)
D.scatter('ISL_ME_Courtyard_Houses', 14, ((-300, 900), (150, 900)), 26, face=(ox, oz), max_slope=0.2)
for k in range(36):
    a = 2 * math.pi * k / 36; rr = 120 + (k % 3) * 40
    x, z = D.game(-200 + math.cos(a) * rr, 100 + math.sin(a) * rr)
    if D.ok(x, z, 5, max_slope=0.35, min_h=0.9): D.add('ISL_Tree_Palm', x, z, D.rng.uniform(0, 6.28), 5)
hit = D.shore(300, 500, 0.2, 1)
if hit: D.add('ISL_Common_Pier', hit[0], hit[1], hit[2], 30, on='sea')
D.lighthouse('ISL_Common_Lighthouse', 1, 0)
D.sea_ring('ISL_Common_Boat_Sail', 3, 2000, 2700)
D.desc = '中東風：沙丘、綠洲水池與椰棗、穹頂大廳、捕風塔土屋聚落'
ISLANDS.append(D)

# =============================================================================
# 7. 寫出區域檔與 world_layout_v06.json
# =============================================================================
def write_region(isl):
    enc = np.clip(np.round((isl.h + 100.0) * 10.0), 0, 65535).astype('<u2')
    hf, cf = f'region_{isl.id}_height_v01.bin', f'region_{isl.id}_landcover_v01.bin'
    enc.tofile(os.path.join(WORLD, hf)); isl.lc.astype(np.uint8).tofile(os.path.join(WORLD, cf))
    return {'id': isl.id, 'name': isl.name, 'version': f'region_{isl.id}_v01', 'generated': GENERATED, 'fictional': True, 'theme': isl.theme,
            'grid': {'origin_x': isl.X0, 'origin_z': isl.Z0, 'spacing_m': SP, 'cols': isl.n, 'rows': isl.n},
            'height_file': hf, 'landcover_file': cf,
            'projection': {'anchor_game_x': isl.cx, 'anchor_game_z': isl.cz, 'horizontal_scale': 1.0, 'vertical_scale': 1.0,
                           'note': '虛構島嶼：地形由 tools/world/build_world_v06.py 程序化產生，非真實地理'},
            'source': {'dem': '程序化產生（虛構島嶼，無外部資料）', 'attribution': ''}}

def island_entry(isl, reg):
    li, lj = np.nonzero(isl.land > 0.5)
    rmax = float(np.max(np.hypot(isl.X[li, lj] - isl.cx, isl.Z[li, lj] - isl.cz)))
    pmax = max(math.hypot(p['x'] - isl.cx, p['z'] - isl.cz) for p in isl.placements)
    return {'id': isl.id, 'name': isl.name, 'theme': isl.theme, 'fictional': True, 'region': reg['id'],
            'x': isl.cx, 'z': isl.cz, 'radius_m': round(max(rmax + 500, pmax + 100), 0),
            'kit': 'island_kit.glb', 'description': isl.desc, 'placements': isl.placements}

ids = [i.id for i in ISLANDS]
regs = [write_region(i) for i in ISLANDS]
L['version'] = 'world_v06'
L['generated'] = GENERATED
L['regions'] = [g for g in L['regions'] if g['id'] not in ids] + regs
L['islands'] = [i for i in L.get('islands', []) if i['id'] not in ids] + [island_entry(i, r) for i, r in zip(ISLANDS, regs)]
L['source']['w4b'] = '古堡島、櫻嶼、峽灣島、椰影環礁、金塔島、沙丘島為虛構島嶼：地形與建物配置由 tools/world/build_world_v06.py 程序化產生（無外部資料）'
json.dump(L, open(os.path.join(WORLD, 'world_layout_v06.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

if PREVIEW:
    from PIL import Image
    pal = {0: (51, 107, 158), 1: (217, 204, 158), 2: (160, 170, 100), 3: (158, 153, 148), 4: (70, 110, 60), 5: (150, 140, 120), 7: (40, 40, 40)}
    tiles = []
    for isl in ISLANDS:
        rgb = np.zeros(isl.h.shape + (3,), np.float64)
        for k, v in pal.items(): rgb[isl.lc == k] = v
        rgb[(isl.lc == 0) & (isl.h > -4)] = (90, 160, 190)
        shade = np.clip(1 + np.gradient(isl.h, axis=1) * 0.04, 0.7, 1.3)[..., None]
        img = np.clip(rgb * shade, 0, 255).astype(np.uint8)
        for p in isl.placements:
            j = int((p['x'] - isl.X0) / SP); i = int((p['z'] - isl.Z0) / SP)
            if 0 <= i < isl.n and 0 <= j < isl.n: img[max(0, i - 1):i + 2, max(0, j - 1):j + 2] = (230, 40, 40) if not p['part'].startswith('ISL_Tree') else (20, 60, 20)
        im = Image.fromarray(img).resize((isl.n * 2, isl.n * 2), Image.NEAREST)
        im.save(os.path.join(PREVIEW, f'{isl.id}_preview_v01.png')); tiles.append(im)
    W_ = sum(t.width for t in tiles); H_ = max(t.height for t in tiles)
    sheet = Image.new('RGB', (W_, H_)); x = 0
    for t in tiles: sheet.paste(t, (x, 0)); x += t.width
    sheet.save(os.path.join(PREVIEW, 'islands_v06_sheet.png'))

for isl in ISLANDS:
    cnt = {}
    for p in isl.placements: cnt[p['part']] = cnt.get(p['part'], 0) + 1
    print(isl.id, isl.n, [round(float(isl.h.min()), 1), round(float(isl.h.max()), 1)], json.dumps(cnt, ensure_ascii=False))
