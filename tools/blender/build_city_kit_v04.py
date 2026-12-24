# 台灣城市建築套件 v04：新增 10 款街屋、公寓與商辦大樓，圖集用掉最後 4 個空格
# 用法：CITY_SIGN_FONT=<字型檔> python3 build_city_kit_v04.py <out_blend> <out_glb> <tex_dir> <report_json>
#   （需 bpy 與 Pillow；或 blender -b -P … -- 同參數）
# 字型：招牌文字只烘進貼圖，用 Noto Sans TC Bold（SIL OFL 1.1）；未提供時沿用 v03 的抽象字塊
# 座標：Blender +Z 上；元件原點在地面中心；正面（臨街）朝 -Y；1 單位 = 1 m
#
# v04 相對 v03：
# - v03 的 24 個元件與 124 個格位完全沿用（直接執行 build_city_kit_v03.py 的內容，亂數順序不變）；
#   只把招牌上的抽象字塊換成通用的行業名稱，與路邊招牌（src/scene/street/signAtlas.ts）一致。
# - 新格位：棕色磁磚開窗、棕色磁磚陽台、超商式店面、招牌色票（4 直 5 橫，通用行業名稱，無商號與商標）。
# - 新元件：單開間透天 4F／5F、雙併街屋 3F、步登公寓 5F、轉角樓 7F、小型商辦 10F、電梯大樓 9F、旅館 14F、
#   退縮式住宅大樓 26F、板式辦公大樓 18F。小面寬的款式供街角與巷口補滿街面。
# 造型皆為類型化設計，不複製特定建築；尺寸依一般印象，需驗證。
import os

_V03 = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build_city_kit_v03.py'), encoding='utf-8').read()
assert _V03.count('\ndef half(a):') == 1 and _V03.count('\ndef tris(o):') == 1, 'v03 腳本結構改變，請檢查分段位置'
_HEAD, _REST = _V03.split('\ndef half(a):')
_KIT, _TAIL = _REST.split('\ndef tris(o):')

# 招牌字樣：依字數與橫直排輪流取用；只有行業或用途的通用名稱
WORDS = {
    (3, False): ('便利店', '麵包店', '雜貨店', '小吃店'),
    (4, False): ('家常小館', '五金百貨', '文具書局', '汽車保養', '生鮮超市', '茶葉禮品'),
    (7, False): ('全館招租請洽詢', '預售屋現正展出', '汽車美容與保養'),
    (4, True): ('自助洗衣',),
    (5, True): ('水電材料行', '家具生活館', '自助洗衣店'),
    (6, True): ('牙科聯合診所', '商務旅館住宿', '中藥蔘茸行號', '健身運動中心'),
}
def lettering(blocks):
    """把 v03 的抽象字塊換成文字；仍呼叫原函式以維持亂數順序"""
    path = os.environ.get('CITY_SIGN_FONT')
    if not path: return lambda *a: blocks(*a[:7])
    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.truetype(path, 200); used = {}
    def draw(m, x0, x1, y0, y1, n, vertical=False, squeeze=1.0):   # squeeze＝字的寬高比（招牌長寬與格位不同時校正）
        out = blocks(m, x0, x1, y0, y1, n, vertical); pool = WORDS.get((n, vertical))
        if not pool: return out
        i = used[(n, vertical)] = used.get((n, vertical), -1) + 1; word = '耕讀傳家' if (x0, y0) == (0.24, 0.38) else pool[i % len(pool)]   # 閩南古厝的門額
        cw, ch = ((x1 - x0) * T, (y1 - y0) * T / n) if vertical else ((x1 - x0) * T / n, (y1 - y0) * T)
        h = min(ch * 0.94, cw * 0.96 / squeeze); w = h * squeeze; sheet = Image.new('L', (T, T), 0)
        for k, c in enumerate(word):
            g = Image.new('L', (220, 220), 0); ImageDraw.Draw(g).text((110, 110), c, 255, font, anchor='mm'); g = g.crop((10, 10, 210, 210)).resize((max(1, round(w)), max(1, round(h))), Image.LANCZOS)
            cx, cy = (x0 * T + cw / 2, y0 * T + ch * (k + 0.5)) if vertical else (x0 * T + cw * (k + 0.5), y0 * T + ch / 2); sheet.paste(g, (round(cx - w / 2), round(cy - h / 2)))
        return m & (np.asarray(sheet) > 112)
    return draw
assert _HEAD.count('\ndef signs(') == 1, 'v03 腳本結構改變，請檢查招牌函式'
exec(compile(_HEAD.replace('\ndef signs(', '\nglyphs = lettering(glyphs)\ndef signs(', 1), 'build_city_kit_v03.py（圖集）', 'exec'))

# ---------------------------------------------------------------------------
# 新格位
# ---------------------------------------------------------------------------
BROWN = (0.43, 0.30, 0.235)
def sign_sheet():
    """招牌色票：左半 4 條直式（每條寬 1/8），右半 5 條橫式（每條高 1/5）"""
    a = np.ones((T, T, 3), np.float32) * 0.1; e = Z3()
    vert = [((0.70, 0.13, 0.10), (0.97, 0.93, 0.80)), ((0.94, 0.93, 0.88), (0.16, 0.24, 0.50)), ((0.86, 0.66, 0.12), (0.45, 0.08, 0.06)), ((0.10, 0.34, 0.25), (0.95, 0.95, 0.88))]
    horz = [((0.14, 0.29, 0.55), (0.96, 0.96, 0.94)), ((0.92, 0.91, 0.86), (0.66, 0.12, 0.10)), ((0.82, 0.34, 0.09), (0.98, 0.95, 0.86)), ((0.14, 0.15, 0.17), (0.88, 0.74, 0.42)), ((0.18, 0.45, 0.30), (0.96, 0.96, 0.92))]
    def put(m, c, ink, box, n, vertical):
        a[m] = c; e[m] = np.array(c) * 0.9; t = glyphs(m, *box, n, vertical, *(() if vertical else (0.62,))); a[t] = ink; e[t] = np.array(ink) * 0.95
    for i, (c, ink) in enumerate(vert):
        x0, x1 = i / 8, (i + 1) / 8; put((xx >= x0 + 0.004) & (xx < x1 - 0.004), c, ink, (x0 + 0.016, x1 - 0.016, 0.04, 0.96), 6, True)
    for i, (c, ink) in enumerate(horz):
        y0, y1 = i / 5, (i + 1) / 5; put((xx >= 0.504) & (yy >= y0 + 0.004) & (yy < y1 - 0.004), c, ink, (0.54, 0.96, y0 + 0.03, y1 - 0.03), 4, False)
    return a, e
def shop_glass():
    """超商式店面：落地玻璃、白底橫招、店內明亮"""
    a = tiles_wall(WHITE); e = Z3(); g = np.zeros((T, T), np.float32); w = (xx > 0.04) & (xx < 0.96) & (yy > 0.30)
    a[w] = (0.26, 0.25, 0.23); e[w] = (1.0, 0.97, 0.88); g[w] = 0.65
    goods = w & (yy > 0.52) & ((yy * 11) % 1 > 0.18) & ((xx < 0.36) | (xx > 0.66)); cc = shelf(); a[goods] = cc[goods]; e[goods] = cc[goods]; g[goods] = 0.3
    fr = w & ((((xx - 0.04) * 3.26) % 1 < 0.035) | (yy < 0.32) | (yy > 0.975)); a[fr] = (0.62, 0.63, 0.64); e[fr] = 0; g[fr] = 0
    b = (yy > 0.05) & (yy < 0.27) & (xx > 0.02) & (xx < 0.98); a[b] = (0.90, 0.90, 0.88); e[b] = np.array((0.95, 0.97, 1.0)) * 0.85
    for y, c in ((0.055, (0.10, 0.42, 0.28)), (0.225, (0.80, 0.36, 0.10))): s = b & (yy > y) & (yy < y + 0.035); a[s] = c; e[s] = np.array(c) * 0.9
    k = glyphs(b, 0.34, 0.66, 0.10, 0.21, 3); a[k] = (0.12, 0.30, 0.42); e[k] = (0.12, 0.30, 0.42); return a, e, g
tile('brown_win', 14, 6, lambda: window(BROWN, alu=True, panes=3, wall=lambda c: tiles_wall(c, 20, 40)))
tile('brown_balc', 14, 7, lambda: window(BROWN, alu=True, balcony=True, panes=4, wall=lambda c: tiles_wall(c, 20, 40)))
tile('sign_sheet', 15, 6, sign_sheet); tile('shop_glass', 15, 7, shop_glass)

exec(compile('\n' * (_HEAD.count('\n') + 1) + 'def half(a):' + _KIT.replace('T_City_Atlas_v03_', 'T_City_Atlas_v04_'), 'build_city_kit_v03.py（元件）', 'exec'))

# ---------------------------------------------------------------------------
# 新元件
# ---------------------------------------------------------------------------
seed = iter(range(400, 499))
def uv_v(i): return ((i / 8 + 0.006, 0.01), ((i + 1) / 8 - 0.006, 0.01), ((i + 1) / 8 - 0.006, 0.99), (i / 8 + 0.006, 0.99))
def uv_h(i): return ((0.51, 1 - (i + 1) / 5 + 0.008), (0.99, 1 - (i + 1) / 5 + 0.008), (0.99, 1 - i / 5 - 0.008), (0.51, 1 - i / 5 - 0.008))

def sign_side(k, x, y, z, w, h, i):
    """垂直街面的直式招牌（x 為招牌中心、y 為牆面），雙面"""
    for s in (1, -1):
        a, b2 = (y - 0.15, y - 0.15 - w) if s > 0 else (y - 0.15 - w, y - 0.15); o = x - 0.09 * s
        k.quad((o, a, z), (o, b2, z), (o, b2, z + h), (o, a, z + h), 'sign_sheet', uv_v(i))
    yo = y - 0.15 - w; k.quad((x - 0.09, yo, z), (x + 0.09, yo, z), (x + 0.09, yo, z + h), (x - 0.09, yo, z + h), 'metal_gray')

def sign_front(k, x0, x1, y, z0, z1, i, depth=0.3):
    """貼牆橫式招牌：側面為鐵架"""
    yo = y - depth; k.quad((x0, yo, z0), (x1, yo, z0), (x1, yo, z1), (x0, yo, z1), 'sign_sheet', uv_h(i))
    for a, b2 in (((x0, y), (x0, yo)), ((x1, yo), (x1, y))): k.quad((*a, z0), (*b2, z0), (*b2, z1), (*a, z1), 'metal_gray')
    k.quad((x0, yo, z1), (x1, yo, z1), (x1, y, z1), (x0, y, z1), 'metal_gray')

def low_parapet(k, x0, x1, y0, y1, z, h, tex, t=0.2):
    """女兒牆：外面一圈與頂面（內側由屋頂遮住，省下一半的面）"""
    p = ((x0, y0), (x1, y0), (x1, y1), (x0, y1)); q = ((x0 + t, y0 + t), (x1 - t, y0 + t), (x1 - t, y1 - t), (x0 + t, y1 - t))
    for i in range(4):
        a, b2, c, d = p[i], p[(i + 1) % 4], q[(i + 1) % 4], q[i]
        k.quad((*a, z), (*b2, z), (*b2, z + h), (*a, z + h), tex); k.quad((*a, z + h), (*b2, z + h), (*c, z + h), (*d, z + h), tex); k.quad((*c, z), (*d, z), (*d, z + h), (*c, z + h), tex)

SIDE_WIN = {'concrete': 'gray_win', 'modern_wall': 'modern_win0', 'ochre_wall': 'ochre_win', 'white_wall': 'white_win'}
def party(k, x0, x1, y0, y1, z0, z1, tex, floors, clad):
    """側牆：右側二樓以上開一排小窗，左側中後段包浪板；磁磚以每層一格維持實際尺寸。立管沿右側後緣"""
    fh = (z1 - z0) / floors; top = floors - 2
    k.facade((x1, y0, 0), (x1, y1, 0), z0, floors, fh, 3, lambda f, b: SIDE_WIN[tex] if b == 1 and f else tex, {'ac': 0.5, 'cage': 0})
    k.facade((x0, y1, 0), (x0, y0, 0), z0, floors, fh, 3, lambda f, b: clad if b < 2 and f >= top else tex, None)
    k.box(x1 + 0.06, y1 - 0.5, z0, 0.12, 0.12, z1 - z0, 'fin', 'fin')

def shed(k, cx, cy, z, w, d, h, metal, rise=0.7):
    k.box(cx, cy, z, w, d, h, metal, metal); k.gable(cx, cy, z + h, w, d, rise, metal, metal, ridge=None, ov=0.3)

def unit(k, cx, w, d, floors, fh0, front, back, side, metal, det, par=0.9, ptex='parapet', roof='shed', bays=1):
    """一個開間的透天街屋：只有前後開窗，左右為共同壁"""
    x0, x1, y0, y1 = cx - w / 2, cx + w / 2, -d / 2, d / 2; zt = fh0 + (floors - 1) * FH
    k.facade((x0, y0, 0), (x1, y0, 0), 0, 1, fh0, 1, lambda f, b: front(0, b), {**det, 'sign': 0})
    k.facade((x0, y0, 0), (x1, y0, 0), fh0, floors - 1, FH, bays, lambda f, b: front(f + 1, b), {**det, 'eave': False})
    k.facade((x1, y1, 0), (x0, y1, 0), 0, floors, zt / floors, bays, lambda f, b: back, None)
    party(k, x0, x1, y0, y1, 0, zt, side, floors, metal if metal != 'metal_red' else 'metal_gray'); k.quad((x0, y0, zt), (x1, y0, zt), (x1, y1, zt), (x0, y1, zt), 'roof_concrete'); low_parapet(k, x0, x1, y0, y1, zt, par, ptex)
    k.box(cx + w * 0.12, d * 0.24, zt, w * 0.6, d * 0.26, 2.6, side, 'roof_concrete')
    if roof == 'shed': shed(k, cx, -d * 0.18, zt, w * 0.92, d * 0.5, 2.4, metal, 0.55)
    k.box(cx - w * 0.24, d * 0.12, zt, 1.2, 1.2, 0.5, 'metal_gray', 'metal_gray') if roof != 'shed' else None
    k.cylinder(cx + w * 0.12 if roof == 'shed' else cx - w * 0.24, d * 0.24 if roof == 'shed' else d * 0.12, zt + (2.6 if roof == 'shed' else 0.5), 0.6, 1.6, 'tank', 8)
    return zt

# 單開間透天 4F：鐵捲門或小店、外凸鐵窗、頂樓鐵皮
k = Kit(next(seed)); unit(k, 0, 4.7, 10.4, 4, 3.6, lambda f, b: 'shop_b' if f == 0 else ('white_grille' if f % 2 else 'gray_grille'), 'gray_win', 'concrete', 'metal_green', {'ac': 0.5, 'cage': 1.0}, bays=1)
sign_front(k, -2.2, 2.2, -5.2, 3.75, 4.75, 1); sign_side(k, 1.7, -5.2, 5.2, 0.9, 4.6, 0); parts['TW_Shop_Narrow_4F'] = k.done('TW_Shop_Narrow_4F')
# 單開間透天 5F：較新的磁磚立面、整面陽台、頂樓露臺
k = Kit(next(seed)); zt = unit(k, 0, 5.5, 10.8, 5, 3.8, lambda f, b: 'shop_glass' if f == 0 else ('modern_balc0' if f % 2 else 'modern_balc1'), 'modern_win0', 'modern_wall', 'metal_gray', {'ac': 0.25, 'cage': 0, 'rail': 'glass_rail'}, 1.1, 'modern_wall', 'open')
for x in (-2.5, 2.5): k.box(x, -5.0, zt + 1.1, 0.25, 0.25, 1.7, 'fin', 'fin')
k.box(0, -4.6, zt + 2.8, 5.5, 1.2, 0.2, 'fin', 'fin'); sign_side(k, -2.3, -5.4, 4.4, 0.8, 3.6, 1); parts['TW_Shop_Narrow_5F'] = k.done('TW_Shop_Narrow_5F')
# 雙併街屋 3F：兩戶不同年代的立面，騎樓柱與遮雨棚
k = Kit(next(seed))
za = unit(k, -2.38, 4.75, 10.8, 3, 3.6, lambda f, b: 'arcade_s' if f == 0 else 'ochre_grille', 'ochre_win', 'ochre_wall', 'metal_red', {'ac': 0.5, 'cage': 0.8}, 1.3, 'baroque_wall', 'open', 1)
zb = unit(k, 2.38, 4.75, 10.8, 3, 3.6, lambda f, b: 'shop' if f == 0 else 'mint_win', 'gray_win', 'white_wall', 'metal_blue', {'ac': 0.5, 'cage': 0.8}, 0.8, 'parapet', 'shed', 1)
k.quad((-3.9, -5.42, za + 1.3), (-0.9, -5.42, za + 1.3), (-1.6, -5.42, za + 2.2), (-3.2, -5.42, za + 2.2), 'baroque_wall', ((0, 0), (1, 0), (0.78, 1), (0.22, 1)))
k.quad((-0.9, -5.2, za + 1.3), (-3.9, -5.2, za + 1.3), (-3.2, -5.2, za + 2.2), (-1.6, -5.2, za + 2.2), 'baroque_wall', ((0, 0), (1, 0), (0.78, 1), (0.22, 1)))
sign_front(k, 0.15, 4.6, -5.4, 3.7, 4.9, 2); sign_side(k, -4.3, -5.4, 4.2, 0.9, 3.2, 2); parts['TW_Shop_Duo_3F'] = k.done('TW_Shop_Duo_3F')

# 步登公寓 5F：一梯兩戶、中央樓梯間、滿滿的鐵窗與頂樓加蓋
k = Kit(next(seed)); W, D = 11.6, 11.0; zt = 5 * FH
def walk(f, b): return ('shutter' if b else 'shop') if f == 0 else ('beige_grille' if (f + b) % 3 else 'beige_balc')
for s in (-1, 1):
    x0, x1 = (-W / 2, -1.2) if s < 0 else (1.2, W / 2)
    k.facade((x0, -D / 2, 0), (x1, -D / 2, 0), 0, 5, FH, 1, lambda f, b, s=s: walk(f, s > 0), {'ac': 0.7, 'cage': 1.0, 'sign': 0})
k.facade((-1.2, -D / 2 + 0.5, 0), (1.2, -D / 2 + 0.5, 0), 0, 5, FH, 1, lambda f, b: 'gray_win' if f else 'shutter', None)
for x, s in ((-1.2, 1), (1.2, -1)): a, b2 = ((x, -D / 2), (x, -D / 2 + 0.5)); a, b2 = (a, b2) if s > 0 else (b2, a); k.quad((*a, 0), (*b2, 0), (*b2, zt), (*a, zt), 'beige_wall')
k.facade((W / 2, -D / 2, 0), (W / 2, D / 2, 0), 0, 5, FH, 3, lambda f, b: 'beige_win' if b == 1 else 'beige_wall', {'ac': 0.6, 'cage': 0}); k.facade((-W / 2, D / 2, 0), (-W / 2, -D / 2, 0), 0, 5, FH, 3, lambda f, b: 'beige_win' if b == 1 else 'beige_wall', {'ac': 0.6, 'cage': 0})
k.facade((W / 2, D / 2, 0), (-W / 2, D / 2, 0), 0, 5, FH, 3, lambda f, b: 'beige_grille' if b != 1 else 'gray_win', None)
k.quad((-W / 2, -D / 2, zt), (W / 2, -D / 2, zt), (W / 2, D / 2, zt), (-W / 2, D / 2, zt), 'roof_concrete'); low_parapet(k, -W / 2, W / 2, -D / 2, D / 2, zt, 0.9, 'parapet')
shed(k, -2.4, 0.6, zt, 6.2, 8.6, 2.6, 'metal_gray', 0.8); k.box(2.9, 1.6, zt, 2.6, 4.0, 2.8, 'beige_wall', 'roof_concrete')
for y in (0.6, 2.6): k.cylinder(2.9, y, zt + 2.8, 0.65, 1.7, 'tank', 8)
sign_side(k, 5.4, -D / 2, 4.0, 0.9, 4.2, 3); parts['TW_Walkup_5F_E'] = k.done('TW_Walkup_5F_E')

# 轉角樓 7F：截角、帶狀窗、二樓整圈招牌、屋頂看板
k = Kit(next(seed)); H = 6.6; C = 4.2; F0 = 4.2; n = 6; zt = F0 + n * 3.4
poly = [(-H + C, -H), (H, -H), (H, H), (-H, H), (-H, -H + C)]
for i, bays in enumerate((3, 4, 3, 3, 2)):
    a, b2 = poly[i], poly[(i + 1) % 5]; back = i in (1, 2)
    k.facade((*a, 0), (*b2, 0), 0, 1, F0, bays, lambda f, b, back=back: 'shutter' if back else 'shop_glass' if b % 2 == 0 else 'shop', None)
    k.facade((*a, 0), (*b2, 0), F0, n, 3.4, bays, lambda f, b, back=back: 'huasha_win' if back else ('modern_win0' if (f + b) % 2 else 'modern_win1'), {'ac': 0.3 if back else 0.12, 'cage': 0, 'eave': False, 'sign': 0})
    k.wall_box(a, b2, F0 - 0.35, F0 - 0.15, 1.1, 'eave', 'eave', 'eave', 'eave') if not back else None
f = k.bm.faces.new([k.bm.verts.new((*p, zt)) for p in poly]); u0, v0, u1, v1 = uv_rect('roof_concrete')
for l, p in zip(f.loops, poly): l[k.uv].uv = (u0 + (u1 - u0) * (p[0] + H) / (2 * H), v0 + (v1 - v0) * (p[1] + H) / (2 * H))
for i in range(5):
    a, b2 = poly[i], poly[(i + 1) % 5]; k.wall_box(b2, a, zt, zt + 1.1, 0.0001, 'modern_wall', 'modern_wall', 'modern_wall'); k.wall_box(a, b2, zt - 0.1, zt + 1.1, 0.18, 'modern_wall', 'modern_wall', 'modern_wall', 'modern_wall')
sign_front(k, -1.9, 2.3, -H, F0 + 0.3, F0 + 1.7, 0); sign_front(k, 2.5, 6.4, -H, F0 + 0.3, F0 + 1.7, 3)
c = Vector((-H + C / 2, -H + C / 2)); q0, q1 = Vector(poly[4]), Vector(poly[0]); board(k, q0.lerp(q1, 0.1), q0.lerp(q1, 0.9), F0 + 3.9, F0 + 13, 'billboard2', 0.35)
board(k, (-4.6, -4.8), (4.8, -4.8), zt + 1.6, zt + 6.0, 'billboard3', 0.4); board(k, (4.8, -4.75), (-4.6, -4.75), zt + 1.6, zt + 6.0, 'metal_gray', 0.05)
for x in (-3.6, 0, 3.8): k.box(x, -4.6, zt, 0.25, 0.25, 1.8, 'metal_gray', 'metal_gray')
k.box(2.4, 3.2, zt, 5.0, 4.4, 3.2, 'modern_wall', 'roof_concrete'); k.cylinder(-3.2, 3.0, zt, 0.9, 2.2, 'tank', 8); sign_side(k, 6.1, -H, F0 + 2.2, 1.0, 6.4, 0)
parts['TW_Corner_7F'] = k.done('TW_Corner_7F')

# 小型商辦 10F：正面玻璃帷幕、側面磁磚實牆、直式樓層招牌
k = Kit(next(seed)); W, D, F0 = 12.4, 13.4, 4.2; n = 9; zt = F0 + n * 3.6
k.facade((-W / 2, -D / 2, 0), (W / 2, -D / 2, 0), 0, 1, F0, 3, lambda f, b: 'lobby' if b == 1 else 'shop_glass', None); k.facade((-W / 2, -D / 2, 0), (W / 2, -D / 2, 0), F0, n, 3.6, 3, lambda f, b: GB(f, b), None)
k.facade((W / 2, D / 2, 0), (-W / 2, D / 2, 0), 0, n + 1, zt / (n + 1), 3, lambda f, b: 'huasha_win' if b != 1 else 'huasha_wall', {'ac': 0.35, 'cage': 0, 'eave': False})
for a, b2 in (((W / 2, -D / 2, 0), (W / 2, D / 2, 0)), ((-W / 2, D / 2, 0), (-W / 2, -D / 2, 0))): k.facade(a, b2, 0, n + 1, zt / (n + 1), 3, lambda f, b: 'huasha_win' if b == 1 and f else 'huasha_wall', None)
k.quad((-W / 2, -D / 2, zt), (W / 2, -D / 2, zt), (W / 2, D / 2, zt), (-W / 2, D / 2, zt), 'roof_concrete'); low_parapet(k, -W / 2, W / 2, -D / 2, D / 2, zt, 1.3, 'fin')
fins(k, 0, 0, W, D, F0, zt + 1.3, W / 3, 0.3, 0.2, 'fin', (1, 0, 0, 0)); k.wall_box((-W / 2, -D / 2), (W / 2, -D / 2), F0 - 0.3, F0, 1.0, 'fin', 'fin', 'fin', 'concrete')
k.box(-1, 2.6, zt, 6, 5, 3.4, 'huasha_wall', 'roof_concrete'); hvac(k, ((3.6, -2.5),), zt, 2.6, 2.2, 1.8); k.cylinder(-1, 2.6, zt + 3.4, 1.0, 2.0, 'tank', 8)
for i, z in enumerate((F0 + 0.6, F0 + 4.6, F0 + 8.6)): sign_side(k, 5.9, -D / 2, z, 0.9, 3.6, (1, 3, 0)[i])
parts['TW_Office_Small_10F'] = k.done('TW_Office_Small_10F')

# 電梯大樓 9F：棕色磁磚、兩側陽台、中央樓梯間凸出屋頂
k = Kit(next(seed)); W, D, F0 = 20.4, 14.0, 4.2; n = 8; zt = k.block(0, 0, W, D, 0, 1, F0, lambda f, b: ('shop', 'shop_b', 'shutter', 'shop_glass', 'shop')[b % 5], bay_w=4.1, detail={'ac': 0, 'cage': 0, 'sign': 0.0})
zt = k.block(0, 0, W, D, F0, n, 3.25, lambda f, b: ('brown_balc', 'brown_win', 'huasha_wall', 'brown_win', 'brown_balc')[b % 5], bay_w=4.1, detail={'ac': 0.3, 'cage': 0.0, 'sign': 0, 'eave': False, 'rail': 'glass_rail'})
low_parapet(k, -W / 2, W / 2, -D / 2, D / 2, zt, 1.2, 'huasha_wall'); k.wall_box((-2.1, -D / 2), (2.1, -D / 2), F0, zt + 3.4, 0.5, 'huasha_wall', 'huasha_wall', 'huasha_wall', 'huasha_wall')
for z in range(n): k.quad((-1.0, -D / 2 - 0.52, F0 + z * 3.25 + 1.0), (1.0, -D / 2 - 0.52, F0 + z * 3.25 + 1.0), (1.0, -D / 2 - 0.52, F0 + z * 3.25 + 2.6), (-1.0, -D / 2 - 0.52, F0 + z * 3.25 + 2.6), 'glass_rail')
k.box(0, -2.4, zt, 6.4, 8.8, 3.4, 'huasha_wall', 'roof_concrete'); k.box(0, -2.4, zt + 3.4, 7.2, 9.6, 0.35, 'roof_dark', 'roof_dark')
for x in (-6.5, 6.5): k.cylinder(x, 3.4, zt, 1.0, 2.2, 'tank', 8)
shed(k, 6.2, -2.8, zt, 5.4, 5.0, 2.5, 'metal_green'); parts['TW_Elevator_9F'] = k.done('TW_Elevator_9F')

# 旅館 14F：窄面高樓、小窗格、整面直式招牌與燈帶
k = Kit(next(seed)); W, D, F0 = 14.2, 17.0, 4.8; n = 13; k.block(0, 0, W, D, 0, 1, F0, lambda f, b: 'lobby', bay_w=3.6)
zt = k.block(0, 0, W, D, F0, n, 3.3, lambda f, b: 'granite' if b == 0 else ('lime_win0' if (f + b) % 2 else 'lime_win1'), bay_w=3.55); k.wall_box((-W / 2, -D / 2), (W / 2, -D / 2), F0 - 0.6, F0 - 0.1, 2.0, 'led_band', 'led_band', 'fin', 'concrete')
low_parapet(k, -W / 2, W / 2, -D / 2, D / 2, zt, 1.4, 'granite')
for a, b2 in (((-W / 2, -D / 2), (W / 2, -D / 2)), ((W / 2, -D / 2), (W / 2, D / 2)), ((-W / 2, D / 2), (-W / 2, -D / 2))): k.wall_box(a, b2, zt + 0.1, zt + 0.7, 0.2, 'led_band', 'led_band', 'fin', 'fin')
k.box(0, 2, zt, 8, 7, 4.0, 'granite', 'roof_concrete'); hvac(k, ((-4.6, -5), (4.6, -5)), zt, 2.8, 2.4, 1.8); k.cylinder(1.5, 2, zt + 4.0, 1.0, 2.0, 'tank', 8)
k.wall_box((-W / 2 + 0.35, -D / 2), (-W / 2 + 3.2, -D / 2), F0 + 3, F0 + 20, 0.25, 'fin', 'fin', 'fin', 'fin'); yq = -D / 2 - 0.27
k.quad((-W / 2 + 0.5, yq, F0 + 3.2), (-W / 2 + 3.05, yq, F0 + 3.2), (-W / 2 + 3.05, yq, F0 + 19.8), (-W / 2 + 0.5, yq, F0 + 19.8), 'sign_sheet', uv_v(1)); parts['TW_Hotel_14F'] = k.done('TW_Hotel_14F')

# 退縮式住宅大樓 26F：深色石材四角、淺色陽台、三段退縮的頂冠
k = Kit(next(seed)); F0, FL, n = 6.2, 3.35, 23; k.block(0, 0, 26.4, 24.6, 0, 1, F0, lambda f, b: 'lobby' if b % 3 else 'granite', roof='green_roof', bay_w=4.4); low_parapet(k, -13.2, 13.2, -12.3, 12.3, F0, 1.0, 'granite')
z1 = F0 + n * FL
for sx in (-1, 1):                                                                             # 四角：只有外側兩面開窗，內側貼著十字翼、用整片牆
    for sy in (-1, 1):
        x0, x1, y0, y1 = sx * 7.3 - 3.2, sx * 7.3 + 3.2, sy * 6.4 - 3.2, sy * 6.4 + 3.2
        for a, b2, out in (((x0, y0), (x1, y0), sy < 0), ((x1, y0), (x1, y1), sx > 0), ((x1, y1), (x0, y1), sy > 0), ((x0, y1), (x0, y0), sx < 0)):
            if out: k.facade((*a, 0), (*b2, 0), F0, n, FL, 2, lambda f, b: 'granite_win0' if (f + b) % 3 else 'granite_win1', None)
            else: k.quad((*a, F0), (*b2, F0), (*b2, z1), (*a, z1), 'granite')
        k.quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), 'green_roof')
k.block(0, 0, 8.4, 17.6, F0, n, FL, lambda f, b: 'lime_balc0' if (f * 3 + b) % 5 < 3 else 'lime_balc1', bay_w=4.2, detail={'ac': 0, 'cage': 0, 'sign': 0, 'eave': False, 'rail': 'glass_rail'}, sides=(1, 0, 1, 0))
k.block(0, 0, 19.2, 6.6, F0, n, FL, lambda f, b: 'lime_win0' if (f + b) % 2 else 'lime_win1', bay_w=3.3)
for sx in (-1, 1):
    for sy in (-1, 1): low_parapet(k, sx * 7.3 - 3.2, sx * 7.3 + 3.2, sy * 6.4 - 3.2, sy * 6.4 + 3.2, z1, 1.3, 'granite')
z2 = k.block(0, 0, 15.5, 14.0, z1, 2, FL, lambda f, b: 'lime_win0', bay_w=3.9); low_parapet(k, -7.75, 7.75, -7, 7, z2, 1.0, 'lime'); z3 = z2 + 5.0; k.box(0, 0, z2, 9, 8, 5.0, 'lime', 'roof_concrete')
for x in (-4.2, 4.2):
    for y in (-3.7, 3.7): k.box(x, y, z2, 0.9, 0.9, 7.2, 'granite', 'granite')
for y in (-3.7, 3.7): k.box(0, y, z2 + 6.4, 9.3, 0.9, 0.8, 'granite', 'granite')
for x in (-4.2, 4.2): k.box(x, 0, z2 + 6.4, 0.9, 6.5, 0.8, 'granite', 'granite')
parts['TW_Residential_26F_B'] = k.done('TW_Residential_26F_B')

# 板式辦公大樓 18F：長向玻璃帷幕與水平遮陽板、短向石材實牆
k = Kit(next(seed)); W, D, F0, n = 44.0, 17.0, 5.6, 17; k.block(0, 0, W, D, 0, 1, F0, lambda f, b: 'lobby', bay_w=4.4); z1 = F0 + n * 3.9
for a, b2 in (((-W / 2, -D / 2), (W / 2, -D / 2)), ((W / 2, D / 2), (-W / 2, D / 2))):
    k.facade((*a, 0), (*b2, 0), F0, n, 3.9, 10, lambda f, b: 'louvre' if f == 8 else GA(f, b), None)
    for f in range(n + 1): k.wall_box(a, b2, F0 + f * 3.9 - 0.18, F0 + f * 3.9 + 0.12, 0.7, 'fin', 'fin', 'fin', 'fin')
for a, b2 in (((W / 2, -D / 2), (W / 2, D / 2)), ((-W / 2, D / 2), (-W / 2, -D / 2))): k.facade((*a, 0), (*b2, 0), F0, n, 3.9, 3, lambda f, b: 'granite_win0' if b == 1 else 'granite', None)
k.quad((-W / 2, -D / 2, z1), (W / 2, -D / 2, z1), (W / 2, D / 2, z1), (-W / 2, D / 2, z1), 'roof_concrete'); low_parapet(k, -W / 2, W / 2, -D / 2, D / 2, z1, 1.4, 'granite')
k.block(0, 0.5, 26, 9, z1, 1, 4.6, lambda f, b: 'louvre' if b % 2 else 'granite', bay_w=4.3); hvac(k, ((-17.5, 0), (17.5, 0)), z1, 4.4, 6, 2.4); k.wall_box((-6.6, -D / 2), (6.6, -D / 2), 4.4, 4.9, 3.0, 'fin', 'fin', 'fin', 'concrete')
parts['TW_Office_Slab_18F'] = k.done('TW_Office_Slab_18F')

exec(compile('\n' * (_V03[:_V03.index('\ndef tris(o):')].count('\n') + 1) + 'def tris(o):' + _TAIL, 'build_city_kit_v03.py（匯出）', 'exec'))
