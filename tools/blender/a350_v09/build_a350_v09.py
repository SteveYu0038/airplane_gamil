# A350-1000 v09（精細化 F12，Mac 檢核 4 回饋）：減速板標字移到看得到的位置、頂板改為嵌入天花板。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v09.py -- <參數>）：
#   python -I build_a350_v09.py <v08 .blend> <輸出 v09 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 以 v08 為底：
#   1. 減速板標字：v07 放在桿槽旁（y 約 32.08），位置幾乎在機長眼位（y 32.10）正下方，被左座椅擋住。
#      v09 移到桿槽前端與 RMP 1 之間（x −0.20、y 32.23～32.25），機長眼位到此處的視線不被遮擋（建置時檢查）。
#      重新產生座艙圖集 T_SLX_Cockpit_v09_{BaseColor,ORM,Emissive}，材質 M_SLX_Cockpit_v05 名稱不變。
#   2. 頂板外殼：v08 以前頂板是 10 cm 厚的平板，懸在天花板下（後端與天花板間距約 0.3 m），
#      且法線全部朝內（側面一藍一白）。v09 保留面板底面（法線改朝下），側面、前面、後面改為往上延伸
#      到駕駛艙外殼（Cockpit_Shell）內 3 cm，法線朝外，顏色用座艙圖集的 panel 色塊。
# 其他幾何、節點與 extras 與 v08 相同。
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
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

# 減速板標字：桿槽前端（y 32.04）與 RMP 1（y 32.27 起）之間
SPEEDBRAKE_LABEL = ((-0.20, 32.250, 'SPEED'), (-0.20, 32.232, 'BRAKE'))
# 機長眼位（Blender 座標；遊戲 pilotEye (−0.52, 5.65, −32.1) 加眼位偏移 0.06 m）
PILOT_EYE = Vector((-0.52, 32.10, 5.71))
OVHD_EMBED = 0.03      # 外殼牆往上伸入駕駛艙外殼的深度（m）
OVHD_SIDE_STEPS = 8    # 側牆沿機身方向的分段（貼合天花板曲線）

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def world_bvh(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    tree = BVHTree.FromBMesh(bm)
    bm.free()
    return tree


def swap_images(mat_name, swap):
    m = MAT.get(mat_name)
    if m is None:
        raise SystemExit(f'找不到材質 {mat_name}')
    done = set()
    for node in m.node_tree.nodes:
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
    missing = set(swap) - done
    if missing:
        raise SystemExit(f'{mat_name} 缺少貼圖節點：{sorted(missing)}')


# ---------------------------------------------------------------------------
# 1. 減速板標字：先檢查新位置從機長眼位看得到，再重新產生座艙圖集
# ---------------------------------------------------------------------------
dg = bpy.context.evaluated_depsgraph_get()
blocked = []
for lx, ly, lab in SPEEDBRAKE_LABEL:
    for dx in (-0.02, 0.0, 0.02):
        hit = bpy.context.scene.ray_cast(dg, Vector((lx + dx, ly, 5.3)), Vector((0, 0, -1)))
        if not hit[0]:
            raise SystemExit(f'找不到中央台上表面：{lab}')
        target = hit[1] + Vector((0, 0, 0.001))
        d = target - PILOT_EYE
        dist = d.length
        h = bpy.context.scene.ray_cast(dg, PILOT_EYE, d.normalized(), distance=dist - 0.005)
        if h[0]:
            blocked.append((lab, dx, h[4].name))
if blocked:
    raise SystemExit(f'減速板標字從機長眼位被遮住：{blocked}')
print('[v09] 減速板標字新位置可見')

print('[v09] 產生座艙貼圖集…')
CT.SPEEDBRAKE_LABEL = SPEEDBRAKE_LABEL
ck_base, ck_orm, ck_emis = CT.build(FONT_DIR, TEX_DIR, tag='v09')
swap_images('M_SLX_Cockpit_v05', {
    'T_SLX_Cockpit_v07_BaseColor': (ck_base, False),
    'T_SLX_Cockpit_v07_ORM': (ck_orm, True),
    'T_SLX_Cockpit_v07_Emissive': (ck_emis, False),
})

# ---------------------------------------------------------------------------
# 2. 頂板外殼：嵌入天花板
# ---------------------------------------------------------------------------
shell = world_bvh(OBJ['SLX_A350_Cockpit_Shell'])
ob = OBJ['SLX_A350_Cockpit_Overhead']
me = ob.data
mw = ob.matrix_world
inv = mw.inverted()
panel_mat = MAT['M_SLX_Cockpit_Ovhd_v08']
housing_mat = MAT['M_SLX_Cockpit_v05']
mats = list(me.materials)
panel_idx, housing_idx = mats.index(panel_mat), mats.index(housing_mat)
# panel 色塊 UV（座艙圖集色塊列）
sw_i = list(CT.SWATCHES).index('panel')
sw_u = (CT.SW_X0 + (sw_i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
sw_v = 1 - (CT.SW_Y0 + (sw_i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE

bm = bmesh.new()
bm.from_mesh(me)
bm.faces.ensure_lookup_table()
panel_faces = [f for f in bm.faces if f.material_index == panel_idx]
if len(panel_faces) != 1:
    raise SystemExit(f'頂板面數量不符：{len(panel_faces)}')
panel = panel_faces[0]
rot = mw.to_3x3()
others = [f for f in bm.faces if f is not panel]
bmesh.ops.delete(bm, geom=others, context='FACES')
loose = [v for v in bm.verts if not v.link_faces]
bmesh.ops.delete(bm, geom=loose, context='VERTS')
# 底面法線朝下（朝向駕駛）
if (rot @ panel.normal).z > 0:
    panel.normal_flip()

corners = [mw @ v.co for v in panel.verts]
xs = sorted({round(c.x, 4) for c in corners})
ys = sorted({round(c.y, 4) for c in corners})
x0, x1, y0, y1 = xs[0], xs[-1], ys[0], ys[-1]


def panel_z(y):
    """面板底面在 y 的高度（前低後高，線性）。"""
    za = next(c.z for c in corners if abs(c.y - y0) < 1e-3)
    zb = next(c.z for c in corners if abs(c.y - y1) < 1e-3)
    return za + (zb - za) * (y - y0) / (y1 - y0)


def ceiling_z(x, y):
    hit = shell.ray_cast(Vector((x, y, panel_z(y) - 0.05)), Vector((0, 0, 1)))
    if hit[0] is None:
        raise SystemExit(f'頂板上方找不到駕駛艙外殼：({x:.2f}, {y:.2f})')
    return hit[0].z + OVHD_EMBED


uvl = bm.loops.layers.uv.active
new_faces = []


def quad(pts, outward):
    vs = [bm.verts.new(inv @ p) for p in pts]
    f = bm.faces.new(vs)
    f.material_index = housing_idx
    f.normal_update()
    if (rot @ f.normal).dot(outward) < 0:
        f.normal_flip()
    for loop in f.loops:
        loop[uvl].uv = (sw_u, sw_v)
    new_faces.append(f)


ys_steps = [y0 + (y1 - y0) * k / OVHD_SIDE_STEPS for k in range(OVHD_SIDE_STEPS + 1)]
for x, sgn in ((x0, -1.0), (x1, 1.0)):
    for ya, yb in zip(ys_steps[:-1], ys_steps[1:]):
        quad([Vector((x, ya, panel_z(ya))), Vector((x, yb, panel_z(yb))),
              Vector((x, yb, ceiling_z(x, yb))), Vector((x, ya, ceiling_z(x, ya)))], Vector((sgn, 0, 0)))
for y, sgn in ((y1, 1.0), (y0, -1.0)):
    quad([Vector((x0, y, panel_z(y))), Vector((x1, y, panel_z(y))),
          Vector((x1, y, ceiling_z(x1, y))), Vector((x0, y, ceiling_z(x0, y)))], Vector((0, sgn, 0)))
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bm.normal_update()
bm.to_mesh(me)
bm.free()
me.update()
h_front = ceiling_z(x0, y1) - panel_z(y1)
h_aft = ceiling_z(x0, y0) - panel_z(y0)
print(f'[v09] 頂板外殼：{len(new_faces)} 面，前端牆高 {h_front:.3f} m、後端 {h_aft:.3f} m，共 {len(me.polygons)} 面')

# ---------------------------------------------------------------------------
# 3. 存檔與匯出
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
print('[v09] 完成', DST_BLEND, DST_GLB)
