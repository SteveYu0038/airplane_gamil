/**
 * 平交道的警報與遮斷（純函式，可單元測試）。列車位置只由時間決定，因此何時警報也由時間推得。
 * 閃光燈在列車駛抵前至少 20 秒開始、每分鐘 40～50 次（道路交通標誌標線號誌設置規則第 233 條）；
 * 提前的秒數與遮斷桿起降時間為遊戲設定（需驗證）。
 */

/** 列車到達前多久開始警報（秒）：遮斷桿平交道、輕軌路口 */
export const WARN_S = 24;
export const WARN_LIGHT_S = 9;
/** 車尾離開後多久解除（秒） */
export const CLEAR_S = 2;
/** 警報開始後多久放下遮斷桿、放下與升起所需的時間（秒） */
const LOWER_AFTER_S = 5;
const LOWER_S = 7;
const RAISE_S = 6;
/** 兩盞紅燈輪流閃爍一次的時間（秒）：每分鐘 45 次 */
export const FLASH_S = 60 / 45;

/** 一條列車路線的通過時段：每 headway 秒重複，由 from 開始持續 hold 秒 */
export interface PassWindow {
  from: number;
  headway: number;
  hold: number;
}
export interface CrossingState {
  /** 警報中：車輛要停 */
  closed: boolean;
  /** 遮斷桿：0＝升起、1＝放下 */
  gate: number;
}

const since = (w: PassWindow, t: number): number => (((t - w.from) % w.headway) + w.headway) % w.headway;

export function crossingState(windows: readonly PassWindow[], t: number): CrossingState {
  let closed = false;
  let gate = 0;
  for (const w of windows) {
    const at = since(w, t);
    if (w.hold >= w.headway) return { closed: true, gate: 1 };
    if (at < w.hold) {
      closed = true;
      gate = Math.max(gate, Math.min(1, Math.max(0, (at - LOWER_AFTER_S) / LOWER_S)));
      continue;
    }
    // 解除前另一班車已開始警報：遮斷桿不升起
    const past = at - w.hold;
    const kept = windows.some((o) => o !== w && since(o, t) < o.hold && since(o, t) >= past);
    gate = Math.max(gate, kept ? 1 : Math.max(0, 1 - past / RAISE_S));
  }
  return { closed, gate };
}
