import { tdHash } from '../mountainRules';
import type { Bay } from '../street/parkingLots';
import { ZoneKind, type Zone } from './zoneData';
import { insideZone, zoneBox } from './zoneIndex';

/**
 * 校園、醫院、工業區與樂園的院落：分成許多小區，各為草坪、鋪面、停車場或樹蔭，小區之間留通道。
 * 地面圖樣（zonePaint.ts 的 zpYard）與停放的車輛使用同一組規則，車才會停在畫出來的車格內；改動時兩邊一起改。
 */
export interface Yard {
  /** 小區的長寬（m） */
  cell: readonly [number, number];
  /** 小區邊緣通道的半寬（m） */
  way: number;
  /** 草坪、鋪面、停車場的累計比例；其餘為樹蔭 */
  share: readonly [number, number, number];
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** 停車格：寬、深與一組（兩排車格加中間車道）的深度（m） */
export const BAY = { w: 2.4, d: 4.8, module: 16, gap: 0.2 } as const;

export function yardOf(kind: number, param: number): Yard | null {
  if (kind === ZoneKind.campus) {
    const green = clamp(0.6 - param * 0.7, 0.22, 0.6);
    return { cell: [26, 19], way: 1, share: [green, green + 0.26, green + 0.36] };
  }
  if (kind === ZoneKind.hospital) return { cell: [34, 24], way: 1.6, share: [0.24, 0.52, 0.9] };
  if (kind === ZoneKind.industrial) {
    // 建物少的多為空地與雜草，密集的為水泥與柏油廠區
    const green = 0.72 + (0.24 - 0.72) * smooth(0.02, 0.22, param);
    return { cell: [58, 42], way: 2.2, share: [green, green + (1 - green) * 0.62, green + (1 - green) * 0.92] };
  }
  if (kind === ZoneKind.theme) return { cell: [30, 23], way: 1.8, share: [0.34, 0.72, 0.77] };
  return null;
}

const FIELD_EDGE_M = 9;
/** 田徑場與棒球場外側多為看台：這段距離內不停車 */
export const besideField = (x: number, z: number, at: (x: number, z: number) => Zone | null): boolean =>
  [[1, 0], [-1, 0], [0, 1], [0, -1], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].some(([a, b]) => {
    const kind = at(x + a * FIELD_EDGE_M, z + b * FIELD_EDGE_M)?.kind;
    return kind === ZoneKind.track || kind === ZoneKind.baseball;
  });

/** 一處用地在矩形範圍內的停車格；at 為該點最上層的用地（球場、草地等蓋住的不算） */
export function zoneBays(zone: Zone, r: { minX: number; minZ: number; maxX: number; maxZ: number }, at: (x: number, z: number) => Zone | null): Bay[] {
  const out: Bay[] = [];
  const yard = yardOf(zone.kind, zone.param);
  if (!yard) return out;
  const b = zoneBox(zone);
  const box = { x0: Math.max(b.x0, r.minX), z0: Math.max(b.z0, r.minZ), x1: Math.min(b.x1, r.maxX), z1: Math.min(b.z1, r.maxZ) };
  if (box.x0 >= box.x1 || box.z0 >= box.z1) return out;
  const [c, s] = [Math.cos(zone.angle), Math.sin(zone.angle)];
  const [cw, cd] = yard.cell;
  const id = Math.floor(zone.seed * 256 + 0.002);
  // 矩形四角換到局部座標，求出涵蓋的小區
  const us: number[] = [];
  const vs: number[] = [];
  for (const x of [box.x0, box.x1]) for (const z of [box.z0, box.z1]) {
    us.push((x - zone.fx) * c + (z - zone.fz) * s);
    vs.push((z - zone.fz) * c - (x - zone.fx) * s);
  }
  for (let j = Math.floor(Math.min(...vs) / cd); j * cd < Math.max(...vs); j++) {
    const shift = tdHash(j, id) * cw;
    for (let i = Math.floor((Math.min(...us) + shift) / cw); i * cw - shift < Math.max(...us); i++) {
      const kind = tdHash(i + id * 3, j + id * 3);
      if (kind < yard.share[1] || kind >= yard.share[2]) continue;
      const edge = yard.way + BAY.gap;
      const free = cd - edge * 2;
      for (let m = 0; m < free; m += BAY.module) {
        for (const row of [BAY.d / 2, BAY.module - BAY.d / 2 - 0.4]) {
          if (m + row + BAY.d / 2 > free) continue;
          for (let n = 0; (n + 1) * BAY.w <= cw - edge * 2; n++) {
            const u = i * cw - shift + edge + (n + 0.5) * BAY.w;
            const v = j * cd + edge + m + row;
            const x = zone.fx + u * c - v * s;
            const z = zone.fz + u * s + v * c;
            if (x < box.x0 || x >= box.x1 || z < box.z0 || z >= box.z1) continue;
            // 車頭與車尾都要在同一處用地內
            if ([-2.6, 0, 2.6].every((k) => insideZone(zone, x - s * k, z + c * k) && at(x - s * k, z + c * k) === zone) && !besideField(x, z, at)) out.push({ x, z, dx: -s, dz: c });
          }
        }
      }
    }
  }
  return out;
}
