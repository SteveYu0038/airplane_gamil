# A350-1000 v38（精細化 F41）：機身文字加遠距貼片、垂直尾翼改為左右對稱。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v38.py -- <參數>）：
#   python -I build_a350_v38.py <v37 .blend> <輸出 v38 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 1. v35 的文字網格在遠處筆畫細於一個像素，會斷裂閃爍。另加一層透明貼片，遊戲依像素涵蓋的公尺數
#    在網格與貼片之間切換。文字畫在既有短艙字樣貼圖的上下空白，不增加貼圖記憶體。
# 2. v02 的翼型函式固定把上、下表面厚度乘上 0.92、1.08（主翼的超臨界剖面），垂直尾翼沿用後
# 左右厚度不同，中線最多偏左約 4 cm。這裡把兩側各除回原比例，尾翼、方向舵、縫隙暗面與標誌一起處理。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageDraw

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
TOOLS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for sub in ('a350_v02', 'a350_v21', 'a350_v35'):
    sys.path.insert(0, os.path.join(TOOLS, sub))
import a350_shape as S  # noqa: E402
import a350_textures as T  # noqa: E402
from lettering_layout_v35 import FONTS, LINES, STAR, STAR_Z  # noqa: E402

P = 'SLX_A350_'
RIGHT, LEFT = 0.92, 1.08                  # v02 airfoil_upper_lower 的上、下表面厚度比例
LOGO_LIFT = 0.005                         # 標誌離面高度，不隨厚度縮放
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects


# ── 機身文字遠距貼片 ───────────────────────────────────────────────────────
BAND = 0.25                               # 短艙字樣只用貼圖中間一半，上下各四分之一留給機身文字
FAR_LIFT = 0.005                          # 貼片離面高度（文字網格為 3 mm）
MARGIN = 4                                # 文字四周留白（像素）
GAP = 60                                  # 相鄰文字的間隔，避免縮小後互相滲色
SRGB = {'M_SLX_EarthGold': T.EARTH_GOLD, 'M_SLX_BrightGold': T.BRIGHT_GOLD, 'M_SLX_Titanium': (170, 164, 160)}
old_png = os.path.join(TEX_DIR, 'T_SLX_Decal_v02_BaseColor.png')
sheet = np.asarray(Image.open(old_png).convert('RGBA')).copy()
H, W = sheet.shape[:2]
band = int(H * BAND)
if sheet[:band, :, 3].any() or sheet[-band:, :, 3].any():
    raise SystemExit('短艙字樣貼圖的上下空白已被使用')
sheet[..., :3] = T.EARTH_GOLD                           # 透明處也填文字顏色，縮小時邊緣才不會變暗


def glyphs(text, key, spacing, size):
    """單行文字的不透明度圖，縮放到指定像素大小。"""
    file, pt = FONTS[key]
    f = T.font(os.path.join(FONT_DIR, file), pt)
    return T.render_text_rgba(text, f, (255, 255, 255, 255), spacing=pt * spacing).getchannel('A').resize(size, Image.LANCZOS)


def star_alpha(size):
    big = Image.new('L', (size[0] * 4, size[1] * 4), 0)
    pts = []
    for k in range(8):
        r, a = (0.5 if k % 2 == 0 else 0.121), math.pi / 2 + k * math.pi / 4
        pts.append(((0.5 + r * math.cos(a)) * big.width, (0.5 - r * math.sin(a)) * big.height))
    ImageDraw.Draw(big).polygon(pts, fill=255)
    return big.resize(size, Image.LANCZOS)


items = [(text, yr, zr, mat, (lambda sz, a=(text, font, sp): glyphs(*a, sz))) for text, font, sp, yr, zr, mat in LINES]
items.append(('星標', None, STAR_Z, 'M_SLX_BrightGold', star_alpha))
cells, x = [], [GAP, GAP]
for text, yr, zr, mat, draw in sorted(items, key=lambda it: -(it[2][1] - it[2][0])):
    length = (yr or STAR[-1])[1] - (yr or STAR[-1])[0]
    height = zr[1] - zr[0]
    mpp = max(0.0078, height / (band - 2 * MARGIN - 8))  # 公尺／像素
    size = (round(length / mpp), round(height / mpp))
    row = 0 if x[0] + size[0] + GAP <= W else 1
    if x[row] + size[0] + GAP > W:
        raise SystemExit(f'「{text}」放不進貼圖')
    x0 = x[row]
    y0 = MARGIN + 4 if row == 0 else H - MARGIN - 4 - size[1]
    x[row] += size[0] + GAP
    pad = GAP // 2
    sheet[max(y0 - pad, 0):min(y0 + size[1] + pad, H), x0 - pad:x0 + size[0] + pad, :3] = SRGB[mat]
    sheet[y0:y0 + size[1], x0:x0 + size[0], 3] = np.asarray(draw(size))
    cells.append((yr, zr, x0, y0, size))
new_png = os.path.join(TEX_DIR, 'T_SLX_Decal_v38_BaseColor.png')
Image.fromarray(sheet).save(new_png)
decal = bpy.data.materials['M_SLX_Decal_v02']
node = [n for n in decal.node_tree.nodes if n.type == 'TEX_IMAGE'][0]
node.image = bpy.data.images.load(new_png, check_existing=True)
node.image.name = 'T_SLX_Decal_v38_BaseColor'

# 短艙貼花只保留字樣所在的中間部分，新增的文字才不會出現在短艙上
for ob in OBJ:
    if ob.type == 'MESH' and any(m is decal for m in ob.data.materials):
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        uv = bm.loops.layers.uv.active
        cut = [f for f in bm.faces if not BAND < sum(lp[uv].uv.y for lp in f.loops) / len(f.loops) < 1 - BAND]
        bmesh.ops.delete(bm, geom=cut, context='FACES')
        if not all(BAND - 0.001 <= lp[uv].uv.y <= 1 - BAND + 0.001 for f in bm.faces for lp in f.loops):
            raise SystemExit(f'{ob.name} 的貼花跨出保留範圍')
        print(f'[v38] {ob.name}：貼花刪 {len(cut)} 面，留 {len(bm.faces)} 面')
        bm.to_mesh(ob.data)
        bm.free()

far = decal.copy()
far.name = 'M_SLX_LetteringFar'
bsdf = [n for n in far.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'][0]
gold = [n for n in bpy.data.materials['M_SLX_EarthGold'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED'][0]
for key in ('Metallic', 'Roughness', 'Coat Weight', 'Coat Roughness'):    # 反光與文字網格一致
    bsdf.inputs[key].default_value = gold.inputs[key].default_value

fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
body = OBJ[P + 'Fuselage']
skin = BVHTree.FromPolygons([body.matrix_world @ v.co for v in body.data.vertices],
                            [tuple(p.vertices) for p in body.data.polygons])


def on_skin(y, t, lift):
    p = Vector(fus.point(y, t))
    n = (p - Vector((0, y, sum(fus.section(y)[1:3]) / 2))).normalized()
    hit, hn, _, _ = skin.ray_cast(p + n * 0.3, -n, 0.6)
    if hit is None:
        raise SystemExit(f'貼片投影落空：y={y:.2f}')
    return hit + (hn if hn.dot(n) > 0 else -hn) * lift, n


bm = bmesh.new()
uv = bm.loops.layers.uv.new('UVMap')
low = 1.0
for yr, zr, x0, y0, size in cells:
    for side in (-1, 1):
        lo, hi = yr or STAR[side]
        tl, th = (fus.t_at((lo + hi) / 2, z, side, 1440) for z in zr)
        du, dv = MARGIN / size[0], MARGIN / size[1]
        nu = max(1, math.ceil((hi - lo) / 0.45))
        nv = max(1, math.ceil(abs(th - tl) * 18.8 / 0.11))
        grid = []
        for i in range(nu + 1):
            for j in range(nv + 1):
                u, v = -du + (1 + 2 * du) * i / nu, -dv + (1 + 2 * dv) * j / nv
                y = hi - u * (hi - lo) if side < 0 else lo + u * (hi - lo)
                p, n = on_skin(y, tl + (th - tl) * v, FAR_LIFT)
                grid.append((bm.verts.new(p), n, ((x0 + u * size[0]) / W, 1 - (y0 + (1 - v) * size[1]) / H)))
        for i in range(nu):
            for j in range(nv):
                q = [grid[a * (nv + 1) + b] for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                f = bm.faces.new([g[0] for g in q])
                f.smooth = True
                for lp, g in zip(f.loops, q):
                    lp[uv].uv = g[2]
                f.normal_update()
                if f.normal.dot(q[0][1]) < 0:
                    f.normal_flip()
                c = f.calc_center_median()
                near, hn, _, _ = skin.find_nearest(c)
                low = min(low, (c - near).dot(q[0][1]))
if low < 0.001:
    raise SystemExit(f'文字貼片有面沉入機身（{low * 1000:.1f} mm）')
me = bpy.data.meshes.new(P + 'Fuselage_LetteringFar')
ob = bpy.data.objects.new(P + 'Fuselage_LetteringFar', me)
near_ob = OBJ[P + 'Fuselage_Lettering']
for c in near_ob.users_collection:
    c.objects.link(ob)
ob.parent = near_ob.parent
ob.matrix_parent_inverse = near_ob.matrix_parent_inverse.copy()
bpy.context.view_layer.update()
bm.transform(ob.matrix_world.inverted())
bm.to_mesh(me)
print(f'[v38] 遠距文字貼片 {len(bm.faces)} 個四邊形，離面最小 {low * 1000:.1f} mm，貼圖列寬 {x}')
bm.free()
me.materials.append(far)

# ── 垂直尾翼左右對稱 ───────────────────────────────────────────────────────
def even(p, lift=0.0):
    """世界座標：兩側厚度各自除回原比例；lift 為不縮放的離面高度。"""
    s = 1 if p.x > 0 else -1
    k = RIGHT if p.x > 0 else LEFT
    return Vector((s * (max(abs(p.x) - lift, 0) / k + lift), p.y, p.z))


names = ['Vertical_Tail', 'Vertical_Tail_Slot', 'Rudder', 'TailLogo_L', 'TailLogo_R']
world = {n: [OBJ[P + n].matrix_world @ v.co for v in OBJ[P + n].data.vertices] for n in names}
low = lambda n: (min(p.x for p in world[n]), max(p.x for p in world[n]))  # noqa: E731
print('[v38] 修正前左右範圍', [round(v, 3) for v in low('Vertical_Tail')])

# 方向舵鉸鏈移回中線，轉軸也擺正到對稱面內；方向舵頂點再以新的鉸鏈座標寫回
hinge = OBJ[P + 'Rudder_Hinge']
mw = hinge.matrix_world.copy()
rot = mw.to_3x3()
column = max(range(3), key=lambda k: abs(rot.col[k].z))          # 沿展向（接近垂直）的軸＝轉軸
axis = rot.col[column].normalized()
flat = Vector((0, axis.y, axis.z)).normalized()
fixed = axis.rotation_difference(flat).to_matrix() @ rot
hinge.matrix_world = Matrix.Translation((0, mw.translation.y, mw.translation.z)) @ fixed.to_4x4()
bpy.context.view_layer.update()
print(f'[v38] 方向舵鉸鏈 x {mw.translation.x * 1000:.1f} → 0 mm，轉軸擺正 {axis.angle(flat) * 57.2958:.2f}°')

for n in names:
    ob = OBJ[P + n]
    inv = ob.matrix_world.inverted()
    lift = LOGO_LIFT if 'Logo' in n else 0.0
    for v, p in zip(ob.data.vertices, world[n]):
        v.co = inv @ even(p, lift)
    ob.data.update()
tail = [OBJ[P + 'Vertical_Tail'].matrix_world @ v.co for v in OBJ[P + 'Vertical_Tail'].data.vertices]
left, right = -min(p.x for p in tail), max(p.x for p in tail)
print(f'[v38] 修正後最大半厚 左 {left:.3f}、右 {right:.3f} m')
if abs(left - right) > 0.002:
    raise SystemExit('垂直尾翼左右仍不對稱')

# ── 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v38] 完成', DST_BLEND, DST_GLB)
