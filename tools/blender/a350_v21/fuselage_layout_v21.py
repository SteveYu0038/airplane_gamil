# A350-1000 機身面板線、檢修口與水痕的配置（v21 起，v35 重建貼圖時共用）。


NUM_LAYOUT = (-21.60, -18.70, 4.45, 5.50)              # 「1000」位置，與 v07 相同
CABIN_DOORS = (25.60, 11.20, -5.80, -22.20)            # 客艙門中心 y（寬 1.06 m、z 4.51～6.45）
CARGO_DOORS = ((17.20, 19.80), (-14.50, -11.90), (-16.35, -15.40))   # 右側貨艙門 y 範圍
# 環狀接縫落在兩扇客艙窗中間
JOINTS = (34.70, 28.80, 24.55, 14.50, 8.42, 1.58, -3.74, -9.06, -17.42, -23.60, -30.80)
T_CROWN, T_LOWER = 0.395, 0.140                        # 縱向接縫：機背兩側（文字上方）、貨艙門中段高度


def _check():
    for y in JOINTS:                                   # 接縫不得穿過艙門
        if any(abs(y - c) < 0.60 for c in CABIN_DOORS) or any(a - 0.1 < y < b + 0.1 for a, b in CARGO_DOORS):
            raise SystemExit(f'環狀接縫 y={y} 穿過艙門')


def fuselage_panels():
    """T.make_fuselage 的 panels 參數。"""
    _check()
    longis = [(T_CROWN, -30.8, 28.8), (1 - T_CROWN, -30.8, 28.8), (0.5, -23.6, 14.5), (T_LOWER, -30.8, 28.8)]
    edges = [-30.8]
    for a, b in sorted(CARGO_DOORS):                   # 右側下方縱縫在貨艙門處斷開
        edges += [a - 0.06, b + 0.06]
    edges.append(28.8)
    longis += [(1 - T_LOWER, a, b) for a, b in zip(edges[::2], edges[1::2])]
    rects = [
        (29.3, 30.6, 0.975, 1.0), (29.3, 30.6, 0.0, 0.025),    # 電子艙檢修口（機腹）
        (-33.5, -32.6, 0.94, 1.0), (-33.5, -32.6, 0.0, 0.06),  # APU 檢修口
        (24.4, 25.0, 0.10, 0.14),                              # 地面服務口（左前）
        (-27.8, -27.2, 0.86, 0.90),                            # 地面服務口（右後）
    ]
    return {'joints': JOINTS, 'longis': longis, 'rects': rects}


def fuselage_streaks(fus):
    """艙門與貨艙門下方的水痕；fus 為 a350_shape.Fuselage。"""
    def streak(y, z, side, length, width, amp):
        """從高度 z 往下的水痕；length 為沿圓周的長度（公尺，圓周約 18.8 m）。"""
        t = fus.t_at(y, z, side, 1440)
        return (y, t, side * length / 18.8, width, amp)

    streaks = []
    for side in (-1, 1):
        for c in CABIN_DOORS:
            for dy, ln, amp in ((-0.47, 0.95, 0.13), (0.47, 0.70, 0.10), (-0.15, 0.45, 0.07), (0.22, 0.55, 0.08)):
                streaks.append(streak(c + dy, 4.50, side, ln, 0.045, amp))
    for a, b in CARGO_DOORS:
        for f, ln, amp in ((0.03, 0.60, 0.15), (0.38, 0.35, 0.09), (0.97, 0.50, 0.13)):
            streaks.append(streak(a + (b - a) * f, 2.95 if b - a > 2 else 3.05, 1, ln, 0.050, amp))
    return streaks
