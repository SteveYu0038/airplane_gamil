# A350-1000 v10（精細化 F13）：頂板按鍵與旋鈕立體化。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v10.py -- <參數>）：
#   python -I build_a350_v10.py <v09 .blend> <輸出 v10 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v09 為底，只加幾何、不加貼圖（模型貼圖記憶體已達預算 87%）：
#   1. 頂板 144 顆按鍵：v08 起按鍵只畫在頂板貼圖上（平面）。v10 新增 SLX_A350_Cockpit_Overhead_Buttons，
#      每顆按鍵為凸出面板的方塊（倒角頂面），頂面 UV 對回頂板貼圖同一位置（ON／OFF、FAULT 字樣與夜間背光不變），
#      側面取按鍵本體的深色。材質沿用 M_SLX_Cockpit_Ovhd_v08。
#   2. 頂板 16 顆旋鈕：v05 起是 12 邊形圓柱（每顆 14 面、無指標）。v10 重建 SLX_A350_Cockpit_Overhead_Knobs：
#      底座裙邊＋旋鈕本體 24 邊形（側面平滑）＋白色指標，指標指向貼圖上的刻度之一。
#   位置一律由頂板貼圖版面（overhead_textures_v08.draw_overhead）換算，與貼圖對齊。
#   按鍵高度會擋住按鍵後方（閱讀方向上方）的功能小字：A350 眼位在頂板前下方，視線與面板夾角約 15～30°。
#   建置時從機長眼位以射線檢查小字中心的可見比例，低於門檻即中止。
# 其他幾何、節點、材質與 extras 與 v09 相同。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v08'))
import cockpit_textures_v05 as CT  # noqa: E402
import overhead_textures_v08 as OT  # noqa: E402

PILOT_EYE = Vector((-0.52, 32.10, 5.71))   # 機長眼位（與 v09 相同）
BTN_W, BTN_D = 0.044, 0.036                # 按鍵尺寸（與貼圖相同）
BTN_H = 0.0025                             # 按鍵凸出面板高度（3.5 mm 時小字中心只剩 75% 可見、3 mm 83%，需驗證實機值）
BTN_CHAMFER = 0.0008                       # 頂面內縮（倒角）
BTN_SIDE_INSET = 0.002                     # 側面取色點：按鍵框內 2 mm（深色本體，避開字樣與外框）
KNOB_SEG = 24
KNOB_SKIRT_R, KNOB_SKIRT_H = 0.0150, 0.0025
KNOB_R, KNOB_H = 0.0105, 0.0085            # 旋鈕本體半徑、頂面離面板高度
KNOB_TOP_R = 0.0095                        # 頂面倒角
PTR_W, PTR_H, PTR_L = 0.0022, 0.0006, 0.0090
CAPTION_VISIBLE_MIN = 0.90                 # 小字中心從眼位可見的最低比例

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    u = (CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    v = 1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    return u, v


# ---------------------------------------------------------------------------
# 1. 頂板座標系（版面公尺座標 → 世界座標）
# ---------------------------------------------------------------------------
ovhd = OBJ['SLX_A350_Cockpit_Overhead']
panel_mat = MAT['M_SLX_Cockpit_Ovhd_v08']
cockpit_mat = MAT['M_SLX_Cockpit_v05']
mw = ovhd.matrix_world
faces = [p for p in ovhd.data.polygons if ovhd.data.materials[p.material_index] is panel_mat]
if len(faces) != 1:
    raise SystemExit(f'頂板面數量不符：{len(faces)}')
pts = [mw @ ovhd.data.vertices[i].co for i in faces[0].vertices]
y_fwd, y_aft = max(p.y for p in pts), min(p.y for p in pts)
x_left = min(p.x for p in pts)
fwd = [p for p in pts if abs(p.y - y_fwd) < 1e-4]
aft = [p for p in pts if abs(p.y - y_aft) < 1e-4]
O = Vector((x_left, y_fwd, sum(p.z for p in fwd) / len(fwd)))          # 左前角＝版面原點
A = Vector((x_left, y_aft, sum(p.z for p in aft) / len(aft)))
U = Vector((1, 0, 0))
V = (A - O).normalized()                                               # 由機頭往機尾（版面 y）
N = V.cross(U).normalized()                                            # 面板法線
if N.z > 0:
    N = -N                                                             # 朝下（朝向駕駛艙）
slope_len = (A - O).length
if abs(slope_len - OT.PHYS_H) > 0.002:
    raise SystemExit(f'頂板長度 {slope_len:.4f} 與貼圖版面 {OT.PHYS_H} 不符')


def world(lx, ly, h=0.0):
    return O + U * lx + V * ly + N * h


def tex_uv(lx, ly):
    return OT.overhead_uv(lx / OT.PHYS_W, 1 - ly / OT.PHYS_H)


cw, ch = OT.PHYS_W / 4, OT.PHYS_H / 4
buttons, knobs, captions = [], [], []
for r in range(4):
    for col in range(4):
        bx, by = col * cw, r * ch
        knobs.append((bx + cw / 2, by + ch * 0.15, (r * 4 + col) * 3 % 5))
        for i in range(3):
            for j in range(3):
                px = bx + 0.022 + j * 0.059
                py = by + ch * 0.27 + i * 0.066
                buttons.append((px, py))
                captions.append((px + BTN_W / 2, py + BTN_D + 0.0085))


def new_object(name, mesh, mats):
    for m in mats:
        mesh.materials.append(m)
    ob = bpy.data.objects.new(name, mesh)
    ovhd.users_collection[0].objects.link(ob)
    ob.parent = ovhd.parent
    ob.matrix_parent_inverse = ovhd.matrix_parent_inverse.copy()
    ob.matrix_world = mw.copy()
    return ob


# ---------------------------------------------------------------------------
# 2. 按鍵
# ---------------------------------------------------------------------------
inv = mw.inverted()
bm = bmesh.new()
uvl = bm.loops.layers.uv.new('UVMap')


R3 = mw.to_3x3()


def add_face(verts_w, uvs, want):
    """新增一面；want 為期望的世界法線方向（朝外），反了就翻面。"""
    vs = [bm.verts.new(inv @ p) for p in verts_w]
    f = bm.faces.new(vs)
    for loop, uv in zip(f.loops, uvs):
        loop[uvl].uv = uv
    f.normal_update()
    if (R3 @ f.normal).dot(want) < 0:
        f.normal_flip()
    return f


for px, py in buttons:
    c = BTN_CHAMFER
    base = [(px, py), (px + BTN_W, py), (px + BTN_W, py + BTN_D), (px, py + BTN_D)]
    top = [(px + c, py + c), (px + BTN_W - c, py + c), (px + BTN_W - c, py + BTN_D - c), (px + c, py + BTN_D - c)]
    s = BTN_SIDE_INSET
    side_uv = [tex_uv(px + s, py + s), tex_uv(px + BTN_W - s, py + s), tex_uv(px + BTN_W - s, py + BTN_D - s),
               tex_uv(px + s, py + BTN_D - s)]
    centre = world(px + BTN_W / 2, py + BTN_D / 2)
    add_face([world(x, y, BTN_H) for x, y in top], [tex_uv(x, y) for x, y in top], N)
    for k in range(4):
        a, b = k, (k + 1) % 4
        mid = world((base[a][0] + base[b][0]) / 2, (base[a][1] + base[b][1]) / 2)
        add_face([world(*base[a]), world(*base[b]), world(*top[b], BTN_H), world(*top[a], BTN_H)],
                 [side_uv[a], side_uv[b], side_uv[b], side_uv[a]], mid - centre)
btn_mesh = bpy.data.meshes.new('SLX_A350_Cockpit_Overhead_Buttons')
bm.to_mesh(btn_mesh)
bm.free()
btn_ob = new_object('SLX_A350_Cockpit_Overhead_Buttons', btn_mesh, [panel_mat])
print(f'[v10] 按鍵：{len(buttons)} 顆、{len(btn_mesh.polygons)} 面')

# ---------------------------------------------------------------------------
# 3. 旋鈕（重建）
# ---------------------------------------------------------------------------
old = OBJ['SLX_A350_Cockpit_Overhead_Knobs']
old_name = old.name
old_mesh = old.data
kmw = old.matrix_world.copy()
kinv = kmw.inverted()
bm = bmesh.new()
uvl = bm.loops.layers.uv.new('UVMap')
UV_SKIRT, UV_KNOB, UV_PTR = swatch_uv('bezel'), swatch_uv('knob'), swatch_uv('white')


def kface(verts_w, uv, smooth=False):
    vs = [bm.verts.new(kinv @ p) for p in verts_w]
    f = bm.faces.new(vs)
    f.smooth = smooth
    for loop in f.loops:
        loop[uvl].uv = uv
    return f


def ring(cx, cy, rad, h):
    return [world(cx + rad * math.cos(2 * math.pi * k / KNOB_SEG), cy + rad * math.sin(2 * math.pi * k / KNOB_SEG), h)
            for k in range(KNOB_SEG)]


def band(lo, hi, uv, smooth):
    """lo、hi 兩圈之間的側面（各自獨立頂點，平滑與否不影響相鄰面）。"""
    for k in range(KNOB_SEG):
        k2 = (k + 1) % KNOB_SEG
        kface([lo[k], lo[k2], hi[k2], hi[k]], uv, smooth)


for cx, cy, tick in knobs:
    skirt_lo = ring(cx, cy, KNOB_SKIRT_R, 0.0)
    skirt_hi = ring(cx, cy, KNOB_SKIRT_R, KNOB_SKIRT_H)
    skirt_in = ring(cx, cy, KNOB_R, KNOB_SKIRT_H)
    body_hi = ring(cx, cy, KNOB_R, KNOB_H - 0.0006)
    top_edge = ring(cx, cy, KNOB_TOP_R, KNOB_H)
    band(skirt_lo, skirt_hi, UV_SKIRT, True)
    band(skirt_hi, skirt_in, UV_SKIRT, False)
    band(skirt_in, body_hi, UV_KNOB, True)
    band(body_hi, top_edge, UV_KNOB, False)
    kface(top_edge, UV_KNOB)
    # 指標：由中心指向第 tick 道刻度（與貼圖刻度相同：角度 −90° + 45°×k，0° 朝機尾）
    a = math.radians(-90 + tick * 45)
    d = (math.sin(a), math.cos(a))
    nrm = (d[1], -d[0])
    h0, h1 = KNOB_H, KNOB_H + PTR_H
    s0, s1 = 0.0015, 0.0015 + PTR_L
    q = [(cx + d[0] * s + nrm[0] * w, cy + d[1] * s + nrm[1] * w)
         for s, w in ((s0, -PTR_W / 2), (s1, -PTR_W / 2), (s1, PTR_W / 2), (s0, PTR_W / 2))]
    kface([world(x, y, h1) for x, y in q], UV_PTR)
    for k in range(4):
        a_, b_ = q[k], q[(k + 1) % 4]
        kface([world(*a_, h0), world(*b_, h0), world(*b_, h1), world(*a_, h1)], UV_PTR)
bm.normal_update()
# 法線一律朝外：以每個面中心相對所屬旋鈕軸線判定
for f in bm.faces:
    c = kmw @ f.calc_center_median()
    nrm_w = (kmw.to_3x3() @ f.normal).normalized()
    rel = c - O
    lx, ly, h = rel.dot(U), rel.dot(V), rel.dot(N)
    cx, cy, _ = min(knobs, key=lambda kk: (kk[0] - lx) ** 2 + (kk[1] - ly) ** 2)
    radial = U * (lx - cx) + V * (ly - cy)
    if abs(nrm_w.dot(N)) > 0.7:
        want = N if h > 0.0005 else -N
    else:
        want = radial
    if nrm_w.dot(want) < 0:
        f.normal_flip()
new_mesh = bpy.data.meshes.new(old_name + '_v10')
bm.to_mesh(new_mesh)
bm.free()
new_mesh.materials.append(cockpit_mat)
old.data = new_mesh
bpy.data.meshes.remove(old_mesh)
new_mesh.name = old_name
print(f'[v10] 旋鈕：{len(knobs)} 顆、{len(new_mesh.polygons)} 面')

# ---------------------------------------------------------------------------
# 4. 小字可見性檢查（機長眼位）
# ---------------------------------------------------------------------------
depsgraph = bpy.context.evaluated_depsgraph_get()


def world_bvh(objs):
    verts, polys = [], []
    for ob in objs:
        m = ob.matrix_world
        base = len(verts)
        verts += [m @ v.co for v in ob.data.vertices]
        polys += [[base + i for i in p.vertices] for p in ob.data.polygons]
    return BVHTree.FromPolygons(verts, polys)


tree = world_bvh([btn_ob, old])
visible = 0
for lx, ly in captions:
    p = world(lx, ly, 0.0002)
    d = PILOT_EYE - p
    hit = tree.ray_cast(p, d.normalized(), d.length)
    if hit[0] is None:
        visible += 1
ratio = visible / len(captions)
print(f'[v10] 功能小字中心從眼位可見：{visible}/{len(captions)}（{ratio:.0%}）')
# 參考：小字下緣（靠按鍵側，字高 4.8 mm 的一半）
low = 0
for lx, ly in captions:
    p = world(lx, ly - 0.0024, 0.0002)
    d = PILOT_EYE - p
    if tree.ray_cast(p, d.normalized(), d.length)[0] is None:
        low += 1
print(f'[v10] 功能小字下緣從眼位可見：{low}/{len(captions)}')
if ratio < CAPTION_VISIBLE_MIN:
    raise SystemExit(f'按鍵高度 {BTN_H} m 擋住過多小字（可見 {ratio:.0%}，門檻 {CAPTION_VISIBLE_MIN:.0%}）')

# ---------------------------------------------------------------------------
# 5. 存檔與匯出
# ---------------------------------------------------------------------------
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
print('[v10] 完成', DST_BLEND, DST_GLB)
