# A350-1000 v61：機翼與水平尾翼的前緣金屬蒙皮。
#
# 原本前緣金屬帶畫在機翼貼圖裡。遊戲端的 ETC1S 壓縮每 4×4 像素只有一組色相、只能調整明暗，
# 斜向交界同時改變金屬度與粗糙度時無法表達，交界會變成一排鋸齒，金屬面也偏紫。
# 這裡改為：貼圖整片都是漆面；網格沿 7% 弦長切開，前段拆成 `<原名>_Edge` 並換成金屬材質，邊界由幾何決定。
# 遊戲以節點名稱取單一網格做機翼彎曲與操縱面綁定，所以拆成掛在原節點下的物件，不在同一網格放兩種材質。
import os

import bmesh
import bpy
import numpy as np
from PIL import Image, ImageFilter

import a350_shape as S
import a350_textures as T

FRAC = 0.07                                       # 金屬蒙皮占弦長的比例（沿用 v02，遊戲用推估）
BAND_ADD = np.array((49, 43, 39))                 # 金屬帶底色 (214,216,220) 與漆面 (165,173,181) 的差
PAINT_METAL, EDGE_METAL = 8, 158
PAINT_ROUGH_ADD = 47                              # 金屬帶粗糙度補到漆面的差（0～255）
COLOR, METAL, ROUGH = (198, 200, 203), 0.62, 0.24  # 金屬蒙皮（sRGB 底色、金屬度、粗糙度）


def textures(out_dir, base, orm, tag='v61'):
    """底色與表面貼圖去掉金屬帶；表面貼圖另去掉接縫細線（接縫由底色與法線表現）。"""
    o = np.asarray(Image.open(orm).convert('RGB')).astype(np.float32)
    t = np.clip((o[..., 2] - PAINT_METAL) / (EDGE_METAL - PAINT_METAL), 0, 1)[..., None]
    img = np.asarray(Image.open(base).convert('RGB')).astype(np.float32) - t * BAND_ADD
    r, g = o[..., 0], o[..., 1] + t[..., 0] * PAINT_ROUGH_ADD
    to = lambda a: Image.fromarray(np.clip(np.rint(a), 0, 255).astype(np.uint8))
    r = to(r).filter(ImageFilter.MaxFilter(13)).filter(ImageFilter.MinFilter(13))     # 去掉細的暗線
    g = to(g).filter(ImageFilter.MinFilter(13)).filter(ImageFilter.MaxFilter(13))     # 去掉細的亮線
    b = to(np.full(t.shape[:2], PAINT_METAL))
    paths = [os.path.join(out_dir, f'T_SLX_Wing_{tag}_{k}.png') for k in ('BaseColor', 'ORM')]
    to(img).save(paths[0])
    Image.merge('RGB', (r, g, b)).save(paths[1])
    return paths


def chord_frac(uv):
    """由貼圖座標反推弦長比例（0＝前緣），主翼與水平尾翼共用。"""
    u, v = uv
    v -= 0.5 if v >= 0.5 else 0.0
    if u < 0.79:
        x = u / 0.78 * (S.WING_TIP_X - S.WING_ROOT_X) + S.WING_ROOT_X
        y = 8.95 - (v - T.V_PAD) / T.V_SPAN * 22.05
        return (S.wing_le(x) - y) / S.wing_chord(x)
    x = (u - 0.80) / 0.19 * 8.78 + 0.92
    y = -27.9 - (v - T.V_PAD) / T.V_SPAN * 9.2
    le, te = S._lerp_tab(S.HT_LE, x), S._lerp_tab(S.HT_TE, x)
    return (le - y) / (le - te)


def make_material(paint):
    mat = paint.copy()
    mat.name = 'M_SLX_WingEdge'
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    lin = [((c / 255 + 0.055) / 1.055) ** 2.4 for c in COLOR]
    for name, value in (('Base Color', (*lin, 1)), ('Metallic', METAL), ('Roughness', ROUGH)):
        sock = bsdf.inputs[name]
        for l in list(sock.links):
            nt.links.remove(l)
        sock.default_value = value
    used = {l.from_node for l in nt.links} | {l.to_node for l in nt.links}
    seen, todo = set(), [n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL']
    while todo:                                    # 只留下還接到輸出的節點
        n = todo.pop()
        if n in seen:
            continue
        seen.add(n)
        todo += [l.from_node for s in n.inputs for l in s.links]
    for n in [n for n in nt.nodes if n not in seen]:
        nt.nodes.remove(n)
    return mat


def split_edge(obj, edge_mat):
    """沿 7% 弦長切開網格，前段的蒙皮拆成獨立物件；縫隙與開口內壁（頂點色偏暗）維持原材質。"""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.active
    shade = bm.loops.layers.float_color.get('SlotShade') or bm.loops.layers.color.get('SlotShade')

    def side(face):
        return [chord_frac(l[uv].uv) - FRAC for l in face.loops]

    lit = lambda f: shade is None or min(l[shade][0] for l in f.loops) > 0.99
    before = len(bm.faces)
    cuts = {}
    for f in bm.faces:
        if not lit(f):
            continue
        d = side(f)
        n = len(d)
        for i, l in enumerate(f.loops):
            a, b = d[i], d[(i + 1) % n]
            if a * b < 0 and min(abs(a), abs(b)) > 1e-3:
                cuts[l.edge] = (l.vert, a / (a - b))
    new = set()
    for e, (v, fac) in cuts.items():
        _, nv = bmesh.utils.edge_split(e, v, fac)
        new.add(nv)
    for f in [f for f in bm.faces if sum(v in new for v in f.verts) >= 2]:
        vs = [v for v in f.verts if v in new]
        if len(vs) == 2 and lit(f):
            bmesh.ops.connect_verts(bm, verts=vs)
    tag = bm.faces.layers.int.new('is_edge')
    count = mixed = 0
    for f in bm.faces:
        if not lit(f):
            continue
        d = side(f)
        if max(d) < 2e-3:
            f[tag] = 1
            count += 1
        elif min(d) < -4e-3 and max(d) > 4e-3:
            mixed += 1
    added = len(bm.faces) - before
    bm.to_mesh(me)
    bm.free()
    me.update()

    # 拆開前記下每個角點的法線，拆開後寫回，交界兩側的明暗才會連續
    normals = np.zeros(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', normals)
    me.attributes.new('keep_normal', 'FLOAT_VECTOR', 'CORNER').data.foreach_set('vector', normals)
    part = me.copy()
    part.name = f'{obj.name}_Edge'
    for mesh, keep in ((me, 0), (part, 1)):
        bm = bmesh.new()
        bm.from_mesh(mesh)
        layer = bm.faces.layers.int['is_edge']
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[layer] != keep], context='FACES')
        bm.to_mesh(mesh)
        bm.free()
        mesh.attributes.remove(mesh.attributes['is_edge'])
        n = np.zeros(len(mesh.loops) * 3, np.float32)
        mesh.attributes['keep_normal'].data.foreach_get('vector', n)
        mesh.attributes.remove(mesh.attributes['keep_normal'])
        mesh.normals_split_custom_set(n.reshape(-1, 3))
        mesh.update()
    part.materials.clear()
    part.materials.append(edge_mat)
    for c in [c for c in part.color_attributes]:
        part.color_attributes.remove(c)
    child = bpy.data.objects.new(part.name, part)
    for c in obj.users_collection:
        c.objects.link(child)
    child.parent = obj
    return count, added, mixed


def build(paint):
    edge = make_material(paint)
    total = 0
    for o in sorted((o for o in bpy.data.objects if o.type == 'MESH' and paint.name in o.data.materials), key=lambda o: o.name):
        me = o.data
        uv = np.zeros(len(me.loops) * 2)
        me.uv_layers.active.data.foreach_get('uv', uv)
        if min(chord_frac(p) for p in uv.reshape(-1, 2)) > FRAC:
            continue
        if me.users > 1:
            raise SystemExit(f'{o.name} 的網格有多個使用者')
        count, added, mixed = split_edge(o, edge)
        total += added
        print(f'[v61] {o.name}：金屬面 {count}、切割增加 {added}、仍跨界 {mixed}')
    print(f'[v61] 切割共增加 {total} 面')
    return edge
