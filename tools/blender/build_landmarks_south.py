# 中南部與離島地標套件 v01：
#   central：臺中國家歌劇院、八卦山大佛、中台禪寺、慈恩塔
#   kaohsiung：高雄 85 大樓、高雄展覽館、高雄流行音樂中心、衛武營、世運主場館、龍虎塔、佛陀紀念館
#   south：奇美博物館、赤崁樓、安平古堡、鵝鑾鼻燈塔
#   island：莒光樓（金門）
# 用法：python3 build_landmarks_south.py <out_blend> <out_glb_prefix> <tex_dir>（pip 安裝 bpy、numpy、shapely）
#   輸出 <out_glb_prefix>{central,kaohsiung,south,island}.glb；環境變數 ONLY 可只建部分地標。
# 座標：每個地標根節點 LM_<代號>，原點＝經緯度錨點、+X 東、+Y 北（glTF −Z 北），1:1 公尺；子節點 _LOD0、_LOD1。
#   建物輪廓來自 tools/blender/data/landmark_footprints_south_osm.json（© OpenStreetMap contributors，ODbL 1.0）。
#   高度見 docs/landmarks-south-v01.md；未載明來源者為依公開外觀推估（需驗證）。
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from shapely.geometry import Point, Polygon
import landmark_lib as L
from landmark_lib import *
from landmark_site import *

OUT_BLEND, OUT_PREFIX, TEX = sys.argv[-3], sys.argv[-2], sys.argv[-1]
HERE = os.path.dirname(os.path.abspath(__file__))
SITE = json.load(open(os.path.join(HERE, 'data', 'landmark_footprints_south_osm.json'), encoding='utf-8'))['sites']
L.setup(OUT_BLEND, TEX)

def fp(site, name, i=0): return ccw([tuple(p) for p in SITE[site]['parts'][name][i]['outer']])
def mid(P): return (sum(p[0] for p in P) / len(P), sum(p[1] for p in P) / len(P))
def ellipse(a, b, n, cx=0, cy=0): return [(cx + a * math.cos(i * 2 * math.pi / n), cy + b * math.sin(i * 2 * math.pi / n)) for i in range(n)]
def lerp(a, b, t): return a + (b - a) * t
def edges(P): return list(zip(P, P[1:] + P[:1]))
def resample(P, n):
    """開放折線依弧長重新取 n+1 點"""
    d = [0.0]
    for a, b in zip(P, P[1:]): d.append(d[-1] + math.dist(a, b))
    out = []; j = 0
    for i in range(n + 1):
        s = d[-1] * i / n
        while j < len(P) - 2 and d[j + 1] < s: j += 1
        t = (s - d[j]) / max(1e-6, d[j + 1] - d[j]); out.append(tuple(lerp(P[j][c], P[j + 1][c], t) for c in range(len(P[0]))))
    return out

# ---------------------------------------------------------------------------
# 坐佛與蓮座（八卦山大佛、佛光大佛共用）；朝 −Y，z=0 為蓮座頂面，總高 H 含肉髻
# ---------------------------------------------------------------------------
def lotus(k, r, z, h, n, c, c2):
    """仰覆蓮座：下層覆瓣、上層仰瓣"""
    k.lathe(0, 0, [(r * .92, z), (r * 1.0, z + h * .18), (r * .80, z + h * .46), (r * .86, z + h * .6), (r * 1.02, z + h), (.01, z + h)], PLAIN, c, 32, ell=.86)
    if k.lod: return
    for lay, (z0, z1, r0, r1, off) in enumerate(((z + h * .45, z + h * 1.02, .84, 1.10, 0), (z + h * .5, z + h * .92, .86, 1.13, .5), (z + h * .44, z + h * .04, .82, 1.10, 0))):
        for i in range(n):
            a = (i + off) * 2 * math.pi / n; w = math.pi / n * .92; q = []
            for f, rr, zz, ww in ((0, r0, 0, .55), (.45, lerp(r0, r1, .75), .40, 1.0), (.8, r1, .78, .72), (1, r1 * 1.0, 1.0, .06)):
                for s in (-1, 1): q.append((r * rr * math.cos(a + s * w * ww), .86 * r * rr * math.sin(a + s * w * ww), lerp(z0, z1, zz)))
            f = [(0, 2, 3, 1), (2, 4, 5, 3), (4, 6, 7, 5)]
            if z1 > z0: f = [x[::-1] for x in f]
            k.mesh(q, [x[::-1] for x in f], PLAIN, c2 if lay == 1 else c, smooth=True)

def seated_buddha(k, H, c, hair, gold=None, mat=GLOSS):
    lo = k.lod; n = 28 if lo == 0 else 10; S = lambda *a: tuple(v * H for v in a)
    def ring(z, a, b, cy, e=2.3):                                           # 超橢圓斷面
        out = []
        for i in range(n):
            t = i * 2 * math.pi / n; x, y = math.cos(t), math.sin(t); out.append(S(math.copysign(abs(x) ** (2 / e), x) * a, cy + math.copysign(abs(y) ** (2 / e), y) * b, z))
        return out
    k.loft([ring(*r) for r in ((0, .39, .27, -.05, 2.8), (.035, .435, .31, -.06, 2.6), (.09, .43, .30, -.06, 2.4), (.14, .375, .25, -.045, 2.2), (.18, .29, .185, -.01, 2.2))], mat, c, cap1=True)      # 盤坐雙腿
    k.loft([ring(*r) for r in ((.13, .215, .155, .045), (.24, .20, .14, .055), (.36, .205, .13, .06), (.48, .235, .13, .055), (.56, .255, .12, .055), (.615, .235, .10, .055), (.645, .16, .08, .05), (.668, .085, .070, .045), (.70, .070, .066, .038), (.735, .072, .068, .032))], mat, c, cap1=True)
    for s in (-1, 1):                                                        # 雙臂：上臂垂下、前臂收至腹前結印
        arm = [(.225, .055, .575, .066), (.275, .045, .50, .072), (.300, .015, .40, .070), (.285, -.045, .30, .066), (.205, -.135, .235, .058), (.115, -.185, .215, .046), (.045, -.200, .210, .036)]
        m = 10 if lo == 0 else 5; rs = []
        for i, (x, y, z, r) in enumerate(arm):
            a, b = arm[max(0, i - 1)], arm[min(len(arm) - 1, i + 1)]; d = np.array([b[j] - a[j] for j in range(3)]); d /= np.linalg.norm(d); u = np.cross(d, (0, 1, 0)); u /= np.linalg.norm(u); v = np.cross(u, d)
            rs.append([S(s * (x + r * (math.cos(t) * u[0] + math.sin(t) * v[0])), y + r * (math.cos(t) * u[1] + math.sin(t) * v[1]), z + r * (math.cos(t) * u[2] + math.sin(t) * v[2])) for t in (j * 2 * math.pi / m for j in range(m))][::s])
        k.loft(rs, mat, c, cap1=True, cap0=True)
    k.sphere(0, -.215 * H, .200 * H, .062 * H, mat, c, 14, 8, rz=.030 * H)     # 結印雙手
    hd = [(.73, .058, .062), (.748, .074, .080), (.785, .088, .096), (.83, .094, .102), (.87, .090, .098)]
    k.loft([ring(z, a, b, .018, 2.1) for z, a, b in hd], mat, c)                # 面部
    k.loft([ring(z, a, b, .024, 2.1) for z, a, b in ((.858, .096, .104), (.895, .092, .098), (.925, .070, .074), (.942, .048, .050), (.962, .046, .048), (.985, .030, .031), (.998, .004, .004))], mat, hair, cap1=True)
    for s in (-1, 1): k.box(s * .098 * H, .026 * H, .765 * H, .016 * H, .034 * H, .085 * H, mat, c)
    if lo: return
    k.box(0, -.080 * H, .795 * H, .022 * H, .030 * H, .035 * H, mat, c)          # 鼻
    for s in (-1, 1): k.box(s * .036 * H, -.0775 * H, .834 * H, .040 * H, .012 * H, .007 * H, mat, hair); k.box(s * .036 * H, -.0785 * H, .823 * H, .036 * H, .008 * H, .005 * H, PLAIN, '#2a2018')
    k.box(0, -.0785 * H, .778 * H, .034 * H, .010 * H, .007 * H, mat, hair)
    if gold: k.sphere(0, -.080 * H, .856 * H, .007 * H, mat, gold, 8, 6)
    fold = lambda pts, r=.0075: k.tube([S(*p) for p in pts], r * H, mat, c, 5)
    for i in range(6):                                                          # 袈裟衣紋：左肩斜向右腰，與盤腿橫紋
        a = i / 5; P = []
        for j in range(9):
            t = j / 8; x = lerp(.17 - .05 * a, -.19 + .02 * a, t); z = lerp(.60 - .035 * i, .43 - .05 * i, t ** 1.3); b = np.interp(z, [.13, .24, .36, .48, .56, .615], [.155, .14, .13, .13, .12, .10]); aa = np.interp(z, [.13, .24, .36, .48, .56, .615], [.215, .20, .205, .235, .255, .235])
            y = .055 - b * max(0.0, 1 - (abs(x) / aa) ** 2.3) ** (1 / 2.3); P.append((x, y - .002, z))
        fold(P)
    for i in range(4):
        z = .045 + .028 * i; aa = np.interp(z, [0, .035, .09, .14], [.39, .435, .43, .375]); bb = np.interp(z, [0, .035, .09, .14], [.27, .31, .30, .25])
        fold([(aa * math.sin(u) * .93, -.058 - bb * math.cos(u) * 1.0, z + .012 * math.cos(u * 3)) for u in (lerp(-1.15, 1.15, j / 12) for j in range(13))])

def pavilion(k, w, d, z, h, roof, color=RED, wall=LATTICE, wc=WHITE, tile=GOLD, ridge=GRIDGE, over=3.0, frieze=1.4, bay=4.2, r=.32, rh=None, lift=None, kw=None):
    """單層殿閣：內牆＋列柱＋額枋＋屋頂；回傳屋頂頂高"""
    k.box(0, 0, z, w - 2.4, d - 2.4, h, wall, wc, top=False); colonnade(k, w, d, z, h, bay, color, r); k.wall(rect(w + .3, d + .3), z + h - frieze, z + h, FRIEZE, fitv=True)
    rh = rh or min(w, d) * .30
    with k.at(0, 0, z + h): cn_roof(k, w + over * 2, d + over * 2, 0, rh, roof, tile, ridge, lift=lift if lift is not None else over * .35, eave=.35, **(kw or {}))
    return z + h + rh

# ---------------------------------------------------------------------------
# 臺中國家歌劇院：地上六層（arup.com）；曲牆立面以上下交錯的沙漏形白牆與玻璃表現；高度約 31.6 m 為推估
# ---------------------------------------------------------------------------
def theater(k):
    lo = k.lod; P = fp('ntt', 'main'); WHT = '#f1efe8'; Z = 31.6
    G = offset(P, 34); plinth(k, G, .3, 10, STONE, '#b9b4a8', GRASS, WHITE); k.poly(offset(P, 13), .42, PAVE, '#dcd6c9')
    inner = offset(P, -2.2); k.prism(inner, .4, Z - .6, GLASS, '#dfe5e4', top=False)
    k.prism(P, Z - 1.4, Z, PLAIN, WHT, top=GRASS, topc='#dfe7b4', bottom=True); k.prism(offset(P, -.0), .42, .8, PLAIN, WHT, top=PAVE, topc=WHT)
    rows = [(0.4, 9.2), (9.2, 17.6), (17.6, 24.6), (24.6, Z - 1.2)]; seg = 7 if lo == 0 else 3
    for e, (a, b) in enumerate(edges(P)):
        LL = math.dist(a, b); t = ((b[0] - a[0]) / LL, (b[1] - a[1]) / LL); nn = (t[1], -t[0]); n = round(LL / 15); w = LL / n
        at = lambda u, z, o: (a[0] + t[0] * u + nn[0] * o, a[1] + t[1] * u + nn[1] * o, z)
        for r, (z0, z1) in enumerate(rows):
            off = .5 if r % 2 else 0
            if r: k.quad(at(0, z0 - .35, .02), at(LL, z0 - .35, .02), at(LL, z0 + .35, .02), at(0, z0 + .35, .02), PLAIN, WHT)
            for i in range(n + 1):
                c = (i + off) * w + (.16 * w * math.sin(i * 3.7 + r * 2.9 + e * 1.3) if 0 < i < n else 0); wob = .85 + .55 * math.sin(i * 2.3 + r * 1.7 + e)
                if c - w / 2 >= LL: continue
                L_, R_, Li, Ri = [], [], [], []
                for j in range(seg + 1):
                    s = j / seg * 2 - 1; hw = w * (.12 * wob + (.44 - .12 * wob) * abs(s) ** (2.2 + .6 * math.sin(i + r))); z = lerp(z0, z1, j / seg); x0, x1 = max(0, c - hw), min(LL, c + hw)
                    if x1 <= x0: x0 = x1 = min(max(c, 0), LL)
                    L_.append(at(x0, z, 0)); R_.append(at(x1, z, 0)); Li.append(at(x0, z, -2.1)); Ri.append(at(x1, z, -2.1))
                m = seg + 1; k.mesh(L_ + R_, [(j, m + j, m + j + 1, j + 1) for j in range(seg)], PLAIN, WHT)
                if lo == 0: k.mesh(L_ + Li, [(j, j + 1, m + j + 1, m + j) for j in range(seg)], PLAIN, '#e4e1d8', smooth=True); k.mesh(R_ + Ri, [(j, m + j, m + j + 1, j + 1) for j in range(seg)], PLAIN, '#e4e1d8', smooth=True)
    with k.at(0, 0, 0, 58):                                                    # 屋頂庭園：曲面天窗與設備量體
        for i, (x, y, rx, ry, h) in enumerate(((-38, 8, 9, 6, 4.0), (-12, -10, 12, 8, 6.5), (16, 10, 8, 6, 3.5), (38, -8, 10, 7, 5.0), (-30, -20, 5, 4, 2.6), (30, 20, 6, 4, 2.6), (2, 22, 5, 4, 3.0))):
            if lo and i > 3: continue
            k.lathe(x, y, [(rx, Z), (rx * .72, Z + h * .4), (rx * .70, Z + h * .7), (rx * .86, Z + h), (.01, Z + h)], PLAIN, WHT, 20, ell=ry / rx)
        if lo == 0:
            for i in range(26): k.tree(-54 + (i * 37 % 108), -28 + (i * 23 % 56), Z, 2.6 + (i * 7 % 5) * .3)
            shrubs(k, [(-56 + (i * 41 % 113), -29 + (i * 19 % 59)) for i in range(70)], .8, Z)
            for i, (x0, y0, x1, y1) in enumerate(((-52, -2, 52, -1), (-24, -24, -22, 24), (24, -22, 27, 24))): k.prism([(x0, y0), (x1, y0 + .1), (x1, y1 + 1.6), (x0, y1 + 1.6)] if i == 0 else [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], Z, Z + .08, PAVE, '#d9d2c2')
        k.poly(ellipse(46, 9, 28, 0, -52), .46, WATER, '#3f6a72')
        if lo == 0:
            pool_edge(k, ellipse(46, 9, 28, 0, -52), .42, .6, .2, '#dcd8cc'); lamps(k, [(x, y, a) for y, a in ((-64, 180), (41, 0)) for x in range(-78, 79, 17)], .3, 4.4); benches(k, [(x, -39, 0) for x in range(-40, 41, 16)] + [(x, 37, 0) for x in range(-60, 61, 20)], .42)
            for sx in (-1, 1): hedge(k, [(sx * 48, -66), (sx * 48, -46)], .9, .7); bed(k, sx * 70, -44, 26, 3, .3, c=FLOWERS[0] if sx > 0 else None)
            shrubs(k, scatter([(-86, 40), (86, 40), (86, 46), (-86, 46)], 5, 74, .5), .8)
        grove(k, scatter([(-86, 44), (86, 44), (86, 66), (-86, 66)], 11, 71, 2) + scatter([(-90, -66), (-50, -66), (-50, -48), (-90, -48)], 11, 72, 0) + scatter([(52, -66), (90, -66), (90, -48), (52, -48)], 11, 73, 0), 7.5)

# ---------------------------------------------------------------------------
# 八卦山大佛：像高 22 m（觀光署景點頁「七丈二尺」）、基座與大佛殿；朝西南西（參道軸線方位取自 OSM 建物排列）
# ---------------------------------------------------------------------------
def buddha(k):
    lo = k.lod; ax = 25.7
    G = [(-120, -38), (-96, -52), (-40, -46), (20, -56), (118, -52), (126, 0), (118, 52), (20, 56), (-40, 46), (-96, 52), (-120, 38)]
    with k.at(0, 0, 0, ax):
        k.prism(G, -16, .3, STONE, '#a39c8e', PAVE, '#cbc3b4')
        for s in (-1, 1): k.poly([(-34, s * 30), (118, s * 30), (118, s * 48), (20, s * 52), (-34, s * 42)], .36, GRASS, WHITE)
    for n in ('wingn1', 'wings1', 'wingn2', 'wings2'):                            # 兩側廂房（黃瓦）
        P = fp('buddha', n); cx, cy = mid(P); LL = max(math.dist(P[0], P[1]), math.dist(P[1], P[2])); W = min(math.dist(P[0], P[1]), math.dist(P[1], P[2]))
        with k.at(cx, cy, .3, 26.5): k.box(0, 0, 0, LL, W, .8, STONE, MARBLE); pavilion(k, LL - 3, W - 2.6, .8, 4.6, 'xs', over=1.7, bay=4.4, rh=3.4)
    cx, cy = mid(fp('buddha', 'hall'))
    with k.at(cx, cy, .3, ax - 90):                                               # 大雄寶殿：三層宮殿式，正面朝大佛（−Y）
        k.box(0, 0, 0, 38, 32, 2.2, STONE, MARBLE, top=PAVE, topc='#dcd5c5'); balustrade(k, rect(37, 31), 2.2, 1.0, WHITE); steps(k, 0, -16, 2.2, -21, 0, 14)
        pavilion(k, 32, 24, 2.2, 6.2, 'skirt', over=3.4, rh=2.6, kw=dict(flat=(26, 18))); pavilion(k, 27, 19, 10.6, 4.8, 'skirt', over=3.0, rh=2.4, kw=dict(flat=(20, 13))); pavilion(k, 21, 14, 17.6, 4.6, 'xs', over=3.4, rh=6.2, lift=1.6)
    with k.at(0, 0, .3, ax - 90):                                                  # 大佛本體：朝 −Y（西南西）
        k.box(0, 0, 0, 34, 32, 1.4, STONE, '#cfc8ba', top=PAVE, topc='#d8d1c2'); balustrade(k, rect(33, 31), 1.4, 1.0, WHITE)
        P = ngon(8, 13.2, a0=math.pi / 8); k.prism(P, 1.4, 5.0, STONE, '#b8584a', PLAIN, '#d9c08a'); k.prism(offset(P, .8), 5.0, 5.5, PLAIN, '#e2cf9c', bottom=True)
        for i in range(8):
            with k.at(0, 0, 0, i * 45 + 90): k.box(0, -12.25, 1.6, 5.4, .3, 2.9, LATTICE, WHITE)
        with k.at(0, 0, 5.5): lotus(k, 11.4, 0, 3.2, 16, '#8a6a34', '#a07d40')
        with k.at(0, .6, 8.5): seated_buddha(k, 19.4, '#7a5a30', '#4d3820', '#d8b45c')
        for s in (-1, 1):                                                          # 參道兩側石獅與燈柱
            with k.at(s * 9.5, -21, 0): k.box(0, 0, 0, 3.4, 4.4, 2.2, STONE, MARBLE); k.sphere(0, .3, 3.4, 1.5, PLAIN, '#cfc9bb', 12, 8, rz=1.7); k.sphere(0, -1.0, 5.1, 1.15, PLAIN, '#cfc9bb', 12, 8)
            if lo == 0:
                for i in range(6): k.box(s * 13, -30 - i * 11, 0, .5, .5, 3.6, STONE, WHITE); k.box(s * 13, -30 - i * 11, 3.6, .9, .9, 1.0, LIGHT, '#fff1d0'); k.box(s * 13, -30 - i * 11, 4.6, 1.3, 1.3, .3, PLAIN, '#a08a5a')
        k.lathe(0, -64, [(15, .4), (15, 1.2), (14, 1.2), (14, .7)], STONE, WHITE, 32); k.poly(ngon(32, 14.2, 0, -64), .75, WATER, '#3c6b70')     # 圓形水池
        k.lathe(0, -64, [(3.2, .7), (2.6, 2.2), (3.6, 2.7), (.01, 2.7)], STONE, MARBLE, 16)
        if lo == 0:
            stripes(k, 25, 100, 0, -52, .315, 12.5, .7, c='#a2978a'); benches(k, [(s * 15.6, y, 90 * s) for s in (-1, 1) for y in (-36, -47, -80, -91)], .3)
            for s in (-1, 1): hedge(k, [(s * 17.5, -24), (s * 17.5, -98)], .9, .7); [bed(k, s * 20.5, y, 9, 2.4, .3, 90, c=FLOWERS[(i + (s > 0)) % 5]) for i, y in enumerate((-32, -48, -80, -92))]
            k.lathe(0, -27, [(.9, .4), (.7, .9), (1.3, 1.4), (1.4, 2.2), (1.2, 2.3), (1.1, 1.9), (.01, 1.8)], METAL, '#8a6a3c', 14)      # 香爐
        steps(k, 0, -96, .3, -120, -12, 26)
    with k.at(0, 0, 0, ax): grove(k, scatter([(-34, 31), (118, 31), (118, 47), (-34, 41)], 9, 81, 1) + scatter([(-34, -31), (118, -31), (118, -47), (-34, -41)], 9, 82, 1), 8.5, (0, 0, 0, 1)); shrubs(k, scatter([(-30, 32), (116, 32), (116, 46), (-30, 40)], 8, 83, 1) + scatter([(-30, -32), (116, -32), (116, -46), (-30, -40)], 8, 84, 1), .8, .35)

# ---------------------------------------------------------------------------
# 中台禪寺：高 136 m（en.wikipedia.org/wiki/Chung_Tai_Chan_Monastery）；山字形塔樓、金色頂飾；細部配置為推估
# ---------------------------------------------------------------------------
def chungtai(k):
    lo = k.lod; ST, ST2, CU = '#cdb79a', '#b99f7e', '#b98a3a'; M = fp('chungtai2', 'main')
    with k.at(0, 0, 0, 56):                                                          # +X 沿長軸（東北）、−Y 為正面（東南，推估）
        k.prism([(-150, -118), (150, -118), (150, 86), (-150, 86)], -26, .3, STONE, '#a59a88', GRASS, WHITE); k.poly(rect(150, 46, 0, -92), .42, PAVE, '#d9cfbe'); k.poly(rect(30, 40, 0, -72), .44, PAVE, '#c9bca6')
        def block(cx, cy, w, d, z0, z1, taper=1.0, m=WINDOW, c=ST, cap=True):          # 石材量體：四角實牆＋中段開窗
            P, Q = rect(w, d, cx, cy), rect(w * taper, d * taper, cx, cy); k.wall(P, z0, z1, m, c, P1=Q); k.poly(Q, z1, PAVE, '#b3a48c')
            if cap: k.prism(offset(Q, .8), z1 - .2, z1 + 1.4, PLAIN, ST2, bottom=True, top=PAVE, topc='#b3a48c')
            if lo == 0:
                for (x, y), (u, v) in zip(P, Q):
                    sx, sy = math.copysign(1, x - cx), math.copysign(1, y - cy); k.beam((x - sx * 1.6, y - sy * 1.6, z0), (u - sx * 1.6, v - sy * 1.6, z1), 4.4, 4.4, STONE, ST2)
        block(0, 6, 212, 78, .3, 24); block(0, 10, 168, 66, 24, 40); block(0, 12, 122, 56, 40, 58)
        for s in (-1, 1):                                                              # 兩側斜坡翼樓
            pts = [(s * 106, -31, 25), (s * 106, 43, 25), (s * 62, 43, 58), (s * 62, -31, 58), (s * 62, 43, 25), (s * 62, -31, 25)]
            f = [(0, 1, 2, 3), (1, 4, 2), (5, 0, 3)]; k.mesh(pts, f if s > 0 else [x[::-1] for x in f], PANEL, CU)
            block(s * 47, 12, 24, 40, 58, 84, .94); block(s * 88, -36, 26, 24, .3, 34, .94)
            with k.at(s * 47, 12, 85.4): poly_roof(k, [(x * 1.12, y * 1.12) for x, y in rect(22, 37)], rect(1, 15), 0, 10, CU, '#d8a94c', lift=.8, eave=.8, rw=.6); k.box(0, 0, 9.6, 1.6, 16, 1.6, GLOSS, '#d8a94c')
            with k.at(s * 88, -36, 35.6): poly_roof(k, rect(27, 25), rect(1, 1), 0, 9, CU, '#d8a94c', lift=.8, eave=.8, rw=.6)
        block(0, 12, 58, 48, 58, 88, .95); block(0, 12, 44, 38, 88, 104, .92)
        for i in range(4):                                                              # 中央塔四面的長窗
            with k.at(0, 12, 0, i * 90):
                w, dd = (30, 24.2) if i % 2 == 0 else (22, 29.2); k.box(0, -dd, 60, w, 1.6, 25, GLASS, '#cdbfa8', top=PLAIN, topc=ST2)
                if lo == 0:
                    for j in range(5): k.box(-w / 2 + w * j / 4, -dd - .9, 59, 1.2, 1.2, 27, STONE, ST)
        O = ngon(8, 17, 0, 12, math.pi / 8); k.prism(O, 104, 112, STONE, ST, top=PLAIN, topc=ST2); k.prism(offset(O, 1.2), 111.4, 113, PLAIN, '#d8a94c', bottom=True, top=PLAIN, topc='#d8a94c')
        with k.at(0, 12, 113): lotus(k, 12.5, 0, 6.5, 12, '#d9a63a', '#edc25a')         # 金色蓮座與寶珠
        k.lathe(0, 12, [(9.0, 119), (10.4, 122), (9.6, 126), (6.4, 130), (2.6, 132.6), (1.0, 134.2), (.2, 136)], GLOSS, '#e9b944', 28)
        # 前殿（四天王殿）：銅金大斜頂
        k.box(0, -48, .3, 84, 32, 15, STONE, ST, top=False); k.box(0, -64.4, 1.2, 30, 1.0, 12, GLASS, '#a8916c')
        for x in ((-34, -26, -18, 18, 26, 34) if lo == 0 else ()): k.box(x, -64.6, .3, 2.6, 1.8, 15, STONE, ST2)
        with k.at(0, -46, 15.3): cn_roof(k, 98, 46, 0, 17, 'hip', CU, '#d8a94c', lift=2.6, lr=44, eave=1.0, soffit='#8a6a3a')
        steps(k, 0, -65, 1.6, -74, .4, 34)
        for x in (-46, 46): k.cyl(x, -84, .3, .5, 16, METAL, '#d9dcda', 8, r1=.25)
        if lo == 0:                                                                      # 前庭：分割帶、綠籬、路燈、放生池；屋頂平台設備
            stripes(k, 150, 46, 0, -92, .435, 15, .8, c='#aa9d88'); lamps(k, [(x, -113, 180) for x in range(-70, 71, 14)] + [(x, -70, 0) for x in range(-70, 71, 14) if abs(x) > 20], .4, 4.6, 1, '#6b5a40')
            for s in (-1, 1):
                hedge(k, [(s * 76.5, -115), (s * 76.5, -69)], 1.3, .9); hedge(k, [(s * 22, -68.4), (s * 74, -68.4)], 1.1, .8); Q = ellipse(11, 6, 24, s * 40, -92); pool_edge(k, Q, .42, .6, .3, '#cbbfa8'); k.poly(Q, .55, WATER, '#3c6258'); lily_pads(k, Q, .57, 40, 96 + s); benches(k, [(s * (24 + i * 11), -80, 0) for i in range(4)], .42); [bed(k, s * (28 + 15 * i), -108, 10, 2.4, .42, c=FLOWERS[i]) for i in range(3)]
                roof_plant(k, rect(18, 60, s * 95, 12), 24, 97 + s, 9, 2, kinds=(0, 4, 4, 3))
        grove(k, scatter([(-148, -116), (-80, -116), (-80, -60), (-148, -60)], 13, 91, 3) + scatter([(80, -116), (148, -116), (148, -60), (80, -60)], 13, 92, 3) + scatter([(-148, 56), (148, 56), (148, 84), (-148, 84)], 13, 93, 2), 10, (0, 1, 0))
    P = fp('chungtai2', 'hall'); cx, cy = mid(P)
    with k.at(cx, cy, .3, 15): k.box(0, 0, -22, 84, 50, 22, STONE, '#a59a88', top=PAVE, topc='#cfc4b2'); pavilion(k, 70, 36, 0, 11, 'xs', color='#8a5a34', tile=CU, ridge='#d8a94c', over=3.4, rh=10)

# ---------------------------------------------------------------------------
# 慈恩塔：塔高 46 m（觀光署景點頁）；八角、下三層白色塔基、上九層紅柱金紅屋簷（層數與配色推估，需驗證）
# ---------------------------------------------------------------------------
def cien(k):
    lo = k.lod; TI, TR = '#b4552a', '#d28a3c'
    plinth(k, ngon(16, 30), .3, 16, STONE, '#a39c8e', PAVE, '#cfc7b8'); k.prism([(-18, -92), (18, -92), (18, -25), (-18, -25)], -16, .28, STONE, '#a39c8e', PAVE, '#cbc3b4')
    O = lambda r: ngon(8, r, a0=math.pi / 8)
    z = .3
    for i, (r, h) in enumerate(((11.5, 2.2), (9.6, 2.4), (8.0, 2.6))): k.prism(O(r), z, z + h, STONE, WHITE, PAVE, '#e4dfd2'); z += h; balustrade(k, O(r - .3), z, .95, WHITE, bay=2.4)
    n = 9; H0 = 34.0 / n * 1.0
    for i in range(n):
        r = 4.7 - 1.7 * i / (n - 1); h = 3.72 - .22 * i / n; k.prism(O(r), z, z + h, PLAIN, '#efe6d3', top=False)
        for j in range(8):
            with k.at(0, 0, 0, j * 45 + 90):
                ap = r * math.cos(math.pi / 8)
                if j % 2 == 0: k.box(0, -ap, z + .35, r * .34, .16, h * .6, PLAIN, '#5a2016')
                elif lo == 0: k.box(0, -ap, z + h * .35, r * .36, .14, h * .3, LATTICE, WHITE)
            if lo == 0: x, y = O(r + .05)[j]; k.cyl(x, y, z, .17, h, PLAIN, RED, 6, cap=False)
        k.wall(O(r + .12), z + h - .55, z + h, FRIEZE, fitv=True)
        rr = r + 1.55; top = i == n - 1
        if not top:
            poly_roof(k, O(rr), O(r - .35), z + h - .05, .95, TI, TR, lift=.42, eave=.16, soffit='#7a3320', rw=.16)
            if lo == 0: balustrade(k, O(r + .55), z + h + .75, .7, '#b23a26', bay=1.4, post=.12)
            z += h + .30
        else: poly_roof(k, O(rr), O(.25), z + h - .05, 2.9, TI, TR, lift=.6, eave=.2, soffit='#7a3320', rw=.2); z += h + 2.7
    k.lathe(0, 0, [(.7, z), (.9, z + .4), (.35, z + .8), (.75, z + 1.2), (.3, z + 1.6), (.55, z + 2.0), (.2, z + 2.4), (.05, 46)], GLOSS, '#e6b93a', 12)
    cx, cy = mid(fp('cien', 'hall'))
    with k.at(cx, cy, .3): k.box(0, 0, 0, 27, 17, 1.2, STONE, MARBLE); pavilion(k, 23, 13, 1.2, 5.4, 'xs', tile=TI, ridge=TR, over=2.6, rh=5.2); steps(k, 0, -8.5, 1.2, -11, 0, 8)
    if lo == 0:
        lamps(k, [(s * 16.6, y, 90 * s) for s in (-1, 1) for y in range(-88, -28, 12)], .3, 4.0, 1, '#d9d4c6'); benches(k, [(18.5 * math.cos(t), 18.5 * math.sin(t), math.degrees(t) - 90) for t in (i * math.pi / 4 + .2 for i in range(8))], .3); stripes(k, 35, 66, 0, -58.5, .295, 11.7, .6, c='#a49a8b')
        rail(k, [(-17.4, -26), (-17.4, -91), (17.4, -91), (17.4, -26)], .28, 1.05, '#e9e4d6'); rail(k, [p for p in ngon(16, 29.4) if not (abs(p[0]) < 18 and p[1] < 0)][:12], .3, 1.05, '#e9e4d6'); shrubs(k, [(23 * math.cos(t), 23 * math.sin(t)) for t in (i * .24 for i in range(26)) if not (abs(23 * math.cos(t)) < 7 and math.sin(t) < 0)], .8)
    grove(k, [p for p in scatter(ngon(16, 29), 7, 95, 2) if math.hypot(*p) > 17 and not (abs(p[0]) < 6 and p[1] < 0)], 8, (0, 1))

# ---------------------------------------------------------------------------
# 高雄 85 大樓：屋頂 347.5 m、含尖頂 378 m，裙樓 50 m、雙塔腳至 190 m（皆為 OSM height）
# ---------------------------------------------------------------------------
def k85(k):
    lo = k.lod; G1, G2, FR, ST = '#7f9298', '#8fa1a5', '#c9c3b6', '#cfc8ba'
    with k.at(0, 0, 0, -71):                                                            # +X 沿長軸
        plinth(k, rect(158, 84), .3, 10, STONE, '#b8b2a6', PAVE, '#cbc5ba')
        P = rect(143, 68); k.prism(P, .3, 12, GLASS, '#9aa3a2', top=False); k.prism(P, 12, 50, WINDOW, ST, PAVE, '#a9a397'); k.prism(offset(P, .8), 11.4, 12.6, PLAIN, FR, bottom=True); k.prism(offset(P, .8), 49, 51.2, PLAIN, FR, bottom=True, top=PAVE, topc='#a9a397')
        def shaft(cx, w, d, z0, z1, c=G1, cut=5.0):                                       # 玻璃塔身：四角退縮＋石材壁柱
            Q = [(cx - w / 2 + cut, -d / 2), (cx + w / 2 - cut, -d / 2), (cx + w / 2, -d / 2 + cut), (cx + w / 2, d / 2 - cut), (cx + w / 2 - cut, d / 2), (cx - w / 2 + cut, d / 2), (cx - w / 2, d / 2 - cut), (cx - w / 2, -d / 2 + cut)]
            k.prism(Q, z0, z1, GLASS, c, PAVE, '#8f9290', bottom=z0 > 60)
            q = 11 if lo == 0 else 18; nx, ny = max(2, round(w / q)), max(2, round(d / q))
            for i in range(nx + 1):
                x = cx - w / 2 + cut + (w - 2 * cut) * i / nx
                for s in (-1, 1): k.box(x, s * (d / 2 + .1), z0, 1.7, 1.2, z1 - z0, PLAIN, FR, top=False)
            for j in range(ny + 1):
                y = -d / 2 + cut + (d - 2 * cut) * j / ny
                for s in (-1, 1): k.box(cx + s * (w / 2 + .1), y, z0, 1.2, 1.7, z1 - z0, PLAIN, FR, top=False)
            for z in (range(int(z0) + 24, int(z1) - 6, 24) if lo == 0 else ()): k.prism(offset(Q, .55), z, z + 1.8, PLAIN, FR, top=PLAIN, bottom=True)
            k.prism(offset(Q, .9), z1 - 1.6, z1 + 1.0, PLAIN, FR, bottom=True, top=PAVE, topc='#9a978f')
        for s in (-1, 1): shaft(s * 36, 55, 66, 51, 176); shaft(s * 33, 46, 62, 176, 190, G2)
        for i, (w, z0, z1) in enumerate(((86, 145, 158), (74, 158, 171), (64, 171, 184))): k.prism(rect(w, 58), z0, z1, GLASS, G1, PLAIN, FR, bottom=True)   # 雙腿向中央收攏
        k.box(0, 0, 51, 15, 60, 19, GLASS, '#a9b6b6', top=PAVE, topc=FR)
        shaft(0, 53, 66, 184, 262); shaft(0, 46, 58, 262, 300, G2); shaft(0, 38, 48, 300, 322); k.prism(rect(32, 28), 322, 335, GLASS, G2, PLAIN, FR)
        k.mesh([(-16, -14, 335), (16, -14, 335), (16, 14, 335), (-16, 14, 335), (-3, -3, 347.5), (3, -3, 347.5), (3, 3, 347.5), (-3, 3, 347.5)], [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)], PANEL, '#c9ced0')
        k.cyl(0, 0, 347, 1.6, 27, METAL, '#e4e8ea', 10, r1=.35); k.sphere(0, 0, 376, 1.1, BEACON, WHITE, 8, 6)
        for sx in (-1, 1):
            for sy in (-1, 1): k.box(sx * 58, sy * 31, 51.2, 1, 1, 1.2, BEACON, WHITE)
        for s in (-1, 1): k.box(s * 45, 0, 191, 1.6, 1.6, 2.2, BEACON, WHITE)
        if lo == 0:
            for i in range(9): k.box(-64 + i * 16, 34.6, 4, 9, 1.2, .5, PLAIN, FR); k.box(-64 + i * 16, -34.6, 4, 9, 1.2, .5, PLAIN, FR)
            for x, y, w, d in ((-20, 12, 12, 8), (22, -14, 10, 12), (62, 0, 8, 22), (-62, 6, 8, 18)): k.box(x, y, 51.2, w, d, 4, PANEL, '#b9bbb8')
            roof_plant(k, rect(141, 66), 51.2, 105, 11, 4, keep=[rect(w, d, x, y) for x, y, w, d in ((-20, 12, 12, 8), (22, -14, 10, 12), (62, 0, 8, 22), (-62, 6, 8, 18), (36, 0, 57, 68), (-36, 0, 57, 68), (0, 0, 16, 61))], fill=.8); parapet(k, offset(P, -.2), 51.2, 1.0)
            lamps(k, along(rect(153, 79), 19, True), .3, 5.5, 2); bollards(k, along(rect(157, 83), 5, True), .3); [bed(k, -66 + i * 12, s * 37.6, 7, 1.8, .3, c=FLOWERS[i % 5] if i % 2 else None) for i in range(12) for s in (-1, 1)]
        grove(k, [(-74 + i * 12.3, s * 39.5) for i in range(13) for s in (-1, 1)], 8, 2)

# ---------------------------------------------------------------------------
# 高雄展覽館：高 27 m（OSM height）、海浪造形連續波浪屋面（波數為推估）
# ---------------------------------------------------------------------------
def expo(k):
    lo = k.lod; P = [(x + 181, y + 420) for x, y in fp('k85', 'expo')]; W = '#eceeec'
    plinth(k, offset(P, 16), .3, 10, STONE, '#b0aa9e', PAVE, '#d2ccc0'); g = Polygon(P)
    k.prism(offset(P, -7), .3, 13, GLASS, '#c4d2d4', top=False)
    with k.at(0, 0, 0, 19):                                                             # +X 沿長軸：屋面沿 X 起伏，兩側出挑
        Q = Polygon(local(P, 0, 0, 19)); x0, y0, x1, y1 = Q.bounds; n = 84 if lo == 0 else 22; m = 8 if lo == 0 else 3; T, B = [], []
        for i in range(n + 1):
            x = lerp(x0 + .6, x1 - .6, i / n); c = Q.intersection(Polygon([(x - .05, y0 - 9), (x + .05, y0 - 9), (x + .05, y1 + 9), (x - .05, y1 + 9)])).bounds; ya, yb = c[1], c[3]; u = (x - x0) / (x1 - x0); r1, r2 = [], []
            for j in range(m + 1):
                v = j / m; y = lerp(ya, yb, v); ph = u * 5 * 2 * math.pi; z = 17.5 + 5.2 * math.sin(ph + v * 1.5) * (0.55 + .45 * v) + 4.2 * math.sin(math.pi * v) + 2.2 * v; r1.append((x, y, min(z, 27))); r2.append((x, y, min(z, 27) - 1.5 - 1.2 * math.sin(math.pi * v)))
            T.append(r1); B.append(r2)
        w = m + 1; F = lambda flip: [((i * w + j, (i + 1) * w + j, (i + 1) * w + j + 1, i * w + j + 1)[::(-1 if flip else 1)]) for i in range(n) for j in range(m)]
        pt, pb = [p for r in T for p in r], [p for r in B for p in r]; k.mesh(pt, F(False), PANEL, W, [(p[0] / 4, p[1] / 4) for p in pt], True); k.mesh(pb, F(True), PLAIN, '#d9dcda', smooth=True)
        for i in range(n):
            k.quad(B[i][0], B[i + 1][0], T[i + 1][0], T[i][0], PLAIN, WHITE); k.quad(B[i + 1][m], B[i][m], T[i][m], T[i + 1][m], PLAIN, WHITE)
        for i, s in ((0, 1), (n, -1)):
            for j in range(m): q = [B[i][j + 1], B[i][j], T[i][j], T[i][j + 1]]; k.quad(*(q if s > 0 else q[::-1]), PLAIN, WHITE)
        for i in range(2, n - 1, 6 if lo == 0 else 5):                                      # 立面玻璃與斜柱
            for j, s in ((0, 1), (m, -1)):
                x, y, z = B[i][j]; k.beam((x, y + s * 6.8, .3), (x + 3, y + s * 1.2, z + .3), .7, .7, METAL, '#e3e6e5')
        for i in range(n):
            for j, s in ((0, 1), (m, -1)):
                a, b = B[i][j], B[i + 1][j]; q = [(a[0], a[1] + s * 7, 11), (b[0], b[1] + s * 7, 11), (b[0], b[1] + s * 7, b[2] + .8), (a[0], a[1] + s * 7, a[2] + .8)]; k.quad(*(q if s > 0 else q[::-1]), GLASS, '#c4d2d4', [(p[0] / 12, p[2] / 8) for p in (q if s > 0 else q[::-1])])
    if lo == 0:
        E_ = offset(P, 13); lamps(k, along(E_, 19, True), .3, 5.0, 2, '#d9dcda'); benches(k, along(offset(P, 10), 17, True), .3); bollards(k, along(offset(P, 15.2), 5, True), .3); grove(k, [q[:2] for q in along(E_, 12, True, start=.95)], 8, 2)
        with k.at(0, 0, 0, 19):                                                             # 屋脊排煙天窗與檢修步道
            for i in range(4, n - 3, 4): x, y, z = T[i][4]; k.box(x, y, z - .1, 1.6, 7.0, .55, METAL, '#cfd5d5'); k.box(x, y, z + .4, 1.2, 6.4, .12, GLASS, '#8fa3a8')
            for i in range(n):
                for j in (2, 6): a, b = T[i][j], T[i + 1][j]; k.beam((a[0], a[1], a[2] + .1), (b[0], b[1], b[2] + .1), .5, .35, METAL, '#b9bfbf')

# ---------------------------------------------------------------------------
# 高雄流行音樂中心：海音館與高低塔、礁群展覽區、海豚建築群（en.wikipedia.org/wiki/Kaohsiung_Music_Center）；塔高為推估
#   為配合世界水平 0.5 倍的陸地寬度，礁群與海豚 02～04 整組向西移 95 m
# ---------------------------------------------------------------------------
def kpop(k):
    lo = k.lod; W, HX = '#eff1ef', '#dfe6e7'; dx = -95; H = fp('kpop', 'hall'); C = (-68.0, 4.0); G = [(-198, -118), (-150, -150), (-20, -60), (40, -48), (250, -48), (250, 142), (-60, 142), (-150, 60)]
    k.prism(G, -12, .3, STONE, '#a9a294', PAVE, '#cbc6bb'); k.poly([(18, -46), (52, -46), (48, 40), (28, 140), (-6, 140), (10, 60)], .42, WATER, '#2f5f6c')
    k.prism(H, .3, 9, GLASS, '#b7c6c9', top=False); k.prism(offset(H, 1.2), 9, 24, PANEL, W, PANEL, '#d5dad9', bottom=True); k.prism(offset(H, 1.6), 22.8, 24.6, PLAIN, WHITE, bottom=True, top=PANEL, topc='#d5dad9')
    def hexfield(a, b, z0, z1, s, seed, c):                                                  # 立面蜂巢框（六角環，外凸 0.35 m）
        LL = math.dist(a, b); t = ((b[0] - a[0]) / LL, (b[1] - a[1]) / LL); nn = (t[1], -t[0]); hh = s * math.sqrt(3); r = np.random.default_rng(seed); nx = max(1, round((LL - s * .5) / (1.5 * s))); sx = (LL - .5 * s) / nx / 1.5
        for i in range(nx):
            u0 = (.75 + 1.5 * i) * sx + .0; m = int((z1 - z0) / hh)
            for j in range(m):
                z = z0 + (j + (.5 if i % 2 else 0) + .5) * hh
                if z + hh / 2 > z1: continue
                kk = .62 + .22 * r.random(); ring = [[(a[0] + t[0] * (u0 + sx * q * math.cos(g)) + nn[0] * .4, a[1] + t[1] * (u0 + sx * q * math.cos(g)) + nn[1] * .4, z + s * q * math.sin(g)) for g in (h * math.pi / 3 for h in range(6))] for q in (1.0, kk)]
                k.mesh(ring[0] + ring[1], [(h, (h + 1) % 6, 6 + (h + 1) % 6, 6 + h) for h in range(6)], PLAIN, c)
    for (cx, cy), h, r, tw, sd in (((-74, 14), 102, 19.5, 12, 1), ((-54, -30), 74, 16.5, -10, 2)):    # 高塔、低塔：六角柱、上段外擴
        P = ngon(6, r, cx, cy, math.radians(tw)); Q = ngon(6, r * 1.10, cx, cy, math.radians(tw)); zm = h * .55
        k.prism(P, 24, zm, GLASS, '#c3d0d3', top=False); k.prism(Q, zm, h, GLASS, '#b6c6cb', PANEL, '#cfd5d4', bottom=True)
        k.prism(offset(P, .7), zm - 2.2, zm + .4, PLAIN, WHITE, bottom=True); k.prism(offset(Q, .7), h - 1.6, h + 1.6, PLAIN, WHITE, bottom=True, top=PANEL, topc='#cfd5d4')
        for e, (a, b) in enumerate(edges(P)):
            if lo == 0: hexfield(a, b, 25, zm - 2, 3.1, sd * 10 + e, WHITE)
            k.beam((*a, 24), (*a, zm), 1.2, 1.2, PLAIN, WHITE)
        for e, (a, b) in enumerate(edges(Q)):
            if lo == 0: hexfield(a, b, zm + .6, h - 1.4, 3.4, sd * 20 + e, WHITE)
            k.beam((*a, zm), (*a, h), 1.3, 1.3, PLAIN, WHITE)
        k.box(cx, cy, h + 1.6, .9, .9, 3, BEACON, WHITE); k.prism(ngon(6, r * .55, cx, cy), h + 1.6, h + 5, PANEL, '#c3caca')
    sh = [(-74, 14, 21), (-100, -28, 17), (-120, -62, 14)]                                    # 海音館屋面：六角泡群
    for i, (x, y) in enumerate([p for p in scatter(offset(H, -4), 15, 7, 1) if math.dist(p, (-74, 14)) > 28 and math.dist(p, (-54, -30)) > 25]):
        if lo and i % 3: continue
        r = 7.8 if i % 2 else 6.4; h = 24.6 + 1.5 + (i * 37 % 10) * .42; k.prism(ngon(6, r, x, y), 24.4, h, PANEL, HX, top=False); k.lathe(x, y, [(r, h), (r * .72, h + 1.6), (.01, h + 2.3)], PANEL, W, 6, smooth=False)
    R = [(x + dx, y) for x, y in fp('kpop', 'reef')]                                             # 礁群：架高六角平台群
    k.prism(offset(R, -9), .3, 9.5, GLASS, '#bccacb', top=False); k.prism(R, 9.5, 12.0, PLAIN, WHITE, PANEL, '#dde1df', bottom=True)
    g = Polygon(R).buffer(-5.4); s = 7.4; ii = 0
    for i in range(24):
        for j in range(20):
            x, y = R[0][0] - 90 + i * 1.5 * s, -40 + (j + (.5 if i % 2 else 0)) * s * math.sqrt(3)
            if not g.contains(Point(x, y)): continue
            ii += 1
            if lo and ii % 3: continue
            h = 12.0 + (ii * 29 % 7) * .75; k.prism(ngon(6, s * .93, x, y), 11.9, h + 1.4, PLAIN, WHITE, GRASS if ii % 4 == 0 else (GLASS if ii % 5 == 0 else PANEL), '#dfe7b4' if ii % 4 == 0 else '#dfe4e3')
            if lo == 0 and ii % 2: k.cyl(x, y, .3, .55, 9.4, PLAIN, WHITE, 8, cap=False)
    for n_, s_ in (('d1', 0), ('d2', dx), ('d3', dx), ('d4', dx)):                                # 海豚：弓形綠屋頂小館
        P = [(x + s_, y) for x, y in fp('kpop', n_)]; cx, cy = mid(P); q = Polygon(P).minimum_rotated_rectangle.exterior.coords; a, b = max(((q[0], q[1]), (q[1], q[2])), key=lambda e: math.dist(*e)); ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        with k.at(cx, cy, .3, ang):
            LL = math.dist(a, b); n = 14 if lo == 0 else 5; rs = []
            for i in range(n + 1):
                u = i / n; w = max(.35, 7.4 * math.sin(math.pi * min(1, u * .86 + .07)) ** .8); h = max(.3, 9.5 * math.sin(math.pi * u ** .8)); rs.append([(lerp(-LL / 2, LL / 2, u), y * w, z * h) for y, z in ((-1, 0), (-.98, .62), (-.55, .98), (.35, 1.0), (.95, .55), (1, 0))])
            k.loft([r[1:5] for r in rs][::-1], GRASS, '#e4ecb8', closed=False, uvm=(14, 14)); k.loft([[r[0], r[1]] for r in rs][::-1], GLASS, '#c2cfcf', closed=False, uvm=(12, 8)); k.loft([[r[4], r[5]] for r in rs][::-1], PLAIN, WHITE, closed=False)
    if lo == 0:                                                                                   # 水岸：欄杆、路燈、長椅、木棧道
        rail(k, [(-150, 60), (-198, -118), (-150, -150), (-20, -60), (40, -48), (249, -48), (249, 141), (30, 141)], .3, 1.1, '#e3e8e8', 2.5); lamps(k, along([(-146, 58), (-193, -116), (-149, -145), (-21, -56), (16, -52)], 18) + along([(54, -44), (245, -44), (245, 100)], 20), .3, 4.8, 1, '#dfe3e3'); benches(k, along([(-140, 54), (-187, -112), (-147, -139), (-24, -52)], 21) + along([(60, -40), (240, -40)], 23), .3)
        for i in range(24): k.poly(rect(7.2, 5.2, 57.5 + i * 8, -44), .33 + (i % 2) * .004, PLAIN, ('#a58a68', '#957b5c')[i % 2])
        for i in range(10): bed(k, 66 + i * 19, 100, 12, 3, .3, c=FLOWERS[i % 5] if i % 2 else None)
        grove(k, [(62 + i * 14, -36.5) for i in range(13)] + [(-150 + i * 15, -132 + i * 10.6) for i in range(8)], 8, 2)
    grove(k, scatter([(60, 105), (245, 105), (245, 138), (60, 138)], 11, 101, 2) + scatter([(-140, 60), (-20, 95), (-20, 138), (-60, 138)], 11, 102, 2), 7.5)

# ---------------------------------------------------------------------------
# 衛武營國家藝術文化中心：單一波浪大屋頂 35,000 m²（en.wikipedia.org/wiki/National_Kaohsiung_Center_for_the_Arts）；高度為推估
# ---------------------------------------------------------------------------
def weiwuying(k):
    lo = k.lod; W, U = '#e6e8e6', '#d9dcda'
    with k.at(0, 0, 0, -19.6):
        a, b = 111.6, 79; plinth(k, rect(300, 230), .3, 8, STONE, '#a59e90', GRASS, WHITE); k.poly(rect(250, 185), .42, PAVE, '#d5cfc3')
        nx, ny = (44, 32) if lo == 0 else (14, 10); HALL = [(-62, 30, 34, 9.5), (52, 34, 30, 7.5), (58, -36, 26, 5.5), (-58, -40, 24, 4.0)]       # 四座廳院上方屋面隆起
        def top(x, y):
            u, v = x / a, y / b; z = 25.5 + sum(h * math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (r * r)) for cx, cy, r, h in HALL) + 1.6 * math.sin(x * .045 + 1) * math.cos(y * .05)
            e = max(0, -v - .40) / .60; return max(z - 26 * e ** 1.5 * math.exp(-((u - .08) / .52) ** 4), 1.4)      # 南側屋面下垂接地成戶外劇場
        def bot(x, y):
            u, v = x / a, y / b; edge = max(abs(u), abs(v)); t = top(x, y); c = 12.5 + 3.2 * math.sin(x * .06) * math.cos(y * .07); return min(t - .9, lerp(c, t - 2.4, max(0, (edge - .80) / .20) ** 1.3))
        X = [lerp(-a, a, i / nx) for i in range(nx + 1)]; Y = [lerp(-b, b, j / ny) for j in range(ny + 1)]; m = ny + 1
        def pos(x, y): c = max(0, abs(x) / a - .82) / .18; d = max(0, abs(y) / b - .82) / .18; f = 1 - .055 * c * d; return x * f, y * f                   # 圓角
        T = [(*pos(x, y), top(x, y)) for x in X for y in Y]; B = [(*pos(x, y), bot(x, y)) for x in X for y in Y]
        F = [(i * m + j, (i + 1) * m + j, (i + 1) * m + j + 1, i * m + j + 1) for i in range(nx) for j in range(ny)]
        k.mesh(T, F, PANEL, W, [(p[0] / 4, p[1] / 4) for p in T], True); k.mesh(B, [f[::-1] for f in F], PLAIN, U, smooth=True)
        rim = [i * m for i in range(nx + 1)] + [nx * m + j for j in range(1, ny + 1)] + [i * m + ny for i in range(nx - 1, -1, -1)] + [j for j in range(ny - 1, 0, -1)]
        for p, q in edges(rim): k.mesh([B[p], B[q], T[q], T[p]], [(0, 1, 2, 3)], PLAIN, W)
        for cx, cy, w, d in ((-66, 30, 62, 70), (58, 34, 66, 62), (62, -34, 58, 44), (-62, -38, 56, 40)):                                                        # 廳院量體（玻璃與鋼板曲面）
            P = [(cx + (w / 2) * math.copysign(abs(math.cos(t)) ** .6, math.cos(t)), cy + (d / 2) * math.copysign(abs(math.sin(t)) ** .6, math.sin(t))) for t in (i * 2 * math.pi / 20 for i in range(20))]; k.prism(P, .3, 15.5, GLASS if cx < 0 else PANEL, '#8f9c9f' if cx < 0 else '#c9cfcf', top=False)
        for x, y, r in ((-18, 6, 5), (8, -14, 4.4), (4, 34, 5.4), (-14, -46, 4), (-100, -4, 4), (102, 2, 4.4), (6, 66, 4)):                                       # 榕樹幹般外擴的支撐
            z = bot(x, y); k.lathe(x, y, [(r * .95, .3), (r * .7, z * .4), (r * .85, z * .7), (r * 1.9, z * .94), (r * 2.8, z + .3)], PLAIN, '#dfe2e0', 18)
        for x, y, r in (((-20, 20, 5), (-2, 0, 6.5), (20, 14, 4.5), (4, -28, 4), (-26, -20, 3.6), (26, -8, 3.2)) if lo == 0 else ((-2, 0, 6.5),)):                    # 屋面天窗
            z = top(x, y); k.lathe(x, y, [(r + .5, z - .6), (r + .4, z + .9), (r - .2, z + 1.0), (.01, z + 1.3)], GLASS, '#9fb2b6', 16)
        for i in range(12 if lo == 0 else 0):                                                              # 戶外劇場座席：沿下垂屋面排列
            y = -b * .97 + i * 2.5; q = [(x, y, top(x, y) + .35) for x in (lerp(-30, 48, j / 12) for j in range(13))]
            for p0, p1 in zip(q, q[1:]): k.beam(p0, p1, 1.1, .7, PLAIN, '#c9c4b6')
        k.poly(ellipse(34, 15, 24, 9, -b - 18), .5, PAVE, '#e6e0d2')
        if lo == 0:                                                                                        # 屋面天溝與檢修道、鋪面分割帶、草坡步道
            for x in (-74, -37, 0, 37, 74):
                q = [(*pos(x, y), top(x, y) + .34) for y in (lerp(-b * .3, b * .96, j / 16) for j in range(17))]
                for p0, p1 in zip(q, q[1:]): k.beam(p0, p1, .55, .5, METAL, '#c9cecd')
            for y in (0, 40):
                q = [(*pos(x, y), top(x, y) + .34) for x in (lerp(-a * .97, a * .97, j / 28) for j in range(29))]
                for p0, p1 in zip(q, q[1:]): k.beam(p0, p1, .55, .5, METAL, '#c9cecd')
            for i in range(26): x, y = lerp(-96, 96, (i * 37 % 26) / 25), lerp(-22, 68, (i * 11 % 26) / 25); k.box(x, y, top(x, y) - .2, 1.8, 1.8, 1.0, METAL, '#cdd2d1')
            stripes(k, 250, 14, 0, -86, .435, 17.8, .8, c='#a8a091', both=False); stripes(k, 250, 12, 0, 86.4, .435, 17.8, .8, c='#a8a091', both=False)
            lamps(k, along(rect(240, 176), 19, True), .42, 4.8, 2, '#d9dcda'); benches(k, along(rect(232, 169), 25, True), .42); [hedge(k, [(s * 126.5, -90), (s * 126.5, 90)], 1.2, .8) for s in (-1, 1)]
            for s in (-1, 1): Q = [(s * (134 + 7 * math.sin(v * 1.7)), -108 + v * 13.5) for v in range(17)]; [k.quad((p[0] - 1.3, p[1], .4), (p[0] + 1.3, p[1], .4), (q_[0] + 1.3, q_[1], .4), (q_[0] - 1.3, q_[1], .4), PAVE, '#d9d1c0') for p, q_ in zip(Q, Q[1:])]
            shrubs(k, [p for p in scatter(rect(290, 12, 0, 103), 7, 114, 1) + scatter(rect(290, 10, 0, -104), 7, 115, 1) if math.hypot((p[0] - 9) / 36, (p[1] + b + 18) / 17) > 1], .9)
        grove(k, scatter(rect(290, 18, 0, 104), 11, 111, 1) + scatter(rect(20, 210, -138, 0), 11, 112, 1) + scatter(rect(20, 210, 138, 0), 11, 113, 1), 8.5)

# ---------------------------------------------------------------------------
# 世運主場館（高雄國家體育場）：8,844 片光電板、約 14,150 m² 屋面、開口 U 形（detail.de/de_en/solar-reptile-14497）；高度為推估
# ---------------------------------------------------------------------------
def stadium(k):
    lo = k.lod; P = fp('stadium', 'main'); BC = (-16.0, 25.0); PV, W = '#2b3f63', '#eef0ee'
    i0 = max(range(len(P)), key=lambda i: math.dist(P[i], BC)); Q = P[i0:] + P[:i0]; i1 = min(range(8, len(Q) - 8), key=lambda i: math.dist(Q[i], (-34, -106)))
    A, B = Q[:i1 + 1], (Q[i1:] + Q[:1])[::-1]
    if sum(math.dist(p, BC) for p in A) / len(A) < sum(math.dist(p, BC) for p in B) / len(B): A, B = B, A        # A 外緣、B 內緣，皆由尾端起
    N = 96 if lo == 0 else 28; A = resample(A, N); Bf = resample(B, 400); In = []; j = 0
    for i, p in enumerate(A):
        hi = min(400, j + 26); w = [math.dist(p, Bf[q]) + .10 * abs(q / 400 - i / N) * 400 for q in range(j, hi + 1)]; j += int(np.argmin(w)); In.append(Bf[max(j, 0)])
    In[-1] = B[-1]; In[0] = B[0]
    E = [ellipse(66, 92, 48 if lo == 0 else 20)]; tilt = 12; S = lambda sx, sy, z: [(BC[0] + (x * sx) * math.cos(math.radians(tilt)) - (y * sy) * math.sin(math.radians(tilt)), BC[1] + (x * sx) * math.sin(math.radians(tilt)) + (y * sy) * math.cos(math.radians(tilt)), z) for x, y in E[0]]
    base = ccw(list(Polygon(P).buffer(16).simplify(2).exterior.coords)[:-1]); k.prism(base, -10, .3, STONE, '#a9a294', PAVE, '#cdc7bb')
    k.poly([p[:2] for p in S(1.0, 1.0, 0)], .42, GRASS, WHITE)
    with k.at(*BC, 0, tilt):                                                                                   # 田徑場
        tr = [(36.5 * math.cos(t), 42.2 + 36.5 * math.sin(t)) for t in (i * math.pi / 12 for i in range(13))] + [(-36.5 * math.cos(t), -42.2 - 36.5 * math.sin(t)) for t in (i * math.pi / 12 for i in range(13))]
        k.poly(offset(tr, 9.8), .46, PLAIN, '#a8452f'); k.poly(tr, .5, GRASS, '#f4ffd8'); k.poly(rect(68, 105), .53, GRASS, '#dcf0c0')
        if lo == 0:
            ln = lambda P, w=.12, z=.56, closed=False, c=WHITE: [k.quad(*[(x, y, z) for x, y in (lambda t, n: ((p[0] - n[0], p[1] - n[1]), (p[0] + n[0], p[1] + n[1]), (q[0] + n[0], q[1] + n[1]), (q[0] - n[0], q[1] - n[1])))(0, ((q[1] - p[1]) / math.dist(p, q) * w / 2, -(q[0] - p[0]) / math.dist(p, q) * w / 2))], PLAIN, c) for p, q in zip(P, P[1:] + (P[:1] if closed else [])) if math.dist(p, q) > 1e-3]
            for i in range(10): k.poly(rect(68, 5.25, 0, -47.25 + i * 10.5), .545, GRASS, '#c9e4a4')           # 割草條紋
            ln(rect(68, 105), .16, .57, True); ln([(-34, 0), (34, 0)], .16, .57); ln(ngon(36, 9.15), .16, .57, True); ln(ngon(8, .2), .2, .57, True)
            for s in (-1, 1):                                                                                  # 罰球區、球門區、罰球弧、球門
                ln([(-20.16, s * 52.5), (-20.16, s * 36), (20.16, s * 36), (20.16, s * 52.5)], .16, .57); ln([(-9.16, s * 52.5), (-9.16, s * 47), (9.16, s * 47), (9.16, s * 52.5)], .16, .57); ln([(9.15 * math.cos(t), s * (41.5 - 9.15 * math.sin(t))) for t in (math.radians(37 + 106 * j / 14) for j in range(15))], .16, .57)
                for x in (-3.66, 3.66): k.beam((x, s * 52.5, .55), (x, s * 52.5, 2.99), .12, .12, PLAIN, WHITE); k.beam((x, s * 52.5, 2.99), (x, s * 54.5, .6), .05, .05, PLAIN, '#d9dcda')
                k.beam((-3.66, s * 52.5, 2.99), (3.66, s * 52.5, 2.99), .12, .12, PLAIN, WHITE)
                for x in (-34, 34): k.cyl(x, s * 52.5, .55, .02, 1.5, PLAIN, '#e8c33c', 4)
            for i in range(9):                                                                                 # 八條跑道的分道線（每道 1.22 公尺）
                r_ = 36.5 + i * 1.22; ln([(r_ * math.cos(t), 42.2 + r_ * math.sin(t)) for t in (j * math.pi / 24 for j in range(25))] + [(-r_ * math.cos(t), -42.2 - r_ * math.sin(t)) for t in (j * math.pi / 24 for j in range(25))], .09, .485, True)
            ln([(36.5, -42.2), (46.3, -42.2)], .3, .49); [ln([(36.5, y), (46.3, y)], .1, .49) for y in (-32, -14, 10, 28)]
            for s in (-1, 1): k.poly(ngon(20, 6, -20 if s > 0 else 20, s * 62), .53, PLAIN, '#a8452f')
            k.poly(rect(10, 5, 0, 66), .53, PLAIN, '#3f6fae'); k.poly(rect(10, 5, 14, -66), .53, PLAIN, '#3f6fae')
    rows = [(1.0, .5), (1.06, 3.4), (1.30, 11.0), (1.32, 13.2), (1.52, 20.5)]                                       # 看台：下層、走道、上層
    reg = Polygon(P).union(Polygon([p[:2] for p in S(1.02, 1.02, 0)])).buffer(6).buffer(-10); T = [S(s, 1 + (s - 1) * .78, z) for s, z in rows]
    for r in range(2, len(rows)):
        for i in range(len(T[r])):
            f = 0.0; a_, b_ = T[r][i], T[1][i]
            while f < 1 and not reg.contains(Point(lerp(a_[0], b_[0], f), lerp(a_[1], b_[1], f))): f += .06
            T[r][i] = (lerp(a_[0], b_[0], f), lerp(a_[1], b_[1], f), a_[2])
    gap = lambda x, y: (x - BC[0]) * .30 - (y - BC[1]) > 82                            # 南側開口
    m = len(E[0])
    for r in range(len(rows) - 1):
        for i in range(m):
            q = [T[r][(i + 1) % m], T[r][i], T[r + 1][i], T[r + 1][(i + 1) % m]]
            if gap(*q[0][:2]) and r > 0: continue
            if lo or r not in (1, 3): k.mesh(q, [(1, 0, 3, 2)], PLAIN, ('#d9d6cc', '#4d8fb0', '#e6e4dc', '#5a9bbb')[r]); continue
            n_ = 14 if r == 1 else 12; g_ = lambda p0, p1, t: tuple(lerp(p0[c_], p1[c_], t) for c_ in range(3))                # 階梯式看台：踏面＋座椅排，每段右側一條走道
            for j in range(n_):
                a0, b0, a1, b1 = g_(q[1], q[2], j / n_), g_(q[0], q[3], j / n_), g_(q[1], q[2], (j + 1) / n_), g_(q[0], q[3], (j + 1) / n_); h1 = a1[2]
                k.quad((*a0[:2], a0[2]), (*b0[:2], b0[2]), (*b0[:2], h1), (*a0[:2], h1), PLAIN, '#c4c0b4'); k.quad((*a0[:2], h1), (*b0[:2], h1), (*b1[:2], h1), (*a1[:2], h1), PLAIN, '#d5d1c5')
                s0, s1 = g_((*a0[:2], h1), (*b0[:2], h1), .05), g_((*a0[:2], h1), (*b0[:2], h1), .86); d0, d1 = g_(s0, (*a1[:2], h1), .55), g_(s1, (*b1[:2], h1), .55); cs = ('#3f86ad', '#4f97bb', '#3a7ba3', '#d9dfe0')[3 if (i * 7 + j * 3) % 23 == 0 else (i + j) % 3]
                k.mesh([(*s0[:2], h1 + .42), (*s1[:2], h1 + .42), (*d1[:2], h1 + .42), (*d0[:2], h1 + .42), (*d0[:2], h1 + .82), (*d1[:2], h1 + .82), (*s0[:2], h1 + .05), (*s1[:2], h1 + .05)], [(0, 1, 2, 3), (3, 2, 5, 4), (6, 7, 1, 0)], PLAIN, cs)
    for i in range(m):
        p, q = T[-1][i], T[-1][(i + 1) % m]
        if not gap(*p[:2]): k.quad((p[0], p[1], .3), (q[0], q[1], .3), q, p, WINDOW, '#cfd2cd')
    H = lambda t: float(np.interp(t, [0, .10, .20, .30, .52, .68, .80, .92, 1], [2.5, 6, 18, 26, 27.5, 31, 33, 28, 17]))
    sec = [(0, .28), (.05, .62), (.18, .88), (.40, 1.0), (.66, .985), (.88, .93), (1, .86)]; sec = sec if lo == 0 else [sec[0], sec[2], sec[4], sec[6]]
    R = [[(lerp(a[0], b[0], u), lerp(a[1], b[1], u), max(.4, H(i / N) * v)) for u, v in sec] for i, (a, b) in enumerate(zip(A, In))]
    w = len(sec); pts = [p for r in R for p in r]; f0 = [(i * w + j, (i + 1) * w + j, (i + 1) * w + j + 1, i * w + j + 1) for i in range(N) for j in range(w - 1)]
    a, b, c = (np.array(pts[i]) for i in f0[len(f0) // 2][:3]); up = np.cross(b - a, c - a)[2] > 0
    fx = [f if up else f[::-1] for f in f0]; k.mesh(pts, fx, GLASS, PV, [(p[0] / 12, p[1] / 8) for p in pts], True); k.mesh([(x, y, z - .9) for x, y, z in pts], [f[::-1] for f in fx], PLAIN, W, smooth=True)
    for j in (0, w - 1):
        for i in range(N): q = [R[i][j], R[i + 1][j], (R[i + 1][j][0], R[i + 1][j][1], R[i + 1][j][2] - .9), (R[i][j][0], R[i][j][1], R[i][j][2] - .9)]; k.beam(q[0], q[1], 1.1, 1.3, PLAIN, W)
    for i in range(0, N + 1, 1 if lo == 0 else 4):                                                                 # 白色鋼肋與螺旋管
        g = [(x, y, z + .25) for x, y, z in R[i]]
        for p, q in zip(g, g[1:]): k.beam(p, q, .55 if lo == 0 else 1.1, .5, PLAIN, W)
        x, y, z = R[i][0]
        if z > 3 and (lo == 0 or i % 8 == 0): k.beam((x, y, .3), (x, y, z), .6, .6, PLAIN, W)
    if lo == 0:
        for i in range(0, N - 5, 2):
            g = [R[i + min(5, round(j * .9))][j] for j in range(w)]
            for p, q in zip(g, g[1:]): k.beam((p[0], p[1], p[2] + .45), (q[0], q[1], q[2] + .45), .35, .35, PLAIN, W)
    if lo == 0:
        bowl = Polygon([p[:2] for p in S(1.54, 1.42, 0)]); ok_ = lambda q: Polygon(base).buffer(-1).contains(Point(q[:2])) and not Polygon(P).buffer(2.5).contains(Point(q[:2])) and not bowl.contains(Point(q[:2]))
        lamps(k, [q for q in along(offset(base, -3), 18, True) if ok_(q)], .3, 5.5, 2, '#d9dcda'); benches(k, [q for q in along(offset(base, -6), 23, True) if ok_(q)], .3); bollards(k, [q for q in along(offset(base, -.8), 5, True) if not bowl.contains(Point(q[:2]))], .3)
        for i, (x, y, g_) in enumerate(along(offset(base, -9), 27, True)):
            if ok_((x, y)): bed(k, x, y, 8, 2.4, .3, g_, c=FLOWERS[i % 5] if i % 2 else None)
    grove(k, [p for p in scatter(base, 13, 121, 3) if Polygon(P).convex_hull.buffer(-8).contains(Point(p)) is False], 8, (0, 0, 2))

# ---------------------------------------------------------------------------
# 龍虎塔：七層雙塔（觀光署景點頁）、九曲橋與龍虎造形入口；塔高為推估
# ---------------------------------------------------------------------------
def dragon_tiger(k):
    lo = k.lod; YE, OR, GR = '#eec45a', '#d9652a', '#e8a33c'
    # 蓮池潭只做塔周邊水域：不規則岸線（示意）＋草坡與岸樹，西側為環潭步道
    W0 = Polygon([(-92, -80), (-40, -98), (8, -92), (48, -104), (84, -82), (97, -40), (86, 2), (98, 44), (84, 84), (46, 102), (4, 93), (-36, 104), (-92, 88)]).buffer(-14, 6).buffer(14, 6); SH = ccw(list(W0.exterior.coords)[:-1])
    k.prism(offset(SH, 6), -10, .35, STONE, '#8f897c', GRASS, WHITE, holes=[SH]); k.prism(SH, -10, .1, STONE, '#8f897c', WATER, '#33685f')
    ring = [W0.exterior.interpolate(i / 40, normalized=True) for i in range(40)]; grove(k, [(c[0] + (c[0] - 0) * .035, c[1] * 1.035) for c in ((p.x, p.y) for p in ring) if c[0] > -60], 6.5)
    if lo == 0:                                                                       # 湖岸石緣、荷葉、步道設施
        pool_edge(k, SH, .3, .8, .25, '#b3ab9b'); rocks(k, [p for i, p in enumerate(resample([*offset(SH, 1.2), offset(SH, 1.2)[0]], 150)) if i % 5 < 3], .8, .3); shrubs(k, resample([*offset(SH, 4), offset(SH, 4)[0]], 130)[::2], .8, .35)
        for i, Q in enumerate(([(40, 30), (84, 30), (84, 70), (40, 80)], [(30, -90), (80, -78), (84, -50), (44, -56)], [(-66, 40), (-30, 40), (-34, 66), (-66, 66)])): lily_pads(k, Q, .12, 260, 180 + i, .95)
        lamps(k, [(-78, y, -90) for y in range(-80, 98, 14)], .5, 4.4, 1, '#7a4a30'); benches(k, [(-82, y, 90) for y in range(-73, 90, 14)], .5); rail(k, [(-74.6, -87), (-70.6, -20), (-74.4, 1)], .5, 1.0, '#d9d2c2'); rail(k, [(-74.2, 11), (-74.6, 40), (-70.6, 99)], .5, 1.0, '#d9d2c2'); stripes(k, 12, 186, -96, 6, .515, 12, .6, c='#a69c8b'); hedge(k, [(-104, -86), (-104, 98)], 1.1, .8, .5)
    k.prism([(-110, -88), (-74, -88), (-70, -20), (-74, 40), (-70, 100), (-110, 100)], -10, .5, STONE, '#b0a99b', PAVE, '#cdc6b8')
    def tower(cx, cy, z=1.6, r0=7.4, n=7, fh=4.15):
        with k.at(cx, cy, 0):
            k.prism(ngon(16, 11.5), -4, z, STONE, '#d6cfbf', PAVE, '#d8cfba'); balustrade(k, ngon(16, 11.2), z, 1.0, '#d9442e', bay=2.2)
            O = lambda r: ngon(8, r, a0=math.pi / 8)
            for i in range(n):
                r = r0 - .42 * i; k.prism(O(r - 1.2), z, z + fh, PLAIN, YE, top=False)
                for j, (x, y) in enumerate(O(r)): k.cyl(x, y, z, .26, fh, PLAIN, '#c8321f', 8, cap=False)
                for j in range(8):
                    with k.at(0, 0, 0, j * 45 + 90):
                        ap = (r - 1.2) * math.cos(math.pi / 8); k.box(0, -ap, z + .3, 1.7, .2, 2.5, LATTICE if lo == 0 else PLAIN, WHITE if lo == 0 else '#7a2417')
                k.wall(O(r + .1), z + fh - .7, z + fh, FRIEZE, fitv=True); last = i == n - 1
                poly_roof(k, O(r + 1.5), O(.3 if last else r - .8), z + fh - .05, 3.4 if last else .95, OR, GR, lift=.55, eave=.2, soffit='#8f2f1c', rw=.2)
                if not last and lo == 0: balustrade(k, O(r + .15), z + fh + .7, .75, '#2f8f6a', bay=1.6, post=.13)
                z += fh + (.25 if not last else 3.2)
            k.lathe(0, 0, [(.8, z), (1.0, z + .5), (.4, z + 1.0), (.8, z + 1.5), (.3, z + 2.0), (.05, z + 3.6)], GLOSS, '#e6b93a', 12)
    D, T = mid(fp('dragon', 'dragon')), mid(fp('dragon', 'tiger')); tower(*D); tower(*T)
    # 九曲橋：自西岸折線接兩塔
    Z = [(-74, 6), (-62, 6), (-62, 16), (-50, 16), (-50, 4), (-38, 4), (-38, 14), (-30, 14), (-30, 0), (-22, 0)]
    for a, b in zip(Z, Z[1:]):
        x0, x1, y0, y1 = min(a[0], b[0]) - 1.5, max(a[0], b[0]) + 1.5, min(a[1], b[1]) - 1.5, max(a[1], b[1]) + 1.5; k.prism([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], .1, 1.55, STONE, '#d9d2c2', PAVE, '#d8cfba')
        if lo == 0:
            t = (b[0] - a[0], b[1] - a[1]); l = math.hypot(*t); nx, ny = -t[1] / l * 1.4, t[0] / l * 1.4
            for s in (-1, 1): k.beam((a[0] + s * nx, a[1] + s * ny, 2.35), (b[0] + s * nx, b[1] + s * ny, 2.35), .16, .16, PLAIN, '#d9442e'); k.beam((a[0] + s * nx, a[1] + s * ny, 1.9), (b[0] + s * nx, b[1] + s * ny, 1.9), .10, .7, PLAIN, '#e8c04e')
    k.prism([(-24, -14), (-10, -14), (-6, 16), (-24, 16)], -4, 1.6, STONE, '#d6cfbf', PAVE, '#d8cfba')
    # 龍：S 形龍身＋張口龍首（入口）
    n = 26 if lo == 0 else 9; mm = 10 if lo == 0 else 6; rs = []; PT = []
    for i in range(n + 1):
        t = i / n; PT.append((-17 + 13 * t + 1.2 * math.sin(t * 9), 13 + 5.0 * math.sin(t * 5.4), 4.0 + 1.9 * math.sin(t * 9 + .6) + 1.5 * t))
    for i, p in enumerate(PT):
        d = np.array(PT[min(i + 1, n)]) - np.array(PT[max(i - 1, 0)]); d /= np.linalg.norm(d); s = np.cross(d, (0, 0, 1)); s /= np.linalg.norm(s); u = np.cross(s, d); r = 1.55 * (1 - .72 * (i / n) ** 2)
        rs.append([tuple(np.array(p) + r * (math.cos(a) * s + math.sin(a) * u)) for a in (j * 2 * math.pi / mm for j in range(mm))])
    k.loft(rs, GLOSS, '#2f8f5a', cap0=True, cap1=True)
    if lo == 0:
        for i in range(1, n): x, y, z = PT[i]; r = 1.55 * (1 - .72 * (i / n) ** 2); k.box(x, y, z + r * .8, .5, .22, .95, GLOSS, '#e8b23c')
        for i in (5, 10, 16, 21): x, y, z = PT[i]; k.box(x, y - 1.6, 1.6, .7, .7, z - 1.8, GLOSS, '#d9a63a')
    with k.at(-19.5, 13.4, 1.6, 0):
        k.sphere(0, 0, 3.0, 2.5, GLOSS, '#2f8f5a', 14, 9, rz=2.3); k.box(-2.6, 0, 3.0, 3.6, 3.6, 1.3, GLOSS, '#2f8f5a'); k.box(-2.5, 0, .05, 3.6, 3.2, .7, GLOSS, '#c23a28'); k.box(-1.6, 0, .7, 3.0, 2.6, 2.3, PLAIN, '#5a100c')
        for s in (-1, 1): k.sphere(-1.7, s * 1.5, 4.7, .55, GLOSS, WHITE, 8, 6); k.beam((.4, s * 1.2, 4.9), (2.4, s * 2.2, 7.4), .4, .4, GLOSS, '#e8b23c'); k.beam((-4.2, s * 1.4, 3.6), (-6.4, s * 2.6, 4.6), .14, .14, GLOSS, '#e8b23c'); k.box(-4.1, s * 1.2, 2.3, .4, .4, .9, PLAIN, WHITE)
        k.box(1.2, 0, 3.4, .5, 5.6, 2.6, GLOSS, '#d9452c')
    # 虎：橘底黑紋臥虎，張口為出口
    with k.at(-15, -11.5, 1.6, 0):
        k.loft([[(x, r * math.cos(a), z + h * math.sin(a)) for a in (j * 2 * math.pi / 14 for j in range(14))][::-1] for x, r, z, h in ((-4.2, 1.6, 2.6, 1.7), (-2.4, 2.3, 2.6, 2.3), (2, 2.4, 2.4, 2.3), (6, 2.2, 2.4, 2.3), (8.5, 1.1, 2.4, 1.2))], GLOSS, '#e08a2a', cap0=True, cap1=True)
        k.sphere(-5.6, 0, 3.6, 2.4, GLOSS, '#e08a2a', 14, 9); k.box(-7.4, 0, 2.6, 1.8, 2.6, 1.3, GLOSS, '#f3e6cc'); k.box(-6.9, 0, .3, 2.6, 2.4, 2.3, PLAIN, '#5a100c')
        for s in (-1, 1): k.sphere(-7.4, s * 1.0, 4.5, .4, GLOSS, '#e6d23c', 8, 6); k.sphere(-5.2, s * 1.7, 5.7, .65, GLOSS, '#e08a2a', 8, 6); k.box(-3.4, s * 1.9, 0, 3.4, 1.1, 1.2, GLOSS, '#e08a2a'); k.box(6.4, s * 1.8, 0, 3.0, 1.1, 1.3, GLOSS, '#e08a2a')
        k.tube([(8.4, 0, 2.6), (10.6, .6, 3.4), (11.4, 1.2, 5.2), (10.8, 1.6, 6.8)], .42, GLOSS, '#e08a2a')
        if lo == 0:
            for i in range(9): x = -2.2 + i * 1.15; k.tube([(x, 2.36 * math.cos(a), 2.42 + 2.30 * math.sin(a)) for a in (lerp(.15, math.pi - .15, j / 8) for j in range(9))], .13, GLOSS, '#2a1c14', 4)
    # 春秋閣：北側一對三層樓閣（距離縮短，外形推估）
    for s in (-1, 1):
        with k.at(20 + s * 9, 74, 0):
            k.prism(ngon(8, 7), -4, 1.4, STONE, '#d6cfbf', PAVE, '#d8cfba'); z = 1.4
            for i in range(3):
                r = 4.8 - .7 * i; k.prism(ngon(8, r - .9, a0=math.pi / 8), z, z + 3.6, PLAIN, '#efcf6e', top=False)
                for x, y in ngon(8, r, a0=math.pi / 8): k.cyl(x, y, z, .2, 3.6, PLAIN, '#c8321f', 6, cap=False)
                poly_roof(k, ngon(8, r + 1.3, a0=math.pi / 8), ngon(8, .2 if i == 2 else r - .9, a0=math.pi / 8), z + 3.55, 3.0 if i == 2 else .9, '#2f8a5a', '#e8b23c', lift=.5, eave=.18, soffit='#8f2f1c', rw=.18); z += 4.1
    k.prism([(-74, 71), (26, 71), (26, 77), (-74, 77)], .1, 1.3, STONE, '#d9d2c2', PAVE, '#d8cfba')
    grove(k, [(-92 + (i % 2) * 6, -82 + i * 9.4) for i in range(19)], 7.5, (0, 0, 2), .5)

# ---------------------------------------------------------------------------
# 佛陀紀念館：佛光大佛含基座 108 m、像高 40 m（gvm.com.tw/article/18819）；配置取自 OSM，八塔與本館高度為推估
# ---------------------------------------------------------------------------
def fgs(k):
    lo = k.lod; AX = -20.4; SAND, SAND2, BR = '#d3b083', '#c19a6b', '#8c5a34'
    loc = lambda n, i=0: local(fp('fgs', n, i), 0, 0, AX)
    with k.at(0, 0, 0, AX):                                                                # +X 朝禮敬大廳（東南東）
        k.prism([(-372, -52), (-300, -92), (-60, -92), (-60, -66), (292, -66), (300, -76), (400, -76), (400, 76), (300, 76), (292, 66), (-60, 66), (-60, 92), (-300, 92), (-372, 52)], -26, .3, STONE, '#a59a86', PAVE, '#d8cdb8')
        k.poly(rect(300, 30, 118, 0), .44, PAVE, '#e6dcc8')
        for s in (-1, 1): k.poly(rect(300, 9, 118, s * 21), .5, GRASS, WHITE); k.poly(rect(230, 20, -180, s * 80), .5, GRASS, WHITE)
        # 佛光大佛：階梯式基座與蓮座
        with k.at(-338, 0, .3, 90):                                                        # 區域 −Y 朝 +X（面向大道）
            for w, d, z0, z1 in ((92, 62, -20, 8), (76, 52, 8, 17), (62, 44, 17, 27), (50, 38, 27, 42), (42, 34, 42, 56)):
                k.box(0, 0, z0, w, d, z1 - z0, STONE, SAND, top=PAVE, topc='#c9ab82'); k.prism(offset(rect(w, d), .7), z1 - .9, z1 + .1, PLAIN, '#e2c79b', bottom=True, top=PAVE, topc='#c9ab82')
            for i in range(5): k.box(-16 + i * 8, -17.2, 43.5, 4.4, .5, 9.5, LATTICE if lo == 0 else PLAIN, '#d9b98c')
            with k.at(0, 0, 56): lotus(k, 19.5, 0, 9.0, 18, '#8a5f34', '#a8743f')
            with k.at(0, 1, 64.6): seated_buddha(k, 43.1, '#96673a', '#5f3f22', '#e2bd62')
        # 本館：方形基壇、四隅四聖塔、中央覆缽塔
        MX = -188
        for w, z0, z1 in ((116, .3, 9), (98, 9, 17), (78, 17, 25)):
            k.box(MX, 0, z0, w, w, z1 - z0, STONE, SAND, top=PAVE, topc='#cbb08a'); k.prism(offset(rect(w, w, MX, 0), .6), z1 - .8, z1 + .1, PLAIN, '#e6cda3', bottom=True, top=PAVE, topc='#cbb08a'); balustrade(k, rect(w - 1.5, w - 1.5, MX, 0), z1, 1.1, '#e6cda3', bay=5)
            if lo == 0:
                for i in range(4):
                    with k.at(MX, 0, 0, i * 90):
                        for j in range(int(w // 9)): k.box(-w / 2 + 6 + j * 9, -w / 2 - .1, z0 + 1.6, 4.6, .5, z1 - z0 - 3.4, PLAIN, '#a8804f')
        with k.at(MX, 0, 0, 90): steps(k, 0, -58, 9, -72, .4, 40); k.box(0, -58.3, .6, 0.1, .1, .1, PLAIN, SAND)
        k.box(MX + 50, 0, 9, 14, 34, 9, STONE, SAND2, top=PAVE, topc='#cbb08a')
        k.lathe(MX, 0, [(31, 25), (31, 28), (29, 28.2), (29.5, 33), (27, 39), (22, 44.5), (15, 48.6), (9, 50.5), (7.5, 51), (7.5, 55), (6.4, 55.2)], STONE, SAND, 40)
        k.lathe(MX, 0, [(6.6, 55), (6.0, 58), (5.0, 58.2), (4.6, 61), (3.7, 61.2), (3.3, 64), (2.5, 64.2), (2.1, 67), (1.4, 67.4), (.8, 70), (.1, 73)], GLOSS, '#d8a441', 20)
        def stupa(x, y, w, h, tiers, c=SAND):                                                # 方形樓閣式塔
            with k.at(x, y, .3):
                k.box(0, 0, 0, w * 1.25, w * 1.25, 1.6, STONE, SAND2, top=PAVE, topc='#cbb08a'); z = 1.6; fh = (h * .80 - 1.6) / tiers
                for i in range(tiers):
                    r = w * (1 - .058 * i); k.box(0, 0, z, r * .80, r * .80, fh, STONE, c, top=False)
                    for j in range(4):
                        with k.at(0, 0, 0, j * 90):
                            k.box(0, -r * .40, z + .5, r * .30, .3, fh * .62, LATTICE if lo == 0 and i % 1 == 0 else PLAIN, '#c79a66' if lo else WHITE)
                    if lo == 0:
                        for sx in (-1, 1):
                            for sy in (-1, 1): k.box(sx * r * .43, sy * r * .43, z, .7, .7, fh, PLAIN, BR)
                    top = i == tiers - 1; P0, P1 = rect(r * 1.16, r * 1.16), rect(.4 if top else r * .78, .4 if top else r * .78)
                    poly_roof(k, P0, P1, z + fh - .1, h * .10 if top else fh * .30, '#9a6a3a', '#c8954e', lift=w * .045, eave=.25, soffit='#7a4a28', rw=.26); z += fh
                k.lathe(0, 0, [(w * .07, z + h * .09), (w * .10, z + h * .105), (w * .04, z + h * .13), (.06, h)], GLOSS, '#e0b34a', 10)
        for n in ('s1', 's2', 's3', 's4'): x, y = mid(loc(n)); stupa(x, y, 11.5, 34, 4)
        for i in range(1, 9): x, y = mid(loc(f'p{i}')); stupa(x, math.copysign(43, y), 15.5, 37, 7)
        for s in (-1, 1):                                                                       # 兩側長廊
            k.box(118, s * 60, .3, 330, 7, 5.2, STONE, SAND, top=False)
            a, b = -47, 283; y0, y1 = s * 60 - 5, s * 60 + 5; k.mesh([(a, y0, 5.4), (b, y0, 5.4), (b, s * 60, 8.2), (a, s * 60, 8.2), (a, y1, 5.4), (b, y1, 5.4)], [(0, 1, 2, 3), (3, 2, 5, 4), (0, 3, 4), (1, 5, 2)], TILE, '#9a6a3a'); k.mesh([(a, y0, 5.35), (b, y0, 5.35), (b, y1, 5.35), (a, y1, 5.35)], [(3, 2, 1, 0)], PLAIN, BR)
            if lo == 0:
                for i in range(41): k.box(-44 + i * 8.1, s * 55.6, .3, .8, .8, 5.1, PLAIN, BR)
        with k.at(338, 0, .3, 90):                                                               # 禮敬大廳：唐式大屋頂
            k.box(0, 0, 0, 92, 62, 2.6, STONE, SAND, top=PAVE, topc='#d8c6a4'); steps(k, 0, -31, 2.6, -37, 0, 40); pavilion(k, 76, 46, 2.6, 10, 'skirt', color=BR, tile='#8f6236', ridge='#c8954e', over=5, rh=5, bay=7, r=.5, kw=dict(flat=(58, 32)))
            pavilion(k, 60, 34, 17, 6, 'hip', color=BR, tile='#8f6236', ridge='#c8954e', over=5.5, rh=11, bay=7, r=.45, kw=dict(lr=32))
        with k.at(-52, 0, .3, 90):                                                               # 照壁
            k.box(0, 0, 0, 34, 3.4, 9, STONE, SAND)
            with k.at(0, 0, 9): cn_roof(k, 40, 8, 0, 3.4, 'xs', '#8f6236', '#c8954e', lift=.8, eave=.3)
        if lo == 0:                                                                              # 成佛大道：分割帶、路燈、綠籬、花台、長椅
            stripes(k, 300, 30, 118, 0, .455, 25, .9, c='#b5a58c', both=False)
            for s in (-1, 1):
                hedge(k, [(-31, s * 16.8), (267, s * 16.8)], .8, .7, .5); hedge(k, [(-31, s * 25.2), (267, s * 25.2)], .8, .7, .5); lamps(k, [(x, s * 14.2, 180 if s > 0 else 0) for x in range(-26, 268, 21)], .44, 4.6, 1, '#8c6a44'); benches(k, [(x, s * 28.4, 0) for x in range(-20, 262, 21)], .3); globes(k, [(x, s * 73, 0) for x in range(-290, -64, 15)], .5)
                shrubs(k, scatter(rect(228, 18, -180, s * 80), 9, 137 + s, 1), .9, .5)
            for i, y in enumerate((12, 28, 44)): [bed(k, 388, s * y, 9, 3, .3, 90, c=FLOWERS[i]) for s in (-1, 1)]
        for s in (-1, 1): grove(k, scatter(rect(290, 9, 118, s * 21), 9.5, 131 + s, .5), 5.5); grove(k, scatter(rect(230, 18, -180, s * 81), 12, 134 + s, 1), 8.5)

# ---------------------------------------------------------------------------
# 奇美博物館：西方古典建築、中央圓頂、西側柱廊、奧林帕斯橋與阿波羅噴泉廣場；立面與高度為推估
# ---------------------------------------------------------------------------
def chimei(k):
    lo = k.lod; W, W2 = '#efece2', '#ddd8ca'; P = fp('chimei', 'main'); Z = 20.5
    k.prism([(-250, -70), (-235, -90), (-80, -86), (112, -86), (118, 0), (112, 104), (-80, 104), (-235, 70), (-250, 50)], -10, .3, STONE, '#a9a294', GRASS, WHITE); k.poly(offset(P, 12), .42, PAVE, '#d9d2c4')
    k.prism(P, .3, 5.6, STONE, W2, top=False); k.prism(offset(P, .5), 5.4, 6.2, PLAIN, W, bottom=True); k.prism(P, 6.2, Z - 2.4, STONE, W, top=False); k.prism(offset(P, .9), Z - 2.6, Z - 1.2, PLAIN, W, bottom=True); k.prism(P, Z - 1.4, Z, STONE, W, PANEL, '#b3bab8'); balustrade(k, offset(P, -.5), Z, 1.5, W, bay=4)
    if lo == 0:                                                                                  # 壁柱與窗
        for a, b in edges(P):
            LL = math.dist(a, b)
            if LL < 9: continue
            t = ((b[0] - a[0]) / LL, (b[1] - a[1]) / LL); nn = (t[1], -t[0]); g = math.degrees(math.atan2(t[1], t[0])); n = round(LL / 7.2)
            for i in range(n + 1): u = LL * i / n; k.box(a[0] + t[0] * u + nn[0] * .3, a[1] + t[1] * u + nn[1] * .3, 6.2, 1.3, .8, Z - 8.8, PLAIN, WHITE, g)
            for i in range(n):
                u = LL * (i + .5) / n; x, y = a[0] + t[0] * u + nn[0] * .12, a[1] + t[1] * u + nn[1] * .12; k.box(x, y, 8, 2.7, .4, 6.2, GLASS, '#8d9a9c', g); k.box(x, y, 14.4, 3.5, .9, .5, PLAIN, WHITE, g); k.box(x, y, 1.4, 2.4, .4, 2.8, GLASS, '#8d9a9c', g)
    def dome(cx, cy, z, r, h, seg=32):
        k.cyl(cx, cy, z, r * 1.16, 2.0, STONE, W2, seg); k.cyl(cx, cy, z + 2, r * .86, h * .42, STONE, W, seg, cap=False)
        for i in range(16 if lo == 0 else 0): t = i * math.pi / 8; k.cyl(cx + r * math.cos(t), cy + r * math.sin(t), z + 2, r * .06, h * .40, PLAIN, WHITE, 8, cap=False)
        k.lathe(cx, cy, [(r * .9, z + 2 + h * .40), (r * 1.12, z + 2 + h * .41), (r * 1.12, z + 2 + h * .46), (r * .98, z + 2 + h * .47)], PLAIN, WHITE, seg); zz = z + 2 + h * .46
        k.lathe(cx, cy, [(r * .98 * math.cos(a), zz + r * .98 * 1.08 * math.sin(a)) for a in (i * math.pi / 2 / 9 * .97 for i in range(10))], PANEL, '#8fa39c', seg); zt = zz + r * 1.05
        k.cyl(cx, cy, zt - .4, r * .20, r * .42, STONE, WHITE, 12); k.lathe(cx, cy, [(r * .24, zt + r * .40), (r * .18, zt + r * .56), (.05, zt + r * .72)], PANEL, '#8fa39c', 12); k.lathe(cx, cy, [(.16, zt + r * .7), (.1, zt + r * 1.0), (.01, zt + r * 1.02)], GLOSS, '#e2bd52', 6)
    if lo == 0:                                                                                  # 屋頂：採光天窗列、設備、排水分隔帶（推估）
        in_ = Polygon(P).buffer(-6); keep_ = [ngon(16, 18, -38, 10.5)] + [rect(15, 15, x, y) for x, y in ((-60, 80), (-60, -63), (52, 32), (88, 10))]; free = lambda x, y, r: in_.contains(Point(x, y).buffer(r)) and not any(Polygon(q).buffer(r).contains(Point(x, y)) for q in keep_)
        x0_, y0_, x1_, y1_ = Polygon(P).bounds
        for i in range(int((x1_ - x0_) / 13)):
            for j in range(int((y1_ - y0_) / 17)):
                x, y = x0_ + 8 + i * 13, y0_ + 10 + j * 17
                if free(x, y, 4.5) and (i * 5 + j * 3) % 7 < 4: skylights(k, [(x, y)], Z, 4.2, 8.4, 1.5)
                elif free(x, y, 4) and (i * 5 + j * 3) % 7 == 5: unit(k, x, y, Z, (0, 1, 2, 5)[(i + j) % 4], 90 * (i % 2))
                elif free(x, y, 2): unit(k, x, y, Z, 4)
        parapet(k, offset(P, -1.4), Z, .5, .5, '#c9c4b6')
    dome(-38, 10.5, Z, 12.5, 26)
    x0 = min(p[0] for p in P); yc = 10.5                                                          # 西側正面：雙柱柱廊與山花
    with k.at(x0, yc, .3, -90):
        k.box(0, -5, 0, 46, 16, 5.8, STONE, W2, top=PAVE, topc=W); steps(k, 0, -13, 5.8, -27, .2, 34)
        for i in range(8): k.cyl(-18.2 + i * 5.2, -10, 5.8, .95, 11.6, PLAIN, WHITE, 14, r1=.80, cap=False); k.box(-18.2 + i * 5.2, -10, 5.8, 2.4, 2.4, .7, PLAIN, W); k.box(-18.2 + i * 5.2, -10, 16.9, 2.2, 2.2, .8, PLAIN, W)
        k.box(0, -5, 17.6, 42, 13, 2.8, STONE, WHITE, bottom=True); k.mesh([(-22, -12.2, 20.4), (22, -12.2, 20.4), (0, -12.2, 27.2), (-22, 4, 20.4), (22, 4, 20.4), (0, 4, 27.2)], [(0, 1, 2), (4, 3, 5), (1, 4, 5, 2), (3, 0, 2, 5)], PLAIN, WHITE); k.mesh([(-18, -12.35, 21.2), (18, -12.35, 21.2), (0, -12.35, 26)], [(0, 1, 2)], STONE, W2)
        k.box(0, 1.8, 6.2, 30, .6, 10.5, GLASS, '#7f8c8e'); k.cyl(0, -8, 26.8, .5, 1.4, PLAIN, '#d9c07a', 8); k.sphere(0, -8, 29, .9, PLAIN, '#d9c07a', 8, 6, rz=1.6)
    for x, y in ((-60, 80), (-60, -63), (52, 32), (88, 10)):                                       # 角樓
        k.box(x, y, Z - .2, 13, 13, 5.2, STONE, W); k.prism(offset(rect(13, 13, x, y), .7), Z + 4.8, Z + 5.8, PLAIN, WHITE, bottom=True)
        with k.at(x, y, Z + 5.8): poly_roof(k, rect(13, 13), rect(3, 3), 0, 5.0, '#7f938c', '#9db0a8', lift=0, eave=.1, rw=.25)
    pond = [(-160 + 46 * math.cos(t) * (1 + .12 * math.cos(3 * t)), yc + 78 * math.sin(t) * (1 + .06 * math.sin(4 * t))) for t in (i * 2 * math.pi / 40 for i in range(40))]; k.poly(pond, .5, WATER, '#3a6a72')
    if lo == 0:                                                                                   # 園區：池緣、整形花園、路燈、長椅
        pool_edge(k, pond, .4, .9, .3, '#d5cfc0'); lamps(k, along([(-108, -82), (104, -82), (109, 0), (104, 100), (-76, 100)], 20), .3, 4.8, 1, '#4a4f50'); globes(k, [(-224 + 23 * math.cos(t), yc + 23 * math.sin(t)) for t in (i * math.pi / 7 for i in range(14))], .5, 3.4); benches(k, [(-224 + 20.5 * math.cos(t), yc + 20.5 * math.sin(t), math.degrees(t) - 90) for t in (i * math.pi / 7 + .22 for i in range(14))], .5)
        for s in (-1, 1):
            for i in range(3):
                x, y = -98 + i * 0, yc + s * (34 + i * 17); G_ = rect(16, 13, x, y); hedge(k, G_, .8, .7, .3, True); k.poly(rect(11, 8, x, y), .36, GRASS, FLOWERS[i]); shrubs(k, [(x, y)], 1.5, .3); shrubs(k, [(x + sx * 4.6, y + sy * 3.2) for sx in (-1, 1) for sy in (-1, 1)], .8)
            hedge(k, [(-101, yc + s * 12.5), (-90, yc + s * 12.5)], .9, .8, .42)
    k.prism([(-206, yc - 7), (-118, yc - 7), (-118, yc + 7), (-206, yc + 7)], .3, 2.4, STONE, W2, PAVE, '#e4ded0'); balustrade(k, [(-206, yc - 6.6), (-118, yc - 6.6)], 2.4, 1.1, WHITE, closed=False); balustrade(k, [(-206, yc + 6.6), (-118, yc + 6.6)], 2.4, 1.1, WHITE, closed=False)
    for i in range(6):                                                                            # 奧林帕斯橋：兩側十二尊神像
        for s in (-1, 1):
            x, y = -200 + i * 15.2, yc + s * 5.8; k.box(x, y, 2.4, 1.7, 1.7, 2.0, STONE, WHITE); k.lathe(x, y, [(.55, 4.4), (.48, 5.6), (.62, 6.4), (.22, 6.9), (.30, 7.2), (.02, 7.6)], PLAIN, '#f2efe6', 8)
    k.poly(ngon(40, 24, -224, yc), .52, PAVE, '#ddd6c8'); k.lathe(-224, yc, [(15.5, .5), (15.5, 1.5), (14.6, 1.5), (14.6, .9)], STONE, WHITE, 40); k.poly(ngon(40, 14.7, -224, yc), 1.1, WATER, '#3f7680')
    k.lathe(-224, yc, [(5.2, .9), (4.2, 2.0), (3.0, 2.4), (.01, 2.6)], STONE, '#d9d4c6', 16)
    if lo == 0:                                                                                   # 阿波羅馬車（簡化）
        for i in range(4):
            y = yc - 3 + i * 2; k.loft([[(x, y + r * math.cos(a), z + r * math.sin(a)) for a in (j * math.pi / 4 for j in range(8))] for x, r, z in ((-218.4, .35, 4.6), (-219.6, .55, 3.9), (-221.6, .6, 3.2), (-222.6, .3, 3.0))][::-1], PLAIN, '#e9e5da', cap0=True, cap1=True); k.beam((-218.9, y, 4.3), (-217.6, y, 5.6), .5, .6, PLAIN, '#e9e5da')
        k.lathe(-224.4, yc, [(.8, 2.6), (.6, 4.6), (.7, 5.8), (.25, 6.2), (.36, 6.6), (.02, 7.1)], PLAIN, '#e9e5da', 8)
    grove(k, scatter([(-110, -84), (108, -84), (108, -76), (-110, -76)], 11, 141, 0) + scatter([(-110, 94), (108, 94), (108, 103), (-110, 103)], 11, 142, 0) + scatter([(-240, -80), (-110, -80), (-110, -58), (-240, -58)], 11, 143, 1) + scatter([(-225, 62), (-85, 84), (-85, 100), (-225, 68)], 11, 144, 1) + scatter(rect(26, 30, 88, 70), 10, 145, 1), 9, (0, 0, 0, 1))

# ---------------------------------------------------------------------------
# 赤崁樓：海神廟、文昌閣（重簷歇山，台基與高度為推估）
# ---------------------------------------------------------------------------
def chihkan(k):
    lo = k.lod; BRK, TI, TR = '#b0604a', '#b8562f', '#3f8a6a'
    k.prism([(-34, -62), (30, -62), (34, 40), (-26, 44)], -8, .3, STONE, '#9f9688', GRASS, WHITE); k.poly([(-22, -52), (16, -52), (16, -18), (-22, -18)], .4, PAVE, '#cbb9a0')
    k.prism([(-20, -17), (10, -22), (20, 26), (-10, 32)], -2, 4.2, STONE, BRK, PAVE, '#c9a488')
    balustrade(k, [(-19.4, -16.4), (9.6, -21.2), (19.2, 25.6), (-9.6, 31.2)], 4.2, 1.0, '#c9876c', bay=3)
    for n, a in (('haishen', -9.5), ('wenchang', -10.5)):
        cx, cy = mid(fp('chihkan', n))
        with k.at(cx, cy, 4.2, a):
            k.box(0, 0, 0, 16.5, 14.5, .5, STONE, '#d8cdb8'); pavilion(k, 14.2, 11.8, .5, 3.9, 'skirt', tile=TI, ridge=TR, over=1.9, rh=1.7, bay=3.4, r=.24, frieze=.8, kw=dict(flat=(10.2, 7.8))); pavilion(k, 10.8, 8.4, 5.6, 3.0, 'xs', tile=TI, ridge=TR, over=1.9, rh=3.9, bay=3.2, r=.2, frieze=.7, lift=1.1)
            if lo == 0: balustrade(k, rect(12.4, 10.0), 6.2, .8, '#2f7f62', bay=1.7, post=.12)
    with k.at(-7, -19.5, .3, -9): steps(k, 0, 0, 3.9, -8, 0, 5)
    for i in range(9):                                                                             # 贔屭碑列
        x = (-22 + i * 2.6) if i < 4 else (-2.4 + (i - 4) * 2.6); y = -20.5 - (x + 20) * .165; k.box(x, y - .6, .4, 1.6, 2.6, .9, STONE, '#9d9a90'); k.box(x, y - .2, 1.3, 1.4, .4, 3.0, STONE, '#aeaaa0')
    k.poly(ellipse(7, 4.5, 20, -13, -38), .5, WATER, '#456a5a')
    pool_edge(k, ellipse(7, 4.5, 20, -13, -38), .4, .5, .35, '#b9b0a0'); lily_pads(k, ellipse(7, 4.5, 20, -13, -38), .52, 26, 175, .5); lamps(k, [(-20, -48, 0), (-4, -50, 0), (12, -50, 0), (14, -24, 90), (-24, -24, -90)], .35, 3.6, 1, '#4a3f34'); benches(k, [(-3, -46, 180), (5, -46, 180), (-20.6, -30, 90), (14.4, -34, -90)], .4); hedge(k, [(-22.6, -52), (-22.6, -19)], .7, .6); hedge(k, [(16.6, -52), (16.6, -20)], .7, .6); shrubs(k, [(-28 + (i * 23 % 9), -50 + i * 5) for i in range(17)] + [(22 + (i * 17 % 8), -48 + i * 5) for i in range(16)], .7); [bed(k, x, -50.6, 6, 1.5, .4, c=FLOWERS[i]) for i, x in enumerate((-17, -9, 3, 11))]
    cx, cy = mid(fp('chihkan', 'gate'))
    with k.at(cx, cy, .3, -106): k.box(0, 0, 0, 27, 6, 3.4, WINDOW, '#e6d9c4', top=False); k.mesh([(-14, -3.8, 3.4), (14, -3.8, 3.4), (14, 0, 5.4), (-14, 0, 5.4), (-14, 3.8, 3.4), (14, 3.8, 3.4)], [(0, 1, 2, 3), (3, 2, 5, 4), (0, 3, 4), (1, 5, 2)], TILE, TI)
    grove(k, [(-28, y) for y in range(-55, 40, 10)] + [(25, y) for y in range(-55, 34, 11)] + [(-14, 36), (-4, 37), (6, 34)], 8)

# ---------------------------------------------------------------------------
# 安平古堡：紅磚階台、陳列館與白身紅尖頂瞭望塔（高度為推估）
# ---------------------------------------------------------------------------
def anping(k):
    lo = k.lod; BRK = '#a85a45'; P = fp('anping', 'base')
    k.prism(offset(P, 22), -8, .3, STONE, '#9f9688', GRASS, WHITE); k.prism(offset(P, 7), .2, .42, PAVE, '#cbb9a0')
    k.prism(P, .3, 4.4, STONE, BRK, GRASS, '#f0f4d8'); k.prism(offset(P, .3), 4.2, 5.2, PLAIN, '#c07a62', top=False); k.wall(offset(P, -.5), 4.2, 5.2, PLAIN, '#c07a62', inward=True)
    U = [(-17, -26), (28, -9), (7, 37), (-32, 22)]; k.prism(U, 4.2, 9.2, STONE, BRK, PAVE, '#cfae92'); balustrade(k, offset(U, -.5), 9.2, 1.1, '#c98a72', bay=2.6)
    with k.at(4, -20, .3, 21): steps(k, 0, 4, 8.9, -18, 0, 7)
    with k.at(4.5, 5, 9.2, 20):                                                                    # 陳列館：白牆、迴廊、紅瓦四坡頂
        k.box(0, 0, 0, 23, 15, .7, STONE, '#d8cdb8'); k.box(0, .5, .7, 18.6, 10.6, 4.2, WINDOW, WHITE, top=False); colonnade(k, 21.4, 13.4, .7, 4.0, 3.0, WHITE, .24, seg=8); k.box(0, 0, 4.6, 22, 14, .5, PLAIN, WHITE, bottom=True)
        poly_roof(k, rect(23.6, 15.6), rect(8.4, .3), 5.0, 4.2, '#b2502f', '#c9673f', lift=0, sag=.05, eave=.25, rw=.25); k.box(5, 2, 7.5, 1.3, 1.3, 2.4, STONE, BRK)
    with k.at(-6, 17, 9.2):                                                                         # 瞭望塔
        O = lambda r: ngon(8, r, a0=math.pi / 8); k.prism(O(4.4), 0, 3.4, STONE, BRK, PAVE, '#cfae92'); k.cyl(0, 0, 3.4, 2.6, 9.0, PLAIN, WHITE, 20, r1=2.3, cap=False)
        k.cyl(0, 0, 12.2, 3.4, .5, PLAIN, WHITE, 20); balustrade(k, ngon(12, 3.2), 12.7, 1.0, WHITE, bay=1.2, post=.12); k.cyl(0, 0, 12.7, 1.9, 2.9, GLASS, '#cfd9d8', 12, cap=False); k.lathe(0, 0, [(3.0, 15.4), (2.2, 16.6), (1.2, 18.4), (.12, 20.4), (.05, 21.6)], TILE, '#c2482c', 16)
        if lo == 0:
            for z in (5.5, 8.5): k.box(0, -2.5, z, .8, .5, 1.3, GLASS, '#7f8c8e')
    for i in range(5):                                                                              # 古城牆殘蹟與古砲
        k.box(-34 + i * 7, -47 + (i % 2) * .6, .3, 7.4, 2.4, 3.2 + (i * 13 % 5) * .4, STONE, '#8f5442')
        if lo == 0: x, y = -13 + i * 8.4, -21.6 + i * 3.17; k.box(x, y, 9.2, 1.0, 1.6, .7, STONE, '#8f5442'); k.beam((x - .4, y + 1.1, 10.2), (x + .5, y - 1.5, 10.5), .42, .42, METAL, '#3a3d3c')
    if lo == 0:
        lamps(k, along(offset(P, 9), 17, True), .35, 3.8, 1, '#4a3f34'); benches(k, along(offset(P, 5.4), 19, True), .42); shrubs(k, [q[:2] for q in along(offset(P, 11), 5, True)], .7); hedge(k, offset(P, -2.2), .8, .7, 4.4, True); shrubs(k, [q[:2] for q in along(offset(P, -4), 4, True)], .6, 4.4, FLOWERS[:3])
    grove(k, [p for p in scatter(offset(P, 19), 10, 151, 1) if not Polygon(P).buffer(5).contains(Point(p))] + [(38, -20), (42, 0), (30, 22), (22, 38), (-42, -8), (-44, 8)], 9)

# ---------------------------------------------------------------------------
# 鵝鑾鼻燈塔：白色鐵造圓塔、塔高 21.4 m、圍牆有槍眼、四周壕溝（cna.com.tw/news/acul/202207160150.aspx）
# ---------------------------------------------------------------------------
def eluanbi(k):
    lo = k.lod; W = '#f6f6f2'
    k.prism(ngon(24, 74, 0, -4), -14, .3, STONE, '#8d8778', GRASS, WHITE); k.poly([(-6, -72), (6, -72), (5, -26), (-5, -26)], .42, PAVE, '#d8d1c2')
    sq = rect(30, 30); k.prism(offset(sq, 5), .3, 1.0, STONE, '#b5ad9e', PLAIN, '#6f6a5c', holes=[offset(sq, 1.2)]); k.prism(offset(sq, .8), .3, .5, PAVE, '#d8d1c2')
    k.prism(sq, .3, 4.4, PLAIN, W, holes=[offset(sq, -1.0)])
    for i in range(4):
        with k.at(0, 0, 0, i * 90):
            if i == 0: k.box(0, -15, .4, 3.4, 1.4, 3.4, PLAIN, '#3b4a44')
            for j in range(-4, 5):
                if i == 0 and abs(j) < 1 or lo: continue
                k.box(j * 3.1, -15.02, 2.2, .35, .2, 1.1, PLAIN, '#4a4a44')
    for sx, sy in ((-1, -1), (1, 1)): k.cyl(sx * 15, sy * 15, .3, 3.0, 4.8, PLAIN, W, 14)
    k.cyl(0, 0, .3, 6.2, 3.8, PLAIN, W, 24); k.lathe(0, 0, [(3.5, 4.0), (3.2, 7), (2.75, 12), (2.45, 16.2), (2.5, 16.6), (3.3, 17.2), (3.3, 17.5), (.01, 17.5)], PLAIN, W, 28)
    balustrade(k, ngon(16, 3.15), 17.5, .95, WHITE, bay=1.3, post=.07); k.cyl(0, 0, 17.5, 1.75, .9, PLAIN, W, 16); k.cyl(0, 0, 18.4, 1.62, 1.9, GLASS, '#e4ecec', 12, cap=False); k.cyl(0, 0, 18.5, .7, 1.6, LIGHT, '#fff1c8', 10)
    for i in range(8 if lo == 0 else 0): t = i * math.pi / 4; k.box(1.64 * math.cos(t), 1.64 * math.sin(t), 18.4, .12, .12, 1.9, PLAIN, '#2c3230')
    k.lathe(0, 0, [(1.95, 20.25), (1.8, 20.5), (1.2, 21.0), (.35, 21.3), (.2, 21.4), (.2, 21.8), (.04, 22.8)], PLAIN, '#2c3230', 16)
    if lo == 0:
        for z in (7.5, 11.5): k.box(0, -3.2 + (z - 7.5) * .09, z, .7, .5, 1.2, PLAIN, '#4a4a44')
    B = []
    for n, h in (('b1', 4.2), ('b2', 4.6), ('b3', 3.8)):                                              # 附屬平房（白牆平頂）
        P = [(x + (4 if n == 'b1' else 0), y) for x, y in fp('eluanbi', n)]; P = [(x, y - (6 if n != 'b1' else 0)) for x, y in P]; B.append(Polygon(P).buffer(5)); k.prism(P, .3, h, WINDOW, W, top=False); k.prism(offset(P, .7), h, h + .5, PLAIN, WHITE, bottom=True, top=PAVE, topc='#d9d5ca')
    grove(k, [p for p in scatter(ngon(24, 72, 0, -4), 12, 161, 3) if math.hypot(p[0], p[1] - 4) > 34 and abs(p[0]) > 10 and not any(b.contains(Point(p)) for b in B)], 5.5, (0, 2, 0, 2, 2)); lamps(k, [(s * 7.2, y, 90 * s) for s in (-1, 1) for y in range(-68, -28, 13)], .3, 3.6, 1, '#e9e9e4'); hedge(k, [(-8.4, -70), (-7.2, -27)], .8, .6); hedge(k, [(8.4, -70), (7.2, -27)], .8, .6); benches(k, [(s * 5.0, y, 90 * s) for s in (-1, 1) for y in (-60, -46, -34)], .42); shrubs(k, [(q[0] + 1.7 * math.cos(j * 2.4 + i) * j ** .5, q[1] + 1.7 * math.sin(j * 2.4 + i) * j ** .5) for i, q in enumerate(p for p in scatter(ngon(24, 66, 0, -4), 22, 162, 4) if math.hypot(p[0], p[1] - 4) > 34 and abs(p[0]) > 15 and not any(b.buffer(4).contains(Point(p)) for b in B)) for j in range(3 + i % 4)], 1.0)

# ---------------------------------------------------------------------------
# 莒光樓：三層宮殿式樓閣（en.wikipedia.org/wiki/Juguang_Tower）；台基與高度為推估
# ---------------------------------------------------------------------------
def juguang(k):
    lo = k.lod; GN, GR2 = '#3f7a4a', '#c8a23c'
    with k.at(0, 0, 0, -31):
        k.prism(rect(84, 92, 0, -10), -12, .3, STONE, '#9f9688', GRASS, WHITE); k.poly(rect(26, 50, 0, -30), .42, PAVE, '#d5cdbd'); k.poly(rect(44, 40), .44, PAVE, '#d5cdbd')
        k.box(0, 0, .3, 27, 27, 5.4, STONE, '#cfc3ae', top=PAVE, topc='#d8d0c0'); balustrade(k, rect(26, 26), 5.7, 1.1, WHITE, bay=2.6); steps(k, 0, -13.5, 5.7, -25, .4, 9); k.box(0, 13.3, .5, 6, .8, 4, PLAIN, '#5a2016')
        z = 5.7
        for i, (w, h) in enumerate(((13.4, 5.0), (11.0, 4.4), (8.8, 4.0))):
            last = i == 2; pavilion(k, w, w, z, h, 'xs' if last else 'skirt', tile=GN, ridge=GR2, over=2.4, rh=4.6 if last else 1.7, bay=3.0, r=.27, frieze=1.0, lift=1.2, kw={} if last else dict(flat=(w - 3.2, w - 3.2)))
            z += h + 1.5
            if lo == 0 and not last: balustrade(k, rect(w - 1.4, w - 1.4), z + .3, .9, '#c23a28', bay=1.6, post=.13)
        for s in (-1, 1):
            k.box(s * 7.5, -28, .4, 2.6, 3.4, .8, STONE, MARBLE); k.beam((s * 7.5, -26.8, 1.9), (s * 7.5, -30.0, 2.3), .55, .55, METAL, '#3a3d3c'); k.cyl(s * 7.5 - .9, -27.4, .9, .1, .1, METAL, '#3a3d3c', 6)
            if lo == 0:
                for i in range(4): k.box(s * 14, -20 - i * 8, .4, .4, .4, 3.0, STONE, WHITE); k.box(s * 14, -20 - i * 8, 3.4, .8, .8, .8, LIGHT, '#fff1d0')
        grove(k, scatter(rect(18, 84, -32, -10), 9, 171, 1) + scatter(rect(18, 84, 32, -10), 9, 172, 1), 7, (1, 0, 1)); hedge(k, [(-22.8, -54), (-22.8, 19)], .9, .7); hedge(k, [(22.8, -54), (22.8, 19)], .9, .7); stripes(k, 26, 50, 0, -30, .435, 8.6, .5, c='#a69c8b'); [bed(k, s * 17.5, y, 7, 2, .3, 90, c=FLOWERS[i]) for s in (-1, 1) for i, y in enumerate((-24, -36, -48))]; benches(k, [(s * 11.6, y, 90 * s) for s in (-1, 1) for y in (-24, -32, -40, -48)], .42); flagpoles(k, [(0, -50)], .42, 12, ('#c33b32',))

KITS = {
    'central': [('taichung_theater', theater), ('changhua_buddha', buddha), ('chungtai_monastery', chungtai), ('cien_pagoda', cien)],
    'kaohsiung': [('kaohsiung_85', k85), ('kaohsiung_exhibition', expo), ('kaohsiung_music', kpop), ('weiwuying', weiwuying), ('kaohsiung_stadium', stadium), ('dragon_tiger', dragon_tiger), ('buddha_museum', fgs)],
    'south': [('chimei_museum', chimei), ('chihkan_tower', chihkan), ('anping_fort', anping), ('eluanbi_lighthouse', eluanbi)],
    'island': [('juguang_tower', juguang)],
}
only = os.environ.get('ONLY'); rep = {}; objs = {}
for kit, items in KITS.items():
    COL = bpy.data.collections.new('Landmarks_' + kit); bpy.context.scene.collection.children.link(COL); objs[kit] = []
    for name, fn in items:
        if only and name not in only.split(','): continue
        root = bpy.data.objects.new('LM_' + name, None); COL.objects.link(root); objs[kit].append(root); row = []
        for lod in (0, 1):
            k = K(lod); fn(k); o = k.obj(f'LM_{name}_LOD{lod}', COL); o.parent = root; objs[kit].append(o); row.append(tris(o)); zs = [v.co.z for v in o.data.vertices]; rr = max(math.hypot(v.co.x, v.co.y) for v in o.data.vertices)
            if k.trees: root['trees'] = k.trees                                                                 # [東, 北, 高, 樹高, 樹種] × 棵數，寫入 glTF extras
        rep[name] = row + [round(row[1] / row[0], 2), round(max(zs), 1), round(rr), len(root.get('trees', [])) // 5]
print('REPORT', json.dumps(rep))
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT_BLEND), compress=True)
for kit, group in objs.items():
    if not group: continue
    bpy.ops.object.select_all(action='DESELECT')
    for o in group: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT_PREFIX + kit + '.glb', export_format='GLB', use_selection=True, export_yup=True, export_apply=False, export_animations=False, export_extras=True, export_image_format='AUTO', export_vertex_color='ACTIVE', export_all_vertex_colors=False)
