import { box, face, fineOf, yardRand, type P3, type YardSink } from '../harbor/yardMesh';
import { LineStyle, type SportItem } from './sportsData';
import { SportPart as P } from './sportsParts';

/**
 * 沿線設施（純函式）：校園圍牆、外野牆、護網、球場圍網與練習場高網。各點高度由建置腳本取樣，相鄰兩點之間直線連接。
 * 圍牆樣式依亂數：磚或洗石子矮牆加欄杆、實牆、綠籬；鏤空的部分由著色器計算覆蓋率。
 */
const SINK_M = 0.5;
/** 短於此長度的線段併入相鄰線段：否則綠籬等有厚度的牆在急轉處會翻面 */
const MIN_SEG_M = 1;

/** 校園圍牆的樣式 */
export type WallType = 'rail' | 'solid' | 'hedge' | 'bars';
export const wallType = (seed: number): WallType => (seed < 0.34 ? 'rail' : seed < 0.6 ? 'solid' : seed < 0.8 ? 'hedge' : 'bars');

export function emitLine(s: YardSink, it: SportItem, ox: number, oz: number): void {
  const a = it.path!;
  const fine = fineOf(s);
  const raw = Array.from({ length: a.length / 3 }, (_, i): P3 => [it.x - ox + a[i * 3], it.y + a[i * 3 + 2], it.z - oz + a[i * 3 + 1]]);
  const end = raw[raw.length - 1];
  const p = [raw[0]];
  for (const q of raw.slice(1, -1)) if ([p[p.length - 1], end].every((o) => Math.hypot(q[0] - o[0], q[2] - o[2]) >= MIN_SEG_M)) p.push(q);
  p.push(end);
  const n = p.length;
  // 各點的橫向：相鄰兩段單位方向的平均
  const dirs = p.slice(1).map((q, i): [number, number] => {
    const [dx, dz] = [q[0] - p[i][0], q[2] - p[i][2]];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  });
  const side = p.map((_, i): [number, number] => {
    const [m, k] = [dirs[Math.max(0, i - 1)], dirs[Math.min(n - 2, i)]];
    const [dx, dz] = [m[0] + k[0], m[1] + k[1]];
    const l = Math.hypot(dx, dz);
    return l > 0.2 ? [-dz / l, dx / l] : [-k[1], k[0]];
  });
  let u = 0;
  /** 厚度 2t、由 y0 到 y1（離地）的牆：兩面、頂面與兩端 */
  const slab = (sink: YardSink, part: number, top: number, t: number, y0: number, y1: number) => {
    u = 0;
    for (let i = 0; i + 1 < n; i++) {
      const [c, d] = [p[i], p[i + 1]];
      const l = Math.hypot(d[0] - c[0], d[2] - c[2]);
      const at = (k: number, e: number, y: number): P3 => [p[k][0] + side[k][0] * e, p[k][1] + y, p[k][2] + side[k][1] * e];
      const dim: [number, number] = [l, y1];
      face(sink, part, it.seed, [at(i, t, y0), at(i + 1, t, y0), at(i + 1, t, y1), at(i, t, y1)], [u, y0, u + l, y0, u + l, y1, u, y1], dim);
      face(sink, part, it.seed, [at(i + 1, -t, y0), at(i, -t, y0), at(i, -t, y1), at(i + 1, -t, y1)], [u + l, y0, u, y0, u, y1, u + l, y1], dim);
      face(sink, top, it.seed, [at(i, t, y1), at(i + 1, t, y1), at(i + 1, -t, y1), at(i, -t, y1)], [u, 0, u + l, 0, u + l, t * 2, u, t * 2], [l, t * 2]);
      if (i === 0) face(sink, part, it.seed, [at(0, -t, y0), at(0, t, y0), at(0, t, y1), at(0, -t, y1)], [0, y0, t * 2, y0, t * 2, y1, 0, y1], [t * 2, y1]);
      if (i === n - 2) face(sink, part, it.seed, [at(i + 1, t, y0), at(i + 1, -t, y0), at(i + 1, -t, y1), at(i + 1, t, y1)], [0, y0, t * 2, y0, t * 2, y1, 0, y1], [t * 2, y1]);
      u += l;
    }
  };
  /** 單片的網或欄杆（兩面都看得到） */
  const sheet = (sink: YardSink, part: number, y0: number, y1: number) => {
    u = 0;
    for (let i = 0; i + 1 < n; i++) {
      const [c, d] = [p[i], p[i + 1]];
      const l = Math.hypot(d[0] - c[0], d[2] - c[2]);
      face(sink, part, it.seed, [[c[0], c[1] + y0, c[2]], [d[0], d[1] + y0, d[2]], [d[0], d[1] + y1, d[2]], [c[0], c[1] + y1, c[2]]], [u, 0, u + l, 0, u + l, y1 - y0, u, y1 - y0], [l, y1 - y0]);
      u += l;
    }
  };
  /** 各點的立柱 */
  const posts = (sink: YardSink, r: number, y1: number) => {
    for (const q of p) box(sink, P.pole, P.pole, -1, it.seed, (x, z, y) => [q[0] + x, q[1] + y, q[2] + z], -r, r, -r, r, -SINK_M, y1, 0);
  };
  if (it.style === LineStyle.wall) {
    const type = wallType(it.seed);
    if (type === 'solid') slab(s, P.tileWall, P.coping, 0.13, -SINK_M, it.h);
    else if (type === 'hedge') slab(s, P.hedge, P.hedge, 0.45, -SINK_M, it.h * 0.72);
    else {
      const base = type === 'rail' ? it.h * 0.46 : 0.35;
      slab(s, P.tileWall, P.coping, 0.13, -SINK_M, base);
      sheet(fine, P.bars, base, it.h);
    }
  } else if (it.style === LineStyle.outfield) slab(s, P.padded, P.coping, 0.16, -SINK_M, it.h);
  else if (it.style === LineStyle.backstop) {
    slab(fine, P.padded, P.coping, 0.14, -SINK_M, 1.1);
    sheet(fine, P.net, 1.1, it.h);
    posts(fine, 0.09, it.h);
  } else if (it.style === LineStyle.fence) sheet(fine, yardRand(it.seed, 2) < 0.55 ? P.screen : P.chain, 0, it.h);
  else {
    sheet(s, P.highnet, 0, it.h);
    posts(s, 0.16, it.h + 0.6);
  }
}
