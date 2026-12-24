# 讀取整理後的本島道路與軌道（world/roads/v07，build_railway_v01.py 的輸出），供車站、建物、港區設施等避讓使用
import json, os, struct
import numpy as np
import shapely

# 類別 → 路面或路基寬（m），與 src/scene/roads/roadTiles.ts 的 KIND_STYLE 相同
ROAD_W = {1: 11, 2: 10, 3: 10, 4: 8, 5: 6.5, 6: 4.5, 7: 4}
RAIL_W = {10: 5, 11: 4.4, 12: 9.4, 13: 8.4, 14: 11, 15: 5, 16: 5.8, 17: 9.4}


def tile_lines(world, kinds):
    """(類別, 是否為橋, 線)：遊戲座標，只取 kinds 內的類別"""
    folder = os.path.join(world, 'roads', 'v07')
    M = json.load(open(os.path.join(folder, 'manifest.json'), encoding='utf-8'))
    for key in M['tiles']:
        o0 = [M[k] + (int(i) + .5) * M['tile_size_m'] for k, i in zip(('origin_x', 'origin_z'), key.split('_'))]
        b = open(os.path.join(folder, f'r_{key}.bin'), 'rb').read()
        o = 16
        for _ in range(struct.unpack_from('<I', b, 4)[0]):
            k, m = b[o], struct.unpack_from('<H', b, o + 2)[0]
            if (k & 0x7f) in kinds and m > 1:
                yield k & 0x7f, k > 0x7f, shapely.linestrings(o0 + np.frombuffer(b, '<i2', m * 2, o + 4).reshape(-1, 2) * M['unit_m'])
            o += 4 + m * 4 + ((m * 2 + (2 if m % 2 else 0)) if k & 0x80 else 0)


def railways(world, bridges=True):
    """(路基寬, 線)；bridges 為 False 時略過橋梁與高架"""
    for k, bridge, line in tile_lines(world, RAIL_W):
        if bridges or not bridge:
            yield RAIL_W[k], line


def ground_roads(world):
    """(路面寬, 線)：平面道路"""
    for k, bridge, line in tile_lines(world, ROAD_W):
        if not bridge:
            yield ROAD_W[k], line
