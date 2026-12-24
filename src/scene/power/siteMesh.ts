import * as THREE from 'three';
import { Part, type HarborSink } from '../harbor/harborMesh';
import type { YardItem } from '../harbor/yardData';
import { WARM_MAST, YardPart, box, emitBlock, emitMast, face, fineOf, frameOf, wall, yardRand, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { PlantKind } from './plantData';
import { SiteKind } from './siteData';

/**
 * 變電所的立體結構（純函式，可單元測試）：整地平台、圍牆、設備大樓，以及開關場間隔與變壓器的設備模型。
 * 尺寸約為實際的 0.6～0.75 倍，依一般常見形式設定，不是實測值。
 */

/** 圍牆高度與厚度（m） */
const WALL_H_M = 2.3;
const WALL_T_M = 0.22;
/** 場內道路高出碎石面的高度（m） */
const ROAD_LIFT_M = 0.08;
const POOL_LIFT_M = 0.2;

const P = YardPart;

/** 整地平台：頂面鋪面、四周擋土牆，外圍加圍牆 */
function emitPad(s: YardSink, it: YardItem, f: Frame, ground: number): void {
  const ring = it.ring!;
  const n = ring.length / 2;
  const at = (i: number): [number, number] => [ring[(i % n) * 2], ring[(i % n) * 2 + 1]];
  let area = 0;
  let long = 0;
  let dir = [1, 0];
  for (let i = 0; i < n; i++) {
    const [p, q] = [at(i), at(i + 1)];
    area += p[0] * q[1] - q[0] * p[1];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > long) [long, dir] = [l, [(q[0] - p[0]) / l, (q[1] - p[1]) / l]];
  }
  for (let i = 0; i < n; i++) {
    const [p, q] = area > 0 ? [at(i), at(i + 1)] : [at(i + 1), at(i)];
    const fenced = it.walls?.[i] === 1;
    const top = it.y + (fenced ? WALL_H_M : 0);
    wall(s, P.siteWall, it.seed, f, p[0], p[1], q[0], q[1], it.y - it.h, top, it.y);
    if (!fenced) continue;
    // 內側牆面與壓頂
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const [nx, nz] = [(-(q[1] - p[1]) / l) * WALL_T_M, ((q[0] - p[0]) / l) * WALL_T_M];
    wall(s, P.siteWall, it.seed, f, q[0] + nx, q[1] + nz, p[0] + nx, p[1] + nz, it.y - 0.2, top, it.y);
    face(fineOf(s), P.concrete, it.seed, [f(p[0], p[1], top), f(p[0] + nx, p[1] + nz, top), f(q[0] + nx, q[1] + nz, top), f(q[0], q[1], top)], [0, 2, 0, 2, l, 2, l, 2], [l, 1]);
  }
  emitGround(s, it, f, ground, it.y, dir);
}

/** 朝上的多邊形鋪面；dir 為紋理的 u 方向 */
function emitGround(s: YardSink, it: YardItem, f: Frame, part: number, y: number, dir: readonly number[]): void {
  const ring = it.ring!;
  const contour = Array.from({ length: ring.length / 2 }, (_, i) => new THREE.Vector2(ring[i * 2], ring[i * 2 + 1]));
  const base = s.pos.length / 3;
  for (const c of contour) {
    s.pos.push(...f(c.x, c.y, y));
    s.normal.push(0, 1, 0);
    s.info.push(part, c.x * dir[0] + c.y * dir[1], c.y * dir[0] - c.x * dir[1], it.seed);
    s.dim.push(it.w, it.d);
  }
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const [a, b, c] = t.map((k) => contour[k]);
    const flip = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
    s.index.push(base + t[0], base + t[flip ? 2 : 1], base + t[flip ? 1 : 2]);
  }
}

/** 設備大樓：平屋頂、女兒牆、屋頂排風機與樓梯間 */
function emitHall(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  box(s, P.hallWall, P.hallWall, -1, it.seed, f, -hw, hw, -hd, hd, it.y - 1.5, top + 0.9, it.y);
  face(s, P.flatRoof, it.seed, [f(-hw, hd, top), f(hw, hd, top), f(hw, -hd, top), f(-hw, -hd, top)], [0, it.d, it.w, it.d, it.w, 0, 0, 0], [it.w, it.d]);
  const [a, b] = [(yardRand(it.seed, 1) - 0.5) * Math.max(0, it.w - 6), (yardRand(it.seed, 2) - 0.5) * Math.max(0, it.d - 5)];
  if (it.w > 7 && it.d > 6) box(s, P.hallWall, P.hallWall, P.flatRoof, it.seed, f, a - 2.2, a + 2.2, b - 1.8, b + 1.8, top - 0.1, top + 2.6);
  // 成排的排風機
  const d = fineOf(s);
  for (let k = 0; k < Math.min(8, Math.floor(it.w / 5)); k++) {
    const x = -hw + 2.5 + k * 5;
    const z = hd * (yardRand(it.seed, 9) < 0.5 ? 0.55 : -0.55);
    if (Math.abs(x - a) < 3.6 && Math.abs(z - b) < 3.2) continue;
    box(d, P.steel, P.steel, P.steel, it.seed, f, x - 0.8, x + 0.8, z - 0.8, z + 0.8, top - 0.1, top + 1.1);
  }
}

/** 合併進分格網格的設施；設備（開關場間隔、變壓器）另以實例繪製 */
export function emitSite(s: YardSink, it: YardItem, ox: number, oz: number): void {
  const f = frameOf(it, ox, oz);
  if (it.kind === SiteKind.pad) emitPad(s, it, f, P.gravel);
  else if (it.kind === PlantKind.pad) emitPad(s, it, f, P.paving);
  else if (it.kind === SiteKind.road) emitGround(s, it, f, P.siteRoad, it.y + ROAD_LIFT_M, [1, 0]);
  else if (it.kind === SiteKind.hall) emitHall(s, it, f);
  else if (it.kind === SiteKind.block) emitBlock(s, it, f);
  else if (it.kind === SiteKind.mast) emitMast(fineOf(s), it, f);
}

/** 多邊形與「座標 axis 不超過 limit」的交集；sign＝-1 時改為不小於 -limit */
function clip(poly: number[][], axis: number, sign: number, limit: number): number[][] {
  const out: number[][] = [];
  poly.forEach((q, i) => {
    const p = poly[(i + poly.length - 1) % poly.length];
    const [dp, dq] = [limit - p[axis] * sign, limit - q[axis] * sign];
    if (dp >= 0 !== dq >= 0) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
    if (dq >= 0) out.push(q);
  });
  return out;
}

/** 高桿燈的地面光斑：裁切到平台範圍內，不會懸在圍牆外較低的地面上空 */
export function emitSitePool(s: HarborSink, mast: YardItem, pads: readonly YardItem[], ox: number, oz: number, poolM: number): void {
  const part = mast.seed < WARM_MAST ? Part.poolWarm : Part.poolWhite;
  for (const pad of pads) {
    if (Math.abs(pad.x - mast.x) > pad.w / 2 + poolM || Math.abs(pad.z - mast.z) > pad.d / 2 + poolM) continue;
    const ring = pad.ring!;
    const contour = Array.from({ length: ring.length / 2 }, (_, i) => new THREE.Vector2(ring[i * 2] + pad.x - mast.x, ring[i * 2 + 1] + pad.z - mast.z));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
      let poly = t.map((k) => [contour[k].x, contour[k].y]);
      for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) poly = clip(poly, axis, sign, poolM);
      if (poly.length < 3) continue;
      const [a, b, c] = poly;
      const flip = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      const base = s.pos.length / 3;
      for (const [x, z] of poly) {
        s.pos.push(mast.x - ox + x, pad.y + POOL_LIFT_M, mast.z - oz + z);
        s.normal.push(0, 1, 0);
        s.info.push(part, x, z);
      }
      for (let i = 1; i < poly.length - 1; i++) s.index.push(base, base + (flip ? i + 1 : i), base + (flip ? i : i + 1));
    }
  }
}

/** 任意兩點之間的稜柱：桿件、礙子、導線與母線共用 */
export function strut(s: YardSink, part: number, a: P3, b: P3, ra: number, rb = ra, sides = 4, seed = 0.3): void {
  const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(dx, dy, dz) || 1;
  const d: P3 = [dx / l, dy / l, dz / l];
  // 與軸線垂直的兩個方向
  const up: P3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (p: P3, q: P3): P3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const u0 = cross(up, d);
  const ul = Math.hypot(...u0);
  const u: P3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
  const v = cross(d, u);
  const dir = (k: number): P3 => {
    const t = ((k + 0.5) / sides) * Math.PI * 2;
    const [c, n] = [Math.cos(t), Math.sin(t)];
    return [u[0] * c + v[0] * n, u[1] * c + v[1] * n, u[2] * c + v[2] * n];
  };
  const at = (o: P3, n: P3, r: number): P3 => [o[0] + n[0] * r, o[1] + n[1] * r, o[2] + n[2] * r];
  for (let k = 0; k < sides; k++) {
    const [n0, n1] = [dir(k), dir(k + 1)];
    face(s, part, seed, [at(a, n1, ra), at(b, n1, rb), at(b, n0, rb), at(a, n0, ra)], [0, 0, 0, l, 0, l, 0, 0], [1, l], sides > 4 ? [n1, n1, n0, n0] : undefined);
  }
  // 較粗的圓筒要封口：上端一律封，下端只有外箱類需要
  const cap = (o: P3, r: number, flip: boolean) =>
    face(s, part, seed, Array.from({ length: sides }, (_, k) => at(o, dir(flip ? sides - k : k), r)), new Array(sides * 2).fill(0), [1, 1]);
  if (sides >= 6) cap(b, rb, false);
  if (sides >= 8) cap(a, ra, true);
}

/** 格子構架：四支主材與兩側斜材 */
function lattice(s: YardSink, a: P3, b: P3, wa: number, wb: number, panels: number, leg: number): void {
  const vertical = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]);
  const corner = (t: number, i: number): P3 => {
    const w = wa + (wb - wa) * t;
    const [p, q] = [i === 0 || i === 3 ? -w : w, i < 2 ? -w : w];
    const c: P3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    return vertical ? [c[0] + p, c[1], c[2] + q] : [c[0], c[1] + p, c[2] + q];
  };
  for (let i = 0; i < 4; i++) {
    strut(s, P.steel, corner(0, i), corner(1, i), leg);
    // 斜材以薄片表示
    for (let k = 0; k < panels; k++) {
      const [p, q] = k % 2 ? [corner(k / panels, (i + 1) % 4), corner((k + 1) / panels, i)] : [corner(k / panels, i), corner((k + 1) / panels, (i + 1) % 4)];
      const e = leg * 0.7;
      face(s, P.steel, 0.3, vertical ? [[p[0], p[1] - e, p[2]], [q[0], q[1] - e, q[2]], [q[0], q[1] + e, q[2]], [p[0], p[1] + e, p[2]]] : [[p[0] - e, p[1], p[2]], [q[0] - e, q[1], q[2]], [q[0] + e, q[1], q[2]], [p[0] + e, p[1], p[2]]], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
    }
  }
}

interface BaySpec {
  w: number;
  d: number;
  h: number;
  /** 相間距離、設備支架高、礙子長、礙子半徑 */
  phase: number;
  stand: number;
  ins: number;
  r: number;
}

const BAYS: Record<number, BaySpec> = {
  [SiteKind.bay345]: { w: 14, d: 44, h: 15, phase: 3.9, stand: 1.9, ins: 2.5, r: 0.17 },
  [SiteKind.bay161]: { w: 7.5, d: 26, h: 9.5, phase: 2.1, stand: 1.7, ins: 1.35, r: 0.12 },
};

/** 礙子支柱：鋼支架、礙子、端子；回傳頂端高度 */
function post(s: YardSink, x: number, z: number, b: BaySpec, k = 1, head = 0, tone = 0.8): number {
  const top = b.stand + b.ins * k;
  strut(s, P.steel, [x, -0.3, z], [x, b.stand, z], 0.13);
  strut(s, P.insulator, [x, b.stand, z], [x, top, z], b.r, b.r * 0.85, 6, tone);
  if (head) strut(s, P.steel, [x, top, z], [x, top + head, z], b.r * 1.7, b.r * 1.7, 6);
  return top + head;
}

/** 下垂的導線：兩片交叉的薄帶 */
function sagWire(s: YardSink, a: P3, b: P3, sag: number, n: number, r = 0.035): void {
  const at = (t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i < n; i++) strut(s, P.busbar, at(i / n), at((i + 1) / n), r, r, 3);
}

/** 開關場間隔：門型架、進線、斷路器、隔離開關、比流器與母線。原點在中心地面，x 為寬、z 為深 */
function emitBay(s: YardSink, b: BaySpec, big: boolean): void {
  const [hw, hd] = [b.w / 2, b.d / 2];
  const beamY = b.h * 0.92;
  const gates = big ? [-hd + 1.2, 1.5, hd - 1.2] : [-hd + 0.9, hd - 0.9];
  const [base, neck, leg] = big ? [1.0, 0.5, 0.13] : [0.66, 0.36, 0.1];
  for (const z of gates) {
    for (const x of [-hw, hw]) lattice(s, [x, -0.3, z], [x, b.h, z], base, neck, big ? 7 : 5, leg);
    lattice(s, [-hw, beamY, z], [hw, beamY, z], neck, neck, big ? 8 : 6, leg * 0.8);
  }
  const phases = [-b.phase, 0, b.phase];
  // 上層跨線：礙子串掛在橫梁上
  for (let g = 0; g + 1 < gates.length; g++) {
    for (const x of phases) {
      const [z0, z1, y] = [gates[g] + neck, gates[g + 1] - neck, beamY - neck];
      const l = b.ins * 0.8;
      strut(s, P.insulator, [x, y, z0], [x, y - l * 0.18, z0 + l], b.r * 0.75, b.r * 0.75, 6, 0.8);
      strut(s, P.insulator, [x, y, z1], [x, y - l * 0.18, z1 - l], b.r * 0.75, b.r * 0.75, 6, 0.8);
      sagWire(s, [x, y - l * 0.18, z0 + l], [x, y - l * 0.18, z1 - l], b.d * 0.022, 6);
    }
  }
  // 三相管型母線：橫跨整個間隔，與相鄰間隔相連
  const busY = b.stand + b.ins + (big ? 3.6 : 2.2);
  const busZ = phases.map((p) => -hd * 0.62 + p * 0.55);
  for (const z of busZ) {
    strut(s, P.busbar, [-hw, busY, z], [hw, busY, z], big ? 0.12 : 0.08, big ? 0.12 : 0.08, 6);
    strut(s, P.steel, [hw * 0.92, -0.3, z], [hw * 0.92, busY - b.ins * 0.8, z], 0.14);
    strut(s, P.insulator, [hw * 0.92, busY - b.ins * 0.8, z], [hw * 0.92, busY, z], b.r, b.r * 0.85, 6, 0.8);
  }
  // 沿深度方向的設備：隔離開關、斷路器、比流器、隔離開關、避雷器
  const zs = big ? [-hd * 0.3, -hd * 0.08, hd * 0.2, hd * 0.42, hd * 0.62, hd * 0.8] : [-hd * 0.22, hd * 0.08, hd * 0.36, hd * 0.56, hd * 0.76];
  phases.forEach((x, i) => {
    const line: P3[] = [[x, busY, busZ[i]]];
    zs.forEach((z, k) => {
      const kind = big ? ['ds', 'cb', 'cb', 'ct', 'ds', 'la'][k] : ['ds', 'cb', 'ct', 'ds', 'la'][k];
      if (kind === 'ds') {
        // 隔離開關：兩支礙子與上方的閘刀
        const gap = b.ins * 0.62;
        const y = post(s, x, z - gap, b);
        post(s, x, z + gap, b);
        strut(s, P.busbar, [x, y + 0.08, z - gap - 0.2], [x, y + 0.08, z + gap + 0.2], 0.07);
        line.push([x, y, z - gap], [x, y, z + gap]);
      } else if (kind === 'cb' && big) {
        // 桶型斷路器：接地外箱與兩支斜出的套管
        const y = b.stand;
        strut(s, P.oilTank, [x, y, z - 1.5], [x, y, z + 1.5], 0.55, 0.55, 8);
        for (const e of [-1, 1]) {
          strut(s, P.steel, [x, -0.3, z + e], [x, y - 0.4, z + e], 0.14);
          strut(s, P.insulator, [x, y + 0.45, z + e * 1.0], [x, y + 0.45 + b.ins * 0.95, z + e * 1.9], b.r * 1.15, b.r * 0.8, 6);
          line.push([x, y + 0.45 + b.ins * 0.95, z + e * 1.9]);
        }
      } else if (kind === 'cb') {
        // 直立式斷路器：支柱礙子上方橫置斷路室
        const y = post(s, x, z, b, 1);
        strut(s, P.insulator, [x, y + 0.12, z - 0.8], [x, y + 0.12, z + 0.8], b.r * 1.2, b.r * 1.2, 6);
        line.push([x, y + 0.12, z - 0.8], [x, y + 0.12, z + 0.8]);
      } else {
        const y = post(s, x, z, b, kind === 'ct' ? 1.05 : 0.9, kind === 'ct' ? 0.55 : 0.1, 0.3);
        line.push([x, y, z]);
      }
    });
    // 設備之間的連線，最後上接出線
    line.push([x, beamY - neck, gates[gates.length - 1] - neck]);
    for (let k = 0; k + 1 < line.length; k++) {
      const l = Math.hypot(line[k + 1][2] - line[k][2], line[k + 1][1] - line[k][1]);
      if (k === 0 || l > 1.4) sagWire(s, line[k], line[k + 1], l * 0.05, 2, 0.03);
    }
  });
  // 控制箱與電纜溝
  for (const z of [zs[1], zs[zs.length - 2]]) boxAt(s, P.steel, hw * 0.55, z, 0.35, 0.28, 1.5);
}

function boxAt(s: YardSink, part: number, x: number, z: number, hw: number, hd: number, h: number, y0 = -0.3): void {
  box(s, part, part, part, 0.3, (a, b, y) => [a, y, b], x - hw, x + hw, z - hd, z + hd, y0, h, 0);
}

/** 簡化的間隔：門型架、母線與每相一排設備 */
function emitBayFar(s: YardSink, b: BaySpec, big: boolean): void {
  const [hw, hd] = [b.w / 2, b.d / 2];
  const gates = big ? [-hd + 1.2, 1.5, hd - 1.2] : [-hd + 0.9, hd - 0.9];
  for (const z of gates) {
    strut(s, P.steel, [-hw, -0.3, z], [-hw, b.h, z], big ? 0.42 : 0.3, big ? 0.22 : 0.16);
    strut(s, P.steel, [-hw, b.h * 0.92, z], [hw, b.h * 0.92, z], big ? 0.26 : 0.18);
  }
  const busY = b.stand + b.ins + (big ? 3.6 : 2.2);
  strut(s, P.busbar, [-hw, busY, -hd * 0.62], [hw, busY, -hd * 0.62], 0.16);
  for (const x of [-b.phase, 0, b.phase]) {
    const row = big ? [-hd * 0.3, hd * 0.42, hd * 0.62, hd * 0.8] : [-hd * 0.22, hd * 0.08, hd * 0.46, hd * 0.76];
    row.forEach((z, i) => strut(s, P.insulator, [x, 0, z], [x, b.stand + b.ins, z], 0.2, 0.2, 3, i % 2 ? 0.3 : 0.8));
    if (big) for (const z of [-hd * 0.08, hd * 0.2]) box(s, P.oilTank, P.oilTank, P.oilTank, 0.3, (p, q, y) => [p, y, q], x - 0.5, x + 0.5, z - 1.5, z + 1.5, 1.3, 2.5);
  }
}

/** 主變壓器：油箱、散熱片、儲油槽、套管與兩側防火牆。原點在中心地面 */
function emitTransformer(s: YardSink, it: Pick<YardItem, 'w' | 'd' | 'h'>, fine: boolean): void {
  const k = it.h / 7.5;
  const f: Frame = (a, b, y) => [a, y, b];
  const [hw, hd] = [it.w / 2, it.d / 2];
  // 防火牆與防油堤
  for (const e of [-1, 1]) box(s, P.concrete, P.concrete, P.concrete, 0.4, f, e * hw - 0.18, e * hw + 0.18, -hd, hd, -0.3, it.h * 0.86, 0);
  const [tw, td, th] = [2.9 * k, 1.5 * k, 3.6 * k];
  box(s, P.concrete, P.concrete, P.concrete, 0.4, f, -tw - 0.5, tw + 0.5, -td - 0.4, td + 0.4, -0.3, 0.45, 0);
  box(s, P.oilTank, P.oilTank, P.oilTank, 0.4, f, -tw, tw, -td, td, 0.4, 0.4 + th, 0);
  const top = 0.4 + th;
  // 散熱片：後側兩組
  for (const e of [-1, 1]) box(s, P.radiator, P.radiator, P.radiator, 0.4, f, e * tw * 0.52 - tw * 0.42, e * tw * 0.52 + tw * 0.42, td + 0.25, td + 1.55 * k + 0.25, 0.9 * k, top * 0.95, 0);
  strut(s, P.oilTank, [-tw * 0.75, top + 1.15 * k, td * 0.55], [tw * 0.75, top + 1.15 * k, td * 0.55], 0.5 * k, 0.5 * k, fine ? 10 : 6);
  if (!fine) {
    for (const x of [-1.5, 0, 1.5]) strut(s, P.insulator, [x * k, top, -td * 0.4], [x * k * 1.15, top + 2.4 * k, -td - 0.5 * k], 0.2 * k, 0.15 * k, 3);
    return;
  }
  for (const e of [-1, 1]) {
    box(s, P.steel, P.steel, -1, 0.4, f, e * tw * 0.7 - 0.08, e * tw * 0.7 + 0.08, td * 0.55 - 0.08, td * 0.55 + 0.08, top, top + 0.8 * k);
    strut(s, P.oilTank, [e * tw * 0.52, top * 0.88, td], [e * tw * 0.52, top * 0.88, td + 0.4], 0.14 * k);
  }
  // 高壓側三支長套管、低壓側三支短套管，及升高座
  for (const x of [-1.55, 0, 1.55]) {
    strut(s, P.oilTank, [x * k, top - 0.1, -td * 0.35], [x * k * 1.04, top + 0.55 * k, -td * 0.62], 0.27 * k, 0.27 * k, 8);
    strut(s, P.insulator, [x * k * 1.04, top + 0.55 * k, -td * 0.62], [x * k * 1.2, top + 2.7 * k, -td * 1.45], 0.19 * k, 0.12 * k, 8);
    strut(s, P.insulator, [x * k * 0.7, top, td * 0.05], [x * k * 0.7, top + 0.95 * k, td * 0.05], 0.13 * k, 0.1 * k, 6);
  }
  // 控制箱、爬梯與消防噴霧管
  boxAt(s, P.steel, -tw - 0.35, -td * 0.3, 0.3, 0.45, 2 * k, 0.4);
  for (const y of [th * 0.55, top + 0.5]) {
    for (const z of [-td - 0.8, td + 1.9 * k + 0.3]) strut(s, P.steel, [-hw + 0.3, y, z], [hw - 0.3, y, z], 0.05, 0.05, 4, 0.9);
  }
  for (const x of [-hw + 0.3, hw - 0.3]) for (const z of [-td - 0.8, td + 1.9 * k + 0.3]) strut(s, P.steel, [x, 0, z], [x, top + 0.5, z], 0.05);
}

/** 設備模型：kind 為 SiteKind 的設備種類；大型變壓器與小型以縮放區分 */
export function emitEquipment(s: YardSink, kind: number, fine: boolean): void {
  const bay = BAYS[kind];
  if (!bay) emitTransformer(s, { w: 12, d: 9, h: 7.5 }, fine);
  else if (fine) emitBay(s, bay, kind === SiteKind.bay345);
  else emitBayFar(s, bay, kind === SiteKind.bay345);
}

/** 設備模型的原始尺寸 [寬, 深, 高]，實例依資料的尺寸縮放 */
export function equipmentSize(kind: number): readonly [number, number, number] {
  const b = BAYS[kind];
  return b ? [b.w, b.d, b.h] : [12, 9, 7.5];
}
