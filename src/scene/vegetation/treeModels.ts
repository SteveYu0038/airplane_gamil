// 全島植被的樹木模型（近景 3D）與遠景樹圖集烘焙。第五輪第四批起改為「樹幹＋枝葉卡片」。
//
// - 模型以公尺為單位、樹根在原點。樹冠由數十片枝葉卡片組成，貼圖為 foliage_v02.webp（tools/vegetation/bake_foliage_atlas.py）。
// - 樹冠法線以「由樹冠中心向外」為主、卡片本身的方向為輔：受光柔和，又保有葉叢的明暗變化。
// - 頂點顏色＝樹種基色 × 環境光遮蔽（樹冠內側、下方較暗）；vegLeaf＝樹冠的遮蔽值（樹幹為 0）。
// - 遠景圖集：同一批模型在初始化時由 4 個方位 × 3 個仰角烘焙出顏色與法線，遠景面片依視角取用，受光與近景一致。

import * as THREE from 'three';
import { Species } from './vegetationRules';

export interface TreeModel {
  geometry: THREE.BufferGeometry;
  /** 樹高、樹冠最大寬度（公尺）與樹冠中心高度（樹影用） */
  height: number;
  width: number;
  crownY: number;
  /** 樹冠基色（線性） */
  foliage: THREE.Color;
}

/** foliage_v02.webp 的格（4 欄 × 3 列，每格 512²） */
export const TILE = { broadA: 0, broadB: 1, conifer: 2, pine: 3, frond: 4, bamboo: 5, shrub: 6, bark: 7, casuarina: 8, acacia: 9, pandanus: 10, coconut: 11 } as const;
export const FOLIAGE_COLS = 4;
export const FOLIAGE_ROWS = 3;
export const FOLIAGE_TILE_PX = 512;
/** 貼圖每格正規化後的線性平均亮度（與烘焙腳本的 MEAN 一致） */
export const FOLIAGE_MEAN = 0.3;

/** 每個樹種的造型（模型索引）；同一樹種以位置雜湊選用 */
export const SPECIES_MODELS: Readonly<Record<Species, readonly number[]>> = {
  [Species.Broadleaf]: [0, 1, 2],
  [Species.Conifer]: [3, 4],
  [Species.Palm]: [5],
  [Species.Bamboo]: [6],
  [Species.Pine]: [4],
  [Species.Casuarina]: [7],
  [Species.CasuarinaWind]: [8],
  [Species.Acacia]: [9],
  [Species.Pandanus]: [10],
  [Species.Coconut]: [11],
  [Species.Scrub]: [12],
  [Species.Grass]: [13],
};
export const MODEL_COUNT = 14;

/** 可重現的亂數（mulberry32） */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 色彩以 sRGB 指定，轉成線性存入頂點顏色 */
const srgb = (hex: number) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

interface Blob {
  c: THREE.Vector3;
  /** 水平與垂直半徑 */
  r: number;
  ry: number;
}

class Builder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly leaf: number[] = [];
  private readonly idx: number[] = [];

  constructor(readonly rand: () => number) {}

  between(a: number, b: number): number {
    return a + (b - a) * this.rand();
  }

  private vert(p: THREE.Vector3, n: THREE.Vector3, tile: number, u: number, v: number, c: THREE.Color, shade: number, leaf: number, inset = 3): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    // 內縮幾個像素，避免 mipmap 取到相鄰格；小卡片在畫面上縮得多，要內縮更多
    const m = inset / FOLIAGE_TILE_PX;
    this.uv.push(((tile % FOLIAGE_COLS) + m + (1 - 2 * m) * u) / FOLIAGE_COLS, 1 - (Math.floor(tile / FOLIAGE_COLS) + 1 - m - (1 - 2 * m) * v) / FOLIAGE_ROWS);
    this.col.push(c.r * shade, c.g * shade, c.b * shade);
    this.leaf.push(leaf);
    return this.pos.length / 3 - 1;
  }

  /** 沿路徑的錐形樹幹或枝條；ao0 為起點的遮蔽 */
  limb(path: THREE.Vector3[], r0: number, r1: number, sides: number, color: THREE.Color, ao0 = 0.75): void {
    const rings: number[] = [];
    const n = path.length;
    let len = 0;
    for (let i = 0; i < n; i++) {
      const d = V().subVectors(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)]).normalize();
      const a = Math.abs(d.y) > 0.95 ? V(1, 0, 0) : V(0, 1, 0);
      const s = V().crossVectors(a, d).normalize();
      const t = V().crossVectors(d, s);
      if (i) len += path[i].distanceTo(path[i - 1]);
      const k = i / (n - 1);
      const r = r0 + (r1 - r0) * k;
      rings.push(this.pos.length / 3);
      for (let j = 0; j <= sides; j++) {
        const w = (j / sides) * Math.PI * 2;
        const o = V().addScaledVector(s, Math.cos(w)).addScaledVector(t, Math.sin(w));
        this.vert(V().copy(path[i]).addScaledVector(o, r), o, TILE.bark, j / sides, (len / 6) % 1, color, ao0 + (1 - ao0) * Math.min(1, k * 1.6), 0);
      }
    }
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < sides; j++) {
        const a = rings[i] + j;
        const b = rings[i + 1] + j;
        this.idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
  }

  /**
   * 枝葉卡片：o＝卡片中心、x／y＝半寬與半高向量。
   * shadeAt 回傳某點的遮蔽，normalAt 回傳樹冠法線（與卡片法線混合）。
   */
  card(o: THREE.Vector3, x: THREE.Vector3, y: THREE.Vector3, tile: number, color: THREE.Color, normalAt: (p: THREE.Vector3) => THREE.Vector3, shadeAt: (p: THREE.Vector3) => number, own = 0.35, inset = 3): void {
    const face = V().crossVectors(x, y).normalize();
    const base = this.pos.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const p = V().copy(o).addScaledVector(x, u * 2 - 1).addScaledVector(y, v * 2 - 1);
      const n = normalAt(p);
      if (face.dot(n) < 0) face.negate();
      const s = shadeAt(p);
      this.vert(p, V().copy(n).addScaledVector(face, own).normalize(), tile, u, v, color, s, Math.max(0.01, s), inset);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** 沿曲線的帶狀葉（針葉枝條、羽狀葉）：path 為中線、side 為半寬向量；fold＞0 時左右兩半下折 */
  ribbon(path: THREE.Vector3[], side: THREE.Vector3, half: number, tile: number, color: THREE.Color, normalAt: (p: THREE.Vector3) => THREE.Vector3, shade: (k: number) => number, fold = 0): void {
    const n = path.length;
    const cols = fold > 0 ? [-1, 0, 1] : [-1, 1];
    const base = this.pos.length / 3;
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1);
      const d = V().subVectors(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)]).normalize();
      const up = V().crossVectors(side, d).normalize();
      if (up.y < 0) up.negate();
      for (const c of cols) {
        const p = V().copy(path[i]).addScaledVector(side, c * half);
        p.addScaledVector(up, -Math.abs(c) * fold * half);
        const s = shade(k);
        const nn = V().copy(normalAt(p)).addScaledVector(up, 0.5).addScaledVector(side, c * fold * 0.8).normalize();
        this.vert(p, nn, tile, c * 0.5 + 0.5, k, color, s, Math.max(0.01, s));
      }
    }
    const w = cols.length;
    for (let i = 0; i < n - 1; i++)
      for (let c = 0; c < w - 1; c++) {
        const a = base + i * w + c;
        this.idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
      }
  }

  build(crownY: number, foliage: THREE.Color): TreeModel {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('vegLeaf', new THREE.Float32BufferAttribute(this.leaf, 1));
    g.setIndex(this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const b = g.boundingBox!;
    return { geometry: g, height: b.max.y, width: Math.max(b.max.x - b.min.x, b.max.z - b.min.z), crownY, foliage };
  }
}

/** 在樹冠團塊表面布置枝葉卡片：均勻分布（費氏球面），落在其他團塊內部的略過 */
function foliageOnBlobs(b: Builder, blobs: Blob[], per: number, size: [number, number], tiles: readonly number[], color: THREE.Color, center: THREE.Vector3, reach: number): void {
  const lo = Math.min(...blobs.map((k) => k.c.y - k.ry));
  const hi = Math.max(...blobs.map((k) => k.c.y + k.ry));
  const normalAt = (p: THREE.Vector3) => {
    const n = V().subVectors(p, center);
    n.y = n.y * 1.2 + reach * 0.35;
    return n.normalize();
  };
  const shadeAt = (p: THREE.Vector3) => {
    const h = THREE.MathUtils.clamp((p.y - lo) / (hi - lo), 0, 1);
    const out = THREE.MathUtils.clamp(p.distanceTo(center) / reach, 0, 1);
    return (0.42 + 0.58 * Math.pow(h, 0.8)) * (0.55 + 0.45 * out);
  };
  blobs.forEach((k, bi) => {
    const count = Math.round(per * k.r * k.r);
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * (i + 0.5)) / count;
      const a = i * 2.39996 + bi * 1.3;
      const s = Math.sqrt(1 - y * y);
      const dir = V(Math.cos(a) * s, y, Math.sin(a) * s);
      // 半徑略有伸縮：輪廓才不會是光滑的球
      const jr = b.between(0.8, 1.14);
      const p = V(k.c.x + dir.x * k.r * jr, k.c.y + dir.y * k.ry * jr, k.c.z + dir.z * k.r * jr);
      if (blobs.some((o, oi) => oi !== bi && Math.hypot((p.x - o.c.x) / o.r, (p.y - o.c.y) / o.ry, (p.z - o.c.z) / o.r) < 0.72)) continue;
      // 底面的葉叢較少
      if (dir.y < -0.55 && b.rand() < 0.5) continue;
      const n = V(dir.x + b.between(-0.75, 0.75), dir.y * 0.8 + 0.25 + b.between(-0.6, 0.6), dir.z + b.between(-0.75, 0.75)).normalize();
      const t = V().crossVectors(Math.abs(n.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0), n).normalize();
      const q = V().crossVectors(n, t);
      const w = b.rand() * Math.PI * 2;
      const h = b.between(size[0], size[1]) / 2;
      const x = V().addScaledVector(t, Math.cos(w)).addScaledVector(q, Math.sin(w)).multiplyScalar(h);
      const z = V().crossVectors(n, x).normalize().multiplyScalar(h);
      b.card(p, x, z, tiles[i % tiles.length], color, normalAt, shadeAt);
    }
  });
}

/** 樹基的灌木與草叢：遮住樹幹與地面的交線 */
function undergrowth(b: Builder, count: number, radius: number, color: THREE.Color): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + b.between(-0.4, 0.4);
    const r = radius * b.between(0.35, 1);
    const w = b.between(1.0, 1.7);
    const h = b.between(0.8, 1.4);
    const dir = a + b.between(-0.6, 0.6);
    b.card(V(Math.cos(a) * r, h - 0.1, Math.sin(a) * r), V(-Math.sin(dir) * w, 0, Math.cos(dir) * w), V(0, h, 0), TILE.shrub, color, (p) => V(p.x * 0.4, 1.6, p.z * 0.4).normalize(), (p) => 0.45 + 0.4 * Math.min(1, Math.max(0, p.y / 2.2)), 0.2);
  }
}

const BARK = srgb(0x74695b);

/** 闊葉樹：圓整樹冠（樟樹、殼斗科等的概括外形） */
function broadleafRound(): TreeModel {
  const b = new Builder(random(11));
  const leaf = srgb(0x3a6228);
  const blobs: Blob[] = [
    { c: V(0, 9.2, 0), r: 3.3, ry: 3.1 },
    { c: V(2.6, 7.6, 0.8), r: 2.5, ry: 2.1 },
    { c: V(-2.4, 7.9, -1.0), r: 2.6, ry: 2.2 },
    { c: V(0.6, 7.2, 2.7), r: 2.4, ry: 2.0 },
    { c: V(-0.8, 7.0, -2.8), r: 2.3, ry: 1.9 },
    { c: V(0.7, 11.2, -0.3), r: 2.1, ry: 1.9 },
  ];
  b.limb([V(0, -0.6, 0), V(0.05, 2.4, 0.05), V(-0.1, 5.2, 0), V(0.1, 8.4, 0)], 0.46, 0.16, 7, BARK, 0.5);
  for (const k of blobs.slice(1, 5)) b.limb([V(0, 4.3 + b.between(0, 1.1), 0), V(k.c.x * 0.55, k.c.y - 1.3, k.c.z * 0.55), V(k.c.x, k.c.y + 0.2, k.c.z)], 0.2, 0.05, 4, BARK, 0.7);
  foliageOnBlobs(b, blobs, 3.5, [2.3, 3.1], [TILE.broadA, TILE.broadB], leaf, V(0, 7.6, 0), 5.2);
  undergrowth(b, 4, 2.4, leaf);
  return b.build(8.4, leaf);
}

/** 闊葉樹：寬闊、層狀樹冠（榕樹、相思樹等的概括外形） */
function broadleafWide(): TreeModel {
  const b = new Builder(random(23));
  const leaf = srgb(0x44682c);
  const blobs: Blob[] = [
    { c: V(0.4, 8.3, 0.2), r: 3.0, ry: 1.9 },
    { c: V(3.6, 7.0, -0.6), r: 2.5, ry: 1.5 },
    { c: V(-3.3, 7.3, 1.2), r: 2.6, ry: 1.5 },
    { c: V(-1.0, 6.4, -3.4), r: 2.4, ry: 1.4 },
    { c: V(1.2, 6.2, 3.5), r: 2.4, ry: 1.4 },
  ];
  b.limb([V(0, -0.6, 0), V(0.2, 1.8, 0.1), V(0.1, 3.4, 0)], 0.55, 0.36, 7, BARK, 0.5);
  for (const k of blobs) b.limb([V(0.1, 3.1, 0), V(k.c.x * 0.45, 4.9, k.c.z * 0.45), V(k.c.x * 0.95, k.c.y - 0.2, k.c.z * 0.95)], 0.27, 0.06, 5, BARK, 0.65);
  foliageOnBlobs(b, blobs, 3.6, [2.2, 3.0], [TILE.broadB, TILE.broadB, TILE.broadA], leaf, V(0, 5.2, 0), 6.0);
  return b.build(7.1, leaf);
}

/** 闊葉樹：較高、較窄（楠木、烏心石、楓香等的概括外形） */
function broadleafTall(): TreeModel {
  const b = new Builder(random(37));
  const leaf = srgb(0x35592b);
  const blobs: Blob[] = [
    { c: V(0, 12.8, 0), r: 2.3, ry: 2.4 },
    { c: V(1.5, 10.2, 0.7), r: 2.3, ry: 2.3 },
    { c: V(-1.5, 9.6, -0.5), r: 2.4, ry: 2.3 },
    { c: V(0.3, 7.6, -1.7), r: 2.1, ry: 1.9 },
    { c: V(-0.4, 7.1, 1.8), r: 2.2, ry: 1.9 },
  ];
  b.limb([V(0, -0.6, 0), V(-0.05, 4, 0.05), V(0.1, 8.5, 0), V(0, 12.4, 0)], 0.4, 0.1, 6, BARK, 0.5);
  for (const k of blobs.slice(1)) b.limb([V(0, k.c.y - 2.6, 0), V(k.c.x, k.c.y, k.c.z)], 0.13, 0.04, 4, BARK, 0.7);
  foliageOnBlobs(b, blobs, 3.8, [2.0, 2.8], [TILE.broadA, TILE.broadB], leaf, V(0, 9.4, 0), 4.6);
  undergrowth(b, 3, 2.0, leaf);
  return b.build(10, leaf);
}

/** 針葉樹：錐形、枝條輪生（冷杉、雲杉、柳杉的概括外形） */
function coniferCone(): TreeModel {
  const b = new Builder(random(41));
  const leaf = srgb(0x2b4a33);
  const bark = srgb(0x65523f);
  const H = 23;
  b.limb([V(0, -0.8, 0), V(0, 8, 0), V(0, 16, 0), V(0, H - 1.4, 0)], 0.44, 0.05, 6, bark, 0.5);
  const levels = 18;
  for (let i = 0; i < levels; i++) {
    const k = i / (levels - 1);
    const y = 4.2 + (H - 6.4) * k;
    const R = 3.7 * Math.pow(1 - k, 0.85) + 0.65;
    const n = k > 0.75 ? 5 : 7;
    for (let j = 0; j < n; j++) {
      const a = ((j + (i % 2) * 0.5) / n) * Math.PI * 2 + b.between(-0.2, 0.2);
      const L = R * b.between(0.86, 1.12);
      const dir = V(Math.cos(a), 0, Math.sin(a));
      const lift = THREE.MathUtils.lerp(-0.1, 0.55, k);
      const y0 = y + b.between(-0.35, 0.35);
      const path = [0, 0.55, 1].map((t) => V(dir.x * L * t, y0 + L * (lift * t - 0.34 * t * t), dir.z * L * t));
      // 枝條繞軸左右傾斜：從側面與上方看都有面積
      const roll = (j % 2 ? 1 : -1) * b.between(0.35, 0.85);
      const side = V(-Math.sin(a) * Math.cos(roll), Math.sin(roll), Math.cos(a) * Math.cos(roll));
      b.ribbon(path, side, L * 0.36 + 0.1, TILE.conifer, leaf, (p) => V(p.x, 0.9, p.z).normalize(), (t) => (0.38 + 0.62 * t) * (0.62 + 0.38 * k));
    }
  }
  for (const a of [0.3, 1.87]) b.card(V(0, H - 1.2, 0), V(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42), V(0, 1.4, 0), TILE.conifer, leaf, (p) => V(p.x, 1, p.z).normalize(), () => 1);
  return b.build(11, leaf);
}

/** 針葉樹：樹冠較開展、上部成層（鐵杉、二葉松的概括外形） */
function coniferLayered(): TreeModel {
  const b = new Builder(random(53));
  const leaf = srgb(0x35523a);
  const bark = srgb(0x6b5442);
  b.limb([V(0, -0.8, 0), V(0.3, 6, 0.1), V(0.1, 12, -0.2), V(0.2, 17.2, 0)], 0.46, 0.09, 6, bark, 0.5);
  const crown = V(0, 11.5, 0);
  for (let i = 0; i < 13; i++) {
    const k = i / 12;
    const a = i * 2.39996 + 0.5;
    const y = 7.4 + 10.0 * k;
    const L = THREE.MathUtils.lerp(4.4, 1.3, Math.pow(k, 1.3)) * b.between(0.8, 1.1);
    const tip = V(Math.cos(a) * L, y + 0.5, Math.sin(a) * L);
    b.limb([V(0.1, y - 0.7, 0), V(tip.x * 0.55, y - 0.15, tip.z * 0.55), tip], 0.11, 0.03, 3, bark, 0.7);
    const n = k > 0.8 ? 4 : 6;
    for (let j = 0; j < n; j++) {
      const t = 0.42 + (0.66 * j) / (n - 1);
      const p = V(tip.x * t + b.between(-0.75, 0.75), y + 0.35 + b.between(-0.15, 0.55), tip.z * t + b.between(-0.75, 0.75));
      const nn = V(b.between(-0.75, 0.75), 1, b.between(-0.75, 0.75)).normalize();
      const x = V().crossVectors(nn, V(Math.cos(j * 2.1), 0, Math.sin(j * 2.1))).normalize();
      const z = V().crossVectors(nn, x);
      const h = b.between(0.95, 1.35);
      b.card(p, x.multiplyScalar(h), z.multiplyScalar(h), TILE.pine, leaf, (q) => V((q.x - crown.x) * 0.5, 2.0, (q.z - crown.z) * 0.5).normalize(), (q) => 0.5 + 0.5 * THREE.MathUtils.clamp((Math.hypot(q.x, q.z) / 4.5) * 0.6 + k * 0.5, 0, 1));
    }
  }
  return b.build(12.5, leaf);
}

/** 檳榔（南部低海拔農地常見）：細直樹幹約 11 m、頂端一叢羽狀葉 */
function palm(): TreeModel {
  const b = new Builder(random(67));
  const bark = srgb(0x9c9484);
  const shaft = srgb(0x7f9a4c);
  const leaf = srgb(0x527a30);
  b.limb([V(0, -0.5, 0), V(0.06, 4, 0.03), V(0, 8, 0), V(0.03, 10.4, 0)], 0.15, 0.1, 6, bark, 0.65);
  b.limb([V(0.03, 10.3, 0), V(0.03, 11.7, 0)], 0.16, 0.11, 6, shaft, 0.9);
  for (let k = 0; k < 9; k++) {
    const a = k * 2.39996;
    const rise = 1 - k / 9;
    const L = b.between(2.5, 3.0);
    const path = [0, 0.3, 0.65, 1].map((t) => V(Math.cos(a) * L * t * (0.72 + 0.28 * (1 - rise)), 11.6 + Math.sin(t * 2.1) * (0.35 + 1.1 * rise) - t * t * (1.7 - 0.8 * rise), Math.sin(a) * L * t * (0.72 + 0.28 * (1 - rise))));
    b.ribbon(path, V(-Math.sin(a), 0, Math.cos(a)), 0.78, TILE.frond, leaf, (p) => V(p.x * 0.5, 1.2, p.z * 0.5).normalize(), (t) => 0.62 + 0.38 * t, 0.42);
  }
  return b.build(11.4, leaf);
}

/** 竹叢（孟宗竹、桂竹、刺竹等的概括外形）：竿向外彎、上半部葉叢下垂 */
function bamboo(): TreeModel {
  const b = new Builder(random(79));
  const culm = srgb(0x8a9a52);
  const leaf = srgb(0x55792e);
  const center = V(0, 6.6, 0);
  for (let k = 0; k < 11; k++) {
    const a = k * 2.39996;
    const r = 0.25 + 0.85 * Math.sqrt(k / 11);
    const lean = b.between(1.1, 3.0);
    const H = b.between(9.2, 11.6);
    const dir = V(Math.cos(a), 0, Math.sin(a));
    const at = (t: number) => V(dir.x * (r + lean * t * t * t), H * (t - 0.1 * t * t * t), dir.z * (r + lean * t * t * t));
    b.limb([at(-0.03), at(0.4), at(0.75), at(1)], 0.06, 0.015, 3, culm, 0.55);
    for (let j = 0; j < 6; j++) {
      const t = 0.42 + 0.115 * j;
      const p = at(t);
      p.x += b.between(-0.7, 0.7);
      p.z += b.between(-0.7, 0.7);
      const w = b.rand() * Math.PI * 2;
      const h = b.between(0.95, 1.35);
      // 葉叢接近直立、略向外傾，葉尖朝下
      b.card(p, V(Math.cos(w) * h, 0, Math.sin(w) * h), V(dir.x * 0.35 * h, h * 0.95, dir.z * 0.35 * h), TILE.bamboo, leaf, (q) => V(q.x - center.x, (q.y - center.y) * 0.7 + 1.6, q.z - center.z).normalize(), (q) => 0.45 + 0.55 * THREE.MathUtils.clamp((q.y - 3.5) / 6.5, 0, 1));
    }
  }
  return b.build(7.4, leaf);
}

/**
 * 木麻黃：主幹直立、樹冠狹長而疏鬆，枝條斜上、綠色小枝下垂。
 * 樹高取海岸造林樣區的平均值 8.6～13.0 m（來源見 docs/coastal-trees-r6f.md）。
 */
function casuarina(): TreeModel {
  const b = new Builder(random(97));
  const leaf = srgb(0x4a5a41);
  const bark = srgb(0x7d7064);
  const H = 10.8;
  const trunk = (y: number) => V(0.2 * Math.sin(y * 0.42), y, 0.16 * Math.sin(y * 0.31 + 1.2));
  b.limb([trunk(-0.6), trunk(3.2), trunk(6.8), trunk(H - 0.8)], 0.17, 0.03, 6, bark, 0.5);
  const N = 30;
  for (let i = 0; i < N; i++) {
    const k = i / (N - 1);
    const y = 1.7 + (H - 2.9) * k;
    const a = i * 2.39996 + b.between(-0.35, 0.35);
    // 樹冠最寬處約在三分之一高度，往上逐漸收尖；長短不一，輪廓參差
    const L = (0.4 + 2.05 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.24 + 0.74 * k)), 0.9)) * b.between(0.6, 1.25);
    const dir = V(Math.cos(a), 0, Math.sin(a));
    const o = trunk(y);
    const lift = b.between(0.5, 0.95) + 0.6 * k;
    const tip = V(o.x + dir.x * L, y + L * lift, o.z + dir.z * L);
    if (k < 0.7 && i % 3 !== 2) b.limb([o, V(o.x + dir.x * L * 0.5, y + L * lift * 0.4, o.z + dir.z * L * 0.5), tip], 0.04, 0.01, 3, bark, 0.6);
    // 每根枝條三片枝葉，各朝不同方向，由任何角度看都有疏密
    for (let j = 0; j < 3; j++) {
      const t = [0.45, 0.95, 0.8][j];
      const w = a + [0.2, 1.4, -1.15][j] + b.between(-0.3, 0.3);
      const h = b.between(0.8, 1.15) * (1 - 0.3 * k);
      const p = V(o.x + dir.x * L * t, y + L * lift * t + h * 0.5, o.z + dir.z * L * t);
      const up = V(dir.x * 0.5, 1, dir.z * 0.5).normalize();
      const x = V(-Math.sin(w), 0, Math.cos(w));
      x.addScaledVector(up, -x.dot(up)).normalize();
      b.card(p, x.multiplyScalar(h * 0.85), up.multiplyScalar(h * 1.2), TILE.casuarina, leaf, (q) => V(q.x, 0.75 + (q.y - 6) * 0.1, q.z).normalize(), (q) => 0.5 + 0.5 * THREE.MathUtils.clamp(0.25 + (0.45 * Math.hypot(q.x, q.z)) / 2.2 + 0.35 * (q.y / H), 0, 1));
    }
  }
  // 樹梢
  for (const a of [0.4, 1.9]) b.card(V(trunk(H).x, H + 0.1, trunk(H).z), V(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5), V(0, 1.0, 0), TILE.casuarina, leaf, (q) => V(q.x, 0.9, q.z).normalize(), () => 1);
  return b.build(6.2, leaf);
}

/** 第一線的木麻黃：長年受同一方向強風，樹幹傾斜、枝條集中在下風側（模型的 +X），迎風面只剩短枝 */
function casuarinaWind(): TreeModel {
  const b = new Builder(random(101));
  const leaf = srgb(0x4e5c42);
  const bark = srgb(0x85796c);
  const H = 8.2;
  const trunk = (t: number) => V(0.35 * t + 2.3 * t * t, H * (0.98 * t - 0.12 * t * t), 0.22 * Math.sin(t * 5));
  b.limb([trunk(-0.05), trunk(0.3), trunk(0.6), trunk(0.92)], 0.2, 0.04, 6, bark, 0.5);
  for (let i = 0; i < 24; i++) {
    const k = i / 23;
    const t = 0.26 + 0.7 * k;
    const o = trunk(t);
    // 方位集中在下風側 ±100°
    const a = Math.sin(i * 2.39996) * 1.75;
    const lee = 0.5 + 0.5 * Math.cos(a);
    const L = (0.6 + 2.1 * lee) * b.between(0.75, 1.15) * (1 - 0.35 * k);
    const dir = V(Math.cos(a), 0, Math.sin(a));
    const lift = 0.22 + 0.3 * k;
    const tip = V(o.x + dir.x * L, o.y + L * lift, o.z + dir.z * L);
    if (i % 5 !== 4) b.limb([o, V((o.x + tip.x) / 2, o.y + L * lift * 0.65, (o.z + tip.z) / 2), tip], 0.055, 0.012, 3, bark, 0.6);
    for (let j = 0; j < 3; j++) {
      const s = [0.55, 1.0, 0.85][j];
      const w = a + [0.2, 1.4, -1.0][j] + b.between(-0.3, 0.3);
      const h = b.between(0.75, 1.05);
      const p = V(o.x + dir.x * L * s, o.y + L * lift * s + h * 0.25, o.z + dir.z * L * s);
      // 小枝順風倒向下風側
      const up = V(0.75, 1, dir.z * 0.25).normalize();
      const x = V(-Math.sin(w), 0, Math.cos(w));
      x.addScaledVector(up, -x.dot(up)).normalize();
      b.card(p, x.multiplyScalar(h), up.multiplyScalar(h), TILE.casuarina, leaf, (q) => V(q.x - 1.6, 1.5 + (q.y - 5) * 0.2, q.z).normalize(), (q) => 0.5 + 0.5 * THREE.MathUtils.clamp(0.2 + 0.7 * (q.y / H) + 0.1 * lee, 0, 1));
    }
  }
  return b.build(5.2, leaf);
}

/** 相思樹：樹幹低處分叉、樹冠圓而細密，常成片生長在低海拔山坡與離島 */
function acacia(): TreeModel {
  const b = new Builder(random(107));
  const leaf = srgb(0x566b2f);
  const bark = srgb(0x6a6158);
  const blobs: Blob[] = [
    { c: V(0.3, 7.6, 0.1), r: 2.5, ry: 1.9 },
    { c: V(2.4, 6.3, 0.9), r: 2.0, ry: 1.5 },
    { c: V(-2.2, 6.6, -0.5), r: 2.1, ry: 1.6 },
    { c: V(-0.5, 6.0, 2.4), r: 1.9, ry: 1.4 },
    { c: V(0.7, 5.8, -2.4), r: 2.0, ry: 1.4 },
  ];
  b.limb([V(0, -0.6, 0), V(0.15, 1.1, 0.05), V(0.05, 2.3, 0)], 0.3, 0.22, 6, bark, 0.5);
  for (const k of blobs) b.limb([V(0.05, 2.1, 0), V(k.c.x * 0.5, 4.1, k.c.z * 0.5), V(k.c.x * 0.9, k.c.y, k.c.z * 0.9)], 0.16, 0.04, 4, bark, 0.65);
  foliageOnBlobs(b, blobs, 6.4, [1.6, 2.2], [TILE.acacia], leaf, V(0, 5.2, 0), 4.4);
  undergrowth(b, 3, 1.8, leaf);
  return b.build(6.2, leaf);
}

/** 林投：多莖叢生、莖頂各有一叢帶狀葉，貼近沙灘與礁岩海岸成片生長；樣區平均樹高 2.6 m */
function pandanus(): TreeModel {
  const b = new Builder(random(109));
  const leaf = srgb(0x5d7340);
  const bark = srgb(0x8b8272);
  for (let i = 0; i < 10; i++) {
    const a = i * 2.39996;
    const r = 1.75 * Math.sqrt((i + 0.3) / 10);
    const h = b.between(0.55, 1.5) * (1.15 - 0.28 * r);
    const top = V(Math.cos(a) * r, h, Math.sin(a) * r);
    b.limb([V(top.x * 0.45, -0.3, top.z * 0.45), V(top.x * 0.8, h * 0.5, top.z * 0.8), top], 0.07, 0.06, 4, bark, 0.5);
    const s = b.between(0.85, 1.1);
    for (let j = 0; j < 3; j++) {
      const w = a + (j * Math.PI) / 3 + b.between(-0.2, 0.2);
      const up = V(Math.cos(a) * 0.28 * r, 1, Math.sin(a) * 0.28 * r).normalize();
      const x = V(-Math.sin(w), 0, Math.cos(w));
      x.addScaledVector(up, -x.dot(up)).normalize();
      b.card(V().copy(top).addScaledVector(up, 0.44 * s), x.multiplyScalar(s), V().copy(up).multiplyScalar(s), TILE.pandanus, leaf, (q) => V(q.x * 0.5, 1.4, q.z * 0.5).normalize(), (q) => 0.45 + 0.55 * THREE.MathUtils.clamp(q.y / 2.2, 0, 1));
    }
  }
  return b.build(1.4, leaf);
}

/** 椰子：樹幹細長微彎、頂端一大叢下垂的羽狀葉（南部海岸與海邊聚落） */
function coconut(): TreeModel {
  const b = new Builder(random(113));
  const bark = srgb(0x978c7c);
  const leaf = srgb(0x5d7a33);
  const top = V(1.1, 9.6, 0.2);
  b.limb([V(0, -0.5, 0), V(0.2, 0.6, 0), V(0.75, 4.6, 0.1), top], 0.27, 0.13, 6, bark, 0.65);
  for (let k = 0; k < 15; k++) {
    const a = k * 2.39996;
    const rise = 1 - k / 14;
    const L = b.between(3.5, 4.3);
    const out = 0.62 + 0.38 * (1 - rise);
    const path = [0, 0.28, 0.62, 1].map((t) => V(top.x + Math.cos(a) * L * t * out, top.y + Math.sin(t * 2.0) * (0.25 + 1.9 * rise) - t * t * (2.6 - 1.5 * rise), top.z + Math.sin(a) * L * t * out));
    b.ribbon(path, V(-Math.sin(a), 0, Math.cos(a)), 0.95, TILE.coconut, leaf, (p) => V((p.x - top.x) * 0.5, 1.3, (p.z - top.z) * 0.5).normalize(), (t) => 0.6 + 0.4 * t, 0.5);
  }
  return b.build(9.4, leaf);
}

/** 低矮雜木叢：幾團貼地的枝葉，外圍有草；高約 2.6 m */
function scrub(): TreeModel {
  const b = new Builder(random(127));
  const leaf = srgb(0x4b6a30);
  const blobs: Blob[] = [
    { c: V(0.2, 1.25, 0.1), r: 1.25, ry: 1.0 },
    { c: V(1.7, 0.85, -0.5), r: 1.0, ry: 0.75 },
    { c: V(-1.5, 0.95, 0.7), r: 1.1, ry: 0.8 },
    { c: V(-0.4, 0.7, -1.7), r: 0.95, ry: 0.65 },
  ];
  foliageOnBlobs(b, blobs, 9, [1.0, 1.5], [TILE.broadB, TILE.acacia], leaf, V(0, 0.2, 0), 2.6);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996;
    const r = 2.0 + 0.9 * b.rand();
    const w = b.between(0.7, 1.1);
    const h = b.between(0.45, 0.8);
    const dir = a + b.between(-0.7, 0.7);
    b.card(V(Math.cos(a) * r, h - 0.05, Math.sin(a) * r), V(-Math.sin(dir) * w, 0, Math.cos(dir) * w), V(0, h, 0), TILE.shrub, leaf, (p) => V(p.x * 0.3, 1.6, p.z * 0.3).normalize(), (p) => 0.5 + 0.45 * THREE.MathUtils.clamp(p.y / 1.4, 0, 1), 0.2, 16);
  }
  return b.build(1.1, leaf);
}

/** 高草叢：十餘簇拱形下垂的細長葉，高約 1.3 m，草色偏黃綠；葉基的根部埋在地下 */
function grassClump(): TreeModel {
  const b = new Builder(random(131));
  const leaf = srgb(0x737c46);
  const N = 12;
  for (let i = 0; i < N; i++) {
    const a = i * 2.39996;
    const r = 2.5 * Math.sqrt((i + 0.3) / N);
    const h = b.between(0.72, 1.0) * (1.08 - 0.1 * r);
    const turn = b.rand() * Math.PI;
    const o = V(Math.cos(a) * r, h * 0.52, Math.sin(a) * r);
    for (let j = 0; j < 3; j++) {
      const w = turn + (j * Math.PI) / 3 + b.between(-0.15, 0.15);
      const lean = b.between(-0.12, 0.12);
      b.card(o, V(-Math.sin(w) * h * 1.15, 0, Math.cos(w) * h * 1.15), V(Math.cos(w) * lean, h, Math.sin(w) * lean), TILE.pandanus, leaf, (p) => V((p.x - o.x) * 0.5, 1.5, (p.z - o.z) * 0.5).normalize(), (p) => 0.42 + 0.58 * THREE.MathUtils.clamp(p.y / 1.2, 0, 1), 0.2, 24);
    }
  }
  return b.build(0.7, leaf);
}

export function buildTreeModels(): TreeModel[] {
  return [broadleafRound(), broadleafWide(), broadleafTall(), coniferCone(), coniferLayered(), palm(), bamboo(), casuarina(), casuarinaWind(), acacia(), pandanus(), coconut(), scrub(), grassClump()];
}

/** 遠景圖集：列＝模型，欄＝仰角 × 方位 */
export const IMPOSTOR_AZIMUTHS = 4;
export const IMPOSTOR_ELEVATIONS = [4, 38, 80] as const;
const COLS = IMPOSTOR_AZIMUTHS * IMPOSTOR_ELEVATIONS.length;
export const IMPOSTOR_CELL_PX = 192;

export interface ImpostorAtlas {
  color: THREE.WebGLRenderTarget;
  /** RGB＝模型座標系的法線、A＝是否為樹葉 */
  normal: THREE.WebGLRenderTarget;
  /** 每模型 × 每仰角的半寬、半高（公尺） */
  half: THREE.Vector2[];
  /** 每模型的取景中心高度（公尺） */
  centerY: number[];
}

const BAKE_VERTEX = /* glsl */ `
  attribute vec3 color;
  attribute float vegLeaf;
  varying vec2 vUv;
  varying vec3 vCol;
  varying vec3 vNor;
  varying float vLeaf;
  void main() {
    vUv = uv; vCol = color; vNor = normal; vLeaf = vegLeaf;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const BAKE_FRAGMENT = /* glsl */ `
  uniform sampler2D uFoliage;
  uniform float uMode;
  varying vec2 vUv;
  varying vec3 vCol;
  varying vec3 vNor;
  varying float vLeaf;
  void main() {
    vec4 t = texture2D(uFoliage, vUv);
    if (t.a < 0.4) discard;
    // 顏色存平方根（線性繪製目標只有 8 位元，暗部才有足夠階調）
    gl_FragColor = uMode < 0.5 ? vec4(sqrt(clamp(vCol * t.rgb / ${FOLIAGE_MEAN.toFixed(2)}, 0.0, 1.0)), 1.0) : vec4(normalize(vNor) * 0.5 + 0.5, step(0.001, vLeaf));
  }
`;

const COPY_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const COPY_FRAGMENT = /* glsl */ `
  uniform sampler2D uSrc;
  varying vec2 vUv;
  void main() { gl_FragColor = texture2D(uSrc, vUv); }
`;

/**
 * 以正交相機把模型烘焙成遠景圖集（直接作為繪製目標的貼圖，不讀回 CPU）。
 * WebGL 環境遺失後須重新呼叫。
 */
export function bakeImpostorAtlas(renderer: THREE.WebGLRenderer, models: TreeModel[], foliage: THREE.Texture, prev?: ImpostorAtlas): ImpostorAtlas {
  const W = IMPOSTOR_CELL_PX * COLS;
  const H = IMPOSTOR_CELL_PX * models.length;
  const make = () =>
    new THREE.WebGLRenderTarget(W, H, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
  // 每格先畫到兩倍大小、多重取樣的暫存目標，再縮小貼進圖集：
  // 圖集本身不必多重取樣（否則顯示記憶體會長期多占約 200 MiB），用完即釋放暫存目標
  const cell = new THREE.WebGLRenderTarget(IMPOSTOR_CELL_PX * 2, IMPOSTOR_CELL_PX * 2, { samples: 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const atlas: ImpostorAtlas = { color: prev?.color ?? make(), normal: prev?.normal ?? make(), half: [], centerY: [] };
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({ vertexShader: BAKE_VERTEX, fragmentShader: BAKE_FRAGMENT, side: THREE.DoubleSide, uniforms: { uFoliage: { value: foliage }, uMode: { value: 0 } } });
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 200);
  const copyMat = new THREE.ShaderMaterial({ vertexShader: COPY_VERTEX, fragmentShader: COPY_FRAGMENT, depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: { uSrc: { value: cell.texture } } });
  const copyMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copyMat);
  copyMesh.frustumCulled = false;
  const copyScene = new THREE.Scene().add(copyMesh);

  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const prevShadow = renderer.shadowMap.enabled;
  renderer.autoClear = false;
  renderer.shadowMap.enabled = false;

  const p = V();
  const right = V();
  const up = V();
  models.forEach((m, row) => {
    const cy = m.height / 2;
    atlas.centerY.push(cy);
    const mesh = new THREE.Mesh(m.geometry, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const pos = m.geometry.getAttribute('position');
    IMPOSTOR_ELEVATIONS.forEach((deg, e) => {
      const el = THREE.MathUtils.degToRad(deg);
      const views = Array.from({ length: IMPOSTOR_AZIMUTHS }, (_, a) => {
        const w = (a / IMPOSTOR_AZIMUTHS) * Math.PI * 2;
        return V(Math.sin(w) * Math.cos(el), Math.sin(el), Math.cos(w) * Math.cos(el));
      });
      // 四個方位共用同一取景範圍
      const half = new THREE.Vector2();
      for (const d of views) {
        right.crossVectors(V(0, 1, 0), d).normalize();
        up.crossVectors(d, right);
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i);
          p.y -= cy;
          half.set(Math.max(half.x, Math.abs(p.dot(right))), Math.max(half.y, Math.abs(p.dot(up))));
        }
      }
      half.multiplyScalar(1.03);
      atlas.half.push(half);
      cam.left = -half.x;
      cam.right = half.x;
      cam.top = half.y;
      cam.bottom = -half.y;
      cam.updateProjectionMatrix();
      views.forEach((d, a) => {
        cam.position.set(0, cy, 0).addScaledVector(d, 100);
        cam.up.set(0, 1, 0);
        cam.lookAt(0, cy, 0);
        const x = (e * IMPOSTOR_AZIMUTHS + a) * IMPOSTOR_CELL_PX;
        const y = row * IMPOSTOR_CELL_PX;
        for (const [mode, rt] of [[0, atlas.color], [1, atlas.normal]] as const) {
          renderer.setRenderTarget(cell);
          // 顏色背景為全 0（取用時除以透明度還原，葉緣不會混入黑色）；法線背景為朝上
          if (mode === 0) renderer.setClearColor(0x000000, 0);
          else renderer.setClearColor(new THREE.Color(0.5, 0.95, 0.5), 1);
          renderer.clear(true, true, true);
          mat.uniforms.uMode.value = mode;
          renderer.render(scene, cam);
          // 視口與裁切以繪製目標自身的設定為準（renderer.setViewport 會乘上螢幕像素比）
          rt.viewport.set(x, y, IMPOSTOR_CELL_PX, IMPOSTOR_CELL_PX);
          rt.scissor.set(x, y, IMPOSTOR_CELL_PX, IMPOSTOR_CELL_PX);
          rt.scissorTest = true;
          // mipmap 只在最後一格產生一次
          rt.texture.generateMipmaps = row === models.length - 1 && e === IMPOSTOR_ELEVATIONS.length - 1 && a === IMPOSTOR_AZIMUTHS - 1;
          renderer.setRenderTarget(rt);
          renderer.render(copyScene, cam);
        }
      });
    });
    scene.remove(mesh);
  });

  for (const rt of [atlas.color, atlas.normal]) {
    rt.viewport.set(0, 0, W, H);
    rt.scissor.set(0, 0, W, H);
    rt.scissorTest = false;
  }
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClear, prevAlpha);
  renderer.autoClear = prevAutoClear;
  renderer.shadowMap.enabled = prevShadow;
  mat.dispose();
  copyMat.dispose();
  copyMesh.geometry.dispose();
  cell.dispose();
  return atlas;
}
