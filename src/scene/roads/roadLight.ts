import { LANDCOVER, sampleGroundCover, type WorldRect } from '../../sim/terrainData';
import { RoadKind } from './roadTiles';

/**
 * 道路照明的分區與規格（純函式，可單元測試）；路面著色器與路燈實體共用，兩者的位置與明暗才會一致。
 *
 * 分區依地表分類推估：市區、港區與機場周邊全線設燈；農地與海岸每四盞亮一盞；
 * 森林與高山不設燈；國道主線與產業道路在市區以外不設燈。路口與匝道匯入處各設一盞
 *（市區道路及附屬工程設計規範第 19 章把交流道區域與交叉路口列為應設照明的路段）。
 * 燈距、燈高與冷暖光比例為遊戲設定，非實測值（需驗證）。
 */

/** 明暗程度的分界：小於 LIT 為全線設燈，小於 SPARSE 為每 SPARSE_EVERY 盞亮一盞，其餘只有路口設燈 */
export const DARK_LIT = 0.25;
export const DARK_SPARSE = 0.75;
export const SPARSE_EVERY = 4;
/** 稀疏路段亮的是第幾盞（從 0 起算）；不取第一盞，短路段才不會每條都亮 */
export const SPARSE_PHASE = 2;
/** 路口燈離標線中斷處的距離（m） */
export const JUNCTION_LAMP_M = 2;

/** 沿路的燈距（m）；第 k 盞在 (k + 0.5) × 燈距 */
export const lampPeriod = (kind: number): number => (kind <= RoadKind.trunk ? 40 : 30);
/** 燈具離路面的高度（m） */
export const lampHeight = (kind: number): number => (kind <= RoadKind.trunk ? 12 : kind <= RoadKind.tertiary ? 9 : 7);
/** 有路燈的類別（國道～產業道路） */
export const hasLamps = (kind: number): boolean => kind >= RoadKind.motorway && kind <= RoadKind.minor;
/** 巷道與產業道路：燈具較小，顯示距離較短 */
export const isLaneKind = (kind: number): boolean => kind >= RoadKind.residential;

/** 地表分類 → 明暗程度；海面不列入平均 */
function coverDark(c: number): number {
  if (c === LANDCOVER.sea) return -1;
  if (c === LANDCOVER.urban || c === LANDCOVER.port || c === LANDCOVER.airport) return 0;
  return c === LANDCOVER.forest || c === LANDCOVER.alpine ? 1 : 0.5;
}

const CELL_M = 50;

/** 一個道路分塊的明暗格網（50 m 格，取周圍 3×3 格平均）；用到才取樣 */
export class DarkGrid {
  private readonly nx: number;
  private readonly nz: number;
  /** 0＝未取樣；1＝海面；其餘為明暗程度 × 100 + 2 */
  private readonly cells: Uint8Array;
  /** 0＝未計算；其餘為平均 × 100 + 1 */
  private readonly mean: Uint8Array;

  constructor(
    private readonly rect: WorldRect,
    private readonly cover: (x: number, z: number) => number = sampleGroundCover
  ) {
    this.nx = Math.ceil((rect.maxX - rect.minX) / CELL_M);
    this.nz = Math.ceil((rect.maxZ - rect.minZ) / CELL_M);
    this.cells = new Uint8Array(this.nx * this.nz);
    this.mean = new Uint8Array(this.nx * this.nz);
  }

  private cell(i: number, j: number): number {
    const n = j * this.nx + i;
    if (!this.cells[n]) {
      const d = coverDark(this.cover(this.rect.minX + (i + 0.5) * CELL_M, this.rect.minZ + (j + 0.5) * CELL_M));
      this.cells[n] = d < 0 ? 1 : Math.round(d * 100) + 2;
    }
    return this.cells[n];
  }

  /** (x, z) 附近的明暗程度 0～1；四周都是海面（跨海橋梁）視為全線設燈 */
  at(x: number, z: number): number {
    const i = Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.rect.minX) / CELL_M)));
    const j = Math.max(0, Math.min(this.nz - 1, Math.floor((z - this.rect.minZ) / CELL_M)));
    const n = j * this.nx + i;
    if (!this.mean[n]) {
      let sum = 0;
      let count = 0;
      for (let b = Math.max(0, j - 1); b <= Math.min(this.nz - 1, j + 1); b++) {
        for (let a = Math.max(0, i - 1); a <= Math.min(this.nx - 1, i + 1); a++) {
          const c = this.cell(a, b);
          if (c === 1) continue;
          sum += c - 2;
          count++;
        }
      }
      this.mean[n] = Math.round(count ? sum / count : 0) + 1;
    }
    return (this.mean[n] - 1) / 100;
  }
}

/** 一條道路在 (x, z) 的明暗程度；機場巡場道路靠近跑道，不設燈 */
export function roadDark(kind: number, airfield: boolean, grid: DarkGrid, x: number, z: number): number {
  if (airfield && kind === RoadKind.minor) return 1;
  const d = grid.at(x, z);
  return kind === RoadKind.motorway || kind === RoadKind.minor ? Math.min(1, d * 2) : d;
}

const HUE_CELL_M = 1600;
/**
 * 光色：0＝偏暖（高壓鈉燈）、1＝偏白（LED）。水銀路燈自 2017 年起不得使用，多改為 LED，因此巷道偏白的比例較高；
 * 同一帶同類道路用同一種光色（各鄉鎮分批換裝）。比例為遊戲設定（需驗證）。
 */
export function lampWhite(kind: number, x: number, z: number): 0 | 1 {
  if (kind <= RoadKind.trunk) return 1;
  const lane = isLaneKind(kind);
  const h = Math.sin(Math.floor(x / HUE_CELL_M) * 127.1 + Math.floor(z / HUE_CELL_M) * 311.7 + (lane ? 74.7 : 0)) * 43758.5453;
  return h - Math.floor(h) < (lane ? 0.6 : 0.35) ? 1 : 0;
}
