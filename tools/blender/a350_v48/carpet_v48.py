# A350-1000 v48：地板地毯圖樣。畫在座艙圖集空白處 (440, 1216)～(760, 1536)，不增加貼圖張數與尺寸。
#
# 圖樣為 256 × 256 像素、對應 0.24 m 見方，上下左右可無縫接續；四周各多畫 32 像素的接續內容，
# 縮小層級（mipmap）取樣時不會混到旁邊的面板。圖樣為遊戲用自製，不是任何航空公司或廠商的地毯設計。
import os
import random

from PIL import Image, ImageFilter

AT, PAD, TILE = (440, 1216), 32, 256
TILE_M = 0.24
SIZE = 2048
BASE = (44, 48, 56)


def tile():
    """短毛地毯：逐像素明暗雜點、細微的橫向織紋與稀疏的淺色紗點。"""
    rnd = random.Random(48)
    img = Image.new('L', (TILE, TILE))
    px = img.load()
    for y in range(TILE):
        row = 5 if y % 4 < 2 else -5
        for x in range(TILE):
            col = 3 if (x + (y // 4) * 2) % 4 < 2 else -3
            px[x, y] = max(0, min(255, 128 + row + col + int(rnd.gauss(0, 26))))
    for _ in range(900):
        x, y = rnd.randrange(TILE), rnd.randrange(TILE)
        for dx, dy in ((0, 0), (1, 0), (0, 1)):
            px[(x + dx) % TILE, (y + dy) % TILE] = 215
    # 輕微模糊時先接續再裁回，維持無縫
    big = Image.new('L', (TILE * 3, TILE * 3))
    for i in range(3):
        for j in range(3):
            big.paste(img, (i * TILE, j * TILE))
    big = big.filter(ImageFilter.GaussianBlur(0.7))
    return big.crop((TILE - PAD, TILE - PAD, 2 * TILE + PAD, 2 * TILE + PAD))


def uv(x, y, cell_x, cell_y):
    """世界座標 → 圖集 UV；cell 為所在 0.24 m 方格的左下角（同一個面的各角點要用同一格）。"""
    u = AT[0] + PAD + (x - cell_x) / TILE_M * TILE
    v = AT[1] + PAD + (1 - (y - cell_y) / TILE_M) * TILE
    return u / SIZE, 1 - v / SIZE


def build(out_dir, base, orm, emis, tag='v48'):
    grain = tile()
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = Image.open(src).convert('RGB')
        if kind == 'BaseColor':
            chans = [grain.point([max(0, min(255, round(c * (0.55 + 0.9 * k / 255)))) for k in range(256)]) for c in BASE]
            img.paste(Image.merge('RGB', chans), AT)
        elif kind == 'ORM':
            img.paste((255, 242, 0), (*AT, AT[0] + grain.width, AT[1] + grain.height))
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
