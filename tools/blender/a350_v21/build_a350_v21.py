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
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fuselage_layout_v21 import NUM_LAYOUT, fuselage_panels, fuselage_streaks  # noqa: E402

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
# 1. 機身貼圖（面板線與髒污的配置在 fuselage_layout_v21.py）
# ---------------------------------------------------------------------------
fus = S.Fuselage(os.path.join(TOOLS, 'a350_v02', 'data', 'a350_v01_fuselage_rings.json'))
print('[v21] 產生機身貼圖…')
fonts = {
    'latin600': T.font(os.path.join(FONT_DIR, 'CormorantGaramond-600.ttf'), 220),
    'latin700': T.font(os.path.join(FONT_DIR, 'CormorantGaramond-700.ttf'), 260),
    'serif_latin': T.font(os.path.join(FONT_DIR, 'NotoSerifTC-latin-600.ttf'), 160),
    'zh700': T.font(os.path.join(FONT_DIR, 'NotoSerifTC-700.ttf'), 200),
}
tmp = tempfile.mkdtemp(prefix='a350v21_')
T.make_fuselage(fus, V01_FUSELAGE, fonts, tmp, layout={'num': NUM_LAYOUT}, tag='v21',
                panels=fuselage_panels(), wear={'streaks': fuselage_streaks(fus), 'rough': 0.03})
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
