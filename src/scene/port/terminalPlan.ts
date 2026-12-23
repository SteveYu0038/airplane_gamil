import { nearRunwayPath, terminalToWorld, type PortTerminal } from '../portLayout';
import { lcg } from './containerStacks';
import { QUAY } from './quaySurface';

/**
 * 貨櫃碼頭的設備配置（純函式，可單元測試）。座標為碼頭本地座標：x 沿岸線、z 由岸線往陸側、−z 為海。
 * 尺寸依據見 docs/port-sea-r7.md；船隻與設備數量為遊戲設定。
 */
export const SHIP = {
  length: 220.4,
  halfBeam: 16.6,
  /** 艙蓋頂離水線（公尺）；貨櫃由此往上堆 */
  hatchTop: 10.7,
  rows: 12,
  rowPitch: 2.46,
  /** 各貨櫃艙中心沿船長的位置（船艏朝 −z，船樓在第 10 與第 11 艙之間） */
  bays: [...Array.from({ length: 10 }, (_, i) => -73.5 + i * 14), 94.7],
} as const;
/** 船中心距岸線：半寬＋防舷材厚度 */
export const BERTH_OFFSET_M = SHIP.halfBeam + 1.5;
/** 起重機軌道中央距岸線 */
export const CRANE_Z = (QUAY.railSea + QUAY.railLand) / 2;
/** 起重機寬（緩衝器間）27 m，相鄰兩座至少留 3 m */
export const CRANE_MIN_PITCH_M = 30;
export const BAY_PITCH_M = 12.62;

export interface YardBlock {
  /** 本地中心與 bay 數 */
  x: number;
  z: number;
  bays: number;
  rtgBays: number[];
}
export interface TerminalPlan {
  ships: Array<{ x: number; /** 船艏朝本地 +x 或 −x */ bow: 1 | -1; load: number; paint: number }>;
  cranes: Array<{ x: number; working: boolean; phase: number }>;
  blocks: YardBlock[];
  masts: { pitch: number; firstX: number; count: number; z: [number, number] };
  tractors: Array<{ x: number; z: number; dir: 1 | -1; loaded: boolean }>;
  /** 繫船柱與防舷材沿岸線的位置 */
  bollards: number[];
  fenders: number[];
}

/** 每個停靠船席的長度：船長 220 m＋首尾纜空間（推估） */
const BERTH_M = 262;

export function planTerminal(t: PortTerminal): TerminalPlan {
  const rand = lcg(t.id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const L = t.length;
  const craneOk = (x: number) => Math.abs(x) < L / 2 - 16 && !nearRunwayPath(...terminalToWorld(t, x, CRANE_Z));

  const berths = Math.max(1, Math.floor(L / BERTH_M));
  const ships: TerminalPlan['ships'] = [];
  const cranes: TerminalPlan['cranes'] = [];
  for (let i = 0; i < berths; i++) {
    const x = -L / 2 + (L * (i + 0.5)) / berths;
    // 三席以上的碼頭留中間一席空著，看得到防舷材與空的作業區
    const empty = berths >= 3 && i === 1;
    const bow: 1 | -1 = rand() < 0.5 ? 1 : -1;
    if (!empty) ships.push({ x, bow, load: Math.floor(rand() * 4), paint: ships.length });
    for (const bay of empty ? [3, 7] : [2, 5, 8]) {
      // 船艏朝 +x 時，船的 −z 對應本地 +x
      const cx = x - bow * SHIP.bays[bay];
      if (craneOk(cx)) cranes.push({ x: cx, working: !empty, phase: rand() });
    }
  }
  cranes.sort((a, b) => a.x - b.x);

  const rowsN = Math.max(1, Math.floor((t.depth - QUAY.yardFrom - 2) / QUAY.rowPitch));
  const blockN = Math.max(1, Math.round((L - 24) / 212));
  const blockPitch = (L - 24) / blockN;
  const blocks: YardBlock[] = [];
  for (let r = 0; r < rowsN; r++) {
    for (let k = 0; k < blockN; k++) {
      const bays = Math.floor((blockPitch - 18) / BAY_PITCH_M);
      const first = Math.floor(rand() * (bays / 2 - 2));
      blocks.push({ x: -L / 2 + 12 + blockPitch * (k + 0.5), z: QUAY.rowFirst + r * QUAY.rowPitch, bays, rtgBays: rand() < 0.45 ? [first, first + Math.ceil(bays / 2)] : [first + 2] });
    }
  }

  const mastN = Math.max(2, Math.round(L / 105));
  const pitch = L / mastN;
  const tractors: TerminalPlan['tractors'] = [];
  for (const [z, dir, n] of [
    [12.5, 1, 0.012],
    [22.5, -1, 0.012],
    [47.5, 1, 0.009],
    [54.5, -1, 0.009],
  ] as const) {
    let x = -L / 2 + 30 + rand() * 60;
    while (x < L / 2 - 30) {
      tractors.push({ x, z, dir, loaded: rand() < 0.6 });
      x += (0.35 + rand() * 1.3) / n;
    }
  }
  for (const b of blocks) if (rand() < 0.6) tractors.push({ x: b.x + (rand() - 0.5) * b.bays * 10, z: b.z + QUAY.laneOffset, dir: rand() < 0.5 ? 1 : -1, loaded: rand() < 0.5 });

  const step = 14;
  const n = Math.floor((L - 10) / step);
  const along = (offset: number, count: number) => Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * step + offset);
  return { ships, cranes, blocks, masts: { pitch, firstX: -L / 2 + pitch / 2, count: mastN, z: [QUAY.mastFront, t.depth - QUAY.mastBackInset] }, tractors, bollards: along(0, n), fenders: along(step / 2, n - 1) };
}

/** 堆場某櫃位的層數：同一 bay 高度相近，偶有空位；門式機吊高 18.2 m，最多堆 5 層 */
export function yardTiers(block: YardBlock, seed: number): number[][] {
  const rand = lcg(seed);
  return Array.from({ length: block.bays }, () => {
    const base = rand() < 0.08 ? 0 : 1 + Math.floor(rand() * 4.4);
    return Array.from({ length: QUAY.slots }, () => Math.max(0, Math.min(5, base + Math.floor(rand() * 2.2) - 1)));
  });
}

/**
 * 船上各艙各列的層數。docked：作業中的船最多 4 層（吊具固定在離地 24 m 高處橫移，貨櫃堆頂要低於吊掛的貨櫃）。
 */
export function shipTiers(seed: number, docked: boolean): number[][] {
  const rand = lcg(seed);
  return SHIP.bays.map((_, bay) => {
    const max = docked ? 4 : bay < 2 ? 4 : 6;
    const base = docked ? 1 + Math.floor(rand() * 4) : max - 1 + Math.floor(rand() * 1.6);
    const emptySide = docked && rand() < 0.3 ? (rand() < 0.5 ? 0 : 1) : -1;
    return Array.from({ length: SHIP.rows }, (_, r) => {
      if (emptySide >= 0 && (r < SHIP.rows / 2 ? 0 : 1) === emptySide) return 0;
      const edge = !docked && (r === 0 || r === SHIP.rows - 1) ? 1 : 0;
      return Math.max(docked ? 0 : 2, Math.min(max, base - edge - (rand() < 0.18 ? 1 : 0)));
    });
  });
}
