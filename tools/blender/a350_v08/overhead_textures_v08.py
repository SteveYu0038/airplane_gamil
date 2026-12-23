"""A350-1000 頂板獨立貼圖 v08（2048 × 4096）程序化產生。

v05～v07 的頂板畫在座艙圖集的 1024² 區塊（0.84 × 1.45 m），約 700 px/m，7.5 mm 的按鍵字只有約 5 px，
Mac 檢核 3 在 1080p 下看不清。v08 把頂板移到獨立貼圖：寬 2048 px 對應 0.84 m（約 2,438 px/m，
字高約 18 px），上方 3,524 px 為頂板，下方剩餘列填底色不使用。

版面沿用 v05（4 × 4 系統分區、每區 3 × 3 按鍵，旋鈕與按鍵的實體位置不變），另加每顆按鍵的功能小字與
分區內的分隔線；按鍵功能名稱是遊戲用的示意配置，不是 Airbus 實機頂板（需驗證）。

字的方向：v05～v07 的字頂朝機頭，駕駛抬頭往上看時（畫面上方＝機尾）字是倒的。v08 改為字頂朝機尾，
與實機頂板相同（抬頭看時字是正的）：貼圖上緣＝機尾、下緣＝機頭。版面座標仍以機頭為原點（與模型旋鈕位置一致），
由畫布在繪製時上下翻轉。
"""
import math
import os

from PIL import Image, ImageChops, ImageDraw, ImageFont

TEX_W, TEX_H = 2048, 4096
PHYS_W, PHYS_H = 0.84, 1.4455
PPM = TEX_W / PHYS_W                    # 每公尺像素（約 2,438）
USED_H = round(PHYS_H * PPM)            # 頂板占用列數（約 3,524）
SUPERSAMPLE = 2
BG = (150, 156, 163)
CELL_BG = (56, 61, 68)
BTN = (26, 28, 31)
BTN_EDGE = (140, 146, 152)
WHITE = (226, 230, 233)
LABEL = (200, 205, 210)
AMBER = (255, 176, 32)
FAULT_LIT = True                        # False：故障燈不亮（v34 起，正常狀態）

SYSTEMS = ['ADIRS', 'FLT CTL', 'EVAC', 'ELEC', 'HYD', 'FUEL', 'APU', 'AIR', 'ANTI ICE', 'EXT LT', 'INT LT', 'WIPER',
           'ENG', 'OXY', 'CALLS', 'CARGO']
# 每個分區 9 顆按鍵的功能小字（示意，需驗證）
CAPTIONS = {
    'ADIRS': ['IR 1', 'IR 2', 'IR 3', 'ADR 1', 'ADR 2', 'ADR 3', 'ON BAT', 'DATA', 'HDG'],
    'FLT CTL': ['PRIM 1', 'PRIM 2', 'PRIM 3', 'SEC 1', 'SEC 2', 'SEC 3', 'FCDC 1', 'FCDC 2', 'RUD TRIM'],
    'EVAC': ['COMMAND', 'HORN', 'CAPT', 'PURS', 'TEST', 'RESET', 'DITCH', 'EMER', 'SIGNS'],
    'ELEC': ['BAT 1', 'BAT 2', 'EXT A', 'GEN 1', 'GEN 2', 'GEN 3', 'GEN 4', 'BUS TIE', 'AC ESS'],
    'HYD': ['ENG 1A', 'ENG 1B', 'ENG 2A', 'ENG 2B', 'ELEC Y', 'ELEC G', 'RAT', 'LEAK', 'PTU'],
    'FUEL': ['L TK 1', 'L TK 2', 'CTR L', 'CTR R', 'R TK 1', 'R TK 2', 'X FEED', 'TRIM', 'JETTSN'],
    'APU': ['MASTER', 'START', 'BLEED', 'FIRE', 'AGENT', 'TEST', 'GEN', 'FUEL', 'SHUT'],
    'AIR': ['PACK 1', 'PACK 2', 'BLEED 1', 'BLEED 2', 'X BLEED', 'HOT AIR', 'RAM AIR', 'CAB FAN', 'MODE'],
    'ANTI ICE': ['WING', 'ENG 1', 'ENG 2', 'PROBE', 'WINDOW', 'DETECT', 'AUTO', 'TEST', 'OVRD'],
    'EXT LT': ['STROBE', 'BEACON', 'WING', 'NAV', 'LOGO', 'RWY TO', 'LAND L', 'LAND R', 'TAXI'],
    'INT LT': ['DOME', 'STBY', 'ANN', 'SEAT BLT', 'NO SMK', 'EMER', 'STORM', 'READ', 'FLOOD'],
    'WIPER': ['CAPT', 'F/O', 'RAIN RPL', 'FAST', 'SLOW', 'INT', 'PARK', 'WASH', 'HEAT'],
    'ENG': ['MAN ST 1', 'MAN ST 2', 'N1 MODE', 'FADEC', 'IGN A', 'IGN B', 'FIRE 1', 'FIRE 2', 'TEST'],
    'OXY': ['CREW', 'PAX', 'MASK', 'HI ALT', 'RESET', 'TMR', 'SUPPLY', 'TEST', 'DEPLOY'],
    'CALLS': ['MECH', 'ALL', 'FWD', 'MID', 'AFT', 'EMER', 'CAB', 'PURS', 'RESET'],
    'CARGO': ['FWD HEAT', 'AFT HEAT', 'BULK', 'ISOL', 'SMOKE', 'TEST', 'VENT', 'COOL', 'DISCH'],
}


class Canvas:
    """以公尺排版的頂板畫布，像素密度兩方向相同。座標原點在左前角（x 向右、y 由機頭往機尾），
    繪製時上下翻轉：貼圖上緣＝機尾，字頂朝機尾。"""

    def __init__(self, font_path):
        self.ppm = PPM * SUPERSAMPLE
        self.img = Image.new('RGB', (TEX_W * SUPERSAMPLE, USED_H * SUPERSAMPLE), BG)
        self.d = ImageDraw.Draw(self.img)
        self.font_path = font_path
        self._fonts = {}

    def p(self, x, y):
        return (x * self.ppm, (PHYS_H - y) * self.ppm)

    def box(self, x0, y0, x1, y1):
        (ax, ay), (bx, by) = self.p(x0, y0), self.p(x1, y1)
        return (min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))

    def font(self, h_m):
        px = max(6, round(h_m * self.ppm * 1.35))
        if px not in self._fonts:
            self._fonts[px] = ImageFont.truetype(self.font_path, px) if self.font_path else ImageFont.load_default()
        return self._fonts[px]

    def rect(self, x0, y0, x1, y1, fill=None, outline=None, w=0.0015, r=0.0):
        box = self.box(x0, y0, x1, y1)
        width = max(1, round(w * self.ppm)) if outline else 0
        if r > 0:
            self.d.rounded_rectangle(box, radius=r * self.ppm, fill=fill, outline=outline, width=width)
        else:
            self.d.rectangle(box, fill=fill, outline=outline, width=width)

    def circle(self, cx, cy, rad, fill=None, outline=None, w=0.0015):
        box = self.box(cx - rad, cy - rad, cx + rad, cy + rad)
        self.d.ellipse(box, fill=fill, outline=outline, width=max(1, round(w * self.ppm)) if outline else 0)

    def line(self, x0, y0, x1, y1, fill=WHITE, w=0.0015):
        self.d.line((*self.p(x0, y0), *self.p(x1, y1)), fill=fill, width=max(1, round(w * self.ppm)))

    def text(self, x, y, s, h_m, fill=WHITE, anchor='mm'):
        self.d.text(self.p(x, y), s, fill=fill, font=self.font(h_m), anchor=anchor)


def draw_overhead(c):
    """4 × 4 系統分區；位置與 v05 相同（模型上的旋鈕與按鍵位置不變），加按鍵功能小字與旋鈕刻度。
    座標 y 由機頭往機尾；閱讀方向的「上方」是 y 較大的一側（機尾）。"""
    cw, ch = PHYS_W / 4, PHYS_H / 4
    for r in range(4):
        for col in range(4):
            name = SYSTEMS[r * 4 + col]
            caps = CAPTIONS[name]
            bx, by = col * cw, r * ch
            c.rect(bx + 0.006, by + 0.006, bx + cw - 0.006, by + ch - 0.006, fill=CELL_BG, outline=(30, 32, 36),
                   w=0.003)
            # 四角固定螺絲
            for sx, sy in ((0.014, 0.014), (cw - 0.014, 0.014), (0.014, ch - 0.014), (cw - 0.014, ch - 0.014)):
                c.circle(bx + sx, by + sy, 0.0035, fill=(96, 102, 110), outline=(40, 43, 48), w=0.0008)
            # 旋鈕刻度環與刻度（刻度在旋鈕機尾側＝閱讀方向上方）
            kx, ky = bx + cw / 2, by + ch * 0.15
            c.circle(kx, ky, 0.019, outline=(170, 176, 182), w=0.0015)
            for k in range(5):
                a = math.radians(-90 + k * 45)
                c.line(kx + 0.021 * math.sin(a), ky + 0.021 * math.cos(a), kx + 0.026 * math.sin(a),
                       ky + 0.026 * math.cos(a), fill=LABEL, w=0.0010)
            # 3 × 3 按鍵（上半 ON/OFF 字樣、下半 FAULT 燈）與按鍵上方（機尾側）功能小字
            for i in range(3):
                for j in range(3):
                    px = bx + 0.022 + j * 0.059
                    py = by + ch * 0.27 + i * 0.066
                    c.text(px + 0.022, py + 0.036 + 0.0085, caps[(2 - i) * 3 + j], 0.0048, fill=LABEL)
                    c.rect(px, py, px + 0.044, py + 0.036, fill=BTN, outline=BTN_EDGE, w=0.0013, r=0.002)
                    c.text(px + 0.022, py + 0.025, 'ON' if (i + j) % 2 == 0 else 'OFF', 0.0075, fill=(210, 215, 220))
                    if FAULT_LIT and (i * 3 + j + r + col) % 5 == 0:
                        c.text(px + 0.022, py + 0.010, 'FAULT', 0.0065, fill=AMBER)
                    else:
                        c.line(px + 0.010, py + 0.009, px + 0.034, py + 0.009, fill=(70, 74, 80), w=0.0012)
            # 按鍵群與系統名稱之間的分隔線
            sep_y = by + ch * 0.27 + 2 * 0.066 + 0.036 + 0.022
            c.line(bx + 0.016, sep_y, bx + cw - 0.016, sep_y, fill=(90, 96, 104), w=0.0010)
            # 系統名稱（分區機尾側＝閱讀方向上緣，白字底線）
            c.text(bx + cw / 2, by + ch - 0.034, name, 0.013, fill=WHITE)
            c.line(bx + 0.03, by + ch - 0.049, bx + cw - 0.03, by + ch - 0.049, fill=(150, 156, 163), w=0.0015)


def emissive_from(base):
    """夜間背光：與 v05 圖集相同判定（亮度 > 185，或高飽和且亮的指示色）保留原色，其餘為原色 7%。"""
    r_, g_, b_ = base.split()
    hi = ImageChops.lighter(ImageChops.lighter(r_, g_), b_)
    lo = ImageChops.darker(ImageChops.darker(r_, g_), b_)
    sat = ImageChops.subtract(hi, lo).point(lambda v: 255 if v > 80 else 0)
    bright_hi = hi.point(lambda v: 255 if v > 140 else 0)
    white = base.convert('L').point(lambda v: 255 if v > 185 else 0)
    lum = ImageChops.lighter(white, ImageChops.multiply(sat, bright_hi))
    lum.paste(0, (0, USED_H, TEX_W, TEX_H))
    flood = base.point(lambda v: int(v * 0.07))
    return Image.composite(base, flood, lum)


def overhead_uv(u, v):
    """頂板正規化座標（u 向右、v 向機頭，0～1）→ 貼圖 UV（Blender：v 向上）。
    頂板占貼圖上方 USED_H 列，上緣＝機尾（v＝0）、第 USED_H 列＝機頭（v＝1）。"""
    return u, 1 - v * USED_H / TEX_H


def _font_path(font_dir):
    for name in ('NotoSerifTC-latin-600.ttf', 'CormorantGaramond-600.ttf'):
        p = os.path.join(font_dir, name)
        if os.path.exists(p):
            return p
    return None


def build(font_dir, out_dir, tag='v08'):
    c = Canvas(_font_path(font_dir))
    draw_overhead(c)
    base = Image.new('RGB', (TEX_W, TEX_H), BG)
    base.paste(c.img.resize((TEX_W, USED_H), Image.LANCZOS), (0, 0))
    os.makedirs(out_dir, exist_ok=True)
    pb = os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_BaseColor.png')
    pe = os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_Emissive.png')
    base.save(pb)
    emissive_from(base).save(pe)
    return pb, pe


if __name__ == '__main__':
    import sys
    print(build(sys.argv[1], sys.argv[2]))
