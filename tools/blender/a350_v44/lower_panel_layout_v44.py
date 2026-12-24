# A350-1000 v44：主儀表板下半部的面板版面與貼圖。
#
# 面板標字畫在頂板貼圖下方原本空白的帶狀區（2,048 × 約 570 像素），像素密度與頂板相同、不增加貼圖。
# 主儀表板在座艙圖集裡只有每公尺 522 像素，8 mm 以下的字會糊掉，因此圖集裡的舊標字框改為留白。
#
# 面板座標：px＝距主儀表板左緣（公尺，向右）、py＝沿面板距上緣（公尺，向下）。
# 分區、標字與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）。
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v43'))
import overhead_layout_v43 as OL  # noqa: E402

OV, TX = OL.OV, OL.TX
CT = TX.CT
CX = 0.98                                                                    # 主儀表板中線的 px
STRIP_Y = OL.H + 0.004                                                       # 帶狀區上緣（頂板版面座標）

# 名稱：(px 左緣, py 上緣, 寬, 高, 貼圖 x, 貼圖 y, 是否轉 90°)
PLATES = {
    'gear': (CX + 0.195, 0.385, 0.140, 0.268, 0.004, STRIP_Y, True),
    'stby': (CX - 0.335, 0.385, 0.140, 0.140, 0.325, STRIP_Y, False),
    'clock': (CX - 0.335, 0.533, 0.140, 0.100, 0.687, STRIP_Y, False),
    'brake': (CX - 0.560, 0.385, 0.210, 0.092, 0.471, STRIP_Y, False),
    'abrk': (CX + 0.350, 0.385, 0.210, 0.092, 0.471, STRIP_Y + 0.096, False),
}
# 按鍵（面板, 標字, 面板內中心 x, y）與撥動開關（另加上下檔位字、目前位置）
PB_W, PB_H = 0.035, 0.028
BUTTONS = [
    ('brake', 'BRK FAN', 0.036, 0.058), ('brake', 'TERR ON ND', 0.174, 0.058),
    ('abrk', 'LO', 0.036, 0.058), ('abrk', 'MED', 0.082, 0.058), ('abrk', 'MAX', 0.128, 0.058),
    ('clock', 'CHR', 0.034, 0.080), ('clock', 'RST', 0.106, 0.080),
]
CLOCK_PB = (0.026, 0.014)
TOGGLES = [('brake', 'A/SKID N/W', 0.105, 0.058, 'ON', 'OFF', 1), ('abrk', 'PANEL LT', 0.178, 0.058, 'BRT', 'DIM', 1)]
# 即時畫面（面板, 面板內中心 x, y, 寬, 高）與畫布分格（左, 上, 右, 下；像素，畫布 512 × 256，與 cockpitAuxDisplay.ts 相同）
SCREENS = {
    'stby': ('stby', 0.070, 0.070, 0.108, 0.108, (0, 0, 256, 256)),
    'gear': ('gear', 0.070, 0.048, 0.112, 0.056, (256, 0, 512, 128)),
    'clock': ('clock', 0.070, 0.036, 0.096, 0.036, (256, 128, 512, 224)),
}
ABRK_LIGHTS = [(i, 0.036 + 0.046 * i, 0.066, 0.022, 0.0040, (256 + 85 * i, 226, 256 + 85 * (i + 1), 254)) for i in range(3)]
SLOT = (0.070, 0.176, 0.026, 0.150)                                          # 起落架手柄滑槽：面板內中心與寬高


def size(name):
    return PLATES[name][2:4]


def uv(name, x, y):
    """面板內座標 → 貼圖 UV。"""
    _, _, w, _, tx, ty, turned = PLATES[name]
    return OL.uv(tx + y, ty + w - x) if turned else OL.uv(tx + x, ty + y)


class Canvas(OL.Canvas):
    def __init__(self, font, w, h):
        self.ppm = OV.PPM * OV.SUPERSAMPLE
        self.img = Image.new('RGB', (round(w * self.ppm), round(h * self.ppm)), OL.PANEL)
        self.d = ImageDraw.Draw(self.img)
        self.font_path = font
        self._fonts = {}


def draw(c, name):
    w, h = size(name)
    c.rect(0, 0, w, h, fill=OL.PANEL, outline=(84, 90, 98), w=0.0009)
    for sx in (0.006, w - 0.006):
        for sy in (0.006, h - 0.006):
            c.circle(sx, sy, 0.0028, fill=(96, 102, 110), outline=(36, 39, 44), w=0.0007)
            c.line(sx - 0.0016, sy - 0.0009, sx + 0.0016, sy + 0.0009, fill=(36, 39, 44), w=0.0007)
    title = {'gear': 'LDG GEAR', 'brake': 'BRAKES', 'abrk': 'AUTO BRK', 'clock': 'CLOCK'}.get(name)
    if title:
        c.text(w / 2, 0.0105, title, 0.0074)
        tw = len(title) * 0.0031 + 0.006
        for a, b in ((0.013, w / 2 - tw), (w / 2 + tw, w - 0.013)):
            c.line(a, 0.0105, b, 0.0105, fill=OL.FLOW, w=0.0009)
    for plate, x, y, sw, sh, _ in SCREENS.values():
        if plate == name:
            c.rect(x - sw / 2 - 0.003, y - sh / 2 - 0.003, x + sw / 2 + 0.003, y + sh / 2 + 0.003, fill=(14, 16, 19), outline=(110, 116, 124), w=0.0009, r=0.002)
    for plate, cap, x, y in BUTTONS:
        if plate != name:
            continue
        bw, bh = CLOCK_PB if name == 'clock' else (PB_W, PB_H)
        c.rect(x - bw / 2, y - bh / 2, x + bw / 2, y + bh / 2, fill=OV.BTN, outline=OV.BTN_EDGE, w=0.0010, r=0.0018)
        if name == 'clock':
            c.text(x, y, cap, 0.0056)
        else:
            c.text(x, y - 0.0215, cap, 0.0054, fill=OV.LABEL)
            if name == 'brake':
                c.text(x, y - 0.0060, 'HOT' if cap == 'BRK FAN' else 'FAULT', 0.0050, fill=OL.GHOST)
                c.text(x, y + 0.0065, 'ON', 0.0050, fill=OL.GHOST)
            else:
                c.text(x, y - 0.0055, 'DECEL', 0.0046, fill=OL.GHOST)
    for plate, cap, x, y, hi, lo, _ in TOGGLES:
        if plate != name:
            continue
        c.rect(x - 0.008, y - 0.016, x + 0.008, y + 0.016, fill=(44, 48, 54), outline=(96, 102, 110), w=0.0008, r=0.002)
        c.text(x, y - 0.0225, cap, 0.0054, fill=OV.LABEL)
        c.text(x + 0.0098, y - 0.010, hi, 0.0042, fill=OV.LABEL, anchor='lm')
        c.text(x + 0.0098, y + 0.010, lo, 0.0042, fill=OV.LABEL, anchor='lm')
    if name == 'gear':
        x, y, sw, sh = SLOT
        c.rect(x - sw / 2, y - sh / 2, x + sw / 2, y + sh / 2, fill=(10, 11, 13), outline=(110, 116, 124), w=0.0010, r=0.004)
        for lab, ly, d in (('UP', y - 0.052, -1), ('DOWN', y + 0.052, 1)):
            c.text(x + 0.040, ly, lab, 0.0078)
            c.text(x - 0.040, ly, lab, 0.0078)
            for ax in (x - 0.040, x + 0.040):
                ty = ly + d * 0.013
                for k in range(5):                                           # 小箭頭
                    c.line(ax - 0.004 + k * 0.001, ty + d * k * 0.001, ax + 0.004 - k * 0.001, ty + d * k * 0.001, w=0.0011)


def draw_blank_panel(c):
    """座艙圖集的主儀表板：同 v05，但移除螢幕下方六個標字框。"""
    w, h = c.w_m, c.h_m
    for k in range(1, 8):
        c.line(w * k / 8, 0, w * k / 8, h, fill=(40, 44, 50), w=0.002)
    c.line(0, h * 0.512, w, h * 0.512, fill=(40, 44, 50), w=0.002)
    x = 0.023
    while x < w:
        for y in (0.014, h - 0.014):
            c.circle(x, y, 0.004, fill=(80, 86, 94))
        x += 0.122


def build(font_dir, out_dir, base_v43, emis_v43, tag='v44'):
    """在 v43 頂板貼圖的空白帶加上面板；回傳（底色、背光）路徑。"""
    font = os.path.join(font_dir, TX.FONT)
    paths = []
    for kind, src in (('BaseColor', base_v43), ('Emissive', emis_v43)):
        img = Image.open(src).convert('RGB')
        for name, (_, _, w, h, tx, ty, turned) in PLATES.items():
            c = Canvas(font, w, h)
            if kind == 'Emissive':
                c.img.paste(TX.glow(OL.PANEL), (0, 0, *c.img.size))
                c.d = TX.GlowDraw(ImageDraw.Draw(c.img))
            draw(c, name)
            small = c.img.resize((round(w * OV.PPM), round(h * OV.PPM)), Image.LANCZOS)
            if turned:
                small = small.transpose(Image.ROTATE_90)
            at = (round(tx * OV.PPM), round(ty * OV.PPM))
            if at[0] + small.width > OV.TEX_W or at[1] + small.height > OV.TEX_H or at[1] < OV.USED_H:
                raise SystemExit(f'面板 {name} 超出貼圖空白帶')
            img.paste(small, at)
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
