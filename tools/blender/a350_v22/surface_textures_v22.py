# A350-1000 v22 表面貼圖：碳纖斜紋、翼尖小翼、機翼色調層次（只需 numpy 與 Pillow）。
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'a350_v02'))
import a350_shape as S  # noqa: E402
import a350_textures as T  # noqa: E402

CARBON = np.array([51, 54, 61], np.float32)            # 與後機身深色區的中位數相同
GOLD = np.array([227, 206, 160], np.float32)
YARN_M = 0.05                                          # 紗束寬（公尺），放大到遊戲距離仍看得出織紋


def twill(cu, cv):
    """2/2 斜紋。cu、cv 為以紗束寬為單位的座標，回傳明暗（約 −1～1）與經緯遮罩。"""
    i, j = np.floor(cu), np.floor(cv)
    warp = np.mod(i - j, 4) < 2                        # True：經紗在上
    across = np.where(warp, cu - i, cv - j) - 0.5      # 紗束橫斷面位置
    along = np.where(warp, np.mod(cv - i, 4), np.mod(cu - j - 2, 4)) / 2 % 1.0
    round_ = 1 - (2 * across) ** 2 * 0.75              # 紗束圓弧
    dive = np.sin(np.pi * along) ** 0.5                # 兩端下沉到另一方向紗束底下
    tone = np.where(warp, 0.30, -0.30) + (round_ * (0.55 + 0.45 * dive) - 0.62) * 0.9
    return np.clip(tone, -1, 1).astype(np.float32), warp


def save(arr, out_dir, name):
    Image.fromarray(np.clip(arr + 0.5, 0, 255).astype(np.uint8), 'RGB').save(os.path.join(out_dir, name + '.png'))
    return os.path.join(out_dir, name + '.png')


def carbon_layers(size, nu, nv, ss=2, contrast=0.16):
    """回傳底色與粗糙度；nu、nv 為整張貼圖的紗束數（4 的倍數才能無縫重複）；contrast 為明暗幅度。"""
    n = size * ss
    c = (np.arange(n, dtype=np.float32) + 0.5) / n
    tone, warp = twill(c[None, :] * nu, c[:, None] * nv)
    k = contrast / 0.16
    rough = 0.255 + (np.where(warp, -0.025, 0.025) - tone * 0.02) * k
    box = lambda a: a.reshape(size, ss, size, ss).mean((1, 3))
    tone, rough = box(tone), box(rough.astype(np.float32))
    return CARBON * (1 + contrast * tone[..., None]), rough


def make_carbon(out_dir, repeat_m, yarn_m=YARN_M, contrast=0.16, tag='v22'):
    n = int(round(repeat_m / yarn_m / 4)) * 4
    base, rough = carbon_layers(512, n, n, contrast=contrast)
    orm = np.dstack([np.full_like(rough, 255), rough * 255, np.full_like(rough, 115)])
    return save(base, out_dir, f'T_SLX_Carbon_{tag}_BaseColor'), save(orm, out_dir, f'T_SLX_Carbon_{tag}_ORM'), n


def make_winglet(out_dir, span_u_m, span_v_m, size=1024, yarn_m=YARN_M, contrast=0.16, tag='v22'):
    """金色斜切分界沿用 v01 的位置（u=0 時 v=71/512，u=1 時 v=302/512，由上往下）。"""
    base, rough = carbon_layers(size, max(4, round(span_u_m / yarn_m)), max(4, round(span_v_m / yarn_m)), contrast=contrast)
    big = Image.new('L', (size * 2, size * 2), 0)
    e0, e1 = 71.5 / 512 * size * 2, 302.5 / 512 * size * 2
    ImageDraw.Draw(big).polygon([(0, 0), (size * 2, 0), (size * 2, e1), (0, e0)], fill=255)
    g = np.asarray(big.resize((size, size), Image.BOX), np.float32)[..., None] / 255
    base = base * (1 - g) + GOLD * g
    rough = rough * (1 - g[..., 0]) + 43 / 255 * g[..., 0]
    metal = 115 * (1 - g[..., 0]) + 230 * g[..., 0]
    orm = np.dstack([np.full_like(rough, 255), rough * 255, metal])
    return save(base, out_dir, f'T_SLX_Winglet_{tag}_BaseColor'), save(orm, out_dir, f'T_SLX_Winglet_{tag}_ORM')


def noise(rng, shape, cells):
    small = rng.random((max(2, cells[0]), max(2, cells[1]))).astype(np.float32)
    im = Image.fromarray(small, 'F').resize((shape[1], shape[0]), Image.BICUBIC)
    return np.asarray(im, np.float32) * 2 - 1


def make_wing(out_dir, src_base, src_orm, dirt_amp=(0.085, 0.13), fine=0.4, dirt_rough=190, tag='v22'):
    """在 v02 機翼貼圖上加面板色差、順氣流污痕、粗糙度變化與翼根防滑走道。面板線位置不變。
    dirt_amp：上、下表面的污痕深度；fine：細條占比；dirt_rough：污痕增加的粗糙度。"""
    size = T.WING_SIZE
    base = np.asarray(Image.open(src_base).convert('RGB'), np.float32).copy()
    orm = np.asarray(Image.open(src_orm).convert('RGB'), np.float32).copy()
    rng = np.random.default_rng(3522)
    tones = rng.uniform(-1, 1, 4096).astype(np.float32)
    px = (np.arange(size, dtype=np.float32) + 0.5) / size

    for upper in (True, False):
        row0 = 0 if upper else size // 2
        rows = slice(row0, row0 + size // 2)
        v = 1 - px[rows] - (0.5 if upper else 0.0)
        for part, cols in (('wing', slice(0, int(size * 0.782))), ('tail', slice(int(size * 0.795), size))):
            u = px[cols]
            if part == 'wing':
                xa = S.WING_ROOT_X + u / 0.78 * (S.WING_TIP_X - S.WING_ROOT_X)
                y = 8.95 - (v - T.V_PAD) / T.V_SPAN * 22.05
                le = np.array([S.wing_le(float(x)) for x in xa], np.float32)
                ch = np.array([S.wing_chord(float(x)) for x in xa], np.float32)
                te = np.array([1 - S.te_frac(float(x)) for x in xa], np.float32)
                zones = (0.07, 0.15, 0.62)
                bay = np.floor((xa - S.WING_ROOT_X - 1.2) / 1.8)
            else:
                xa = 0.92 + (u - 0.80) / 0.19 * 8.78
                y = -27.9 - (v - T.V_PAD) / T.V_SPAN * 9.2
                le = np.array([S._lerp_tab(S.HT_LE, float(x)) for x in xa], np.float32)
                ch = le - np.array([S._lerp_tab(S.HT_TE, float(x)) for x in xa], np.float32)
                te = np.full_like(xa, 1 - S.ELEVATOR[2])
                zones = (0.07, 0.18, 0.65)
                bay = np.floor(xa / 2.4)
            f = (le[None, :] - y[:, None]) / np.maximum(ch[None, :], 0.2)          # 弦長比例：0 前緣、1 後緣
            zone = sum((f > z).astype(np.int32) for z in zones) + (f > te[None, :]).astype(np.int32)
            # 後緣操縱面不依翼肋分塊，整片同色
            cell = np.where(zone >= 4, 900, bay[None, :].astype(np.int32) + 40) * 7 + zone * 131 + (0 if upper else 1777)
            tone = tones[np.mod(cell, 4096)] * 0.018
            tone = tone + np.where(zone >= 4, 0.012, 0.0)
            # 順氣流污痕：展向隨機、由前向後漸重；下表面較明顯
            m = len(xa)
            streak = noise(rng, (1, m), (2, m // 14))[0] * (1 - fine) + noise(rng, (1, m), (2, m // 5))[0] * fine
            streak = np.clip(streak - 0.12, 0, 1)
            grow = np.clip((f - 0.15) / 0.75, 0, 1)
            dirt = streak[None, :] * grow * dirt_amp[0 if upper else 1]
            # 操縱面鉸鏈線後方的積垢
            dirt = dirt + np.exp(-np.clip(f - te[None, :], 0, 1) / 0.035) * (f > te[None, :]) * 0.045
            cloud = noise(rng, f.shape, (9, 14 if part == 'wing' else 5))
            on = ((f > 0.075) & (f < 1.02)).astype(np.float32)                      # 前緣金屬帶保持乾淨
            k = 1 + on * (tone + cloud * 0.008 - dirt)
            base[rows, cols] *= k[..., None]
            base[rows, cols, 2] *= 1 - on * dirt * 0.35                             # 污痕略偏暖色
            orm[rows, cols, 1] += on * (cloud * 9 + dirt * dirt_rough + tone * 160)

    # 翼根防滑走道：淺灰止滑面與深灰細框（取代 v02 的黑框）
    def P(x, frac):
        uu, vv = T.wing_uv(x, S.wing_le(x) - frac * S.wing_chord(x), True)
        return uu * size, (1 - vv) * size
    poly = [P(3.4, 0.20), P(7.8, 0.20), P(7.8, 0.55), P(3.4, 0.55)]
    old = Image.new('L', (size, size), 0)
    ImageDraw.Draw(old).polygon(poly, outline=255, width=9)
    fill = Image.new('L', (size, size), 0)
    ImageDraw.Draw(fill).polygon(poly, fill=255)
    line = Image.new('L', (size, size), 0)
    ImageDraw.Draw(line).polygon(poly, outline=255, width=4)
    old, fill, line = (np.asarray(m.filter(ImageFilter.GaussianBlur(0.7)), np.float32) / 255 for m in (old, fill, line))
    clean = np.array([204, 206, 210], np.float32)
    dark = base.sum(-1) < 480                                                       # 只覆蓋原本的黑線
    base[dark & (old > 0)] = clean
    grit = noise(rng, (size, size), (size // 3, size // 3))
    base *= (1 - fill * (0.13 + grit * 0.015))[..., None]
    base = base * (1 - line[..., None]) + np.array([92, 95, 101], np.float32) * line[..., None]
    orm[..., 1] += fill * (110 + grit * 12)
    orm[..., 2] *= 1 - fill * 0.8
    return (save(base, out_dir, f'T_SLX_Wing_{tag}_BaseColor'),
            save(np.clip(orm, 0, 255), out_dir, f'T_SLX_Wing_{tag}_ORM'))
