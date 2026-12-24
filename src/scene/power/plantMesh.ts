import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { YardPart, box, emitYard, face, fineOf, frameOf, wall, yardRand, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { PlantKind, isStack } from './plantData';
import { emitSite, strut } from './siteMesh';

/**
 * 發電廠的立體結構（純函式，可單元測試）：煙囪、鍋爐房、汽機房、圓頂煤倉、圍阻體、集塵設備、廢熱回收鍋爐與輸煤廊道。
 * 外形依一般常見形式設定，牆面、色帶、鋼構與板縫由著色器計算；不是實際廠房的量測模型。
 */

const P = YardPart;
/** 建物往地下延伸的深度（m） */
const FOOT_M = 1.5;

/** 旋轉體：profile 為由下往上的 [半徑, 離地高度]；法線平滑 */
export function lathe(s: YardSink, part: number, it: YardItem, f: Frame, profile: ReadonlyArray<readonly [number, number]>, n: number, a = 0, b = 0): void {
  const o = f(0, 0, 0);
  const R = Math.max(...profile.map((p) => p[0]));
  const H = profile[profile.length - 1][1];
  const arc = (Math.PI * 2 * R) / n;
  const dir = (k: number): readonly [number, number] => [Math.cos((k / n) * Math.PI * 2), Math.sin((k / n) * Math.PI * 2)];
  // 各圈的坡度：取上下兩段的平均
  const slope = profile.map((_, i) => {
    const [p, q] = [profile[Math.max(0, i - 1)], profile[Math.min(profile.length - 1, i + 1)]];
    const [dr, dy] = [q[0] - p[0], q[1] - p[1]];
    const l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l] as const;
  });
  const base = s.pos.length / 3;
  profile.forEach(([r, y], i) => {
    for (let k = 0; k <= n; k++) {
      const [c, z] = dir(k);
      s.pos.push(...f(a + c * r, b + z * r, it.y + y));
      const m = f(c, z, 0);
      s.normal.push((m[0] - o[0]) * slope[i][0], slope[i][1], (m[2] - o[2]) * slope[i][0]);
      s.info.push(part, arc * k, y, it.seed);
      s.dim.push(arc * n, H);
      if (i + 1 < profile.length && k < n) {
        const v = base + i * (n + 1) + k;
        s.index.push(v, v + n + 1, v + 1, v + 1, v + n + 1, v + n + 2);
      }
    }
  });
}

/** 水平圓盤，朝上 */
export function disk(s: YardSink, part: number, it: YardItem, f: Frame, r: number, y: number, n: number, a = 0, b = 0): void {
  const pts = Array.from({ length: n }, (_, k): P3 => f(a + Math.cos((-k / n) * Math.PI * 2) * r, b + Math.sin((-k / n) * Math.PI * 2) * r, it.y + y));
  face(s, part, it.seed, pts, pts.flatMap(() => [0, y]), [r * 2, y]);
}

/** 環狀檢修平台與欄杆 */
function platform(s: YardSink, it: YardItem, f: Frame, r: number, y: number, n: number, w = 1.2): void {
  const at = (k: number, rr: number, yy: number): P3 => f(Math.cos((k / n) * Math.PI * 2) * rr, Math.sin((k / n) * Math.PI * 2) * rr, it.y + yy);
  const flat = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < n; k++) {
    face(s, P.steel, it.seed, [at(k + 1, r, y), at(k + 1, r + w, y), at(k, r + w, y), at(k, r, y)], flat, [1, 1]);
    face(s, P.steel, it.seed, [at(k + 1, r + w, y - 0.3), at(k, r + w, y - 0.3), at(k, r + w, y), at(k + 1, r + w, y)], flat, [1, 1]);
    face(s, P.steel, it.seed, [at(k + 1, r + w, y + 0.95), at(k, r + w, y + 0.95), at(k, r + w, y + 1.1), at(k + 1, r + w, y + 1.1)], flat, [1, 1]);
  }
}

/** 煙囪在高度比例 t 處的半徑：下段較快收細 */
export const stackRadius = (it: Pick<YardItem, 'w' | 'd'>, t: number): number => it.d / 2 + ((it.w - it.d) / 2) * (1 - t) ** 1.7;

/** 煙囪障礙燈的高度比例：頂端與每約 45 公尺一層 */
export function stackLights(h: number): number[] {
  const n = Math.max(1, Math.round(h / 60));
  return Array.from({ length: n }, (_, i) => (i + 1) / n);
}

function emitStack(s: YardSink, it: YardItem, f: Frame): void {
  const d = fineOf(s);
  if (it.kind === PlantKind.stackSteel) {
    const [r, h] = [it.w / 2, it.h];
    lathe(s, P.steelStack, it, f, [[r * 1.5, -FOOT_M], [r * 1.5, 0], [r, 5], [r, h]], 14);
    disk(s, P.soot, it, f, r * 0.98, h - 0.6, 10);
    for (const t of [0.55, 0.93]) platform(d, it, f, r, h * t, 12, 1.0);
    // 爬梯
    box(d, P.steel, P.steel, -1, it.seed, f, r, r + 0.45, -0.3, 0.3, it.y, it.y + h * 0.93);
    return;
  }
  const part = { [PlantKind.stackBand]: P.stackBand, [PlantKind.stackColor]: P.stackColor, [PlantKind.stackGiraffe]: P.stackGiraffe }[it.kind] ?? P.stack;
  const steps = 8;
  const n = it.w > 9 ? 32 : 20;
  lathe(s, part, it, f, [[it.w / 2 + 0.05, -FOOT_M], ...Array.from({ length: steps + 1 }, (_, k): [number, number] => [stackRadius(it, k / steps), (k / steps) * it.h])], n);
  // 頂蓋低於外緣，露出筒口；大型煙囪為兩支內筒
  const top = it.d / 2;
  disk(s, P.soot, it, f, top * 0.97, it.h - 0.8, 20);
  if (it.w > 9) {
    for (const e of [-1, 1]) {
      lathe(s, P.steelStack, it, f, [[top * 0.4, it.h - 0.8], [top * 0.4, it.h + 3.2]], 16, e * top * 0.47);
      disk(s, P.soot, it, f, top * 0.38, it.h + 2.9, 12, e * top * 0.47);
    }
  }
  for (const t of stackLights(it.h)) platform(d, it, f, stackRadius(it, t === 1 ? 0.985 : t), it.h * (t === 1 ? 0.985 : t), 24);
  const r = it.w / 2;
  box(s, P.concrete, P.concrete, P.concrete, it.seed, f, -r * 0.35, r * 0.35, -r - 2, -r * 0.6, it.y - FOOT_M, it.y + 6, it.y);
}

/** 沿矩形四邊的欄杆：扶手一條、立柱以薄片表示 */
function handrail(s: YardSink, it: YardItem, f: Frame, a0: number, a1: number, b0: number, b1: number, y: number): void {
  for (const h of [0.55, 1.1]) box(s, P.steel, P.steel, -1, it.seed, f, a0, a1, b0, b1, y + h - 0.06, y + h);
}

/** 樓板與柱：露天鋼構，看得穿 */
function openFrame(s: YardSink, it: YardItem, f: Frame, a0: number, a1: number, b0: number, b1: number, y0: number, y1: number, floor: number, bay: number): void {
  const [na, nb] = [Math.max(1, Math.round((a1 - a0) / bay)), Math.max(1, Math.round((b1 - b0) / bay))];
  for (let i = 0; i <= na; i++) {
    for (let k = 0; k <= nb; k++) {
      if (i > 0 && i < na && k > 0 && k < nb) continue;
      const [a, b] = [a0 + ((a1 - a0) * i) / na, b0 + ((b1 - b0) * k) / nb];
      strut(s, P.steel, f(a, b, y0), f(a, b, y1), 0.32);
    }
  }
  const floors = Math.max(1, Math.round((y1 - y0) / floor));
  for (let k = 1; k <= floors; k++) {
    const y = y0 + ((y1 - y0) * k) / floors;
    box(s, P.steel, P.steel, P.steel, it.seed, f, a0, a1, b0, b1, y - 0.28, y, y);
  }
}

/** 有頂面的量體 */
function block(s: YardSink, side: number, it: YardItem, f: Frame, a0: number, a1: number, b0: number, b1: number, y0: number, y1: number): void {
  box(s, side, side, -1, it.seed, f, a0, a1, b0, b1, it.y + y0, it.y + y1, it.y);
  face(s, P.flatRoof, it.seed, [f(a0, b1, it.y + y1), f(a1, b1, it.y + y1), f(a1, b0, it.y + y1), f(a0, b0, it.y + y1)], [0, b1 - b0, a1 - a0, b1 - b0, a1 - a0, 0, 0, 0], [a1 - a0, b1 - b0]);
}

/** 鍋爐房：下段露天鋼構、中段包覆的爐體、頂部機械層，旁有樓梯塔與粗大的煙風道 */
function emitBoiler(s: YardSink, it: YardItem, f: Frame): void {
  const d = fineOf(s);
  const [hw, hd, h] = [it.w / 2, it.d / 2, it.h];
  const skirt = h * 0.2;
  // 下段：較深的內牆與外圍鋼柱
  block(s, P.frame, it, f, -hw * 0.9, hw * 0.9, -hd * 0.9, hd * 0.9, -FOOT_M, skirt);
  openFrame(d, it, f, -hw, hw, -hd, hd, it.y - 0.3, it.y + skirt, skirt / 2, 8);
  block(s, P.cladding, it, f, -hw, hw, -hd, hd, skirt, h * 0.88);
  face(s, P.steel, it.seed, [f(-hw, -hd, it.y + skirt), f(hw, -hd, it.y + skirt), f(hw, hd, it.y + skirt), f(-hw, hd, it.y + skirt)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
  // 頂部機械層與屋頂設備
  const e = yardRand(it.seed, 1) < 0.5 ? 1 : -1;
  const [pa0, pa1] = [Math.min(-hw * 0.72 * e, hw * 0.5 * e), Math.max(-hw * 0.72 * e, hw * 0.5 * e)];
  block(s, P.cladding, it, f, pa0, pa1, -hd * 0.7, hd * 0.7, h * 0.88 - 0.1, h);
  handrail(d, it, f, -hw + 0.3, hw - 0.3, -hd + 0.3, hd - 0.3, it.y + h * 0.88);
  handrail(d, it, f, pa0 + 0.3, pa1 - 0.3, -hd * 0.7 + 0.3, hd * 0.7 - 0.3, it.y + h);
  for (let k = 0; k < 4; k++) {
    const [a, b] = [pa0 + ((k + 0.5) / 4) * (pa1 - pa0), (k % 2 ? 0.35 : -0.35) * hd];
    // 安全閥排汽管與消音器
    lathe(d, P.steelStack, it, f, [[0.55, h - 0.1], [0.55, h + 2.4], [0.28, h + 2.7], [0.28, h + 5]], 8, a, b);
  }
  // 樓梯塔：兩個對角
  for (const [ca, cb] of [[hw + 1.9, hd * 0.55], [-hw - 1.9, -hd * 0.55]]) {
    openFrame(d, it, f, ca - 1.9, ca + 1.9, cb - 2.2, cb + 2.2, it.y - 0.3, it.y + h * 0.9, 3.4, 5);
    block(s, P.frame, it, f, ca - 1.2, ca + 1.2, cb - 1.5, cb + 1.5, -FOOT_M, h * 0.88);
  }
  // 煙風道：沿側牆往下折
  if (hd > 6) {
    for (const g of [-0.45, 0.45]) {
      const a = g * it.w;
      const w = Math.min(3.4, it.w * 0.11);
      for (const side of [-1, 1]) {
        const [b0, b1] = side > 0 ? [hd, hd + 3] : [-hd - 3, -hd];
        box(s, P.duct, P.duct, P.duct, it.seed, f, a - w, a + w, b0, b1, it.y + h * 0.26, it.y + h * 0.58, it.y);
      }
    }
  }
}

/** 汽機房：長條形廠房，屋頂有連續的通風脊；輪廓不規則者依多邊形立牆、平屋頂 */
function emitTurbineHall(s: YardSink, it: YardItem, f: Frame): void {
  if (it.ring) return emitPrism(s, P.cladding, it, f);
  const d = fineOf(s);
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  const rise = Math.min(1.8, hd * 0.12);
  const eave = top - rise;
  wall(s, P.cladding, it.seed, f, -hw, -hd, hw, -hd, it.y - FOOT_M, eave, it.y);
  wall(s, P.cladding, it.seed, f, hw, hd, -hw, hd, it.y - FOOT_M, eave, it.y);
  for (const e of [1, -1]) {
    const pts: P3[] = [f(e * hw, hd, it.y - FOOT_M), f(e * hw, -hd, it.y - FOOT_M), f(e * hw, -hd, eave), f(e * hw, 0, top), f(e * hw, hd, eave)];
    const uv = [it.d, -FOOT_M, 0, -FOOT_M, 0, eave - it.y, hd, it.h, it.d, eave - it.y];
    if (e > 0) face(s, P.cladding, it.seed, pts, uv, [it.d, eave - it.y]);
    else face(s, P.cladding, it.seed, [...pts].reverse(), [it.d, eave - it.y, hd, it.h, 0, eave - it.y, 0, -FOOT_M, it.d, -FOOT_M], [it.d, eave - it.y]);
  }
  const l = Math.hypot(hd, rise);
  face(s, P.metalRoof, it.seed, [f(hw, -hd, eave), f(-hw, -hd, eave), f(-hw, 0, top), f(hw, 0, top)], [it.w, l, 0, l, 0, 0, it.w, 0], [it.w, l]);
  face(s, P.metalRoof, it.seed, [f(-hw, hd, eave), f(hw, hd, eave), f(hw, 0, top), f(-hw, 0, top)], [0, l, it.w, l, it.w, 0, 0, 0], [it.w, l]);
  if (it.w > 24) box(s, P.frame, P.frame, P.metalRoof, it.seed, f, -hw * 0.94, hw * 0.94, -1.6, 1.6, top - 0.4, top + 1.9);
  // 屋頂抽風機
  const n = Math.min(16, Math.floor(it.w / 9));
  for (let k = 0; k < n; k++) for (const e of [-0.55, 0.55]) lathe(d, P.steelStack, it, f, [[0.8, it.h - rise * 0.6 - 0.4], [0.8, it.h + 0.9], [1.15, it.h + 1.0], [1.15, it.h + 1.5], [0.2, it.h + 1.9]], 8, -hw + ((k + 0.5) / n) * it.w, e * hd);
}

/** 多邊形平屋頂量體 */
function emitPrism(s: YardSink, part: number, it: YardItem, f: Frame): void {
  const ring = it.ring!;
  const n = ring.length / 2;
  const top = it.y + it.h;
  const at = (i: number): [number, number] => [ring[(i % n) * 2], ring[(i % n) * 2 + 1]];
  let area = 0;
  for (let i = 0; i < n; i++) area += at(i)[0] * at(i + 1)[1] - at(i + 1)[0] * at(i)[1];
  for (let i = 0; i < n; i++) {
    const [p, q] = area > 0 ? [at(i), at(i + 1)] : [at(i + 1), at(i)];
    wall(s, part, it.seed, f, p[0], p[1], q[0], q[1], it.y - FOOT_M, top + 0.8, it.y);
  }
  const contour = Array.from({ length: n }, (_, i) => new THREE.Vector2(...at(i)));
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const [a, b, c] = t.map((k) => contour[k]);
    const flip = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
    const v = flip ? [a, c, b] : [a, b, c];
    face(s, P.flatRoof, it.seed, v.map((q) => f(q.x, q.y, top)), v.flatMap((q) => [q.x, q.y]), [it.w, it.d]);
  }
}

/** 圓頂煤倉：矮牆與鋼構穹頂 */
function emitDome(s: YardSink, it: YardItem, f: Frame): void {
  const [r, h] = [it.w / 2, it.h];
  const base = h * 0.16;
  const arc = Array.from({ length: 9 }, (_, k): [number, number] => {
    const t = (k / 9) * (Math.PI / 2);
    return [Math.cos(t) * r, base + Math.sin(t) * (h - base)];
  });
  lathe(s, P.concrete, it, f, [[r * 1.015, -FOOT_M], [r * 1.015, base]], 48);
  lathe(s, P.domeShell, it, f, [...arc, [r * 0.06, h]], 48);
  // 頂部通風塔與輸煤棧橋入口
  lathe(s, P.cladding, it, f, [[r * 0.13, h * 0.97], [r * 0.13, h + 3], [0.1, h + 4.6]], 16);
  platform(fineOf(s), it, f, r * 1.0, base, 48, 1.0);
}

/** 圍阻體：圓筒、半球頂、三道扶壁 */
function emitContainment(s: YardSink, it: YardItem, f: Frame): void {
  const r = it.w / 2;
  const spring = it.h - r * 0.82;
  const cap = Array.from({ length: 8 }, (_, k): [number, number] => {
    const t = (k / 8) * (Math.PI / 2);
    return [Math.cos(t) * r, spring + Math.sin(t) * (it.h - spring)];
  });
  lathe(s, P.containment, it, f, [[r, -FOOT_M], ...cap, [0.1, it.h]], 40);
  for (let k = 0; k < 3; k++) {
    const t = it.seed * 6.28 + (k / 3) * Math.PI * 2;
    const [c, n] = [Math.cos(t), Math.sin(t)];
    const g: Frame = (a, b, y) => f(a * c - b * n, a * n + b * c, y);
    box(s, P.containment, P.containment, P.concrete, it.seed, g, r - 0.4, r + 0.9, -1.6, 1.6, it.y - FOOT_M, it.y + spring, it.y);
  }
  platform(fineOf(s), it, f, r, spring, 32, 0.9);
}

/** 集塵與脫硫設備：架高的箱體、下方成排集灰斗、頂部整流變壓器 */
function emitPrecipitator(s: YardSink, it: YardItem, f: Frame): void {
  const d = fineOf(s);
  const [hw, hd] = [it.w / 2, it.d / 2];
  const [low, top] = [it.h * 0.34, it.h * 0.88];
  block(s, P.cladding, it, f, -hw, hw, -hd, hd, low, top);
  const [na, nb] = [Math.max(1, Math.round(it.w / 6)), Math.max(1, Math.round(it.d / 6))];
  for (let i = 0; i < na; i++) {
    for (let k = 0; k < nb; k++) {
      const [a0, a1, b0, b1] = [-hw + (it.w * i) / na, -hw + (it.w * (i + 1)) / na, -hd + (it.d * k) / nb, -hd + (it.d * (k + 1)) / nb];
      const [a, b, y] = [(a0 + a1) / 2, (b0 + b1) / 2, it.y + low * 0.38];
      const [t, u] = [it.y + low, 0.5];
      const uv = [0, 0, 1, 0, 1, 1, 0, 1];
      face(s, P.duct, it.seed, [f(a + u, b - u, y), f(a - u, b - u, y), f(a0, b0, t), f(a1, b0, t)], uv, [1, 1]);
      face(s, P.duct, it.seed, [f(a + u, b + u, y), f(a + u, b - u, y), f(a1, b0, t), f(a1, b1, t)], uv, [1, 1]);
      face(s, P.duct, it.seed, [f(a - u, b + u, y), f(a + u, b + u, y), f(a1, b1, t), f(a0, b1, t)], uv, [1, 1]);
      face(s, P.duct, it.seed, [f(a - u, b - u, y), f(a - u, b + u, y), f(a0, b1, t), f(a0, b0, t)], uv, [1, 1]);
      if (k === 0 || i % 2 === 0) box(d, P.oilTank, P.oilTank, P.oilTank, it.seed, f, a - 0.9, a + 0.9, b - 0.7, b + 0.7, it.y + top, it.y + top + 1.7);
    }
  }
  for (let i = 0; i <= na; i++) {
    for (const b of [-hd + 0.4, hd - 0.4]) strut(s, P.steel, f(-hw + 0.4 + ((it.w - 0.8) * i) / na, b, it.y - 0.5), f(-hw + 0.4 + ((it.w - 0.8) * i) / na, b, it.y + low), 0.3);
  }
  handrail(d, it, f, -hw + 0.2, hw - 0.2, -hd + 0.2, hd - 0.2, it.y + top);
  openFrame(d, it, f, hw, hw + 2.6, -2, 2, it.y - 0.3, it.y + top, 3.4, 5);
}

/** 廢熱回收鍋爐：由低往高的進口段、箱體、頂部汽鼓；+x 端接煙囪 */
function emitHrsg(s: YardSink, it: YardItem, f: Frame): void {
  const d = fineOf(s);
  const [hw, hd, h] = [it.w / 2, it.d / 2, it.h];
  const neck = -hw + it.w * 0.3;
  const [y0, yl, yh] = [it.y - FOOT_M, it.y + h * 0.36, it.y + h * 0.82];
  const n = hd * 0.55;
  // 進口段：兩側牆、斜頂與端面
  const uv = (a: number, b: number) => [a, 0, b, 0, b, h * 0.36, a, h * 0.8];
  face(s, P.duct, it.seed, [f(neck, -hd, y0), f(-hw, -n, y0), f(-hw, -n, yl), f(neck, -hd, yh)], uv(it.w * 0.3, 0), [it.w * 0.3, h]);
  face(s, P.duct, it.seed, [f(-hw, n, y0), f(neck, hd, y0), f(neck, hd, yh), f(-hw, n, yl)], [0, 0, it.w * 0.3, 0, it.w * 0.3, h * 0.8, 0, h * 0.36], [it.w * 0.3, h]);
  face(s, P.duct, it.seed, [f(-hw, n, yl), f(neck, hd, yh), f(neck, -hd, yh), f(-hw, -n, yl)], [0, 0, 8, 0, 8, 8, 0, 8], [8, 8]);
  wall(s, P.duct, it.seed, f, -hw, n, -hw, -n, y0, yl, it.y);
  block(s, P.cladding, it, f, neck, hw * 0.86, -hd, hd, -FOOT_M, h * 0.82);
  wall(s, P.duct, it.seed, f, neck, hd, neck, -hd, it.y + h * 0.3, yh, it.y);
  box(s, P.duct, P.duct, P.duct, it.seed, f, hw * 0.86 - 0.1, hw * 1.12, -hd * 0.5, hd * 0.5, it.y - FOOT_M, it.y + h * 0.7, it.y);
  // 汽鼓與平台
  for (const a of [0.1, 0.42]) {
    const x = neck + (hw * 0.86 - neck) * (0.2 + a);
    strut(s, P.oilTank, f(x, -hd * 0.8, it.y + h * 0.82 + 1.9), f(x, hd * 0.8, it.y + h * 0.82 + 1.9), 0.85, 0.85, 10, it.seed);
  }
  openFrame(d, it, f, neck + 0.4, hw * 0.8, -hd + 0.3, hd - 0.3, yh, it.y + h, h * 0.18, 5);
  openFrame(d, it, f, neck + 1, neck + 4, hd, hd + 2.4, it.y - 0.3, yh, 3.4, 5);
}

/** 輸煤廊道與煙道：架高的長箱體，每約 24 公尺一座支架 */
function emitBridge(s: YardSink, it: YardItem, f: Frame): void {
  const hw = it.w / 2;
  const duct = it.kind === PlantKind.duct;
  const [w, tall] = duct ? [it.d / 2, it.h * 0.45] : [it.d / 2, 2.7];
  const lift = (a: number) => it.y + (it.kind === PlantKind.belt ? (it.low ?? 0) + (it.h - (it.low ?? 0)) * ((a + hw) / it.w) : it.h);
  const part = duct ? P.duct : P.gallery;
  const [y0, y1] = [lift(-hw), lift(hw)];
  const l = Math.hypot(it.w, y1 - y0);
  const uv = [l, 0, 0, 0, 0, tall, l, tall];
  face(s, part, it.seed, [f(hw, -w, y1 - tall), f(-hw, -w, y0 - tall), f(-hw, -w, y0), f(hw, -w, y1)], uv, [l, tall]);
  face(s, part, it.seed, [f(-hw, w, y0 - tall), f(hw, w, y1 - tall), f(hw, w, y1), f(-hw, w, y0)], uv, [l, tall]);
  face(s, P.metalRoof, it.seed, [f(-hw, w, y0), f(hw, w, y1), f(hw, -w, y1), f(-hw, -w, y0)], [0, w * 2, l, w * 2, l, 0, 0, 0], [l, w * 2]);
  face(s, P.steel, it.seed, [f(-hw, -w, y0 - tall), f(hw, -w, y1 - tall), f(hw, w, y1 - tall), f(-hw, w, y0 - tall)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
  wall(s, part, it.seed, f, hw, -w, hw, w, y1 - tall, y1, y1 - tall);
  wall(s, part, it.seed, f, -hw, w, -hw, -w, y0 - tall, y0, y0 - tall);
  const n = Math.max(1, Math.round(it.w / 24));
  for (let k = 0; k <= n; k++) {
    const a = -hw + 1 + ((it.w - 2) * k) / n;
    const y = lift(a) - tall;
    if (y - it.y < 1.5) continue;
    const spread = w + (y - it.y) * 0.07;
    for (const e of [-1, 1]) strut(s, P.steel, f(a, e * spread, it.y - 0.5), f(a, e * w * 0.85, y), 0.3);
    for (let q = 0.33; q < 0.9; q += 0.33) strut(fineOf(s), P.steel, f(a, -spread + (spread - w) * q, it.y + (y - it.y) * q), f(a, spread - (spread - w) * q, it.y + (y - it.y) * q), 0.2);
  }
}

/** 反應器廠房：混凝土量體，上方燃料更換樓層略為內縮 */
function emitReactor(s: YardSink, it: YardItem, f: Frame): void {
  if (it.ring) return emitPrism(s, P.reactorWall, it, f);
  const [hw, hd, h] = [it.w / 2, it.d / 2, it.h];
  block(s, P.reactorWall, it, f, -hw, hw, -hd, hd, -FOOT_M, h * 0.7);
  block(s, P.reactorWall, it, f, -hw * 0.94, hw * 0.94, -hd * 0.94, hd * 0.94, h * 0.7 - 0.1, h);
  handrail(fineOf(s), it, f, -hw * 0.9, hw * 0.9, -hd * 0.9, hd * 0.9, it.y + h);
}

/** 合併進分格網格的發電廠設施；沒有列出的種類（油槽、廠房、樓房、地面）沿用港區與變電所的造型 */
export function emitPlant(s: YardSink, it: YardItem, ox: number, oz: number): void {
  const f = frameOf(it, ox, oz);
  const K = PlantKind;
  if (isStack(it.kind)) emitStack(s, it, f);
  else if (it.kind === K.boiler) emitBoiler(s, it, f);
  else if (it.kind === K.turbine) emitTurbineHall(s, it, f);
  else if (it.kind === K.dome) emitDome(s, it, f);
  else if (it.kind === K.containment) emitContainment(s, it, f);
  else if (it.kind === K.precipitator) emitPrecipitator(s, it, f);
  else if (it.kind === K.hrsg) emitHrsg(s, it, f);
  else if (it.kind === K.belt || it.kind === K.gallery || it.kind === K.duct) emitBridge(s, it, f);
  else if (it.kind === K.reactor) emitReactor(s, it, f);
  else if (it.kind >= 20) emitSite(s, it, ox, oz);
  else emitYard(s, it, ox, oz);
}
