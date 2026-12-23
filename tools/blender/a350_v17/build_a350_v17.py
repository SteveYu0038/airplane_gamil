# A350-1000 v17（精細化 F20）：機翼、尾翼與操縱面的表面法線修正。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v17.py -- <參數>）：
#   python -I build_a350_v17.py <v16 .blend> <輸出 v17 .blend> <貼圖資料夾> <輸出 .glb>
#
# v02 起翼面零件整件設為平滑著色，端面、開槽側壁與上下表面共用頂點法線，
# 平坦的蒙皮在每塊縫翼、擾流板、襟翼邊緣出現假的明暗起伏（像枕頭）。
# v17 把夾角超過 SHARP_DEG 的邊標為銳邊，匯出時在該處分開法線；形狀、面數、UV、節點與樞軸都不變。
#   門檻依據：機翼的稜邊以 80° 以上（2,523 條）為主，30～50° 之間只有 38 條。
#
# 法線正確後，固定翼面上「操縱面後方的開槽側壁」會反射天空，在縫隙露出白點。
# 即時光照不知道這些面被遮住，因此以頂點色（glTF COLOR_0，與底色相乘）壓暗，不增加材質與繪製呼叫。
# 垂直尾翼與方向舵是碳纖材質，透明塗層 0.88 的反射不受底色影響，壓暗無效；
# 這兩處的側壁拆成獨立零件 <名稱>_Slot，改用無塗層的消光深色材質，並掛在原節點下隨舵面轉動。
import math
import os
import re
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.geometry import tessellate_polygon  # noqa: E402

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
SHARP_DEG = 50
PARTS = re.compile(r'^SLX_A350_(Wing|Winglet|DroopNose|Slat_\d|Flap_In|Flap_Out|Spoiler_\d|Aileron|Horizontal_Tail|Elevator)_[LR]$'
                   r'|^SLX_A350_(Vertical_Tail|Rudder)$')
EXPECTED = 2 * (1 + 1 + 1 + 6 + 2 + 7 + 1 + 1 + 1) + 2

bpy.ops.wm.open_mainfile(filepath=SRC)
targets = [o for o in bpy.data.objects if o.type == 'MESH' and PARTS.match(o.name)]
if len(targets) != EXPECTED:
    raise SystemExit(f'翼面零件數不符：{len(targets)}（預期 {EXPECTED}）')
done = set()
marked = tris = 0
for ob in sorted(targets, key=lambda o: o.name):
    me = ob.data
    if me.name in done:                                # 左右共用網格時只處理一次
        continue
    done.add(me.name)
    before = (len(me.vertices), len(me.polygons))
    bm = bmesh.new()
    bm.from_mesh(me)
    n = 0
    for e in bm.edges:
        if len(e.link_faces) == 2 and math.degrees(e.calc_face_angle(0)) > SHARP_DEG:
            e.smooth = False
            n += 1
    bm.to_mesh(me)
    bm.free()
    me.update()
    if (len(me.vertices), len(me.polygons)) != before:
        raise SystemExit(f'{ob.name} 幾何改變')
    marked += n
    tris += sum(len(p.vertices) - 2 for p in me.polygons)
    print(f'[v17] {ob.name}：銳邊 {n}')
print(f'[v17] {len(targets)} 個零件（{len(done)} 個網格、{tris} 三角面），共標記 {marked} 條銳邊')

# ---- 開槽側壁壓暗 ----
SLOT_TINT = 0.18         # 線性值；縫隙內以陰影為主，放下襟翼時仍看得出是灰色結構
SLOT_REACH = 0.6         # m，沿法線在此距離內碰到對面零件即視為開槽內
SLOT_LAYER = 'SlotShade'
# 要壓暗的零件 → 對面的零件。襟翼與擾流板放出後前緣會露出，維持蒙皮色，不列入。
FACING = {}
for sd in 'LR':
    FACING[f'Wing_{sd}'] = rf'(Flap_In|Flap_Out|Spoiler_\d|Aileron)_{sd}'
    FACING[f'Aileron_{sd}'] = f'(Wing|Flap_Out)_{sd}'
    FACING[f'Horizontal_Tail_{sd}'] = f'Elevator_{sd}'
    FACING[f'Elevator_{sd}'] = f'Horizontal_Tail_{sd}'
FACING['Vertical_Tail'] = 'Rudder'
FACING['Rudder'] = 'Vertical_Tail'


def world_bvh(objs):
    verts, polys = [], []
    for o in objs:
        base = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        polys += [[base + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(verts, polys)


SPLIT = ('Vertical_Tail', 'Rudder')


def slot_material():
    mat = bpy.data.materials.new('M_SLX_SlotShade')
    mat.use_nodes = True
    b = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (0.012, 0.013, 0.016, 1)
    b.inputs['Roughness'].default_value = 0.95
    b.inputs['Metallic'].default_value = 0.0
    return mat


def split_slot(src, faces):
    """把指定面移到 <名稱>_Slot 子物件；兩者的面數總和不變。"""
    total = len(src.data.polygons)
    new = src.copy()
    new.data = src.data.copy()
    new.name = new.data.name = src.name + '_Slot'
    for k in list(new.keys()):
        del new[k]
    for col in src.users_collection:
        col.objects.link(new)
    for o, drop in ((src, lambda i: i in faces), (new, lambda i: i not in faces)):
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if drop(f.index)], context='FACES')
        bm.to_mesh(o.data)
        bm.free()
    if len(src.data.polygons) + len(new.data.polygons) != total:
        raise SystemExit(f'{src.name} 拆分後面數不符')
    new.data.materials.clear()
    new.data.materials.append(SLOT_MAT)
    new.parent = src
    new.matrix_parent_inverse.identity()
    new.matrix_basis.identity()


SLOT_MAT = slot_material()
found = {}
for part, pattern in FACING.items():
    ob = bpy.data.objects['SLX_A350_' + part]
    others = [o for o in targets if re.fullmatch('SLX_A350_' + pattern, o.name)]
    if not others:
        raise SystemExit(f'{part} 找不到對面的零件')
    tree = world_bvh(others)
    me = ob.data
    mw = ob.matrix_world
    rot = mw.to_3x3()
    shaded, area = set(), 0.0
    for p in me.polygons:
        pts = [mw @ me.vertices[i].co for i in p.vertices]
        n = (rot @ p.normal).normalized()
        hit = total = 0.0
        for tri in tessellate_polygon([pts]):          # 側壁是大型多邊形，逐三角形取樣並以面積加權
            a, b, c = (pts[i] for i in tri)
            w = (b - a).cross(c - a).length / 2
            total += w
            loc, hn, _, _ = tree.ray_cast((a + b + c) / 3 + n * 0.002, n, SLOT_REACH)
            if loc is not None and hn.dot(n) < 0:      # 只認正面相對，排除從零件內部射出
                hit += w
        if total and hit / total > 0.5:
            shaded.add(p.index)
            area += p.area
    if not shaded:
        raise SystemExit(f'{part} 沒有開槽側壁')
    found[part] = shaded
    print(f'[v17] {part}：開槽側壁 {len(shaded)}/{len(me.polygons)} 面、{area:.1f} m²')

# 全部判定完才改網格，避免先拆的零件影響對面零件的射線結果
for part, shaded in found.items():
    ob = bpy.data.objects['SLX_A350_' + part]
    if part in SPLIT:
        split_slot(ob, shaded)
        continue
    me = ob.data
    layer = me.color_attributes.new(SLOT_LAYER, 'FLOAT_COLOR', 'CORNER')
    for p in me.polygons:
        t = SLOT_TINT if p.index in shaded else 1.0
        for li in p.loop_indices:
            layer.data[li].color = (t, t, t, 1.0)
    me.color_attributes.active_color = layer
    me.color_attributes.render_color_index = me.color_attributes.find(SLOT_LAYER)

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
print('[v17] 完成', DST_BLEND, DST_GLB)
