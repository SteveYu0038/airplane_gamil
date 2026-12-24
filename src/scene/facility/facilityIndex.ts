import type { YardItem } from '../harbor/yardData';
import type { Rect } from '../suburb/rectPlacer';

/**
 * 大型建物與廠區平台佔用的範圍（純查詢，可單元測試）：房屋、樹木與城市街廓要讓出這些地方。
 * 矩形建物直接回傳外框；多邊形以點陣拆成矩形，第一次查詢時才計算。
 */
const CELL_M = 240;
/** 多邊形拆成矩形的點陣大小（m） */
const PIXEL_M = 4;
/** 建物外側留出的走道（m） */
const MARGIN_M = 1.5;

/** 點是否在環內；x、z 相對於環的原點 */
export function insideRing(r: ArrayLike<number>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
  }
  return inside;
}

/** 多邊形的外框尺寸 */
const halfOf = (it: YardItem): [number, number] => {
  if (it.ring) return [it.w / 2, it.d / 2];
  const [c, s] = [Math.abs(Math.cos(it.angle)), Math.abs(Math.sin(it.angle))];
  return [(it.w * c + it.d * s) / 2, (it.w * s + it.d * c) / 2];
};

/** 多邊形拆成矩形：逐列取連續區段，上下相同者合併 */
export function ringRects(it: YardItem): Rect[] {
  const ring = it.ring!;
  const out: Rect[] = [];
  const [hw, hd] = halfOf(it);
  const [nx, nz] = [Math.max(1, Math.ceil((hw * 2) / PIXEL_M)), Math.max(1, Math.ceil((hd * 2) / PIXEL_M))];
  const [px, pz] = [(hw * 2) / nx, (hd * 2) / nz];
  let open = new Map<number, { i0: number; i1: number; j0: number }>();
  for (let j = 0; j <= nz; j++) {
    const next = new Map<number, { i0: number; i1: number; j0: number }>();
    for (let i = 0; j < nz && i < nx; i++) {
      const at = (k: number) => k < nx && insideRing(ring, -hw + (k + 0.5) * px, -hd + (j + 0.5) * pz);
      if (!at(i)) continue;
      const i0 = i;
      while (at(i)) i++;
      const k = i0 * 65536 + i;
      next.set(k, open.get(k) ?? { i0, i1: i, j0: j });
    }
    for (const [k, r] of open) {
      if (next.has(k)) continue;
      out.push({ x: it.x - hw + ((r.i0 + r.i1) / 2) * px, z: it.z - hd + ((r.j0 + j) / 2) * pz, ux: 1, uz: 0, hw: ((r.i1 - r.i0) * px) / 2 + MARGIN_M, hd: ((j - r.j0) * pz) / 2 + MARGIN_M });
    }
    open = next;
  }
  return out;
}

export class FacilityIndex {
  private readonly cells = new Map<number, YardItem[]>();
  private readonly shapes = new Map<YardItem, Rect[]>();

  add(items: readonly YardItem[]): void {
    for (const it of items) {
      const [hx, hz] = halfOf(it);
      each(it.x - hx - MARGIN_M, it.z - hz - MARGIN_M, it.x + hx + MARGIN_M, it.z + hz + MARGIN_M, (k) => {
        const l = this.cells.get(k);
        if (l) l.push(it);
        else this.cells.set(k, [it]);
      });
    }
  }

  private shapeOf(it: YardItem): Rect[] {
    let r = this.shapes.get(it);
    if (!r) {
      r = it.ring ? ringRects(it) : [{ x: it.x, z: it.z, ux: Math.cos(it.angle), uz: Math.sin(it.angle), hw: it.w / 2 + MARGIN_M, hd: it.d / 2 + MARGIN_M }];
      this.shapes.set(it, r);
    }
    return r;
  }

  rects(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] {
    const found = new Set<YardItem>();
    each(minX, minZ, maxX, maxZ, (k) => this.cells.get(k)?.forEach((it) => found.add(it)));
    return [...found].flatMap((it) => this.shapeOf(it)).filter((r) => {
      const m = Math.hypot(r.hw, r.hd);
      return r.x + m > minX && r.x - m < maxX && r.z + m > minZ && r.z - m < maxZ;
    });
  }

  /** 是否在建物或平台內，含外側 pad 公尺 */
  covers(x: number, z: number, pad = MARGIN_M): boolean {
    const list = this.cells.get(key(Math.floor(x / CELL_M), Math.floor(z / CELL_M)));
    if (!list) return false;
    for (const it of list) {
      const [dx, dz] = [x - it.x, z - it.z];
      if (it.ring) {
        if (Math.abs(dx) > it.w / 2 + pad || Math.abs(dz) > it.d / 2 + pad) continue;
        if (insideRing(it.ring, dx, dz) || insideRing(it.ring, dx + pad, dz) || insideRing(it.ring, dx - pad, dz) || insideRing(it.ring, dx, dz + pad) || insideRing(it.ring, dx, dz - pad)) return true;
      } else {
        const [c, s] = [Math.cos(it.angle), Math.sin(it.angle)];
        if (Math.abs(dx * c + dz * s) < it.w / 2 + pad && Math.abs(dz * c - dx * s) < it.d / 2 + pad) return true;
      }
    }
    return false;
  }
}

const key = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

function each(x0: number, z0: number, x1: number, z1: number, cb: (k: number) => void): void {
  for (let ix = Math.floor(x0 / CELL_M); ix * CELL_M <= x1; ix++) for (let iz = Math.floor(z0 / CELL_M); iz * CELL_M <= z1; iz++) cb(key(ix, iz));
}
