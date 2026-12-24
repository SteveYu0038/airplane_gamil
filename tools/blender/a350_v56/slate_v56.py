# A350-1000 v56：座艙烤漆、皮革與標示牌的底色由偏紫改為青灰。
#
# v51 為了讓三色落在 ETC1S 的 5 位元色階，把烤漆與皮革定為 R＝G、B 高一階，日光下看起來偏紫，
# 與旁邊的無線電、鍵盤面板（52,57,64）不是同一個色系。改為 G 高一階、B 高兩階，仍在 5 位元色階上。
# 烤漆的亂數雜點一併取消：細紋已由遊戲端 src/scene/cockpitDetail.ts 產生。
# 只改底色，字樣、線條、螺絲與區塊位置不動。顏色為遊戲用推估。
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v05'))
import cockpit_textures_v05 as CT  # noqa: E402

STEP = np.array((0, 8, 8))
PAINT = np.array((49, 49, 58))               # v51～v55 的烤漆底色
SPECKLE = 4                                  # 雜點幅度：與底色差這麼多以內視為雜點
FLAT = ((0, 0, 1024, 512), (1840, 520, 176, 176))          # 主儀表板、烤漆
TINTED = FLAT + ((1032, 520, 320, 320), (1364, 520, 320, 320), (1840, 704, 176, 280))    # 皮革、打孔嵌片、標示牌
SLATE = np.array((49, 57, 66))
# 純色色塊：同色系的 5 位元色階，壓縮後才不會各自偏向紫或綠
SWATCHES = {'trim': (173, 181, 189), 'trim_dark': (90, 99, 107), 'panel': (49, 57, 66), 'seat': (41, 49, 57)}
CARPET, CARPET_COLOR = (440, 1216, 320, 320), np.array((41, 49, 57))           # 地毯：保留絨毛明暗，三色同量加減
OVHD_FROM = 3530                             # 頂板圖集這一列以下是儀表板與中央台的設備面板
OVHD_BASE, OVHD_SLATE = np.array((57, 57, 66)), np.array((57, 66, 74))


def purple(px):
    """底色與其明暗變化：R＝G，B 高 7～10。"""
    r, g, b = px[..., 0], px[..., 1], px[..., 2]
    return (r == g) & (b - r >= 7) & (b - r <= 10) & (r < 70)


def build(out_dir, base, ovhd, tag='v56'):
    img = np.asarray(Image.open(base).convert('RGB')).astype(np.int16).copy()
    moved = 0
    for x, y, w, h in TINTED:
        part = img[y:y + h, x:x + w]
        tinted = purple(part)
        flat = tinted & (np.abs(part - PAINT).max(-1) <= SPECKLE) & ((x, y, w, h) in FLAT)
        part[tinted] += STEP.astype(np.int16)
        part[flat] = SLATE
        moved += int(tinted.sum())
    if purple(img).any():
        raise SystemExit(f'還有偏紫底色 {int(purple(img).sum())} 像素不在已知區塊內')
    x, y, w, h = CARPET
    tone = img[y:y + h, x:x + w].mean(-1)
    img[y:y + h, x:x + w] = np.clip(CARPET_COLOR + np.rint(tone - tone.mean()).astype(np.int16)[..., None], 0, 255)
    for name, color in SWATCHES.items():
        i = list(CT.SWATCHES).index(name)
        x, y = CT.SW_X0 + (i % 16) * CT.SW_CELL, CT.SW_Y0 + (i // 16) * CT.SW_CELL
        img[y:y + CT.SW_CELL, x:x + CT.SW_CELL] = color
    paths = [os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_BaseColor.png')]
    Image.fromarray(img.astype(np.uint8)).save(paths[0])

    img = np.asarray(Image.open(ovhd).convert('RGB')).astype(np.int16).copy()
    part = img[OVHD_FROM:]
    same = (part == OVHD_BASE).all(-1)
    part[purple(part)] += STEP.astype(np.int16)
    part[same] = OVHD_SLATE
    paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_BaseColor.png'))
    Image.fromarray(img.astype(np.uint8)).save(paths[1])
    print(f'[{tag}] 改色 {moved} 像素、設備面板 {int(same.sum())} 像素')
    return paths
