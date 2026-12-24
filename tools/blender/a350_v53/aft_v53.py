# A350-1000 v53：後艙壁標示牌貼圖，以及設備面板底色。
#
# 標示牌畫在座艙圖集原本空著的一塊，設備面板改既有頂板圖集下半部的底色；貼圖張數與尺寸不變。
# 標示文字為遊戲用的一般用語，不是 Airbus 資料（需驗證）。
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v52'))
import dash_v52 as DV  # noqa: E402

TX = DV.KC.TX
SIZE = DV.SIZE
AT, CELL = (1840, 704), (176, 28)       # 標示牌左上角、每張寬高（像素），對齊 4×4 壓縮格
PPM = 1600
W, H = CELL[0] / PPM, CELL[1] / PPM      # 0.110 × 0.0175 m
LABELS = ('SMOKE HOOD', 'LIFE VESTS', 'MANUALS', 'HEADSETS', 'STOWAGE', 'DOCUMENTS',
          'FIRE EXTINGUISHER', 'FLASHLIGHT', 'MAINT ACCESS', 'KEEP CLOSED')
OVHD_FROM = 3530                         # 頂板圖集這一列以下是儀表板與中央台的設備面板
SHIFT = (1, -4, -2)                      # 底色 (56,61,68) → (57,57,66)，與烤漆同色相並落在 5 位元色階


def label_uv(k, u, v):
    """第 k 張標示牌的貼圖座標；u 向右、v 向上，0～1。"""
    x, y = AT[0] + u * CELL[0], AT[1] + (k + 1 - v) * CELL[1]
    return x / SIZE, 1 - y / SIZE


def build(font_dir, out_dir, base, orm, emis, ovhd, tag='v53'):
    font = os.path.join(font_dir, TX.FONT)
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = Image.open(src).convert('RGB')
        d = ImageDraw.Draw(img)
        for k, text in enumerate(LABELS):
            x, y = AT[0], AT[1] + k * CELL[1]
            box = (x, y, x + CELL[0] - 1, y + CELL[1] - 1)
            if kind == 'ORM':
                d.rectangle(box, fill=(255, 140, 0))
                continue
            if kind == 'Emissive':
                continue
            d.rectangle(box, fill=(41, 41, 49))
            d.rectangle((x + 3, y + 3, x + CELL[0] - 4, y + CELL[1] - 4), outline=(140, 140, 148))
            size = 17
            while True:
                f = ImageFont.truetype(font, size)
                if f.getlength(text) <= CELL[0] - 16:
                    break
                size -= 1
            d.text((x + CELL[0] / 2, y + CELL[1] / 2), text, font=f, fill=(222, 222, 222), anchor='mm')
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        img.save(paths[-1])
    img = np.asarray(Image.open(ovhd).convert('RGB')).astype(np.int16).copy()
    part = img[OVHD_FROM:]
    level, spread = part.mean(-1), part.max(-1) - part.min(-1)
    plate = (level > 40) & (level < 90) & (spread < 20)
    part[plate] += np.array(SHIFT, np.int16)
    paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_BaseColor.png'))
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(paths[-1])
    return tuple(paths)
