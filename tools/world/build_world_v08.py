# 世界資料 v08（第三輪 V8）：由 v07 複製，依 OpenStreetMap 實際配置更正高雄小港、澎湖馬公的場站側
#   OSM（經 Overture Maps 取得，ODbL 1.0）顯示兩座機場的航廈、停機坪與平行滑行道都在跑道航向右側
#   （高雄在跑道南側、澎湖在跑道東側），v04 起的推估（左側）有誤。
#   - kaohsiung：taxiway_side −1 → +1；taxiway_offset_m 184.7（OSM 平行滑行道中心線距離）；
#                site.cross [−640, 110] → [−110, 1000]（場站壓平範圍改到右側，涵蓋航廈與陸側建物）
#   - penghu：taxiway_side −1 → +1；taxiway_offset_m 182.5 → 243.3；
#             新增 site（cross [−110, 820]、along [−1900, 200]、壓平）：region_penghu_v01 只壓平舊推估的左側，
#             右側航廈與停機坪地形約 21～33 m，不壓平會埋住航廈下層（Codex 審查）。範圍涵蓋 OSM 停機坪與航廈，全為陸地。
#   數值取自 tools/blender/data/airport_layout_south_osm.json 的 parallel_taxiway_cross_m（精度約數公尺，需驗證）。
# 用法：python3 -I tools/world/build_world_v08.py public/world
# 世界資料升版，不原地修改 v07。
import json, os, sys

WORLD = sys.argv[1]
L = json.load(open(os.path.join(WORLD, 'world_layout_v07.json'), encoding='utf-8'))
S = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'blender', 'data', 'airport_layout_south_osm.json'), encoding='utf-8'))
for a in L['airports']:
    if a['id'] == 'kaohsiung':
        a['taxiway_side'] = 1
        a['taxiway_offset_m'] = S['kaohsiung']['parallel_taxiway_cross_m']
        a['site'] = {'cross': [-110, 1000], 'along': a['site']['along'], 'flatten': a['site']['flatten']}
    elif a['id'] == 'penghu':
        a['taxiway_side'] = 1
        a['taxiway_offset_m'] = S['penghu']['parallel_taxiway_cross_m']
        a['site'] = {'cross': [-110, 820], 'along': [-1900, 200], 'flatten': True}
L['version'] = 'world_layout_v08'
L['generated'] = '2026-12-20'
out = os.path.join(WORLD, 'world_layout_v08.json')
json.dump(L, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(out, os.path.getsize(out))
