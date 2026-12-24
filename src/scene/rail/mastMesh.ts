import type * as THREE from 'three';
import { MemberBuilder, PART, ribbonGeometry, type Member, type V3 } from '../power/towerMesh';

/**
 * 電車線桿：桿身、懸臂、礙子與饋電線托架。
 * 座標：原點在桿腳（軌面高度）、+Z 沿軌道方向、軌道中心在 −X 側 reach 公尺處；左側軌道的桿子轉 180 度即可。
 * 高度為概略值（需驗證），依 25 kV 簡單懸吊式電車線的一般比例。
 */

export interface MastSpec {
  /** 桿身中心到軌道中心（m） */
  reach: number;
  /** 桿身直徑（m）與邊數（4＝H 型鋼的方形輪廓） */
  dia: number;
  sides: number;
}

/** 高鐵、台鐵 */
export const MASTS: readonly MastSpec[] = [
  { reach: 3.0, dia: 0.36, sides: 4 },
  { reach: 2.6, dia: 0.3, sides: 8 },
];

/** 接觸線、吊架線與桿頂饋電線的高度；饋電線在桿身外側的距離（m） */
export const CONTACT_Y = 5.2;
export const MESSENGER_Y = 6.5;
export const FEEDER_Y = 7.25;
export const FEEDER_OUT = 0.55;
const POLE_TOP = 7.5;
/** 桿腳往下延伸：路基邊坡上不會懸空 */
const BURY_M = 1.6;

function arms(s: MastSpec): Array<{ m: Member; part: number }> {
  const r = -s.reach;
  const at = (a: V3, b: V3, f: number): V3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, 0];
  const top: [V3, V3] = [[-0.12, MESSENGER_Y + 0.12, 0], [r - 0.15, MESSENGER_Y + 0.02, 0]];
  const low: [V3, V3] = [[-0.12, CONTACT_Y - 0.15, 0], [r * 0.9, MESSENGER_Y, 0]];
  const ins = 0.2;
  const reg: [V3, V3] = [at(...low, 0.36), [r - 0.55, CONTACT_Y + 0.36, 0]];
  return [
    { m: { a: top[0], b: at(...top, ins), w: 0.16 }, part: PART.hang },
    { m: { a: at(...top, ins), b: top[1], w: 0.06 }, part: PART.steel },
    { m: { a: low[0], b: at(...low, ins), w: 0.16 }, part: PART.hang },
    { m: { a: at(...low, ins), b: low[1], w: 0.07 }, part: PART.steel },
    { m: { a: reg[0], b: reg[1], w: 0.05 }, part: PART.steel },
    { m: { a: [reg[1][0], reg[1][1] - 0.02, 0], b: [r, CONTACT_Y, 0], w: 0.035 }, part: PART.steel },
    { m: { a: [0.05, FEEDER_Y + 0.12, 0], b: [FEEDER_OUT, FEEDER_Y + 0.12, 0], w: 0.07 }, part: PART.steel },
    { m: { a: [FEEDER_OUT, FEEDER_Y + 0.12, 0], b: [FEEDER_OUT, FEEDER_Y - 0.12, 0], w: 0.12 }, part: PART.hang },
  ];
}

/** 近景：桿身與懸臂為實體管件 */
export function createMastSolid(s: MastSpec): THREE.BufferGeometry {
  const b = new MemberBuilder();
  const R = s.dia / 2;
  b.tube([[0, -BURY_M, 0], [0, 0.45, 0]], [R * 1.9, R * 1.7], 8, PART.concrete, true);
  b.tube([[0, 0.4, 0], [0, POLE_TOP, 0]], [R, R * 0.82], s.sides, PART.steel, true);
  for (const { m, part } of arms(s)) {
    if (part === PART.hang) b.insulator(m.a, m.b, 5, m.w / 2, part);
    else b.tube([m.a, m.b], [m.w / 2, m.w / 2], 5, part);
  }
  return b.build();
}

/** 中、遠景：面向相機的色帶 */
export function createMastRibbon(s: MastSpec): THREE.BufferGeometry {
  const list = arms(s);
  return ribbonGeometry([{ a: [0, -BURY_M, 0], b: [0, POLE_TOP, 0], w: s.dia * 0.92 }, ...list.map(({ m }) => m)], [PART.steel, ...list.map(({ part }) => part)]);
}
