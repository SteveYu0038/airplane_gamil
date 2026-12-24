"""A350-1000 頂板 v43：版面資料與貼圖（2048 × 4096，尺寸與 v08 相同，不增加貼圖記憶體）。

v05～v42 的頂板是 16 個大小相同的分區，每區 3 × 3 顆按鍵加一顆旋鈕，按鍵上的 ON、OFF 只是交錯排列。
v43 改為左、中、右三欄，各系統依功能使用不同的操作件：
  pb     按鍵（平時不亮，只看得到未點亮字樣的淡影）
  guard  有護蓋的按鍵
  fire   發動機與 APU 滅火按鍵
  rot    旋鈕選擇器（opts：各檔位名稱、目前檔位）
  tog    撥動開關（opts：上、下檔位名稱、目前位置 1＝上）
  disp   數字顯示窗
本檔的 PANELS 是唯一的版面來源：貼圖（draw）與模型的操作件位置（controls）都由它換算，兩者不會錯位。

座標：公尺，原點在左上角（閱讀方向：抬頭看時上方＝機尾、右方＝右座），x 向右、y 向下（往機頭）。
系統與按鍵名稱依客機頂板常見的分區整理，為遊戲用示意，不是 Airbus 實機頂板（需驗證）。
"""
import math
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
for sub in ('a350_v05', 'a350_v08', 'a350_v34'):
    sys.path.insert(0, os.path.join(os.path.dirname(HERE), sub))
import overhead_textures_v08 as OV  # noqa: E402
import textures_v34 as TX  # noqa: E402

W, H = OV.PHYS_W, OV.PHYS_H
GAP = 0.006
COLUMNS = {'L': (0.006, 0.228), 'C': (0.234, 0.606), 'R': (0.612, 0.834)}
TITLE_H = 0.020
PAD = 0.005
# 操作件本體寬 × 高、所占列高、本體中心在列中的位置
SIZE = {'pb': (0.035, 0.030), 'guard': (0.035, 0.030), 'fire': (0.056, 0.034), 'rot': (0.034, 0.034),
        'tog': (0.016, 0.032), 'disp': (0.050, 0.020)}
ROW_H = {'pb': 0.046, 'guard': 0.048, 'fire': 0.046, 'rot': 0.066, 'tog': 0.050, 'disp': 0.026}
CENTRE = {'pb': 0.028, 'guard': 0.029, 'fire': 0.024, 'rot': 0.031, 'tog': 0.030, 'disp': 0.013}
CAPTION_DY = {'pb': -0.0230, 'guard': -0.0240, 'rot': 0.0275, 'tog': -0.0240}      # 相對本體中心
CAPTION_H = 0.0054

SEAM = (30, 33, 37)
PANEL = OV.CELL_BG
GHOST = (62, 66, 72)                       # 未點亮的字樣
FLOW = (150, 156, 163)
RED = (176, 34, 28)


def pb(cap, legend='OFF'):
    return 'pb', cap, legend


def guard(cap, legend='ON'):
    return 'guard', cap, legend


def rot(cap, stops, at):
    return 'rot', cap, (stops, at)


def tog(cap, hi='ON', lo='OFF', at=1):
    return 'tog', cap, (hi, lo, at)


WIPER = [[rot('WIPER', ('OFF', 'INT', 'SLOW', 'FAST'), 0), pb('RAIN RPLNT', '')]]
# 每欄由上（機尾）往下（機頭）；(名稱, 列, 是否畫流向線)
PANELS = {
    'L': [
        ('ADIRS', [[rot('IR 1', ('OFF', 'NAV', 'ATT'), 1), rot('IR 3', ('OFF', 'NAV', 'ATT'), 1), rot('IR 2', ('OFF', 'NAV', 'ATT'), 1)],
                   [pb('ADR 1'), pb('ADR 3'), pb('ADR 2')]], False),
        ('FLT CTL', [[pb('PRIM 1'), pb('PRIM 3'), pb('SEC 1')]], False),
        ('EVAC', [[guard('COMMAND', 'EVAC'), pb('HORN', ''), tog('CAPT / PURS', 'BOTH', 'CAPT', 0)]], False),
        ('EMER ELEC PWR', [[guard('RAT MAN ON'), guard('EMER GEN', 'ON'), pb('EMER TEST', '')]], False),
        ('SURV', [[pb('TERR SYS'), pb('GS MODE'), pb('FLAP MODE')]], False),
        ('OXYGEN', [[guard('MASK MAN ON', ''), pb('PASSENGER', 'ON'), pb('CREW SUPPLY')]], False),
        ('CALLS', [[pb('MECH', ''), pb('ALL', ''), pb('FWD', ''), pb('AFT', '')]], False),
        ('INT LT', [[rot('OVHD INTEG', ('OFF', '', '', '', 'BRT'), 3), rot('DOME', ('OFF', 'DIM', 'BRT'), 0)],
                    [tog('ANN LT', 'BRT', 'DIM', 1), tog('STBY COMPASS', 'ON', 'OFF', 0)]], False),
        ('WIPER', WIPER, False),
    ],
    'C': [
        ('FIRE', [[pb('AGENT 1', 'DISCH'), ('fire', 'ENG 1', 'FIRE'), pb('AGENT 2', 'DISCH'), pb('TEST', ''), ('fire', 'APU', 'FIRE'),
                   ('fire', 'ENG 2', 'FIRE')]], False),
        ('HYD', [[pb('ENG 1 PUMP G'), pb('ENG 2 PUMP G'), pb('ELEC G', 'ON'), pb('ELEC Y', 'ON'), pb('ENG 1 PUMP Y'), pb('ENG 2 PUMP Y')]], False),
        ('FUEL', [[pb('L MAIN'), pb('L STBY'), pb('CTR L'), pb('CTR R'), pb('R MAIN'), pb('R STBY')],
                  [pb('CTR FEED', 'MAN'), pb('X FEED', 'OPEN'), guard('JETTISON', 'ARM')]], True),
        ('ELEC', [[('disp', 'BAT 1', '28.0 V'), ('disp', 'BAT 2', '28.0 V')],
                  [pb('BAT 1'), pb('BAT EMER 1'), pb('BAT EMER 2'), pb('BAT 2'), pb('EXT 1', 'AVAIL'), pb('EXT 2', 'AVAIL')],
                  [guard('DRIVE 1', ''), pb('GEN 1'), pb('APU GEN'), pb('BUS TIE'), pb('GEN 2'), guard('DRIVE 2', '')]], True),
        ('AIR', [[rot('COCKPIT', ('COLD', '', '', '', 'HOT'), 2), rot('X BLEED', ('CLOSE', 'AUTO', 'OPEN'), 1), rot('CABIN', ('COLD', '', '', '', 'HOT'), 2)],
                 [pb('PACK 1'), pb('HOT AIR 1'), guard('RAM AIR'), pb('HOT AIR 2'), pb('PACK 2')],
                 [pb('ENG 1 BLEED'), pb('APU BLEED', 'ON'), pb('ENG 2 BLEED')]], True),
        ('ANTI ICE', [[pb('WING', 'ON'), pb('ENG 1', 'ON'), pb('ENG 2', 'ON'), pb('PROBE / WINDOW', 'ON')]], False),
        ('CABIN PRESS', [[pb('MODE SEL', 'MAN'), tog('V/S CTL', 'UP', 'DN', 1), rot('LDG ELEV', ('AUTO', '', '', '', '14'), 0), guard('DITCHING')]], False),
        ('EXT LT', [[tog('STROBE', 'ON', 'AUTO', 0), tog('BEACON'), tog('NAV'), tog('LOGO'), tog('WING', at=0), tog('RWY TURN'), tog('LAND'),
                     tog('NOSE', 'T.O', 'TAXI', 1)]], False),
        ('APU / SIGNS', [[pb('MASTER SW', 'ON'), pb('START', 'AVAIL'), tog('SEAT BELTS'), tog('NO MOBILE', 'ON', 'AUTO', 0), tog('EMER EXIT LT', 'ON', 'ARM', 0)]], False),
    ],
    'R': [
        ('FLT CTL', [[pb('PRIM 2'), pb('SEC 2'), pb('SEC 3')]], False),
        ('CARGO SMOKE', [[guard('FWD AGENT', 'DISCH'), pb('TEST', ''), guard('AFT AGENT', 'DISCH')]], False),
        ('CARGO AIR', [[rot('FWD TEMP', ('COLD', '', '', '', 'HOT'), 2), rot('BULK TEMP', ('COLD', '', '', '', 'HOT'), 2)],
                       [pb('FWD ISOL'), pb('AFT ISOL'), pb('BULK HEAT')]], False),
        ('VENT', [[pb('CAB FANS'), pb('COOLING'), guard('EXTRACT', 'OVRD')]], False),
        ('ENG MAN START', [[guard('ENG 1'), guard('ENG 2')]], False),
        ('ENG FADEC PWR', [[pb('ENG 1', 'ON'), pb('ENG 2', 'ON')]], False),
        ('CABIN', [[pb('GALLEY'), pb('COMMERCIAL'), pb('PAX SYS')]], False),
        ('COCKPIT DOOR', [[tog('LOCK', 'UNLOCK', 'LOCK', 1), pb('STRIKE', 'OPEN')]], False),
        ('READING LT', [[rot('CAPT', ('OFF', '', '', '', 'BRT'), 0), rot('F/O', ('OFF', '', '', '', 'BRT'), 0)]], False),
        ('WIPER', WIPER, False),
    ],
}


def stop_angles(n):
    """旋鈕檔位角度（度，0＝閱讀方向上方、順時針為正）。"""
    span = {2: 60, 3: 100, 4: 130, 5: 150}[n]
    return [-span / 2 + span * k / (n - 1) for k in range(n)]


def layout():
    """回傳分區清單：(名稱, x0, y0, x1, y1, 列, 流向線)；列為 [(種類, 標字, 參數, cx, cy)…]。"""
    out = []
    for key, (x0, x1) in COLUMNS.items():
        specs = PANELS[key]
        rows = sum(len(r) for _, r, _ in specs)
        need = GAP * (len(specs) + 1) + sum(TITLE_H + PAD + sum(max(ROW_H[c[0]] for c in row) for row in r) for _, r, _ in specs)
        extra = (H - need) / rows                             # 剩餘高度平均分給各列
        if extra < 0:
            raise SystemExit(f'頂板 {key} 欄超出 {-(H - need) * 1000:.0f} mm')
        y = GAP
        for name, spec_rows, flow in specs:
            top, placed = y, []
            y += TITLE_H
            for row in spec_rows:
                rh, m = max(ROW_H[c[0]] for c in row), 0.006
                step = (x1 - x0 - 2 * m) / len(row)
                base = max(CENTRE[c[0]] for c in row)
                placed.append([(kind, cap, opt, x0 + m + step * (i + 0.5), y + extra / 2 + base) for i, (kind, cap, opt) in enumerate(row)])
                y += rh + extra
            y += PAD
            out.append((name, x0, top, x1, y, placed, flow))
            y += GAP
    return out


class Canvas(OV.Canvas):
    """原點在左上角、y 向下的畫布（不像 v08 上下翻轉）。"""

    def p(self, x, y):
        return x * self.ppm, y * self.ppm


def draw(c):
    c.rect(0, 0, W, H, fill=SEAM)
    for name, x0, y0, x1, y1, rows, flow in layout():
        c.rect(x0, y0, x1, y1, fill=PANEL, outline=(84, 90, 98), w=0.0009, r=0.0025)
        for sx in (x0 + 0.0065, x1 - 0.0065):
            for sy in (y0 + 0.0065, y1 - 0.0065):
                c.circle(sx, sy, 0.0030, fill=(96, 102, 110), outline=(36, 39, 44), w=0.0007)
                c.line(sx - 0.0017, sy - 0.0010, sx + 0.0017, sy + 0.0010, fill=(36, 39, 44), w=0.0007)
        c.text((x0 + x1) / 2, y0 + 0.0115, name, 0.0078)
        tw = len(name) * 0.0032 + 0.006
        for a, b in ((x0 + 0.013, (x0 + x1) / 2 - tw), ((x0 + x1) / 2 + tw, x1 - 0.013)):
            if b - a > 0.004:
                c.line(a, y0 + 0.0115, b, y0 + 0.0115, fill=FLOW, w=0.0009)
        if flow:                                             # 上下兩列之間的匯流線與連到各操作件的支線
            for up, dn in zip(rows[:-1], rows[1:]):
                yb = (max(q[4] + SIZE[q[0]][1] / 2 for q in up) + min(q[4] + CAPTION_DY.get(q[0], 0) - 0.004 for q in dn)) / 2
                if up[0][0] == 'rot':
                    continue                                 # 旋鈕標字在下方，不畫線
                for q in up:
                    c.line(q[3], q[4], q[3], yb, fill=FLOW, w=0.0011)
                for q in dn:
                    c.line(q[3], yb, q[3], q[4] + CAPTION_DY.get(q[0], 0) - 0.0045, fill=FLOW, w=0.0011)
                xs = [q[3] for q in up + dn]
                c.line(min(xs), yb, max(xs), yb, fill=FLOW, w=0.0011)
        for row in rows:
            for kind, cap, opt, cx, cy in row:
                draw_control(c, kind, cap, opt, cx, cy)


def draw_control(c, kind, cap, opt, cx, cy):
    bw, bh = SIZE[kind]
    if kind in CAPTION_DY:
        size = min(CAPTION_H, 0.058 / max(1, len(cap)))      # 長標字略縮，避免碰到隔壁
        c.text(cx, cy + CAPTION_DY[kind], cap, size, fill=OV.LABEL)
    if kind in ('pb', 'guard'):
        c.rect(cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2, fill=OV.BTN, outline=OV.BTN_EDGE, w=0.0010, r=0.0018)
        c.line(cx - bw / 2 + 0.004, cy, cx + bw / 2 - 0.004, cy, fill=(48, 51, 56), w=0.0007)
        if opt:
            c.text(cx, cy - 0.0070, 'FAULT', 0.0052, fill=GHOST)
            c.text(cx, cy + 0.0070, opt, 0.0052, fill=GHOST)
    elif kind == 'fire':
        c.rect(cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2, fill=RED, outline=(70, 16, 14), w=0.0012, r=0.0020)
        c.text(cx, cy - 0.0062, cap, 0.0072)
        c.text(cx, cy + 0.0066, opt, 0.0072)
    elif kind == 'disp':
        c.rect(cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2, fill=(9, 10, 12), outline=(110, 116, 124), w=0.0010, r=0.0010)
        c.text(cx, cy, opt, 0.0088, fill=OV.AMBER)
        c.text(cx - bw / 2 - 0.004, cy, cap, CAPTION_H, fill=OV.LABEL, anchor='rm')
    elif kind == 'rot':
        stops, _ = opt
        c.circle(cx, cy, 0.0165, outline=(120, 126, 134), w=0.0009)
        for a, lab in zip(stop_angles(len(stops)), stops):
            s, k = math.sin(math.radians(a)), -math.cos(math.radians(a))
            c.line(cx + s * 0.0175, cy + k * 0.0175, cx + s * 0.0205, cy + k * 0.0205, fill=OV.LABEL, w=0.0010)
            if lab:
                anchor = 'rm' if s < -0.35 else 'lm' if s > 0.35 else 'mm'
                c.text(cx + s * 0.0225, cy + k * (0.0225 if anchor != 'mm' else 0.0245), lab, 0.0043, fill=OV.LABEL, anchor=anchor)
    elif kind == 'tog':
        hi, lo, _ = opt
        c.rect(cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2, fill=(44, 48, 54), outline=(96, 102, 110), w=0.0008, r=0.0020)
        c.text(cx + bw / 2 + 0.0015, cy - 0.0100, hi, 0.0041, fill=OV.LABEL, anchor='lm')
        c.text(cx + bw / 2 + 0.0015, cy + 0.0100, lo, 0.0041, fill=OV.LABEL, anchor='lm')


def uv(x, y):
    """版面公尺座標 → 貼圖 UV（Blender：v 向上）。"""
    return OV.overhead_uv(x / W, y / H)


def build(font_dir, out_dir, tag='v43'):
    """回傳（底色、背光）路徑。背光逐筆繪製，與 v34 相同。"""
    font = os.path.join(font_dir, TX.FONT)
    paths = []
    for kind, lit in (('BaseColor', False), ('Emissive', True)):
        c = Canvas(font)
        if lit:
            c.d = TX.GlowDraw(ImageDraw.Draw(c.img))
        draw(c)
        img = Image.new('RGB', (OV.TEX_W, OV.TEX_H), TX.glow(SEAM) if lit else SEAM)
        img.paste(c.img.resize((OV.TEX_W, OV.USED_H), Image.LANCZOS), (0, 0))
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)


if __name__ == '__main__':
    print(build(sys.argv[1], sys.argv[2]))
