# A320neo 外觀 v12（第三輪寫實化 V8）：外觀細節幾何與面板線貼圖
# 用法：python -I build_a320_exterior_v12.py <輸入 v11 .blend> <輸出 v12 .blend>
#   - 讀入 v11，座艙不變
#   - 外觀材質改用 v12 貼圖（T_Airbus_Ext_{BaseColor,ORM,Normal}_v12，由 tools/blender/a320_v12/ 產生；Emission 沿用）
#   - 新增：風扇葉片重建（寬弦、扭轉）與整流錐、出口導流葉片、主輪煞車組、液壓管路、
#     操縱面靜電放電刷、機身天線
# 尺寸與位置為依模型量測與一般窄體客機外觀比例推估的視覺設計，非 Airbus 官方圖面（需驗證）。
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

SRC, DST = sys.argv[-2], sys.argv[-1]
bpy.ops.wm.open_mainfile(filepath=SRC)
root = bpy.data.objects['Airbus_Airliner_Root']
ext_col = root.users_collection[0]

# ---------------------------------------------------------------------------
# 1. 外觀貼圖改指 v12
# ---------------------------------------------------------------------------
for n in ('BaseColor', 'ORM', 'Normal'):
    im = bpy.data.images['T_Airbus_Ext_' + n]
    im.name = f'T_Airbus_Ext_{n}_v12'
    im.filepath = f'//../textures/T_Airbus_Ext_{n}_v12.png'
bpy.data.images['T_Airbus_Ext_Emission'].filepath = '//../textures/T_Airbus_Ext_Emission.png'
bpy.data.images['T_Cockpit_Panels_v11'].filepath = '//../textures/T_Cockpit_Panels_v11.png'

# ---------------------------------------------------------------------------
# 2. 新材質（無貼圖，金屬度／粗糙度為一般外觀印象，需驗證）
# ---------------------------------------------------------------------------
def mat(name, rgb, metal, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    return m
M_FAN = mat('M_Airbus_FanBlade', (0.13, 0.135, 0.145), 0.85, 0.40)
M_SPIN = mat('M_Airbus_Spinner', (0.30, 0.31, 0.33), 0.6, 0.45)
M_GEAR = mat('M_Airbus_GearMetal', (0.62, 0.63, 0.64), 0.95, 0.28)
M_DARK = mat('M_Airbus_DarkDetail', (0.035, 0.035, 0.04), 0.2, 0.55)
M_PAINT = mat('M_Airbus_DetailPaint', (0.82, 0.83, 0.85), 0.0, 0.42)

def new_obj(name, bm, material, parent, local=Matrix.Identity(4)):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    me.materials.append(material)
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me)
    ext_col.objects.link(o)
    o.parent = parent
    o.matrix_parent_inverse = Matrix.Identity(4)
    o.matrix_basis = local
    return o

def tube(bm, pts, r, seg=8):
    """沿折線產生圓管（兩端封口）"""
    pts = [Vector(p) for p in pts]
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        a = t.orthogonal().normalized(); b = t.cross(a)
        rings.append([bm.verts.new(p + (a * math.cos(2 * math.pi * k / seg) + b * math.sin(2 * math.pi * k / seg)) * r) for k in range(seg)])
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((r0[k], r0[(k + 1) % seg], r1[(k + 1) % seg], r1[k]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])

def cyl(bm, c, axis, r, length, seg=24):
    axis = Vector(axis).normalized(); c = Vector(c)
    tube(bm, [c - axis * length / 2, c + axis * length / 2], r, seg)

# ---------------------------------------------------------------------------
# 3. 風扇：寬弦扭轉葉片 20 片＋整流錐（本地座標：引擎軸＝+Y 向前，原點＝風扇中心）
#    葉片數沿用 v11 外觀（20 片）；葉根 r 0.37、葉尖 r 1.13、葉片軸向範圍 y −0.30～0.04（取自 v11 量測）
# ---------------------------------------------------------------------------
def build_fan(name):
    o = bpy.data.objects[name]
    bm = bmesh.new()
    NB, NS, NC = 20, 12, 9
    r0, r1 = 0.372, 1.128
    for bi in range(NB):
        phi0 = 2 * math.pi * bi / NB
        grid_top, grid_bot = [], []
        for si in range(NS + 1):
            s = si / NS
            r = r0 + (r1 - r0) * s
            chord = 0.30 + 0.17 * math.sin(s * math.pi * 0.62)          # 寬弦，中外段最寬
            stag = math.radians(62 - 38 * s)                            # 與旋轉面夾角：葉根大、葉尖小
            sweep = 0.05 * s * s                                        # 葉尖略後掠
            thick = 0.026 * (1 - s) + 0.006 * s
            yc = -0.13 - sweep
            row_t, row_b = [], []
            for ci in range(NC + 1):
                c = ci / NC
                u = (c - 0.5) * chord
                tk = thick * 4 * c * (1 - c) ** 0.9 + 0.0015               # 翼型厚度分布（前緣圓、後緣薄）
                for sign, row in ((1, row_t), (-1, row_b)):
                    # 弦向沿 (切向 cos(stag), 軸向 sin(stag))，厚度沿法向
                    du = u * math.cos(stag) - sign * tk / 2 * math.sin(stag)
                    dy = u * math.sin(stag) + sign * tk / 2 * math.cos(stag)
                    ang = phi0 + du / r
                    row.append(bm.verts.new((r * math.sin(ang), yc + dy, r * math.cos(ang))))
            grid_top.append(row_t); grid_bot.append(row_b)
        for si in range(NS):
            for ci in range(NC):
                bm.faces.new((grid_top[si][ci], grid_top[si][ci + 1], grid_top[si + 1][ci + 1], grid_top[si + 1][ci]))
                bm.faces.new((grid_bot[si][ci], grid_bot[si + 1][ci], grid_bot[si + 1][ci + 1], grid_bot[si][ci + 1]))
            for ci in (0, NC):
                bm.faces.new((grid_top[si][ci], grid_top[si + 1][ci], grid_bot[si + 1][ci], grid_bot[si][ci]) if ci == 0 else
                             (grid_top[si][ci], grid_bot[si][ci], grid_bot[si + 1][ci], grid_top[si + 1][ci]))
        top = grid_top[NS]; bot = grid_bot[NS]
        for ci in range(NC):
            bm.faces.new((top[ci], bot[ci], bot[ci + 1], top[ci + 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    blades = bm
    # 整流錐（旋轉體，剖面依 v11：y −0.43 r 0.30 → y 0.09 r 0.30 → 尖端 y 0.385）
    sp = bmesh.new()
    prof = [(-0.43, 0.0), (-0.43, 0.30), (-0.30, 0.372), (0.04, 0.372), (0.09, 0.355)]
    for k in range(1, 13):
        t = k / 12
        prof.append((0.09 + 0.295 * t, 0.355 * math.cos(t * math.pi / 2) ** 0.85))
    SEG = 40
    rings = []
    for (yy, rr) in prof:
        rings.append([sp.verts.new((rr * math.sin(2 * math.pi * k / SEG), yy, rr * math.cos(2 * math.pi * k / SEG))) for k in range(SEG)])
    for a, b in zip(rings, rings[1:]):
        for k in range(SEG):
            sp.faces.new((a[k], b[k], b[(k + 1) % SEG], a[(k + 1) % SEG]))
    bmesh.ops.remove_doubles(sp, verts=sp.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(sp, faces=sp.faces)
    # 替換風扇網格（物件名稱與樞軸不變，遊戲端仍以名稱綁定旋轉）
    me = bpy.data.meshes.new(name + '_v12')
    blades.to_mesh(me); blades.free()
    me.materials.append(M_FAN)
    me2 = bpy.data.meshes.new('tmp'); sp.to_mesh(me2); sp.free()
    bm2 = bmesh.new(); bm2.from_mesh(me); bm2.from_mesh(me2)
    me2.materials.clear()
    for f in bm2.faces[len(me.polygons):]:
        f.material_index = 1
    me.materials.append(M_SPIN)
    bm2.to_mesh(me); bm2.free(); bpy.data.meshes.remove(me2)
    for p in me.polygons: p.use_smooth = True
    old = o.data; o.data = me; bpy.data.meshes.remove(old)
    return len(me.polygons)

for side in ('L', 'R'):
    build_fan(f'Airbus_EngineFan_{side}')

# ---------------------------------------------------------------------------
# 4. 出口導流葉片（風扇後方，靜止，引擎根座標：風扇在 y 1.15，導流葉片在 y 0.52，r 0.66～1.13）
# ---------------------------------------------------------------------------
for side in ('L', 'R'):
    eng = bpy.data.objects[f'Airbus_Engine_{side}_Root']
    bm = bmesh.new()
    NV = 40
    for i in range(NV):
        phi = 2 * math.pi * (i + 0.5) / NV
        lean = math.radians(10)
        quad = []
        for (rr, yy) in ((0.66, 0.60), (1.13, 0.60), (1.13, 0.44), (0.66, 0.44)):
            a = phi + (yy - 0.52) * math.tan(lean) / rr
            quad.append(Vector((rr * math.sin(a), yy, rr * math.cos(a))))
        n = Vector((math.cos(phi), 0, -math.sin(phi))) * 0.004
        f = [bm.verts.new(p + n) for p in quad]; b = [bm.verts.new(p - n) for p in quad]
        bm.faces.new(f); bm.faces.new(b[::-1])
        for k in range(4):
            bm.faces.new((f[k], b[k], b[(k + 1) % 4], f[(k + 1) % 4]))
    new_obj(f'Airbus_EngineOGV_{side}', bm, M_FAN, eng)

# ---------------------------------------------------------------------------
# 5. 主起落架：煞車組（靜止，掛在主起落架樞軸下）與液壓管路
#    樞軸本地座標：輪軸在 x ±0.36、z −1.805；輪寬 ±0.15，故內側面在 |x| 0.21
# ---------------------------------------------------------------------------
for side in ('L', 'R'):
    piv = bpy.data.objects[f'Airbus_Gear_Main_{side}_Pivot']
    sx = -1 if side == 'L' else 1          # 機外側方向
    bm = bmesh.new()
    for ax in (0.36, -0.36):
        d = 1 if ax > 0 else -1
        c = Vector((ax - d * 0.185, 0, -1.805))
        cyl(bm, c, (1, 0, 0), 0.215, 0.05, 32)                     # 煞車外殼
        cyl(bm, c - Vector((d * 0.035, 0, 0)), (1, 0, 0), 0.17, 0.03, 32)
        for k in range(7):                                         # 活塞座
            a = 2 * math.pi * k / 7
            cyl(bm, c + Vector((d * -0.02, 0.17 * math.cos(a), 0.17 * math.sin(a))), (1, 0, 0), 0.032, 0.05, 10)
        # 煞車扭力桿（往上接到支柱）
        tube(bm, [c + Vector((0, -0.16, 0.06)), Vector((d * 0.08, -0.22, -1.45))], 0.022, 8)
    new_obj(f'Airbus_MainGear_Brakes_{side}', bm, M_GEAR, piv)
    bm = bmesh.new()
    for off in (-0.035, 0.0, 0.035):                              # 三條液壓管沿支柱前方下行，分到兩側煞車
        top = Vector((0.06 + off, 0.16, 0.55))
        mid = Vector((0.06 + off, 0.15, -1.30))
        tube(bm, [top, Vector((0.06 + off, 0.15, -0.4)), mid, Vector((0.17 + off, 0.12, -1.62)), Vector((0.20, 0.10, -1.72))], 0.011, 6)
        tube(bm, [mid, Vector((-0.05 + off, 0.12, -1.62)), Vector((-0.20, 0.10, -1.72))], 0.011, 6)
    new_obj(f'Airbus_MainGear_Hydraulics_{side}', bm, M_DARK, piv)

# ---------------------------------------------------------------------------
# 6. 靜電放電刷：副翼、升降舵、方向舵後緣（掛在各操縱面下，隨之偏轉）
#    後緣位置取自網格：依本地 x 分段取 y 最小值
# ---------------------------------------------------------------------------
def trailing_edge(o, xs):
    co = [v.co for v in o.data.vertices]
    out = []
    for x in xs:
        near = [c for c in co if abs(c.x - x) < 0.25]
        if not near: continue
        te = min(near, key=lambda c: c.y)
        out.append(Vector((x, te.y, te.z)))
    return out

def dischargers(name, xs, length=0.17):
    o = bpy.data.objects[name]
    bm = bmesh.new()
    for p in trailing_edge(o, xs):
        tube(bm, [p + Vector((0, 0.03, 0)), p + Vector((0, -length, -0.01))], 0.005, 6)
        cyl(bm, p + Vector((0, 0.0, 0)), (0, 1, 0), 0.010, 0.05, 6)
    new_obj(name.replace('Airbus_', 'Airbus_Discharger_'), bm, M_DARK, o)

for side, sgn in (('L', -1), ('R', 1)):
    dischargers(f'Airbus_Aileron_{side}', [sgn * v for v in (-1.2, 0.0, 1.1)])
    dischargers(f'Airbus_Elevator_{side}', [sgn * v for v in (-1.9, -0.2, 1.6)])
dischargers('Airbus_Rudder', [-2.2, -0.4, 1.4, 2.8])

# ---------------------------------------------------------------------------
# 7. 機身天線（上方 2 支、下方 3 支刀型天線；位置為一般窄體客機配置推估，需驗證）
# ---------------------------------------------------------------------------
fus = bpy.data.objects['Airbus_Fuselage']
dg = bpy.context.evaluated_depsgraph_get()
bvh = BVHTree.FromObject(fus, dg)
inv = fus.matrix_world.inverted()
def surface(y, up):
    origin = inv @ Vector((0, y, 10 if up else -5)); d = inv.to_3x3() @ Vector((0, 0, -1 if up else 1))
    hit = bvh.ray_cast(origin, d.normalized())
    return fus.matrix_world @ hit[0] if hit[0] else None
def blade(bm, base, up, h=0.24, c0=0.34, c1=0.16, t=0.028, sweep=0.12):
    s = 1 if up else -1
    pts = [Vector((0, c0 / 2, 0)), Vector((0, -c0 / 2, 0)), Vector((0, -c0 / 2 - sweep, s * h)), Vector((0, -c0 / 2 - sweep + c1, s * h))]
    f = [bm.verts.new(base + p + Vector((t / 2, 0, 0))) for p in pts]
    b = [bm.verts.new(base + p - Vector((t / 2, 0, 0))) for p in pts]
    bm.faces.new(f); bm.faces.new(b[::-1])
    for k in range(4):
        bm.faces.new((f[k], b[k], b[(k + 1) % 4], f[(k + 1) % 4]))
bm = bmesh.new()
for y, up, h in ((5.2, True, 0.26), (-6.5, True, 0.22), (10.4, False, 0.2), (8.4, False, 0.14), (-8.0, False, 0.2)):
    p = surface(y, up)
    if p is not None:
        blade(bm, p - Vector((0, 0, 0.02 if up else -0.02)), up, h=h)
new_obj('Airbus_Detail_Antennas', bm, M_PAINT, root, root.matrix_world.inverted())

# ---------------------------------------------------------------------------
tot = 0
for o in bpy.data.objects:
    if o.type == 'MESH' and not o.name.startswith('Collider_'):
        tot += sum(len(p.vertices) - 2 for p in o.data.polygons)
print('TRIS', tot)
bpy.ops.wm.save_as_mainfile(filepath=DST, compress=True, relative_remap=False)
print('SAVED', DST)
