# A350-1000 v42（精細化 F48）：遮光罩主警示燈、主警戒燈與自動駕駛按鍵指示燈。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v42.py -- <參數>）：
#   python -I build_a350_v42.py <v41 .blend> <輸出 v42 .blend> <貼圖資料夾> <輸出 .glb>
#
# 以 v41 為底，只加座艙幾何、不加貼圖，外觀不動：
#   1. 遮光罩左右外側（EFIS 面板外面的空白處）各加一塊燈座：面板、兩個燈框與四角螺絲。
#   2. 新節點 SLX_A350_Cockpit_Annunciators：左右各 2 片燈面＋4 顆 FCU 按鍵的指示條，共 8 片。
#      由遊戲以畫布即時繪製（cockpitDisplays.ts 的 'annunciator'），U 向右、V 向上，橫向分格：
#      主警示 0～1/4、主警戒 1/4～1/2、AP1、AP2、A/THR、APPR 各 1/8。
# 尺寸與位置為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

import bpy
import bmesh  # noqa: E402（bpy 模組形式須先載入 bpy）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
FACE_Y = 32.910                             # 遮光罩正面（v19 起）
FCU_LEFT, FCU_TOP = -0.56, 5.367            # FCU 面板左上角（v19 起）
FCU_BTN_Y, FCU_BTN_H = 0.043, 0.003         # v25 按鍵上緣與凸出
PLATE = (1.120, 5.320, 0.046, 0.036)        # 燈座中心 |x|、z、半寬、半高
LAMP = (0.030, 0.0125)                      # 燈面半寬、半高
UV_INSET = 4 / 512                          # 畫布寬 512 像素
LAMP_Z = (0.0158, -0.0158)                  # 主警示在上、主警戒在下
EYE = Vector((-0.52, 31.95, 5.71))          # 遊戲機長眼位（F45 起）

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
OUT = -Y                                    # 遮光罩正面朝駕駛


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


# ---------------------------------------------------------------------------
# 1. 燈座
# ---------------------------------------------------------------------------
gl = OBJ[PREFIX + 'Glareshield']
ed = Editor(gl)
for s in (-1, 1):
    o = Vector((s * PLATE[0], FACE_Y, PLATE[1]))
    hw, hh = PLATE[2:]
    ed.loft(stack(o, X, Z, OUT, [(0.0, rrect(hw, hh, 0.004)), (0.0016, rrect(hw, hh, 0.004)),
                                 (0.0022, rrect(hw - 0.0006, hh - 0.0006, 0.0034))]), 'panel', smooth=False, caps=(False, True))
    for z in LAMP_Z:
        c, (lw, lh) = o + Z * z, LAMP
        ed.loft(stack(c, X, Z, OUT, [(0.0022, rrect(lw + 0.0030, lh + 0.0026, 0.0026)), (0.0056, rrect(lw + 0.0028, lh + 0.0024, 0.0026)),
                                     (0.0062, rrect(lw + 0.0020, lh + 0.0018, 0.0022)), (0.0062, rrect(lw + 0.0004, lh + 0.0004, 0.0010)),
                                     (0.0040, rrect(lw, lh, 0.0008))]), 'bezel', smooth=False, caps=(False, True))
    for a in (-1, 1):
        for b in (-1, 1):
            q = o + X * (a * (hw - 0.0062)) + Z * (b * (hh - 0.0040))
            ed.loft(stack(q, X, Z, OUT, [(0.0022, circle(0.0026, 10)), (0.0028, circle(0.0026, 10)), (0.0030, circle(0.0021, 10))]),
                    'metal', smooth=False, caps=(False, True))
first = ed.old_faces
print(f'[v42] 燈座 {ed.finish()} 三角面')

# ---------------------------------------------------------------------------
# 2. 燈面與指示條（即時繪製）
# ---------------------------------------------------------------------------
ref = OBJ[PREFIX + 'FCU_Display']
me = bpy.data.meshes.new(PREFIX + 'Annunciators')
an = bpy.data.objects.new(PREFIX + 'Annunciators', me)
for c in ref.users_collection:
    c.objects.link(an)
an.parent = ref.parent
bpy.context.view_layer.update()
inv = an.matrix_world.inverted()
bm = bmesh.new()
uvl = bm.loops.layers.uv.new('UVMap')
lamps = []


def lamp(name, c, hw, hh, u0, u1):
    u0, u1 = u0 + UV_INSET, u1 - UV_INSET    # 避免取樣到相鄰分格的顏色
    f = bm.faces.new([bm.verts.new(inv @ (c + X * x + Z * z)) for x, z in ((-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh))])
    for lp, uv in zip(f.loops, ((u0, 0), (u1, 0), (u1, 1), (u0, 1))):
        lp[uvl].uv = uv
    lamps.append((name, c, hw, hh))


for s, side in ((-1, '左'), (1, '右')):
    for k, (z, lab) in enumerate(zip(LAMP_Z, ('主警示', '主警戒'))):
        lamp(side + lab, Vector((s * PLATE[0], FACE_Y - 0.0046, PLATE[1] + z)), *LAMP, k / 4, (k + 1) / 4)
# 指示條蓋住按鍵上原本畫的三段暗色短條
for k, (lab, x) in enumerate((('AP1', -0.31), ('AP2', -0.25), ('A/THR', -0.03), ('APPR', 0.25))):
    lamp(lab, Vector((x, FACE_Y - FCU_BTN_H - 0.0006, FCU_TOP - FCU_BTN_Y - 0.0186)), 0.0150, 0.0020, 0.5 + k / 8, 0.5 + (k + 1) / 8)
bm.normal_update()
if any((an.matrix_world.to_3x3() @ f.normal).y > -0.9 for f in bm.faces):
    raise SystemExit('燈面沒有朝向駕駛')
bm.to_mesh(me)
bm.free()
me.materials.append(ref.material_slots[0].material)

# ---------------------------------------------------------------------------
# 3. 檢查：機長眼位看得到左側的燈與 FCU 指示條；燈座不與鄰近零件重疊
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


everything = tree_of([o.name[len(PREFIX):] for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX)
                      and o.name[len(PREFIX):] not in ('Annunciators', 'Windshield')])
for name, c, hw, hh in lamps:
    n = ok = 0
    for i in range(9):
        for j in range(5):
            p = c + X * (hw * (i - 4) / 4.5) + Z * (hh * (j - 2) / 2.5)
            d = p - EYE
            n += 1
            ok += everything.ray_cast(EYE, d.normalized(), d.length - 0.0005)[0] is None
    print(f'[v42] {name} 從機長眼位可見 {ok / n:.0%}')
    if ok / n < 0.9:
        raise SystemExit(f'{name} 被遮住')
hit = tree_of(['Glareshield'], first)
for other in ('MainPanel', 'Bezels', 'OIS_L', 'OIS_R', 'FCU_Knobs', 'Shell'):
    if hit.overlap(tree_of([other])):
        raise SystemExit(f'燈座與 {other} 重疊')

# ---------------------------------------------------------------------------
# 4. 新增面的環境遮蔽頂點色（算法與 v25、v40 相同）
# ---------------------------------------------------------------------------
NEAR, RAYS = 0.60, 96
SKIP = {'Annunciators', 'Windshield', 'FlapLever', 'GearLever', 'SpeedbrakeLever', 'ThrustLever_L', 'ThrustLever_R', 'Sidestick_L',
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


gm, rot = gl.data, gl.matrix_world.to_3x3()
ca, normals, cache = gm.color_attributes['AO'], gm.corner_normals, {}
for poly in gm.polygons:
    if poly.index < first:
        continue
    for li in poly.loop_indices:
        p = gl.matrix_world @ gm.vertices[gm.loops[li].vertex_index].co
        n = (rot @ normals[li].vector).normalized()
        k = tuple(round(c, 3) for c in (*p, *n))
        if k not in cache:
            cache[k] = shade(p, n)
        ca.data[li].color = (cache[k],) * 3 + (1.0,)
q = sorted(cache.values())
print(f'[v42] 遮蔽 {len(q)} 點，中位 {q[len(q) // 2]:.2f}，範圍 {q[0]:.2f}～{q[-1]:.2f}')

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
print('[v42] 完成', DST_BLEND, DST_GLB)
