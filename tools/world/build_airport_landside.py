#!/usr/bin/env python3
"""機場陸側道路整理：移除場外街區、補上航廈前車道、接好斷頭道路。

用法：python3 -I tools/world/build_airport_landside.py [--preview 資料夾]
輸出：tools/blender/data/airport_landside.json
之後依序執行：tools/world/build_airfield_plan.py（圍界）、tools/blender/build_airport_kit.py（模型）

輸入：tools/blender/data/airport_layout_*_osm.json（© OpenStreetMap contributors，ODbL-1.0）
手訂部分（下方 EDIT）：場站範圍、第三航廈前車道、高架出境車道的引道、航廈之間的聯絡道路。位置與寬度為推估，需驗證。

斷頭道路的處理順序：
1. 圍界規劃會接到外環道路的，保留。
2. 沿原方向 45 m 內有道路，延伸接上。
3. 28 m 內有道路，以短連接道接上。
4. 離路口不到 25 m 的短支線，移除。
5. 其餘在端點設迴車圓環。
"""
import json, math, os, sys
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import substring, unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [os.path.join(ROOT, 'tools/blender'), os.path.join(ROOT, 'tools/world')]
import airport_layout as layout
import build_airfield_plan as field

R = lambda w, *line, cls='service', bridge=False: {'class': cls, 'w': w, 'bridge': bridge, 'line': [list(map(float, p)) for p in line]}

# 座標為 [cross, along]（跑道座標，公尺）
EDIT = {
    'main': dict(
        remove=[5, 23, 47, 104],
        drop=[37],                                   # 第二航廈前的連通廊：與出境車道位置重疊
        overhead=[47, 49],                           # 人行連通廊：抬高，道路從下方通過
        add=[
            # 第二航廈：兩側車道與穿越兩翼下方的道路
            R(10, (572, -356), (584, -358), (815, -358), (828, -352)), R(6, (824, -360), (828, -352)),
            R(7.5, (828, -352), (828, -335)), R(7.5, (572, -356), (572, -341)), R(7.5, (572, -235), (572, -190), (578, -174)),
            R(7.5, (828, -235), (830, -187)), R(7.5, (830, -187), (836, -170), (836, -88), (828, -70)),
            R(7.5, (578, -174), (570, -160), (570, -105), (578, -91)), R(7.5, (575, -544), (568, -530), (568, -380), (572, -356)),
            R(6, (828, -442), (830, -381)),
            # 第二航廈與第一航廈之間
            R(7.5, (578, -91), (570, -75), (570, 62), (577, 79)), R(7.5, (828, -70), (836, -52), (836, 70), (828, 86)),
            # 第一航廈：兩側車道與東西兩邊
            R(10, (825, 314), (817, 324), (806, 327), (600, 327), (589, 324), (581, 312)),
            R(7.5, (589, 324), (575, 340), (575, 500), (589, 515)), R(7.5, (817, 324), (822, 340), (822, 500), (815, 515)),
            R(10, (589, 515), (600, 514), (804, 514), (815, 515)), R(7.5, (589, 515), (580, 526), (600, 538)), R(7.5, (815, 515), (822, 526), (809, 538)),
            # 第三航廈：前庭道路、地面層（入境）車道與回程
            R(10, (600, -800), (842, -800), cls='tertiary'), R(7.5, (600, -800), (588, -790), (584, -760), (592, -690), (628, -614)),
            R(10, (842, -800), (846, -812), (846, -1246)), R(7.5, (846, -1246), (850, -1264), (866, -1274), (882, -1264), (886, -1246), (886, -700), (863, -674)),
            R(6, (825, 640), (822, 688), (795, 703)),
            R(7.5, (842, -800), (842, -760), (822, -690), (792, -642), (776, -616)),
        ],
        # 高架出境車道的引道：[cross, along, 高度]
        ramps=[
            [7, [(590, 327, 6), (575, 322, 5.7), (562, 306, 5), (558, 285, 4.1), (558, 200, .6), (562, 178, .1), (578, 150, .1)]],
            [7, [(813, 327, 6), (830, 320, 5.7), (841, 304, 5), (844, 285, 4.1), (844, 200, .6), (840, 178, .1), (828, 150, .1)]],
            [7, [(590, 514, 6), (575, 521, 5.7), (562, 536, 5), (558, 556, 4.1), (558, 640, .6), (562, 656, .1), (574, 676, .1)]],
            [7, [(813, 514, 6), (830, 521, 5.7), (841, 536, 5), (844, 556, 4.1), (844, 620, 1.2), (838, 640, .4), (825, 640, .1)]],
            [7, [(604, -358, 6), (586, -364, 5.7), (560, -380, 5), (556, -400, 4.1), (556, -486, .6), (560, -506, .1), (568, -528, .1)]],
            [7, [(797, -358, 6), (822, -364, 5.7), (840, -380, 5), (843, -400, 4.1), (842, -424, 3), (834, -470, .6), (819, -462, .1)]],
            [7, [(604, -192, 6), (586, -186, 5.7), (560, -170, 5), (556, -150, 4.1), (556, -64, .6), (560, -46, .1), (570, -24, .1)]],
            [7, [(797, -192, 6), (822, -186, 5.7), (844, -170, 5), (848, -150, 4.1), (848, -64, .6), (845, -46, .1), (836, -24, .1)]],
        ],
        decks=[[830, 864, -1226, -842, 6.75]],        # 第三航廈出境平台：與南側高架聯外道相接
        parking=[],
    ),
    'songshan': dict(clip=[(200, -1400), (200, 1300), (700, 1300), (700, 560), (735, 330), (800, 330), (800, -140), (760, -190), (640, -330), (560, -420), (470, -560), (440, -1400)]),
    'hualien': dict(clip=[(-650, 1300), (-650, -190), (-560, -110), (-478, -250), (-440, -520), (-200, -1400), (-150, -1400), (-150, 1300)]),
    'kinmen': dict(),
    'kaohsiung': dict(clip=[(200, -1900), (440, -1530), (560, -1424), (690, -1306), (815, -1192), (826, -1100), (826, -150), (560, -96), (440, -100), (400, -30), (400, 1700), (200, 1700)]),
    'penghu': dict(),
}
JOIN_AHEAD, JOIN_NEAR, STUB, LOOP_R = 45, 28, 25, 7.5


def cut_out(d, clip):
    """只留場站範圍內的道路、建物與停車場"""
    area = Polygon(clip).buffer(0)
    roads = []
    for r in d['roads']:
        g = LineString(r['line']).intersection(area)
        roads += [dict(r, line=[list(p) for p in q.coords]) for q in field.parts(g, 'LineString') if q.length > 12]
    d['roads'] = roads
    d['drop'] += [b['src'] for b in d['buildings'] if not area.contains(Polygon(b['poly']).centroid) and Polygon(b['poly']).distance(LineString([(0, -1500), (0, 1500)])) > 380]
    d['buildings'] = [b for b in d['buildings'] if b['src'] not in d['drop']]
    d['parking'] = [p for p in d['parking'] if area.contains(Polygon(p).centroid)]


def dead_ends(d, gap=1.0):
    """道路端點 1 m 內沒有其他道路，且離停車場、建物、停機坪 9 m 以上：[(道路序號, 0 或 -1, 端點)]"""
    lines = [LineString(r['line']) for r in d['roads']]
    keep = unary_union([Polygon(p).buffer(0) for p in d['parking']] + [Polygon(b['poly']).buffer(0) for b in d['buildings']] + [Polygon(a['poly']).buffer(0) for a in d['aprons']])
    out = []
    for i, l in enumerate(lines):
        if l.is_ring:
            continue
        for at in (0, -1):
            p = Point(l.coords[at])
            if keep.distance(p) >= 9 and not any(j != i and q.distance(p) < gap for j, q in enumerate(lines)):
                out.append((i, at, p))
    return out


def fix(apt, d):
    """接好斷頭道路；回傳各種處理的次數"""
    count = dict(ahead=0, near=0, stub=0, loop=0)
    bld = unary_union([Polygon(b['poly']).buffer(1.5) for b in d['buildings'] if b['src'] not in EDIT[apt].get('overhead', [])])
    solid = unary_union([bld] + [Polygon(p).buffer(0) for p in d['parking']])
    for _ in range(400):
        starts = [Point(t.coords[0]) for _, t in field.plan(apt, d)['access']] if _ % 12 == 0 else starts
        ends = [e for e in dead_ends(d) if all(e[2].distance(s) > 1 for s in starts)]
        if not ends:
            break
        i, at, p = ends[0]
        r, line = d['roads'][i], LineString(d['roads'][i]['line'])
        others = [(j, LineString(q['line'])) for j, q in enumerate(d['roads']) if j != i and not q['bridge']]
        a, b = line.coords[at], line.coords[1 if at == 0 else -2]
        n = math.dist(a, b) or 1
        u = ((a[0] - b[0]) / n, (a[1] - b[1]) / n)
        ray, hit = LineString([a, (a[0] + u[0] * JOIN_AHEAD, a[1] + u[1] * JOIN_AHEAD)]), None
        for _, q in others:
            for h in field.parts(ray.intersection(q), 'Point'):
                if hit is None or h.distance(p) < hit.distance(p):
                    hit = h
        put = lambda q: r['line'].insert(0, [q.x, q.y]) if at == 0 else r['line'].append([q.x, q.y])
        if hit is not None and not LineString([p, hit]).intersects(bld):
            put(hit); count['ahead'] += 1
            continue
        near = min(((q.distance(p), q.interpolate(q.project(p))) for _, q in others), key=lambda t: t[0], default=(1e9, None))
        if near[0] < JOIN_NEAR and not LineString([p, near[1]]).intersects(bld):
            v = ((near[1].x - a[0]) / near[0], (near[1].y - a[1]) / near[0])
            if v[0] * u[0] + v[1] * u[1] > -0.5:
                put(near[1]); count['near'] += 1
                continue
        # 離最近路口的距離：其他道路與本路的交會點
        s = 0.0 if at == 0 else line.length
        meet = [line.project(Point(c)) for _, q in others for c in (q.coords[0], q.coords[-1]) if line.distance(Point(c)) < 1]
        meet += [m for m in (0.0, line.length) if abs(m - s) > 1 and any(q.distance(line.interpolate(m)) < 1 for _, q in others)]
        meet += [line.project(h) for _, q in others for h in field.parts(line.intersection(q), 'Point')]
        k = min(meet, key=lambda m: abs(m - s), default=None)
        if (k is None and line.length < 60) or (k is not None and abs(k - s) < STUB):
            rest = None if k is None else substring(line, k, line.length) if at == 0 else substring(line, 0, k)
            if rest is None or rest.length < 6:
                d['roads'].pop(i)
            else:
                r['line'] = [list(c) for c in rest.coords]
            count['stub'] += 1
            continue
        for turn in (0, 60, -60, 100, -100, 180):                  # 迴車圓環：避開建物與停車場
            t = math.radians(turn)
            c = Point(a[0] + (u[0] * math.cos(t) - u[1] * math.sin(t)) * LOOP_R, a[1] + (u[0] * math.sin(t) + u[1] * math.cos(t)) * LOOP_R)
            if not c.buffer(LOOP_R + 3).intersects(solid):
                break
        s0 = math.atan2(a[1] - c.y, a[0] - c.x)
        ring = [[c.x + math.cos(s0 + math.tau * k / 14) * LOOP_R, c.y + math.sin(s0 + math.tau * k / 14) * LOOP_R] for k in range(14)]
        d['roads'].append({'class': 'service', 'w': 4.5, 'bridge': False, 'line': ring + [ring[0]]}); count['loop'] += 1
    return count


def build(apt):
    e, d = EDIT[apt], layout.osm(apt)
    d['parking'] = [p['poly'] if isinstance(p, dict) else p for p in d['parking']]
    d['drop'] = list(e.get('drop', []))
    d['buildings'] = [b for b in d['buildings'] if b['src'] not in d['drop']]
    d['roads'] = [r for i, r in enumerate(d['roads']) if i not in e.get('remove', [])]
    if 'clip' in e:
        cut_out(d, e['clip'])
    d['roads'] += e.get('add', [])
    count = fix(apt, d)
    left = [q for q in dead_ends(d) if all(q[2].distance(Point(t.coords[0])) > 1 for _, t in field.plan(apt, d)['access'])]
    print(f"{apt}：道路 {len(d['roads'])} 條、停車場 {len(d['parking'])}、移除場外建物 {len(d['drop'])}、處理 {count}、剩餘斷頭 {len(left)}")
    r1 = lambda v: round(v, 1)
    return dict(drop_buildings=d['drop'], overhead=e.get('overhead', []),
                roads=[{'class': r['class'], 'w': r['w'], 'bridge': bool(r['bridge']), 'line': [[r1(p[0]), r1(p[1])] for p in r['line']]} for r in d['roads']],
                parking=[[[r1(q[0]), r1(q[1])] for q in p] for p in d['parking']],
                ramps=[{'w': w, 'line': [list(p) for p in l]} for w, l in e.get('ramps', [])], decks=e.get('decks', []))


if __name__ == '__main__':
    out = {'_source': '© OpenStreetMap contributors（ODbL-1.0）；陸側車道與連接道為推估。由 tools/world/build_airport_landside.py 產生，不要手動修改'}
    only = [a for a in sys.argv[1:] if a in layout.CODES]
    if only and os.path.exists(layout.LANDSIDE):
        out = layout.read('airport_landside.json')
    for apt in only or layout.CODES:
        out[apt] = build(apt)
    with open(layout.LANDSIDE, 'w', encoding='utf-8') as f:
        f.write('{\n' + ',\n'.join(f'{json.dumps(k)}: {json.dumps(v, ensure_ascii=False, separators=(",", ":"))}' for k, v in out.items()) + '\n}\n')
