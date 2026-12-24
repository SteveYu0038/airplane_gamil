# 讀取整理後的本島軌道（world/roads/v07，build_railway_v01.py 的輸出），供建物、港區設施等避讓使用
import json, os, struct
import numpy as np
import shapely

# 類別 → 路基寬（m），與 src/scene/roads/roadTiles.ts 的 KIND_STYLE 相同
RAIL_W = {10: 5, 11: 4.4, 12: 9.4, 13: 8.4, 14: 11, 15: 5, 16: 5.8, 17: 9.4}


def railways(world, bridges=True):
    """(路基寬, 線)：遊戲座標；bridges 為 False 時略過橋梁與高架"""
    folder = os.path.join(world, 'roads', 'v07')
    M = json.load(open(os.path.join(folder, 'manifest.json'), encoding='utf-8'))
    for key in M['tiles']:
        o0 = [M[k] + (int(i) + .5) * M['tile_size_m'] for k, i in zip(('origin_x', 'origin_z'), key.split('_'))]
        b = open(os.path.join(folder, f'r_{key}.bin'), 'rb').read()
        o = 16
        for _ in range(struct.unpack_from('<I', b, 4)[0]):
            k, m = b[o], struct.unpack_from('<H', b, o + 2)[0]
            if (k & 0x7f) in RAIL_W and m > 1 and (bridges or not k & 0x80):
                yield RAIL_W[k & 0x7f], shapely.linestrings(o0 + np.frombuffer(b, '<i2', m * 2, o + 4).reshape(-1, 2) * M['unit_m'])
            o += 4 + m * 4 + ((m * 2 + (2 if m % 2 else 0)) if k & 0x80 else 0)
