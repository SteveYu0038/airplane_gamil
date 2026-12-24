import type { Rect } from '../suburb/rectPlacer';
import type { PowerSet } from './powerData';
import { TOWER_FLAG } from './powerData';
import { TOWER, TOWER_SPECS, sagOf, wireAt } from './towerSpec';

/**
 * 電線的掛點與線下空間（純函式與查詢表，可單元測試）：
 * 每一檔依回線數接上兩端鐵塔的橫擔；房屋與樹木要讓出塔腳和導線下方。
 */

/** 一條電線：起點 xyz、終點 xyz、弧垂、寬度 */
export const WIRE_STRIDE = 8;
/** 架空地線比導線細，弧垂也較小 */
const EARTH_WIDTH = 0.6;
const EARTH_SAG = 0.8;

const _a = { x: 0, y: 0, z: 0 };
const _b = { x: 0, y: 0, z: 0 };

/** 兩端鐵塔的本地座標換成世界座標；at 為本地 +Z 的正負號 */
function toWorld(set: PowerSet, i: number, ground: number, p: { x: number; y: number; z: number }, zSign: number): [number, number, number] {
  const [c, s] = [Math.cos(set.heading[i]), Math.sin(set.heading[i])];
  const z = p.z * zSign;
  return [set.at[i * 2] + c * p.x - s * z, ground + p.y + set.extra[i], set.at[i * 2 + 1] + s * p.x + c * z];
}

export interface Span {
  a: number;
  b: number;
  circuits: number;
  scale: number;
  length: number;
}

export function spanOf(set: PowerSet, n: number): Span {
  const [a, b, circuits, scale] = set.spans.subarray(n * 4, n * 4 + 4);
  return { a, b, circuits, scale: scale / 2, length: Math.hypot(set.at[b * 2] - set.at[a * 2], set.at[b * 2 + 1] - set.at[a * 2 + 1]) };
}

/** 一檔超出方格（中心 x、z，半邊長 half）的最遠距離；跨格的檔只記在起點所在的方格，篩選距離時要加上這段 */
export function spanOverhang(set: PowerSet, n: number, x: number, z: number, half: number): number {
  const { a, b } = spanOf(set, n);
  return Math.max(...[a, b].map((i) => Math.hypot(Math.max(0, Math.abs(set.at[i * 2] - x) - half), Math.max(0, Math.abs(set.at[i * 2 + 1] - z) - half))));
}

/** 一檔的全部電線；ground 為塔基高度。回傳 WIRE_STRIDE 個數一組 */
export function wiresOf(set: PowerSet, n: number, groundA: number, groundB: number): Float32Array {
  const { a, b, circuits, scale, length } = spanOf(set, n);
  const out: number[] = [];
  if (length < 1) return new Float32Array(0);
  const dx = (set.at[b * 2] - set.at[a * 2]) / length;
  const dz = (set.at[b * 2 + 1] - set.at[a * 2 + 1]) / length;
  // 線路右側在各塔的橫擔是哪一端；本地 +Z 是否朝向另一座塔
  const armSide = (i: number): 1 | -1 => (Math.cos(set.heading[i]) * -dz + Math.sin(set.heading[i]) * dx >= 0 ? 1 : -1);
  const ahead = (i: number, sign: number): number => ((-Math.sin(set.heading[i]) * dx + Math.cos(set.heading[i]) * dz) * sign >= 0 ? 1 : -1);
  const [ta, tb] = [set.type[a], set.type[b]];
  const [sa, sb] = [TOWER_SPECS[ta], TOWER_SPECS[tb]];
  const [pa, pb] = [(set.flags[a] & TOWER_FLAG.tension) > 0, (set.flags[b] & TOWER_FLAG.tension) > 0];
  const sag = sagOf(length, scale);
  const [za, zb] = [ahead(a, 1), ahead(b, -1)];
  const width = Math.min(sa.wire, sb.wire);
  const oneRow = (t: number) => t === TOWER.pole || t === TOWER.single;
  const sides: ReadonlyArray<1 | -1> = circuits >= 2 && !(oneRow(ta) && oneRow(tb)) ? [1, -1] : [1];
  const push = (from: [number, number, number], to: [number, number, number], drop: number, w: number) => out.push(...from, ...to, drop, w);
  for (const side of sides) {
    for (let level = 0; level < 3; level++) {
      const p = toWorld(set, a, groundA, wireAt(ta, level, (side * armSide(a)) as 1 | -1, pa, _a), za);
      const q = toWorld(set, b, groundB, wireAt(tb, level, (side * armSide(b)) as 1 | -1, pb, _b), zb);
      push(p, q, sag, width);
    }
  }
  // 架空地線：任一端沒有時不架
  if (sa.earth && sb.earth) {
    const two = sa.earth.x > 0 || sb.earth.x > 0;
    for (const side of two ? [1, -1] : [0]) {
      const at = (i: number, ground: number, e: { x: number; y: number }) => toWorld(set, i, ground, { x: e.x * side * armSide(i), y: e.y, z: 0 }, 1);
      push(at(a, groundA, sa.earth), at(b, groundB, sb.earth), sag * EARTH_SAG, width * EARTH_WIDTH);
    }
  }
  return Float32Array.from(out);
}

const CELL_M = 500;
/** 線下淨空低於此值的地方不蓋房屋、不種樹（m） */
export const HOUSE_CLEAR_M = 30;
export const TREE_CLEAR_M = 13;
/** 走廊分段長度（m） */
const PIECE_M = 60;

interface Piece {
  rect: Rect;
  /** 導線最低處的離地高度 */
  clear: number;
  /** 塔腳 */
  foot: boolean;
}

/** 塔腳與線下走廊的查詢表；靠近時才逐格計算離地高度 */
export class PowerCorridors {
  private readonly spans = new Map<number, number[]>();
  private readonly towers = new Map<number, number[]>();
  private readonly pieces = new Map<number, Piece[]>();

  constructor(
    private readonly set: PowerSet,
    private readonly ground: (x: number, z: number) => number
  ) {
    const push = (m: Map<number, number[]>, x: number, z: number, i: number) => {
      const k = key(Math.floor(x / CELL_M), Math.floor(z / CELL_M));
      const l = m.get(k);
      if (!l) m.set(k, [i]);
      else if (l[l.length - 1] !== i) l.push(i);
    };
    for (let i = 0; i < set.count; i++) push(this.towers, set.at[i * 2], set.at[i * 2 + 1], i);
    for (let n = 0; n < set.spans.length / 4; n++) {
      const s = spanOf(set, n);
      const steps = Math.max(1, Math.ceil(s.length / (CELL_M / 4)));
      for (let k = 0; k <= steps; k++) {
        const f = k / steps;
        push(this.spans, set.at[s.a * 2] * (1 - f) + set.at[s.b * 2] * f, set.at[s.a * 2 + 1] * (1 - f) + set.at[s.b * 2 + 1] * f, n);
      }
    }
  }

  private cell(ix: number, iz: number): Piece[] {
    const k = key(ix, iz);
    let list = this.pieces.get(k);
    if (list) return list;
    list = [];
    const { set } = this;
    for (const i of this.towers.get(k) ?? []) {
      const h = TOWER_SPECS[set.type[i]].foot + (set.type[i] === TOWER.pole ? 0.6 : 2);
      list.push({ rect: { x: set.at[i * 2], z: set.at[i * 2 + 1], ux: Math.cos(set.heading[i]), uz: Math.sin(set.heading[i]), hw: h, hd: h }, clear: 0, foot: true });
    }
    for (const n of this.spans.get(k) ?? []) {
      const s = spanOf(set, n);
      if (s.length < 1) continue;
      const [ax, az, bx, bz] = [set.at[s.a * 2], set.at[s.a * 2 + 1], set.at[s.b * 2], set.at[s.b * 2 + 1]];
      const low = (i: number) => this.ground(set.at[i * 2], set.at[i * 2 + 1]) + set.extra[i] + TOWER_SPECS[set.type[i]].arms[0].y - Math.max(0, TOWER_SPECS[set.type[i]].string);
      const [ya, yb, sag] = [low(s.a), low(s.b), sagOf(s.length, s.scale)];
      const half = (i: number) => Math.max(...TOWER_SPECS[set.type[i]].arms.map((a) => a.half));
      const hw = Math.max(half(s.a), half(s.b)) + (set.type[s.a] === TOWER.pole ? 0.6 : 1.5);
      const count = Math.max(1, Math.round(s.length / PIECE_M));
      for (let p = 0; p < count; p++) {
        const f = (p + 0.5) / count;
        const [x, z] = [ax + (bx - ax) * f, az + (bz - az) * f];
        if (Math.floor(x / CELL_M) !== ix || Math.floor(z / CELL_M) !== iz) continue;
        const clear = ya + (yb - ya) * f - 4 * sag * f * (1 - f) - this.ground(x, z);
        if (clear < HOUSE_CLEAR_M) list.push({ rect: { x, z, ux: -(bz - az) / s.length, uz: (bx - ax) / s.length, hw, hd: s.length / count / 2 }, clear, foot: false });
      }
    }
    this.pieces.set(k, list);
    return list;
  }

  /** 房屋要避開的矩形 */
  rects(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] {
    const out: Rect[] = [];
    for (let ix = Math.floor(minX / CELL_M) - 1; ix * CELL_M < maxX + CELL_M; ix++) {
      for (let iz = Math.floor(minZ / CELL_M) - 1; iz * CELL_M < maxZ + CELL_M; iz++) for (const p of this.cell(ix, iz)) out.push(p.rect);
    }
    return out;
  }

  /** 樹木是否會碰到塔腳或導線 */
  covers(x: number, z: number): boolean {
    const [cx, cz] = [Math.floor(x / CELL_M), Math.floor(z / CELL_M)];
    // 走廊分段的中心可能落在相鄰的格子
    const near = (v: number, c: number) => (v - c * CELL_M < PIECE_M ? [c - 1, c] : (c + 1) * CELL_M - v < PIECE_M ? [c, c + 1] : [c]);
    for (const ix of near(x, cx)) {
      for (const iz of near(z, cz)) {
        for (const { rect: r, clear, foot } of this.cell(ix, iz)) {
          if (!foot && clear > TREE_CLEAR_M) continue;
          const [dx, dz] = [x - r.x, z - r.z];
          if (Math.abs(dx * r.ux + dz * r.uz) < r.hw + 1.5 && Math.abs(dz * r.ux - dx * r.uz) < r.hd + 1.5) return true;
        }
      }
    }
    return false;
  }
}

const key = (ix: number, iz: number): number => (ix + 2048) * 4096 + (iz + 2048);
