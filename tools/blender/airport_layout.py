"""機場場站配置的共用載入：OpenStreetMap 資料（airport_layout_*_osm.json）＋陸側整理結果（airport_landside.json）。
Blender 建模、圍界規劃與陸側配置都由這裡取得同一份道路、停車場與建物。純 Python，不需要 Blender。
"""
import json, os

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
LANDSIDE = os.path.join(DATA, 'airport_landside.json')
CODES = ('main', 'songshan', 'hualien', 'kinmen', 'kaohsiung', 'penghu')


def read(name):
    with open(os.path.join(DATA, name), encoding='utf-8') as f:
        return json.load(f)


def osm(apt):
    """OpenStreetMap 原始配置（建物加上 src＝原始序號）"""
    d = read('airport_layout_main_osm.json')['main'] if apt == 'main' else read('airport_layout_regional_osm.json')[apt]
    for i, b in enumerate(d['buildings']):
        b['src'] = i
    return d


def load(apt):
    """場站配置：場外道路、建物與停車場已移除，斷頭道路已接好，並加入推估的航廈前車道（tools/world/build_airport_landside.py）"""
    d, e = osm(apt), read('airport_landside.json')[apt]
    drop, over = set(e['drop_buildings']), set(e['overhead'])
    d['roads'], d['parking'], d['ramps'], d['decks'] = e['roads'], e['parking'], e['ramps'], e['decks']
    d['buildings'] = [dict(b, overhead=b['src'] in over) for b in d['buildings'] if b['src'] not in drop]
    return d


def terminals(apt, d):
    """航廈輪廓（多邊形頂點清單）"""
    b = d['buildings']
    named = lambda *s: [q['poly'] for q in b if q['name'] and any(k in q['name'] for k in s)]
    if apt == 'main':
        return [q['poly'] for q in b if q['src'] in (0, 1, 2)] + named('五樓北', '五樓南')
    if apt in ('songshan', 'hualien'):
        o = read('airport_layout_osm.json')[apt]
        return [o['T1_main'], o['T2']] if apt == 'songshan' else [o['terminal']]
    return named({'kinmen': '航站大廈', 'kaohsiung': '航廈', 'penghu': '澎湖航空站'}[apt])
