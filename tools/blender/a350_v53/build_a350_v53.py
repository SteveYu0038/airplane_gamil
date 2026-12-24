# A350-1000 v53（精細化 F59）：後艙壁、座艙門與設備面板。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v53.py -- <參數>）：
#   python -I build_a350_v53.py <v52 .blend> <輸出 v53 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#   貼圖資料夾要有 v52 的 T_SLX_Cockpit_v52_* 與 T_SLX_Cockpit_Ovhd_v45_*；字型資料夾要有 Inter-SemiBold.otf（SIL OFL 1.1，只烘進貼圖）
#
# 以 v52 為底，外觀不動：
#   1. 後艙壁原本是單色；比照兩側內壁，飾條以下改深灰布紋、以上改淺灰皮革紋，飾條接續側牆高度，加分割壓條。
#   2. 座艙門加金屬踢板；儲物櫃、滅火器、手電筒、檢修蓋板與門加標示牌。
#   3. 中央台單色面改用烤漆；儀表板與中央台設備面板的底色由藍灰改為與烤漆同色相。
# 分割位置、踢板與標示文字為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import random
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), 'a350_v49')]
import aft_v53 as AF  # noqa: E402
import lining_v49 as LN  # noqa: E402
DV = AF.DV
CT = DV.KC.CT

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
# 1. 後艙壁：在飾條高度切開，換上兩種內襯紋理
# ---------------------------------------------------------------------------
RAIL_Z = 5.262                                              # 側牆窗下飾條接到後艙壁的高度
ob = OBJ[PREFIX + 'Floor_Walls']
mw, inv = ob.matrix_world.copy(), ob.matrix_world.inverted()
if any(abs(mw[i][j] - (i == j)) > 1e-5 for i in range(3) for j in range(3)):
    raise SystemExit('Floor_Walls 帶有旋轉或縮放')
bm = bmesh.new()
bm.from_mesh(ob.data)
uvl = bm.loops.layers.uv.active
mat = ob.data.polygons[0].material_index


def aft(f):
    return swatch_of(f.loops[0][uvl].uv) == 'trim' and all((mw @ v.co).y < 30.13 for v in f.verts)


def on_wall(f):
    return all(30.03 < (mw @ v.co).y < 30.0572 for v in f.verts) and abs(f.normal.y) > 0.9


wall = [f for f in bm.faces if aft(f) and on_wall(f)]
bmesh.ops.bisect_plane(bm, geom=list({g for f in wall for g in (f, *f.edges, *f.verts)}), dist=1e-4,
                       plane_co=inv @ Vector((0, 0, RAIL_Z)), plane_no=(0, 0, 1))
bm.normal_update()
CELL = 0.15
for axis in (0, 2):                                         # 門板等大面先沿分塊界線切開
    for k in range(-19, 50):
        geom = {g for f in bm.faces if aft(f) and max((mw @ v.co)[axis] for v in f.verts) - min((mw @ v.co)[axis] for v in f.verts) > 0.15
                for g in (f, *f.edges, *f.verts)}
        if geom:
            bmesh.ops.bisect_plane(bm, geom=list(geom), dist=1e-4, plane_co=inv @ Vector([k * CELL if i == axis else 0.0 for i in range(3)]),
                                   plane_no=[1.0 if i == axis else 0.0 for i in range(3)])
            bm.normal_update()
room = (LN.BLOCK - 2 * LN.PAD) / LN.PPM
rnd, groups = random.Random(53), {}
for f in bm.faces:
    if not aft(f):
        continue
    c, axis = mw @ f.calc_center_median(), max(range(3), key=lambda k: abs(f.normal[k]))
    lower = on_wall(f) and c.z < RAIL_Z
    keep = [k for k in range(3) if k != axis]
    groups.setdefault(('lower' if lower else 'upper', axis, *(math.floor(c[k] / CELL) for k in keep)), []).append(f)
for (name, axis, *_), faces in groups.items():
    keep = [k for k in range(3) if k != axis]
    q = [[(mw @ v.co)[k] for k in keep] for f in faces for v in f.verts]
    lo, hi = ([fn(c[i] for c in q) for i in (0, 1)] for fn in (min, max))
    if max(h - l for l, h in zip(lo, hi)) > room:
        raise SystemExit(f'內襯分塊超出紋理範圍：{name} {lo} {hi}')
    off = [rnd.uniform(0, room - (h - l)) - l for l, h in zip(lo, hi)]
    for f in faces:
        for lp in f.loops:
            p = mw @ lp.vert.co
            u, v = (LN.AT[name][i] + LN.PAD + (p[keep[i]] + off[i]) * LN.PPM for i in (0, 1))
            lp[uvl].uv = (u / LN.SIZE, 1 - v / LN.SIZE)
print(f'[v53] 後艙壁內襯 {sum(map(len, groups.values()))} 面、{len(groups)} 塊')
write(ob, bm)

# ---------------------------------------------------------------------------
# 2. 接縫、飾條、踢板與標示牌
# ---------------------------------------------------------------------------
surface = tree_of(['Floor_Walls', 'Shell'])
flat = BVHTree.FromPolygons([mw @ v.co for v in ob.data.vertices], [list(p.vertices) for p in ob.data.polygons])
bm = bmesh.new()
bm.from_mesh(ob.data)
uvl, first = bm.loops.layers.uv.active, len(bm.faces)


def add(pts, uv, want):
    f = bm.faces.new([bm.verts.new(inv @ p) for p in pts])
    f.material_index, f.smooth = mat, False
    for k, lp in enumerate(f.loops):
        lp[uvl].uv = uv[k] if isinstance(uv, list) else uv
    f.normal_update()
    if f.normal.dot(want) < 0:
        f.normal_flip()
    return f


def bare(x, z):
    """這一點是不是露出的後艙壁（沒有櫃子、門、滅火器或側牆擋住）。"""
    hit = surface.ray_cast(Vector((x, 30.42, z)), -Y)[0]
    return hit.y if hit is not None and hit.y < 30.0572 else None


def sweep(a, b, prof, reach):
    """沿後艙壁直線掃掠截面；左右 reach 內有零件的地方中斷。a、b 為 (x, z)。"""
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    side = Vector((-d.y, d.x))
    n = math.ceil((b - a).length / 0.02)
    runs, run = [], []
    for k in range(n + 1):
        p = a.lerp(b, k / n)
        ys = [bare(*(p + side * s * reach)) for s in (-1, 0, 1)]
        if None in ys:
            if len(run) > 3:
                runs.append(run)
            run = []
        else:
            run.append((p, ys[1]))
    if len(run) > 3:
        runs.append(run)
    count = 0
    for run in runs:
        run = run[:-1:6] + [run[-1]]
        rings = [[Vector(((p + side * off).x, y + h, (p + side * off).y)) for off, h, _ in prof] for p, y in run]
        for p, q in zip(rings[:-1], rings[1:]):
            for k, (_, _, swatch) in enumerate(prof[:-1]):
                want = Y + Vector((side.x, 0, side.y)) * (0.0 if prof[k][1] == prof[k + 1][1] else (1.0 if prof[k][1] > prof[k + 1][1] else -1.0))
                add([p[k], p[k + 1], q[k + 1], q[k]], swatch_uv(swatch), want)
                count += 2
        for ring, sign in ((rings[0], -1), (rings[-1], 1)):                          # 端面
            add(ring, swatch_uv(prof[0][2]), Vector((d.x, 0, d.y)) * sign)
            count += len(ring) - 2
    print(f'[v53] {tuple(round(c, 2) for c in a)}～{tuple(round(c, 2) for c in b)}：{len(runs)} 段、{count} 三角面')
    if not runs:
        raise SystemExit('接縫整條被擋住')


RAIL = [(-0.0130, -0.0010, 'trim_dark'), (-0.0120, 0.0060, 'trim_dark'), (-0.0060, 0.0095, 'trim_dark'), (0.0060, 0.0095, 'trim_dark'),
        (0.0120, 0.0060, 'trim_dark'), (0.0130, -0.0010, None)]
# 立縫改用單色壓條：細溝在 2～3 m 外不到一個像素，會閃成虛線
STRIP = [(-0.0100, -0.0010, 'trim_dark'), (-0.0080, 0.0030, 'trim_dark'), (0.0080, 0.0030, 'trim_dark'), (0.0100, -0.0010, None)]
sweep((-2.70, RAIL_Z), (2.70, RAIL_Z), RAIL, 0.014)
for x in (-2.18, -0.53, 1.23, 2.30):
    sweep((x, 4.572), (x, RAIL_Z - 0.0125), STRIP, 0.012)
    sweep((x, RAIL_Z + 0.0125), (x, 6.62 - 0.0105), STRIP, 0.012)
sweep((-2.10, 6.62), (2.10, 6.62), STRIP, 0.012)
sweep((0.0, 6.6305), (0.0, 7.10), STRIP, 0.012)


def hang(x, z, up=Y):
    hit, normal, _, _ = flat.ray_cast(Vector((x, 30.42, z)), -Y)
    if hit is None or hit.y > 30.11 or abs(normal.y) < 0.98:
        raise SystemExit(f'({x}, {z}) 沒有平整的安裝面：{hit}')
    return hit.y


def plate(cx, cz, hx, hz, y, t, bevel, swatch):
    outer = [(-hx, -hz), (hx, -hz), (hx, hz), (-hx, hz)]
    lo = [Vector((cx + a, y - 0.0005, cz + b)) for a, b in outer]
    hi = [Vector((cx + a - math.copysign(bevel, a), y + t, cz + b - math.copysign(bevel, b))) for a, b in outer]
    for k in range(4):
        j = (k + 1) % 4
        mid = (lo[k] + lo[j]) / 2 - Vector((cx, y, cz))
        add([lo[k], lo[j], hi[j], hi[k]], swatch_uv(swatch), mid.normalized() + Y)
    return hi


# 座艙門踢板與八顆螺絲
KX, KZ, KH = 0.300, 4.545, 0.058
yk = max(hang(x, z) for x in (-0.29, 0.0, 0.29) for z in (KZ - 0.05, KZ, KZ + 0.05))
hi = plate(0.0, KZ, KX, KH, yk, 0.0018, 0.0012, 'metal')
for k in range(6):
    x0, x1 = (hi[0].x + (hi[1].x - hi[0].x) * i / 6 for i in (k, k + 1))
    add([Vector((x, yk + 0.0018, z)) for x, z in ((x0, hi[0].z), (x1, hi[0].z), (x1, hi[2].z), (x0, hi[2].z))], swatch_uv('metal'), Y)
for x in (-0.286, -0.095, 0.095, 0.286):
    for z in (KZ - KH + 0.012, KZ + KH - 0.012):
        ring = [[Vector((x + r * math.cos(math.pi * i / 6), yk + h, z + r * math.sin(math.pi * i / 6))) for i in range(12)]
                for r, h in ((0.0045, 0.0017), (0.0038, 0.0028))]
        for i in range(12):
            j = (i + 1) % 12
            add([ring[0][i], ring[0][j], ring[1][j], ring[1][i]], swatch_uv('trim_dark'), (ring[0][i] - Vector((x, yk, z))) + Y * 0.003)
        add(ring[1], swatch_uv('trim_dark'), Y)

SPOTS = [(-1.42, 6.045), (-0.90, 6.045), (-1.42, 5.605), (-0.90, 5.605), (-1.42, 5.165), (-0.90, 5.165), (1.36, 5.385), (1.36, 5.775), (1.86, 5.715), (0.0, 5.45)]
for k, (x, z) in enumerate(SPOTS):
    ys = [hang(x + a * AF.W / 2, z + b * AF.H / 2) for a in (-1, 0, 1) for b in (-1, 1)]
    if max(ys) - min(ys) > 0.0015:
        raise SystemExit(f'標示牌 {AF.LABELS[k]} 的安裝面不平：{ys}')
    y = max(ys) + 0.0008
    # 從機頭方向回頭看，畫面右方是 −x
    add([Vector((x + (0.5 - a) * AF.W, y, z + (b - 0.5) * AF.H)) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))],
        [AF.label_uv(k, a, b) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))], Y)
write(ob, bm)
FRESH = {'Floor_Walls': range(first, len(ob.data.polygons))}
bpy.context.view_layer.update()

# ---------------------------------------------------------------------------
# 3. 中央台單色面改用烤漆（圖樣有固定週期，貼圖座標依世界座標對齊）
# ---------------------------------------------------------------------------
ped = OBJ[PREFIX + 'Pedestal']
layer = ped.data.uv_layers.active.data
(bx, by, size, _), ppm, period = DV.PAINT, DV.PAINT_PPM, DV.PAINT_PERIOD
step, painted, wide = period / ppm, 0, 0
for poly in ped.data.polygons:
    if swatch_of(layer[poly.loop_start].uv) != 'panel':
        continue
    axis = max(range(3), key=lambda k: abs(poly.normal[k]))
    q = [[(ped.matrix_world @ ped.data.vertices[i].co)[k] for k in range(3) if k != axis] for i in poly.vertices]
    org = [math.floor(min(c[i] for c in q) / step + 1e-4) * step for i in (0, 1)]
    if max(max(c[i] for c in q) - org[i] for i in (0, 1)) * ppm > size - 2 * DV.PAD:
        wide += 1
        continue
    for li, c in zip(poly.loop_indices, q):
        layer[li].uv = ((bx + DV.PAD + (c[0] - org[0]) * ppm) / DV.SIZE, 1 - (by + DV.PAD + (c[1] - org[1]) * ppm) / DV.SIZE)
    painted += 1
print(f'[v53] 中央台烤漆 {painted} 面（過大略過 {wide}）')

# ---------------------------------------------------------------------------
# 4. 環境遮蔽頂點色（算法與 v25 相同）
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
    print(f'[v53] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')
now = {n: tris(OBJ[PREFIX + n]) for n in NAMES}
print('[v53] 面數變動', {n: (COUNT[n], now[n]) for n in NAMES if COUNT[n] != now[n]})
print(f'[v53] 座艙合計 {sum(COUNT.values())} → {sum(now.values())} 三角面')


# ---------------------------------------------------------------------------
# 5. 貼圖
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


old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v52_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis, ovhd = AF.build(FONT_DIR, TEX_DIR, *old, os.path.join(TEX_DIR, 'T_SLX_Cockpit_Ovhd_v45_BaseColor.png'))
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v52_BaseColor': (base, False), 'T_SLX_Cockpit_v52_ORM': (orm, True), 'T_SLX_Cockpit_v52_Emissive': (emis, False)})
swap_images('M_SLX_Cockpit_Ovhd_v08', {'T_SLX_Cockpit_Ovhd_v45_BaseColor': (ovhd, False)})

# ── 6. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v53] 完成', DST_BLEND, DST_GLB)
