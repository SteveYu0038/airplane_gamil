# A350-1000 v12（精細化 F15）：推力桿扇形檔位板、引擎主開關與遮光罩前緣立體化。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v12.py -- <參數>）：
#   python -I build_a350_v12.py <v11 .blend> <輸出 v12 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v11 為底，只改幾何、不加貼圖：
#   1. 推力桿兩側護板：v03 起是 2 × 30 × 6 cm 的方塊。v12 改為以推力桿樞軸為圓心的扇形檔位板
#      （半徑 10 cm、上緣弧形），弧頂加 TOGA／FLX／CL／IDLE／REV 的凸起刻度（位置與中央台貼圖刻度相同角度，
#      REV 用琥珀色）。
#   2. 引擎主開關：v05 起只畫在中央台貼圖上的紅色圓。v12 加立體紅色旋鈕（頂面防滑凹槽）與兩側護片。
#   3. 遮光罩：上表面與正面交接處是直角。v12 加一條圓形軟墊前緣（半徑 1.2 cm），只蓋住 FCU 正面最上方約 7 mm。
# 物件名稱與原點不變（中央台、遮光罩皆為靜態物件）。尺寸為遊戲用推估（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(TOOLS, 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)       # v11 圖集已含此色塊（第 13 格）
PED_TOP = 4.98
LEVER_PIVOT = (32.02, PED_TOP)                         # 推力桿樞軸（y, z）
SECTOR_R, SECTOR_ZC = 0.10, 4.94                       # 扇形板半徑與圓心高度
SECTOR_X = ((-0.14, -0.12), (0.12, 0.14))
# 推力刻度：桿角（負＝往前）。與 cockpit_textures_v05.draw_ped 相同
DETENTS = (('TOGA', -45), ('FLX', -36), ('CL', -24), ('IDLE', 0), ('REV', 20))
ENG_MASTER = ((-0.06, 31.828), (0.06, 31.828))
GLARE_LIP = dict(y=32.812, z=5.345, r=0.012, x0=-1.25, x1=1.25)

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    u = (CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    v = 1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE
    return u, v


class Editor:
    """在既有網格上刪面、加面（世界座標建形，存回本地座標）。"""

    def __init__(self, ob):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active
        mats = list(ob.data.materials)
        self.mat = mats.index(MAT['M_SLX_Cockpit_v05'])
        self.added = 0

    def delete_box(self, lo, hi):
        """刪除世界座標包圍盒完全落在 lo～hi 內的面，回傳刪除數。"""
        mw = self.ob.matrix_world
        hit = []
        for f in self.bm.faces:
            pts = [mw @ v.co for v in f.verts]
            if all(all(lo[i] - 1e-4 <= p[i] <= hi[i] + 1e-4 for i in range(3)) for p in pts):
                hit.append(f)
        bmesh.ops.delete(self.bm, geom=hit, context='FACES')
        loose = [v for v in self.bm.verts if not v.link_faces]
        bmesh.ops.delete(self.bm, geom=loose, context='VERTS')
        return len(hit)

    def _face(self, verts, uv, smooth):
        f = self.bm.faces.new(verts)
        f.smooth = smooth
        f.material_index = self.mat
        for loop in f.loops:
            loop[self.uv].uv = uv
        self.added += len(verts) - 2
        return f

    def loft(self, rings, swatch, smooth=True, caps=(True, True)):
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
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        return faces

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        return self.added


def circle(r, n, sx=1.0, sy=1.0):
    return [(r * sx * math.cos(2 * math.pi * k / n), r * sy * math.sin(2 * math.pi * k / n)) for k in range(n)]


def box_rings(cx, cy, cz, hx, hy, z0, z1):
    sec = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
    return [[Vector((cx + x, cy + y, z0)) for x, y in sec], [Vector((cx + x, cy + y, z1)) for x, y in sec]]


report = {}

# ---------------------------------------------------------------------------
# 1. 推力桿扇形檔位板＋刻度、引擎主開關
# ---------------------------------------------------------------------------
ped = Editor(OBJ[PREFIX + 'Pedestal'])
removed = 0
for xa, xb in SECTOR_X:
    removed += ped.delete_box((xa, 31.93, PED_TOP), (xb, 32.23, 5.04))
if removed != 12:
    raise SystemExit(f'推力桿護板面數不符：{removed}（預期 12）')
yc, _ = LEVER_PIVOT
phi_max = math.degrees(math.acos((PED_TOP - SECTOR_ZC) / SECTOR_R))
arc = [math.radians(-phi_max + 2 * phi_max * k / 20) for k in range(21)]
sector = [(yc + SECTOR_R * math.sin(p), SECTOR_ZC + SECTOR_R * math.cos(p)) for p in arc]   # 由後往前的弧
for xa, xb in SECTOR_X:
    ped.loft([[Vector((x, y, z)) for y, z in sector] for x in (xa, xb)], 'trim_dark', smooth=False)
    # 弧頂刻度：桿角 a（負＝往前）對應弧上 φ＝−a（往前為正）
    for lab, ang in DETENTS:
        p = math.radians(-ang)
        tan = Vector((0, math.cos(p), -math.sin(p)))        # 弧切線
        rad = Vector((0, math.sin(p), math.cos(p)))         # 徑向
        base = Vector(((xa + xb) / 2, yc + SECTOR_R * math.sin(p), SECTOR_ZC + SECTOR_R * math.cos(p)))
        hw, ht, hl = (xb - xa) / 2 + 0.0005, 0.0012, 0.004
        corners = [(-hw, -ht), (hw, -ht), (hw, ht), (-hw, ht)]
        rings = [[base + Vector((u, 0, 0)) + tan * t + rad * h for u, t in corners] for h in (-0.0005, hl)]
        ped.loft(rings, 'amber' if lab == 'REV' else 'white', smooth=False)
# 引擎主開關：紅色旋鈕（底座＋本體＋頂面凹槽）與兩側護片
for x, y in ENG_MASTER:
    ped.loft([[Vector((x + u, y + v, PED_TOP + h)) for u, v in circle(r, 20)] for r, h in
              ((0.016, -0.001), (0.016, 0.004), (0.013, 0.006), (0.013, 0.020), (0.011, 0.022))], 'red', smooth=True)
    ped.loft(box_rings(x, y, 0, 0.0018, 0.010, PED_TOP + 0.0215, PED_TOP + 0.0235), 'black', smooth=False)
    for gx in (-0.026, 0.026):
        ped.loft(box_rings(x + gx, y, 0, 0.0015, 0.020, PED_TOP - 0.001, PED_TOP + 0.026), 'trim_dark', smooth=False)
report['Pedestal'] = ped.finish()

# ---------------------------------------------------------------------------
# 2. 遮光罩軟墊前緣
# ---------------------------------------------------------------------------
gl = Editor(OBJ[PREFIX + 'Glareshield'])
L = GLARE_LIP
sec = circle(L['r'], 16)
gl.loft([[Vector((x, L['y'] + a, L['z'] + b)) for a, b in sec] for x in (L['x0'], L['x1'])], 'knob', smooth=True)
report['Glareshield'] = gl.finish()

for name, tris in report.items():
    print(f'[v12] {PREFIX}{name}：新增 {tris} 三角面')
print(f'[v12] 推力桿護板：刪除舊方塊 {removed} 面，扇形板角度 ±{phi_max:.1f}°')

# ---------------------------------------------------------------------------
# 3. 存檔與匯出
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
print('[v12] 完成', DST_BLEND, DST_GLB)
