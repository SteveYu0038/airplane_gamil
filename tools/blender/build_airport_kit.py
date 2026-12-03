# 機場套件 v01（松山、花蓮共用）：航廈大／小、空橋、塔台、棚廠
# 用法：blender -b --factory-startup -P build_airport_kit_v01.py -- <out_blend> <out_glb> <tex_dir>
# 座標：Blender +Z 上；各元件原點在地面中心；航廈的「空側」（停機坪側）朝 -X；1 單位 = 1 m
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector, Matrix

OUT_BLEND, OUT_GLB, TEX = sys.argv[-3], sys.argv[-2], sys.argv[-1]
os.makedirs(TEX, exist_ok=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
col = bpy.data.collections.new('AirportKit'); bpy.context.scene.collection.children.link(col)
rep = {}

# ---------------- 貼圖：帷幕玻璃（3 m 窗格 × 1 層 4.5 m）與夜間光 ----------------
R = 256
u = np.linspace(0, 1, R, endpoint=False); U, V = np.meshgrid(u, u)
mull = (U * 2) % 1 < 0.05; tran = (V % 1) < 0.06
g = np.zeros((R, R, 4), np.float32); g[..., 0], g[..., 1], g[..., 2] = 0.30, 0.42, 0.50
g[..., :3] *= (0.8 + 0.35 * V)[..., None]; g[mull] = [0.62, 0.65, 0.68, 1]; g[tran] = [0.55, 0.58, 0.6, 1]; g[..., 3] = 1
n = np.zeros((R, R, 4), np.float32); n[~mull & ~tran] = [1.0, 0.86, 0.62, 1]; n[..., 3] = 1
def save(name, arr):
    im = bpy.data.images.new(name, R, R, alpha=False); im.pixels.foreach_set(np.ascontiguousarray(arr[::-1]).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save(); return im
IG, IN = save('T_APT_Glass_BaseColor', g), save('T_APT_Glass_Emission', n)
def mat(name, rgb, metal=0.1, rough=0.6, img=None, emi=None, emit_rgb=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    if img:
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
    if emi:
        e = nt.nodes.new('ShaderNodeTexImage'); e.image = emi; nt.links.new(e.outputs['Color'], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1.0
    if emit_rgb:
        b.inputs['Emission Color'].default_value = (*emit_rgb, 1); b.inputs['Emission Strength'].default_value = 1.0
    return m
M = {'glass': mat('M_APT_Glass', (1, 1, 1), 0.5, 0.15, IG, IN), 'concrete': mat('M_APT_Concrete', (0.80, 0.79, 0.76), 0.0, 0.8),
     'roof': mat('M_APT_Roof', (0.78, 0.80, 0.83), 0.7, 0.35), 'steel': mat('M_APT_Steel', (0.42, 0.45, 0.48), 0.6, 0.45),
     'dark': mat('M_APT_Dark', (0.12, 0.13, 0.14), 0.2, 0.6), 'accent': mat('M_APT_Accent', (0.15, 0.36, 0.62), 0.2, 0.5),
     'rubber': mat('M_APT_Rubber', (0.05, 0.05, 0.05), 0.0, 0.9), 'beacon': mat('M_APT_Beacon', (0.1, 0.9, 0.3), 0.0, 0.4, emit_rgb=(0.1, 1.0, 0.35)),
     'warn': mat('M_APT_Warning', (0.95, 0.7, 0.1), 0.0, 0.6)}

def new_obj(name, bm, mats):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    o = bpy.data.objects.new(name, me); col.objects.link(o); return o
def box(bm, c, s, mi=0, uvscale=None, rotz=0.0):
    r = bmesh.ops.create_cube(bm, size=1.0); vs = r['verts']
    bmesh.ops.transform(bm, matrix=Matrix.Translation(c) @ Matrix.Rotation(rotz, 4, 'Z') @ Matrix.Diagonal((*s, 1)), verts=vs)
    fs = {f for v in vs for f in v.link_faces}
    for f in fs: f.material_index = mi
    if uvscale:
        uvl = bm.loops.layers.uv.verify()
        for f in fs:
            nrm = f.normal
            for l in f.loops:
                p = l.vert.co
                a = p.y if abs(nrm.x) > 0.5 else p.x
                l[uvl].uv = (a / uvscale[0], p.z / uvscale[1])
    return fs
def cyl(bm, c, r1, r2, h, seg=16, mi=0, rotx=0.0):
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(c) @ Matrix.Rotation(rotx, 4, 'X'), verts=res['verts'])
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi

# ---------------- 航廈（L 長度可變）：基座、帷幕牆、弧形屋頂、車道雨遮、屋頂設備 ----------------
def terminal(name, L):
    bm = bmesh.new(); D = 60.0
    box(bm, (0, 0, 4.5), (D, L, 9), 1)                                     # 一樓基座（混凝土）
    box(bm, (-D / 2 - 0.3, 0, 4.0), (0.6, L - 4, 6.5), 0, (6, 4.5))        # 一樓空側玻璃
    box(bm, (2, 0, 14.5), (D - 8, L - 6, 11), 1)                           # 二樓出境大廳量體
    box(bm, (-D / 2 + 4 - 0.3, 0, 14.5), (0.6, L - 10, 10), 0, (6, 4.5))   # 二樓空側帷幕
    box(bm, (D / 2 - 0.3, 0, 14.5), (0.6, L - 10, 10), 0, (6, 4.5))        # 陸側帷幕
    # 弧形屋頂：沿 Y 方向的拱形斷面擠出
    segs = 14; W = D + 14; rise = 6.5; z0 = 20.2
    prof = [(-W / 2 + W * i / segs, z0 + rise * math.sin(math.pi * i / segs)) for i in range(segs + 1)]
    top = [bm.verts.new((x, -L / 2 - 4, z)) for x, z in prof]; bot = [bm.verts.new((x, L / 2 + 4, z)) for x, z in prof]
    for i in range(segs):
        f = bm.faces.new((top[i], top[i + 1], bot[i + 1], bot[i])); f.material_index = 2
    tt = [bm.verts.new((x, -L / 2 - 4, z - 0.9)) for x, z in prof]; bb = [bm.verts.new((x, L / 2 + 4, z - 0.9)) for x, z in prof]
    for i in range(segs):
        f = bm.faces.new((tt[i + 1], tt[i], bb[i], bb[i + 1])); f.material_index = 2
    for a, b, c, d in ((top, tt, None, None), (bot, bb, None, None)):
        for i in range(segs):
            f = bm.faces.new((a[i], a[i + 1], b[i + 1], b[i])); f.material_index = 2
    for side in (top, bot):
        pass
    # 陸側車道雨遮與柱
    box(bm, (D / 2 + 9, 0, 10.6), (16, L - 20, 0.8), 2)
    for y in np.arange(-L / 2 + 16, L / 2 - 15, 24):
        box(bm, (D / 2 + 15, y, 5.2), (0.8, 0.8, 10.4), 3)
    # 屋頂空調設備與藍色識別帶
    for y in np.arange(-L / 2 + 30, L / 2 - 29, 45):
        box(bm, (8, y, z0 + rise + 1.2), (10, 6, 2.4), 3)
    box(bm, (-D / 2 - 0.5, 0, 9.4), (0.8, L, 0.8), 4)
    bm.normal_update()
    return new_obj(name, bm, [M['glass'], M['concrete'], M['roof'], M['steel'], M['accent']])

# ---------------- 空橋：旋轉台、伸縮通道（含窗帶）、機門艙、支撐輪架（朝 -X 伸出） ----------------
def jetbridge(name):
    bm = bmesh.new()
    cyl(bm, (0, 0, 4.0), 3.0, 3.0, 8.0, 16, 1)
    box(bm, (-14, 0, 6.2), (24, 3.6, 3.4), 2)
    box(bm, (-14, 0, 6.6), (23, 3.7, 0.8), 0, (6, 4.5))
    box(bm, (-28, 0, 6.2), (5, 4.6, 4.0), 2)
    box(bm, (-30.8, 0, 6.2), (0.6, 3.6, 3.0), 4)
    box(bm, (-22, 0, 2.3), (0.9, 0.9, 4.6), 3)
    box(bm, (-22, 0, 0.5), (1.4, 3.2, 1.0), 3)
    cyl(bm, (-22, 1.3, 0.55), 0.55, 0.55, 0.5, 12, 5, rotx=math.pi / 2)
    cyl(bm, (-22, -1.3, 0.55), 0.55, 0.55, 0.5, 12, 5, rotx=math.pi / 2)
    bm.normal_update()
    return new_obj(name, bm, [M['glass'], M['concrete'], M['steel'], M['dark'], M['warn'], M['rubber']])

# ---------------- 塔台：肋條塔身、外傾玻璃塔頂、環形走道、天線與信標 ----------------
def tower(name, H=52.0):
    bm = bmesh.new()
    cyl(bm, (0, 0, 1.0), 9, 9, 2, 8, 1)
    cyl(bm, (0, 0, H / 2), 3.6, 4.6, H, 16, 1)
    for k in range(8):
        a = k * math.pi / 4
        box(bm, (math.cos(a) * 4.2, math.sin(a) * 4.2, H / 2), (0.7, 0.7, H - 4), 2, rotz=a)
    cyl(bm, (0, 0, H + 1.0), 8.5, 8.5, 2.0, 8, 1)
    cyl(bm, (0, 0, H + 4.8), 9.2, 7.6, 5.6, 8, 0)
    cyl(bm, (0, 0, H + 8.0), 9.8, 9.8, 0.8, 8, 2)
    cyl(bm, (0, 0, H + 1.2), 10.2, 10.2, 0.25, 8, 2)
    box(bm, (0, 0, H + 10.5), (0.25, 0.25, 5), 2)
    box(bm, (3, 2, H + 9.6), (0.2, 0.2, 3), 2)
    cyl(bm, (0, 0, H + 13.2), 0.6, 0.6, 0.8, 8, 3)
    bm.normal_update()
    return new_obj(name, bm, [M['glass'], M['concrete'], M['steel'], M['beacon']])

# ---------------- 棚廠：拱頂、大門、側附屬建築 ----------------
def hangar(name, W=70.0, Dp=60.0):
    bm = bmesh.new(); segs = 16; rise = 22.0
    prof = [(-W / 2 + W * i / segs, 4 + rise * math.sin(math.pi * i / segs)) for i in range(segs + 1)]
    fr = [bm.verts.new((x, -Dp / 2, z)) for x, z in prof] + [bm.verts.new((W / 2, -Dp / 2, 0)), bm.verts.new((-W / 2, -Dp / 2, 0))]
    bk = [bm.verts.new((x, Dp / 2, z)) for x, z in prof] + [bm.verts.new((W / 2, Dp / 2, 0)), bm.verts.new((-W / 2, Dp / 2, 0))]
    for i in range(segs):
        f = bm.faces.new((fr[i + 1], fr[i], bk[i], bk[i + 1])); f.material_index = 0
    f = bm.faces.new(list(reversed(fr))); f.material_index = 1
    f = bm.faces.new(bk); f.material_index = 2
    for a, b in ((fr[-1], fr[0]), (bk[0], bk[-1])):
        pass
    f = bm.faces.new((fr[-1], fr[0], bk[0], bk[-1])); f.material_index = 2
    f = bm.faces.new((fr[segs], fr[-2], bk[-2], bk[segs])); f.material_index = 2
    box(bm, (W / 2 + 6, 0, 5), (12, Dp * 0.7, 10), 2)
    bm.normal_update()
    return new_obj(name, bm, [M['roof'], M['dark'], M['concrete']])

parts = {'APT_Terminal_L': terminal('APT_Terminal_L', 300), 'APT_Terminal_S': terminal('APT_Terminal_S', 160),
         'APT_JetBridge': jetbridge('APT_JetBridge'), 'APT_Tower': tower('APT_Tower'), 'APT_Hangar': hangar('APT_Hangar')}
x = 0
for k, o in parts.items():
    o.location = (x, 0, 0); x += 400
    o['kit_note'] = '原點在地面中心；航廈與空橋的空側朝 -X'
def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
rep['tris'] = {k: tris(o) for k, o in parts.items()}
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
for o in parts.values(): o.location = (0, 0, 0)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
print('REPORT', json.dumps(rep))
