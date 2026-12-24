# A350-1000 v51（精細化 F57）：中央台 KCCU 鍵盤與檯面。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v51.py -- <參數>）：
#   python -I build_a350_v51.py <v50 .blend> <輸出 v51 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#   貼圖資料夾要有 v50 的 T_SLX_Cockpit_v50_*；字型資料夾要有 Inter-SemiBold.otf（SIL OFL 1.1，只烘進貼圖）
#
# 以 v50 為底，只動 SLX_A350_Cockpit_Pedestal，外觀不動：
#   1. 兩塊 KCCU 重排：功能鍵兩列、字母鍵補滿十欄、數字鍵、軌跡球、右側三鍵與皮革腕墊（kccu_v51.py）。
#   2. KCCU 頂面重建；v48 刪除隱藏面時誤刪左側頂面的一片窄三角形，會看到下方檯面。
#   3. 中央台檯面改用細顆粒烤漆，加模組分割縫與快拆螺絲。
# 按鍵種類、排列與分割位置為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v50'))
import kccu_v51 as KC  # noqa: E402
import seat_v50 as ST  # noqa: E402
CT = KC.CT

PREFIX = 'SLX_A350_Cockpit_'
PED_Z = 4.98                                # 中央台上表面
TOP = 5.01                                  # KCCU 上表面
LEFTS, FRONT_Y = (-0.28, 0.01), 31.76       # 兩塊 KCCU 的左緣與機頭側
CAP_H = 0.0032                              # 鍵帽高出面板

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
OUT = Z                                     # 面板朝上


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    return ((CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE,
            1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE)


class Editor:
    """在既有網格上加面（世界座標建形，存回本地座標）；clear=True 時先清空原有面。"""

    def __init__(self, ob, clear=False):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        if not clear:
            self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active or self.bm.loops.layers.uv.new(ob.data.uv_layers.active.name)
        self.mat = list(ob.data.materials).index(MAT['M_SLX_Cockpit_v05'])
        self.old_faces = len(self.bm.faces)
        self.added = 0

    def loft(self, rings, swatch, smooth=True, caps=(True, True), closed=False):
        """依序連接同點數的環；closed＝最後一環接回第一環。封閉形體的法線一律朝外。"""
        uv = swatch_uv(swatch)
        vr = [[self.bm.verts.new(self.inv @ p) for p in ring] for ring in rings]
        faces, n = [], len(rings[0])
        for a, b in list(zip(vr[:-1], vr[1:])) + ([(vr[-1], vr[0])] if closed else []):
            for k in range(n):
                faces.append(self.bm.faces.new([a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]]))
        if not closed:
            for flag, ring in zip(caps, (vr[0], vr[-1])):
                if flag:
                    faces.append(self.bm.faces.new(ring))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        # 開口形體（缺底蓋）recalc 可能整體朝內：用有號體積檢查
        c = sum((v.co for r in vr for v in r), Vector()) / (n * len(vr))
        vol = sum((f.calc_center_median() - c).dot(f.normal) * f.calc_area() for f in faces)
        for f in faces:
            if vol < 0:
                f.normal_flip()
            f.smooth = smooth and len(f.verts) == 4
            f.material_index = self.mat
            for loop in f.loops:
                loop[self.uv].uv = uv
            self.added += len(f.verts) - 2
        # 平滑面與端蓋分開頂點，避免端蓋邊緣被平滑
        if smooth and not closed:
            edges = [e for f in faces if len(f.verts) != 4 or n == 4 for e in f.edges]
            bmesh.ops.split_edges(self.bm, edges=list(set(edges)))

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        return self.added


def rrect(hx, hy, r, n=4):
    """圓角矩形輪廓（逆時針）。"""
    out = []
    for cx, cy, a0 in ((hx - r, hy - r, 0), (-hx + r, hy - r, 90), (-hx + r, -hy + r, 180), (hx - r, -hy + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * k / n)), cy + r * math.sin(math.radians(a0 + 90 * k / n)))
                for k in range(n + 1)]
    return out


def stack(o, u, v, w, levels):
    """levels：[(沿 w 高度, 輪廓點列)] → 世界座標環。"""
    return [[o + u * x + v * y + w * h for x, y in sec] for h, sec in levels]


def circle(r, n):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rect(hx, hy):
    return [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]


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
START = sum(tris(OBJ[PREFIX + n]) for n in NAMES)
ob = OBJ[PREFIX + 'Pedestal']


def on_kccu(p, d=0.001):
    return any(l - d < p.x < l + KC.W + d for l in LEFTS) and FRONT_Y - KC.D - d < p.y < FRONT_Y + d


# ---------------------------------------------------------------------------
# 1. 刪除舊鍵帽、游標球、腕墊與頂面
# ---------------------------------------------------------------------------
ed = Editor(ob)
bm = ed.bm
gone = [f for f in bm.faces if all(on_kccu(q) and q.z > TOP - 0.0012 for q in (ob.matrix_world @ v.co for v in f.verts))]
print(f'[v51] 刪除舊 KCCU {len(gone)} 面')
bmesh.ops.delete(bm, geom=gone, context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
ed.finish()                                  # 先寫回再重讀，新面索引才連續

# ---------------------------------------------------------------------------
# 2. 檯面烤漆：v50 縮到 KEEP 一小格的單色面改取烤漆紋理
# ---------------------------------------------------------------------------
layer = ob.data.uv_layers.active.data
keep = Vector(((ST.KEEP[0] + ST.KEEP[2] / 2) / ST.SIZE, 1 - (ST.KEEP[1] + ST.KEEP[2] / 2) / ST.SIZE))
px, py, pn = KC.PAINT
painted = wide = 0
for poly in ob.data.polygons:
    if (layer[poly.loop_start].uv - keep).length > 1e-4:
        continue
    n = poly.normal
    axis = max(range(3), key=lambda k: abs(n[k]))
    q = [[(ob.matrix_world @ ob.data.vertices[i].co)[k] for k in range(3) if k != axis] for i in poly.vertices]
    lo = [min(c[k] for c in q) for k in (0, 1)]
    if max(max(c[k] for c in q) - lo[k] for k in (0, 1)) > (pn - 12) / KC.PAINT_PPM:
        wide += 1
        continue
    for li, c in zip(poly.loop_indices, q):
        layer[li].uv = ((px + 6 + (c[0] - lo[0]) * KC.PAINT_PPM) / ST.SIZE, 1 - (py + 6 + (c[1] - lo[1]) * KC.PAINT_PPM) / ST.SIZE)
    painted += 1
print(f'[v51] 檯面烤漆 {painted} 面（過大略過 {wide}）')

# ---------------------------------------------------------------------------
# 3. 新 KCCU
# ---------------------------------------------------------------------------
desk = tree_of(['Pedestal', 'PedestalPlates'])                 # 檯面淨空判定用
ed = Editor(ob)
bm, uvl, first = ed.bm, ed.uv, ed.old_faces


def textured(pts, uvs, want, smooth=False):
    f = bm.faces.new([bm.verts.new(ed.inv @ p) for p in pts])
    f.material_index, f.smooth = ed.mat, smooth
    for lp, q in zip(f.loops, uvs):
        lp[uvl].uv = q
    f.normal_update()
    if f.normal.dot(want) < 0:
        f.normal_flip()
    ed.added += len(pts) - 2


def keycap(at, x, y, w, h):
    """截角鍵帽：頂面 UV 對回面板貼圖，側面取鍵帽底色。"""
    def outline(d, cut=0.0014):
        a, b, c, e = x - w / 2 + d, y - h / 2 + d, x + w / 2 - d, y + h / 2 - d
        return [(a, b + cut), (a + cut, b), (c - cut, b), (c, b + cut), (c, e - cut), (c - cut, e), (a + cut, e), (a, e - cut)]
    lo, hi = outline(0.0), outline(0.0009)
    textured([at(*q, CAP_H) for q in hi], [KC.uv(*q) for q in hi], Z)
    body = KC.uv(x - w / 2 + 0.0024, y - h / 2 + 0.0024)
    for k in range(8):
        j = (k + 1) % 8
        mid = (at(*lo[k]) + at(*lo[j])) / 2 - at(x, y)
        textured([at(*lo[k]), at(*lo[j]), at(*hi[j], CAP_H), at(*hi[k], CAP_H)], [body] * 4, mid)


def leather(faces):
    """腕墊取 v50 座椅的皮革顆粒紋：同格連續取樣，每格 12 cm。"""
    cell, span = 0.120, ST.BLOCK / ST.PPM
    for f in faces:
        ps = [ob.matrix_world @ v.co for v in f.verts]
        ax = max(range(3), key=lambda k: abs(f.normal[k]) + (0.3 if k == 2 else 0))
        q = [[p[k] for k in range(3) if k != ax] for p in ps]
        org = [math.floor(sum(c[k] for c in q) / len(q) / cell) * cell - (span - cell) / 2 for k in (0, 1)]
        for lp, c in zip(f.loops, q):
            u, v = [(c[k] - org[k]) * ST.PPM for k in (0, 1)]
            if not (2 < u < ST.BLOCK - 2 and 2 < v < ST.BLOCK - 2):
                raise SystemExit('腕墊有面超出皮革區塊')
            lp[uvl].uv = ((ST.AT['grain'][0] + u) / ST.SIZE, 1 - (ST.AT['grain'][1] + v) / ST.SIZE)


for left in LEFTS:
    def at(x, y, h=0.0, left=left):
        return Vector((left + x, FRONT_Y - y, TOP + h))
    NX, NY = 6, 9
    for j in range(NY):                                                      # 頂面分格，遮蔽頂點色才有層次
        for i in range(NX):
            q = [(KC.W * (i + a) / NX, KC.D * (j + b) / NY) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))]
            textured([at(*c) for c in q], [KC.uv(*c) for c in q], Z)
    for _, x, y, w, h, _ in KC.keys():
        keycap(at, x, y, w, h)
    for x, y in KC.screws():
        ed.loft(stack(at(x, y), X, Y, Z, [(0.0, circle(0.0027, 12)), (0.0006, circle(0.0027, 12)), (0.0009, circle(0.0021, 12))]), 'metal', smooth=False, caps=(False, True))
    bx, by, br = KC.BALL                                                     # 軌跡球：斜面外環、金屬細圈、球面
    o = at(bx, by)
    ed.loft(stack(o, X, Y, Z, [(0.0, circle(br, 40)), (0.0034, circle(br - 0.0006, 40)), (0.0046, circle(br - 0.0022, 40)), (0.0040, circle(br - 0.0062, 40))]), 'bezel', caps=(False, False))
    ed.loft(stack(o, X, Y, Z, [(0.0040, circle(br - 0.0062, 40)), (0.0043, circle(br - 0.0070, 40)), (0.0010, circle(br - 0.0086, 40))]), 'metal', caps=(False, False), smooth=False)
    R, sink = 0.0268, 0.0135
    a0 = math.acos((sink + 0.0010) / R)
    ed.loft(stack(o, X, Y, Z, [(R * math.cos(a) - sink, circle(R * math.sin(a), 40)) for a in (a0 * (1 - k / 8) + 0.03 * k / 8 for k in range(9))]), 'knob', caps=(False, True))
    rx, ry, hx, hy, rh = KC.REST                                             # 腕墊：前緣較低、後緣較高的軟墊
    rings = []
    for k in range(19):
        t = math.sin(math.pi / 2 * (-1 + 2 * k / 18)) * 0.9985
        s = (1 - abs(t) ** 5) ** (1 / 5)
        ring = []
        for m in range(15):
            a = math.pi * m / 14
            cy, cz = math.copysign(abs(math.cos(a)) ** 0.55, math.cos(a)), math.sin(a) ** 0.55
            ring.append(at(rx + t * hx, ry + cy * hy * (0.90 + 0.10 * s), cz * rh * s * (0.86 + 0.14 * cy)))
        rings.append(ring + [at(rx + t * hx, ry - hy * 0.5, -0.0005), at(rx + t * hx, ry + hy * 0.5, -0.0005)])
    before = set(bm.faces)
    ed.loft(rings, 'seat', caps=(True, True))
    bm.normal_update()
    new = [f for f in bm.faces if f not in before]
    under = [f for f in new if f.normal.z < -0.5]                            # 貼著面板的底面不用
    leather([f for f in new if f not in under])
    bmesh.ops.delete(bm, geom=under, context='FACES')

# ---------------------------------------------------------------------------
# 4. 檯面分割縫與快拆螺絲：只放在檯面淨空處
# ---------------------------------------------------------------------------
def clear(x, y, r=0.0):
    return all((lambda h: h is not None and abs(h.z - PED_Z) < 0.0003)(desk.ray_cast(Vector((x + dx, y + dy, PED_Z + 0.4)), -Z)[0])
               for dx, dy in ((0, 0), (r, 0), (-r, 0), (0, r), (0, -r)))


seams = 0
for (x0, y0), (x1, y1) in (((-0.288, 32.256), (0.288, 32.256)), ((-0.288, 31.773), (0.288, 31.773)), ((-0.1395, 31.7745), (-0.1395, 32.2545)), ((0.1395, 31.7745), (0.1395, 32.2545))):
    a, b = Vector((x0, y0, PED_Z)), Vector((x1, y1, PED_Z))
    along = (b - a).normalized()
    side = along.cross(Z)
    n = round((b - a).length / 0.004)
    ok = [clear(*(a.lerp(b, (k + 0.5) / n)).xy, 0.003) for k in range(n)]
    if not all(ok):
        raise SystemExit(f'分割縫 {(x0, y0)}～{(x1, y1)} 碰到零件')
    parts = math.ceil((b - a).length / 0.05)
    for k in range(parts):
        p, q = a.lerp(b, k / parts), a.lerp(b, (k + 1) / parts)
        for o0, o1, h0, h1, swatch in ((-0.0016, -0.0007, 0.0001, 0.0006, 'panel'), (-0.0007, 0.0007, 0.0002, 0.0002, 'black'), (0.0007, 0.0016, 0.0006, 0.0001, 'panel')):
            textured([p + side * o0 + Z * h0, q + side * o0 + Z * h0, q + side * o1 + Z * h1, p + side * o1 + Z * h1], [swatch_uv(swatch)] * 4, Z)
            seams += 1
bolts = 0
for x in (-0.279, -0.152, -0.128, 0.128, 0.152, 0.279):
    for y in (32.244, 31.785):
        if not clear(x, y, 0.007):
            continue
        o, turn = Vector((x, y, PED_Z)), math.radians(35 if bolts % 2 else -20)
        u, v = X * math.cos(turn) + Y * math.sin(turn), Y * math.cos(turn) - X * math.sin(turn)
        ed.loft(stack(o, u, v, Z, [(0.0, circle(0.0050, 16)), (0.0007, circle(0.0050, 16)), (0.0010, circle(0.0043, 16))]), 'metal', smooth=False, caps=(False, True))
        ed.loft(stack(o, u, v, Z, [(0.0010, rrect(0.0034, 0.0006, 0.0002, 1)), (0.0012, rrect(0.0034, 0.0006, 0.0002, 1))]), 'black', smooth=False, caps=(False, True))
        bolts += 1
print(f'[v51] 分割縫 {seams} 面、快拆螺絲 {bolts} 顆')
ed.finish()
fresh = {'Pedestal': set(range(first, len(ob.data.polygons)))}
bpy.context.view_layer.update()
new_tree = BVHTree.FromPolygons([ob.matrix_world @ v.co for v in ob.data.vertices], [list(p.vertices) for p in ob.data.polygons if p.index >= first])
for other in NAMES:
    if other not in ('Pedestal', 'Windshield') and new_tree.overlap(tree_of([other])):
        raise SystemExit(f'新零件與 {other} 重疊')
check = tree_of(['Pedestal'])                                                # 頂面不得再有破洞
for left in LEFTS:
    for i in range(1, 135):
        for j in range(1, 210):
            hit = check.ray_cast(Vector((left + i * 0.002, FRONT_Y - j * 0.002, 5.3)), -Z)[0]
            if hit is None or hit.z < TOP - 0.0005:
                raise SystemExit(f'KCCU 頂面破洞：{hit}')
print('[v51] 重疊與破洞檢查通過')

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


for name, new in fresh.items():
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
    print(f'[v51] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')
print(f'[v51] 座艙合計 {START} → {sum(tris(OBJ[PREFIX + n]) for n in NAMES)} 三角面')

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


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v50_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = KC.build(FONT_DIR, TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v50_BaseColor': (base, False), 'T_SLX_Cockpit_v50_ORM': (orm, True), 'T_SLX_Cockpit_v50_Emissive': (emis, False)})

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
print('[v51] 完成', DST_BLEND, DST_GLB)
