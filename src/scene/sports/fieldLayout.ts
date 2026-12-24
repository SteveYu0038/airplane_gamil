import { SportFlag, SportKind, type SportItem } from './sportsData';

/**
 * 球場內各項器材的位置（純函式）。公式與地面圖樣 zones/zonePaint.ts 的線條相同，球門、籃框與球網才會對齊畫出來的線；改動時兩邊一起改。
 */
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** 跑道中間足球場的半長寬（zpPaint 的 track） */
export function infield(w: number, d: number): [number, number] {
  const r = d / 2;
  const ring = clamp(d * 0.17, 2.4, 9.8);
  return [Math.max(w / 2 - r, 0) + (r - ring) * 0.52, (r - ring) * 0.86];
}

export interface CourtCell {
  /** 球場中心與半長寬；半長沿 long 方向 */
  a: number;
  b: number;
  halfLong: number;
  halfWide: number;
  /** 長向是否沿局部 a 軸 */
  alongA: boolean;
  index: number;
}

/** 硬地球場與網球場：依範圍大小排成一格一格，每格一面球場（zpPaint 的 court 與 tennis） */
export function courtCells(w: number, d: number, tennis: boolean): CourtCell[] {
  const [one, long] = tennis ? [9, 18] : [9.4, 16];
  const turn = d <= long * 0.72;
  const [sx, sy] = turn ? [d, w] : [w, d];
  const [nx, ny] = [Math.max(1, Math.floor(sx / one + 0.45)), Math.max(1, Math.floor(sy / long + 0.45))];
  const [cx, cy] = [sx / nx, sy / ny];
  const out: CourtCell[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [gx, gy] = [(i + 0.5) * cx - sx / 2, (j + 0.5) * cy - sy / 2];
      out.push({ a: turn ? gy : gx, b: turn ? gx : gy, halfLong: cy * 0.5 * (tennis ? 0.68 : 0.88), halfWide: cx * 0.5 * (tennis ? 0.62 : 0.82), alongA: turn, index: j * nx + i });
    }
  }
  return out;
}

export interface Lamp {
  a: number;
  b: number;
  h: number;
  /** 燈具朝向（局部座標的單位向量） */
  da: number;
  db: number;
}

/** 籃球場與網球場的燈桿：四角，長的球場中間再加一對。大型球場的燈塔由資料提供位置 */
export function courtLamps(it: SportItem): Lamp[] {
  if (!(it.flags & SportFlag.lights) || (it.kind !== SportKind.hoops && it.kind !== SportKind.tennis)) return [];
  const [hw, hd] = [it.w / 2, it.d / 2];
  const n = it.w > 26 ? [-1, 0, 1] : [-1, 1];
  return n.flatMap((k) => [-1, 1].map((j): Lamp => {
    const [a, b] = [k * (hw - 0.4), j * (hd + 0.2)];
    const [ta, tb] = [k * hw * 0.6 - a, -b];
    const l = Math.hypot(ta, tb);
    return { a, b, h: 8, da: ta / l, db: tb / l };
  }));
}
