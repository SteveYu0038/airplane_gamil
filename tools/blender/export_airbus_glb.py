# Blender 客機模型匯出（headless）
# 用法：python -I export_airbus_glb.py <輸入 .blend> <輸出 .glb>（需 bpy 5.3，與模型檔 Blender 版本一致）
# 資產管理規範與資料夾結構見 docs/asset-pipeline.md
# 只修改記憶體中的副本，不會回存 .blend。
import bpy, os, sys
bpy.ops.wm.open_mainfile(filepath=sys.argv[-2])  # 唯讀開啟；腳本結束不存檔
# 貼圖路徑重新指向（模型檔內存的可能是 Mac 絕對路徑），依序搜尋：
#   1. .blend 同層的 textures/（舊結構：工作檔/B/textures/）
#   2. 上一層的 textures/（新結構：物件/<物件>/工作檔/*.blend 對應 物件/<物件>/textures/）
_blend_dir = os.path.dirname(os.path.abspath(sys.argv[-2]))
_tex_dirs = [os.path.join(_blend_dir, 'textures'), os.path.join(os.path.dirname(_blend_dir), 'textures')]
for img in bpy.data.images:
    if img.filepath and not img.packed_file:
        for _tex_dir in _tex_dirs:
            candidate = os.path.join(_tex_dir, os.path.basename(img.filepath))
            if os.path.exists(candidate):
                img.filepath = candidate
                img.reload()
                print('TEXTURE', img.name, img.size[:], candidate)
                break
        else:
            print('TEXTURE_MISSING', img.name, img.filepath)
EXPORTABLE = {'TEX_IMAGE', 'SEPARATE_COLOR', 'SEPARATE_RGB', 'NORMAL_MAP'}
# 移除碰撞凸包（不參與繪製；物理端改用參考點）
for o in list(bpy.data.objects):
    if o.name.startswith('Collider_'):
        bpy.data.objects.remove(o, do_unlink=True)
# 程序化材質（AO、面板縫線以節點計算）無法匯出成 glTF，於匯出副本改設為代表色；
# 細節需由模型端烘焙成貼圖後再匯出
ROUGH = {'M_Rubber_Tire': 0.85, 'M_Engine_AcousticLiner': 0.8}
for m in bpy.data.materials:
    if not m.node_tree: continue
    b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b: continue
    bc = b.inputs['Base Color']
    if bc.is_linked and bc.links[0].from_node.type not in EXPORTABLE:
        mix = m.node_tree.nodes.get('Mix')
        ramp = next((n for n in m.node_tree.nodes if n.type == 'VALTORGB'), None)
        if mix is not None and not mix.inputs[6].is_linked and not mix.inputs[7].is_linked:
            a = mix.inputs[6].default_value; c = mix.inputs[7].default_value
            col = [(a[i] + c[i]) / 2 for i in range(3)] + [1.0]
        elif ramp is not None:
            col = list(ramp.color_ramp.elements[0].color)
        else:
            col = [0.6, 0.6, 0.6, 1.0]
        for lk in list(bc.links): m.node_tree.links.remove(lk)
        bc.default_value = col
        print('BASECOLOR', m.name, [round(x, 3) for x in col])
    r = b.inputs['Roughness']
    if r.is_linked and r.links[0].from_node.type not in EXPORTABLE:
        for lk in list(r.links): m.node_tree.links.remove(lk)
        r.default_value = ROUGH.get(m.name, 0.38 if m.name.startswith('M_Airbus') else 0.5)
mods = {o.name:[m.type for m in o.modifiers] for o in bpy.data.objects if o.modifiers}
print('MODS', mods)
for o in bpy.data.objects:
    o.hide_set(False); o.hide_viewport=False; o.hide_render=False
# v12 起貼圖以原格式（PNG）內嵌：未壓縮 GLB 只作為 optimize.mjs 的輸入，避免先經有損 WebP 再轉 KTX2（法線的面板線會糊）
bpy.ops.export_scene.gltf(
    filepath=sys.argv[-1], export_format='GLB', export_yup=True, export_extras=True,
    export_apply=True, use_selection=False, use_visible=False, export_animations=False,
    export_cameras=False, export_lights=False, export_texcoords=True, export_normals=True,
    export_materials='EXPORT', export_image_format='AUTO')
