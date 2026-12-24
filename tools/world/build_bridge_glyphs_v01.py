#!/usr/bin/env python3
# 橋名字形（src/scene/bridges/glyphs.json）：把 Noto Sans TC Bold 的字形輪廓轉成三角面，執行期直接貼在拱門與橋名牌上。
# 只輸出用到的字，不隨遊戲發佈字型檔；授權為 SIL Open Font License 1.1。
#
# 用法（需 bpy）：python3 tools/world/build_bridge_glyphs_v01.py <NotoSansTC_700Bold.ttf> src/scene/bridges/glyphs.json
import json
import sys

import bpy

FONT, OUT = sys.argv[-2:]
TEXT = '澎湖跨海大橋金門'

bpy.ops.wm.read_factory_settings(use_empty=True)
font = bpy.data.fonts.load(FONT)
glyphs = {}
for ch in TEXT:
    curve = bpy.data.curves.new(ch, 'FONT')
    curve.body = ch
    curve.font = font
    curve.size = 1
    curve.resolution_u = 2
    curve.fill_mode = 'FRONT'
    obj = bpy.data.objects.new(ch, curve)
    bpy.context.collection.objects.link(obj)
    mesh = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    mesh.calc_loop_triangles()
    v = [(p.co.x, p.co.y) for p in mesh.vertices]
    x0, x1 = min(p[0] for p in v), max(p[0] for p in v)
    y0, y1 = min(p[1] for p in v), max(p[1] for p in v)
    k = 1 / max(x1 - x0, y1 - y0)
    # 置中，較長的一邊為 1
    pts = [round(q, 3) for p in v for q in ((p[0] - (x0 + x1) / 2) * k, (p[1] - (y0 + y1) / 2) * k)]
    tris = []
    for t in mesh.loop_triangles:
        a, b, c = t.vertices
        area = (v[b][0] - v[a][0]) * (v[c][1] - v[a][1]) - (v[b][1] - v[a][1]) * (v[c][0] - v[a][0])
        if abs(area) < 1e-9:
            continue
        tris += [a, b, c] if area > 0 else [a, c, b]
    glyphs[ch] = {'v': pts, 't': tris}
    print(ch, len(v), len(tris) // 3)

with open(OUT, 'w', encoding='utf-8') as f:
    json.dump({'source': 'Noto Sans TC Bold（SIL OFL 1.1）的字形輪廓，已三角化', 'glyphs': glyphs}, f, ensure_ascii=False, separators=(',', ':'))
