# 台北101 v01：以腳本建模（造型依公開比例推算，數值需驗證）
# 用法：blender -b --factory-startup -P build_101_v01.py -- <out_blend> <out_glb> <tex_dir>
# 座標：Blender +Z 上、+Y 北；原點在塔基中心地面；1 單位 = 1 m
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector

OUT_BLEND, OUT_GLB, TEX = sys.argv[-3], sys.argv[-2], sys.argv[-1]
os.makedirs(TEX, exist_ok=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
for c in list(bpy.data.collections): bpy.data.collections.remove(c)
col = bpy.data.collections.new('Landmark_taipei_101'); bpy.context.scene.collection.children.link(col)
rep = {}

# ---------------------------------------------------------------------------
# 貼圖：帷幕玻璃（白天）與夜間窗光（自發光）。一張貼圖 = 4 格窗 × 2 層樓（8 m × 8.4 m）
# ---------------------------------------------------------------------------
R = 512
u = np.linspace(0, 1, R, endpoint=False)
U, V = np.meshgrid(u, u)
mull = ((U * 4) % 1 < 0.06)                      # 直向窗框
floor = ((V * 2) % 1 < 0.13)                     # 樓板帶
glass = np.zeros((R, R, 4), np.float32)
base = np.array([0.20, 0.42, 0.42])              # 藍綠玻璃
grad = 0.85 + 0.25 * ((V * 2) % 1)               # 每層由下往上略亮（天空反射）
for i in range(3): glass[..., i] = base[i] * grad
glass[mull] = [0.30, 0.38, 0.38, 1]
glass[floor] = [0.16, 0.24, 0.24, 1]
glass[..., 3] = 1
def save(name, arr, noncolor=False):
    im = bpy.data.images.new(name, R, R, alpha=False)
    if noncolor: im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.ascontiguousarray(arr[::-1]).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save()
    return im
img_glass = save('T_101_Glass_BaseColor', glass)
rng = np.random.default_rng(101)
lit = rng.random((2, 4)) < 0.7                   # 每格窗是否亮燈
night = np.zeros((R, R, 4), np.float32)
cellx = np.minimum((U * 4).astype(int), 3); celly = np.minimum((V * 2).astype(int), 1)
on = lit[celly, cellx] & ~mull & ~floor
night[on] = [1.0, 0.78, 0.48, 1]
night[..., 3] = 1
img_night = save('T_101_Glass_Emission', night)

def mat_glass():
    m = bpy.data.materials.new('M_101_Glass'); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img_glass
    e = nt.nodes.new('ShaderNodeTexImage'); e.image = img_night
    nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
    nt.links.new(e.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 1.0
    b.inputs['Metallic'].default_value = 0.6; b.inputs['Roughness'].default_value = 0.18
    return m
def mat_plain(name, rgb, metal=0.2, rough=0.5, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    if emit: b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = 1.0
    return m
M_GLASS = mat_glass()
M_FRAME = mat_plain('M_101_Frame', (0.55, 0.62, 0.62), 0.7, 0.35)
M_STONE = mat_plain('M_101_Podium', (0.62, 0.64, 0.63), 0.1, 0.6)
M_RUYI = mat_plain('M_101_Ruyi', (0.78, 0.72, 0.52), 0.8, 0.3)
M_SPIRE = mat_plain('M_101_Spire', (0.82, 0.84, 0.86), 0.9, 0.25)

# ---------------------------------------------------------------------------
# 斷面：正方形，四角各內縮兩階（鋸齒轉角）
# ---------------------------------------------------------------------------
def profile(w, notched=True):
    h = w / 2
    if not notched:
        return [(h, -h), (h, h), (-h, h), (-h, -h)]
    n1, n2 = 0.06 * w, 0.12 * w
    q = [(h, -h + n2), (h, h - n2), (h - n1, h - n2), (h - n1, h - n1), (h - n2, h - n1), (h - n2, h)]
    pts = []
    for k in range(4):                     # 依序旋轉 90°
        c, s = math.cos(k * math.pi / 2), math.sin(k * math.pi / 2)
        for x, y in q: pts.append((x * c - y * s, x * s + y * c))
    return pts

def loft(name, rings, mat, cap_top=True, cap_bottom=False, tile=(8.0, 8.4)):
    """rings: [(z, width), ...]；側面 UV 依水平展開長度與高度"""
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('UVMap')
    vrings = []
    for z, w, notched in rings:
        pts = profile(w, notched)
        vrings.append([bm.verts.new((x, y, z)) for x, y in pts])
    n = len(vrings[0])
    for r in range(len(vrings) - 1):
        a, b = vrings[r], vrings[r + 1]
        s0 = 0.0
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new((a[i], a[j], b[j], b[i]))
            seg = (a[j].co - a[i].co).length
            uvs = [(s0, a[i].co.z), (s0 + seg, a[j].co.z), (s0 + seg, b[j].co.z), (s0, b[i].co.z)]
            for l, (uu, vv) in zip(f.loops, uvs): l[uv].uv = (uu / tile[0], vv / tile[1])
            s0 += seg
    if cap_top:
        f = bm.faces.new(vrings[-1]); f.material_index = 1
    if cap_bottom:
        f = bm.faces.new(list(reversed(vrings[0]))); f.material_index = 1
    bm.normal_update()
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    me.materials.append(mat); me.materials.append(M_FRAME)
    o = bpy.data.objects.new(name, me); col.objects.link(o); return o

parts = []
# 基座（約 1–25 層）：寬 66 m 向上收至 52 m
parts.append(loft('LM101_Base', [(0, 66, True), (40, 62, True), (100, 52, True)], M_GLASS))
# 過渡帶（如意紋所在）
parts.append(loft('LM101_Transition', [(100, 50, True), (108, 50, True)], M_FRAME))
# 8 節寶塔式模組：每節約 34 m，下窄（44 m）上寬（52 m），節與節之間加窗框帶
z = 108.0; MOD_H = 34.0
for i in range(8):
    parts.append(loft(f'LM101_Module_{i+1}', [(z, 44, True), (z + MOD_H - 1.6, 52, True)], M_GLASS))
    parts.append(loft(f'LM101_ModuleBand_{i+1}', [(z + MOD_H - 1.6, 53, True), (z + MOD_H, 53, True)], M_FRAME))
    z += MOD_H
rep['modules_top'] = z
# 頂部（約 91–101 層）：逐級收小至屋頂 448 m
parts.append(loft('LM101_Crown_1', [(z, 40, True), (z + 22, 40, True)], M_GLASS)); z += 22
parts.append(loft('LM101_Crown_2', [(z, 30, True), (z + 20, 28, True)], M_GLASS)); z += 20
parts.append(loft('LM101_Crown_3', [(z, 20, False), (448 - 6, 16, False)], M_FRAME)); z = 448 - 6
parts.append(loft('LM101_Roof', [(z, 14, False), (448, 12, False)], M_FRAME))
# 尖塔 448 → 508 m
bpy.ops.mesh.primitive_cone_add(vertices=12, radius1=2.6, radius2=0.35, depth=60, location=(0, 0, 478))
sp = bpy.context.active_object; sp.name = 'LM101_Spire'; sp.data.materials.append(M_SPIRE)
for c in sp.users_collection: c.objects.unlink(sp)
col.objects.link(sp); parts.append(sp)
for k, zz in enumerate((458, 472, 488)):
    bpy.ops.mesh.primitive_torus_add(major_radius=2.4 - k * 0.5, minor_radius=0.35, major_segments=16, minor_segments=6, location=(0, 0, zz))
    t = bpy.context.active_object; t.name = f'LM101_SpireRing_{k}'; t.data.materials.append(M_SPIRE)
    for c in t.users_collection: c.objects.unlink(t)
    col.objects.link(t); parts.append(t)
# 如意紋：四面各一個圓形紋飾（過渡帶）
for k in range(4):
    ang = k * math.pi / 2
    d = 25.3
    loc = (math.cos(ang) * d, math.sin(ang) * d, 104)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=7.0, depth=0.8, location=loc, rotation=(math.pi / 2, 0, ang + math.pi / 2))
    r = bpy.context.active_object; r.name = f'LM101_Ruyi_{k}'; r.data.materials.append(M_RUYI)
    bpy.ops.mesh.primitive_torus_add(major_radius=5.0, minor_radius=0.6, major_segments=32, minor_segments=8, location=loc, rotation=(math.pi / 2, 0, ang + math.pi / 2))
    t = bpy.context.active_object; t.name = f'LM101_RuyiRim_{k}'; t.data.materials.append(M_RUYI)
    for o in (r, t):
        for c in o.users_collection: c.objects.unlink(o)
        col.objects.link(o); parts.append(o)
# 購物中心基座：塔東側的低矮量體，屋頂分階
def boxobj(name, size, loc, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc); o = bpy.context.active_object
    o.name = name; o.scale = size; bpy.ops.object.transform_apply(scale=True); o.data.materials.append(mat)
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o); return o
parts.append(boxobj('LM101_Podium_A', (150, 105, 30), (95, 0, 15), M_STONE))
parts.append(boxobj('LM101_Podium_B', (120, 80, 6), (100, 0, 33), M_STONE))
parts.append(boxobj('LM101_PodiumGlass', (2, 90, 18), (19.8, 0, 14), M_GLASS))

# ---------------------------------------------------------------------------
# 合併成 LOD0；另建 LOD1（無鋸齒、少面）與碰撞體
# ---------------------------------------------------------------------------
bpy.ops.object.select_all(action='DESELECT')
for o in parts: o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
lod0 = bpy.context.active_object; lod0.name = 'LM_101_LOD0'; lod0.data.name = 'LM_101_LOD0'
bpy.ops.object.shade_flat()
rings1 = [(0, 66, False), (100, 52, False), (108, 50, False)]
z = 108.0
lod1_parts = []
lod1_parts.append(loft('L1_Base', [(0, 66, False), (100, 52, False)], M_GLASS))
for i in range(8):
    lod1_parts.append(loft(f'L1_M{i}', [(z, 44, False), (z + MOD_H, 52, False)], M_GLASS)); z += MOD_H
lod1_parts.append(loft('L1_Crown', [(z, 40, False), (448, 14, False)], M_GLASS))
bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=2.6, radius2=0.3, depth=60, location=(0, 0, 478))
s1 = bpy.context.active_object; s1.data.materials.append(M_SPIRE); lod1_parts.append(s1)
lod1_parts.append(boxobj('L1_Podium', (150, 105, 30), (95, 0, 15), M_STONE))
bpy.ops.object.select_all(action='DESELECT')
for o in lod1_parts:
    if o.name not in col.objects:
        for c in o.users_collection: c.objects.unlink(o)
        col.objects.link(o)
    o.select_set(True)
bpy.context.view_layer.objects.active = lod1_parts[0]
bpy.ops.object.join(); lod1 = bpy.context.active_object; lod1.name = 'LM_101_LOD1'; lod1.data.name = 'LM_101_LOD1'
bpy.ops.object.shade_flat()
coll = loft('Collider_LM_taipei_101', [(0, 66, False), (448, 40, False)], M_FRAME)
coll['collider'] = True; coll.hide_render = True
root = bpy.data.objects.new('Landmark_taipei_101', None); col.objects.link(root)
for o in (lod0, lod1, coll): o.parent = root
root['lod_distances_m'] = [0, 2500]
root['note'] = '台北101 v01；LOD0 近景、LOD1 遠景（>2.5 km）；Collider 不繪製'
def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
rep['tris'] = {'LOD0': tris(lod0), 'LOD1': tris(lod1), 'collider': tris(coll)}
rep['height'] = max((lod0.matrix_world @ v.co).z for v in lod0.data.vertices)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
print('REPORT', json.dumps(rep))
