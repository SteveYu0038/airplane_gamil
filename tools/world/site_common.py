# 世界資料腳本共用：投影、地形取樣、既有設施的範圍與讀取（build_sports_v01.py、build_towers_v01.py 使用）
#
# 內容與 build_facilities_v01.py、build_temples_v01.py 內的同名函式相同；新的腳本由此引用。
import json, math, os, struct, subprocess, tempfile
import numpy as np
from shapely.geometry import Polygon

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
FARM, URBAN, AIRPORT, PORT = 2, 3, 7, 8
TILE_M = 20000.0


def rng_of(*v):
    """依位置產生 0～1 亂數：重跑結果不變"""
    return math.modf(abs(math.sin(sum(a * b for a, b in zip(v, (12.9898, 78.233, 37.719, 9.151)))) * 43758.5453))[0]


def sample(xy):
    """以遊戲本身的地形函式取樣：高度、是否為不放建物的場地、畫面用的地表分類、障礙物頂端允許的最高海拔"""
    with tempfile.TemporaryDirectory() as td:
        a, b = os.path.join(td, 'in.f64'), os.path.join(td, 'out.f64')
        np.asarray(xy, dtype=np.float64).tofile(a)
        subprocess.run(['node', '--import', 'tsx', os.path.join(REPO, 'tools/world/sample_terrain_heights.ts'), a, b, 'cover', 'all'], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        o = np.fromfile(b).reshape(-1, 4)
        return o[:, 0], o[:, 2] > 0.5, o[:, 3].astype(int), o[:, 1]


def frames(layout):
    """(區域, 水平比例, 經緯度轉遊戲座標, 經緯度範圍)：本島 0.5、離島 1:1"""
    mx0, mz0 = 111320 * math.cos(math.radians(24.6)) * 0.5, 55287.0
    out = [('main', 0.5, lambda c: np.column_stack(((c[:, 0] - 121.2328) * mx0, 1380 + (25.0777 - c[:, 1]) * mz0)), (119.95, 21.8, 122.1, 25.4))]
    for r in layout['regions']:
        if r['id'] in ('kinmen', 'penghu'):
            p = r['projection']
            mx, mz = 111320 * math.cos(math.radians(p['anchor_lat'])) * p['horizontal_scale'], 110574 * p['horizontal_scale']
            f = lambda c, p=p, mx=mx, mz=mz: np.column_stack((p['anchor_game_x'] + (c[:, 0] - p['anchor_lon']) * mx, p['anchor_game_z'] + (p['anchor_lat'] - c[:, 1]) * mz))
            out.append((r['id'], p['horizontal_scale'], f, (118.15, 24.35, 118.52, 24.56) if r['id'] == 'kinmen' else (119.35, 23.15, 119.75, 23.85)))
    return out


def rect_at(x, z, w, d, a):
    u, v = np.array([math.cos(a), math.sin(a)]), np.array([-math.sin(a), math.cos(a)])
    return Polygon([np.array([x, z]) + u * w / 2 * i + v * d / 2 * j for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))])


def site_shapes(path):
    """PS01 格式（變電所、發電廠、大型建物、廟宇）的平台、矩形與多邊形"""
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


def station_rings(out):
    """車站的月台、高架大廳與站房範圍（build_stations_v01.py 的輸出）"""
    for st in json.load(open(os.path.join(out, 'stations_v01.json'), encoding='utf-8'))['stations']:
        o = np.array([st['x'], st['z']])
        for v in [q[1:] for q in st['p']] + ([st['h']] if 'h' in st else []):
            e = np.array(v).reshape(-1, 4) / 10
            yield Polygon(np.concatenate((e[:, :2], e[::-1, 2:])) + o).buffer(3)
        for _, *v in st.get('b', []):
            yield Polygon(np.array(v).reshape(-1, 2) / 10 + o).buffer(4)


def tiled_shapes(out, folder):
    """分塊資料夾（facilities/v01、temples/v01）內全部設施的範圍"""
    base = os.path.join(out, folder)
    for q in sorted(os.listdir(base)):
        if q.endswith('.bin'):
            yield from site_shapes(os.path.join(base, q))


def facility_items(out):
    """大型建物（facilities/v01）的外形與屋頂高程"""
    base = os.path.join(out, 'facilities/v01')
    for q in sorted(os.listdir(base)):
        if not q.endswith('.bin'):
            continue
        b = open(os.path.join(base, q), 'rb').read()
        n_pad, n_item, n_ring = struct.unpack_from('<III', b, 4)
        o = 16
        for _ in range(n_pad):
            n = struct.unpack_from('<H', b, o + 16)[0]
            o += 20 + n * 4 + n + (-n % 4)
        for _ in range(n_item):
            x, z, y, _, _, a, w, d, h, _ = struct.unpack_from('<fffBBHHHHH', b, o)
            yield rect_at(x, z, w / 20, d / 20, a / 65536 * 2 * math.pi), y + h / 20
            o += 24
        for _ in range(n_ring):
            x, z, y, m, h = struct.unpack_from('<fffHH', b, o)
            n = m & 255 if h else m
            if h:
                yield Polygon(np.frombuffer(b, '<i2', n * 2, o + 16).reshape(-1, 2) / 10 + [x, z]).buffer(0), y + h / 20
            o += 16 + n * 4


def read_zones(out):
    """用地範圍（world/zones/v01/）：種類、局部座標、長寬與各環（世界座標）"""
    base = os.path.join(out, 'zones/v01')
    for ix, iz in json.load(open(os.path.join(base, 'manifest.json'), encoding='utf-8'))['tiles']:
        b = open(os.path.join(base, f'z_{ix}_{iz}.bin'), 'rb').read()
        o = 8
        for _ in range(struct.unpack_from('<I', b, 4)[0]):
            k, nr, param, unit = b[o:o + 4]
            x, z, fx, fz = struct.unpack_from('<ffff', b, o + 4)
            a, w, d, seed = struct.unpack_from('<HHHH', b, o + 20)
            o += 28
            size = struct.unpack_from('<%dH' % nr, b, o)
            o += nr * 2 + (nr % 2) * 2
            rings = []
            for m in size:
                rings.append(np.frombuffer(b, '<i2', m * 2, o).reshape(-1, 2) / unit + [x, z])
                o += m * 4
            yield {'k': k, 'param': param / 255, 'seed': seed / 65536, 'x': fx, 'z': fz, 'a': a / 65536 * 2 * math.pi, 'w': w / 10, 'd': d / 10, 'rings': rings}
