# A350-1000 v29（精細化 F32）：發動機與機腹的使用痕跡、起落架艙門顏色。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v29.py -- <參數>）：
#   python -I build_a350_v29.py <v28 .blend> <輸出 v29 .blend> <貼圖資料夾> <輸出 .glb>
#
# 短艙、反推套筒、核心排氣管、吊架與機腹整流罩原本是整片單色。v29 以頂點色（乘在材質底色上）加入
# 順氣流的污痕、套筒後緣煙燻、排氣管受熱變色與主輪艙後方的髒污，不增加貼圖。
# 主起落架與前起落架艙門外側原本是白色，和金色機腹不一致，改用機腹的材質。
# 污痕濃淡與受熱變色為美術設定，不是量測資料。
import math
import os
import sys

import bpy
from mathutils import Vector, noise

SRC, DST_BLEND, TEX_DIR, DST_GLB = sys.argv[-4:]
TEX_DIR = os.path.abspath(TEX_DIR)
P = 'SLX_A350_'
LAYER = 'Weathering'
GRIME = (0.42, 0.36, 0.29)                   # 污痕全滿時的底色倍率（線性）
SOOT = (0.16, 0.14, 0.13)                    # 煙燻全滿時的底色倍率
# 受熱變色：由前（低溫）到後（高溫）的底色倍率
HEAT = [(0.0, (1.0, 1.0, 1.0)), (0.35, (1.0, 0.87, 0.66)), (0.65, (0.86, 0.62, 0.46)), (0.85, (0.62, 0.50, 0.58)), (1.0, (0.50, 0.55, 0.72))]
COWL_LIP, COWL_END, SLEEVE_END = 7.42, 3.95, 1.83   # 短艙唇口、短艙後緣、反推套筒後緣（y）
WELL_AFT, BELLY_END = -5.4, -14.8            # 主輪艙後緣、機腹整流罩後端（y）

bpy.ops.wm.open_mainfile(filepath=os.path.abspath(SRC))
OBJ = bpy.data.objects


def clamp(v, lo=0.0, hi=1.0):
    return min(hi, max(lo, v))


def smooth(a, b, v):
    t = clamp((v - a) / (b - a))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def ramp(stops, t):
    for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
        if t <= t1:
            return mix(c0, c1, clamp((t - t0) / (t1 - t0)))
    return stops[-1][1]


def streak(u, along, seed):
    """順氣流條紋（0～1）：橫向變化快、沿氣流變化慢。"""
    a = noise.noise(Vector((u * 2.6, along * 0.16, seed)))
    b = noise.noise(Vector((u * 7.0, along * 0.30, seed + 9.0)))
    return clamp(0.42 + 0.75 * a + 0.45 * b)


def paint(name, color):
    """color(世界座標, 材質名) → 底色倍率；左右兩側用 |x| 計算，結果對稱。"""
    ob = OBJ[P + name]
    me = ob.data
    layer = me.color_attributes.new(LAYER, 'BYTE_COLOR', 'CORNER')
    pts = [ob.matrix_world @ v.co for v in me.vertices]
    cache = {}
    for poly in me.polygons:
        mat = me.materials[poly.material_index].name
        for li in poly.loop_indices:
            key = (me.loops[li].vertex_index, mat)
            if key not in cache:
                p = pts[key[0]]
                cache[key] = color(Vector((abs(p.x), p.y, p.z)), mat)
            layer.data[li].color = (*cache[key], 1.0)
    me.color_attributes.active_color = layer
    me.color_attributes.render_color_index = me.color_attributes.find(LAYER)
    lum = [sum(c) / 3 for c in cache.values()]
    print(f'[v29] {name}：底色倍率 {min(lum):.2f}～{max(lum):.2f}')


def nacelle_axis():
    q = [OBJ[f'{P}Engine6_Cowl_R'].matrix_world @ v.co for v in OBJ[f'{P}Engine6_Cowl_R'].data.vertices]
    return tuple((min(p[i] for p in q) + max(p[i] for p in q)) / 2 for i in (0, 2))


CX, CZ = nacelle_axis()


def cowl_color(p, mat):
    if mat in ('M_SLX_DarkDuct', 'M_SLX_ChromeLip'):
        return (1.0, 1.0, 1.0)
    ang = math.atan2(p.z - CZ, p.x - CX)
    low = 0.5 - 0.5 * math.sin(ang)                      # 正下方為 1，正上方為 0
    run = clamp((COWL_LIP - p.y) / (COWL_LIP - SLEEVE_END))
    # 以圓周上的點取樣，±180° 接得起來
    s = streak(2.2 * math.cos(ang) + 5, p.y, 3.0) * 0.5 + streak(2.2 * math.sin(ang) + 5, p.y, 17.0) * 0.5
    dirt = 0.06 * run + run * (0.12 + 0.60 * low ** 1.5) * s
    c = mix((1.0, 1.0, 1.0), GRIME, clamp(dirt))
    soot = 0.55 * (1 - smooth(SLEEVE_END, SLEEVE_END + 1.0, p.y)) * (0.55 + 0.45 * s)
    return mix(c, SOOT, clamp(soot))


def core_color(p, mat):
    if mat == 'M_SLX_DarkDuct':
        return (1.0, 1.0, 1.0)
    ang = math.atan2(p.z - CZ, p.x - CX)
    s = streak(3 * math.cos(ang) + 2, p.y, 31.0) * 0.5 + streak(3 * math.sin(ang) + 2, p.y, 43.0) * 0.5
    if mat == 'M_SLX_Titanium':
        t = clamp((3.1 - p.y) / 1.9 + (s - 0.45) * 0.30)
        c = ramp(HEAT, t)
        return mix(c, SOOT, 0.45 * smooth(0.9, -0.2, p.y) if p.y < 0.9 else 0.0)
    return mix((1.0, 1.0, 1.0), GRIME, clamp(smooth(5.8, 3.1, p.y) * (0.15 + 0.35 * s)) if p.y < 5.8 else 0.0)


def pylon_color(p, mat):
    aft = 1 - smooth(0.0, 3.2, p.y)
    low = 1 - smooth(4.35, 5.0, p.z)
    s = streak(p.z * 2, p.y, 57.0)
    return mix((1.0, 1.0, 1.0), SOOT, clamp(aft * (0.12 + 0.45 * low) * (0.5 + 0.5 * s)))


def belly_color(p, mat):
    if mat in ('M_SLX_WingGrey', 'M_SLX_DarkDuct'):
        return (1.0, 1.0, 1.0)
    s = streak(p.x * 1.5, p.y, 71.0)
    under = 1 - smooth(2.0, 3.2, p.z)                    # 只有朝下的部分明顯
    base = 0.10 + 0.22 * s
    behind = max(0.0, WELL_AFT - p.y)
    wake = 0.0
    if behind > 0:                                       # 主輪艙後方：輪胎帶起的髒污往後變淡
        lane = smooth(0.4, 1.1, p.x) * (1 - smooth(2.2, 3.2, p.x))
        wake = 0.62 * lane * smooth(0.0, 0.5, behind) * math.exp(-behind / 4.5) * (0.35 + 0.65 * s)
    ends = smooth(BELLY_END, BELLY_END + 3, p.y) * (1 - smooth(-BELLY_END - 4, -BELLY_END, p.y))
    return mix((1.0, 1.0, 1.0), GRIME, clamp((base + wake) * under * ends))


# ---------------------------------------------------------------------------
# 艙門顏色
# ---------------------------------------------------------------------------
gold = bpy.data.materials['M_SLX_EarthGold']
for name in ('MainDoor_L', 'MainDoor_R', 'NoseDoor_L', 'NoseDoor_R'):
    slots = OBJ[P + name].data.materials
    k = [m.name for m in slots].index('M_SLX_PearlWhite')
    slots[k] = gold

for side in 'LR':
    paint(f'Engine6_Cowl_{side}', cowl_color)
    paint(f'Engine6_Sleeve_{side}', cowl_color)
    paint(f'Engine6_Core_{side}', core_color)
    paint(f'Engine6_Pylon_{side}', pylon_color)
    paint(f'MainDoor_{side}', belly_color)
paint('Belly_Fairing', belly_color)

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
print('[v29] 完成', DST_BLEND, DST_GLB)
