import * as THREE from 'three';
import { TOWER, TOWER_SPECS, bodyHalf, type TowerSpec } from './towerSpec';

/**
 * 鐵塔與電桿的幾何。
 * - solid（近景）：每支角鋼為兩片互相垂直的面，另有礙子連、跳線、基座與號碼牌。
 * - ribbon（中、遠景）：每支桿件為一條面向相機的色帶，寬度與透明度由著色器依距離決定；
 *   桿件減少時把寬度放大，整座塔的遮蔽面積維持不變。
 *
 * 共用頂點屬性：aCore 桿件中心線上的點；aLift（x＝加高量的分配比例、y＝加高時塔身向外擴的比例）。
 */

/** 零件：角鋼、懸垂礙子（直線塔）、耐張礙子（轉角與終端塔）、跳線、混凝土、號碼牌 */
export const PART = { steel: 0, hang: 1, pull: 2, jumper: 3, concrete: 4, plate: 5 } as const;

/** 塔腳往地下延伸（m）：山坡上較低的一側不會懸空 */
const BURY_M = 3;

export type V3 = readonly [number, number, number];
/** 一支桿件：兩端與寬度 */
export interface Member {
  a: V3;
  b: V3;
  w: number;
}
/** 高度 → 加高量的分配（aLift） */
type LiftOf = (y: number) => readonly [number, number];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 加高時各高度的分配：塔身等寬處以上整段上移，以下依比例拉長 */
function liftOf(s: TowerSpec, y: number): [number, number] {
  if (y >= s.waistY) return [1, 0];
  const f = y / s.waistY;
  return [f, ((s.foot - s.waist) / s.waistY) * (1 - f) / bodyHalf(s, y)];
}

/** 塔身、橫擔與塔頂的桿件；detail 0 最細 */
function members(s: TowerSpec, detail: 0 | 1 | 2): Member[] {
  const out: Member[] = [];
  const corner = (k: number, y: number): V3 => {
    const h = bodyHalf(s, Math.max(0, y)) + (y < 0 ? ((s.foot - s.waist) / s.waistY) * -y : 0);
    return [k === 0 || k === 3 ? h : -h, y, k < 2 ? h : -h];
  };
  const levels: number[] = [];
  // 塔身分段：每段高度約等於寬度
  const lower = detail === 0 ? 5 : detail === 1 ? 3 : 2;
  for (let i = 0; i <= lower; i++) levels.push(s.waistY * (1 - (1 - i / lower) ** 1.35));
  const upperTop = s.earth && s.earth.x > 0 ? s.earth.y : s.arms[s.arms.length - 1].y + 0.6;
  const upper = detail === 0 ? 7 : detail === 1 ? 4 : 1;
  for (let i = 1; i <= upper; i++) levels.push(lerp(s.waistY, upperTop, i / upper));
  for (let k = 0; k < 4; k++) {
    const from = -BURY_M;
    out.push({ a: corner(k, from), b: corner(k, s.waistY), w: s.leg }, { a: corner(k, s.waistY), b: corner(k, upperTop), w: s.leg * 0.8 });
    const n = (k + 1) % 4;
    for (let i = 0; i + 1 < levels.length; i++) {
      const [y0, y1] = [levels[i], levels[i + 1]];
      // 遠景只在兩面畫一個方向的斜材
      out.push({ a: corner(k, y0), b: corner(n, y1), w: s.brace });
      if (detail < 2) out.push({ a: corner(n, y0), b: corner(k, y1), w: s.brace });
      if (detail === 0 && i > 0) out.push({ a: corner(k, y0), b: corner(n, y0), w: s.brace });
    }
  }
  // 塔頂：地線在中央時收成尖頂
  if (!s.earth || s.earth.x === 0) for (let k = 0; k < 4; k++) out.push({ a: corner(k, upperTop), b: [0, s.height, 0], w: s.leg * 0.6 });
  // 橫擔：下弦水平，上弦由塔身往外端收斂
  const arms = [...s.arms, ...(s.earth && s.earth.x > 0 ? [{ y: s.earth.y, half: s.earth.x, side: 0 as const }] : [])];
  arms.forEach((a, n) => {
    const top = n === s.arms.length;
    for (const side of [1, -1] as const) {
      if (a.side && a.side !== side) continue;
      const h = bodyHalf(s, a.y);
      const rise = Math.min(1.5, a.half * 0.3) * (top ? -1 : 1);
      const tip: V3 = [side * a.half, a.y, 0];
      const root = (z: number, up: number): V3 => [side * h, a.y + up, z * h];
      if (detail === 2) {
        out.push({ a: root(0, 0), b: tip, w: s.brace * 1.6 }, { a: root(0, rise), b: tip, w: s.brace * 1.6 });
        continue;
      }
      for (const z of [1, -1]) {
        out.push({ a: root(z, 0), b: tip, w: s.brace * 1.3 }, { a: root(z, rise), b: tip, w: s.brace * 1.3 });
        if (detail === 0) {
          // 腹材
          for (const t of [0.3, 0.6]) {
            const p = (up: number, k: number): V3 => {
              const r = root(z, up);
              return [lerp(r[0], tip[0], k), lerp(r[1], tip[1], k), lerp(r[2], tip[2], k)];
            };
            out.push({ a: p(0, t), b: p(rise, Math.max(0, t - 0.3)), w: s.brace * 0.8 });
          }
        }
      }
      if (detail === 0) for (const t of [0, 0.35]) out.push({ a: [lerp(side * h, tip[0], t), a.y, h * (1 - t)], b: [lerp(side * h, tip[0], t + 0.33), a.y, -h * (1 - t - 0.33)], w: s.brace * 0.8 });
    }
  });
  return out;
}

/** 電桿與鋼管桿：桿身加上橫擔 */
function tubeMembers(s: TowerSpec, isPole: boolean): Member[] {
  const out: Member[] = [
    { a: [0, -1.5, 0], b: [0, s.waistY, 0], w: s.foot + s.waist },
    { a: [0, s.waistY, 0], b: [0, s.height, 0], w: s.waist + s.top },
  ];
  for (const a of s.arms) for (const side of [1, -1] as const) out.push({ a: [0, a.y - (isPole ? 0 : 0.35), 0], b: [side * a.half, a.y, 0], w: s.brace });
  return out;
}

/** 由桿件組成實體網格；鐵路的電車線桿（rail/mastMesh.ts）也使用 */
export class MemberBuilder {
  readonly pos: number[] = [];
  readonly core: number[] = [];
  readonly lift: number[] = [];
  readonly part: number[] = [];
  readonly normal: number[] = [];
  readonly index: number[] = [];
  constructor(private readonly liftAt: LiftOf = () => [0, 0]) {}

  add(p: V3, c: V3, n: V3, pt: number): number {
    this.pos.push(...p);
    this.core.push(...c);
    this.lift.push(...this.liftAt(c[1]));
    this.normal.push(...n);
    this.part.push(pt);
    return this.pos.length / 3 - 1;
  }
  /** 角鋼：沿中心線兩片互相垂直的面 */
  angle({ a, b, w }: Member): void {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    // 其中一片朝外（遠離塔中心）
    const out = new THREE.Vector3((a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2);
    if (out.lengthSq() < 0.01) out.set(0.3, 0.2, 1);
    const u = new THREE.Vector3().crossVectors(d, out);
    if (u.lengthSq() < 1e-6) u.crossVectors(d, new THREE.Vector3(0.2, 0.1, 1));
    u.normalize();
    const v = new THREE.Vector3().crossVectors(u, d).normalize();
    for (const [e, n] of [[u, v], [v, u]] as const) {
      const q = [[a, -0.5], [a, 0.5], [b, 0.5], [b, -0.5]] as const;
      const i = q.map(([p, k]) => this.add([p[0] + e.x * w * k, p[1] + e.y * w * k, p[2] + e.z * w * k], p, [n.x, n.y, n.z], PART.steel));
      this.index.push(i[0], i[1], i[2], i[0], i[2], i[3]);
    }
  }
  /** 沿路徑的管：各點的半徑 */
  tube(path: readonly V3[], radii: readonly number[], sides: number, pt: number, cap = false): void {
    const base = this.pos.length / 3;
    const [t, u, v] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    path.forEach((p, i) => {
      const [q0, q1] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]];
      t.set(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]).normalize();
      u.set(t.y > 0.9 || t.y < -0.9 ? 1 : 0, Math.abs(t.y) > 0.9 ? 0 : 1, 0).cross(t).normalize();
      v.crossVectors(t, u);
      for (let k = 0; k < sides; k++) {
        const g = (k / sides) * Math.PI * 2;
        const [c, s] = [Math.cos(g), Math.sin(g)];
        const n: V3 = [u.x * c + v.x * s, u.y * c + v.y * s, u.z * c + v.z * s];
        this.add([p[0] + n[0] * radii[i], p[1] + n[1] * radii[i], p[2] + n[2] * radii[i]], p, n, pt);
      }
    });
    for (let i = 0; i + 1 < path.length; i++) {
      for (let k = 0; k < sides; k++) {
        const [a, b] = [base + i * sides + k, base + i * sides + ((k + 1) % sides)];
        this.index.push(a, b, a + sides, b, b + sides, a + sides);
      }
    }
    if (cap) {
      const f = base + (path.length - 1) * sides;
      for (let k = 1; k + 1 < sides; k++) this.index.push(f, f + k, f + k + 1);
    }
  }
  /** 礙子連：一串圓盤 */
  insulator(a: V3, b: V3, discs: number, r: number, pt: number): void {
    const path: V3[] = [];
    const radii: number[] = [];
    const at = (f: number): V3 => [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
    for (let i = 0; i < discs; i++) {
      path.push(at((i + 0.1) / discs), at((i + 0.65) / discs));
      radii.push(r * 0.3, r);
    }
    this.tube(path, radii, 5, pt);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('aCore', new THREE.Float32BufferAttribute(this.core, 3));
    g.setAttribute('aLift', new THREE.Float32BufferAttribute(this.lift, 2));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setIndex(this.index);
    return g;
  }
}

/** 近景：完整的桿件與配件 */
export function createTowerSolid(type: number): THREE.BufferGeometry {
  const s = TOWER_SPECS[type];
  const b = new MemberBuilder((y) => liftOf(s, y));
  const pole = type === TOWER.pole;
  if (s.body === 'lattice') {
    for (const m of members(s, 0)) b.angle(m);
    // 混凝土基座
    for (const x of [1, -1]) for (const z of [1, -1]) b.tube([[x * s.foot, -BURY_M, z * s.foot], [x * s.foot, 0.25, z * s.foot]], [0.55, 0.45], 6, PART.concrete, true);
  } else {
    b.tube([[0, -1.5, 0], [0, s.waistY, 0], [0, s.height, 0]], [s.foot, s.waist, s.top], pole ? 8 : 10, pole ? PART.concrete : PART.steel, true);
    for (const a of s.arms) {
      if (pole) b.tube([[-a.half, a.y, 0.17], [a.half, a.y, 0.17]], [0.06, 0.06], 4, PART.steel, true);
      else for (const side of [1, -1]) b.tube([[0, a.y - 0.45, 0], [side * a.half, a.y, 0]], [s.brace * 0.75, s.brace * 0.4], 6, PART.steel, true);
    }
  }
  if (pole) {
    // 裝腳礙子立在橫擔上
    for (const x of [0.8, -0.25, -0.8]) b.insulator([x, s.arms[0].y, 0.17], [x, s.arms[0].y - s.string, 0.17], 1, 0.09, PART.hang);
    for (const x of [0.8, -0.25, -0.8]) b.insulator([x, s.arms[0].y, 0.17], [x, s.arms[0].y - s.string, 0.17], 1, 0.09, PART.pull);
    return b.build();
  }
  const discs = Math.max(4, Math.round(s.string * 3));
  const r = 0.13;
  for (const a of s.arms) {
    for (const side of [1, -1] as const) {
      if (a.side && a.side !== side) continue;
      const x = side * a.half;
      b.insulator([x, a.y, 0], [x, a.y - s.string, 0], discs, r, PART.hang);
      const y = a.y - 0.12;
      const end = y - s.string * 0.1;
      for (const z of [1, -1]) b.insulator([x, y, z * 0.1], [x, end, z * s.string], discs, r, PART.pull);
      // 跳線由橫擔下方繞過
      const dip = s.string * 0.75 + 0.3;
      const path: V3[] = Array.from({ length: 9 }, (_, i) => {
        const t = (i / 8) * 2 - 1;
        return [x, end - dip * (1 - t ** 4), t * s.string] as const;
      });
      b.tube(path, path.map(() => s.wire * 0.5), 3, PART.jumper);
    }
  }
  // 號碼牌
  const h = bodyHalf(s, 3) + 0.02;
  const i = ([[-0.45, 2.7], [0.45, 2.7], [0.45, 3.3], [-0.45, 3.3]] as const).map(([x, y]) => b.add([x, y, h], [0, y, h], [0, 0, 1], PART.plate));
  b.index.push(i[0], i[1], i[2], i[0], i[2], i[3]);
  return b.build();
}

/** 中景（1）與遠景（2）：面向相機的色帶。aDir 為桿件方向、aSide 為半寬（正負號代表兩側） */
export function createTowerRibbon(type: number, detail: 0 | 1 | 2): THREE.BufferGeometry {
  const s = TOWER_SPECS[type];
  const lattice = s.body === 'lattice';
  const list = lattice ? members(s, detail) : tubeMembers(s, type === TOWER.pole);
  const steel = list.length;
  const area = (l: readonly Member[]) => l.reduce((n, { a, b, w }) => n + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * w, 0);
  // 桿件較少的模型放寬桿件，遠看的濃淡與近景相同
  const widen = lattice ? area(members(s, 0)) / area(list) : 1;
  const parts: number[] = list.map(() => PART.steel);
  if (detail < 2 && s.string > 0) {
    // 礙子連：直線塔垂直、耐張塔沿線路方向
    for (const a of s.arms) {
      for (const sd of [1, -1] as const) {
        if (a.side && a.side !== sd) continue;
        const x = sd * a.half;
        list.push({ a: [x, a.y, 0], b: [x, a.y - s.string, 0], w: 0.18 });
        parts.push(PART.hang);
        for (const z of [1, -1]) {
          list.push({ a: [x, a.y - 0.12, 0], b: [x, a.y - 0.12 - s.string * 0.1, z * s.string], w: 0.18 });
          parts.push(PART.pull);
        }
      }
    }
  }
  return ribbonGeometry(list.map((m, n) => (n < steel ? { ...m, w: m.w * widen } : m)), parts, (y) => liftOf(s, y));
}

/** 桿件轉成面向相機的色帶（createRibbonMaterial 使用） */
export function ribbonGeometry(list: readonly Member[], parts: readonly number[], liftAt: LiftOf = () => [0, 0]): THREE.BufferGeometry {
  const pos: number[] = [];
  const dir: number[] = [];
  const side: number[] = [];
  const lift: number[] = [];
  const normal: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  list.forEach(({ a, b, w }, n) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
    const i = pos.length / 3;
    for (const [p, k] of [[a, -1], [a, 1], [b, 1], [b, -1]] as const) {
      pos.push(...p);
      dir.push(...d);
      side.push((k * w) / 2);
      part.push(parts[n]);
      lift.push(...liftAt(p[1]));
      const r = Math.hypot(p[0], p[2]) || 1;
      normal.push((p[0] / r) * 0.9, 0.43, (p[2] / r) * 0.9);
    }
    index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 3));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aLift', new THREE.Float32BufferAttribute(lift, 2));
  g.setIndex(index);
  return g;
}

/** 電線的單位色帶：aAt（x＝沿線位置 0～1、y＝左右 ±1） */
export function createWireStrip(segments: number): THREE.InstancedBufferGeometry {
  const at: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    at.push(i / segments, -1, 0, i / segments, 1, 0);
    if (i < segments) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.InstancedBufferGeometry();
  // 位置由著色器計算；position 只用來帶參數
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(at.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(index);
  g.instanceCount = 0;
  return g;
}
