/**
 * V6 海況：由地面風換算海面參數（純函式，可單元測試）。
 *
 * 依據 WMO 蒲福風級（Beaufort scale）的海面描述：
 * - 3 級（7–10 kt）開始出現零星白浪（scattered white horses）；
 * - 4 級（11–16 kt）白浪頗多；5 級（17–21 kt）白浪甚多並有浪花；
 * - 6 級（22–27 kt）以上大浪、白沫範圍擴大。
 * 換算為遊戲內 0..1 參數只是視覺近似，不代表實際浪高。
 */

export interface SeaLook {
  /** 海況 0..1：湧浪振幅、岸邊碎浪寬度 */
  seaState: number;
  /** 外海白浪覆蓋 0..1（0 = 無白浪） */
  whitecap: number;
  /** 風浪前進方向（世界 XZ 單位向量；+X 東、+Z 南） */
  dirX: number;
  dirZ: number;
}

/** 無風時仍保留的湧浪（遠方天氣系統傳來的長浪） */
export const SWELL_FLOOR = 0.25;
/** 白浪起始風速（kt，蒲福 3 級下緣附近） */
export const WHITECAP_START_KT = 6.5;
/** 白浪接近飽和的風速（kt，蒲福 6–7 級） */
export const WHITECAP_FULL_KT = 30;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * windSpeedKt：地面平均風速（kt）；windFromDeg：風的來向（氣象慣例，0 = 北風）。
 * 浪往下風處前進，因此方向是「來向 + 180°」。
 */
export function seaLookFromWind(windSpeedKt: number, windFromDeg: number): SeaLook {
  const kt = Number.isFinite(windSpeedKt) ? Math.max(0, windSpeedKt) : 0;
  const seaState = clamp01(SWELL_FLOOR + (kt / 32) * (1 - SWELL_FLOOR));
  const w = clamp01((kt - WHITECAP_START_KT) / (WHITECAP_FULL_KT - WHITECAP_START_KT));
  // 白浪覆蓋隨風速非線性增加（低風速時只有零星白浪）
  const whitecap = Math.pow(w, 1.1);
  // 去向（度）：0 = 往北（−Z）、90 = 往東（+X）
  const toRad = (((Number.isFinite(windFromDeg) ? windFromDeg : 0) + 180) * Math.PI) / 180;
  return { seaState, whitecap, dirX: Math.sin(toRad), dirZ: -Math.cos(toRad) };
}

const step01 = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 本島西岸與東岸的概略位置（世界座標，z → x，公尺） */
const WEST_COAST: ReadonlyArray<readonly [number, number]> = [[-6000, 3000], [0, -2000], [56000, -38000], [116000, -55000], [140000, -48000], [177000, -20000]];
const EAST_COAST: ReadonlyArray<readonly [number, number]> = [[-6000, 34000], [13000, 31000], [60000, 21500], [120000, 0], [177000, -17000]];
function coastX(line: ReadonlyArray<readonly [number, number]>, z: number): number {
  if (z <= line[0][0]) return line[0][1];
  for (let i = 1; i < line.length; i++) {
    const [z1, x1] = line[i];
    const [z0, x0] = line[i - 1];
    if (z <= z1) return x0 + ((x1 - x0) * (z - z0)) / (z1 - z0);
  }
  return line[line.length - 1][1];
}

/**
 * 近岸海水的混濁度 0（清澈）～1：本島西岸與河口泥沙多，東岸、恆春半島、澎湖與外海較清。
 * 依一般印象設定的概略分布，非實測，需驗證。
 */
export function coastTurbidity(x: number, z: number): number {
  const offshore = coastX(WEST_COAST, z) - x;
  const west = 1 - step01(9000, 22000, offshore);
  const east = step01(-9000, 1000, x - coastX(EAST_COAST, z));
  const south = step01(150000, 170000, z);
  return 0.8 * west * (1 - 0.8 * east) * (1 - 0.85 * south);
}

/** 主題島「峽灣」的位置：離本島東北角很近，海灣要維持清澈的海水色 */
const FJORD_ISLE: readonly [number, number] = [40000, -12000];

/**
 * 河口與港灣是否呈現河水的灰綠色 0～1：本島沿岸 1，離島、主題島與恆春半島 0（海水清澈，內灣仍是海水色）。
 * 依相機所在位置；離岸 12 公里以外已看不出河口。
 */
export function estuaryTint(x: number, z: number): number {
  const offshore = Math.max(coastX(WEST_COAST, z) - x, x - coastX(EAST_COAST, z));
  return (1 - step01(5000, 12000, offshore)) * (1 - step01(152000, 166000, z)) * step01(6000, 13000, Math.hypot(x - FJORD_ISLE[0], z - FJORD_ISLE[1]));
}
