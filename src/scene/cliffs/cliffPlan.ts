import { cliffFoot, marbleWeight, mountainCover, smooth, tdNoise } from '../mountainRules';
import { hash2 } from '../vegetation/vegetationRules';

/**
 * 崖面突岩、崖腳落石與岸邊巨礫的配置（純函式；第七輪第二批）。
 *
 * 只用在台灣本島。位置由座標雜湊決定，每次進入同一地點結果相同：
 * - 突岩：岩壁覆蓋高的陡坡，優先放在往外凸的岩脊上，打破平整的崖面
 * - 落石堆：岩壁下方坡度變緩的地方
 * - 巨礫：臨海崖腳的礫灘與淺水（cliffFoot）
 * 密度與大小為視覺調校值，需驗證。
 */

export const CLIFF_CELL_M = 256;

export type CliffKind = 'crag' | 'talus' | 'boulder';
/** 各款模型：glTF 節點名稱與切換距離（公尺，high 畫質；垂直視角 50°、1080p 下換級時誤差約 2 像素） */
export const CLIFF_MODELS = {
  NAT_Crag0: { kind: 'crag', sizeM: 50 },
  NAT_Crag1: { kind: 'crag', sizeM: 58 },
  NAT_Crag2: { kind: 'crag', sizeM: 40 },
  NAT_Talus: { kind: 'talus', sizeM: 16 },
  NAT_Boulder0: { kind: 'boulder', sizeM: 1 },
  NAT_Boulder1: { kind: 'boulder', sizeM: 1 },
  NAT_Boulder2: { kind: 'boulder', sizeM: 1 },
} as const satisfies Record<string, { kind: CliffKind; sizeM: number }>;
export type CliffModel = keyof typeof CLIFF_MODELS;

export interface CliffItem {
  model: CliffModel;
  /** 世界座標；y 為配置當下的地面高度，繪製時改用畫面上的地形高度 */
  x: number;
  y: number;
  z: number;
  /** 地面斜率（高差／水平距離），突岩依此貼在坡面上 */
  gx: number;
  gz: number;
  /** 繞垂直軸的旋轉（突岩只用小角度） */
  yaw: number;
  /** 橫、縱、外凸三方向的倍率 */
  sx: number;
  sy: number;
  sz: number;
  /** 最遠顯示距離（公尺，high 畫質） */
  farM: number;
}

export interface CliffWorld {
  height: (x: number, z: number) => number;
  /** 不可放置的地方：道路、河面、地標場地等；r 為物件半徑 */
  blocked: (x: number, z: number, r: number) => boolean;
}

/** 突岩的最遠顯示距離 */
export const CRAG_FAR_M = 2600;
const CRAG_STEP_M = 32;
const TALUS_STEP_M = 24;
const TALUS_FAR_M = 1300;
const BOULDER_STEP_M = 8;
const CRAGS: readonly CliffModel[] = ['NAT_Crag0', 'NAT_Crag1', 'NAT_Crag2'];
const BOULDERS: readonly CliffModel[] = ['NAT_Boulder0', 'NAT_Boulder1', 'NAT_Boulder2'];

/** 一格（256 m）的岩塊；格子內沒有陡坡也不靠近崖腳時很快結束 */
export function planCliffCell(cx: number, cz: number, world: CliffWorld): CliffItem[] {
  const { height, blocked } = world;
  const x0 = cx * CLIFF_CELL_M;
  const z0 = cz * CLIFF_CELL_M;
  const out: CliffItem[] = [];
  // 32 m 取樣格：先判斷這一格值不值得細看
  const N = 9;
  const h = new Float32Array(N * N);
  let steep = 0;
  let low = Infinity;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) low = Math.min(low, (h[j * N + i] = height(x0 + i * 32, z0 + j * 32)));
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) steep = Math.max(steep, Math.hypot(h[j * N + i + 1] - h[j * N + i], h[(j + 1) * N + i] - h[j * N + i]) / 32);

  if (steep > 1.2) {
    // 崖面突岩
    each(x0, z0, CRAG_STEP_M, 41, (x, z, gi, gj) => {
      const y = height(x, z);
      if (y < 6) return;
      const [gx, gz] = slopeAt(height, x, z, 22);
      const slope = Math.hypot(gx, gz);
      if (slope < 1.45) return;
      const { rock } = mountainCover(x, y, z, gx, gz, null);
      if (rock < 0.62) return;
      // 往外凸的岩脊：沿等高線方向兩側比中間低
      const tx = -gz / slope;
      const tz = gx / slope;
      const convex = (2 * y - height(x + tx * 45, z + tz * 45) - height(x - tx * 45, z - tz * 45)) / 90;
      if (hash2(gi, gj, 42) > 0.24 + 0.60 * smooth(-0.1, 0.6, convex)) return;
      const r = hash2(gi, gj, 43);
      const sx = 0.8 + r * r * 1.3;
      if (blocked(x, z, 26 * Math.max(1, sx))) return;
      out.push({
        model: CRAGS[Math.floor(hash2(gi, gj, 44) * 3)],
        x, y, z, gx, gz,
        yaw: (hash2(gi, gj, 45) - 0.5) * 0.3,
        sx,
        sy: 0.7 + hash2(gi, gj, 47) * 0.9,
        sz: 0.65 + hash2(gi, gj, 48) * 0.45,
        farM: CRAG_FAR_M,
      });
    });
    // 岩壁下方的落石堆
    each(x0, z0, TALUS_STEP_M, 51, (x, z, gi, gj) => {
      if (hash2(gi, gj, 52) > 0.42) return;
      const y = height(x, z);
      if (y < 2) return;
      const [gx, gz] = slopeAt(height, x, z, 10);
      const slope = Math.hypot(gx, gz);
      if (slope < 0.12 || slope > 1.25) return;
      // 往上坡 45 m 是岩壁
      const ux = x + (gx / slope) * 45;
      const uz = z + (gz / slope) * 45;
      const [ax, az] = slopeAt(height, ux, uz, 16);
      if (Math.hypot(ax, az) < 1.5 || mountainCover(ux, height(ux, uz), uz, ax, az, null).rock < 0.6) return;
      if (blocked(x, z, 13)) return;
      const s = 0.7 + hash2(gi, gj, 53) * 0.8;
      out.push({ model: 'NAT_Talus', x, y, z, gx, gz, yaw: Math.atan2(gx, gz) + (hash2(gi, gj, 54) - 0.5) * 0.8, sx: s, sy: s, sz: s, farM: TALUS_FAR_M });
    });
  }

  // 臨海崖腳：巨礫由大到小，越靠近崖壁越密，少數半沒入海中
  if (low < 30 && marbleWeight(x0 + 128, z0 + 128) > 0) {
    const foot = new Float32Array(N * N);
    let any = false;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const y = h[j * N + i];
        if (y > -4) foot[j * N + i] = cliffFoot(x0 + i * 32, z0 + j * 32, Math.max(0.5, y), height);
        if (foot[j * N + i] > 0.05) any = true;
      }
    }
    if (any) {
      each(x0, z0, BOULDER_STEP_M, 61, (x, z, gi, gj) => {
        const fi = Math.max(0, Math.min(N - 1.001, (x - x0) / 32));
        const fj = Math.max(0, Math.min(N - 1.001, (z - z0) / 32));
        const i = Math.floor(fi);
        const j = Math.floor(fj);
        const k = j * N + i;
        const f = (foot[k] * (1 - fi + i) + foot[k + 1] * (fi - i)) * (1 - fj + j) + (foot[k + N] * (1 - fi + i) + foot[k + N + 1] * (fi - i)) * (fj - j);
        // 成群分布：18 m 尺度的疏密
        const group = smooth(0.35, 0.75, tdNoise(x / 27 + 5, z / 27 + 9));
        if (hash2(gi, gj, 62) > f * (0.14 + 0.70 * group)) return;
        const y = height(x, z);
        if (y < -2.6 || y > 26) return;
        // 大小近似冪次分布：小的多、大的少
        const s = 1.4 + 9 * Math.pow(hash2(gi, gj, 63), 4) + group * hash2(gi, gj, 64) * 2;
        if (y < 0.3 && s < 2.4) return;
        if (blocked(x, z, s * 0.5 + 2)) return;
        out.push({
          model: BOULDERS[Math.floor(hash2(gi, gj, 65) * 3)],
          x, y, z, gx: 0, gz: 0,
          yaw: hash2(gi, gj, 66) * Math.PI * 2,
          sx: s * (0.9 + hash2(gi, gj, 67) * 0.3), sy: s * (0.8 + hash2(gi, gj, 68) * 0.35), sz: s,
          farM: Math.min(1500, 320 + s * 190),
        });
      });
    }
  }
  return out;
}

/** 以固定間隔、隨機偏移走訪格子內的候選點（gi、gj 為全域編號，跨格不重複） */
function each(x0: number, z0: number, step: number, salt: number, fn: (x: number, z: number, gi: number, gj: number) => void): void {
  const n = CLIFF_CELL_M / step;
  const bi = Math.round(x0 / step);
  const bj = Math.round(z0 / step);
  for (let j = 0; j < Math.ceil(n); j++) {
    for (let i = 0; i < Math.ceil(n); i++) {
      const gi = bi + i;
      const gj = bj + j;
      fn((gi + 0.1 + hash2(gi, gj, salt) * 0.8) * step, (gj + 0.1 + hash2(gi, gj, salt + 40) * 0.8) * step, gi, gj);
    }
  }
}

function slopeAt(height: (x: number, z: number) => number, x: number, z: number, e: number): [number, number] {
  return [(height(x + e, z) - height(x - e, z)) / (2 * e), (height(x, z + e) - height(x, z - e)) / (2 * e)];
}
