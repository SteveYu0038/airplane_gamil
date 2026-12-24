# A350-1000 v51：中央台兩塊鍵盤游標控制單元（KCCU）的版面，以及中央台烤漆紋理。
#
# KCCU 畫在座艙圖集原有的 KEYS 區塊（左右共用，每公尺約 1,900～2,400 像素），貼圖張數與尺寸不變。
# 座標：以左上角（機頭側）為原點，x 向右、y 向機尾，單位公尺；面板 0.27 × 0.42。
# 按鍵種類、排列與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）。
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(os.path.dirname(HERE), v) for v in ('a350_v46', 'a350_v50')]
import glareshield_layout_v46 as GL  # noqa: E402
import seat_v50 as ST  # noqa: E402

TX, CT = GL.TX, GL.CT
W, D = CT.PHYS['KEYS']
BG = (40, 43, 48)

FUNCTIONS = (('DIR', 'PERF', 'INIT', 'NAVAID', 'MAIL', 'SURV'), ('F-PLN', 'DEST', 'SEC', 'ATC', 'ND', 'MFD'))
FUNCTION_KEY = (0.0338, 0.0405, 0.033, 0.0220, 0.0360, 0.0168)               # 第一鍵 x、橫距、y、縱距、寬、深
LETTERS = (tuple('QWERTYUIOP'), (*'ASDFGHJKL', 'CLR'), (*'ZXCVBNM', '/', '.', 'SP'))
LETTER_KEY = (0.0239, 0.0247, 0.086, 0.0242, 0.0212, 0.0202)
DIGITS = ('1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '+/-')
DIGIT_KEY = (0.0239, 0.0247, 0.1730, 0.0242, 0.0212, 0.0202)
RIGHT = (('ESC', 0.1730, 0.0202), ('KBD', 0.1972, 0.0202), ('ENT', 0.2335, 0.0444))   # 標字、中心 y、深
RIGHT_X, RIGHT_W = 0.2338, 0.0400
BALL = (0.1500, 0.2030, 0.0340)                                              # 中心 x、y、外環半徑
CLICK = ((0.1310, 0.2560), (0.1690, 0.2560))
CLICK_SIZE = (0.0340, 0.0130)
REST = (0.1350, 0.3450, 0.1200, 0.0520, 0.0125)                              # 腕墊中心 x、y、半寬、半深、高

PAINT = (1840, 520, 176)                                                     # 中央台烤漆紋理左上角與邊長（像素）
PAINT_PPM = 1000
# ETC1S 每個 4×4 格只存一個 5 位元底色，再對三色加減同一個量。底色取 5 位元色階、明暗用同量加減，壓縮後才不會偏綠
PAINT_COLOR = (49, 49, 58)
LEATHER = {'grain': (41, 41, 49), 'perf': (49, 49, 58)}


def keys():
    """（標字、中心 x、y、寬、深、字高）；貼圖與立體鍵帽共用。"""
    out = []
    x0, dx, y0, dy, w, h = FUNCTION_KEY
    out += [(lab, x0 + i * dx, y0 + j * dy, w, h, 0.0066) for j, row in enumerate(FUNCTIONS) for i, lab in enumerate(row)]
    x0, dx, y0, dy, w, h = LETTER_KEY
    out += [(lab, x0 + i * dx, y0 + j * dy, w, h, 0.0092 if len(lab) == 1 else 0.0062) for j, row in enumerate(LETTERS) for i, lab in enumerate(row)]
    x0, dx, y0, dy, w, h = DIGIT_KEY
    out += [(lab, x0 + (k % 3) * dx, y0 + (k // 3) * dy, w, h, 0.0092 if len(lab) == 1 else 0.0066) for k, lab in enumerate(DIGITS)]
    out += [(lab, RIGHT_X, y, RIGHT_W, h, 0.0072) for lab, y, h in RIGHT]
    return out + [('', x, y, *CLICK_SIZE, 0.0) for x, y in CLICK]


def screws():
    return [(x, y) for x in (0.0068, W - 0.0068) for y in (0.0068, D - 0.0068)]


def uv(x, y):
    return CT.rotated_region_uv('KEYS', x / W, 1 - y / D)


def draw(c):
    c.rect(0.0022, 0.0022, W - 0.0022, D - 0.0022, outline=GL.EDGE, w=0.0008)
    c.text(W / 2, 0.0125, 'KCCU', 0.0066, fill=CT.WHITE)
    for x, y in screws():
        c.circle(x, y, 0.0034, fill=(28, 30, 34))
    x, y, r = BALL
    c.circle(x, y, r + 0.0022, fill=(20, 22, 25))
    for lab, x, y, w, h, size in keys():
        GL.button(c, x, y, w, h, (lab,), size=size or 0.006)
        if not lab:
            c.line(x - 0.0060, y, x + 0.0060, y, w=0.0012)


def tint(img, box, delta, color):
    x, y, _ = box
    img.paste(Image.fromarray(np.clip(np.rint(np.stack([v + delta for v in color], -1)), 0, 255).astype(np.uint8)), (x, y))


def build(font_dir, out_dir, base, orm, emis, tag='v51'):
    font = os.path.join(font_dir, TX.FONT)
    rng = np.random.default_rng(51)
    # 細顆粒烤漆：44 px 重複圖樣，對齊 4×4 壓縮格（理由見 a350_v50/seat_v50.py）
    noise = Image.fromarray((rng.random((44, 44)) * 255).astype(np.uint8))
    noise = np.asarray(Image.fromarray(np.tile(np.asarray(noise), (3, 3))).filter(ImageFilter.GaussianBlur(0.9)), np.float32)[44:88, 44:88]
    noise = np.tile((noise - noise.min()) / (noise.max() - noise.min()), (PAINT[2] // 44, PAINT[2] // 44))
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = Image.open(src).convert('RGB')
        if kind != 'ORM':
            night = kind == 'Emissive'
            c = CT.MetricCanvas('KEYS', font, TX.glow(BG) if night else BG)
            if night:
                c.d = TX.GlowDraw(c.d)
            draw(c)
            c.finish(img)
        if kind == 'BaseColor':
            tint(img, (*PAINT[:2], PAINT[2]), 8 * (noise - noise.mean()), PAINT_COLOR)
            for name, color in LEATHER.items():                              # v50 皮革：明暗保留，改成三色同量加減
                x, y = ST.AT[name]
                lum = np.asarray(img.crop((x, y, x + ST.BLOCK, y + ST.BLOCK)).convert('L'), np.float32)
                tint(img, (x, y, ST.BLOCK), lum - lum.mean(), color)
        elif kind == 'ORM':
            tile = np.stack([np.full_like(noise, 255), 140 + 40 * noise, 0 * noise], -1)
            img.paste(Image.fromarray(np.rint(tile).astype(np.uint8)), PAINT[:2])
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
