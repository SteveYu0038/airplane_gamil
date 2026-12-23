import { STRIDE } from '../buildings/buildingField';
import { FACADE_TYPES, type FacadeType } from '../buildings/facadeAtlas';
import { KIND_STYLE, RoadKind, type RoadLine } from '../roads/roadTiles';
import { RectPlacer, type Rect } from './rectPlacer';

/**
 * 市郊房屋配置：沿 OpenStreetMap 道路兩側排出連續的街屋、公寓與透天，農地則是零星農舍、三合院與鐵皮廠房。
 * 純函式（地形、地表分類由呼叫端提供），同一分塊每次結果相同；以產生器分段執行，不會卡住單一畫面。
 * 建築種類與比例為遊戲設定，非實際建物資料。
 */

/** town 市街、low 高度受限的市街（跑道進場面下，只放透天厝等低矮房屋）、farm 農地 */
export type SiteKind = 'town' | 'low' | 'farm' | null;

/** 房屋樣式：北中部、嘉義以南、金門、澎湖 */
export type HouseStyle = 'north' | 'south' | 'kinmen' | 'penghu';

export interface SuburbSite {
  /** 該處可以蓋什麼；null＝不可蓋（水面、山坡、機場、地標、已有城市街廓） */
  kindAt: (x: number, z: number) => SiteKind;
  heightAt: (x: number, z: number) => number;
  style: HouseStyle;
  /** 市街程度 0–1：越高越多公寓與樓房 */
  urbanity: number;
}

/** 各類建築的寬、深（公尺，與套件外框一致；深度不含前埕） */
export const FOOTPRINT: Record<FacadeType, { w: number; d: number }> = {
  TW_Apartment_5F_A: { w: 18.4, d: 15.4 },
  TW_Apartment_6F_B: { w: 20.2, d: 16.2 },
  TW_Apartment_4F_C: { w: 17.4, d: 14.4 },
  TW_Townhouse_Row: { w: 24.0, d: 16.4 },
  TW_Arcade_Row: { w: 24.8, d: 14.8 },
  TW_Apartment_8F_D: { w: 24.4, d: 18.4 },
  TW_Huasha_12F: { w: 28.4, d: 20.4 },
  TW_South_Townhouse_Row: { w: 24.0, d: 16.4 },
  TW_South_Arcade_Row: { w: 24.8, d: 14.8 },
  TW_Baroque_Row: { w: 24.6, d: 16.6 },
  TW_Residential_20F: { w: 32.0, d: 24.2 },
  TW_Office_28F: { w: 32.0, d: 32.0 },
  TW_Factory_Metal: { w: 29.0, d: 32.0 },
  TW_Sanheyuan: { w: 27.2, d: 30.0 },
  TW_Office_Glass_24F: { w: 40.0, d: 35.2 },
  TW_Office_Stone_16F: { w: 29.1, d: 25.1 },
  TW_Residential_30F: { w: 30.0, d: 22.0 },
  TW_Complex_15F: { w: 48.4, d: 17.4 },
  TW_Mall_9F: { w: 47.0, d: 40.9 },
  TW_Minnan_House: { w: 16.1, d: 17.1 },
  TW_Coral_House: { w: 16.1, d: 17.1 },
  TW_Yanglou: { w: 16.0, d: 13.6 },
};
const TYPE_INDEX = new Map<FacadeType, number>(FACADE_TYPES.map((t, i) => [t, i]));

const FRONTAGE = [RoadKind.primary, RoadKind.secondary, RoadKind.tertiary, RoadKind.residential, RoadKind.minor] as number[];
/** 四角高差上限；牆腳往下延伸 3 m，取偏高處當地面層 */
const MAX_SLOPE_M = 2.6;

type Weighted = ReadonlyArray<readonly [FacadeType, number]>;

export function weighted(list: Weighted, r: number): FacadeType {
  const sum = list.reduce((s, [, w]) => s + w, 0);
  let t = r * sum;
  for (const [n, w] of list) if ((t -= w) <= 0) return n;
  return list[list.length - 1][0];
}

const isIsland = (s: HouseStyle) => s === 'kinmen' || s === 'penghu';
/** 傳統民居：金門為紅磚閩南古厝與少量洋樓，澎湖為硓𥑮石古厝 */
const isOldHouse = (t: FacadeType) => t === 'TW_Minnan_House' || t === 'TW_Coral_House' || t === 'TW_Yanglou';

/** 街屋與公寓的種類比例（遊戲設定）；離島以 2–4 層街屋與傳統民居為主，聚落越小傳統民居越多 */
export function townTypes(kind: number, style: HouseStyle, urbanity: number): Weighted {
  const main = kind <= RoadKind.tertiary;
  const u = urbanity;
  if (style === 'kinmen') {
    return [
      ['TW_Minnan_House', (main ? 1 : 2.5) + (main ? 2.5 : 6) * (1 - u)],
      ['TW_Yanglou', main ? 0.25 : 0.35],
      ['TW_Townhouse_Row', main ? 2 : 3],
      ['TW_Arcade_Row', main ? 3 : 0.5],
      ['TW_Baroque_Row', main ? 0.8 * u : 0.1],
      ['TW_Apartment_4F_C', 0.4 + 1.6 * u],
      ['TW_Apartment_5F_A', 0.6 * u],
    ];
  }
  if (style === 'penghu') {
    return [
      ['TW_Coral_House', (main ? 0.4 : 1.2) + (main ? 1.6 : 4) * (1 - u)],
      ['TW_Townhouse_Row', main ? 2 : 3.5],
      ['TW_South_Townhouse_Row', main ? 1 : 1.8],
      ['TW_South_Arcade_Row', main ? 3 : 0.6],
      ['TW_Apartment_4F_C', 0.6 + 2 * u],
      ['TW_Apartment_5F_A', 1.8 * u],
      ['TW_Apartment_6F_B', 0.9 * u * u],
      ['TW_Apartment_8F_D', main ? 0.4 * u * u : 0],
    ];
  }
  const row: Weighted = style === 'south'
    ? [['TW_South_Townhouse_Row', main ? 2 : 5], ['TW_South_Arcade_Row', main ? 5 : 1.5], ['TW_Townhouse_Row', 1], ['TW_Baroque_Row', main ? 0.5 : 0.1]]
    : [['TW_Townhouse_Row', main ? 2 : 4], ['TW_Arcade_Row', main ? 4 : 1], ['TW_South_Townhouse_Row', 0.6], ['TW_Baroque_Row', main ? 0.3 : 0.05]];
  return [
    ...row,
    ['TW_Apartment_4F_C', 3.5],
    ['TW_Apartment_5F_A', 0.8 + 3 * u],
    ['TW_Apartment_6F_B', 0.3 + 1.8 * u],
    ['TW_Apartment_8F_D', main ? 0.1 + 0.9 * u : 0.3 * u],
    ['TW_Huasha_12F', main ? 0.45 * u * u : 0.1 * u * u],
    ['TW_Complex_15F', main ? 0.22 * u * u : 0.05 * u * u],
  ];
}

const FARM_HOUSES: Record<HouseStyle, Weighted> = {
  north: [['TW_Sanheyuan', 1.3], ['TW_Apartment_4F_C', 1.6], ['TW_Townhouse_Row', 2], ['TW_Factory_Metal', 2.2]],
  south: [['TW_Sanheyuan', 2.6], ['TW_Apartment_4F_C', 1.6], ['TW_South_Townhouse_Row', 2], ['TW_Factory_Metal', 2.2]],
  kinmen: [['TW_Minnan_House', 3.2], ['TW_Townhouse_Row', 1.6], ['TW_Apartment_4F_C', 0.4], ['TW_Factory_Metal', 0.3]],
  penghu: [['TW_Coral_House', 2.4], ['TW_South_Townhouse_Row', 2], ['TW_Apartment_4F_C', 0.5], ['TW_Factory_Metal', 0.3]],
};

/** 外牆底色的微調（乘在貼圖上）：洗石子、磁磚與水泥的深淺與冷暖 */
export const TINTS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 1],
  [1.06, 1.02, 0.95],
  [0.88, 0.88, 0.88],
  [1.02, 0.95, 0.88],
  [0.92, 0.96, 1],
  [0.8, 0.79, 0.76],
  [1.08, 1.06, 1.02],
];
const METAL_TINTS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 1],
  [0.78, 0.92, 1.15],
  [0.8, 1.05, 0.92],
  [1.08, 1.06, 1],
  [0.86, 0.84, 0.82],
];

export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 平滑雜訊 0–1（聚落與工業區的分布） */
export function valueNoise(x: number, z: number, salt: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const h = (a: number, b: number) => {
    let v = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(salt, 1274126177);
    v = Math.imul(v ^ (v >>> 13), 1103515245);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const u = fx * fx * (3 - 2 * fx);
  const w = fz * fz * (3 - 2 * fz);
  const a = h(ix, iz) + (h(ix + 1, iz) - h(ix, iz)) * u;
  const b = h(ix, iz + 1) + (h(ix + 1, iz + 1) - h(ix, iz + 1)) * u;
  return a + (b - a) * w;
}

export interface SuburbCell {
  x: number;
  z: number;
  size: number;
}

export interface SuburbResult {
  count: number;
  /** 建築資料，欄位見 BuildingField 的 STRIDE */
  data: Float32Array;
  /** 建築與道路的占用，供樹木避讓 */
  placer: RectPlacer;
}

/**
 * 產生一個分塊的建築；每處理一小段道路就 yield 一次。
 * occupied：已存在的建築與保留區（主要城市、廟宇、校園）。
 */
export function* layoutSuburb(cell: SuburbCell, lines: readonly RoadLine[], site: SuburbSite, occupied: readonly Rect[] = []): Generator<void, SuburbResult> {
  const bounds = { minX: cell.x, maxX: cell.x + cell.size, minZ: cell.z, maxZ: cell.z + cell.size };
  const rand = mulberry(Math.imul(Math.round(cell.x / 10), 73856093) ^ Math.imul(Math.round(cell.z / 10), 19349663) ^ 0x51ab);
  const placer = new RectPlacer(lines, bounds);
  const island = isIsland(site.style);
  for (const r of occupied) placer.add(r);
  yield;
  const out: number[] = [];

  /** 放一棟：正面（套件 +Z）朝 (fx, fz) */
  const put = (type: FacadeType, x: number, z: number, fx: number, fz: number, w: number, d: number): Rect | null => {
    const r: Rect = { x, z, ux: fz, uz: -fx, hw: w / 2, hd: d / 2 };
    if (!placer.inside(r) || placer.hitsRect(r) || placer.hitsRoad(r)) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = x + r.ux * r.hw * sx + fx * r.hd * sz;
      const pz = z + r.uz * r.hw * sx + fz * r.hd * sz;
      if (site.kindAt(px, pz) === null) return null;
      const h = site.heightAt(px, pz);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    if (hi - lo > MAX_SLOPE_M) return null;
    placer.add(r);
    const f = FOOTPRINT[type];
    const metal = type === 'TW_Factory_Metal';
    const tints = metal ? METAL_TINTS : TINTS;
    const t = tints[Math.floor(rand() * tints.length)];
    const v = 0.9 + rand() * 0.16;
    const sy = metal ? 0.65 + rand() * 0.5 : type === 'TW_Sanheyuan' ? 1 : 0.94 + rand() * 0.12;
    out.push(x - cell.x, lo + (hi - lo) * 0.7 - 0.12, z - cell.z, Math.atan2(fx, fz), w / f.w, sy, d / f.d, TYPE_INDEX.get(type)!, t[0] * v, t[1] * v, t[2] * v, rand());
    return r;
  };

  const order = [...lines].filter((l) => FRONTAGE.includes(l.kind) && !l.bridge).sort((a, b) => a.kind - b.kind);
  for (const ln of order) {
    const halfW = KIND_STYLE[ln.kind].widthM / 2;
    for (const side of [1, -1]) {
      let next = 2 + rand() * 6;
      let done = 0;
      const p = ln.pts;
      for (let i = 3; i < p.length; i += 2) {
        const ax = p[i - 3];
        const az = p[i - 2];
        const len = Math.hypot(p[i - 1] - ax, p[i] - az);
        if (len < 0.5) continue;
        const dx = (p[i - 1] - ax) / len;
        const dz = (p[i] - az) / len;
        if (Math.max(ax, p[i - 1]) < bounds.minX || Math.min(ax, p[i - 1]) > bounds.maxX || Math.max(az, p[i]) < bounds.minZ || Math.min(az, p[i]) > bounds.maxZ) {
          done += len;
          next = Math.max(next, done);
          continue;
        }
        // 由道路指向建築的方向
        const nx = -dz * side;
        const nz = dx * side;
        while (next < done + len) {
          const s = next - done;
          const ex = ax + dx * s + nx * halfW;
          const ez = az + dz * s + nz * halfW;
          const kind = site.kindAt(ex + nx * 9, ez + nz * 9);
          if (!kind) {
            next += 8;
            continue;
          }
          const industry = island ? 0 : valueNoise(ex / 620, ez / 620, 5);
          let type: FacadeType;
          let setback: number;
          let wScale = 0.8 + rand() * 0.3;
          if (kind === 'farm') {
            // 農地：聚落處較密，其餘零星
            const hamlet = valueNoise(ex / 260, ez / 260, 9);
            // 離島是集村：房屋集中在聚落範圍（地表分類的市街），農地上只有零星農舍
            const chance = (hamlet > 0.68 ? 0.42 : hamlet > 0.5 ? 0.08 : 0.018) * (island ? 0.15 : 1);
            if (rand() > chance) {
              next += 14;
              continue;
            }
            type = industry > 0.66 && rand() < 0.7 ? 'TW_Factory_Metal' : weighted(FARM_HOUSES[site.style], rand());
            setback = 3 + rand() * 9;
            if (type.endsWith('Row')) wScale *= 0.62;
          } else {
            // 空地、停車場與綠地
            if (rand() < 0.1) {
              next += 8 + rand() * 14;
              continue;
            }
            type = industry > 0.7 && rand() < 0.6 ? 'TW_Factory_Metal' : weighted(kind === 'low' ? FARM_HOUSES[site.style] : townTypes(ln.kind, site.style, site.urbanity), rand());
            setback = type === 'TW_Factory_Metal' ? 2 + rand() * 3 : 0.8 + rand() * 0.8;
          }
          const f = FOOTPRINT[type];
          let placed: Rect | null = null;
          let w = f.w * wScale;
          for (const [kw, kd] of [[1, 1], [0.85, 0.76]]) {
            w = f.w * wScale * kw;
            const d = f.d * kd;
            const cx = ex + dx * w * 0.5 + nx * (setback + d / 2);
            const cz = ez + dz * w * 0.5 + nz * (setback + d / 2);
            placed = put(type, cx, cz, -nx, -nz, w, d);
            if (placed) break;
          }
          if (!placed) {
            next += 5;
            continue;
          }
          // 街屋相連；古厝之間留巷道
          next += w + (kind === 'farm' ? 6 + rand() * 20 : isOldHouse(type) ? 1.2 + rand() * 2.4 : rand() < 0.72 ? 0.25 : 2 + rand() * 4);
          // 街廓內側第二排：隔一條防火巷，背對背
          if (kind !== 'farm' && rand() < 0.8) {
            const back = weighted(kind === 'low' ? FARM_HOUSES[site.style] : townTypes(RoadKind.residential, site.style, site.urbanity * 0.7), rand());
            const g = FOOTPRINT[back];
            const gap = 1.6 + rand() * 2;
            for (const kd of [1, 0.76]) {
              const d = g.d * kd;
              const o = placed.hd + gap + d / 2;
              if (put(back, placed.x + nx * o, placed.z + nz * o, nx, nz, Math.min(g.w * 1.1, Math.max(g.w * 0.75, w)), d)) break;
            }
          }
          yield;
        }
        done += len;
      }
    }
    yield;
  }
  return { count: out.length / STRIDE, data: new Float32Array(out), placer };
}
