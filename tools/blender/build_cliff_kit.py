# 山區與海崖岩石套件（第七輪第二批）：崖面突岩 3 款、巨礫 3 款、落石堆 1 款，各三級 LOD
# 用法：blender -b -P build_cliff_kit.py -- <輸出資料夾>（或以 bpy 套件：python build_cliff_kit.py <輸出資料夾>）
# 輸出：CliffKit_v01.blend、cliff_kit_v01.glb（再以 tools/assets/optimize/optimize.mjs 壓成 public/models/cliff_kit.glb）
#
# 沒有貼圖：岩面顏色與紋理由 src/scene/terrainMountain.ts 的 mtnRock 依世界座標即時產生，與地形的岩壁接得起來。
# 頂點色 R＝縫隙遮蔽、G＝紋理密度（0＝地形同尺度、1＝三倍密，用於巨礫）、B 未使用。
# 座標（Blender，Z 朝上）：突岩貼在崖面上，+Y（glTF −Z）朝崖外、原點在崖面上的底部中央；巨礫與落石堆原點在地面。
# 造型為程式產生的原創岩塊，尺寸為視覺調校值（需驗證），不對應實際的某一塊岩石。
import math, os, sys
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
OUT = os.path.abspath(ARGS[0]); os.makedirs(OUT, exist_ok=True)
LOD_CRAG, LOD_ROCK, LOD_PILE = (3000, 1200, 350), (900, 300, 100), (2400, 900, 280)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
MAT = bpy.data.materials.new('M_NAT_Rock'); MAT.use_nodes = True
MAT.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.95


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def lattice(rng, n=64): return rng.random((n, n, n))


def noise3(g, p):
    """三維數值雜訊（−1～1）；p 為 (…,3)"""
    n = g.shape[0]; i = np.floor(p).astype(int); f = p - i; f = f * f * (3 - 2 * f); out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = (f[..., 0] if a else 1 - f[..., 0]) * (f[..., 1] if b else 1 - f[..., 1]) * (f[..., 2] if c else 1 - f[..., 2])
                out = out + w * g[(i[..., 0] + a) % n, (i[..., 1] + b) % n, (i[..., 2] + c) % n]
    return out * 2 - 1


def fbm(g, p, octaves=4, gain=0.5):
    s, a, t = 0, 1.0, 0
    for k in range(octaves): s = s + noise3(g, p * 2 ** k + k * 7.3) * a; t += a; a *= gain
    return s / t


def mesh_object(name, verts, faces):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(map(float, v)) for v in verts], [], faces); me.update()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob); return ob


def apply_mods(ob):
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg)); old = ob.data
    ob.modifiers.clear(); ob.data = me; bpy.data.meshes.remove(old)


def tris(me): return sum(len(p.vertices) - 2 for p in me.polygons)


def decimate(src, name, target):
    ob = bpy.data.objects.new(name, src.data.copy()); scene.collection.objects.link(ob)
    for _ in range(4):
        n = tris(ob.data)
        if n <= target: break
        m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = target / n * 0.995; m.use_collapse_triangulate = True; bpy.context.view_layer.update(); apply_mods(ob)
    return ob


RAYS = None
def hemisphere(n=72):
    k = np.arange(n) + 0.5; z = np.sqrt(1 - k / n); r = np.sqrt(k / n); a = k * 2.39996
    return np.stack([np.cos(a) * r, np.sin(a) * r, z], -1)


def finish(ob, high, dense, ground, reach):
    """銳邊分割法線、遮蔽寫入頂點色"""
    me = ob.data; me.materials.clear(); me.materials.append(MAT)
    for p in me.polygons: p.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(34))
    # 遮蔽：對高模（加上崖面或地面）投射半球射線
    dg = bpy.context.evaluated_depsgraph_get(); hv = [v.co.copy() for v in high.data.vertices]; hf = [tuple(p.vertices) for p in high.data.polygons]
    k = len(hv); hv += [Vector(v) for v in ground]; hf.append((k, k + 1, k + 2, k + 3)); bvh = BVHTree.FromPolygons(hv, hf)
    dirs = hemisphere(); ao = np.ones(len(me.vertices))
    for v in me.vertices:
        n = v.normal; t = n.orthogonal().normalized(); b = n.cross(t); o = v.co + n * reach * 0.02; hit = 0.0
        for d in dirs:
            r = bvh.ray_cast(o, t * d[0] + b * d[1] + n * d[2], reach)
            if r[0] is not None: hit += 1 - 0.5 * r[3] / reach
        ao[v.index] = 1 - hit / len(dirs)
    col = me.color_attributes.new('Color', 'BYTE_COLOR', 'CORNER')
    for l in me.loops:
        a = float(np.clip(ao[l.vertex_index], 0.08, 1)); col.data[l.index].color = (a, dense, 0.0, 1.0)
    me.color_attributes.active_color = col


def crag(seed, w, h, depth):
    """崖面突岩：x 橫向、z 高度、y 朝外。由大到小疊上有平面的岩塊（取最外者），頂面是緩坡岩階、底面略內縮"""
    rng = np.random.default_rng(seed); g = lattice(rng); nx, nz = 130, 180
    x = np.linspace(-0.5, 0.5, nx) * w * 1.1; z = np.linspace(-0.08, 1.05, nz) * h; X, Z = np.meshgrid(x, z)
    P = np.stack([X / 9, Z / 9, np.zeros_like(X) + seed], -1)
    X1, Z1 = X + fbm(g, P, 4) * 0.9, Z + fbm(g, P + 31, 4) * 0.9  # 節理面略彎
    Y = np.full(X.shape, -4.0); lean = math.sin(seed) * w * 0.10

    def block(cx, cz, a, b, out, gx, gz):
        """一塊岩體：前面為傾斜平面，左右與下緣陡降，上緣是約 40° 的岩階"""
        nonlocal Y
        u, v = X1 - cx, Z1 - cz
        y = out + gx * u + gz * v - 4.5 * np.maximum(np.abs(u) - a, 0) - 1.15 * np.maximum(v - b, 0) - 6.0 * np.maximum(-v - b, 0)
        Y = np.maximum(Y, y)

    def outline(cz): return w * 0.5 * (1.0 - 0.50 * np.clip(cz / h, 0, 1) ** 1.6)
    # 主體：縱向岩柱，中央高、兩側低，頂端參差
    n = 7
    for i in range(n):
        f = (i + 0.5) / n * 2 - 1; cx = f * w * 0.42 + rng.normal(0, 0.8) + lean * 0.5; hi = h * (0.98 - 0.42 * abs(f) ** 1.5 + rng.normal(0, 0.07))
        block(cx, hi * 0.42, w * rng.uniform(0.075, 0.11), hi * 0.42, depth * (0.80 - 0.62 * abs(f) ** 1.3) + rng.normal(0, 0.9), rng.normal(0, 0.16), -rng.uniform(0.06, 0.15))
    # 次級：貼在主體上的岩塊
    def stick(count, lo, hi, dp, tilt):
        for _ in range(count):
            cz = rng.uniform(0, 0.96) * h; cx = rng.uniform(-1, 1) * outline(cz) * 0.92 + lean * 0.5; s = rng.uniform(lo, hi); q = rng.uniform(0.7, 1.7)
            i, j = np.argmin(np.abs(z - cz)), np.argmin(np.abs(x - cx)); y0 = Y[i, j]
            if y0 < -1: continue
            block(cx, cz, s * 0.5, s * q * 0.5, y0 + rng.uniform(*dp) * s, rng.normal(0, tilt), rng.normal(-0.06, tilt))
    stick(30, 4.5, 9.0, (0.0, 0.18), 0.18); stick(100, 2.0, 4.0, (0.0, 0.22), 0.24); stick(240, 0.9, 1.8, (0.0, 0.24), 0.30)
    Y += fbm(g, P * 6, 3) * 0.16
    # 邊緣收進崖面裡
    e = 1 - np.abs(X - lean * 0.5) / (outline(Z) * 1.04 + 0.6); Y = np.where(e < 0, Y + e * w * 0.9, Y)
    V = np.stack([X, Y, Z], -1).reshape(-1, 3)
    F = [(j * nx + i, (j + 1) * nx + i, (j + 1) * nx + i + 1, j * nx + i + 1) for j in range(nz - 1) for i in range(nx - 1) if max(Y[j, i], Y[j, i + 1], Y[j + 1, i], Y[j + 1, i + 1]) > -2.4]
    used = sorted({i for f in F for i in f}); m = {o: n for n, o in enumerate(used)}
    return V[used], [tuple(m[i] for i in f) for f in F]


def boulder(seed, squash, planes=24, rough=1.7, level=5):
    """巨礫：多個節理面切出的塊體，稜角略微磨圓；最長邊約 1 m，中心略高於地面"""
    rng = np.random.default_rng(seed); g = lattice(rng)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=level, radius=1.0); ob = bpy.context.object; me = ob.data
    D = np.array([v.co for v in me.vertices]); D /= np.linalg.norm(D, axis=1)[:, None]; F = [tuple(p.vertices) for p in me.polygons]; bpy.data.objects.remove(ob)
    N = rng.normal(0, 1, (planes, 3)); N /= np.linalg.norm(N, axis=1)[:, None]; o = rng.uniform(0.58, 0.94, planes)
    q = np.maximum(D @ N.T, 1e-3) / o  # 1/r
    k = 75.0; r = 1 / (np.log(np.exp(q * k).mean(1) * planes) / k)  # 平滑的取最小值＝圓角
    V = D * np.minimum(r, 1.25)[:, None]
    V *= (1 + rough * (0.050 * fbm(g, V * 2.3 + 9, 4) + 0.022 * np.abs(fbm(g, V * 6.1 + 3, 3))))[:, None]
    V *= np.array(squash); V /= (V.max(0) - V.min(0)).max(); V[:, 2] -= V[:, 2].min() + 0.24 * (V[:, 2].max() - V[:, 2].min())
    return V, F


def pile(seed):
    """落石堆：大小不一的岩塊由上（−Y 側）往下散落，越外側越小"""
    rng = np.random.default_rng(seed); src = [boulder(seed + 40 + i, s, level=3) for i, s in enumerate(((1.15, 0.9, 0.8), (1.0, 0.8, 0.95), (1.3, 0.85, 0.7), (1.0, 1.0, 0.8)))]
    V, F, placed = [], [], []
    for i in range(400):
        if len(placed) >= 26: break
        s = 4.6 * (0.24 + 0.76 * rng.random() ** 2.2) if i > 2 else 4.2 - i * 0.5
        a, b = rng.normal(0, 3.9), rng.normal(0, 2.5)
        if any(math.hypot(a - p[0], b - p[1]) < (s + p[2]) * 0.36 for p in placed): continue
        placed.append((a, b, s)); v, f = src[i % 4]; ang = rng.uniform(0, 6.28); c, n = math.cos(ang), math.sin(ang)
        R = np.array([[c, -n, 0], [n, c, 0], [0, 0, 1]]); tilt = rng.normal(0, 0.35); T = np.array([[1, 0, 0], [0, math.cos(tilt), -math.sin(tilt)], [0, math.sin(tilt), math.cos(tilt)]])
        k = sum(len(x) for x in V); V.append(v @ T.T @ R.T * s + np.array([a, b, 0.75 * math.exp(-(a * a / 22 + b * b / 9))])); F += [tuple(j + k for j in q) for q in f]
    return np.concatenate(V), F


BIG = 60.0
JOBS = [(f'NAT_Crag{i}', crag(*p), LOD_CRAG, 0.0, [(-BIG, 0, -BIG), (BIG, 0, -BIG), (BIG, 0, 2 * BIG), (-BIG, 0, 2 * BIG)], 9.0) for i, p in enumerate(((11, 36, 50, 8.0), (23, 28, 58, 9.0), (37, 46, 40, 7.0)))]
JOBS += [(f'NAT_Boulder{i}', boulder(*p), LOD_ROCK, 1.0, [(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], 0.8) for i, p in enumerate(((3, (1.2, 0.92, 0.80)), (8, (1.0, 0.86, 1.02)), (15, (1.42, 0.95, 0.66))))]
JOBS += [('NAT_Talus', pile(5), LOD_PILE, 1.0, [(-BIG, -BIG, 0), (BIG, -BIG, 0), (BIG, BIG, 0), (-BIG, BIG, 0)], 3.0)]
keep = []
for name, (V, F), lods, dense, ground, reach in JOBS:
    high = mesh_object(name + '_high', V, F); high.data.validate(); src = high
    for i, n in enumerate(lods):
        ob = decimate(high, f'{name}_LOD{i}', n); ob.data.name = ob.name; finish(ob, high, dense, ground, reach); keep.append(ob)
    size = high.dimensions; print(name, '高模', tris(high.data), 'LOD', [tris(o.data) for o in keep[-3:]], '尺寸', [round(s, 1) for s in size], flush=True)
    high.hide_render = True; high.hide_set(True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'CliffKit_v01.blend'))
bpy.ops.object.select_all(action='DESELECT')
for o in keep: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'cliff_kit_v01.glb'), export_format='GLB', use_selection=True, export_apply=False, export_texcoords=False, export_normals=True, export_materials='EXPORT', export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_yup=True)
print('完成', os.path.getsize(os.path.join(OUT, 'cliff_kit_v01.glb')))
