# A350-1000 v47（精細化 F53）：中央台無線電管理面板與引擎主開關面板重建。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v47.py -- <參數>）：
#   python -I build_a350_v47.py <v46 .blend> <輸出 v47 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#   貼圖資料夾要有 v46 的 T_SLX_Cockpit_v46_*；字型資料夾要有 Inter-SemiBold.otf（SIL OFL 1.1，只烘進貼圖）
#
# 以 v46 為底，只動中央台上表面的兩塊 RMP（y 32.27～32.53）與引擎主開關（y 31.786～31.886），外觀不動：
#   1. RMP 改為三列頻率顯示、選擇鍵、頁面鍵、數字鍵盤與六顆音量旋鈕。
#   2. 引擎主開關改為滑槽內的撥桿與護欄，加 ENG START 選擇旋鈕與 FAULT／FIRE 燈（未亮）。
#   3. 標字畫在座艙圖集空出的區塊（pedestal_panels_v47.py），貼圖張數與尺寸不變。
# 按鍵種類、排列與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR = sys.argv[-5:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import pedestal_panels_v47 as PP  # noqa: E402
CT = PP.CT

PREFIX = 'SLX_A350_Cockpit_'
PED_Z = 4.98                                # 中央台上表面
PLATE_T = 0.0020                            # 面板厚
CAP_H = 0.0030                              # 鍵帽高出面板
FRAME_H = 0.0020                            # 螢幕框高出面板

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
OUT = Z                                     # 面板朝上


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
    """面板座標（左上原點，y 向機尾）→ 世界座標；h 為離中央台表面的高度。"""
    left, front = PP.PANELS[panel][:2]
    return Vector((left + x, front - y, PED_Z + h))


# ---------------------------------------------------------------------------
# 1. 刪除舊面板、按鍵、旋鈕與引擎主開關
# ---------------------------------------------------------------------------
gl = OBJ[PREFIX + 'Pedestal']
ed = Editor(gl)
bm, uvl = ed.bm, ed.uv
left, drop = set(bm.verts), []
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
    q = [gl.matrix_world @ v.co for v in island]
    if all(p.z > PED_Z - 0.0015 for p in q) and any(abs(p.z - PED_Z) > 0.0002 for p in q) and any(
            all(px - 0.001 < p.x < px + w + 0.001 and py - d - 0.001 < p.y < py + 0.001 for p in q) for px, py, w, d, _ in PP.PANELS.values()):
        drop += island
n_drop = len({f for v in drop for f in v.link_faces})
print(f'[v47] 刪除舊零件 {n_drop} 面')
if n_drop != 2292:
    raise SystemExit('舊零件面數與 v46 不符')
bmesh.ops.delete(bm, geom=drop, context='VERTS')
ed.finish()                                                                 # 先寫回再重讀：否則新面會佔用刪除後的空位，索引不連續
ed = Editor(gl)
bm, uvl, first = ed.bm, ed.uv, ed.old_faces

# ---------------------------------------------------------------------------
# 2. 新面板
# ---------------------------------------------------------------------------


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


def slab(panel, x0, x1, y0, y1, h0, h1, cut, bevel, body):
    """截角薄板：頂面 UV 對回面板貼圖，側面取 body 處的底色。"""
    def outline(d):
        a0, a1, b0, b1 = x0 + d, x1 - d, y0 + d, y1 - d
        return [(a0, b0 + cut), (a0 + cut, b0), (a1 - cut, b0), (a1, b0 + cut), (a1, b1 - cut), (a1 - cut, b1), (a0 + cut, b1), (a0, b1 - cut)]
    lo, hi = outline(0.0), outline(bevel)
    textured([at(panel, *q, h1) for q in hi], [PP.tile_uv(panel, *q) for q in hi], OUT)
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    for k in range(8):
        j = (k + 1) % 8
        want = X * ((lo[k][0] + lo[j][0]) / 2 - mx) / (x1 - x0) - Y * ((lo[k][1] + lo[j][1]) / 2 - my) / (y1 - y0)
        textured([at(panel, *lo[k], h0), at(panel, *lo[j], h0), at(panel, *hi[j], h1), at(panel, *hi[k], h1)], [PP.tile_uv(panel, *body)] * 4, want)


def frame(panel, x, y, w, h):
    """顯示窗框：四個截面圍成一圈。"""
    o = at(panel, x, y, PLATE_T)
    a, b = w / 2, h / 2
    ed.loft(stack(o, X, Y, OUT, [(0.0, rrect(a + 0.0030, b + 0.0026, 0.0022)), (FRAME_H - 0.0005, rrect(a + 0.0028, b + 0.0024, 0.0022)),
                                 (FRAME_H, rrect(a + 0.0020, b + 0.0018, 0.0016)), (FRAME_H, rrect(a + 0.0003, b + 0.0003, 0.0006)),
                                 (0.0, rrect(a, b, 0.0004))]), 'bezel', smooth=False, caps=(False, False))


def knurl(r, n, depth=0.05):
    return [(r * (1 if i % 2 else 1 - depth) * math.cos(math.pi * i / n), r * (1 if i % 2 else 1 - depth) * math.sin(math.pi * i / n)) for i in range(2 * n)]


def round_knob(o, r, depth, n, ring=None):
    """滾花圓旋鈕；ring＝外圈半徑。"""
    m, h0 = 2 * n, 0.0
    if ring:
        ed.loft(stack(o, X, Y, OUT, [(0.0, circle(ring, m)), (0.0040, circle(ring, m)), (0.0048, circle(ring - 0.0008, m)), (0.0048, circle(r * 0.92, m))]), 'trim_dark', caps=(False, False), smooth=False)
        h0 = 0.0048
    ed.loft(stack(o, X, Y, OUT, [(h0, circle(r * 0.90, m)), (h0 + 0.0022, circle(r * 0.90, m)), (h0 + 0.0026, knurl(r, n)), (depth - 0.0018, knurl(r, n)),
                                 (depth, circle(r * 0.86, m))]), 'knob', smooth=False, caps=(False, False))
    ed.loft(stack(o, X, Y, OUT, [(depth, circle(r * 0.86, m)), (depth - 0.0010, circle(r * 0.74, m))]), 'trim_dark', smooth=False, caps=(False, True))


def pointer_knob(o, r, depth, deg):
    """旋轉開關：圓座加長條把手，白線指向刻度（0°＝正上方，順時針為正）。"""
    a = math.radians(deg)
    fwd = X * math.sin(a) + Y * math.cos(a)
    side = X * math.cos(a) - Y * math.sin(a)
    ed.loft(stack(o, X, Y, OUT, [(0.0, circle(r, 28)), (0.0050, circle(r, 28)), (0.0060, circle(r - 0.0010, 28))]), 'knob', smooth=False, caps=(False, True))
    ed.loft(stack(o, side, fwd, OUT, [(0.0058, rrect(0.0042, r, 0.0020, 3)), (depth - 0.0016, rrect(0.0036, r, 0.0020, 3)), (depth, rrect(0.0024, r - 0.0012, 0.0014, 3))]),
            'knob', smooth=False, caps=(False, True))
    ed.loft(stack(o + fwd * (r * 0.48), side, fwd, OUT, [(depth, rrect(0.0008, r * 0.40, 0.0003, 1)), (depth + 0.0003, rrect(0.0008, r * 0.40, 0.0003, 1))]), 'white', smooth=False, caps=(False, True))


for panel, (_, _, w, d, _) in PP.PANELS.items():
    slab(panel, 0.0, w, 0.0, d, 0.0, PLATE_T, 0.0024, 0.0007, (0.020, 0.0040))
    for x, y in PP.screws(panel):
        o = at(panel, x, y, PLATE_T)
        ed.loft(stack(o, X, Y, OUT, [(0.0, circle(0.0025, 12)), (0.0005, circle(0.0025, 12)), (0.0008, circle(0.0020, 12))]), 'metal', smooth=False, caps=(False, True))
    for x, y, bw, bh in PP.buttons(panel):
        slab(panel, x - bw / 2, x + bw / 2, y - bh / 2, y + bh / 2, PLATE_T, PLATE_T + CAP_H, 0.0012, 0.0006, (x - bw / 2 + 0.0022, y - bh / 2 + 0.0022))
for panel in ('rmp_l', 'rmp_r'):
    frame(panel, *PP.SCREEN_BOX)
    for lab, x, y in PP.VOLUMES:                                             # 音量旋鈕：滾花圓柱，頂面白線指向刻度
        o, a = at(panel, x, y, PLATE_T), math.radians(PP.VOLUME_DEG[lab])
        round_knob(o, 0.0105, 0.0135, 16)
        fwd, side = X * math.sin(a) + Y * math.cos(a), X * math.cos(a) - Y * math.sin(a)
        ed.loft(stack(o + fwd * 0.0045, side, fwd, OUT, [(0.0122, rrect(0.0007, 0.0030, 0.0002, 1)), (0.0129, rrect(0.0007, 0.0030, 0.0002, 1))]), 'white', smooth=False, caps=(False, True))
for x, y, w, h in PP.lamps():
    slab('eng', x - w / 2, x + w / 2, y - h / 2, y + h / 2, PLATE_T, PLATE_T + 0.0024, 0.0010, 0.0005, (x - w / 2 + 0.0020, y - h / 2 + 0.0020))
pointer_knob(at('eng', *PP.START_KNOB, PLATE_T), 0.0112, 0.0160, 0.0)
sw, sa, sb = PP.SLOT
for n, x in PP.LEVERS:
    for s in (-1, 1):                                                        # 滑槽兩側護欄
        o = at('eng', x + s * (sw / 2 + 0.0035), (sa + sb) / 2, PLATE_T)
        hy = (sb - sa) / 2 + 0.002
        ed.loft(stack(o, X, Y, OUT, [(0.0, rrect(0.0014, hy, 0.0012, 3)), (0.0065, rrect(0.0014, hy - 0.0020, 0.0012, 3)), (0.0078, rrect(0.0008, hy - 0.0030, 0.0007, 3))]),
                'trim_dark', smooth=False, caps=(False, True))
    o = at('eng', x, sa + 0.0105, PLATE_T)                                   # 撥桿停在 ON（前方），桿身略向前傾
    up = (OUT + Y * 0.20).normalized()
    fwd = up.cross(X) * -1 if up.cross(X).y < 0 else up.cross(X)
    ed.loft(stack(o, X, fwd, up, [(0.0004, rrect(0.0034, 0.0050, 0.0016, 3)), (0.0190, rrect(0.0028, 0.0042, 0.0014, 3))]), 'metal', smooth=False, caps=(False, False))
    ed.loft(stack(o, X, fwd, up, [(0.0175, rrect(0.0060, 0.0060, 0.0028)), (0.0190, rrect(0.0074, 0.0074, 0.0032)), (0.0290, rrect(0.0080, 0.0078, 0.0034)),
                                  (0.0312, rrect(0.0070, 0.0068, 0.0030))]), 'red', smooth=False, caps=(True, True))
    ed.loft(stack(o, X, fwd, up, [(0.0312, rrect(0.0009, 0.0046, 0.0003, 1)), (0.0315, rrect(0.0009, 0.0046, 0.0003, 1))]), 'white', smooth=False, caps=(False, True))
print(f'[v47] 中央台新增 {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 3. 檢查：不與鄰近零件重疊（含桿件全行程）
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
fresh = tree_of(['Pedestal'], first)
for other in NAMES:
    if other not in ('Pedestal', 'Windshield') and fresh.overlap(tree_of([other])):
        raise SystemExit(f'新面板與 {other} 重疊')
for side in 'LR':                                                            # 推力桿 TOGA～REV
    lever = OBJ[f'{PREFIX}ThrustLever_{side}']
    pivot = lever.parent.matrix_world.translation
    for deg in (-45, -20, 0, 20):
        turn = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(deg), 4, 'X') @ Matrix.Translation(-pivot)
        swept = BVHTree.FromPolygons([turn @ (lever.matrix_world @ v.co) for v in lever.data.vertices], [list(p.vertices) for p in lever.data.polygons])
        if fresh.overlap(swept):
            raise SystemExit(f'推力桿 {side} {deg}° 碰到新面板')
print('[v47] 重疊檢查通過')

# ---------------------------------------------------------------------------
# 4. 環境遮蔽頂點色（算法與 v25 相同）與貼圖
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

for name, start in (('Pedestal', first),):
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
    print(f'[v47] 遮蔽 {name}：{len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')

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

old = [os.path.join(TEX_DIR, f'T_SLX_Cockpit_v46_{k}.png') for k in ('BaseColor', 'ORM', 'Emissive')]
base, orm, emis = PP.build(FONT_DIR, TEX_DIR, *old)
swap_images('M_SLX_Cockpit_v05', {'T_SLX_Cockpit_v46_BaseColor': (base, False), 'T_SLX_Cockpit_v46_ORM': (orm, True), 'T_SLX_Cockpit_v46_Emissive': (emis, False)})

# ── 5. 存檔與匯出 ──────────────────────────────────────────────────────────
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
print('[v47] 完成', DST_BLEND, DST_GLB)
