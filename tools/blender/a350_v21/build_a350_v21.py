# A350-1000 v21（精細化 F24）：機身貼圖面板線與艙門對齊、輕微髒污。
#
# 用法（需 bpy 5.x 直譯器，或 blender -b --python build_a350_v21.py -- <參數>）：
#   python -I build_a350_v21.py <v20 .blend> <輸出 v21 .blend> <貼圖資料夾> <輸出 .glb> <字型資料夾> <v01 機身底色 PNG>
#
# v02 的機身面板線是在艙門定位前畫的：貼圖裡的貨艙門方框與實際門框差 1～4 m，環狀接縫與縱向接縫也穿過貨艙門。
# v21 重排接縫，避開艙門、客艙窗與文字，移除錯位的貨艙門方框（門縫已由 v20 的 Door_Seams 表現），
# 並在艙門下緣加水痕、整體加低頻粗糙度變化。貼圖尺寸與張數不變，塗裝與文字不變。
# 位置為遊戲用推估（需驗證）。
import os
import shutil
import sys
import tempfile

import bpy

SRC, DST_BLEND, TEX_DIR, DST_GLB, FONT_DIR, V01_FUSELAGE = sys.argv[-6:]
TEX_DIR = os.path.abspath(TEX_DIR)
TOOLS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(TOOLS, 'a350_v02'))
import a350_shape as S  # noqa: E402
import a350_textures as T  # noqa: E402

NUM_LAYOUT = (-21.60, -18.70, 4.45, 5.50)              # 「1000」位置，與 v07 相同
CABIN_DOORS = (25.60, 11.20, -5.80, -22.20)            # 客艙門中心 y（寬 1.06 m、z 4.51～6.45）
CARGO_DOORS = ((17.20, 19.80), (-14.50, -11.90), (-16.35, -15.40))   # 右側貨艙門 y 範圍
# 環狀接縫落在兩扇客艙窗中間
JOINTS = (34.70, 28.80, 24.55, 14.50, 8.42, 1.58, -3.74, -9.06, -17.42, -23.60, -30.80)
T_CROWN, T_LOWER = 0.395, 0.140                        # 縱向接縫：機背兩側（文字上方）、貨艙門中段高度

bpy.ops.wm.open_mainfile(filepath=SRC)
MAT = bpy.data.materials


def swap_images(mat_name, swap):
    m = MAT.get(mat_name)
    if m is None:
        raise SystemExit(f'找不到材質 {mat_name}')
    done = set()
    for node in m.node_tree.nodes:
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
    missing = set(swap) - done
    if missing:
        raise SystemExit(f'{mat_name} 缺少貼圖節點：{sorted(missing)}')


# ---------------------------------------------------------------------------
# 1. 面板線與髒污
# ---------------------------------------------------------------------------
for y in JOINTS:                                       # 接縫不得穿過艙門
    if any(abs(y - c) < 0.60 for c in CABIN_DOORS) or any(a - 0.1 < y < b + 0.1 for a, b in CARGO_DOORS):
        raise SystemExit(f'環狀接縫 y={y} 穿過艙門')
fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
longis = [(T_CROWN, -30.8, 28.8), (1 - T_CROWN, -30.8, 28.8), (0.5, -23.6, 14.5), (T_LOWER, -30.8, 28.8)]
edges = [-30.8]
for a, b in sorted(CARGO_DOORS):                       # 右側下方縱縫在貨艙門處斷開
    edges += [a - 0.06, b + 0.06]
edges.append(28.8)
longis += [(1 - T_LOWER, a, b) for a, b in zip(edges[::2], edges[1::2])]
rects = [
    (29.3, 30.6, 0.975, 1.0), (29.3, 30.6, 0.0, 0.025),        # 電子艙檢修口（機腹）
    (-33.5, -32.6, 0.94, 1.0), (-33.5, -32.6, 0.0, 0.06),      # APU 檢修口
    (24.4, 25.0, 0.10, 0.14),                                  # 地面服務口（左前）
    (-27.8, -27.2, 0.86, 0.90),                                # 地面服務口（右後）
]


def streak(y, z, side, length, width, amp):
    """從高度 z 往下的水痕；length 為沿圓周的長度（公尺，圓周約 18.8 m）。"""
    t = fus.t_at(y, z, side, 1440)
    return (y, t, side * length / 18.8, width, amp)


streaks = []
for side in (-1, 1):
    for c in CABIN_DOORS:
        for dy, ln, amp in ((-0.47, 0.95, 0.13), (0.47, 0.70, 0.10), (-0.15, 0.45, 0.07), (0.22, 0.55, 0.08)):
            streaks.append(streak(c + dy, 4.50, side, ln, 0.045, amp))
for a, b in CARGO_DOORS:
    for f, ln, amp in ((0.03, 0.60, 0.15), (0.38, 0.35, 0.09), (0.97, 0.50, 0.13)):
        streaks.append(streak(a + (b - a) * f, 2.95 if b - a > 2 else 3.05, 1, ln, 0.050, amp))

print('[v21] 產生機身貼圖…')
fonts = {
    'latin600': T.font(os.path.join(FONT_DIR, 'CormorantGaramond-600.ttf'), 220),
    'latin700': T.font(os.path.join(FONT_DIR, 'CormorantGaramond-700.ttf'), 260),
    'serif_latin': T.font(os.path.join(FONT_DIR, 'NotoSerifTC-latin-600.ttf'), 160),
    'zh700': T.font(os.path.join(FONT_DIR, 'NotoSerifTC-700.ttf'), 200),
}
tmp = tempfile.mkdtemp(prefix='a350v21_')
T.make_fuselage(fus, V01_FUSELAGE, fonts, tmp, layout={'num': NUM_LAYOUT}, tag='v21',
                panels={'joints': JOINTS, 'longis': longis, 'rects': rects},
                wear={'streaks': streaks, 'rough': 0.03})
os.makedirs(TEX_DIR, exist_ok=True)
out = {}
for kind in ('BaseColor', 'ORM', 'Normal'):
    name = f'T_SLX_Fuselage_v21_{kind}.png'
    out[kind] = shutil.copyfile(os.path.join(tmp, name), os.path.join(TEX_DIR, name))
shutil.rmtree(tmp, ignore_errors=True)

# ---------------------------------------------------------------------------
# 2. 換上新貼圖
# ---------------------------------------------------------------------------
swap_images('M_SLX_Fuselage_v02', {
    'T_SLX_Fuselage_v07_BaseColor': (out['BaseColor'], False),
    'T_SLX_Fuselage_v07_ORM': (out['ORM'], True),
    'T_SLX_Fuselage_v02_Normal': (out['Normal'], True),
})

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
print('[v21] 完成', DST_BLEND, DST_GLB)
