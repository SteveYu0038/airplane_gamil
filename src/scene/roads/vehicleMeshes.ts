import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TAXI, VEHICLE, VEHICLE_SIZE } from './trafficPlan';

/**
 * 道路車輛的造型（程式產生，沒有模型檔與貼圖）。
 * 座標：+Z 車頭、+Y 上、原點在路面中央，單位公尺。每種車有近景與中景兩個層級；更遠處由 trafficSystem.ts 畫成方塊。
 * 外形為通用樣式，不對應任何廠牌。
 */

/** 部位：決定是否套用車色，以及光澤與發光方式 */
export const PART = { paint: 0, plain: 1, glass: 2, head: 3, tail: 4 } as const;

const DARK: RGB = [0.018, 0.018, 0.02];
const TIRE: RGB = [0.012, 0.012, 0.012];
const HUB: RGB = [0.3, 0.3, 0.31];
const GLASS: RGB = [0.012, 0.015, 0.018];
const WHITE: RGB = [0.62, 0.62, 0.6];
const HEAD: RGB = [0.7, 0.71, 0.72];
const TAIL: RGB = [0.35, 0.012, 0.012];
type RGB = readonly [number, number, number];

class Builder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly part: number[] = [];

  tri(a: number[], b: number[], c: number[], color: RGB, part: number): void {
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) {
      this.col.push(...color);
      this.part.push(part);
    }
  }

  quad(a: number[], b: number[], c: number[], d: number[], color: RGB, part: number): void {
    this.tri(a, b, c, color, part);
    this.tri(a, c, d, color, part);
  }

  /** 長方體：中心 x、底部 y、中心 z；top 為頂面相對底面的縮放（x, z） */
  box(x: number, y: number, z: number, w: number, h: number, l: number, color: RGB, part: number = PART.plain, top: readonly [number, number] = [1, 1]): void {
    const [hw, hl] = [w / 2, l / 2];
    const v = (i: number, j: number, k: number) => [x + i * hw * (j ? top[0] : 1), y + j * h, z + k * hl * (j ? top[1] : 1)];
    const f = (p: number[][]) => this.quad(p[0], p[1], p[2], p[3], color, part);
    f([v(-1, 0, 1), v(1, 0, 1), v(1, 1, 1), v(-1, 1, 1)]);
    f([v(1, 0, -1), v(-1, 0, -1), v(-1, 1, -1), v(1, 1, -1)]);
    f([v(1, 0, 1), v(1, 0, -1), v(1, 1, -1), v(1, 1, 1)]);
    f([v(-1, 0, -1), v(-1, 0, 1), v(-1, 1, 1), v(-1, 1, -1)]);
    f([v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)]);
  }

  /** 車輪：輪胎、輪圈（外側）；side 為 1（+X）或 −1 */
  wheel(side: number, x: number, z: number, r: number, w: number, sides: number): void {
    const at = (i: number, rr: number, xx: number) => [xx, r + Math.sin((i / sides) * Math.PI * 2) * rr, z + Math.cos((i / sides) * Math.PI * 2) * rr];
    const [o, n] = [x + (side * w) / 2, x - (side * w) / 2];
    for (let i = 0; i < sides; i++) {
      const j = i + 1;
      const q = (a: number[], b: number[], c: number[], d: number[], col: RGB) => (side > 0 ? this.quad(a, b, c, d, col, PART.plain) : this.quad(d, c, b, a, col, PART.plain));
      q(at(i, r, n), at(j, r, n), at(j, r, o), at(i, r, o), TIRE);
      q(at(i, r, o), at(j, r, o), at(j, r * 0.64, o), at(i, r * 0.64, o), TIRE);
      const [a, b, c] = [at(i, r * 0.64, o), at(j, r * 0.64, o), [o, r, z]];
      if (side > 0) this.tri(a, b, c, HUB, PART.plain);
      else this.tri(c, b, a, HUB, PART.plain);
    }
  }

  build(crease = 0.62): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    return mergeVertices(toCreasedNormals(g, crease), 1e-4);
  }
}

/** 車身斷面：z、底緣高、腰線高、頂部高、底緣半寬、腰部半寬、頂部半寬；side、top 為到下一斷面之間的側窗與擋風玻璃 */
interface Section {
  z: number;
  low: number;
  belt: number;
  roof: number;
  w: number;
  wr: number;
  side?: boolean;
  top?: boolean;
}

/** 由車尾往車頭依序放樣 */
function loft(b: Builder, list: readonly Section[], fine: boolean): void {
  const ring = (s: Section): number[][] => {
    const mid = s.low + (s.belt - s.low) * 0.55;
    const half = fine
      ? [[s.w * 0.9, s.low], [s.w * 0.985, s.low + 0.12], [s.w, mid], [s.w * 0.955, s.belt], [s.wr, s.roof], [s.wr * 0.6, s.roof + 0.025]]
      : [[s.w * 0.95, s.low], [s.w, mid], [s.w * 0.955, s.belt], [s.wr, s.roof]];
    return [...half.map(([x, y]) => [x, y, s.z]), ...half.reverse().map(([x, y]) => [-x, y, s.z])];
  };
  const m = fine ? 12 : 8;
  const glassAt = fine ? 3 : 2;
  for (let i = 0; i + 1 < list.length; i++) {
    const [a, c] = [ring(list[i]), ring(list[i + 1])];
    for (let k = 0; k + 1 < m; k++) {
      const side = k === glassAt || k === m - 2 - glassAt;
      const top = k > glassAt && k < m - 2 - glassAt;
      const glass = (side && list[i].side) || (top && list[i].top);
      // +X 為車輛左側：外面朝外
      b.quad(a[k], a[k + 1], c[k + 1], c[k], glass ? GLASS : [1, 1, 1], glass ? PART.glass : PART.paint);
    }
    // 底盤
    b.quad(a[m - 1], a[0], c[0], c[m - 1], DARK, PART.plain);
  }
  for (const [s, front] of [[list[0], false], [list[list.length - 1], true]] as const) {
    const r = ring(s);
    for (let k = 1; k + 1 < m; k++) {
      if (front) b.tri(r[0], r[k], r[k + 1], [1, 1, 1], PART.paint);
      else b.tri(r[0], r[k + 1], r[k], [1, 1, 1], PART.paint);
    }
  }
}

/** 左右成對的燈與輪子 */
const pair = (f: (side: number) => void): void => {
  f(1);
  f(-1);
};

function car(suv: boolean, fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const [L] = VEHICLE_SIZE[suv ? VEHICLE.suv : VEHICLE.sedan];
  const e = L / 2;
  const s = (z: number, low: number, belt: number, roof: number, w: number, wr: number, side = false, top = false): Section => ({ z, low, belt, roof, w, wr, side, top });
  const body = suv
    ? [
        s(-e, 0.5, 0.86, 0.9, 0.76, 0.66),
        s(-e + 0.08, 0.34, 1.04, 1.08, 0.88, 0.76, true, true),
        s(-e + 0.5, 0.26, 1.06, 1.6, 0.915, 0.64),
        s(-e + 0.58, 0.26, 1.06, 1.61, 0.915, 0.65, true),
        s(-0.32, 0.26, 1.04, 1.64, 0.915, 0.67),
        s(-0.24, 0.26, 1.04, 1.64, 0.915, 0.67, true),
        s(0.42, 0.26, 1.02, 1.6, 0.915, 0.66, true, true),
        s(1.1, 0.26, 0.99, 1.06, 0.91, 0.74),
        s(1.78, 0.28, 0.92, 0.98, 0.9, 0.68),
        s(e - 0.12, 0.34, 0.8, 0.84, 0.84, 0.62),
        s(e, 0.44, 0.66, 0.69, 0.72, 0.56),
      ]
    : [
        s(-e, 0.46, 0.76, 0.79, 0.72, 0.62),
        s(-e + 0.1, 0.32, 0.9, 0.93, 0.84, 0.7),
        s(-e + 0.62, 0.22, 0.95, 0.99, 0.9, 0.72),
        s(-1.38, 0.22, 0.95, 1.01, 0.9, 0.7, true, true),
        s(-0.72, 0.22, 0.94, 1.39, 0.9, 0.58),
        s(-0.64, 0.22, 0.94, 1.4, 0.9, 0.585, true),
        s(-0.2, 0.22, 0.93, 1.42, 0.9, 0.6),
        s(-0.13, 0.22, 0.93, 1.42, 0.9, 0.6, true),
        s(0.32, 0.22, 0.92, 1.39, 0.9, 0.59, true, true),
        s(1.14, 0.22, 0.88, 0.94, 0.895, 0.7),
        s(1.8, 0.24, 0.8, 0.85, 0.88, 0.66),
        s(e - 0.12, 0.3, 0.67, 0.71, 0.82, 0.6),
        s(e, 0.4, 0.56, 0.59, 0.7, 0.54),
      ];
  // 中景：省略立柱與部分斷面
  const keep = suv ? [0, 1, 3, 6, 7, 9, 10] : [0, 1, 3, 5, 8, 9, 11, 12];
  const list = fine ? body : keep.map((i) => body[i]);
  if (!fine) list.forEach((v, i) => (list[i] = { ...v, side: v.roof > 1.2 || !!v.side }));
  if (!fine) list[list.length - 3].side = false;
  loft(b, list, fine);
  const r = suv ? 0.35 : 0.32;
  const axle = L * 0.295;
  for (const z of [-axle, axle]) {
    pair((k) => {
      b.wheel(k, k * (suv ? 0.82 : 0.8), z + 0.02, r, 0.22, fine ? 12 : 6);
    });
  }
  const [hy, ty] = suv ? [0.7, 0.86] : [0.6, 0.76];
  pair((k) => {
    b.box(k * 0.62, hy, e - 0.1, 0.32, 0.13, 0.2, HEAD, PART.head);
    b.box(k * 0.62, ty, -e + 0.07, 0.3, 0.13, 0.18, TAIL, PART.tail);
  });
  if (fine) {
    // 水箱罩、前後保險桿下緣、車牌、後視鏡
    b.box(0, hy - 0.16, e - 0.06, 0.8, 0.16, 0.16, DARK);
    b.box(0, 0.46, e - 0.02, 0.38, 0.13, 0.08, WHITE);
    b.box(0, ty - 0.18, -e + 0.02, 0.38, 0.13, 0.08, WHITE);
    b.box(0, 0.3, -e + 0.12, 1.4, 0.16, 0.2, DARK);
    pair((k) => b.box(k * 0.98, suv ? 1.02 : 0.93, suv ? 0.82 : 0.84, 0.16, 0.13, 0.1, [1, 1, 1], PART.paint));
  }
  return b.build();
}

/** 平頭車頭：前擋風玻璃、側窗、燈；z 為車頭最前緣 */
function cab(b: Builder, z: number, len: number, w: number, base: number, h: number, color: RGB, part: number, fine: boolean): void {
  const glass = base + h * 0.46;
  const g = h * 0.34;
  b.box(0, base, z - len / 2, w, h * 0.96, len, color, part, [0.95, 0.94]);
  b.box(0, glass, z - 0.03, w * 0.86, g, 0.1, GLASS, PART.glass);
  pair((k) => {
    b.box(k * (w / 2 - 0.02), glass, z - len * 0.48, 0.07, g, len * 0.52, GLASS, PART.glass);
    b.box(k * w * 0.37, base + 0.12, z - 0.02, w * 0.17, 0.17, 0.1, HEAD, PART.head);
    if (fine) b.box(k * (w / 2 + 0.13), glass, z - 0.02, 0.14, 0.42, 0.1, DARK);
  });
  if (fine) {
    b.box(0, base + 0.1, z - 0.01, w * 0.5, 0.2, 0.08, DARK);
    b.box(0, base - 0.16, z - 0.12, w * 0.98, 0.24, 0.24, DARK);
  }
}

const tails = (b: Builder, z: number, w: number, y: number): void => pair((k) => b.box(k * w * 0.4, y, z + 0.04, w * 0.12, 0.16, 0.1, TAIL, PART.tail));

/** 小貨車：車頭套用車色，貨廂為白色 */
function van(fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const e = VEHICLE_SIZE[VEHICLE.van][0] / 2;
  cab(b, e, 1.65, 1.68, 0.42, 1.5, [1, 1, 1], PART.paint, fine);
  b.box(0, 0.48, -0.78, 1.5, 0.22, 3.6, DARK);
  b.box(0, 0.7, -0.86, 1.75, 1.65, 3.5, WHITE);
  for (const z of [e - 0.85, -e + 0.95]) pair((k) => b.wheel(k, k * 0.74, z, 0.32, 0.2, fine ? 10 : 6));
  tails(b, -e, 1.7, 0.5);
  return b.build();
}

/** 大貨車 */
function truck(fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const e = VEHICLE_SIZE[VEHICLE.truck][0] / 2;
  cab(b, e, 2, 2.35, 0.65, 2.15, [1, 1, 1], PART.paint, fine);
  b.box(0, 0.78, -1.1, 0.9, 0.24, 6.3, DARK);
  b.box(0, 1.02, -1.12, 2.45, 2.26, 6.32, [0.5, 0.51, 0.5]);
  const axles = fine ? [e - 1.25, -e + 2.3, -e + 1.15] : [e - 1.25, -e + 1.6];
  for (const z of axles) pair((k) => b.wheel(k, k * 1.02, z, 0.5, 0.36, fine ? 12 : 6));
  tails(b, -e, 2.4, 0.78);
  return b.build();
}

/** 聯結車：曳引車與 40 呎貨櫃；車色套用在貨櫃上 */
function trailer(fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const e = VEHICLE_SIZE[VEHICLE.trailer][0] / 2;
  cab(b, e, 2.2, 2.45, 0.75, 2.5, WHITE, PART.plain, fine);
  b.box(0, 0.85, e - 3.6, 0.95, 0.24, 4.2, DARK);
  // 貨櫃架與貨櫃（12.19 × 2.44 × 2.59 m）
  const c = -e + 6.15;
  b.box(0, 1.12, c, 1.1, 0.2, 12.2, DARK);
  b.box(0, 1.32, c, 2.44, 2.59, 12.19, [1, 1, 1], PART.paint);
  if (fine) {
    // 側板的浪板直肋與櫃門
    for (let i = 0; i < 20; i++) pair((k) => b.box(k * 1.225, 1.45, c - 5.7 + i * 0.6, 0.04, 2.3, 0.26, [0.88, 0.88, 0.88], PART.paint));
    b.box(0, 1.4, -e + 0.03, 0.05, 2.4, 0.06, DARK);
    pair((k) => b.box(k * 0.42, 1.42, -e + 0.02, 0.05, 2.36, 0.06, [0.4, 0.4, 0.4]));
  }
  const axles = fine ? [e - 1.35, e - 4.4, e - 5.65, -e + 3.4, -e + 2.1] : [e - 1.35, e - 5, -e + 2.7];
  for (const z of axles) pair((k) => b.wheel(k, k * 1.03, z, 0.51, 0.38, fine ? 12 : 6));
  tails(b, -e, 2.4, 0.95);
  return b.build();
}

/** 公車：連續側窗、車頂空調 */
function bus(fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const [L, W] = VEHICLE_SIZE[VEHICLE.bus];
  const e = L / 2;
  b.box(0, 0.32, 0, W, 1.05, L, [1, 1, 1], PART.paint);
  b.box(0, 1.37, 0, W * 0.985, 1.15, L * 0.995, GLASS, PART.glass, [0.975, 0.99]);
  b.box(0, 2.52, 0, W * 0.975, 0.38, L * 0.985, [1, 1, 1], PART.paint, [0.9, 0.98]);
  b.box(0, 2.9, -1.4, W * 0.62, 0.26, 3.4, WHITE);
  if (fine) {
    for (let i = 0; i < 7; i++) pair((k) => b.box(k * (W / 2 - 0.02), 1.36, -e + 0.35 + i * 1.72, 0.07, 1.18, 0.11, [0.9, 0.9, 0.9], PART.paint));
    // 路線牌與車門
    b.box(0, 2.42, e - 0.01, W * 0.7, 0.26, 0.08, [0.5, 0.28, 0.03]);
    b.box(-(W / 2 - 0.01), 0.42, e - 1.35, 0.07, 2.05, 1.15, GLASS, PART.glass);
    pair((k) => b.box(k * (W / 2 + 0.16), 1.7, e + 0.05, 0.16, 0.5, 0.12, DARK));
  }
  b.box(0, 0.3, e - 0.02, W * 0.96, 0.3, 0.12, DARK);
  pair((k) => b.box(k * W * 0.38, 0.72, e + 0.01, W * 0.17, 0.18, 0.08, HEAD, PART.head));
  tails(b, -e - 0.04, W, 0.8);
  for (const z of [e - 2.6, -e + 3.1]) pair((k) => b.wheel(k, k * 1.09, z, 0.49, 0.32, fine ? 12 : 6));
  return b.build();
}

/** 機車；rider＝騎士（停放的機車沒有） */
function scooter(fine: boolean, rider = true): THREE.BufferGeometry {
  const b = new Builder();
  const paint = [1, 1, 1] as const;
  const shirt = [0.1, 0.12, 0.17] as const;
  const jeans = [0.03, 0.04, 0.07] as const;
  const skin = [0.36, 0.22, 0.15] as const;
  // 前後輪、踏板、車尾、前罩與龍頭
  for (const z of [0.66, -0.62]) {
    b.wheel(1, 0.03, z, 0.24, 0.07, fine ? 10 : 6);
    b.wheel(-1, -0.03, z, 0.24, 0.07, fine ? 10 : 6);
  }
  b.box(0, 0.26, 0.12, 0.28, 0.12, 0.7, DARK);
  b.box(0, 0.36, -0.46, 0.34, 0.4, 0.86, paint, PART.paint, [0.75, 0.85]);
  b.box(0, 0.76, -0.4, 0.28, 0.08, 0.68, DARK);
  b.box(0, 0.32, 0.5, 0.36, 0.66, 0.16, paint, PART.paint, [0.6, 0.8]);
  b.box(0, 0.98, 0.42, 0.62, 0.05, 0.06, DARK);
  b.box(0, 0.8, 0.57, 0.16, 0.12, 0.08, HEAD, PART.head);
  b.box(0, 0.62, -0.9, 0.16, 0.1, 0.07, TAIL, PART.tail);
  if (!rider) {
    // 後照鏡
    pair((k) => b.box(k * 0.27, 1.02, 0.4, 0.1, 0.12, 0.03, DARK));
    return b.build();
  }
  // 騎士：大腿、小腿、軀幹、手臂、安全帽
  pair((k) => {
    b.box(k * 0.13, 0.78, -0.02, 0.15, 0.16, 0.5, jeans);
    b.box(k * 0.13, 0.34, 0.2, 0.12, 0.48, 0.14, jeans);
    if (fine) b.box(k * 0.24, 1.02, 0.14, 0.1, 0.12, 0.52, skin);
  });
  b.box(0, 0.82, -0.24, 0.38, 0.56, 0.24, shirt, PART.plain, [1.1, 0.9]);
  b.box(0, 1.37, -0.16, 0.25, 0.14, 0.27, [0.5, 0.5, 0.5], PART.plain, [1.02, 1.02]);
  b.box(0, 1.51, -0.16, 0.25, 0.1, 0.27, [0.5, 0.5, 0.5], PART.plain, [0.6, 0.6]);
  if (fine) b.box(0, 1.38, -0.015, 0.2, 0.12, 0.03, GLASS, PART.glass);
  return b.build();
}

/** 各車種的近景與中景造型 */
export function createVehicleGeometries(): Array<[THREE.BufferGeometry, THREE.BufferGeometry]> {
  const both = (f: (fine: boolean) => THREE.BufferGeometry): [THREE.BufferGeometry, THREE.BufferGeometry] => [f(true), f(false)];
  return [both((f) => car(false, f)), both((f) => car(true, f)), both(van), both(truck), both(trailer), both(bus), both(scooter)];
}

/** 停放的機車（沒有騎士）：近景與中景 */
export const createParkedScooter = (): [THREE.BufferGeometry, THREE.BufferGeometry] => [scooter(true, false), scooter(false, false)];

/** 小客車車色：白、銀灰、黑為主（遊戲設定，需驗證） */
const PAINTS: ReadonlyArray<readonly [number, number]> = [
  [0.36, 0xd9d9d6],
  [0.52, 0x8f9396],
  [0.65, 0x55595d],
  [0.83, 0x15161a],
  [0.89, 0x22375c],
  [0.94, 0x7a1a1d],
  [0.97, 0x5b4a39],
  [1.01, 0x3f5a4a],
];
const FREIGHT = [0x9c3b2a, 0x1f4a78, 0x2e6b57, 0xb8b6ae, 0x7d2430, 0x40566b];
const BUSES = [0xd8d8d2, 0x2f7f86, 0xb9482f, 0x3b62a0, 0x5d8f3f];
const CABS = [0xd6d6d0, 0xd6d6d0, 0x34608f, 0x8a8f92];
const SCOOTERS = [0xcfcfca, 0x17181c, 0x7b7f84, 0x8c1f22, 0x24406e, 0xbfb9a4];

const _c = new THREE.Color();
/** 車色（線性色彩空間）；hue 為 trafficPlan.ts 的車色欄位 */
export function vehicleColor(type: number, hue: number, out: THREE.Color = _c): THREE.Color {
  if (hue === TAXI) return out.setHex(0xe0a50f);
  const pick = (l: readonly number[]) => out.setHex(l[Math.min(l.length - 1, Math.floor(hue * l.length))]);
  if (type === VEHICLE.trailer) return pick(FREIGHT);
  if (type === VEHICLE.bus) return pick(BUSES);
  if (type === VEHICLE.van || type === VEHICLE.truck) return pick(CABS);
  if (type === VEHICLE.scooter) return pick(SCOOTERS);
  return out.setHex(PAINTS.find(([p]) => hue < p)![1]);
}
