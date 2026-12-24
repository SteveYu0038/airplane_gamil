# A350-1000 v44（精細化 F50）：主儀表板下半部重建。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v44.py -- <參數>）：
#   python -I build_a350_v44.py <v43 .blend> <輸出 v44 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#   貼圖資料夾要有 v43 的 T_SLX_Cockpit_Ovhd_v43_*；字型資料夾要有 Inter-SemiBold.otf（SIL OFL 1.1，只烘進貼圖）
#
# 以 v43 為底，只動主儀表板螢幕下方，外觀不動：
#   1. 刪除六個只有標字框的小面板（MainPanel），座艙圖集對應處留白。
#   2. 新節點 SLX_A350_Cockpit_LowerPanel：五塊面板與按鍵，標字取自頂板貼圖下方的空白帶（lower_panel_layout_v44.py）。
#   3. 新節點 SLX_A350_Cockpit_AuxDisplays：備用儀表、起落架狀態燈、時鐘與自動煞車燈，由遊戲即時繪製。
#   4. SLX_A350_Cockpit_GearLever 重建為轉筒、連桿與輪形手柄；鉸鏈位置與行程不變（0＝放下、−60°＝收起）。
#   5. MainPanel 加螢幕框、撥動開關、手柄護板、出風口與收納桌板。
# 尺寸與排列為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lower_panel_layout_v44 as LP  # noqa: E402
CT = LP.CT

PREFIX = 'SLX_A350_Cockpit_'
EYE = Vector((-0.52, 31.95, 5.71))          # 遊戲機長眼位（F45 起）
PLATE_T = 0.0030                            # 面板厚度
KEY_H = 0.0028                              # 按鍵凸出面板高度
VISIBLE_MIN = 0.90

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def swatch_uv(name):
    i = list(CT.SWATCHES).index(name)
    return ((CT.SW_X0 + (i % 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE,
            1 - (CT.SW_Y0 + (i // 16) * CT.SW_CELL + CT.SW_CELL / 2) / CT.SIZE)


class Editor:
    """在既有網格上加面（世界座標建形，存回本地座標）；clear=True 時先清空原有面。"""

    def __init__(self, ob, clear=False):
        self.ob = ob
        self.inv = ob.matrix_world.inverted()
        self.bm = bmesh.new()
        if not clear:
            self.bm.from_mesh(ob.data)
        self.uv = self.bm.loops.layers.uv.active or self.bm.loops.layers.uv.new(ob.data.uv_layers.active.name)
        self.mat = list(ob.data.materials).index(MAT['M_SLX_Cockpit_v05'])
        self.old_faces = len(self.bm.faces)
        self.added = 0

    def loft(self, rings, swatch, smooth=True, caps=(True, True), closed=False):
        """依序連接同點數的環；closed＝最後一環接回第一環。封閉形體的法線一律朝外。"""
        uv = swatch_uv(swatch)
        vr = [[self.bm.verts.new(self.inv @ p) for p in ring] for ring in rings]
        faces, n = [], len(rings[0])
        for a, b in list(zip(vr[:-1], vr[1:])) + ([(vr[-1], vr[0])] if closed else []):
            for k in range(n):
                faces.append(self.bm.faces.new([a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]]))
        if not closed:
            for flag, ring in zip(caps, (vr[0], vr[-1])):
                if flag:
                    faces.append(self.bm.faces.new(ring))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        # 開口形體（缺底蓋）recalc 可能整體朝內：用有號體積檢查
        c = sum((v.co for r in vr for v in r), Vector()) / (n * len(vr))
        vol = sum((f.calc_center_median() - c).dot(f.normal) * f.calc_area() for f in faces)
        for f in faces:
            if vol < 0:
                f.normal_flip()
            f.smooth = smooth and len(f.verts) == 4
            f.material_index = self.mat
            for loop in f.loops:
                loop[self.uv].uv = uv
            self.added += len(f.verts) - 2
        # 平滑面與端蓋分開頂點，避免端蓋邊緣被平滑
        if smooth and not closed:
            edges = [e for f in faces if len(f.verts) != 4 or n == 4 for e in f.edges]
            bmesh.ops.split_edges(self.bm, edges=list(set(edges)))

    def finish(self):
        self.bm.normal_update()
        self.bm.to_mesh(self.ob.data)
        self.bm.free()
        self.ob.data.update()
        return self.added


def rrect(hx, hy, r, n=4):
    """圓角矩形輪廓（逆時針）。"""
    out = []
    for cx, cy, a0 in ((hx - r, hy - r, 0), (-hx + r, hy - r, 90), (-hx + r, -hy + r, 180), (hx - r, -hy + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * k / n)), cy + r * math.sin(math.radians(a0 + 90 * k / n)))
                for k in range(n + 1)]
    return out


def stack(o, u, v, w, levels):
    """levels：[(沿 w 高度, 輪廓點列)] → 世界座標環。"""
    return [[o + u * x + v * y + w * h for x, y in sec] for h, sec in levels]




def circle(r, n):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rect(hx, hy):
    return [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]


# ---------------------------------------------------------------------------
# 1. 主儀表板平面與舊標字框
# ---------------------------------------------------------------------------
# 面板座標（v03 起）：左上角 (−0.98, 33.0, 5.33)，沿斜面向下 0.7227 m 到 (−0.98, 32.865, 4.62)
ORIGIN = Vector((-LP.CX, 33.0, 5.33))
DOWN = (Vector((-LP.CX, 32.865, 4.62)) - ORIGIN).normalized()
OUT = DOWN.cross(X).normalized()
OUT = OUT if OUT.y < 0 else -OUT                                            # 朝駕駛


def at(px, py, h=0.0):
    return ORIGIN + X * px + DOWN * py + OUT * h


panel = OBJ[PREFIX + 'MainPanel']
near = [panel.matrix_world @ v.co for v in panel.data.vertices]
if sum(abs((p - ORIGIN).dot(OUT)) < 0.0005 and abs(p.x) < 0.981 for p in near) < 60:
    raise SystemExit('主儀表板平面與換算不符')
ed = Editor(panel)
left, drop, found = set(ed.bm.verts), [], 0
while left:
    todo, island = [left.pop()], []
    while todo:
        v = todo.pop()
        island.append(v)
        for e in v.link_edges:
            w = e.other_vert(v)
            if w in left:
                left.discard(w)
                todo.append(w)
    q = [panel.matrix_world @ v.co - ORIGIN for v in island]
    if all(0.04 < d.x < 1.92 and 0.40 < d.dot(DOWN) < 0.51 and -0.001 < d.dot(OUT) < 0.02 for d in q):
        drop += island
        found += 1
print(f'[v44] 刪除舊標字框 {found} 個區塊、{len({f for v in drop for f in v.link_faces})} 面')
if not drop:
    raise SystemExit('找不到舊標字框')
bmesh.ops.delete(ed.bm, geom=drop, context='VERTS')
ed.bm.faces.ensure_lookup_table()
panel_first = len(ed.bm.faces)

# ---------------------------------------------------------------------------
# 2. 主儀表板上的立體零件（座艙圖集色塊）
# ---------------------------------------------------------------------------


def block(o, sec0, h, swatch, bevel=0.0008, base=0.0, smooth=False):
    """由面板往外的柱體，頂緣倒角。"""
    x0 = max(abs(x) for x, _ in sec0)
    y0 = max(abs(y) for _, y in sec0)
    top = [(x * (1 - bevel / x0), y * (1 - bevel / y0)) for x, y in sec0]
    ed.loft(stack(o, X, DOWN, OUT, [(base, sec0), (h - bevel, sec0), (h, top)]), swatch, smooth=smooth, caps=(False, True))


def spot(name, x, y, h=0.0):
    px, py = LP.PLATES[name][:2]
    return at(px + x, py + y, h)


def frame_ring(o, hx, hy, w, h, swatch, r=0.003):
    """矩形外框（中空）：外側、頂面、內側。"""
    out, inn = rrect(hx + w, hy + w, r + w, 3), rrect(hx, hy, r, 3)
    ed.loft(stack(o, X, DOWN, OUT, [(0.0, out), (h - 0.0008, out), (h, [(x * (1 - 0.0008 / (hx + w)), y * (1 - 0.0008 / (hy + w))) for x, y in out]), (h, inn), (0.0002, inn)]),
            swatch, smooth=False, caps=(False, False))


for key_, (plate, x, y, sw, sh, _) in LP.SCREENS.items():
    frame_ring(spot(plate, x, y, PLATE_T), sw / 2 + 0.0005, sh / 2 + 0.0005, 0.0050 if key_ == 'stby' else 0.0032, 0.0060 if key_ == 'stby' else 0.0036, 'bezel')
# 備用儀表下緣的氣壓設定旋鈕
o = spot('stby', 0.128, 0.128, PLATE_T)
ed.loft(stack(o, X, DOWN, OUT, [(0.0, circle(0.0056, 16)), (0.0090, circle(0.0050, 16)), (0.0100, circle(0.0040, 16))]), 'knob', caps=(False, True))
for plate, cap, x, y, hi, lo, pos in LP.TOGGLES:
    a = math.radians(24 if pos else -24)
    o = spot(plate, x, y, PLATE_T)
    axis = (OUT * math.cos(a) - DOWN * math.sin(a)).normalized()
    v = axis.cross(X)
    ed.loft(stack(o, X, DOWN, OUT, [(0.0, circle(0.0066, 6)), (0.0022, circle(0.0066, 6)), (0.0026, circle(0.0060, 6))]), 'metal', smooth=False, caps=(False, True))
    ed.loft(stack(o, X, DOWN, OUT, [(0.0024, circle(0.0046, 16)), (0.0052, circle(0.0044, 16)), (0.0060, circle(0.0036, 16))]), 'metal', caps=(False, True))
    ed.loft(stack(o + OUT * 0.0030, X, v, axis, [(0.0010, circle(0.0019, 12)), (0.0110, circle(0.0027, 12)), (0.0140, circle(0.0029, 12)), (0.0154, circle(0.0023, 12)), (0.0160, circle(0.0010, 12))]),
            'metal', caps=(False, True))
# 起落架手柄滑槽兩側護板：側面輪廓為圓弧
sx, sy, sw, sh = LP.SLOT
for s in (-1, 1):
    c0 = spot('gear', sx + s * (sw / 2 + 0.0022), sy, PLATE_T)
    prof = [(-sh / 2, 0.0), (-sh / 2, 0.004)] + [(-(sh / 2 - 0.006) * math.cos(math.pi * k / 10), 0.004 + 0.020 * math.sin(math.pi * k / 10)) for k in range(11)] + [(sh / 2, 0.004), (sh / 2, 0.0)]
    ed.loft([[c0 + X * d + DOWN * a + OUT * b for a, b in prof] for d in (-0.0022, 0.0022)], 'trim_dark', smooth=False)
# 出風口：外框、可動葉片、撥鈕；收納桌板：圓角板、接縫與拉把
for s in (-1, 1):
    vc = LP.CX + s * 0.745
    o = at(vc, 0.430)
    ed.loft(stack(o, X, DOWN, OUT, [(0.0003, rrect(0.098, 0.036, 0.004, 3))] * 1 + [(0.0006, rrect(0.098, 0.036, 0.004, 3))]), 'black', smooth=False, caps=(False, True))
    frame_ring(o, 0.098, 0.036, 0.0070, 0.0065, 'panel', r=0.004)
    tilt = math.radians(28)
    for k in range(6):
        c0 = at(vc, 0.430 + 0.012 * (k - 2.5), 0.0036)
        u = (DOWN * math.cos(tilt) - OUT * math.sin(tilt)).normalized()
        ed.loft(stack(c0 - X * 0.0975, u, u.cross(X), X, [(0.0, rrect(0.0052, 0.0008, 0.0007, 2)), (0.195, rrect(0.0052, 0.0008, 0.0007, 2))]), 'trim_dark', smooth=False)
    block(at(vc, 0.430, 0.0040), rrect(0.0040, 0.0080, 0.0015, 2), 0.0050, 'knob')
    tc = LP.CX + s * 0.648
    ty, thx, thy = 0.592, 0.280, 0.062
    ed.loft(stack(at(tc, ty), X, DOWN, OUT, [(0.0002, rrect(thx + 0.004, thy + 0.004, 0.012, 5)), (0.0006, rrect(thx + 0.004, thy + 0.004, 0.012, 5))]), 'black', smooth=False, caps=(False, True))
    block(at(tc, ty), rrect(thx, thy, 0.010, 5), 0.0070, 'panel', bevel=0.0018)
    ed.loft(stack(at(tc, ty + 0.036, 0.0070), X, DOWN, OUT, [(0.0001, rrect(0.050, 0.0110, 0.005, 4)), (0.0003, rrect(0.050, 0.0110, 0.005, 4))]), 'black', smooth=False, caps=(False, True))
    block(at(tc, ty + 0.030, 0.0070), rrect(0.046, 0.0040, 0.0025, 3), 0.0075, 'metal')
    for e in (-1, 1):
        block(at(tc + e * (thx - 0.030), ty - thy + 0.014, 0.0070), rrect(0.012, 0.0045, 0.002, 3), 0.0025, 'metal')
print(f'[v44] 主儀表板新增 {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 3. 面板與按鍵（頂板貼圖）、即時畫面
# ---------------------------------------------------------------------------


def new_node(name, material):
    ref = OBJ[PREFIX + 'FCU_Display']
    ob = bpy.data.objects.new(PREFIX + name, bpy.data.meshes.new(PREFIX + name))
    for c in ref.users_collection:
        c.objects.link(ob)
    ob.parent = ref.parent
    bpy.context.view_layer.update()
    ob.data.materials.append(MAT[material])
    bm = bmesh.new()
    return ob, ob.matrix_world.inverted(), bm, bm.loops.layers.uv.new('UVMap')


low, inv, bm, uvl = new_node('LowerPanel', 'M_SLX_Cockpit_Ovhd_v08')


def face(pts, uvs, want):
    f = bm.faces.new([bm.verts.new(inv @ p) for p in pts])
    for lp, q in zip(f.loops, uvs):
        lp[uvl].uv = q
    f.normal_update()
    if f.normal.dot(want) < 0:
        f.normal_flip()


def slab(name, cx, cy, hx, hy, h0, h1, cut, bevel, body):
    """截角矩形薄板；頂面 UV 對回面板貼圖，側面取 body 處的底色。"""
    def outline(d):
        a, b = hx - d, hy - d
        return [(-a + cut, -b), (a - cut, -b), (a, -b + cut), (a, b - cut), (a - cut, b), (-a + cut, b), (-a, b - cut), (-a, -b + cut)]
    lo, hi = outline(0.0), outline(bevel)
    face([spot(name, cx + x, cy + y, h1) for x, y in hi], [LP.uv(name, cx + x, cy + y) for x, y in hi], OUT)
    for k in range(8):
        j = (k + 1) % 8
        face([spot(name, cx + lo[k][0], cy + lo[k][1], h0), spot(name, cx + lo[j][0], cy + lo[j][1], h0), spot(name, cx + hi[j][0], cy + hi[j][1], h1), spot(name, cx + hi[k][0], cy + hi[k][1], h1)],
             [LP.uv(name, *body)] * 4, X * (lo[k][0] + lo[j][0]) + DOWN * (lo[k][1] + lo[j][1]))


for name in LP.PLATES:
    w, h = LP.size(name)
    slab(name, w / 2, h / 2, w / 2, h / 2, 0.0, PLATE_T, 0.0025, 0.0006, (0.014, 0.004))
for name, cap, x, y in LP.BUTTONS:
    bw, bh = LP.CLOCK_PB if name == 'clock' else (LP.PB_W, LP.PB_H)
    slab(name, x, y, bw / 2, bh / 2, PLATE_T, PLATE_T + KEY_H, 0.0018, 0.0008, (x - bw / 2 + 0.0022, y - bh / 2 + 0.0026))
bm.to_mesh(low.data)
bm.free()
print(f'[v44] LowerPanel {sum(len(p.vertices) - 2 for p in low.data.polygons)} 三角面')

aux, inv, bm, uvl = new_node('AuxDisplays', 'M_SLX_Cockpit_Screen')
lights = [(f'{k}', p, x, y, w, h, 0.0006, box) for k, (p, x, y, w, h, box) in LP.SCREENS.items()]
lights += [(f'自動煞車燈 {i + 1}', 'abrk', x, y, w, h, KEY_H + 0.0003, box) for i, x, y, w, h, box in LP.ABRK_LIGHTS]
for _, plate, x, y, w, h, up, (u0, v0, u1, v1) in lights:
    a, b, c, d = (u0 + 2) / 512, 1 - (v0 + 2) / 256, (u1 - 2) / 512, 1 - (v1 - 2) / 256      # 內縮 2 像素避免取樣到鄰格
    face([spot(plate, x + sx_ * w / 2, y + sy_ * h / 2, PLATE_T + up) for sx_, sy_ in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [(a, b), (c, b), (c, d), (a, d)], OUT)
bm.to_mesh(aux.data)
bm.free()

# ---------------------------------------------------------------------------
# 4. 起落架手柄（鉸鏈不變）
# ---------------------------------------------------------------------------
lever = OBJ[PREFIX + 'GearLever']
H = lever.parent.matrix_world.translation.copy()
ed = Editor(lever, clear=True)
rest = math.radians(20)                                                     # 放下時朝後下 20°，收起時轉到朝後上 40°
D = Vector((0, -math.cos(rest), -math.sin(rest)))
U = X.cross(D).normalized()
gx = spot('gear', sx, sy).x - H.x
if abs(gx) > 0.016:
    raise SystemExit(f'滑槽與鉸鏈相差 {gx * 1000:.0f} mm')
H = H + X * gx
ed.loft(stack(H - X * (sw / 2 - 0.0015), D, U, X, [(0.0, circle(0.0215, 24)), (sw - 0.003, circle(0.0215, 24))]), 'black')
ed.loft(stack(H, X, U, D, [(0.018, rrect(0.0050, 0.0085, 0.002, 3)), (0.075, rrect(0.0042, 0.0062, 0.002, 3)), (0.092, rrect(0.0036, 0.0055, 0.002, 3))]), 'metal', smooth=False)
W = H + D * 0.104                                                          # 輪形手柄：胎、輪轂、軸
tyre = [(0.0165, -0.0085), (0.0195, -0.0080), (0.0215, -0.0050), (0.0220, 0.0), (0.0215, 0.0050), (0.0195, 0.0080), (0.0165, 0.0085)]
ed.loft([[W + X * h + (D * math.cos(q) + U * math.sin(q)) * r for q in (2 * math.pi * k / 28 for k in range(28))] for r, h in tyre], 'knob')
ed.loft([[W + X * h + (D * math.cos(q) + U * math.sin(q)) * r for q in (2 * math.pi * k / 20 for k in range(20))] for r, h in ((0.0060, -0.0098), (0.0150, -0.0072), (0.0150, 0.0072), (0.0060, 0.0098))], 'white')
print(f'[v44] 起落架手柄 {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 5. 檢查：即時畫面從機長眼位可見；新零件不與鄰近零件重疊；手柄全行程不碰面板
# ---------------------------------------------------------------------------
bpy.context.view_layer.update()


def tree_of(names, first=None):
    verts, faces = [], []
    for name in names:
        o = OBJ[PREFIX + name]
        off = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        faces += [[off + i for i in p.vertices] for p in o.data.polygons
                  if first is None or p.index >= first]
    return BVHTree.FromPolygons(verts, faces)


solid = tree_of([o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX) and o.name[len(PREFIX):] not in ('Windshield', 'AuxDisplays')])
for label, plate, x, y, w, h, up, _ in lights:
    ok = 0
    for i in range(9):
        for j in range(5):
            d = spot(plate, x + w * (i - 4) / 9, y + h * (j - 2) / 5, PLATE_T + up) - EYE
            ok += solid.ray_cast(EYE, d.normalized(), d.length - 0.0006)[0] is None
    print(f'[v44] {label} 從機長眼位可見 {ok / 45:.0%}')
    if ok / 45 < VISIBLE_MIN:
        raise SystemExit(f'{label} 被遮住')
new_parts = tree_of(['MainPanel'], panel_first)
for other in ('Bezels', 'RudderPedal_L', 'RudderPedal_R', 'RudderPedals', 'Pedestal', 'Glareshield', 'SideConsoles', 'Seat_L', 'Seat_R'):
    if new_parts.overlap(tree_of([other])) or tree_of(['LowerPanel']).overlap(tree_of([other])):
        raise SystemExit(f'主儀表板下半部與 {other} 重疊')
grip = [lever.matrix_world @ v.co for v in lever.data.vertices if (lever.matrix_world @ v.co - H).length > 0.060]
for deg in range(0, 61, 10):
    a = math.radians(-deg)
    low_d = min((Vector((p.x, H.y + (p.y - H.y) * math.cos(a) - (p.z - H.z) * math.sin(a), H.z + (p.y - H.y) * math.sin(a) + (p.z - H.z) * math.cos(a))) - ORIGIN).dot(OUT) for p in grip)
    if low_d < PLATE_T + 0.004:
        raise SystemExit(f'起落架手柄 {deg}° 離面板只有 {low_d * 1000:.1f} mm')

# ---------------------------------------------------------------------------
# 6. 環境遮蔽頂點色（算法與 v25 相同）與貼圖
# ---------------------------------------------------------------------------
NEAR, RAYS = 0.60, 96
SKIP = {'Annunciators', 'AuxDisplays', 'Windshield', 'FlapLever', 'GearLever', 'SpeedbrakeLever', 'ThrustLever_L', 'ThrustLever_R', 'Sidestick_L',
        'Sidestick_R', 'RudderPedals'}
tree = tree_of([o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX)
                and o.name[len(PREFIX):] not in SKIP])
GOLD = math.pi * (3 - math.sqrt(5))
DIRS = []
for k in range(RAYS):
    r = math.sqrt((k + .5) / RAYS)
    DIRS.append((r * math.cos(k * GOLD), r * math.sin(k * GOLD), math.sqrt(1 - r * r)))


def shade(p, n):
    t = n.cross(X if abs(n.x) < 0.7 else Y).normalized()
    b = n.cross(t)
    occ = sky = 0.0
    for x, y, z in DIRS:
        d = tree.ray_cast(p + n * 0.004, t * x + b * y + n * z)[3]
        if d is None:
            sky += 1
        elif d < NEAR:
            occ += 1 - d / NEAR
    q = min(1.0, sky / RAYS / 0.22)
    q = q * q * (3 - 2 * q)
    return max(0.34, min(1.0, (0.30 + 0.70 * (1 - occ / RAYS)) * (0.70 + 0.30 * q) * 1.06))


for name, start in (('LowerPanel', 0), ('MainPanel', panel_first)):
    ob = OBJ[PREFIX + name]
    me, rot = ob.data, ob.matrix_world.to_3x3()
    ca = me.color_attributes.get('AO') or me.color_attributes.new('AO', 'BYTE_COLOR', 'CORNER')
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = list(me.color_attributes).index(ca)
    normals, cache = me.corner_normals, {}
    for li in (i for poly in me.polygons if poly.index >= start for i in poly.loop_indices):
        lp = me.loops[li]
        p = ob.matrix_world @ me.vertices[lp.vertex_index].co
        nn = (rot @ normals[li].vector).normalized()
        k = tuple(round(c, 3) for c in (*p, *nn))
        if k not in cache:
            cache[k] = shade(p, nn)
        ca.data[li].color = (cache[k],) * 3 + (1.0,)
    q = sorted(cache.values())
    print(f'[v44] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')


def swap_images(mat_name, swap):
    done = set()
    for node in MAT[mat_name].node_tree.nodes:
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
    if set(swap) - done:
        raise SystemExit(f'{mat_name} 缺少貼圖節點：{sorted(set(swap) - done)}')


CT.DRAW['PANEL'] = (LP.draw_blank_panel, CT.PANEL_BG)
base, orm, emis = LP.TX.cockpit(FONT_DIR, TEX_DIR, 'v44')
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v34_BaseColor': (base, False), 'T_SLX_Cockpit_v34_ORM': (orm, True), 'T_SLX_Cockpit_v34_Emissive': (emis, False)})
old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_Ovhd_v43_{k}.png') for k in ('BaseColor', 'Emissive')]
base, emis = LP.build(FONT_DIR, TEX_DIR, *old)
swap_images('M_SLX_Cockpit_Ovhd_v08', {'T_SLX_Cockpit_Ovhd_v43_BaseColor': (base, False), 'T_SLX_Cockpit_Ovhd_v43_Emissive': (emis, False)})

# ── 7. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v44] 完成', DST_BLEND, DST_GLB)
