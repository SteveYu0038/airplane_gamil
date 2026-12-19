/**
 * V9 夜景：所有夜間發光著色器共用的參數。
 * uNight：0 白天、黃昏約 0.6、夜間 1（由天候控制器依時段設定）。
 * 共用同一個 uniform 物件，改一次地形、道路、建築全部生效。
 */
export const nightUniforms = {
  uNight: { value: 0 },
};

export type NightTime = 'day' | 'dusk' | 'night';

/** 時段 → 夜間燈光強度 */
export function nightFactorFor(time: NightTime): number {
  return time === 'night' ? 1 : time === 'dusk' ? 0.6 : 0;
}

export function setNightFactor(n: number): void {
  nightUniforms.uNight.value = Math.max(0, Math.min(1, n));
}
