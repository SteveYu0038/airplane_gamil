# A350-1000 v52：遮光罩防眩光軟質面材的紋理。
#
# 畫在座艙圖集原本空著的一塊，貼圖張數與尺寸不變。
# 顆粒大小與顏色為遊戲用推估，不是 Airbus 資料（需驗證）。
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v51'))
import kccu_v51 as KC  # noqa: E402

SIZE = KC.ST.SIZE
SOFT = (1032, 848, 792, 136)            # 左上角、寬、高（像素），對齊 4×4 壓縮格；橫長，配合遮光罩的長條面
SOFT_PPM = 1600                         # 每公尺像素
SOFT_PERIOD = 56                        # 圖樣重複週期（像素），貼圖座標以此為單位平移，面與面之間才接得起來
SOFT_COLOR = (24, 24, 24)               # 5 位元色階，壓縮後不偏色
PAINT, PAINT_PPM, PAINT_PERIOD = (*KC.PAINT, KC.PAINT[2]), KC.PAINT_PPM, 44
PAD = 4
PANEL = (0, 0, 1024, 512)               # 主儀表板正面：縫線與螺絲畫在這裡，每公尺約 522 像素
PANEL_OLD = (52, 57, 64)


def grain(rng, n, step=4):
    """首尾相接的細顆粒：點到最近、次近種子的距離差。"""
    cells = n // step
    seeds = rng.random((cells, cells, 2))
    ys, xs = np.mgrid[0:n, 0:n]
    d = []
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            ci, cj = ys // step + i, xs // step + j
            s = seeds[ci % cells, cj % cells]
            d.append(np.hypot((cj + s[..., 0]) * step - xs, (ci + s[..., 1]) * step - ys))
    d = np.sort(np.stack(d), 0)
    return np.clip((d[1] - d[0]) / 2.0, 0, 1)


def build(out_dir, base, orm, emis, tag='v52'):
    w, h = SOFT[2:]
    g = np.tile(grain(np.random.default_rng(52), SOFT_PERIOD), (h // SOFT_PERIOD + 1, w // SOFT_PERIOD + 1))[:h, :w]
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = Image.open(src).convert('RGB')
        if kind == 'BaseColor':
            # 主儀表板：單色底換成中央台同款烤漆色與顆粒，螺絲明暗照舊
            x, y, pw, ph = PANEL
            old = np.asarray(img.crop((x, y, x + pw, y + ph)), np.float32)
            speck = np.asarray(img.crop((KC.PAINT[0], KC.PAINT[1], KC.PAINT[0] + PAINT_PERIOD, KC.PAINT[1] + PAINT_PERIOD)).convert('L'), np.float32)
            speck = np.tile(speck - speck.mean(), (ph // PAINT_PERIOD + 1, pw // PAINT_PERIOD + 1))[:ph, :pw]
            mark = (old - np.array(PANEL_OLD, np.float32)).mean(-1)
            KC.tint(img, (x, y, 0), np.where(mark < 0, 2.2 * mark, mark) + speck, KC.PAINT_COLOR)      # 縫線加深，才不會被顆粒蓋過
            KC.tint(img, SOFT[:3], 12 * (g - g.mean()), SOFT_COLOR)
        elif kind == 'ORM':
            tile = np.stack([np.full_like(g, 255), 236 - 26 * g, 0 * g], -1)
            img.paste(Image.fromarray(np.rint(tile).astype(np.uint8)), SOFT[:2])
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
