#!/usr/bin/env python3
"""機場圍界規劃：由場站配置與跑道推出圍界、外環道路、圍籬、巡場道路與聯外道路。

用法：python3 -I tools/world/build_airfield_plan.py [--preview 資料夾]
輸出：src/sim/airfieldPlan.ts

輸入都在 repo 內：
  public/world/world_layout_v15.json                 機場位置、航向、跑道長寬
  tools/blender/data/airport_layout_*_osm.json       場站配置（OpenStreetMap，ODbL-1.0）
  public/world/roads/v06/、roads/islands_v02/        水面多邊形（圍籬避開河道、外環道路過河改為橋）

做法：
1. 圍界＝跑道地帶、滑行道、停機坪、建物、停車場與場內道路各自外擴後的閉合範圍，簡化成多邊形並把轉角修圓。
2. 外環道路在圍界外 14 m；世界道路到這裡為止，才不會在草皮邊憑空中斷。
3. 空側（跑道、滑行道、停機坪一帶）與陸側（航廈前、停車場）以圍籬分開；建物、鋪面與場內道路處留空。
4. 巡場道路在圍籬內側 9 m。
5. 場內道路的斷頭沿原方向延伸到外環道路。
尺寸（跑道地帶半寬、圍界距離、道路寬度）為推估，需驗證。相依：shapely、numpy。
"""
import json, math, os, struct, sys
import numpy as np
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import linemerge, unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LAYOUT = json.load(open(os.path.join(ROOT, 'public/world/world_layout_v15.json'), encoding='utf-8'))
DATA = os.path.join(ROOT, 'tools/blender/data')
SITES = {'main': json.load(open(os.path.join(DATA, 'airport_layout_main_osm.json'), encoding='utf-8'))['main'],
         **{k: v for k, v in json.load(open(os.path.join(DATA, 'airport_layout_regional_osm.json'), encoding='utf-8')).items() if isinstance(v, dict)}}
ROADS = [os.path.join(ROOT, 'public/world/roads', d) for d in ('v06', 'islands_v02')]

# strip＝圍界離跑道中心線的最小距離（m）；around＝圍界外、資料標為機場的土地改成什麼
AIRPORTS = {
    'main': dict(strip=150, around='farmland'),
    'songshan': dict(strip=100, around='urban'),      # 北側緊鄰國道一號，取 100 m 讓高架留在場外
    'hualien': dict(strip=150, around='farmland'),
    'kinmen': dict(strip=150, around='farmland'),
    'kaohsiung': dict(strip=150, around='urban'),
    'penghu': dict(strip=150, around='farmland'),
}
STRIP_END = 376        # 跑道頭外的地帶長度：航向台天線與機房在 300～314 m；外環道路（390 m）落在兩排進場燈（360、420 m）之間
RING_M = 14            # 外環道路中心線離圍界
FENCE_IN = 8           # 圍籬在圍界內側
PATROL_IN = 9          # 巡場道路離圍籬
CLOSE_M = 260
ACCESS_MAX = 160       # 聯外道路最長延伸
WATER_LINE = {20: 14, 21: 6, 22: 3}   # 線狀水道的寬度（與 roadTiles.ts 的 KIND_STYLE 一致）
KIND = {'motorway': 3, 'trunk': 3, 'primary': 3, 'secondary': 4, 'tertiary': 5}


def parts(g, t):
    gs = g.geoms if hasattr(g, 'geoms') else [g]
    return [p for p in gs if not p.is_empty and p.geom_type == t]


def big(g):
    return max(g.geoms, key=lambda p: p.area) if hasattr(g, 'geoms') else g


def rounded(p, tol, r):
    p = Polygon(big(p).exterior).simplify(tol)
    q = big(p.buffer(r, quad_segs=6).buffer(-2 * r, quad_segs=6))
    return Polygon(big(q.buffer(r, quad_segs=6)).exterior)


def water_near(ap, to_local, reach=3200):
    """機場附近的水面多邊形與線狀水道，轉成跑道座標（橫向、縱向）"""
    sets = [(d, json.load(open(os.path.join(d, 'manifest.json'), encoding='utf-8'))) for d in ROADS]
    m = sets[0][1]                    # 兩份資料的分塊方式相同，鍵值不重複
    s, u = m['tile_size_m'], m['unit_m']
    out, lines = [], []
    for folder, key in [(d, k) for d, q in sets for k in q['tiles']]:
        ix, iz = map(int, key.split('_'))
        x0, z0 = m['origin_x'] + ix * s, m['origin_z'] + iz * s
        if ap['x'] + reach < x0 or ap['x'] - reach > x0 + s or ap['z'] + reach < z0 or ap['z'] - reach > z0 + s:
            continue
        b = open(os.path.join(folder, f'r_{key}.bin'), 'rb').read()
        assert b[:4] == b'RD02'
        nl, npoly, npier = struct.unpack_from('<3I', b, 4)
        o = 16
        for _ in range(nl):
            k, _, n = struct.unpack_from('<BBH', b, o)
            if k in WATER_LINE:
                c = np.frombuffer(b, '<i2', n * 2, o + 4).reshape(-1, 2) * u + (x0 + s / 2, z0 + s / 2)
                if np.min(np.hypot(c[:, 0] - ap['x'], c[:, 1] - ap['z'])) < reach:
                    lines.append(LineString([to_local(*p) for p in c]).buffer(WATER_LINE[k] / 2, cap_style='flat'))
            o += 4 + n * 4 + ((n * 2 + (2 if n % 2 else 0)) if k & 0x80 else 0)
        o += npier * 12
        for _ in range(npoly):
            kind, has_level, nv, ni = struct.unpack_from('<BBHI', b, o)
            o += 12 if has_level else 8     # 有水位的多邊形多 4 位元組（水位與保留欄位）
            v = np.frombuffer(b, '<i2', nv * 2, o).reshape(-1, 2) * u + (x0 + s / 2, z0 + s / 2)
            o += nv * 4
            idx = np.frombuffer(b, '<u2', ni, o).reshape(-1, 3)
            o += ni * 2 + (2 if ni % 2 else 0)
            # 埤塘與魚塭（33）不算：圍界與外環道路範圍內的池塘在遊戲中已去掉（airfieldRoads.ts clearPonds）
            if kind == 33 or np.min(np.hypot(v[:, 0] - ap['x'], v[:, 1] - ap['z'])) > reach:
                continue
            q = [to_local(*p) for p in v]
            out += [t.buffer(0.2) for t in (Polygon([q[i] for i in tri]) for tri in idx) if t.area > 1]
    return unary_union(out) if out else Polygon(), unary_union(lines) if lines else Polygon()


def plan(apt):
    ap = next(a for a in LAYOUT['airports'] if a['id'] == apt)
    cfg, D = AIRPORTS[apt], SITES[apt]
    h = math.radians(ap['heading_deg'])
    fx, fz, rx, rz = math.sin(h), -math.cos(h), math.cos(h), math.sin(h)
    to_local = lambda x, z: ((x - ap['x']) * rx + (z - ap['z']) * rz, (x - ap['x']) * fx + (z - ap['z']) * fz)
    water, streams = water_near(ap, to_local)
    half, e = cfg['strip'], ap['length_m'] / 2 + STRIP_END

    strip = Polygon([(-half, -e), (half, -e), (half, e), (-half, e)])
    taxi = [LineString(t['line']).buffer(11.5) for t in D['taxiways']]
    apron = [Polygon(a['poly']).buffer(0) for a in D['aprons']]
    pave = unary_union(taxi + apron)
    bld = unary_union([Polygon(a['poly']).buffer(0) for a in D['buildings']])
    park = unary_union([Polygon(a['poly'] if isinstance(a, dict) else a).buffer(0) for a in D['parking']])
    roads = [(r, LineString(r['line'])) for r in D['roads']]
    road = lambda extra, **kw: unary_union([l.buffer(r['w'] / 2 + extra, **kw) for r, l in roads])

    # 圍界與外環道路
    body = unary_union([strip, pave.buffer(60), bld.buffer(40), park.buffer(25), road(15)])
    bound = rounded(body.buffer(CLOSE_M).buffer(-CLOSE_M), 22, 45)
    ring = Polygon(bound.buffer(RING_M, quad_segs=6).exterior).simplify(1.2)

    # 空側與陸側
    inner = bound.buffer(-FENCE_IN, quad_segs=6)
    airside = unary_union([strip, pave.buffer(24)]).buffer(70).buffer(-70)
    public = unary_union([l.buffer(r['w'] / 2 + 4) for r, l in roads if not r['bridge']] + [park.buffer(6)])
    rest = inner.difference(airside).difference(bld.buffer(2)).buffer(-12).buffer(12)
    land = [p for p in parts(rest, 'Polygon') if p.area > 6000 and p.intersection(public).area > 0.1 * p.area]
    air = big(inner.difference(unary_union(land).buffer(3.5)).buffer(-6).buffer(6))
    holes = [Polygon(q) for q in air.interiors if Polygon(q).area > 8000]
    air = big(rounded(air, 6, 8).intersection(inner).difference(unary_union(holes)))

    def cut(rings, away, shortest):
        g = unary_union([LineString(q.coords) for q in rings]).difference(unary_union(away))
        g = linemerge(g) if hasattr(g, 'geoms') else g
        return [l.simplify(0.6) for l in parts(g, 'LineString') if l.length >= shortest]

    # 水面畫到圍界為止（圍界內為箱涵），圍籬與巡場道路不必中斷
    fence = cut([air.exterior, *air.interiors], [bld.buffer(7), pave.buffer(3), road(1.2, cap_style='flat')], 25)
    patrol = cut([p.exterior for p in parts(air.buffer(-PATROL_IN, quad_segs=4), 'Polygon')], [bld.buffer(6), pave.buffer(6), public], 140)

    # 場內道路的斷頭接到外環道路：寬的優先，巷道之間至少相隔 120 m
    cand, edge = [], LineString(ring.exterior.coords)
    for i, (r, l) in enumerate(roads):
        for at in (0, -1):
            c = list(l.coords)
            a, b = c[at], c[1] if at == 0 else c[-2]
            if any(j != i and q.distance(Point(a)) < 2.5 for j, (_, q) in enumerate(roads)):
                continue
            n = math.dist(a, b) or 1
            d = ((a[0] - b[0]) / n, (a[1] - b[1]) / n)
            hits = parts(LineString([a, (a[0] + d[0] * ACCESS_MAX, a[1] + d[1] * ACCESS_MAX)]).intersection(edge), 'Point')
            if not hits:
                continue
            q = min(hits, key=lambda p: p.distance(Point(a)))
            t = LineString([a, (q.x, q.y)])
            if t.length < 4 or t.crosses(bld) or t.buffer(4).intersects(pave.buffer(5)) or t.intersects(strip) or t.intersection(water).length > 1:
                continue
            cand.append((r['w'], KIND.get(r['class'], 6), t))
    cand.sort(key=lambda q: (-q[0], q[2].length))
    access = []
    for w, k, t in cand:
        if len(access) < 8 and all(t.distance(o) >= (9 if w > 7 else 120) for _, o in access):
            access.append((k, t))

    # 外環道路過河的區段（沿線距離）；兩岸各留 45 m 引道
    spans = []
    for s in parts(edge.intersection(water.buffer(1)), 'LineString'):
        d = sorted(edge.project(Point(p)) for p in (s.coords[0], s.coords[-1]))
        if d[1] - d[0] > 6:
            spans.append([max(0, d[0] - 45), min(edge.length, d[1] + 45)])
    spans.sort()
    merged = []
    for s in spans:
        if merged and s[0] <= merged[-1][1] + 20:
            merged[-1][1] = max(merged[-1][1], s[1])
        else:
            merged.append(s)
    # 水道流入圍界處的箱涵端牆（水面畫到圍界為止）
    wet = unary_union([water.buffer(1), streams])
    g = LineString(bound.exterior.coords).intersection(wet.buffer(3))
    culverts = [l.simplify(0.5) for l in parts(linemerge(g) if hasattr(g, 'geoms') else g, 'LineString') if l.length > 7]
    for i, l in enumerate(culverts):    # 方向統一：水道（圍界外）在行進方向右側
        a, b, m = l.interpolate(0.5, normalized=True), l.interpolate(0.52, normalized=True), 3 / l.length / 0.02
        if bound.contains(Point(a.x + (b.y - a.y) * m, a.y - (b.x - a.x) * m)):
            culverts[i] = LineString(l.coords[::-1])
    return dict(bound=bound, ring=ring, spans=merged, culverts=culverts, fence=fence, patrol=patrol, access=access, around=cfg['around'],
                draw=dict(pave=pave, bld=bld, park=park, road=road(0), water=water, strip=strip))


def flat(coords):
    return '[' + ', '.join(f'{round(v * 2) / 2:g}' for p in coords for v in p) + ']'


def main():
    out = ["""// 機場圍界規劃（自動產生，不要手動修改）：python3 -I tools/world/build_airfield_plan.py
// 場站配置取自 OpenStreetMap（© OpenStreetMap contributors，ODbL-1.0）；圍界、圍籬與道路位置為推估，需驗證。
// 座標為跑道座標：[橫向（航向右側為正）, 縱向（航向為正）, …]，公尺，原點為跑道中點。

export interface AirfieldPlan {
  /** 圍界外、世界資料標為機場的土地視為什麼 */
  around: 'urban' | 'farmland';
  /** 圍界（封閉多邊形，頭尾同一點） */
  bound: readonly number[];
  /** 外環道路中心線（封閉） */
  ring: readonly number[];
  /** 外環道路過河架橋的區段：沿線起訖距離 */
  bridges: ReadonlyArray<readonly [number, number]>;
  /** 水道流入圍界處的箱涵端牆折線，水道在行進方向右側 */
  culverts: ReadonlyArray<readonly number[]>;
  /** 圍籬折線 */
  fence: ReadonlyArray<readonly number[]>;
  /** 巡場道路折線 */
  patrol: ReadonlyArray<readonly number[]>;
  /** 場內道路接到外環道路的路段：[道路種類, 座標…] */
  access: ReadonlyArray<readonly [number, readonly number[]]>;
}

export const AIRFIELD_PLANS: Readonly<Record<string, AirfieldPlan>> = {"""]
    preview = sys.argv[sys.argv.index('--preview') + 1] if '--preview' in sys.argv else None
    for apt in AIRPORTS:
        p = plan(apt)
        out.append(f"  {apt}: {{\n    around: '{p['around']}',\n    bound: {flat(p['bound'].exterior.coords)},\n    ring: {flat(p['ring'].exterior.coords)},")
        out.append('    bridges: [' + ', '.join(f'[{a:.0f}, {b:.0f}]' for a, b in p['spans']) + '],')
        for k in ('culverts', 'fence', 'patrol'):
            out.append(f'    {k}: [\n' + ''.join(f'      {flat(l.coords)},\n' for l in p[k]) + '    ],')
        out.append('    access: [\n' + ''.join(f'      [{k}, {flat(t.coords)}],\n' for k, t in p['access']) + '    ],\n  },')
        print(f"{apt}：圍界 {p['bound'].area / 1e6:.2f} km²、外環 {p['ring'].length / 1000:.1f} km（橋 {len(p['spans'])} 處）、圍籬 {sum(l.length for l in p['fence']) / 1000:.1f} km、"
              f"巡場道路 {sum(l.length for l in p['patrol']) / 1000:.1f} km、聯外 {len(p['access'])} 條、端牆 {len(p['culverts'])} 處")
        if preview:
            draw(apt, p, preview)
    out.append('};\n')
    open(os.path.join(ROOT, 'src/sim/airfieldPlan.ts'), 'w', encoding='utf-8').write('\n'.join(out))


def draw(apt, p, folder):
    """輸出檢查用的平面圖（縱向朝上）"""
    from PIL import Image, ImageDraw
    x0, y0, x1, y1 = p['ring'].buffer(120).bounds
    s = 1600 / (y1 - y0)
    im = Image.new('RGB', (int((x1 - x0) * s), 1600), (238, 236, 228))
    d = ImageDraw.Draw(im)
    T = lambda q: ((q[0] - x0) * s, (y1 - q[1]) * s)
    fill = lambda g, c: [d.polygon([T(q) for q in a.exterior.coords], fill=c) for a in parts(g, 'Polygon')]
    line = lambda l, c, w: d.line([T(q) for q in l.coords], fill=c, width=w)
    g = p['draw']
    for k, c in (('bound', (188, 218, 158)),):
        fill(p[k], c)
    for k, c in (('water', (140, 185, 230)), ('pave', (205, 205, 210)), ('park', (125, 125, 135)), ('road', (245, 180, 70)), ('bld', (60, 90, 170))):
        fill(g[k], c)
    line(LineString(p['ring'].exterior.coords), (30, 30, 30), 5)
    for l in p['patrol']: line(l, (120, 70, 20), 2)
    for l in p['fence']: line(l, (230, 0, 170), 2)
    for _, l in p['access']: line(l, (220, 30, 30), 5)
    for l in p['culverts']: line(l, (0, 60, 160), 9)
    im.save(os.path.join(folder, f'airfield_{apt}.png'))


if __name__ == '__main__':
    main()
