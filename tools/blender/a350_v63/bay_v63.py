# A350-1000 v63：把貼在蒙皮外的輪艙暗面，換成有深度的輪艙。
#
# - cut_hatch：沿開口矩形切開蒙皮，開口內的面拆成獨立的蓋板物件；收輪時由遊戲顯示，外觀與切開前相同。
# - make_bay：從切口邊緣往上做側壁、頂面、隔框、縱樑、管線與設備盒，單一材質，明暗與配色都用頂點色。
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

TOL = 1e-4
RIM_SHADE = 0.12


def bvh(obj):
    return BVHTree.FromPolygons([obj.matrix_world @ v.co for v in obj.data.vertices],
                                [tuple(p.vertices) for p in obj.data.polygons])


def cut_hatch(obj, name, rect, z_max):
    """rect＝(x0, x1, y0, y1)，世界座標。回傳蓋板物件與切口邊緣的線段（世界座標）。"""
    x0, x1, y0, y1 = rect
    me, mw = obj.data, obj.matrix_world
    if any(abs(mw[i][j] - (i == j)) > 1e-6 for i in range(3) for j in range(3)):
        raise SystemExit(f'{obj.name} 有旋轉或縮放，切割平面需另外換算')
    off = mw.translation
    # 切割會改變頂點法線的計算結果，先記下每個角點的法線，切完寫回
    n = np.zeros(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', n)
    me.attributes.new('keep_normal', 'FLOAT_VECTOR', 'CORNER').data.foreach_set('vector', n)

    bm = bmesh.new()
    bm.from_mesh(me)

    def near(f):
        ps = [v.co + off for v in f.verts]
        return (min(p.z for p in ps) < z_max and f.normal.z < 0
                and max(p.x for p in ps) > x0 - TOL and min(p.x for p in ps) < x1 + TOL
                and max(p.y for p in ps) > y0 - TOL and min(p.y for p in ps) < y1 + TOL)

    for co, no in (((x0, 0, 0), (1, 0, 0)), ((x1, 0, 0), (1, 0, 0)), ((0, y0, 0), (0, 1, 0)), ((0, y1, 0), (0, 1, 0))):
        faces = [f for f in bm.faces if near(f)]
        geom = faces + list({e for f in faces for e in f.edges}) + list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(bm, geom=geom, dist=TOL, plane_co=Vector(co) - off, plane_no=no)
    tag = bm.faces.layers.int.new('is_hatch')
    area = 0.0
    for f in bm.faces:
        c = f.calc_center_median() + off
        if near(f) and x0 < c.x < x1 and y0 < c.y < y1:
            f[tag] = 1
            area += f.calc_area() * abs(f.normal.z)
    if abs(area - (x1 - x0) * (y1 - y0)) > 0.002 * area:
        raise SystemExit(f'{name} 切下的投影面積 {area:.3f} m²，與開口不符')
    rim = [tuple(v.co + off for v in e.verts) for e in bm.edges
           if len(e.link_faces) == 2 and e.link_faces[0][tag] != e.link_faces[1][tag]]
    bm.to_mesh(me)
    bm.free()

    part = me.copy()
    part.name = name
    for mesh, keep in ((me, 0), (part, 1)):
        bm = bmesh.new()
        bm.from_mesh(mesh)
        layer = bm.faces.layers.int['is_hatch']
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[layer] != keep], context='FACES')
        bm.to_mesh(mesh)
        bm.free()
        mesh.attributes.remove(mesh.attributes['is_hatch'])
        k = np.zeros(len(mesh.loops) * 3, np.float32)
        mesh.attributes['keep_normal'].data.foreach_get('vector', k)
        mesh.attributes.remove(mesh.attributes['keep_normal'])
        k = k.reshape(-1, 3)
        k /= np.maximum(np.linalg.norm(k, axis=1, keepdims=True), 1e-9)
        mesh.normals_split_custom_set(k)
        mesh.update()
    hatch = bpy.data.objects.new(name, part)
    for c in obj.users_collection:
        c.objects.link(hatch)
    hatch.parent = obj.parent
    hatch.matrix_world = mw
    return hatch, rim


class Bay:
    """輪艙網格：每個面各自有頂點，平面著色；頂點色＝零件配色 × 該高度的明暗。"""

    PAINT, PIPE, HOSE, BOX = (1.0, 1.0, 0.96), (0.62, 0.64, 0.66), (0.10, 0.10, 0.11), (0.55, 0.60, 0.62)

    def __init__(self, z_open, z_top):
        self.v, self.f, self.c = [], [], []
        self.z0, self.z1 = z_open, z_top

    def shade(self, p, gain):
        # 遊戲的環境光不計遮蔽，艙內越深越暗要自己表現
        t = min(1.0, max(0.0, (p.z - self.z0) / (self.z1 - self.z0)))
        return gain * (0.42 - 0.27 * t ** 0.7)

    def quad(self, pts, toward, tint=PAINT, gain=1.0):
        pts = [Vector(p) for p in pts]
        nor = (pts[1] - pts[0]).cross(pts[2] - pts[0])
        if nor.dot(Vector(toward)) < 0:
            pts = pts[::-1]
        b = len(self.v)
        self.v += pts
        self.f.append(tuple(range(b, b + len(pts))))
        for p in pts:
            s = self.shade(p, gain)
            self.c.append(tuple(k * s for k in tint) + (1.0,))

    def box(self, lo, hi, tint=PAINT, gain=1.0, skip=()):
        (ax, ay, az), (bx, by, bz) = lo, hi
        for key, pts, nor in (
                ('-x', [(ax, ay, az), (ax, by, az), (ax, by, bz), (ax, ay, bz)], (-1, 0, 0)),
                ('+x', [(bx, ay, az), (bx, by, az), (bx, by, bz), (bx, ay, bz)], (1, 0, 0)),
                ('-y', [(ax, ay, az), (bx, ay, az), (bx, ay, bz), (ax, ay, bz)], (0, -1, 0)),
                ('+y', [(ax, by, az), (bx, by, az), (bx, by, bz), (ax, by, bz)], (0, 1, 0)),
                ('-z', [(ax, ay, az), (bx, ay, az), (bx, by, az), (ax, by, az)], (0, 0, -1))):
            if key not in skip:
                self.quad(pts, nor, tint, gain)

    def tube(self, path, r, tint, gain=1.2, n=6):
        path = [Vector(p) for p in path]
        rings = []
        for i, p in enumerate(path):
            d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((0, 1, 0))
            u = ref.cross(d).normalized()
            w = d.cross(u)
            rings.append([p + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * r for k in range(n)])
        for i in range(len(rings) - 1):
            for k in range(n):
                q = [rings[i][k], rings[i][(k + 1) % n], rings[i + 1][(k + 1) % n], rings[i + 1][k]]
                self.quad(q, sum(q, Vector()) / 4 - (path[i] + path[i + 1]) / 2, tint, gain)

    def write(self, obj, mat):
        me = bpy.data.meshes.new(obj.name)
        inv = obj.matrix_world.inverted()
        me.from_pydata([inv @ p for p in self.v], [], self.f)
        col = me.color_attributes.new('BayShade', 'BYTE_COLOR', 'CORNER')
        order = [i for f in me.polygons for i in f.vertices]
        for k, i in enumerate(order):
            col.data[k].color = self.c[i]
        me.color_attributes.active_color = col
        me.materials.append(mat)
        old, obj.data = obj.data, me
        bpy.data.meshes.remove(old)
        return sum(len(f) - 2 for f in self.f)


def make_bay(obj, mat, rim, rect, xs, ceiling, frames, extras):
    """xs：頂面沿 x 的取樣；ceiling(x)：頂面高度；frames：隔框的 y；extras(bay)：加管線與設備。"""
    x0, x1, y0, y1 = rect
    mid = Vector(((x0 + x1) / 2, (y0 + y1) / 2, 0))
    z_open = min(min(a.z, b.z) for a, b in rim)
    bay = Bay(z_open, max(ceiling(x) for x in xs))
    for a, b in rim:                                   # 側壁：由切口邊緣往上，頂端略高於頂面以免漏縫
        ta, tb = (Vector((p.x, p.y, ceiling(p.x) + 0.02)) for p in (a, b))
        ma, mb = a.lerp(ta, 0.35), b.lerp(tb, 0.35)
        out = mid - Vector(((a.x + b.x) / 2, (a.y + b.y) / 2, 0))
        toward = Vector((out.x, 0, 0)) if abs(a.x - b.x) < TOL * 5 else Vector((0, out.y, 0))
        bay.quad([a, b, mb, ma], toward, gain=0.85)
        bay.quad([ma, mb, tb, ta], toward, gain=0.85)
    ys = [y0, y0 + 0.4, y1 - 0.4, y1]
    for i in range(len(xs) - 1):                       # 頂面
        a, b = xs[i], xs[i + 1]
        for j in range(3):
            bay.quad([(a, ys[j], ceiling(a)), (b, ys[j], ceiling(b)), (b, ys[j + 1], ceiling(b)), (a, ys[j + 1], ceiling(a))],
                     (0, 0, -1), gain=0.8)
    for y in frames:                                   # 隔框：貼著頂面的橫樑，兩端接側壁直樑
        for i in range(len(xs) - 1):
            a, b = xs[i], xs[i + 1]
            za, zb = ceiling(a), ceiling(b)
            for s in (-1, 1):
                bay.quad([(a, y + s * .022, za - .13), (b, y + s * .022, zb - .13), (b, y + s * .022, zb), (a, y + s * .022, za)], (0, s, 0), gain=1.1)
            bay.quad([(a, y - .035, za - .13), (b, y - .035, zb - .13), (b, y + .035, zb - .13), (a, y + .035, za - .13)], (0, 0, -1), gain=1.7)
        for x, s in ((x0, 1), (x1, -1)):
            zb = max(max(a.z, b.z) for a, b in rim if abs(a.x - x) < 1e-3 and abs(b.x - x) < 1e-3) + 0.06
            lo, hi = sorted((x, x + s * .06))
            if ceiling(x) - zb > 0.1:
                bay.box((lo, y - .03, zb), (hi, y + .03, ceiling(x)), gain=1.5)
    extras(bay)
    return bay.write(obj, mat)


def dress_door_rim(obj):
    """艙門四周的窄邊改用外側漆色並以頂點色壓暗，當作密封邊：原本是淺灰，關上後在開口旁露出一條白線。"""
    me = obj.data
    names = [m.name for m in me.materials]
    gold, grey = names.index('M_SLX_EarthGold'), names.index('M_SLX_WingGrey')
    key = lambda v: tuple(round(c * 1e4) for c in me.vertices[v].co)      # 有些艙門的頂點沒有共用，以座標比對
    outer = {key(v) for p in me.polygons if p.material_index == gold for v in p.vertices}
    hit = [p for p in me.polygons if p.material_index == grey and sum(key(v) in outer for v in p.vertices) >= 2]
    if not hit:
        raise SystemExit(f'{obj.name} 找不到艙門窄邊')
    col = me.color_attributes.get('Weathering')
    if col is None:                                    # 前輪艙門原本沒有頂點色
        col = me.color_attributes.new('Weathering', 'BYTE_COLOR', 'CORNER')
        for c in col.data:
            c.color = (1, 1, 1, 1)
        me.color_attributes.active_color = col
    for p in hit:
        p.material_index = gold
        for i in p.loop_indices:
            col.data[i].color = (RIM_SHADE, RIM_SHADE, RIM_SHADE, 1)
    return len(hit)
