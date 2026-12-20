"""A350-1000 駕駛艙面板圖集（2048²）程序化產生。

圖集區塊（像素，原點左上）：
- PANEL   (0, 0)–(1024, 512)：主儀表板與遮光罩面板底色、接縫、標籤
- FCU     (1024, 0)–(2048, 256)：遮光罩飛航控制面板（速度／航向／高度／垂直速度視窗與標籤）
- EFIS    (1024, 256)–(2048, 512)：左右 EFIS 控制面板
- OVHD    (0, 512)–(1024, 1536)：頂板開關格（按鈕外框、指示燈字樣、系統分區）
- PED     (1024, 512)–(2048, 1024)：中央台上表面（引擎主開關、無線電面板、推力刻度）
- KEYS    (1024, 1024)–(2048, 1536)：鍵盤游標控制單元（KCCU）按鍵
- SWATCH  (0, 1536)–(2048, 2048)：純色色塊（內牆、地板、座椅、黑色、金屬…）

另輸出夜間背光貼圖 T_SLX_Cockpit_v03_Emissive（面板字樣與指示燈，F5）。

按鈕與標籤的排列是遊戲用的示意配置，不是 Airbus 實機面板（需驗證）。
"""
import os

from PIL import Image, ImageDraw, ImageFont, ImageChops

SIZE = 2048
REGIONS = {
    'PANEL': (0, 0, 1024, 512),
    'FCU': (1024, 0, 2048, 256),
    'EFIS': (1024, 256, 2048, 512),
    'OVHD': (0, 512, 1024, 1536),
    'PED': (1024, 512, 2048, 1024),
    'KEYS': (1024, 1024, 2048, 1536),
}
# 純色色塊：名稱 → (sRGB, 粗糙度, 金屬度)
SWATCHES = {
    'trim': ((178, 184, 190), 0.75, 0.0),      # 內牆淺灰藍
    'trim_dark': ((96, 102, 110), 0.7, 0.0),
    'panel': ((52, 57, 64), 0.6, 0.0),         # 面板深灰
    'floor': ((58, 60, 64), 0.9, 0.0),
    'seat': ((44, 47, 52), 0.95, 0.0),         # 座椅布面
    'leather': ((70, 58, 48), 0.55, 0.0),
    'black': ((14, 15, 17), 0.85, 0.0),       # 遮光罩防眩霧黑
    'metal': ((150, 152, 156), 0.35, 1.0),
    'knob': ((30, 31, 34), 0.45, 0.0),
    'white': ((230, 232, 234), 0.5, 0.0),
    'amber': ((255, 176, 40), 0.4, 0.0),
    'bezel': ((24, 26, 29), 0.5, 0.0),
}
SW_X0, SW_Y0, SW_CELL = 0, 1536, 128


def swatch_uv(name):
    """色塊中心的 UV（Blender：v 向上）。"""
    i = list(SWATCHES).index(name)
    cx = SW_X0 + (i % 16) * SW_CELL + SW_CELL / 2
    cy = SW_Y0 + (i // 16) * SW_CELL + SW_CELL / 2
    return cx / SIZE, 1 - cy / SIZE


def region_uv(name, u, v):
    """區塊內正規化座標 (u 向右, v 向上) → 圖集 UV。"""
    x0, y0, x1, y1 = REGIONS[name]
    x = x0 + (x1 - x0) * u
    y = y1 - (y1 - y0) * v
    return x / SIZE, 1 - y / SIZE


def _font(font_dir, px):
    for name in ('NotoSerifTC-latin-600.ttf', 'CormorantGaramond-600.ttf'):
        p = os.path.join(font_dir, name)
        if os.path.exists(p):
            return ImageFont.truetype(p, px)
    return ImageFont.load_default()


def build(font_dir, out_dir):
    base = Image.new('RGB', (SIZE, SIZE), SWATCHES['panel'][0])
    orm = Image.new('RGB', (SIZE, SIZE), (255, int(0.6 * 255), 0))
    d = ImageDraw.Draw(base)
    od = ImageDraw.Draw(orm)
    f_s = _font(font_dir, 16)
    f_m = _font(font_dir, 22)
    f_l = _font(font_dir, 34)
    WHITE = (226, 230, 233)
    LABEL = (200, 205, 210)
    GREEN = (60, 240, 106)
    AMBER = (255, 176, 32)
    DARK = (22, 24, 27)

    # 色塊
    for i, (name, (rgb, rough, metal)) in enumerate(SWATCHES.items()):
        x = SW_X0 + (i % 16) * SW_CELL
        y = SW_Y0 + (i // 16) * SW_CELL
        d.rectangle((x, y, x + SW_CELL - 1, y + SW_CELL - 1), fill=rgb)
        od.rectangle((x, y, x + SW_CELL - 1, y + SW_CELL - 1), fill=(255, int(rough * 255), int(metal * 255)))

    # PANEL：深灰底、面板接縫與固定螺絲
    x0, y0, x1, y1 = REGIONS['PANEL']
    for k in range(1, 8):
        x = x0 + k * 128
        d.line((x, y0, x, y1), fill=(40, 44, 50), width=2)
    d.line((x0, y0 + 262, x1, y0 + 262), fill=(40, 44, 50), width=2)
    for x in range(x0 + 12, x1, 64):
        for y in (y0 + 10, y1 - 10):
            d.ellipse((x - 3, y - 3, x + 3, y + 3), fill=(80, 86, 94))
    # 螢幕下方小面板標籤（左右各三；中央留給 SD 螢幕與起落架桿）
    for i, txt in enumerate(('BRK FAN', 'A/SKID', 'CHRONO', 'L/G', 'AUTO BRK', 'ISIS')):
        cx = x0 + (70, 175, 280, 744, 849, 954)[i]
        d.rectangle((cx - 48, y0 + 292, cx + 48, y0 + 352), outline=(90, 96, 104), width=2)
        d.text((cx - 40, y0 + 302), txt, fill=LABEL, font=f_s)

    # FCU：四個數字視窗與標籤
    x0, y0, x1, y1 = REGIONS['FCU']
    d.rectangle((x0, y0, x1 - 1, y1 - 1), fill=(46, 50, 57))
    for i, (lab, val) in enumerate((('SPD', '250'), ('HDG', '360'), ('ALT', '05000'), ('V/S', '-----'))):
        cx = x0 + 128 + i * 256
        d.text((cx - 30, y0 + 18), lab, fill=WHITE, font=f_m)
        d.rectangle((cx - 90, y0 + 56, cx + 90, y0 + 120), fill=DARK, outline=(90, 96, 104), width=2)
        d.text((cx - 70, y0 + 64), val, fill=AMBER, font=f_l)
        d.ellipse((cx - 40, y0 + 140, cx + 40, y0 + 220), outline=(110, 116, 124), width=3)
    for i, lab in enumerate(('AP1', 'AP2', 'A/THR', 'LOC', 'APPR', 'EXPED')):
        cx = x0 + 60 + i * 170
        d.rectangle((cx - 34, y0 + 226, cx + 34, y0 + 250), fill=(30, 33, 37), outline=(120, 126, 134))
        d.text((cx - 28, y0 + 228), lab, fill=WHITE, font=f_s)

    # EFIS：兩塊控制面板
    x0, y0, x1, y1 = REGIONS['EFIS']
    d.rectangle((x0, y0, x1 - 1, y1 - 1), fill=(46, 50, 57))
    for side in range(2):
        bx = x0 + side * 512
        d.rectangle((bx + 8, y0 + 8, bx + 504, y1 - 8), outline=(90, 96, 104), width=2)
        d.text((bx + 20, y0 + 16), 'EFIS', fill=WHITE, font=f_m)
        for j, lab in enumerate(('CSTR', 'WPT', 'VOR', 'NDB', 'ARPT')):
            cx = bx + 60 + j * 90
            d.rectangle((cx - 32, y0 + 60, cx + 32, y0 + 96), fill=(30, 33, 37), outline=(120, 126, 134))
            d.text((cx - 26, y0 + 66), lab, fill=WHITE, font=f_s)
        d.ellipse((bx + 70, y0 + 120, bx + 190, y0 + 240), outline=(110, 116, 124), width=3)
        d.ellipse((bx + 300, y0 + 120, bx + 420, y0 + 240), outline=(110, 116, 124), width=3)
        d.text((bx + 96, y0 + 168), 'MODE', fill=LABEL, font=f_s)
        d.text((bx + 326, y0 + 168), 'RANGE', fill=LABEL, font=f_s)

    # OVHD：系統分區與按鈕格
    x0, y0, x1, y1 = REGIONS['OVHD']
    d.rectangle((x0, y0, x1 - 1, y1 - 1), fill=(150, 156, 163))
    systems = ['ADIRS', 'FLT CTL', 'EVAC', 'ELEC', 'HYD', 'FUEL', 'APU', 'AIR', 'ANTI ICE', 'EXT LT', 'INT LT', 'WIPER',
               'ENG', 'OXY', 'CALLS', 'CARGO']
    cols, rows = 4, 4
    cw, ch = (x1 - x0) // cols, (y1 - y0) // rows
    for r in range(rows):
        for c in range(cols):
            bx, by = x0 + c * cw, y0 + r * ch
            d.rectangle((bx + 6, by + 6, bx + cw - 6, by + ch - 6), fill=(56, 61, 68), outline=(30, 32, 36), width=3)
            d.text((bx + 16, by + 12), systems[r * cols + c], fill=WHITE, font=f_m)
            for i in range(3):
                for j in range(3):
                    px = bx + 30 + j * 72
                    py = by + 52 + i * 62
                    d.rectangle((px, py, px + 46, py + 40), fill=(26, 28, 31), outline=(140, 146, 152), width=2)
                    d.text((px + 5, py + 2), 'ON' if (i + j) % 2 == 0 else 'OFF', fill=(210, 215, 220), font=f_s)
                    if (i * 3 + j + r + c) % 5 == 0:
                        d.text((px + 3, py + 20), 'FAULT', fill=AMBER, font=f_s)

    # PED：中央台上表面
    x0, y0, x1, y1 = REGIONS['PED']
    d.rectangle((x0, y0, x1 - 1, y1 - 1), fill=(48, 52, 58))
    # 推力刻度（左右）
    for side in range(2):
        bx = x0 + 120 + side * 260
        d.rectangle((bx - 40, y0 + 20, bx + 40, y0 + 250), fill=(36, 39, 44), outline=(100, 106, 114), width=2)
        for k, lab in enumerate(('TOGA', 'FLX', 'CL', 'IDLE', 'REV')):
            d.text((bx + 48, y0 + 24 + k * 48), lab, fill=WHITE, font=f_s)
            d.line((bx - 40, y0 + 34 + k * 48, bx - 20, y0 + 34 + k * 48), fill=WHITE, width=2)
    # 襟翼、減速板刻度
    for k, lab in enumerate(('0', '1', '2', '3', 'FULL')):
        d.text((x0 + 760, y0 + 30 + k * 44), lab, fill=WHITE, font=f_m)
    d.text((x0 + 720, y0 + 0), 'FLAPS', fill=LABEL, font=f_s)
    for k, lab in enumerate(('RET', '1/2', 'FULL')):
        d.text((x0 + 600, y0 + 40 + k * 70), lab, fill=WHITE, font=f_s)
    # 引擎主開關
    d.rectangle((x0 + 100, y0 + 280, x0 + 500, y0 + 380), fill=(36, 39, 44), outline=(100, 106, 114), width=2)
    d.text((x0 + 120, y0 + 290), 'ENG 1        MASTER        ENG 2', fill=WHITE, font=f_m)
    d.ellipse((x0 + 150, y0 + 320, x0 + 200, y0 + 370), fill=(200, 40, 30))
    d.ellipse((x0 + 400, y0 + 320, x0 + 450, y0 + 370), fill=(200, 40, 30))
    # 無線電／音訊面板
    for side in range(2):
        bx = x0 + 40 + side * 500
        d.rectangle((bx, y0 + 400, bx + 440, y1 - 20), fill=(34, 37, 42), outline=(100, 106, 114), width=2)
        d.text((bx + 12, y0 + 408), 'RMP', fill=WHITE, font=f_m)
        d.rectangle((bx + 20, y0 + 450, bx + 200, y0 + 490), fill=DARK)
        d.text((bx + 30, y0 + 454), '118.100', fill=GREEN, font=f_m)
        d.rectangle((bx + 230, y0 + 450, bx + 410, y0 + 490), fill=DARK)
        d.text((bx + 240, y0 + 454), '121.500', fill=GREEN, font=f_m)

    # KEYS：KCCU 鍵盤
    x0, y0, x1, y1 = REGIONS['KEYS']
    d.rectangle((x0, y0, x1 - 1, y1 - 1), fill=(40, 43, 48))
    keys = 'QWERTYUIOPASDFGHJKLZXCVBNM'
    for i, ch_ in enumerate(keys):
        r, c = divmod(i, 10)
        px = x0 + 40 + c * 64 + r * 20
        py = y0 + 220 + r * 64
        d.rounded_rectangle((px, py, px + 54, py + 54), radius=6, fill=(26, 28, 31), outline=(110, 116, 124))
        d.text((px + 18, py + 14), ch_, fill=WHITE, font=f_m)
    for i in range(10):
        px = x0 + 700 + (i % 3) * 64
        py = y0 + 220 + (i // 3) * 64
        d.rounded_rectangle((px, py, px + 54, py + 54), radius=6, fill=(26, 28, 31), outline=(110, 116, 124))
        d.text((px + 20, py + 14), str((i + 1) % 10), fill=WHITE, font=f_m)
    d.ellipse((x0 + 420, y0 + 30, x0 + 600, y0 + 190), fill=(30, 32, 36), outline=(120, 126, 134), width=3)
    d.text((x0 + 40, y0 + 40), 'KCCU', fill=WHITE, font=f_l)

    os.makedirs(out_dir, exist_ok=True)
    pb = os.path.join(out_dir, 'T_SLX_Cockpit_v03_BaseColor.png')
    po = os.path.join(out_dir, 'T_SLX_Cockpit_v03_ORM.png')
    base.save(pb)
    orm.save(po)
    # 夜間背光（F5）：只讓標字與指示燈保留原色；其餘為原色 7%（座艙泛光燈的微弱照明）。
    # 標字判定：白／淺灰字（亮度 > 185）或高飽和指示色（max−min > 80 且 max > 140）。
    # 不能只看亮度：頂板底色 (150,156,163) 與按鈕外框 (140,146,152) 亮度也在 140 以上。
    r_, g_, b_ = base.split()
    hi = ImageChops.lighter(ImageChops.lighter(r_, g_), b_)
    lo = ImageChops.darker(ImageChops.darker(r_, g_), b_)
    sat = ImageChops.subtract(hi, lo).point(lambda v: 255 if v > 80 else 0)
    bright_hi = hi.point(lambda v: 255 if v > 140 else 0)
    white = base.convert('L').point(lambda v: 255 if v > 185 else 0)
    lum = ImageChops.lighter(white, ImageChops.multiply(sat, bright_hi))
    lum.paste(0, (0, SW_Y0, SIZE, SIZE))
    flood = base.point(lambda v: int(v * 0.07))
    emissive = Image.composite(base, flood, lum)
    pe = os.path.join(out_dir, 'T_SLX_Cockpit_v03_Emissive.png')
    emissive.save(pe)
    return pb, po, pe
