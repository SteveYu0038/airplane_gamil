# A350-1000 v58：螢幕框、旋鈕、按鍵、側桿底板與頂板按鈕的深色改為中性灰。
#
# 原色的藍只比紅、綠多 3～6，壓縮成 5 位元色階後藍色多跳一階，看起來偏紫。改為三色相同、落在色階上的灰。
# 只換完全相同的底色，字樣與線條的邊緣不動。顏色為遊戲用推估。
import os

import numpy as np
from PIL import Image

COCKPIT = {
    (24, 26, 29): (25, 25, 25),        # 螢幕框、側桿底板
    (30, 31, 34): (33, 33, 33),        # 旋鈕、握把
    (14, 15, 17): (16, 16, 16),        # 膠條、凹槽
    (150, 152, 156): (148, 148, 148),  # 金屬件
    (58, 60, 64): (58, 58, 58),        # 門檻與飾條
    (30, 33, 37): (33, 33, 33),        # 按鍵
    (31, 34, 38): (33, 33, 33),
    (9, 12, 14): (8, 8, 8),            # 無線電面板的顯示窗
}
OVERHEAD = {
    (30, 33, 37): (33, 33, 33),        # 按鍵、旋鈕座
    (29, 32, 36): (33, 33, 33),
    (31, 34, 38): (33, 33, 33),
    (26, 28, 31): (25, 25, 25),        # 分隔溝、護蓋
    (26, 28, 32): (25, 25, 25),
    (24, 26, 29): (25, 25, 25),
    (14, 16, 19): (16, 16, 16),
}


def recolor(src, dst, table):
    img = np.asarray(Image.open(src).convert('RGB'))
    out = img.copy()
    done = {}
    for old, new in table.items():
        hit = (img == np.array(old, np.uint8)).all(-1)
        out[hit] = new
        done[old] = int(hit.sum())
    if not all(done.values()):
        raise SystemExit(f'{os.path.basename(src)} 找不到底色：{done}')
    Image.fromarray(out).save(dst)
    print(f'[v58] 換底色 {os.path.basename(dst)}：{done}')
    return dst


def build(out_dir, base, ovhd, tag='v58'):
    return (recolor(base, os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_BaseColor.png'), COCKPIT),
            recolor(ovhd, os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_BaseColor.png'), OVERHEAD))
