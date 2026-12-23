# 滑行道標線與燈位（機場套件 v08）：主機場與五座區域機場共用，由場站腳本呼叫 draw()
#
# - 中心線：OSM 折線以圓弧倒角；交會處依兩側方向補上轉彎導引弧線（半徑 15～60 m，須落在鋪面內）
# - 混凝土上的黃線加黑邊；鋪面外緣畫雙黃邊線；跑道等待位置標線垂直於滑行道、寬度裁切到鋪面
# - 中心線燈（綠）與邊燈（藍）只輸出座標（根節點 extras，單位 0.1 m），由遊戲端以實例化燈具繪製
# 標線型式參考 ICAO Annex 14 Vol. I 第 5.2 節的一般規定；線寬略大於規定（0.15 m）以利遠看，半徑與間距為推估（均需驗證）
import math
import shapely
from shapely.geometry import LineString, Point, box as sbox
from shapely.ops import linemerge, unary_union

LINE_W = 0.30          # 黃線寬（公尺）
EDGE_W = 0.12          # 黑邊寬
RADII = (60.0, 45.0, 32.0, 24.0, 15.0)
STEP = math.radians(7)


def _lines(g):
    if g.is_empty: return []
    return [q for q in (g.geoms if hasattr(g, 'geoms') else [g]) if q.geom_type in ('LineString', 'LinearRing') and q.length > 1e-6]


def _unit(a, b):
    l = math.hypot(b[0] - a[0], b[1] - a[1]) or 1.0
    return (b[0] - a[0]) / l, (b[1] - a[1]) / l


def arc(p, u, v, r):
    """在 p 點以半徑 r 的圓弧連接方向 u、v（皆由 p 指向外）；回傳 (切線長, 點列)"""
    dot = max(-1.0, min(1.0, u[0] * v[0] + u[1] * v[1]))
    turn = math.pi - math.acos(dot)                                            # 偏轉角（0＝直行）
    t = r * math.tan(turn / 2)
    a = (p[0] + u[0] * t, p[1] + u[1] * t)
    s = 1.0 if u[0] * v[1] - u[1] * v[0] > 0 else -1.0                         # v 在 u 的左側或右側
    n = (-u[1] * s, u[0] * s); c = (a[0] + n[0] * r, a[1] + n[1] * r)
    a0 = math.atan2(-n[1], -n[0]); k = max(2, math.ceil(turn / STEP))
    return t, [(c[0] + r * math.cos(a0 - s * turn * i / k), c[1] + r * math.sin(a0 - s * turn * i / k)) for i in range(k + 1)]


def smooth(line, r=50.0):
    """折線內部轉角倒圓：半徑上限 r，切線長不超過相鄰線段的一半"""
    P = list(line.coords)
    if len(P) < 3: return line
    out = [P[0]]
    for a, p, b in zip(P[:-2], P[1:-1], P[2:]):
        u, v = _unit(p, a), _unit(p, b)
        turn = math.pi - math.acos(max(-1.0, min(1.0, u[0] * v[0] + u[1] * v[1])))
        lim = 0.49 * min(math.dist(a, p), math.dist(p, b))
        if turn < math.radians(1.5) or turn > math.radians(160) or lim < 0.5: out.append(p); continue
        out += arc(p, u, v, min(r, lim / math.tan(turn / 2)))[1]
    out.append(P[-1])
    return LineString(out)


def _snap(lines, tol=1.5):
    """端點離其他線 tol 公尺內但未相接者，移到該線上最近點（OSM 換算座標後的進位誤差），線網才會在該處成為節點"""
    out = [list(q.coords) for q in lines]
    for i, P in enumerate(out):
        for end in (0, -1):
            p = Point(P[end]); best = None
            for j, Q in enumerate(lines):
                if j == i: continue
                d = Q.distance(p)
                if d <= tol and (best is None or d < best[0]): best = (d, Q)
            if best and best[0] > 0:
                q = best[1].interpolate(best[1].project(p)).coords[0]; n = P[1] if end == 0 else P[-2]
                u = _unit(n, q); P[end] = (q[0] + u[0] * 0.05, q[1] + u[1] * 0.05)  # 略越過該線，確保產生交點
    return [LineString(P) for P in out]


def prune(lines, half_w, keep, tail=20.0, cut_tail=45.0):
    """接合端點後去除交會處之後的短尾段，否則鋪面外緣會長出尖角：
    OSM 線略為越過相接滑行道的尾段（tail），以及被場站範圍 keep 截斷的殘段（cut_tail）；跑道側的端點保留"""
    edges = [q for q in _lines(linemerge(unary_union(_snap([g for q in lines for g in _lines(q)])))) if q.length > 0.2]
    key = lambda p: (round(p[0], 1), round(p[1], 1))
    rim = keep.exterior
    while True:
        count = {}
        for e in edges:
            for p in (e.coords[0], e.coords[-1]): count[key(p)] = count.get(key(p), 0) + 1
        def stub(e):
            free = [p for p in (e.coords[0], e.coords[-1]) if count[key(p)] == 1]
            if len(free) != 1 or abs(free[0][0]) <= half_w + 8: return False
            return e.length < (cut_tail if rim.distance(Point(free[0])) < 0.5 else tail)
        rest = [e for e in edges if not stub(e)]
        if len(rest) == len(edges): return _lines(linemerge(rest))
        edges = _lines(linemerge(rest))


def network(lines, pave):
    """線網：回傳 (倒角後的中心線, 交會處導引弧線)"""
    g = linemerge(unary_union([q.simplify(0.4) for q in lines]))
    edges = [q for q in _lines(g) if q.length > 2.0]
    ends = {}
    for e in edges:
        for P in (list(e.coords), list(e.coords)[::-1]):
            ends.setdefault((round(P[0][0], 1), round(P[0][1], 1)), []).append(LineString(P))
    arcs = []; room = pave.buffer(0.5)
    for p, E in ends.items():
        for i in range(len(E)):
            for j in range(i + 1, len(E)):
                A, B = E[i], E[j]; o = A.coords[0]
                u = _unit(o, A.interpolate(min(10.0, A.length)).coords[0]); v = _unit(o, B.interpolate(min(10.0, B.length)).coords[0])
                turn = math.pi - math.acos(max(-1.0, min(1.0, u[0] * v[0] + u[1] * v[1])))
                if not math.radians(12) < turn < math.radians(150): continue
                for r in RADII:
                    t, pts = arc(o, u, v, r)
                    if t > 0.9 * min(A.length, B.length): continue
                    # 切點須仍在原線上（線段彎曲時改用較小半徑）
                    if Point(pts[0]).distance(A) > 0.3 or Point(pts[-1]).distance(B) > 0.3: continue
                    q = LineString(pts)
                    if not room.contains(q.buffer(5.0)): continue
                    arcs.append(q); break
    return [smooth(e) for e in edges], arcs


def draw(C, mk, paints, lines, leads, pave, blocked, side, half_w, exits, hold_m=90.0):
    """lines＝滑行道中心線、leads＝機位導入線、pave＝鋪面、blocked＝建物、side＝場站在跑道哪一側；exits＝等待位置的 along 座標"""
    YEL, BLK = paints
    center, arcs = network([*lines, *leads], pave)
    taxi = unary_union(lines).buffer(3.0)
    strokes = [*center, *arcs]
    # 跑道等待位置：兩實線（滑行道側）＋兩虛線（跑道側），垂直於滑行道
    hold = []
    for y in exits:
        h = LineString([(side * hold_m, y - 60), (side * hold_m, y + 60)])
        hit = [(q, p) for q in center for p in getattr(q.intersection(h), 'geoms', [q.intersection(h)]) if p.geom_type == 'Point']
        if not hit: continue
        q, p = min(hit, key=lambda t: abs(t[1].y - y)); s = q.project(p)
        a, b = q.interpolate(max(0.0, s - 2)).coords[0], q.interpolate(min(q.length, s + 2)).coords[0]
        d = _unit(a, b); d = d if d[0] * side > 0 else (-d[0], -d[1])          # 由跑道指向場站
        n = (-d[1], d[0])
        at = lambda f, l: (p.x + d[0] * f + n[0] * l, p.y + d[1] * f + n[1] * l)
        for i in range(4):
            f = i * 0.6
            seg = [(-32.0, 32.0)] if i >= 2 else [(k * 1.8 - 32.0, k * 1.8 - 31.1) for k in range(36)]
            for l0, l1 in seg:
                for g in _lines(LineString([at(f, l0), at(f, l1)]).intersection(pave.buffer(-0.4))):
                    if g.distance(p) < 30: hold.append(g.buffer(0.15, cap_style='flat'))
    # 鋪面雙黃邊線：避開跑道側切口與建物周邊
    ring = lambda a, b: pave.buffer(-a, join_style='mitre').difference(pave.buffer(-b, join_style='mitre'))
    open_ = sbox(half_w + 8, -5000, 5000, 5000) if side > 0 else sbox(-5000, -5000, -half_w - 8, 5000)
    edge = unary_union([ring(0.50, 0.68), ring(0.86, 1.04)]).intersection(open_).difference(blocked.buffer(12.0))
    hold = unary_union(hold)
    line = unary_union([q.buffer(LINE_W / 2, cap_style='flat', join_style='mitre') for q in strokes]).intersection(pave).difference(hold.buffer(0.3))
    dark = unary_union([line.buffer(EDGE_W, join_style='mitre'), hold.buffer(EDGE_W, join_style='mitre')]).intersection(pave)
    line, hold, dark, edge = (g.simplify(0.02) for g in (line, hold, dark, edge))
    yellow = unary_union([line, hold])
    C.tri_mesh(mk, unary_union([yellow, edge.difference(dark)]), 0.13, YEL, min_area=0.05)
    C.tri_mesh(mk, dark.difference(yellow), 0.13, BLK, min_area=0.02)

    # 燈位（0.1 m 整數，cross、along 交錯）
    seen = []; green = []
    for q, step in [(q, 30.0) for q in center] + [(q, 12.0) for q in arcs]:
        s = step / 2
        while s < q.length:
            p = q.interpolate(s); s += step
            if not taxi.contains(p) or abs(p.x) < half_w + 6: continue
            if any(abs(p.x - a) < 6 and abs(p.y - b) < 6 for a, b in seen): continue
            seen.append((p.x, p.y)); green += [round(p.x * 10), round(p.y * 10)]
    return green, {'arcs': len(arcs), 'centre_lights': len(green) // 2}


def edge_lights(taxi, apron, keep, half_w, step=40.0):
    """滑行道邊燈：鋪面外緣 1.6 m，停機坪旁不設"""
    out = []; clear = apron.buffer(4)
    for g in _lines(taxi.buffer(1.6).boundary):
        s = 10.0
        while s < g.length:
            p = g.interpolate(s); s += step
            if abs(p.x) < half_w + 10 or clear.contains(p) or not keep.contains(p): continue
            out += [round(p.x * 10), round(p.y * 10)]
    return out
