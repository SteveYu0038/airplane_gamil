# A350-1000 v25（精細化 F28）：座艙環境遮蔽、EFIS／FCU 標字與按鍵重排。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v25.py -- <參數>）：
#   python -I build_a350_v25.py <v24 .blend> <輸出 v25 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾>
#
# 以 v24 為底：
#   1. 座艙各面原本只有單色底色，牆角、椅下、遮光罩下方和受光面一樣亮，後隔艙壁甚至比靠窗的側壁亮。
#      v25 在頂點色存兩種資料的乘積：0.6 m 內的近距離遮蔽，與經由風擋看得到天空的比例（離窗越遠越暗）。
#      大面先細分到約 10～15 cm，讓明暗有足夠的取樣點；只加頂點色，不增加貼圖。
#   2. EFIS 的 MODE、RANGE 原本印在旋鈕正下方，從眼位看被旋鈕擋住；改印在旋鈕左側。
#   3. FCU 下緣 6 顆按鍵有 4 顆被旋鈕遮到；改放在四個旋鈕之間並放大（48 × 24 mm），外框重建。
# 標字與按鍵排列為遊戲用示意（需驗證）。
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
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

PREFIX = 'SLX_A350_Cockpit_'
GLARE_SHIFT = Vector((0, 0.11, 0.022))      # v19 遮光罩前緣位移
EYE = Vector((-0.52, 32.10, 5.71))          # 遊戲機長眼位（同 v19）
FCU_BTN = (0.048, 0.024)                    # 按鍵寬 × 高
FCU_BTN_Y = 0.043                           # 按鍵上緣距面板上緣
FCU_LABELS = (('AP1', -0.31), ('AP2', -0.25), ('A/THR', -0.03), ('LOC', 0.03), ('APPR', 0.25), ('EXPED', 0.31))
OLD_BTN_Y = (0.079, 0.088)                  # v13 按鍵在面板上的高度範圍

bpy.ops.wm.open_mainfile(filepath=SRC)
OBJ = bpy.data.objects
MAT = bpy.data.materials


def tris(ob):
    ob.data.calc_loop_triangles()
    return len(ob.data.loop_triangles)


# ---------------------------------------------------------------------------
# 1. 座艙圖集：EFIS 與 FCU 重新排版，其餘與 v11 相同
# ---------------------------------------------------------------------------
def draw_fcu(c):
    W = c.w_m
    c.rect(0.002, 0.002, W - 0.002, c.h_m - 0.002, outline=(90, 96, 104), w=0.0015)
    for lab, val, kx in (('SPD', '250', -0.42), ('HDG', '360', -0.14), ('ALT', '05000', 0.14), ('V/S', '-----', 0.42)):
        cx = W / 2 + kx
        c.text(cx - 0.06, 0.021, lab, 0.009, fill=CT.WHITE, anchor='rm')
        c.rect(cx - 0.042, 0.013, cx + 0.042, 0.029, fill=CT.DARK, outline=(90, 96, 104), w=0.001)
        c.text(cx, 0.021, val, 0.011, fill=CT.AMBER)
        c.circle(cx, 0.052, 0.022, outline=(110, 116, 124), w=0.0015)
    bw, bh = FCU_BTN
    for lab, x in FCU_LABELS:
        cx = W / 2 + x
        c.rect(cx - bw / 2, FCU_BTN_Y, cx + bw / 2, FCU_BTN_Y + bh, fill=(30, 33, 37), outline=(120, 126, 134), w=0.0009)
        c.text(cx, FCU_BTN_Y + 0.009, lab, 0.0085, fill=CT.WHITE)
        for k in (-1, 0, 1):                 # 接通指示條（未亮）
            c.rect(cx + k * 0.010 - 0.0035, FCU_BTN_Y + 0.0175, cx + k * 0.010 + 0.0035, FCU_BTN_Y + 0.0195, fill=(64, 72, 66))


def draw_efis(c):
    W = c.w_m
    c.rect(0.003, 0.003, W - 0.003, c.h_m - 0.003, outline=(90, 96, 104), w=0.0015)
    c.text(0.012, 0.011, 'EFIS', 0.008, fill=CT.WHITE, anchor='lm')
    for j, lab in enumerate(('CSTR', 'WPT', 'VOR', 'NDB', 'ARPT')):
        cx = 0.075 + j * 0.068
        c.rect(cx - 0.026, 0.019, cx + 0.026, 0.031, fill=(30, 33, 37), outline=(120, 126, 134), w=0.0008)
        c.text(cx, 0.025, lab, 0.0065, fill=CT.WHITE)
    for kx, lab in ((-0.11, 'MODE'), (0.11, 'RANGE')):
        cx = W / 2 + kx
        c.circle(cx, 0.055, 0.022, outline=(110, 116, 124), w=0.0015)
        c.text(cx - 0.030, 0.052, lab, 0.0085, fill=CT.WHITE, anchor='rm')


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


CT.SPEEDBRAKE_LABEL = ((-0.20, 32.250, 'SPEED'), (-0.20, 32.232, 'BRAKE'))   # v09 起的位置
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)                                # v11 起的色塊
CT.DRAW['FCU'] = (draw_fcu, CT.FACE)
CT.DRAW['EFIS_L'] = CT.DRAW['EFIS_R'] = (draw_efis, CT.FACE)
base, orm, emis = CT.build(FONT_DIR, TEX_DIR, tag='v25')
swap_images('M_SLX_Cockpit_v05', {
    'T_SLX_Cockpit_v11_BaseColor': (base, False),
    'T_SLX_Cockpit_v11_ORM': (orm, True),
    'T_SLX_Cockpit_v11_Emissive': (emis, False),
})


# ---------------------------------------------------------------------------
# 2. FCU 按鍵：刪去 v13 的 6 顆，依新位置重建
# ---------------------------------------------------------------------------
def fcu_uv(x, y):
    x0, y0, x1, y1 = CT.REGIONS['FCU']
    w, h = CT.PHYS['FCU']
    return (x0 + x / w * (x1 - x0)) / CT.SIZE, 1 - (y0 + y / h * (y1 - y0)) / CT.SIZE


def fcu_point(x, y, h=0.0):
    """FCU 面板公尺座標（左上原點）→ 世界座標；h 為朝駕駛凸出。"""
    return Vector((-0.56 + x, 32.8 - h, 5.345 - y)) + GLARE_SHIFT


gl = OBJ[PREFIX + 'Glareshield']
bm = bmesh.new()
bm.from_mesh(gl.data)
uvl = bm.loops.layers.uv.active
mw, inv = gl.matrix_world, gl.matrix_world.inverted()
corner = fcu_point(0, 0)
hits = [lp[uvl].uv for f in bm.faces for lp in f.loops if (mw @ lp.vert.co - corner).length < 1e-3]
if not any((uv - Vector(fcu_uv(0, 0))).length < 0.003 for uv in hits):
    raise SystemExit(f'FCU 面板角落 UV 不符：{hits}')
u_lo, v_hi = fcu_uv(0.0, OLD_BTN_Y[0] - 1e-4)
u_hi, v_lo = fcu_uv(CT.PHYS['FCU'][0], OLD_BTN_Y[1] + 1e-4)
old = [f for f in bm.faces if all(u_lo <= lp[uvl].uv.x <= u_hi and v_lo <= lp[uvl].uv.y <= v_hi for lp in f.loops)]
if len(old) != 6 * 5:
    raise SystemExit(f'FCU 舊按鍵應為 30 面，找到 {len(old)}')
bmesh.ops.delete(bm, geom=old, context='FACES')


def quad(pts, uvs, want):
    f = bm.faces.new([bm.verts.new(inv @ p) for p in pts])
    for lp, uv in zip(f.loops, uvs):
        lp[uvl].uv = uv
    f.normal_update()
    if (mw.to_3x3() @ f.normal).dot(want) < 0:
        f.normal_flip()


BTN_H, CH, INS = 0.003, 0.0008, 0.0016      # 凸出、倒角、側面取色點內縮
for lab, cx in FCU_LABELS:
    x0, x1 = 0.56 + cx - FCU_BTN[0] / 2, 0.56 + cx + FCU_BTN[0] / 2
    y0, y1 = FCU_BTN_Y, FCU_BTN_Y + FCU_BTN[1]
    lo = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    hi = [(x0 + CH, y0 + CH), (x1 - CH, y0 + CH), (x1 - CH, y1 - CH), (x0 + CH, y1 - CH)]
    sd = [(x0 + INS, y0 + INS), (x1 - INS, y0 + INS), (x1 - INS, y1 - INS), (x0 + INS, y1 - INS)]
    quad([fcu_point(*p, BTN_H) for p in hi], [fcu_uv(*p) for p in hi], Vector((0, -1, 0)))
    mid = fcu_point((x0 + x1) / 2, (y0 + y1) / 2)
    for k in range(4):
        a, b = k, (k + 1) % 4
        quad([fcu_point(*lo[a]), fcu_point(*lo[b]), fcu_point(*hi[b], BTN_H), fcu_point(*hi[a], BTN_H)],
             [fcu_uv(*sd[a]), fcu_uv(*sd[b]), fcu_uv(*sd[b]), fcu_uv(*sd[a])],
             (fcu_point(*lo[a]) + fcu_point(*lo[b])) / 2 - mid)
bm.to_mesh(gl.data)
bm.free()
gl.data.update()

# 標字與按鍵從機長眼位的可見比例（舊位置有 4 顆低於一半）
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()


def visible(x0, y0, x1, y1, h, n=9):
    ok = 0
    for i in range(n):
        for j in range(n):
            p = fcu_point(x0 + (x1 - x0) * (i + .5) / n, y0 + (y1 - y0) * (j + .5) / n, h)
            d = p - EYE
            ok += not bpy.context.scene.ray_cast(dg, EYE, d.normalized(), distance=d.length - 0.004)[0]
    return ok / n / n


for lab, cx in FCU_LABELS:
    x = 0.56 + cx
    now = visible(x - 0.022, FCU_BTN_Y + 0.004, x + 0.022, FCU_BTN_Y + 0.020, BTN_H)
    print(f'[v25] FCU {lab} 可見 {now:.0%}')
    if now < 0.9:
        raise SystemExit(f'FCU {lab} 被遮住')
for ox, lab in ((-0.46, 'L'), (1.16, 'R')):              # EFIS 左緣相對 FCU 左緣的位移
    for kx, name in ((0.10, 'MODE'), (0.32, 'RANGE')):
        now = visible(ox + kx - 0.062, 0.048, ox + kx - 0.030, 0.056, 0.0)
        print(f'[v25] EFIS_{lab} {name} 可見 {now:.0%}')
        if lab == 'L' and now < 0.9:
            raise SystemExit(f'EFIS {name} 被遮住')

# ---------------------------------------------------------------------------
# 3. 細分大面（以邊為單位切，鄰面共用切點，不會產生裂縫）
# ---------------------------------------------------------------------------
STEP = {'Floor_Walls': 0.15, 'MainPanel': 0.10, 'Glareshield': 0.10, 'Pedestal': 0.08, 'SideConsoles': 0.10,
        'SeatBase_L': 0.12, 'SeatBase_R': 0.12, 'Seat_L': 0.12, 'Seat_R': 0.12, 'Overhead': 0.12}


def grid_planar(ob, step):
    """純色的大平面（後隔艙壁、地板等）原本是扇形三角面，直接細分會留下放射狀條紋。
    先把共平面、同色塊的相連面合併，再以格線切成規則方格。"""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    # v03 起後隔艙壁部分面的法線朝機尾（雙面材質看不出來），烘焙會當成照得到天空，先翻向座艙
    bm.normal_update()
    back = [f for f in bm.faces if f.calc_center_median().y < 30.6 and f.normal.y < -0.9 and not f.smooth]
    bmesh.ops.reverse_faces(bm, faces=back)
    # 各面頂點各自獨立，先焊接只屬於平面著色面的頂點（平滑面不動，免得法線改變）
    bmesh.ops.remove_doubles(bm, verts=[v for v in bm.verts if v.link_faces and not any(f.smooth for f in v.link_faces)],
                             dist=1e-6)
    uvl = bm.loops.layers.uv.active
    bm.normal_update()

    def key(f):
        uv = f.loops[0][uvl].uv
        if any((lp[uvl].uv - uv).length > 1e-5 for lp in f.loops):
            return None
        return (f.material_index, round(uv.x, 4), round(uv.y, 4))

    keys = {f: key(f) for f in bm.faces}
    inner = [e for e in bm.edges if len(e.link_faces) == 2 and keys[e.link_faces[0]] is not None
             and keys[e.link_faces[0]] == keys[e.link_faces[1]] and e.calc_face_angle(9) < 1e-3]
    bmesh.ops.dissolve_edges(bm, edges=inner, use_verts=False)
    cells = 0
    for f in [f for f in bm.faces if f.calc_area() > step * step * 4 and key(f) is not None and
              max((v.co - f.calc_center_median()).dot(f.normal) for v in f.verts) < 1e-3]:
        n = f.normal.copy()
        axes = sorted((Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))), key=lambda a: abs(a.dot(n)))[:2]
        geom = [f]
        for ax in axes:
            d = [v.co.dot(ax) for g in geom for v in g.verts]
            lo, hi = min(d), max(d)
            m = max(1, math.ceil((hi - lo) / step))
            for k in range(1, m):
                at = lo + (hi - lo) * k / m
                edges = {e for g in geom for e in g.edges}
                vs = {v for g in geom for v in g.verts}
                res = bmesh.ops.bisect_plane(bm, geom=list(geom) + list(edges) + list(vs), plane_co=ax * at, plane_no=ax,
                                             dist=1e-5)
                geom = [g for g in res['geom'] if isinstance(g, bmesh.types.BMFace)]
        cells += len(geom)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    print(f'[v25] {ob.name[len(PREFIX):]}：合併共平面內邊 {len(inner)}，切成 {cells} 格')


grid_planar(OBJ[PREFIX + 'Floor_Walls'], 0.12)
added = 0
for name, step in STEP.items():
    ob = OBJ[PREFIX + name]
    before = tris(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    scale = ob.matrix_world.to_scale()
    if max(abs(s - 1) for s in scale) > 1e-4:
        raise SystemExit(f'{name} 有縮放')
    if any(e.calc_length() > step for e in bm.edges):
        big = [f for f in bm.faces if any(e.calc_length() > step for e in f.edges)]
        bmesh.ops.triangulate(bm, faces=big)
    for _ in range(12):
        # 每個三角形只切最長邊；細長面（倒角、飾條）不主動切，只跟著鄰面的切點走
        cut = {max(f.edges, key=lambda e: e.calc_length()) for f in bm.faces
               if len(f.verts) == 3 and f.calc_area() > step * step * 0.25}
        cut = [e for e in cut if e.calc_length() > step]
        if not cut:
            break
        bmesh.ops.subdivide_edges(bm, edges=cut, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3 and
                                         (len(f.verts) > 4 or f.calc_area() > step * step * 0.25)])
    # 切點把相鄰四邊形變成多邊形時，補成三角形
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    added += tris(ob) - before
    print(f'[v25] {name}：{before} → {tris(ob)} 三角面')

# ---------------------------------------------------------------------------
# 4. 環境遮蔽頂點色
# ---------------------------------------------------------------------------
NEAR = 0.60                # 近距離遮蔽的作用距離（公尺）
RAYS = 96
AFT = 0.55                 # 後隔艙壁朝前的面：遊戲的陽光不受機身遮擋，會直射到這裡，另外壓暗
GLASS = PREFIX + 'Windshield'
SKIP = {'PFD_L', 'PFD_R', 'ND_L', 'ND_R', 'EWD', 'SD', 'OIS_L', 'OIS_R'}
MOVING = {'FlapLever', 'GearLever', 'SpeedbrakeLever', 'ThrustLever_L', 'ThrustLever_R', 'Sidestick_L', 'Sidestick_R',
          'RudderPedals'}   # 會轉動的零件不烘焙，也不當遮蔽物
parts = [o for o in OBJ if o.type == 'MESH' and o.name.startswith(PREFIX) and o.name != GLASS]
verts, faces = [], []
for o in parts:
    if o.name[len(PREFIX):] in MOVING:
        continue
    o.data.calc_loop_triangles()
    off = len(verts)
    verts += [o.matrix_world @ v.co for v in o.data.vertices]
    faces += [[off + i for i in t.vertices] for t in o.data.loop_triangles]
tree = BVHTree.FromPolygons(verts, faces, all_triangles=True)

# 餘弦加權的半球方向（黃金角螺旋，固定不隨機，重跑結果相同）
GOLD = math.pi * (3 - math.sqrt(5))
DIRS = []
for k in range(RAYS):
    r = math.sqrt((k + .5) / RAYS)
    DIRS.append((r * math.cos(k * GOLD), r * math.sin(k * GOLD), math.sqrt(1 - r * r)))


def light(p, n):
    """回傳（近距離開闊度, 看得到天空的比例, 是否埋在其他零件裡）。"""
    a = Vector((1, 0, 0)) if abs(n.x) < 0.7 else Vector((0, 1, 0))
    t = n.cross(a).normalized()
    b = n.cross(t)
    o = p + n * 0.004
    occ = sky = 0.0
    shut = 0
    for x, y, z in DIRS:
        way = t * x + b * y + n * z
        _, hn, _, d = tree.ray_cast(o, way)
        if d is None:
            sky += 1
            continue
        if d < NEAR:
            occ += 1 - d / NEAR
        shut += d < 0.02 or hn.dot(way) > 0          # 緊貼其他零件，或從零件內側打出來
    return 1 - occ / RAYS, sky / RAYS, shut > RAYS * 0.6


def shade(near, sky):
    s = min(1.0, sky / 0.22)
    s = s * s * (3 - 2 * s)
    return max(0.34, min(1.0, (0.30 + 0.70 * near) * (0.70 + 0.30 * s) * 1.06))


total = 0
for o in parts:
    name = o.name[len(PREFIX):]
    if name in SKIP or name in MOVING:
        continue
    me = o.data
    rot = o.matrix_world.to_3x3()
    ca = me.color_attributes.new('AO', 'BYTE_COLOR', 'CORNER')
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = me.color_attributes.find('AO')
    cache, hidden, order, spots = {}, set(), [], {}
    for lp, cn in zip(me.loops, me.corner_normals):
        # 取樣點以位置分組，法線相差 35° 內視為同一面；曲面的各小平面才會連續，不會出現三角形斑塊
        n = cn.vector
        at = tuple(round(c, 4) for c in me.vertices[lp.vertex_index].co)
        near_by = spots.setdefault(at, [])
        i = next((i for i, m in enumerate(near_by) if m.dot(n) > 0.82), None)
        if i is None:
            i = len(near_by)
            near_by.append(n.copy())
        key = (at, i)
        if key not in cache:
            near, sky, shut = light(o.matrix_world @ me.vertices[lp.vertex_index].co, (rot @ n).normalized())
            p = o.matrix_world @ me.vertices[lp.vertex_index].co
            cache[key] = shade(near, sky) * (AFT if p.y < 30.6 and (rot @ n).y > 0.5 else 1.0)
            if shut:
                hidden.add(key)
        order.append(key)
    # 同一平滑面上的相鄰取樣點
    link = {k: set() for k in cache}
    for f in me.polygons:
        ring = [order[i] for i in f.loop_indices]
        for a, b in zip(ring, ring[1:] + ring[:1]):
            link[a].add(b)
            link[b].add(a)
    # 被配件蓋住的點看不見，但會把黑色內插到周圍；改用鄰點的值補上
    todo = set(hidden)
    while todo:
        fill = {k: [cache[q] for q in link[k] if q not in todo] for k in todo}
        fill = {k: sum(v) / len(v) for k, v in fill.items() if v}
        if not fill:
            break
        cache.update(fill)
        todo -= set(fill)
    for _ in range(3):                                # 平滑取樣雜訊
        cache = {k: v if not link[k] else 0.5 * v + 0.5 * sum(cache[q] for q in link[k]) / len(link[k]) for k, v in cache.items()}
    out = [cache[k] for k in order]
    ca.data.foreach_set('color', [c for v in out for c in (v, v, v, 1.0)])
    total += len(cache)
    q = sorted(cache.values())
    print(f'[v25] 遮蔽 {name}：{len(cache)} 點（埋入 {len(hidden)}），中位 {q[len(q) // 2]:.2f}，5%～95% {q[len(q) // 20]:.2f}～{q[-len(q) // 20]:.2f}')
print(f'[v25] 細分 +{added} 三角面，遮蔽取樣 {total} 點 × {RAYS} 條射線')

# ---------------------------------------------------------------------------
# 5. 存檔與匯出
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
    export_materials='EXPORT', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
    export_active_vertex_color_when_no_material=False, export_image_format='AUTO')
print('[v25] 完成', DST_BLEND, DST_GLB)
