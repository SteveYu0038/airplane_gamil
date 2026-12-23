# A350-1000 v13（精細化 F16）：FCU、EFIS 與主儀表板按鍵立體化。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v13.py -- <參數>）：
#   python -I build_a350_v13.py <v12 .blend> <輸出 v13 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v12 為底，只改幾何、不加貼圖（同 F13 頂板按鍵的做法）：
#   1. 遮光罩 FCU 下緣 6 顆按鍵（AP1、AP2、A/THR、LOC、APPR、EXPED）與左右 EFIS 各 5 顆按鍵
#      （CSTR、WPT、VOR、NDB、ARPT）：改為凸出面板 2 mm 的倒角按鍵。
#   2. 主儀表板螢幕下方 6 個小面板（BRK FAN、A/SKID、CHRONO、L/G、AUTO BRK、ISIS）：
#      面板外框凸起 1.5 mm，框內按鍵再凸起 3 mm。
#   按鍵頂面 UV 對回座艙圖集同一位置（字樣與夜間背光不變），側面取按鍵本體的深色。
#   位置一律由 cockpit_textures_v05 的版面（draw_fcu、draw_efis、draw_panel）換算；建置時先核對
#   面板四角 UV 與版面換算一致，不一致就中止。
# 物件名稱與原點不變（遮光罩、主儀表板皆為靜態物件）。凸出高度為遊戲用推估（需驗證）。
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
SMALL_BTN_H = 0.002          # FCU、EFIS 按鍵凸出
PANEL_PLATE_H = 0.0015       # 主儀表板小面板外框凸出
PANEL_BTN_H = 0.003          # 小面板按鍵再凸出
CHAMFER = 0.0006
SIDE_INSET = 0.0015          # 側面取色點：按鍵框內 1.5 mm

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def region_uv(name):
    """圖集區塊版面公尺座標（x 向右、y 由上往下）→ UV。"""
    x0, y0, x1, y1 = CT.REGIONS[name]
    w, h = CT.PHYS[name]
    return lambda x, y: ((x0 + x / w * (x1 - x0)) / CT.SIZE, 1 - (y0 + y / h * (y1 - y0)) / CT.SIZE)


class Face:
    """一塊面板：左上角世界座標、往右 U、往下 V、朝駕駛的法線 N，與對應的圖集區塊。"""

    def __init__(self, region, top_left, down_to, normal_hint):
        self.uv = region_uv(region)
        self.w, self.h = CT.PHYS[region]
        self.O = Vector(top_left)
        self.U = Vector((1, 0, 0))
        dv = Vector(down_to) - self.O
        self.V = dv.normalized()
        if abs(dv.length - self.h) > 0.003:
            raise SystemExit(f'{region} 面板高度 {dv.length:.4f} 與版面 {self.h} 不符')
        n = self.U.cross(self.V).normalized()
        self.N = n if n.dot(Vector(normal_hint)) > 0 else -n

    def p(self, x, y, h=0.0):
        return self.O + self.U * x + self.V * y + self.N * h


class Editor:
    def __init__(self, ob):
        self.ob = ob
        self.mw = ob.matrix_world
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        self.bm.from_mesh(ob.data)
        self.uvl = self.bm.loops.layers.uv.active
        self.mat = list(ob.data.materials).index(MAT['M_SLX_Cockpit_v05'])
        self.added = 0

    def check_corner_uv(self, face, label):
        """核對面板上已存在頂點的 UV 與版面換算一致（取左上、右下兩角）。"""
        want = {(0.0, 0.0): face.uv(0.0, 0.0), (face.w, face.h): face.uv(face.w, face.h)}
        found = {}
        for f in self.bm.faces:
            for loop in f.loops:
                p = self.mw @ loop.vert.co
                for (x, y), uv in want.items():
                    if (p - face.p(x, y)).length < 1e-3:
                        found.setdefault((x, y), []).append(tuple(loop[self.uvl].uv))
        for key, uv in want.items():
            cands = found.get(key, [])
            if not any(abs(c[0] - uv[0]) < 0.002 and abs(c[1] - uv[1]) < 0.002 for c in cands):
                raise SystemExit(f'{label} 角 {key} UV 不符：預期 {uv}，實際 {cands}')

    def face(self, pts, uvs, want_normal):
        f = self.bm.faces.new([self.bm.verts.new(self.inv @ p) for p in pts])
        f.material_index = self.mat
        for loop, uv in zip(f.loops, uvs):
            loop[self.uvl].uv = uv
        f.normal_update()
        if (self.mw.to_3x3() @ f.normal).dot(want_normal) < 0:
            f.normal_flip()
        self.added += len(pts) - 2

    def raised(self, face, x0, y0, x1, y1, h0, h1, chamfer=CHAMFER, side_inset=SIDE_INSET):
        """face 上 (x0,y0)～(x1,y1) 的凸起方塊，底在 h0、頂在 h1。頂面 UV 對回圖集，側面取框內一點。"""
        c = chamfer
        base = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        top = [(x0 + c, y0 + c), (x1 - c, y0 + c), (x1 - c, y1 - c), (x0 + c, y1 - c)]
        s = side_inset
        side_uv = [face.uv(x0 + s, y0 + s), face.uv(x1 - s, y0 + s), face.uv(x1 - s, y1 - s), face.uv(x0 + s, y1 - s)]
        self.face([face.p(x, y, h1) for x, y in top], [face.uv(x, y) for x, y in top], face.N)
        centre = face.p((x0 + x1) / 2, (y0 + y1) / 2, h0)
        for k in range(4):
            a, b = k, (k + 1) % 4
            mid = face.p((base[a][0] + base[b][0]) / 2, (base[a][1] + base[b][1]) / 2, h0)
            self.face([face.p(*base[a], h0), face.p(*base[b], h0), face.p(*top[b], h1), face.p(*top[a], h1)],
                      [side_uv[a], side_uv[b], side_uv[b], side_uv[a]], mid - centre)

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        return self.added


report = {}
FWD = (0, -1, 0)   # 朝駕駛

# ---------------------------------------------------------------------------
# 1. 遮光罩：FCU 與左右 EFIS 按鍵
# ---------------------------------------------------------------------------
gl = Editor(OBJ[PREFIX + 'Glareshield'])
fcu = Face('FCU', (-0.56, 32.8, 5.345), (-0.56, 32.8, 5.255), FWD)
efis_l = Face('EFIS_L', (-1.02, 32.8, 5.345), (-1.02, 32.8, 5.255), FWD)
efis_r = Face('EFIS_R', (0.60, 32.8, 5.345), (0.60, 32.8, 5.255), FWD)
for f, lab in ((fcu, 'FCU'), (efis_l, 'EFIS_L'), (efis_r, 'EFIS_R')):
    gl.check_corner_uv(f, lab)
n_small = 0
for i in range(6):                                   # draw_fcu：cx = W/2 − 0.27 + i·0.108，y 0.079～0.088
    cx = fcu.w / 2 - 0.27 + i * 0.108
    gl.raised(fcu, cx - 0.024, 0.079, cx + 0.024, 0.088, 0.0, SMALL_BTN_H, side_inset=0.001)
    n_small += 1
for f in (efis_l, efis_r):                           # draw_efis：cx = 0.075 + j·0.068，y 0.019～0.031
    for j in range(5):
        cx = 0.075 + j * 0.068
        gl.raised(f, cx - 0.026, 0.019, cx + 0.026, 0.031, 0.0, SMALL_BTN_H, side_inset=0.001)
        n_small += 1
report['Glareshield'] = gl.finish()

# ---------------------------------------------------------------------------
# 2. 主儀表板小面板（外框＋按鍵）
# ---------------------------------------------------------------------------
mp = Editor(OBJ[PREFIX + 'MainPanel'])
panel = Face('PANEL', (-0.98, 33.0, 5.33), (-0.98, 32.865, 4.62), (0, -0.98, 0.19))
mp.check_corner_uv(panel, 'PANEL')
n_panel = 0
for fx in (70, 175, 280, 744, 849, 954):             # draw_panel：小面板中心
    cx = panel.w * fx / 1024
    cy = panel.h * 322 / 512
    mp.raised(panel, cx - 0.085, cy - 0.04, cx + 0.085, cy + 0.04, 0.0, PANEL_PLATE_H, chamfer=0.0008,
              side_inset=0.004)
    mp.raised(panel, cx - 0.032, cy, cx + 0.032, cy + 0.028, PANEL_PLATE_H, PANEL_PLATE_H + PANEL_BTN_H)
    n_panel += 1
report['MainPanel'] = mp.finish()

for name, tris in report.items():
    print(f'[v13] {PREFIX}{name}：新增 {tris} 三角面')
print(f'[v13] 遮光罩按鍵 {n_small} 顆、主儀表板小面板 {n_panel} 個')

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
print('[v13] 完成', DST_BLEND, DST_GLB)
