# A350-1000 v49：座艙內壁兩種表面紋理。畫在座艙圖集空白處，不增加貼圖張數與尺寸。
#
#   上段內襯：淺灰皮革紋（細小不規則起伏）　(764, 872)～(1020, 1128)
#   下段內襯：深灰平織布紋　　　　　　　　　(764, 1140)～(1020, 1396)
#
# 紋理只有高頻雜點，沒有大範圍明暗變化，所以每一小塊面各自取樣，接縫不會看出來。圖樣為自製。
import os
import random

from PIL import Image, ImageFilter

SIZE = 2048
BLOCK = 256
PAD = 6
PPM = 800                                              # 每公尺像素
AT = {'upper': (764, 872), 'lower': (764, 1140)}
BASE = {'upper': (178, 184, 190), 'lower': (104, 111, 121)}
ROUGH = {'upper': 0.72, 'lower': 0.96}


def leather(rnd):
    img = Image.new('L', (BLOCK, BLOCK))
    img.putdata([max(0, min(255, int(rnd.gauss(128, 70)))) for _ in range(BLOCK * BLOCK)])
    img = img.filter(ImageFilter.GaussianBlur(1.5))
    lo, hi = img.getextrema()
    return img.point([max(0, min(255, round((k - lo) / (hi - lo) * 255))) for k in range(256)])


def weave(rnd):
    img = Image.new('L', (BLOCK, BLOCK))
    px = img.load()
    for y in range(BLOCK):
        for x in range(BLOCK):
            over = ((x // 3) + (y // 3)) % 2
            edge = (x % 3 == 0) if over else (y % 3 == 0)
            px[x, y] = max(0, min(255, (150 if over else 108) - (34 if edge else 0) + int(rnd.gauss(0, 15))))
    return img


def build(out_dir, base, orm, emis, tag='v49'):
    rnd = random.Random(49)
    grain = {'upper': (leather(rnd), 0.10), 'lower': (weave(rnd), 0.42)}   # 紋理、明暗幅度
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = Image.open(src).convert('RGB')
        for name, (g, amp) in grain.items():
            if kind == 'BaseColor':
                mean = sum(g.getdata()) / BLOCK ** 2 / 255
                img.paste(Image.merge('RGB', [g.point([max(0, min(255, round(c * (1 + amp * (k / 255 - mean))))) for k in range(256)])
                                              for c in BASE[name]]), AT[name])
            elif kind == 'ORM':
                x, y = AT[name]
                img.paste((255, round(ROUGH[name] * 255), 0), (x, y, x + BLOCK, y + BLOCK))
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
