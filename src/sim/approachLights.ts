/** 進場燈排數：每排間隔 60 m，由跑道頭往外算 */
export const APPROACH_ROWS = 15;

/**
 * 花蓮機場南端（03 跑道）外環道路以外就是花蓮站的軌道與月台，燈架只能設在場內，
 * 縮短為 360 m（遊戲世界水平比例為 0.5、機場為 1：1 造成的重疊；實際燈光配置需驗證）。
 */
const SHORT: Readonly<Record<string, Partial<Record<-1 | 1, number>>>> = { hualien: { [-1]: 6 } };

/** end：−1 為跑道起點端（航向的反方向），1 為終點端 */
export const approachRows = (airport: string, end: number): number => SHORT[airport]?.[end < 0 ? -1 : 1] ?? APPROACH_ROWS;
