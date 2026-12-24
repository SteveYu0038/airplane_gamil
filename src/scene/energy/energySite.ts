import type { Rect } from '../suburb/rectPlacer';
import type { EnergySet, SolarField } from './energyData';

/**
 * 光電場與風機基座佔用的範圍（純查詢，可單元測試）：房屋、樹木要讓出這些地方。
 * 每 480 m 一格，用到時才以 10 m 的點陣算出場地內外。
 */
const CELL_M = 480;
const PIXEL_M = 10;
const N = CELL_M / PIXEL_M;
/** 風機基座與施工便道的淨空半徑（m） */
export const TURBINE_PAD_M = 9;

/** 點是否在場地內；x、z 相對場地原點 */
export function insideField(f: SolarField, x: number, z: number): boolean {
  let inside = false;
  for (const r of f.rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
    }
  }
  return inside;
}

interface Cell {
  mask: Uint8Array | null;
  rects: Rect[];
}

export class EnergySites {
  private readonly fields = new Map<number, SolarField[]>();
  private readonly pads = new Map<number, Array<{ x: number; z: number }>>();
  private readonly cells = new Map<number, Cell>();

  constructor(set: EnergySet) {
    for (const f of set.fields) {
      let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = 0; i < f.rings[0].length; i += 2) {
        x0 = Math.min(x0, f.rings[0][i]);
        x1 = Math.max(x1, f.rings[0][i]);
        z0 = Math.min(z0, f.rings[0][i + 1]);
        z1 = Math.max(z1, f.rings[0][i + 1]);
      }
      each(f.x + x0, f.z + z0, f.x + x1, f.z + z1, (k) => push(this.fields, k, f));
    }
    for (const t of set.turbines) each(t.x - TURBINE_PAD_M, t.z - TURBINE_PAD_M, t.x + TURBINE_PAD_M, t.z + TURBINE_PAD_M, (k) => push(this.pads, k, t));
  }

  private cell(ix: number, iz: number): Cell {
    const k = key(ix, iz);
    const known = this.cells.get(k);
    if (known) return known;
    const list = this.fields.get(k);
    const cell: Cell = { mask: null, rects: (this.pads.get(k) ?? []).map((t) => ({ x: t.x, z: t.z, ux: 1, uz: 0, hw: TURBINE_PAD_M, hd: TURBINE_PAD_M })) };
    if (list) {
      const mask = new Uint8Array(N * N);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const [x, z] = [ix * CELL_M + (i + 0.5) * PIXEL_M, iz * CELL_M + (j + 0.5) * PIXEL_M];
          if (list.some((f) => insideField(f, x - f.x, z - f.z))) mask[j * N + i] = 1;
        }
      }
      cell.mask = mask;
      cell.rects.push(...toRects(mask, ix * CELL_M, iz * CELL_M));
    }
    this.cells.set(k, cell);
    return cell;
  }

  rects(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] {
    const out: Rect[] = [];
    for (let ix = Math.floor(minX / CELL_M); ix * CELL_M < maxX; ix++) for (let iz = Math.floor(minZ / CELL_M); iz * CELL_M < maxZ; iz++) out.push(...this.cell(ix, iz).rects);
    return out;
  }

  /** 是否在光電場或風機基座內 */
  covers(x: number, z: number): boolean {
    const [ix, iz] = [Math.floor(x / CELL_M), Math.floor(z / CELL_M)];
    const k = key(ix, iz);
    if (this.pads.get(k)?.some((t) => Math.hypot(x - t.x, z - t.z) < TURBINE_PAD_M)) return true;
    if (!this.fields.has(k)) return false;
    const { mask } = this.cell(ix, iz);
    // 樹冠約 3 m：連同周圍的點陣一起看
    for (const [dx, dz] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) {
      const i = Math.floor((x + dx - ix * CELL_M) / PIXEL_M);
      const j = Math.floor((z + dz - iz * CELL_M) / PIXEL_M);
      if (i >= 0 && j >= 0 && i < N && j < N && mask![j * N + i]) return true;
    }
    return false;
  }
}

/** 點陣合併成矩形：先沿 x 連接，再合併上下相同的列 */
export function toRects(mask: Uint8Array, x0: number, z0: number): Rect[] {
  const out: Rect[] = [];
  const open = new Map<number, { i0: number; i1: number; j0: number }>();
  const close = (k: number, j1: number): void => {
    const r = open.get(k)!;
    open.delete(k);
    out.push({ x: x0 + ((r.i0 + r.i1) / 2) * PIXEL_M, z: z0 + ((r.j0 + j1) / 2) * PIXEL_M, ux: 1, uz: 0, hw: ((r.i1 - r.i0) / 2) * PIXEL_M, hd: ((j1 - r.j0) / 2) * PIXEL_M });
  };
  for (let j = 0; j <= N; j++) {
    const row = new Set<number>();
    for (let i = 0; j < N && i < N; i++) {
      if (!mask[j * N + i]) continue;
      const i0 = i;
      while (i < N && mask[j * N + i]) i++;
      const k = i0 * 100 + i;
      row.add(k);
      if (!open.has(k)) open.set(k, { i0, i1: i, j0: j });
    }
    for (const k of [...open.keys()]) if (!row.has(k)) close(k, j);
  }
  return out;
}

const key = (ix: number, iz: number): number => (ix + 2048) * 4096 + (iz + 2048);

function push<T>(m: Map<number, T[]>, k: number, v: T): void {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
}

function each(x0: number, z0: number, x1: number, z1: number, cb: (k: number) => void): void {
  for (let ix = Math.floor(x0 / CELL_M); ix * CELL_M <= x1; ix++) for (let iz = Math.floor(z0 / CELL_M); iz * CELL_M <= z1; iz++) cb(key(ix, iz));
}
