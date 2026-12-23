# A350-1000 v33（精細化 F36）：APU 排氣口重建，並刪除永遠看不到的面，騰出外觀三角面預算。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v33.py -- <參數>）：
#   python -I build_a350_v33.py <v32 .blend> <輸出 v33 .blend> <貼圖資料夾> <輸出 .glb>
#
# APU 排氣口：v01 的短圓筒比機尾截面粗，前緣有台階，排氣管又被機身尾端封住。
# 改為從機身截面順接到圓形管口的鈦合金尾錐，內有往前伸的排氣管；尺寸與變色範圍為推估（需驗證）。
# 機身總長（管口 y = −37.18）不變。
#
# 刪面的判定方式：從每個面的中心與各角往四周射線，全部被固定零件擋住才算看不到。
# 會動的零件（襟翼、艙門、機輪、反推套筒、風扇等）與透明件不算遮蔽物，本身也不處理。
# 與看得到的面相鄰的一圈一律保留，邊界的平滑法線因此不變。
import math
import os
import random
import sys

import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))

# ── APU 排氣口 ─────────────────────────────────────────────────────────────
SEG = 48
Y_CUT, Y_FRONT, Y_TIP = -36.46, -36.36, -37.18      # 機身切除處、尾錐前緣、管口
R_TIP, R_IN = 0.172, 0.140                          # 管口外、內半徑

fus = bpy.data.objects['SLX_A350_Fuselage']
fw = fus.matrix_world


def fuselage_ring(y):
    """機身在 y 截面的外形：依角度等分 SEG 點，回傳 (中心 z, 半徑清單)。"""
    ys = sorted({round((fw @ v.co).y, 3) for v in fus.data.vertices if (fw @ v.co).y < -35.5})
    lo = max(k for k in ys if k <= y + 1e-3)
    hi = min(k for k in ys if k >= y - 1e-3)

    def ring(k):
        pts = [fw @ v.co for v in fus.data.vertices if abs((fw @ v.co).y - k) < 0.002]
        zc = (min(p.z for p in pts) + max(p.z for p in pts)) / 2
        polar = sorted((math.atan2(p.z - zc, p.x), math.hypot(p.x, p.z - zc)) for p in pts)
        polar = [(polar[-1][0] - math.tau, polar[-1][1])] + polar + [(polar[0][0] + math.tau, polar[0][1])]
        radii = []
        for i in range(SEG):
            a = -math.pi + math.tau * (i + 0.5) / SEG
            j = next(n for n in range(1, len(polar)) if polar[n][0] >= a)
            (a0, r0), (a1, r1) = polar[j - 1], polar[j]
            radii.append(r0 if a1 - a0 < 1e-9 else r0 + (r1 - r0) * (a - a0) / (a1 - a0))
        return zc, radii

    (z0, r0), (z1, r1) = ring(lo), ring(hi)
    t = 0 if hi - lo < 1e-6 else (y - lo) / (hi - lo)
    return z0 + (z1 - z0) * t, [p + (q - p) * t for p, q in zip(r0, r1)]


front, cut = fuselage_ring(Y_FRONT), fuselage_ring(Y_CUT)
z_tip = cut[0]
rings = []                                          # (y, 中心 z, 半徑清單, 頂點色)
CLEAN, HEAT, SOOT, DARK = (0.92, 0.92, 0.92, 1), (0.62, 0.50, 0.42, 1), (0.24, 0.21, 0.19, 1), (0.03, 0.03, 0.03, 1)


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


rings.append((Y_FRONT, front[0], [r - 0.004 for r in front[1]], CLEAN))      # 前緣下折，不露出縫
rings.append((Y_FRONT, front[0], [r + 0.0025 for r in front[1]], CLEAN))
rings.append((Y_CUT, cut[0], [r + 0.0025 for r in cut[1]], CLEAN))
slope = [(b - a) / (Y_FRONT - Y_CUT) for a, b in zip(front[1], cut[1])]      # 每公尺半徑變化（往後）
N_CONE, length = 7, Y_CUT - (Y_TIP + 0.012)
for i in range(1, N_CONE + 1):
    t = i / N_CONE
    h00, h10, h01 = 2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t, -2 * t**3 + 3 * t**2
    h11 = t**3 - t**2
    radii = [h00 * (r + 0.0025) + h10 * length * k + h01 * R_TIP + h11 * length * -0.16
             for r, k in zip(cut[1], slope)]
    rings.append((Y_CUT - length * t, z_tip, radii, mix(CLEAN, HEAT, max(0, (t - 0.45) / 0.55) ** 1.5)))
rings.append((Y_TIP, z_tip, [R_TIP - 0.010] * SEG, HEAT))                    # 圓角管口
rings.append((Y_TIP, z_tip, [R_IN + 0.006] * SEG, SOOT))
rings.append((Y_TIP + 0.012, z_tip, [R_IN] * SEG, SOOT))
rings.append((Y_TIP + 0.22, z_tip, [R_IN - 0.004] * SEG, mix(SOOT, DARK, 0.6)))
rings.append((Y_TIP + 0.60, z_tip, [R_IN - 0.010] * SEG, DARK))

if any(b > a + 1e-6 for r0, r1 in zip(rings[2:9], rings[3:10]) for a, b in zip(r0[2], r1[2])):
    raise SystemExit('尾錐外形不是逐漸收細')

apu = bpy.data.objects['SLX_A350_APU_Exhaust']
inv = apu.matrix_world.inverted()
bm = bmesh.new()
color = bm.loops.layers.float_color.new('Weathering')
rows = []
for y, zc, radii, _ in rings:
    rows.append([bm.verts.new(inv @ Vector((r * math.cos(a), y, zc + r * math.sin(a))))
                 for r, a in ((r, -math.pi + math.tau * (i + 0.5) / SEG) for i, r in enumerate(radii))])
for k in range(len(rows) - 1):
    for i in range(SEG):
        j = (i + 1) % SEG
        f = bm.faces.new((rows[k][i], rows[k][j], rows[k + 1][j], rows[k + 1][i]))
        f.smooth = True
        for loop, c in zip(f.loops, (rings[k][3], rings[k][3], rings[k + 1][3], rings[k + 1][3])):
            loop[color] = c
end = bm.verts.new(inv @ Vector((0, rings[-1][0], z_tip)))
for i in range(SEG):
    f = bm.faces.new((rows[-1][i], rows[-1][(i + 1) % SEG], end))
    for loop in f.loops:
        loop[color] = DARK
bm.normal_update()
probe = next(f for f in bm.faces if f.verts[0] is rows[4][0])                # 外錐面的法線必須朝外
c = probe.calc_center_median()
if (apu.matrix_world.to_3x3() @ probe.normal).dot(apu.matrix_world @ c - Vector((0, (apu.matrix_world @ c).y, z_tip))) < 0:
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
for e in bm.edges:
    e.smooth = not (len(e.link_faces) == 2 and e.calc_face_angle() > math.radians(50))
apu_before = sum(len(p.vertices) - 2 for p in apu.data.polygons)
bm.to_mesh(apu.data)
bm.free()
apu.data.color_attributes.active_color_index = 0
apu.data.color_attributes.render_color_index = 0
apu.data.update()

# 切掉被尾錐包住的機身尾端，排氣管才不會被封住
bm = bmesh.new()
bm.from_mesh(fus.data)
tail = [f for f in bm.faces if all((fw @ v.co).y < Y_CUT + 0.005 for v in f.verts)]
cut_tris = sum(len(f.verts) - 2 for f in tail)
bmesh.ops.delete(bm, geom=tail, context='FACES')
bm.to_mesh(fus.data)
bm.free()
fus.data.update()
print(f'[v33] APU 排氣口 {apu_before} → {sum(len(p.vertices) - 2 for p in apu.data.polygons)} 三角面，機身尾端切除 {cut_tris} 三角面')

# ── 刪除看不到的面 ─────────────────────────────────────────────────────────

# 固定且不透明的零件；雨刷與機鼻探針可能從座艙看到，只當遮蔽物，不刪面
TRIM = [
    'SLX_A350_Fuselage', 'SLX_A350_Belly_Fairing', 'SLX_A350_Vertical_Tail', 'SLX_A350_Beacons_Red',
    *[f'SLX_A350_{n}_{s}' for s in 'LR' for n in (
        'Wing', 'Horizontal_Tail', 'Engine6_Core', 'Engine6_Cowl', 'Engine6_Pylon', 'Engine6_OGV')],
]
OCCLUDERS = TRIM + ['SLX_A350_Antennas_SATCOM', 'SLX_A350_APU_Exhaust', 'SLX_A350_Winglet_L', 'SLX_A350_Winglet_R']
EYE = Vector((-0.52, 32.1, 5.65))      # 機長眼位
FAR = 200.0


def sphere(n):
    out = []
    for i in range(n):
        z = 1 - (2 * i + 1) / n
        r = math.sqrt(1 - z * z)
        a = i * 2.399963
        out.append(Vector((r * math.cos(a), r * math.sin(a), z)))
    return out


def build_bvh(names):
    verts, faces = [], []
    for name in names:
        ob = bpy.data.objects[name]
        base = len(verts)
        ob.data.calc_loop_triangles()
        verts += [ob.matrix_world @ v.co for v in ob.data.vertices]
        faces += [tuple(base + i for i in t.vertices) for t in ob.data.loop_triangles]
    return BVHTree.FromPolygons(verts, faces)


def is_hidden(bvh, center, corners, n, dirs):
    for c in [center] + [p.lerp(center, 0.08) for p in corners]:
        for d in dirs:
            s = d.dot(n)
            if abs(s) < 0.02:
                continue
            if bvh.ray_cast(c + n * (0.002 if s > 0 else -0.002), d, FAR)[0] is None:
                return False
        to_eye = EYE - c
        dist = to_eye.length
        side = n * (0.002 if to_eye.dot(n) > 0 else -0.002)
        if bvh.ray_cast(c + side, to_eye.normalized(), dist)[0] is None:
            return False
    return True


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


bvh = build_bvh(OCCLUDERS)
coarse, fine = sphere(48), sphere(400)
total = 0
for name in TRIM:
    ob = bpy.data.objects[name]
    if ob.data.users != 1:
        raise SystemExit(f'{name} 的網格與其他物件共用')
    me, m = ob.data, ob.matrix_world
    nm = m.to_3x3().inverted().transposed()
    before = tris(ob)
    hidden = set()
    for p in me.polygons:
        args = (bvh, m @ p.center, [m @ me.vertices[i].co for i in p.vertices], (nm @ p.normal).normalized())
        if is_hidden(*args, coarse) and is_hidden(*args, fine):
            hidden.add(p.index)
    # 以位置（0.1 mm）判斷相鄰，UV 或材質接縫兩側也算
    key = [tuple(round(c, 4) for c in v.co) for v in me.vertices]
    visible = {key[i] for p in me.polygons if p.index not in hidden for i in p.vertices}
    doomed = [p.index for p in me.polygons
              if p.index in hidden and not any(key[i] in visible for i in p.vertices)]
    if doomed:
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[i] for i in doomed], context='FACES')
        bm.to_mesh(me)
        bm.free()
        me.update()
    after = tris(ob)
    total += before - after
    print(f'[v33] {name[9:]}：{before:,} → {after:,}')
print(f'[v33] 共刪除 {total:,} 個三角面')

# 驗證：外部任意方向看過去，刪面前後第一個碰到的點必須相同
after_bvh = build_bvh(OCCLUDERS)
rng = random.Random(33)
points = [ob.matrix_world @ v.co for ob in (bpy.data.objects[n] for n in TRIM) for v in ob.data.vertices]
hits = worst = 0
for _ in range(300_000):
    d = Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized()
    target = rng.choice(points) + Vector((rng.uniform(-0.2, 0.2) for _ in range(3)))
    a = bvh.ray_cast(target + d * 90, -d, 180)
    b = after_bvh.ray_cast(target + d * 90, -d, 180)
    if a[0] is None and b[0] is None:
        continue
    hits += 1
    if a[0] is None or b[0] is None or abs(a[3] - b[3]) > 0.002:
        worst += 1
print(f'[v33] 外部射線 {hits:,} 條，結果不同 {worst} 條')
if worst:
    raise SystemExit('刪面後外觀改變')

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
print('[v33] 完成', DST_BLEND, DST_GLB)
