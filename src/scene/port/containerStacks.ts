import * as THREE from 'three';

/**
 * 貨櫃堆幾何（第七輪第一批）：碼頭堆場與貨櫃輪共用。
 *
 * 模型檔只有 4 款貨櫃（各 10 面、無底面）。數千個貨櫃若逐一繪製，九成以上的面都被鄰櫃擋住；
 * 這裡依堆疊高度只產生露在外面的面，UV 取自模型檔，因此箱號、品牌與門桿都保留。
 * 相鄰兩櫃之間約 0.4 m 的縫隙以低一截的暗色底條表現，不必畫出縫內的側面。
 */

/** ISO 668 的 40 呎高櫃（公尺） */
export const CONTAINER = { length: 12.192, width: 2.438, height: 2.896 } as const;

type Vec2 = [number, number];
/** 一個面的 UV：以面內座標 (0..1, 0..1) 的左下角、右方向、上方向表示 */
export interface FaceUv {
  o: Vec2;
  u: Vec2;
  v: Vec2;
}
/** 貨櫃五個外露面；px／nx 為兩端（箱門與前牆），pz／nz 為兩側，py 為頂面 */
export type FaceKey = 'px' | 'nx' | 'pz' | 'nz' | 'py';
export type ContainerFaces = Record<FaceKey, FaceUv>;

/** 各面的面內座標軸：[a 軸, b 軸, 法線軸, 法線方向]；軸 0＝x（長）、1＝y（高）、2＝z（寬） */
const FACE: Record<FaceKey, { a: number; b: number; n: number; s: 1 | -1 }> = {
  px: { a: 2, b: 1, n: 0, s: 1 },
  nx: { a: 2, b: 1, n: 0, s: -1 },
  pz: { a: 0, b: 1, n: 2, s: 1 },
  nz: { a: 0, b: 1, n: 2, s: -1 },
  py: { a: 0, b: 2, n: 1, s: 1 },
};

/** 由貨櫃模型（長邊沿 x、原點在底面中央）讀出五個面的 UV；各面為完整矩形，UV 為仿射映射 */
export function readContainerFaces(geo: THREE.BufferGeometry): ContainerFaces {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const min = bb.min.toArray();
  const size = bb.getSize(new THREE.Vector3()).toArray();
  const out = {} as ContainerFaces;
  for (const key of Object.keys(FACE) as FaceKey[]) {
    const f = FACE[key];
    const corners: Array<{ a: number; b: number; uv: Vec2 }> = [];
    for (let i = 0; i < pos.count; i++) {
      if (nor.getComponent(i, f.n) * f.s < 0.9) continue;
      const a = (pos.getComponent(i, f.a) - min[f.a]) / size[f.a];
      const b = (pos.getComponent(i, f.b) - min[f.b]) / size[f.b];
      corners.push({ a, b, uv: [uv.getX(i), uv.getY(i)] });
    }
    const at = (a: number, b: number) => corners.reduce((p, c) => (Math.hypot(c.a - a, c.b - b) < Math.hypot(p.a - a, p.b - b) ? c : p));
    if (corners.length < 4) throw new Error(`貨櫃模型缺少 ${key} 面`);
    const o = at(0, 0).uv;
    const u = at(1, 0).uv;
    const v = at(0, 1).uv;
    out[key] = { o, u: [u[0] - o[0], u[1] - o[1]], v: [v[0] - o[0], v[1] - o[1]] };
  }
  return out;
}

/** 一個貨櫃的外觀：款式索引與頂點色（乘在貼圖上，用來增加顏色變化與褪色） */
export interface ContainerLook {
  style: number;
  tint: readonly [number, number, number];
}

export interface StackGrid {
  /** 沿貨櫃長邊的排數（bay）與橫向列數（row） */
  bays: number;
  rows: number;
  /** 每個 bay 的中心（沿長邊）與每列的中心（橫向） */
  bayAt: (bay: number) => number;
  rowAt: (row: number) => number;
  baseY: number;
  /** 該堆的層數；0＝空位 */
  tiers: (bay: number, row: number) => number;
  look: (bay: number, row: number, tier: number) => ContainerLook;
  /** 貨櫃長邊方向：堆場沿 x、船上沿 z */
  axis: 'x' | 'z';
  /** 相鄰 bay 緊鄰（堆場）時，被鄰堆擋住的端面不畫；船上 bay 間隔約 1.8 m 仍看得到端面 */
  packedBays: boolean;
}

/** 兩列之間縫隙底條的顏色倍率（遮蔽很深，近乎全黑） */
const GAP_TINT = 0.06;
/** 縫隙底條低於較矮一堆頂面的距離（公尺） */
const GAP_DROP = 0.55;

export class StackBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  constructor(private readonly faces: readonly ContainerFaces[]) {}

  get triangles(): number {
    return this.idx.length / 3;
  }

  /** 加入一組堆疊；shell＝遠景：不畫縫隙底條，端面只留最外側與高低落差 */
  add(grid: StackGrid, shell = false): this {
    const h = (b: number, r: number) => (b < 0 || r < 0 || b >= grid.bays || r >= grid.rows ? 0 : grid.tiers(b, r));
    const { length: L, width: W, height: H } = CONTAINER;
    for (let b = 0; b < grid.bays; b++) {
      for (let r = 0; r < grid.rows; r++) {
        const n = h(b, r);
        if (!n) continue;
        const c = grid.bayAt(b);
        const z = grid.rowAt(r);
        const packed = grid.packedBays || shell;
        for (let t = 0; t < n; t++) {
          const look = grid.look(b, r, t);
          const y = grid.baseY + t * H;
          const lo: [number, number, number] = [c - L / 2, y, z - W / 2];
          const hi: [number, number, number] = [c + L / 2, y + H, z + W / 2];
          // 下層受上方與鄰櫃遮蔽，亮度略降
          const shade = 0.8 + 0.2 * Math.min(1, (t + 1) / n);
          if (t === n - 1) this.face('py', lo, hi, look, 1, grid.axis);
          if (t >= h(b, r + 1)) this.face('pz', lo, hi, look, shade, grid.axis);
          if (t >= h(b, r - 1)) this.face('nz', lo, hi, look, shade, grid.axis);
          if (!packed || t >= h(b + 1, r)) this.face('px', lo, hi, look, shade, grid.axis);
          if (!packed || t >= h(b - 1, r)) this.face('nx', lo, hi, look, shade, grid.axis);
        }
        if (shell) continue;
        // 縫隙底條：與下一列、下一個 bay 之間
        const nr = Math.min(n, h(b, r + 1));
        if (nr) this.gap([c - L / 2, z + W / 2], [c + L / 2, grid.rowAt(r + 1) - W / 2], grid.baseY + nr * H - GAP_DROP, grid);
        const nb = grid.packedBays ? Math.min(n, h(b + 1, r)) : 0;
        if (nb) this.gap([c + L / 2, z - W / 2], [grid.bayAt(b + 1) - L / 2, z + W / 2], grid.baseY + nb * H - GAP_DROP, grid);
      }
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int16Array(this.nor), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(this.col), 3, true));
    g.setIndex(this.idx);
    return g;
  }

  private gap(a: Vec2, b: Vec2, y: number, grid: StackGrid): void {
    const look: ContainerLook = { style: 0, tint: [GAP_TINT, GAP_TINT, GAP_TINT] };
    this.face('py', [a[0], y, a[1]], [b[0], y, b[1]], look, 1, grid.axis);
  }

  private face(key: FaceKey, lo: readonly number[], hi: readonly number[], look: ContainerLook, shade: number, axis: 'x' | 'z'): void {
    const f = FACE[key];
    const m = this.faces[look.style % this.faces.length][key];
    const base = this.pos.length / 3;
    const p = [0, 0, 0];
    p[f.n] = f.s > 0 ? hi[f.n] : lo[f.n];
    for (const [a, b] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      p[f.a] = a ? hi[f.a] : lo[f.a];
      p[f.b] = b ? hi[f.b] : lo[f.b];
      // 長邊沿 z 時繞 Y 轉 −90°：(x, z) → (−z, x)
      if (axis === 'x') this.pos.push(p[0], p[1], p[2]);
      else this.pos.push(-p[2], p[1], p[0]);
      const n = [0, 0, 0];
      n[f.n] = f.s * 32767;
      if (axis === 'x') this.nor.push(n[0], n[1], n[2]);
      else this.nor.push(-n[2], n[1], n[0]);
      this.uv.push(m.o[0] + m.u[0] * a + m.v[0] * b, m.o[1] + m.u[1] * a + m.v[1] * b);
      for (const c of look.tint) this.col.push(Math.round(255 * Math.min(1, c * shade)));
    }
    // 面的正面朝外：a × b 與法線同向時為逆時針
    const cross = (f.a + 1) % 3 === f.b ? 1 : -1;
    if (cross * f.s > 0) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
}

/** 可重現的亂數（同一組種子每次得到相同堆場） */
export function lcg(seed: number): () => number {
  let s = Math.max(1, Math.floor(seed) % 2147483647);
  return () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** 模型檔的款式：0＝深藍、1＝磚紅、2＝橘、3＝白（白櫃乘上頂點色即為其他公司的塗裝） */
const LIVERIES: ReadonlyArray<{ style: number; tint: readonly [number, number, number]; weight: number }> = [
  { style: 0, tint: [1, 1, 1], weight: 20 },
  { style: 1, tint: [1, 1, 1], weight: 18 },
  { style: 2, tint: [1, 1, 1], weight: 13 },
  { style: 3, tint: [1, 1, 1], weight: 16 },
  { style: 3, tint: [0.12, 0.42, 0.24], weight: 12 },
  { style: 3, tint: [0.5, 0.52, 0.55], weight: 9 },
  { style: 3, tint: [0.16, 0.36, 0.62], weight: 7 },
  { style: 3, tint: [0.92, 0.62, 0.1], weight: 5 },
];
const TOTAL = LIVERIES.reduce((a, l) => a + l.weight, 0);

/** 隨機外觀：同一公司的貨櫃常成批堆放，由呼叫端傳入上一櫃以提高相鄰同色的機率 */
export function randomLook(rand: () => number, prev?: ContainerLook): ContainerLook {
  const fade = 0.82 + rand() * 0.18;
  if (prev && rand() < 0.35) return prev;
  let k = rand() * TOTAL;
  const pick = LIVERIES.find((l) => (k -= l.weight) < 0) ?? LIVERIES[0];
  return { style: pick.style, tint: [pick.tint[0] * fade, pick.tint[1] * fade, pick.tint[2] * fade] };
}
