import { RectPlacer, type Rect } from '../suburb/rectPlacer';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

/**
 * V5 城市沿街配置：沿道路兩側產生臨街的建築位置（純函式，可單元測試）。
 * - 錨點：沿縣道、鄉道、巷道與主要道路兩側每 stepM 一個，帶有道路方向、半寬與距市中心的距離。
 * - tryPlace：建築正面朝路、退縮 setback 後放置；與已放置建築重疊、或壓到任何道路（含國道、鐵路、河川）時拒絕。
 * 國道與快速道路（motorway、trunk）兩側不臨街（有隔音牆、匝道），但仍參與避讓。
 */

export interface FrontageAnchor {
  /** 道路邊緣上的點（世界座標） */
  x: number;
  z: number;
  /** 指向建築的一側的單位法線 */
  nx: number;
  nz: number;
  /** 道路方向（單位向量） */
  dx: number;
  dz: number;
  /** 道路半寬（m） */
  halfW: number;
  kind: number;
  /** 排序用：到參考中心的距離（m） */
  dist: number;
}

export interface Placement {
  x: number;
  z: number;
  /** three.js 繞 Y 旋轉：正面（套件的 +Z）朝向道路，本地 X 軸（建築寬度 w）沿道路 */
  rot: number;
  rect: Rect;
}

const FRONTAGE_KINDS = new Set<number>([RoadKind.primary, RoadKind.secondary, RoadKind.tertiary, RoadKind.residential, RoadKind.minor]);

export class FrontagePlacer {
  private readonly placer: RectPlacer;
  readonly anchors: FrontageAnchor[] = [];

  constructor(
    lines: readonly RoadLine[],
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    center: { x: number; z: number },
    stepM = 12,
    private readonly setback = 1.5
  ) {
    this.placer = new RectPlacer(lines, bounds);
    for (const ln of lines) {
      const style = KIND_STYLE[ln.kind];
      // 臨街錨點（橋上不蓋）
      if (!style || !FRONTAGE_KINDS.has(ln.kind) || ln.bridge) continue;
      const halfW = style.widthM * 0.5;
      const p = ln.pts;
      const n = p.length / 2;
      for (let i = 1; i < n; i++) {
        const ax = p[i * 2 - 2];
        const az = p[i * 2 - 1];
        const bx = p[i * 2];
        const bz = p[i * 2 + 1];
        if (Math.max(ax, bx) < bounds.minX || Math.min(ax, bx) > bounds.maxX || Math.max(az, bz) < bounds.minZ || Math.min(az, bz) > bounds.maxZ) continue;
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1) continue;
        const dx = (bx - ax) / len;
        const dz = (bz - az) / len;
        for (let s = stepM * 0.5; s < len; s += stepM) {
          const x = ax + dx * s;
          const z = az + dz * s;
          if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
          const dist = Math.hypot(x - center.x, z - center.z);
          for (const side of [1, -1]) {
            const nx = -dz * side;
            const nz = dx * side;
            this.anchors.push({ x: x + nx * halfW, z: z + nz * halfW, nx, nz, dx, dz, halfW, kind: ln.kind, dist });
          }
        }
      }
    }
    this.anchors.sort((a, b) => a.dist - b.dist);
  }

  /** 另外保留的空間（廟宇、校園等）：邊長 2r 的方形 */
  reserve(x: number, z: number, r: number): void {
    this.placer.add({ x, z, ux: 1, uz: 0, hw: r, hd: r });
  }

  /** 在錨點放一棟寬 w（沿路）、深 d 的建築；不重疊、不壓到道路時登記占用並回傳中心與旋轉 */
  tryPlace(a: FrontageAnchor, w: number, d: number): Placement | null {
    const off = this.setback + d * 0.5;
    const rect: Rect = { x: a.x + a.nx * off, z: a.z + a.nz * off, ux: -a.nz, uz: a.nx, hw: w / 2, hd: d / 2 };
    if (!this.placer.tryAdd(rect)) return null;
    return { x: rect.x, z: rect.z, rot: Math.atan2(-a.nx, -a.nz), rect };
  }
}
