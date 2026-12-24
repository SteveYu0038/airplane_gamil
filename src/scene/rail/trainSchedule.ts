/**
 * 列車的車型規格、路線資料與時刻（純函式，可單元測試）。
 *
 * 路線資料 roads/v07/trains.json 由 tools/world/build_railway_v01.py 產生：每條實體軌道依行車方向經過的線、在哪一側與停靠站。
 * 列車位置只由時間決定：加速、巡航、減速、停站，班距相等；路線經過隧道的部分照常計時但不顯示。
 *
 * 尺寸依公開資料：700T（車長 27／25 m、寬 3.38、高 3.65、營運 300 km/h）、EMU900（21.58／20.3、2.89、3.99、130 km/h）、
 * EMU3000（21.35／20.3、2.91、3.75、130 km/h）；捷運、輕軌與柴油車為概略值（需驗證）。
 * 世界水平比例為 0.5，車廂維持實際大小，編組與車速因此約取實際的五到七成；班距為遊戲設定。
 */

export type TrainType = 'highSpeed' | 'express' | 'commuter' | 'diesel' | 'metro' | 'medium' | 'tram';

export interface TrainSpec {
  cars: number;
  /** 車廂中心的間距（m） */
  pitch: number;
  width: number;
  height: number;
  /** 前後轉向架中心的距離（m） */
  wheelbase: number;
  /** 巡航速度（m/s） */
  speed: number;
  /** 加、減速度（m/s²） */
  accel: number;
  /** 停站時間（秒） */
  dwell: number;
  /** 同一條軌道前後兩班的時間（秒） */
  headway: number;
}

export const TRAIN_SPECS: Readonly<Record<TrainType, TrainSpec>> = {
  highSpeed: { cars: 8, pitch: 25, width: 3.38, height: 3.65, wheelbase: 17.5, speed: 62, accel: 0.6, dwell: 40, headway: 170 },
  express: { cars: 8, pitch: 20.7, width: 2.91, height: 3.75, wheelbase: 13.8, speed: 27, accel: 0.55, dwell: 35, headway: 170 },
  commuter: { cars: 6, pitch: 20.4, width: 2.89, height: 3.99, wheelbase: 13.8, speed: 27, accel: 0.55, dwell: 35, headway: 170 },
  diesel: { cars: 2, pitch: 20.4, width: 2.85, height: 3.85, wheelbase: 13.8, speed: 15, accel: 0.4, dwell: 40, headway: 420 },
  metro: { cars: 4, pitch: 23.5, width: 3.2, height: 3.65, wheelbase: 15.5, speed: 18, accel: 0.7, dwell: 25, headway: 130 },
  medium: { cars: 3, pitch: 17.4, width: 2.65, height: 3.6, wheelbase: 11, speed: 16, accel: 0.7, dwell: 22, headway: 120 },
  tram: { cars: 5, pitch: 7, width: 2.65, height: 3.55, wheelbase: 2.4, speed: 11, accel: 0.6, dwell: 25, headway: 200 },
};

/** 路線代碼 → 行駛的車型；多種時依班次輪流 */
const ROUTE_TRAINS: Readonly<Record<string, readonly TrainType[]>> = {
  h: ['highSpeed'],
  s: ['commuter', 'express', 'commuter'],
  d: ['diesel'],
  m: ['metro'],
  l: ['medium'],
  t: ['tram'],
};

/** 路線經過的一條線 */
export interface TrainLeg {
  /** 道路分塊鍵值與線的編號 */
  tile: string;
  line: number;
  /** 與該線的資料方向相反 */
  back: boolean;
  /** 軌道在中心線的哪一側：1＝行進方向右側、−1＝左側、0＝單線 */
  side: -1 | 0 | 1;
  /** 路線起點到這一段的距離與長度（m） */
  from: number;
  length: number;
  /** 由線的（行車方向）起點略過的長度：軌道只經過線的一部分時大於 0 */
  skip: number;
}

export interface TrainRoute {
  trains: readonly TrainType[];
  length: number;
  legs: TrainLeg[];
  stops: number[];
}

interface RawTrains {
  version: number;
  tiles: string[];
  routes: Array<{ t: string; len: number; legs: number[]; stops: number[] }>;
}

const LEG_FIELDS = 6;

export function parseTrains(raw: RawTrains): TrainRoute[] {
  if (raw.version !== 1) throw new Error(`列車路線格式不符：${raw.version}`);
  return raw.routes.map((r) => {
    const legs: TrainLeg[] = [];
    let s = 0;
    for (let i = 0; i + LEG_FIELDS <= r.legs.length; i += LEG_FIELDS) {
      const [tile, line, flags, length, gap, skip] = r.legs.slice(i, i + LEG_FIELDS);
      s += gap / 10;
      legs.push({ tile: raw.tiles[tile], line, back: (flags & 1) === 1, side: ((flags >> 1) - 1) as -1 | 0 | 1, from: s, length: length / 10, skip: skip / 10 });
      s += length / 10;
    }
    return { trains: ROUTE_TRAINS[r.t] ?? ROUTE_TRAINS.s, length: r.len, legs, stops: r.stops };
  });
}

/** 兩站之間：起點與終點各自是否停下（路線兩端以巡航速度進出） */
interface Run {
  from: number;
  length: number;
  /** 出發時間（秒，由路線起點算起）與行駛時間 */
  at: number;
  time: number;
  stopA: boolean;
  stopB: boolean;
  /** 最高速度 */
  peak: number;
}

/** 一條路線的時刻：車頭位置對時間的函數 */
export class Timetable {
  private readonly runs: Run[] = [];
  /** 車頭由起點走到「車尾離開終點」的時間（秒） */
  readonly total: number;

  constructor(
    length: number,
    stops: readonly number[],
    private readonly spec: TrainSpec,
    trainM: number
  ) {
    const { speed, accel, dwell } = spec;
    // 停站時列車中央對準車站；離兩端太近的不停
    const at = stops.map((s) => s + trainM / 2).filter((s) => s > trainM * 1.2 && s < length - trainM * 0.4);
    const marks = [0, ...at, length + trainM];
    let t = 0;
    for (let i = 1; i < marks.length; i++) {
      const [d, stopA, stopB] = [marks[i] - marks[i - 1], i > 1, i < marks.length - 1];
      const ramps = Number(stopA) + Number(stopB);
      // 加減速各需 v²／2a；距離不夠時降低最高速度
      const peak = ramps ? Math.min(speed, Math.sqrt((2 * accel * d) / ramps)) : speed;
      const time = d / peak + (ramps * peak) / (2 * accel);
      this.runs.push({ from: marks[i - 1], length: d, at: t, time, stopA, stopB, peak });
      t += time + (stopB ? dwell : 0);
    }
    this.total = t;
  }

  /** 車頭第一次到達 s 處的時間（秒） */
  reach(s: number): number {
    const { runs } = this;
    let [a, b] = [0, runs.length - 1];
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (runs[m].from < s) a = m;
      else b = m - 1;
    }
    const r = runs[a];
    const { accel } = this.spec;
    const d = Math.max(0, Math.min(r.length, s - r.from));
    // 加速或減速所走的距離
    const ramp = r.peak ** 2 / (2 * accel);
    if (r.stopA && d < ramp) return r.at + Math.sqrt((2 * d) / accel);
    const left = r.length - d;
    if (r.stopB && left < ramp) return r.at + r.time - Math.sqrt((2 * left) / accel);
    return r.at + d / r.peak + (r.stopA ? r.peak / (2 * accel) : 0);
  }

  /** 出發後 t 秒的車頭位置（m） */
  at(t: number): number {
    const { runs } = this;
    let [a, b] = [0, runs.length - 1];
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (runs[m].at <= t) a = m;
      else b = m - 1;
    }
    const r = runs[a];
    const u = Math.max(0, Math.min(r.time, t - r.at));
    const { accel } = this.spec;
    const ramp = r.peak / accel;
    if (r.stopA && u < ramp) return r.from + 0.5 * accel * u * u;
    const left = r.time - u;
    if (r.stopB && left < ramp) return r.from + r.length - 0.5 * accel * left * left;
    return r.from + (r.stopA ? r.peak * (u - ramp / 2) : r.peak * u);
  }
}

/** 路線上的班次數與實際班距（秒）：班次數取整數，循環時不會跳動 */
export function serviceOf(table: Timetable, spec: TrainSpec): { trains: number; headway: number } {
  const trains = Math.max(1, Math.round(table.total / spec.headway));
  return { trains, headway: table.total / trains };
}
