# A320neo 座艙 v11：前窗開口回寫模型、儀表板前移與寫實化（P5-Q1）
# 用法：python -I build_a320_cockpit_v11.py <輸入 v10 .blend> <輸出 v11 .blend> <貼圖輸出資料夾>
#   - 讀入 v10，只改座艙（Collection Airbus_Cockpit），外觀不變
#   - 產生座艙面板貼圖 T_Cockpit_Panels_v11.png（2048²，程序化繪製，原創配置）
#   - v11 模型檔的貼圖路徑沿用 //../textures/（與外觀貼圖同一資料夾）
# 數值為依模型量測與一般客機座艙比例推估的視覺設計，非 Airbus 官方尺寸（需驗證）。
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix
from PIL import Image, ImageDraw

SRC, DST, TEX_DIR = sys.argv[-3], sys.argv[-2], sys.argv[-1]
bpy.ops.wm.open_mainfile(filepath=SRC)
os.makedirs(TEX_DIR, exist_ok=True)

root = bpy.data.objects['Airbus_Cockpit_Root']
col = bpy.data.collections['Airbus_Cockpit']

# ---------------------------------------------------------------------------
# 1. 前窗開口回寫（取代遊戲端 cockpitWindowWarp.ts 的載入時重映射）
#    高度 z：3.90 不變、窗下緣 4.58→4.30、窗上緣 4.90→5.00、5.53 以上不變
# ---------------------------------------------------------------------------
KNOTS = [(3.9, 3.9), (4.58, 4.3), (4.9, 5.0), (5.53, 5.53)]
def warp_z(z):
    if z <= KNOTS[0][0] or z >= KNOTS[-1][0]:
        return z
    for i in range(1, len(KNOTS)):
        x1, y1 = KNOTS[i]
        if z <= x1:
            x0, y0 = KNOTS[i - 1]
            return y0 + (z - x0) / (x1 - x0) * (y1 - y0)
    return z

for name in ('Airbus_Cockpit_Shell', 'Airbus_Cockpit_WindowFrames', 'Airbus_Cockpit_Windshield'):
    o = bpy.data.objects[name]
    mw = o.matrix_world.copy(); inv = mw.inverted()
    for v in o.data.vertices:
        w = mw @ v.co
        w.z = warp_z(w.z)
        v.co = inv @ w
    o.data.update()
    print('WARP', name, len(o.data.vertices))

# ---------------------------------------------------------------------------
# 2. 儀表板前移並升高：螢幕與起落架桿往機尾移 0.57 m、升高 0.09 m
#    機長眼位（Ref_Pilot_Eye）到 PFD 由約 1.46 m 縮為約 0.89 m，PFD 中心在水平線下約 34°；
#    遮光罩前緣上緣在水平線下約 13.9°，不擋前窗下緣（約 13.2°）
# ---------------------------------------------------------------------------
DY, DZ = -0.57, 0.09
MOVE = ['Airbus_Cockpit_PFD_L', 'Airbus_Cockpit_PFD_R', 'Airbus_Cockpit_ND_L', 'Airbus_Cockpit_ND_R',
        'Airbus_Cockpit_ECAM_Upper', 'Airbus_Cockpit_ECAM_Lower', 'Airbus_Cockpit_GearLever_Hinge']
for n in MOVE:
    o = bpy.data.objects[n]
    # 起落架桿網格掛在 _Hinge 下，只移最上層
    o.location.y += DY
    o.location.z += DZ
for n in ('Airbus_Cockpit_MainPanel', 'Airbus_Cockpit_Glareshield', 'Airbus_Cockpit_Pedestal', 'Airbus_Cockpit_OverheadPanel'):
    o = bpy.data.objects.get(n)
    if o:
        me = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if me.users == 0:
            bpy.data.meshes.remove(me)
bpy.context.view_layer.update()

# 儀表板面（與螢幕同一傾斜面）：法向量朝駕駛、t 為面內向上
pfd = bpy.data.objects['Airbus_Cockpit_PFD_L']
N = (pfd.matrix_world.to_3x3() @ pfd.data.polygons[0].normal).normalized()
P0 = Vector((0.0, (pfd.matrix_world @ pfd.data.polygons[0].center).y, (pfd.matrix_world @ pfd.data.polygons[0].center).z))
X = Vector((1, 0, 0))
T = X.cross(N).normalized()
if T.z < 0:
    T = -T
print('PANEL plane', [round(c, 3) for c in P0], 'N', [round(c, 3) for c in N], 'T', [round(c, 3) for c in T])

# ---------------------------------------------------------------------------
# 3. 材質與面板貼圖
# ---------------------------------------------------------------------------
TEX_NAME = 'T_Cockpit_Panels_v11'
TEX_SIZE = 2048
PANEL_RGB = (74, 84, 94)        # 灰藍面板
PANEL_DARK = (44, 50, 57)
LABEL = (205, 210, 214)

# 圖集區塊（像素）：主儀表板、遮光罩前緣、中央台頂面、頂板
R_MAIN = (0, 0, 2048, 585)
R_GLARE = (0, 600, 2048, 760)
R_PED = (0, 780, 620, 2020)
R_OVH = (700, 780, 1968, 2048)

def paint_panels(path):
    img = Image.new('RGB', (TEX_SIZE, TEX_SIZE), PANEL_RGB)
    d = ImageDraw.Draw(img)
    import random
    rnd = random.Random(20261218)

    def frame(r, w=3, c=PANEL_DARK):
        d.rectangle(r, outline=c, width=w)

    def label(x, y, w=40, h=6):
        d.rectangle((x, y, x + w, y + h), fill=LABEL)

    def push_button(x, y, s=34, lit=None):
        d.rectangle((x, y, x + s, y + s), fill=(30, 33, 37), outline=(150, 156, 160), width=2)
        # 上半：狀態字樣（暗）、下半：OFF／ON（暗）
        d.rectangle((x + 6, y + 7, x + s - 6, y + 12), fill=(70, 62, 40) if lit is None else lit)
        d.rectangle((x + 6, y + s - 12, x + s - 6, y + s - 7), fill=(60, 64, 68))

    def knob_ring(cx, cy, r):
        d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=LABEL, width=2)
        for k in range(12):
            a = math.radians(k * 30)
            d.line((cx + math.cos(a) * (r + 3), cy + math.sin(a) * (r + 3), cx + math.cos(a) * (r + 8), cy + math.sin(a) * (r + 8)), fill=LABEL, width=2)

    # ---- 主儀表板（U 右、V 上；u −1.12…1.12 m，v −0.40…0.24 m）----
    x0, y0, x1, y1 = R_MAIN
    d.rectangle(R_MAIN, fill=PANEL_RGB)
    W, H = x1 - x0, y1 - y0
    def mp(u, v):  # 儀表板座標（m）→ 像素
        return (x0 + (u + 1.12) / 2.24 * W, y0 + (0.24 - v) / 0.64 * H)
    # 螢幕凹槽（暗色，被螢幕平面覆蓋）
    for cu in (-0.8, -0.52, 0.52, 0.8):
        a = mp(cu - 0.11, 0.11); b = mp(cu + 0.11, -0.11)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=(16, 18, 20))
    for cv in (0.09, -0.18):
        a = mp(-0.11, cv + 0.11); b = mp(0.11, cv - 0.11)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=(16, 18, 20))
    # 面板分區線
    for u in (-0.95, -0.37, 0.37, 0.95):
        a = mp(u, 0.22); b = mp(u, -0.38)
        d.line((a[0], a[1], b[0], b[1]), fill=PANEL_DARK, width=3)
    # 備用儀表（左右座之間、ECAM 左側）：圓形錶面
    for cu, cv in ((-0.25, 0.10), (-0.25, -0.10)):
        c = mp(cu, cv); r = 0.055 / 2.24 * W
        d.ellipse((c[0] - r, c[1] - r, c[0] + r, c[1] + r), fill=(18, 20, 22), outline=(150, 156, 160), width=3)
        d.line((c[0] - r * 0.8, c[1], c[0] + r * 0.8, c[1]), fill=(240, 240, 240), width=2)
        d.pieslice((c[0] - r * 0.85, c[1] - r * 0.85, c[0] + r * 0.85, c[1] + r * 0.85), 180, 360, fill=(40, 110, 190))
        d.pieslice((c[0] - r * 0.85, c[1] - r * 0.85, c[0] + r * 0.85, c[1] + r * 0.85), 0, 180, fill=(120, 80, 40))
    # 時鐘（右側）
    c = mp(0.25, 0.08); r = 0.045 / 2.24 * W
    d.ellipse((c[0] - r, c[1] - r, c[0] + r, c[1] + r), fill=(18, 20, 22), outline=(150, 156, 160), width=3)
    d.rectangle((c[0] - r * 0.6, c[1] - r * 0.2, c[0] + r * 0.6, c[1] + r * 0.2), fill=(30, 120, 60))
    # 自動煞車按鈕列、起落架指示燈（中下方）
    for i in range(3):
        p = mp(0.14 + i * 0.05, -0.30)
        push_button(int(p[0]), int(p[1]), 30)
    for i in range(3):
        p = mp(0.36 + i * 0.045, -0.12)
        d.rectangle((p[0], p[1], p[0] + 26, p[1] + 18), fill=(20, 70, 30), outline=(120, 126, 130))
    # 駕駛側面板：雙按鈕（主警告測試、側桿優先等，造型泛用）與標籤
    for side in (-1, 1):
        for i in range(4):
            p = mp(side * (1.02) - 0.03, 0.12 - i * 0.09)
            push_button(int(p[0]), int(p[1]), 32)
            label(int(p[0]) - 2, int(p[1]) - 12, 36, 5)
    # 散布小標籤
    for _ in range(60):
        u = rnd.uniform(-1.08, 1.08); v = rnd.uniform(-0.38, 0.22)
        if any(abs(u - cu) < 0.14 and abs(v) < 0.14 for cu in (-0.8, -0.52, 0.52, 0.8)): continue
        if abs(u) < 0.14 and -0.31 < v < 0.22: continue
        p = mp(u, v); label(int(p[0]), int(p[1]), rnd.randint(18, 46), 5)
    frame(R_MAIN, 6)

    # ---- 遮光罩前緣（自動飛行控制面板與兩側顯示選擇面板）----
    x0, y0, x1, y1 = R_GLARE
    d.rectangle(R_GLARE, fill=(38, 42, 47))
    gw = x1 - x0; gh = y1 - y0
    def gp(u, v):  # u −1.12…1.12、v 0（下）…1（上）
        return (x0 + (u + 1.12) / 2.24 * gw, y0 + (1 - v) * gh)
    # 中央自動飛行面板
    a = gp(-0.44, 0.92); b = gp(0.44, 0.08)
    d.rectangle((a[0], a[1], b[0], b[1]), fill=PANEL_RGB, outline=(20, 22, 25), width=4)
    for k, uc in enumerate((-0.34, -0.12, 0.10, 0.32)):
        w0 = gp(uc - 0.07, 0.80); w1 = gp(uc + 0.07, 0.58)
        d.rectangle((w0[0], w0[1], w1[0], w1[1]), fill=(12, 14, 12))
        for s in range(3):  # 段碼數字（泛用形狀）
            sx = w0[0] + 12 + s * 34
            d.rectangle((sx, w0[1] + 10, sx + 22, w1[1] - 10), outline=(240, 160, 60), width=4)
        knob_ring(*gp(uc, 0.32), 22)
    for i in range(6):
        p = gp(-0.40 + i * 0.16, 0.12)
        d.rectangle((p[0], p[1] - 22, p[0] + 46, p[1] - 4), fill=(30, 33, 37), outline=(150, 156, 160), width=2)
        d.rectangle((p[0] + 14, p[1] - 15, p[0] + 32, p[1] - 11), fill=(40, 120, 60))
    # 兩側顯示選擇面板
    for side in (-1, 1):
        a = gp(side * 0.70 - 0.20, 0.92); b = gp(side * 0.70 + 0.20, 0.08)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=PANEL_RGB, outline=(20, 22, 25), width=4)
        knob_ring(*gp(side * 0.70 - 0.08, 0.42), 26)
        knob_ring(*gp(side * 0.70 + 0.10, 0.42), 20)
        for i in range(5):
            p = gp(side * 0.70 - 0.17 + i * 0.075, 0.80)
            d.rectangle((p[0], p[1], p[0] + 30, p[1] + 22), fill=(30, 33, 37), outline=(150, 156, 160), width=2)
    # 主警告／主注意按鈕底座
    for side in (-1, 1):
        a = gp(side * 0.98 - 0.06, 0.90); b = gp(side * 0.98 + 0.06, 0.10)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=(30, 33, 37), outline=(150, 156, 160), width=3)

    # ---- 中央台頂面（U 右：x −0.24…0.24；V 上：機頭方向 y 13.70…14.62）----
    x0, y0, x1, y1 = R_PED
    d.rectangle(R_PED, fill=PANEL_RGB)
    pw = x1 - x0; ph = y1 - y0
    def pp(x, y):
        return (x0 + (x + 0.24) / 0.48 * pw, y0 + (14.62 - y) / 0.92 * ph)
    # 前段：兩台飛航管理鍵盤（螢幕＋按鍵）
    for side in (-1, 1):
        a = pp(side * 0.12 - 0.105, 14.60); b = pp(side * 0.12 + 0.105, 14.40)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=(34, 38, 42), outline=(20, 22, 25), width=3)
        s0 = pp(side * 0.12 - 0.07, 14.585); s1 = pp(side * 0.12 + 0.07, 14.52)
        d.rectangle((s0[0], s0[1], s1[0], s1[1]), fill=(8, 10, 12))
        for r_ in range(6):
            yy = s0[1] + 8 + r_ * 18
            d.line((s0[0] + 8, yy, s0[0] + 8 + rnd.randint(40, 150), yy), fill=(60, 200, 90), width=3)
        for kr in range(6):
            for kc in range(6):
                kx = a[0] + 18 + kc * ((b[0] - a[0] - 30) / 6)
                ky = s1[1] + 16 + kr * 34
                d.rectangle((kx, ky, kx + 26, ky + 22), fill=(205, 208, 210), outline=(60, 64, 68))
    # 油門與襟翼／減速板滑槽（對應可動桿位置 y 13.95、14.30）
    for x in (-0.06, 0.06):
        a = pp(x - 0.012, 14.40); b = pp(x + 0.012, 14.18)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=(14, 15, 17))
    for x in (-0.17, 0.17):
        a = pp(x - 0.010, 14.03); b = pp(x + 0.010, 13.86)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=(14, 15, 17))
        for k in range(5):
            t = pp(x + 0.016, 14.02 - k * 0.04); label(int(t[0]), int(t[1]), 14, 4)
    # 引擎主開關、警告顯示控制、無線電面板（後段）
    for i, yy in enumerate((14.14, 13.80)):
        a = pp(-0.22, yy); b = pp(0.22, yy - 0.06)
        d.rectangle((a[0], a[1], b[0], b[1]), fill=PANEL_RGB, outline=PANEL_DARK, width=3)
        for k in range(8):
            p = pp(-0.20 + k * 0.053, yy - 0.012)
            push_button(int(p[0]), int(p[1]), 26)
    a = pp(-0.22, 13.76); b = pp(0.22, 13.71)
    d.rectangle((a[0], a[1], b[0], b[1]), fill=(12, 14, 12))
    for k in range(2):
        s = pp(-0.18 + k * 0.22, 13.75)
        d.rectangle((s[0], s[1], s[0] + 90, s[1] + 26), outline=(240, 160, 60), width=3)
    frame(R_PED, 6)

    # ---- 頂板（U 右：x −0.55…0.55；V：機頭方向 y 13.30…14.95）----
    x0, y0, x1, y1 = R_OVH
    d.rectangle(R_OVH, fill=PANEL_RGB)
    ow = x1 - x0; oh = y1 - y0
    def op(x, y):
        return (x0 + (x + 0.55) / 1.10 * ow, y0 + (14.95 - y) / 1.65 * oh)
    # 系統分區：每區一列按鈕＋標籤
    for col_ in range(3):
        for row in range(10):
            cx = -0.37 + col_ * 0.37; cy = 14.85 - row * 0.155
            a = op(cx - 0.17, cy + 0.06); b = op(cx + 0.17, cy - 0.06)
            d.rectangle((a[0], a[1], b[0], b[1]), outline=(170, 176, 180), width=2)
            label(int(a[0]) + 8, int(a[1]) + 6, 60, 6)
            n_btn = rnd.randint(3, 5)
            for k in range(n_btn):
                p = op(cx - 0.14 + k * 0.07, cy + 0.01)
                push_button(int(p[0]), int(p[1]), 30, lit=(30, 150, 210) if rnd.random() < 0.12 else None)
    frame(R_OVH, 6)
    img.save(path)
    print('TEXTURE', path)

tex_path = os.path.join(TEX_DIR, TEX_NAME + '.png')
paint_panels(tex_path)

img = bpy.data.images.load(tex_path)
img.name = TEX_NAME
img.filepath = '//../textures/' + TEX_NAME + '.png'

def make_mat(name, rgb, rough, metal=0.0, emis=None, image=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(b.outputs['BSDF'], out.inputs['Surface'])
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emis:
        b.inputs['Emission Color'].default_value = (*emis[0], 1)
        b.inputs['Emission Strength'].default_value = emis[1]
    if image:
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = image
        nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
    return m

M_FACE = make_mat('M_Cockpit_PanelFace', (0.07, 0.085, 0.1), 0.55, image=img)
M_BODY = make_mat('M_Cockpit_Panel', (0.07, 0.085, 0.1), 0.6)
M_HOOD = make_mat('M_Cockpit_Glareshield', (0.025, 0.027, 0.03), 0.85)
M_BEZEL = make_mat('M_Cockpit_Bezel', (0.03, 0.032, 0.036), 0.45)
M_KNOB = bpy.data.materials['M_Cockpit_Knob']
M_KNOB_DARK = make_mat('M_Cockpit_KnobDark', (0.02, 0.02, 0.022), 0.5)
# 主警告／主注意：熄燈時為暗色按鈕，遊戲端以發光強度點亮
M_WARN = make_mat('M_Cockpit_Annunciator_Red', (0.06, 0.012, 0.01), 0.4, emis=((1.0, 0.08, 0.04), 1.0))
M_CAUT = make_mat('M_Cockpit_Annunciator_Amber', (0.06, 0.035, 0.005), 0.4, emis=((1.0, 0.55, 0.05), 1.0))
M_KEY = make_mat('M_Cockpit_Key', (0.36, 0.37, 0.38), 0.5)
M_SWITCH = make_mat('M_Cockpit_Switch', (0.72, 0.72, 0.7), 0.35, metal=0.6)

def uv_rect(r):
    x0, y0, x1, y1 = r
    # 影像座標（左上原點）→ UV（左下原點）
    return (x0 / TEX_SIZE, 1 - y1 / TEX_SIZE, x1 / TEX_SIZE, 1 - y0 / TEX_SIZE)

# ---------------------------------------------------------------------------
# 4. 幾何建構工具
# ---------------------------------------------------------------------------
class Builder:
    def __init__(self, name):
        self.name = name; self.bm = bmesh.new(); self.mats = []
        self.uv = self.bm.loops.layers.uv.new('UVMap')
    def mat_index(self, m):
        if m not in self.mats: self.mats.append(m)
        return self.mats.index(m)
    def quad(self, pts, m, uv=None):
        vs = [self.bm.verts.new(p) for p in pts]
        f = self.bm.faces.new(vs); f.material_index = self.mat_index(m)
        if uv:
            u0, v0, u1, v1 = uv
            for loop, (uu, vv) in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[self.uv].uv = (uu, vv)
        return f
    def hexa(self, c, m, face_uv=None, face=None):
        """c：8 個角點（下 4、上 4，皆逆時針自外側看）。face_uv 指定某面貼圖。"""
        idx = {'bottom': (0, 3, 2, 1), 'top': (4, 5, 6, 7), 'front': (0, 1, 5, 4), 'right': (1, 2, 6, 5),
               'back': (2, 3, 7, 6), 'left': (3, 0, 4, 7)}
        for k, ids in idx.items():
            pts = [c[i] for i in ids]
            if face == k and face_uv:
                self.quad(pts, M_FACE, face_uv)
            else:
                self.quad(pts, m)
    def box(self, center, size, m, axes=(Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)))):
        ax, ay, az = axes; hx, hy, hz = (s / 2 for s in size)
        c = Vector(center)
        pts = [c + ax * sx * hx + ay * sy * hy + az * sz * hz
               for (sx, sy, sz) in ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1))]
        self.hexa(pts, m)
    def cyl(self, base, axis, r, h, m, seg=10):
        axis = Vector(axis).normalized()
        a = axis.orthogonal().normalized(); b = axis.cross(a)
        base = Vector(base)
        ring0 = [self.bm.verts.new(base + (a * math.cos(2 * math.pi * i / seg) + b * math.sin(2 * math.pi * i / seg)) * r) for i in range(seg)]
        ring1 = [self.bm.verts.new(v.co + axis * h) for v in ring0]
        mi = self.mat_index(m)
        for i in range(seg):
            j = (i + 1) % seg
            f = self.bm.faces.new((ring0[i], ring0[j], ring1[j], ring1[i])); f.material_index = mi
        f = self.bm.faces.new(list(reversed(ring0))); f.material_index = mi
        f = self.bm.faces.new(ring1); f.material_index = mi
    def finish(self, extras=None):
        me = bpy.data.meshes.new(self.name)
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        self.bm.to_mesh(me); self.bm.free()
        for m in self.mats: me.materials.append(m)
        o = bpy.data.objects.new(self.name, me)
        col.objects.link(o); o.parent = root
        for k, v in (extras or {}).items(): o[k] = v
        print('BUILD', self.name, len(me.polygons))
        return o

def pnl(u, v, w=0.0):
    """儀表板面座標（m）→ 世界：u 右、v 面內向上、w 朝駕駛（法向量）"""
    return P0 + X * u + T * v + N * w

# ---------------------------------------------------------------------------
# 5. 主儀表板：面板本體（傾斜面貼圖）、螢幕框、備用儀表、膝部面板
# ---------------------------------------------------------------------------
b = Builder('Airbus_Cockpit_MainPanel')
U0, U1, V0, V1, FACE_W, DEPTH = -1.12, 1.12, -0.40, 0.24, -0.004, 0.28
front = [pnl(U0, V0, FACE_W), pnl(U1, V0, FACE_W), pnl(U1, V1, FACE_W), pnl(U0, V1, FACE_W)]
back = [p - N * DEPTH for p in front]
# hexa：下 4（front 下緣兩點＋back 下緣兩點）、上 4
c = [front[0], front[1], back[1], back[0], front[3], front[2], back[2], back[3]]
b.hexa(c, M_BODY, face_uv=uv_rect(R_MAIN), face='front')
# 螢幕框（6 個 DU）：外 0.236 m、框寬 0.018 m、凸出 0.014 m
def bezel(cu, cv):
    o, t_, dep = 0.118, 0.018, 0.014
    for (du, dv, su, sv) in ((0, o - t_ / 2, 2 * o, t_), (0, -o + t_ / 2, 2 * o, t_), (-o + t_ / 2, 0, t_, 2 * o - 2 * t_), (o - t_ / 2, 0, t_, 2 * o - 2 * t_)):
        b.box(pnl(cu + du, cv + dv, FACE_W + dep / 2), (su, sv, dep), M_BEZEL, axes=(X, T, N))
    # 螢幕旁的亮度旋鈕
    b.cyl(pnl(cu + o - 0.012, cv - o - 0.012, FACE_W), N, 0.007, 0.012, M_KNOB_DARK, seg=8)
for cu in (-0.8, -0.52, 0.52, 0.8):
    bezel(cu, 0.0)
for cv in (0.09, -0.18):
    bezel(0.0, cv)
# 備用儀表與時鐘的錶圈
for cu, cv, r in ((-0.25, 0.10, 0.058), (-0.25, -0.10, 0.058), (0.25, 0.08, 0.048)):
    b.cyl(pnl(cu, cv, FACE_W), N, r, 0.012, M_BEZEL, seg=20)
# 膝部面板（儀表板下方、駕駛膝前，略向後傾）
for side in (-1, 1):
    k0 = pnl(side * 0.36, V0, FACE_W); k1 = pnl(side * 1.08, V0, FACE_W)
    lo0 = Vector((k0.x, k0.y + 0.10, 3.47)); lo1 = Vector((k1.x, k1.y + 0.10, 3.47))
    pts = [lo0, lo1, k1, k0] if side > 0 else [lo1, lo0, k0, k1]
    b.quad(pts, M_BODY)
mp_obj = b.finish({'lod_class': 'A', 'note': 'v11 寫實化儀表板'})

# ---------------------------------------------------------------------------
# 6. 遮光罩：頂面延伸到擋風玻璃底部、前緣面板（貼圖）、旋鈕、主警告燈
# ---------------------------------------------------------------------------
b = Builder('Airbus_Cockpit_Glareshield')
lip_bot = pnl(0, V1, FACE_W + 0.10)    # 前緣下緣（在儀表板頂部前方 0.10 m）
LIP_Z0 = lip_bot.z
LIP_Z1 = LIP_Z0 + 0.12
LIP_Y = lip_bot.y
HW = 1.12
# 前緣面（朝駕駛，略向後傾 10°）
lean = 0.12 * math.tan(math.radians(10))
fl = [Vector((-HW, LIP_Y, LIP_Z0)), Vector((HW, LIP_Y, LIP_Z0)), Vector((HW, LIP_Y + lean, LIP_Z1)), Vector((-HW, LIP_Y + lean, LIP_Z1))]
b.quad(fl, M_FACE, uv_rect(R_GLARE))
# 底面（前緣下緣接回儀表板頂部）
pt = [pnl(-HW, V1, FACE_W), pnl(HW, V1, FACE_W)]
b.quad([Vector((-HW, LIP_Y, LIP_Z0)), pt[0], pt[1], Vector((HW, LIP_Y, LIP_Z0))], M_HOOD)
# 頂面：由前緣上緣向機頭延伸到 y 15.80，高度降到 4.31，寬度收窄
TOP_BACK_Y, TOP_BACK_Z, BACK_HW = 15.80, 4.31, 0.98
top = [Vector((-HW, LIP_Y + lean, LIP_Z1)), Vector((HW, LIP_Y + lean, LIP_Z1)), Vector((BACK_HW, TOP_BACK_Y, TOP_BACK_Z)), Vector((-BACK_HW, TOP_BACK_Y, TOP_BACK_Z))]
b.quad(top, M_HOOD)
# 兩側封板
for s in (-1, 1):
    side = [Vector((s * HW, LIP_Y, LIP_Z0)), Vector((s * HW, LIP_Y + lean, LIP_Z1)), Vector((s * BACK_HW, TOP_BACK_Y, TOP_BACK_Z)), Vector((s * BACK_HW, TOP_BACK_Y, LIP_Z0 - 0.06))]
    b.quad(side if s > 0 else list(reversed(side)), M_HOOD)
# 前緣面上的旋鈕（自動飛行面板 4 個、兩側面板各 2 個）
lip_n = Vector((0, -1, 0))  # 旋鈕朝駕駛
def lip_point(u, v):  # u 同儀表板，v 0…1 由下到上
    return Vector((u, LIP_Y + lean * v, LIP_Z0 + 0.12 * v))
for uc in (-0.34, -0.12, 0.10, 0.32):
    b.cyl(lip_point(uc, 0.32), lip_n, 0.016, 0.022, M_KNOB_DARK, seg=12)
for s in (-1, 1):
    b.cyl(lip_point(s * 0.70 - 0.08, 0.42), lip_n, 0.019, 0.020, M_KNOB_DARK, seg=12)
    b.cyl(lip_point(s * 0.70 + 0.10, 0.42), lip_n, 0.014, 0.018, M_KNOB_DARK, seg=12)
gs = b.finish({'lod_class': 'A'})
# 主警告（紅）／主注意（黃）按鈕：獨立物件，遊戲端可控制發光
for s, side in ((-1, 'L'), (1, 'R')):
    w = Builder(f'Airbus_Cockpit_MasterWarning_{side}')
    w.box(lip_point(s * 0.98, 0.70) + Vector((0, -0.008, 0)), (0.05, 0.016, 0.03), M_WARN)
    w.finish({'annunciator': 'master_warning'})
    a = Builder(f'Airbus_Cockpit_MasterCaution_{side}')
    a.box(lip_point(s * 0.98, 0.30) + Vector((0, -0.008, 0)), (0.05, 0.016, 0.03), M_CAUT)
    a.finish({'annunciator': 'master_caution'})

# ---------------------------------------------------------------------------
# 7. 中央台：本體（頂面貼圖）、前段斜面接儀表板下緣、鍵盤按鍵立體化
# ---------------------------------------------------------------------------
b = Builder('Airbus_Cockpit_Pedestal')
PX, PY0, PY1, PZ0, PZ1 = 0.24, 13.70, 14.62, 3.45, 3.80
c = [Vector((-PX, PY0, PZ0)), Vector((PX, PY0, PZ0)), Vector((PX, PY1, PZ0)), Vector((-PX, PY1, PZ0)),
     Vector((-PX, PY0, PZ1)), Vector((PX, PY0, PZ1)), Vector((PX, PY1, PZ1)), Vector((-PX, PY1, PZ1))]
# 頂面 UV：U 右、V 朝機頭
x0, y0, x1, y1 = R_PED
vs = [b.bm.verts.new(p) for p in c]
faces = {'bottom': (0, 3, 2, 1), 'front': (0, 1, 5, 4), 'right': (1, 2, 6, 5), 'back': (2, 3, 7, 6), 'left': (3, 0, 4, 7)}
for k, ids in faces.items():
    f = b.bm.faces.new([vs[i] for i in ids]); f.material_index = b.mat_index(M_BODY)
f = b.bm.faces.new([vs[4], vs[5], vs[6], vs[7]]); f.material_index = b.mat_index(M_FACE)
u0, v0, u1, v1 = uv_rect(R_PED)
for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
    loop[b.uv].uv = uv
# 前段：中央台頂面前緣斜接到儀表板下緣（ECAM 下方）
pb0 = pnl(-PX, V0, FACE_W); pb1 = pnl(PX, V0, FACE_W)
b.quad([Vector((-PX, PY1, PZ1)), Vector((PX, PY1, PZ1)), pb1, pb0], M_BODY)
b.quad([Vector((PX, PY1, PZ0)), Vector((PX, PY1, PZ1)), pb1, Vector((PX, pb1.y, PZ0))], M_BODY)
b.quad([Vector((-PX, PY1, PZ1)), Vector((-PX, PY1, PZ0)), Vector((-PX, pb0.y, PZ0)), pb0], M_BODY)
# 鍵盤按鍵（兩台各 6×6，立體 4 mm）
for s in (-1, 1):
    for kr in range(6):
        for kc in range(6):
            kx = s * 0.12 - 0.085 + kc * 0.034
            ky = 14.50 - kr * 0.0165
            b.box((kx, ky, PZ1 + 0.002), (0.022, 0.012, 0.004), M_KEY)
# 引擎主開關（2 個旋鈕型握把）
for x in (-0.05, 0.05):
    b.cyl((x, 14.11, PZ1), (0, 0, 1), 0.012, 0.035, M_KNOB_DARK, seg=10)
# 停機煞車旋鈕、方向舵配平旋鈕
b.cyl((0.0, 13.78, PZ1), (0, 0, 1), 0.018, 0.02, M_KNOB_DARK, seg=12)
b.cyl((0.16, 13.78, PZ1), (0, 0, 1), 0.014, 0.018, M_KNOB_DARK, seg=12)
b.finish({'lod_class': 'A'})

# ---------------------------------------------------------------------------
# 8. 頂板：面板本體（朝下的面貼圖）、撥動開關列
# ---------------------------------------------------------------------------
b = Builder('Airbus_Cockpit_OverheadPanel')
OX, OY0, OY1, OZ0, OZ1 = 0.55, 13.30, 14.95, 5.06, 5.14
c = [Vector((-OX, OY0, OZ0)), Vector((OX, OY0, OZ0)), Vector((OX, OY1, OZ0)), Vector((-OX, OY1, OZ0)),
     Vector((-OX, OY0, OZ1)), Vector((OX, OY0, OZ1)), Vector((OX, OY1, OZ1)), Vector((-OX, OY1, OZ1))]
vs = [b.bm.verts.new(p) for p in c]
for ids in ((4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
    f = b.bm.faces.new([vs[i] for i in ids]); f.material_index = b.mat_index(M_BODY)
f = b.bm.faces.new([vs[0], vs[3], vs[2], vs[1]]); f.material_index = b.mat_index(M_FACE)
u0, v0, u1, v1 = uv_rect(R_OVH)
# 自下方看：x 右、y 朝機頭為貼圖上方
for loop in f.loops:
    p = loop.vert.co
    loop[b.uv].uv = (u0 + (p.x + OX) / (2 * OX) * (u1 - u0), v0 + (p.y - OY0) / (OY1 - OY0) * (v1 - v0))
# 撥動開關（每區 2 個）
for col_ in range(3):
    for row in range(10):
        cx = -0.37 + col_ * 0.37; cy = 14.85 - row * 0.155
        for k in range(2):
            b.box((cx + 0.10 + k * 0.035, cy - 0.035, OZ0 - 0.012), (0.008, 0.008, 0.024), M_SWITCH)
b.finish({'lod_class': 'A'})

# ---------------------------------------------------------------------------
# 9. 存檔（v11），並列出座艙面數
# ---------------------------------------------------------------------------
tot = sum(len(o.data.polygons) for o in col.all_objects if o.type == 'MESH')
print('COCKPIT_FACES', tot)
bpy.ops.wm.save_as_mainfile(filepath=DST, compress=True)
print('SAVED', DST)
