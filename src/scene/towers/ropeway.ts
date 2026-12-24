import type { CoasterPath, Rope, RopeNode } from './towerData';
import { ROPE_GAUGE_M } from './towerData';

/**
 * 纜車鋼索與雲霄飛車軌道的幾何與運行（純函式，可單元測試）。
 * 車速與間距為遊戲設定：平面比例為實際的一半，間距不隨之縮短，車廂數約為實際的一半。
 */

/** 垂度＝跨距² ÷ 此值；與建置腳本的 SAG_K 一致 */
export const SAG_K = 7600;

/** 兩塔之間鋼索的垂度（m） */
export const sagOf = (a: RopeNode, b: RopeNode): number => (b.x - a.x) ** 2 / SAG_K + (b.z - a.z) ** 2 / SAG_K;

/** 沿路徑等時間間隔的位置：index 為時間、值為路徑長度。speed 為各位置的速度 */
export class Timetable {
  readonly duration: number;
  private readonly at: Float64Array;

  constructor(readonly length: number, speed: (s: number) => number, private readonly stepS = 0.25) {
    const at = [0];
    let s = 0;
    while (s < length && at.length < 40000) at.push((s += Math.max(0.05, speed(s)) * stepS));
    this.at = Float64Array.from(at);
    const n = at.length - 1;
    // 最後一步不足一格：依比例扣除
    const over = (at[n] - length) / (at[n] - at[n - 1] || 1);
    this.duration = (n - over) * stepS;
  }

  /** 時間 t 的位置；超過一圈時循環 */
  where(t: number): number {
    const u = (((t % this.duration) + this.duration) % this.duration) / this.stepS;
    const i = Math.min(this.at.length - 2, Math.floor(u));
    return Math.min(this.length, this.at[i] + (this.at[i + 1] - this.at[i]) * (u - i));
  }
}

const _p = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
export type PathPoint = typeof _p;

/** 纜車路線：沿中心線的距離換成去程（右側）或回程（左側）的位置 */
export class RopeLine {
  /** 各節點沿中心線的距離 */
  readonly at: number[];
  readonly length: number;
  /** 一個循環的長度：去程、回程與兩端的迴轉 */
  readonly loop: number;
  private static readonly TURN = (Math.PI * ROPE_GAUGE_M) / 2;

  constructor(readonly rope: Rope) {
    const { nodes } = rope;
    this.at = [0];
    for (let i = 1; i < nodes.length; i++) this.at.push(this.at[i - 1] + Math.hypot(nodes[i].x - nodes[i - 1].x, nodes[i].z - nodes[i - 1].z));
    this.length = this.at[nodes.length - 1];
    this.loop = (this.length + RopeLine.TURN) * 2;
  }

  /** 中心線上的位置與方向；side 為往右偏移的距離 */
  private center(s: number, side: number, out: PathPoint): void {
    const { nodes } = this.rope;
    let i = 0;
    while (i < nodes.length - 2 && this.at[i + 1] < s) i++;
    const [a, b] = [nodes[i], nodes[i + 1]];
    const L = this.at[i + 1] - this.at[i];
    const u = Math.min(1, Math.max(0, (s - this.at[i]) / L));
    const sag = sagOf(a, b);
    [out.dx, out.dz] = [(b.x - a.x) / L, (b.z - a.z) / L];
    out.dy = (b.y + b.h - a.y - a.h) / L - (4 * sag * (1 - 2 * u)) / L;
    // 塔柱處兩側的偏移方向不同：取節點的平分方向內插，鋼索才會連續
    const [na, nb] = [this.normal(i), this.normal(i + 1)];
    out.x = a.x + (b.x - a.x) * u + (na[0] + (nb[0] - na[0]) * u) * side;
    out.z = a.z + (b.z - a.z) * u + (na[1] + (nb[1] - na[1]) * u) * side;
    out.y = a.y + a.h + (b.y + b.h - a.y - a.h) * u - 4 * sag * u * (1 - u);
  }

  /** 節點往右側的方向（兩段路線的平分方向） */
  normal(i: number): readonly [number, number] {
    const { nodes } = this.rope;
    const [a, b] = [nodes[Math.max(0, i - 1)], nodes[Math.min(nodes.length - 1, i + 1)]];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [-(b.z - a.z) / l, (b.x - a.x) / l];
  }

  /** 鋼索在節點 i 的位置；side 為 ±1 */
  hang(i: number, side: number): readonly [number, number, number] {
    const p = this.rope.nodes[i];
    const [nx, nz] = this.normal(i);
    const k = (side * ROPE_GAUGE_M) / 2;
    return [p.x + nx * k, p.y + p.h, p.z + nz * k];
  }

  /** 循環上的位置（0～loop）：去程在右側，到端點繞半圈後由左側返回 */
  point(s: number, out: PathPoint): PathPoint {
    const { TURN } = RopeLine;
    const half = ROPE_GAUGE_M / 2;
    if (s < this.length) this.center(s, half, out);
    else if (s < this.length + TURN) this.turn(this.length, (s - this.length) / TURN, out);
    else if (s < this.length * 2 + TURN) {
      this.center(this.length * 2 + TURN - s, -half, out);
      [out.dx, out.dy, out.dz] = [-out.dx, -out.dy, -out.dz];
    } else this.turn(0, (s - this.length * 2 - TURN) / TURN, out);
    return out;
  }

  /** 端點的迴轉：u 由 0 到 1 繞半圈 */
  private turn(at: number, u: number, out: PathPoint): void {
    this.center(at, 0, out);
    const end = at > 0 ? 1 : -1;
    const [fx, fz] = [out.dx * end, out.dz * end];
    const [t, r] = [u * Math.PI, ROPE_GAUGE_M / 2];
    // 由前進方向的右側繞到左側
    out.x += -fz * r * Math.cos(t) + fx * r * Math.sin(t);
    out.z += fx * r * Math.cos(t) + fz * r * Math.sin(t);
    [out.dx, out.dy, out.dz] = [fz * Math.sin(t) + fx * Math.cos(t), 0, -fx * Math.sin(t) + fz * Math.cos(t)];
  }

  /** 離最近車站的距離（沿中心線） */
  toHalt(s: number): number {
    const { TURN } = RopeLine;
    const c = s < this.length ? s : s < this.length + TURN ? this.length : s < this.length * 2 + TURN ? this.length * 2 + TURN - s : 0;
    return Math.min(...this.rope.nodes.map((p, i) => (p.halt ? Math.abs(this.at[i] - c) : Infinity)));
  }
}

/** 循環式纜車的車速：站內放慢供乘客上下車（m/s） */
export const CRUISE_MPS = 5;
const CREEP_MPS = 0.7;
export const cabinSpeed = (line: RopeLine) => (s: number): number => {
  const d = line.toHalt(s);
  return CREEP_MPS + (CRUISE_MPS - CREEP_MPS) * Math.min(1, Math.max(0, (d - 8) / 22));
};

export interface TrackFrame {
  x: number;
  y: number;
  z: number;
  /** 前進方向與車體上方 */
  t: readonly [number, number, number];
  up: readonly [number, number, number];
}

const G = 9.81;
/** 月台的停留時間（s） */
const DWELL_S = 32;
const LIFT_MPS = 2.4;
/** 爬升段在一圈中的位置，與建置腳本的起伏設定一致 */
const LIFT = [0.07, 0.25] as const;

/** 雲霄飛車的封閉軌道：每點的位置、方向與彎道傾斜 */
export class CoasterLine {
  readonly frames: TrackFrame[];
  readonly at: number[] = [0];
  readonly length: number;

  constructor(readonly path: CoasterPath) {
    const n = path.length;
    const p = (i: number) => path[(i + n) % n];
    const dir = (i: number): [number, number, number] => {
      const [a, b] = [p(i - 1), p(i + 1)];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      return [d[0] / l, d[1] / l, d[2] / l];
    };
    for (let i = 0; i < n; i++) this.at.push(this.at[i] + Math.hypot(p(i + 1)[0] - p(i)[0], p(i + 1)[1] - p(i)[1], p(i + 1)[2] - p(i)[2]));
    this.length = this.at[n];
    const top = Math.max(...path.map((q) => q[1]));
    // 彎道的側向加速度決定傾斜；前後平均，傾斜才會漸變
    let bank = path.map((_, i) => {
      const [a, b, c] = [dir(i - 1), dir(i + 1), dir(i)];
      const l = Math.hypot(c[0], c[2]) || 1;
      const turn = ((b[0] - a[0]) * -c[2] + (b[2] - a[2]) * c[0]) / l / (this.at[1] * 2 || 1);
      return Math.max(-1, Math.min(1, Math.atan(((2 * G * Math.max(1, top - path[i][1]) + 9) * turn * 0.55) / G)));
    });
    for (let k = 0; k < 4; k++) bank = bank.map((v, i) => (bank[(i + n - 1) % n] + v * 2 + bank[(i + 1) % n]) / 4);
    this.frames = path.map((q, i) => {
      const t = dir(i);
      const l = Math.hypot(t[0], t[2]) || 1;
      const right = [-t[2] / l, t[0] / l];
      const [c, s] = [Math.cos(bank[i]), Math.sin(bank[i])];
      // 與軌道垂直的上方，再往彎道內側傾斜
      const n0 = [-t[0] * t[1] / l, l, -t[2] * t[1] / l];
      return { x: q[0], y: q[1], z: q[2], t, up: [n0[0] * c + right[0] * s, n0[1] * c, n0[2] * c + right[1] * s] };
    });
  }

  /** 軌道上任一點 */
  frame(s: number): TrackFrame {
    const v = ((s % this.length) + this.length) % this.length;
    let [lo, hi] = [0, this.frames.length];
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.at[m] <= v) lo = m;
      else hi = m;
    }
    const [a, b] = [this.frames[lo], this.frames[(lo + 1) % this.frames.length]];
    const u = (v - this.at[lo]) / (this.at[lo + 1] - this.at[lo] || 1);
    const mix = (p: number, q: number) => p + (q - p) * u;
    return { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), t: [mix(a.t[0], b.t[0]), mix(a.t[1], b.t[1]), mix(a.t[2], b.t[2])], up: [mix(a.up[0], b.up[0]), mix(a.up[1], b.up[1]), mix(a.up[2], b.up[2])] };
  }

  /** 列車頭的運行：月台停留、鏈條爬升，其後以位能換算速度（約一成五損耗），進站前煞車 */
  timetable(): Timetable {
    const top = Math.max(...this.path.map((q) => q[1]));
    return new Timetable(this.length, (s) => {
      const k = s / this.length;
      if (k < 0.004) return (0.004 * this.length) / DWELL_S;
      if (k < LIFT[1]) return k < LIFT[0] ? 2 + 2 * k : LIFT_MPS;
      const free = Math.sqrt(2 * G * Math.max(0.3, top - this.frame(s).y) * 0.85 + LIFT_MPS ** 2);
      return k > 0.94 ? Math.max(1.2, free * Math.max(0, (1 - k) / 0.06)) : free;
    });
  }
}
