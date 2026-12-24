/**
 * 車輛在平交道前停等（純函式，可單元測試）。
 *
 * 路上每輛車的位置原本只由時間決定（trafficPlan.ts、signalFlow.ts）。平交道何時關閉不成週期，
 * 因此另外記錄每輛車比原本落後多少（lag）：關閉時停在停止線或前車之後，開放後以稍快的速度追回。
 * 近處（CPU）與遠處（著色器）的車輛都減去同一個 lag，兩者仍然重合。
 */

const ACCEL = 1.7;
const BRAKE = 2.4;
/** 超過此減速度才停得住的車直接通過（m/s²） */
const HARD_BRAKE = 3.4;
/** 追趕時的車速倍率 */
const CATCH_UP = 1.35;
const LINE_GAP_M = 0.7;
/** 開始考慮停止線的距離（m） */
const LOOK_M = 90;
const DT_MAX_S = 0.12;

/** 同一車道上可見的車輛；index 為車輛在路線中的編號 */
export interface HoldCar {
  index: number;
  length: number;
}
export interface HoldLane {
  /** 停止線沿行車方向的位置（m），與所屬的平交道 */
  stops: Array<{ s: number; crossing: number }>;
  cars: HoldCar[];
  gapM: number;
}

/** 車輛原本的狀態，由車流系統提供 */
export interface HoldSource {
  /** 沿行車方向的位置（m）；≤0 或 ≥全長表示不在路上 */
  at(i: number): number;
  /** 車速（m/s） */
  free(i: number): number;
  /** 當時的車流量下是否顯示 */
  shown(i: number): boolean;
  /** 到終點後接著由起點再出現（沒有號誌的車道） */
  loops(i: number): boolean;
  closed(crossing: number): boolean;
}

export class HoldFlow {
  /** 每輛車落後原本位置的距離（m） */
  readonly lag: Float32Array;
  /** 正在減速或停等 */
  readonly braking: Uint8Array;
  private readonly speed: Float32Array;
  /** 有車輛停等或追趕中 */
  active = false;

  constructor(cars: number) {
    this.lag = new Float32Array(cars);
    this.braking = new Uint8Array(cars);
    this.speed = new Float32Array(cars);
  }

  /** 一條車道前進 dt 秒；source 的位置與車速為前進之後的值 */
  step(lane: HoldLane, total: number, dt: number, source: HoldSource): void {
    const { lag, speed, braking } = this;
    const shut = lane.stops.filter((s) => source.closed(s.crossing));
    if (dt <= 0 || (!shut.length && !lane.cars.some((c) => lag[c.index] > 0))) return;
    const steps = Math.max(1, Math.ceil(Math.min(dt, 1) / DT_MAX_S));
    const h = Math.min(dt, 1) / steps;
    const here: Array<{ c: HoldCar; x: number; v0: number }> = [];
    for (const c of lane.cars) {
      const i = c.index;
      if (!source.shown(i)) {
        lag[i] = 0;
        continue;
      }
      const f = source.at(i);
      const v0 = source.free(i);
      let x = f - lag[i] - v0 * h * steps;
      if (source.loops(i)) {
        if (x < 0) x += total;
      } else if (f <= 0 || x >= total) {
        lag[i] = 0;
        continue;
      }
      here.push({ c, x, v0 });
    }
    here.sort((a, b) => b.x - a.x);
    for (let q = 0; q < steps; q++) {
      let ahead = Infinity;
      let lead = 0;
      for (const o of here) {
        const { index: i, length } = o.c;
        const { v0 } = o;
        const late = lag[i] > 0;
        const v = late ? speed[i] : v0;
        let limit = ahead - length / 2 - lane.gapM;
        let front = lead;
        for (const s of shut) {
          const line = s.s - length / 2 - LINE_GAP_M;
          const left = line - o.x;
          if (left < -0.05 || left > LOOK_M || (v * v) / 2 > HARD_BRAKE * left + 0.3) continue;
          if (line < limit) [limit, front] = [line, 0];
        }
        let u = Math.min(late ? Math.max(v0 * CATCH_UP, 3) : v0, v + ACCEL * h);
        if (limit < o.x + LOOK_M) {
          // 以固定減速度可以停在 limit（或跟上前車）的最高車速
          const half = (BRAKE * h) / 2;
          const root = half * half + 2 * BRAKE * Math.max(0, limit - o.x) + front * front;
          u = Math.max(0, Math.min(u, Math.sqrt(root) - half, (limit - o.x) / h));
        }
        const more = lag[i] + (v0 - u) * h;
        const next = more > 1e-3 ? more : 0;
        o.x += v0 * h - (next - lag[i]);
        braking[i] = next > 0 && (u < v - 0.3 * h || u < 0.6) ? 1 : 0;
        lag[i] = next;
        speed[i] = u;
        ahead = o.x - length / 2;
        lead = u;
      }
    }
    this.active = this.active || here.some((o) => lag[o.c.index] > 0);
  }
}
