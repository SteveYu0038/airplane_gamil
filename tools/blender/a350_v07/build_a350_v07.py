# A350-1000 v07（精細化 F10，Mac 檢核 3 回饋）：尾翼標誌、機身「1000」標字、中央台減速板標字。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v07.py -- <參數>）：
#   python -I build_a350_v07.py <v06 .blend> <輸出 v07 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾> <v01 機身側視貼圖>
#
# 以 v06 為底：
#   1. 尾翼「S」標誌 SLX_A350_TailLogo_<側>：移除實心化（Solidify）修改器與側壁面，頂點沿 ±x 投射到
#      垂直尾翼外表面外 6 mm（先把長於 0.12 m 的邊細分，貼合曲面），法線朝外。v06 以前左側標誌約 9 成頂點埋在尾翼表面內（白天破碎），
#      側壁在夜間從正後方看會變成發光細線。
#   2. 機身「1000」移到客艙窗下方、金色斜帶之後（a350_v02/a350_textures.py 的 layout 覆寫），
#      重新產生 T_SLX_Fuselage_v07_{BaseColor,ORM}；法線貼圖與 v02 相同，不更換。材質名稱不變。
#   3. 中央台「SPEED BRAKE」移離側緣並分兩行（a350_v05/cockpit_textures_v05.py），
#      重新產生 T_SLX_Cockpit_v07_{BaseColor,ORM,Emissive}。材質名稱 M_SLX_Cockpit_v05 不變。
# 其他幾何、節點與 extras 與 v06 相同。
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
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v02'))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import a350_shape as S  # noqa: E402
import a350_textures as T  # noqa: E402
import cockpit_textures_v05 as CT  # noqa: E402

# 「1000」新位置：y −18.70～−21.60（金色斜帶之後的深藍區）、z 4.45～5.50（客艙窗下緣約 5.8 之下）
NUM_LAYOUT = (-21.60, -18.70, 4.45, 5.50)
# 減速板標字：桿槽內側、分兩行
SPEEDBRAKE_LABEL = ((-0.19, 32.092, 'SPEED'), (-0.19, 32.074, 'BRAKE'))
LOGO_OFFSET = 0.006
LOGO_MAX_EDGE = 0.12

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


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
# 1. 尾翼標誌：平貼到尾翼外表面
# ---------------------------------------------------------------------------
def world_bvh(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    tree = BVHTree.FromBMesh(bm)
    bm.free()
    return tree


surfaces = [world_bvh(OBJ['SLX_A350_Vertical_Tail']), world_bvh(OBJ['SLX_A350_Rudder'])]
for side, sgn in (('L', -1.0), ('R', 1.0)):
    o = OBJ[f'SLX_A350_TailLogo_{side}']
    for mod in list(o.modifiers):
        if mod.type == 'SOLIDIFY':
            o.modifiers.remove(mod)
    mw = o.matrix_world
    inv = mw.inverted()
    bm = bmesh.new()
    bm.from_mesh(o.data)
    rot = mw.to_3x3()
    walls = [f for f in bm.faces if abs((rot @ f.normal).normalized().x) < 0.5]
    bmesh.ops.delete(bm, geom=walls, context='FACES')
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')
    # 細分長邊，投射後才貼合前緣附近的曲面（否則平面三角形切進尾翼表面，邊緣呈鋸齒）
    for _ in range(4):
        long_edges = [e for e in bm.edges if ((mw @ e.verts[0].co) - (mw @ e.verts[1].co)).length > LOGO_MAX_EDGE]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    moved, missed = 0, 0
    for v in bm.verts:
        w = mw @ v.co
        best = None
        for tree in surfaces:
            hit = tree.ray_cast(Vector((sgn * 3.0, w.y, w.z)), Vector((-sgn, 0.0, 0.0)))
            if hit[0] is not None and (best is None or sgn * hit[0].x > sgn * best.x):
                best = hit[0]
        if best is None:
            missed += 1
            continue
        v.co = inv @ Vector((best.x + sgn * LOGO_OFFSET, w.y, w.z))
        moved += 1
    for f in bm.faces:
        if (rot @ f.normal).x * sgn < 0:
            f.normal_flip()
    bm.normal_update()
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()
    print(f'[v07] 尾翼標誌 {side}：移除側壁 {len(walls)} 面，投射 {moved} 頂點，未命中 {missed}，剩 {len(o.data.polygons)} 面')
    if missed > len(o.data.vertices) * 0.05:
        raise SystemExit(f'尾翼標誌 {side} 有太多頂點投射不到尾翼表面：{missed}')

# ---------------------------------------------------------------------------
# 2. 機身貼圖（「1000」位置）
# ---------------------------------------------------------------------------
print('[v07] 產生機身貼圖…')
fonts = {
    'latin600': T.font(os.path.join(FONT_DIR, 'CormorantGaramond-600.ttf'), 220),
    'latin700': T.font(os.path.join(FONT_DIR, 'CormorantGaramond-700.ttf'), 260),
    'serif_latin': T.font(os.path.join(FONT_DIR, 'NotoSerifTC-latin-600.ttf'), 160),
    'zh700': T.font(os.path.join(FONT_DIR, 'NotoSerifTC-700.ttf'), 200),
}
fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
tmp = tempfile.mkdtemp(prefix='a350v07_')
T.make_fuselage(fus, V01_FUSELAGE, fonts, tmp, log=print, layout={'num': NUM_LAYOUT}, tag='v07')
os.makedirs(TEX_DIR, exist_ok=True)
fus_base = os.path.join(TEX_DIR, 'T_SLX_Fuselage_v07_BaseColor.png')
fus_orm = os.path.join(TEX_DIR, 'T_SLX_Fuselage_v07_ORM.png')
shutil.copyfile(os.path.join(tmp, 'T_SLX_Fuselage_v07_BaseColor.png'), fus_base)
shutil.copyfile(os.path.join(tmp, 'T_SLX_Fuselage_v07_ORM.png'), fus_orm)
shutil.rmtree(tmp, ignore_errors=True)
swap_images('M_SLX_Fuselage_v02', {
    'T_SLX_Fuselage_v02_BaseColor': (fus_base, False),
    'T_SLX_Fuselage_v02_ORM': (fus_orm, True),
})

# ---------------------------------------------------------------------------
# 3. 座艙貼圖（減速板標字）
# ---------------------------------------------------------------------------
print('[v07] 產生座艙貼圖集…')
CT.SPEEDBRAKE_LABEL = SPEEDBRAKE_LABEL
ck_base, ck_orm, ck_emis = CT.build(FONT_DIR, TEX_DIR, tag='v07')
swap_images('M_SLX_Cockpit_v05', {
    'T_SLX_Cockpit_v05_BaseColor': (ck_base, False),
    'T_SLX_Cockpit_v05_ORM': (ck_orm, True),
    'T_SLX_Cockpit_v05_Emissive': (ck_emis, False),
})

# ---------------------------------------------------------------------------
# 4. 存檔與匯出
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
print('[v07] 完成', DST_BLEND, DST_GLB)
