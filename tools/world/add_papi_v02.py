# world_layout v01 → v02：新增唯讀 papi 陣列（每個進場端一筆；與遊戲優化工作串 2026-11-29 定案的介面）
# 位置依 ICAO 一般配置的暫定值（需驗證）：距跑道頭 300 m、位於落地方向左側、第一盞距跑道邊 15 m、燈距 9 m
import json, math, sys
src, dst = sys.argv[1], sys.argv[2]
L = json.load(open(src, encoding='utf-8'))
DESIG = {'main': ('36', '18'), 'songshan': ('10', '28'), 'hualien': ('03', '21')}
papi = []
for a in L['airports']:
    fwd_rwy, rev_rwy = DESIG[a['id']]
    for rwy, hdg in ((fwd_rwy, a['heading_deg']), (rev_rwy, (a['heading_deg'] + 180) % 360)):
        t = math.radians(hdg)
        fx, fz = math.sin(t), -math.cos(t)              # 落地方向（遊戲座標：+X 東、-Z 北）
        lx, lz = fz, -fx                                  # 落地方向的左側
        thr_x = a['x'] - fx * a['length_m'] / 2           # 進場端跑道頭
        thr_z = a['z'] - fz * a['length_m'] / 2
        bx, bz = thr_x + fx * 300, thr_z + fz * 300
        units = []
        for i in range(4):                                # id 1 = 最外側、4 = 最靠跑道
            off = a['width_m'] / 2 + 15 + (3 - i) * 9
            units.append({'id': i + 1, 'x': round(bx + lx * off, 2), 'z': round(bz + lz * off, 2)})
        mid = units[1]
        papi.append({'airport': a['id'], 'runway': rwy, 'x': round((units[1]['x'] + units[2]['x']) / 2, 2),
                     'z': round((units[1]['z'] + units[2]['z']) / 2, 2), 'y': round(a['elevation_m'] + 0.5, 2),
                     'approach_heading_deg': round(hdg, 1), 'glide_deg': 3.0, 'units': units})
L['version'] = 'world_v02'
L['papi'] = papi
L['papi_note'] = '位置為 ICAO 一般配置的暫定值（需驗證）；物件名稱 APT_<機場>_PAPI_<跑道>_<1-4>'
json.dump(L, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('papi', len(papi))
