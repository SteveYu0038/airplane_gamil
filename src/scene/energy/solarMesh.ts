import * as THREE from 'three';
import { subdivideArea } from '../roads/roadTiles';
import { insideField } from './energySite';
import type { SolarField } from './energyData';

/**
 * 光電場的網格：場地上方一層頂面加上四周的側面，圍出光電板所在的薄層空間。
 * 光電板本身由著色器在這層空間內逐像素求交（solarMaterial.ts），不需要逐片建模。
 */

export interface SolarLayout {
  /** 列距、板面水平深度、前緣與後緣離地高（遊戲公尺，約實際的 0.75 倍） */
  pitch: number;
  depth: number;
  low: number;
  high: number;
}

/** 地面式：上下兩片直放、傾角約 12 度；浮動式：單片、貼近水面 */
export const GROUND_LAYOUT: SolarLayout = { pitch: 4.6, depth: 3.2, low: 0.75, high: 1.43 };
export const FLOATING_LAYOUT: SolarLayout = { pitch: 1.55, depth: 1.05, low: 0.3, high: 0.52 };

/** 沿列方向：每 TABLE_M 一組支架，每 BLOCK_M 留一條維修通道 */
export const TABLE_M = 12;
export const BLOCK_M = 64;
export const LANE_M = 4;

/** 頂面高出後緣的距離、側面埋入地面的深度 */
const TOP_M = 0.06;
const BURY_M = 0.4;
/** 海面上浮筒的高度 */
const SEA_M = 0.15;
/** 貼地的最大邊長 */
const EDGE_M = 30;
/** 變流器與升壓箱：每隔這個距離一座，放在維修通道上 */
const STATION_STEP_M = 110;
const STATION_MIN_AREA_M2 = 9000;

export interface FieldGeometry {
  panels: THREE.BufferGeometry;
  stations: THREE.BufferGeometry | null;
}

class Buffers {
  readonly pos: number[] = [];
  readonly normal: number[] = [];
  readonly extra: number[] = [];
  readonly row: number[] = [];
  readonly index: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }
}

const signedArea = (r: ArrayLike<number>): number => {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
};

/** 邊長切到 EDGE_M 以下；方向統一（外環為正、內環為負） */
function dense(ring: Float32Array, hole: boolean): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, az, bx, bz] = [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]];
    const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / EDGE_M));
    for (let s = 0; s < k; s++) out.push(new THREE.Vector2(ax + ((bx - ax) * s) / k, az + ((bz - az) * s) / k));
  }
  if (signedArea(ring) > 0 === hole) out.reverse();
  return out;
}

/** 列座標：s 向板面朝向增加，t 沿列方向 */
export function rowAxes(bearing: number): { s: readonly [number, number]; t: readonly [number, number] } {
  const s = [Math.sin(bearing), Math.cos(bearing)] as const;
  return { s, t: [s[1], -s[0]] };
}

/**
 * 把多塊場地合併成一個網格。ground：地面高度（世界座標）；頂點以 (ox, oz) 為原點，y 為世界高度。
 */
export function buildFieldGeometry(fields: readonly SolarField[], ox: number, oz: number, ground: (x: number, z: number) => number): FieldGeometry {
  const [p, s] = [new Buffers(), new Buffers()];
  for (const f of fields) {
    addPanels(p, f, f.x - ox, f.z - oz, ground);
    if (!f.floating) addStations(s, f, f.x - ox, f.z - oz, ground);
  }
  const finish = (b: Buffers, extra: string): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
    g.setAttribute(extra, new THREE.Float32BufferAttribute(b.extra, 3));
    if (b.row.length) g.setAttribute('aRow', new THREE.Float32BufferAttribute(b.row, 3));
    g.setIndex(b.index);
    g.computeBoundingSphere();
    return g;
  };
  return { panels: finish(p, 'aField'), stations: s.count ? finish(s, 'color') : null };
}

function addPanels(out: Buffers, f: SolarField, dx: number, dz: number, ground: (x: number, z: number) => number): void {
  const layout = f.floating ? FLOATING_LAYOUT : GROUND_LAYOUT;
  const top = layout.high + TOP_M;
  const rings = f.rings.map((r, i) => dense(r, i > 0));
  const faces = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1));
  const flat: number[] = [];
  for (const r of rings) for (const p of r) flat.push(p.x, p.y);
  const fine = subdivideArea(flat, faces.flat(), EDGE_M);
  const n = fine.verts.length / 2;
  const base = new Float64Array(n);
  for (let i = 0; i < n; i++) base[i] = ground(f.x + fine.verts[i * 2], f.z + fine.verts[i * 2 + 1]);
  // 浮動式：水庫與湖泊用資料的水位；魚塭、埤塘的水面貼著地形，海面不低於 SEA_M
  if (f.floating) {
    if (Number.isNaN(f.level)) base.forEach((v, i) => (base[i] = Math.max(v, SEA_M)));
    else base.fill(f.level);
  }
  const axes = rowAxes(f.bearing);
  const origin = out.count;
  const add = (x: number, z: number, y: number, h: number): number => {
    out.pos.push(x + dx, y + h, z + dz);
    out.normal.push(0, 1, 0);
    out.extra.push(x * axes.s[0] + z * axes.s[1], x * axes.t[0] + z * axes.t[1], h);
    out.row.push(axes.s[0], axes.s[1], f.floating ? 1 : 0);
    return out.count - 1;
  };
  for (let i = 0; i < n; i++) add(fine.verts[i * 2], fine.verts[i * 2 + 1], base[i], top);
  for (let i = 0; i < fine.index.length; i += 3) {
    const [a, b, c] = [fine.index[i], fine.index[i + 1], fine.index[i + 2]];
    // 頂面朝上
    const up = (fine.verts[b * 2 + 1] - fine.verts[a * 2 + 1]) * (fine.verts[c * 2] - fine.verts[a * 2]) - (fine.verts[b * 2] - fine.verts[a * 2]) * (fine.verts[c * 2 + 1] - fine.verts[a * 2 + 1]) > 0;
    out.index.push(origin + a, origin + (up ? b : c), origin + (up ? c : b));
  }
  // 側面：環上的點即為前 rings 個頂點，切點與頂面相同
  let first = 0;
  for (const r of rings) {
    const lower = r.map((p, i) => add(p.x, p.y, base[first + i], -BURY_M));
    const upper = r.map((p, i) => add(p.x, p.y, base[first + i], top));
    for (let i = 0; i < r.length; i++) {
      const j = (i + 1) % r.length;
      out.index.push(lower[i], upper[i], lower[j], upper[i], upper[j], lower[j]);
    }
    first += r.length;
  }
}

/** 變流器與升壓箱：放在維修通道上的箱體，長邊沿通道 */
export function stationSites(f: SolarField): Array<{ x: number; z: number }> {
  const ring = f.rings[0];
  if (Math.abs(signedArea(ring)) < STATION_MIN_AREA_M2) return [];
  const { s, t } = rowAxes(f.bearing);
  let [s0, s1, t0, t1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    const [a, b] = [ring[i] * s[0] + ring[i + 1] * s[1], ring[i] * t[0] + ring[i + 1] * t[1]];
    [s0, s1, t0, t1] = [Math.min(s0, a), Math.max(s1, a), Math.min(t0, b), Math.max(t1, b)];
  }
  const out: Array<{ x: number; z: number }> = [];
  // 每隔一條通道放一排
  for (let k = Math.ceil(t0 / BLOCK_M); (k + 1) * BLOCK_M - LANE_M / 2 < t1; k += 2) {
    const b = (k + 1) * BLOCK_M - LANE_M / 2;
    for (let a = s0 + STATION_STEP_M * 0.4; a < s1; a += STATION_STEP_M) {
      const [x, z] = [a * s[0] + b * t[0], a * s[1] + b * t[1]];
      if (insideField(f, x + 5 * s[0], z + 5 * s[1]) && insideField(f, x - 5 * s[0], z - 5 * s[1])) out.push({ x, z });
    }
  }
  return out;
}

const BOX_FACES = [
  [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 0, 1]],
  [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0], [0, 0, -1]],
  [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 0, 0]],
  [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1], [-1, 0, 0]],
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
] as const;

function addStations(out: Buffers, f: SolarField, dx: number, dz: number, ground: (x: number, z: number) => number): void {
  const { s, t } = rowAxes(f.bearing);
  // 箱體：沿通道的位置與長、寬、高、顏色
  const parts = [
    [0, 5.2, 1.9, 2.1, 0.66], // 變流器貨櫃
    [-3.9, 1.6, 1.6, 1.5, 0.3], // 升壓變壓器
    [0, 5.6, 2.2, 0.18, 0.42], // 基座
  ] as const;
  for (const p of stationSites(f)) {
    const y = ground(f.x + p.x, f.z + p.z);
    for (const [at, l, w, h, c] of parts) {
      for (const [a, b, d, e, nv] of BOX_FACES) {
        const i = out.count;
        for (const [u, v, q] of [a, b, d, e]) {
          const [du, dq] = [at + (u - 0.5) * l, (q - 0.5) * w];
          out.pos.push(p.x + dx + s[0] * du + t[0] * dq, y - 0.3 + v * (h + 0.3), p.z + dz + s[1] * du + t[1] * dq);
          out.normal.push(s[0] * nv[0] + t[0] * nv[2], nv[1], s[1] * nv[0] + t[1] * nv[2]);
          out.extra.push(c, c, c * 0.98);
        }
        out.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
      }
    }
  }
}
