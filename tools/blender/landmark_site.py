# 地標場地設施（第五輪第五批之二）：路燈、長椅、花台、綠籬、池緣石、屋頂設備、鋪面分割帶等，只加在 LOD0。
# 尺寸依一般戶外設施的常見尺寸；數量與位置為示意，不是實地調查結果。
import math, random
import landmark_lib as L
from landmark_lib import *

GREEN, GREENS = '#dfe8c4', ['#cfdcae', '#e2e8c0', '#c2d2a2']
FLOWERS = ['#e0566a', '#f0c23c', '#d884c4', '#f0b4bc', '#e8823c']

def along(P, step, closed=False, off=0.0, start=.5):
    """沿折線每 step 公尺取一點，回傳 (x, y, 切線角度)；off 為向右側偏移"""
    out = []; n = len(P)
    for i in range(n if closed else n - 1):
        a, b = P[i], P[(i + 1) % n]; LL = math.dist(a, b); m = int(LL / step + .5)
        if m < 1: continue
        t = ((b[0] - a[0]) / LL, (b[1] - a[1]) / LL)
        for j in range(m): u = LL * (j + start) / m; out.append((a[0] + t[0] * u + t[1] * off, a[1] + t[1] * u - t[0] * off, math.degrees(math.atan2(t[1], t[0]))))
    return out

def lamps(k, pts, z=.35, h=4.5, arms=1, pole='#4a4f50', reach=.9, glow='#ffe7bd'):
    """路燈：pts 為 (x, y, 角度)，燈臂朝路徑法線方向"""
    if k.lod: return
    for p in pts:
        x, y, a = (*p, 0)[:3]
        with k.at(x, y, z, a):
            k.box(0, 0, 0, .42, .42, .35, PLAIN, '#6b6d6a'); k.cyl(0, 0, .3, .085, h - .3, METAL, pole, 6, r1=.055, cap=False)
            for s in ((1, -1) if arms == 2 else (1,)): k.beam((0, 0, h - .12), (0, s * reach, h), .07, .07, METAL, pole); k.box(0, s * reach, h - .10, .26, .62, .12, METAL, pole); k.box(0, s * reach, h - .13, .20, .52, .035, LIGHT, glow, bottom=True)

def globes(k, pts, z=.35, h=3.2, pole='#e6e2d6', glow='#fff0cf'):
    """球形園燈"""
    if k.lod: return
    for p in pts: x, y = p[:2]; k.cyl(x, y, z, .16, .4, PLAIN, pole, 8); k.cyl(x, y, z + .4, .065, h - .7, PLAIN, pole, 6, cap=False); k.sphere(x, y, z + h, .24, LIGHT, glow, 8, 6)

def benches(k, pts, z=.35, c='#a88d68', leg='#8b8c88', back=True):
    if k.lod: return
    for x, y, a in pts:
        with k.at(x, y, z, a):
            for s in (-1, 1): k.box(s * .7, 0, 0, .12, .46, .42, STONE, leg)
            k.box(0, 0, .42, 1.9, .48, .06, PLAIN, c, bottom=True)
            if back: k.box(0, .24, .62, 1.9, .05, .30, PLAIN, c, bottom=True)

def bollards(k, pts, z=.35, c='#7b7f7f'):
    if k.lod: return
    for p in pts: k.cyl(p[0], p[1], z, .11, .8, METAL, c, 6)

def hedge(k, P, w=1.1, h=1.0, z=.3, closed=False, c=GREEN, gap=0.0):
    """修剪綠籬：沿折線的長方體，頂面略收"""
    if k.lod: return
    n = len(P)
    for i in range(n if closed else n - 1):
        a, b = P[i], P[(i + 1) % n]; LL = math.dist(a, b)
        if LL < .8: continue
        with k.at(*a, z, math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))):
            m = max(1, round(LL / 9)); u = LL / m
            for j in range(m):
                x0, x1 = j * u + gap, (j + 1) * u - gap; dh = h * (1 + .06 * math.sin(i * 3.1 + j * 2.3)); q = rect(x1 - x0, w, (x0 + x1) / 2, 0); t = rect(x1 - x0 - .12, w - .22, (x0 + x1) / 2, 0)
                k.loft([[(x, y, 0) for x, y in q], [(x, y, dh * .85) for x, y in q], [(x, y, dh) for x, y in t]], GRASS, c, smooth=False, cap1=True)

def shrubs(k, pts, r=.7, z=.3, cs=None):
    """圓形灌木與草花叢"""
    if k.lod: return
    cs = cs or GREENS
    for i, p in enumerate(pts): q = r * (.75 + .5 * ((i * 37 % 11) / 11)); k.lathe(p[0], p[1], [(q * .8, z), (q, z + q * .55), (q * .72, z + q * 1.05), (.05, z + q * 1.25)], GRASS, cs[i % len(cs)], 7, a0=i)

def bed(k, cx, cy, w, d, z=.35, deg=0, h=.55, c=None, stone='#cfc8b8', edge=.35, fill=None):
    """花台：石緣＋植栽隆起；c 給花色時中央一塊花圃"""
    if k.lod: return
    with k.at(cx, cy, z, deg):
        P = rect(w, d); Q = rect(w - 2 * edge, d - 2 * edge); k.prism(P, 0, h, STONE, stone, top=PLAIN, topc=stone, holes=[Q])
        a, b = (w / 2 - edge) * .90, (d / 2 - edge) * .82; k.loft([[(x, y, h - .12) for x, y in Q], [(x, y, h + .32) for x, y in rect(2 * a, 2 * b)]], GRASS, fill or GREEN, smooth=False, cap1=c is None)
        if c is not None: k.poly(rect(2 * a, 2 * b), h + .32, GRASS, c)

def pool_edge(k, P, z=.35, w=.7, h=.35, c='#c9c2b2'):
    """水池緣石"""
    if k.lod: return
    P = ccw([tuple(p[:2]) for p in P]); Q = offset(P, w); k.prism(Q, z - .3, z + h, STONE, c, top=PLAIN, topc=c, holes=[P])

def rocks(k, pts, r=.8, z=.2, c='#8d887c'):
    if k.lod: return
    for i, p in enumerate(pts):
        q = r * (.6 + .8 * ((i * 53 % 17) / 17)); g = random.Random(i * 7 + 3); n = 7
        k.loft([[(p[0] + q * s * (.8 + .4 * g.random()) * math.cos(j * 2 * math.pi / n), p[1] + q * s * (.8 + .4 * g.random()) * math.sin(j * 2 * math.pi / n), z + q * t) for j in range(n)] for s, t in ((1, -.2), (1.05, .25), (.62, .6))], STONE, c, smooth=False, cap1=True)

def stripes(k, w, d, cx, cy, z, step, band=.9, mat=PAVE, c='#a89f8e', both=True):
    """廣場鋪面分割帶：矩形範圍內的深色石帶"""
    if k.lod: return
    n = max(1, round(w / step))
    for i in range(n + 1): k.poly(rect(band, d, cx - w / 2 + band / 2 + (w - band) * i / n, cy), z, mat, c)
    if both:
        m = max(1, round(d / step))
        for i in range(m + 1): k.poly(rect(w, band, cx, cy - d / 2 + band / 2 + (d - band) * i / m), z + .012, mat, c)

def flagpoles(k, pts, z=.3, h=12, flags=('#c33b32', '#f4f3ee', '#2f62a8')):
    if k.lod: return
    for i, p in enumerate(pts):
        k.cyl(p[0], p[1], z, .35, .5, STONE, '#cfc8b8', 8); k.cyl(p[0], p[1], z + .5, .09, h, METAL, '#e4e6e6', 6, r1=.05); k.sphere(p[0], p[1], z + h + .6, .13, GLOSS, '#e3bd55', 6, 4)
        c = flags[i % len(flags)]; m = 5; a = [(p[0] + .1 + 2.4 * j / m, p[1] + .16 * math.sin(j * 1.5 + i), z + h - .1 - .10 * j) for j in range(m + 1)]; b = [(x, y, q - 1.6) for x, y, q in a]
        k.mesh(b + a, [(j, j + 1, m + 2 + j, m + 1 + j) for j in range(m)] + [(m + 1 + j, m + 2 + j, j + 1, j) for j in range(m)], PLAIN, c)

def unit(k, x, y, z, kind, deg=0):
    """單組屋頂設備：0 空調主機（雙風扇）、1 箱型機、2 冷卻水塔、3 水箱、4 排風機、5 樓梯間"""
    g, d = '#bfc2bf', '#8b908f'
    with k.at(x, y, z, deg):
        if kind == 0:
            k.box(0, 0, .3, 3.6, 1.9, 1.5, PANEL, g); k.box(0, -.96, .5, 3.2, .06, 1.0, PLAIN, '#6f7473')
            for s in (-1, 1): k.cyl(s * .9, 0, 1.8, .68, .22, METAL, d, 10); k.cyl(s * .9, 0, 2.02, .56, .02, PLAIN, '#3b3e3e', 10)
            for s in (-1, 1): k.box(s * 1.5, 0, 0, .18, 1.9, .3, METAL, d)
        elif kind == 1: k.box(0, 0, .25, 5.4, 2.3, 2.1, PANEL, '#cfd1cc'); k.box(3.5, 0, .7, 1.8, 1.3, 1.1, METAL, d); k.box(-1.2, -1.17, .7, 2.0, .06, 1.2, PLAIN, '#6f7473')
        elif kind == 2: k.box(0, 0, .4, 3.4, 3.4, 2.4, PANEL, '#d8d9d2'); k.box(0, -1.72, .7, 3.0, .06, 1.2, PLAIN, '#565b5a'); k.box(0, 1.72, .7, 3.0, .06, 1.2, PLAIN, '#565b5a'); k.cyl(0, 0, 2.8, 1.35, .75, METAL, d, 14); k.cyl(0, 0, 3.4, 1.15, .02, PLAIN, '#343737', 14)
        elif kind == 3:
            for s in (-1, 1): k.box(s * 1.0, 0, 0, .3, 2.2, .8, PLAIN, '#b7b2a6')
            k.cyl(0, 0, .8, 1.25, 2.3, METAL, '#d9dddd', 14); k.lathe(0, 0, [(1.25, 3.1), (.7, 3.35), (.05, 3.4)], METAL, '#d9dddd', 14); k.tube([(1.3, 0, .9), (1.6, 0, .9), (1.6, 0, 0)], .06, METAL, d, 5)
        elif kind == 4: k.cyl(0, 0, 0, .42, .9, METAL, d, 8, cap=False); k.lathe(0, 0, [(.62, .85), (.70, 1.05), (.40, 1.25), (.05, 1.3)], METAL, '#c9cdcb', 10)
        elif kind == 5: k.box(0, 0, 0, 5.2, 3.6, 3.0, PLAIN, '#dcd8cc'); k.box(0, 0, 3.0, 5.8, 4.2, .25, PLAIN, '#c5c0b3', bottom=True); k.box(1.4, -1.82, 0, 1.1, .08, 2.2, PLAIN, '#6d7672'); k.box(-1.1, -1.82, 1.1, 1.4, .06, .9, GLASS, '#8fa0a2')

def roof_plant(k, P, z, seed, step=11, inset=4, keep=(), kinds=(0, 0, 1, 2, 3, 4, 4, 5), fill=.62, deg=0, ducts=True):
    """屋頂設備群：在多邊形內以抖動格點配置；keep 為避開的多邊形"""
    if k.lod: return
    from shapely.geometry import Polygon, Point
    r = np.random.default_rng(seed); ks = [Polygon(q).buffer(3.2) for q in keep]; last = None
    for i, (x, y) in enumerate(scatter(P, step, seed, inset)):
        if r.random() > fill or any(q.contains(Point(x, y)) for q in ks): last = None; continue
        unit(k, x, y, z, kinds[int(r.integers(len(kinds)))], deg + (90 if r.random() < .3 else 0))
        if ducts and last and math.dist(last, (x, y)) < step * 1.5: k.beam((*last, z + .55), (x, y, z + .55), .5, .38, METAL, '#aeb3b1')
        last = (x, y)

def parapet(k, P, z, h=1.0, t=.35, c='#cfcabd'):
    """女兒牆"""
    if k.lod: return
    k.prism(P, z, z + h, PLAIN, c, holes=[offset(P, -t)])

def skylights(k, pts, z, w=3.0, d=6.0, h=1.0, deg=0, c='#a9bcc0'):
    """屋頂採光罩：金屬框＋兩坡玻璃"""
    if k.lod: return
    for p in pts:
        with k.at(p[0], p[1], z, deg): k.box(0, 0, 0, w, d, .45, METAL, '#c9cdcb', top=False); a, b = w / 2, d / 2; k.mesh([(-a, -b, .45), (a, -b, .45), (a, b, .45), (-a, b, .45), (0, -b + .3, h), (0, b - .3, h)], [(0, 1, 4), (1, 2, 5, 4), (2, 3, 5), (3, 0, 4, 5)], GLASS, c)

def rail(k, P, z=.35, h=1.05, c='#c9cfcf', step=2.0, closed=False, r=.035):
    """金屬欄杆：扶手、兩道橫桿與立柱"""
    if k.lod: return
    n = len(P)
    for i in range(n if closed else n - 1):
        a, b = P[i], P[(i + 1) % n]; LL = math.dist(a, b)
        if LL < .3: continue
        for q, w in ((h, .07), (h * .62, .035), (h * .28, .035)): k.beam((*a, z + q), (*b, z + q), w, w, METAL, c)
        m = max(1, round(LL / step))
        for j in range(m): t = j / m; k.beam((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z), (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z + h), .05, .05, METAL, c)

def lily_pads(k, P, z, n, seed, r=.8):
    """荷葉與荷花"""
    if k.lod: return
    from shapely.geometry import Polygon, Point
    g = np.random.default_rng(seed); S = Polygon(P).buffer(-1.2); x0, y0, x1, y1 = S.bounds; cs = [(g.uniform(x0, x1), g.uniform(y0, y1), g.uniform(4, 9)) for _ in range(max(3, n // 60))]; got = 0
    for t in range(n * 6):
        if got >= n: break
        cx, cy, s = cs[int(g.integers(len(cs)))]; x, y = float(g.normal(cx, s)), float(g.normal(cy, s * .7))
        if not S.contains(Point(x, y)): continue
        got += 1; q = r * float(g.uniform(.55, 1.2)); a = float(g.uniform(0, 6.28)); lift = float(g.uniform(.02, .35)) if got % 3 == 0 else .03; pts = [(x, y, z + lift - .02)] + [(x + q * math.cos(a + j * 5.6 / 7), y + q * math.sin(a + j * 5.6 / 7), z + lift + .02) for j in range(8)]
        k.mesh(pts, [(0, j, j + 1) for j in range(1, 8)], GRASS, GREENS[got % 3])
        if got % 17 == 0: k.lathe(x + .5, y, [(.04, z), (.04, z + .7), (.26, z + .85), (.18, z + 1.05), (.02, z + 1.0)], PLAIN, '#eeb6c8', 6)
