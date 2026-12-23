# A350-1000 v11（精細化 F14）：中央台桿件、側桿與方向舵踏板精細化。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v11.py -- <參數>）：
#   python -I build_a350_v11.py <v10 .blend> <輸出 v11 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 以 v10 為底。v03 起這些桿件都是方塊（推力桿、減速板桿、襟翼桿各 12 面，側桿 40 面，踏板 4 片平板），
# 在駕駛艙視角很顯眼。v11 重建網格：
#   - 推力桿 L/R：桿身＋握把＋前方反推鎖桿＋握把外側紅色自動推力解除鈕。
#   - 減速板桿：桿身＋T 形握把。襟翼桿：桿身＋翼形握把（前厚後薄）。
#   - 起落架桿：桿身＋輪胎形握把（邊緣倒圓）。
#   - 側桿 L/R：波紋護套＋桿身＋人體工學握把（腰身、前傾）＋頂部紅色優先權按鈕＋前方扳機。
#   - 方向舵踏板 4 片：倒角踏板＋防滑條＋往前下方的連桿。
# 物件名稱、原點、父子關係與 _Hinge extras 一律不變，只換網格（遊戲端 cockpitControls.ts 繞原點旋轉，行為不變）。
# 尺寸為遊戲用推估（需驗證）。座艙圖集重新產生為 T_SLX_Cockpit_v11_*：只多一格深紅色塊（按鈕用），
# 其餘與 v09 相同（同尺寸替換，貼圖記憶體不變）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
# 與 v09 相同的減速板標字位置（重新產生圖集時沿用）
SPEEDBRAKE_LABEL = ((-0.20, 32.250, 'SPEED'), (-0.20, 32.232, 'BRAKE'))
# 新增色塊：深紅（亮度上限 135，低於發光遮罩門檻 140，夜間不會自己發亮）
RED_SWATCH = ((135, 24, 22), 0.45, 0.0)
SEG = 16          # 圓柱分段

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


# ---------------------------------------------------------------------------
# 1. 座艙圖集（加一格深紅色塊）
# ---------------------------------------------------------------------------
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


print('[v11] 產生座艙貼圖集…')
CT.SPEEDBRAKE_LABEL = SPEEDBRAKE_LABEL
CT.SWATCHES['red'] = RED_SWATCH
if len(CT.SWATCHES) > 16:
    raise SystemExit('色塊超過一列')
ck_base, ck_orm, ck_emis = CT.build(FONT_DIR, TEX_DIR, tag='v11')
swap_images('M_SLX_Cockpit_v05', {
    'T_SLX_Cockpit_v09_BaseColor': (ck_base, False),
    'T_SLX_Cockpit_v09_ORM': (ck_orm, True),
    'T_SLX_Cockpit_v09_Emissive': (ck_emis, False),
})


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    u = (CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    v = 1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    return u, v


# ---------------------------------------------------------------------------
# 2. 網格工具：以世界座標建形，最後換成物件本地座標
# ---------------------------------------------------------------------------
class Builder:
    def __init__(self, ob):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')

    def _face(self, verts, uv, smooth):
        f = self.bm.faces.new(verts)
        f.smooth = smooth
        for loop in f.loops:
            loop[self.uv].uv = uv
        return f

    def loft(self, rings, swatch, smooth=True, caps=(True, True)):
        """依序連接多圈同點數的世界座標環；側面共用頂點（可平滑），兩端封面另用頂點（平面）。"""
        uv = swatch_uv(swatch)
        vr = [[self.bm.verts.new(self.inv @ p) for p in ring] for ring in rings]
        faces = []
        n = len(rings[0])
        for a, b in zip(vr[:-1], vr[1:]):
            for k in range(n):
                k2 = (k + 1) % n
                faces.append(self._face([a[k], a[k2], b[k2], b[k]], uv, smooth))
        for flag, ring in zip(caps, (rings[0], rings[-1])):
            if flag:
                faces.append(self._face([self.bm.verts.new(self.inv @ p) for p in ring], uv, False))
        # 封閉體：統一法線朝外
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        return faces

    def finish(self):
        me = bpy.data.meshes.new(self.ob.data.name + '_v11')
        self.bm.normal_update()
        self.bm.to_mesh(me)
        self.bm.free()
        me.materials.append(MAT['M_SLX_Cockpit_v05'])
        old = self.ob.data
        name = old.name
        self.ob.data = me
        if old.users == 0:
            bpy.data.meshes.remove(old)
        me.name = name
        return len(me.polygons), sum(len(p.vertices) - 2 for p in me.polygons)


def frame(origin, ax, ay, az):
    """(u, v, w) → origin + ax·u + ay·v + az·w。ax、ay、az 為世界向量。"""
    o, a, b, c = Vector(origin), Vector(ax), Vector(ay), Vector(az)
    return lambda u, v, w: o + a * u + b * v + c * w


def rect_section(hx, hy, ch):
    """倒角矩形截面（8 點）。"""
    c = min(ch, hx * 0.9, hy * 0.9)
    return [(-hx + c, -hy), (hx - c, -hy), (hx, -hy + c), (hx, hy - c), (hx - c, hy), (-hx + c, hy), (-hx, hy - c),
            (-hx, -hy + c)]


def circle(r, n=SEG, sx=1.0, sy=1.0):
    return [(r * sx * math.cos(2 * math.pi * k / n), r * sy * math.sin(2 * math.pi * k / n)) for k in range(n)]


def chamfer_box(b, f, hx, hy, w0, w1, ch, swatch):
    """沿 f 的 w 軸由 w0 到 w1 的倒角方塊（截面 hx × hy，兩端倒角 ch）。"""
    sec = rect_section(hx, hy, ch)
    sec_in = rect_section(max(hx - ch, 1e-4), max(hy - ch, 1e-4), ch * 0.5)
    rings = [[f(u, v, w0) for u, v in sec_in], [f(u, v, w0 + ch) for u, v in sec],
             [f(u, v, w1 - ch) for u, v in sec], [f(u, v, w1) for u, v in sec_in]]
    return b.loft(rings, swatch, smooth=False)


def cylinder(b, f, r, w0, w1, swatch, n=SEG, smooth=True):
    sec = circle(r, n)
    return b.loft([[f(u, v, w0) for u, v in sec], [f(u, v, w1) for u, v in sec]], swatch, smooth=smooth)


X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
report = {}


def origin_of(name):
    return OBJ[PREFIX + name].matrix_world.translation.copy()


# ---------------------------------------------------------------------------
# 3. 推力桿（L/R）
# ---------------------------------------------------------------------------
for side, s in (('L', -1), ('R', 1)):
    ob = OBJ[PREFIX + f'ThrustLever_{side}']
    o = origin_of(f'ThrustLever_{side}')
    b = Builder(ob)
    up = frame(o, X, Y, Z)
    chamfer_box(b, up, 0.007, 0.011, -0.02, 0.152, 0.002, 'trim_dark')                 # 桿身
    # 握把：橫向（x），外側 3.2 cm、內側 4.0 cm；截面 y 3.2 cm × z 3.0 cm
    grip = frame(o + Vector((0, 0.004, 0.170)), Y, Z, X * (-s))                       # w 軸朝外側
    chamfer_box(b, grip, 0.016, 0.015, -0.040, 0.032, 0.006, 'knob')
    # 外側端面紅色自動推力解除鈕
    cylinder(b, frame(o + Vector((s * 0.032, 0.004, 0.172)), Y, Z, X * s), 0.0055, -0.001, 0.004, 'red', n=12)
    # 反推鎖桿：握把前下方的橫桿＋連到桿身的連接片
    latch = frame(o + Vector((s * -0.004, 0.022, 0.135)), Y, Z, X * (-s))
    chamfer_box(b, latch, 0.004, 0.009, -0.026, 0.020, 0.0015, 'trim_dark')
    chamfer_box(b, frame(o + Vector((0, 0.016, 0.0)), X, Y, Z), 0.003, 0.005, 0.120, 0.142, 0.001, 'trim_dark')
    report[ob.name] = b.finish()

# ---------------------------------------------------------------------------
# 4. 減速板桿、襟翼桿
# ---------------------------------------------------------------------------
ob = OBJ[PREFIX + 'SpeedbrakeLever']
o = origin_of('SpeedbrakeLever')
b = Builder(ob)
chamfer_box(b, frame(o, X, Y, Z), 0.005, 0.007, -0.02, 0.102, 0.0015, 'metal')
chamfer_box(b, frame(o + Vector((0, 0, 0.111)), Y, Z, X), 0.010, 0.010, -0.028, 0.028, 0.004, 'knob')
report[ob.name] = b.finish()

ob = OBJ[PREFIX + 'FlapLever']
o = origin_of('FlapLever')
b = Builder(ob)
chamfer_box(b, frame(o, X, Y, Z), 0.005, 0.007, -0.02, 0.104, 0.0015, 'metal')
# 翼形握把：截面在 y-z 平面（前緣在 +y、厚 2.4 cm，後緣在 −y、薄），沿 x 擠出 ±3 cm
foil = []
for k in range(14):
    t = 2 * math.pi * k / 14
    cx = math.cos(t)                    # −1＝後緣、+1＝前緣
    y = 0.010 + 0.022 * cx if cx > 0 else 0.010 + 0.026 * cx
    half = 0.012 * (0.35 + 0.65 * math.sqrt(max(0.0, (1 + cx) / 2)))
    foil.append((y, 0.116 + half * math.sin(t)))
rings = [[o + Vector((x, y, z)) for y, z in foil] for x in (-0.030, -0.027, 0.027, 0.030)]
# 兩端內縮做倒角
cy = sum(p[0] for p in foil) / len(foil)
cz = sum(p[1] for p in foil) / len(foil)
for idx in (0, 3):
    rings[idx] = [o + Vector((rings[idx][0].x - o.x, cy + (y - cy) * 0.8, cz + (z - cz) * 0.8)) for y, z in foil]
b.loft(rings, 'trim', smooth=True)
report[ob.name] = b.finish()

# ---------------------------------------------------------------------------
# 5. 起落架桿（由儀表板往駕駛方向伸出，−y）
# ---------------------------------------------------------------------------
ob = OBJ[PREFIX + 'GearLever']
o = origin_of('GearLever')
b = Builder(ob)
cylinder(b, frame(o, X, Z, -Y), 0.006, -0.005, 0.104, 'metal')
# 輪胎形握把：軸向 x，半徑 2.2 cm、寬 2.0 cm，邊緣以多圈倒圓
tire = frame(o + Vector((0, -0.120, 0)), Y, Z, X)
profile = [(0.016, -0.010), (0.020, -0.0095), (0.022, -0.0075), (0.0225, -0.004), (0.0225, 0.004), (0.022, 0.0075),
           (0.020, 0.0095), (0.016, 0.010)]
rings = [[tire(*xy, w) for xy in circle(r, 24)] for r, w in profile]
b.loft(rings, 'trim', smooth=True)
cylinder(b, tire, 0.009, -0.0105, 0.0105, 'metal', n=16, smooth=True)                 # 輪轂
report[ob.name] = b.finish()

# ---------------------------------------------------------------------------
# 6. 側桿（L/R）：父節點本地座標旋轉 90°，一律以世界座標建形
# ---------------------------------------------------------------------------
for side, s in (('L', -1), ('R', 1)):
    ob = OBJ[PREFIX + f'Sidestick_{side}']
    o = origin_of(f'Sidestick_{side}')
    b = Builder(ob)
    # 波紋護套
    radii = [0.040, 0.034, 0.036, 0.030, 0.032, 0.026, 0.027, 0.021, 0.022, 0.016]
    rings = [[o + Vector((x, y, 0.004 * i)) for x, y in circle(r, 20)] for i, r in enumerate(radii)]
    b.loft(rings, 'black', smooth=True)
    cylinder(b, frame(o, X, Y, Z), 0.011, 0.030, 0.075, 'knob', n=16)                 # 桿身
    # 握把：橢圓截面、腰身、前傾、頂部收圓
    heights = [0.070, 0.085, 0.100, 0.115, 0.130, 0.145, 0.160, 0.172, 0.181, 0.187, 0.190]
    scales = [0.85, 0.95, 0.90, 0.92, 1.00, 1.06, 1.08, 1.02, 0.86, 0.60, 0.25]
    rings = []
    for h, sc in zip(heights, scales):
        lean = 0.10 * (h - 0.07)                                                         # 往前傾
        rings.append([o + Vector((x, y + lean, h)) for x, y in circle(0.020 * sc, 20, sx=0.92, sy=1.12)])
    b.loft(rings, 'knob', smooth=True)
    # 頂部紅色優先權按鈕（拇指側＝內側）
    top_lean = 0.10 * (0.186 - 0.07)
    cylinder(b, frame(o + Vector((s * -0.008, top_lean - 0.004, 0.0)), X, Y, Z), 0.0055, 0.184, 0.1915, 'red', n=12)
    # 前方扳機
    chamfer_box(b, frame(o + Vector((0, 0.025 + 0.10 * (0.15 - 0.07), 0)), X, Y, Z), 0.006, 0.004, 0.138, 0.160,
                0.0015, 'black')
    report[ob.name] = b.finish()

# ---------------------------------------------------------------------------
# 7. 方向舵踏板（靜態，4 片）
# ---------------------------------------------------------------------------
ob = OBJ[PREFIX + 'RudderPedals']
b = Builder(ob)
slope = Vector((0, 0.228, 0.124)).normalized()        # 沿踏板往前上
normal = X.cross(slope).normalized()                  # 踏板面法線（朝後上）
if normal.z < 0:
    normal = -normal
for xc in (-0.62, -0.42, 0.42, 0.62):
    c = Vector((xc, 32.72, 4.60))
    plate = frame(c, X, slope, normal)
    chamfer_box(b, plate, 0.045, 0.135, -0.010, 0.010, 0.004, 'trim_dark')
    for k in range(5):                                # 防滑條
        t = -0.100 + k * 0.050
        chamfer_box(b, frame(c + slope * t, X, slope, normal), 0.038, 0.006, 0.010, 0.014, 0.0012, 'black')
    # 連桿：踏板背面中央往前下方到地板
    a = c - normal * 0.010
    end = Vector((xc, 32.93, 4.47))
    axis = (end - a)
    length = axis.length
    w = axis.normalized()
    u = X
    v = w.cross(u).normalized()
    cylinder(b, frame(a, u, v, w), 0.009, 0.0, length, 'metal', n=12)
report[ob.name] = b.finish()

for name, (polys, tris) in report.items():
    print(f'[v11] {name}：{polys} 面、{tris} 三角面')

# ---------------------------------------------------------------------------
# 8. 存檔與匯出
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
print('[v11] 完成', DST_BLEND, DST_GLB)
