import { KIND_STYLE, type RoadLine } from '../roads/roadTiles';

/**
 * 以有向矩形配置建築：不壓到道路、不與已放置的建築重疊（純函式類別，可單元測試）。
 * 以旋轉矩形判定，連棟長條建築可以緊貼排列而不誤判。
 */
export interface Rect {
  x: number;
  z: number;
  /** 寬度方向的單位向量 */
  ux: number;
  uz: number;
  /** 半寬、半深 */
  hw: number;
  hd: number;
  /** 校園、公園等用地：只排除房屋，不擋樹木 */
  lot?: boolean;
}

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfW: number;
}

const CELL = 32;

export class RectPlacer {
  private readonly segs = new Map<number, Seg[]>();
  private readonly rects = new Map<number, Rect[]>();

  constructor(
    lines: readonly RoadLine[],
    private readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number }
  ) {
    const pad = 40;
    for (const ln of lines) {
      const style = KIND_STYLE[ln.kind];
      if (!style) continue;
      const halfW = style.widthM / 2;
      const p = ln.pts;
      for (let i = 3; i < p.length; i += 2) {
        const s: Seg = { ax: p[i - 3], az: p[i - 2], bx: p[i - 1], bz: p[i], halfW };
        if (Math.max(s.ax, s.bx) < bounds.minX - pad || Math.min(s.ax, s.bx) > bounds.maxX + pad) continue;
        if (Math.max(s.az, s.bz) < bounds.minZ - pad || Math.min(s.az, s.bz) > bounds.maxZ + pad) continue;
        this.insert(this.segs, s, Math.min(s.ax, s.bx) - halfW, Math.min(s.az, s.bz) - halfW, Math.max(s.ax, s.bx) + halfW, Math.max(s.az, s.bz) + halfW);
      }
    }
  }

  private insert<T>(grid: Map<number, T[]>, v: T, x0: number, z0: number, x1: number, z1: number): void {
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const k = (ix + 32768) * 65536 + iz + 32768;
        const list = grid.get(k);
        if (list) list.push(v);
        else grid.set(k, [v]);
      }
    }
  }

  private some<T>(grid: Map<number, T[]>, r: Rect, margin: number, test: (v: T) => boolean): boolean {
    const ex = Math.abs(r.ux) * r.hw + Math.abs(r.uz) * r.hd + margin;
    const ez = Math.abs(r.uz) * r.hw + Math.abs(r.ux) * r.hd + margin;
    for (let ix = Math.floor((r.x - ex) / CELL); ix <= Math.floor((r.x + ex) / CELL); ix++) {
      for (let iz = Math.floor((r.z - ez) / CELL); iz <= Math.floor((r.z + ez) / CELL); iz++) {
        const list = grid.get((ix + 32768) * 65536 + iz + 32768);
        if (list) for (const v of list) if (test(v)) return true;
      }
    }
    return false;
  }

  /** 是否整個在配置範圍內（分塊之間互不知道對方的建築，因此不跨界） */
  inside(r: Rect): boolean {
    const ex = Math.abs(r.ux) * r.hw + Math.abs(r.uz) * r.hd;
    const ez = Math.abs(r.uz) * r.hw + Math.abs(r.ux) * r.hd;
    const b = this.bounds;
    return r.x - ex >= b.minX && r.x + ex <= b.maxX && r.z - ez >= b.minZ && r.z + ez <= b.maxZ;
  }

  hitsRoad(r: Rect, margin = 0.6): boolean {
    return this.some(this.segs, r, 0, (s) => segHitsRect(s, r, s.halfW + margin));
  }

  /** 點是否在建築（外擴 wall）範圍內；用地不算 */
  coversWall(x: number, z: number, wall: number): boolean {
    const p: Rect = { x, z, ux: 1, uz: 0, hw: wall, hd: wall };
    return this.some(this.rects, p, 0, (o) => !o.lot && Math.abs((x - o.x) * o.ux + (z - o.z) * o.uz) < o.hw + wall && Math.abs((z - o.z) * o.ux - (x - o.x) * o.uz) < o.hd + wall);
  }

  /** 點是否在建築（外擴 wall）或道路（外擴 road）範圍內 */
  covers(x: number, z: number, wall: number, road: number): boolean {
    if (this.coversWall(x, z, wall)) return true;
    const q: Rect = { x, z, ux: 1, uz: 0, hw: road, hd: road };
    return this.some(this.segs, q, 0, (s) => segHitsRect(s, { ...q, hw: 0, hd: 0 }, s.halfW + road));
  }

  hitsRect(r: Rect): boolean {
    return this.some(this.rects, r, 0, (o) => rectsOverlap(r, o));
  }

  add(r: Rect): void {
    const ex = Math.abs(r.ux) * r.hw + Math.abs(r.uz) * r.hd;
    const ez = Math.abs(r.uz) * r.hw + Math.abs(r.ux) * r.hd;
    this.insert(this.rects, r, r.x - ex, r.z - ez, r.x + ex, r.z + ez);
  }

  /** 可放置時登記占用並回傳 true */
  tryAdd(r: Rect): boolean {
    if (!this.inside(r) || this.hitsRect(r) || this.hitsRoad(r)) return false;
    this.add(r);
    return true;
  }
}

/** 線段與外擴 pad 的矩形是否相交（在矩形本地座標以分離區間裁切） */
export function segHitsRect(s: { ax: number; az: number; bx: number; bz: number }, r: Rect, pad: number): boolean {
  const ax = (s.ax - r.x) * r.ux + (s.az - r.z) * r.uz;
  const az = -(s.ax - r.x) * r.uz + (s.az - r.z) * r.ux;
  const dx = (s.bx - r.x) * r.ux + (s.bz - r.z) * r.uz - ax;
  const dz = -(s.bx - r.x) * r.uz + (s.bz - r.z) * r.ux - az;
  // 兩軸分別裁切（不用陣列迴圈：配置房屋時每秒呼叫數十萬次，避免產生暫存物件）
  let t0 = 0;
  let t1 = 1;
  const hw = r.hw + pad;
  if (Math.abs(dx) < 1e-9) {
    if (Math.abs(ax) >= hw) return false;
  } else {
    const u = (-hw - ax) / dx;
    const v = (hw - ax) / dx;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
    if (t0 >= t1) return false;
  }
  const hd = r.hd + pad;
  if (Math.abs(dz) < 1e-9) return Math.abs(az) < hd;
  const u = (-hd - az) / dz;
  const v = (hd - az) / dz;
  return Math.max(t0, Math.min(u, v)) < Math.min(t1, Math.max(u, v));
}

/** 兩個有向矩形是否重疊（分離軸；容許 5 cm 接觸） */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  // 外接圓先排除
  const rr = a.hw + a.hd + b.hw + b.hd;
  if (dx * dx + dz * dz > rr * rr) return false;
  const c = Math.abs(a.ux * b.ux + a.uz * b.uz);
  const s = Math.abs(a.ux * b.uz - a.uz * b.ux);
  return (
    Math.abs(dx * a.ux + dz * a.uz) <= a.hw + b.hw * c + b.hd * s - 0.05 &&
    Math.abs(-dx * a.uz + dz * a.ux) <= a.hd + b.hw * s + b.hd * c - 0.05 &&
    Math.abs(dx * b.ux + dz * b.uz) <= b.hw + a.hw * c + a.hd * s - 0.05 &&
    Math.abs(-dx * b.uz + dz * b.ux) <= b.hd + a.hw * s + a.hd * c - 0.05
  );
}
