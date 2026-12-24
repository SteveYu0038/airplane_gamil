# A350-1000 v46（精細化 F52）：遮光罩控制面板重建。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v46.py -- <參數>）：
#   python -I build_a350_v46.py <v45 .blend> <輸出 v46 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#   貼圖資料夾要有 v45 的 T_SLX_Cockpit_v45_*；字型資料夾要有 Inter-SemiBold.otf（SIL OFL 1.1，只烘進貼圖）
#
# 以 v45 為底，只動遮光罩正面（y 32.88～32.91、z 5.277～5.367），外觀不動：
#   1. FCU 與左右 EFIS 改為三塊獨立面板，標字畫在座艙圖集未使用的區塊（glareshield_layout_v46.py）。
#   2. 按鍵改為立體鍵帽、顯示窗加窗框、面板加螺絲；FCU 四個旋鈕、EFIS 氣壓旋鈕與兩個旋轉開關重建。
#   3. FCU_Display 增加左右氣壓顯示窗（畫布第二列）；自動駕駛指示條移到新鍵帽表面。
# 按鍵種類、排列與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）。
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
import glareshield_layout_v46 as GL  # noqa: E402
CT = GL.CT

PREFIX = 'SLX_A350_Cockpit_'
FACE_Y = 32.910                             # 遮光罩正面（v19 起）
TOP_Z = 5.367                               # 面板上緣（v19 起）
LEFT = {'fcu': -0.56, 'efis_l': -1.02, 'efis_r': 0.60}
MARGIN = 0.0015                             # 面板之間的縫
PLATE_T = 0.0020                            # 面板厚
CAP_H = 0.0032                              # 鍵帽高出面板
FRAME_H = 0.0022                            # 窗框高出面板
LIFT = 0.0004                               # 顯示面離面
EYE = Vector((-0.52, 31.95, 5.71))          # 遊戲機長眼位（F45 起）

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
OUT = -Y                                    # 朝駕駛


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


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)

def at(panel, x, y, h=0.0):
    """面板座標（左上原點，y 向下）→ 世界座標；h 為離遮光罩正面的高度。"""
    return Vector((LEFT[panel] + x, FACE_Y - h, TOP_Z - y))


# ---------------------------------------------------------------------------
# 1. 遮光罩：刪除舊按鍵，舊面板面改為面板底色，加上三塊面板
# ---------------------------------------------------------------------------
gl = OBJ[PREFIX + 'Glareshield']
ed = Editor(gl)
bm, uvl = ed.bm, ed.uv


def is_old(f):
    """座艙圖集上半部的 FCU、EFIS 區塊（x 1,024～2,048、y 0～512 像素）。"""
    u = sum(lp[uvl].uv.x for lp in f.loops) / len(f.loops) * CT.SIZE
    v = (1 - sum(lp[uvl].uv.y for lp in f.loops) / len(f.loops)) * CT.SIZE
    return u > 1024 and v < 512


old = {f for f in bm.faces if is_old(f)}
world = {v: gl.matrix_world @ v.co for f in old for v in f.verts}
drop = [f for f in old if min(world[v].y for v in f.verts) < FACE_Y - 0.0005]
n_old = len(old)
for f in old - set(drop):
    if any(abs(world[v].y - FACE_Y) > 1e-4 for v in f.verts):
        raise SystemExit('舊面板面不在遮光罩正面')
    for lp in f.loops:
        lp[uvl].uv = swatch_uv('panel')
bmesh.ops.delete(bm, geom=drop, context='FACES')
print(f'[v46] 舊面板 {n_old} 面，其中按鍵 {len(drop)} 面刪除')
if len(drop) != 80:
    raise SystemExit('舊按鍵面數與 v45 不符')
ed.finish()                                                                 # 先寫回再重讀：否則新面會佔用刪除後的空位，索引不連續
ed = Editor(gl)
bm, uvl, first = ed.bm, ed.uv, ed.old_faces


def textured(pts, uvs, want):
    f = bm.faces.new([bm.verts.new(ed.inv @ p) for p in pts])
    f.material_index = ed.mat
    f.smooth = False
    for lp, q in zip(f.loops, uvs):
        lp[uvl].uv = q
    f.normal_update()
    if (gl.matrix_world.to_3x3() @ f.normal).dot(want) < 0:
        f.normal_flip()
    ed.added += len(pts) - 2


def slab(panel, tile, x0, x1, y0, y1, h0, h1, cut, bevel, body, open_x=None):
    """截角薄板：正面 UV 對回面板貼圖，側面取 body 處的底色。open_x＝不做側面的邊（FCU 兩半相接處）。"""
    def outline(d):
        def x(v, s):
            return v if v == open_x else v + s * d
        a0, a1, b0, b1 = x(x0, 1), x(x1, -1), y0 + d, y1 - d
        q = []
        for (cx, sx), (cy, sy), turn in (((a0, 1), (b0, 1), 0), ((a1, -1), (b0, 1), 1), ((a1, -1), (b1, -1), 0), ((a0, 1), (b1, -1), 1)):
            if cx == open_x:
                q.append((cx, cy))
                q.append((cx, cy))
                continue
            pair = [(cx, cy + sy * cut), (cx + sx * cut, cy)]
            q += pair[::-1] if turn else pair
        return q
    lo, hi = outline(0.0), outline(bevel)
    keep = [k for k in range(8) if hi[k] != hi[k - 1]]
    textured([at(panel, *hi[k], h1) for k in keep], [GL.tile_uv(tile, *hi[k]) for k in keep], OUT)
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    for k in range(8):
        j = (k + 1) % 8
        if hi[k] == hi[j] or (hi[k][0] == open_x and hi[j][0] == open_x):
            continue
        want = X * ((lo[k][0] + lo[j][0]) / 2 - mx) / (x1 - x0) - Z * ((lo[k][1] + lo[j][1]) / 2 - my) / (y1 - y0)
        textured([at(panel, *lo[k], h0), at(panel, *lo[j], h0), at(panel, *hi[j], h1), at(panel, *hi[k], h1)], [GL.tile_uv(tile, *body)] * 4, want)


def frame(panel, x, y, w, h):
    """顯示窗框：四個截面圍成一圈。"""
    o = at(panel, x, y, PLATE_T)
    a, b = w / 2, h / 2
    ed.loft(stack(o, X, Z, OUT, [(0.0, rrect(a + 0.0030, b + 0.0026, 0.0022)), (FRAME_H - 0.0005, rrect(a + 0.0028, b + 0.0024, 0.0022)),
                                 (FRAME_H, rrect(a + 0.0020, b + 0.0018, 0.0016)), (FRAME_H, rrect(a + 0.0003, b + 0.0003, 0.0006)),
                                 (0.0, rrect(a, b, 0.0004))]), 'bezel', smooth=False, caps=(False, False))


for tile, (panel, x0, w, _) in GL.TILES.items():
    whole = GL.width(panel)
    lo, hi = max(x0, MARGIN), min(x0 + w, whole - MARGIN)
    seam = GL.SPLIT if panel == 'fcu' else None
    slab(panel, tile, lo, hi, MARGIN, GL.H - MARGIN, 0.0, PLATE_T, 0.0024, 0.0007, (lo + 0.020 if lo < 0.5 else hi - 0.020, 0.0045), open_x=seam)
for panel in LEFT:
    for x, y, w, h in GL.buttons(panel):
        tile = ('fcu_l' if x < GL.SPLIT else 'fcu_r') if panel == 'fcu' else panel
        slab(panel, tile, x - w / 2, x + w / 2, y - h / 2, y + h / 2, PLATE_T, PLATE_T + CAP_H, 0.0012, 0.0006, (x - w / 2 + 0.0022, y - h / 2 + 0.0022))
    for x, y in GL.screws(panel):
        o = at(panel, x, y, PLATE_T)
        ed.loft(stack(o, X, Z, OUT, [(0.0, circle(0.0025, 12)), (0.0005, circle(0.0025, 12)), (0.0008, circle(0.0020, 12))]), 'metal', smooth=False, caps=(False, True))
WINDOWS = [('fcu', GL.FCU_W / 2 + kx, GL.WIN[2], GL.WIN[0], GL.WIN[1]) for _, _, kx in GL.WINDOWS]
WINDOWS += [(p, GL.flip(p, GL.BARO_WIN[0]), *GL.BARO_WIN[1:]) for p in ('efis_l', 'efis_r')]
for win in WINDOWS:
    frame(*win)
print(f'[v46] 遮光罩新增 {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 2. 旋鈕
# ---------------------------------------------------------------------------
knobs = OBJ[PREFIX + 'FCU_Knobs']
ed = Editor(knobs, clear=True)


def knurl(r, n, depth=0.05):
    return [(r * (1 if i % 2 else 1 - depth) * math.cos(math.pi * i / n), r * (1 if i % 2 else 1 - depth) * math.sin(math.pi * i / n)) for i in range(2 * n)]


def round_knob(o, r, depth, n, ring=None):
    """滾花圓旋鈕；ring＝外圈半徑（高度旋鈕的 100／1000 選擇環、氣壓單位環）。"""
    m, h0 = 2 * n, 0.0
    if ring:
        ed.loft(stack(o, X, Z, OUT, [(0.0, circle(ring, m)), (0.0040, circle(ring, m)), (0.0048, circle(ring - 0.0008, m)), (0.0048, circle(r * 0.92, m))]), 'trim_dark', caps=(False, False), smooth=False)
        h0 = 0.0048
    ed.loft(stack(o, X, Z, OUT, [(h0, circle(r * 0.90, m)), (h0 + 0.0022, circle(r * 0.90, m)), (h0 + 0.0026, knurl(r, n)), (depth - 0.0018, knurl(r, n)),
                                 (depth, circle(r * 0.86, m))]), 'knob', smooth=False, caps=(False, False))
    ed.loft(stack(o, X, Z, OUT, [(depth, circle(r * 0.86, m)), (depth - 0.0010, circle(r * 0.74, m))]), 'trim_dark', smooth=False, caps=(False, True))


def pointer_knob(o, r, depth, deg):
    """旋轉開關：圓座加長條把手，白線指向刻度（0°＝正上方，順時針為正）。"""
    a = math.radians(deg)
    fwd = X * math.sin(a) + Z * math.cos(a)
    side = X * math.cos(a) - Z * math.sin(a)
    ed.loft(stack(o, X, Z, OUT, [(0.0, circle(r, 28)), (0.0050, circle(r, 28)), (0.0060, circle(r - 0.0010, 28))]), 'knob', smooth=False, caps=(False, True))
    ed.loft(stack(o, side, fwd, OUT, [(0.0058, rrect(0.0042, r, 0.0020, 3)), (depth - 0.0016, rrect(0.0036, r, 0.0020, 3)), (depth, rrect(0.0024, r - 0.0012, 0.0014, 3))]),
            'knob', smooth=False, caps=(False, True))
    ed.loft(stack(o + fwd * (r * 0.48), side, fwd, OUT, [(depth, rrect(0.0008, r * 0.40, 0.0003, 1)), (depth + 0.0003, rrect(0.0008, r * 0.40, 0.0003, 1))]), 'white', smooth=False, caps=(False, True))


for main, _, kx in GL.WINDOWS:
    round_knob(at('fcu', GL.FCU_W / 2 + kx, GL.KNOB_Y, PLATE_T), GL.KNOB_R if main != 'ALT' else 0.0140, 0.0240, 24, ring=GL.KNOB_R + 0.0010 if main == 'ALT' else None)
for panel in ('efis_l', 'efis_r'):
    bx, by = GL.BARO_KNOB
    round_knob(at(panel, GL.flip(panel, bx), by, PLATE_T), 0.0100, 0.0180, 20, ring=0.0130)
    for x, _, deg in GL.ROTARIES.values():
        pointer_knob(at(panel, GL.flip(panel, x), GL.ROTARY_Y, PLATE_T), 0.0108, 0.0150, deg)
alt = at('fcu', GL.FCU_W / 2 + 0.14, GL.KNOB_Y, PLATE_T)                      # 選擇環指向 100
ed.loft(stack(alt - X * (GL.KNOB_R - 0.0018), X, Z, OUT, [(0.0046, rrect(0.0018, 0.0007, 0.0002, 1)), (0.0051, rrect(0.0018, 0.0007, 0.0002, 1))]), 'white', smooth=False, caps=(False, True))
print(f'[v46] 旋鈕 {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 3. 顯示窗與指示條（即時繪製）
# ---------------------------------------------------------------------------
disp = OBJ[PREFIX + 'FCU_Display']
inv = disp.matrix_world.inverted()
bm = bmesh.new()
uvl = bm.loops.layers.uv.new('UVMap')
for k, (panel, x, y, w, h) in enumerate(WINDOWS):
    a, b = w / 2 - 0.0004, h / 2 - 0.0004
    # 畫布上半列＝FCU 四窗，下半列第一格＝氣壓（左右共用，窗較窄只取中間一段）
    col, v1 = (k / 4, 1.0) if k < 4 else (0.0, 0.5)
    u0, u1 = (col, col + 0.25) if k < 4 else (0.125 - 0.075, 0.125 + 0.075)
    pts = [(x - a, y + b), (x + a, y + b), (x + a, y - b), (x - a, y - b)]
    f = bm.faces.new([bm.verts.new(inv @ at(panel, *p, PLATE_T + LIFT)) for p in pts])
    for lp, q in zip(f.loops, ((u0, v1 - 0.5), (u1, v1 - 0.5), (u1, v1), (u0, v1))):
        lp[uvl].uv = q
bm.normal_update()
if any((disp.matrix_world.to_3x3() @ f.normal).y > -0.9 for f in bm.faces):
    raise SystemExit('顯示窗沒有朝向駕駛')
mats = list(disp.data.materials)
bm.to_mesh(disp.data)
bm.free()
if list(disp.data.materials) != mats:
    raise SystemExit('顯示窗材質遺失')

ann = OBJ[PREFIX + 'Annunciators']
inv, moved = ann.matrix_world.inverted(), 0
for v in ann.data.vertices:
    p = ann.matrix_world @ v.co
    if abs(p.x) < 0.56:
        z = TOP_Z - GL.FCU_BTN[2] - GL.BAR_DY + (0.0020 if p.z > 5.3050 else -0.0020)
        v.co = inv @ Vector((p.x, FACE_Y - PLATE_T - CAP_H - LIFT, z))
        moved += 1
if moved != 16:
    raise SystemExit(f'指示條頂點 {moved} 個，應為 16')
ann.data.update()

# ---------------------------------------------------------------------------
# 4. 檢查：不與鄰近零件重疊；機長眼位看得到顯示窗與機長側按鍵
# ---------------------------------------------------------------------------
bpy.context.view_layer.update()


def tree_of(names, start=None):
    verts, faces = [], []
    for name in names:
        o = OBJ[PREFIX + name]
        off = len(verts)
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        faces += [[off + i for i in p.vertices] for p in o.data.polygons if start is None or p.index >= start]
    return BVHTree.FromPolygons(verts, faces)


NAMES = [o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX)]
plates = tree_of(['Glareshield'], first)
for other in NAMES:
    if other in ('Glareshield', 'FCU_Knobs', 'FCU_Display', 'Annunciators', 'Windshield'):
        continue
    for label, t in (('面板', plates), ('旋鈕', tree_of(['FCU_Knobs']))):
        if t.overlap(tree_of([other])):
            raise SystemExit(f'{label}與 {other} 重疊')
solid = tree_of([n for n in NAMES if n not in ('FCU_Display', 'Annunciators', 'Windshield')])


def visible(panel, x, y, w, h, top):
    ok = 0
    for i in range(9):
        for j in range(5):
            p = at(panel, x + w * (i - 4) / 9, y + h * (j - 2) / 6, top)
            d = p - EYE
            ok += solid.ray_cast(EYE, d.normalized(), d.length - 0.0003)[0] is None
    return ok / 45


for win in WINDOWS[:5]:
    q = visible(*win, PLATE_T + LIFT)
    print(f'[v46] 顯示窗 {win[0]} x {win[1]:.3f} 可見 {q:.0%}')
    if q < 0.75:
        raise SystemExit('顯示窗被遮住')
low = min(visible(p, x, y, w, h, PLATE_T + CAP_H + 0.0002) for p in ('fcu', 'efis_l') for x, y, w, h in GL.buttons(p))
print(f'[v46] 按鍵最低可見比例 {low:.0%}')

# ---------------------------------------------------------------------------
# 5. 環境遮蔽頂點色（算法與 v25 相同）與貼圖
# ---------------------------------------------------------------------------
NEAR, RAYS = 0.60, 96
SKIP = {'Annunciators', 'FCU_Display', 'AuxDisplays', 'Windshield', 'FlapLever', 'GearLever', 'SpeedbrakeLever', 'ThrustLever_L', 'ThrustLever_R', 'Sidestick_L',
        'Sidestick_R', 'RudderPedals', 'ParkBrake'}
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

for name, start in (('FCU_Knobs', 0), ('Glareshield', None), ('Pedestal', None), ('MainPanel', None)):
    ob = OBJ[PREFIX + name]
    me, rot = ob.data, ob.matrix_world.to_3x3()
    ca = me.color_attributes.get('AO') or me.color_attributes.new('AO', 'BYTE_COLOR', 'CORNER')
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = list(me.color_attributes).index(ca)
    normals, cache = me.corner_normals, {}
    if start is None:                                                        # 全白＝還沒算過；含 v44、v45 因面索引不連續而漏算的面
        todo = [poly for poly in me.polygons if min(ca.data[i].color[0] for i in poly.loop_indices) > 0.999]
    else:
        todo = [poly for poly in me.polygons if poly.index >= start]
    for li in (i for poly in todo for i in poly.loop_indices):
        lp = me.loops[li]
        p = ob.matrix_world @ me.vertices[lp.vertex_index].co
        nn = (rot @ normals[li].vector).normalized()
        k = tuple(round(c, 3) for c in (*p, *nn))
        if k not in cache:
            cache[k] = shade(p, nn)
        ca.data[li].color = (cache[k],) * 3 + (1.0,)
    q = sorted(cache.values())
    print(f'[v46] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')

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

old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v45_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = GL.build(FONT_DIR, TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v45_BaseColor': (base, False), 'T_SLX_Cockpit_v45_ORM': (orm, True), 'T_SLX_Cockpit_v45_Emissive': (emis, False)})

# ── 6. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v46] 完成', DST_BLEND, DST_GLB)
