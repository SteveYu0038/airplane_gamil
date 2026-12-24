# A350-1000 v60：擾流板前緣與兩側的縫底。
#
# 擾流板四周的縫約 8 mm 寬、近 20 cm 深，縫裡接近全黑。鏡頭拉遠後縫寬不到一個像素，
# 只有部分像素畫到黑色，看起來是一串黑點。這裡在縫裡補一條灰色斜面密封條（寬度、深度與顏色為遊戲用推估，需驗證）：
# 擾流板側低 3 mm，主翼側升到蒙皮下 1.2 mm，遮住主翼開口的黑色側壁。只補平底的話，斜看時側壁仍佔縫寬
# 三到五成，黑點不會消失。近看仍是凹縫，遠看不再斷成黑點。
# 縫底屬於主翼，隨機翼彎曲；擾流板升起時不跟著動。
#
# 擾流板後緣原本是約 25 mm 高的垂直斷面，從後方看整面是暗的，遠看同樣斷成黑點。這裡在後緣補一段斜面，
# 往後 80 mm 收到襟翼表面，成為薄後緣；斜面屬於擾流板，升起時一起動。
import bmesh
import bpy
import numpy as np
from mathutils import Vector

ROWS = ((-0.010, 0.003), (0.006, 0.0012), (0.016, 0.0012))   # 各排：離擾流板邊緣（外側為正）、低於蒙皮（公尺）
SIDE_ROWS = ((-0.010, 0.004), (0.005, 0.003), (0.009, 0.003))   # 兩側較窄較低，避免在相鄰擾流板的交角穿出
SHADE = 0.50                                     # 縫底明暗（主翼 SlotShade 頂點色，1＝不變暗）
LIP_LENGTH, LIP_SINK = 0.080, 0.001                # 薄後緣長度、末端沉入襟翼表面（公尺）
PLAIN_UV = (0.70, 0.35)                          # 機翼貼圖的素色處


def top_chains(obj):
    """擾流板上表面的前緣、兩側與後緣頂點鏈（世界座標），以及平均法線與中心。"""
    me, mw = obj.data, obj.matrix_world
    top = [p for p in me.polygons if (mw.to_3x3() @ p.normal).z > 0.5]
    count = {}
    for p in top:
        for a, b in p.edge_keys:
            count[(a, b)] = count.get((a, b), 0) + 1
    link = {}
    for (a, b), n in count.items():
        if n == 1:
            link.setdefault(a, []).append(b)
            link.setdefault(b, []).append(a)
    if any(len(v) != 2 for v in link.values()):
        raise SystemExit(f'{obj.name} 上表面邊界不是單一迴圈')
    co = {i: mw @ me.vertices[i].co for i in link}
    loop = [next(iter(link))]
    prev = None
    while True:
        nxt = next(i for i in link[loop[-1]] if i != prev)
        if nxt == loop[0]:
            break
        prev = loop[-1]
        loop.append(nxt)
    if len(loop) != len(link):
        raise SystemExit(f'{obj.name} 上表面邊界不連續')
    # 四個角：展向兩端的最前與最後一點
    xs = [co[i].x for i in loop]
    ends = [[i for i in loop if abs(co[i].x - x) < 0.02] for x in (min(xs), max(xs))]
    corners = [(max(e, key=lambda i: co[i].y), min(e, key=lambda i: co[i].y)) for e in ends]
    (f0, b0), (f1, b1) = corners

    def walk(a, b, avoid):
        for step in (1, -1):
            k, out = loop.index(a), [a]
            while out[-1] != b:
                k = (k + step) % len(loop)
                out.append(loop[k])
            if avoid not in out:
                return [co[i] for i in out]
        raise SystemExit(f'{obj.name} 找不到邊緣路徑')

    normal = sum((mw.to_3x3() @ p.normal * p.area for p in top), Vector()).normalized()
    centre = sum(co.values(), Vector()) / len(co)
    return [walk(b0, f0, b1), walk(f0, f1, b0), walk(f1, b1, b0)], walk(b0, b1, f0), normal, centre


def add_gap_floor(wing, spoilers):
    bm = bmesh.new()
    bm.from_mesh(wing.data)
    uv = bm.loops.layers.uv.active
    shade = bm.loops.layers.color.get('SlotShade') or bm.loops.layers.float_color.get('SlotShade')
    if shade is None:
        raise SystemExit(f'{wing.name} 缺少 SlotShade 頂點色')
    inv = wing.matrix_world.inverted()
    added = 0
    for obj in spoilers:
        chains, _, normal, centre = top_chains(obj)
        for ci, pts in enumerate(chains):
            spec = ROWS if ci == 1 else SIDE_ROWS
            axis = (pts[-1] - pts[0]).normalized()
            out = axis.cross(normal).normalized()
            if out.dot((pts[0] + pts[-1]) / 2 - centre) < 0:
                out = -out
            rows = [[bm.verts.new(inv @ (p + out * d - normal * h)) for p in pts] for d, h in spec]
            for r, k in ((r, k) for r in range(len(spec) - 1) for k in range(len(pts) - 1)):
                f = bm.faces.new((rows[r][k], rows[r][k + 1], rows[r + 1][k + 1], rows[r + 1][k]))
                f.normal_update()
                if (wing.matrix_world.to_3x3() @ f.normal).z < 0:
                    f.normal_flip()
                f.smooth = False
                f.material_index = 0
                for loop in f.loops:
                    loop[uv].uv = PLAIN_UV
                    loop[shade] = (SHADE, SHADE, SHADE, 1)
                added += 1
    bm.to_mesh(wing.data)
    bm.free()
    wing.data.update()
    return added


def add_trailing_lip(obj, flaps):
    """後緣斜面：起點接上表面後緣，終點以射線取襟翼表面高度。貼圖座標沿用後緣內側的烤漆。"""
    _, rear, _, centre = top_chains(obj)
    me, mw = obj.data, obj.matrix_world
    layer = me.uv_layers.active.data
    pos, tex = [], []
    for p in me.polygons:
        if (mw.to_3x3() @ p.normal).z > 0.5:
            for li in p.loop_indices:
                v = mw @ me.vertices[me.loops[li].vertex_index].co
                pos.append((v.x, v.y, 1.0))
                tex.append(tuple(layer[li].uv))
    fit, *_ = np.linalg.lstsq(np.array(pos), np.array(tex), rcond=None)
    if np.abs(np.array(pos) @ fit - np.array(tex)).max() > 0.004:
        raise SystemExit(f'{obj.name} 貼圖座標不是平面投影')

    def flap_z(p):
        best = None
        for f in flaps:
            inv = f.matrix_world.inverted()
            hit, loc, _, _ = f.ray_cast(inv @ (p + Vector((0, 0, 0.3))), inv.to_3x3() @ Vector((0, 0, -1)))
            if hit:
                z = (f.matrix_world @ loc).z
                best = z if best is None else max(best, z)
        if best is None:
            raise SystemExit(f'{obj.name} 後緣下方找不到襟翼')
        return best

    axis = (rear[-1] - rear[0]).normalized()
    aft = axis.cross(Vector((0, 0, 1))).normalized()
    if aft.dot(rear[0] - centre) < 0:
        aft = -aft
    ends = [p + aft * LIP_LENGTH for p in rear]
    for e in ends:
        e.z = flap_z(e) - LIP_SINK
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.active
    inv = mw.inverted()
    top, low = [[bm.verts.new(inv @ p) for p in row] for row in (rear, ends)]
    coord = {}
    for row, back in ((top, 0.0), (low, 0.03)):
        for v, p in zip(row, rear):
            q = p - aft * back
            coord[v] = tuple(np.array((q.x, q.y, 1.0)) @ fit)
    for k in range(len(rear) - 1):
        f = bm.faces.new((top[k], top[k + 1], low[k + 1], low[k]))
        f.normal_update()
        if (mw.to_3x3() @ f.normal).z < 0:
            f.normal_flip()
        f.smooth = False
        for loop in f.loops:
            loop[uv].uv = coord[loop.vert]
    bm.to_mesh(me)
    bm.free()
    me.update()
    return len(rear) - 1


def build():
    total = lip = 0
    for side in 'LR':
        spoilers = [bpy.data.objects[f'SLX_A350_Spoiler_{i}_{side}'] for i in range(1, 8)]
        total += add_gap_floor(bpy.data.objects[f'SLX_A350_Wing_{side}'], spoilers)
        flaps = [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith('SLX_A350_Flap_') and o.name.endswith(side)]
        lip += sum(add_trailing_lip(o, flaps) for o in spoilers)
    print(f'[v60] 薄後緣 {lip} 面（{lip * 2} 三角面）')
    print(f'[v60] 縫底 {total} 面（{total * 2} 三角面）')
