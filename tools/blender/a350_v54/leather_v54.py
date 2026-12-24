# A350-1000 v54：座椅皮革改為均勻底色。
#
# 粒面改由遊戲端 src/scene/cockpitDetail.ts 的法線細紋產生；底色若仍畫深溝，近看會像龜裂圖案。
# 底色取 ETC1S 的 5 位元色階，孔洞用三色同量加減，壓縮後整塊顏色才會一致、不出現偏綠的斑點。
# 粗糙度整塊相同：粗糙度與金屬度在同一張貼圖，明暗變化會讓金屬度滲入。
# 只改座艙圖集內座椅皮革與打孔嵌片兩塊，貼圖張數與尺寸不變。顏色與粗糙度為遊戲用推估。
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v50'))
import seat_v50 as ST  # noqa: E402

COLOR = {'grain': (41, 41, 49), 'perf': (49, 49, 57)}
HOLE = 33                                    # 孔洞比皮面暗多少
ROUGH = 181                                  # 0.71，取 5 位元色階


def build(out_dir, base, orm, emis, tag='v54'):
    n = ST.BLOCK
    y, x = np.mgrid[0:n, 0:n]
    stagger = np.where((y // ST.HOLE) % 2 == 1, ST.HOLE // 2, 0)
    hole = np.clip(1.9 - np.hypot((x + stagger) % ST.HOLE - 1.5, y % ST.HOLE - 1.5), 0, 1)
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = np.asarray(Image.open(src).convert('RGB')).astype(np.float32).copy()
        for name, (ax, ay) in ST.AT.items():
            h = hole if name == 'perf' else 0 * hole
            if kind == 'BaseColor':
                img[ay:ay + n, ax:ax + n] = np.array(COLOR[name], np.float32) - HOLE * h[..., None]
            elif kind == 'ORM':
                img[ay:ay + n, ax:ax + n] = (255, ROUGH, 0)
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        Image.fromarray(np.clip(np.rint(img), 0, 255).astype(np.uint8)).save(paths[-1])
    return tuple(paths)
