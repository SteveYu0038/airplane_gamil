import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { YardPart, box, emitYard, face, fineOf, frameOf, wall, yardRand, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { PlantKind } from '../power/plantData';
import { emitSite } from '../power/siteMesh';
import { FacilityKind } from './facilityData';
import { insideRing } from './facilityIndex';

/**
 * 大型建物的立體結構（純函式，可單元測試）。量體取自實際輪廓，樓梯間、屋頂設備、拱形屋頂等依各類建物的常見形式設定。
 * 外牆的窗、走廊、招牌與浪板由著色器計算（yardMaterial.ts）。
 */

const P = YardPart;
/** 建物往地下延伸的深度（m） */
const FOUNDATION_M = 1.5;
const PARAPET_M = 0.9;

/** 平屋頂：u、v 為沿長短邊的距離 */
function flatTop(s: YardSink, part: number, it: YardItem, f: Frame, a0: number, a1: number, b0: number, b1: number, y: number): void {
  face(s, part, it.seed, [f(a0, b1, y), f(a1, b1, y), f(a1, b0, y), f(a0, b0, y)], [0, b1 - b0, a1 - a0, b1 - b0, a1 - a0, 0, 0, 0], [a1 - a0, b1 - b0]);
}

/** 有女兒牆的方形量體 */
function block(s: YardSink, side: number, end: number, roof: number, it: YardItem, f: Frame, a0: number, a1: number, b0: number, b1: number, y0: number, y1: number): void {
  box(s, side, end, -1, it.seed, f, a0, a1, b0, b1, y0, y1 + PARAPET_M, it.y);
  flatTop(s, roof, it, f, a0, a1, b0, b1, y1);
}

/** 屋頂設備：依屋頂大小排成格狀，隨機缺格；inside 判斷位置是否在屋頂上 */
function rooftop(s: YardSink, it: YardItem, f: Frame, y: number, hw: number, hd: number, pitch: number, size: readonly [number, number, number], share: number, inside: (a: number, b: number) => boolean = () => true): void {
  const [na, nb] = [Math.min(8, Math.floor((hw * 2 - 4) / pitch)), Math.min(5, Math.floor((hd * 2 - 4) / (pitch * 0.8)))];
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < nb; j++) {
      const k = 50 + i * 7 + j * 31;
      if (yardRand(it.seed, k) > share) continue;
      const [a, b] = [(i - (na - 1) / 2) * pitch, (j - (nb - 1) / 2) * pitch * 0.8];
      const g = 0.7 + 0.6 * yardRand(it.seed, k + 1);
      const [w, d, h] = [(size[0] / 2) * g, size[1] / 2, size[2] * (0.75 + 0.5 * yardRand(it.seed, k + 2))];
      if (![[-w, -d], [w, -d], [w, d], [-w, d]].every(([p, q]) => inside(a + p, b + q))) continue;
      box(s, P.duct, P.duct, P.steel, it.seed, f, a - w, a + w, b - d, b + d, y - 0.05, y + h);
    }
  }
}

/** 進深超過此值的校舍視為圍著中庭的口字形配置（m）；單排教室加走廊約 10 m */
const COURTYARD_M = 23;
const WING_M = 9.5;

/** 校舍：一側為開放走廊、一側為教室窗戶；兩端或中段有凸出屋頂的樓梯間 */
function emitSchool(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  const [y0, y1] = [it.y - FOUNDATION_M, top + PARAPET_M];
  if (it.d > COURTYARD_M) {
    emitCourtyard(s, it, f);
    return;
  }
  const flip = yardRand(it.seed, 1) < 0.5;
  wall(s, flip ? P.schoolWall : P.schoolFront, it.seed, f, -hw, -hd, hw, -hd, y0, y1, it.y);
  wall(s, P.schoolEnd, it.seed, f, hw, -hd, hw, hd, y0, y1, it.y);
  wall(s, flip ? P.schoolFront : P.schoolWall, it.seed, f, hw, hd, -hw, hd, y0, y1, it.y);
  wall(s, P.schoolEnd, it.seed, f, -hw, hd, -hw, -hd, y0, y1, it.y);
  flatTop(s, P.flatRoof, it, f, -hw, hw, -hd, hd, top);
  if (it.w < 14) return;
  // 樓梯間略凸出外牆並高出屋頂
  const at = it.w > 44 ? [-hw + 5, hw - 5] : [(yardRand(it.seed, 2) < 0.5 ? -1 : 1) * (hw - 4.5)];
  for (const a of at) block(s, P.schoolEnd, P.schoolEnd, P.flatRoof, it, f, a - 2.4, a + 2.4, -hd - 0.35, hd + 0.35, y0, top + 2.4);
  // 屋頂水塔
  const d = fineOf(s);
  for (const a of at) box(d, P.steel, P.steel, P.steel, it.seed, f, a - 0.9, a + 0.9, -0.9, 0.9, top + 3.2, top + 5);
}

/** 口字形校舍：外側為教室窗戶，朝中庭的一側為開放走廊，對角兩處樓梯間 */
function emitCourtyard(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  const [y0, y1] = [it.y - FOUNDATION_M, top + PARAPET_M];
  const [iw, id] = [hw - WING_M, hd - WING_M];
  const outer: ReadonlyArray<readonly [number, number]> = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  const inner: ReadonlyArray<readonly [number, number]> = [[-iw, -id], [iw, -id], [iw, id], [-iw, id]];
  for (let i = 0; i < 4; i++) {
    const [p, q] = [outer[i], outer[(i + 1) % 4]];
    wall(s, P.schoolWall, it.seed, f, p[0], p[1], q[0], q[1], y0, y1, it.y);
    const [a, b] = [inner[(i + 1) % 4], inner[i]];
    wall(s, P.schoolFront, it.seed, f, a[0], a[1], b[0], b[1], y0, y1, it.y);
  }
  flatTop(s, P.flatRoof, it, f, -hw, hw, -hd, -id, top);
  flatTop(s, P.flatRoof, it, f, -hw, hw, id, hd, top);
  flatTop(s, P.flatRoof, it, f, -hw, -iw, -id, id, top);
  flatTop(s, P.flatRoof, it, f, iw, hw, -id, id, top);
  const k = yardRand(it.seed, 1) < 0.5 ? 1 : -1;
  for (const e of [-1, 1]) {
    const [a, b] = [e * (hw - WING_M / 2), e * k * (hd - WING_M / 2)];
    block(s, P.schoolEnd, P.schoolEnd, P.flatRoof, it, f, a - 2.6, a + 2.6, b - 2.6, b + 2.6, top - 0.1, top + 2.6);
  }
}

/** 醫院、辦公樓與公家機關：大型者為裙樓加主樓，屋頂有機房與冷卻水塔 */
function emitOffice(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, top, y0] = [it.w / 2, it.d / 2, it.y + it.h, it.y - FOUNDATION_M];
  let [tw, td, ta] = [hw, hd, 0];
  if (it.h > 22 && it.w * it.d > 700) {
    const base = it.y + Math.min(12.5, it.h * 0.42);
    block(s, P.officeWall, P.officeWall, P.flatRoof, it, f, -hw, hw, -hd, hd, y0, base);
    [tw, td] = [hw * (0.62 + 0.2 * yardRand(it.seed, 3)), hd * (0.62 + 0.24 * yardRand(it.seed, 4))];
    ta = (yardRand(it.seed, 5) - 0.5) * (hw - tw) * 1.6;
    block(s, P.officeWall, P.officeWall, P.flatRoof, it, (a, b, y) => f(a + ta, b, y), -tw, tw, -td, td, base, top);
    // 裙樓屋頂的空調主機，避開主樓
    rooftop(fineOf(s), it, f, base, hw, hd, 7.5, [3, 2.2, 2], 0.4, (a, b) => Math.abs(a - ta) > tw + 1 || Math.abs(b) > td + 1);
  } else block(s, P.officeWall, P.officeWall, P.flatRoof, it, f, -hw, hw, -hd, hd, y0, top);
  const g: Frame = (a, b, y) => f(a + ta, b, y);
  if (tw > 5 && td > 4) {
    const [w, d] = [Math.min(4.5, tw * 0.4), Math.min(3.4, td * 0.45)];
    const a = (yardRand(it.seed, 6) - 0.5) * (tw - w);
    block(s, P.concrete, P.concrete, P.flatRoof, it, g, a - w, a + w, -d, d, top - 0.1, top + 3.4);
    rooftop(fineOf(s), it, g, top, tw, td, 5.5, [2.6, 2, 2], 0.35, (p, q) => Math.abs(p - a) > w + 0.4 || Math.abs(q) > d + 0.4);
  }
  // 高樓屋頂停機坪
  if (it.h > 28 && tw > 11 && td > 9 && yardRand(it.seed, 7) < 0.45) {
    const [a, r] = [tw - 8, 6.5];
    box(s, P.steel, P.steel, P.helipad, it.seed, g, a - r, a + r, -r, r, top + 3.6, top + 4.2);
  }
}

/** 科技廠：整面金屬板的大型量體，屋頂成排的空調箱、洗滌塔與管架 */
function emitFab(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  block(s, P.fabWall, P.fabWall, P.deckRoof, it, f, -hw, hw, -hd, hd, it.y - FOUNDATION_M, top);
  rooftop(s, it, f, top, hw, hd * 0.8, 13, [8, 4.5, 3.6], 0.62);
  if (it.w > 40) box(fineOf(s), P.frame, P.frame, P.steel, it.seed, f, -hw + 3, hw - 3, hd - 4.4, hd - 2, top - 0.05, top + 2.6);
  // 廠房一端的辦公棟
  if (it.w > 34 && it.d > 22) {
    const [side, w] = [yardRand(it.seed, 8) < 0.5 ? 1 : -1, 8];
    const [a0, a1] = side > 0 ? [hw - 0.2, hw + w] : [-hw - w, -hw + 0.2];
    block(s, P.officeWall, P.officeWall, P.flatRoof, it, f, a0, a1, -hd * 0.6, hd * 0.6, it.y - FOUNDATION_M, it.y + it.h * 0.72);
  }
}

/** 量販店與賣場：少窗的大量體、色帶招牌與屋頂空調 */
function emitRetail(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  block(s, P.retailWall, P.retailWall, P.deckRoof, it, f, -hw, hw, -hd, hd, it.y - FOUNDATION_M, top);
  rooftop(fineOf(s), it, f, top, hw, hd, 8.5, [3.4, 2.4, 2], 0.4);
}

/** 體育館、禮堂：拱形金屬屋頂 */
function emitHall(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, y0] = [it.w / 2, it.d / 2, it.y - FOUNDATION_M];
  const rise = Math.min(it.h * 0.34, it.d * 0.17);
  const eave = it.y + it.h - rise;
  wall(s, P.hallPanel, it.seed, f, -hw, -hd, hw, -hd, y0, eave, it.y);
  wall(s, P.hallPanel, it.seed, f, hw, hd, -hw, hd, y0, eave, it.y);
  arch(s, P.metalRoof, P.hallPanel, it, f, -hw, hw, -hd, hd, y0, eave, rise, 10, 0.7);
}

/** 沿長邊的拱形屋頂與兩端山牆 */
function arch(s: YardSink, roof: number, end: number, it: YardItem, f: Frame, a0: number, a1: number, b0: number, b1: number, y0: number, eave: number, rise: number, n: number, over: number): void {
  const [m, half] = [(b0 + b1) / 2, (b1 - b0) / 2];
  const o = f(0, 0, 0);
  // 圓弧：半徑由弦長與拱高決定
  const r = (half * half + rise * rise) / (2 * rise);
  const t1 = Math.asin(Math.min(1, half / r));
  const at = (k: number): { b: number; y: number; t: number } => {
    const t = -t1 + (k / n) * 2 * t1;
    return { b: m + Math.sin(t) * r, y: eave + Math.cos(t) * r - (r - rise), t };
  };
  const normal = (t: number): P3 => {
    const p = f(0, Math.sin(t), 0);
    return [p[0] - o[0], Math.cos(t), p[2] - o[2]];
  };
  const [L, S] = [a1 - a0 + over * 2, r * t1 * 2];
  for (let k = 0; k < n; k++) {
    const [p, q] = [at(k), at(k + 1)];
    const [u, v] = [(k / n) * S, ((k + 1) / n) * S];
    face(s, roof, it.seed, [f(a1 + over, p.b, p.y), f(a0 - over, p.b, p.y), f(a0 - over, q.b, q.y), f(a1 + over, q.b, q.y)], [L, u, 0, u, 0, v, L, v], [L, S], [normal(p.t), normal(p.t), normal(q.t), normal(q.t)]);
  }
  for (const a of [a1, a0]) {
    const pts: Array<[number, number]> = [[b1, y0], [b0, y0], ...Array.from({ length: n + 1 }, (_, k): [number, number] => [at(k).b, at(k).y])];
    if (a === a0) pts.reverse();
    face(s, end, it.seed, pts.map(([b, y]) => f(a, b, y)), pts.flatMap(([b, y]) => [a === a1 ? b - b0 : b1 - b, y - it.y]), [b1 - b0, eave - it.y]);
  }
}

/** 溫室：連棟的拱形塑膠膜屋頂 */
function emitGreenhouse(s: YardSink, it: YardItem, f: Frame): void {
  const [hw, hd, y0] = [it.w / 2, it.d / 2, it.y - FOUNDATION_M];
  const bays = Math.max(1, Math.round(it.d / 6.5));
  const span = it.d / bays;
  const eave = it.y + it.h * 0.64;
  wall(s, P.greenhouse, it.seed, f, -hw, -hd, hw, -hd, y0, eave, it.y);
  wall(s, P.greenhouse, it.seed, f, hw, hd, -hw, hd, y0, eave, it.y);
  for (let i = 0; i < bays; i++) arch(s, P.greenhouse, P.greenhouse, it, f, -hw, hw, -hd + i * span, -hd + (i + 1) * span, y0, eave, it.h * 0.36, 4, 0);
}

/** 不規則輪廓的溫室：依最長邊的方向分成多棟，每棟長度取中線在輪廓內的最長一段 */
function emitGreenhouseRing(s: YardSink, it: YardItem, f: Frame): void {
  const ring = it.ring!;
  const n = ring.length / 2;
  let [long, c, d] = [0, 1, 0];
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [ex, ez] = [ring[i * 2] - ring[j * 2], ring[i * 2 + 1] - ring[j * 2 + 1]];
    const l = Math.hypot(ex, ez);
    if (l > long) [long, c, d] = [l, ex / l, ez / l];
  }
  const g: Frame = (a, b, y) => f(a * c - b * d, a * d + b * c, y);
  const pts = Array.from({ length: n }, (_, i) => [ring[i * 2] * c + ring[i * 2 + 1] * d, ring[i * 2 + 1] * c - ring[i * 2] * d]);
  const [b0, b1] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  const bays = Math.max(1, Math.round((b1 - b0) / 6.5));
  const span = (b1 - b0) / bays;
  const [y0, eave] = [it.y - FOUNDATION_M, it.y + it.h * 0.64];
  for (let i = 0; i < bays; i++) {
    const b = b0 + (i + 0.5) * span;
    const cut: number[] = [];
    for (let k = 0, j = n - 1; k < n; j = k++) if (pts[k][1] > b !== pts[j][1] > b) cut.push(pts[j][0] + ((pts[k][0] - pts[j][0]) * (b - pts[j][1])) / (pts[k][1] - pts[j][1]));
    cut.sort((p, q) => p - q);
    let best: [number, number] = [0, 0];
    for (let k = 0; k + 1 < cut.length; k += 2) if (cut[k + 1] - cut[k] > best[1] - best[0]) best = [cut[k], cut[k + 1]];
    if (best[1] - best[0] < 5) continue;
    wall(s, P.greenhouse, it.seed, g, best[0], b - span / 2, best[1], b - span / 2, y0, eave, it.y);
    wall(s, P.greenhouse, it.seed, g, best[1], b + span / 2, best[0], b + span / 2, y0, eave, it.y);
    arch(s, P.greenhouse, P.greenhouse, it, g, best[0], best[1], b - span / 2, b + span / 2, y0, eave, it.h * 0.36, 4, 0);
  }
}

const RING_PARTS: Record<number, readonly [wall: number, roof: number]> = {
  [FacilityKind.fab]: [P.fabWall, P.deckRoof],
  [FacilityKind.office]: [P.officeWall, P.flatRoof],
  [FacilityKind.retail]: [P.retailWall, P.deckRoof],
  [FacilityKind.hall]: [P.hallPanel, P.metalRoof],
  [FacilityKind.school]: [P.schoolWall, P.flatRoof],
};

/** 保留實際輪廓的平屋頂建物 */
function emitRing(s: YardSink, it: YardItem, f: Frame): void {
  const ring = it.ring!;
  const n = ring.length / 2;
  const [side, roof] = RING_PARTS[it.kind];
  const top = it.y + it.h;
  const at = (i: number): [number, number] => [ring[(i % n) * 2], ring[(i % n) * 2 + 1]];
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  for (let i = 0; i < n; i++) {
    const [p, q] = area > 0 ? [at(i), at(i + 1)] : [at(i + 1), at(i)];
    let part = side;
    if (it.kind === FacilityKind.school) {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      // 朝向中庭的一側為開放走廊，短邊為山牆
      const out = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
      part = l < 11 ? P.schoolEnd : m[0] * out[0] + m[1] * out[1] < 0 ? P.schoolFront : P.schoolWall;
    }
    wall(s, part, it.seed, f, p[0], p[1], q[0], q[1], it.y - FOUNDATION_M, top + PARAPET_M, it.y);
  }
  const contour = Array.from({ length: n }, (_, i) => new THREE.Vector2(...at(i)));
  const base = s.pos.length / 3;
  for (const c of contour) {
    s.pos.push(...f(c.x, c.y, top));
    s.normal.push(0, 1, 0);
    s.info.push(roof, c.x + it.w / 2, c.y + it.d / 2, it.seed);
    s.dim.push(it.w, it.d);
  }
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const [a, b, c] = t.map((k) => contour[k]);
    const flip = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
    s.index.push(base + t[0], base + t[flip ? 2 : 1], base + t[flip ? 1 : 2]);
  }
  const inside = (a: number, b: number) => insideRing(ring, a, b);
  if (it.kind === FacilityKind.fab) rooftop(s, it, f, top, it.w / 2, it.d / 2, 13, [8, 4.5, 3.6], 0.6, inside);
  else if (it.kind === FacilityKind.office || it.kind === FacilityKind.retail) rooftop(fineOf(s), it, f, top, it.w / 2, it.d / 2, 7, [3, 2.4, 2.2], 0.4, inside);
  else if (it.kind === FacilityKind.school) rooftop(s, it, f, top, it.w / 2, it.d / 2, 11, [4.4, 4, 2.8], 0.45, inside);
}

const RECT: Record<number, (s: YardSink, it: YardItem, f: Frame) => void> = {
  [FacilityKind.fab]: emitFab,
  [FacilityKind.school]: emitSchool,
  [FacilityKind.office]: emitOffice,
  [FacilityKind.retail]: emitRetail,
  [FacilityKind.hall]: emitHall,
  [FacilityKind.greenhouse]: emitGreenhouse,
};

/** 依種類產生一棟；座標相對 (ox, oz) */
export function emitFacility(s: YardSink, it: YardItem, ox: number, oz: number): void {
  if (it.kind === PlantKind.pad) emitSite(s, it, ox, oz);
  else if (it.kind === FacilityKind.shed) emitYard(s, it, ox, oz);
  else if (it.ring && it.kind === FacilityKind.greenhouse) emitGreenhouseRing(s, it, frameOf(it, ox, oz));
  else (it.ring ? emitRing : RECT[it.kind])(s, it, frameOf(it, ox, oz));
}
