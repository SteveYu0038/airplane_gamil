# A350-1000 v28（精細化 F31）：機鼻外形、翼尖小翼接合與航行燈罩修正。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v28.py -- <參數>）：
#   python -I build_a350_v28.py <v27 .blend> <輸出 v28 .blend> <貼圖資料夾> <輸出 .glb>
#
# v02 的機鼻從側面看是尖錐：離鼻尖 0.5 m 處只有 1.0 m 高，鼻尖也偏高。v28 把風擋下緣以前的截面
# 重新配置：鼻尖降低 0.30 m、前端改為圓鈍，上緣沿機長下視線的方向下降，機長越過機鼻的下視角不再受機鼻限制。
# 同時把翼尖小翼根部截面接到機翼翼尖，並把浮在前緣外的航行燈罩改成貼合前緣。
# 只移動既有頂點（截面仍是橢圓），UV、面數、節點與貼圖不變。輪廓數值為目視外形的推估，沒有比對圖面或照片（需驗證）。
import math
import os
import sys

import bpy
from mathutils import Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v02'))
import a350_shape as S  # noqa: E402

P = 'SLX_A350_'
TIP_Y, TIP_Z = S.NOSE_TIP_Y, 3.55
BASE_Y = 33.45                               # 風擋下緣；上緣輪廓由此往前才改，風擋玻璃不動
EYE = (32.1, 5.65)                           # 機長眼位（y, z）

# 與鼻尖的距離（公尺）→ 上緣、下緣、半寬。以距離的平方根內插，鼻尖才會是圓的
_D = [0.0, 0.1, 0.25, 0.5, 1.0, 1.7, 2.6, TIP_Y - BASE_Y]
_TOP = [TIP_Z, 3.86, 4.05, 4.20, 4.385, 4.61, 4.91, S.nose_zt(BASE_Y)]
_BOT = [TIP_Z, 3.24, 3.04, 2.86, 2.72, 2.635, 2.595, S.nose_zb(BASE_Y)]
_HALF = [0.0, 0.60, 0.92, 1.24, 1.61, 1.92, 2.165, S.nose_w(BASE_Y)]


def table(ys):
    f = S.pchip([math.sqrt(d) for d in _D], ys)
    return lambda y: f(math.sqrt(max(0.0, TIP_Y - y)))


top, bot, half = table(_TOP), table(_BOT), table(_HALF)


def section(y):
    """回傳 v28 截面（半寬, 下緣, 上緣）。"""
    if y <= BASE_Y:
        return S.nose_w(y), S.nose_zb(y), S.nose_zt(y)
    return half(y), bot(y), top(y)


bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects

# 座艙內壁與地板前緣伸到風擋下緣以前約 0.5 m，跟著機身一起變形，才不會穿出
for name in ('Fuselage', 'Cockpit_Shell', 'Cockpit_Floor_Walls'):
    ob = OBJ[P + name]
    M, inv = ob.matrix_world, ob.matrix_world.inverted()
    moved, far = 0, 0.0
    for v in ob.data.vertices:
        p = M @ v.co
        if p.y <= BASE_Y:
            continue
        w0, b0, t0 = S.nose_w(p.y), S.nose_zb(p.y), S.nose_zt(p.y)
        w1, b1, t1 = section(p.y)
        if t0 - b0 < 1e-6:
            q = Vector((0, p.y, TIP_Z))
        else:
            u = (p.z - b0) / (t0 - b0)
            q = Vector((p.x * (w1 / w0 if w0 > 1e-6 else 1.0), p.y, b1 + (t1 - b1) * u))
        if (q - p).length > 1e-6:
            moved += 1
            far = max(far, (q - p).length)
            v.co = inv @ q
    ob.data.update()
    print(f'[v28] {name}：移動 {moved} 個頂點，最多 {far * 100:.0f} cm')

# 座艙零件不得穿出新機鼻
out, worst = {}, 0.0
for o in OBJ:
    if o.type != 'MESH' or 'Cockpit' not in o.name:
        continue
    for v in o.data.vertices:
        p = o.matrix_world @ v.co
        if p.y <= BASE_Y or p.y >= TIP_Y:
            continue
        w, b, t = section(p.y)
        r = math.hypot(p.x / w, (p.z - (b + t) / 2) / ((t - b) / 2))
        w0, b0, t0 = S.nose_w(p.y), S.nose_zb(p.y), S.nose_zt(p.y)
        r0 = math.hypot(p.x / w0, (p.z - (b0 + t0) / 2) / ((t0 - b0) / 2))
        if r > 0.995 and r > r0 + 1e-4:
            out[o.name] = out.get(o.name, 0) + 1
            worst = max(worst, r)
print(f'[v28] 座艙零件超出新機鼻：{out or "無"}（最大比例 {worst:.3f}）')
if out:
    raise SystemExit('座艙零件穿出機鼻')

down = min(math.degrees(math.atan2(EYE[1] - section(y)[2], y - EYE[0])) for y in [BASE_Y + 0.02 * k for k in range(1, 170)])
base = math.degrees(math.atan2(EYE[1] - S.nose_zt(BASE_Y), BASE_Y - EYE[0]))
old = min(math.degrees(math.atan2(EYE[1] - S.nose_zt(y), y - EYE[0])) for y in [BASE_Y + 0.02 * k for k in range(1, 170)])
print(f'[v28] 中線下視角：風擋下緣 {base:.1f}°，機鼻 {old:.1f}° → {down:.1f}°')

# ---------------------------------------------------------------------------
# 翼尖小翼根部與燈罩
# ---------------------------------------------------------------------------
# 小翼根部截面比機翼翼尖薄約 5 cm、低約 6 cm，接合處露出機翼端面。根部截面改成與翼尖相同，往外 1.4 m 內漸變回原形
N, FADE = 64, 1.4                            # 小翼每圈頂點數、漸變長度（公尺）


def tip_section(side, sx):
    w = OBJ[f'{P}Wing_{side}']
    q = [w.matrix_world @ v.co for v in w.data.vertices]
    q = [v for v in q if abs(v.x * sx - S.WING_TIP_X) < 2e-3]
    le, te = max(q, key=lambda v: v.y), min(q, key=lambda v: v.y)

    def chord_z(y):
        return le.z + (te.z - le.z) * (y - le.y) / (te.y - le.y)

    up = sorted({(round(v.y, 5), round(v.z, 5)) for v in q if v.z >= chord_z(v.y) - 1e-5}, reverse=True)
    lo = sorted({(round(v.y, 5), round(v.z, 5)) for v in q if v.z <= chord_z(v.y) + 1e-5}, reverse=True)

    def at(f, upper):
        line = up if upper else lo
        y = le.y + (te.y - le.y) * f
        for (y0, z0), (y1, z1) in zip(line, line[1:]):
            if y1 <= y <= y0:
                return y, z0 + (z1 - z0) * (y0 - y) / max(1e-9, y0 - y1)
        return y, line[-1][1]
    return at


def reshape(ob, center, axes, half):
    """把橢球零件改成指定中心、三個方向與半徑。"""
    M, inv = ob.matrix_world, ob.matrix_world.inverted()
    pts = [M @ v.co for v in ob.data.vertices]
    lo = [min(p[i] for p in pts) for i in range(3)]
    hi = [max(p[i] for p in pts) for i in range(3)]
    for v, p in zip(ob.data.vertices, pts):
        u = [(2 * p[i] - lo[i] - hi[i]) / (hi[i] - lo[i]) for i in range(3)]
        v.co = inv @ (center + sum((axes[i] * (u[i] * half[i]) for i in range(3)), Vector()))
    ob.data.update()


for side, sx in (('L', -1), ('R', 1)):
    ob = OBJ[f'{P}Winglet_{side}']
    M, inv = ob.matrix_world, ob.matrix_world.inverted()
    q = [M @ v.co for v in ob.data.vertices]
    # 每圈由前緣起算 64 點，前半為上表面；左側是鏡射網格，點序相反
    rings = [[k * N + (i if sx > 0 else N - 1 - i) for i in range(N)] for k in range(12)]
    le_i = max(rings[0], key=lambda i: q[i].y)
    te_i = min(rings[0], key=lambda i: q[i].y)
    if le_i != rings[0][0] or te_i != rings[0][32]:
        raise SystemExit(f'小翼點序與預期不同：前緣 {le_i}、後緣 {te_i}')
    at = tip_section(side, sx)
    le, te = q[le_i], q[te_i]
    delta = []
    for i in rings[0]:
        f = min(1.0, max(0.0, (le.y - q[i].y) / (le.y - te.y)))
        mid = le.z + (te.z - le.z) * f
        y, z = at(f, q[i].z >= mid)
        delta.append(Vector((sx * S.WING_TIP_X - q[i].x, y - q[i].y, z - q[i].z)))
    length = 0.0
    for k, r in enumerate(rings):
        if k:
            length += (q[r[0]] - q[rings[k - 1][0]]).length
        w = 1 - S.smoothstep(0, FADE, length)
        for d, i in zip(delta, r):
            ob.data.vertices[i].co = inv @ (q[i] + d * w)
    ob.data.update()
    print(f'[v28] Winglet_{side}：根部最多調整 {max(d.length for d in delta) * 100:.1f} cm')

    # 航行燈罩原本是 62 cm 長的橢球，浮在前緣外；改為沿前緣貼合的小燈罩，燈體收在裡面
    q = [M @ v.co for v in ob.data.vertices]
    k = min(range(1, 11), key=lambda j: abs(q[rings[j][0]].x * sx - 30.72))
    r0, r1 = q[rings[k][0]], q[rings[k + 1][0]]
    along = (r1 - q[rings[k - 1][0]]).normalized()
    aft = (q[rings[k][32]] - r0).normalized()
    aft = (aft - along * aft.dot(along)).normalized()
    normal = along.cross(aft).normalized()
    thick = abs((q[rings[k][6]] - q[rings[k][-6]]).dot(normal)) / 2
    c = r0 + aft * 0.085
    axes = (along * (1 if along.x * sx > 0 else -1), aft, normal)
    reshape(OBJ[f'{P}NavLens_{side}'], c, axes, (0.17, 0.10, thick * 1.12))
    reshape(OBJ[f'{P}NavLight_{side}'], c - aft * 0.02, axes, (0.10, 0.05, thick * 0.7))
    OBJ[f'FX_SLX_Nav_{side}'].matrix_world.translation = c - aft * 0.05
    print(f'[v28] NavLens_{side}：中心 {tuple(round(v, 2) for v in c)}，厚度半徑 {thick * 112:.1f} cm')
    # 後緣閃光燈由直徑 18 cm 的圓球改成嵌在後緣的扁燈罩
    st = OBJ[f'{P}StrobeLight_{side}']
    x0 = sum(abs((st.matrix_world @ v.co).x) for v in st.data.vertices) / len(st.data.vertices)
    k = min(range(1, 11), key=lambda j: abs(q[rings[j][32]].x * sx - x0))
    along = (q[rings[k + 1][32]] - q[rings[k - 1][32]]).normalized()
    aft = (q[rings[k][32]] - q[rings[k][0]]).normalized()
    aft = (aft - along * aft.dot(along)).normalized()
    te = q[rings[k][32]]
    reshape(st, te - aft * 0.015, (along * (1 if along.x * sx > 0 else -1), aft, along.cross(aft).normalized()), (0.07, 0.045, 0.022))
    OBJ[f'FX_SLX_Strobe_{side}'].matrix_world.translation = te + aft * 0.02
bpy.context.view_layer.update()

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
print('[v28] 完成', DST_BLEND, DST_GLB)
