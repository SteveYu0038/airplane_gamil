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
  /** three.js 繞 Y 旋轉：本地 X 軸（建築寬度 w）沿道路 */
  rot: number;
}

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfW: number;
}

const FRONTAGE_KINDS = new Set<number>([RoadKind.primary, RoadKind.secondary, RoadKind.tertiary, RoadKind.residential, RoadKind.minor]);

export class FrontagePlacer {
  private readonly segGrid = new Map<number, Seg[]>();
  private readonly occGrid = new Map<number, Array<{ x: number; z: number; r: number }>>();
  readonly anchors: FrontageAnchor[] = [];

  constructor(
    lines: readonly RoadLine[],
    private readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    center: { x: number; z: number },
    stepM = 12,
    private readonly cell = 48,
    private readonly setback = 2.5
  ) {
    const pad = 200;
    for (const ln of lines) {
      const style = KIND_STYLE[ln.kind];
      if (!style) continue;
      const halfW = style.widthM * 0.5;
      const p = ln.pts;
      const n = p.length / 2;
      for (let i = 1; i < n; i++) {
        const ax = p[i * 2 - 2];
        const az = p[i * 2 - 1];
        const bx = p[i * 2];
        const bz = p[i * 2 + 1];
        if (Math.max(ax, bx) < bounds.minX - pad || Math.min(ax, bx) > bounds.maxX + pad) continue;
        if (Math.max(az, bz) < bounds.minZ - pad || Math.min(az, bz) > bounds.maxZ + pad) continue;
        this.addSeg({ ax, az, bx, bz, halfW });
        // 臨街錨點（橋上不蓋）
        if (!FRONTAGE_KINDS.has(ln.kind) || ln.bridge) continue;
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

  private key(ix: number, iz: number): number {
    return (ix + 32768) * 65536 + (iz + 32768);
  }

  private addSeg(sg: Seg): void {
    const c = this.cell;
    const r = sg.halfW + 1;
    const ix0 = Math.floor((Math.min(sg.ax, sg.bx) - r) / c);
    const ix1 = Math.floor((Math.max(sg.ax, sg.bx) + r) / c);
    const iz0 = Math.floor((Math.min(sg.az, sg.bz) - r) / c);
    const iz1 = Math.floor((Math.max(sg.az, sg.bz) + r) / c);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = this.key(ix, iz);
        let list = this.segGrid.get(k);
        if (!list) this.segGrid.set(k, (list = []));
        list.push(sg);
      }
    }
  }

  /** (x, z) 半徑 r 內是否壓到任何道路（距離 < 道路半寬 + r） */
  hitsRoad(x: number, z: number, r: number): boolean {
    const c = this.cell;
    const ix0 = Math.floor((x - r) / c);
    const ix1 = Math.floor((x + r) / c);
    const iz0 = Math.floor((z - r) / c);
    const iz1 = Math.floor((z + r) / c);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const list = this.segGrid.get(this.key(ix, iz));
        if (!list) continue;
        for (const sg of list) {
          if (pointSegDist(x, z, sg) < sg.halfW + r) return true;
        }
      }
    }
    return false;
  }

  private hitsBuilding(x: number, z: number, r: number): boolean {
    const c = this.cell;
    // 占用圓登記在它涵蓋的每一格，查詢只需看自己涵蓋的格
    const ix0 = Math.floor((x - r) / c);
    const ix1 = Math.floor((x + r) / c);
    const iz0 = Math.floor((z - r) / c);
    const iz1 = Math.floor((z + r) / c);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const list = this.occGrid.get(this.key(ix, iz));
        if (!list) continue;
        for (const o of list) if (Math.hypot(o.x - x, o.z - z) < o.r + r) return true;
      }
    }
    return false;
  }

  /** 另外保留的空間（廟宇、校園等） */
  reserve(x: number, z: number, r: number): void {
    const c = this.cell;
    const o = { x, z, r };
    for (let ix = Math.floor((x - r) / c); ix <= Math.floor((x + r) / c); ix++) {
      for (let iz = Math.floor((z - r) / c); iz <= Math.floor((z + r) / c); iz++) {
        const k = this.key(ix, iz);
        let list = this.occGrid.get(k);
        if (!list) this.occGrid.set(k, (list = []));
        list.push(o);
      }
    }
  }

  /**
   * 在錨點放一棟寬 w（沿路）、深 d 的建築；成功時回傳中心與旋轉並登記占用。
   * 占用以兩個圓近似矩形（臨街長排時彼此可以靠近，不會因外接圓太大而留下大縫）。
   */
  tryPlace(a: FrontageAnchor, w: number, d: number): Placement | null {
    const off = this.setback + d * 0.5;
    const x = a.x + a.nx * off;
    const z = a.z + a.nz * off;
    if (x < this.bounds.minX || x > this.bounds.maxX || z < this.bounds.minZ || z > this.bounds.maxZ) return null;
    const rIn = Math.min(w, d) * 0.5;
    // 內切圓不能壓到道路；兩個子圓（沿長邊）不能與既有建築重疊
    if (this.hitsRoad(x, z, rIn * 0.95)) return null;
    const half = Math.max(w, d) * 0.5 - rIn;
    const ux = w >= d ? a.dx : a.nx;
    const uz = w >= d ? a.dz : a.nz;
    const c1x = x + ux * half;
    const c1z = z + uz * half;
    const c2x = x - ux * half;
    const c2z = z - uz * half;
    const rr = rIn * 0.92;
    if (this.hitsBuilding(c1x, c1z, rr) || this.hitsBuilding(c2x, c2z, rr)) return null;
    if (half > 0.5 && (this.hitsRoad(c1x, c1z, rr * 0.9) || this.hitsRoad(c2x, c2z, rr * 0.9))) return null;
    this.reserve(c1x, c1z, rr);
    this.reserve(c2x, c2z, rr);
    return { x, z, rot: Math.atan2(-a.dz, a.dx) };
  }
}

function pointSegDist(x: number, z: number, s: Seg): number {
  const vx = s.bx - s.ax;
  const vz = s.bz - s.az;
  const l2 = vx * vx + vz * vz;
  let t = l2 > 0 ? ((x - s.ax) * vx + (z - s.az) * vz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (s.ax + vx * t), z - (s.az + vz * t));
}
