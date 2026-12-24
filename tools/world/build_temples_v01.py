#!/usr/bin/env python3
# 各地廟宇、佛寺、祠堂、教堂與清真寺（world/temples/v01/）
#
# 來源：Overture Maps Foundation（release 2026-12-16.0）buildings/building，內容為下列兩個來源：
#       OpenStreetMap（ODbL-1.0，© OpenStreetMap contributors）與
#       Shi 等人（2023）「A first high-quality vector data of buildings in East Asian countries based on a comprehensive
#       large-scale mapping framework」，Zenodo，doi:10.5281/zenodo.8174931（CC BY 4.0）。
#
# 用法（在 repo 根目錄執行，需先安裝 node 套件；須在 build_facilities_v01.py 之後執行）：
#   python3 -I tools/world/build_temples_v01.py <religious.parquet> <public/world> <roads.parquet>…
#   religious.parquet：欄位 class, subtype, geometry, height, num_floors, names；宗教類別或名稱為宮、廟、寺、殿、祠、堂、教會等的建物
#
# 內容：
#   1. 位置與大小取自來源輪廓的外接矩形。水平比例為 0.5 的本島，依周圍空地放大到實際尺寸的 0.5～0.9 倍。
#      同一座廟的三川殿、正殿、廂房在圖資中常各畫一棟，相鄰且能合成緊湊矩形者併為一座。
#      坡度太大或壓到道路時，移到附近較平坦的空地。
#   2. 類型（廟宇、佛寺、祠堂、教堂、清真寺、寶塔等）依標示與名稱判斷；正面朝向、樓層、高度為推估（需驗證）。
#   3. 正面有空地時加上廟埕、金爐與牌樓；土地公廟旁加上大樹。這些都是推估，不代表實際配置。
#   4. 建案名稱帶「宮、堂」的住宅大樓、里民會堂與店家不放；納骨堂以加中式屋頂的樓房表示。
import ast, json, math, os, re, struct, subprocess, sys, tempfile
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.geometry import Polygon

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rail_lines import railways  # noqa: E402

BLD, OUT, *ROADS = sys.argv[1:]
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
DEST = os.path.join(OUT, 'temples/v01')
L = json.load(open(os.path.join(OUT, 'world_layout_v18.json'), encoding='utf-8'))
URBAN, PORT = 3, 8
TILE_M = 20000.0
ROAD_GAP_M = 1.0
# 種類代碼與 src/scene/temple/templeData.ts 的 TempleKind 一致
SHRINE, SMALL, MEDIUM, GREAT, TIERED, ZEN, ZENBLOCK, CLAN, PAGODA, ANNEX, CHURCH, CHAPELBLOCK, MOSQUE, BELFRY, PLAZA, FURNACE, GATE, STAGE, TREE = range(60, 79)
NAMES = {SHRINE: '小祠', SMALL: '單殿廟宇', MEDIUM: '兩殿廟宇', GREAT: '大型廟宇', TIERED: '樓閣式廟宇', ZEN: '佛寺殿宇', ZENBLOCK: '佛寺樓房', CLAN: '祠堂', PAGODA: '寶塔', ANNEX: '附屬樓房', CHURCH: '教堂', CHAPELBLOCK: '教會大樓', MOSQUE: '清真寺', BELFRY: '鐘鼓樓', PLAZA: '廟埕', FURNACE: '金爐', GATE: '牌樓', STAGE: '戲臺', TREE: '大樹'}

RE_CHURCH = re.compile('教會|教堂|天主|主教座堂|基督|聖母|禮拜|浸信|長老會|靈糧|召會|耶穌|聖.{0,4}堂$|[Cc]hurch|CHURCH|[Cc]hapel|[Cc]athedral')
RE_MOSQUE = re.compile('清真')
RE_CLAN = re.compile('宗祠|家廟|家祠|祖祠|祖廟|公祠堂|宗親|氏.{0,2}祠|.家祠|祠堂')
RE_PAGODA = re.compile('寶塔|舍利塔|靈骨塔|佛塔|魁星塔|文昌塔|字塔|龍鳳塔|塔$')
RE_ZEN = re.compile('寺|禪|佛|精舍|講堂|蓮社|庵|大雄|藏經|菩提|淨苑|道場|慈濟|靜思|般若|地藏|彌陀|觀音殿|圓通|玉佛|僧')
# 名稱有「寺」但屬閩南式廟宇者
RE_FOLK = re.compile('龍山寺|湧蓮寺|城隍|媽祖|天后|慈惠堂|王爺|祖師|代天府|孔廟|孔子|文廟|武廟|關帝|三山國王|開臺|開台|開基|土地|福德|伯公|百姓|有應|萬應|萬善|大眾|義民|保安')
RE_SHRINE = re.compile('福德|土地|伯公|有應|萬應|萬善|百姓公|大眾|石頭公|大樹公|石敢當|小祠|小廟|將軍|姑娘|樹王')
RE_ANNEX = re.compile('辦公|香客|客房|會館|圖書|大樓|活動中心|齋堂|齋樓|寮|餐廳|文物|文化|廂房|宿舍|教室|服務|行政|會議|展覽|紀念館|廚房|倉庫|停車|廁|洗手|幼|學院|安養|圖資|販賣|便利')
RE_FURNACE = re.compile('金爐|金亭|惜字|敬字|聖蹟亭|字亭')
RE_GATE = re.compile('牌樓|山門|牌坊')
RE_STAGE = re.compile('戲臺|戲台|舞臺|舞台')
RE_BELFRY = re.compile('鐘樓|鼓樓|鐘鼓')
# 名稱為「堂、殿、祠」但不是宗教建築
RE_SKIP = re.compile('禮堂|育樂堂|中正堂|中山堂|中興堂|軍|文具|學堂|武德殿|紀念堂|國父|餐|食堂|澡堂|咖啡|書店|藥|醫院|診所|天堂|藝術殿堂|部落聚會所|原民聚會所|集會所|紙教堂|婚紗|飯店|酒店|民宿|旅館|湯屋|溫泉|影城|百貨|公寓|華廈|社區|停車|車站|神社|舊址|遺址|遺跡|預定|施工|興建中|地下|民會堂|大會堂|公會堂|集會堂|演藝堂|名人堂|燒肉|茶堂|檳榔|台文講堂|勝博殿')
# 住宅大樓、商場的建案名稱
RE_ESTATE = re.compile('名宮|儷宮|漢宮|東宮|金宮|皇宮|白宮|羅浮|凡爾賽|白金漢|巴黎|武昌宮|鵝房|泮宮|宮殿$')
# 沒有宗教類別、名稱為「某某堂」者，只收下列幾類，其餘多半是會堂、店家或校舍
RE_HALL = re.compile('佛|慈惠|觀音|觀佛|般若|菩提|精舍|靜思|祠堂|媽祖|萬善|萬姓|福德|靈堂|善堂|妙法|禪堂|孔子堂|慈雲|慈航|慈善|齋堂|聖母|天主|基督|禮拜|靈糧|無主|百姓|城隍|群靈|葉道高|宣講')
# 以郡望為名的宗族祠堂
RE_HOUSE = re.compile('(江夏|清河|西河|隴西|彭城|太原|渤海|高平|河東|濟陽|濟南|延陵|弘農|穎川|潁川|高陽|廬江|吳興|汾陽|聚星|如邑|河南|滎陽|天水|南陽|安定|京兆|范陽|琅琊|(?<!媽)祖)堂$|芳山堂')
# 納骨堂與紀念堂：樓房加中式屋頂
RE_URN = re.compile('納骨|懷恩|懷德|懷親|懷遠|懷賢|懷宗|孝思|追思|追遠|慈恩堂|思親|永思|永懷|親寧|普覺')
SCHOOL = {'school', 'university', 'college', 'kindergarten', 'dormitory', 'hospital', 'stadium', 'library', 'train_station', 'transportation', 'roof', 'houseboat', 'post_office'}
HOME = {'apartments', 'residential', 'house', 'terrace', 'semi', 'detached', 'retail', 'commercial', 'industrial', 'hotel', 'garage', 'government'}
FLATS = {'apartments', 'commercial', 'hotel', 'retail', 'office'}
HOLY = {'temple', 'church', 'mosque', 'monastery', 'shrine', 'chapel', 'cathedral', 'religious', 'wayside_shrine', 'presbytery', 'synagogue'}

rng_of = lambda x, z, k=0: (math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453) % 1.0


def sample(xy):
    """以遊戲本身的地形函式取樣：高度、是否為不放建物的場地、畫面用的地表分類、障礙物頂端允許的最高海拔"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover', 'all'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        o = np.fromfile(b).reshape(-1, 4)
        return o[:, 0], o[:, 2] > 0.5, o[:, 3].astype(int), o[:, 1]


# ---- 投影（與 build_facilities_v01.py 相同） ----
MX, MZ = 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0
FRAMES = [('main', 0.5, lambda c: np.column_stack(((c[:, 0] - 121.2328) * MX, 1380 + (25.0777 - c[:, 1]) * MZ)), (119.95, 21.8, 122.1, 25.4))]
for r in L['regions']:
    if r['id'] in ('kinmen', 'penghu'):
        p = r['projection']
        mx, mz = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale']
        f = lambda c, p=p, mx=mx, mz=mz: np.column_stack((p['anchor_game_x'] + (c[:, 0] - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - c[:, 1]) * mz))
        FRAMES.append((r['id'], p['horizontal_scale'], f, (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))

tree = ast.parse(open(os.path.join(REPO, 'tools/world/find_quays_v01.py'), encoding='utf-8').read())
ROAD_W = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') == 'ROAD_W')


def rect_at(x, z, w, d, a):
    u, v = np.array([math.cos(a), math.sin(a)]), np.array([-math.sin(a), math.cos(a)])
    return Polygon([np.array([x, z]) + u * w / 2 * i + v * d / 2 * j for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))])


def site_shapes(path):
    """PS01 格式（變電所、發電廠、大型建物）的平台、矩形與多邊形"""
    b = open(path, 'rb').read()
    n_pad, n_item, n_ring = struct.unpack_from('<III', b, 4)
    o = 16
    ring = lambda at, n, x, z: Polygon(np.frombuffer(b, '<i2', n * 2, at).reshape(-1, 2) / 10 + [x, z]).buffer(0)
    for _ in range(n_pad):
        x, z, _, _, n, _ = struct.unpack_from('<ffffHH', b, o)
        yield ring(o + 20, n, x, z)
        o += 20 + n * 4 + n + (-n % 4)
    for _ in range(n_item):
        x, z, _, _, _, a, w, d, _, _ = struct.unpack_from('<fffBBHHHHH', b, o)
        yield rect_at(x, z, w / 20, d / 20, a / 65536 * 2 * math.pi)
        o += 24
    for _ in range(n_ring):
        x, z, _, m, h = struct.unpack_from('<fffHH', b, o)
        n = m & 255 if h else m
        if h:
            yield ring(o + 16, n, x, z)
        o += 16 + n * 4


def station_rings():
    """車站的月台、高架大廳與站房範圍（build_stations_v01.py 的輸出）"""
    for st in json.load(open(os.path.join(OUT, 'stations_v01.json'), encoding='utf-8'))['stations']:
        o = np.array([st['x'], st['z']])
        for v in [q[1:] for q in st['p']] + ([st['h']] if 'h' in st else []):
            e = np.array(v).reshape(-1, 4) / 10
            yield Polygon(np.concatenate((e[:, :2], e[::-1, 2:])) + o).buffer(3)
        for _, *v in st.get('b', []):
            yield Polygon(np.array(v).reshape(-1, 2) / 10 + o).buffer(4)


# ---- 讀取與分類 ----
t = pq.read_table(BLD, columns=['class', 'subtype', 'geometry', 'height', 'num_floors', 'names'])
raw = shapely.from_wkb(t.column('geometry').to_numpy(zero_copy_only=False))
cls = [c or '' for c in t.column('class').to_pylist()]
sub = [c or '' for c in t.column('subtype').to_pylist()]
name = [(n or {}).get('primary') or '' for n in t.column('names').to_pylist()]
high = np.nan_to_num(t.column('height').to_numpy(zero_copy_only=False).astype(float))
floors = np.nan_to_num(t.column('num_floors').to_numpy(zero_copy_only=False).astype(float))
lonlat = shapely.get_coordinates(shapely.centroid(raw))
KX, KY = 111320 * math.cos(math.radians(24.0)), 110700.0
flat = shapely.transform(raw, lambda c: c * [KX, KY])
area = shapely.area(flat)


def classify(i):
    """回傳種類；None＝不放"""
    c, n, a = cls[i], name[i], area[i]
    if c in SCHOOL or a < 6 or RE_SKIP.search(n) and c not in ('temple', 'church', 'mosque', 'monastery'):
        return None
    holy = c in HOLY or sub[i] == 'religious'
    if not holy:
        if RE_ESTATE.search(n) or c in FLATS and not re.search('(寺|廟|教會|教堂)$', n):
            return None
        if RE_HOUSE.search(n):
            return CLAN
        if n.endswith('堂') and not RE_HALL.search(n) and not RE_CHURCH.search(n):
            return ANNEX if RE_URN.search(n) else None
        if re.search('聚會所$|會館$|圖書館$', n):
            return None
    church = c in ('church', 'chapel', 'cathedral') or RE_CHURCH.search(n) and not re.search('天主宮|聖母(宮|殿|廟)', n)
    if c in HOME and not (church or RE_CLAN.search(n) or re.search('(宮|廟|寺|福德祠)$', n)):
        return None
    if not holy and not re.search('(宮|廟|寺|殿|祠|堂|塔|壇|庵|巖|岩|精舍|禪院|道院|教會|聚會所)$', n) and not church:
        return None
    if a > 26000:
        return None
    if c == 'mosque' or RE_MOSQUE.search(n):
        return MOSQUE
    if church:
        return CHAPELBLOCK if floors[i] >= 3 or high[i] > 15 or a > 1500 else CHURCH
    for rule, k in ((RE_FURNACE, FURNACE), (RE_GATE, GATE), (RE_STAGE, STAGE), (RE_BELFRY, BELFRY)):
        if rule.search(n):
            return k if a < 400 else ANNEX
    if RE_PAGODA.search(n):
        return PAGODA
    if RE_CLAN.search(n):
        return CLAN
    folk = RE_FOLK.search(n)
    if (RE_ANNEX.search(n) or RE_URN.search(n)) and not re.search('(宮|廟|寺|殿)$', n):
        return ANNEX
    zen = RE_ZEN.search(n) and not folk
    if a < 72 or a < 130 and RE_SHRINE.search(n):
        return SHRINE
    if zen and a > 150:
        return ZENBLOCK if floors[i] >= 3 or high[i] > 14 or a > 1500 else ZEN
    r = rng_of(*(lonlat[i] * 1000), 5)
    if a > 160 and (floors[i] >= 3 or high[i] > 13):
        return TIERED
    if a < 230:
        return SMALL
    if a < 700:
        # 市區常見兩、三層的樓房式廟宇
        return TIERED if r < 0.16 else MEDIUM
    return TIERED if r < 0.13 else GREAT


kind = np.array([-1 if (k := classify(i)) is None else k for i in range(len(raw))])
print('分類：', '、'.join(f'{n} {(kind == k).sum()}' for k, n in NAMES.items() if (kind == k).any()), flush=True)


def merge_halls():
    """圖資常把一座廟的三川殿、正殿、廂房各畫一棟：相鄰且能合成緊湊矩形（中間可有天井）者併為一座"""
    n_group = n_part = 0
    centre = shapely.get_coordinates(shapely.centroid(flat))
    for family, gap, yard, fill in (((SMALL, MEDIUM, GREAT, TIERED, SHRINE), 8.0, 5.0, 0.62), ((ZEN,), 1.2, 0.0, 0.72)):
        idx = np.nonzero(np.isin(kind, family) & (floors < 3) & (high <= 13) & (area > 25) & (area < 9000))[0]
        idx = idx[np.argsort(-area[idx])]
        geo = shapely.make_valid(flat[idx])
        tree = STRtree(geo)
        used = np.zeros(len(idx), bool)
        for n in range(len(idx)):
            if used[n]:
                continue
            used[n] = True
            part, whole, box = [n], geo[n], shapely.oriented_envelope(geo[n])
            queue = sorted((q for q in tree.query(whole, predicate='dwithin', distance=gap) if not used[q]), key=lambda q: -area[idx[q]])
            while queue:
                q = queue.pop(0)
                if used[q]:
                    continue
                both = shapely.union(whole, geo[q])
                rect = shapely.oriented_envelope(both)
                side = shapely.get_coordinates(rect)
                long = max(np.hypot(*(side[1] - side[0])), np.hypot(*(side[2] - side[1])))
                if rect.geom_type != 'Polygon' or both.buffer(yard, join_style='mitre').buffer(-yard, join_style='mitre').area < fill * rect.area or long > 120:
                    continue
                used[q] = True
                part.append(q)
                whole, box = both, rect
                queue += [v for v in tree.query(geo[q], predicate='dwithin', distance=gap) if not used[v]]
            if len(part) < 2:
                continue
            i = idx[n]
            flat[i] = box
            raw[i] = shapely.transform(box, lambda c: c / [KX, KY])
            area[i] = box.area
            for q in part[1:]:
                kind[idx[q]] = -1
            if family[0] == SMALL:
                kind[i] = SMALL if area[i] < 230 else MEDIUM if area[i] < 700 else GREAT
            # 主體旁的小型附屬建物併入，留出廟前的空地
            for q in np.nonzero(np.isin(kind, (SHRINE, SMALL, ANNEX, FURNACE, GATE, STAGE)) & (area < area[i] * 0.14))[0] if area[i] > 700 else ():
                if q != i and np.hypot(*(centre[q] - centre[i])) < 160 and shapely.dwithin(flat[q], box, 14):
                    kind[q] = -1
            n_group += 1
            n_part += len(part)
    lonlat[:] = shapely.get_coordinates(shapely.centroid(raw))
    print(f'併成建築群：{n_part} 棟 → {n_group} 座', flush=True)


merge_halls()


def height_of(k, a, r, n_floor, tall, w, d):
    """實際的屋脊高度（公尺）；樓閣式另由樓層推算（需驗證）"""
    if tall > 3 and k in (TIERED, ZENBLOCK, PAGODA, ANNEX, CHAPELBLOCK, MOSQUE, CHURCH):
        return min(tall, 38 if k == TIERED else 70)
    n = max(0, min(n_floor, 12))
    if k == SHRINE:
        return 3.7 + 0.24 * min(w, d) + r * 0.5
    if k == SMALL:
        return 7.4 + r * 1.4
    if k == MEDIUM:
        return 10.5 + min(2.6, a / 260) + r * 1.2
    if k == GREAT:
        return 14 + min(5.0, a / 700) + r * 2
    if k == TIERED:
        # 廟方只占其中幾層的大樓，樓層數不照實際採用
        return 4.6 * (min(n, 6) or (2 + (a > 420) + (a > 1000) + (r > 0.72))) + 8.5
    if k == ZEN:
        return 11 + min(6.0, a / 220) + r * 1.5
    if k == ZENBLOCK:
        return 3.9 * (n or (2 + (a > 1800) + (a > 4000) + (r > 0.6))) + 8.5
    if k == CLAN:
        return 6.6 + min(1.6, a / 500)
    if k == PAGODA:
        return 4.2 * (n or (5 if a < 700 else 4) + (r > 0.5) * 2) + 5
    if k == ANNEX:
        return 3.6 * (n or 1 + (a > 200) + (r > 0.4)) + 2.8
    if k == CHURCH:
        return 8.5 + min(5.0, a / 120) + r * 1.5
    if k == CHAPELBLOCK:
        return 3.6 * (n or 3 + (a > 900) + (r > 0.5)) + 2.5
    if k == MOSQUE:
        return 9 + min(4.0, a / 200)
    return {BELFRY: 11.0, FURNACE: 6.5, GATE: 9.0, STAGE: 8.0}[k]


# ---- 已佔用的範圍 ----
taken = [g for q in ('power_sites_v02.bin', 'power_plants_v01.bin') for g in site_shapes(os.path.join(OUT, q))] + list(station_rings())
fac = os.path.join(OUT, 'facilities/v01')
taken += [g for q in sorted(os.listdir(fac)) if q.endswith('.bin') for g in site_shapes(os.path.join(fac, q))]
taken = np.array([g for g in taken if not g.is_empty])
taken_tree = STRtree(taken)
roads_raw = []
for q in ROADS:
    r = pq.read_table(q, columns=['class', 'geometry'])
    c = np.array([v or '' for v in r.column('class').to_pylist()])
    ok = np.nonzero(np.isin(c, list(ROAD_W)))[0]
    g = shapely.from_wkb(r.column('geometry').to_numpy(zero_copy_only=False)[ok])
    roads_raw.append((np.array([ROAD_W[v] for v in c[ok]]), g, shapely.bounds(g)))
rails = list(railways(OUT))

# 占地範圍內容許的地面高差：低的一側以臺基補平
rise_limit = lambda w, d: min(12.0, max(2.5, 0.42 * min(w, d)))


GRID_N = 9


def ground_grids(cen, reach):
    """各候選位置周圍的地面高度方格（一次取樣），供選位時快速檢查坡度"""
    e = np.linspace(-1, 1, GRID_N)
    off = np.stack(np.meshgrid(e, e), -1).reshape(-1, 2)
    h, no, _, _ = sample((cen[:, None] + off[None] * reach[:, None, None]).reshape(-1, 2))
    return np.where(no, np.nan, h).reshape(-1, GRID_N, GRID_N)


def rise_of(q, grid, c, reach):
    """占地四角與中心的地面高差；含不可建置的場地時為 NaN"""
    p = np.vstack((shapely.get_coordinates(q)[:4], shapely.get_coordinates(q.centroid)))
    u = np.clip((p - c) / reach * 0.5 + 0.5, 0, 1) * (GRID_N - 1)
    i = np.minimum(u.astype(int), GRID_N - 2)
    f = u - i
    x, y = i[:, 0], i[:, 1]
    h = (grid[y, x] * (1 - f[:, 0]) + grid[y, x + 1] * f[:, 0]) * (1 - f[:, 1]) + (grid[y + 1, x] * (1 - f[:, 0]) + grid[y + 1, x + 1] * f[:, 0]) * f[:, 1]
    return h.max() - h.min()


items = []          # (x, z, 種類, 寬, 深, 高, 角度)
paint = {}          # 廟埕 → 所屬廟宇的序號（屋瓦、石材用同一組配色）
host = {}           # 廟埕上的設施 → 所屬廟埕的序號
for fid, scale, proj, bounds in FRAMES:
    inside = (lonlat[:, 0] > bounds[0]) & (lonlat[:, 0] < bounds[2]) & (lonlat[:, 1] > bounds[1]) & (lonlat[:, 1] < bounds[3])
    sel = np.nonzero(inside & (kind >= 0))[0]
    sel = sel[np.argsort(-area[sel])]
    g = shapely.make_valid(shapely.transform(raw[sel], proj))
    cen = shapely.get_coordinates(shapely.centroid(g))
    lo0, bad, cover, _ = sample(cen)
    ok = ~bad & (cover != PORT) & (cover != 0) & (lo0 > 0.5)
    sel_all = sel
    sel, g, cen, cover = sel[ok], g[ok], cen[ok], cover[ok]
    widths, lines = [], []
    for w, rg, b in roads_raw:
        k = (b[:, 2] > bounds[0]) & (b[:, 0] < bounds[2]) & (b[:, 3] > bounds[1]) & (b[:, 1] < bounds[3])
        widths.append(w[k])
        lines.append(shapely.transform(rg[k], proj))
    if scale < 1:
        widths.append(np.array([w for w, _ in rails]))
        lines.append(np.array([v for _, v in rails]))
    widths, lines = np.concatenate(widths), np.concatenate(lines)
    line_tree = STRtree(lines)
    near = [[] for _ in sel]
    for i, j in zip(*line_tree.query(g, predicate='dwithin', distance=90)):
        near[i].append(j)
    near_taken = [[] for _ in sel]
    for i, j in zip(*taken_tree.query(g, predicate='dwithin', distance=90)):
        near_taken[i].append(j)
    reach = np.sqrt(np.minimum(area[sel], 26000)) * scale + 48
    ground = ground_grids(cen, reach)
    placed, grid = [], {}

    def keys_of(p):
        x0, y0, x1, y1 = p.bounds
        return {(a, b) for a in range(int((x0 - 2) // 60), int((x1 + 2) // 60) + 1) for b in range(int((y0 - 2) // 60), int((y1 + 2) // 60) + 1)}

    def hits(p, gap=1.0):
        return any(placed[m].distance(p) < gap for m in {m for q in keys_of(p) for m in grid.get(q, ())})

    def add(p, item):
        for key in keys_of(p):
            grid.setdefault(key, []).append(len(placed))
        placed.append(p)
        items.append(item)

    # 先保留每棟建物縮放後的範圍，放大或加廟埕時不蓋到鄰棟
    foot_tree = STRtree(g)
    first, moved = len(items), 0
    for n, (i, p0) in enumerate(zip(sel, g)):
        k = int(kind[i])
        ev = shapely.oriented_envelope(p0)
        if ev.geom_type != 'Polygon' or p0.area <= 0:
            continue
        c = np.asarray(ev.exterior.coords)[:4]
        e0, e1 = c[1] - c[0], c[2] - c[1]
        s = math.sqrt(min(1.0, p0.area / ev.area))
        w, d = np.hypot(*e0) * s / scale, np.hypot(*e1) * s / scale
        a = math.atan2(e0[1], e0[0])
        m = np.array(ev.centroid.coords[0])
        lanes = shapely.union_all(shapely.buffer(lines[near[n]], widths[near[n]] / 2 + ROAD_GAP_M, cap_style='flat')) if near[n] else Polygon()
        blocked = shapely.union_all(taken[near_taken[n]]) if near_taken[n] else Polygon()
        others = [q for q in foot_tree.query(p0.buffer(45)) if q != n and area[sel[q]] > 5]
        crowd = shapely.union_all(g[others]) if others else Polygon()
        # 過寬或過窄的輪廓：深度限制在寬度的 2.6 倍內
        shape = None
        # 圖資畫的是整個院區時，殿宇本身不超過合理的面寬與進深（公尺，遊戲尺度）
        cap = {GREAT: (44, 64), TIERED: (42, 42), MEDIUM: (30, 34), CHURCH: (26, 44), ANNEX: (48, 48), CLAN: (40, 40)}.get(k)
        if cap:
            top_f = 0.9 if scale < 1 else 1.0
            w, d = (min(w, cap[0] / top_f), min(d, cap[1] / top_f)) if w < d else (min(w, cap[1] / top_f), min(d, cap[0] / top_f))
        too_steep = lambda q, w, d: not rise_of(q, ground[n], cen[n], reach[n]) <= rise_limit(w, d)
        least = 3.0 if k in (SHRINE, FURNACE) else 5.5
        for f in ((0.9, 0.8, 0.7, 0.6, 0.5, 0.42, 0.35) if scale < 1 else (1.0, 0.8, 0.65)):
            # 比平面比例更小的只用在大型建築：街廓縮小而道路維持實際寬度，四周都是路時放不下
            if f < 0.5 and min(w, d) * f < 9:
                break
            gw, gd = max(w * f, least), max(d * f, least)
            q = rect_at(*m, gw, gd, a)
            if too_steep(q, gw, gd):
                continue
            if q.intersects(lanes) or q.intersects(blocked) or q.intersection(crowd).area > 0.02 * q.area or hits(q):
                continue
            shape = q
            break
        if shape is None:
            # 仍壓到道路或坡度太大：移到附近較平坦的空地，大型建築移得較遠、縮得較小
            big = w * d * scale * scale > 220
            for f, far in ((scale, (1.5, 3, 5, 7, 9)), (scale, (13, 18, 24, 32, 42)), (scale * 0.72, (3, 9, 18, 30, 42))) if big else ((scale, (1.5, 3, 5, 7, 9)),):
                gw, gd = max(w * f, least), max(d * f, least)
                for v in far:
                    for th in range(0, 360, 30):
                        q = rect_at(m[0] + v * math.cos(math.radians(th)), m[1] + v * math.sin(math.radians(th)), gw, gd, a)
                        if not (too_steep(q, gw, gd) or q.intersects(lanes) or q.intersects(blocked) or hits(q)):
                            shape = q
                            break
                    if shape is not None:
                        break
                if shape is not None:
                    m = np.array(shape.centroid.coords[0])
                    moved += 1
                    break
        if shape is None:
            if area[i] > 2500:
                print('大型建築無處可放：', name[i], round(area[i]), '道路' if q.intersects(lanes) else '', '其他設施' if q.intersects(blocked) else '', '鄰棟' if hits(q) else '')
            continue
        # 正面：前方空地較深、臨路、朝南或朝西者優先；深度與寬度的比例要合理
        obstacles = [v for v in (lanes, blocked, crowd) if not v.is_empty] + [placed[q] for q in {q for key in keys_of(shape.buffer(36)) for q in grid.get(key, ())}]
        solid = shapely.union_all(obstacles) if obstacles else Polygon()
        best = None
        for t4 in range(4):
            fw, fd = (gw, gd) if t4 % 2 == 0 else (gd, gw)
            # 教堂的門在山牆面
            if k == CHURCH and fw > fd * 1.15:
                continue
            fa = a + t4 * math.pi / 2
            # 正面為局部座標的 -b 方向：(sin, -cos)
            out = np.array([math.sin(fa), -math.cos(fa)])
            side = np.array([math.cos(fa), math.sin(fa)])
            face = m + out * fd / 2
            strip = lambda r0, r1, ww: Polygon([face + side * ww / 2 * i + out * r for i, r in ((-1, r0), (1, r0), (1, r1), (-1, r1))])
            free = 30.0
            if not solid.is_empty:
                hit = strip(0.3, 30.0, fw * 0.8).intersection(solid)
                if not hit.is_empty:
                    free = max(0.0, min(float(np.dot(np.array(v) - face, out)) for v in shapely.get_coordinates(hit)))
            road = 0.0 if lanes.is_empty else max(0.0, 1 - lanes.distance(shapely.Point(face + out * 4)) / 30)
            ratio = fd / fw
            want = 1.3 if k in (GREAT, CHURCH) else 0.9
            score = min(free, 16) / 16 * 1.2 + road * 0.9 + 0.35 * out[1] - 0.12 * out[0] - 1.1 * abs(math.log(ratio / want)) + 0.05 * rng_of(*m, t4)
            if best is None or score > best[0]:
                best = (score, fw, fd, fa, free, out, side, face)
        _, fw, fd, fa, free, out, side, face = best
        if k == GREAT and (fw < 14 or fd < 15):
            k = MEDIUM
        if k == MEDIUM and (fw < 7 or fd < 9):
            k = SMALL
        if k in (TIERED, ZENBLOCK) and min(fw, fd) < 7:
            k = MEDIUM if min(fw, fd) > 6.5 else SMALL
        if k == CLAN and fd > 2.6 * fw:
            k = SMALL
        real = area[i]
        r = rng_of(*m, 7)
        f = gw * gd / max(1.0, w * d)
        h = height_of(k, real, r, floors[i], high[i], w, d) * (0.62 + 0.38 * min(1.0, math.sqrt(f)))
        add(shape, (m[0], m[1], k, fw, fd, h, fa))
        # 廟埕與附屬設施
        plaza = k in (SMALL, MEDIUM, GREAT, TIERED, ZEN, ZENBLOCK, CLAN) and cover[n] != 0
        depth = min(free - 0.6, (0.7 + 0.5 * r) * fd + 3, 28 if k in (GREAT, TIERED, ZENBLOCK) else 15)
        if plaza and depth > 3.5:
            pw = fw + (3.0 if k == SMALL else 5.0)
            for pw in (pw, fw, fw * 0.8):
                pc = face + out * (depth / 2 + 0.15)
                pad = rect_at(*pc, pw, depth, fa)
                if not solid.intersects(pad) and not hits(pad, 0.0):
                    break
            else:
                pad = None
            if pad is not None:
                add(pad, (pc[0], pc[1], PLAZA, pw, depth, 0.2, fa))
                yard = len(items) - 1
                paint[yard] = yard - 1
                if k not in (ZEN, ZENBLOCK, CLAN) and pw > 8 and depth > 5:
                    e = 1 if rng_of(*m, 3) < 0.5 else -1
                    q = face + out * (depth - 2.2 if depth < 12 else depth * 0.55) + side * e * (pw / 2 - 2.0)
                    fh = min(7.5, 3.6 + fw * 0.16)
                    host[len(items)] = yard
                    items.append((q[0], q[1], FURNACE, 1.5 + fw * 0.05, 1.5 + fw * 0.05, fh, fa))
                if k in (GREAT, TIERED, ZENBLOCK) and depth > 15 and pw > 13 and rng_of(*m, 4) < 0.55:
                    q = face + out * (depth - 1.4)
                    host[len(items)] = yard
                    items.append((q[0], q[1], GATE, min(16.0, pw * 0.72), 1.6, 7.0 + r, fa))
                elif k in (GREAT, MEDIUM) and depth > 14 and pw > 12 and rng_of(*m, 6) < 0.3:
                    q = face + out * (depth - 4.0)
                    host[len(items)] = yard
                    items.append((q[0], q[1], STAGE, min(10.0, pw * 0.5), 6.0, 6.4, fa + math.pi))
        # 小祠旁的大樹
        if k == SHRINE and rng_of(*m, 8) < 0.62 or k == SMALL and cover[n] != URBAN and rng_of(*m, 8) < 0.35:
            for e in ((1, 0.5), (-1, 0.5), (1, -0.4), (-1, -0.4)) if r < 0.5 else ((-1, 0.5), (1, 0.5), (-1, -0.4), (1, -0.4)):
                q = m + side * e[0] * (fw / 2 + 3.6) + (-out) * e[1] * fd
                spot = shapely.Point(q).buffer(1.6)
                if not (spot.intersects(solid) or hits(spot, 0.3)):
                    items.append((q[0], q[1], TREE, 3.0, 3.0, 8.0 + r * 5, 0.0))
                    break
    for v in sel_all[~ok]:
        if area[v] > 9000:
            print('大型建築位於不可建置處：', name[v], cls[v], round(area[v]))
    print(fid, '候選', len(sel), '建物與設施', len(items) - first, '移位', moved, flush=True)

# ---- 地面高度：四角與中心；水面、場地內或坡度太大的不放 ----
corner = lambda it, grow=0.0: np.asarray(rect_at(it[0], it[1], it[3] + grow, it[4] + grow, it[6]).exterior.coords)[:4]
pts = np.vstack([np.vstack((corner(it, 0.8), [[it[0], it[1]]])) for it in items])
hh, bad, cv, ceil = sample(pts)
hh, bad, cv, ceil = (v.reshape(-1, 5) for v in (hh, bad, cv, ceil))
lo, top = hh.min(1), hh.max(1)
kept = {}
terrace = set()     # 山坡上以擋土牆撐起、與殿宇同高的廟埕
for n, it in enumerate(items):
    rise = top[n] - lo[n]
    main = kept.get(paint.get(n))
    if main and max(rise, main[2]) > 1.4 and top[n] < main[1] + 0.4 and main[1] - lo[n] < 13 and not (bad[n].any() or lo[n] < 0.5 or (cv[n] == PORT).any()):
        kept[n] = (it, main[1], main[1] - lo[n])
        terrace.add(n)
        continue
    if n in host and host[n] in terrace:
        kept[n] = (it, kept[host[n]][1], 0.0)
        continue
    limit = 1.4 if it[2] == PLAZA else 1.0 if it[2] in (FURNACE, GATE, STAGE) else rise_limit(it[3], it[4])
    if it[3] * it[4] > 1500 and (bad[n].any() or rise > limit or top[n] + it[5] > ceil[n].min()):
        print('大型建築剔除：', NAMES[it[2]], [round(v) for v in it[:2]], f'{it[3]:.0f}x{it[4]:.0f} 高差 {rise:.1f}/{limit:.1f}', bad[n].any(), round(float(ceil[n].min())))
    if bad[n].any() or lo[n] < 0.5 or (cv[n] == PORT).any() or rise > limit or top[n] + it[5] > ceil[n].min():
        continue
    # 廟埕上的設施立在廟埕頂面；廟埕太陡而剔除時一併移除
    if n in host and host[n] not in kept:
        continue
    kept[n] = (it, kept[host[n]][1] if n in host else top[n], rise)

# ---- 分塊寫檔（PS01 格式，見 src/scene/power/siteData.ts；最後一欄為占地範圍內的地面高差） ----
tiles, count = {}, dict.fromkeys(NAMES, 0)
for n, ((x, z, k, w, d, h, a), y, rise) in kept.items():
    main = items[paint.get(host.get(n, n), n)]
    count[k] += 1
    tiles.setdefault((math.floor(x / TILE_M), math.floor(z / TILE_M)), []).append(
        struct.pack('<fffBBHHHHH', x, z, y, k, int(rng_of(main[0], main[1], 9) * 256), round((a % (2 * math.pi)) / (2 * math.pi) * 65536) % 65536, round(w * 20), round(d * 20), round(h * 20), round(rise * 20)))
os.makedirs(DEST, exist_ok=True)
total = 0
for (ix, iz), p in sorted(tiles.items()):
    b = struct.pack('<4sIII', b'PS01', 0, len(p), 0) + b''.join(p)
    total += len(b)
    open(os.path.join(DEST, f't_{ix}_{iz}.bin'), 'wb').write(b)
json.dump({'version': 'v01', 'tileM': TILE_M, 'tiles': [list(k) for k in sorted(tiles)]}, open(os.path.join(DEST, 'manifest.json'), 'w', encoding='utf-8'), separators=(',', ':'))
print(f'以擋土牆撐起的廟埕 {len(terrace)}')
print('、'.join(f'{NAMES[k]} {n}' for k, n in count.items()), '分塊', len(tiles), f'{total / 1024:.0f} KiB，最大 {max(map(lambda p: sum(map(len, p)), tiles.values())) / 1024:.0f} KiB')
