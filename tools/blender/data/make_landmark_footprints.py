# 地標建築輪廓：由 Overture Maps（只採 OpenStreetMap 來源圖徵）取出各地標周邊的建物與建物分部，
# 換算成以地標錨點為原點的當地公尺座標（x 東、y 北），輸出 landmark_footprints_<區>_osm.json。
# 用法：python3 -I make_landmark_footprints.py <north|south> <parquet 快取資料夾> <輸出 json>
#   快取檔名：<代號>_bldg.parquet、<代號>_part.parquet（theme=buildings，release 2026-12-16.0）
# 資料授權：© OpenStreetMap contributors，ODbL 1.0
import json, math, sys, warnings
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Point
from shapely.ops import transform
warnings.filterwarnings('ignore')

# 代號：(錨點經度, 錨點緯度, [(取用名稱, 圖層, 篩選)])；篩選可為建物名稱，或（x, y）＝含此點且面積最大的圖徵
SITES = {
    'north': {
        'grandhotel': (121.5262, 25.0786, [('main', 'bldg', '主樓'), ('rear', 'bldg', '後棟'), ('club', 'bldg', '美商俱樂部')]),
        'president': (121.5119, 25.0400, [('main', 'bldg', '中華民國總統府')]),
        'dome': (121.5600, 25.0430, [('hall', 'bldg', '臺北大巨蛋'), ('dome', 'part', (-45, -69)), ('mall', 'part', (-165, -21)), ('cinema', 'part', (-158, 159)),
                                     ('factory', 'bldg', '製菸工廠'), ('creative', 'part', (150, 178)), ('sysmh', 'bldg', '國父紀念館')]),
        'miramar': (121.5575, 25.0833, [('mall', 'bldg', '美麗華百樂園')]),
        'arena': (121.5500, 25.0513, [('main', 'bldg', '臺北小巨蛋')]),
        'nanshan': (121.5660, 25.0343, [('tower', 'bldg', '南山廣場'), ('breeze', 'bldg', '微風南山'), ('core', 'part', (118, 10)), ('t101', 'part', (-120, -70))]),
        'shinkong': (121.5152, 25.0460, [('main', 'bldg', '新光人壽保險摩天大樓'), ('mid', 'part', (30, -11)), ('tower', 'part', (11, -7)), ('asia', 'part', (63, -4)), ('station', 'bldg', '臺北車站')]),
        'npm': (121.5485, 25.1024, [('main', 'bldg', '國立故宮博物院正館'), ('second', 'bldg', '第二展覽區'), ('research', 'bldg', '研究大樓')]),
        'tpac': (121.5247, 25.0847, [('main', 'bldg', '臺北表演藝術中心'), ('cube', 'part', (-50, 50)), ('grand', 'part', (-45, 3)), ('globe', 'part', (-10, 55)), ('blue', 'part', (-62, 95))]),
        'lanyang': (121.8325, 24.8690, [('main', 'bldg', '蘭陽博物館')]),
        'cks': (121.5218, 25.0357, [('hall', 'bldg', '中正紀念堂'), ('theater', 'bldg', '國家戲劇院'), ('concert', 'bldg', '國家音樂廳')]),
    },
    # 中南部：第四個值為錨點平移（東, 北；公尺），篩選點仍以平移前的座標表示
    'south': {
        'ntt': (120.6404, 24.1628, [('main', 'bldg', '臺中國家歌劇院')], (12, 14)),
        'buddha': (120.5486, 24.0785, [('hall', 'bldg', '大雄寶殿'), ('wingn1', 'bldg', (17, 33)), ('wings1', 'bldg', (42, -17)), ('wingn2', 'bldg', (69, 56)), ('wings2', 'bldg', (92, 7))], (20, 6)),
        'chungtai2': (120.9446, 24.0091, [('main', 'bldg', '中台禪寺'), ('hall', 'bldg', 'Perfect Illumination Hall')], (-12, 14)),
        'cien': (120.9208, 23.8419, [('tower', 'bldg', '慈恩塔'), ('hall', 'bldg', (0, -70))], (0, 8)),
        'k85': (120.3003, 22.6117, [('main', 'bldg', '高雄八五大樓'), ('expo', 'bldg', '高雄展覽館')], (-14, -9)),
        'kpop': (120.2870, 22.6185, [('hall', 'bldg', '高雄流行音樂中心-高低塔'), ('reef', 'bldg', '高雄流行音樂中心-礁群'), ('d1', 'bldg', '海豚01館'), ('d2', 'bldg', '海豚02館'), ('d3', 'bldg', '海豚03館'), ('d4', 'bldg', '海豚04館')], (300, -10)),
        'weiwuying': (120.3425, 22.6230, [('main', 'bldg', '衛武營國家藝術文化中心')], (-11, -9)),
        'stadium': (120.2950, 22.7028, [('main', 'bldg', '高雄國家體育場')], (-44, 20)),
        'dragon': (120.2870, 22.6800, [('dragon', 'bldg', '龍塔'), ('tiger', 'bldg', '虎塔')], (562, 53)),
        'fgs': (120.4405, 22.7540, [('main', 'bldg', '本館'), ('statue', 'bldg', '佛光大佛'), ('deck', 'bldg', '大佛平台'), ('front', 'bldg', '禮敬大廳'), *[(f'p{i}', 'bldg', n) for i, n in enumerate(['一教塔', '二眾塔', '三好塔', '四給塔', '五和塔', '六度塔', '七誡塔', '八道塔'], 1)],
                                    ('s1', 'bldg', '文殊塔'), ('s2', 'bldg', '觀音塔'), ('s3', 'bldg', '普賢塔'), ('s4', 'bldg', '地藏塔')], (170, 310)),
        'chimei': (120.2265, 22.9346, [('main', 'bldg', '奇美博物館')], (-21, -23)),
        'chihkan': (120.2025, 22.9975, [('haishen', 'bldg', '海神廟'), ('wenchang', 'bldg', '文昌閣'), ('gate', 'bldg', (14, -36))], (12, 0)),
        'anping': (120.1605, 23.0015, [('base', 'bldg', (80, 5)), ('house', 'bldg', '安平古堡文物陳列館')], (43, 5)),
        'eluanbi': (120.8524, 21.9022, [('tower', 'bldg', '鵝鑾鼻燈塔'), ('b1', 'bldg', (43, 0)), ('b2', 'bldg', (13, -22)), ('b3', 'bldg', (38, -19))], (27, 4)),
        'juguang': (118.3195, 24.4265, [('main', 'bldg', '莒光樓')], (-46, -167)),
    },
}

def ring(r): return [[round(x, 1), round(y, 1)] for x, y in list(r.coords)[:-1]]

def main(region, cache, out):
    doc = {'source': 'OpenStreetMap contributors (ODbL 1.0), via Overture Maps release 2026-12-16.0; sources.dataset = OpenStreetMap only',
           'frame': 'local metres from anchor: x east, y north', 'sites': {}}
    for key, (lon, lat, want, *shift) in SITES[region].items():
        mx, my = 111320 * math.cos(math.radians(lat)), 110574
        if shift:                                                       # 錨點移到建物中心
            (dx, dy), = shift; lon, lat = round(lon + dx / mx, 6), round(lat + dy / my, 6)
            want = [(n, l, s if isinstance(s, str) else (s[0] - dx, s[1] - dy)) for n, l, s in want]
        feats = {}
        for layer in ('bldg', 'part'):
            fs = []
            for r in pq.read_table(f'{cache}/{key}_{layer}.parquet').to_pylist():
                if any(s['dataset'] != 'OpenStreetMap' for s in r['sources']): continue
                g = transform(lambda x, y, z=None: ((x - lon) * mx, (y - lat) * my), wkb.loads(r['geometry']))
                names = r.get('names') or {}
                for p in (g.geoms if g.geom_type == 'MultiPolygon' else [g]):
                    fs.append((names.get('primary'), p, r.get('height'), r.get('num_floors')))
            feats[layer] = fs
        site = {'lon': lon, 'lat': lat, 'parts': {}}
        for name, layer, sel in want:
            if isinstance(sel, str): c = [f for f in feats[layer] if f[0] == sel]
            else: c = [f for f in feats[layer] if f[1].buffer(0.5).contains(Point(sel))]
            if not c: print('缺', key, name); continue
            c.sort(key=lambda f: -f[1].area)
            items = c if isinstance(sel, str) else c[:1]
            site['parts'][name] = [{'outer': ring(p.simplify(0.25).exterior), **({'holes': [ring(h) for h in p.simplify(0.25).interiors]} if p.interiors else {}),
                                    **({'h': h} if h else {}), **({'floors': fl} if fl else {})} for _, p, h, fl in items]
        doc['sites'][key] = site
        print(key, lon, lat, {k: (len(v), round(sum(len(q['outer']) for q in v))) for k, v in site['parts'].items()})
    json.dump(doc, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

if __name__ == '__main__': main(*sys.argv[1:4])
