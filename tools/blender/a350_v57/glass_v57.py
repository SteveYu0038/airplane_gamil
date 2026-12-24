# A350-1000 v57：無線電面板顯示窗與軌跡球改為光滑表面。
#
# 兩者原本與面板同為霧面（粗糙度 0.6），陽光斜射時整片泛白，看不清字。只改座艙圖集的粗糙度。
# 範圍對齊 4 × 4 壓縮區塊並往內縮，粗糙度取 5 位元色階。數值為遊戲用推估。
#
# 另把設備面板與頂板的底色改為 v56 的青灰色系：原色 (46,50,57) 壓縮後會變成 (49,49,57)，看起來偏紫。
# 只換完全相同的底色，字樣與線條的邊緣不動。
import os

import numpy as np
from PIL import Image

SCREENS = ((1108, 44, 216, 160), (1596, 44, 216, 160))      # 左右無線電面板的顯示窗
BALL = (1431, 1183, 176, 137)                               # 軌跡球（橢圓：圖集橫縱密度不同）
GLASS, GLOSS = 41, 90                                       # 0.16、0.35
COCKPIT = {(46, 50, 57): (41, 49, 57), (52, 57, 64): (49, 57, 66), (40, 43, 48): (33, 41, 49)}
OVERHEAD = {(56, 61, 68): (57, 66, 74)}


def recolor(src, dst, table):
    img = np.asarray(Image.open(src).convert('RGB')).copy()
    done = {}
    for old, new in table.items():
        hit = (img == np.array(old, np.uint8)).all(-1)
        img[hit] = new
        done[old] = int(hit.sum())
    if not all(done.values()):
        raise SystemExit(f'{os.path.basename(src)} 找不到底色：{done}')
    Image.fromarray(img).save(dst)
    print(f'[v57] 換底色 {os.path.basename(dst)}：{done}')
    return dst


def build(out_dir, orm, base, ovhd, tag='v57'):
    img = np.asarray(Image.open(orm).convert('RGB')).copy()
    for x, y, w, h in SCREENS:
        assert not any(v % 4 for v in (x, y, w, h)), '顯示窗要對齊壓縮區塊'
        img[y:y + h, x:x + w, 1] = GLASS
    x, y, w, h = BALL
    yy, xx = np.mgrid[y:y + h, x:x + w]
    inside = ((xx - x - w / 2) / (w / 2)) ** 2 + ((yy - y - h / 2) / (h / 2)) ** 2 < 1
    img[y:y + h, x:x + w, 1][inside] = GLOSS
    path = os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_ORM.png')
    Image.fromarray(img).save(path)
    return (path, recolor(base, os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_BaseColor.png'), COCKPIT),
            recolor(ovhd, os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_BaseColor.png'), OVERHEAD))
