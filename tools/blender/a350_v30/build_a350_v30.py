# A350-1000 v30（精細化 F33）：風扇螺旋標記、翼尖星標、機鼻探針。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v30.py -- <參數>）：
#   python -I build_a350_v30.py <v29 .blend> <輸出 v30 .blend> <貼圖資料夾> <輸出 .glb>
#
# 1. 風扇整流罩的白色螺旋標記沿用 v01 的小尺寸，v06 重建發動機後埋在整流罩內 4～19 cm，看不到。改為沿新外形重建。
# 2. 翼尖星標沿用 v01 的平面位置，懸空在小翼外側 14～38 cm。改為貼在小翼外側面。
# 3. 機鼻的皮托管與攻角感測器原本是直筒與方塊，重建為有底板、後掠支柱、錐形管身的外形；位置沿用 v02（推估，需驗證）。
# 節點名稱、樞軸與貼圖不變。
import math
import os
import sys

import bpy
import bmesh  # 需先載入 bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
P = 'SLX_A350_'
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects


def tree(name):
    ob = OBJ[P + name]
    return BVHTree.FromPolygons([ob.matrix_world @ v.co for v in ob.data.vertices], [p.vertices[:] for p in ob.data.polygons])


class Builder:
    """世界座標的面集合，最後寫回既有物件。"""

    def __init__(self):
        self.v, self.f, self.m = [], [], []

    def ring(self, pts):
        b = len(self.v)
        self.v += [Vector(p) for p in pts]
        return list(range(b, b + len(pts)))

    def face(self, idx, mat=0):
        self.f.append(tuple(idx))
        self.m.append(mat)

    def skin(self, rings, mat=0, closed=True, cap0=False, cap1=False):
        n = len(rings[0])
        for a, b in zip(rings, rings[1:]):
            for k in range(n if closed else n - 1):
                self.face((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]), mat)
        if cap0:
            self.face(rings[0][::-1], mat)
        if cap1:
            self.face(rings[-1], mat)

    def write(self, name, materials, sharp_deg):
        ob = OBJ[P + name]
        me = ob.data
        inv = ob.matrix_world.inverted()
        me.clear_geometry()
        me.materials.clear()
        for m in materials:
            me.materials.append(bpy.data.materials[m])
        me.from_pydata([inv @ p for p in self.v], [], self.f)
        for poly, m in zip(me.polygons, self.m):
            poly.material_index = m
            poly.use_smooth = True
        me.set_sharp_from_angle(angle=math.radians(sharp_deg))
        me.validate()
        me.update()
        print(f'[v30] {name}：{len(me.polygons)} 面')


# ---------------------------------------------------------------------------
# 1. 風扇整流罩螺旋標記
# ---------------------------------------------------------------------------
TURN, SEG, ACROSS, LIFT = math.radians(300), 72, 4, 0.0025
for side in 'LR':
    pivot = OBJ[f'SLX_EngineFan_{side}_Pivot'].matrix_world.translation
    spinner = OBJ[f'{P}Engine6_Spinner_{side}']
    prof = {}
    for v in spinner.data.vertices:
        p = spinner.matrix_world @ v.co
        prof[round(math.hypot(p.x - pivot.x, p.z - pivot.z), 4)] = p.y
    prof = sorted((r, y) for r, y in prof.items() if y > pivot.y - 0.05)

    def nose_y(r):
        for (r0, y0), (r1, y1) in zip(prof, prof[1:]):
            if r <= r1:
                return y0 + (y1 - y0) * (r - r0) / (r1 - r0)
        return prof[-1][1]

    def on_spinner(r, a):
        d = 0.004
        slope = (nose_y(r + d) - nose_y(max(0.0, r - d))) / (d + min(r, d))
        n = Vector((-slope * math.cos(a), 1.0, -slope * math.sin(a))).normalized()
        return Vector((pivot.x + r * math.cos(a), nose_y(r), pivot.z + r * math.sin(a))) + n * LIFT

    b = Builder()
    rings = []
    for i in range(SEG + 1):
        t = i / SEG
        a = TURN * t
        mid = 0.10 + 0.30 * t ** 0.85                     # 由中心往外繞的半徑
        half = 0.052 * math.sin(math.pi * min(1.0, 0.12 + 0.88 * t)) ** 0.7 + 0.002
        rings.append(b.ring([on_spinner(mid + half * (2 * k / ACROSS - 1), a) for k in range(ACROSS + 1)]))
    b.skin(rings, closed=False)
    b.write(f'SpinnerSpiral_{side}', ['M_SLX_PearlWhite'], 60)
    me = OBJ[f'{P}SpinnerSpiral_{side}'].data
    if sum(p.normal.y * p.area for p in me.polygons) < 0:  # 樞軸沒有旋轉，本地 y 即機頭方向
        me.flip_normals()
    surf = tree(f'Engine6_Spinner_{side}')
    gaps = []
    for v in b.v:
        hit, n, _, _ = surf.find_nearest(v)
        gaps.append((v - hit).length * (1 if v.y >= hit.y - 1e-6 else -1))
    print(f'[v30] SpinnerSpiral_{side}：離整流罩 {min(gaps) * 1000:.1f}～{max(gaps) * 1000:.1f} mm')
    if min(gaps) < 0.0003:
        raise SystemExit('螺旋標記陷入整流罩')

# ---------------------------------------------------------------------------
# 2. 翼尖星標
# ---------------------------------------------------------------------------
STAR_Y, STAR_Z = -13.42, 8.42                              # 小翼外側面中央
for side, sx in (('L', -1), ('R', 1)):
    ob = OBJ[f'{P}Winglet_Star_{side}']
    surf = tree(f'Winglet_{side}')
    M, inv = ob.matrix_world.copy(), ob.matrix_world.inverted()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    q = [M @ v.co for v in bm.verts]
    cy, cz = (sum(getattr(p, a) for p in q) / len(q) for a in 'yz')
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)
    # 先由外側水平打到小翼，取得中心切平面，再把各點沿法線投影到表面
    hit, n, _, _ = surf.ray_cast(Vector((sx * 40, STAR_Y, STAR_Z)), Vector((-sx, 0, 0)))
    if hit is None:
        raise SystemExit('星標位置不在小翼上')
    n = n if n.x * sx > 0 else -n
    aft = Vector((0, 1, 0))
    aft = (aft - n * aft.dot(n)).normalized()
    up = n.cross(aft) * (1 if n.cross(aft).z > 0 else -1)
    gap = []
    for v in bm.verts:
        p = M @ v.co
        start = hit + aft * (p.y - cy) + up * (p.z - cz) + n * 0.5
        h, hn, _, _ = surf.ray_cast(start, -n)
        if h is None:
            raise SystemExit('星標超出小翼')
        gap.append((p - h).length)
        v.co = inv @ (h + n * 0.004)
    bm.normal_update()
    if sum((M.to_3x3() @ f.normal).dot(n) for f in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    print(f'[v30] Winglet_Star_{side}：移動 {min(gap) * 100:.0f}～{max(gap) * 100:.0f} cm，貼在小翼外側面')

# ---------------------------------------------------------------------------
# 3. 皮托管與攻角感測器
# ---------------------------------------------------------------------------
fus = tree('Fuselage')
PITOTS = ((31.05, 4.62, 0.24), (30.80, 4.30, 0.24), (31.25, 3.98, 0.22))   # y、z、管長，沿用 v02
VANE = (31.75, 4.25)
b = Builder()


def surface(y, z, sx):
    hit, n, _, _ = fus.ray_cast(Vector((sx * 5, y, z)), Vector((-sx, 0, 0)))
    return hit, (n if n.x * sx > 0 else -n)


def hug(p, n, lift):
    """沿法線貼回機身，再抬高 lift。"""
    h, _, _, _ = fus.ray_cast(p + n * 0.2, -n)
    return h + n * lift


def plate(c, n, fwd, side, ra, rb, lift, mat, n_seg=20):
    """貼合機身的橢圓底板，邊緣倒角。"""
    def loop(s, h):
        return b.ring([hug(c + fwd * (math.cos(2 * math.pi * k / n_seg) * ra * s) + side * (math.sin(2 * math.pi * k / n_seg) * rb * s), n, h) for k in range(n_seg)])
    b.skin([loop(1.0, -0.002), loop(0.97, lift * 0.7), loop(0.88, lift)], mat, cap1=True)


def tube(p0, axis, stations, mat, n_seg=14):
    """旋轉體：stations 為（沿軸距離, 半徑）。"""
    u = axis.cross(Vector((0, 0, 1))).normalized()
    w = axis.cross(u)
    b.skin([b.ring([p0 + axis * d + (u * math.cos(2 * math.pi * k / n_seg) + w * math.sin(2 * math.pi * k / n_seg)) * r for k in range(n_seg)]) for d, r in stations], mat, cap0=True, cap1=True)


def blade(root, tip, fwd, thick_dir, chord0, chord1, t0, t1, mat, cap=True):
    """流線斷面的支柱或葉片。"""
    shape = [(0.5, 0.0), (0.38, 0.75), (0.12, 1.0), (-0.2, 0.75), (-0.5, 0.08), (-0.5, -0.08), (-0.2, -0.75), (0.12, -1.0), (0.38, -0.75)]
    rings = []
    for s in (0.0, 0.34, 0.67, 1.0):
        c, ch, th = root.lerp(tip, s), chord0 + (chord1 - chord0) * s, t0 + (t1 - t0) * s
        rings.append(b.ring([c + fwd * (x * ch) + thick_dir * (y * th / 2) for x, y in shape]))
    b.skin(rings, mat, cap1=cap)


METAL, TIP = 0, 1
for sx in (-1, 1):
    for y, z, length in PITOTS:
        c, n = surface(y, z, sx)
        fwd = (Vector((0, 1, 0)) - n * n.y).normalized()
        up = n.cross(fwd)
        plate(c, n, fwd, up, 0.075, 0.034, 0.006, METAL)
        head = c + n * 0.105 + Vector((0, 0.045, 0))       # 支柱前掠，管身與機身軸平行
        blade(c - n * 0.002, head, fwd, up, 0.085, 0.055, 0.022, 0.016, METAL)
        ax = Vector((0, 1, 0))
        tube(head, ax, [(-0.045, 0.004), (-0.035, 0.010), (-0.012, 0.0135), (0.05, 0.0135), (0.07, 0.0115), (length - 0.02, 0.0105)], METAL)
        tube(head, ax, [(length - 0.02, 0.0108), (length - 0.004, 0.0092), (length, 0.0078), (length - 0.012, 0.0055)], TIP)
    c, n = surface(*VANE, sx)
    fwd = (Vector((0, 1, 0)) - n * n.y).normalized()
    up = n.cross(fwd)
    plate(c, n, fwd, up, 0.062, 0.062, 0.005, METAL, 28)
    plate(c, n, fwd, up, 0.026, 0.026, 0.010, TIP, 18)
    blade(c + n * 0.004, c + n * 0.105 - fwd * 0.030, fwd, up, 0.080, 0.042, 0.014, 0.006, METAL)
b.write('Nose_Probes_Wipers', ['M_SLX_Titanium', 'M_SLX_ChromeLip'], 40)
# 每個零件各自封閉，統一把面朝外
bm = bmesh.new()
me = OBJ[f'{P}Nose_Probes_Wipers'].data
bm.from_mesh(me)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
bm.to_mesh(me)
bm.free()
bpy.context.view_layer.update()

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
print('[v30] 完成', DST_BLEND, DST_GLB)
