# A350-1000 v46：遮光罩控制面板（中央飛航控制面板 FCU、左右 EFIS 控制面板）的版面與貼圖。
#
# 舊版畫在座艙圖集的 FCU、EFIS_L、EFIS_R 三個區塊，橫向每公尺只有 914～1,219 像素。頂板自 v08 起有自己的
# 貼圖，圖集裡原本給頂板用的區塊（1,024 × 1,024 像素）沒有任何網格使用；本版把三塊面板改畫在這裡，
# 每公尺 1,800 像素，不增加貼圖。FCU 寬 1.12 m，分左右兩半存放。
#
# 座標：每塊面板以左上角為原點，x 向右、y 向下，單位公尺。
# 按鍵種類、排列與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）；按鍵與旋鈕不能用滑鼠操作。
import math
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v45'))
import quadrant_layout_v45 as QL  # noqa: E402

OL, OV, TX, CT = QL.OL, QL.OV, QL.TX, QL.CT

PPM = 1800                                  # 貼圖每公尺像素
SS = 3                                      # 超取樣
H = 0.090                                   # 三塊面板同高
FCU_W, EFIS_W = 1.12, 0.42
AREA = (0, 512, 1024, 1536)                 # 圖集內可用範圍
# 貼圖片段：面板, 起點 x, 寬, 圖集左上角
TILES = {
    'fcu_l': ('fcu', 0.0, 0.56, (8, 520)),
    'fcu_r': ('fcu', 0.56, 0.56, (8, 698)),
    'efis_l': ('efis_l', 0.0, EFIS_W, (8, 876)),
    'efis_r': ('efis_r', 0.0, EFIS_W, (8, 1054)),
}
FACE = CT.FACE
EDGE = (90, 96, 104)
GREY = (150, 156, 163)
BTN = (30, 33, 37)
BTN_EDGE = (120, 126, 134)
SPLIT = 0.56

# ── FCU（x 由面板中心起算）────────────────────────────────────────────────
WINDOWS = (('SPD', 'MACH', -0.42), ('HDG', 'TRK', -0.14), ('ALT', None, 0.14), ('V/S', 'FPA', 0.42))
WIN = (0.084, 0.016, 0.021)                 # 顯示窗寬、高、中心距上緣（同 v34）
KNOB_Y = 0.055
KNOB_R = 0.0175
FCU_BTN = (0.048, 0.024, 0.055)             # 主要按鍵寬、高、中心距上緣（同 v25）
FCU_BUTTONS = (('AP1', -0.31), ('AP2', -0.25), ('A/THR', -0.03), ('LOC', 0.03), ('APPR', 0.25), ('EXPED', 0.31))
BAR_DY = 0.0066                             # 指示條在按鍵中心下方
SMALL_BTN = (0.048, 0.0165, 0.021)
SMALL_BUTTONS = ((('SPD', 'MACH'), -0.280), (('HDG', 'V/S'), -0.030), (('TRK', 'FPA'), 0.030), (('METRIC', 'ALT'), 0.270))

# ── EFIS（機長側；副駕駛側左右鏡射排列）──────────────────────────────────
BARO_WIN = (0.040, 0.020, 0.050, 0.016)     # 中心 x、y、寬、高
BARO_KNOB = (0.040, 0.060)
EFIS_BTN = (0.031, 0.0165)
SIDE_ROWS = (0.020, 0.043, 0.066)
FLIGHT_COL = (0.091, ('FD', 'LS', 'VV'))
OVERLAY_COL = (0.388, ('TRAF', 'WX', 'TERR'))
FILTERS = (('CSTR', 0.141), ('WPT', 0.186), ('VOR', 0.231), ('NDB', 0.276), ('ARPT', 0.321))
FILTER_BTN = (0.039, 0.0165, 0.020)
ROTARY_Y = 0.063
ROTARIES = {
    'MODE': (0.176, (('LS', -72), ('VOR', -36), ('NAV', 0), ('ARC', 36), ('PLAN', 72)), 36),
    'RANGE': (0.288, (('10', -80), ('20', -50), ('40', -18), ('80', 18), ('160', 50), ('320', 80)), -80),
}


def flip(panel, x):
    """副駕駛側 EFIS 的橫向位置。"""
    return EFIS_W - x if panel == 'efis_r' else x


def width(panel):
    return FCU_W if panel == 'fcu' else EFIS_W


def tile_uv(tile, x, y):
    """面板座標 → 圖集 UV（Blender：v 向上）。"""
    _, x0, _, (px, py) = TILES[tile]
    return (px + (x - x0) * PPM) / CT.SIZE, 1 - (py + y * PPM) / CT.SIZE


def buttons(panel):
    """（中心 x、y、寬、高）；建置腳本依此做立體按鍵。"""
    if panel == 'fcu':
        w, h, y = FCU_BTN
        sw, sh, sy = SMALL_BTN
        return [(FCU_W / 2 + x, y, w, h) for _, x in FCU_BUTTONS] + [(FCU_W / 2 + x, sy, sw, sh) for _, x in SMALL_BUTTONS]
    w, h = EFIS_BTN
    out = [(flip(panel, col[0]), y, w, h) for col in (FLIGHT_COL, OVERLAY_COL) for y in SIDE_ROWS]
    fw, fh, fy = FILTER_BTN
    return out + [(flip(panel, x), fy, fw, fh) for _, x in FILTERS]


def screws(panel):
    w = width(panel)
    return [(x, y) for x in (0.0065, w - 0.0065) for y in (0.0065, H - 0.0065)]


class Canvas(CT.MetricCanvas):
    def __init__(self, font, w, h):
        self.name, self.w_m, self.h_m = 'glareshield', w, h
        self.ppm = PPM * SS
        self.size = (round(w * self.ppm), round(h * self.ppm))
        self.target = (round(w * PPM), round(h * PPM))
        self.img = Image.new('RGB', self.size, FACE)
        self.d = ImageDraw.Draw(self.img)
        self.font_path = font
        self._fonts = {}


def button(c, x, y, w, h, lines, bar=False, size=0.0072):
    c.rect(x - w / 2 - 0.0012, y - h / 2 - 0.0012, x + w / 2 + 0.0012, y + h / 2 + 0.0012, fill=(14, 15, 17), r=0.0016)
    c.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, fill=BTN, outline=BTN_EDGE, w=0.0007, r=0.0012)
    if len(lines) == 2:
        for k, s in enumerate(lines):
            c.text(x, y + (k - 0.5) * 0.0070, s, 0.0050, fill=CT.WHITE)
        return
    c.text(x, y - (0.0035 if bar else 0.0), lines[0], size, fill=CT.WHITE)
    if bar:                                                                  # 接通指示條（未亮）
        c.rect(x - 0.0152, y + BAR_DY - 0.0021, x + 0.0152, y + BAR_DY + 0.0021, fill=(46, 52, 48))


def window(c, x, y, w, h):
    c.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, fill=CT.DARK, outline=EDGE, w=0.0008)


def border(c, panel):
    c.rect(0, 0, c.w_m, c.h_m, fill=FACE, outline=EDGE, w=0.0009)
    for x, y in screws(panel):
        c.circle(x, y, 0.0032, fill=(30, 33, 37))


def draw_fcu(c, _panel):
    border(c, 'fcu')
    ww, wh, wy = WIN
    for main, alt, kx in WINDOWS:
        cx = FCU_W / 2 + kx
        window(c, cx, wy, ww, wh)
        lx = cx - ww / 2 - 0.006
        c.text(lx, wy - (0.0046 if alt else 0.0), main, 0.0078, fill=CT.WHITE, anchor='rm')
        if alt:                                                              # 目前未選用的單位以灰字表示
            c.text(lx, wy + 0.0050, alt, 0.0056, fill=GREY, anchor='rm')
        for k in range(24):                                                  # 旋鈕外圈刻點
            a = math.radians(15 * k)
            r0, r1 = KNOB_R + 0.0036, KNOB_R + (0.0060 if k % 6 == 0 else 0.0050)
            c.line(cx + r0 * math.sin(a), KNOB_Y - r0 * math.cos(a), cx + r1 * math.sin(a), KNOB_Y - r1 * math.cos(a), fill=GREY, w=0.0007)
    alt = FCU_W / 2 + 0.14
    c.text(alt - 0.0265, KNOB_Y, '100', 0.0062, fill=CT.WHITE, anchor='rm')
    c.text(alt + 0.0265, KNOB_Y, '1000', 0.0062, fill=CT.WHITE, anchor='lm')
    vs = FCU_W / 2 + 0.42
    c.text(vs - 0.0275, KNOB_Y, 'DN', 0.0062, fill=CT.WHITE, anchor='rm')
    c.text(vs + 0.0275, KNOB_Y, 'UP', 0.0062, fill=CT.WHITE, anchor='lm')
    lit = {'AP1', 'AP2', 'A/THR', 'APPR'}
    w, h, y = FCU_BTN
    for lab, x in FCU_BUTTONS:
        button(c, FCU_W / 2 + x, y, w, h, (lab,), bar=lab in lit, size=0.0082)
    w, h, y = SMALL_BTN
    for lines, x in SMALL_BUTTONS:
        button(c, FCU_W / 2 + x, y, w, h, lines)
    for x in (-0.215, -0.085, 0.065, 0.3465):                           # 分區線
        c.line(FCU_W / 2 + x, 0.012, FCU_W / 2 + x, H - 0.012, fill=(64, 70, 78), w=0.0009)


def draw_efis(c, panel):
    border(c, panel)

    def fx(x):
        return flip(panel, x)
    x, y, w, h = BARO_WIN
    window(c, fx(x), y, w, h)
    x, y = BARO_KNOB
    c.text(fx(x), y - 0.0215, 'QNH', 0.0058, fill=CT.WHITE)
    c.text(fx(x), y + 0.0205, 'PULL STD', 0.0050, fill=GREY)
    for k in range(24):
        a = math.radians(15 * k)
        c.line(fx(x) + 0.0148 * math.sin(a), y - 0.0148 * math.cos(a), fx(x) + 0.0160 * math.sin(a), y - 0.0160 * math.cos(a), fill=GREY, w=0.0006)
    w, h = EFIS_BTN
    for cx, labs in (FLIGHT_COL, OVERLAY_COL):
        for lab, y in zip(labs, SIDE_ROWS):
            button(c, fx(cx), y, w, h, (lab,))
    w, h, y = FILTER_BTN
    for lab, cx in FILTERS:
        button(c, fx(cx), y, w, h, (lab,))
    for x in (0.1145, 0.3645):
        c.line(fx(x), 0.010, fx(x), H - 0.010, fill=(64, 70, 78), w=0.0009)
    for name, (x, marks, _) in ROTARIES.items():
        for lab, deg in marks:
            a = math.radians(deg)
            s, q = math.sin(a), math.cos(a)
            c.line(fx(x) + 0.0136 * s, ROTARY_Y - 0.0136 * q, fx(x) + 0.0166 * s, ROTARY_Y - 0.0166 * q, w=0.0009)
            c.text(fx(x) + 0.0205 * s, ROTARY_Y - 0.0218 * q, lab, 0.0056, anchor='mm' if abs(deg) < 20 else ('lm' if deg > 0 else 'rm'))
        c.text(fx(x), ROTARY_Y + 0.0185, name, 0.0056, fill=GREY)


def build(font_dir, out_dir, base, orm, emis, tag='v46'):
    """以 v45 座艙圖集為底，三塊面板畫進未使用的區塊；舊 FCU、EFIS 區塊填回面板底色。回傳三張貼圖路徑。"""
    font = os.path.join(font_dir, TX.FONT)
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = Image.open(src).convert('RGB')
        if kind != 'ORM':
            blank = FACE if kind == 'BaseColor' else TX.glow(FACE)
            img.paste(blank, AREA)
            for name in ('FCU', 'EFIS_L', 'EFIS_R'):
                img.paste(blank, CT.REGIONS[name])
            for panel in ('fcu', 'efis_l', 'efis_r'):
                c = Canvas(font, width(panel), H)
                if kind == 'Emissive':
                    c.img.paste(TX.glow(FACE), (0, 0, *c.img.size))
                    c.d = TX.GlowDraw(ImageDraw.Draw(c.img))
                (draw_fcu if panel == 'fcu' else draw_efis)(c, panel)
                small = c.img.resize(c.target, Image.LANCZOS)
                for owner, x0, w, at in TILES.values():
                    if owner == panel:
                        part = small.crop((round(x0 * PPM), 0, round((x0 + w) * PPM), small.height))
                        if at[0] + part.width > AREA[2] or at[1] + part.height > AREA[3]:
                            raise SystemExit(f'{panel} 超出圖集可用範圍')
                        img.paste(part, at)
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
