# 北部地標套件 v01：圓山大飯店、中正紀念堂園區、總統府、大巨蛋與國父紀念館、美麗華摩天輪、小巨蛋、南山廣場、
#   新光摩天大樓與台北車站、故宮博物院、臺北表演藝術中心、淡江大橋、蘭陽博物館。
# 用法：python3 build_landmarks_north.py <out_blend> <out_glb> <tex_dir>（pip 安裝 bpy、numpy、shapely）
#   或 blender -b --factory-startup -P build_landmarks_north.py -- <out_blend> <out_glb> <tex_dir>
# 座標：每個地標根節點 LM_<代號>，原點＝經緯度錨點、+X 東、+Y 北（glTF −Z 北），1:1 公尺；子節點 _LOD0、_LOD1。
#   建物輪廓來自 tools/blender/data/landmark_footprints_north_osm.json（© OpenStreetMap contributors，ODbL 1.0）。
#   高度見 docs/landmarks-north-v01.md；未載明來源者為依公開外觀推估（需驗證）。
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import landmark_lib as L
from landmark_lib import *
from landmark_site import *

OUT_BLEND, OUT_GLB, TEX = sys.argv[-3], sys.argv[-2], sys.argv[-1]
HERE = os.path.dirname(os.path.abspath(__file__))
SITE = json.load(open(os.path.join(HERE, 'data', 'landmark_footprints_north_osm.json'), encoding='utf-8'))['sites']
L.setup(OUT_BLEND, TEX)
COL = bpy.data.collections.new('LandmarksNorth'); bpy.context.scene.collection.children.link(COL)

def fp(site, name, i=0): return ccw([tuple(p) for p in SITE[site]['parts'][name][i]['outer']])
def holes(site, name, i=0): return [[tuple(p) for p in h] for h in SITE[site]['parts'][name][i].get('holes', [])]

# ---------------------------------------------------------------------------
# 圓山大飯店：主樓 14 層、87 m（en.wikipedia.org/wiki/Taipei_Grand_Hotel）；長軸方位 −22°
# ---------------------------------------------------------------------------
def grand_hotel(k):
    lo = k.lod
    from shapely.ops import unary_union
    from shapely.geometry import Polygon
    ground = unary_union([Polygon(fp('grandhotel', 'main')).buffer(24, join_style=1), Polygon(fp('grandhotel', 'rear', 0)).buffer(10, join_style=1), Polygon(fp('grandhotel', 'rear', 1)).buffer(6, join_style=1)]).simplify(1.5)
    ground = max(ground.geoms, key=lambda g: g.area) if ground.geom_type != 'Polygon' else ground
    plinth(k, list(ground.exterior.coords)[:-1], 0.3, 26, STONE, '#a9a294', PAVE, '#c4bcae')
    for i in range(len(SITE['grandhotel']['parts']['rear'])):              # 後棟（麒麟廳一帶）
        P = offset(fp('grandhotel', 'rear', i), -1.2); k.prism(P, 0.3, 17, WINDOW, '#e9d9c2', PAVE, '#a89f90')
        k.wall(P, 15.4, 17.2, FRIEZE, fitv=True, P1=P); Q = offset(P, 1.8); k.prism(Q, 17.0, 17.7, PLAIN, GRIDGE, TILE, GOLD, bottom=True)
        if lo == 0:
            for a, b in zip(P, P[1:] + P[:1]):
                n = int(math.dist(a, b) // 7)
                for j in range(1, n): k.cyl(a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n, 0.3, 0.5, 15.2, PLAIN, RED, 8, cap=False)
    with k.at(5.5, 2.5, 0.3, -21.8):
        W, D = 98, 48
        k.box(0, 0, 0, W + 10, D + 12, 5.2, STONE, '#dcd3c0'); balustrade(k, rect(W + 9, D + 11), 5.2)
        k.box(0, 0, 5.2, W - 2, D - 2, 5.8, LATTICE, WHITE, top=PLAIN, topc='#b9ab93')
        colonnade(k, W + 2, D + 2, 5.2, 5.8, 8.2, RED, 0.75)
        k.box(0, 0, 10.2, W + 6, D + 6, 0.9, PLAIN, '#efe3c8', bottom=True)
        z = 11.1; FH = 4.05; N = 10                                          # 客房樓層：外廊＋紅柱＋白欄杆
        k.box(0, 0, z, W - 7, D - 7, FH * N, WINDOW, '#ead2a6', top=False)
        for f in range(N + 1):
            k.box(0, 0, z + f * FH - 0.35, W, D, 0.45, PLAIN, '#efe6d2' if f % 1 == 0 else WHITE, bottom=lo == 0)
            if f < N and lo == 0:
                for p, q in zip(rect(W - .4, D - .4), rect(W - .4, D - .4)[1:] + rect(W - .4, D - .4)[:1]): k.beam((*p, z + f * FH + .75), (*q, z + f * FH + .75), 0.18, 1.0, PLAIN, '#c23a28')
        colonnade(k, W, D, z, FH * N, 8.17, RED, 0.62)
        zt = z + FH * N                                                     # 51.6
        k.wall(rect(W + .4, D + .4), zt - 2.6, zt + .3, FRIEZE, fitv=True); k.box(0, 0, zt, W + 4, D + 4, 0.6, PLAIN, '#7c2c1c', bottom=True)
        with k.at(0, 0, zt + 0.6): cn_roof(k, W + 17, D + 17, 0, 7.2, 'skirt', GOLD, GRIDGE, lift=2.4, flat=(W - 9, D - 9), eave=0.9)
        z2 = zt + 7.0
        k.box(0, 0, z2, W - 12, D - 12, 7.2, LATTICE, WHITE, top=False); colonnade(k, W - 9, D - 9, z2, 7.2, 8.0, RED, 0.6)
        k.wall(rect(W - 8, D - 8), z2 + 4.9, z2 + 7.4, FRIEZE, fitv=True)
        balustrade(k, rect(W - 5, D - 5), z2 + .2, 1.2, '#c23a28', bay=4)
        with k.at(0, 0, z2 + 7.4): cn_roof(k, W + 12, D + 14, 0, 87 - z2 - 9.4, 'xs', GOLD, GRIDGE, lift=3.2, sag=0.5, s1=0.50, eave=1.1)
        with k.at(0, -D / 2 - 17, 0):                                       # 正面門廊（車道雨庇）
            k.box(0, 0, 0, 44, 26, 4.6, STONE, '#d5ccb8'); balustrade(k, rect(43, 25), 4.6)
            k.box(0, 2, 4.6, 36, 18, 6.4, LATTICE, WHITE, top=False); colonnade(k, 40, 22, 4.6, 7.2, 6.6, RED, 0.7); k.wall(rect(41, 23), 10.4, 12.4, FRIEZE, fitv=True)
            with k.at(0, 0, 12.4): cn_roof(k, 50, 31, 0, 9, 'xs', GOLD, GRIDGE, lift=1.9, s1=0.45, eave=0.7)
            steps(k, 0, -13, 4.6, -24, 0, 22)
        if lo == 0:
            for sx in (-1, 1): k.box(sx * 27, -D / 2 - 34, 0, 1.6, 1.6, 3.0, STONE, WHITE); k.sphere(sx * 27, -D / 2 - 34, 3.8, 1.0, PLAIN, '#d9d2c2', 10, 6)
    grove(k, [p for p in scatter([(-95, -75), (100, -85), (110, -50), (-70, -20)], 12, 1) if not Polygon(fp('grandhotel', 'main')).buffer(20).contains(__import__('shapely').geometry.Point(p))], 9, (0, 0, 1))
    if lo == 0:                                                             # 正面車道：花台、綠籬、路燈與旗桿
        with k.at(5.5, 2.5, 0.3, -21.8):
            for sx in (-1, 1):
                hedge(k, [(sx * 24, -46), (sx * 52, -46)], 1.3, .9, 0); hedge(k, [(sx * 24, -44), (sx * 52, -44)], .9, .6, 0, c='#e8a0a0'); bed(k, sx * 39, -40.5, 14, 3.2, 0, c=FLOWERS[0] if sx > 0 else FLOWERS[1]); lamps(k, [(sx * x, -49, 180) for x in (18, 30, 42, 54)], 0, 4.2, 2, '#5b4a34')
                for y in range(-22, 24, 9): bed(k, sx * 57.6, y, 5.5, 1.6, 0, 90)
            flagpoles(k, [(-16, -47.5), (-13, -47.5), (13, -47.5), (16, -47.5)], 0)
        for i in range(len(SITE['grandhotel']['parts']['rear'])): P = offset(fp('grandhotel', 'rear', i), -2.6); parapet(k, P, 17, .9); roof_plant(k, P, 17, 11 + i, 12)

# ---------------------------------------------------------------------------
# 中正紀念堂園區：主堂高 70 m（交通部觀光署 taiwan.net.tw）、八角藍瓦；戲劇院（廡殿）與音樂廳（歇山）高 37 m（OSM）
# ---------------------------------------------------------------------------
def cks(k):
    lo = k.lod; BLUE, BR = '#1d4fa0', '#2c66b8'
    with k.at(0, -118, 0, 242):                                             # 區域座標：−Y 指向自由廣場牌樓
        G = [(-160, 146), (-160, -330), (-110, -470), (110, -470), (160, -330), (160, 146)]; G = ccw(G)
        k.prism(G, -14, 0.3, STONE, '#cfc8ba', GRASS, '#ffffff')
        z = 0.42
        k.poly(rect(40, 262, 0, -200), z, PAVE, '#d9d0be'); k.poly(rect(214, 96, 0, -352), z + .02, PAVE, '#e3dccd'); k.poly(rect(150, 74, 0, -434), z, PAVE, '#d9d0be')
        k.poly(rect(190, 178, 0, 0), z, PAVE, '#ddd6c8')
        for sx in (-1, 1):
            k.poly(rect(8, 250, sx * 62, -196), z, PAVE, '#cbbfa8'); k.poly(rect(9, 420, sx * 150, -110), z, PAVE, '#c9bda6'); k.poly(rect(84, 7, sx * 104, -170), z + .01, PAVE, '#cbbfa8')
            if lo == 0:
                for i in range(6): k.box(sx * 27.5, -108 - i * 31, z, 9, 24, 0.7, STONE, '#d9d4c8', top=GRASS, topc='#f0c23c' if i % 2 else '#e0566a')
            pond = [(sx * 104 + 27 * math.cos(a) * (1 + .22 * math.sin(3 * a)), -235 + 38 * math.sin(a) * (1 + .15 * math.cos(2 * a))) for a in (i * 2 * math.pi / 20 for i in range(20))]
            k.poly(pond, z + .05, WATER, '#33584f')
            pool_edge(k, pond, z - .05, .8, .28, '#bdb6a6'); rocks(k, [(sx * 104 + 27.6 * math.cos(a) * (1 + .22 * math.sin(3 * a)), -235 + 38.6 * math.sin(a) * (1 + .15 * math.cos(2 * a))) for a in (i * 2 * math.pi / 34 + .07 * (i % 5) for i in range(34))], .9, z); benches(k, [(sx * 104 + 33 * math.cos(a) * (1 + .22 * math.sin(3 * a)), -235 + 44 * math.sin(a) * (1 + .15 * math.cos(2 * a)), math.degrees(a) + 90) for a in (i * math.pi / 4 for i in range(8))], .3)
        for P, s in (([(-146, 60), (-146, -100), (-104, -100), (-104, 60)], 3), ([(104, 60), (104, -100), (146, -100), (146, 60)], 4), ([(-144, -282), (-144, -180), (-70, -180), (-70, -282)], 5), ([(70, -282), (70, -180), (144, -180), (144, -282)], 6),
                     ([(-58, -300), (-58, -80), (-34, -80), (-34, -300)], 7), ([(34, -300), (34, -80), (58, -80), (58, -300)], 8), ([(-140, 100), (140, 100), (140, 140), (-140, 140)], 9)):
            from shapely.geometry import Point, Polygon
            ok = [p for p in scatter(P, 11, s, 2) if min(math.hypot((p[0] - q * 104) / 32, (p[1] + 235) / 44) for q in (-1, 1)) > 1.05]; grove(k, ok, 7.5, 1 if s in (7, 8) else (0, 0, 0, 1))
        if lo == 0:                                                         # 瞻仰大道與廣場：分割帶、綠籬、路燈、長椅
            stripes(k, 40, 262, 0, -200, z + .012, 13, .8, c='#a99f8c'); stripes(k, 214, 96, 0, -352, z + .034, 17.8, 1.0, c='#b3a996'); stripes(k, 190, 60, 0, -58, z + .012, 19, .8, c='#aca290')
            for sx in (-1, 1):
                hedge(k, [(sx * 33, -78), (sx * 33, -298)], 1.0, .7); hedge(k, [(sx * 59.4, -78), (sx * 59.4, -298)], .9, .8); lamps(k, [(sx * 21.6, y, 90 if sx < 0 else -90) for y in range(-300, -78, 20)], z, 4.6, 1, '#d9d4c6'); globes(k, [(sx * 67, y) for y in range(-296, -80, 24)], .3)
                benches(k, [(sx * 23.2, y, 90 if sx > 0 else -90) for y in range(-290, -84, 20)], z); lamps(k, [(sx * 146, y, 90) for y in range(-300, 100, 25)], z, 4.2, 1, '#d9d4c6'); hedge(k, [(sx * 155.4, -326), (sx * 155.4, 140)], 1.4, 1.1)
                for i in range(5): shrubs(k, [(sx * (72 + (i * 29 + j * 17) % 30), -176 + i * 21 + (j * 13 % 9)) for j in range(5)], .9, .3, ['#c8d6a4', '#d9bfc0', '#dfe4b4'])
            flagpoles(k, [(0, -296)], z, 18, ('#c33b32',)); bollards(k, [(x, -400) for x in range(-100, 101, 5) if abs(x) > 6], z)
        # 圍牆與迴廊（白牆藍瓦）
        W = [(-110, -468), (-158, -328), (-158, 144), (158, 144), (158, -328), (110, -468)]
        for a, b in zip(W, W[1:]):
            LL = math.dist(a, b); ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
            with k.at(*a, 0.3, ang):
                k.box(LL / 2, 0, 0, LL, 1.2, 3.4, PLAIN, WHITE); k.mesh([(0, -1.5, 3.4), (LL, -1.5, 3.4), (LL, 0, 4.5), (0, 0, 4.5), (0, 1.5, 3.4), (LL, 1.5, 3.4)], [(0, 1, 2, 3), (3, 2, 5, 4), (0, 3, 4), (1, 5, 2)], TILE, BLUE)
                if lo == 0:
                    for i in range(1, int(LL // 14)): k.box(i * 14, -.62, 0.9, 2.2, .1, 1.7, PLAIN, '#6d7884')
        for sx, y in ((-158, 10), (158, 10)):                               # 大忠門、大孝門
            with k.at(sx, y, 0.3, 90):
                for x in (-9, 9): k.box(x, 0, 0, 5, 5, 8, STONE, WHITE)
                k.box(0, 0, 8, 24, 5.4, 2.2, STONE, WHITE, bottom=True)
                with k.at(0, 0, 10.2): cn_roof(k, 29, 10.5, 0, 4.6, 'xs', BLUE, BR, lift=.9, s1=.45, eave=.5, soffit='#e8e4d8', gable='#e8e4d8')
        # 主堂：三層台基 14.5 m（OSM height）＋方形白牆＋雙層八角藍瓦頂
        for s, z0, z1 in ((122, 0.3, 4.6), (104, 4.6, 9.2), (86, 9.2, 14.5)):
            P = [(-s / 2 + 7, -s / 2), (s / 2 - 7, -s / 2), (s / 2, -s / 2 + 7), (s / 2, s / 2 - 7), (s / 2 - 7, s / 2), (-s / 2 + 7, s / 2), (-s / 2, s / 2 - 7), (-s / 2, -s / 2 + 7)]
            k.prism(P, z0, z1, STONE, MARBLE, PAVE, '#e6e1d5', ); balustrade(k, offset(P, -.6), z1, 1.2, WHITE, bay=5)
            k.prism(offset(P, .5), z1 - .6, z1 - .05, PLAIN, WHITE, bottom=True)
        steps(k, -15.5, -40, 14.7, -84, 0.5, 13); steps(k, 15.5, -40, 14.7, -84, 0.5, 13)
        k.mesh([(-8, -40, 14.9), (-8, -84, .9), (8, -84, .9), (8, -40, 14.9)], [(0, 1, 2, 3)], STONE, '#dfe4ea')  # 御路
        b = 27; c = 5.5
        P = [(-b + c, -b), (b - c, -b), (b, -b + c), (b, b - c), (b - c, b), (-b + c, b), (-b, b - c), (-b, -b + c)]; P1 = [(x * .955, y * .955) for x, y in P]
        k.wall(P, 14.5, 37.4, STONE, WHITE, P1=P1); k.wall(offset(P, .5), 14.5, 17, STONE, MARBLE); k.poly(offset(P, .5), 17, STONE, MARBLE)
        for i in range(4):                                                  # 四面門洞：高拱門與兩側窗飾
            with k.at(0, 0, 0, i * 90):
                w, h = (8.0, 16.5) if i == 0 else (6, 11)
                k.box(0, -b + .2, 14.5, w * 2 + 3, 1.6, h + 2.2, STONE, '#e4dfd2'); k.box(0, -b - .75, 14.6, w * 2, .4, h, PLAIN, '#1c1713'); 
                if lo == 0:
                    for sx in (-1, 1): k.box(sx * w * .52, -b - 1.02, 14.6, w * .92, .25, h * (.96 if i == 0 else .9), LATTICE if i else PLAIN, '#7b5a2c')
                    for sx in (-1, 1): k.box(sx * 17, -b + .75, 22, 4.2, .5, 9, LATTICE, '#9fb2c8')
        k.wall(offset(P1, .25), 34.0, 37.4, FRIEZE, '#c8d8ee', fitv=True)
        o0 = [(x * 1.36, y * 1.36) for x, y in P]; o1 = [(x * .74, y * .74) for x, y in P]
        poly_roof(k, o0, o1, 38.0, 9.6, BLUE, BR, lift=2.4, eave=1.0, sofz=37.2, rw=.8)
        O = [(x * .72, y * .72) for x, y in P]; k.wall(O, 46.0, 51.5, STONE, WHITE); k.wall(offset(O, .3), 49, 51.7, FRIEZE, '#c8d8ee', fitv=True)
        poly_roof(k, [(x * 1.02, y * 1.02) for x, y in P], [(x * .055, y * .055) for x, y in P], 52.4, 13.4, BLUE, BR, lift=2.2, sag=.62, eave=1.0, sofz=51.6, rw=.8)
        k.lathe(0, 0, [(2.0, 65.2), (1.5, 66.4), (2.1, 67.2), (1.3, 68.2), (1.0, 69.0), (.25, 69.7), (.02, 70)], GLOSS, '#e6b93a', 12)
        # 國家戲劇院（廡殿）與國家音樂廳（歇山）：互相面對
        for sx, kind in ((-1, 'hip'), (1, 'xs')):
            with k.at(sx * 110, -353.7, 0.3, 90 * sx * -1 if False else (90 if sx < 0 else -90)):
                hall(k, kind)
        # 自由廣場牌樓：五間六柱十一樓；高約 30 m、寬約 80 m（概略值，需驗證）
        with k.at(0, -462, 0.4):
            k.box(0, 0, 0, 88, 13, .8, STONE, MARBLE); xs = [-38, -25, -9.5, 9.5, 25, 38]
            for x in xs: k.box(x, 0, .8, 3.0, 4.4, 16 if abs(x) > 30 else (18.5 if abs(x) > 20 else 21), STONE, WHITE); k.box(x, 0, .8, 4.6, 7.4, 2.4, STONE, MARBLE)
            for i, (a, b_) in enumerate(zip(xs, xs[1:])):
                h = (12, 14.5, 17, 14.5, 12)[i]; m = (a + b_) / 2; w = b_ - a
                k.box(m, 0, h, w, 2.6, 4.2, STONE, WHITE, bottom=True)
                if lo == 0:                                                 # 拱洞上緣
                    r = (w - 3) / 2; seg = 8
                    for s in (-1, 1):
                        pts = [(m + r * math.cos(math.pi * j / seg), s * 1.31, h - r * .55 + r * .55 * math.sin(math.pi * j / seg)) for j in range(seg + 1)]
                        top = [(p[0], p[1], h + .05) for p in pts]; k.mesh(pts + top, [((j, j + 1, seg + 2 + j, seg + 1 + j) if s > 0 else (j + 1, j, seg + 1 + j, seg + 2 + j)) for j in range(seg)], STONE, WHITE)
                if i == 2:
                    for s in (-1, 1): k.box(0, s * 1.42, h + .8, 10, .25, 2.6, PLAIN, '#23407a')
                with k.at(m, 0, h + 4.2): k.wall(rect(w - 1, 3.0), 0, 1.4, FRIEZE, '#c8d8ee', fitv=True); 
                with k.at(m, 0, h + 5.7): cn_roof(k, w + 3.0, 8.4, 0, 4.0 if i != 2 else 5.0, 'xs', BLUE, BR, lift=1.0, s1=.42, eave=.45, soffit='#e8e4d8', gable='#e8e4d8')
            for x, h in ((-38, 17), (-25, 19.6), (25, 19.6), (38, 17), (-9.5, 22), (9.5, 22)):
                with k.at(x, 0, h): cn_roof(k, 7.2, 7.2, 0, 2.8, 'pyr', BLUE, BR, lift=.7, eave=.35, soffit='#e8e4d8')

def hall(k, kind, W=92, D=76):
    """兩廳院：石欄台基＋朱紅列柱＋斗栱＋重簷黃瓦；正面朝 −Y"""
    k.box(0, 0, 0, W + 14, D + 14, 4.0, STONE, MARBLE, top=PAVE, topc='#dcd5c5'); balustrade(k, rect(W + 13, D + 13), 4.0, 1.2, WHITE, bay=4)
    k.box(0, 0, 4, W - 2, D - 2, 3.2, STONE, MARBLE, top=PAVE, topc='#dcd5c5'); balustrade(k, rect(W - 3, D - 3), 7.2, 1.2, WHITE, bay=4)
    w, d = W - 18, D - 18
    k.box(0, 0, 7.2, w - 9, d - 9, 11.5, LATTICE, WHITE, top=False); colonnade(k, w, d, 7.2, 10.2, 7.4, RED, .85); k.wall(rect(w + 1, d + 1), 15.6, 18.4, FRIEZE, fitv=True)
    with k.at(0, 0, 18.4): cn_roof(k, w + 14, d + 14, 0, 5.4, 'skirt', GOLD, GRIDGE, lift=2.0, flat=(w - 9, d - 9), eave=.8)
    k.box(0, 0, 23.4, w - 10, d - 10, 3.4, FRIEZE, WHITE, top=False)
    with k.at(0, 0, 25.6): cn_roof(k, w + 5, d + 5, 0, 11.0, kind, GOLD, GRIDGE, lift=2.4, lr=w * .46, s1=.48, eave=.9)
    steps(k, 0, -(D + 14) / 2, 4, -(D + 14) / 2 - 12, 0, 36); steps(k, 0, -(D - 2) / 2, 7.2, -(D - 2) / 2 - 7, 4, 26)
    if k.lod == 0:
        for sx in (-1, 1): k.box(sx * 21, -(D + 14) / 2 - 3, 0, 1.4, 1.4, 5, STONE, WHITE); k.box(sx * 21, -(D + 14) / 2 - 3, 5, 1.8, 1.8, 1.3, LIGHT, '#fff1d0')

# ---------------------------------------------------------------------------
# 總統府：日字形平面約 140 × 85 m、中央塔約 60 m（president.gov.tw/qrcode/03e、06e）；正面朝東
# ---------------------------------------------------------------------------
def president(k):
    lo = k.lod; P = fp('president', 'main'); H = holes('president', 'main'); ST = '#e4dcc9'; Z = 21.5
    if lo:                                                                  # 遠景：輪廓簡化
        from shapely.geometry import Polygon
        g = Polygon(P, H).simplify(1.6); P = ccw(list(g.exterior.coords)[:-1]); H = [list(h.coords)[:-1] for h in g.interiors]
    k.prism(rect(150, 190, 14, 0), -12, 0.3, STONE, '#b8b0a2', PAVE, '#b9b2a6')
    k.prism(P, 0.3, 2.3, STONE, '#cfc6b3', holes=H, top=False)
    k.prism(P, 2.3, Z - 2.2, BRICK, WHITE, holes=H, top=False); k.prism(P, Z - 2.2, Z, STONE, ST, holes=H, top=PANEL, topc='#6f7f78')
    k.prism(offset(P, .7), Z - .1, Z + .5, PLAIN, ST, holes=H, bottom=True, top=PANEL, topc='#6f7f78')
    from shapely.geometry import Polygon
    core = Polygon(P, H).buffer(-3.6, join_style=2); base = Polygon(P, H).buffer(-.6, join_style=2)
    for q in (core.geoms if core.geom_type != 'Polygon' else [core]):       # 斜屋面（馬薩式簡化）
        o = list(q.exterior.coords)[:-1]; k.prism(o, Z + .5, Z + 3.4, PANEL, '#64756d', PANEL, '#74857c', holes=[list(h.coords)[:-1] for h in q.interiors])
    rot = -5.5                                                              # 正面法線（東）相對 +X 的偏角
    def tower(x, y, w, z0, stages, dome=None, deg=rot):
        with k.at(x, y, 0, deg):
            z = z0
            for s, h, m, c in stages:
                k.box(0, 0, z, w * s, w * s, h, m, c, top=PLAIN, topc=ST); k.box(0, 0, z + h - .5, w * s + 1.0, w * s + 1.0, .7, PLAIN, ST, bottom=True); z += h
                if lo == 0:
                    for sx in (-1, 1):
                        for sy in (-1, 1): k.box(sx * w * s / 2, sy * w * s / 2, z - h, 1.0, 1.0, h, STONE, ST)
            if dome == 'round':
                k.lathe(0, 0, [(w * .46, z), (w * .45, z + w * .12), (w * .36, z + w * .32), (w * .18, z + w * .46), (.02, z + w * .52)], PANEL, '#5f766c', 16 if lo == 0 else 8); k.cyl(0, 0, z + w * .5, .25, 3.2, METAL, '#cfd3d0', 6, r1=.05)
            elif dome == 'hip':
                r = w * stages[-1][0] / 2 + .6; k.mesh([(-r, -r, z), (r, -r, z), (r, r, z), (-r, r, z), (-1, -1, z + r * .8), (1, -1, z + r * .8), (1, 1, z + r * .8), (-1, 1, z + r * .8)], [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)], PANEL, '#5f766c'); k.cyl(0, 0, z + r * .8, .22, 5.0, METAL, '#dfe2e0', 6, r1=.05)
        return z
    for x, y in ((-26, 58), (46, 53), (-38, -53), (37, -61)): tower(x, y, 11.5, Z, [(1, 5.5, BRICK, WHITE), (.86, 2.5, STONE, ST)], 'round')
    for y, x in ((22, 50), (-24, 45)): tower(x, y, 9, Z, [(1, 7.5, BRICK, WHITE), (.8, 4.2, BRICK, WHITE), (.7, 1.5, STONE, ST)], 'hip')
    tower(38.5, -.8, 12.6, Z, [(1.12, 5.5, BRICK, WHITE), (1.0, 10.5, BRICK, WHITE), (.9, 9.0, BRICK, WHITE), (.78, 5.0, STONE, ST), (.62, 3.2, BRICK, WHITE)], 'hip')
    with k.at(53, -2.2, 0, rot):                                            # 正門門廊
        k.box(6.5, 0, .3, 13, 17, 7.2, STONE, ST, top=PAVE, topc=ST); k.box(6.7, 0, 7.5, 14.4, 18.4, .7, PLAIN, ST, bottom=True); k.box(13.15, 0, 1.0, .3, 10, 5.2, PLAIN, '#17140f')
        for sy in (-1, 1): k.box(6.5, sy * 8.6, 1, 8.5, .3, 5.2, PLAIN, '#17140f')
        if lo == 0:
            for y in (-7.4, -5.6, 5.6, 7.4): k.cyl(13.6, y, .3, .5, 7.2, STONE, WHITE, 10)
            balustrade(k, rect(13, 17, 6.5, 0), 8.2, 1.0, ST, bay=2.2)
    if lo == 0:
        grove(k, [(68, -78 + i * 22.5 + (3 if i > 3 else -3)) for i in range(8)], 9); k.cyl(72, -1.5, .3, .22, 24, METAL, '#e2e5e6', 8, r1=.1)
        for sy in (-1, 1): hedge(k, [(66, sy * 14), (66, sy * 88)], 1.2, .9); bed(k, 71, sy * 9, 5, 9, .3, c=FLOWERS[sy > 0])
        lamps(k, [(74, y, 90) for y in range(-88, 92, 16) if abs(y) > 6], .3, 5.2, 2, '#3f4644'); bollards(k, [(76.5, y) for y in range(-90, 92, 4) if abs(y) > 5], .3, '#c9c3b4')
        for a, b in list(zip(P, P[1:] + P[:1])) + [e for h in H for e in zip(h, h[1:] + h[:1])]:                                     # 屋頂老虎窗與屋簷飾塊
            LL = math.dist(a, b)
            if LL < 12: continue
            t = ((b[0] - a[0]) / LL, (b[1] - a[1]) / LL); g = math.degrees(math.atan2(t[1], t[0]))
            for q in range(int(LL // 9)):
                u = LL * (q + .5) / int(LL // 9); x, y = a[0] + t[0] * u - t[1] * 3.7, a[1] + t[1] * u + t[0] * 3.7
                with k.at(x, y, Z + .5, g): k.box(0, 0, 0, 2.0, 1.4, 1.7, STONE, ST, top=False); k.box(0, -.72, .35, 1.2, .06, 1.1, GLASS, '#7f8c8e'); k.mesh([(-1.2, -.95, 1.7), (1.2, -.95, 1.7), (0, -.95, 2.5), (-1.2, .8, 1.7), (1.2, .8, 1.7), (0, .8, 2.5)], [(0, 1, 2), (1, 4, 5, 2), (3, 0, 2, 5)], PANEL, '#5f766c')
            for q in range(int(LL // 1.6)): u = LL * (q + .5) / int(LL // 1.6); k.box(a[0] + t[0] * u + t[1] * .35, a[1] + t[1] * u - t[0] * .35, Z - .55, .5, .55, .45, PLAIN, ST, g, bottom=True)
        roof_plant(k, rect(50, 6, 0, 0), Z + 3.4, 5, 9, 1, kinds=(0, 4, 4))

# ---------------------------------------------------------------------------
# 大巨蛋（圓頂高 64 m，OSM height）、松山文創園區、國父紀念館（高 30 m，OSM height）
# ---------------------------------------------------------------------------
def dome(k):
    lo = k.lod
    from shapely.geometry import Polygon
    ALU, BRZ = '#b7b3aa', '#8d7f6c'
    plinth(k, [(-245, 215), (-245, -190), (90, -190), (95, 30), (240, 30), (240, 235), (-100, 235)], .3, 12, STONE, '#b8b2a6', PAVE, '#cbc5ba')
    H = fp('dome', 'hall'); cx, cy, a, b = -44.5, -69, 104.5, 80.5
    k.prism(H, .3, 11, GLASS, '#b9b2a4', PAVE, '#b3ab9c'); k.prism(offset(H, 1.6), 10.4, 11.3, PLAIN, '#d8d3c8', bottom=True, top=PAVE, topc='#a9b08c')
    n = 72 if lo == 0 else 28
    E = lambda s, z: [(cx + a * s * math.cos(t), cy + b * s * math.sin(t), z) for t in (i * 2 * math.pi / n for i in range(n))]
    for s, z0, z1 in ((1.045, 11.3, 18), (1.03, 18, 24.5), (1.015, 24.5, 31)):       # 退縮露台與立面
        r = E(s * .985, 0); k.wall([p[:2] for p in r], z0, z1 - .9, GLASS, '#c3b9a6'); q = [p[:2] for p in E(s + .012, 0)]; k.prism(q, z1 - .9, z1, PLAIN, '#d9d3c6', bottom=True, top=GRASS if s > 1.02 else PAVE, topc='#cfd8a8')
    k.loft([E(.985, 31), E(1.02, 35.5), E(1.03, 38)], PANEL, BRZ, uvm=(4, 4)); prof = [(1.03, 38), (1.0, 41.2), (.93, 46), (.82, 51.2), (.68, 56), (.5, 60), (.3, 62.8), (.12, 63.9), (.002, 64.05)]
    k.loft([E(s, z) for s, z in prof], PANEL, ALU, uvm=(4, 4))
    if lo == 0:                                                              # 屋面桁架肋
        for i in range(0, n, 4):
            pts = [(cx + a * s * math.cos(i * 2 * math.pi / n), cy + b * s * math.sin(i * 2 * math.pi / n), z + .35) for s, z in prof[:-2]]
            for p, q in zip(pts, pts[1:]): k.beam(p, q, .9, .7, METAL, '#d7d4cc')
        for s, z in (prof[3], prof[5]):
            R = E(s, z + .4)
            for i in range(0, n): k.beam(R[i], R[(i + 1) % n], .6, .5, METAL, '#d7d4cc')
        for i in range(0, n, 2): t = i * 2 * math.pi / n; k.box(cx + a * 1.035 * math.cos(t), cy + b * 1.035 * math.sin(t), 11.3, .7, .7, 26, METAL, '#c9bfae', math.degrees(t))
    M = fp('dome', 'mall'); k.prism(M, .3, 37, GLASS, '#cfc4ae', PAVE, '#9a958c'); C = fp('dome', 'cinema'); k.prism(C, .3, 27, PANEL, '#a89a86', PAVE, '#9a958c')
    for z in ((9, 16, 23, 30, 36.6) if lo == 0 else (36.6,)): k.prism(offset(M, .9), z, z + .8, PLAIN, '#d9d1c0', bottom=True, top=PAVE, topc='#a39d92')
    if lo == 0:
        for x, y in ((-165, 40), (-166, 10), (-164, -30), (-165, -70)): k.box(x, y, 37, 16, 12, 4, PANEL, '#b9b6ae')
        parapet(k, M, 37, 1.1); roof_plant(k, M, 37, 21, 13, 5, keep=[rect(18, 14, x, y) for x, y in ((-165, 40), (-166, 10), (-164, -30), (-165, -70))]); parapet(k, C, 27, 1.0); roof_plant(k, C, 27, 22, 12, 4)
    F = fp('dome', 'factory'); q = Polygon(F).buffer(-1); inn = [rect(52, 40, 6, 73), rect(44, 40, 72, 73)]   # 製菸工廠（古蹟，日式現代主義）
    k.prism(list(q.exterior.coords)[:-1], .3, 9.5, WINDOW, '#cdbb98', PAVE, '#8f8a80', holes=inn); k.prism(offset(F, .4), 9.5, 10.3, PLAIN, '#ddd0b4', holes=inn, bottom=True, top=PAVE, topc='#8f8a80')
    V = fp('dome', 'creative'); k.prism(V, 3.5, 62, GLASS, '#d6dad8', PAVE, '#a7a7a2', bottom=True); k.prism(offset(V, -3), .3, 3.5, GLASS, '#8d9496')
    for z in range(8, 62, 4 if lo == 0 else 18): k.prism(offset(V, .7), z, z + .55, PLAIN, WHITE, top=PLAIN, bottom=True)
    grove(k, scatter([(-20, 122), (100, 122), (100, 140), (-20, 140)], 9, 21, 1) + scatter([(135, 35), (235, 35), (235, 120), (135, 120)], 13, 22, 3) + scatter([(-240, -185), (-215, -185), (-215, 200), (-240, 200)], 11, 23, 2), 8.5)
    if lo == 0:                                                              # 廣場：路燈、長椅、花台、綠屋頂灌木
        roof_plant(k, F, 9.5, 23, 13, 5, keep=inn, kinds=(0, 0, 4, 4, 3))
        lamps(k, [(x, -184, 0) for x in range(-230, 90, 22)] + [(-236, y, 90) for y in range(-170, 210, 24)], .3, 5.5, 2); benches(k, [(x, -178, 0) for x in range(-219, 80, 22)] + [(-208, y, 90) for y in range(-176, 200, 24)], .3); bollards(k, [(x, -188) for x in range(-240, 88, 5)], .3)
        for i in range(12): bed(k, -224 + i * 26, -172, 11, 3.0, .3, c=FLOWERS[i % 5] if i % 3 == 0 else None)
        shrubs(k, [(cx + a * 1.047 * math.cos(t), cy + b * 1.047 * math.sin(t)) for t in (i * 2 * math.pi / 110 for i in range(110))], .8, 18.0); shrubs(k, [(cx + a * 1.032 * math.cos(t), cy + b * 1.032 * math.sin(t)) for t in (i * 2 * math.pi / 110 for i in range(110))], .8, 24.5)
        bed(k, 170, 28, 60, 4, .3); lamps(k, [(x, 128, 0) for x in range(-20, 104, 18)] + [(128, y, 90) for y in range(38, 120, 18)], .3, 4.2)
    # 國父紀念館：四面出簷、正面簷口上揚的黃瓦大屋頂
    with k.at(29.6, -331.5, 0, 0):
        k.prism(rect(200, 150, 0, 8), -12, .3, STONE, '#b8b2a6', GRASS, WHITE); k.poly(rect(150, 128, 0, 0), .42, PAVE, '#d8cfbd'); k.poly(rect(40, 24, 0, -78 + 24), .45, PAVE, '#cbbfa8')
        W = 98
        k.box(0, 0, .3, W + 8, W + 8, 2.2, STONE, '#d8d1c2', top=PAVE, topc='#cfc7b6'); k.box(0, 0, 2.5, W - 24, W - 24, 15, WINDOW, '#b8ad9b', top=False); steps(k, 0, -(W + 8) / 2, 2.5, -(W + 8) / 2 - 7, .3, 44)
        cc = '#8f8778'; m = 10
        for i in range(m + 1):
            t = -W / 2 + 6 + (W - 12) * i / m
            for p in ((t, -W / 2 + 5), (t, W / 2 - 5), (-W / 2 + 5, t), (W / 2 - 5, t)): k.box(*p, 2.5, 1.9, 1.9, 13.2, STONE, cc)
        nt = 16 if lo == 0 else 6; ns = 6 if lo == 0 else 2; Y, YR = '#d79a22', '#e6b648'
        for f in range(4):                                                  # 盝頂式曲面；正面（南）中央簷口掀起
            with k.at(0, 0, 0, f * 90):
                rows = []
                for j in range(ns + 1):
                    s = j / ns; row = []
                    for i in range(nt + 1):
                        t = -1 + 2 * i / nt; hw = 55 * (1 - s) + 27 * s; e = 5.2 * abs(t) ** 3 * (1 - s) ** 2; up = (5.4 * math.exp(-(t / .24) ** 4) * (1 - s) ** 1.2) if f == 0 else 0
                        row.append((hw * t * (1 + .035 * abs(t) ** 3 * (1 - s)), -hw * (1 + .035 * abs(t) ** 3 * (1 - s)), 15.0 + 13 * (.42 * s + .58 * s * s) + e + up))
                    rows.append(row)
                pts = [p for r in rows for p in r]; fs = [(j * (nt + 1) + i, j * (nt + 1) + i + 1, (j + 1) * (nt + 1) + i + 1, (j + 1) * (nt + 1) + i) for j in range(ns) for i in range(nt)]
                k.mesh(pts, fs, TILE, Y, [[(pts[x][0] / 4, (x // (nt + 1)) / ns * 7.6) for x in q] for q in fs], True)
                for i in range(nt):
                    p, q = rows[0][i], rows[0][i + 1]; k.quad((p[0], p[1], p[2] - 1.1), (q[0], q[1], q[2] - 1.1), q, p, PLAIN, YR); k.quad((q[0], q[1], q[2] - 1.1), (p[0], p[1], p[2] - 1.1), (p[0] * .72, p[1] * .72, 15.6), (q[0] * .72, q[1] * .72, 15.6), PLAIN, '#cfc6b4')
                k.beam((rows[0][0][0], rows[0][0][1], rows[0][0][2] + .5), rows[2 if lo == 0 else 1][0], 1.2, 1.4, GLOSS, YR)
                if lo == 0: k.beam(rows[2][0], rows[-1][0], 1.2, 1.4, GLOSS, YR)
        k.box(0, 0, 27.6, 56, 56, 1.4, PLAIN, YR, top=PAVE, topc='#b7ad9a'); k.box(0, 0, 29, 40, 40, 1.0, PANEL, '#c9c2b2')
        pond = [(0 + (72 + 10 * math.sin(2 * t)) * math.cos(t), 74 + 9 * math.sin(t)) for t in (i * 2 * math.pi / 18 for i in range(18))]; k.poly(pond, .44, WATER, '#3d5f52')
        pool_edge(k, pond, .4, .8, .25, '#b9b2a2'); rocks(k, [(q[0] * 1.012, 74 + (q[1] - 74) * 1.1) for q in pond], .9, .35)
        if lo == 0:
            stripes(k, 150, 22, 0, -61, .435, 15, .8, c='#a89e8b'); flagpoles(k, [(0, -70)], .4, 20, ('#c33b32',)); benches(k, [(x, 60, 180) for x in range(-60, 61, 15)], .42)
            for sx in (-1, 1): hedge(k, [(sx * 76.5, -62), (sx * 76.5, 62)], 1.2, .8); lamps(k, [(sx * 73, y, 90) for y in range(-60, 64, 20)], .42, 4.2, 1, '#d9d4c6'); bed(k, sx * 40, -66, 24, 3.4, .42, c=FLOWERS[1 if sx > 0 else 0])

        grove(k, scatter(rect(24, 140, -86, 6), 10, 31, 2) + scatter(rect(24, 140, 86, 6), 10, 32, 2), 8)

# ---------------------------------------------------------------------------
# 美麗華百樂園：摩天輪直徑 70 m、頂點離地 100 m、48 車廂（epochtimes.com 2004-12-30）；輪位與商場樓高為推估
# ---------------------------------------------------------------------------
WHEEL = (28.0, -22.0, 65.0)
def miramar(k):
    lo = k.lod; M = fp('miramar', 'mall'); plinth(k, offset(M, 12), .3, 12, STONE, '#b8b2a6', PAVE, '#c9c2b6')
    k.prism(M, .3, 6, GLASS, '#c9c3b4', top=False); k.prism(M, 6, 26, PLAIN, '#d9b48a', PAVE, '#a59f94'); k.prism(offset(M, .7), 25.4, 27.2, PLAIN, '#f0e7d8', top=PAVE, topc='#a59f94', bottom=True)
    for z in ((10.6, 15.4, 20.2) if lo == 0 else ()): k.prism(offset(M, .35), z, z + .5, PLAIN, '#efe2cc', top=PLAIN, bottom=True)
    k.wall(offset(M, .15), 11.4, 14.6, GLASS, '#dfe3e2'); k.wall(offset(M, .15), 16.2, 19.4, GLASS, '#dfe3e2')
    for x, y, w, d, h in ((-45, 12, 40, 26, 7), (-12, 32, 34, 18, 5), (52, 28, 24, 26, 6), (-50, -30, 26, 20, 5)): k.box(x, y, 27, w, d, h, PANEL, '#cfcac0')
    if lo == 0:
        for i, c in enumerate(('#d8382c', '#2f6fb7', '#e2a322', '#3c8f5a', '#8a4fa0')): k.box(-70 + i * 17, -52.6, 12, 12, .5, 10, PLAIN, c)
        for i in range(8): k.box(-60 + i * 9, 0, 27, 4, 3, 2, PANEL, '#b9bcbc')
        for a, b in zip(M, M[1:] + M[:1]):                                   # 立面豎向壁柱與女兒牆燈帶
            L = math.dist(a, b); m = int(L // 9)
            for j in range(m + 1):
                t = (j + .5) / (m + 1); k.box(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 6, 1.1, 1.0, 19.6, PLAIN, '#e8cfa8', math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])))
            if L > 6: k.beam((*a, 27.5), (*b, 27.5), .3, .3, LIGHT, '#ffd9a0')
        for i in range(10): k.box(-62 + i * 13.5, 44, 27, 5, 4, 2.6, PANEL, '#c3c6c6'); k.cyl(-62 + i * 13.5, 44, 29.6, 1.4, .5, METAL, '#8f9496', 10)
        roof_plant(k, M, 27, 31, 14, 7, keep=[rect(w, d, x, y) for x, y, w, d in ((-45, 12, 40, 26), (-12, 32, 34, 18), (52, 28, 24, 26), (-50, -30, 26, 20), (28, -22, 42, 30), (-28, 0, 80, 8), (0, 44, 150, 8))]); roof_plant(k, rect(36, 22, -45, 12), 34, 32, 9, 2, kinds=(0, 2, 2, 4))
        E_ = offset(M, 9); lamps(k, along(E_, 20, True), .3, 5.0); benches(k, along(offset(M, 6.5), 26, True), .3); [bed(k, x, y, 6, 1.8, .3, a, c=FLOWERS[i % 5] if i % 2 else None) for i, (x, y, a) in enumerate(along(offset(M, 5), 24, True, start=.2))]; bollards(k, along(offset(M, 11), 5, True), .3); grove(k, [q[:2] for q in along(offset(M, 10), 13, True, start=.8)], 7)
    X, Y, Z = WHEEL                                                          # A 形支架（輪面沿 X，軸向 Y）
    for sy in (-1, 1):
        for sx in (-1, 1): k.beam((X + sx * 17, Y + sy * 11, 27), (X, Y + sy * 3.6, Z), 1.7, 1.7, METAL, '#f0f0ee')
        k.beam((X - 8.5, Y + sy * 7.3, 46), (X + 8.5, Y + sy * 7.3, 46), 1.0, 1.0, METAL, '#f0f0ee')
    k.box(X, Y, 27, 26, 16, 5, GLASS, '#dfe3e2', top=PANEL, topc='#e6e2da')
    if lo: miramar_wheel(k, True)
def miramar_wheel(k, static=False):
    """摩天輪轉盤：原點在輪軸（遊戲端繞本地 Z（glTF）轉動）"""
    lo = k.lod; X, Y, Z = WHEEL if static else (0, 0, 0); R = 33.0; n = 48 if lo == 0 else 16
    P = lambda r, i, y, m=n: (X + r * math.cos(i * 2 * math.pi / m), Y + y, Z + r * math.sin(i * 2 * math.pi / m))
    for y in (-1.7, 1.7):
        for r, w in ((R, .55), (R - 3.2, .4)) if lo == 0 else ((R - .6, 1.1),):
            for i in range(n): k.beam(P(r, i, y), P(r, i + 1, y), w, w, METAL, '#f4f4f2')
        m = 24 if lo == 0 else 8
        for i in range(m): k.beam(P(2.2, i, y * 1.5, m), P(R - 3.2, i, y, m), .28, .28, LIGHT if i % 2 else METAL, '#cfe0ff' if i % 2 else '#f4f4f2')
        if lo == 0:
            for i in range(n): k.beam(P(R, i, y), P(R - 3.2, i + 1, y), .22, .22, METAL, '#f4f4f2')
    ring = lambda y, r: [(X + r * math.cos(t), Y + y, Z + r * math.sin(t)) for t in (-i * 2 * math.pi / 16 for i in range(16))]
    k.loft([ring(-3.8, 2.4), ring(3.8, 2.4)], METAL, '#d8d8d6', cap0=True, cap1=True)
    if lo == 0:
        pal = ['#e04a3a', '#f0b429', '#3f7fc4', '#5aa469', '#f2f2ee', '#d86fa0']
        for i in range(n):
            x, y, z = P(R + 1.3, i, 0); k.beam(P(R, i, -1.7), P(R, i, 1.7), .3, .3, METAL, '#f4f4f2'); k.sphere(x, y, z, 1.05, GLOSS, pal[i % 6], 8, 6, rz=1.2); k.box(x, y, z - .25, 2.16, 2.16, .75, GLASS, '#c9d6dc')

# ---------------------------------------------------------------------------
# 臺北小巨蛋：銀灰金屬殼體；高度約 38 m（推估，需驗證）
# ---------------------------------------------------------------------------
def arena(k):
    lo = k.lod; P = fp('arena', 'main'); plinth(k, offset(P, 14), .3, 10, STONE, '#b8b2a6', PAVE, '#c2bcb1')
    k.prism(P, .3, 8.5, GLASS, '#aeb4b6', PAVE, '#aaa59b'); k.prism(offset(P, 1.0), 8.0, 9.0, PLAIN, '#dddbd4', bottom=True, top=PAVE, topc='#aaa59b')
    cx, cy, a, b = 6, -66, 71, 70; n = 64 if lo == 0 else 24
    E = lambda s, z, tw=0: [(cx + a * s * math.cos(t), cy + b * s * math.sin(t), z + tw * math.cos(t - .7)) for t in (i * 2 * math.pi / n for i in range(n))]
    k.loft([E(.93, 9), E(.985, 13, .4), E(1.015, 19, 1.2), E(1.0, 25, 2), E(.96, 28.5, 2.6)], PANEL, '#c3c8cb', uvm=(4, 4)); k.loft([E(.96, 28.5, 2.6), E(.90, 31, 2.4), E(.7, 34.6, 1.8), E(.42, 37, 1), E(.002, 38.2)], PANEL, '#d9dcdd', uvm=(4, 4))
    for z, s in ((12.2, .99), (16.2, 1.02), (20.4, 1.028), (24.4, 1.018)): k.loft([E(s, z, z / 14), E(s + .008, z + .5, z / 14), E(s, z + 1.0, z / 14)], METAL, '#eef0f0', smooth=False)
    if lo == 0:
        for i in range(0, n, 4):
            t = i * 2 * math.pi / n; pts = [(cx + a * s * math.cos(t), cy + b * s * math.sin(t), z + .3 + w * math.cos(t - .7)) for s, z, w in ((.96, 28.5, 2.6), (.90, 31, 2.4), (.7, 34.6, 1.8), (.42, 37, 1))]
            for p, q in zip(pts, pts[1:]): k.beam(p, q, .5, .5, METAL, '#eef0f0')
        k.box(cx, cy, 37.6, 14, 14, 1.6, PANEL, '#b9bec0')
        lamps(k, along(offset(P, 11), 18, True), .3, 5.0, 2); benches(k, along(offset(P, 8), 22, True), .3); bollards(k, along(offset(P, 13), 5, True), .3); grove(k, [q[:2] for q in along(offset(P, 11.5), 11, True, start=.9)], 7.5)
        for i, (x, y, g) in enumerate(along(offset(P, 5), 30, True)): bed(k, x, y, 9, 2.2, .3, g, c=FLOWERS[i % 5] if i % 2 else None)
        for i in range(0, n, 8): t = i * 2 * math.pi / n; k.box(cx + a * .55 * math.cos(t), cy + b * .55 * math.sin(t), 36.2, 2.4, 1.6, 1.0, METAL, '#c9cdce', math.degrees(t))
        for sx in (-1, 1): k.box(cx + sx * 24, cy - b - 4.5, 4.6, 16, 6, .5, METAL, '#e6e8e8', bottom=True); k.cyl(cx + sx * 18, cy - b - 6.8, .3, .2, 4.3, METAL, '#c9cdcd', 8); k.cyl(cx + sx * 30, cy - b - 6.8, .3, .2, 4.3, METAL, '#c9cdcd', 8)

# ---------------------------------------------------------------------------
# 南山廣場：高 273 m（OSM height）；雙手合掌般的收分塔身；微風南山裙樓
# ---------------------------------------------------------------------------
def nanshan(k):
    lo = k.lod; T = fp('nanshan', 'tower'); B = fp('nanshan', 'breeze'); G = '#b8c8cc'
    plinth(k, rect(262, 84, 95, 10), .3, 12, STONE, '#b0aba1', PAVE, '#c5c0b6')
    k.prism(B, .3, 34, GLASS, '#c9d2d2', PAVE, '#a09c94'); k.prism(offset(B, .6), 33.4, 35, PLAIN, '#e2dfd8', bottom=True, top=PAVE, topc='#a09c94')
    if lo == 0:
        for z in range(6, 33, 5): k.prism(offset(B, .4), z, z + .5, METAL, '#d5d3cc', top=METAL, bottom=True)
        for x, y in ((0, 15), (25, 5), (55, 12)): k.box(x, y, 35, 14, 10, 4, PANEL, '#b5b8b8')
        parapet(k, B, 35, 1.1); roof_plant(k, B, 35, 41, 11, 4, keep=[rect(14, 10, x, y) for x, y in ((0, 15), (25, 5), (55, 12))])
        E_ = rect(256, 78, 95, 10); lamps(k, along(E_, 21, True), .3, 5.5, 2); benches(k, along(rect(248, 70, 95, 10), 27, True), .3); bollards(k, along(rect(260, 82, 95, 10), 5, True), .3); grove(k, [q[:2] for q in along(E_, 12, True, start=.95)], 8)
        for i, (x, y, a) in enumerate(along(rect(244, 66, 95, 10), 34, True, start=.25)): bed(k, x, y, 10, 2.4, .3, a, c=FLOWERS[i % 5] if i % 2 else None)
    E = [p for p in T if p[0] > 143]; k.prism(ccw(E), .3, 26, GLASS, '#d3dad8', PANEL, '#cfd3d1'); k.prism(offset(ccw(E), .7), 25.4, 26.6, METAL, '#e6e6e2', bottom=True)
    k.prism([(84.8, 37.5), (84.8, -13), (145, -14), (145, 37)], .3, 14, GLASS, '#cfd8d8', PAVE, '#a8a49b')
    # 塔身：兩片折板量體，向上收分並在頂部分開
    cx, cy = 114.6, 11.8; N = 14 if lo == 0 else 4; HT = 273
    def ring(s, side, z):
        w0, w1 = 30.5, 14.5; d0, d1 = 28.5, 14.0; w = w0 + (w1 - w0) * s ** 1.15; d = d0 + (d1 - d0) * s ** 1.25; g = .3 + 2.6 * max(0, (s - .55) / .45) ** 1.4; ch = 5.5 * (1 - .35 * s)
        P = [(g, -d), (w - ch, -d), (w, -d + ch * 1.4), (w, d - ch * 1.4), (w - ch, d), (g, d)]
        return [(cx + side * x, cy + y, z) for x, y in (P if side > 0 else P[::-1])]
    for side, top in ((-1, HT), (1, HT - 9)):
        rs = [ring(j / N * (top / HT), side, 14 + (top - 14) * j / N) for j in range(N + 1)]
        for q in range(6):
            a, b = q, (q + 1) % 6
            for r0, r1 in zip(rs, rs[1:]):
                Lw = math.dist(r0[a][:2], r0[b][:2]); L1 = math.dist(r1[a][:2], r1[b][:2]); z0, z1 = r0[0][2], r1[0][2]
                k.quad(r0[a], r0[b], r1[b], r1[a], GLASS, G, [(-Lw / 24, z0 / 8), (Lw / 24, z0 / 8), (L1 / 24, z1 / 8), (-L1 / 24, z1 / 8)])
            if lo == 0 and q != 5: 
                for r0, r1 in zip(rs, rs[1:]): k.beam(r0[a], r1[a], .7, .7, METAL, '#e4e8e8')
        t = rs[-1]; k.mesh(t, [tuple(range(6))], PANEL, '#c9cfd0')
        if lo == 0:
            for f in range(1, 5):                                            # 垂直鰭片
                for r0, r1 in zip(rs, rs[1:]):
                    for a, b in ((0, 1), (4, 5)): p = [r0[a][i] + (r0[b][i] - r0[a][i]) * f / 5 for i in range(3)]; q_ = [r1[a][i] + (r1[b][i] - r1[a][i]) * f / 5 for i in range(3)]; k.beam(p, q_, .35, .5, METAL, '#dfe6e8')
        x = sum(p[0] for p in t) / 6; k.box(x, cy, top, .8, .8, 1.6, BEACON, WHITE)

# ---------------------------------------------------------------------------
# 新光摩天大樓（244.15 m，OSM）、亞洲廣場大樓（97.7 m，OSM）、臺北車站（高 30 m、屋頂 18 m，OSM）
# ---------------------------------------------------------------------------
def shinkong(k):
    lo = k.lod; PK, PK2 = '#c9a08e', '#b98d7c'
    k.prism(rect(112, 104, 34, -5), -12, .3, STONE, '#b0aba1', PAVE, '#c0bab0'); M = fp('shinkong', 'main'); A = fp('shinkong', 'asia'); T = fp('shinkong', 'tower'); D = fp('shinkong', 'mid')
    k.prism(M, .3, 48, WINDOW, PK, PAVE, '#a59b92', ); k.prism(offset(M, .6), 47.4, 49, PLAIN, '#e2cbbf', bottom=True, top=PAVE, topc='#a59b92'); k.wall(offset(M, .2), 1.5, 12, GLASS, '#d8c8be')
    k.prism(D, 48, 78.56, WINDOW, PK, PAVE, '#a59b92'); k.prism(offset(T, .0), 78.56, 211, WINDOW, PK, PAVE, '#a59b92')
    for z in ((78, 104, 130, 156, 182, 210.4) if lo == 0 else (210.4,)): k.prism(offset(T, .5), z, z + 1.0, PLAIN, '#e6d2c8', bottom=True)
    if lo == 0:
        c = (11.4, -7.2)
        for sx in (-1, 1):
            for y in (-14, -7, 0): k.box(c[0] + sx * 17.1, y - .2 + 0, 78.5, .7, 1.6, 132, PLAIN, PK2)
            for x in (6, 11.4, 17): k.box(x, c[1] + sx * 20.5, 78.5, 1.6, .7, 132, PLAIN, PK2)
    cx, cy = 11.4, -7.0; r = 14.0; q = [(-r, -r), (r, -r), (r, r), (-r, r)]                # 頂部金字塔
    k.prism(rect(30, 30, cx, cy), 211, 217, GLASS, '#d9cfc8', PLAIN, '#d9c3b8'); R = [(cx + x, cy + y, 217) for x, y in q]; k.loft([R, [(cx + x * .04, cy + y * .04, 241) for x, y in q]], PANEL, '#c79f8f', smooth=False, uvm=(4, 4)); k.cyl(cx, cy, 240.6, .35, 3.5, METAL, WHITE, 6, r1=.1); k.box(cx, cy, 243.6, .7, .7, .55, BEACON, WHITE)
    k.prism(A, .3, 97.7, WINDOW, '#cdb9ab', PAVE, '#a59b92'); k.prism(offset(A, .6), 96.8, 99, PLAIN, '#e6dace', bottom=True, top=PAVE, topc='#a59b92'); k.box(63, -4, 99, 18, 30, 6, PANEL, '#c0b7ae')
    if lo == 0:
        parapet(k, M, 49, 1.0); roof_plant(k, M, 49, 51, 11, 4, keep=[T, D]); parapet(k, A, 99, 1.0); roof_plant(k, A, 99, 52, 10, 3, keep=[rect(18, 30, 63, -4)]); roof_plant(k, D, 78.56, 53, 9, 3, keep=[T])
        E_ = rect(108, 100, 34, -5); lamps(k, along(E_, 20, True), .3, 5.5, 2); bollards(k, along(rect(111, 103, 34, -5), 5, True), .3); grove(k, [q[:2] for q in along(E_, 12, True, start=.9)], 7)
    S = fp('shinkong', 'station')                                                          # 臺北車站：紅褐磚牆＋橘紅大屋頂
    with k.at(193.5, 189.5, 0, -11.4):
        W, Dp = 158, 126; k.box(0, 0, -12, W + 40, Dp + 40, 12.3, STONE, '#b0aba1', top=PAVE, topc='#c3b8a8')
        k.box(0, 0, .3, W - 24, Dp - 24, 5.4, GLASS, '#a59f94', top=False); k.box(0, 0, 5.4, W - 12, Dp - 12, 13.5, WINDOW, '#b5705a', PAVE, PAVE, '#8f8a80', bottom=True) if False else k.box(0, 0, 5.4, W - 12, Dp - 12, 13.5, WINDOW, '#b5705a', bottom=True)
        for i in range(15): x = -W / 2 + 8 + (W - 16) * i / 14; [k.box(x, sy * (Dp / 2 - 8), .3, 2, 2, 5.4, STONE, '#a2634f') for sy in (-1, 1)]
        for i in range(1, 11): y = -Dp / 2 + 8 + (Dp - 16) * i / 11; [k.box(sx * (W / 2 - 8), y, .3, 2, 2, 5.4, STONE, '#a2634f') for sx in (-1, 1)]
        cn_roof(k, W + 2, Dp + 2, 18.9, 7.0, 'skirt', '#b4532f', '#c4683f', lift=0.4, sag=.1, flat=(W - 44, Dp - 44), eave=1.6, soffit='#c9b8a6')
        k.box(0, 0, 25.6, W - 46, Dp - 46, 3.2, WINDOW, '#c98a70', top=PANEL, topc='#a9552f'); cn_roof(k, W - 38, Dp - 38, 28.6, 6.0, 'skirt', '#b4532f', '#c4683f', lift=.3, sag=.1, flat=(W - 78, Dp - 78), eave=1.0, soffit='#c9b8a6'); k.box(0, 0, 34, W - 78, Dp - 78, 1.2, GLASS, '#dfe3e2')
        if lo == 0:                                                                        # 屋頂採光罩、設備與站前廣場
            for i in range(9): k.box(-36 + i * 9, 0, 35.2, .35, Dp - 79, .35, METAL, '#c9ccca')
            for i in range(6): k.box(0, -20 + i * 8, 35.2, W - 79, .3, .3, METAL, '#c9ccca')
            lamps(k, along(rect(W + 28, Dp + 28), 17, True), .3, 5.5, 2, '#5a4a40'); benches(k, along(rect(W + 16, Dp + 16), 21, True), .3); bollards(k, along(rect(W + 37, Dp + 37), 5, True), .3); grove(k, [q[:2] for q in along(rect(W + 30, Dp + 30), 13, True, start=.9)], 7.5)
            for i in range(10):
                for sy in (-1, 1): bed(k, -72 + i * 16, sy * (Dp / 2 + 11), 9, 2.6, .3, c=FLOWERS[i % 5] if i % 2 else None)
            stripes(k, W + 38, 17, 0, -Dp / 2 - 11, .315, 14, .7, c='#9d9282', both=False); stripes(k, W + 38, 17, 0, Dp / 2 + 11, .315, 14, .7, c='#9d9282', both=False)

# ---------------------------------------------------------------------------
# 國立故宮博物院：正館四層（OSM）；翠綠琉璃瓦、米黃牆；正面朝東南偏南；高度為推估
# ---------------------------------------------------------------------------
def npm(k):
    lo = k.lod; GR, GG = '#2f8f78', '#d2a13a'; CR = '#e6d6b4'
    with k.at(6, -24, 0, 26):
        k.prism(rect(168, 118, 0, 2), -30, .3, STONE, '#b4ab99', PAVE, '#d3cab8'); k.prism(rect(70, 96, 0, -104), -30, .29, STONE, '#b4ab99', PAVE, '#d3cab8'); k.poly(rect(14, 90, -24, -104), .36, GRASS, WHITE); k.poly(rect(14, 90, 24, -104), .36, GRASS, WHITE)
        k.box(0, 0, .3, 134, 78, 9, STONE, CR, top=PAVE, topc='#cfc6b4'); balustrade(k, rect(133, 77), 9.3, 1.2, WHITE, bay=4)
        for sx in (-1, 1):
            for sy in (-1, 1):                                                              # 四隅角樓
                with k.at(sx * 54, sy * 26, 9.3):
                    k.box(0, 0, 0, 22, 22, 9, WINDOW, CR, top=False); k.wall(rect(22.6, 22.6), 7.2, 9.2, FRIEZE, '#bfe0d2', fitv=True); 
                    with k.at(0, 0, 9.2): cn_roof(k, 30, 30, 0, 9.5, 'pyr', GR, GG, lift=1.7, eave=.6, soffit='#d9ccb0')
        k.box(0, 0, 9.3, 88, 58, 9, WINDOW, CR, top=False); k.wall(rect(88.6, 58.6), 16.2, 18.6, FRIEZE, '#bfe0d2', fitv=True)
        with k.at(0, 0, 18.6): cn_roof(k, 98, 68, 0, 5.2, 'skirt', GR, GG, lift=1.6, flat=(62, 40), eave=.7, soffit='#d9ccb0')
        k.box(0, 0, 23.6, 58, 36, 7.4, WINDOW, CR, top=False); k.wall(rect(58.6, 36.6), 28.8, 31.2, FRIEZE, '#bfe0d2', fitv=True)
        with k.at(0, 0, 31.2): cn_roof(k, 70, 47, 0, 11.5, 'xs', GR, GG, lift=2.2, s1=.46, eave=.8, soffit='#d9ccb0', gable='#d9ccb0')
        steps(k, 0, -39, 9.3, -55, .3, 30); k.box(0, -39.3, .3, 12, 1.0, 6.4, PLAIN, '#3b2a1c')
        if lo == 0:                                                                          # 中軸廣場：路燈、綠籬、松樹、石獅
            for sx in (-1, 1):
                lamps(k, [(sx * 15.6, y, 90 if sx > 0 else -90) for y in range(-146, -66, 13)], .3, 4.4, 1, '#d9d4c6'); hedge(k, [(sx * 17.4, -60), (sx * 17.4, -148)], .8, .7, .36); hedge(k, [(sx * 30.6, -60), (sx * 30.6, -148)], .8, .7, .36); grove(k, [(sx * 24, y) for y in range(-144, -62, 9)], 6.5, 1, .36)
                k.box(sx * 19, -58, .3, 2.4, 3.2, 1.6, STONE, MARBLE); k.sphere(sx * 19, -57.7, 3.0, 1.0, PLAIN, '#cfc9bb', 10, 7, rz=1.2); k.sphere(sx * 19, -58.7, 4.3, .75, PLAIN, '#cfc9bb', 10, 7)
                bed(k, sx * 46, -46, 34, 4, .3, c=FLOWERS[1 if sx > 0 else 0]); globes(k, [(sx * x, -51) for x in range(22, 80, 11)], .3); grove(k, [(sx * x, -53.5) for x in range(28, 82, 9)], 6, 1); hedge(k, [(sx * 81.5, -50), (sx * 81.5, 56)], 1.2, 1.0); benches(k, [(sx * 13.2, y, 90 if sx < 0 else -90) for y in range(-140, -70, 13)], .3)
            stripes(k, 26, 88, 0, -108, .305, 13, .7, c='#a89d89'); stripes(k, 164, 16, 0, -48.5, .315, 16.4, .7, c='#a89d89')
        with k.at(0, -148, .3):                                                            # 天下為公牌坊：五間六柱
            for x in (-22, -14.5, -5.5, 5.5, 14.5, 22): k.box(x, 0, 0, 1.6, 2.4, 10 + (0 if abs(x) > 20 else 2.2 if abs(x) > 10 else 4.4), STONE, WHITE)
            for m, w, h in ((-18.2, 9, 8), (-10, 10.6, 10), (0, 12.6, 12), (10, 10.6, 10), (18.2, 9, 8)):
                k.box(m, 0, h - 1.2, w, 1.4, 2.6, STONE, WHITE, bottom=True)
                with k.at(m, 0, h + 1.6): cn_roof(k, w + 1.6, 4.6, 0, 2.3, 'hip', '#2a63ad', '#3a77c2', lift=.6, eave=.3, soffit='#e8e4d8')
    for nm, h in (('second', 16), ('research', 16)):
        P = fp('npm', nm); k.prism(P, -30, .3, STONE, '#b4ab99'); k.prism(P, .3, h, WINDOW, CR, PAVE, '#b9b09e'); k.prism(offset(P, 2.2), h, h + 1.0, PLAIN, GG, TILE, GR, bottom=True); k.prism(offset(P, -4), h + 1, h + 3.5, PANEL, '#cfc6b2', TILE, GR)

# ---------------------------------------------------------------------------
# 臺北表演藝術中心：波浪玻璃立方體嵌入球劇場與兩座劇場盒；高度約 63 m（11 層，推估，需驗證）
# ---------------------------------------------------------------------------
def tpac(k):
    lo = k.lod; plinth(k, offset(fp('tpac', 'main'), 12), .3, 10, STONE, '#b0aba1', PAVE, '#bdb8ae'); C = fp('tpac', 'cube'); ang = 9.0
    k.prism(offset(C, -12), .3, 12, GLASS, '#7f898c')
    from shapely.geometry import Polygon
    hull = ccw(list(Polygon(C).convex_hull.exterior.coords)[:-1])
    sq = ccw([(-68.9, 16.7), (-14.0, 25.5), (-23.4, 83.8), (-78.4, 75.0)]); amp = 1.1                       # 波浪玻璃立面
    for a, b in zip(sq, sq[1:] + sq[:1]):
        LL = math.dist(a, b); n = round(LL / 2.2) * (4 if lo == 0 else 0) or 1; t = ((b[0] - a[0]) / LL, (b[1] - a[1]) / LL); nn = (t[1], -t[0])
        P = [(a[0] + t[0] * LL * i / n + nn[0] * amp * math.sin(i * math.pi / 2), a[1] + t[1] * LL * i / n + nn[1] * amp * math.sin(i * math.pi / 2)) for i in range(n + 1)]
        base = len(P); pts = [(x, y, 12) for x, y in P] + [(x, y, 57) for x, y in P]; k.mesh(pts, [(i, i + 1, base + i + 1, base + i) for i in range(n)], GLASS, '#dbe6e6', [(j * LL / n / 12, 0) for j in range(base)] + [(j * LL / n / 12, 45 / 8) for j in range(base)], True)
    k.poly(sq, 57, PANEL, '#c9cfcf'); k.poly(sq, 12, PLAIN, '#d2d6d6', up=False); k.prism(offset(sq, -9), 57, 63, PANEL, '#b9c0c0')
    AL = '#a9adae'
    k.sphere(-11, 57, 31, 21.5, PANEL, AL, 40, 20)                                                       # 球劇場（朝東北側突出）
    for nm, z0, h in (('grand', 14, 27), ('blue', 14, 25)):
        P = fp('tpac', nm); k.prism(P, z0, z0 + h, PANEL, AL, PANEL, '#b7bbbb', bottom=True); k.prism(offset(P, .3), z0 + h * .45, z0 + h * .45 + .8, PLAIN, '#7f8485', bottom=True)
    if lo == 0:
        for x, y in ((-55, 0), (-35, 2), (-52, 100), (-72, 97), (-5, 48), (-8, 66)): k.cyl(x, y, .3, 1.1, 14, PLAIN, '#d6d6d2', 12)
        roof_plant(k, offset(sq, -10), 63, 71, 8, 1, kinds=(0, 2, 1, 4)); roof_plant(k, offset(sq, -1), 57, 72, 7, 1, keep=[offset(sq, -9)], kinds=(4, 4, 0)); parapet(k, offset(sq, -.4), 57, 1.0, .25, '#c9cfcf')
        E_ = offset(fp('tpac', 'main'), 9); lamps(k, along(E_, 17, True), .3, 5.0, 2); benches(k, along(offset(fp('tpac', 'main'), 6), 19, True), .3); bollards(k, along(offset(fp('tpac', 'main'), 11.3), 4.5, True), .3); grove(k, [q[:2] for q in along(offset(fp('tpac', 'main'), 9.5), 10, True, start=.9)], 7.5)
        for i, (x, y, a) in enumerate(along(offset(fp('tpac', 'main'), 4), 24, True, start=.3)): bed(k, x, y, 7, 2.0, .3, a, c=FLOWERS[i % 5] if i % 2 else None)

# ---------------------------------------------------------------------------
# 淡江大橋：主橋 920 m、主跨 450 m、橋塔 211.4 m（news.tvbs.com.tw/life/2989728）；單塔不對稱斜張橋
# ---------------------------------------------------------------------------
def danjiang(k):
    lo = k.lod; Wt = '#f2f3f1'
    with k.at(0, 0, 0, -23.5):                                                             # +Y 朝淡水端
        S0, S1 = -620, 520; DZ = 26.0; half = 22.0                                        # 橋面標高、半寬為推估
        def zd(y): return DZ - 14.0 * max(0, (abs(y - 40) - 330) / 300) ** 1.6
        n = 60 if lo == 0 else 16; Y = [S0 + (S1 - S0) * i / n for i in range(n + 1)]
        sec = [(-half, 0), (-half, -1.1), (-half * .55, -4.2), (half * .55, -4.2), (half, -1.1), (half, 0)]
        k.loft([[(x, y, zd(y) + z) for x, z in sec] for y in Y][::-1], PLAIN, Wt, closed=True, smooth=False, cap0=True, cap1=True)
        for a, b in zip(Y, Y[1:]):
            for x0, x1, c in ((-half + .4, -half + 4.6, '#b9b4aa'), (-half + 5.2, -4.4, '#4c4f52'), (-4.2, 4.2, '#77736c'), (4.4, half - 5.2, '#4c4f52'), (half - 4.6, half - .4, '#b9b4aa')):
                k.quad((x0, a, zd(a) + .12), (x1, a, zd(a) + .12), (x1, b, zd(b) + .12), (x0, b, zd(b) + .12), PLAIN, c)
            if lo == 0:
                for x in (-half + .2, -half + 5, half - 5, half - .2): k.beam((x, a, zd(a) + .7), (x, b, zd(b) + .7), .2, .9, METAL, '#dfe2e2')
        TY = -110.0; HT = 211.4                                                            # 橋塔位置（主跨 450 m 朝淡水側）
        def leg(z):                                                                         # 兩腿於上部合一的曲線塔
            s = z / HT; x = 25.5 * (1 - min(1, s / .50)) ** .62 if s < .50 else 0; w = 7.2 - 2.6 * s if s < .5 else 6.4 - 4.2 * (s - .5) * 2; d = 11.5 - 5.5 * s; return x, max(1.6, w), max(2.4, d), TY - 9 * (1 - s) ** 2
        zs = [HT * i / (32 if lo == 0 else 10) for i in range((32 if lo == 0 else 10) + 1)]
        for sx in (-1, 1):
            rs = []
            for z in zs:
                x, w, d, y = leg(z); c = .28; P = [(-w / 2 + w * c, -d / 2), (w / 2 - w * c, -d / 2), (w / 2, -d / 2 + d * c), (w / 2, d / 2 - d * c), (w / 2 - w * c, d / 2), (-w / 2 + w * c, d / 2), (-w / 2, d / 2 - d * c), (-w / 2, -d / 2 + d * c)]
                rs.append([(sx * x + p, y + q, z - (6 if z == 0 else 0)) for p, q in P])
            k.loft(rs, PLAIN, Wt, cap1=True)
        k.box(0, TY - 5, -16, 76, 34, 18, PLAIN, '#c9c6be'); k.box(0, TY - 7, DZ - 8, 48, 7, 3.4, PLAIN, Wt, bottom=True); k.box(0, TY, HT, 1, 1, 2, BEACON, WHITE)
        m = 22 if lo == 0 else 7
        for i in range(m):                                                                  # 斜拉索：雙索面收向塔柱上部
            f = (i + 1) / m; za = HT * (.52 + .42 * f)
            for y in (TY + 28 + f * 415, TY - 24 - f * 205):
                for sx in (-1, 1): k.beam((sx * 1.2, leg(za)[3], za), (sx * (half - 5), y, zd(y)), .42 if lo == 0 else .8, .42 if lo == 0 else .8, PLAIN, Wt)
        for y in (-590, -540, -490, -440, -390, -340, -270, -210, 345, 420, 480):              # 引橋與邊墩
            z = zd(y) - 4.2
            for sx in (-1, 1): k.box(sx * 8, y, -20, 3.4, 4.6, z + 20, PLAIN, '#d3d0c8')
        if lo == 0:
            for i in range(26): y = S0 + 20 + i * 44; [k.box(sx * (half - 4.9), y, zd(y), .25, .25, 9, METAL, '#cfd2d2') for sx in (-1, 1)]; [k.box(sx * (half - 5.9), y, zd(y) + 9, 2.0, .3, .2, LIGHT, '#ffe2b0') for sx in (-1, 1)]
            for i in range(int((S1 - S0) / 10)):                                             # 車道線：每 10 公尺一段 4 公尺白虛線
                y = S0 + 3 + i * 10
                for x in (-10.8, 10.8): k.quad((x - .08, y, zd(y) + .15), (x + .08, y, zd(y) + .15), (x + .08, y + 4, zd(y + 4) + .15), (x - .08, y + 4, zd(y + 4) + .15), PLAIN, WHITE)
            for a, b in zip(Y, Y[1:]):                                                       # 路面邊線與輕軌鋼軌
                for x in (-16.4, -4.8, 4.8, 16.4): k.quad((x - .08, a, zd(a) + .15), (x + .08, a, zd(a) + .15), (x + .08, b, zd(b) + .15), (x - .08, b, zd(b) + .15), PLAIN, WHITE)
                for x in (-2.75, -1.3, 1.3, 2.75): k.beam((x, a, zd(a) + .17), (x, b, zd(b) + .17), .09, .12, METAL, '#8f8a84')

# ---------------------------------------------------------------------------
# 蘭陽博物館：單面山造形，屋面傾角約 20°、另側陡面約 70°（概略值，需驗證）
# ---------------------------------------------------------------------------
def lanyang(k):
    lo = k.lod; P = fp('lanyang', 'main'); plinth(k, [(-100, -100), (-60, -112), (55, -108), (92, -85), (95, 25), (60, 50), (-70, 48), (-98, 20)], .3, 8, STONE, '#a8a294', PAVE, '#d3cbb8'); k.poly(rect(70, 80, 28, -20), .45, PAVE, '#b9b2a4')
    pond = [(-40 + 70 * math.cos(t) * (1 + .2 * math.sin(2 * t)), 30 + 16 * math.sin(t)) for t in (i * 2 * math.pi / 22 for i in range(22))]; k.poly(pond, .5, WATER, '#3c6470')
    with k.at(-4, -30, .3, 40):                                                            # 稜線沿區域 X 軸
        cols = ['#6f6a62', '#8a8378', '#565049', '#9b9488', '#77716a', '#4d4944']; x0, x1 = -66, 58; bands = 18 if lo == 0 else 5; ta, tb = math.tan(math.radians(20)), math.tan(math.radians(70))
        def wedge(xa, xb, yb, top, c, m):                                                   # 由低側 yb 起、傾 20° 升到 top，另側 70° 下降
            yr = yb + top / ta; ye = yr + top / tb; A = [(xa, yb, 0), (xa, yr, top), (xa, ye, 0)]; B = [(xb, *q[1:]) for q in A]
            k.mesh(A + B, [(0, 3, 4, 1), (1, 4, 5, 2), (0, 1, 2), (5, 4, 3)], m, c)
        dx = (x1 - x0) / bands
        for i in range(bands):
            a = x0 + dx * i; g = (i % 5 == 2 or i % 7 == 5); top = 27.5 - 5.5 * abs((i + .5) / bands - .62) * 2 + (1.4 if i % 3 == 0 else 0)
            wedge(a, a + dx, -41 + (i % 3) * 1.2, top, '#a9c2c6' if g else cols[i % 6], GLASS if g else (PANEL if i % 2 else STONE))
        wedge(-90, -58, -20, 13, '#6f6a62', STONE); wedge(50, 74, -14, 11, '#8a8378', PANEL)
    grove(k, scatter([(-95, -98), (85, -98), (85, -80), (-95, -80)], 11, 61, 2), 6)
    if lo == 0:
        pool_edge(k, pond, .35, .7, .3, '#a8a294'); rocks(k, [(q[0] * 1.01 - .4, 30 + (q[1] - 30) * 1.07) for q in pond], 1.0, .35); lily_pads(k, pond, .52, 90, 62)
        lamps(k, along([(-88, -72), (60, -78), (84, -50), (86, 20)], 18), .3, 4.4); benches(k, along([(-80, -68), (56, -73)], 17), .3); stripes(k, 70, 80, 28, -20, .465, 10, .5, c='#938c7e'); bollards(k, along([(-92, -96), (54, -104), (88, -82)], 5), .3); hedge(k, [(-90, -76), (-10, -76)], 1.0, .7); hedge(k, [(6, -76), (58, -80)], 1.0, .7)

BUILD = [('grand_hotel', grand_hotel), ('cks_memorial', cks), ('presidential_office', president), ('taipei_dome', dome), ('miramar', miramar), ('taipei_arena', arena), ('nanshan_plaza', nanshan),
         ('taipei_station', shinkong), ('npm', npm), ('tpac', tpac), ('danjiang_bridge', danjiang), ('lanyang_museum', lanyang)]
only = os.environ.get('ONLY'); rep = {}
for name, fn in BUILD:
    if only and name not in only.split(','): continue
    root = bpy.data.objects.new('LM_' + name, None); COL.objects.link(root); row = []
    for lod in (0, 1):
        k = K(lod); fn(k); o = k.obj(f'LM_{name}_LOD{lod}', COL); o.parent = root; row.append(tris(o)); zs = [v.co.z for v in o.data.vertices]
        if k.trees: root['trees'] = k.trees                                    # [東, 北, 高, 樹高, 樹種] × 棵數，寫入 glTF extras
    if name == 'miramar':
        k = K(0); miramar_wheel(k); o = k.obj('LM_miramar_Wheel', COL); o.parent = root; o.location = WHEEL; row.append(tris(o))
    rep[name] = row + [round(max(zs), 1), len(root.get('trees', [])) // 5]
print('REPORT', json.dumps(rep))
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT_BLEND), compress=True)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_yup=True, export_apply=False, export_animations=False, export_extras=True, export_image_format='AUTO', export_vertex_color='ACTIVE', export_all_vertex_colors=False)
# 擺成兩列方便在 Blender 檢視（不影響已匯出的 GLB）
