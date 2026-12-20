# 自 A350-1000 v01 .blend 匯出機身截面環（a350_v01_fuselage_rings.json），供 a350_shape.Fuselage 使用。
# 用法：python -I export_rings_v01.py <v01 .blend> <輸出 .json>
# 每個 y 站位一環：w＝半寬、zb／zt＝下／上緣高度、pts＝(x, z) 依角度排序（0＝機腹，往左側 x<0 遞增）。
import json
import math
import sys

import bpy

SRC, DST = sys.argv[-2:]
bpy.ops.wm.open_mainfile(filepath=SRC)
o = bpy.data.objects['SLX_A350_Fuselage']
M = o.matrix_world
rings = {}
for v in o.data.vertices:
    p = M @ v.co
    rings.setdefault(round(p.y, 3), []).append((p.x, p.z))
out = []
for y in sorted(rings):
    pts = rings[y]
    if len(pts) < 8:
        continue
    zb = min(p[1] for p in pts)
    zt = max(p[1] for p in pts)
    w = max(abs(p[0]) for p in pts)
    zc = (zb + zt) / 2
    pts = sorted(set((round(p[0], 4), round(p[1], 4)) for p in pts),
                 key=lambda p: (math.atan2(-p[0], -(p[1] - zc))) % (2 * math.pi))
    out.append({'y': y, 'w': w, 'zb': zb, 'zt': zt, 'pts': pts})
with open(DST, 'w') as f:
    json.dump(out, f)
print(f'{len(out)} 環：y {out[0]["y"]} ～ {out[-1]["y"]}')
