import type { WorldRect } from '../../sim/terrainData';
import { DARK_LIT, DARK_SPARSE, JUNCTION_LAMP_M, SPARSE_EVERY, SPARSE_PHASE, hasLamps, isLaneKind, lampHeight, lampPeriod, lampWhite, roadDark, type DarkGrid } from './roadLight';
import { isOneWay } from './carriageway';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

/**
 * 路燈的位置（純函式，可單元測試）：沿道路每隔固定距離一盞，與路面著色器的光斑對齊。
 * 單向路面（國道、快速道路與中央分隔的道路）在行進方向右側，其餘道路兩側交錯；該側是別條道路時改到對側，兩側都是道路則不設。
 */

/** 燈桿離路緣（平面道路）與離橋面邊緣（立在護欄上）的距離（m） */
const VERGE_M = 0.7;
const PARAPET_M = 0.15;
/** 燈臂伸向路面的長度（m）；巷道較短 */
export const lampArm = (kind: number): number => (isLaneKind(kind) ? 1.1 : 1.8);

/** 燈具離道路中心線的距離（m） */
export const lampOffset = (kind: number): number => halfWidth(kind) + VERGE_M - lampArm(kind);
const halfWidth = (kind: number): number => (KIND_STYLE[kind]?.widthM ?? 4) * 0.5;
/** 路面著色器用：由道路類別 kind 傳回（路面半寬, 燈具離中心線的距離） */
export const LAMP_AT_GLSL = [RoadKind.motorway, RoadKind.trunk, RoadKind.primary, RoadKind.secondary, RoadKind.tertiary, RoadKind.residential, RoadKind.minor]
  .map((k, i, all) => `${i + 1 < all.length ? `if (kind < ${(k + 0.5).toFixed(1)}) ` : ''}return vec2(${halfWidth(k).toFixed(2)}, ${lampOffset(k).toFixed(2)});`)
  .join('\n          ');

/** 每盞燈的欄位：燈桿底 x, y, z；朝向路面的單位向量 x, z；道路類別；光色（0 暖、1 白） */
export const LAMP_STRIDE = 7;

export interface LampSink {
  /** 國道～鄉道 */
  main: number[];
  /** 巷道與產業道路：顯示距離較短，分開存放 */
  lane: number[];
}
export const createLampSink = (): LampSink => ({ main: [], lane: [] });

const PIXEL_M = 2;
/** 橋面高出地面這麼多才算高架（m） */
const ELEVATED_M = 3;
/** 重疊兩條以上道路的格子 */
const MANY = 0xffff;
/**
 * 路面範圍的點陣圖（2 m 一格，存放線的編號），用來避免燈桿立在別條道路上；平面道路與橋面分開記錄。
 * 每一格約 3 MB，換一格時用 reset 重複使用同一份記憶體。
 */
export class RoadMask {
  private rect: WorldRect = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  private nx = 0;
  private nz = 0;
  /** 0＝沒有道路、線編號 + 1、MANY＝兩條以上重疊 */
  private ground = new Uint16Array(0);
  private decks = new Uint16Array(0);

  constructor(private readonly marginM = 24) {}

  reset(rect: WorldRect): this {
    this.rect = rect;
    this.nx = Math.ceil((rect.maxX - rect.minX + this.marginM * 2) / PIXEL_M);
    this.nz = Math.ceil((rect.maxZ - rect.minZ + this.marginM * 2) / PIXEL_M);
    const n = this.nx * this.nz;
    if (this.ground.length < n) {
      this.ground = new Uint16Array(n);
      this.decks = new Uint16Array(n);
    } else {
      this.ground.fill(0);
      this.decks.fill(0);
    }
    return this;
  }

  private index(x: number, z: number): number {
    const i = Math.floor((x - this.rect.minX + this.marginM) / PIXEL_M);
    const j = Math.floor((z - this.rect.minZ + this.marginM) / PIXEL_M);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }

  paint(ln: RoadLine, id: number): void {
    // 縮窄 0.6 m，自己路緣外的燈桿不會因為格子取整而被前後相接的路段擋掉
    const half = (KIND_STYLE[ln.kind]?.widthM ?? 4) * 0.5 - 0.6;
    const across = Math.max(1, Math.ceil((half * 2) / (PIXEL_M * 0.7)));
    const ids = ln.bridge ? this.decks : this.ground;
    const p = ln.pts;
    for (let i = 2; i < p.length; i += 2) {
      const [ax, az, bx, bz] = [p[i - 2], p[i - 1], p[i], p[i + 1]];
      if (this.outside(ax, az, bx, bz)) continue;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-3) continue;
      const dx = (bx - ax) / len;
      const dz = (bz - az) / len;
      const n = Math.ceil(len / (PIXEL_M * 0.7));
      for (let s = 0; s <= n; s++) {
        const t = (s / n) * len;
        for (let k = 0; k <= across; k++) {
          const o = -half + (k / across) * half * 2;
          const c = this.index(ax + dx * t - dz * o, az + dz * t + dx * o);
          if (c < 0) continue;
          const old = ids[c];
          if (old === 0) ids[c] = id + 1;
          else if (old !== id + 1) ids[c] = MANY;
        }
      }
    }
  }

  /** 線段是否完全在範圍外 */
  outside(ax: number, az: number, bx: number, bz: number): boolean {
    const { rect: r, marginM: m } = this;
    return Math.max(ax, bx) < r.minX - m || Math.min(ax, bx) > r.maxX + m || Math.max(az, bz) < r.minZ - m || Math.min(az, bz) > r.maxZ + m;
  }

  /** (x, z) 是否在其他道路（不含 self）上；elevated＝高架橋面上的燈，下方的平面道路不影響 */
  blocked(x: number, z: number, self: number, elevated = false): boolean {
    const c = this.index(x, z);
    if (c < 0) return false;
    const hit = (v: number) => v !== 0 && v !== self + 1;
    return hit(this.decks[c]) || (!elevated && hit(this.ground[c]));
  }
}

export interface LampContext {
  /** 只放落在這個範圍內的燈（以道路中心線上的位置判斷） */
  rect: WorldRect;
  dark: DarkGrid;
  mask: RoadMask;
  /** 地面高度 */
  surface: (x: number, z: number) => number;
  /** 不設燈的位置：機場場站、地標場地、跑道淨空 */
  skip: (x: number, z: number, heightM: number) => boolean;
}

/**
 * 沿一條道路放置路燈。trimA、trimB 為起點與終點側不畫車道線的長度（m；大於 0 表示該端是路口或匯入處），
 * deck 為橋面高度（沿線距離 → 海拔；平面道路不給）。
 */
export function placeLamps(sink: LampSink, ln: RoadLine, id: number, ctx: LampContext, trimA = 0, trimB = 0, deck?: (s: number) => number | null): void {
  const { kind } = ln;
  if (!hasLamps(kind) || (ln.airfield && kind === RoadKind.minor)) return;
  const p = ln.pts;
  const n = p.length / 2;
  let total = 0;
  for (let i = 1; i < n; i++) total += Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
  const period = lampPeriod(kind);
  const half = halfWidth(kind);
  const oneWay = isOneWay(ln);
  const height = lampHeight(kind);
  const off = half + (ln.bridge ? PARAPET_M : VERGE_M);
  const white = lampWhite(kind, p[0], p[1]);
  const out = isLaneKind(kind) ? sink.lane : sink.main;
  const { rect: r } = ctx;

  const put = (x: number, z: number, dx: number, dz: number, v: number, side: number): void => {
    // 行進方向的右側為 (−dz, dx)
    const o = off + (ln.shoulder?.[Math.min(ln.shoulder.length - 1, Math.round(v / ln.leftStep!))] ?? 0);
    for (const s of [side, -side]) {
      const bx = x - dz * o * s;
      const bz = z + dx * o * s;
      const ground = ctx.surface(bx, bz);
      const road = deck ? deck(v) : ground;
      // 隧道內
      if (road === null) return;
      const y = Math.max(road, ground);
      if (ctx.mask.blocked(bx, bz, id, y - ground > ELEVATED_M)) continue;
      if (ctx.skip(bx, bz, height)) return;
      out.push(bx, y, bz, dz * s, -dx * s, kind, white);
      return;
    }
  };

  // 路口燈的位置；全線設燈的路段已有等距的燈，不另外加
  const ends = [trimA > 0 ? trimA + JUNCTION_LAMP_M : -1, trimB > 0 ? total - trimB - JUNCTION_LAMP_M : -1];
  let from = 0;
  for (let i = 1; i < n; i++) {
    const [ax, az] = [p[i * 2 - 2], p[i * 2 - 1]];
    const len = Math.hypot(p[i * 2] - ax, p[i * 2 + 1] - az);
    if (len < 1e-3) continue;
    const dx = (p[i * 2] - ax) / len;
    const dz = (p[i * 2 + 1] - az) / len;
    const to = from + len;
    if (!ctx.mask.outside(ax, az, p[i * 2], p[i * 2 + 1])) {
      const inside = (x: number, z: number) => x >= r.minX && x < r.maxX && z >= r.minZ && z < r.maxZ;
      for (let k = Math.max(0, Math.ceil(from / period - 0.5)); (k + 0.5) * period < to; k++) {
        const v = (k + 0.5) * period;
        const x = ax + dx * (v - from);
        const z = az + dz * (v - from);
        if (!inside(x, z)) continue;
        const d = ln.great ? 0 : roadDark(kind, ln.airfield ?? false, ctx.dark, x, z);
        if (d >= DARK_SPARSE || (d >= DARK_LIT && k % SPARSE_EVERY !== SPARSE_PHASE)) continue;
        // 稀疏路段每四盞才亮一盞，仍要左右交錯
        const odd = d >= DARK_LIT ? Math.floor(k / SPARSE_EVERY) % 2 : k % 2;
        put(x, z, dx, dz, v, oneWay || odd === 0 ? 1 : -1);
      }
      for (const v of ends) {
        if (v <= 0 || v >= total || v < from || v >= to) continue;
        const x = ax + dx * (v - from);
        const z = az + dz * (v - from);
        if (!ln.great && inside(x, z) && roadDark(kind, ln.airfield ?? false, ctx.dark, x, z) >= DARK_LIT) put(x, z, dx, dz, v, 1);
      }
    }
    from = to;
  }
}
