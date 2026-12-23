# 停機坪近景客機 v02：由自家 A320neo 與 A350 外形簡化而成的停放客機（LOD0 近景、LOD1 中景）
# v02：廣體改由 A350-1000 v39 簡化（v01 為 v23），取得圓鈍機鼻、下垂翼板與對稱垂直尾翼；窄體不變
# 用法：python3 build_apron_fleet.py <A320neo 外觀 .blend> <A350-1000 外觀 .blend> <輸出 .blend> <輸出 raw.glb> <貼圖資料夾>
#       （pip 安裝 bpy 的環境；貼圖版面與繪製在同資料夾 apron_fleet_atlas.py）
# 輸出節點：
#   ACFT_N_LOD0／ACFT_N_LOD1  窄體（A320neo 級，機身長約 35.7 m、翼展 35.8 m）
#   ACFT_W_LOD0／ACFT_W_LOD1  廣體（由 A350-1000 去掉機翼前後兩段等直徑機身，長約 65.5 m、主輪改為四輪，即 A350-900 級；
#                             兩段長度為推估，需驗證）
# 遠景沿用機場套件的 APT_acft_N／W（約 900 面）。塗裝顏色由遊戲端著色器依機身座標計算（src/scene/apronFleet.ts），
# 貼圖只有中性底色、窗門、接縫與髒污；底色貼圖的 alpha 為夜間窗光遮罩。
# 座標：Blender +Z 上；原點在機鼻投影地面點，機鼻朝 +Y（glTF −Z），與 APT_acft_* 相同；1 單位 = 1 m
import bpy, bmesh, math, os, re, sys, json
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apron_fleet_atlas as AT

SRC_N, SRC_W, OUT_BLEND, OUT_GLB, TEX = sys.argv[1:6]
os.makedirs(TEX, exist_ok=True)

# 零件分組：(名稱規則, 組別)；第一個符合者為準，組別 None＝不輸出（座艙、機內、看不到或由貼圖表現的零件）
PARTS = {
    'N': [
        (r'Cockpit|Collider|Discharger|BeaconBases', None),
        (r'^Airbus_(Fuselage|Belly_Fairing)$', 'fus'),
        (r'^Airbus_(Wing|Flap_|FlapFairings|Slat|Aileron|Spoiler)', 'wing'),
        (r'^Airbus_Sharklet', 'wl'), (r'^Airbus_(Vertical_Tail|Rudder)$', 'fin'), (r'^Airbus_(Stabilizer|Elevator)', 'stab'),
        (r'^Airbus_Engine(Nacelle|IntakeLip|Exhaust)', 'nac'), (r'^Airbus_EnginePylon', 'pylon'), (r'^Airbus_EngineDuct', 'duct'),
        (r'^Airbus_Engine(Fan)', 'fan'), (r'^Airbus_EngineOGV', None),
        (r'^Airbus_(Main|Nose)Wheel', 'wheel'), (r'^Airbus_(MainGear|NoseGear|LandingLight)', 'gear'),
        (r'^Airbus_(Beacons_Red|NavLight_L)', 'red'), (r'^Airbus_NavLight_R', 'green'), (r'^Airbus_Detail', 'detail'), (r'.', None)],
    'W': [
        (r'Cockpit|Collider|_Slot$|Wheel_M_', None),
        (r'^SLX_A350_(Fuselage|Belly_Fairing)$', 'fus'),
        (r'^SLX_A350_(Wing_|Flap_|FlapFairings|Slat_|DroopNose|DroopPanel|Aileron|Spoiler)', 'wing'),
        (r'^SLX_A350_Winglet_[LR]$', 'wl'), (r'^SLX_A350_(Vertical_Tail|Rudder)$', 'fin'), (r'^SLX_A350_(Horizontal_Tail|Elevator)', 'stab'),
        (r'^SLX_A350_Engine6_(Cowl|Sleeve|Core)_', 'nac'), (r'^SLX_A350_Engine6_Pylon', 'pylon'),
        (r'^SLX_A350_Engine6_(Fan|Spinner)_', 'fan'),
        (r'^SLX_A350_(MainWheel_[AF]|NoseWheel)_[A-Za-z_]*[LR]$', 'wheel'),
        (r'^SLX_A350_(Gear4|MainGear|NoseGear)', 'gear'),
        (r'^SLX_A350_(Beacons_Red|NavLight_L)', 'red'), (r'^SLX_A350_NavLight_R', 'green'),
        (r'^SLX_A350_(Antennas_SATCOM|APU_Exhaust)$', 'detail'), (r'.', None)],
}
# 三角面目標（整組合計）：LOD0、LOD1（0＝該層不輸出）
TARGET = {
    'N': dict(fus=(4600, 900), wing=(6200, 1300), wl=(520, 110), fin=(900, 170), stab=(900, 220), nac=(3000, 620), pylon=(360, 60), duct=(560, 160),
              fan=(3600, 0), wheel=(2100, 420), gear=(1500, 260), red=(120, 24), green=(60, 12), detail=(500, 0)),
    'W': dict(fus=(6800, 1100), wing=(12500, 1900), wl=(900, 160), fin=(1200, 200), stab=(1100, 260), nac=(5200, 900), pylon=(500, 80),
              fan=(4400, 0), wheel=(3600, 760), gear=(2600, 380), red=(120, 24), green=(60, 12), detail=(700, 0)),
}


def log(*a): print('FLEET', *a, flush=True)


def shorten(P, name):
    """A350-1000 → 900 級：移除機翼前 4.4 m（y 14.9–19.3）與機翼後 3.9 m（y −18.8～−14.9）兩段等直徑機身"""
    y = P[:, 1].copy()
    P[:, 1] = np.where(y > 19.3, y - 4.4, np.where(y > 14.9, 14.9, np.where(y < -18.8, y + 3.9, np.where(y < -14.9, -14.9, y))))
    m = re.search(r'MainWheel_([AF])_', name)                                    # 六輪改四輪：前後輪各往中心移 0.55 m，輪架縮短
    if m: P[:, 1] += 0.55 if m.group(1) == 'A' else -0.55
    if 'Bogie' in name: P[:, 1] = -3.08 + (P[:, 1] + 3.08) * 0.66
    return P


def rudder_filler(fin):
    """垂尾中央平面的填縫片：方向舵與安定面之間有數公分間隙，遠看會透出天空形成亮線"""
    ru = np.concatenate([P for n, P, _ in fin if 'Rudder' in n]); z0, z1 = float(ru[:, 2].min()), float(ru[:, 2].max()); q = []
    for z, s in ((z0, -0.2), (z1, 0.2)):
        r = ru[np.abs(ru[:, 2] - z) < 0.5]; q += [(float(r[:, 1].max()) + 0.35, z + s), (float(r[:, 1].min()) + 0.40, z + s)]
    a, b, d, c = q; P = np.array([(x, *p) for x in (0.003, -0.003) for p in (a, b, c, d)], np.float32)
    return 'Rudder_Filler', P, [(0, 3, 2, 1), (4, 5, 6, 7)]


def exhaust_ring(P, keep=2, seg=48):
    """廣體 APU 排氣口（A350 v33 起為 48 等分的環）：每 keep 段取一段，外圈略放大蓋住機身切口；直接簡化會在交界咬出鋸齒"""
    rows = (len(P) - 1) // seg; m = seg // keep; Q = P[:rows * seg].reshape(rows, seg, 3)[:, ::keep].copy()
    if rows * seg + 1 != len(P): raise SystemExit('APU 排氣口頂點排列與預期不同')
    axis = Q.mean(1, keepdims=True); front = Q[:, :1, 1:2] > Q[0, 0, 1] - 0.12; d = (Q - axis) * (1, 0, 1)
    Q += np.where(front, d / np.maximum(np.linalg.norm(d, axis=2, keepdims=True), 1e-6) * 0.012, 0)
    F = [(k * m + i, k * m + (i + 1) % m, (k + 1) * m + (i + 1) % m, (k + 1) * m + i) for k in range(rows - 1) for i in range(m)]
    F += [((rows - 1) * m + i, (rows - 1) * m + (i + 1) % m, rows * m) for i in range(m)]
    return np.concatenate([Q.reshape(-1, 3), P[-1:]]).astype(np.float32), F


def load(kind, path):
    """讀入 .blend，回傳 {組別: [(名稱, 頂點, 面)]}，座標已移到「機鼻原點」"""
    bpy.ops.wm.open_mainfile(filepath=path); bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get(); out = {}; raw = []; tex = None
    for o in bpy.data.objects:
        if o.type != 'MESH': continue
        g = next(g for r, g in PARTS[kind] if re.search(r, o.name))
        if g is None: continue
        ev = o.evaluated_get(dg); me = ev.to_mesh()
        P = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', P)
        M = np.array(o.matrix_world); P = P.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
        F = [tuple(p.vertices) for p in me.polygons]
        if np.linalg.det(M[:3, :3]) < 0: F = [f[::-1] for f in F]
        if g == 'fus' and 'Fuselage' in o.name:                                  # 駕駛艙玻璃位置取自原貼圖
            uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
            tex = dict(P=(shorten(P.copy(), o.name) if kind == 'W' else P.copy()), F=F, uv=[uv[list(p.loop_indices)] for p in me.polygons])
        if kind == 'W':                                                          # 移除段壓扁後殘留的薄片會使接縫處法線歪斜，一併去除
            Q = shorten(P.copy(), o.name); F = [f for f in F if np.ptp(Q[list(f), 1]) > 1e-3 or np.ptp(P[list(f), 1]) < 2e-3]; P = Q
            if 'APU_Exhaust' in o.name:
                P, F = exhaust_ring(P); a, b, c = (P[i] for i in F[100][:3]); mid = P[list(F[100])].mean(0)
                if np.cross(b - a, c - a) @ ((mid - [0, mid[1], P[:, 2].mean()])) < 0: F = [f[::-1] for f in F]
        raw.append((g, o.name, P, F)); ev.to_mesh_clear()
    nose = max(P[:, 1].max() for g, _, P, _ in raw if g == 'fus'); ground = min(P[:, 2].min() for g, _, P, _ in raw if g == 'wheel')
    off = np.array([0, -nose, -ground], np.float32); log(kind, 'nose', round(float(nose), 2), 'ground', round(float(ground), 2))
    tex['P'] += off
    for g, n, P, F in raw: out.setdefault(g, []).append((n, P + off, F))
    out['fin'].append(rudder_filler(out['fin']))
    return out, tex


def to_object(parts, name):
    V, F, base = [], [], 0
    for _, P, fs in parts:
        V.append(P); F += [tuple(i + base for i in f) for f in fs]; base += len(P)
    me = bpy.data.meshes.new(name); me.from_pydata(np.concatenate(V).tolist(), [], F); me.update()
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-4)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-4); bmesh.ops.triangulate(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o


def simplify(o, target):
    n = len(o.data.polygons)
    if n > target:
        md = o.modifiers.new('d', 'DECIMATE'); md.ratio = target / n; md.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.modifier_apply(modifier='d'); o.select_set(False)
    return o


def arrays(o):
    me = o.data; P = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', P); P = P.reshape(-1, 3)
    T = np.array([p.vertices[:] for p in me.polygons], np.int32); return P, T


class Chart:
    """各組的投影參數（由 LOD0 前的完整外形量出，LOD0／LOD1 共用）"""
    def __init__(self, kind, G):
        self.kind = kind
        allp = lambda g: np.concatenate([P for _, P, _ in G[g]])
        fus = allp('fus'); self.length = float(-min(allp('fus')[:, 1].min(), allp('fin')[:, 1].min()))
        body = np.concatenate([P for n, P, _ in G['fus'] if 'Fuselage' in n])
        # 軸心高度：由上、下方投射到機身（不含機腹整流罩）；機身在翼根處有開口，投射不到的位置由前後內插
        bp = [(P, F) for n, P, F in G['fus'] if 'Fuselage' in n][0]; tree = BVHTree.FromPolygons(bp[0].tolist(), bp[1])
        ys = np.linspace(-self.length + 0.05, -0.05, 240); lo, hi = [], []
        for y in ys:
            a = tree.ray_cast(Vector((0.02, y, 50)), Vector((0, 0, -1)))[0]; b = tree.ray_cast(Vector((0.02, y, -50)), Vector((0, 0, 1)))[0]
            hi.append(a.z if a else np.nan); lo.append(b.z if b else np.nan)
        lo, hi = np.array(lo), np.array(hi); self.zbot = float(np.nanmin(lo)); self.ztop = float(np.nanmax(hi)); lo[(hi - lo) < 0.05] = np.nan
        k = np.where(lo < self.zbot + 0.02)[0]; lo[k[0]:k[-1] + 1] = self.zbot       # 等直徑段
        ok = ~np.isnan(lo) & ~np.isnan(hi); self.axis = (ys[ok], (lo[ok] + hi[ok]) / 2); self.rad = float(np.abs(body[:, 0]).max())
        self.wing = self.planar(G['wing']); self.stab = self.planar(G['stab'])
        self.fin = self.side(allp('fin')); self.wl = self.side(allp('wl'))
        n = allp('nac'); n = n[n[:, 0] > 0]; front = n[n[:, 1] > n[:, 1].max() - 0.8]
        self.eng = ((front[:, 0].min() + front[:, 0].max()) / 2, float(n[:, 1].max()), (front[:, 2].min() + front[:, 2].max()) / 2); self.nac_len = float(n[:, 1].max() - n[:, 1].min())
        self.nac_r = float(np.hypot(front[:, 0] - self.eng[0], front[:, 2] - self.eng[2]).max())
        self.hubs = []                                                          # 輪心（x, y, z, 半徑）
        for nm, P, _ in G['wheel']: self.hubs.append((*((P.min(0) + P.max(0)) / 2), float((P[:, 2].max() - P[:, 2].min()) / 2)))
        f = allp('fan'); f = f[f[:, 0] > 0]; self.fan_r = float(np.hypot(f[:, 0] - self.eng[0], f[:, 2] - self.eng[2]).max()); self.fan_y = float(f[:, 1].mean())

    @staticmethod
    def planar(parts):
        pts = []                                                                # 沿各邊取樣，展向格才不會因頂點稀疏而漏掉前後緣
        for _, P, F in parts:
            e = np.array([(f[i], f[(i + 1) % len(f)]) for f in F for i in range(len(f))]); t = np.linspace(0, 1, 9)[None, :, None]
            pts.append((P[e[:, 0], None] * (1 - t) + P[e[:, 1], None] * t).reshape(-1, 3))
        P = np.concatenate(pts); ax = np.abs(P[:, 0]); x0, x1 = float(ax.min()), float(ax.max()); bx = np.linspace(x0, x1, 40); le, te = [], []
        for a, b in zip(bx - (x1 - x0) / 60, bx + (x1 - x0) / 60):
            q = P[(ax >= a) & (ax <= b), 1]; le.append(q.max() if len(q) else np.nan); te.append(q.min() if len(q) else np.nan)
        ok = ~np.isnan(le); le = np.interp(bx, bx[ok], np.array(le)[ok]); te = np.interp(bx, bx[ok], np.array(te)[ok])
        # 封閉小缺口（派龍、操縱面間隙），前後緣才會平順
        run = lambda a, f, k=4: np.array([f(a[max(0, i - k):i + k + 1]) for i in range(len(a))]); trend = np.linspace(le[2], le[-3], 40)
        le = run(run(le - trend, np.max), np.min) + trend; trend = np.linspace(te[2], te[-3], 40); te = run(run(te - trend, np.min), np.max) + trend
        s = float((le[-4] - le[8]) / (bx[-4] - bx[8]))                           # 前緣後掠斜率
        c0 = float((P[:, 1] - s * (ax - x0)).max()); c1 = float((P[:, 1] - s * (ax - x0)).min())
        line = c0 + s * (bx - x0)
        return dict(x0=x0, x1=x1, s=s, y0=c0, c0=0.0, c1=c0 - c1, bx=bx, le=line - le, te=line - te)

    @staticmethod
    def side(P): return dict(a0=float(P[:, 1].max()), a1=float(P[:, 1].min()), b0=float(P[:, 2].max()), b1=float(P[:, 2].min()))

    def fus_uv(self, p):
        zc = np.interp(p[..., 1], *self.axis); t = np.arctan2(np.abs(p[..., 0]), p[..., 2] - zc) / np.pi       # 0＝機背、1＝機腹
        return AT.to_uv('fus', -p[..., 1] / self.length, t)

    def plan_uv(self, p, C, rect):
        ax = np.abs(p[..., 0]); return AT.to_uv(rect, (ax - C['x0']) / (C['x1'] - C['x0']), (C['y0'] + C['s'] * (ax - C['x0']) - p[..., 1]) / C['c1'])

    def side_uv(self, p, C, rect): return AT.to_uv(rect, (p[..., 1] - C['a0']) / (C['a1'] - C['a0']), (p[..., 2] - C['b0']) / (C['b1'] - C['b0']))


def assign_uv(ch, g, P, T):
    """每個三角形角的 UV（T,3,2）"""
    c = P[T]; n = np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); m = c.mean(1)
    sw = lambda name: np.broadcast_to(np.array(AT.swatch_uv(name), np.float32), (len(T), 3, 2)).copy()
    st = lambda uv: np.stack(uv, -1).astype(np.float32)
    if g == 'fus': return st(ch.fus_uv(c))
    if g in ('wing', 'stab'):
        C = ch.wing if g == 'wing' else ch.stab; r = ('wt', 'wb') if g == 'wing' else ('st', 'sb')
        return np.where((n[:, 2] >= 0)[:, None, None], st(ch.plan_uv(c, C, r[0])), st(ch.plan_uv(c, C, r[1])))
    if g == 'fin': return st(ch.side_uv(c, ch.fin, 'fin'))
    if g == 'wl': return st(ch.side_uv(c, ch.wl, 'wl'))
    if g in ('nac', 'duct'):
        ex, ey, ez = ch.eng; dx = np.abs(c[..., 0]) - ex; dz = c[..., 2] - ez
        u = st(AT.to_uv('nac', (ey - c[..., 1]) / ch.nac_len, np.arctan2(np.abs(dx), dz) / np.pi))
        mx = np.abs(m[:, 0]) - ex; mz = m[:, 2] - ez; r = np.hypot(mx, mz); inner = (n[:, 0] * np.sign(m[:, 0]) * mx + n[:, 2] * mz) < 0            # 朝軸心的面＝進氣道與噴嘴內側
        deep = inner & ((ey - m[:, 1]) > 0.35)
        u[deep] = sw('dark')[deep]
        tail = (~inner) & ((ey - m[:, 1]) > ch.cowl_end) if hasattr(ch, 'cowl_end') else np.zeros(len(T), bool)
        u[tail] = sw('titanium')[tail]; del r
        return u
    if g == 'fan':
        ex, ey, ez = ch.eng; k = ch.fan_r
        u = st(AT.to_uv('fan', ((np.abs(c[..., 0]) - ex) / k + 1) / 2, (-(c[..., 2] - ez) / k + 1) / 2))
        r = np.hypot(np.abs(m[:, 0]) - ex, m[:, 2] - ez); bl = r > ch.fan_r * 0.31; s = sw('steel'); u[bl] = s[bl]; return u
    if g == 'wheel':
        H = np.array(ch.hubs, np.float32); i = np.argmin(((m[:, None] - H[None, :, :3]) ** 2).sum(-1), 1); h = H[i]
        u = st(AT.to_uv('whl', ((c[..., 1] - h[:, None, 1]) / h[:, None, 3] + 1) / 2, ((c[..., 2] - h[:, None, 2]) / h[:, None, 3] + 1) / 2))
        tread = np.abs(n[:, 0]) < 0.55; s = sw('rubber'); u[tread] = s[tread]; return u
    if g == 'detail' and ch.kind == 'W':                                         # APU 尾錐外側沿用機身展開圖（塗裝才會連續），內側為暗面
        zc = float(np.interp(-ch.length, *ch.axis)); apu = m[:, 1] < -(ch.length - 1.2); inner = n[:, 0] * m[:, 0] + n[:, 2] * (m[:, 2] - zc) < 0
        u = sw('white'); u[apu] = st(ch.fus_uv(c))[apu]; u[apu & inner] = sw('dark')[apu & inner]; return u
    return sw({'pylon': 'wing', 'gear': 'gear', 'detail': 'white', 'red': 'red', 'green': 'green'}[g])


def wing_loft(ch, parts, spans, chords):
    """LOD1 機翼：對全部翼面零件由上、下方投射，重建為單一放樣曲面（避免十多片操縱面各自簡化後破碎）；襟翼滑軌整流罩另外簡化"""
    V, F, base = [], [], 0
    for n, P, fs in parts:
        if 'Fairings' in n: continue
        V.append(P); F += [tuple(i + base for i in f) for f in fs]; base += len(P)
    tree = BVHTree.FromPolygons(np.concatenate(V).tolist(), F); C = ch.wing; P, T = [], []
    xs = np.linspace(C['x0'] + 0.05, C['x1'] - 0.12, spans); fr = 0.5 - 0.5 * np.cos(np.linspace(0, math.pi, chords)); fr = 0.012 + fr * 0.976
    for s in (-1, 1):
        rows = []
        for x in xs:
            line = C['y0'] + C['s'] * (x - C['x0']); le = line - np.interp(x, C['bx'], C['le']); te = line - np.interp(x, C['bx'], C['te']); up, dn = [], []
            for f in fr:
                y = le + (te - le) * f; a = tree.ray_cast(Vector((s * x, y, 60)), Vector((0, 0, -1)))[0]; b = tree.ray_cast(Vector((s * x, y, -60)), Vector((0, 0, 1)))[0]
                up.append(a.z if a else np.nan); dn.append(b.z if b else np.nan)
            up, dn = np.array(up), np.array(dn); k = ~np.isnan(up)
            if not k.any(): rows.append(None); continue
            up = np.interp(fr, fr[k], up[k]); dn = np.interp(fr, fr[k], dn[k]); mid = (up + dn) / 2
            ring = [(s * x, le, float(mid[0]))] + [(s * x, le + (te - le) * f, float(z)) for f, z in zip(fr, up)] + [(s * x, te, float(mid[-1]))] + [(s * x, le + (te - le) * f, float(z)) for f, z in zip(fr[::-1], dn[::-1])]
            rows.append(ring)
        rows = [r for r in rows if r]; m = len(rows[0]); b0 = len(P)
        for r in rows: P += r
        for i in range(len(rows) - 1):
            for j in range(m):
                a, b, c, d = b0 + i * m + j, b0 + i * m + (j + 1) % m, b0 + (i + 1) * m + (j + 1) % m, b0 + (i + 1) * m + j
                T += [(a, b, c), (a, c, d)] if s < 0 else [(a, c, b), (a, d, c)]
        e = b0 + (len(rows) - 1) * m
        T += [(e, e + j, e + j + 1) if s < 0 else (e, e + j + 1, e + j) for j in range(1, m - 1)]
    return np.array(P, np.float32), np.array(T, np.int32)


def fan_disc(ch, segs=20):
    """LOD1 風扇：貼圖圓盤"""
    ex, _, ez = ch.eng; P, T = [], []
    for s in (-1, 1):
        b = len(P); P.append((s * ex, ch.fan_y, ez))
        for j in range(segs): a = 2 * math.pi * j / segs; P.append((s * ex + math.cos(a) * ch.fan_r, ch.fan_y, ez + math.sin(a) * ch.fan_r))
        T += [(b, b + 1 + (j + 1) % segs, b + 1 + j) for j in range(segs)]
    P = np.array(P, np.float32); T = np.array(T, np.int32)
    u = np.stack(AT.to_uv('fan', ((np.abs(P[T][..., 0]) - ex) / ch.fan_r + 1) / 2, (-(P[T][..., 2] - ez) / ch.fan_r + 1) / 2), -1).astype(np.float32)
    return P, T, u


# ---------------------------------------------------------------- 主流程
built = {}
for kind, path in (('N', SRC_N), ('W', SRC_W)):
    G, tex = load(kind, path)
    ch = Chart(kind, G)
    for sc in [bpy.context.scene]:
        for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    # 機身完整外形（量高度圖、轉移法線用）
    ref = to_object(G['fus'], 'ref_fus')
    RP, RT = arrays(ref); bvh = BVHTree.FromPolygons(RP.tolist(), RT.tolist())
    # 機身展開圖各像素的高度 z（由外側朝軸心投射，粗格後放大）
    nu, nv = 512, 88; Z = np.zeros((nv, nu), np.float32); X = np.zeros((nv, nu), np.float32)
    for i in range(nu):
        y = -(i + 0.5) / nu * ch.length; zc = float(np.interp(y, *ch.axis))
        for j in range(nv):
            t = (j + 0.5) / nv * math.pi; dr = Vector((math.sin(t), 0, math.cos(t))); hit = bvh.ray_cast(Vector((0.001, y, zc)) + dr * 9, -dr)
            if hit[0] is None: X[j, i], Z[j, i] = ch.rad * math.sin(t), zc + ch.rad * math.cos(t)
            else: X[j, i], Z[j, i] = hit[0].x, hit[0].z
    w, h = AT.RECT['fus'][2:]
    def up(a):
        yy = np.clip((np.arange(h) + 0.5) / h * nv - 0.5, 0, nv - 1.001); xx = np.clip((np.arange(w) + 0.5) / w * nu - 0.5, 0, nu - 1.001)
        y0 = yy.astype(int); x0 = xx.astype(int); fy = (yy - y0)[:, None]; fx = (xx - x0)[None]
        return (a[y0][:, x0] * (1 - fx) + a[y0][:, x0 + 1] * fx) * (1 - fy) + (a[y0 + 1][:, x0] * (1 - fx) + a[y0 + 1][:, x0 + 1] * fx) * fy
    zmap, xmap = up(Z), up(X)
    # 駕駛艙玻璃：機鼻 6 m 內逐像素找原機身最近點，取原底色貼圖的黑色區
    src = bpy.data.images.load(os.path.join(os.path.dirname(os.path.abspath(path)), 'T_Airbus_Ext_BaseColor_v12.png' if kind == 'N' else 'T_SLX_Fuselage_v35_BaseColor.png'))
    sw_, sh_ = src.size; px = np.empty(sw_ * sh_ * 4, np.float32); src.pixels.foreach_get(px); px = px.reshape(sh_, sw_, 4)[..., :3].max(-1); bpy.data.images.remove(src)
    TP, TF, TU = tex['P'], [], []
    for f, u in zip(tex['F'], tex['uv']):
        if TP[list(f), 1].max() < -8: continue
        for k in range(1, len(f) - 1): TF.append((f[0], f[k], f[k + 1])); TU.append(u[[0, k, k + 1]])
    b2 = BVHTree.FromPolygons(TP.tolist(), TF); cock = np.zeros((h, w), np.float32); nx = int(6.0 / ch.length * w)
    for i in range(0, nx):
        y = -(i + 0.5) / w * ch.length
        for j in range(int(h * 0.10), int(h * 0.62)):
            q = Vector((xmap[j, i], y, zmap[j, i])); loc, _, fi, _ = b2.find_nearest(q)
            a, b, c = (Vector(TP[v]) for v in TF[fi]); v0, v1, v2 = b - a, c - a, loc - a
            d00, d01, d11, d20, d21 = v0.dot(v0), v0.dot(v1), v1.dot(v1), v2.dot(v0), v2.dot(v1); den = d00 * d11 - d01 * d01
            if abs(den) < 1e-14: continue
            v_ = (d11 * d20 - d01 * d21) / den; w_ = (d00 * d21 - d01 * d20) / den; u = TU[fi][0] * (1 - v_ - w_) + TU[fi][1] * v_ + TU[fi][2] * w_
            cock[j, i] = px[min(sh_ - 1, max(0, int(u[1] * sh_))), min(sw_ - 1, max(0, int(u[0] * sw_)))] < 0.16
    log(kind, 'cockpit px', int(cock.sum()), 'length', round(ch.length, 2), 'eng', [round(float(v), 2) for v in ch.eng], 'nac_len', round(ch.nac_len, 2), 'fan_r', round(ch.fan_r, 2))
    built[kind] = dict(G=G, ch=ch, zmap=zmap, xmap=xmap, cock=cock, ref=(RP, RT))
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)


# ---------------------------------------------------------------- 貼圖
def fus_spec(kind, ch, zmap, cock):
    """機身窗門位置（d＝距機鼻，公尺）。窄體依 A320neo 級通用配置推估；廣體取自自家 A350 模型的門窗位置並扣除移除段"""
    z0 = ch.zbot
    if kind == 'N':
        win_z = z0 + 2.42; doors = [(5.2, z0 + 1.98, 0.84, 1.88, 'door'), (29.4, z0 + 2.16, 0.84, 1.80, 'door')]
        exits = [(14.95, z0 + 2.30, 0.52, 1.02, 'exit'), (15.95, z0 + 2.30, 0.52, 1.02, 'exit')]
        win = [x for x in np.arange(6.6, 28.4, 0.533)]
        cargo = [(8.9, z0 + 0.92, 1.82, 1.24), (25.4, z0 + 1.02, 1.82, 1.24)]; size = (0.235, 0.335)
        frames = [2.9, 5.9, 9.6, 13.4, 17.6, 20.9, 24.4, 27.7, 30.9, 33.2]
    else:
        win_z = z0 + 3.57
        doors = [(x, z0 + 3.23, 1.06, 1.94, 'door') for x in (7.6, 21.3, 38.3, 51.1)]
        win = [x for x in np.arange(9.05, 50.0, 0.635) if min(abs(x - d[0]) for d in doors) > 0.95]; exits = []
        cargo = [(13.2, z0 + 1.35, 2.7, 1.7), (42.6, z0 + 1.38, 2.7, 1.7)]; size = (0.27, 0.385)
        frames = [4.2, 8.9, 15.4, 22.9, 31.0, 36.6, 41.4, 47.0, 53.0, 58.2, 61.8]
    k = np.ones(5) / 5; cock = np.apply_along_axis(lambda a: np.convolve(a, k, 'same'), 0, cock); cock = np.apply_along_axis(lambda a: np.convolve(a, k, 'same'), 1, cock)
    cock = np.clip((cock - 0.5) * 3 + 0.5, 0, 1)
    return dict(length=ch.length, zmap=zmap, half_arc=math.pi * ch.rad, z_belly=z0 + ch.rad * 0.62, frames=frames, windows=win, win_z=win_z, soot=(0.982, 0.992) if kind == 'N' else (1 - 0.42 / ch.length, 1 - 0.05 / ch.length), win_w=size[0], win_h=size[1],
                doors=doors + exits, cargo=cargo, cockpit=cock.astype(np.float32))


def save_png(name, arr, alpha=None, noncolor=False):
    """arr 列 0＝圖上緣；轉為 Blender 影像（列 0＝v 最下）並存 PNG"""
    h, w = arr.shape[:2]; a = np.ones((h, w, 4), np.float32); a[..., :3] = np.clip(arr, 0, 1)
    if alpha is not None: a[..., 3] = np.clip(alpha, 0, 1)
    im = bpy.data.images.new(name, w, h, alpha=alpha is not None)
    if noncolor: im.colorspace_settings.name = 'Non-Color'
    im.alpha_mode = 'CHANNEL_PACKED'
    im.pixels.foreach_set(np.ascontiguousarray(a[::-1]).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save(); return im


def half(a): return (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4


def paint(kind, b):
    rng = np.random.default_rng(90 if kind == 'N' else 91); ch = b['ch']; cv = AT.Canvas()
    AT.paint_fuselage(cv, fus_spec(kind, ch, b['zmap'], b['cock']), rng)
    AT.paint_wing(cv, 'wt', ch.wing, rng, True); AT.paint_wing(cv, 'wb', ch.wing, rng, False)
    AT.paint_wing(cv, 'st', ch.stab, rng, True, tail=True); AT.paint_wing(cv, 'sb', ch.stab, rng, False, tail=True)
    f = dict(ch.fin); ru = np.concatenate([P for n, P, _ in b['G']['fin'] if n.endswith('Rudder')])
    lo, hi = ru[ru[:, 2] < ru[:, 2].min() + 0.6], ru[ru[:, 2] > ru[:, 2].max() - 0.6]
    f['hinge'] = (float(lo[:, 1].max()), float(ru[:, 2].min()), float((hi[:, 1].max() - lo[:, 1].max()) / (ru[:, 2].max() - ru[:, 2].min())))
    AT.paint_fin(cv, f, rng); AT.paint_fin(cv, dict(ch.wl), rng, 'wl')
    ch.cowl_end = ch.nac_len * (0.62 if kind == 'N' else 0.78)
    AT.paint_nacelle(cv, dict(length=ch.nac_len, arc=math.pi * ch.nac_r, lip=0.28 if kind == 'N' else 0.38, cowl=ch.cowl_end), rng)
    AT.paint_fan(cv, 18 if kind == 'N' else 22, rng); AT.paint_wheel(cv); AT.paint_swatches(cv, rng)
    t = f'T_ACFT_{kind}'
    base = save_png(f'{t}_BaseColor', cv.rgb, cv.emit)
    nor = save_png(f'{t}_Normal', cv.normal(), noncolor=True)
    orm = save_png(f'{t}_ORM', np.stack([half(cv.ao), np.clip(half(cv.rough), 0.04, 1), half(cv.metal)], -1), noncolor=True)
    m = bpy.data.materials.new(f'M_ACFT_{kind}'); m.use_nodes = True; nt = m.node_tree; bs = nt.nodes['Principled BSDF']
    def tex(im):
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = im; return n
    nt.links.new(tex(base).outputs['Color'], bs.inputs['Base Color'])
    sp = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(tex(orm).outputs['Color'], sp.inputs['Color'])
    nt.links.new(sp.outputs['Green'], bs.inputs['Roughness']); nt.links.new(sp.outputs['Blue'], bs.inputs['Metallic'])
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tex(nor).outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], bs.inputs['Normal'])
    return m


# ---------------------------------------------------------------- 網格組裝
SHARP = {'fus': 180, 'nac': 50, 'duct': 60, 'wheel': 40, 'fan': 60, 'wing': 38, 'stab': 38, 'fin': 38, 'wl': 45}


def assemble(kind, b, lod, mat):
    """每組各自簡化、指定 UV，再合併成單一網格（一個材質＝一次繪製）"""
    ch = b['ch']; objs = []; count = {}
    ref = None
    for g, parts in b['G'].items():
        tgt = TARGET[kind][g][lod]
        if g == 'fan' and lod == 1:
            P, T, U = fan_disc(ch)
        elif tgt == 0: continue
        elif g == 'wing' and lod == 1:
            P, T = wing_loft(ch, parts, 15 if kind == 'N' else 19, 8); o = to_object([p for p in parts if 'Fairings' in p[0]], 'f'); simplify(o, 260 if kind == 'N' else 420)
            P2, T2 = arrays(o); bpy.data.objects.remove(o); T = np.concatenate([T, T2 + len(P)]); P = np.concatenate([P, P2]); U = assign_uv(ch, g, P, T)
        else:
            # 左右件分開簡化，避免相鄰零件互相吃掉面數；組內依原面數分配
            tot = sum(sum(len(f) - 2 for f in F) for _, _, F in parts); os_ = []
            for nm, P0, F0 in parts:
                n = sum(len(f) - 2 for f in F0); o = to_object([(nm, P0, F0)], nm); lo = 12 if lod else 40
                if g == 'wing' and re.search(r'_Wing_[LR]$', nm): share = tgt * 0.29                     # 主翼面先保證面數，其餘按比例
                elif g == 'wing': share = tgt * 0.42 * (n ** 0.7) / sum(sum(len(f) - 2 for f in F) ** 0.7 for q, _, F in parts if not re.search(r'_Wing_[LR]$', q))
                else: share = tgt * n / tot
                simplify(o, len(o.data.polygons) if 'APU_Exhaust' in nm and not lod else max(lo, int(share))); os_.append(arrays(o)); bpy.data.objects.remove(o)
            base = 0; Ps, Ts = [], []
            for P, T in os_: Ps.append(P); Ts.append(T + base); base += len(P)
            P, T = np.concatenate(Ps), np.concatenate(Ts); U = assign_uv(ch, g, P, T)
        me = bpy.data.meshes.new(f'{kind}{lod}_{g}'); me.from_pydata(P.tolist(), [], T.tolist()); me.update()
        uvl = me.uv_layers.new(name='UVMap'); uvl.data.foreach_set('uv', U.reshape(-1))
        me.validate()                                                            # 去除簡化後的重複面與退化面，避免匯出錯誤
        me.materials.append(mat)
        for p in me.polygons: p.use_smooth = True
        o = bpy.data.objects.new(me.name, me); bpy.context.scene.collection.objects.link(o)
        a = SHARP.get(g, 40)
        if a < 180: me.set_sharp_from_angle(angle=math.radians(a))
        if g == 'fus':                                                           # 機身法線取自完整外形，簡化後仍平滑
            if ref is None: ref = to_object(b['G']['fus'], 'ref'); ref.data.polygons.foreach_set('use_smooth', [True] * len(ref.data.polygons)); ref.data.set_sharp_from_angle(angle=math.radians(55))
            md = o.modifiers.new('n', 'DATA_TRANSFER'); md.object = ref; md.use_loop_data = True; md.data_types_loops = {'CUSTOM_NORMAL'}; md.loop_mapping = 'POLYINTERP_NEAREST'
            bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.modifier_apply(modifier='n'); o.select_set(False)
        count[g] = len(T); objs.append(o)
    if ref: bpy.data.objects.remove(ref)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join(); o = objs[0]; o.name = o.data.name = f'ACFT_{kind}_LOD{lod}'; o.select_set(False)
    o['kit_note'] = '停放客機（虛構塗裝由遊戲端著色）：原點在機鼻投影地面點，機鼻朝 +Y（glTF −Z）'
    log(o.name, len(o.data.polygons), count); return o


bpy.ops.wm.read_factory_settings(use_empty=True)
out = []
for kind, b in built.items():
    mat = paint(kind, b)
    ch = b['ch']; f = ch.fin
    o0 = assemble(kind, b, 0, mat); o1 = assemble(kind, b, 1, mat)
    # 遊戲端塗裝著色器需要的尺寸（公尺；距機鼻、離地高）
    ru = np.concatenate([P for n, P, _ in b['G']['fin']])
    dims = dict(length=round(ch.length, 2), belly=round(ch.zbot, 2), top=round(ch.ztop, 2), radius=round(ch.rad, 2), fin=[round(-f['a0'], 2), round(-f['a1'], 2), round(f['b1'], 2), round(f['b0'], 2)],
                engine=[round(float(v), 2) for v in ch.eng] + [round(ch.nac_r, 2), round(ch.nac_len, 2), round(ch.cowl_end, 2)])
    for o in (o0, o1): o['dims'] = json.dumps(dims); o['version'] = 'v02'
    log(kind, json.dumps(dims)); out += [o0, o1]
for i, o in enumerate(out): o.location = (0, 0, 0)
bpy.context.view_layer.update()
for o in bpy.data.objects: o.select_set(o in out)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', use_selection=True, export_extras=True, export_apply=True, export_image_format='AUTO', export_lights=False, export_cameras=False)
for i, o in enumerate(out): o.location = (i * 60, 0, 0)
for im in bpy.data.images:
    if im.filepath_raw: im.filepath = '//' + os.path.relpath(os.path.abspath(bpy.path.abspath(im.filepath_raw)), os.path.dirname(os.path.abspath(OUT_BLEND)))
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT_BLEND), compress=True, relative_remap=False)
log('glb bytes', os.path.getsize(OUT_GLB))
