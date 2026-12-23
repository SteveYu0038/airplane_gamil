# A350-1000 v34 貼圖：座艙標字改無襯線字並修正夜間背光、碳纖斜紋降低對比、機翼污痕變柔（只需 numpy 與 Pillow）。
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
for sub in ('a350_v02', 'a350_v05', 'a350_v08', 'a350_v22'):
    sys.path.insert(0, os.path.join(os.path.dirname(HERE), sub))
import cockpit_textures_v05 as CT  # noqa: E402
import overhead_textures_v08 as OV  # noqa: E402
import surface_textures_v22 as SF  # noqa: E402

FONT = 'Inter-SemiBold.otf'                 # Inter（SIL OFL 1.1）；字型檔不隨遊戲發佈
YARN_M, CARBON_CONTRAST = 0.025, 0.07       # 紗束寬、明暗幅度（v22 為 0.05、0.16，遠看會變成條紋）
FUSELAGE_TWILL_KEEP = 0.2                   # 後機身深色區保留的斜紋比例
FCU_WINDOWS = (('SPD', -0.42), ('HDG', -0.14), ('ALT', 0.14), ('V/S', 0.42))
FCU_WIN = (0.084, 0.016, 0.021)             # 顯示窗寬、高、中心距面板上緣（公尺）


# ── 夜間背光 ───────────────────────────────────────────────────────────────
def glow(rgb):
    """標字與指示燈保留原色，其餘為原色 7%。判定條件同 v05，但改成對「畫筆顏色」判定。"""
    if not isinstance(rgb, (tuple, list)):
        return rgb
    lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    if lum > 185 or (max(rgb) - min(rgb) > 80 and max(rgb) > 140):
        return tuple(rgb)
    return tuple(int(c * 0.07) for c in rgb)


class GlowDraw:
    """把每個繪圖指令的顏色換成背光色。整張先畫好再縮小，筆畫邊緣會保留半透明過渡；
    v33 以前是對縮小後的底色做門檻判定，細筆畫的邊緣低於門檻就整段消失。"""

    def __init__(self, draw):
        self._draw = draw

    def __getattr__(self, name):
        fn = getattr(self._draw, name)

        def call(*args, **kw):
            for key in ('fill', 'outline'):
                if key in kw:
                    kw[key] = glow(kw[key])
            return fn(*args, **kw)
        return call


FCU_BTN, FCU_BTN_Y = (0.048, 0.024), 0.043   # 按鍵寬 × 高、上緣距面板上緣（同 v25）
FCU_LABELS = (('AP1', -0.31), ('AP2', -0.25), ('A/THR', -0.03), ('LOC', 0.03), ('APPR', 0.25), ('EXPED', 0.31))


def draw_fcu(c):
    """版面同 v25；四個顯示窗只畫黑底，數值由遊戲即時繪製。"""
    W = c.w_m
    c.rect(0.002, 0.002, W - 0.002, c.h_m - 0.002, outline=(90, 96, 104), w=0.0015)
    ww, wh, wy = FCU_WIN
    for lab, kx in FCU_WINDOWS:
        cx = W / 2 + kx
        c.text(cx - 0.06, wy, lab, 0.009, fill=CT.WHITE, anchor='rm')
        c.rect(cx - ww / 2, wy - wh / 2, cx + ww / 2, wy + wh / 2, fill=CT.DARK, outline=(90, 96, 104), w=0.001)
        c.circle(cx, 0.052, 0.022, outline=(110, 116, 124), w=0.0015)
    bw, bh = FCU_BTN
    for lab, x in FCU_LABELS:
        cx = W / 2 + x
        c.rect(cx - bw / 2, FCU_BTN_Y, cx + bw / 2, FCU_BTN_Y + bh, fill=(30, 33, 37), outline=(120, 126, 134), w=0.0009)
        c.text(cx, FCU_BTN_Y + 0.009, lab, 0.0085, fill=CT.WHITE)
        for k in (-1, 0, 1):                 # 接通指示條（未亮）
            c.rect(cx + k * 0.010 - 0.0035, FCU_BTN_Y + 0.0175, cx + k * 0.010 + 0.0035, FCU_BTN_Y + 0.0195, fill=(64, 72, 66))


def draw_efis(c):
    """同 v25。"""
    W = c.w_m
    c.rect(0.003, 0.003, W - 0.003, c.h_m - 0.003, outline=(90, 96, 104), w=0.0015)
    c.text(0.012, 0.011, 'EFIS', 0.008, fill=CT.WHITE, anchor='lm')
    for j, lab in enumerate(('CSTR', 'WPT', 'VOR', 'NDB', 'ARPT')):
        cx = 0.075 + j * 0.068
        c.rect(cx - 0.026, 0.019, cx + 0.026, 0.031, fill=(30, 33, 37), outline=(120, 126, 134), w=0.0008)
        c.text(cx, 0.025, lab, 0.0065, fill=CT.WHITE)
    for kx, lab in ((-0.11, 'MODE'), (0.11, 'RANGE')):
        cx = W / 2 + kx
        c.circle(cx, 0.055, 0.022, outline=(110, 116, 124), w=0.0015)
        c.text(cx - 0.030, 0.052, lab, 0.0085, fill=CT.WHITE, anchor='rm')


CT.SPEEDBRAKE_LABEL = ((-0.20, 32.250, 'SPEED'), (-0.20, 32.232, 'BRAKE'))   # v09 起的位置
CT.SWATCHES['red'] = ((135, 24, 22), 0.45, 0.0)                                # v11 起的色塊
CT.DRAW['FCU'] = (draw_fcu, CT.FACE)
CT.DRAW['EFIS_L'] = CT.DRAW['EFIS_R'] = (draw_efis, CT.FACE)


def cockpit(font_dir, out_dir, tag='v34'):
    """座艙圖集：版面同 v25。回傳（底色、ORM、背光）路徑。"""
    font = os.path.join(font_dir, FONT)
    CT._font_path = lambda _dir: font
    pb, po, pe = CT.build(font_dir, out_dir, tag=tag)
    atlas = Image.open(pb).convert('RGB').point(lambda v: int(v * 0.07))
    for name, (fn, bg) in CT.DRAW.items():
        c = CT.MetricCanvas(name, font, glow(bg))
        c.d = GlowDraw(c.d)
        fn(c)
        c.finish(atlas)
    atlas.save(pe)
    return pb, po, pe


def overhead(font_dir, out_dir, tag='v34'):
    """頂板：故障燈不亮，其餘版面同 v08。回傳（底色、背光）路徑。"""
    font = os.path.join(font_dir, FONT)
    OV._font_path = lambda _dir: font
    OV.FAULT_LIT = False
    pb, pe = OV.build(font_dir, out_dir, tag=tag)
    c = OV.Canvas(font)
    c.img.paste(glow(OV.BG), (0, 0, *c.img.size))
    c.d = GlowDraw(ImageDraw.Draw(c.img))
    OV.draw_overhead(c)
    emis = Image.new('RGB', (OV.TEX_W, OV.TEX_H), glow(OV.BG))
    emis.paste(c.img.resize((OV.TEX_W, OV.USED_H), Image.LANCZOS), (0, 0))
    emis.save(pe)
    return pb, pe


# ── 外觀 ───────────────────────────────────────────────────────────────────
def fuselage(src_base, src_orm, out_dir, tag='v34'):
    """後機身深色區的斜紋減到 v21 的兩成。斜紋是固定的像素圖樣，可以直接扣除，塗裝與標字不必重畫。"""
    base = np.asarray(Image.open(src_base).convert('RGB'), np.float32).copy()
    orm = np.asarray(Image.open(src_orm).convert('RGB'), np.float32).copy()
    size = base.shape[0]
    py, px = np.mgrid[0:size, 0:size]
    tw = ((((px // 4) + (py // 4)) % 4 < 2) * 255).astype(np.uint8)
    tw = np.asarray(Image.fromarray(tw).filter(ImageFilter.GaussianBlur(0.8)), np.float32) / 255 - 0.5
    dist2 = ((base - SF.T.DARK) ** 2).sum(-1)
    dark = np.exp(-dist2 / (2 * 14.0 ** 2))
    cut = 1 - FUSELAGE_TWILL_KEEP
    base = base / (1 - dark * 0.045 * cut * tw * 2)[..., None]
    orm[..., 1] -= dark * 0.05 * cut * tw * 255
    return (SF.save(base, out_dir, f'T_SLX_Fuselage_{tag}_BaseColor'),
            SF.save(orm, out_dir, f'T_SLX_Fuselage_{tag}_ORM'))


def carbon(out_dir, repeat_m, tag='v34'):
    return SF.make_carbon(out_dir, repeat_m, yarn_m=YARN_M, contrast=CARBON_CONTRAST, tag=tag)


def winglet(out_dir, span_u_m, span_v_m, tag='v34'):
    return SF.make_winglet(out_dir, span_u_m, span_v_m, yarn_m=YARN_M, contrast=CARBON_CONTRAST, tag=tag)


def wing(out_dir, src_base, src_orm, tag='v34'):
    return SF.make_wing(out_dir, src_base, src_orm, dirt_amp=(0.045, 0.085), fine=0.1, dirt_rough=80, tag=tag)
