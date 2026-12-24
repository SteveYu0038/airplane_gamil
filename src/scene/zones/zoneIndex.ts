import { insideRing } from '../facility/facilityIndex';
import { tdHash, tdNoise } from '../mountainRules';
import type { Rect } from '../suburb/rectPlacer';
import { ZoneKind, isOpenZone, type Zone } from './zoneData';

/**
 * 用地範圍的查詢（純函式類別，可單元測試）：街屋與市郊房屋不得蓋在用地內；樹木依用地種類決定疏密。
 */
const CELL_M = 240;
/** 多邊形拆成矩形時的點陣：一般 4 m，大範圍放寬，一邊約 56 格 */
const PIXEL_M = 4;
const MAX_STEPS = 56;
/** 建物占地比例低於此值的工業區多半只有圖資範圍，房屋照常配置 */
const EMPTY_INDUSTRY = 0.02;

/** 是否排除房屋：道路旁的小片草地與幾乎沒有建物資料的工業區除外 */
export const blocksHouses = (z: Zone): boolean => z.kind !== ZoneKind.grass && !(z.kind === ZoneKind.industrial && z.param < EMPTY_INDUSTRY);

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface ZoneBox {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** 外環的外框（世界座標） */
export function zoneBox(zone: Zone): ZoneBox {
  const r = zone.rings[0];
  const b = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  for (let i = 0; i < r.length; i += 2) {
    b.x0 = Math.min(b.x0, r[i]);
    b.x1 = Math.max(b.x1, r[i]);
    b.z0 = Math.min(b.z0, r[i + 1]);
    b.z1 = Math.max(b.z1, r[i + 1]);
  }
  return { x0: b.x0 + zone.x, z0: b.z0 + zone.z, x1: b.x1 + zone.x, z1: b.z1 + zone.z };
}

export const insideZone = (zone: Zone, x: number, z: number): boolean => {
  let inside = false;
  for (const r of zone.rings) if (insideRing(r, x - zone.x, z - zone.z)) inside = !inside;
  return inside;
};

/** 把範圍拆成矩形：逐列求與各環的交點，連續列的左右界相近時合併 */
export function zoneRects(zone: Zone): Rect[] {
  const b = zoneBox(zone);
  const [w, d] = [b.x1 - b.x0, b.z1 - b.z0];
  const n = Math.max(1, Math.min(MAX_STEPS, Math.ceil(d / PIXEL_M)));
  const step = d / n;
  // 左右界相差在半格以內的列併成一個矩形，取較寬的一邊
  const slack = Math.max(PIXEL_M, w / MAX_STEPS) / 2;
  const out: Rect[] = [];
  let open: Array<{ a: number; b: number; j0: number }> = [];
  const close = (s: { a: number; b: number; j0: number }, j: number) =>
    out.push({ x: (s.a + s.b) / 2 + zone.x, z: b.z0 + ((s.j0 + j) / 2) * step, ux: 1, uz: 0, hw: (s.b - s.a) / 2, hd: ((j - s.j0) * step) / 2, lot: true });
  for (let j = 0; j <= n; j++) {
    const xs: number[] = [];
    const z = b.z0 + (j + 0.5) * step - zone.z;
    if (j < n) {
      for (const r of zone.rings) {
        for (let i = 0, k = r.length - 2; i < r.length; k = i, i += 2) {
          if (r[i + 1] > z !== r[k + 1] > z) xs.push(((r[k] - r[i]) * (z - r[i + 1])) / (r[k + 1] - r[i + 1]) + r[i]);
        }
      }
      xs.sort((p, q) => p - q);
    }
    const next: typeof open = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const at = open.findIndex((s) => Math.abs(s.a - xs[i]) <= slack && Math.abs(s.b - xs[i + 1]) <= slack);
      if (at >= 0) next.push(open.splice(at, 1)[0]);
      else next.push({ a: xs[i], b: xs[i + 1], j0: j });
    }
    for (const s of open) close(s, j);
    open = next;
  }
  return out;
}

/** 各種用地的樹木密度（0～1，與植被系統相同：1 為密林） */
const TREES: Partial<Record<number, number>> = {
  [ZoneKind.campus]: 0.3, [ZoneKind.hospital]: 0.12, [ZoneKind.industrial]: 0.05, [ZoneKind.park]: 0.34, [ZoneKind.grass]: 0.08, [ZoneKind.cemetery]: 0.035,
  [ZoneKind.golf]: 0.42, [ZoneKind.theme]: 0.3,
};

/** 沒有球道圖資的高爾夫球場：示意球洞的範圍（發球台到果嶺，不種樹），與 zonePaint.ts 相同 */
export function golfHole(zone: Zone, x: number, z: number): boolean {
  const [c, s] = [Math.cos(zone.angle), Math.sin(zone.angle)];
  const [dx, dz] = [x - zone.fx, z - zone.fz];
  const id = Math.floor(zone.seed * 256 + 0.002);
  const wx = dx * c + dz * s + (tdNoise(x / 120 + 5, z / 120 + 5) - 0.5) * 70;
  const wy = dz * c - dx * s + (tdNoise(x / 120 + 47, z / 120 + 47) - 0.5) * 70;
  const j = Math.floor(wy / 46);
  const u = wx + tdHash(j, id) * 180;
  const fu = u - (Math.floor(u / 180) + 0.5) * 180;
  return Math.abs(fu) < 88 && Math.abs(wy - (j + 0.5) * 46) < 14.5;
}

export class ZoneIndex {
  private readonly cells = new Map<number, Zone[]>();
  private readonly shapes = new Map<Zone, Rect[]>();

  add(zones: readonly Zone[]): void {
    for (const zone of zones) {
      const b = zoneBox(zone);
      each(b.x0, b.z0, b.x1, b.z1, (k) => {
        const l = this.cells.get(k);
        if (l) l.push(zone);
        else this.cells.set(k, [zone]);
      });
    }
  }

  /** 排除房屋的範圍，拆成矩形 */
  rects(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] {
    const out: Rect[] = [];
    for (const zone of this.within(minX, minZ, maxX, maxZ)) {
      if (!blocksHouses(zone)) continue;
      let list = this.shapes.get(zone);
      if (!list) this.shapes.set(zone, (list = zoneRects(zone)));
      for (const r of list) if (r.x + r.hw > minX && r.x - r.hw < maxX && r.z + r.hd > minZ && r.z - r.hd < maxZ) out.push(r);
    }
    return out;
  }

  /** 與矩形相交的分格內的用地 */
  within(minX: number, minZ: number, maxX: number, maxZ: number): Set<Zone> {
    const found = new Set<Zone>();
    each(minX, minZ, maxX, maxZ, (k) => this.cells.get(k)?.forEach((zone) => found.add(zone)));
    return found;
  }

  /** 該點最上層的用地 */
  at(x: number, z: number): Zone | null {
    const list = this.cells.get(key(Math.floor(x / CELL_M), Math.floor(z / CELL_M)));
    let best: Zone | null = null;
    if (list) for (const zone of list) if ((!best || zone.kind >= best.kind) && insideZone(zone, x, z)) best = zone;
    return best;
  }

  /** 樹木密度；null＝不在用地內，依原本的地表分類 */
  trees(x: number, z: number): number | null {
    const zone = this.at(x, z);
    if (!zone) return null;
    if (isOpenZone(zone.kind)) return 0;
    const base = TREES[zone.kind] ?? 0;
    // 公園的樹叢與地面圖樣的樹蔭同位置
    if (zone.kind === ZoneKind.park) return base * (0.35 + 1.5 * smooth(0.46, 0.64, tdNoise((x + 21) / 29, (z + 21) / 29)));
    if (zone.kind === ZoneKind.golf) return zone.param > 0.5 ? (golfHole(zone, x, z) ? 0 : base * 1.3) : base * smooth(0.35, 0.6, tdNoise(x / 38, z / 38));
    if (zone.kind === ZoneKind.campus) return base * (0.4 + 1.2 * smooth(0.35, 0.65, tdNoise(x / 34 + 5, z / 34 + 5)));
    return base;
  }
}

const key = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

function each(x0: number, z0: number, x1: number, z1: number, cb: (k: number) => void): void {
  for (let ix = Math.floor(x0 / CELL_M); ix * CELL_M <= x1; ix++) for (let iz = Math.floor(z0 / CELL_M); iz * CELL_M <= z1; iz++) cb(key(ix, iz));
}
