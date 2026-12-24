# A350-1000 v55：座艙內襯改為均勻底色。
#
#   上段內襯：均勻淺灰，皮革粒面由遊戲端 src/scene/cockpitDetail.ts 的法線細紋產生
#   下段內襯：深灰平織，2 像素一格、每個 4 × 4 區塊內容相同
#
# v49 的內襯帶亂數雜點，ETC1S 每個 4 × 4 區塊各取近似色，近看變成偏黃、偏藍的斑塊。
# 底色取 5 位元色階，明暗用三色同量加減，壓縮後整塊顏色一致。粗糙度整塊相同。
# 位置與 v49 相同，只改座艙圖集內這兩塊，貼圖張數與尺寸不變。顏色與粗糙度為遊戲用推估。
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v49'))
import lining_v49 as LN  # noqa: E402

COLOR = {'upper': (173, 181, 189), 'lower': (99, 107, 115)}
WEAVE = 7                                    # 平織明暗差（三色同量）
ROUGH = {'upper': 181, 'lower': 247}         # 0.71、0.97，取 5 位元色階


def build(out_dir, base, orm, emis, tag='v55'):
    n = LN.BLOCK
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = np.asarray(Image.open(src).convert('RGB')).astype(np.int16).copy()
        for name, (ax, ay) in LN.AT.items():
            assert ax % 4 == 0 and ay % 4 == 0, '內襯區塊要對齊壓縮區塊'
            if kind == 'BaseColor':
                y, x = np.mgrid[0:n, 0:n]
                tone = np.where((x // 2 + y // 2) % 2 == 0, WEAVE, -WEAVE) if name == 'lower' else np.zeros((n, n), np.int16)
                img[ay:ay + n, ax:ax + n] = np.array(COLOR[name]) + tone[..., None]
            elif kind == 'ORM':
                img[ay:ay + n, ax:ax + n] = (255, ROUGH[name], 0)
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(paths[-1])
    return tuple(paths)
