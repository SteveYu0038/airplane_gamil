# A350-1000 v59：機翼與水平尾翼的漆面。
#
# 原本底色 (206,208,212)、帶 16% 金屬度，日照下與白色機身同樣接近全白，看不出面板與操縱面的層次。
# 改為淺灰 (165,173,181) 的半光澤漆：三色各減固定量，面板深淺、接縫與污漬的對比不變；
# 前緣的金屬蒙皮維持原樣。顏色與粗糙度為遊戲用推估，不是實機色號。
import os

import numpy as np
from PIL import Image

OLD, NEW = np.array((206, 208, 212)), np.array((165, 173, 181))
PAINT_METAL, EDGE_METAL = 40, 158        # 原本漆面、前緣金屬蒙皮的金屬度（0～255）
METAL = 8                                # 漆面改為幾乎不帶金屬度
ROUGHER = 20                             # 漆面粗糙度加值（0.30 → 0.38）


def build(out_dir, base, orm, tag='v59'):
    o = np.asarray(Image.open(orm).convert('RGB')).astype(np.int16).copy()
    m = o[..., 2]
    paint = np.clip((EDGE_METAL - m) / (EDGE_METAL - PAINT_METAL), 0, 1)       # 1＝漆面、0＝前緣金屬
    img = np.asarray(Image.open(base).convert('RGB')).astype(np.int16)
    img = np.clip(np.rint(img - paint[..., None] * (OLD - NEW)), 0, 255).astype(np.uint8)
    o[..., 1] = np.clip(np.rint(o[..., 1] + ROUGHER * paint), 0, 255)
    keep = EDGE_METAL + (m - EDGE_METAL) * ((EDGE_METAL - METAL) / (EDGE_METAL - PAINT_METAL))
    o[..., 2] = np.where(m < PAINT_METAL, np.minimum(m, METAL), np.rint(np.clip(keep, 0, 255)))
    paths = [os.path.join(out_dir, f'T_SLX_Wing_{tag}_{k}.png') for k in ('BaseColor', 'ORM')]
    Image.fromarray(img).save(paths[0])
    Image.fromarray(o.astype(np.uint8)).save(paths[1])
    print(f'[{tag}] 機翼漆面占 {float((paint > 0.5).mean()):.1%}，底色中位數 {np.median(img.reshape(-1, 3), axis=0)}')
    return paths
