# A350-1000 v50：駕駛座椅的皮革與織帶紋理。畫在座艙圖集空白處，不增加貼圖張數與尺寸。
#
#   grain  座椅皮革（顆粒紋）　　　　　　 (1032, 520) 起 320²
#   perf   中央嵌片（同樣顆粒、5 mm 間距打孔） (1364, 520) 起 320²
#   web    安全帶織紋（寬 64 px 為帶身，兩側各留 16 px） (1696, 520) 起 96×320
#   thread 車縫線單色　　　　　　　　　　 (1808, 520) 起 24²
#
# 這一帶原本是中央台外殼共用的單色；build_a350_v50.py 先把那些面的 UV 縮到 KEEP 一小格。圖樣為自製。
import os

import numpy as np
from PIL import Image

SIZE = 2048
BLOCK = 320
PPM = 1600                                             # 皮革每公尺像素
HOLE = 8                                               # 打孔間距（像素），＝5 mm
AT = {'grain': (1032, 520), 'perf': (1364, 520)}
WEB_AT, WEB_W, WEB_PAD, WEB_H, WEB_PPM = (1696, 520), 64, 16, 320, 1455
THREAD = (1808, 520, 24)
KEEP = (2024, 1000, 16)                                # 原單色保留區
COLOR = {'grain': (46, 48, 53), 'perf': (55, 58, 64)}
THREAD_COLOR = (92, 96, 103)


def pebble(rng, n):
    """皮革顆粒：點到最近、次近種子的距離差，差小的地方是紋溝。"""
    step = 5
    cells = n // step + 2
    gy, gx = np.mgrid[-1:cells, -1:cells]
    seeds = np.stack([(gx + rng.random(gx.shape)) * step, (gy + rng.random(gy.shape)) * step], -1)
    out = np.empty((n, n), np.float32)
    ys, xs = np.mgrid[0:n, 0:n]
    ci, cj = ys // step + 1, xs // step + 1
    d = []
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            s = seeds[np.clip(ci + i, 0, cells), np.clip(cj + j, 0, cells)]
            d.append(np.hypot(s[..., 0] - xs, s[..., 1] - ys))
    d = np.sort(np.stack(d), 0)
    out[:] = np.clip((d[1] - d[0]) / 2.2, 0, 1)
    return out


def build(out_dir, base, orm, emis, tag='v50'):
    rng = np.random.default_rng(50)
    leather = np.tile(pebble(rng, BLOCK // 2), (2, 2))     # 圖樣重複，減少壓縮色表的負擔
    tone = np.tile(rng.normal(0, 0.015, (BLOCK // 2, BLOCK // 2)), (2, 2))
    y, x = np.mgrid[0:BLOCK, 0:BLOCK]
    stagger = np.where((y // HOLE) % 2 == 1, HOLE // 2, 0)
    # 孔心落在 4×4 壓縮格中央、顆粒每 64 px 重複：ETC1S 色表才夠用，否則近看會出現偏綠偏紅的雜點
    r = np.hypot((x + stagger) % HOLE - 1.5, y % HOLE - 1.5)
    fine = np.tile(pebble(rng, 64), (BLOCK // 64, BLOCK // 64))
    hole = np.clip(1.9 - r, 0, 1)
    # 織帶：縱向肋條加橫向交錯，兩緣各一條較緊的邊
    wy, wx = np.mgrid[0:WEB_H, 0:WEB_W + 2 * WEB_PAD]
    u = np.clip(wx - WEB_PAD, 0, WEB_W - 1)
    rib = 0.5 + 0.5 * np.sin(2 * np.pi * u / 8)
    pick = ((wy + np.where((u // 4) % 2 == 1, 2, 0)) % 4 < 2).astype(float)
    selvage = (u < 5) | (u > WEB_W - 6)
    web = np.where(selvage, 0.55 + 0.45 * (wy % 4 < 2), 0.45 + 0.75 * rib * (0.55 + 0.45 * pick)) + rng.normal(0, 0.05, wx.shape)
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = np.asarray(Image.open(src).convert('RGB')).astype(np.float32).copy()

        def put(at, values):
            h, w = values.shape[:2]
            img[at[1]:at[1] + h, at[0]:at[0] + w] = values
        for name, at in AT.items():
            h = hole if name == 'perf' else 0 * hole
            if kind == 'BaseColor':
                k = (0.86 + 0.18 * fine) * (1 - 0.72 * h) if name == 'perf' else 0.72 + 0.36 * leather + tone
                put(at, k[..., None] * np.array(COLOR[name], np.float32))
            elif kind == 'ORM':
                rough = np.clip(0.80 - 0.22 * (fine if name == 'perf' else leather) + 0.2 * h, 0, 1)
                put(at, np.stack([np.full_like(rough, 255), rough * 255, 0 * rough], -1))
        if kind == 'BaseColor':
            put(WEB_AT, web[..., None] * np.array((34, 35, 39), np.float32))
            put(THREAD[:2], np.tile(np.array(THREAD_COLOR, np.float32), (THREAD[2], THREAD[2], 1)))
        elif kind == 'ORM':
            put(WEB_AT, np.tile(np.array((255, 214, 0), np.float32), (*web.shape, 1)))
            put(THREAD[:2], np.tile(np.array((255, 190, 0), np.float32), (THREAD[2], THREAD[2], 1)))
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        Image.fromarray(np.clip(np.rint(img), 0, 255).astype(np.uint8)).save(paths[-1])
    return tuple(paths)
