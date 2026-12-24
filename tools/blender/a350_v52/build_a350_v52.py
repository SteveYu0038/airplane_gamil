# A350-1000 v52（精細化 F58）：主儀表板、遮光罩與顯示器框。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v52.py -- <參數>）：
#   python -I build_a350_v52.py <v51 .blend> <輸出 v52 .blend> <貼圖資料夾> <輸出 .glb>
#   貼圖資料夾要有 v51 的 T_SLX_Cockpit_v51_*
#
# 以 v51 為底，外觀不動：
#   1. 中央五面與下方一面顯示器改為各自獨立的圓角斜邊框，框與框之間留縫；原本共用一片直角框。
#   2. 遮光罩、儀表板上緣與前窗窗台改用深色防眩光軟質面材（dash_v52.py），前緣加一道車縫線。
#   3. 主儀表板、遮光罩面板與側台的單色面改用中央台同款細顆粒烤漆。
# 框寬、縫寬與車縫線位置為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dash_v52 as DV  # noqa: E402
CT, ST = DV.KC.CT, DV.KC.ST

PREFIX = 'SLX_A350_Cockpit_'
bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ, MAT = bpy.data.objects, bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    return ((CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE,
            1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE)


def swatch_of(uv):
    i, j = int((uv[0] * CT.SIZE - CT.SW_X0) // CT.SW_CELL), int(((1 - uv[1]) * CT.SIZE - CT.SW_Y0) // CT.SW_CELL)
    k = j * 16 + i
    return list(CT.SWATCHES)[k] if 0 <= i < 16 and 0 <= k < len(CT.SWATCHES) else None


THREAD_UV = ((ST.THREAD[0] + ST.THREAD[2] / 2) / ST.SIZE, 1 - (ST.THREAD[1] + ST.THREAD[2] / 2) / ST.SIZE)


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def tree_of(names):
    verts, faces = [], []
    for name in names:
        o = OBJ[PREFIX + name]
        off = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        faces += [[off + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(verts, faces)


NAMES = [o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX)]
COUNT = {n: tris(OBJ[PREFIX + n]) for n in NAMES}


def write(ob, bm):
    bm.normal_update()
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


# ---------------------------------------------------------------------------
# 1. 面材：單色面改取紋理。圖樣有固定週期，貼圖座標依世界座標對齊週期，相鄰面才接得起來
# ---------------------------------------------------------------------------
TILE = {'paint': (DV.PAINT, DV.PAINT_PPM, DV.PAINT_PERIOD), 'soft': (DV.SOFT, DV.SOFT_PPM, DV.SOFT_PERIOD)}


def cover(name, tile, pick):
    """把 pick(色格, 中心, 法線) 選中的面切到紋理放得下的大小，再對上貼圖座標。"""
    ob = OBJ[PREFIX + name]
    mw, rot = ob.matrix_world, ob.matrix_world.to_3x3()
    if any(abs(rot[i][j] - (i == j)) > 1e-5 for i in range(3) for j in range(3)):
        raise SystemExit(f'{name} 帶有旋轉或縮放，切面座標不適用')
    (bx, by, *size), ppm, period = TILE[tile]
    step = period / ppm
    room = [(s - 2 * DV.PAD - period) / ppm for s in size]                      # 起點對齊週期後，一定放得下的面寬與面高
    cell = [step * max(1, math.floor((s - 2 * DV.PAD) / period + 1e-6)) for s in size]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uvl = bm.loops.layers.uv.active
    mark = bm.faces.layers.int.new('cover')

    def spans(f):
        n = f.normal
        axis = max(range(3), key=lambda k: abs(n[k]))
        keep = [k for k in range(3) if k != axis]
        q = [[(mw @ lp.vert.co)[k] for k in keep] for lp in f.loops]
        return keep, q, [min(c[i] for c in q) for i in (0, 1)], [max(c[i] for c in q) for i in (0, 1)]

    def big(axis):
        """沿世界座標 axis 方向放不下的面，以及對應的切割間距。"""
        out = {0: [], 1: []}
        for f in bm.faces:
            if f[mark]:
                keep, _, lo, hi = spans(f)
                if axis in keep and hi[keep.index(axis)] - lo[keep.index(axis)] > room[keep.index(axis)]:
                    out[keep.index(axis)].append(f)
        return out

    for f in bm.faces:
        if pick(swatch_of(f.loops[0][uvl].uv), mw @ f.calc_center_median(), (rot @ f.normal).normalized()):
            f[mark] = 1
    chosen = sum(f[mark] for f in bm.faces)
    for axis in range(3):
        for side in (0, 1):
            todo = big(axis)[side]
            if not todo:
                continue
            lo = min((mw @ v.co)[axis] for f in todo for v in f.verts)
            hi = max((mw @ v.co)[axis] for f in todo for v in f.verts)
            for k in range(math.floor(lo / cell[side]) + 1, math.ceil(hi / cell[side])):
                co = mw.inverted() @ Vector([k * cell[side] if i == axis else 0.0 for i in range(3)])
                geom = {g for f in big(axis)[side] for g in (f, *f.edges, *f.verts)}
                if geom:
                    bmesh.ops.bisect_plane(bm, geom=list(geom), dist=1e-5, plane_co=co, plane_no=[1.0 if i == axis else 0.0 for i in range(3)])
                    bm.normal_update()                                      # 新切出的面要先有法線，才能判斷投影方向
    done = thin = 0
    for f in bm.faces:
        if not f[mark]:
            continue
        keep, q, lo, hi = spans(f)
        org = [math.floor(v / step + 1e-4) * step for v in lo]
        if 2 * f.calc_area() < 1e-4 * max(b - a for a, b in zip(lo, hi)):            # 寬不到 0.1 mm 的細條切不開，整片取同一點
            for lp in f.loops:
                lp[uvl].uv = ((bx + size[0] / 2) / DV.SIZE, 1 - (by + size[1] / 2) / DV.SIZE)
            thin += 1
            continue
        if any((h - o) * ppm > s - 2 * DV.PAD + 0.1 for h, o, s in zip(hi, org, size)):
            raise SystemExit(f'{name} 有面放不進紋理：{[tuple(round(c, 4) for c in mw @ lp.vert.co) for lp in f.loops]}，法線 {tuple(round(c, 2) for c in f.normal)}')
        for lp, c in zip(f.loops, q):
            u, v = ((c[i] - org[i]) * ppm + DV.PAD for i in (0, 1))
            lp[uvl].uv = ((bx + u) / DV.SIZE, 1 - (by + v) / DV.SIZE)
        done += 1
    bm.faces.layers.int.remove(mark)
    write(ob, bm)
    print(f'[v52] {name} {tile}：{chosen} 面，切分後 {done} 面（另有細條 {thin}）')


cover('MainPanel', 'soft', lambda s, c, n: s == 'panel' and n.z > 0.9 and c.z > 5.3)
cover('MainPanel', 'paint', lambda s, c, n: s == 'panel')
cover('Glareshield', 'soft', lambda s, c, n: s == 'black' or (s == 'knob' and c.z > 5.35))
cover('Glareshield', 'paint', lambda s, c, n: s == 'panel')
cover('SideConsoles', 'paint', lambda s, c, n: s == 'panel')
cover('Shell', 'soft', lambda s, c, n: s == 'trim_dark' and c.y > 32.35 and n.z > 0.45 and c.z < 5.42)

# ---------------------------------------------------------------------------
# 2. 顯示器框：每面各一個圓角斜邊框，後方加一片深色襯板
# ---------------------------------------------------------------------------
MARGIN, FRONT, LAP = 0.0138, 0.0072, 0.0008                 # 框寬、框面高出螢幕、框內緣蓋住螢幕邊
GROUP = ('PFD_L', 'ND_L', 'EWD', 'ND_R', 'PFD_R')


def rrect(hx, hy, r, n=6):
    out = []
    for cx, cy, a0 in ((hx - r, hy - r, 0), (-hx + r, hy - r, 90), (-hx + r, -hy + r, 180), (hx - r, -hy + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * k / n)), cy + r * math.sin(math.radians(a0 + 90 * k / n)))
                for k in range(n + 1)]
    return out


def screen(name):
    ob = OBJ[PREFIX + name]
    a, b, c, d = [ob.matrix_world @ v.co for v in ob.data.vertices]
    u, v = (b - a).normalized(), (d - a).normalized()
    return (a + b + c + d) / 4, u, v, u.cross(v), (b - a).length / 2, (d - a).length / 2


ob = OBJ[PREFIX + 'Bezels']
bm = bmesh.new()
bm.from_mesh(ob.data)
uvl, inv = bm.loops.layers.uv.active, ob.matrix_world.inverted()
old = [f for f in bm.faces if all(abs((ob.matrix_world @ v.co).x) < 0.85 for v in f.verts)]
print(f'[v52] 刪除舊顯示器框 {len(old)} 面')
bmesh.ops.delete(bm, geom=old, context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
write(ob, bm)                                               # 先寫回再重讀，新面索引才連續
bm = bmesh.new()
bm.from_mesh(ob.data)
uvl = bm.loops.layers.uv.active
KEPT = len(bm.faces)
mat = OBJ[PREFIX + 'Bezels'].data.polygons[0].material_index


def add(pts, swatch, want, smooth=False, uv=None):
    f = bm.faces.new([bm.verts.new(inv @ p) for p in pts])
    f.material_index, f.smooth = mat, smooth
    for lp in f.loops:
        lp[uvl].uv = uv or swatch_uv(swatch)
    f.normal_update()
    if f.normal.dot(want) < 0:
        f.normal_flip()
    return f


for name in (*GROUP, 'SD'):
    o, u, v, n, hx, hy = screen(name)
    ox, oy = hx + MARGIN, hy + MARGIN
    ix, iy = hx - LAP, hy - LAP
    # （半寬、半高、圓角、離螢幕高度）：側壁、外斜邊、正面、內斜邊、內壁
    rings = [(ox, oy, 0.0085, -0.0036), (ox, oy, 0.0085, FRONT - 0.0014), (ox - 0.0014, oy - 0.0014, 0.0071, FRONT),
             (ix + 0.0030, iy + 0.0030, 0.0052, FRONT), (ix + 0.0004, iy + 0.0004, 0.0032, FRONT - 0.0030), (ix, iy, 0.0028, 0.0003)]
    rings = [[o + u * x + v * y + n * h for x, y in rrect(a, b, r)] for a, b, r, h in rings]
    for k, (p, q) in enumerate(zip(rings[:-1], rings[1:])):
        for i in range(len(p)):
            j = (i + 1) % len(p)
            mid = (p[i] + p[j]) / 2 - o
            mid -= n * mid.dot(n)
            want = {0: mid, 1: mid.normalized() + n, 2: n, 3: n - mid.normalized() * 0.5, 4: -mid}[k]
            add([p[i], p[j], q[j], q[i]], 'black' if k == 4 else 'bezel', want)
# 框後方：v48 刪掉了被舊框擋住的儀表板面，縫裡會看穿，補一片與儀表板同貼圖、略低於板面的襯板
mp = OBJ[PREFIX + 'MainPanel']
samples = []
for p in mp.data.polygons:
    if (p.normal - Vector((0, -0.982, 0.187))).length < 0.01:
        for li in p.loop_indices:
            q = mp.data.uv_layers.active.data[li].uv
            if q[0] < 0.5 and q[1] > 0.75:
                samples.append((mp.matrix_world @ mp.data.vertices[mp.data.loops[li].vertex_index].co, q.copy()))
o, u, v, n, hx, hy = screen('EWD')
depth = sorted((q - o).dot(n) for q, _ in samples)[len(samples) // 2]          # 儀表板面離螢幕的距離
fit = []
for k, along in ((0, u), (1, v)):
    pts = [((q - o).dot(along), uv[k]) for q, uv in samples if abs((q - o).dot(n) - depth) < 1e-3]
    mx, my = (sum(c[i] for c in pts) / len(pts) for i in (0, 1))
    slope = sum((a - mx) * (b - my) for a, b in pts) / sum((a - mx) ** 2 for a, _ in pts)
    off = max(abs(my + slope * (a - mx) - b) for a, b in pts)
    print(f'[v52] 儀表板貼圖軸 {k}：{len(pts)} 點，每公尺 {slope * DV.SIZE:.0f} 像素，最大誤差 {off * DV.SIZE:.2f} 像素，板面深 {depth * 1000:.2f} mm')
    if off * DV.SIZE > 1.5:
        raise SystemExit('儀表板貼圖對應不是線性，襯板無法對齊')
    fit.append((my - slope * mx, slope))
for x0, x1, y0, y1 in ((-0.846, 0.846, -0.150, 0.134), (-0.174, 0.174, -0.425, -0.150)):
    nx, ny = max(2, round((x1 - x0) / 0.12)), max(2, round((y1 - y0) / 0.12))
    for i in range(nx):
        for j in range(ny):
            q = [(x0 + (x1 - x0) * (i + a) / nx, y0 + (y1 - y0) * (j + b) / ny) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))]
            f = add([o + u * a + v * b + n * (depth - 0.0003) for a, b in q], 'panel', n)
            for lp in f.loops:
                d = inv.inverted() @ lp.vert.co - o
                lp[uvl].uv = (fit[0][0] + fit[0][1] * d.dot(u), fit[1][0] + fit[1][1] * d.dot(v))
wide = screen('PFD_R')[0].x + hx + MARGIN - 0.003
for k in range(10):
    x0, x1 = -wide + 2 * wide * k / 10, -wide + 2 * wide * (k + 1) / 10
    add([o + u * x + v * y - n * 0.0026 for x, y in ((x0, -hy - 0.0105), (x1, -hy - 0.0105), (x1, hy + 0.0105), (x0, hy + 0.0105))], 'black', n)
write(ob, bm)
FRESH = {'Bezels': range(KEPT, len(ob.data.polygons))}
bpy.context.view_layer.update()
frame = BVHTree.FromPolygons([ob.matrix_world @ q.co for q in ob.data.vertices], [list(p.vertices) for p in ob.data.polygons if p.index >= KEPT])
for other in NAMES:
    if other not in ('Bezels', 'MainPanel', 'Windshield') and frame.overlap(tree_of([other])):
        raise SystemExit(f'顯示器框與 {other} 重疊')

# ---------------------------------------------------------------------------
# 3. 遮光罩前緣車縫線：沿前緣軟墊表面，每 8 mm 一針
# ---------------------------------------------------------------------------
gs = OBJ[PREFIX + 'Glareshield']
roll = tree_of(['Glareshield'])
first = len(gs.data.polygons)
bm = bmesh.new()
bm.from_mesh(gs.data)
uvl, inv, mat = bm.loops.layers.uv.active, gs.matrix_world.inverted(), gs.data.polygons[0].material_index
PITCH, LENGTH, HALF, RISE = 0.0080, 0.0052, 0.00065, 0.0005
aim = Vector((0, 0.55, -0.84)).normalized()                 # 從機長方向的斜上方找軟墊表面
count = round(2.44 / PITCH)
stitches = 0
for k in range(count):
    x = -1.22 + (k + 0.5) * PITCH
    hit, normal, _, _ = roll.ray_cast(Vector((x, 32.9165, 5.3745)) - aim * 0.05, aim)
    if hit is None or hit.z < 5.36:
        raise SystemExit(f'車縫線找不到軟墊表面：x {x:.3f} {hit}')
    if normal.dot(aim) > 0:
        normal = -normal
    side = X.cross(normal).normalized()
    a, b = hit - X * LENGTH / 2, hit + X * LENGTH / 2
    top = [a + X * 0.0009 + normal * RISE, b - X * 0.0009 + normal * RISE]
    lo = [[p + side * s * HALF - normal * 0.0002 for p in (a, b)] for s in (-1, 1)]
    for s, (p, q) in zip((-1, 1), lo):
        add([p, q, top[1], top[0]], None, normal + side * s, uv=THREAD_UV)
    stitches += 1
write(gs, bm)
FRESH['Glareshield'] = range(0, len(gs.data.polygons))
print(f'[v52] 車縫線 {stitches} 針')

# ---------------------------------------------------------------------------
# 4. 儀表板兩翼的水平接縫：原本是平直細條，大半埋在弧面裡，只露出一小段；改為貼著表面重做
# ---------------------------------------------------------------------------
bm = bmesh.new()
bm.from_mesh(mp.data)
uvl, inv = bm.loops.layers.uv.active, mp.matrix_world.inverted()
strips = [f for f in bm.faces if swatch_of(f.loops[0][uvl].uv) == 'black' and all(
    1.0 < abs(q.x) < 1.83 and min(abs(q.z - 5.275), abs(q.z - 4.965)) < 0.0016 for q in (mp.matrix_world @ v.co for v in f.verts))]
print(f'[v52] 刪除埋在弧面裡的接縫 {len(strips)} 面')
bmesh.ops.delete(bm, geom=strips, context='FACES')
write(mp, bm)
wing = tree_of(['MainPanel'])
bm = bmesh.new()
bm.from_mesh(mp.data)
uvl, mat = bm.loops.layers.uv.active, mp.data.polygons[0].material_index
made = 0
for z in (5.275, 4.965):
    for side in (-1, 1):
        row = []
        for k in range(20):
            row.append(wing.ray_cast(Vector((side * (1.004 + 0.04 * k), 32.2, z)), Y)[0])
        for p, q in zip(row[:-1], row[1:]):
            if p is None or q is None or abs(p.y - q.y) > 0.03:                                # 碰到轉角就中斷
                continue
            a = (q - p).cross(Z).normalized()
            a = -a if a.y > 0 else a
            add([p + a * 0.0004 - Z * 0.0009, q + a * 0.0004 - Z * 0.0009, q + a * 0.0004 + Z * 0.0009, p + a * 0.0004 + Z * 0.0009], 'black', a)
            made += 1
write(mp, bm)
FRESH['MainPanel'] = range(0, len(mp.data.polygons))
print(f'[v52] 兩翼接縫 {made} 面')

# ---------------------------------------------------------------------------
# 5. 環境遮蔽頂點色（算法與 v25 相同）
# ---------------------------------------------------------------------------
MOVING = ('Lever', 'ParkBrake', 'Sidestick', 'RudderPedal_', 'Tiller')
NEAR, RAYS = 0.60, 96
tree = tree_of([n for n in NAMES if n not in ('Annunciators', 'FCU_Display', 'AuxDisplays', 'Windshield', 'RudderPedals')
                and not any(k in n for k in MOVING)])
GOLD = math.pi * (3 - math.sqrt(5))
DIRS = []
for k in range(RAYS):
    r = math.sqrt((k + .5) / RAYS)
    DIRS.append((r * math.cos(k * GOLD), r * math.sin(k * GOLD), math.sqrt(1 - r * r)))


def shade(p, n):
    t = n.cross(X if abs(n.x) < 0.7 else Y).normalized()
    b = n.cross(t)
    occ = sky = 0.0
    for x, y, z in DIRS:
        d = tree.ray_cast(p + n * 0.004, t * x + b * y + n * z)[3]
        if d is None:
            sky += 1
        elif d < NEAR:
            occ += 1 - d / NEAR
    q = min(1.0, sky / RAYS / 0.22)
    q = q * q * (3 - 2 * q)
    return max(0.34, min(1.0, (0.30 + 0.70 * (1 - occ / RAYS)) * (0.70 + 0.30 * q) * 1.06))


for name, new in FRESH.items():
    ob = OBJ[PREFIX + name]
    me, rot = ob.data, ob.matrix_world.to_3x3()
    ca = me.color_attributes['AO']
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = list(me.color_attributes).index(ca)
    normals, cache = me.corner_normals, {}
    for li in (i for poly in me.polygons if poly.index in new for i in poly.loop_indices):
        lp = me.loops[li]
        p = ob.matrix_world @ me.vertices[lp.vertex_index].co
        nn = (rot @ normals[li].vector).normalized()
        k = tuple(round(c, 3) for c in (*p, *nn))
        if k not in cache:
            cache[k] = shade(p, nn)
        ca.data[li].color = (cache[k],) * 3 + (1.0,)
    q = sorted(cache.values())
    print(f'[v52] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')
now = {n: tris(OBJ[PREFIX + n]) for n in NAMES}
print('[v52] 面數變動', {n: (COUNT[n], now[n]) for n in NAMES if COUNT[n] != now[n]})
print(f'[v52] 座艙合計 {sum(COUNT.values())} → {sum(now.values())} 三角面')


# ---------------------------------------------------------------------------
# 6. 貼圖
# ---------------------------------------------------------------------------
def swap_images(mat_name, swap):
    done = set()
    for node in MAT[mat_name].node_tree.nodes:
        if node.type != 'TEX_IMAGE' or node.image is None:
            continue
        key = os.path.splitext(node.image.name)[0]
        if key not in swap:
            continue
        path, non_color = swap[key]
        img = bpy.data.images.load(path, check_existing=True)
        img.name = os.path.splitext(os.path.basename(path))[0]
        if non_color:
            img.colorspace_settings.name = 'Non-Color'
        node.image = img
        done.add(key)
    if set(swap) - done:
        raise SystemExit(f'{mat_name} 缺少貼圖節點：{sorted(set(swap) - done)}')


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v51_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = DV.build(TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v51_BaseColor': (base, False), 'T_SLX_Cockpit_v51_ORM': (orm, True), 'T_SLX_Cockpit_v51_Emissive': (emis, False)})

# ── 7. 存檔與匯出 ──────────────────────────────────────────────────────────
for im in bpy.data.images:
    if im.source != 'FILE' or im.packed_file:
        continue
    local = os.path.join(TEX_DIR, os.path.basename(bpy.path.abspath(im.filepath)))
    if os.path.exists(local):
        im.filepath = local
os.makedirs(os.path.dirname(os.path.abspath(DST_BLEND)), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(DST_BLEND), relative_remap=True)
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_mainfile()
bpy.ops.export_scene.gltf(
    filepath=os.path.abspath(DST_GLB), export_format='GLB', export_yup=True, export_extras=True,
    export_apply=True, use_selection=False, use_visible=False, export_animations=False,
    export_cameras=False, export_lights=False, export_texcoords=True, export_normals=True,
    export_materials='EXPORT', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
    export_active_vertex_color_when_no_material=False, export_image_format='AUTO')
print('[v52] 完成', DST_BLEND, DST_GLB)
