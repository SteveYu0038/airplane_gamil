import { SIGNAL_CYCLE_S, YELLOW_S } from './signalPlan';

/**
 * 車輛依號誌停等與起步（純函式，可單元測試）。
 *
 * 車流位置必須只由時間決定，近處（CPU）與遠處（著色器）的車輛才會重合。所有路口的週期相同，因此同一車道的車流
 * 每個週期重複一次：先模擬一個週期內進入的 N 輛車由起點走到終點的過程，存成「時間 → 位置」的表格；
 * 第 k 個週期進入的車走同一份表格，只是時間晚 k 個週期。
 *
 * 跟車採 Newell 的簡化跟車模型（Newell, 2002, Transportation Research Part B 36, 195–205）：
 * 後車重複前車的軌跡，晚 REACT_S 秒、落後一個停車間距；另外限制加速度，並以固定減速度接近停止線與車隊尾端。
 * 參數為遊戲設定（需驗證），飽和流率約每車道每小時 1,850 輛。
 */

/** 表格的時間間隔（秒）；週期要是它的整數倍 */
export const FLOW_DT_S = 1.5;
export const FLOW_PER_CYCLE = SIGNAL_CYCLE_S / FLOW_DT_S;
/** 表格長度可用的週期數：都能整除 FLOW_WRAP，時間循環時不會跳動 */
const SPANS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 15] as const;
/** 週期計數的循環 */
export const FLOW_WRAP = 840;

const REACT_S = 1.4;
const ACCEL = 1.7;
const BRAKE = 2.2;
/** 黃燈時超過這個減速度才停得住的車會通過（m/s²） */
const HARD_BRAKE = 3.2;
/** 停車時與前車的淨距（汽車；機車兩列交錯，間距較小）、與停止線的距離（m） */
export const CAR_GAP_M = 1.9;
export const SCOOTER_GAP_M = 0.8;
const LINE_GAP_M = 0.7;
/** 相鄰兩步的位移減少這麼多時亮煞車燈（m） */
export const BRAKE_ON_M = 1.4;
const PASSES = 6;
const LOOK_M = 70;

export interface FlowStop {
  /** 停止線沿行車方向的位置（m） */
  s: number;
  greenAt: number;
  greenS: number;
}
export interface FlowCar {
  length: number;
  /** 進入路線的時間，在一個週期內遞增（秒） */
  enter: number;
}
export interface LaneFlow {
  /** 每輛車 span × FLOW_PER_CYCLE 個位置（m）；到達終點之後的值大於路線全長 */
  table: Float32Array;
  span: number;
}

/** 紅燈或黃燈 */
const closed = (g: FlowStop, t: number): boolean => ((((t - g.greenAt) % SIGNAL_CYCLE_S) + SIGNAL_CYCLE_S) % SIGNAL_CYCLE_S) >= g.greenS;

/** 估計走完全程的時間（秒）：自由車速，加上每個路口的平均停等（均勻到達時為紅燈長度平方除以兩倍週期） */
export function travelTime(stops: readonly FlowStop[], total: number, speed: number): number {
  return stops.reduce((a, g) => a + (SIGNAL_CYCLE_S - g.greenS) ** 2 / (2 * SIGNAL_CYCLE_S), total / speed);
}

/** 每個週期最多可以通過的車輛數：由最短的綠燈決定 */
export function laneCapacity(stops: readonly FlowStop[], length: number, speed: number, gapM = CAR_GAP_M): number {
  const headway = REACT_S + (length + gapM) / speed;
  return Math.max(1, Math.floor((Math.min(...stops.map((g) => g.greenS)) + YELLOW_S - 4) / headway));
}

/**
 * 模擬一條車道。cars 依進入時間排列；stops 依位置排列；speed 為自由車速（m/s）。
 * 時間原點與號誌時鐘相同（greenAt 的基準），進入之前與之後的位置分別為 0 與大於 total。
 */
export function simulateLane(cars: readonly FlowCar[], stops: readonly FlowStop[], total: number, speed: number, gapM = CAR_GAP_M): LaneFlow {
  const longest = SPANS[SPANS.length - 1] * FLOW_PER_CYCLE;
  const track: Float64Array[] = cars.map(() => new Float64Array(longest));
  /** 有效長度：之後都已離開 */
  const until = cars.map(() => 0);
  const at = (j: number, k: number): number => {
    // 前車在 k（可為小數）時的位置
    if (k <= 0) return track[j][0];
    if (k >= until[j] - 1) return Infinity;
    const i = Math.floor(k);
    return track[j][i] + (track[j][i + 1] - track[j][i]) * (k - i);
  };
  const lag = REACT_S / FLOW_DT_S;
  const dt = FLOW_DT_S;
  const n = cars.length;
  for (let pass = 0; pass < PASSES; pass++) {
    let moved = 0;
    for (let j = 0; j < n; j++) {
      const { length, enter } = cars[j];
      const x = track[j];
      // 第一輛車的前車是上一個週期的最後一輛；只有一輛車時就是上一個週期的自己
      const ahead = j > 0 ? j - 1 : n - 1;
      const shift = j > 0 ? 0 : FLOW_PER_CYCLE;
      const follow = pass > 0 || j > 0;
      const gap = (cars[ahead].length + length) / 2 + gapM;
      const old = j === n - 1 ? Float64Array.from(x.subarray(0, until[j])) : null;
      let v = speed;
      let next = 0;
      let through = -1;
      let k = 0;
      x[0] = 0;
      for (; k + 1 < longest; k++) {
        const t = (k + 1) * dt;
        if (t <= enter) {
          x[k + 1] = 0;
          continue;
        }
        // 進入的那一步只走剩下的時間
        const step = Math.min(dt, t - enter);
        while (next < stops.length && stops[next].s - length / 2 - LINE_GAP_M < x[k] - 0.05) next++;
        let limit = Infinity;
        let lead = 0;
        if (follow) {
          const a = at(ahead, k + 1 + shift - lag);
          if (a < Infinity) {
            limit = a - gap;
            lead = Math.max(0, (a - at(ahead, k + shift - lag)) / dt);
          }
        }
        for (let q = next; q < stops.length && stops[q].s - x[k] < LOOK_M; q++) {
          const line = stops[q].s - length / 2 - LINE_GAP_M;
          // 停等中的車看到綠燈後隔一步才起步
          if (q <= through || !(closed(stops[q], t) || (v < 0.5 && closed(stops[q], t - dt)))) continue;
          // 黃燈亮起時已來不及停的車通過
          if (v * v > 2 * HARD_BRAKE * Math.max(0, line - x[k]) + 0.5) {
            through = q;
            continue;
          }
          if (line < limit) {
            limit = line;
            lead = 0;
          }
          break;
        }
        let u = Math.min(speed, v + ACCEL * step);
        if (limit < Infinity) {
          const half = (BRAKE * step) / 2;
          const root = half * half + 2 * BRAKE * Math.max(0, limit - x[k]) + lead * lead - BRAKE * step * v;
          u = Math.max(0, Math.min(u, root > 0 ? Math.sqrt(root) - half : 0));
        }
        x[k + 1] = Math.max(x[k], Math.min(x[k] + ((v + u) / 2) * step, limit));
        v = Math.min(u, (x[k + 1] - x[k]) / step + ACCEL * step);
        if (x[k + 1] > total + 1) {
          k++;
          break;
        }
      }
      until[j] = k + 1;
      if (old) {
        moved = Math.abs(old.length - until[j]);
        for (let i = 0; i < Math.min(old.length, until[j]); i++) moved = Math.max(moved, Math.abs(old[i] - x[i]));
      }
    }
    if (pass > 0 && moved < 0.3) break;
  }
  const need = Math.max(...until) / FLOW_PER_CYCLE;
  const span = SPANS.find((v) => v >= need) ?? SPANS[SPANS.length - 1];
  const samples = span * FLOW_PER_CYCLE;
  const table = new Float32Array(n * samples);
  for (let j = 0; j < n; j++) {
    const m = Math.min(until[j], samples);
    for (let i = 0; i < samples; i++) table[j * samples + i] = i < m ? track[j][i] : total + 1 + (i - m + 1) * speed * dt;
  }
  return { table, span };
}

export interface FlowPoint {
  /** 沿行車方向的位置（m） */
  s: number;
  /** 煞車燈：減速或停等中 */
  brake: boolean;
}

/**
 * 表格中的位置：第 lap 個週期進入的車。cycle 為目前的週期（0～FLOW_WRAP−1）、clock 為週期內的秒數。
 * 相鄰取樣點之間以單調的三次曲線內插，停等中的車不會前後晃動。與 trafficMaterials.ts 的 tfFlow 相同。
 */
export function flowAt(table: ArrayLike<number>, from: number, span: number, lap: number, cycle: number, clock: number, out: FlowPoint): FlowPoint {
  const last = span * FLOW_PER_CYCLE - 1;
  const f = ((cycle + lap) % span) * FLOW_PER_CYCLE + clock / FLOW_DT_S;
  const i = Math.min(last, Math.floor(f));
  const read = (k: number) => table[from + Math.max(0, Math.min(last, k))];
  const [a, b, c, d] = [read(i - 1), read(i), read(i + 1), read(i + 2)];
  const [p, q, r] = [b - a, c - b, d - c];
  const m0 = p * q > 0 ? (2 * p * q) / (p + q) : 0;
  const m1 = q * r > 0 ? (2 * q * r) / (q + r) : 0;
  const g = f - i;
  const h = g * g;
  out.s = b + q * (3 - 2 * g) * h + m0 * (g - 2 * h + h * g) + m1 * (h * g - h);
  out.brake = r - p < -BRAKE_ON_M || (q < 3 && r < q + 0.6);
  return out;
}
