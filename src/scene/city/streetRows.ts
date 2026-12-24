import { FOOTPRINT, METAL_TINTS, TINTS, TOWER_HEIGHT_M, TOWER_TINTS, TYPE_INDEX } from '../buildings/catalog';
import type { FacadeType } from '../buildings/facadeAtlas';
import { KIND_STYLE, RoadKind, type RoadLine } from '../roads/roadTiles';
import type { Rect, RectPlacer } from '../suburb/rectPlacer';

/**
 * 沿街連續排屋（純函式，城市與市郊共用）：沿道路一側由頭走到尾，依序放下一棟棟相連的房屋；
 * 街角、巷口等放不下一般面寬的地方改用單開間街屋補滿，街道才會是連續的街面，而不是散落的獨棟。
 */

/** town 市街、low 高度受限的市街（跑道進場面下，只放透天厝等低矮房屋）、farm 農地 */
export type SiteKind = 'town' | 'low' | 'farm' | null;

export interface RowSite {
  /** 該處可以蓋什麼；null＝不可蓋（水面、山坡、機場、地標、已有城市街廓） */
  kindAt: (x: number, z: number) => SiteKind;
  heightAt: (x: number, z: number) => number;
  /** 該處能否蓋到 topM 公尺高（進場面淨空）；未提供時視為可以 */
  clearAt?: (x: number, z: number, topM: number) => boolean;
}

/** 可臨街的道路；國道與快速道路兩側有隔音牆與匝道，不臨街 */
export const FRONTAGE_KINDS: ReadonlySet<number> = new Set([RoadKind.primary, RoadKind.secondary, RoadKind.tertiary, RoadKind.residential, RoadKind.minor]);

/** 一棟的計畫 */
export interface RowPlan {
  type: FacadeType;
  /** 離道路邊緣的退縮（公尺） */
  setback: number;
  wScale: number;
  /** 高樓的目標高度（公尺）；0＝依款式原始高度 */
  h: number;
  /** 與下一棟的間距（公尺） */
  gap: number;
  /** 放不下時改用窄面寬街屋補滿 */
  infill: boolean;
  /** 建築基地在前、後、兩側多保留的空地（公尺），例如辦公大樓前的廣場 */
  lot?: { front: number; back: number; side: number };
}

/** 放下的一棟 */
export interface Placed {
  type: FacadeType;
  rect: Rect;
  /** 建築資料：y、旋轉、縮放 x、y、z、底色 r、g、b、亂數 */
  y: number;
  rot: number;
  sx: number;
  sy: number;
  sz: number;
  tint: [number, number, number];
  rnd: number;
}

/** 四角高差上限；牆腳往下延伸 3 m，取偏高處當地面層 */
const MAX_SLOPE_M = 2.6;
const MAX_GRADE = 0.22;
/** 放不下時補滿用的小面寬房屋 */
const INFILL: readonly FacadeType[] = ['TW_Walkup_5F_E', 'TW_Shop_Duo_3F', 'TW_Shop_Narrow_5F', 'TW_Shop_Narrow_4F'];
/** 進場面下只補 3–4 層 */
const INFILL_LOW: readonly FacadeType[] = ['TW_Shop_Duo_3F', 'TW_Shop_Narrow_4F'];
/** 能放下最窄街屋的檢查框（寬、深），以及量測可用面寬與深度的級距（公尺） */
const PROBE_W = 4;
/** 街廓太淺時人行道最窄剩多少（公尺） */
const NARROW_M = 0.8;
/** 補滿用街屋依序嘗試的面寬、深度倍率與退縮（0＝沿用原計畫）；最後一種是街角的畸零地 */
const INFILL_FIT: ReadonlyArray<readonly [number, number, number]> = [[1, 1, 0], [1, 0.68, 0], [1, 0.68, NARROW_M], [0.84, 0.54, NARROW_M]];
const PROBE_D = 6.4;
const WIDTHS = [9, 13, 18, 25, 34, 48];
const DEPTHS = [11, 14, 18, 24, 32];
/** 房屋預設頂高（公尺），用於進場面淨空 */
const HOUSE_TOP_M = 24;

export class RowBuilder {
  readonly placed: Placed[] = [];
  /** 占用的範圍（含大樓前後保留的空地） */
  readonly areas: Rect[] = [];
  private lastTint = -1;

  constructor(
    readonly placer: RectPlacer,
    readonly site: RowSite,
    readonly rand: () => number,
    /** 建築數上限：達到後不再放任何一棟 */
    readonly cap = Infinity
  ) {}

  get full(): boolean {
    return this.placed.length >= this.cap;
  }

  /** 位置是否空著：不壓路、不重疊、在範圍內 */
  free(r: Rect): boolean {
    return this.placer.inside(r) && !this.placer.hitsRect(r) && !this.placer.hitsRoad(r);
  }

  /** 放一棟：正面（套件 +Z）朝 (fx, fz)；lot 為連同空地一併保留的基地 */
  put(type: FacadeType, x: number, z: number, fx: number, fz: number, w: number, d: number, h = 0, lot?: Rect): Rect | null {
    if (this.full) return null;
    const r: Rect = { x, z, ux: fz, uz: -fx, hw: w / 2, hd: d / 2 };
    if (!this.free(r) || (lot && !this.free(lot))) return null;
    const base = TOWER_HEIGHT_M[type];
    const sy = this.heightScale(type, h);
    const top = base ? base * sy + 5 : HOUSE_TOP_M;
    let lo = Infinity;
    let hi = -Infinity;
    const c: number[] = [];
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = x + r.ux * r.hw * sx + fx * r.hd * sz;
      const pz = z + r.uz * r.hw * sx + fz * r.hd * sz;
      if (this.site.kindAt(px, pz) === null) return null;
      const y = this.site.heightAt(px, pz);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
      c.push(y);
    }
    // 小面寬的房屋四角高差小，另以坡度限制，陡坡上才不會冒出街屋
    if (hi - lo > MAX_SLOPE_M || Math.abs(c[1] - c[0] + c[2] - c[3]) > 2 * w * MAX_GRADE || Math.abs(c[3] - c[0] + c[2] - c[1]) > 2 * d * MAX_GRADE) return null;
    if (top > HOUSE_TOP_M && this.site.clearAt && !this.site.clearAt(x, z, top)) return null;
    this.placer.add(lot ?? r);
    this.areas.push(lot ?? r);
    const f = FOOTPRINT[type];
    const tints = type === 'TW_Factory_Metal' ? METAL_TINTS : base ? TOWER_TINTS : TINTS;
    // 相鄰兩棟不用同一個底色
    let k = Math.floor(this.rand() * tints.length);
    if (k === this.lastTint) k = (k + 1) % tints.length;
    this.lastTint = k;
    const v = 0.9 + this.rand() * 0.16;
    this.placed.push({
      type, rect: r, y: lo + (hi - lo) * 0.7 - 0.12, rot: Math.atan2(fx, fz),
      sx: w / f.w, sy, sz: d / f.d, tint: [tints[k][0] * v, tints[k][1] * v, tints[k][2] * v], rnd: this.rand(),
    });
    return r;
  }

  private heightScale(type: FacadeType, h: number): number {
    const base = TOWER_HEIGHT_M[type];
    if (base && h > 0) return Math.min(1.45, Math.max(0.7, h / base));
    if (type === 'TW_Factory_Metal') return 0.65 + this.rand() * 0.5;
    if (type === 'TW_Sanheyuan') return 1;
    return 0.92 + this.rand() * 0.16;
  }

  /** 寫成 BuildingField 的資料（相對分塊原點） */
  static write(out: number[], p: Placed, ox: number, oz: number): void {
    out.push(p.rect.x - ox, p.y, p.rect.z - oz, p.rot, p.sx, p.sy, p.sz, TYPE_INDEX.get(p.type)!, p.tint[0], p.tint[1], p.tint[2], p.rnd);
  }
}

/** 目前位置可用的面寬與深度（公尺，依級距取整的下限） */
export interface Room {
  w: number;
  d: number;
}

/** 計畫的來源：回傳數字表示此處留空，往前走幾公尺 */
export type RowPlanner = (kind: 'town' | 'low' | 'farm', ex: number, ez: number, prev: readonly FacadeType[], room: Room) => RowPlan | number;

/** 臨街一棟放好之後的回呼：nx、nz 為由道路指向建築的方向 */
export type RowPlaced = (r: Rect, nx: number, nz: number, w: number, kind: 'town' | 'low' | 'farm', plan: RowPlan) => void;

/** 沿一條道路的一側排屋；每放一棟或走過一段就 yield 一次 */
export function* marchRow(b: RowBuilder, ln: RoadLine, side: 1 | -1, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, plan: RowPlanner, onPlaced?: RowPlaced): Generator<void> {
  const halfW = KIND_STYLE[ln.kind].widthM / 2;
  let next = 0.5 + b.rand() * 2;
  let done = 0;
  const prev: FacadeType[] = [];
  const p = ln.pts;
  for (let i = 3; i < p.length; i += 2) {
    const ax = p[i - 3];
    const az = p[i - 2];
    const len = Math.hypot(p[i - 1] - ax, p[i] - az);
    if (len < 0.5) continue;
    if (Math.max(ax, p[i - 1]) < bounds.minX || Math.min(ax, p[i - 1]) > bounds.maxX || Math.max(az, p[i]) < bounds.minZ || Math.min(az, p[i]) > bounds.maxZ) {
      done += len;
      next = Math.max(next, done);
      continue;
    }
    const dx = (p[i - 1] - ax) / len;
    const dz = (p[i] - az) / len;
    // 由道路指向建築的方向
    const nx = -dz * side;
    const nz = dx * side;
    let tries = 0;
    while (next < done + len) {
      if (b.full) return;
      if (++tries % 16 === 0) yield;
      const s = next - done;
      const ex = ax + dx * s + nx * halfW;
      const ez = az + dz * s + nz * halfW;
      const kind = b.site.kindAt(ex + nx * 9, ez + nz * 9);
      if (!kind) {
        next += 4;
        continue;
      }
      /** 以 (type, w, d) 由目前位置往前放；h 為高樓目標高度 */
      const tryPut = (type: FacadeType, w: number, d: number, setback: number, h: number, lot?: RowPlan['lot']): Rect | null => {
        const lead = lot?.side ?? 0;
        const o = setback + (lot?.front ?? 0) + d / 2;
        const cx = ex + dx * (lead + w / 2) + nx * o;
        const cz = ez + dz * (lead + w / 2) + nz * o;
        let area: Rect | undefined;
        if (lot) {
          const dd = d + lot.front + lot.back;
          const oo = setback + dd / 2;
          area = { x: ex + dx * (lead + w / 2) + nx * oo, z: ez + dz * (lead + w / 2) + nz * oo, ux: -nz, uz: nx, hw: w / 2 + lead, hd: dd / 2 };
        }
        return b.put(type, cx, cz, -nx, -nz, w, d, h, area);
      };
      /** 臨街 w0–w1、深 d0–d1（由退縮線起算）的範圍是否空著 */
      const open = (w0: number, w1: number, d0: number, d1: number) => {
        const u = (w0 + w1) / 2;
        const v = 0.8 + (d0 + d1) / 2;
        return b.free({ x: ex + dx * u + nx * v, z: ez + dz * u + nz * v, ux: dx, uz: dz, hw: (w1 - w0) / 2, hd: (d1 - d0) / 2 });
      };
      // 連最窄的街屋都放不下：往前走一小步
      if (!open(0, PROBE_W, 0, PROBE_D)) {
        next += kind === 'farm' ? 6 : 1.8;
        continue;
      }
      const room: Room = { w: PROBE_W, d: PROBE_D };
      if (kind === 'farm') room.w = room.d = 99;
      else {
        // 逐段往外加，每次只檢查新增的部分
        for (const w of WIDTHS) {
          if (!open(room.w, w, 0, PROBE_D)) break;
          room.w = w;
        }
        for (const d of DEPTHS) {
          if (!open(0, Math.min(room.w, 13), room.d, d)) break;
          room.d = d;
        }
      }
      const q = plan(kind, ex, ez, prev, room);
      if (typeof q === 'number') {
        next += q;
        continue;
      }
      /** 剩下的寬度不夠再放一棟時，把這棟放寬到補滿（最多 1.22 倍），街角與巷口才不會留下窄縫 */
      const stretch = (w: number, base: number, d: number, setback: number): number => {
        const fits = (v: number) => b.free({ x: ex + dx * v * 0.5 + nx * (setback + d / 2), z: ez + dz * v * 0.5 + nz * (setback + d / 2), ux: dx, uz: dz, hw: v / 2, hd: d / 2 });
        const max = Math.min(base * 1.22, w + PROBE_W + 0.4);
        if (max <= w || fits(w + PROBE_W + 0.4)) return w;
        for (const v of [max, w + (max - w) * 0.66, w + (max - w) * 0.33]) if (fits(v)) return v;
        return w;
      };
      const f = FOOTPRINT[q.type];
      let type = q.type;
      let w = 0;
      let rect: Rect | null = null;
      // 深度不夠時先縮小基地，再把人行道縮到最窄
      const tight = q.infill && q.setback > NARROW_M ? NARROW_M : 0;
      for (const [kw, kd, setback] of [[1, 1, q.setback], [0.85, 0.76, q.setback], [0.85, 0.76, tight]]) {
        if (!setback) break;
        w = f.w * q.wScale * kw;
        if (q.infill) w = stretch(w, f.w, f.d * kd, setback);
        rect = tryPut(type, w, f.d * kd, setback, q.h, q.lot);
        if (rect) break;
      }
      if (!rect && q.infill) {
        // 由寬到窄試，每款有三成機率先跳過，街面寬窄才有變化
        const list = kind === 'low' ? INFILL_LOW : INFILL;
        const order = [...list.filter(() => b.rand() > 0.3), ...list];
        fill: for (const t of order) {
          if ((prev[0] === t && (prev[1] === t || b.rand() < 0.75)) || FOOTPRINT[t].w > room.w * 1.45) continue;
          for (const [kw, kd, setback] of INFILL_FIT) {
            const back = setback > 0 ? setback : q.setback;
            type = t;
            w = stretch(FOOTPRINT[t].w * kw * (0.94 + b.rand() * 0.12), FOOTPRINT[t].w, FOOTPRINT[t].d * kd, back);
            rect = tryPut(t, w, FOOTPRINT[t].d * kd, back, 0);
            if (rect) break fill;
          }
        }
      }
      if (!rect) {
        next += 2.4;
        continue;
      }
      prev.unshift(type);
      prev.length = Math.min(prev.length, 2);
      next += w + (q.lot ? q.lot.side * 2 : 0) + q.gap;
      onPlaced?.(rect, nx, nz, w, kind, q);
      yield;
    }
    done += len;
  }
}
