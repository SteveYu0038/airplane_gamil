// 農地重劃區的邊界：農路、灌溉渠道與防風林（第六輪補修二十二）。
//
// 農地的田塊由地形著色器即時畫出（terrainLand.ts 的 tdFarmland），約 600 m 一個田區、各有方向。
// 田區的交界是一張彎曲的網格：著色器在交界畫農路與內面工渠道，這裡以相同的公式算出交界的位置，供植被系統沿路種樹。
// 寬度、樹種與比例為視覺調校值，依一般理解設定，需驗證；遊戲水平比例為 0.5，路寬與渠寬略為放大，低空才看得到。

import { tdHash, tdNoise } from './mountainRules';
import { TROPIC_Z, Species, hash2 } from './vegetation/vegetationRules';

/** 田區大小、交界彎曲的幅度與波長（公尺） */
export const FIELD = { size: 600, warp: 180, wave: 260, seedX: 2.7, seedY: 88.1 } as const;
/** 橫斷面（公尺，自交界線起算，正值在座標較大的一側）：農路半寬、渠道中心與水面半寬、渠壁厚、樹列位置 */
export const FIELD_EDGE = { road: 1.7, canal: 3.9, water: 0.8, wall: 0.3, trees: -4.2 } as const;

/** 有樹列的路段比例、株距與缺株比例 */
const ROW_SHARE = 0.34;
const TREE_M = 5.5;
const GAP = 0.14;

export interface FieldTree {
  x: number;
  z: number;
  h: number;
  species: Species;
}

const warp = (x: number, z: number, seed: number) => (tdNoise(x / FIELD.wave + seed, z / FIELD.wave + seed) - 0.5) * FIELD.warp;

/** 田區座標（著色器 tdFieldZone 的 w）：整數倍 FIELD.size 處為交界 */
export function fieldCoord(x: number, z: number): [number, number] {
  return [x + warp(x, z, FIELD.seedX), z + warp(x, z, FIELD.seedY)];
}

/** 沿交界的樹列：回傳方格 [x0, x0+size) × [z0, z0+size) 內的樹；與格子怎麼切無關 */
export function fieldTrees(x0: number, z0: number, size: number, isField: (x: number, z: number) => boolean): FieldTree[] {
  const out: FieldTree[] = [];
  const pad = FIELD.warp / 2;
  for (const axis of [0, 1] as const) {
    // axis 0：w.x 為常數的交界（大致南北向）；axis 1：東西向
    const across0 = axis ? z0 : x0;
    const along0 = axis ? x0 : z0;
    const at = (a: number, t: number) => (axis ? fieldCoord(t, a)[1] : fieldCoord(a, t)[0]);
    const i1 = Math.ceil((across0 + size + pad) / FIELD.size);
    for (let i = Math.floor((across0 - pad) / FIELD.size); i <= i1; i++) {
      const target = i * FIELD.size;
      const k1 = Math.ceil((along0 + size + 8) / TREE_M);
      for (let k = Math.floor((along0 - 8) / TREE_M); k <= k1; k++) {
        const salt = axis ? 83 : 81;
        if (hash2(k, i, salt) < GAP) continue;
        const t = (k + 0.5 + (hash2(k, i, salt + 1) - 0.5) * 0.4) * TREE_M;
        // 交界線附近找出 w = target 的位置（彎曲幅度小於波長，單調）
        let lo = target - pad;
        let hi = target + pad;
        if (hi < across0 - 8 || lo > across0 + size + 8) continue;
        for (let n = 0; n < 12; n++) {
          const m = (lo + hi) / 2;
          if (at(m, t) < target) lo = m;
          else hi = m;
        }
        const a = (lo + hi) / 2;
        const px = axis ? t : a;
        const pz = axis ? a : t;
        // 路段（兩個路口之間）是否種樹、種什麼
        const seg = Math.floor(fieldCoord(px, pz)[axis ? 0 : 1] / FIELD.size);
        const pick = tdHash(i * 2 + axis + 37, seg * 3 + 11);
        if (pick > ROW_SHARE) continue;
        // 法線：交界的梯度方向
        const e = 1;
        const gx = (axis ? fieldCoord(px + e, pz)[1] - fieldCoord(px - e, pz)[1] : fieldCoord(px + e, pz)[0] - fieldCoord(px - e, pz)[0]) / (2 * e);
        const gz = (axis ? fieldCoord(px, pz + e)[1] - fieldCoord(px, pz - e)[1] : fieldCoord(px, pz + e)[0] - fieldCoord(px, pz - e)[0]) / (2 * e);
        const inv = (FIELD_EDGE.trees + (hash2(k, i, salt + 4) - 0.5) * 0.6) / Math.hypot(gx, gz);
        const x = px + gx * inv;
        const z = pz + gz * inv;
        if (x < x0 || x >= x0 + size || z < z0 || z >= z0 + size) continue;
        // 離路口太近不種，留出轉彎視距
        const [wx, wz] = fieldCoord(x, z);
        const cross = axis ? wx : wz;
        if (Math.abs(cross - Math.round(cross / FIELD.size) * FIELD.size) < 11 || !isField(x, z)) continue;
        const kind = tdHash(i * 2 + axis + 71, seg * 3 + 29);
        const south = z > TROPIC_Z;
        // 木麻黃最多；南部常見椰子與檳榔列，其餘為闊葉行道樹
        const species = kind < 0.5 ? Species.Casuarina : south && kind < 0.75 ? Species.Palm : Species.Broadleaf;
        const r = hash2(k, i, salt + 5);
        out.push({ x, z, species, h: species === Species.Casuarina ? 7.5 + r * 4.5 : species === Species.Palm ? 6.5 + r * 3 : 5 + r * 3.5 });
      }
    }
  }
  return out;
}
