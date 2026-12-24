import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { ZoneKind, type Zone } from './zoneData';

/**
 * 用地範圍的平面三角網：畫進地面圖（zoneMap.ts）用，不直接出現在場景中。
 * 重疊的範圍以深度決定上下：種類代碼大者在上，同類以面積小者在上，因此不需要排序與混色。
 */
export interface FlatMesh {
  /** 相對於原點的 x、z */
  pos: number[];
  /** 局部座標 u、v 與長寬 */
  frame: number[];
  /** 種類、參數、亂數、上下次序（0～1） */
  zone: number[];
  index: number[];
}

export const createFlatMesh = (): FlatMesh => ({ pos: [], frame: [], zone: [], index: [] });

/** 建物周圍鋪面的寬度（m） */
const APRON_M = 2.6;
/** 種類代碼的上限，次序換算用 */
const RANKS = 40;

/** 建物鋪面畫在大範圍的底之上、球道與球場之下；聚落的院落與菜園在街緣與街面之下 */
const RANK: Partial<Record<number, number>> = { [ZoneKind.apron]: 12.5, [ZoneKind.isleYard]: 26, [ZoneKind.isleLawn]: 26.5, [ZoneKind.isleGarden]: 26.5, [ZoneKind.isleTrack]: 27.5 };
const rankOf = (kind: number): number => RANK[kind] ?? kind;

export function orderOf(kind: number, areaM2: number): number {
  const small = 1 - Math.min(1, Math.log2(1 + areaM2) / 24);
  return (rankOf(kind) + small * 0.49) / RANKS;
}

export function ringArea(r: ArrayLike<number>): number {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return Math.abs(a) / 2;
}

export function emitZone(m: FlatMesh, zone: Zone, ox: number, oz: number): void {
  const base = m.pos.length / 2;
  const [c, s] = [Math.cos(zone.angle), Math.sin(zone.angle)];
  const order = orderOf(zone.kind, ringArea(zone.rings[0]));
  const rings = zone.rings.map((r) => Array.from({ length: r.length / 2 }, (_, i) => new THREE.Vector2(r[i * 2], r[i * 2 + 1])));
  for (const p of rings.flat()) {
    const [dx, dz] = [p.x + zone.x - zone.fx, p.y + zone.z - zone.fz];
    m.pos.push(p.x + zone.x - ox, p.y + zone.z - oz);
    m.frame.push(dx * c + dz * s, dz * c - dx * s, zone.w, zone.d);
    m.zone.push(zone.kind, zone.param, zone.seed, order);
  }
  for (const t of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) m.index.push(base + t[0], base + t[1], base + t[2]);
}

/** 建物周圍的鋪面：沿外牆的帶狀四邊形；中間被建物蓋住，不必填滿 */
export function emitApron(m: FlatMesh, it: YardItem, ox: number, oz: number): void {
  const [c, s] = [Math.cos(it.angle), Math.sin(it.angle)];
  const ring = it.ring ?? [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([i, j]) => [(i * it.w * c - j * it.d * s) / 2, (i * it.w * s + j * it.d * c) / 2]);
  const order = orderOf(ZoneKind.apron, it.w * it.d);
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, az, bx, bz] = [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.2) continue;
    const [ux, uz] = [((bx - ax) / len) * APRON_M, ((bz - az) / len) * APRON_M];
    const base = m.pos.length / 2;
    for (const [x, z] of [[ax - ux - uz, az - uz + ux], [bx + ux - uz, bz + uz + ux], [bx + ux + uz, bz + uz - ux], [ax - ux + uz, az - uz - ux]]) {
      m.pos.push(x + it.x - ox, z + it.z - oz);
      m.frame.push(x, z, it.w, it.d);
      m.zone.push(ZoneKind.apron, 0, it.seed, order);
    }
    m.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

export function toFlatGeometry(m: FlatMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = m.pos.length / 2;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.pos), 2));
  g.setAttribute('aFrame', new THREE.BufferAttribute(new Float32Array(m.frame), 4));
  g.setAttribute('aZone', new THREE.BufferAttribute(new Float32Array(m.zone), 4));
  g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(m.index) : new Uint16Array(m.index), 1));
  // 只有兩個分量，three 無法自行計算範圍；是否繪製由 zoneMap.ts 判斷
  g.boundingSphere = new THREE.Sphere();
  return g;
}
