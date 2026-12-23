# A350-1000 v35（精細化 F38）：機身文字改為網格，塗裝交界重新平滑。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v35.py -- <參數>）：
#   python -I build_a350_v35.py <v34 .blend> <輸出 v35 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾> <v01 機身底色 PNG>
#
# v34 以前的文字畫在機身貼圖上，一個像素約 9 mm，壓縮後字緣近看呈鋸齒；塗裝交界則帶著 v01 來源圖
#（一個像素約 36 mm）的階梯。
#   1. 文字（MORNINGSTAR、晨星航空、星標、1000、註冊號、機型）由字型輪廓產生網格，貼在機身外 3 mm。
#      位置、大小、字距與配色和貼圖版相同。
#   2. 機身底色與 ORM 重新產生：不含文字，交界先平滑再收斂。接縫、髒污與法線貼圖不變。
import math
import os
import shutil
import sys
import tempfile

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR, V01_FUSELAGE = sys.argv[-6:]
TEX_DIR = os.path.abspath(TEX_DIR)
TOOLS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v02'))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v21'))
import a350_shape as S  # noqa: E402
import a350_textures as T  # noqa: E402
from fuselage_layout_v21 import NUM_LAYOUT, fuselage_panels, fuselage_streaks  # noqa: E402

P = 'SLX_A350_'
LIFT = 0.003                 # 文字離機身表面的高度
ROW = 0.20                   # 沿圓周方向每 20 cm 切一刀，字面才會貼著弧面
OUTLINE_TOL, OUTLINE_MAX = 0.35, 40   # 輪廓簡化：容許偏差、合併後線段上限（像素）
CURVE_STEPS = 3              # 字型曲線每段的細分數
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ, MAT = bpy.data.objects, bpy.data.materials
fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))

# ── 1. 文字網格 ────────────────────────────────────────────────────────────
FONTS = {'latin600': ('CormorantGaramond-600.ttf', 220), 'latin700': ('CormorantGaramond-700.ttf', 260),
         'serif_latin': ('NotoSerifTC-latin-600.ttf', 160), 'zh700': ('NotoSerifTC-700.ttf', 200)}
# 文字、字型、字距（字級倍數）、y 範圍、z 範圍、材質
LINES = [
    (T.WORDMARK, 'latin600', 0.18, (14.85, 21.50), (6.36, 7.20), 'M_SLX_EarthGold'),
    (T.WORDMARK_ZH, 'zh700', 0.12, (26.55, 29.10), (6.30, 6.90), 'M_SLX_EarthGold'),
    ('1000', 'latin700', 0.05, NUM_LAYOUT[:2], NUM_LAYOUT[2:], 'M_SLX_BrightGold'),
    (T.REGISTRATION, 'serif_latin', 0.06, (-25.75, -23.80), (6.20, 6.56), 'M_SLX_BrightGold'),
    ('A350-1000', 'latin600', 0.10, (21.70, 23.95), (4.94, 5.13), 'M_SLX_Titanium'),
]
STAR = {-1: (13.40, 14.05), 1: (22.30, 22.95)}         # 星標 y 範圍（左、右側不同）
STAR_Z = (6.95, 7.60)


def text_mesh(text, font_key, spacing):
    """單行文字的平面網格，座標正規化到外框 0～1（x 為閱讀方向、y 向上）。字距與貼圖版相同。"""
    file, size = FONTS[font_key]
    path = os.path.join(FONT_DIR, file)
    pil = T.font(path, size)
    font = bpy.data.fonts.load(path, check_existing=True)
    big = T.font(path, 4000)                            # 換算倍率用大字級量，避免像素取整誤差
    bm, x, k = bmesh.new(), 0.0, None
    for ch in text:
        cu = bpy.data.curves.new('glyph', 'FONT')
        cu.body, cu.font, cu.dimensions, cu.fill_mode = ch, font, '2D', 'FRONT'
        cu.resolution_u = CURVE_STEPS
        ob = bpy.data.objects.new('glyph', cu)
        bpy.context.scene.collection.objects.link(ob)
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        if k is None:                                   # Blender 與 PIL 的字級不同；同一字型的倍率固定，以第一個字量測
            box, ys = big.getbbox(ch), [v.co.y for v in me.vertices]
            k = (box[3] - box[1]) / (max(ys) - min(ys)) * size / 4000
        n0 = len(bm.verts)
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        for v in bm.verts[n0:]:
            v.co = Vector((x + v.co.x * k, v.co.y * k, 0))
        x += pil.getlength(ch) + spacing * size
        bpy.data.objects.remove(ob)
        bpy.data.curves.remove(cu)
        bpy.data.meshes.remove(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02)
    # 併掉偏離前後連線不到 OUTLINE_TOL 像素（約 2 mm）的輪廓點，減少曲線與襯線的細碎三角形
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(1), use_dissolve_boundaries=False,
                             verts=list(bm.verts), edges=list(bm.edges))
    removed = True
    while removed:
        removed = False
        for v in list(bm.verts):
            if not v.is_valid or len(v.link_edges) != 2 or any(len(f.verts) < 4 for f in v.link_faces):
                continue
            a, b = (e.other_vert(v).co for e in v.link_edges)
            d = (b - a).length
            if d > 1e-6 and abs((b - a).cross(v.co - a).z) / d < OUTLINE_TOL and (v.co - a).dot(b - a) > 0 \
                    and d < OUTLINE_MAX:
                bmesh.ops.dissolve_verts(bm, verts=[v])
                removed = True
    xs, ys = [v.co.x for v in bm.verts], [v.co.y for v in bm.verts]
    for v in bm.verts:
        v.co = Vector(((v.co.x - min(xs)) / (max(xs) - min(xs)), (v.co.y - min(ys)) / (max(ys) - min(ys)), 0))
    return bm


def star_mesh():
    bm = bmesh.new()
    vs = []
    for k in range(8):
        r, a = (0.5 if k % 2 == 0 else 0.121), math.pi / 2 + k * math.pi / 4
        vs.append(bm.verts.new((0.5 + r * math.cos(a), 0.5 + r * math.sin(a), 0)))
    c = bm.verts.new((0.5, 0.5, 0))
    for k in range(8):
        bm.faces.new((c, vs[k], vs[(k + 1) % 8]))
    return bm


body = OBJ[P + 'Fuselage']
body.data.calc_loop_triangles()
skin = BVHTree.FromPolygons([body.matrix_world @ v.co for v in body.data.vertices],
                            [list(t.vertices) for t in body.data.loop_triangles], all_triangles=True)


def on_skin(y, t):
    """機身參數 (y, t) → 實際網格表面的位置與朝外法線。"""
    p = Vector(fus.point(y, t))
    axis = Vector((0, y, sum(fus.section(y)[1:3]) / 2))
    n = (p - axis).normalized()
    hit, hn, _, _ = skin.ray_cast(p + n * 0.3, -n, 0.6)
    if hit is None:
        raise SystemExit(f'文字投影落空：y={y:.2f}')
    return hit, (hn if hn.dot(n) > 0 else -hn)


out, slots = bmesh.new(), ['M_SLX_EarthGold', 'M_SLX_BrightGold', 'M_SLX_Titanium']
sunk = total = 0


def place(flat, yr, zr, side, mat):
    global sunk, total
    yc = sum(yr) / 2
    tl, th = (fus.t_at(yc, z, side, 1440) for z in zr)
    rows = max(1, math.ceil(abs(th - tl) * 18.8 / ROW))
    bm = flat.copy()
    for k in range(1, rows):
        bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces), plane_co=(0, k / rows, 0),
                               plane_no=(0, 1, 0), dist=1e-5)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    lo, hi = min(yr), max(yr)

    def at(u, v):                                       # 左側由機頭往機尾讀，右側相反
        return (hi - u * (hi - lo) if side < 0 else lo + u * (hi - lo)), tl + (th - tl) * v
    made = {}
    for v in bm.verts:
        p, n = on_skin(*at(v.co.x, v.co.y))
        made[v] = out.verts.new(p + n * LIFT)
    for f in bm.faces:
        g = out.faces.new([made[v] for v in f.verts])
        g.material_index, g.smooth = slots.index(mat), True
        c = f.calc_center_median()
        p, n = on_skin(*at(c.x, c.y))
        total += 1
        sunk += (g.calc_center_median() - p).dot(n) < 0.0008
        g.normal_update()
        if g.normal.dot(n) < 0:
            g.normal_flip()
    bm.free()


for text, font, sp, yr, zr, mat in LINES:
    flat = text_mesh(text, font, sp)
    n0 = len(out.faces)
    for side in (-1, 1):
        place(flat, yr, zr, side, mat)
    flat.free()
    print(f'[v35] {text}：{len(out.faces) - n0} 面')
flat = star_mesh()
for side, yr in STAR.items():
    place(flat, yr, STAR_Z, side, 'M_SLX_BrightGold')
flat.free()
print(f'[v35] 文字網格共 {len(out.faces)} 面，沉到表面下 {sunk}／{total}')
if sunk:
    raise SystemExit('文字有部分沉到機身表面下')
me = bpy.data.meshes.new(P + 'Fuselage_Lettering')
ob = bpy.data.objects.new(P + 'Fuselage_Lettering', me)
for c in body.users_collection:
    c.objects.link(ob)
ob.parent = body.parent
bpy.context.view_layer.update()
out.transform(ob.matrix_world.inverted())
out.to_mesh(me)
out.free()
for name in slots:
    me.materials.append(MAT[name])

# ── 2. 機身貼圖 ────────────────────────────────────────────────────────────
tmp = tempfile.mkdtemp(prefix='a350v35_')
fonts = {k: T.font(os.path.join(FONT_DIR, f), s) for k, (f, s) in FONTS.items()}
T.make_fuselage(fus, V01_FUSELAGE, fonts, tmp, layout={'num': NUM_LAYOUT}, tag='v35', panels=fuselage_panels(),
                wear={'streaks': fuselage_streaks(fus), 'rough': 0.03}, lettering=False, edge_blur=5.0, twill_gain=0.0)
path = {}
for kind in ('BaseColor', 'ORM'):
    name = f'T_SLX_Fuselage_v35_{kind}.png'
    path[kind] = shutil.copyfile(os.path.join(tmp, name), os.path.join(TEX_DIR, name))
shutil.rmtree(tmp, ignore_errors=True)
done = 0
for node in MAT['M_SLX_Fuselage_v02'].node_tree.nodes:
    if node.type == 'TEX_IMAGE' and node.image:
        for kind in path:
            if os.path.splitext(node.image.name)[0] == f'T_SLX_Fuselage_v34_{kind}':
                img = bpy.data.images.load(path[kind], check_existing=True)
                img.name = f'T_SLX_Fuselage_v35_{kind}'
                if kind == 'ORM':
                    img.colorspace_settings.name = 'Non-Color'
                node.image = img
                done += 1
if done != 2:
    raise SystemExit(f'機身貼圖只換了 {done} 張')

# ── 3. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v35] 完成', DST_BLEND, DST_GLB)
