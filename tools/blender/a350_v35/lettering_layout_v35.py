# A350-1000 機身文字的字型與位置（v35 網格、v38 遠距貼片共用）。
import a350_textures as T
from fuselage_layout_v21 import NUM_LAYOUT

FONTS = {'latin600': ('CormorantGaramond-600.ttf', 220), 'latin700': ('CormorantGaramond-700.ttf', 260),
         'serif_latin': ('NotoSerifTC-latin-600.ttf', 160), 'zh700': ('NotoSerifTC-700.ttf', 200)}
# 文字、字型、字距（字級倍數）、y 範圍、z 範圍、材質
LINES = [
    (T.WORDMARK, 'latin600', 0.18, (14.85, 21.50), (6.36, 7.20), 'M_SLX_EarthGold'),
    (T.WORDMARK_ZH, 'zh700', 0.12, (26.55, 29.10), (6.30, 6.90), 'M_SLX_EarthGold'),
    ('1000', 'latin700', 0.05, NUM_LAYOUT[:2], NUM_LAYOUT[2:], 'M_SLX_BrightGold'),
    (T.REGISTRATION, 'serif_latin', 0.06, (-25.75, -23.80), (6.20, 6.56), 'M_SLX_BrightGold'),
    ('A350-1000', 'latin600', 0.10, (21.70, 23.95), (4.94, 5.13), 'M_SLX_Titanium'),
]
STAR = {-1: (13.40, 14.05), 1: (22.30, 22.95)}         # 星標 y 範圍（左、右側不同）
STAR_Z = (6.95, 7.60)
