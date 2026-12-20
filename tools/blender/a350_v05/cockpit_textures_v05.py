"""A350-1000 駕駛艙面板圖集 v05（2048²）程序化產生。

v03 的圖集以像素直接排版，貼到實際面板後長寬比不一致（Mac 檢核 2：中央台與頂板標字被拉長）：
中央台上表面 0.58 × 1.25 m 卻用 1024 × 512 區塊，橫向密度是縱向的 3.7 倍；頂板 1.7 倍；
遮光罩 FCU 0.32 倍。v05 每個區塊先在「等比例畫布」上以公尺為單位排版（字高、按鍵尺寸都是實際尺寸），
再縮放到圖集區塊，貼回模型後字形比例正確。

中央台上表面與 KCCU 鍵盤改為旋轉 90° 貼圖（區塊長邊對齊面板長邊，兩方向像素密度接近），
模型端 UV 由 build_a350_cockpit_v05.py 依頂點座標重算。

圖集區塊（像素，原點左上）與 v03 相同：
- PANEL   (0, 0)–(1024, 512)       主儀表板 1.96 × 0.72 m
- FCU     (1024, 0)–(2048, 256)    遮光罩 FCU 前緣 1.12 × 0.09 m
- EFIS    (1024, 256)–(2048, 512)  左右 EFIS 前緣各 0.42 × 0.09 m（左半、右半）
- OVHD    (0, 512)–(1024, 1536)    頂板 0.84 × 1.45 m
- PED     (1024, 512)–(2048, 1024) 中央台上表面 0.58 × 1.25 m（旋轉 90°）
- KEYS    (1024, 1024)–(2048, 1536) KCCU 0.27 × 0.42 m（旋轉 90°，左右共用）
- SWATCH  (0, 1536)–(2048, 2048)   純色色塊（與 v03 相同位置，模型其餘面沿用）

按鈕與標籤的排列是遊戲用的示意配置，不是 Airbus 實機面板（需驗證）。
"""
import math
import os

from PIL import Image, ImageChops, ImageDraw, ImageFont

SIZE = 2048
REGIONS = {
    'PANEL': (0, 0, 1024, 512),
    'FCU': (1024, 0, 2048, 256),
    'EFIS_L': (1024, 256, 1536, 512),
    'EFIS_R': (1536, 256, 2048, 512),
    'OVHD': (0, 512, 1024, 1536),
    'PED': (1024, 512, 2048, 1024),
    'KEYS': (1024, 1024, 2048, 1536),
}
# 區塊對應的實際面板尺寸（公尺，寬 × 高；旋轉區塊為「駕駛視角直立」時的寬 × 高，高＝往機頭方向）
PHYS = {
    'PANEL': (1.96, 0.7227),
    'FCU': (1.12, 0.09),
    'EFIS_L': (0.42, 0.09),
    'EFIS_R': (0.42, 0.09),
    'OVHD': (0.84, 1.4455),
    'PED': (0.58, 1.25),
    'KEYS': (0.27, 0.42),
}
ROTATED = {'PED', 'KEYS'}

# 純色色塊（與 v03 相同，模型其餘面的 UV 指向這裡）
SWATCHES = {
    'trim': ((178, 184, 190), 0.75, 0.0),
    'trim_dark': ((96, 102, 110), 0.7, 0.0),
    'panel': ((52, 57, 64), 0.6, 0.0),
    'floor': ((58, 60, 64), 0.9, 0.0),
    'seat': ((44, 47, 52), 0.95, 0.0),
    'leather': ((70, 58, 48), 0.55, 0.0),
    'black': ((14, 15, 17), 0.85, 0.0),
    'metal': ((150, 152, 156), 0.35, 1.0),
    'knob': ((30, 31, 34), 0.45, 0.0),
    'white': ((230, 232, 234), 0.5, 0.0),
    'amber': ((255, 176, 40), 0.4, 0.0),
    'bezel': ((24, 26, 29), 0.5, 0.0),
}
SW_X0, SW_Y0, SW_CELL = 0, 1536, 128

WHITE = (226, 230, 233)
LABEL = (200, 205, 210)
GREEN = (60, 240, 106)
AMBER = (255, 176, 32)
CYAN = (90, 200, 235)
DARK = (22, 24, 27)
PANEL_BG = (52, 57, 64)
FACE = (46, 50, 57)
BOX = (36, 39, 44)
EDGE = (100, 106, 114)
BTN = (26, 28, 31)
BTN_EDGE = (140, 146, 152)
SUPERSAMPLE = 2


def region_uv(name, u, v):
    """區塊內正規化座標 (u 向右, v 向上) → 圖集 UV（Blender：v 向上）。"""
    x0, y0, x1, y1 = REGIONS[name]
    x = x0 + (x1 - x0) * u
    y = y1 - (y1 - y0) * v
    return x / SIZE, 1 - y / SIZE


def rotated_region_uv(name, cx, cy_up):
    """旋轉區塊：駕駛視角直立畫布座標（cx 向右、cy_up 向機頭，皆 0～1）→ 圖集 UV。
    畫布逆時針轉 90° 後貼入區塊：區塊 u＝1−cy_up、v＝cx。"""
    return region_uv(name, 1 - cy_up, cx)


class MetricCanvas:
    """以公尺排版的等比例畫布；finish() 縮放（必要時旋轉）後貼入圖集區塊。"""

    def __init__(self, name, font_path, bg):
        self.name = name
        x0, y0, x1, y1 = REGIONS[name]
        rw, rh = x1 - x0, y1 - y0
        if name in ROTATED:
            rw, rh = rh, rw
        self.target = (rw, rh)
        self.w_m, self.h_m = PHYS[name]
        # 每公尺像素：面積與目標相同，再超取樣
        self.ppm = math.sqrt(rw * rh / (self.w_m * self.h_m)) * SUPERSAMPLE
        self.size = (max(1, round(self.w_m * self.ppm)), max(1, round(self.h_m * self.ppm)))
        self.img = Image.new('RGB', self.size, bg)
        self.d = ImageDraw.Draw(self.img)
        self.font_path = font_path
        self._fonts = {}

    # 座標：x 由左往右、y 由上（機頭／面板上緣）往下，單位公尺
    def p(self, x, y):
        return (x * self.ppm, y * self.ppm)

    def font(self, h_m):
        px = max(6, round(h_m * self.ppm * 1.35))   # 字高 h_m（大寫高度約為字級的 0.72）
        if px not in self._fonts:
            self._fonts[px] = ImageFont.truetype(self.font_path, px) if self.font_path else ImageFont.load_default()
        return self._fonts[px]

    def rect(self, x0, y0, x1, y1, fill=None, outline=None, w=0.0015, r=0.0):
        box = (*self.p(x0, y0), *self.p(x1, y1))
        width = max(1, round(w * self.ppm)) if outline else 0
        if r > 0:
            self.d.rounded_rectangle(box, radius=r * self.ppm, fill=fill, outline=outline, width=width)
        else:
            self.d.rectangle(box, fill=fill, outline=outline, width=width)

    def circle(self, cx, cy, rad, fill=None, outline=None, w=0.0015):
        box = (*self.p(cx - rad, cy - rad), *self.p(cx + rad, cy + rad))
        self.d.ellipse(box, fill=fill, outline=outline, width=max(1, round(w * self.ppm)) if outline else 0)

    def line(self, x0, y0, x1, y1, fill=WHITE, w=0.0015):
        self.d.line((*self.p(x0, y0), *self.p(x1, y1)), fill=fill, width=max(1, round(w * self.ppm)))

    def text(self, x, y, s, h_m, fill=WHITE, anchor='mm'):
        """anchor 同 PIL：第一字 l/m/r（水平）、第二字 t/m/b（垂直）。"""
        self.d.text(self.p(x, y), s, fill=fill, font=self.font(h_m), anchor=anchor)

    def finish(self, atlas):
        out = self.img.resize(self.target, Image.LANCZOS)
        if self.name in ROTATED:
            out = out.rotate(90, expand=True)
        x0, y0, _, _ = REGIONS[self.name]
        atlas.paste(out, (x0, y0))


# ---------------------------------------------------------------------------
# 各區塊內容
# ---------------------------------------------------------------------------
def draw_panel(c):
    """主儀表板（1.96 × 0.72 m）。螢幕為獨立網格；標籤在螢幕下方小面板。"""
    W, H = c.w_m, c.h_m
    for k in range(1, 8):
        c.line(W * k / 8, 0, W * k / 8, H, fill=(40, 44, 50), w=0.002)
    c.line(0, H * 0.512, W, H * 0.512, fill=(40, 44, 50), w=0.002)
    x = 0.023
    while x < W:
        for y in (0.014, H - 0.014):
            c.circle(x, y, 0.004, fill=(80, 86, 94))
        x += 0.122
    # 螢幕下方小面板：位置與 v03 相同（正規化 x），尺寸改為實際尺寸
    for txt, fx in (('BRK FAN', 70), ('A/SKID', 175), ('CHRONO', 280), ('L/G', 744), ('AUTO BRK', 849),
                    ('ISIS', 954)):
        cx = W * fx / 1024
        cy = H * 322 / 512
        c.rect(cx - 0.085, cy - 0.04, cx + 0.085, cy + 0.04, outline=(90, 96, 104), w=0.002)
        c.text(cx, cy - 0.018, txt, 0.014, fill=LABEL)
        c.rect(cx - 0.032, cy + 0.0, cx + 0.032, cy + 0.028, fill=BTN, outline=BTN_EDGE, w=0.0012, r=0.003)


def draw_fcu(c):
    """遮光罩 FCU 前緣（1.12 × 0.09 m）；四個旋鈕在 x＝±0.14、±0.42 m（面板中心為 0），距上緣 52 mm。"""
    W = c.w_m
    c.rect(0.002, 0.002, W - 0.002, c.h_m - 0.002, outline=(90, 96, 104), w=0.0015)
    for lab, val, kx in (('SPD', '250', -0.42), ('HDG', '360', -0.14), ('ALT', '05000', 0.14), ('V/S', '-----', 0.42)):
        cx = W / 2 + kx
        c.text(cx - 0.06, 0.021, lab, 0.009, fill=WHITE, anchor='rm')
        c.rect(cx - 0.042, 0.013, cx + 0.042, 0.029, fill=DARK, outline=(90, 96, 104), w=0.001)
        c.text(cx, 0.021, val, 0.011, fill=AMBER)
        c.circle(cx, 0.052, 0.022, outline=(110, 116, 124), w=0.0015)   # 旋鈕外環（旋鈕半徑 19 mm）
    for i, lab in enumerate(('AP1', 'AP2', 'A/THR', 'LOC', 'APPR', 'EXPED')):
        cx = W / 2 - 0.27 + i * 0.108   # 下緣按鍵列（旋鈕外環下緣在 77 mm，按鍵 79～88 mm）
        c.rect(cx - 0.024, 0.079, cx + 0.024, 0.088, fill=(30, 33, 37), outline=(120, 126, 134), w=0.0008)
        c.text(cx, 0.0835, lab, 0.0055, fill=WHITE)


def draw_efis(c):
    """EFIS 前緣（0.42 × 0.09 m）；兩顆旋鈕在面板中心 ±0.11 m，距上緣 55 mm。"""
    W = c.w_m
    c.rect(0.003, 0.003, W - 0.003, c.h_m - 0.003, outline=(90, 96, 104), w=0.0015)
    c.text(0.012, 0.011, 'EFIS', 0.008, fill=WHITE, anchor='lm')
    for j, lab in enumerate(('CSTR', 'WPT', 'VOR', 'NDB', 'ARPT')):
        cx = 0.075 + j * 0.068
        c.rect(cx - 0.026, 0.019, cx + 0.026, 0.031, fill=(30, 33, 37), outline=(120, 126, 134), w=0.0008)
        c.text(cx, 0.025, lab, 0.0065, fill=WHITE)
    for kx, lab in ((-0.11, 'MODE'), (0.11, 'RANGE')):
        cx = W / 2 + kx
        c.circle(cx, 0.055, 0.022, outline=(110, 116, 124), w=0.0015)
        c.text(cx, 0.083, lab, 0.0065, fill=LABEL)


def draw_ovhd(c):
    """頂板（0.84 × 1.45 m，畫布上緣＝機頭側）：4 × 4 系統分區；每格旋鈕在格寬中央、距格上緣 15%。"""
    W, H = c.w_m, c.h_m
    systems = ['ADIRS', 'FLT CTL', 'EVAC', 'ELEC', 'HYD', 'FUEL', 'APU', 'AIR', 'ANTI ICE', 'EXT LT', 'INT LT', 'WIPER',
               'ENG', 'OXY', 'CALLS', 'CARGO']
    cw, ch = W / 4, H / 4
    for r in range(4):
        for col in range(4):
            bx, by = col * cw, r * ch
            c.rect(bx + 0.006, by + 0.006, bx + cw - 0.006, by + ch - 0.006, fill=(56, 61, 68), outline=(30, 32, 36),
                   w=0.003)
            c.circle(bx + cw / 2, by + ch * 0.15, 0.019, outline=(170, 176, 182), w=0.0015)   # 旋鈕刻度環
            # 3 × 3 按鈕（含字樣）
            for i in range(3):
                for j in range(3):
                    px = bx + 0.022 + j * 0.059
                    py = by + ch * 0.27 + i * 0.066
                    c.rect(px, py, px + 0.044, py + 0.036, fill=BTN, outline=BTN_EDGE, w=0.0013, r=0.002)
                    c.text(px + 0.022, py + 0.011, 'ON' if (i + j) % 2 == 0 else 'OFF', 0.0075, fill=(210, 215, 220))
                    if (i * 3 + j + r + col) % 5 == 0:
                        c.text(px + 0.022, py + 0.026, 'FAULT', 0.0065, fill=AMBER)
                    else:
                        c.line(px + 0.010, py + 0.027, px + 0.034, py + 0.027, fill=(70, 74, 80), w=0.0012)
            # 系統名稱（分區下緣，白字底線）
            c.text(bx + cw / 2, by + ch - 0.04, systems[r * 4 + col], 0.013, fill=WHITE)
            c.line(bx + 0.03, by + ch - 0.026, bx + cw - 0.03, by + ch - 0.026, fill=(150, 156, 163), w=0.0015)


# 中央台上表面座標（模型）：x −0.29～0.29，y 31.30（後）～32.55（前）
PED_HW, PED_REAR_Y, PED_FRONT_Y = 0.29, 31.30, 32.55


# 減速板標字：(x, y, 文字列)。v07 起移離中央台側緣並分兩行（Mac 檢核 3：被側邊構件遮住）
SPEEDBRAKE_LABEL = ((-0.22, 32.06, 'SPEED BRAKE'),)


def ped_xy(x, y):
    """模型座標（x 向右、y 向機頭）→ 中央台畫布公尺座標（左上原點、y 往後）。"""
    return x + PED_HW, PED_FRONT_Y - y


def draw_ped(c):
    """中央台上表面（0.58 × 1.25 m）。刻度位置依模型桿件：推力桿 x ±0.065、樞軸 y 32.02、桿長 0.17；
    襟翼桿 x 0.22、y 31.92、桿長 0.11；減速板桿 x −0.22、y 31.96、桿長 0.10；KCCU 在 y 31.34～31.76。"""
    # 推力刻度：桿頭往前為負角（−45°≈ TOGA，0＝慢車，正角＝反推）；刻度在兩桿中間
    detents = (('TOGA', -45), ('FLX', -36), ('CL', -24), ('IDLE', 0), ('REV', 20))
    x0, y0 = ped_xy(-0.045, 32.22)
    x1, y1 = ped_xy(0.045, 31.90)
    c.rect(x0, y0, x1, y1, fill=BOX, outline=EDGE, w=0.0015)
    for lab, ang in detents:
        y = 32.02 - 0.17 * math.sin(math.radians(ang))
        _, cy = ped_xy(0, y)
        c.line(ped_xy(-0.045, 0)[0], cy, ped_xy(-0.03, 0)[0], cy, fill=WHITE, w=0.0015)
        c.line(ped_xy(0.03, 0)[0], cy, ped_xy(0.045, 0)[0], cy, fill=WHITE, w=0.0015)
        c.text(ped_xy(0, 0)[0], cy, lab, 0.0085, fill=AMBER if lab == 'REV' else WHITE)
    # 推力桿槽
    for x in (-0.065, 0.065):
        a, b = ped_xy(x - 0.009, 32.20), ped_xy(x + 0.009, 31.92)
        c.rect(a[0], a[1], b[0], b[1], fill=(14, 15, 17))
    # 襟翼刻度（桿頭往後為正角：0／1／2／3／FULL＝0／10／20／30／40°）
    c.text(*ped_xy(0.22, 32.06), 'FLAPS', 0.011, fill=LABEL)
    for lab, ang in (('0', 0), ('1', 10), ('2', 20), ('3', 30), ('FULL', 40)):
        y = 31.92 - 0.11 * math.sin(math.radians(ang)) - 0.03
        x, cy = ped_xy(0.204, y)
        c.text(x, cy, lab, 0.009, fill=WHITE, anchor='rm')
    a, b = ped_xy(0.214, 32.00), ped_xy(0.226, 31.84)
    c.rect(a[0], a[1], b[0], b[1], fill=(14, 15, 17))
    # 減速板刻度
    for lx, ly, lab in SPEEDBRAKE_LABEL:
        c.text(*ped_xy(lx, ly), lab, 0.0085, fill=LABEL)
    for lab, ang in (('RET', 0), ('1/2', 20), ('FULL', 40)):
        y = 31.96 - 0.10 * math.sin(math.radians(ang)) - 0.03
        x, cy = ped_xy(-0.204, y)
        c.text(x, cy, lab, 0.009, fill=WHITE, anchor='lm')
    a, b = ped_xy(-0.226, 32.04), ped_xy(-0.214, 31.88)
    c.rect(a[0], a[1], b[0], b[1], fill=(14, 15, 17))
    # 引擎主開關（推力桿後方）
    a, b = ped_xy(-0.12, 31.885), ped_xy(0.12, 31.785)
    c.rect(a[0], a[1], b[0], b[1], fill=BOX, outline=EDGE, w=0.0015)
    _, ty = ped_xy(0, 31.872)
    c.text(ped_xy(0, 0)[0], ty, 'ENG MASTER', 0.0085, fill=WHITE)
    for x, lab in ((-0.06, '1'), (0.06, '2')):
        cx, cy = ped_xy(x, 31.828)
        c.circle(cx, cy, 0.016, fill=(200, 40, 30), outline=(60, 20, 18), w=0.002)
        c.text(cx + (-0.032 if x < 0 else 0.032), cy, lab, 0.011, fill=WHITE)
    c.text(ped_xy(0, 0)[0], ped_xy(0, 31.797)[1], 'ON / OFF', 0.006, fill=LABEL)
    # 無線電管理面板（前段左右各一）
    for sx in (-1, 1):
        xa, xb = (-0.275, -0.015) if sx < 0 else (0.015, 0.275)
        a, b = ped_xy(xa, 32.53), ped_xy(xb, 32.27)
        c.rect(a[0], a[1], b[0], b[1], fill=(34, 37, 42), outline=EDGE, w=0.0015)
        c.text(a[0] + 0.012, a[1] + 0.018, 'RMP ' + ('1' if sx < 0 else '2'), 0.011, fill=WHITE, anchor='lm')
        for k, (freq, col) in enumerate((('118.100', GREEN), ('121.500', GREEN))):
            fx = a[0] + 0.016 + k * 0.124
            c.rect(fx, a[1] + 0.036, fx + 0.11, a[1] + 0.066, fill=DARK)
            c.text(fx + 0.055, a[1] + 0.051, freq, 0.013, fill=col)
        c.text(a[0] + 0.071, a[1] + 0.078, 'ACTIVE', 0.0065, fill=LABEL)
        c.text(a[0] + 0.195, a[1] + 0.078, 'STBY', 0.0065, fill=LABEL)
        for k, lab in enumerate(('VHF1', 'VHF2', 'VHF3', 'HF1', 'HF2', 'SEL')):
            bx = a[0] + 0.012 + k * 0.040
            c.rect(bx, a[1] + 0.096, bx + 0.032, a[1] + 0.122, fill=BTN, outline=BTN_EDGE, w=0.001, r=0.002)
            c.text(bx + 0.016, a[1] + 0.109, lab, 0.0055, fill=WHITE)
        for k in range(2):
            cx = a[0] + 0.06 + k * 0.14
            c.circle(cx, a[1] + 0.175, 0.026, fill=(30, 31, 34), outline=(110, 116, 124), w=0.0015)
            c.circle(cx, a[1] + 0.175, 0.016, outline=(80, 84, 90), w=0.001)
        c.text(a[0] + 0.13, a[1] + 0.225, 'TRANSFER', 0.006, fill=LABEL)
    # 停留煞車（後左）
    cx, cy = ped_xy(-0.06, 31.30 + 0.03)
    c.text(cx, cy, 'PARK BRK', 0.008, fill=LABEL)


def draw_keys(c):
    """KCCU（0.27 × 0.42 m，畫布上緣＝機頭側）：游標球、字母鍵、數字鍵。"""
    W, H = c.w_m, c.h_m
    c.rect(0.004, 0.004, W - 0.004, H - 0.004, outline=(70, 74, 80), w=0.002)
    c.text(0.016, 0.022, 'KCCU', 0.013, fill=WHITE, anchor='lm')
    # 游標球與左右鍵
    c.circle(W / 2, 0.075, 0.034, fill=(30, 32, 36), outline=(120, 126, 134), w=0.002)
    c.circle(W / 2, 0.075, 0.022, fill=(18, 19, 21))
    for sx in (-1, 1):
        c.rect(W / 2 + sx * 0.07 - 0.018, 0.06, W / 2 + sx * 0.07 + 0.018, 0.09, fill=BTN, outline=BTN_EDGE, w=0.001,
               r=0.003)
    # 功能鍵列
    for k, lab in enumerate(('MAIL', 'DIR', 'ESC', 'CLR', 'ND', 'MFD')):
        bx = 0.014 + k * 0.041
        c.rect(bx, 0.125, bx + 0.035, 0.145, fill=BTN, outline=BTN_EDGE, w=0.001, r=0.002)
        c.text(bx + 0.0175, 0.135, lab, 0.0055, fill=CYAN)
    # 字母鍵（10 × 3）
    rows = ('QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM')
    key = 0.0225
    for r, letters in enumerate(rows):
        for i, ch in enumerate(letters):
            bx = 0.012 + r * 0.008 + i * (key + 0.002)
            by = 0.16 + r * (key + 0.003)
            c.rect(bx, by, bx + key, by + key, fill=BTN, outline=(110, 116, 124), w=0.0009, r=0.002)
            c.text(bx + key / 2, by + key / 2, ch, 0.0085, fill=WHITE)
    # 數字鍵（3 × 4）
    for n in range(12):
        lab = '123456789.0-'[n]
        bx = 0.07 + (n % 3) * (key + 0.004)
        by = 0.25 + (n // 3) * (key + 0.004)
        c.rect(bx, by, bx + key, by + key, fill=BTN, outline=(110, 116, 124), w=0.0009, r=0.002)
        c.text(bx + key / 2, by + key / 2, lab, 0.009, fill=WHITE)
    c.rect(0.165, 0.25, 0.165 + 0.07, 0.25 + key, fill=BTN, outline=(110, 116, 124), w=0.0009, r=0.002)
    c.text(0.2, 0.25 + key / 2, 'ENTER', 0.0065, fill=WHITE)
    c.rect(0.165, 0.25 + key + 0.004, 0.165 + 0.07, 0.25 + 2 * key + 0.004, fill=BTN, outline=(110, 116, 124),
           w=0.0009, r=0.002)
    c.text(0.2, 0.25 + 1.5 * key + 0.004, 'BKSP', 0.0065, fill=WHITE)


DRAW = {
    'PANEL': (draw_panel, PANEL_BG),
    'FCU': (draw_fcu, FACE),
    'EFIS_L': (draw_efis, FACE),
    'EFIS_R': (draw_efis, FACE),
    'OVHD': (draw_ovhd, (150, 156, 163)),
    'PED': (draw_ped, (48, 52, 58)),
    'KEYS': (draw_keys, (40, 43, 48)),
}


def _font_path(font_dir):
    for name in ('NotoSerifTC-latin-600.ttf', 'CormorantGaramond-600.ttf'):
        p = os.path.join(font_dir, name)
        if os.path.exists(p):
            return p
    return None


def build(font_dir, out_dir, tag='v05'):
    base = Image.new('RGB', (SIZE, SIZE), SWATCHES['panel'][0])
    orm = Image.new('RGB', (SIZE, SIZE), (255, int(0.6 * 255), 0))
    d = ImageDraw.Draw(base)
    od = ImageDraw.Draw(orm)
    for i, (name, (rgb, rough, metal)) in enumerate(SWATCHES.items()):
        x = SW_X0 + (i % 16) * SW_CELL
        y = SW_Y0 + (i // 16) * SW_CELL
        d.rectangle((x, y, x + SW_CELL - 1, y + SW_CELL - 1), fill=rgb)
        od.rectangle((x, y, x + SW_CELL - 1, y + SW_CELL - 1), fill=(255, int(rough * 255), int(metal * 255)))

    fp = _font_path(font_dir)
    for name, (fn, bg) in DRAW.items():
        c = MetricCanvas(name, fp, bg)
        fn(c)
        c.finish(base)

    os.makedirs(out_dir, exist_ok=True)
    pb = os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_BaseColor.png')
    po = os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_ORM.png')
    base.save(pb)
    orm.save(po)
    # 夜間背光：標字與指示燈保留原色，其餘為原色 7%（判定同 v03 修正版：亮度 > 185 或高飽和指示色）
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
    pe = os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_Emissive.png')
    emissive.save(pe)
    return pb, po, pe


if __name__ == '__main__':
    import sys
    print(build(sys.argv[1], sys.argv[2]))
