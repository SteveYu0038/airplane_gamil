/** 風機的轉向與轉速：陸上（energySystem.ts）與離岸（seaScenery.ts）共用 */

/** 風速（節）低於切入或高於切出時停止 */
const CUT_IN_KT = 6;
const CUT_OUT_KT = 48;
const RATED_KT = 23;

/** 依風速決定轉速比例 0～1 */
export const spinRatio = (kt: number): number => (kt < CUT_IN_KT || kt > CUT_OUT_KT ? 0 : 0.55 + 0.45 * Math.min(1, (kt - CUT_IN_KT) / (RATED_KT - CUT_IN_KT)));

/** 機艙轉向的速率（弧度／秒） */
export const YAW_RATE = 0.02;

/** 模型的轉子朝 −Z（北）；回傳繞 Y 軸的角度，使轉子朝向來風方向 fromDeg（度，0＝北、90＝東） */
export const yawFacing = (fromDeg: number): number => (-fromDeg * Math.PI) / 180;

/** 沿較近的方向由 from 轉向 to，最多轉 max 弧度 */
export function turnToward(from: number, to: number, max: number): number {
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + Math.max(-max, Math.min(max, d));
}
