import * as THREE from 'three';
import { EDGE_U } from '../roads/carriageway';
import { RoadKind } from '../roads/roadTiles';
import { DECK_WIDER_M, STOP_PAIR_M, type Crossing } from './crossingPlan';

/**
 * 平交道的幾何：鋪面、停止線，以及警報機、遮斷機與橫桿。鋪面逐分塊合併成一個網格，其餘為實例。
 * 警報機的燈箱高度與橙黑相間的桿柱依道路交通標誌標線號誌設置規則第 199、220 條；遮斷機尺寸為概略值（需驗證）。
 */

/** 鋪面的部位；panelWide 為標準軌（輕軌）的鋪面版 */
export const DeckPart = { asphalt: 0, panel: 1, line: 2, panelWide: 3 } as const;
/** 軌道兩側鋪面版的半寬、版面高出軌面、蓋滿道碴的範圍、引道到達原路面的位置（離軌道中心，m） */
const PANEL_M = 1.32;
const RAISE_M = 0.05;
const BED_M = 2.7;
const RAMP_M = 4;
const PAINT_M = 0.35;
/** 路面網格在橫向只有幾個頂點，標線略微抬高才不會被蓋住 */
const PAINT_RAISE_M = 0.05;

export interface DeckHeights {
  /** 第 i 股軌道沿線偏移 along（m）處的軌面高度 */
  rail(i: number, along: number, x: number, z: number): number;
  road(u: number, x: number, z: number): number;
}
export interface DeckSink {
  pos: number[];
  /** 部位、離軌道中心的距離、沿軌道的距離、離路緣的距離（邊線在 EDGE_LINE_M 處；巷道沒有邊線） */
  deck: number[];
  index: number[];
}

/** 路面邊線在第四欄的位置（m）；著色器據此畫線 */
export const EDGE_LINE_M = 0.68;

/** 一處平交道的鋪面與停止線，座標相對於 (ox, oz) */
export function buildDeck(c: Crossing, h: DeckHeights, ox: number, oz: number, out: DeckSink): void {
  const wide = c.half + DECK_WIDER_M;
  const { tracks } = c;
  const last = tracks.length - 1;
  const lined = c.kind <= RoadKind.tertiary ? EDGE_LINE_M - c.half * (1 - EDGE_U) : 100;
  const panel = (k: number): number => (tracks[k].gauge > 0.6 ? DeckPart.panelWide : DeckPart.panel);
  /** 與第 k 股軌道平行、垂直距離 d 的一條邊：右側、中央、左側三點 */
  const edge = (k: number, d: number, part: number, y: 'rail' | 'road'): number => {
    const t = tracks[k];
    const sin = c.dx * t.rz - c.dz * t.rx;
    const u = t.u + d / Math.abs(sin);
    const base = out.pos.length / 3;
    const half = y === 'road' ? c.half : wide;
    for (const v of [-half, 0, half]) {
      const a = v / sin;
      const x = c.x + c.dx * u + t.rx * a;
      const z = c.z + c.dz * u + t.rz * a;
      const at = u + (c.dx * t.rx + c.dz * t.rz) * a;
      out.pos.push(x - ox, y === 'rail' ? h.rail(k, a, x, z) + RAISE_M : h.road(at, x, z) + 0.012, z - oz);
      out.deck.push(part, d, a, c.half - Math.abs(v) + lined);
    }
    return base;
  };
  const strip = (a: number, b: number) => {
    for (const i of [0, 1]) out.index.push(a + i, a + i + 1, b + i, b + i, a + i + 1, b + i + 1);
  };
  // 兩股軌道靠得太近時，鋪面版收窄到中線
  const reach = (k: number, side: 1 | -1): number => {
    const o = tracks[k + side];
    if (!o) return PANEL_M;
    return Math.min(PANEL_M, (Math.abs(o.u - tracks[k].u) * Math.abs(c.dx * tracks[k].rz - c.dz * tracks[k].rx)) / 2);
  };
  for (let k = 0; k <= last; k++) {
    const [a, b] = [reach(k, -1), reach(k, 1)];
    if (k === 0) {
      const bed = edge(0, -BED_M, DeckPart.asphalt, 'rail');
      strip(edge(0, -RAMP_M, DeckPart.asphalt, 'road'), bed);
      strip(bed, edge(0, -a, DeckPart.asphalt, 'rail'));
    }
    strip(edge(k, -a, panel(k), 'rail'), edge(k, b, panel(k), 'rail'));
    if (k < last) {
      if (b === PANEL_M) strip(edge(k, b, DeckPart.asphalt, 'rail'), edge(k + 1, -reach(k + 1, -1), DeckPart.asphalt, 'rail'));
    } else {
      const bed = edge(k, BED_M, DeckPart.asphalt, 'rail');
      strip(edge(k, b, DeckPart.asphalt, 'rail'), bed);
      strip(bed, edge(k, RAMP_M, DeckPart.asphalt, 'road'));
    }
  }
  // 停止線：進入方向的一側，單股一條、雙股以上兩條
  for (const { dir, stop, line, painted } of c.approaches) {
    if (!painted) continue;
    const [v0, v1] = [c.oneWay ? -c.half * 0.85 : 0.12 * dir, c.half * 0.85 * dir];
    for (let i = 0; i < (last > 0 ? 2 : 1); i++) {
      const back = -dir * STOP_PAIR_M * i;
      const base = out.pos.length / 3;
      for (const [d, v] of [[-PAINT_M / 2, v0], [-PAINT_M / 2, v1], [PAINT_M / 2, v0], [PAINT_M / 2, v1]]) {
        const u = back + d;
        const [x, z] = [line.x + line.dx * u - line.dz * v, line.z + line.dz * u + line.dx * v];
        out.pos.push(x - ox, h.road(stop + u, x, z) + PAINT_RAISE_M, z - oz);
        out.deck.push(DeckPart.line, d, v, 1);
      }
      const flip = v1 < v0;
      out.index.push(...(flip ? [base, base + 2, base + 1, base + 1, base + 2, base + 3] : [base, base + 1, base + 2, base + 2, base + 1, base + 3]));
    }
  }
}

export function createDeckGeometry(s: DeckSink): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(s.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aDeck', new THREE.Float32BufferAttribute(s.deck, 4));
  g.setIndex(s.index);
  g.computeBoundingSphere();
  return g;
}

/** 設備的部位：橙黑相間的桿柱、黑色燈箱、「停看聽」標誌、左右燈、交叉形標誌、機箱、黃黑相間的橫桿 */
export const GearPart = { pole: 0, black: 1, sign: 2, lampA: 3, lampB: 4, cross: 5, steel: 6, bar: 7 } as const;

/** 警報機兩盞燈的高度與離桿柱的距離（m） */
export const LAMP_Y = 2.78;
export const LAMP_X = 0.4;

class Shape {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly gear: number[] = [];
  readonly index: number[] = [];

  /** 四邊形：p0 起逆時針，uv 為 (0,0)-(w,h) */
  quad(p: ReadonlyArray<readonly [number, number, number]>, part: number, w: number, h: number): void {
    const b = this.pos.length / 3;
    const [ax, ay, az] = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const [bx, by, bz] = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const uv = [[0, 0], [w, 0], [w, h], [0, h]];
    p.forEach((q, i) => {
      this.pos.push(...q);
      this.nor.push(n[0] / l, n[1] / l, n[2] / l);
      this.gear.push(part, uv[i][0], uv[i][1]);
    });
    this.index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, part: number): void {
    const [w, h, d] = [x1 - x0, y1 - y0, z1 - z0];
    this.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], part, w, h);
    this.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], part, w, h);
    this.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], part, d, h);
    this.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], part, d, h);
    this.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], part, w, d);
    this.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], part, w, d);
  }

  /** 直立的柱：uv 的 v 為高度 */
  pole(r: number, y0: number, y1: number, sides: number, part: number): void {
    const b = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      for (const y of [y0, y1]) {
        this.pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        this.nor.push(Math.cos(a), 0, Math.sin(a));
        this.gear.push(part, 0, y);
      }
    }
    for (let i = 0; i < sides; i++) this.index.push(b + i * 2, b + i * 2 + 1, b + i * 2 + 2, b + i * 2 + 2, b + i * 2 + 1, b + i * 2 + 3);
  }

  /** 朝 +Z（back 為 true 時朝 −Z）的圓片 */
  disc(x: number, y: number, z: number, r: number, sides: number, part: number, back = false): void {
    const b = this.pos.length / 3;
    const f = back ? -1 : 1;
    for (let i = -1; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const k = i < 0 ? 0 : r;
      this.pos.push(x + Math.cos(a) * k * f, y + Math.sin(a) * k, z);
      this.nor.push(0, 0, f);
      this.gear.push(part, k / r, 0);
    }
    for (let i = 0; i < sides; i++) this.index.push(b, b + 1 + i, b + 1 + ((i + 1) % sides));
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aGear', new THREE.Float32BufferAttribute(this.gear, 3));
    g.setIndex(this.index);
    return g;
  }
}

/** 警報機：原點在桿底，正面（來車方向）朝 +Z */
export function createPostGeometry(): THREE.BufferGeometry {
  const s = new Shape();
  s.pole(0.07, 0, 3.95, 10, GearPart.pole);
  s.box(-0.2, 0.2, 0, 0.12, -0.2, 0.2, GearPart.steel);
  // 兩盞燈的橫臂、圓形背板、遮光罩與燈面
  s.box(-LAMP_X, LAMP_X, LAMP_Y - 0.03, LAMP_Y + 0.03, -0.03, 0.09, GearPart.black);
  for (const [x, part] of [[-LAMP_X, GearPart.lampA], [LAMP_X, GearPart.lampB]] as const) {
    s.disc(x, LAMP_Y, 0.12, 0.27, 14, GearPart.black);
    s.disc(x, LAMP_Y, 0.11, 0.27, 14, GearPart.black, true);
    s.disc(x, LAMP_Y, 0.135, 0.14, 12, part);
    s.box(x - 0.16, x + 0.16, LAMP_Y + 0.13, LAMP_Y + 0.16, 0.12, 0.38, GearPart.black);
  }
  // 交叉形標誌：兩片長 1.2 m、寬 0.2 m 的白底紅邊牌
  for (const f of [1, -1]) {
    const [cx, cy] = [Math.cos(0.62), Math.sin(0.62) * f];
    const [hx, hy] = [-cy * 0.1, cx * 0.1];
    const z = 0.1 + (f > 0 ? 0.012 : 0);
    const at = (a: number, b: number, dz: number): [number, number, number] => [cx * a * 0.6 + hx * b, 3.5 + cy * a * 0.6 + hy * b, z + dz];
    s.quad([at(-1, -1, 0), at(1, -1, 0), at(1, 1, 0), at(-1, 1, 0)], GearPart.cross, 1.2, 0.2);
    s.quad([at(1, -1, -0.01), at(-1, -1, -0.01), at(-1, 1, -0.01), at(1, 1, -0.01)], GearPart.steel, 1.2, 0.2);
  }
  // 「停看聽」標誌
  s.quad([[-0.22, 1.35, 0.1], [0.22, 1.35, 0.1], [0.22, 2.25, 0.1], [-0.22, 2.25, 0.1]], GearPart.sign, 0.44, 0.9);
  s.quad([[0.22, 1.35, 0.09], [-0.22, 1.35, 0.09], [-0.22, 2.25, 0.09], [0.22, 2.25, 0.09]], GearPart.steel, 0.44, 0.9);
  // 警鈴
  s.box(-0.1, 0.1, 3.95, 4.1, -0.1, 0.1, GearPart.black);
  return s.build();
}

/** 遮斷機的機箱與轉軸（原點在地面）；器材箱以同一個外形放大 */
export function createMachineGeometry(): THREE.BufferGeometry {
  const s = new Shape();
  s.box(-0.24, 0.24, 0, 1.16, -0.2, 0.2, GearPart.steel);
  s.box(-0.28, 0.28, 1.16, 1.22, -0.24, 0.24, GearPart.steel);
  return s.build();
}

/** 單位長度的橫桿：沿 +X 由 0 到 1，斷面 1 × 1；長度與粗細由實例矩陣決定 */
export function createBarGeometry(): THREE.BufferGeometry {
  const s = new Shape();
  s.box(0, 1, -0.5, 0.5, -0.5, 0.5, GearPart.bar);
  return s.build();
}
