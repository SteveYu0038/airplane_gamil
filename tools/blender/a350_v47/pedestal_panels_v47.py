# A350-1000 v47：中央台兩塊無線電管理面板（RMP）與引擎主開關面板的版面與貼圖。
#
# 舊版畫在座艙圖集的中央台區塊，每公尺只有 819 像素。v46 把遮光罩面板移走後，圖集右上角原 FCU、EFIS 的區塊
# （1,024 × 512 像素）空出來；本版把三塊面板畫在空出的位置，每公尺 1,800 像素，不增加貼圖。
#
# 座標：每塊面板以左上角（機頭側）為原點，x 向右、y 向機尾，單位公尺。
# 頻率為示意，不連動遊戲的無線電；按鍵種類、排列與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v46'))
import glareshield_layout_v46 as GL  # noqa: E402

QL, TX, CT = GL.QL, GL.TX, GL.CT
PPM, FACE, EDGE, GREY = GL.PPM, GL.FACE, GL.EDGE, GL.GREY
GREEN = (70, 235, 110)
CYAN = (90, 200, 235)
AMBER = (240, 168, 40)
SCREEN = (9, 12, 14)

# 面板：左緣 x、機頭側 y（模型公尺）、寬、深、圖集左上角
PANELS = {
    'rmp_l': (-0.275, 32.530, 0.260, 0.260, (1032, 8)),
    'rmp_r': (0.015, 32.530, 0.260, 0.260, (1520, 8)),
    'eng': (-0.120, 31.886, 0.240, 0.100, (8, 1232)),
}

# ── RMP ───────────────────────────────────────────────────────────────────
SCREEN_BOX = (0.103, 0.064, 0.122, 0.090)                                    # 中心 x、y、寬、深
ROWS = (('VHF 1', '118.100', '121.500'), ('VHF 2', '121.500', '118.100'), ('VHF 3', 'DATA', '-----'))
ROW_Y = (0.036, 0.064, 0.092)
LSK = (0.017, 0.014)
LSK_X = (0.026, 0.180)
RIGHT_KEYS = (('ON', 0.038), ('BRT', 0.064), ('DIM', 0.090))
RIGHT_KEY = (0.225, 0.034, 0.018)                                            # 中心 x、寬、深
PAGES = ('VHF', 'HF', 'TEL', 'SQWK', 'MENU', 'NAV')
PAGE_KEY = (0.0345, 0.0382, 0.126, 0.033, 0.016)                             # 第一鍵 x、間距、y、寬、深
PAD = ('1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'CLR')
PAD_KEY = (0.166, 0.0285, 0.157, 0.0250, 0.024, 0.0185)                      # 第一鍵 x、橫距、y、縱距、寬、深
VOLUMES = (('VHF1', 0.036, 0.176), ('VHF2', 0.080, 0.176), ('VHF3', 0.124, 0.176),
           ('HF', 0.036, 0.228), ('INT', 0.080, 0.228), ('CAB', 0.124, 0.228))
VOLUME_DEG = {'VHF1': 60, 'VHF2': 20, 'VHF3': -120, 'HF': -120, 'INT': 40, 'CAB': -60}

# ── 引擎主開關 ────────────────────────────────────────────────────────────
LEVERS = ((1, 0.046), (2, 0.194))
SLOT = (0.012, 0.030, 0.076)                                                 # 寬、前緣 y、後緣 y
START_KNOB = (0.120, 0.060)
START_MARKS = (('CRANK', -50), ('NORM', 0), ('IGN START', 50))
LAMP = (0.020, 0.020, 0.053)                                                 # 寬、深、中心 y
LAMP_DX = 0.0235


def buttons(panel):
    """（中心 x、y、寬、深）；建置腳本依此做立體按鍵。"""
    if panel == 'eng':
        return []
    out = [(x, y, *LSK) for x in LSK_X for y in ROW_Y]
    out += [(RIGHT_KEY[0], y, *RIGHT_KEY[1:]) for _, y in RIGHT_KEYS]
    x0, dx, y, w, h = PAGE_KEY
    out += [(x0 + k * dx, y, w, h) for k in range(len(PAGES))]
    x0, dx, y0, dy, w, h = PAD_KEY
    return out + [(x0 + (k % 3) * dx, y0 + (k // 3) * dy, w, h) for k in range(len(PAD))]


def lamps():
    """引擎 FAULT／FIRE 燈（未亮）：中心 x、y、寬、深。"""
    return [(x + (LAMP_DX if n == 1 else -LAMP_DX), LAMP[2], LAMP[0], LAMP[1]) for n, x in LEVERS]


def screws(panel):
    w, d = PANELS[panel][2:4]
    return [(x, y) for x in (0.0065, w - 0.0065) for y in (0.0065, d - 0.0065)]


def tile_uv(panel, x, y):
    """面板座標 → 圖集 UV（Blender：v 向上）。"""
    px, py = PANELS[panel][4]
    return (px + x * PPM) / CT.SIZE, 1 - (py + y * PPM) / CT.SIZE


def border(c, panel):
    c.rect(0, 0, c.w_m, c.h_m, fill=FACE, outline=EDGE, w=0.0009)
    for x, y in screws(panel):
        c.circle(x, y, 0.0032, fill=(30, 33, 37))


def draw_rmp(c, panel):
    border(c, panel)
    c.text(0.130, 0.0100, 'RMP 1' if panel == 'rmp_l' else 'RMP 2', 0.0072, fill=CT.WHITE)
    x, y, w, h = SCREEN_BOX
    c.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, fill=SCREEN)
    for (lab, act, sby), ry in zip(ROWS, ROW_Y):
        c.text(x - 0.0575, ry - 0.0070, lab, 0.0056, fill=CT.WHITE, anchor='lm')
        c.text(x - 0.0575, ry + 0.0035, act, 0.0088, fill=GREEN, anchor='lm')
        c.text(x + 0.0575, ry + 0.0035, sby, 0.0088, fill=CYAN, anchor='rm')
        if ry != ROW_Y[-1]:
            c.line(x - 0.058, ry + 0.0140, x + 0.058, ry + 0.0140, fill=(70, 78, 86), w=0.0006)
    c.text(x + 0.0575, ROW_Y[0] - 0.0070, 'STBY', 0.0052, fill=GREY, anchor='rm')
    for ry in ROW_Y:
        for bx in LSK_X:
            GL.button(c, bx, ry, *LSK, ('',))
            c.line(bx - 0.0042, ry, bx + 0.0042, ry, w=0.0013)
    for lab, ry in RIGHT_KEYS:
        GL.button(c, RIGHT_KEY[0], ry, *RIGHT_KEY[1:], (lab,))
    x0, dx, py, bw, bh = PAGE_KEY
    for k, lab in enumerate(PAGES):
        GL.button(c, x0 + k * dx, py, bw, bh, (lab,), size=0.0068)
    x0, dx, y0, dy, bw, bh = PAD_KEY
    for k, lab in enumerate(PAD):
        GL.button(c, x0 + (k % 3) * dx, y0 + (k // 3) * dy, bw, bh, (lab,), size=0.0088 if len(lab) == 1 else 0.0066)
    for lab, vx, vy in VOLUMES:
        c.text(vx, vy - 0.0215, lab, 0.0060, fill=CT.WHITE)
        for k in range(11):                                                  # 音量刻點 −150°～+150°
            a = math.radians(-150 + 30 * k)
            c.line(vx + 0.0136 * math.sin(a), vy - 0.0136 * math.cos(a), vx + 0.0152 * math.sin(a), vy - 0.0152 * math.cos(a), fill=GREY, w=0.0007)


def draw_eng(c, panel):
    border(c, panel)
    c.text(0.120, 0.0120, 'ENG START', 0.0072, fill=CT.WHITE)
    for n, x in LEVERS:
        side = -1 if n == 1 else 1
        c.text(x, 0.0120, f'MASTER {n}', 0.0072, fill=CT.WHITE)
        w, a, b = SLOT
        c.rect(x - w / 2, a, x + w / 2, b, fill=(12, 13, 15), r=0.003)
        c.text(x + side * 0.0250, a + 0.007, 'ON', 0.0066, fill=CT.WHITE)
        c.text(x + side * 0.0250, b - 0.007, 'OFF', 0.0066, fill=CT.WHITE)
    for x, y, w, h in lamps():
        c.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, fill=(18, 20, 22), outline=GL.BTN_EDGE, w=0.0007, r=0.0010)
        c.text(x, y - 0.0046, 'FAULT', 0.0046, fill=(104, 78, 34))           # 未亮
        c.text(x, y + 0.0046, 'FIRE', 0.0050, fill=(112, 38, 34))
    kx, ky = START_KNOB
    for lab, deg in START_MARKS:
        a = math.radians(deg)
        s, q = math.sin(a), math.cos(a)
        c.line(kx + 0.0140 * s, ky - 0.0140 * q, kx + 0.0172 * s, ky - 0.0172 * q, w=0.0010)
        c.text(kx + (0.0 if deg == 0 else math.copysign(0.0215, deg)), ky - (0.0225 if deg == 0 else 0.0155), {'IGN START': 'IGN'}.get(lab, lab), 0.0056)


def draw_ped(c):
    """座艙圖集的中央台：同 v45，另移除 RMP 與引擎主開關的舊標字。"""
    names = ('text', 'line', 'rect', 'circle')
    keep = [getattr(c, n) for n in names]

    def gone(y):
        my = CT.PED_FRONT_Y - y
        return my > 32.26 or 31.77 < my < 31.89
    c.text = lambda x, y, *a, **k: None if gone(y) else keep[0](x, y, *a, **k)
    c.line = lambda x0, y0, *a, **k: None if gone(y0) else keep[1](x0, y0, *a, **k)
    c.rect = lambda x0, y0, x1, y1, **k: None if gone((y0 + y1) / 2) else keep[2](x0, y0, x1, y1, **k)
    c.circle = lambda x, y, *a, **k: None if gone(y) else keep[3](x, y, *a, **k)
    QL.draw_ped(c)
    for n in names:
        delattr(c, n)


def build(font_dir, out_dir, base, orm, emis, tag='v47'):
    """以 v46 座艙圖集為底，重畫中央台區塊並加上三塊面板。回傳三張貼圖路徑。"""
    font = os.path.join(font_dir, TX.FONT)
    bg = CT.DRAW['PED'][1]
    paths = []
    for kind, src in (('BaseColor', base), ('ORM', orm), ('Emissive', emis)):
        img = Image.open(src).convert('RGB')
        if kind != 'ORM':
            night = kind == 'Emissive'
            c = CT.MetricCanvas('PED', font, TX.glow(bg) if night else bg)
            if night:
                c.d = TX.GlowDraw(c.d)
            draw_ped(c)
            c.finish(img)
            for name, (_, _, w, d, at) in PANELS.items():
                c = GL.Canvas(font, w, d)
                if night:
                    c.img.paste(TX.glow(FACE), (0, 0, *c.img.size))
                    c.d = TX.GlowDraw(ImageDraw.Draw(c.img))
                (draw_eng if name == 'eng' else draw_rmp)(c, name)
                img.paste(c.img.resize(c.target, Image.LANCZOS), at)
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
