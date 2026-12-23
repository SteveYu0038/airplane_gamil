# A350-1000 v31（精細化 F34）：機輪重建。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v31.py -- <參數>）：
#   python -I build_a350_v31.py <v30 .blend> <輸出 v31 .blend> <貼圖資料夾> <輸出 .glb>
#
# 14 個機輪原本輪圈是 24 邊形、輪面幾乎全平，胎壁沒有層次。v31 重建為：
#   輪胎：四道排水溝、胎肩、胎壁凸環，胎面磨損較淺、胎壁較深（頂點色）
#   輪圈：32 等分，外緣翻邊、下凹輪面、九個通風孔、螺栓圈與輪轂蓋，煞車粉塵與孔洞以頂點色表現
# 外徑、胎寬與輪圈半徑沿用 v04，落地高度不變；孔數與輪面造型為推估（需驗證）。節點、樞軸與材質不變，不增加繪製呼叫。
import math
import os
import sys

import bpy
from mathutils import Vector, noise

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
P = 'SLX_A350_'
SEG, HOLES, BOLTS = 32, 9, 12
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects
RUBBER, METAL, TITAN = 0, 1, 2

# （軸向／半寬, 半徑／外徑, 頂點色）；軸向正值為輪面朝外側
G = 0.018                                    # 溝深（外徑比例）
TREAD, WALL, GROOVE = 1.0, 0.62, 0.30


def groove(c, w=0.026):
    return [(c + w, 1.0, TREAD), (c, 1.0 - G, GROOVE), (c - w, 1.0, TREAD)]


TYRE = ([(0.90, 0.560, 0.45), (0.965, 0.620, 0.55), (0.985, 0.690, WALL), (1.000, 0.700, 0.80), (1.000, 0.752, 0.80), (0.982, 0.765, WALL),
         (0.940, 0.905, WALL), (0.905, 0.945, 0.75), (0.800, 0.976, 0.90), (0.62, 0.991, TREAD)]
        + groove(0.43) + groove(0.145) + groove(-0.145) + groove(-0.43)
        + [(-0.62, 0.991, TREAD), (-0.832, 0.974, 0.90), (-0.945, 0.935, 0.7), (-1.000, 0.752, WALL), (-0.90, 0.560, 0.45)])
# 輪圈外側：翻邊、內斜面、輪面、通風孔帶、螺栓圈、輪轂蓋
RIM = [(0.90, 0.562, 0.80), (0.945, 0.548, 1.0), (0.935, 0.522, 1.0), (0.80, 0.500, 0.75), (0.70, 0.470, 0.55), (0.66, 0.330, 0.70),
       (0.70, 0.250, 0.95), (0.74, 0.180, 0.90), (0.74, 0.118, 0.65)]
CAP = [(0.70, 0.116, 0.60), (0.84, 0.110, 1.0), (0.885, 0.088, 1.0), (0.895, 0.0, 0.95)]


def build(name):
    ob = OBJ[P + name]
    me = ob.data
    old = [v.co for v in me.vertices]
    R = max(math.hypot(v.y, v.z) for v in old)
    hw = max(abs(v.x) for v in old)
    metal = [me.vertices[i].co for p in me.polygons if p.material_index == METAL for i in p.vertices]
    out = 1 if sum(v.x for v in metal) > 0 else -1       # 輪面朝向
    names = [m.name for m in me.materials]
    if names != ['M_SLX_RubberTire', 'M_SLX_GearStrut', 'M_SLX_Titanium']:
        raise SystemExit(f'{name} 材質順序不同：{names}')
    V, F, M, C, sharp = [], [], [], [], set()

    def add(x, r, a, c):
        V.append(Vector((x * hw * out, r * R * math.cos(a), r * R * math.sin(a))))
        C.append(c)
        return len(V) - 1

    def lathe(prof, mat, shade, flip=False):
        rings = [[add(x, r, 2 * math.pi * k / SEG, shade(c, k)) for k in range(SEG)] if r > 1e-6 else [add(x, 0.0, 0.0, c)] for x, r, c in prof]
        for a, b in zip(rings, rings[1:]):
            for k in range(SEG):
                k1 = (k + 1) % SEG
                f = (a[k], a[k1], b[0]) if len(b) == 1 else (a[k], a[k1], b[k1], b[k])
                F.append(f if (out < 0) != flip else f[::-1])
                M.append(mat)

    def grit(c, k):                                       # 沿圓周的細微濃淡；取圓上的點，頭尾相接
        a = 2 * math.pi * k / SEG
        return c * (1 + 0.10 * noise.noise(Vector((2 * math.cos(a), 2 * math.sin(a), R * 9))))

    lathe(TYRE, RUBBER, grit)
    lathe(RIM, METAL, grit, True)   # 剖面由外往軸心走，面的方向與輪胎相反
    lathe(CAP, METAL, grit, True)

    def patch(r, a, rr, ra, lift, mat, col, n, height=0.0):
        """輪面上的橢圓片；height > 0 時為凸起圓柱。r、rr 為半徑方向，ra 為圓周方向（外徑比例）。"""
        def face_x(q):
            for (x0, r0, _), (x1, r1, _) in zip(RIM, RIM[1:]):
                if r1 <= q <= r0:
                    return x0 + (x1 - x0) * (r0 - q) / (r0 - r1)
            return RIM[-1][0]

        def ring(dx, s=1.0):
            ids = []
            for k in range(n):
                t = 2 * math.pi * k / n
                u, w = r + rr * s * math.cos(t), ra * s * math.sin(t)
                q, b = math.hypot(u, w), a + math.atan2(w, u)
                ids.append(add(face_x(q) + dx, q, b, col))
            return ids
        top = ring(lift + height)
        if height:
            base = ring(-0.01)
            for k in range(n):
                k1 = (k + 1) % n
                f = (base[k], base[k1], top[k1], top[k])
                F.append(f[::-1] if out < 0 else f)
                M.append(mat)
        F.append(tuple(top) if out > 0 else tuple(top[::-1]))
        M.append(mat)

    for k in range(HOLES):
        patch(0.402, 2 * math.pi * (k + 0.5) / HOLES, 0.040, 0.062, 0.012, METAL, 0.035, 10)
    for k in range(BOLTS):
        patch(0.283, 2 * math.pi * k / BOLTS, 0.014, 0.014, 0.0, TITAN, 0.9, 6, height=0.06)

    me.clear_geometry()
    while me.color_attributes:
        me.color_attributes.remove(me.color_attributes[0])
    me.from_pydata(V, [], F)
    for poly, m in zip(me.polygons, M):
        poly.material_index = m
        poly.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(38))
    layer = me.color_attributes.new('Weathering', 'BYTE_COLOR', 'CORNER')
    for loop in me.loops:
        c = min(1.0, max(0.0, C[loop.vertex_index]))
        layer.data[loop.index].color = (c, c * 0.985, c * 0.96, 1.0)
    me.color_attributes.active_color = layer
    me.color_attributes.render_color_index = me.color_attributes.find('Weathering')
    me.update()
    # 朝外檢查：輪面材質的面法線應朝 out 方向
    s = sum(p.normal.x * p.area for p in me.polygons if p.material_index == METAL) * out
    t = sum((p.normal.y * p.center.y + p.normal.z * p.center.z) * p.area for p in me.polygons if p.material_index == RUBBER)
    if s <= 0 or t <= 0:
        raise SystemExit(f'{name} 面朝內：輪圈 {s:.3f}、輪胎 {t:.3f}')
    R1 = max(math.hypot(v.co.y, v.co.z) for v in me.vertices)
    hw1 = max(abs(v.co.x) for v in me.vertices)
    if abs(R1 - R) > 1e-4 or abs(hw1 - hw) > 1e-4:
        raise SystemExit(f'{name} 外徑或胎寬改變：{R:.4f}→{R1:.4f}、{hw:.4f}→{hw1:.4f}')
    return sum(len(p.vertices) - 2 for p in me.polygons)


wheels = [o.name[len(P):] for o in OBJ if o.type == 'MESH' and o.name.startswith((P + 'MainWheel_', P + 'NoseWheel_')) and not o.name.endswith('_Brake')]
if len(wheels) != 14:
    raise SystemExit(f'機輪數量 {len(wheels)}')
tris = [build(w) for w in sorted(wheels)]
print(f'[v31] 機輪 14 個，每個 {tris[0]} 三角面，外徑與胎寬不變')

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
print('[v31] 完成', DST_BLEND, DST_GLB)
