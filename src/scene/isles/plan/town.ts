import type { IsleTheme, P2 } from '../../../sim/isles/sites';
import type { Species } from '../../vegetation/vegetationRules';
import { ZoneKind } from '../../zones/zoneData';
import type { IsleKit } from '../kit/common';

/**
 * 主題島聚落的配置工具（純函式，可單元測試）：街道、街屋、廣場、平台、棧橋、圍籬與樹木。
 *
 * 座標相對於島中心（x 向東、z 向南）；yaw 為繞 y 軸的旋轉（弧度），零件正面（局部 +z）朝 (sin yaw, cos yaw)。
 * 街道先於房屋：房屋、圍籬與樹木都會避開已登記的街道與建物，因此不會壓路或互相重疊。
 */
export interface PlanItem {
  part: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 塗裝色（sRGB） */
  tint?: number;
}

/** 平台與線狀物的表面，對應 works.ts 的材質 */
export type Finish = 'white' | 'rubble' | 'brick' | 'ashlar' | 'adobe' | 'timber' | 'plank' | 'cobble' | 'klinker' | 'sand' | 'laterite' | 'hedge' | 'lawn' | 'water' | 'soil';

export type Work =
  /** 沿地面的牆、樹籬或木柵；top 指定時頂面水平 */
  | { kind: 'wall' | 'hedge' | 'fence'; pts: P2[]; h: number; w: number; skin: Finish; top?: number; crenel?: boolean }
  /** 平台：頂面高度固定，側面延伸到 bottom */
  | { kind: 'slab'; pts: P2[]; top: number; bottom: number; skin: Finish; side: Finish }
  /** 貼在平台上的鋪面 */
  | { kind: 'patch'; pts: P2[]; y: number; skin: Finish }
  /** 棧橋與橋：arch 為中央拱起的高度 */
  | { kind: 'deck'; pts: P2[]; w: number; y: number; bottom: number; skin: Finish; rail: number; arch: number }
  /** 坡地上補在建物底下的基座 */
  | { kind: 'plinth'; x: number; z: number; yaw: number; w: number; d: number; top: number; bottom: number; skin: Finish };

/** 用地地面圖的一塊（zones/zoneData.ts 的 Zone，座標仍相對於島中心） */
export interface PlanZone {
  kind: number;
  param: number;
  seed: number;
  x: number;
  z: number;
  angle: number;
  w: number;
  d: number;
  ring: number[];
}

export interface PlanTree {
  x: number;
  z: number;
  /** 種在平台上時的高度；未指定＝地面 */
  y?: number;
  h: number;
  species: Species;
  tint?: number;
}

export interface TownPlan {
  theme: IsleTheme;
  items: PlanItem[];
  works: Work[];
  zones: PlanZone[];
  trees: PlanTree[];
  lanes: Lane[];
}

/** 聚落地面的用地種類 */
export const GROUND = { edge: ZoneKind.isleEdge, street: ZoneKind.isleStreet, plaza: ZoneKind.islePlaza, garden: ZoneKind.isleGarden, yard: ZoneKind.isleYard, lawn: ZoneKind.isleLawn, track: ZoneKind.isleTrack } as const;

/** 主題在 zone.param 的編號 */
export const THEME_ID: Readonly<Record<IsleTheme, number>> = { NL: 0, GR: 1, EU: 2, JP: 3, NO: 4, SP: 5, SEA: 6, ME: 7 };
/** 房屋地面層以下的牆腳深度（m）：地面落差超過時補基座 */
const FOOT_M: Readonly<Record<IsleTheme, number>> = { NL: 1.1, GR: 3.3, EU: 1.9, JP: 1.9, NO: 2.4, SP: 1.4, SEA: 1.9, ME: 2.8 };

export interface Lane {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  half: number;
  /** 街道、棧橋或保留的廣場 */
  kind: 'street' | 'deck' | 'open';
}
interface Solid {
  x: number;
  z: number;
  ux: number;
  uz: number;
  hw: number;
  hd: number;
}

export const DEG = Math.PI / 180;
export const add = (a: P2, x: number, z: number): P2 => [a[0] + x, a[1] + z];
/** 由中心、方位（度，0＝北、順時針）與距離求點 */
export const polar = (c: P2, az: number, r: number): P2 => [c[0] + Math.sin(az * DEG) * r, c[1] - Math.cos(az * DEG) * r];
/** 圓弧上的點列 */
export function arc(c: P2, r: number, az0: number, az1: number, stepM = 8): P2[] {
  const n = Math.max(2, Math.ceil((Math.abs(az1 - az0) * DEG * r) / stepM));
  return Array.from({ length: n + 1 }, (_, i) => polar(c, az0 + ((az1 - az0) * i) / n, r));
}
/** 面向 (dx, dz) 的 yaw */
export const facing = (dx: number, dz: number): number => Math.atan2(dx, dz);
/** 過控制點的平滑曲線，每 stepM 一點 */
export function smooth(pts: readonly P2[], stepM = 7): P2[] {
  if (pts.length < 3) return [...pts];
  const out: P2[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b, c, d] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
    const n = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / stepM));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const f = (p: number, q: number, r: number, s: number) => 0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t ** 3);
      out.push([f(a[0], b[0], c[0], d[0]), f(a[1], b[1], c[1], d[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** 折線：依弧長取點與方向 */
export class Line {
  readonly len: number;
  private readonly s: number[] = [0];

  constructor(readonly pts: readonly P2[]) {
    for (let i = 1; i < pts.length; i++) this.s.push(this.s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.len = this.s[this.s.length - 1];
  }

  at(s: number): { x: number; z: number; tx: number; tz: number } {
    let i = 1;
    while (i < this.s.length - 1 && this.s[i] < s) i++;
    const [a, b] = [this.pts[i - 1], this.pts[i]];
    const l = this.s[i] - this.s[i - 1] || 1;
    const t = (s - this.s[i - 1]) / l;
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx: (b[0] - a[0]) / l, tz: (b[1] - a[1]) / l };
  }

  /** 平移 d 公尺的折線（正值在行進方向右側，由上往下看） */
  offset(d: number): P2[] {
    return this.pts.map((p, i) => {
      const a = this.pts[Math.max(0, i - 1)];
      const b = this.pts[Math.min(this.pts.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [p[0] - ((b[1] - a[1]) / l) * d, p[1] + ((b[0] - a[0]) / l) * d];
    });
  }
}

export function insidePoly(pts: readonly P2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [a, b] = [pts[i], pts[j]];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function segDistance(l: Lane, x: number, z: number): number {
  const [dx, dz] = [l.bx - l.ax, l.bz - l.az];
  const t = Math.max(0, Math.min(1, ((x - l.ax) * dx + (z - l.az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - l.ax - dx * t, z - l.az - dz * t);
}

const solid = (x: number, z: number, yaw: number, w: number, d: number): Solid => ({ x, z, ux: Math.cos(yaw), uz: -Math.sin(yaw), hw: w / 2, hd: d / 2 });
/** 兩個有向矩形是否重疊（分離軸） */
export function overlaps(a: Solid, b: Solid): boolean {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const c = Math.abs(a.ux * b.ux + a.uz * b.uz);
  const s = Math.abs(a.ux * b.uz - a.uz * b.ux);
  const test = (px: number, pz: number, r: number) => Math.abs(dx * px + dz * pz) < r;
  return test(a.ux, a.uz, a.hw + b.hw * c + b.hd * s) && test(-a.uz, a.ux, a.hd + b.hw * s + b.hd * c) && test(b.ux, b.uz, b.hw + a.hw * c + a.hd * s) && test(-b.uz, b.ux, b.hd + a.hw * s + a.hd * c);
}

const CELL = 40;

export interface PutOptions {
  y?: number;
  tint?: number;
  /** 與其他物件的間距 */
  pad?: number;
  /** 不檢查街道 */
  onLane?: boolean;
  /** 地面最大落差（m） */
  step?: number;
  /** 最低地面高度（m） */
  floor?: number;
  /** 不在底下鋪院落 */
  bare?: boolean;
  /** 後側最多埋入地面的深度（m） */
  bury?: number;
}

export type Mix = Readonly<Record<string, number>>;

export interface RowOptions extends PutOptions {
  /** 房屋種類與比重 */
  mix: Mix;
  /** 1＝行進方向右側、−1＝左側、0＝兩側 */
  side?: -1 | 0 | 1;
  /** 牆面離街道邊緣 */
  setback?: number;
  /** 屋間空隙的範圍 */
  gap?: P2;
  /** 每一連棟的間數範圍；連棟之間另空 breakM */
  run?: P2;
  breakM?: number;
  /** 起訖位置（公尺，自街道兩端縮進） */
  from?: number;
  to?: number;
  tints?: readonly number[];
  /** 後院深度；0＝沒有 */
  yard?: number;
  /** 背對街道（棧橋上的水上屋、臨水倉屋） */
  back?: boolean;
  /** 後院的圍籬 */
  fence?: 'hedge' | 'fence' | 'wall';
  limit?: number;
  /** 每棟隨機偏轉的角度範圍（弧度）與前後錯落的距離：依坡就勢的聚落 */
  skew?: number;
  stagger?: number;
}

export class Town implements TownPlan {
  items: PlanItem[] = [];
  works: Work[] = [];
  readonly zones: PlanZone[] = [];
  readonly trees: PlanTree[] = [];
  readonly lanes: Lane[] = [];
  /** 後院與菜園種的樹 */
  yardTree: (() => Omit<PlanTree, 'x' | 'z'>) | null = null;
  /** 選屋型時避開對街與屋後的同型房屋（預設只避開同一排的前一棟） */
  varied = false;
  readonly wallSkin: Finish;
  private readonly solids = new Map<string, Solid[]>();
  private readonly laneCells = new Map<string, Lane[]>();
  private readonly slabs: Array<{ pts: readonly P2[]; top: number; x0: number; x1: number; z0: number; z1: number }> = [];
  private state: number;
  private last = '';

  constructor(
    readonly theme: IsleTheme,
    readonly kit: IsleKit,
    readonly ground: (x: number, z: number) => number,
    seed: number
  ) {
    this.state = seed >>> 0;
    this.wallSkin = ({ NL: 'brick', GR: 'white', EU: 'rubble', JP: 'plank', NO: 'rubble', SP: 'plank', SEA: 'plank', ME: 'adobe' } as const)[theme];
  }

  rnd(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  between(a: number, b: number): number {
    return a + (b - a) * this.rnd();
  }
  any<T>(list: readonly T[]): T {
    return list[Math.floor(this.rnd() * list.length)];
  }

  /** 平台頂面或地面的高度 */
  surface(x: number, z: number): number {
    const s = this.slabAt(x, z);
    return s ?? this.ground(x, z);
  }
  slabAt(x: number, z: number): number | null {
    for (const s of this.slabs) if (x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && insidePoly(s.pts, x, z)) return s.top;
    return null;
  }

  private cellsOf(x: number, z: number, r: number, cb: (k: string) => void): void {
    for (let i = Math.floor((x - r) / CELL); i * CELL <= x + r; i++) for (let j = Math.floor((z - r) / CELL); j * CELL <= z + r; j++) cb(`${i}_${j}`);
  }

  block(x: number, z: number, yaw: number, w: number, d: number): void {
    const s = solid(x, z, yaw, w, d);
    this.cellsOf(x, z, Math.hypot(w, d) / 2, (k) => {
      const l = this.solids.get(k);
      if (l) l.push(s);
      else this.solids.set(k, [s]);
    });
  }

  /** 矩形範圍內沒有建物（與街道） */
  free(x: number, z: number, yaw: number, w: number, d: number, onLane = false): boolean {
    const s = solid(x, z, yaw, w, d);
    const r = Math.hypot(w, d) / 2;
    let ok = true;
    this.cellsOf(x, z, r, (k) => {
      if (!ok) return;
      if (this.solids.get(k)?.some((o) => overlaps(s, o))) ok = false;
      else if (!onLane && this.laneCells.get(k)?.some((l) => this.laneHits(l, s))) ok = false;
    });
    return ok;
  }

  private laneHits(l: Lane, s: Solid): boolean {
    const len = Math.hypot(l.bx - l.ax, l.bz - l.az);
    const box: Solid = { x: (l.ax + l.bx) / 2, z: (l.az + l.bz) / 2, ux: (l.bx - l.ax) / (len || 1), uz: (l.bz - l.az) / (len || 1), hw: len / 2, hd: l.half };
    return overlaps(box, s);
  }

  /** 是否在街道上 */
  onLane(x: number, z: number, margin = 0): boolean {
    let hit = false;
    this.cellsOf(x, z, 1 + margin, (k) => {
      if (!hit && this.laneCells.get(k)?.some((l) => segDistance(l, x, z) < l.half + margin)) hit = true;
    });
    return hit;
  }

  /** 放置零件，不檢查；y 未指定時依正面的地面 */
  put(part: string, x: number, z: number, yaw: number, o: PutOptions = {}): PlanItem {
    const p = this.kit[part];
    if (!p) throw new Error(`${this.theme} 沒有零件 ${part}`);
    const site = o.y === undefined ? this.level(x, z, yaw, p.w, p.d, o.bury) : { y: o.y, lo: o.y };
    const item: PlanItem = { part, x, y: site.y, z, yaw };
    if (o.tint !== undefined) item.tint = o.tint;
    this.items.push(item);
    this.block(x, z, yaw, p.w, p.d);
    if (site.y - site.lo > FOOT_M[this.theme] && p.w > 4) this.works.push({ kind: 'plinth', x, z, yaw, w: p.w - 0.5, d: p.d - 0.5, top: site.y - 0.02, bottom: site.lo - 1, skin: this.wallSkin === 'plank' || this.wallSkin === 'brick' ? 'rubble' : this.wallSkin });
    if (!o.bare && p.house && o.y === undefined && this.slabAt(x, z) === null) this.rect(GROUND.yard, x, z, yaw, p.w + 2.4, p.d + 2.4);
    return item;
  }

  /** 底面高度：正面貼地，後方最多埋入 bury 公尺 */
  level(x: number, z: number, yaw: number, w: number, d: number, bury = 1.4): { y: number; lo: number; hi: number } {
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const at = (u: number, v: number) => this.surface(x + u * c + v * s, z - u * s + v * c);
    let [lo, hi] = [Infinity, -Infinity];
    for (const u of [-0.5, 0, 0.5]) for (const v of [-0.5, 0, 0.5]) {
      const h = at(u * w, v * d);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    const front = at(0, d / 2 + 0.3);
    return { y: Math.max(front + 0.04, hi - bury), lo, hi };
  }

  /** 檢查空間與坡度後才放置 */
  tryPut(part: string, x: number, z: number, yaw: number, o: PutOptions = {}): PlanItem | null {
    const p = this.kit[part];
    if (!p) throw new Error(`${this.theme} 沒有零件 ${part}`);
    const pad = o.pad ?? 0.3;
    if (!this.free(x, z, yaw, p.w + pad * 2, p.d + pad * 2, o.onLane)) return null;
    if (o.y === undefined) {
      const s = this.level(x, z, yaw, p.w, p.d);
      if (s.lo < (o.floor ?? 1.1) || s.hi - s.lo > (o.step ?? 2.6)) return null;
    }
    return this.put(part, x, z, yaw, o);
  }

  /** 由目標點向外找可用的位置 */
  near(part: string, x: number, z: number, yaw: number, reach: number, o: PutOptions = {}): PlanItem | null {
    for (let r = 0; r <= reach; r += 3) {
      const n = r ? Math.ceil((r * 6.3) / 6) : 1;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r;
        const it = this.tryPut(part, x + Math.cos(a) * r, z + Math.sin(a) * r, yaw, o);
        if (it) return it;
      }
    }
    return null;
  }

  /** 在 at 給的隨機位置補小屋，填滿房屋之間的空隙；tries 為嘗試次數 */
  infill(mix: Mix, tries: number, at: () => { x: number; z: number; yaw: number }, o: Omit<RowOptions, 'mix'> = {}): void {
    const used = new Map<string, number>();
    for (let i = 0; i < tries; i++) {
      const part = this.pick(mix, used);
      const { x, z, yaw } = at();
      if (this.varied && this.sameNear(part, x, z)) {
        used.set(part, used.get(part)! - 1);
        continue;
      }
      if (!this.tryPut(part, x, z, yaw, { ...o, tint: o.tints ? this.any(o.tints) : undefined, pad: o.pad ?? 0.1 })) used.set(part, used.get(part)! - 1);
    }
  }

  /** 依比重輪流選屋型；counts 為這一排已用的數量，避免同型相鄰 */
  pick(mix: Mix, counts: Map<string, number>): string {
    let best = '';
    let score = Infinity;
    for (const [k, w] of Object.entries(mix)) {
      const s = ((counts.get(k) ?? 0) + this.rnd() * 2.2) / w + (k === this.last ? 0.6 / w : 0);
      if (s < score) [best, score] = [k, s];
    }
    this.last = best;
    counts.set(best, (counts.get(best) ?? 0) + 1);
    return best;
  }

  /** 20 m 內已有同型房屋 */
  private sameNear(part: string, x: number, z: number): boolean {
    return this.items.some((i) => i.part === part && (i.x - x) ** 2 + (i.z - z) ** 2 < 400);
  }

  /** 沿街道排列房屋，正面朝街 */
  row(street: Line, width: number, o: RowOptions): PlanItem[] {
    const out: PlanItem[] = [];
    const used = new Map<string, number>();
    for (const side of o.side ? [o.side] : [1, -1]) {
      let s = o.from ?? 0;
      const end = street.len - (o.to ?? 0);
      let left = o.run ? Math.round(this.between(...o.run)) : Infinity;
      while (s < end) {
        if (o.limit !== undefined && out.length >= o.limit) break;
        let part = this.pick(o.mix, used);
        for (let k = 0; this.varied && k < 3; k++) {
          const e = street.at(s + this.kit[part].w / 2);
          const reach = width / 2 + 5;
          if (!this.sameNear(part, e.x - e.tz * side * reach, e.z + e.tx * side * reach)) break;
          used.set(part, used.get(part)! - 1);
          part = this.pick(o.mix, used);
        }
        const p = this.kit[part];
        const w = p.w;
        if (s + w > end + 2) break;
        const q = street.at(s + w / 2);
        const [nx, nz] = [-q.tz * side, q.tx * side];
        const off = width / 2 + (o.setback ?? 0.8) + p.d / 2 + (o.stagger ? this.between(0, o.stagger) : 0);
        const [x, z] = [q.x + nx * off, q.z + nz * off];
        const turn = o.skew ? this.between(-o.skew, o.skew) : 0;
        const it = this.tryPut(part, x, z, facing(-nx, -nz) + (o.back ? Math.PI : 0) + turn, { ...o, tint: o.tints ? this.any(o.tints) : undefined, pad: o.pad ?? 0 });
        if (!it) {
          used.set(part, used.get(part)! - 1);
          s += 2.5;
          continue;
        }
        out.push(it);
        if (o.yard) this.yard(it, o.yard, o.fence);
        s += w + this.between(...(o.gap ?? [0.1, 0.1]));
        if (--left <= 0) {
          left = Math.round(this.between(...o.run!));
          s += o.breakM ?? 6;
        }
      }
    }
    return out;
  }

  /**
   * 沿水道或岸線的房屋：由中線向 side 側外推找到岸邊，正面朝水；over＝伸出水面的長度。
   * 每棟各自找岸，岸線彎曲時房屋跟著前後錯落。
   */
  waterfront(line: Line, side: 1 | -1, reach: number, y: number, over: number, o: RowOptions): PlanItem[] {
    const out: PlanItem[] = [];
    const used = new Map<string, number>();
    let s = o.from ?? 0;
    const end = line.len - (o.to ?? 0);
    while (s < end && out.length < (o.limit ?? Infinity)) {
      const at = (name: string) => {
        const { w, d: deep } = this.kit[name];
        const q = line.at(s + w / 2);
        const [nx, nz] = [-q.tz * side, q.tx * side];
        let d = 0;
        while (d < reach && this.surface(q.x + nx * d, q.z + nz * d) < 0.5) d += 1.5;
        const off = d - over + deep / 2;
        return { nx, nz, d, x: q.x + nx * off, z: q.z + nz * off };
      };
      let part = this.pick(o.mix, used);
      let spot = at(part);
      for (let k = 0; this.varied && k < 3 && this.sameNear(part, spot.x, spot.z); k++) {
        used.set(part, used.get(part)! - 1);
        part = this.pick(o.mix, used);
        spot = at(part);
      }
      const p = this.kit[part];
      const { nx, nz, d, x, z } = spot;
      const it = d < reach && d > 3 ? this.tryPut(part, x, z, facing(-nx, -nz) + (o.back ? Math.PI : 0), { pad: 0, ...o, y, tint: o.tints ? this.any(o.tints) : undefined }) : null;
      if (it) out.push(it);
      s += it ? p.w + this.between(...(o.gap ?? [0.3, 0.3])) : 3;
    }
    return out;
  }

  /** 街道跨越水面的路段自動架橋 */
  cross(line: Line, w: number, o: { skin?: Finish; rail?: number; arch?: number; bottom?: number } = {}): void {
    const wet = (s: number) => {
      const q = line.at(s);
      return this.surface(q.x, q.z) < 0.9;
    };
    let a = -1;
    for (let s = 0; s <= line.len; s += 1) {
      if (wet(s)) {
        if (a < 0) a = s;
        if (s + 1 <= line.len) continue;
      }
      if (a < 0) continue;
      const [s0, s1] = [Math.max(0, a - 1.6), Math.min(line.len, s + 0.6)];
      a = -1;
      if (s1 - s0 < 3) continue;
      const n = Math.max(1, Math.round((s1 - s0) / 8));
      const pts = Array.from({ length: n + 1 }, (_, i): P2 => {
        const q = line.at(s0 + ((s1 - s0) * i) / n);
        return [q.x, q.z];
      });
      const [p, q] = [pts[0], pts[n]];
      const y = Math.max(this.surface(...p), this.surface(...q), 1.4) + 0.08;
      this.works.push({ kind: 'deck', pts, w: w + 0.6, y, bottom: o.bottom ?? -5, skin: o.skin ?? 'ashlar', rail: o.rail ?? 1, arch: (o.arch ?? 0.035) * (s1 - s0) });
    }
  }

  /**
   * 街廓內部的園地：在 ring 範圍內找空地，順著最近的街道排成菜圃、果園與牧草地，四周圍籬、留一處出入口。
   * sizes 由大到小嘗試，先放得下的先用；shed 為園地裡的小屋零件。
   */
  plots(ring: readonly P2[], tries: number, o: { sizes: readonly P2[]; tree: () => Omit<PlanTree, 'x' | 'z'>; fences: readonly ('hedge' | 'fence' | 'wall')[]; shed?: string }): void {
    const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    for (const [w, d] of o.sizes) for (let i = 0; i < tries; i++) {
      const [x, z] = [this.between(x0, x1), this.between(z0, z1)];
      if (!insidePoly(ring, x, z) || this.onLane(x, z, 3)) continue;
      let [lane, near] = [this.lanes[0], Infinity];
      for (const l of this.lanes) {
        const r = segDistance(l, x, z);
        if (r < near) [lane, near] = [l, r];
      }
      const yaw = Math.atan2(-(lane.bz - lane.az), lane.bx - lane.ax);
      if (!this.free(x, z, yaw, w + 1.6, d + 1.6)) continue;
      const g = this.level(x, z, yaw, w, d);
      if (g.lo < 1.6 || g.hi - g.lo > d * 0.3) continue;
      const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
      const at = (u: number, v: number): P2 => [x + u * c + v * s, z - u * s + v * c];
      const kind = this.rnd();
      if (kind < 0.5) {
        // 菜圃：中間留走道，分成兩到四塊
        const n = w > 16 ? 2 : 1;
        for (let a = 0; a < n; a++) for (const b of [-1, 1]) {
          const [bw, bd] = [w / n - 1.4, d / 2 - 1.3];
          const [bx, bz] = at((a + 0.5) * (w / n) - w / 2, b * (bd / 2 + 0.6));
          this.rect(GROUND.garden, bx, bz, yaw, bw, bd);
        }
        if (o.shed && this.rnd() < 0.6) {
          const [hx, hz] = at(w / 2 - 2.2, -d / 2 + 1.9);
          this.put(o.shed, hx, hz, yaw, { bare: true });
        }
      } else {
        this.rect(GROUND.lawn, x, z, yaw, w, d);
        // 果園：約 5.5 m 一株；牧草地只在角落留一兩株
        const orchard = kind < 0.85;
        for (let u = -w / 2 + 2.8; u < w / 2 - 1.6; u += 5.4) for (let v = -d / 2 + 2.8; v < d / 2 - 1.6; v += 5.4) {
          if (orchard ? this.rnd() > 0.9 : this.rnd() > 0.12) continue;
          this.plant(...at(u + this.between(-0.4, 0.4), v + this.between(-0.4, 0.4)), o.tree(), true);
        }
      }
      this.block(x, z, yaw, w, d);
      const f = this.any(o.fences);
      const gate = this.between(-0.25, 0.25) * w;
      const pts = [at(gate - 1.3, d / 2), at(-w / 2, d / 2), at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(gate + 1.3, d / 2)];
      this.fence(pts, f, f === 'hedge' ? 1.3 : 1.05, f === 'hedge' ? 0.7 : f === 'wall' ? 0.4 : 0.1, f === 'hedge' ? 'hedge' : f === 'fence' ? 'plank' : this.wallSkin);
    }
  }

  /** 沿街道外側的圍籬：遇到其他街道或建物就中斷 */
  fenceAlong(line: Line, offset: number, kind: 'hedge' | 'fence' | 'wall', h: number, w: number, skin: Finish, o: { from?: number; to?: number; min?: number } = {}): void {
    let run: P2[] = [];
    const flush = () => {
      if (run.length > 1 && (run.length - 1) * 2 >= (o.min ?? 4)) this.fence(run.filter((_, i) => i % 3 === 0 || i === run.length - 1), kind, h, w, skin);
      run = [];
    };
    for (let s = o.from ?? 0; s <= line.len - (o.to ?? 0); s += 2) {
      const q = line.at(s);
      const [x, z] = [q.x - q.tz * offset, q.z + q.tx * offset];
      if (this.onLane(x, z, 0.1) || !this.free(x, z, 0, w + 0.4, w + 0.4, true) || this.surface(x, z) < 0.8) flush();
      else run.push([x, z]);
    }
    flush();
  }

  /** 屋後的庭院或菜園 */
  yard(it: PlanItem, depth: number, fence?: 'hedge' | 'fence' | 'wall'): void {
    const p = this.kit[it.part];
    const [s, c] = [Math.sin(it.yaw), Math.cos(it.yaw)];
    for (const d of [depth, depth * 0.6]) {
      const back = p.d / 2 + 1.3 + d / 2;
      const [x, z] = [it.x - s * back, it.z - c * back];
      const w = p.w - 0.6;
      if (!this.free(x, z, it.yaw, w, d)) continue;
      const g = this.level(x, z, it.yaw, w, d);
      if (g.lo < 1.2 || g.hi - g.lo > d * 0.35) continue;
      this.block(x, z, it.yaw, w, d);
      this.rect(this.rnd() < 0.55 ? GROUND.garden : GROUND.lawn, x, z, it.yaw, w, d);
      const at = (u: number, v: number): P2 => [x + u * c + v * s, z - u * s + v * c];
      if (fence) {
        const pts = [at(-w / 2, d / 2), at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2)];
        this.works.push(fence === 'hedge' ? { kind: 'hedge', pts, h: 1.5, w: 0.7, skin: 'hedge' } : fence === 'fence' ? { kind: 'fence', pts, h: 1.1, w: 0.1, skin: 'plank' } : { kind: 'wall', pts, h: 1.5, w: 0.35, skin: this.wallSkin });
      }
      if (this.yardTree && this.rnd() < 0.7) {
        const [tx, tz] = at(this.between(-0.25, 0.25) * w, this.between(-0.3, 0.1) * d);
        this.plant(tx, tz, this.yardTree(), true);
      }
      return;
    }
  }

  /** 街道：兩側路燈交錯 */
  lamps(line: Line, width: number, every: number, part = 'lamp'): number {
    return this.along(line, part, every, width / 2 + 0.45, { alternate: true, floor: 0.6 });
  }

  /** 平台：頂面可以放建物 */
  slab(pts: readonly P2[], top: number, bottom: number, skin: Finish, side: Finish): void {
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    this.slabs.push({ pts, top, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
    this.works.push({ kind: 'slab', pts: [...pts], top, bottom, skin, side });
  }

  /** 棧橋或橋；登記為街道，房屋不會蓋在上面 */
  deck(pts: readonly P2[], w: number, y: number, o: { skin?: Finish; rail?: number; bottom?: number; arch?: number } = {}): Line {
    this.works.push({ kind: 'deck', pts: [...pts], w, y, bottom: o.bottom ?? -5, skin: o.skin ?? 'plank', rail: o.rail ?? 0, arch: o.arch ?? 0 });
    this.lane(pts, w / 2 + 0.2, 'deck');
    return new Line(pts);
  }

  lane(pts: readonly P2[], half: number, kind: Lane['kind'] = 'open'): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      const l: Lane = { ax: pts[i][0], az: pts[i][1], bx: pts[i + 1][0], bz: pts[i + 1][1], half, kind };
      this.lanes.push(l);
      this.cellsOf((l.ax + l.bx) / 2, (l.az + l.bz) / 2, Math.hypot(l.bx - l.ax, l.bz - l.az) / 2 + half, (k) => {
        const c = this.laneCells.get(k);
        if (c) c.push(l);
        else this.laneCells.set(k, [l]);
      });
    }
  }

  /** 街道：登記通道並畫出鋪面；在平台上的路段改為貼片 */
  /** 後來才開的路：移除壓在路上的房屋與院落圍籬 */
  private clear(lanes: readonly Lane[]): void {
    const near = (x: number, z: number, r: number) => lanes.filter((l) => segDistance(l, x, z) < r + l.half);
    this.items = this.items.filter((i) => {
      const p = this.kit[i.part];
      if (!near(i.x, i.z, Math.hypot(p.w, p.d) / 2).some((l) => this.laneHits(l, solid(i.x, i.z, i.yaw, p.w, p.d)))) return true;
      this.works = this.works.filter((w) => w.kind !== 'plinth' || w.x !== i.x || w.z !== i.z);
      return false;
    });
    this.works = this.works.filter((w) => !(w.kind === 'hedge' || w.kind === 'fence' || w.kind === 'wall') || w.pts.length > 4 || !w.pts.some((q, i) => {
      const e = w.pts[Math.min(i + 1, w.pts.length - 1)];
      return near(q[0], q[1], 0.3).length > 0 || near((q[0] + e[0]) / 2, (q[1] + e[1]) / 2, 0.3).length > 0;
    }));
  }

  street(raw: readonly P2[], w: number, o: { kind?: 'street' | 'track'; curve?: boolean; skin?: Finish } = {}): Line {
    const line = new Line(o.curve === false ? raw : smooth(raw));
    const first = this.lanes.length;
    this.lane(line.pts, w / 2 + 0.15, 'street');
    this.clear(this.lanes.slice(first));
    const edge = [line.offset(w / 2 + 0.6), line.offset(-w / 2 - 0.6)];
    const face = [line.offset(w / 2), line.offset(-w / 2)];
    const track = o.kind === 'track';
    for (let i = 0; i + 1 < line.pts.length; i++) {
      const [a, b] = [line.pts[i], line.pts[i + 1]];
      const [mx, mz] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const quad = (e: P2[][]): P2[] => [e[0][i], e[0][i + 1], e[1][i + 1], e[1][i]];
      const top = this.slabAt(mx, mz);
      if (top !== null) {
        this.works.push({ kind: 'patch', pts: quad(face), y: top + 0.05, skin: o.skin ?? 'klinker' });
        continue;
      }
      if (this.ground(mx, mz) < 0.5) continue;
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (!track) this.zone(GROUND.edge, quad(edge), angle, w + 1.2);
      this.zone(track ? GROUND.track : GROUND.street, quad(face), angle, w);
    }
    return line;
  }

  /** 用地地面圖的多邊形；局部座標以多邊形中心為原點 */
  zone(kind: number, pts: readonly P2[], angle: number, d?: number, variant = 0): void {
    const n = pts.length;
    const x = pts.reduce((s, p) => s + p[0], 0) / n;
    const z = pts.reduce((s, p) => s + p[1], 0) / n;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const ext = (ux: number, uz: number) => {
      const v = pts.map((p) => (p[0] - x) * ux + (p[1] - z) * uz);
      return Math.max(...v) - Math.min(...v);
    };
    this.zones.push({ kind, param: THEME_ID[this.theme] + variant * 0.1, seed: this.rnd(), x, z, angle, w: ext(c, s), d: d ?? ext(-s, c), ring: pts.flatMap((p) => [p[0] - x, p[1] - z]) });
  }

  rect(kind: number, x: number, z: number, yaw: number, w: number, d: number, variant = 0): void {
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const at = (u: number, v: number): P2 => [x + u * c + v * s, z - u * s + v * c];
    this.zone(kind, [at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)], -yaw, undefined, variant);
  }

  /** 廣場：房屋不會蓋在上面；放得下攤位與小件 */
  plaza(pts: readonly P2[], angle = 0, variant = 0): void {
    this.zone(GROUND.plaza, pts, angle, undefined, variant);
    this.reserve(pts);
  }

  /** 保留空地：以橫向長條登記為通道 */
  reserve(pts: readonly P2[]): void {
    const zs = pts.map((p) => p[1]);
    const [z0, z1] = [Math.min(...zs), Math.max(...zs)];
    const n = Math.max(1, Math.round((z1 - z0) / 5));
    const h = (z1 - z0) / n;
    for (let j = 0; j < n; j++) {
      const z = z0 + (j + 0.5) * h;
      const xs: number[] = [];
      for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
        const [a, b] = [pts[i], pts[k]];
        if (a[1] > z !== b[1] > z) xs.push(((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]);
      }
      if (xs.length < 2) continue;
      this.lane([[Math.min(...xs) + h / 2, z], [Math.max(...xs) - h / 2, z]], h / 2);
    }
  }

  /** 沿線等距放置小件；between 為離中心線的距離 */
  along(line: Line, part: string, every: number, offset: number, o: PutOptions & { alternate?: boolean; from?: number; turn?: number } = {}): number {
    let n = 0;
    let side = 1;
    for (let s = o.from ?? every / 2; s < line.len; s += every) {
      const q = line.at(s);
      if (o.alternate) side = -side;
      const [nx, nz] = [-q.tz * side, q.tx * side];
      const [x, z] = [q.x + nx * offset, q.z + nz * offset];
      if (!o.onLane && this.onLane(x, z, 0.1)) continue;
      if (this.tryPut(part, x, z, facing(-nx, -nz) + (o.turn ?? 0), { pad: 0.05, floor: 0.6, ...o, onLane: true })) n++;
    }
    return n;
  }

  plant(x: number, z: number, t: Omit<PlanTree, 'x' | 'z'>, inYard = false): boolean {
    if (this.onLane(x, z, 0.3) || (!inYard && !this.free(x, z, 0, 1.6, 1.6, true))) return false;
    const top = this.slabAt(x, z);
    if (top === null && this.ground(x, z) < 0.9) return false;
    this.trees.push({ ...t, x, z, ...(top !== null ? { y: top } : {}) });
    return true;
  }

  /** 沿線種樹 */
  avenue(line: Line, every: number, offset: number, tree: () => Omit<PlanTree, 'x' | 'z'>, o: { from?: number; to?: number; side?: 0 | 1 | -1 } = {}): void {
    for (let s = o.from ?? every / 2; s < line.len - (o.to ?? 0); s += every) {
      const q = line.at(s);
      for (const side of o.side ? [o.side] : [1, -1]) this.plant(q.x - q.tz * side * offset, q.z + q.tx * side * offset, tree());
    }
  }

  /** 街區內的空地：成叢的樹 */
  grove(c: P2, half: P2, n: number, tree: () => Omit<PlanTree, 'x' | 'z'>, floor = 1.2): void {
    for (let i = 0; i < n; i++) {
      const [a, r] = [this.rnd() * Math.PI * 2, Math.sqrt(this.rnd())];
      const [x, z] = [c[0] + Math.cos(a) * r * half[0], c[1] + Math.sin(a) * r * half[1]];
      if (this.surface(x, z) > floor && this.free(x, z, 0, 5, 5)) this.plant(x, z, tree());
    }
  }

  fence(pts: readonly P2[], kind: 'hedge' | 'fence' | 'wall', h: number, w: number, skin: Finish, o: { top?: number; crenel?: boolean } = {}): void {
    this.works.push({ kind, pts: [...pts], h, w, skin, ...o });
  }

  /** 水上的船：船身範圍都要在水裡，且不碰到平台與棧橋 */
  boat(part: string, x: number, z: number, yaw: number, tint?: number, depth = 0.9): PlanItem | null {
    const p = this.kit[part];
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    for (const u of [-0.6, 0, 0.6]) for (const v of [-0.55, 0, 0.55]) {
      const [px, pz] = [x + u * p.w * c + v * p.d * s, z - u * p.w * s + v * p.d * c];
      if (this.slabAt(px, pz) !== null || this.ground(px, pz) > -depth) return null;
    }
    return this.tryPut(part, x, z, yaw, { y: 0, tint, pad: 0.4 });
  }

  /** 在矩形水域內散布船隻 */
  fleet(parts: readonly string[], c: P2, half: P2, n: number, yaw: () => number, tints: readonly number[], depth?: number): number {
    let k = 0;
    for (let i = 0; i < n * 8 && k < n; i++) if (this.boat(this.any(parts), c[0] + this.between(-1, 1) * half[0], c[1] + this.between(-1, 1) * half[1], yaw(), this.any(tints), depth)) k++;
    return k;
  }

  done(): TownPlan {
    const { theme, items, works, zones, trees, lanes } = this;
    return { theme, items, works, zones, trees, lanes };
  }
}
