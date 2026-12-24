# A350-1000 v45：中央台推力桿區的刻度與面板版面、貼圖。
#
# 推力、襟翼、減速板三條弧形刻度與停留煞車、方向舵配平兩塊面板，都畫在頂板貼圖下方空白帶的剩餘位置
# （v44 的主儀表板面板旁邊），像素密度每公尺 2,438、不增加貼圖。座艙圖集裡中央台只有每公尺 819 像素，
# 對應的舊標字改為留白。
#
# 弧形刻度的座標：a＝弧面角度（度，桿頭往前為負、往後為正）、t＝橫向位置（公尺，刻度片中央為 0，向右為正）。
# 刻度角度、標字與尺寸為遊戲用推估，不是 Airbus 圖面（需驗證）。
import math
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'a350_v44'))
import lower_panel_layout_v44 as LP  # noqa: E402

OL, OV, TX, CT = LP.OL, LP.OV, LP.TX, LP.CT
S = LP.STRIP_Y
AMBER = (240, 168, 40)

# 弧面（公尺、度）：x 中心、樞軸 y 與 z、弧面半徑、桿件在行程 0 時的弧面角度
THRUST = dict(y=32.02, z=4.886, r=0.160, rest=0.0)
FLAPS = dict(x=0.22, y=31.92, z=4.90, r=0.120, rest=-20.0)
SPEEDBRAKE = dict(x=-0.22, y=31.96, z=4.90, r=0.120, rest=-20.0)

# 刻度片：弧面, 橫向中心 x, 寬, 角度範圍, 貼圖 x, 貼圖 y（貼圖長邊沿弧面，左端＝往前）
SCALES = {
    'thrust': (THRUST, 0.0, 0.080, (-49.0, 30.0), 0.004, S + 0.143),
    'flaps': (FLAPS, 0.192, 0.040, (-42.0, 30.0), 0.230, S + 0.143),
    'spdbrk': (SPEEDBRAKE, -0.192, 0.040, (-42.0, 30.0), 0.230, S + 0.185),
}
# 平面板：中心 x、y（模型公尺）、寬、深、貼圖 x、貼圖 y
PLATES = {
    'park': (0.210, 32.150, 0.124, 0.062, 0.692, S + 0.103),
    'trim': (-0.210, 32.150, 0.124, 0.062, 0.692, S + 0.167),
}
THRUST_MARKS = (('TO GA', -45, CT.WHITE), ('FLX MCT', -36, CT.WHITE), ('CL', -24, CT.WHITE), ('0', 0, CT.WHITE),
                ('REV', 20, AMBER))
FLAP_MARKS = (('0', 0), ('1', 10), ('2', 20), ('3', 30), ('FULL', 40))
SPDBRK_MARKS = (('RET', 0), ('1/2', 20), ('FULL', 40))
PARK_HANDLE = (0.0, -0.007)                                                  # 手柄軸心（面板中心起算，向右、向前）
TRIM_KNOB = (-0.022, -0.004)
TRIM_RESET = (0.040, -0.004, 0.026, 0.018)


def arc_len(name):
    arc, _, _, (a0, a1), _, _ = SCALES[name]
    return math.radians(a1 - a0) * arc['r']


def scale_uv(name, a, t):
    arc, _, w, (a0, _), tx, ty = SCALES[name]
    # 貼圖 x 沿弧面往後、貼圖 y 由左到右（從後方看字為正）：整片逆時針轉 90° 存放
    return OL.uv(tx + math.radians(a - a0) * arc['r'], ty + w / 2 - t)


def plate_uv(name, x, y):
    """x 向右、y 向前（面板中心起算）。"""
    _, _, w, d, tx, ty = PLATES[name]
    return OL.uv(tx + w / 2 + x, ty + d / 2 - y)


def draw_scale(c, name):
    """畫布上緣＝往前；x 由左到右。"""
    arc, _, w, (a0, _), _, _ = SCALES[name]
    h = arc_len(name)

    def y(a):
        return math.radians(a - a0) * arc['r']
    c.rect(0, 0, w, h, fill=OL.PANEL, outline=(84, 90, 98), w=0.0008)
    if name == 'thrust':
        for lab, a, col in THRUST_MARKS:
            cy = y(a)
            for s in (-1, 1):
                c.line(w / 2 + s * 0.0385, cy, w / 2 + s * 0.0285, cy, fill=col, w=0.0013)
            c.text(w / 2, cy, lab, 0.0078, fill=col)
        for s in (-1, 1):                                                    # 自動推力有效範圍與反推範圍
            x = w / 2 + s * 0.0350
            c.line(x, y(-22.5), x, y(-1.5), fill=(150, 156, 163), w=0.0008)
            c.line(x, y(2.0), x, y(18.0), fill=AMBER, w=0.0014)
        c.text(w / 2, y(-12), 'A/THR', 0.0060, fill=(200, 205, 210))
        return
    side = 1 if name == 'flaps' else -1                                      # 滑槽在刻度片外側
    title = ('FLAPS',) if name == 'flaps' else ('SPEED', 'BRAKE')
    for k, lab in enumerate(title):
        c.text(w / 2, y(-35.5) + (k - (len(title) - 1) / 2) * 0.0085, lab, 0.0074 if len(title) == 1 else 0.0066)
    for lab, d in (FLAP_MARKS if name == 'flaps' else SPDBRK_MARKS):
        cy = y(arc['rest'] + d)
        c.line(w / 2 + side * 0.0185, cy, w / 2 + side * 0.0115, cy, fill=CT.WHITE, w=0.0013)
        c.text(w / 2 - side * 0.0045, cy, lab, 0.0078 if len(lab) < 4 else 0.0068)
    if name == 'spdbrk':
        for d in (10, 30):
            cy = y(arc['rest'] + d)
            c.line(w / 2 + side * 0.0185, cy, w / 2 + side * 0.0145, cy, fill=(150, 156, 163), w=0.0009)


def draw_plate(c, name):
    _, _, w, d, _, _ = PLATES[name]
    c.rect(0, 0, w, d, fill=OL.PANEL, outline=(84, 90, 98), w=0.0009)
    for sx in (0.0055, w - 0.0055):
        for sy in (0.0055, d - 0.0055):
            c.circle(sx, sy, 0.0026, fill=(96, 102, 110), outline=(36, 39, 44), w=0.0007)
            c.line(sx - 0.0015, sy - 0.0008, sx + 0.0015, sy + 0.0008, fill=(36, 39, 44), w=0.0007)
    c.text(w / 2, 0.0080, 'PARK BRK' if name == 'park' else 'RUD TRIM', 0.0072)
    if name == 'park':
        cx, cy = w / 2 + PARK_HANDLE[0], d / 2 - PARK_HANDLE[1]
        c.circle(cx, cy, 0.0205, outline=(150, 156, 163), w=0.0009)
        for s, lab, col in ((-1, 'OFF', CT.WHITE), (1, 'ON', AMBER)):        # 手柄指向左前＝OFF、右前＝ON
            q = math.sqrt(0.5)
            c.line(cx + s * 0.0205 * q, cy - 0.0205 * q, cx + s * 0.0240 * q, cy - 0.0240 * q, fill=col, w=0.0013)
            c.text(cx + s * 0.0280, cy - 0.0190, lab, 0.0072, fill=col)
        return
    cx, cy = w / 2 + TRIM_KNOB[0], d / 2 - TRIM_KNOB[1]
    c.circle(cx, cy, 0.0155, outline=(150, 156, 163), w=0.0009)
    c.text(cx - 0.0235, cy, 'L', 0.0072)
    c.text(cx + 0.0235, cy, 'R', 0.0072)
    for s in (-1, 1):
        for k in range(1, 4):                                                # 左右刻度
            a = math.radians(90 - s * 28 * k)
            c.line(cx + 0.0165 * math.cos(a), cy - 0.0165 * math.sin(a), cx + 0.0190 * math.cos(a), cy - 0.0190 * math.sin(a), w=0.0008)
    bx, by, bw, bh = TRIM_RESET
    bx, by = w / 2 + bx, d / 2 - by
    c.rect(bx - bw / 2, by - bh / 2, bx + bw / 2, by + bh / 2, fill=OV.BTN, outline=OV.BTN_EDGE, w=0.0010, r=0.0018)
    c.text(bx, by, 'RESET', 0.0050)


def draw_ped(c):
    """座艙圖集的中央台：同 v34，但移除推力桿刻度與滑槽、襟翼與減速板刻度、停留煞車標字。"""
    keep = c.text, c.line, c.rect

    def inside(x, y):
        mx, my = x - CT.PED_HW, CT.PED_FRONT_Y - y                           # 畫布公尺 → 模型座標
        return 31.89 < my < 32.268 or my < 31.36 or (abs(mx) > 0.125 and my < 32.268)
    c.text = lambda x, y, *a, **k: None if inside(x, y) else keep[0](x, y, *a, **k)
    c.line = lambda x0, y0, *a, **k: None if inside(x0, y0) else keep[1](x0, y0, *a, **k)
    c.rect = lambda x0, y0, x1, y1, **k: None if inside((x0 + x1) / 2, (y0 + y1) / 2) else keep[2](x0, y0, x1, y1, **k)
    CT.draw_ped(c)
    c.text, c.line, c.rect = keep


def build(font_dir, out_dir, base_v44, emis_v44, tag='v45'):
    """在 v44 頂板貼圖的空白帶加上刻度片與面板；回傳（底色、背光）路徑。"""
    font = os.path.join(font_dir, TX.FONT)
    jobs = [(n, SCALES[n][2], arc_len(n), SCALES[n][4], SCALES[n][5], draw_scale, True) for n in SCALES]
    jobs += [(n, p[2], p[3], p[4], p[5], draw_plate, False) for n, p in PLATES.items()]
    boxes = [(p[4], p[5], p[4] + (p[3] if p[6] else p[2]), p[5] + (p[2] if p[6] else p[3])) for p in LP.PLATES.values()]
    for name, w, h, tx, ty, _, turned in jobs:                               # 不可蓋到 v44 的面板或彼此
        b = (tx, ty, tx + (h if turned else w), ty + (w if turned else h))
        if any(b[0] < q[2] and q[0] < b[2] and b[1] < q[3] and q[1] < b[3] for q in boxes):
            raise SystemExit(f'{name} 與空白帶既有面板重疊')
        boxes.append(b)
    paths = []
    for kind, src in (('BaseColor', base_v44), ('Emissive', emis_v44)):
        img = Image.open(src).convert('RGB')
        for name, w, h, tx, ty, fn, turned in jobs:
            c = LP.Canvas(font, w, h)
            if kind == 'Emissive':
                c.img.paste(TX.glow(OL.PANEL), (0, 0, *c.img.size))
                c.d = TX.GlowDraw(ImageDraw.Draw(c.img))
            fn(c, name)
            small = c.img.resize((round(w * OV.PPM), round(h * OV.PPM)), Image.LANCZOS)
            if turned:
                small = small.transpose(Image.ROTATE_90)
            at = (round(tx * OV.PPM), round(ty * OV.PPM))
            if at[0] + small.width > OV.TEX_W or at[1] + small.height > OV.TEX_H or at[1] < OV.USED_H:
                raise SystemExit(f'{name} 超出貼圖空白帶')
            img.paste(small, at)
        paths.append(os.path.join(out_dir, f'T_SLX_Cockpit_Ovhd_{tag}_{kind}.png'))
        img.save(paths[-1])
    return tuple(paths)
