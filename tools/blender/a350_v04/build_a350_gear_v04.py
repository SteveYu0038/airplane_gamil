# A350-1000 v04（精細化 F6）：起落架重建與起落架艙門。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_gear_v04.py -- <參數>）：
#   python -I build_a350_gear_v04.py <v03 .blend> <輸出 v04 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v03 為底：
#   - 前起落架：外筒、緩衝支柱、阻力撐桿、扭力臂；轉向座 SLX_A350_NoseGear_Steer_Pivot（Blender 本地 Z＝轉向軸，
#     extras steer_max_deg）下有兩個機輪。保留 v01 的 SLX_A350_NoseGear_Lights（著陸燈材質綁定）與 NoseGear_Doors（支柱艙門）。
#   - 主起落架（左右各一）：外筒、緩衝支柱、側撐桿、阻力撐桿、液壓管；轉向架鉸鏈 SLX_A350_MainGear_Bogie_<側>_Hinge
#     （本地 X＝橫向，extras tilt_air_deg：離地時轉向架傾角，正值為前輪抬高）；三軸六輪與煞車盤。保留支柱艙門 MainGear_Door_<側>。
#   - 機輪：<機輪>_Axle（extras radius_m，遊戲端沿本地 Z 位移表現避震壓縮，煞車盤掛在這層不轉動）→ <機輪>（輪胎＋輪框，繞本地 X 轉動）。
#     名稱：SLX_A350_NoseWheel_{L,R}、SLX_A350_MainWheel_{F,M,A}_{In,Out}_{L,R}（F/M/A＝前/中/後軸）。
#   - 機腹艙門：SLX_A350_NoseDoor_{L,R}_Hinge、SLX_A350_MainDoor_{L,R}_Hinge（掛在 STARLUX 根節點，不隨起落架轉動；
#     extras open_deg＝全開角度，正負已換算成「繞本地 X 正轉＝向下打開」）；艙門面以光線投射貼合機身／機腹整流罩外 1.5 cm。
#   - 艙口暗面：SLX_A350_NoseWell、SLX_A350_MainWell_{L,R}（機身外 0.5 cm 的暗色面，起落架放下或艙門打開時顯示）。
# 尺寸依公開照片推估（輪徑沿用 v01 的 Ref_Wheel_* radius_m），非 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
col = bpy.data.collections['07_STARLUX_A350_1000']
ROOT = OBJ['STARLUX_A350_1000_Root']
NOSE_PIVOT = OBJ['SLX_Gear_Nose_Pivot']
MAIN_PIVOT = {'L': OBJ['SLX_Gear_Main_L_Pivot'], 'R': OBJ['SLX_Gear_Main_R_Pivot']}

R_NOSE = float(OBJ['Ref_Wheel_Nose'].get('radius_m', 0.52))
R_MAIN = float(OBJ['Ref_Wheel_Main_L'].get('radius_m', 0.7))

# 移除 v01 起落架網格（保留燈、支柱艙門）與前次產生的物件
REMOVE = ['SLX_A350_NoseGear_Piston', 'SLX_A350_NoseGear_Rims', 'SLX_A350_NoseGear_Strut', 'SLX_A350_NoseGear_Tires']
for s in 'LR':
    REMOVE += [f'SLX_A350_MainGear_{p}_{s}' for p in ('Brakes', 'Hyd', 'Piston', 'Rims', 'Strut', 'Tires')]
GENERATED = ('SLX_A350_NoseGear_Steer', 'SLX_A350_NoseWheel', 'SLX_A350_MainWheel', 'SLX_A350_MainGear_Bogie',
             'SLX_A350_NoseDoor', 'SLX_A350_MainDoor', 'SLX_A350_NoseWell', 'SLX_A350_MainWell', 'SLX_A350_Gear4_')
for o in list(OBJ):
    if o.name in REMOVE or o.name.startswith(GENERATED):
        OBJ.remove(o, do_unlink=True)


def mat(name, fallback_rgb=(0.5, 0.5, 0.5), rough=0.6, metal=0.0):
    m = MAT.get(name)
    if m:
        return m
    m = MAT.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*fallback_rgb, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    return m


M_TIRE = mat('M_SLX_RubberTire')
M_RIM = mat('M_SLX_ChromeLip')
M_STRUT = mat('M_SLX_GearStrut')
M_BRAKE = mat('M_SLX_BrakeDisc')
M_HOSE = mat('M_SLX_HydHose')
M_TI = mat('M_SLX_Titanium')
M_DOOR_IN = mat('M_SLX_WingGrey')
M_WELL = mat('M_SLX_DarkDuct')


# ---------------------------------------------------------------------------
# 網格累加器（頂點以世界座標累加，建立物件時轉到父節點本地）
# ---------------------------------------------------------------------------
class MB:
    def __init__(self):
        self.v, self.f, self.mi = [], [], []
        self.mats = []

    def _m(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def poly(self, pts, m):
        b = len(self.v)
        self.v += [Vector(p) for p in pts]
        self.f.append(tuple(range(b, b + len(pts))))
        self.mi.append(self._m(m))

    def quad(self, a, b, c, d, m):
        self.poly([a, b, c, d], m)

    def cyl(self, p0, p1, r0, r1=None, m=None, n=16, cap=True):
        r1 = r0 if r1 is None else r1
        p0, p1 = Vector(p0), Vector(p1)
        a = (p1 - p0).normalized()
        u = a.orthogonal().normalized()
        w = a.cross(u)
        ring = lambda p, r: [p + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * r
                             for k in range(n)]
        A, B = ring(p0, r0), ring(p1, r1)
        for k in range(n):
            k2 = (k + 1) % n
            self.quad(A[k], A[k2], B[k2], B[k], m)
        if cap:
            self.poly(list(reversed(A)), m)
            self.poly(B, m)

    def box(self, c, sx, sy, sz, m, rot=None):
        c = Vector(c)
        R = rot or Matrix.Identity(3)
        P = lambda i, j, k: c + R @ Vector((i * sx / 2, j * sy / 2, k * sz / 2))
        faces = [((1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)), ((-1, 1, -1), (-1, -1, -1), (-1, -1, 1), (-1, 1, 1)),
                 ((1, 1, -1), (-1, 1, -1), (-1, 1, 1), (1, 1, 1)), ((-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)),
                 ((-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)), ((-1, 1, -1), (1, 1, -1), (1, -1, -1), (-1, -1, -1))]
        for f in faces:
            self.quad(*[P(*q) for q in f], m)

    def beam(self, p0, p1, w, h, m):
        """兩點間的方形桿（截面 w×h）。"""
        p0, p1 = Vector(p0), Vector(p1)
        a = (p1 - p0)
        L = a.length
        x = a.normalized()
        up = Vector((0, 0, 1)) if abs(x.z) < 0.9 else Vector((0, 1, 0))
        y = up.cross(x).normalized()
        z = x.cross(y)
        R = Matrix((x, y, z)).transposed()
        self.box((p0 + p1) / 2, L, w, h, m, R)

    def revolve(self, center, axis_x_sign, profile, m_list, n=32):
        """繞世界 X 軸（經過 center）旋轉輪廓。profile：[(x 偏移, 半徑), ...]，m_list 每段材質。"""
        c = Vector(center)
        rings = []
        for (dx, r) in profile:
            rings.append([c + Vector((dx * axis_x_sign, 0, 0)) +
                          Vector((0, math.cos(2 * math.pi * k / n) * r, math.sin(2 * math.pi * k / n) * r))
                          for k in range(n)])
        for i in range(len(rings) - 1):
            A, B = rings[i], rings[i + 1]
            for k in range(n):
                k2 = (k + 1) % n
                if axis_x_sign > 0:
                    self.quad(A[k], A[k2], B[k2], B[k], m_list[i])
                else:
                    self.quad(A[k], B[k], B[k2], A[k2], m_list[i])

    def obj(self, name, parent, smooth=True):
        bpy.context.view_layer.update()   # 新建的父節點 matrix_world 要更新後才正確
        inv = parent.matrix_world.inverted() if parent else Matrix.Identity(4)
        me = bpy.data.meshes.new(name)
        me.from_pydata([tuple(inv @ p) for p in self.v], [], self.f)
        for m in self.mats:
            me.materials.append(m)
        for poly, i in zip(me.polygons, self.mi):
            poly.material_index = i
        uv = me.uv_layers.new(name='UVMap')
        for d in uv.data:
            d.uv = (0.5, 0.5)
        me.validate(clean_customdata=False)
        if smooth:
            me.shade_smooth()
            # 平面與圓柱交界保留硬邊
            me.set_sharp_from_angle(angle=math.radians(40)) if hasattr(me, 'set_sharp_from_angle') else None
        o = OBJ.new(name, me)
        col.objects.link(o)
        o.parent = parent
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Identity(4)
        return o


def empty(name, parent, M, size=0.3, **extras):
    e = OBJ.new(name, None)
    e.empty_display_type = 'ARROWS'
    e.empty_display_size = size
    col.objects.link(e)
    e.parent = parent
    e.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    e.matrix_basis = parent.matrix_world.inverted() @ M
    for k, v in extras.items():
        e[k] = v
    return e


def T(p):
    return Matrix.Translation(Vector(p))


# ---------------------------------------------------------------------------
# 機輪
# ---------------------------------------------------------------------------
def tire_profile(r, width, rim_r):
    """輪胎＋輪框輪廓（x 由外側往內側），含三道胎面溝。"""
    hw = width / 2
    sh = r * 0.06          # 胎肩圓角
    tread = [(-hw + sh, r - sh * 0.4)]
    grooves = [-0.5, 0.0, 0.5]
    xs = [-hw + sh]
    for g in grooves:
        gx = g * (hw - sh) * 0.8
        tread += [(gx - 0.012, r), (gx - 0.008, r - 0.012), (gx + 0.008, r - 0.012), (gx + 0.012, r)]
    tread += [(hw - sh, r - sh * 0.4)]
    prof = [(-hw * 0.92, rim_r + 0.01), (-hw, rim_r + (r - rim_r) * 0.45), (-hw + sh * 0.3, r - sh)] + tread + \
           [(hw - sh * 0.3, r - sh), (hw, rim_r + (r - rim_r) * 0.45), (hw * 0.92, rim_r + 0.01)]
    mats = [M_TIRE] * (len(prof) - 1)
    # 輪框：外側輪緣 → 凹面 → 輪轂（只做外側面，內側被煞車盤遮住）
    rim = [(hw * 0.92, rim_r + 0.01), (hw * 0.95, rim_r - 0.02), (hw * 0.80, rim_r - 0.05), (hw * 0.55, rim_r * 0.72),
           (hw * 0.62, rim_r * 0.35), (hw * 0.75, rim_r * 0.18), (hw * 0.75, 0.001)]
    return prof, mats, rim


def wheel(name, parent_axle_M, parent, r, width, outboard_sign):
    """建立 <name>_Axle（含煞車盤）→ <name>（輪胎＋輪框）。outboard_sign：輪框外側朝 +X 為 1。"""
    axle = empty(name + '_Axle', parent, parent_axle_M, size=0.25, radius_m=round(r, 3))
    c = parent_axle_M.translation
    rim_r = r * 0.55
    prof, mats, rim = tire_profile(r, width, rim_r)
    mb = MB()
    s = outboard_sign
    mb.revolve(c, s, prof, mats, n=36)
    mb.revolve(c, s, rim, [M_RIM] * (len(rim) - 1), n=24)
    # 輪框螺栓（8 顆）
    for k in range(8):
        a = 2 * math.pi * k / 8
        p = c + Vector((s * width * 0.38, math.cos(a) * rim_r * 0.5, math.sin(a) * rim_r * 0.5))
        mb.cyl(p, p + Vector((s * 0.03, 0, 0)), 0.018, m=M_TI, n=6)
    w = mb.obj(name, axle)
    w.matrix_basis = Matrix.Identity(4)
    return axle, w


def brake(mb, c, r, width, inboard_sign):
    """煞車盤組：在輪框內側的盤組與活塞座（不轉動）。"""
    c = Vector(c)
    x0 = c.x + inboard_sign * width * 0.1
    x1 = c.x + inboard_sign * width * 0.5
    mb.cyl((x0, c.y, c.z), (x1, c.y, c.z), r * 0.5, m=M_BRAKE, n=20)
    mb.cyl((x1, c.y, c.z), (x1 + inboard_sign * 0.04, c.y, c.z), r * 0.32, m=M_STRUT, n=12)
    mb.box((x1, c.y + r * 0.42, c.z + r * 0.2), 0.08, 0.10, 0.10, M_STRUT)


# ---------------------------------------------------------------------------
# 1. 前起落架
# ---------------------------------------------------------------------------
NP = NOSE_PIVOT.matrix_world.translation          # (0, 29.4, 2.6)
NW_W = 0.30                                       # 輪胎寬（需驗證）
NW_X = 0.30                                       # 輪心距中線
Z_STEER = 1.55
mb = MB()
mb.cyl((NP.x, NP.y, NP.z + 0.05), (NP.x, NP.y, Z_STEER + 0.05), 0.15, m=M_STRUT, n=18)           # 外筒
mb.cyl((NP.x - 0.25, NP.y, NP.z - 0.02), (NP.x + 0.25, NP.y, NP.z - 0.02), 0.07, m=M_STRUT, n=12)  # 樞軸
mb.beam((NP.x, NP.y + 0.05, NP.z - 0.55), (NP.x, NP.y + 1.35, NP.z - 0.05), 0.09, 0.12, M_STRUT)  # 阻力撐桿
mb.beam((NP.x, NP.y + 0.05, NP.z - 0.55), (NP.x, NP.y + 0.5, NP.z - 0.25), 0.07, 0.07, M_STRUT)
mb.cyl((NP.x + 0.12, NP.y + 0.08, NP.z), (NP.x + 0.12, NP.y + 0.10, Z_STEER + 0.1), 0.018, m=M_HOSE, n=6)
mb.cyl((NP.x - 0.17, NP.y, Z_STEER + 0.35), (NP.x - 0.17, NP.y, Z_STEER + 0.15), 0.06, m=M_TI, n=10)  # 轉向致動器
mb.cyl((NP.x + 0.17, NP.y, Z_STEER + 0.35), (NP.x + 0.17, NP.y, Z_STEER + 0.15), 0.06, m=M_TI, n=10)
mb.obj('SLX_A350_Gear4_NoseStrut', NOSE_PIVOT)

steer = empty('SLX_A350_NoseGear_Steer_Pivot', NOSE_PIVOT, T((NP.x, NP.y, Z_STEER)), size=0.4, steer_max_deg=70)
mb = MB()
mb.cyl((NP.x, NP.y, Z_STEER + 0.12), (NP.x, NP.y, R_NOSE + 0.05), 0.105, m=M_TI, n=18)            # 緩衝支柱
mb.cyl((NP.x - NW_X + NW_W * 0.25, NP.y, R_NOSE), (NP.x + NW_X - NW_W * 0.25, NP.y, R_NOSE), 0.07, m=M_STRUT, n=12)
mb.beam((NP.x, NP.y - 0.02, Z_STEER), (NP.x, NP.y - 0.26, (Z_STEER + R_NOSE) / 2), 0.06, 0.05, M_STRUT)  # 扭力臂
mb.beam((NP.x, NP.y - 0.26, (Z_STEER + R_NOSE) / 2), (NP.x, NP.y - 0.02, R_NOSE + 0.12), 0.06, 0.05, M_STRUT)
mb.box((NP.x, NP.y + 0.18, R_NOSE + 0.32), 0.18, 0.06, 0.18, M_STRUT)                            # 擋泥板座
mb.obj('SLX_A350_NoseGear_Steer_Strut', steer)
for side, sx in (('L', -1), ('R', 1)):
    M = T((NP.x + sx * NW_X, NP.y, R_NOSE))
    wheel(f'SLX_A350_NoseWheel_{side}', M, steer, R_NOSE, NW_W, sx)


# ---------------------------------------------------------------------------
# 2. 主起落架（六輪轉向架）
# ---------------------------------------------------------------------------
MW_W = 0.50                 # 輪胎寬（需驗證）
MW_DX = 0.50                # 輪心距支柱中心
AXLE_DY = 1.48              # 軸距
for side, sx in (('L', -1), ('R', 1)):
    P = MAIN_PIVOT[side].matrix_world.translation   # (±5.365, −3.08, 3.45)
    Zb = R_MAIN                                      # 轉向架樑高度＝輪心
    mb = MB()
    mb.cyl((P.x, P.y, P.z + 0.1), (P.x, P.y, 1.55), 0.21, m=M_STRUT, n=20)                     # 外筒
    mb.cyl((P.x, P.y - 0.45, P.z), (P.x, P.y + 0.45, P.z), 0.09, m=M_STRUT, n=12)              # 樞軸
    mb.cyl((P.x, P.y, 1.6), (P.x, P.y, Zb + 0.22), 0.15, m=M_TI, n=18)                         # 緩衝支柱
    mb.beam((P.x, P.y, 2.55), (P.x - sx * 1.9, P.y, P.z - 0.05), 0.11, 0.13, M_STRUT)          # 側撐桿
    mb.beam((P.x, P.y, 2.35), (P.x, P.y + 1.6, P.z - 0.05), 0.11, 0.13, M_STRUT)              # 阻力撐桿
    mb.beam((P.x - sx * 1.0, P.y, 3.0), (P.x - sx * 1.0, P.y + 0.85, P.z - 0.02), 0.07, 0.07, M_STRUT)  # 鎖定連桿
    mb.beam((P.x, P.y - 0.03, 1.6), (P.x, P.y - 0.42, 1.15), 0.08, 0.06, M_STRUT)             # 扭力臂
    mb.beam((P.x, P.y - 0.42, 1.15), (P.x, P.y - 0.03, Zb + 0.3), 0.08, 0.06, M_STRUT)
    for k, dx in enumerate((-0.17, 0.17)):
        mb.cyl((P.x + dx, P.y + 0.2, P.z), (P.x + dx * 0.8, P.y + 0.18, Zb + 0.3), 0.02, m=M_HOSE, n=6)
    mb.obj(f'SLX_A350_Gear4_MainStrut_{side}', MAIN_PIVOT[side])

    bogie = empty(f'SLX_A350_MainGear_Bogie_{side}_Hinge', MAIN_PIVOT[side], T((P.x, P.y, Zb)), size=0.5)
    mb = MB()
    mb.box((P.x, P.y, Zb + 0.05), 0.24, AXLE_DY * 2 + 0.45, 0.30, M_STRUT)                      # 轉向架樑
    mb.cyl((P.x - 0.2, P.y, Zb + 0.1), (P.x + 0.2, P.y, Zb + 0.1), 0.12, m=M_TI, n=12)          # 樞軸套
    for k, dy in enumerate((-AXLE_DY, 0.0, AXLE_DY)):
        mb.cyl((P.x - MW_DX - MW_W * 0.2, P.y + dy, Zb), (P.x + MW_DX + MW_W * 0.2, P.y + dy, Zb), 0.085, m=M_STRUT, n=12)
    mb.beam((P.x, P.y + AXLE_DY + 0.2, Zb + 0.1), (P.x, P.y + 0.6, Zb + 0.62), 0.07, 0.07, M_STRUT)  # 俯仰阻尼器
    mb.obj(f'SLX_A350_MainGear_Bogie_{side}', bogie)
    for ax, dy in (('F', AXLE_DY), ('M', 0.0), ('A', -AXLE_DY)):
        for pos, dx in (('In', -sx * MW_DX), ('Out', sx * MW_DX)):
            c = Vector((P.x + dx, P.y + dy, Zb))
            outboard = 1 if dx > 0 else -1
            axle, _ = wheel(f'SLX_A350_MainWheel_{ax}_{pos}_{side}', T(c), bogie, R_MAIN, MW_W, outboard)
            bm = MB()
            brake(bm, c, R_MAIN, MW_W, -outboard)
            bm.obj(f'SLX_A350_MainWheel_{ax}_{pos}_{side}_Brake', axle, smooth=False)

    # 轉向架傾角：讓前輪抬高的方向為正（繞本地 X 正轉時前軸 z 上升 → 正號）
    front = Vector((0, AXLE_DY, 0))
    rot = Matrix.Rotation(math.radians(10), 3, 'X') @ front
    bogie['tilt_air_deg'] = 10.0 if rot.z > 0 else -10.0


# ---------------------------------------------------------------------------
# 3. 機腹艙門與艙口暗面（貼合機身外表）
# ---------------------------------------------------------------------------
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
scene = bpy.context.scene
SKIN = ('SLX_A350_Fuselage', 'SLX_A350_Belly_Fairing')


_SKIN_BVH = []


def skin_hit(x, y):
    """只對機身與機腹整流罩投射（避免打到已建立的艙門、起落架），回傳 (世界座標, 朝外法線)。"""
    if not _SKIN_BVH:
        from mathutils.bvhtree import BVHTree
        for n in SKIN:
            ob = OBJ[n].evaluated_get(dg)
            _SKIN_BVH.append((BVHTree.FromObject(ob, dg), ob.matrix_world.copy()))
    best = None
    for tree, mw in _SKIN_BVH:
        inv = mw.inverted()
        o = inv @ Vector((x, y, -1.0))
        d = (inv.to_3x3() @ Vector((0, 0, 1))).normalized()
        loc, nor, _i, _d = tree.ray_cast(o, d)
        if loc is None:
            continue
        wl = mw @ loc
        wn = (mw.to_3x3().inverted().transposed() @ nor).normalized()
        if wn.z > 0:
            wn = -wn
        if best is None or wl.z < best[0].z:
            best = (wl, wn)
    return best


def skin_panel(name, parent, x0, x1, y0, y1, off, thick, outer_mat, inner_mat, nu=10, nv=8, M_local=None):
    """在機身外 off 公尺建立 (x0..x1, y0..y1) 範圍的曲面板；thick>0 時加內面與側邊。回傳物件與外表點中心。"""
    grid = []
    for j in range(nv + 1):
        row = []
        for i in range(nu + 1):
            x = x0 + (x1 - x0) * i / nu
            y = y0 + (y1 - y0) * j / nv
            h = skin_hit(x, y)
            if h is None:
                raise RuntimeError(f'{name}: ({x:.2f}, {y:.2f}) 沒有打到機身')
            loc, nor = h
            row.append((loc + nor * off, loc + nor * (off - thick)))
        grid.append(row)
    mb = MB()
    flip = (x1 - x0) * (y1 - y0) < 0
    for j in range(nv):
        for i in range(nu):
            a, b, c, d = grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]
            outer = [a[0], d[0], c[0], b[0]] if not flip else [a[0], b[0], c[0], d[0]]
            mb.poly(outer, outer_mat)
            if thick > 0:
                inner = [p[1] for p in ([a, b, c, d] if not flip else [a, d, c, b])]
                mb.poly(inner, inner_mat)
    if thick > 0:
        edges = [[grid[0][i] for i in range(nu + 1)], [grid[j][nu] for j in range(nv + 1)],
                 [grid[nv][i] for i in range(nu, -1, -1)], [grid[j][0] for j in range(nv, -1, -1)]]
        for e in edges:
            for k in range(len(e) - 1):
                p, q = e[k], e[k + 1]
                mb.poly([p[0], q[0], q[1], p[1]] if not flip else [p[0], p[1], q[1], q[0]], inner_mat)
    o = mb.obj(name, parent, smooth=True)
    center = sum((grid[j][i][0] for j in range(nv + 1) for i in range(nu + 1)), Vector()) / ((nu + 1) * (nv + 1))
    return o, center


def door(name, x_hinge, x_free, y0, y1, open_deg):
    """艙門：鉸鏈線在 x_hinge、沿 Y；本地 X 沿鉸鏈線。open_deg 依「向下打開」換算正負。"""
    hz = skin_hit(x_hinge, (y0 + y1) / 2)[0].z + 0.015
    M = Matrix(((0, 1, 0, x_hinge), (-1, 0, 0, (y0 + y1) / 2), (0, 0, 1, hz), (0, 0, 0, 1)))
    # 本地 X＝世界 +Y（鉸鏈線方向），本地 Y＝世界 −X，本地 Z＝上
    h = empty(name + '_Hinge', ROOT, M, size=0.4)
    o, center = skin_panel(name, h, x_hinge, x_free, y0, y1, 0.015, 0.035, None, M_DOOR_IN)
    # 外表材質＝打到的機身材質（取第一個面）
    hit = scene.ray_cast(dg, Vector(((x_hinge + x_free) / 2, (y0 + y1) / 2, -1)), Vector((0, 0, 1)))
    o.data.materials[0] = hit[4].active_material if hit[0] and hit[4].name in SKIN else MAT['M_SLX_PearlWhite']
    # 換算正負：繞鉸鏈本地 X 轉 +open_deg 時艙門中心的 z 應下降
    c_local = M.inverted() @ center
    test = M @ (Matrix.Rotation(math.radians(abs(open_deg)), 3, 'X') @ c_local)
    h['open_deg'] = abs(open_deg) if test.z < center.z else -abs(open_deg)
    return h


bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()

# 前起落架：艙口 x ±0.5、y 28.9–31.9；前艙門兩片（y 29.9–31.9），鉸鏈在外緣
skin_panel('SLX_A350_NoseWell', ROOT, -0.5, 0.5, 28.9, 31.9, 0.005, 0.0, M_WELL, M_WELL, nu=6, nv=8)
door('SLX_A350_NoseDoor_L', -0.5, 0.0, 29.9, 31.9, 85)
door('SLX_A350_NoseDoor_R', 0.5, 0.0, 29.9, 31.9, 85)
# 主起落架：轉向架收進機腹整流罩（x 0.9–3.0、y −5.4～−0.8，整流罩在 |x|≈3.1 以外就是機翼下表面）；艙門鉸鏈在內側緣
for side, sx in (('L', -1), ('R', 1)):
    skin_panel(f'SLX_A350_MainWell_{side}', ROOT, sx * 0.9, sx * 3.0, -5.4, -0.8, 0.005, 0.0, M_WELL, M_WELL,
               nu=10, nv=10)
    # 艙門寬 1.5 m（再寬全開時會碰到地面）；外側 0.6 m 為支柱通道，放下時維持開口
    door(f'SLX_A350_MainDoor_{side}', sx * 0.9, sx * 2.4, -5.4, -0.8, 75)

# ---------------------------------------------------------------------------
# 存檔與匯出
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
tris = lambda pre: sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in OBJ
                       if o.type == 'MESH' and o.name.startswith(pre))
print('[v04] 前起落架', tris('SLX_A350_Nose'), '主起落架', tris('SLX_A350_Main'), '新支柱', tris('SLX_A350_Gear4_'))
print('[v04] 完成', DST_BLEND, DST_GLB)
