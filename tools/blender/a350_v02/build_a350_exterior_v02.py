# A350-1000 外觀 v02（F1＋F2）：機身與機鼻重建、六片風擋、機翼／尾翼翼型與操縱面分件、
# 文字改烘焙進 4096² 貼圖（晨星航空塗裝，沿用 v01 塗裝設計）。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_exterior_v02.py -- <參數>）：
#   python -I build_a350_exterior_v02.py <v01 .blend> <v01 T_SLX_Fuselage_BaseColor.png> <輸出 v02 .blend> <貼圖輸出資料夾> <輸出 .glb> <字型資料夾>
#   - v01 機身底色貼圖只用來取樣塗裝色塊位置
#   - v02 貼圖寫到 <貼圖輸出資料夾>；v01 沿用的貼圖若在該資料夾內有同名檔，改參照該檔
#   - Blender 檔內的貼圖一律存為相對路徑
#   - 字型（SIL OFL 1.1，只用來把文字繪進貼圖，不隨遊戲發佈）：
#     CormorantGaramond-600/700.ttf、NotoSerifTC-700.ttf、NotoSerifTC-latin-600.ttf
#   - 保留所有綁定名稱：STARLUX_A350_1000_Root、SLX_*_Pivot、Ref_*、FX_SLX_*（v01 遊戲端綁定不變）
# 外形、翼型與操縱面分區為依公開尺寸與 v01 模型推估的視覺設計，非 Airbus 官方圖面（需驗證）。
import math
import os
import sys

import bpy  # noqa: F401（bpy 需先載入才有 bmesh）
import bmesh
from mathutils import Matrix, Vector
from mathutils.geometry import delaunay_2d_cdt

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import a350_shape as S  # noqa: E402
import a350_textures as T  # noqa: E402

SRC, V01_FUS_TEX, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-6:]
TEX_DIR = os.path.abspath(TEX_DIR)
os.makedirs(TEX_DIR, exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=SRC)
scene = bpy.context.scene
col = bpy.data.collections['07_STARLUX_A350_1000']
if col.name not in scene.collection.children:
    scene.collection.children.link(col)
# v01 檔以資料庫形式儲存，物件可能不在場景中：全部連到集合
for o in bpy.data.objects:
    if not o.users_collection:
        col.objects.link(o)

OBJ = bpy.data.objects
MAT = bpy.data.materials
fus = S.Fuselage(os.path.join(HERE, 'data', 'a350_v01_fuselage_rings.json'))

# ---------------------------------------------------------------------------
# 0. 移除要重建的物件（3D 文字、舊機身／機鼻、舊機翼／尾翼、舊發動機字樣）
# ---------------------------------------------------------------------------
REMOVE = [
    'SLX_A350_Fuselage', 'SLX_A350_Cockpit_Mask', 'SLX_A350_Cockpit_Windshield',
    'SLX_A350_Radome_Seam', 'SLX_A350_Nose_Probes_Wipers',
    'SLX_Title_STARLUX_L', 'SLX_Title_STARLUX_R', 'SLX_Title_Star_L', 'SLX_Title_Star_R',
    'SLX_Badge_1000_L', 'SLX_Badge_1000_R', 'SLX_Model_Badge_L', 'SLX_Model_Badge_R',
    'SLX_Reg_B58551_L', 'SLX_Reg_B58551_R', 'SLX_A350_EngineLogo_L', 'SLX_A350_EngineLogo_R',
    'SLX_A350_Wing_L', 'SLX_A350_Wing_R', 'SLX_A350_Aileron_L', 'SLX_A350_Aileron_R',
    'SLX_A350_Flap_In_L', 'SLX_A350_Flap_In_R', 'SLX_A350_Flap_Out_L', 'SLX_A350_Flap_Out_R',
    'SLX_A350_Spoilers_L', 'SLX_A350_Spoilers_R',
    'SLX_A350_Horizontal_Tail_L', 'SLX_A350_Horizontal_Tail_R', 'SLX_A350_Vertical_Tail',
]
for n in REMOVE:
    o = OBJ.get(n)
    if o:
        bpy.data.objects.remove(o, do_unlink=True)
for m in list(bpy.data.meshes):
    if m.users == 0:
        bpy.data.meshes.remove(m)

GROUP_FUS = OBJ['SLX_Fuselage_Group']
GROUP_WING = OBJ['SLX_Wings_Group']
GROUP_TAIL = OBJ['SLX_Tail_Group']


def new_object(name, verts, faces, uvs=None, mats=None, mat_idx=None, parent=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    if uvs is not None:
        layer = me.uv_layers.new(name='UVMap')
        k = 0
        for poly in me.polygons:
            for li in poly.loop_indices:
                layer.data[li].uv = uvs[k]
                k += 1
    if mats:
        for m in mats:
            me.materials.append(m)
    if mat_idx is not None:
        for poly, mi in zip(me.polygons, mat_idx):
            poly.material_index = mi
    me.validate(clean_customdata=False)
    if smooth:
        me.shade_smooth()
    o = bpy.data.objects.new(name, me)
    col.objects.link(o)
    if parent:
        o.parent = parent
    return o


def image(name, path, non_color):
    img = bpy.data.images.load(path, check_existing=True)
    img.name = name
    if non_color:
        img.colorspace_settings.name = 'Non-Color'
    return img


def pbr_material(name, base_png, orm_png, normal_png, coat=0.0, normal_strength=1.0):
    m = MAT.get(name) or MAT.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    tb = nt.nodes.new('ShaderNodeTexImage')
    tb.image = image(os.path.splitext(os.path.basename(base_png))[0], base_png, False)
    nt.links.new(tb.outputs['Color'], bsdf.inputs['Base Color'])
    to = nt.nodes.new('ShaderNodeTexImage')
    to.image = image(os.path.splitext(os.path.basename(orm_png))[0], orm_png, True)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(to.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    tn = nt.nodes.new('ShaderNodeTexImage')
    tn.image = image(os.path.splitext(os.path.basename(normal_png))[0], normal_png, True)
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = normal_strength
    nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Coat Roughness'].default_value = 0.05
    return m


# ---------------------------------------------------------------------------
# 1. 貼圖
# ---------------------------------------------------------------------------
print('[v02] 產生貼圖…')
T.build_all(V01_FUS_TEX,
            FONT_DIR, TEX_DIR, os.path.join(HERE, 'data', 'a350_v01_fuselage_rings.json'))
tex = lambda n: os.path.join(TEX_DIR, n)
M_FUS = pbr_material('M_SLX_Fuselage_v02', tex('T_SLX_Fuselage_v02_BaseColor.png'),
                     tex('T_SLX_Fuselage_v02_ORM.png'), tex('T_SLX_Fuselage_v02_Normal.png'), coat=0.85)
M_WING = pbr_material('M_SLX_Wing_v02', tex('T_SLX_Wing_v02_BaseColor.png'),
                      tex('T_SLX_Wing_v02_ORM.png'), tex('T_SLX_Wing_v02_Normal.png'), coat=0.35)
M_GLASS = MAT['M_SLX_CockpitGlass']
M_CHROME = MAT['M_SLX_ChromeLip']
M_CARBON = MAT['M_SLX_CarbonObsidian']
M_DARK = MAT['M_SLX_HydHose']

# ---------------------------------------------------------------------------
# 2. 機身（解析曲面放樣，前後半分屬圖集上下半）
# ---------------------------------------------------------------------------
print('[v02] 機身…')
N_AROUND = 192
stations = S.stations()
tip_y = S.NOSE_TIP_Y
stations = [y for y in stations if y < tip_y - 0.003]


def fus_uv(y, t, fwd):
    u = (y / tip_y) if fwd else (y + tip_y) / tip_y
    v = (0.5 if fwd else 0.0) + T.V_PAD + t * T.V_SPAN
    return (u, v)


verts, faces, uvs = [], [], []
ring_index = {}


def add_ring(y, fwd):
    w, zb, zt, shape = fus.section(y)
    zc, hh = (zb + zt) / 2, (zt - zb) / 2
    base = len(verts)
    for j in range(N_AROUND + 1):
        t = j / N_AROUND
        X, Z = shape(t)
        verts.append((X * w, y, zc + Z * hh))
    ring_index[(round(y, 4), fwd)] = base
    return base


halves = [(False, [y for y in stations if y <= 0.0]), (True, [y for y in stations if y >= 0.0])]
for fwd, ys in halves:
    prev = None
    for y in ys:
        b = add_ring(y, fwd)
        if prev is not None:
            yp, bp = prev
            for j in range(N_AROUND):
                a0, a1 = bp + j, bp + j + 1
                c0, c1 = b + j, b + j + 1
                faces.append((a0, a1, c1, c0))
                t0, t1 = j / N_AROUND, (j + 1) / N_AROUND
                uvs += [fus_uv(yp, t0, fwd), fus_uv(yp, t1, fwd), fus_uv(y, t1, fwd), fus_uv(y, t0, fwd)]
        prev = (y, b)
# 機尾端蓋與機鼻尖端
y_tail = halves[0][1][0]
b = ring_index[(round(y_tail, 4), False)]
w, zb, zt, _ = fus.section(y_tail)
c = len(verts)
verts.append((0.0, y_tail - 0.02, (zb + zt) / 2))
for j in range(N_AROUND):
    faces.append((b + j + 1, b + j, c))
    t0, t1 = j / N_AROUND, (j + 1) / N_AROUND
    uvs += [fus_uv(y_tail, t1, False), fus_uv(y_tail, t0, False), fus_uv(y_tail - 0.02, (t0 + t1) / 2, False)]
y_n = halves[1][1][-1]
b = ring_index[(round(y_n, 4), True)]
c = len(verts)
verts.append((0.0, tip_y, S.nose_zb(tip_y)))
for j in range(N_AROUND):
    faces.append((b + j, b + j + 1, c))
    t0, t1 = j / N_AROUND, (j + 1) / N_AROUND
    uvs += [fus_uv(y_n, t0, True), fus_uv(y_n, t1, True), fus_uv(tip_y, (t0 + t1) / 2, True)]

fus_obj = new_object('SLX_A350_Fuselage', verts, faces, uvs, [M_FUS], parent=GROUP_FUS)
# 依 v01 慣例：機身法線朝外（t 往左側遞增時面朝外需確認）
bm = bmesh.new()
bm.from_mesh(fus_obj.data)
bm.normal_update()
outward = 0
for f in bm.faces[:2000]:
    cen = f.calc_center_median()
    radial = Vector((cen.x, 0, cen.z - 5.25))
    outward += 1 if f.normal.dot(radial) > 0 else -1
if outward < 0:
    for f in bm.faces:
        f.normal_flip()
bm.to_mesh(fus_obj.data)
bm.free()
fus_obj.data.shade_smooth()
print('  機身三角面', sum(len(p.vertices) - 2 for p in fus_obj.data.polygons))

# ---------------------------------------------------------------------------
# 3. 風擋六片（參數空間約束三角化，貼合曲面外推 4 mm）
# ---------------------------------------------------------------------------
print('[v02] 風擋…')


def surf_normal(y, t):
    e = 1e-3
    p = Vector(fus.point(y, t))
    a = Vector(fus.point(y + e, t)) - Vector(fus.point(y - e, t))
    b = Vector(fus.point(y, t + e)) - Vector(fus.point(y, t - e))
    n = a.cross(b).normalized()
    radial = Vector((p.x, 0, p.z - 5.0))
    if n.dot(radial) < 0:
        n = -n
    return n


def pane_mesh(poly_yt, scale_t, step=0.035):
    """poly_yt：[(y, t)]（左側）。回傳 (verts2d, tris)。"""
    pts = []
    for (y0, t0), (y1, t1) in zip(poly_yt, poly_yt[1:] + poly_yt[:1]):
        L = math.hypot(y1 - y0, (t1 - t0) * scale_t)
        n = max(1, int(L / 0.02))
        for k in range(n):
            f = k / n
            pts.append((y0 + (y1 - y0) * f, (t0 + (t1 - t0) * f) * scale_t))
    nb = len(pts)
    edges = [(i, (i + 1) % nb) for i in range(nb)]
    ys = [p[0] for p in pts]
    ts = [p[1] for p in pts]
    yy = min(ys) + step
    inner = []
    while yy < max(ys):
        tt = min(ts) + step
        while tt < max(ts):
            inner.append((yy, tt))
            tt += step
        yy += step
    allp = [Vector(p) for p in pts + inner]
    res = delaunay_2d_cdt(allp, edges, [list(range(nb))], 1, 1e-6)
    out_verts, _, out_faces = res[0], res[1], res[2]
    return [(v.x, v.y / scale_t) for v in out_verts], out_faces


panes = S.make_cockpit_panes(fus)
scale_t = fus.perimeter(32.0)
gv, gf = [], []
for name, poly in panes.items():
    v2, tris = pane_mesh(poly, scale_t)
    for side in (-1, 1):
        base = len(gv)
        for y, t in v2:
            tt = t if side < 0 else 1 - t
            p = Vector(fus.point(y, tt)) + surf_normal(y, tt) * 0.004
            gv.append(tuple(p))
        for tri in tris:
            tri = [base + i for i in tri]
            gf.append(tuple(tri if side > 0 else tri[::-1]))
glass = new_object('SLX_A350_Cockpit_Windshield', gv, gf, None, [M_GLASS], parent=GROUP_FUS)
bm = bmesh.new()
bm.from_mesh(glass.data)
bm.normal_update()
for f in bm.faces:
    cen = f.calc_center_median()
    if f.normal.dot(Vector((cen.x, cen.y - 28.0, cen.z - 5.0))) < 0:
        f.normal_flip()
bm.to_mesh(glass.data)
bm.free()

# ---------------------------------------------------------------------------
# 4. 雨刷、皮托管、攻角感測器（取代舊 Nose_Probes_Wipers）
# ---------------------------------------------------------------------------
print('[v02] 機鼻探針與雨刷…')
pv, pf = [], []


def add_box(center, axis_x, axis_y, axis_z, sx, sy, sz):
    b = len(pv)
    for dx in (-1, 1):
        for dy in (-1, 1):
            for dz in (-1, 1):
                p = center + axis_x * (dx * sx / 2) + axis_y * (dy * sy / 2) + axis_z * (dz * sz / 2)
                pv.append(tuple(p))
    for q in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
        pf.append(tuple(b + i for i in q))


def add_tube(p0, p1, r, n=10):
    p0, p1 = Vector(p0), Vector(p1)
    ax = (p1 - p0).normalized()
    ref = Vector((0, 0, 1)) if abs(ax.z) < 0.9 else Vector((1, 0, 0))
    u = ax.cross(ref).normalized()
    v = ax.cross(u)
    b = len(pv)
    for p in (p0, p1):
        for k in range(n):
            a = 2 * math.pi * k / n
            pv.append(tuple(p + (u * math.cos(a) + v * math.sin(a)) * r))
    for k in range(n):
        k1 = (k + 1) % n
        pf.append((b + k, b + k1, b + n + k1, b + n + k))
    pf.append(tuple(b + n + k for k in range(n)))
    pf.append(tuple(b + k for k in range(n))[::-1])


for side in (-1, 1):
    # 雨刷：前窗下緣，停放位置沿窗框
    fp = panes['Front']
    y0, t0 = fp[0]
    y1, t1 = fp[1]
    for frac0, frac1 in ((0.12, 0.85),):
        a_yt = (y0 + (y1 - y0) * frac0, t0 + (t1 - t0) * frac0)
        b_yt = (y0 + (y1 - y0) * frac1, t0 + (t1 - t0) * frac1)
        ta = a_yt[1] if side < 0 else 1 - a_yt[1]
        tb = b_yt[1] if side < 0 else 1 - b_yt[1]
        pa = Vector(fus.point(a_yt[0] - 0.03, ta)) + surf_normal(a_yt[0], ta) * 0.03
        pb = Vector(fus.point(b_yt[0] - 0.03, tb)) + surf_normal(b_yt[0], tb) * 0.03
        add_tube(pa, pb, 0.012, 6)
    # 皮托管與攻角感測器（位置推估，需驗證）
    for (y, z, L) in ((31.05, 4.62, 0.24), (30.80, 4.30, 0.24), (31.25, 3.98, 0.22)):
        t = fus.t_at(y, z, side, 1440)
        p = Vector(fus.point(y, t))
        n = surf_normal(y, t)
        mast_end = p + n * 0.11
        add_tube(p - n * 0.01, mast_end, 0.018, 8)
        add_tube(mast_end - Vector((0, 0.03, 0)), mast_end + Vector((0, L, 0)), 0.011, 8)
    t = fus.t_at(31.75, 4.25, side, 1440)
    p = Vector(fus.point(31.75, t))
    n = surf_normal(31.75, t)
    add_box(p + n * 0.05, Vector((0, 1, 0)), n, n.cross(Vector((0, 1, 0))).normalized(), 0.12, 0.10, 0.008)
probes = new_object('SLX_A350_Nose_Probes_Wipers', pv, pf, None, [M_CHROME], parent=GROUP_FUS, smooth=False)

# ---------------------------------------------------------------------------
# 5. 翼面建構（主翼、水平尾翼、垂直尾翼共用）
# ---------------------------------------------------------------------------
print('[v02] 機翼與尾翼…')


def cosine_fracs(a, b, n):
    return [a + (b - a) * (0.5 - 0.5 * math.cos(math.pi * k / (n - 1))) for k in range(n)]


class Surface:
    """以翼展座標 s 定義的翼面。place(s, c_frac, h_rel) → 世界座標；h_rel 以弦長為單位。"""

    def __init__(self, le, te, tc, place_fn, twist=None, camber=0.0):
        self.le, self.te, self.tc, self.place_fn = le, te, tc, place_fn
        self.twist = twist or (lambda s: 0.0)
        self.camber = camber

    def chord(self, s):
        return self.le(s) - self.te(s)

    def section_pt(self, s, frac, upper):
        up, lo = S.airfoil_upper_lower(frac, self.tc(s), self.camber)
        h = up if upper else lo
        # 扭轉：繞 25% 弦長旋轉
        tw = math.radians(self.twist(s))
        cx, cz = frac - 0.25, h
        rx = cx * math.cos(tw) + cz * math.sin(tw)
        rz = -cx * math.sin(tw) + cz * math.cos(tw)
        return self.place_fn(s, rx + 0.25, rz)

    def mid_pt(self, s, frac, h_rel):
        up, lo = S.airfoil_upper_lower(frac, self.tc(s), self.camber)
        return self.section_pt_raw(s, frac, lo + (up - lo) * h_rel)

    def section_pt_raw(self, s, frac, h):
        tw = math.radians(self.twist(s))
        cx, cz = frac - 0.25, h
        rx = cx * math.cos(tw) + cz * math.sin(tw)
        rz = -cx * math.sin(tw) + cz * math.cos(tw)
        return self.place_fn(s, rx + 0.25, rz)


def loft_part(surf, s0, s1, f_front, f_rear_up, f_rear_lo, kind='box', n_span=None, n_chord=14,
              uv_fn=None, spoiler_thick=0.018):
    """回傳 (verts, faces, uvs)。kind：box（封閉）、spoiler（上表面薄板）。
    f_front 等為弦向比例，可為常數或 s 的函式。"""
    F = lambda v, s: v(s) if callable(v) else v
    span = abs(s1 - s0)
    n_span = n_span or max(2, int(span / 0.55) + 1)
    ss = [s0 + (s1 - s0) * k / (n_span - 1) for k in range(n_span)]
    vs, fs, us = [], [], []
    rings = []
    for s in ss:
        ff, fu, fl = F(f_front, s), F(f_rear_up, s), F(f_rear_lo, s)
        pts = []
        if kind == 'box':
            for fr in cosine_fracs(ff, fu, n_chord):
                pts.append((surf.section_pt(s, fr, True), fr, True))
            for fr in cosine_fracs(fl, ff, n_chord)[1:(None if ff > 1e-6 else -1)]:
                pts.append((surf.section_pt(s, fr, False), fr, False))
            if abs(fu - fl) > 1e-6:
                pts.insert(n_chord, (surf.section_pt(s, fl, False), fl, False))
            else:
                pts.insert(n_chord, (surf.section_pt(s, fl, False), fl, False))
        else:  # spoiler：上表面與其下方 thickness 的楔形
            frs = cosine_fracs(ff, fu, n_chord)
            for fr in frs:
                pts.append((surf.section_pt(s, fr, True), fr, True))
            for k, fr in enumerate(reversed(frs)):
                p = Vector(surf.section_pt(s, fr, True))
                th = spoiler_thick * surf.chord(s) * (k / (len(frs) - 1)) + 0.004
                p.z -= th if surf.place_fn is not None else 0
                pts.append((tuple(p), fr, False))
        rings.append((s, pts))
    m = len(rings[0][1])
    for i, (s, pts) in enumerate(rings):
        for p, fr, upper in pts:
            vs.append(p)
    for i in range(len(rings) - 1):
        for j in range(m):
            a = i * m + j
            b = i * m + (j + 1) % m
            c = (i + 1) * m + (j + 1) % m
            d = (i + 1) * m + j
            fs.append((a, b, c, d))
            if uv_fn:
                pa = rings[i][1][j]
                pb = rings[i][1][(j + 1) % m]
                pc = rings[i + 1][1][(j + 1) % m]
                pd = rings[i + 1][1][j]
                us += [uv_fn(Vector(pa[0]), pa[2]), uv_fn(Vector(pb[0]), pb[2]),
                       uv_fn(Vector(pc[0]), pc[2]), uv_fn(Vector(pd[0]), pd[2])]
    # 端蓋
    for i in (0, len(rings) - 1):
        idx = [i * m + j for j in range(m)]
        if i == 0:
            idx = idx[::-1]
        fs.append(tuple(idx))
        if uv_fn:
            for k in idx:
                pp = rings[i][1][k - i * m]
                us.append(uv_fn(Vector(pp[0]), pp[2]))
    return vs, fs, us


def fix_normals(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def make_part(name, surf, s0, s1, ff, fu, fl, mat, parent, uv_fn, kind='box', hinge=None, mirror=False,
              n_chord=14, extras=None, mat_list=None):
    vs, fs, us = loft_part(surf, s0, s1, ff, fu, fl, kind, uv_fn=uv_fn, n_chord=n_chord)
    if mirror:
        vs = [(-x, y, z) for x, y, z in vs]
        fs = [tuple(reversed(f)) for f in fs]
        # UV 依面反轉順序
        out, k = [], 0
        for f in fs:
            n = len(f)
            out += list(reversed(us[k:k + n]))
            k += n
        us = out
    obj_parent = parent
    if hinge is not None:
        p0, p1 = Vector(hinge[0]), Vector(hinge[1])
        if mirror:
            p0, p1 = Vector((-p1.x, p1.y, p1.z)), Vector((-p0.x, p0.y, p0.z))
        h = bpy.data.objects.new(name + '_Hinge', None)
        h.empty_display_type = 'ARROWS'
        h.empty_display_size = 0.4
        col.objects.link(h)
        h.parent = parent
        xa = (p1 - p0).normalized()
        up = Vector((0, 0, 1)) if abs(xa.z) < 0.8 else Vector((0, -1, 0))
        ya = up.cross(xa).normalized()
        za = xa.cross(ya)
        mid = (p0 + p1) / 2
        Mh = Matrix((xa, ya, za)).transposed().to_4x4()
        Mh.translation = mid
        h.matrix_world = Mh
        if extras:
            for k, v in extras.items():
                h[k] = v
        inv = Mh.inverted()
        vs = [tuple(inv @ Vector(v)) for v in vs]
        obj_parent = h
    o = new_object(name, vs, fs, us if uv_fn else None, mat_list or [mat], parent=None)
    o.parent = obj_parent
    o.matrix_parent_inverse = Matrix.Identity(4)
    fix_normals(o)
    return o


# --- 主翼 ---
wing = Surface(
    S.wing_le, S.wing_te, lambda s: S._lerp_tab(S.WING_TC, s),
    None, twist=lambda s: S._lerp_tab(S.WING_TWIST, s), camber=0.016)


def wing_place(s, frac_c, h_rel):
    c = S.wing_chord(s)
    y = S.wing_le(s) - frac_c * c
    z = S._lerp_tab(S.WING_Z, s) + h_rel * c
    return (s, y, z)


wing.place_fn = wing_place


def wing_uv_fn(p, upper):
    return T.wing_uv(abs(p.x), p.y, upper)


GAP = 0.02
te_parts = [('Flap_In', S.FLAP_IN), ('Flap_Out', S.FLAP_OUT), ('Aileron', S.AILERON)]
le_parts = [('DroopNose', S.DROOP)] + [('Slat_%d' % (i + 1), (a, b, S.SLAT_CHORD)) for i, (a, b) in enumerate(S.SLATS)]
spoilers = [('Spoiler_%d' % (i + 1), r) for i, r in enumerate(S.SPOILERS)]

# 翼盒分段：依所有裝置邊界切分翼展
breaks = {S.WING_ROOT_X, S.WING_TIP_X, S.WING_KINK_X}
for _, (a, b, *_r) in te_parts + le_parts:
    breaks |= {a, b}
for _, (a, b) in spoilers:
    breaks |= {a, b}
breaks = sorted(breaks)


def le_frac(x):
    for _, (a, b, f) in le_parts:
        if a <= x <= b:
            return f
    return 0.0


def spoiler_at(x):
    for _, (a, b) in spoilers:
        if a <= x <= b:
            return True
    return False


TRAVEL = {  # 度；繞鉸鏈本地 X 正轉＝後緣向下（前緣裝置負轉＝前緣向下）。數值為公開資料推估（需驗證）
    'Aileron': (-25, 25), 'Flap_In': (0, 40), 'Flap_Out': (0, 40), 'Spoiler': (-50, 0),
    'Slat': (-26, 0), 'DroopNose': (-22, 0), 'Elevator': (-30, 17), 'Rudder': (-30, 30),
}
# 襟翼全放時沿鉸鏈本地 −Y（向後）滑出距離（m），近似 Fowler 襟翼（需驗證）
FLAP_SLIDE_AFT = {'Flap_In': 0.85, 'Flap_Out': 0.75}
# 前緣裝置全放：旋轉角（度）與鉸鏈本地平移 [x, y, z]（m，Blender 軸：+Y 向前、+Z 向上）（需驗證）
LE_DEPLOY = {'DroopNose': (-18.0, [0.0, 0.0, 0.0]), 'Slat': (-22.0, [0.0, 0.22, -0.10])}

for mirror, side in ((False, 'R'), (True, 'L')):
    # 翼盒
    box_v, box_f, box_u = [], [], []
    for x0, x1 in zip(breaks, breaks[1:]):
        xm = (x0 + x1) / 2
        ff = le_frac(xm)
        tf = S.te_frac(xm)
        fu = 1 - tf - (S.SPOILER_CHORD if spoiler_at(xm) else 0.0)
        fl = 1 - tf
        if ff > 0:
            ff += 0.004
        if tf > 0:
            fu -= 0.004
            fl -= 0.004
        vs, fs, us = loft_part(wing, x0, x1, ff, fu, fl, 'box', uv_fn=wing_uv_fn, n_chord=18)
        b = len(box_v)
        box_v += vs
        box_f += [tuple(i + b for i in f) for f in fs]
        box_u += us
    if mirror:
        box_v = [(-x, y, z) for x, y, z in box_v]
        out, k = [], 0
        nf = []
        for f in box_f:
            n = len(f)
            out += list(reversed(box_u[k:k + n]))
            k += n
            nf.append(tuple(reversed(f)))
        box_f, box_u = nf, out
    wobj = new_object('SLX_A350_Wing_' + side, box_v, box_f, box_u, [M_WING], parent=GROUP_WING)
    fix_normals(wobj)
    # 後緣操縱面
    for nm, (a, b, f) in te_parts:
        hf = 1 - f
        h0 = wing.mid_pt(a + GAP, hf + 0.02, 0.35)
        h1 = wing.mid_pt(b - GAP, hf + 0.02, 0.35)
        key = nm.split('_')[0] if nm.startswith('Flap') else nm
        tr = TRAVEL['Flap_In' if nm.startswith('Flap') else nm]
        ex = {'travel_min_deg': tr[0], 'travel_max_deg': tr[1]}
        if nm in FLAP_SLIDE_AFT:
            ex['slide_aft_m'] = FLAP_SLIDE_AFT[nm]
        make_part('SLX_A350_%s_%s' % (nm, side), wing, a + GAP, b - GAP, hf, 1.0, 1.0, M_WING, GROUP_WING,
                  wing_uv_fn, hinge=(h0, h1), mirror=mirror, extras=ex)
    # 擾流板
    for nm, (a, b) in spoilers:
        tf = S.te_frac((a + b) / 2)
        f0 = 1 - tf - S.SPOILER_CHORD
        h0 = wing.section_pt(a + GAP, f0 + 0.01, True)
        h1 = wing.section_pt(b - GAP, f0 + 0.01, True)
        make_part('SLX_A350_%s_%s' % (nm, side), wing, a + GAP, b - GAP, f0, 1 - tf, 1 - tf, M_WING, GROUP_WING,
                  wing_uv_fn, kind='spoiler', hinge=(h0, h1), mirror=mirror, n_chord=8,
                  extras={'travel_min_deg': TRAVEL['Spoiler'][0], 'travel_max_deg': TRAVEL['Spoiler'][1]})
    # 前緣縫翼／下垂前緣
    for nm, (a, b, f) in le_parts:
        h0 = wing.mid_pt(a + GAP, f, 0.25)
        h1 = wing.mid_pt(b - GAP, f, 0.25)
        kind = 'DroopNose' if nm == 'DroopNose' else 'Slat'
        tr = TRAVEL[kind]
        rot, mv = LE_DEPLOY[kind]
        make_part('SLX_A350_%s_%s' % (nm, side), wing, a + GAP, b - GAP, 0.0, f, f, M_WING, GROUP_WING,
                  wing_uv_fn, hinge=(h0, h1), mirror=mirror,
                  extras={'travel_min_deg': tr[0], 'travel_max_deg': tr[1],
                          'deploy_rot_deg': rot, 'deploy_translate_local_m': mv})

# --- 水平尾翼 ---
ht = Surface(lambda s: S._lerp_tab(S.HT_LE, s), lambda s: S._lerp_tab(S.HT_TE, s),
             lambda s: S._lerp_tab(S.HT_TC, s), None, camber=0.0)


def ht_place(s, frac_c, h_rel):
    c = ht.chord(s)
    return (s, ht.le(s) - frac_c * c, S._lerp_tab(S.HT_Z, s) + h_rel * c)


ht.place_fn = ht_place
ht_uv_fn = lambda p, upper: T.ht_uv(abs(p.x), p.y, upper)
for mirror, side in ((False, 'R'), (True, 'L')):
    e0, e1, f = S.ELEVATOR
    vs_all, fs_all, us_all = [], [], []
    for (a, b, rear) in ((0.92, e0, 1.0), (e0, e1, 1 - f - 0.004), (e1, 9.70, 1.0)):
        vs, fs, us = loft_part(ht, a, b, 0.0, rear, rear, 'box', uv_fn=ht_uv_fn, n_chord=16)
        k = len(vs_all)
        vs_all += vs
        fs_all += [tuple(i + k for i in ff) for ff in fs]
        us_all += us
    if mirror:
        vs_all = [(-x, y, z) for x, y, z in vs_all]
        out, k, nf = [], 0, []
        for ff in fs_all:
            n = len(ff)
            out += list(reversed(us_all[k:k + n]))
            k += n
            nf.append(tuple(reversed(ff)))
        fs_all, us_all = nf, out
    hobj = new_object('SLX_A350_Horizontal_Tail_' + side, vs_all, fs_all, us_all, [M_WING], parent=GROUP_TAIL)
    fix_normals(hobj)
    h0 = ht.mid_pt(e0 + GAP, 1 - f + 0.02, 0.5)
    h1 = ht.mid_pt(e1 - GAP, 1 - f + 0.02, 0.5)
    make_part('SLX_A350_Elevator_' + side, ht, e0 + GAP, e1 - GAP, 1 - f, 1.0, 1.0, M_WING, GROUP_TAIL,
              ht_uv_fn, hinge=(h0, h1), mirror=mirror,
              extras={'travel_min_deg': TRAVEL['Elevator'][0], 'travel_max_deg': TRAVEL['Elevator'][1]})

# --- 垂直尾翼（翼展座標 = z；厚度沿 x）---
vt = Surface(lambda s: S._lerp_tab(S.VT_LE, s), lambda s: S._lerp_tab(S.VT_TE, s),
             lambda s: S._lerp_tab(S.VT_TC, s), None, camber=0.0)


def vt_place(s, frac_c, h_rel):
    c = vt.chord(s)
    return (h_rel * c, vt.le(s) - frac_c * c, s)


vt.place_fn = vt_place


def vt_uv_fn(p, upper):
    return (0.987 + 0.06245 * (p.y + 21.2), 0.018 + 0.0909 * (p.z - 7.2))


r0, r1, f = S.RUDDER
vs_all, fs_all, us_all = [], [], []
for (a, b, rear) in ((6.9, r0, 1.0), (r0, r1, 1 - f - 0.004), (r1, 17.08, 1.0)):
    vs, fs, us = loft_part(vt, a, b, 0.0, rear, rear, 'box', uv_fn=vt_uv_fn, n_chord=18)
    k = len(vs_all)
    vs_all += vs
    fs_all += [tuple(i + k for i in ff) for ff in fs]
    us_all += us
vobj = new_object('SLX_A350_Vertical_Tail', vs_all, fs_all, us_all, [M_CARBON], parent=GROUP_TAIL)
fix_normals(vobj)
h0 = vt.mid_pt(r0 + GAP, 1 - f + 0.02, 0.5)
h1 = vt.mid_pt(r1 - GAP, 1 - f + 0.02, 0.5)
make_part('SLX_A350_Rudder', vt, r0 + GAP, r1 - GAP, 1 - f, 1.0, 1.0, M_CARBON, GROUP_TAIL, vt_uv_fn,
          hinge=(h0, h1), extras={'travel_min_deg': TRAVEL['Rudder'][0], 'travel_max_deg': TRAVEL['Rudder'][1]})

# ---------------------------------------------------------------------------
# 6. 尾翼標誌貼合新垂直尾翼；發動機短艙字樣改貼花
# ---------------------------------------------------------------------------
print('[v02] 尾翼標誌與貼花…')
tmp = vobj.copy()
tmp.data = vobj.data.copy()
col.objects.link(tmp)
rud = OBJ['SLX_A350_Rudder']
rtmp = rud.copy()
rtmp.data = rud.data.copy()
col.objects.link(rtmp)
rtmp.parent = None
rtmp.matrix_world = rud.matrix_world.copy()
bpy.ops.object.select_all(action='DESELECT')
for o in (tmp, rtmp):
    o.select_set(True)
bpy.context.view_layer.objects.active = tmp
with bpy.context.temp_override(active_object=tmp, selected_editable_objects=[tmp, rtmp]):
    bpy.ops.object.join()
tmp.name = '_tmp_vt_target'
for n in ('SLX_A350_TailLogo_L', 'SLX_A350_TailLogo_R'):
    o = OBJ[n]
    sw = o.modifiers.new('Shrinkwrap', 'SHRINKWRAP')
    sw.target = tmp
    sw.wrap_method = 'NEAREST_SURFACEPOINT'
    sw.offset = 0.006
    # 移到 Solidify 之前
    with bpy.context.temp_override(object=o, active_object=o):
        bpy.ops.object.modifier_move_to_index(modifier='Shrinkwrap', index=0)
    with bpy.context.temp_override(object=o, active_object=o):
        bpy.ops.object.modifier_apply(modifier='Shrinkwrap')
bpy.data.objects.remove(tmp, do_unlink=True)

# 發動機字樣貼花：外側短艙表面上的弧形帶，貼合短艙並外推 4 mm
M_DECAL = MAT.get('M_SLX_Decal_v02') or MAT.new('M_SLX_Decal_v02')
M_DECAL.use_nodes = True
nt = M_DECAL.node_tree
nt.nodes.clear()
out = nt.nodes.new('ShaderNodeOutputMaterial')
bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
ti = nt.nodes.new('ShaderNodeTexImage')
ti.image = image('T_SLX_Decal_v02_BaseColor', tex('T_SLX_Decal_v02_BaseColor.png'), False)
nt.links.new(ti.outputs['Color'], bsdf.inputs['Base Color'])
nt.links.new(ti.outputs['Alpha'], bsdf.inputs['Alpha'])
bsdf.inputs['Metallic'].default_value = 0.88
bsdf.inputs['Roughness'].default_value = 0.2
M_DECAL.surface_render_method = 'BLENDED'

nac_l = OBJ['SLX_A350_EngineNacelle_L']
for side, piv_name in (('L', 'SLX_Engine_L_Pivot'), ('R', 'SLX_Engine_R_Pivot')):
    sgn = -1 if side == 'L' else 1
    nac = OBJ['SLX_A350_EngineNacelle_' + side]
    dv, df, du = [], [], []
    ny, nz = 24, 4
    y0, y1 = -0.30, 1.90
    z0, z1 = -0.21, 0.22
    for i in range(ny + 1):
        for j in range(nz + 1):
            yy = y0 + (y1 - y0) * i / ny
            zz = z0 + (z1 - z0) * j / nz
            dv.append((sgn * 1.95, yy, zz))
    for i in range(ny):
        for j in range(nz):
            a = i * (nz + 1) + j
            q = (a, a + nz + 1, a + nz + 2, a + 1)
            df.append(q if sgn > 0 else q[::-1])
            for k in q if sgn > 0 else q[::-1]:
                ii, jj = divmod(k, nz + 1)
                u = ii / ny
                # 左側由外側看閱讀方向為機頭往機尾（y 遞減）
                u = 1 - u if sgn < 0 else u
                du.append((u, jj / nz))
    dec = new_object('SLX_A350_EngineDecal_' + side, dv, df, du, [M_DECAL], parent=OBJ[piv_name])
    dec.matrix_parent_inverse = Matrix.Identity(4)
    sw = dec.modifiers.new('Shrinkwrap', 'SHRINKWRAP')
    sw.target = nac
    sw.wrap_method = 'PROJECT'
    sw.use_project_x = True
    sw.use_negative_direction = True
    sw.use_positive_direction = True
    sw.offset = 0.005
    with bpy.context.temp_override(object=dec, active_object=dec):
        bpy.ops.object.modifier_apply(modifier='Shrinkwrap')

# ---------------------------------------------------------------------------
# 7. 統計、儲存、匯出
# ---------------------------------------------------------------------------
tot = 0
for o in col.all_objects:
    if o.type == 'MESH':
        dg = bpy.context.evaluated_depsgraph_get()
        me = o.evaluated_get(dg).to_mesh()
        tri = sum(len(p.vertices) - 2 for p in me.polygons)
        o.evaluated_get(dg).to_mesh_clear()
        tot += tri
print('[v02] 總三角面', tot)
for m in list(bpy.data.materials):
    if m.users == 0:
        bpy.data.materials.remove(m)
for im in list(bpy.data.images):
    if im.users == 0:
        bpy.data.images.remove(im)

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
    export_materials='EXPORT', export_image_format='AUTO')
print('[v02] 完成', DST_BLEND, DST_GLB)
