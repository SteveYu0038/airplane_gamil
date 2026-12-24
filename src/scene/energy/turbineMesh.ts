import * as THREE from 'three';

/**
 * 陸上風機的造型：塔架、機艙與三葉轉子（泛用外形，不代表特定廠牌）。
 * 以 2 MW 級為基準建模，其他容量由實例的縮放得到。原點在塔基中心；轉子朝 −Z。
 */

/** 各分級的輪轂高、轉子直徑（遊戲公尺：實際尺寸 × 0.8，與世界的垂直比例相同）與額定轉速；順序同 build_energy_v01.py */
export const TURBINE_CLASSES = [
  { hub: 40, rotor: 35, rpm: 28 },
  { hub: 58, rotor: 62, rpm: 16 },
  { hub: 76, rotor: 88, rpm: 12 },
] as const;
const BASE = TURBINE_CLASSES[1];
/** 轉子中心在塔架中心前方的距離（m） */
export const HUB_FORWARD_M = 3.4;

export const turbineScale = (kind: number): { tower: number; head: number } => ({ tower: TURBINE_CLASSES[kind].hub / BASE.hub, head: TURBINE_CLASSES[kind].rotor / BASE.rotor });

type V3 = readonly [number, number, number];

class Builder {
  readonly pos: number[] = [];
  readonly core: number[] = [];
  readonly color: number[] = [];
  readonly index: number[] = [];

  /** 沿路徑的斷面環；ring(i) 回傳各點與中心 */
  loft(count: number, sides: number, ring: (i: number, k: number) => { p: V3; c: V3 }, color: (i: number) => V3, capEnd = false): void {
    const base = this.pos.length / 3;
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < sides; k++) {
        const { p, c } = ring(i, k);
        this.pos.push(...p);
        this.core.push(...c);
        this.color.push(...color(i));
      }
    }
    for (let i = 0; i + 1 < count; i++) {
      for (let k = 0; k < sides; k++) {
        const [a, b] = [base + i * sides + k, base + i * sides + ((k + 1) % sides)];
        this.index.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
    if (!capEnd) return;
    const f = base + (count - 1) * sides;
    for (let k = 1; k + 1 < sides; k++) this.index.push(f, f + k + 1, f + k);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aCore', new THREE.Float32BufferAttribute(this.core, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    g.setIndex(this.index);
    g.computeVertexNormals();
    return g;
  }
}

const WHITE: V3 = [0.72, 0.73, 0.73];
const GREY: V3 = [0.36, 0.36, 0.35];
const RED: V3 = [0.5, 0.05, 0.03];

const circle = (y: number, r: number, k: number, sides: number): { p: V3; c: V3 } => {
  const a = (k / sides) * Math.PI * 2;
  return { p: [Math.cos(a) * r, y, Math.sin(a) * r], c: [0, y, 0] };
};

/** 塔架：混凝土基座、三節錐形鋼管（節間有法蘭線）與塔門 */
export function createTowerGeometry(fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const sides = fine ? 24 : 8;
  const h = BASE.hub - 1.5;
  const r = (y: number) => 1.65 + (0.95 - 1.65) * (y / h);
  if (fine) {
    b.loft(4, sides, (i, k) => circle([-2.5, 0.35, 0.4, 0.4][i], [3.6, 3.4, 3.3, 0.5][i], k, sides), () => GREY);
    const ys = [0.3, h * 0.33, h * 0.33 + 0.12, h * 0.67, h * 0.67 + 0.12, h];
    b.loft(ys.length, sides, (i, k) => circle(ys[i], r(ys[i]), k, sides), (i) => (i === 2 || i === 4 ? [0.6, 0.61, 0.61] : WHITE));
    // 塔門與階梯
    const i0 = b.pos.length / 3;
    for (const [x, y] of [[-0.45, 1.3], [0.45, 1.3], [0.45, 3.2], [-0.45, 3.2]]) {
      b.pos.push(x, y, 1.68);
      b.core.push(0, y, 0);
      b.color.push(0.22, 0.24, 0.25);
    }
    b.index.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    for (let s = 0; s < 4; s++) {
      const [y, z] = [1.2 - s * 0.3, 1.9 + s * 0.35];
      const j = b.pos.length / 3;
      for (const [x, dy, dz] of [[-0.5, 0, -0.35], [-0.5, 0, 0], [0.5, 0, 0], [0.5, 0, -0.35], [-0.5, -0.3, 0], [0.5, -0.3, 0]]) {
        b.pos.push(x, y + dy, z + dz);
        b.core.push(0, y, 0);
        b.color.push(...GREY);
      }
      b.index.push(j, j + 1, j + 2, j, j + 2, j + 3, j + 1, j + 4, j + 5, j + 1, j + 5, j + 2);
    }
  } else {
    b.loft(2, sides, (i, k) => circle(i ? h : -1, r(i ? h : 0), k, sides), () => WHITE);
  }
  return b.build();
}

/** 機艙：圓角方箱；原點在塔頂的旋轉軸 */
export function createNacelleGeometry(fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  // 斷面沿 z：前端收小接輪轂
  const zs = fine ? [-2.3, -2.2, -1.2, 4.6, 5.6, 5.7] : [-2.2, 5.6];
  const ws = fine ? [0.7, 1.0, 1.35, 1.35, 1.1, 0.3] : [1.2, 1.2];
  const sides = fine ? 12 : 4;
  b.loft(
    zs.length,
    sides,
    (i, k) => {
      const a = (-(k + 0.5) / sides) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      // 超橢圓：圓角方形
      const e = fine ? 0.45 : 1;
      const w = ws[i] * (fine ? 1 : Math.SQRT2);
      const [x, y] = [Math.sign(c) * Math.abs(c) ** e * w, Math.sign(s) * Math.abs(s) ** e * w * 1.05];
      return { p: [x, y, zs[i]], c: [0, 0, zs[i]] };
    },
    () => WHITE,
    true
  );
  if (fine) {
    // 尾端散熱器與風向計
    for (const [x, y, z, w, h2, d] of [[0, 1.75, 4.6, 1.0, 0.45, 0.12], [0.6, 1.7, 3.6, 0.04, 0.35, 0.04], [-0.6, 1.7, 3.6, 0.04, 0.35, 0.04]] as const) {
      b.loft(2, 4, (i, k) => ({ p: [x + (k === 0 || k === 3 ? w : -w), y + (i ? h2 : -h2), z + (k < 2 ? d : -d)], c: [x, y, z] }), () => GREY, true);
    }
  }
  return b.build();
}

/** 三葉轉子：原點在輪轂中心，葉片在 XY 平面、朝 −Z；葉尖帶紅色標示 */
export function createRotorGeometry(fine: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const R = BASE.rotor / 2;
  // 輪轂罩
  const zs = fine ? [1.0, 0.6, -0.3, -1.0, -1.45, -1.6] : [0.6, -1.5];
  const rs = fine ? [0.95, 1.1, 1.1, 0.85, 0.45, 0.05] : [1.1, 0.5];
  const sides = fine ? 14 : 6;
  b.loft(zs.length, sides, (i, k) => {
    const a = (k / sides) * Math.PI * 2;
    return { p: [Math.cos(a) * rs[i], Math.sin(a) * rs[i], zs[i]], c: [0, 0, zs[i]] };
  }, () => WHITE);
  // 葉片：根部為圓柱，20% 處弦長最大，往葉尖收窄並扭轉
  const stations = fine ? [0.03, 0.08, 0.14, 0.2, 0.3, 0.45, 0.6, 0.75, 0.84, 0.841, 0.92, 0.921, 0.98, 1] : [0.03, 0.2, 0.6, 1];
  const chord = (f: number) => (f < 0.2 ? 0.95 + (2.1 - 0.95) * Math.sin(((f - 0.03) / 0.17) * (Math.PI / 2)) : 2.1 - 1.65 * ((f - 0.2) / 0.8) ** 0.85) * (f >= 1 ? 0.35 : 1);
  const thick = (f: number) => (f < 0.2 ? 0.95 - 0.55 * ((f - 0.03) / 0.17) : 0.4 - 0.33 * ((f - 0.2) / 0.8));
  const twist = (f: number) => ((f < 0.2 ? 16 : 16 - 17 * ((f - 0.2) / 0.8) ** 0.6) * Math.PI) / 180;
  const n = fine ? 10 : 4;
  for (let blade = 0; blade < 3; blade++) {
    const g = (blade * Math.PI * 2) / 3;
    const [cg, sg] = [Math.cos(g), Math.sin(g)];
    b.loft(
      stations.length,
      n,
      (i, k) => {
        const f = stations[i];
        const a = (k / n) * Math.PI * 2;
        const [c, t, w] = [chord(f), thick(f), twist(f)];
        // 前緣圓、後緣尖；弦線前 30% 在葉片軸線前方
        const u = Math.cos(a);
        const px = (u * 0.5 + 0.2) * c;
        const pz = Math.sin(a) * 0.5 * t * (f < 0.1 ? 1 : 0.55 + 0.45 * Math.min(1, 1 + u * -0.9));
        const [x, z] = [-(px * Math.cos(w) + pz * Math.sin(w)), px * Math.sin(w) - pz * Math.cos(w)];
        const y = f * R;
        return { p: [x * cg - y * sg, x * sg + y * cg, z], c: [-y * sg, y * cg, 0] };
      },
      (i) => (fine && stations[i] > 0.8405 && stations[i] < 0.9205 ? RED : WHITE),
      true
    );
  }
  return b.build();
}
