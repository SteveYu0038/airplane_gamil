import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TRAIN_SPECS, type TrainType } from './trainSchedule';

/**
 * 列車車廂的造型（程式產生，沒有模型檔與貼圖）。
 * 座標：+Z 車頭、+Y 上、原點在兩轉向架中央的軌面高度，單位公尺。每種車有端車與中間車，各有近景與遠景兩個層級。
 * 車身表面的車窗、車門與塗裝由 trainMaterial.ts 依 aSkin 逐像素畫出；外形為通用樣式，不含任何業者的標誌。
 */

/** 部位：車身表面、一般零件（頂點色）、擋風玻璃、車燈 */
export const PART = { skin: 0, plain: 1, glass: 2, lamp: 3 } as const;

type V3 = [number, number, number];
type RGB = readonly [number, number, number];
const DARK: RGB = [0.03, 0.03, 0.032];
const FRAME: RGB = [0.075, 0.075, 0.08];
const WHEEL: RGB = [0.16, 0.14, 0.125];
const ROOF: RGB = [0.36, 0.37, 0.37];
const VENT: RGB = [0.1, 0.1, 0.105];

/** 車頭：長度、車鼻高度、寬度縮減、曲線的指數；glass 為擋風玻璃在車頭段的範圍（0～1） */
interface Nose {
  length: number;
  tip: number;
  narrow: number;
  power: number;
  glass: readonly [number, number];
}
interface Shape {
  /** 車身下緣離軌面的高度 */
  low: number;
  /** 腰部以上內傾後的寬度比例 */
  lean: number;
  nose: Nose;
  /** 車頂設備箱：z 位置、長、寬、高；相對於車身中央 */
  roof: ReadonlyArray<readonly [number, number, number, number]>;
  /** 裙板遮住底盤設備 */
  skirt: boolean;
}

const SHAPES: Readonly<Record<TrainType, Shape>> = {
  highSpeed: { low: 0.28, lean: 0.88, nose: { length: 9.2, tip: 1.25, narrow: 0.42, power: 1.55, glass: [0.27, 0.45] }, roof: [], skirt: true },
  express: { low: 0.42, lean: 0.9, nose: { length: 4.2, tip: 1.7, narrow: 0.2, power: 2.1, glass: [0.16, 0.66] }, roof: [[-4.5, 4.4, 1.9, 0.24], [4.5, 4.4, 1.9, 0.24]], skirt: true },
  commuter: { low: 0.95, lean: 0.95, nose: { length: 1.5, tip: 2.9, narrow: 0.1, power: 2.6, glass: [0.08, 0.72] }, roof: [[-5, 4, 2, 0.3], [5, 4, 2, 0.3]], skirt: false },
  diesel: { low: 0.95, lean: 0.95, nose: { length: 0.7, tip: 3.3, narrow: 0.05, power: 2.4, glass: [0.05, 0.6] }, roof: [[-3.5, 2.6, 1.7, 0.28], [4, 3.2, 1.8, 0.28]], skirt: false },
  metro: { low: 0.9, lean: 0.97, nose: { length: 0.9, tip: 3.1, narrow: 0.06, power: 2.4, glass: [0.06, 0.62] }, roof: [[-6, 3.6, 2.1, 0.26], [6, 3.6, 2.1, 0.26]], skirt: false },
  medium: { low: 0.6, lean: 0.95, nose: { length: 1.7, tip: 2.7, narrow: 0.12, power: 2.4, glass: [0.08, 0.75] }, roof: [[-4, 3, 1.8, 0.26], [4, 3, 1.8, 0.26]], skirt: true },
  tram: { low: 0.24, lean: 0.94, nose: { length: 1.7, tip: 1.6, narrow: 0.14, power: 2.6, glass: [0.12, 0.78] }, roof: [[0, 4.2, 2, 0.32]], skirt: true },
};

/** 車頭段的長度；著色器據此決定車窗的範圍 */
export const noseLength = (t: TrainType): number => SHAPES[t].nose.length;

class Builder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly part: number[] = [];
  private readonly skin: number[] = [];

  /** v：每個頂點的（位置, 未縮放的高度） */
  tri(v: ReadonlyArray<readonly [V3, number]>, color: RGB, part: number): void {
    for (const [p, y] of v) {
      this.pos.push(...p);
      this.col.push(...color);
      this.part.push(part);
      this.skin.push(p[2], y);
    }
  }

  quad(a: readonly [V3, number], b: readonly [V3, number], c: readonly [V3, number], d: readonly [V3, number], color: RGB, part: number): void {
    this.tri([a, b, c], color, part);
    this.tri([a, c, d], color, part);
  }

  /** 長方體：中心 x、底部 y、中心 z */
  box(x: number, y: number, z: number, w: number, h: number, l: number, color: RGB, bottom = false): void {
    const v = (i: number, j: number, k: number): readonly [V3, number] => [[x + (i * w) / 2, y + j * h, z + (k * l) / 2], y];
    const f = (p: Array<readonly [V3, number]>) => this.quad(p[0], p[1], p[2], p[3], color, PART.plain);
    f([v(-1, 0, 1), v(1, 0, 1), v(1, 1, 1), v(-1, 1, 1)]);
    f([v(1, 0, -1), v(-1, 0, -1), v(-1, 1, -1), v(1, 1, -1)]);
    f([v(1, 0, 1), v(1, 0, -1), v(1, 1, -1), v(1, 1, 1)]);
    f([v(-1, 0, -1), v(-1, 0, 1), v(-1, 1, 1), v(-1, 1, -1)]);
    f([v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)]);
    if (bottom) f([v(-1, 0, -1), v(1, 0, -1), v(1, 0, 1), v(-1, 0, 1)]);
  }

  /** 車輪：外側圓盤與踏面 */
  wheel(side: number, x: number, z: number, r: number): void {
    const n = 12;
    const at = (i: number, xx: number): readonly [V3, number] => [[xx, r + Math.sin((i / n) * Math.PI * 2) * r, z + Math.cos((i / n) * Math.PI * 2) * r], 0];
    const [o, inner] = [x + side * 0.065, x - side * 0.065];
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [at(i, inner), at(i + 1, inner), at(i + 1, o), at(i, o)];
      if (side > 0) this.quad(a, b, c, d, WHEEL, PART.plain);
      else this.quad(d, c, b, a, WHEEL, PART.plain);
      const hub: readonly [V3, number] = [[o, r, z], 0];
      if (side > 0) this.tri([d, c, hub], WHEEL, PART.plain);
      else this.tri([c, d, hub], WHEEL, PART.plain);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setAttribute('aSkin', new THREE.Float32BufferAttribute(this.skin, 2));
    return mergeVertices(toCreasedNormals(g, 0.55), 1e-4);
  }
}

/** 車身斷面的一圈：由右下往上越過車頂到左下；每點附上未縮放的高度（塗裝沿車鼻往下彎） */
function ring(type: TrainType, z: number, t: number, fine: boolean): Array<readonly [V3, number]> {
  const spec = TRAIN_SPECS[type];
  const { low, lean, nose } = SHAPES[type];
  const [H, W] = [spec.height, spec.width / 2];
  const half = fine
    ? [[0.95, low], [1, low + 0.42], [1, 1.95], [(1 + lean) / 2, 2.55], [lean, H - 0.62], [lean * 0.9, H - 0.3], [lean * 0.66, H - 0.09], [lean * 0.33, H - 0.01]]
    : [[0.98, low], [1, 1.95], [lean, H - 0.6], [lean * 0.7, H - 0.08]];
  const e = t ** nose.power;
  const top = H - (H - nose.tip) * e;
  const wide = 1 - nose.narrow * t ** 2.4;
  const at = ([x, y]: number[], s: number): readonly [V3, number] => {
    // 車頭：上半部壓低，下緣不變；越高的部分內縮越多
    const h = low + ((y - low) * (top - low)) / (H - low);
    return [[s * x * W * wide * (1 - 0.28 * e * Math.max(0, (y - 1.9) / (H - 1.9))), h, z], y];
  };
  return [...half.map((p) => at(p, 1)), ...half.reverse().map((p) => at(p, -1))];
}

/** 車身：由車尾往車頭放樣；end 為端車（+Z 端為車頭） */
function body(b: Builder, type: TrainType, end: boolean, fine: boolean): void {
  const spec = TRAIN_SPECS[type];
  const { nose } = SHAPES[type];
  const half = spec.pitch / 2;
  const gap = type === 'tram' ? 0.12 : 0.3;
  const front = end ? half - gap - nose.length : half - gap;
  const steps = end ? (fine ? (nose.length > 3 ? 11 : 6) : 4) : 0;
  const list: Array<{ z: number; t: number }> = [{ z: -half + gap, t: 0 }, { z: front, t: 0 }];
  // 越靠近鼻尖分段越密，尖端才會圓順
  for (let i = 1; i <= steps; i++) {
    const t = 1 - (1 - i / steps) ** 1.5;
    list.push({ z: front + nose.length * t, t });
  }
  const rings = list.map(({ z, t }) => ring(type, z, t, fine));
  const m = rings[0].length;
  const WHITE: RGB = [1, 1, 1];
  const top = fine ? 3 : 1;
  for (let i = 0; i + 1 < rings.length; i++) {
    const [a, c] = [rings[i], rings[i + 1]];
    const mid = (list[i].t + list[i + 1].t) / 2;
    const glazed = end && mid > nose.glass[0] && mid < nose.glass[1];
    for (let k = 0; k + 1 < m; k++) {
      const glass = glazed && k >= top && k <= m - 2 - top;
      b.quad(a[k], a[k + 1], c[k + 1], c[k], WHITE, glass ? PART.glass : PART.skin);
    }
    if (fine || i > 0 || !SHAPES[type].skirt) b.quad(a[m - 1], a[0], c[0], c[m - 1], DARK, PART.plain);
  }
  const cap = (r: Array<readonly [V3, number]>, color: RGB, part: number, forward: boolean) => {
    for (let k = 1; k + 1 < m; k++) b.tri(forward ? [r[0], r[k], r[k + 1]] : [r[0], r[k + 1], r[k]], color, part);
  };
  cap(rings[0], DARK, PART.plain, false);
  cap(rings[rings.length - 1], end ? WHITE : DARK, end ? PART.skin : PART.plain, true);
}

/** 車燈：車頭兩側，貼在車鼻表面外 */
function lamps(b: Builder, type: TrainType): void {
  const spec = TRAIN_SPECS[type];
  const { nose, low } = SHAPES[type];
  const z1 = spec.pitch / 2 - (type === 'tram' ? 0.12 : 0.3);
  const y = type === 'highSpeed' ? 1.02 : Math.min(1.35, low + 0.55);
  const x = (spec.width / 2) * (1 - nose.narrow) * 0.68;
  const back = nose.length * 0.02 + 0.02;
  for (const s of [1, -1]) {
    const v = (dx: number, dy: number, dz: number): readonly [V3, number] => [[s * (x + dx), y + dy, z1 - back + 0.05 + dz], 0];
    const q = [v(-0.2, -0.09, 0.04), v(0.16, -0.09, -0.02), v(0.2, 0.09, -0.06), v(-0.2, 0.09, 0)] as const;
    if (s > 0) b.quad(q[0], q[1], q[2], q[3], [0.8, 0.8, 0.8], PART.lamp);
    else b.quad(q[3], q[2], q[1], q[0], [0.8, 0.8, 0.8], PART.lamp);
  }
}

function car(type: TrainType, end: boolean, fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const spec = TRAIN_SPECS[type];
  const shape = SHAPES[type];
  body(b, type, end, fine);
  const [half, wb] = [spec.pitch / 2, spec.wheelbase / 2];
  // 車廂之間的風擋
  const link = spec.width * (type === 'highSpeed' ? 0.86 : 0.62);
  for (const z of end ? [-half + 0.16] : [-half + 0.16, half - 0.16]) b.box(0, shape.low + 0.25, z, link, spec.height - shape.low - 0.55, 0.36, DARK);
  if (fine) {
    const r = type === 'tram' ? 0.3 : 0.43;
    const axle = type === 'tram' ? 0.9 : 1.15;
    const gauge = type === 'highSpeed' || type === 'metro' || type === 'medium' || type === 'tram' ? 0.7175 : 0.5335;
    for (const z of [wb, -wb]) {
      for (const dz of [axle, -axle]) {
        for (const s of [1, -1]) b.wheel(s, s * (gauge + 0.04), z + dz, r);
      }
      for (const s of [1, -1]) b.box(s * (gauge + 0.3), r - 0.08, z, 0.2, 0.32, axle * 2 + 0.7, FRAME);
      b.box(0, r + 0.05, z, gauge * 2 + 0.6, 0.35, 0.8, FRAME);
    }
    if (!shape.skirt) {
      // 車底設備箱
      const room = wb - axle - 1;
      for (const [z, l, w] of [[-room * 0.62, room * 0.62, 2.3], [room * 0.1, room * 0.5, 2.1], [room * 0.68, room * 0.5, 2.35]] as const) b.box(0, 0.36, z, w, shape.low - 0.34, l, FRAME);
    }
    for (const [z, l, w, h] of shape.roof) {
      if (end && z + l / 2 > half - shape.nose.length - 0.5) continue;
      b.box(0, spec.height - 0.05, z, w, h, l, ROOF);
      for (const k of [-0.25, 0.25]) b.box(0, spec.height - 0.05 + h, z + l * k, w * 0.62, 0.03, l * 0.32, VENT);
    }
  } else if (!shape.skirt) b.box(0, 0.05, 0, spec.width * 0.72, shape.low, spec.pitch * 0.8, DARK);
  if (end) lamps(b, type);
  return b.build();
}

/** 一種車的四個網格：[端車、中間車][近景、遠景] */
export function createCarGeometries(type: TrainType): THREE.BufferGeometry[][] {
  return [true, false].map((end) => [true, false].map((fine) => car(type, end, fine)));
}

/** 集電弓：底座在 y＝0、弓頭在 y＝1（依車頂到接觸線的高度縮放） */
export function createPantographGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  const bar = (p: V3, q: V3, w: number) => {
    const d = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize();
    const u = new THREE.Vector3(1, 0, 0);
    if (Math.abs(d.x) > 0.8) u.set(0, 0, 1);
    const v = new THREE.Vector3().crossVectors(d, u).normalize();
    u.crossVectors(v, d);
    const at = (c: V3, i: number, j: number): readonly [V3, number] => [[c[0] + (u.x * i + v.x * j) * w, c[1] + (u.y * i + v.y * j) * w, c[2] + (u.z * i + v.z * j) * w], 0];
    const e = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
      const [m, n] = [e[k], e[(k + 1) % 4]];
      b.quad(at(p, m[0], m[1]), at(q, m[0], m[1]), at(q, n[0], n[1]), at(p, n[0], n[1]), FRAME, PART.plain);
    }
  };
  b.box(0, 0, 0, 1.5, 0.12, 1.9, FRAME);
  for (const s of [1, -1]) {
    bar([s * 0.45, 0.1, -0.7], [s * 0.3, 0.5, 0.95], 0.03);
    bar([s * 0.3, 0.5, 0.95], [s * 0.55, 0.98, 0], 0.022);
  }
  for (const z of [-0.16, 0.16]) bar([-0.85, 0.99, z], [0.85, 0.99, z], 0.03);
  return b.build();
}
