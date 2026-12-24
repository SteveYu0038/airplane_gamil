import { KIND_STYLE, RoadKind, type RoadLine } from '../roads/roadTiles';
import { lampPeriod } from '../roads/roadLight';
import { TAXI, VEHICLE, VEHICLE_SIZE } from '../roads/trafficPlan';
import { segHitsRect, type Rect } from '../suburb/rectPlacer';
import { valueNoise } from '../suburb/suburbLayout';
import { hash2, Species } from '../vegetation/vegetationRules';
import type { FacadeType } from '../buildings/facadeAtlas';
import type { Bay } from './parkingLots';

/**
 * 市街的街道物件（純函式，可單元測試）：行道樹、停放的汽機車、直立招牌。
 * - 行道樹與機車停車格在主要道路的人行道上（房屋退縮見 suburb/suburbLayout.ts 的 sidewalkOf）
 * - 汽車停在沒有車流的巷道路緣（單側，另一側留給通行）與市中心的停車場（parkingLots.ts）
 * - 位置由沿線距離與座標雜湊決定，同一處每次結果相同；只輸出落在矩形內的物件
 * 樹距、停車率與招牌密度為遊戲設定（需驗證）。
 */

/** 每一格的邊長（公尺）；為市郊分塊（960 m）的四分之一 */
export const STREET_CELL_M = 240;

export interface StreetTree {
  x: number;
  z: number;
  h: number;
  species: Species;
}

/** 停放車輛：dx、dz 為車頭方向；hue 為車色（vehicleColor） */
export interface ParkedVehicle {
  x: number;
  z: number;
  dx: number;
  dz: number;
  type: number;
  hue: number;
  /** 地面高度；畫出時才取得 */
  y?: number;
  /** 停在鋪面平坦的場地（機場）：y 由提供者給定，不取地形高度、不傾斜 */
  flat?: boolean;
}

/** 招牌：中心位置、板面法線（沿著街道）、離地高度與尺寸 */
export interface StreetSign {
  x: number;
  z: number;
  /** 牆腳高度（海拔） */
  y: number;
  nx: number;
  nz: number;
  /** 板面底緣離牆腳的高度 */
  lift: number;
  w: number;
  h: number;
  /** 圖樣編號 */
  art: number;
  lit: boolean;
}

export interface StreetItems {
  trees: StreetTree[];
  vehicles: ParkedVehicle[];
  signs: StreetSign[];
}

export interface CellRect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface StreetSite {
  /** 市街範圍（可設置街道物件） */
  town: (x: number, z: number) => boolean;
  /** 建築外擴 margin 公尺是否涵蓋 */
  built: (x: number, z: number, margin: number) => boolean;
}

/** 行道樹間距與離路緣的距離（公尺） */
const TREE_STEP_M = 9;
const TREE_VERGE_M = 1.1;
/** 機車格：每輛的間距、車身中心離路緣的距離（車身垂直於道路） */
const BIKE_STEP_M = 0.74;
const BIKE_VERGE_M = 1.3;
/** 巷道停車格的長度（公尺） */
const BAY_M = 6.2;
/** 路口淨空（公尺） */
const CORNER_M = 7;
/**
 * 號誌路口的淨空（離號誌節點的距離，公尺）：停止線、行人穿越道與號誌桿約在節點外 10–14 m（見 roads/signalPlan.ts）。
 * 樹冠另外多留，不遮住懸臂號誌。
 */
const SIGNAL_TREE_M = 20;
const SIGNAL_PARK_M = 15;

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  half: number;
  kind: number;
  line: number;
}

/** 道路線段的查詢：某點是否在其他道路上、是否臨主要道路 */
export class RoadGrid {
  private readonly cells = new Map<number, Seg[]>();
  private static readonly SIZE = 32;

  private readonly signals: Array<readonly [number, number]> = [];

  /** signals 為號誌節點的世界座標 x, z, … */
  constructor(lines: readonly RoadLine[], r: CellRect, signals: ArrayLike<number> = [], pad = 30) {
    for (let i = 0; i + 1 < signals.length; i += 2) {
      const [x, z] = [signals[i], signals[i + 1]];
      if (x > r.minX - pad && x < r.maxX + pad && z > r.minZ - pad && z < r.maxZ + pad) this.signals.push([x, z]);
    }
    lines.forEach((ln, line) => {
      const style = KIND_STYLE[ln.kind];
      if (!style) return;
      const p = ln.pts;
      const half = style.widthM / 2;
      for (let i = 3; i < p.length; i += 2) {
        const s: Seg = { ax: p[i - 3], az: p[i - 2], bx: p[i - 1], bz: p[i], half, kind: ln.kind, line };
        const [x0, x1] = [Math.min(s.ax, s.bx) - half, Math.max(s.ax, s.bx) + half];
        const [z0, z1] = [Math.min(s.az, s.bz) - half, Math.max(s.az, s.bz) + half];
        if (x0 > r.maxX + pad || x1 < r.minX - pad || z0 > r.maxZ + pad || z1 < r.minZ - pad) continue;
        for (let a = Math.floor(x0 / RoadGrid.SIZE); a <= Math.floor(x1 / RoadGrid.SIZE); a++) {
          for (let b = Math.floor(z0 / RoadGrid.SIZE); b <= Math.floor(z1 / RoadGrid.SIZE); b++) {
            const k = a * 65536 + b;
            const list = this.cells.get(k);
            if (list) list.push(s);
            else this.cells.set(k, [s]);
          }
        }
      }
    });
  }

  private some(x: number, z: number, pad: number, test: (s: Seg) => boolean): boolean {
    const S = RoadGrid.SIZE;
    const p: Rect = { x, z, ux: 1, uz: 0, hw: 0, hd: 0 };
    for (let a = Math.floor((x - pad) / S); a <= Math.floor((x + pad) / S); a++) {
      for (let b = Math.floor((z - pad) / S); b <= Math.floor((z + pad) / S); b++) {
        for (const s of this.cells.get(a * 65536 + b) ?? []) if (test(s) && segHitsRect(s, p, s.half + pad)) return true;
      }
    }
    return false;
  }

  /** 是否壓到 except 以外的道路、鐵路或水道（外擴 pad） */
  hits(x: number, z: number, pad: number, except = -1): boolean {
    return this.some(x, z, pad, (s) => s.line !== except);
  }

  /** 離號誌路口 m 公尺內 */
  nearSignal(x: number, z: number, m: number): boolean {
    return this.signals.some(([a, b]) => Math.hypot(a - x, b - z) < m);
  }

  /** pad 公尺內是否有國道以外、鄉道以上的道路 */
  nearMain(x: number, z: number, pad: number): boolean {
    return this.some(x, z, pad, (s) => s.kind >= RoadKind.trunk && s.kind <= RoadKind.tertiary);
  }
}

const inRect = (r: CellRect, x: number, z: number): boolean => x >= r.minX && x < r.maxX && z >= r.minZ && z < r.maxZ;
const h2 = (x: number, z: number, salt: number): number => hash2(Math.round(x * 2), Math.round(z * 2), salt);

/** 沿線每隔 step 公尺一點（從 step/2 開始）：位置、前進方向與沿線距離；只走訪矩形附近的線段 */
function march(ln: RoadLine, r: CellRect, step: number, each: (x: number, z: number, dx: number, dz: number, s: number, k: number) => void): number {
  const p = ln.pts;
  const pad = 24;
  let from = 0;
  for (let i = 3; i < p.length; i += 2) {
    const [ax, az, bx, bz] = [p[i - 3], p[i - 2], p[i - 1], p[i]];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    if (Math.max(ax, bx) > r.minX - pad && Math.min(ax, bx) < r.maxX + pad && Math.max(az, bz) > r.minZ - pad && Math.min(az, bz) < r.maxZ + pad) {
      const [dx, dz] = [(bx - ax) / len, (bz - az) / len];
      for (let k = Math.max(0, Math.ceil(from / step - 0.5)); (k + 0.5) * step < from + len; k++) {
        const v = (k + 0.5) * step - from;
        each(ax + dx * v, az + dz * v, dx, dz, (k + 0.5) * step, k);
      }
    }
    from += len;
  }
  return from;
}

const lengthOf = (ln: RoadLine): number => {
  let n = 0;
  for (let i = 3; i < ln.pts.length; i += 2) n += Math.hypot(ln.pts[i - 1] - ln.pts[i - 3], ln.pts[i] - ln.pts[i - 2]);
  return n;
};

/** 每條街同一種樹：多為闊葉樹，部分為棕櫚（中南部較多） */
function avenueSpecies(x: number, z: number, south: boolean): Species {
  const v = valueNoise(x / 520, z / 520, 31);
  return v > (south ? 0.62 : 0.76) ? Species.Palm : Species.Broadleaf;
}

/** 停放汽車的車種與車色 */
export function pickCar(x: number, z: number): { type: number; hue: number } {
  const v = h2(x, z, 41);
  const type = v < 0.42 ? VEHICLE.sedan : v < 0.86 ? VEHICLE.suv : VEHICLE.van;
  return { type, hue: type === VEHICLE.sedan && h2(x, z, 43) < 0.07 ? TAXI : h2(x, z, 42) };
}

/** 沿街的行道樹與停放車輛 */
export function planStreets(r: CellRect, lines: readonly RoadLine[], grid: RoadGrid, site: StreetSite, south: boolean): Pick<StreetItems, 'trees' | 'vehicles'> {
  const trees: StreetTree[] = [];
  const vehicles: ParkedVehicle[] = [];
  const spaced = (x: number, z: number, gap: number) => trees.every((t) => Math.abs(t.x - x) > gap || Math.abs(t.z - z) > gap || Math.hypot(t.x - x, t.z - z) > gap);
  lines.forEach((ln, id) => {
    const { kind } = ln;
    if (ln.bridge || ln.airfield || kind < RoadKind.trunk || kind > RoadKind.minor) return;
    const half = KIND_STYLE[kind].widthM / 2;
    const total = lengthOf(ln);
    if (kind <= RoadKind.tertiary) {
      const need = kind <= RoadKind.secondary ? 0.2 : 0.42;
      const period = lampPeriod(kind);
      march(ln, r, TREE_STEP_M, (x, z, dx, dz, s, k) => {
        for (const side of [1, -1]) {
          const [nx, nz] = [-dz * side, dx * side];
          const tx = x + nx * (half + TREE_VERGE_M);
          const tz = z + nz * (half + TREE_VERGE_M);
          // 路燈在 (k + 0.5) × period 處
          const lamp = Math.abs((s % period) - period / 2) < 1.8;
          if (!lamp && inRect(r, tx, tz) && valueNoise(tx / 340, tz / 340, 33) > need && h2(tx, tz, 34) < 0.9 && !grid.hits(tx, tz, 1.0, id) && !site.built(tx, tz, 0.5) && site.town(tx, tz) && !grid.nearSignal(tx, tz, SIGNAL_TREE_M) && spaced(tx, tz, 5)) {
            const species = avenueSpecies(tx, tz, south);
            trees.push({ x: tx, z: tz, species, h: (species === Species.Palm ? 7.5 : 5.4) * (0.88 + h2(tx, tz, 35) * 0.34) });
          }
          // 兩棵樹之間的機車停車格
          if (h2(k * 7 + side, id * 13 + Math.round(total), 36) > 0.42 || s + 7 > total - CORNER_M || s < CORNER_M) continue;
          const n = 3 + Math.floor(h2(x, z, 37 + side) * 6);
          for (let i = 0; i < n; i++) {
            const v = 1.6 + i * BIKE_STEP_M;
            const bx = x + dx * v + nx * (half + BIKE_VERGE_M);
            const bz = z + dz * v + nz * (half + BIKE_VERGE_M);
            if (!inRect(r, bx, bz) || h2(bx, bz, 38) > 0.88 || grid.hits(bx, bz, 1.2, id) || site.built(bx + nx * 0.5, bz + nz * 0.5, 0.25) || !site.town(bx, bz) || grid.nearSignal(bx, bz, SIGNAL_PARK_M)) continue;
            const a = (h2(bx, bz, 39) - 0.5) * 0.24;
            vehicles.push({ x: bx, z: bz, dx: -nx * Math.cos(a) + dx * Math.sin(a), dz: -nz * Math.cos(a) + dz * Math.sin(a), type: VEHICLE.scooter, hue: h2(bx, bz, 40) });
          }
        }
      });
      return;
    }
    // 巷道：單側停車；機場周邊與產業道路多半不在市街範圍內，由 site.town 排除
    const side = hash2(Math.round(ln.pts[0]), Math.round(ln.pts[1]), 44) < 0.5 ? 1 : -1;
    march(ln, r, BAY_M, (x, z, dx, dz, s) => {
      if (s < CORNER_M || s > total - CORNER_M || !inRect(r, x, z) || grid.nearSignal(x, z, SIGNAL_PARK_M)) return;
      const use = h2(x, z, 45);
      const busy = 0.3 + 0.5 * valueNoise(x / 160, z / 160, 46);
      const [nx, nz] = [-dz * side, dx * side];
      if (use < busy) {
        const car = pickCar(x, z);
        const off = half - VEHICLE_SIZE[car.type][1] / 2 - 0.05 - h2(x, z, 47) * 0.12;
        const [cx, cz] = [x + nx * off, z + nz * off];
        if ([-2.6, 0, 2.6].some((v) => grid.hits(cx + dx * v, cz + dz * v, 1.0, id)) || !site.town(cx, cz)) return;
        const dir = h2(x, z, 48) < 0.12 ? -side : side;
        const a = (h2(x, z, 49) - 0.5) * 0.05;
        vehicles.push({ x: cx, z: cz, dx: (dx * Math.cos(a) - dz * Math.sin(a)) * dir, dz: (dz * Math.cos(a) + dx * Math.sin(a)) * dir, ...car });
      } else if (use < busy + 0.2) {
        const n = 2 + Math.floor(h2(x, z, 50) * 5);
        for (let i = 0; i < n; i++) {
          const v = (i - (n - 1) / 2) * BIKE_STEP_M;
          const off = half - 0.98;
          const [bx, bz] = [x + dx * v + nx * off, z + dz * v + nz * off];
          if (grid.hits(bx, bz, 1.0, id) || !site.town(bx, bz)) continue;
          const a = (h2(bx, bz, 39) - 0.5) * 0.3;
          vehicles.push({ x: bx, z: bz, dx: -nx * Math.cos(a) + dx * Math.sin(a), dz: -nz * Math.cos(a) + dz * Math.sin(a), type: VEHICLE.scooter, hue: h2(bx, bz, 40) });
        }
      }
    });
  });
  return { trees, vehicles };
}

/** 停車場：依地面畫出的車格停放；每個停車場的停車率不同 */
export function planLots(bays: readonly Bay[], grid: RoadGrid, site: StreetSite, out: ParkedVehicle[]): void {
  for (const b of bays) {
    if (h2(b.x, b.z, 60) > 0.35 + 0.5 * valueNoise(b.x / 60, b.z / 60, 61)) continue;
    if ([-2.3, 0, 2.3].some((v) => grid.hits(b.x + b.dx * v, b.z + b.dz * v, 1.4) || site.built(b.x + b.dx * v, b.z + b.dz * v, 1.2)) || !site.town(b.x, b.z)) continue;
    const dir = h2(b.x, b.z, 62) < 0.6 ? 1 : -1;
    const slip = (h2(b.x, b.z, 63) - 0.5) * 0.5;
    out.push({ x: b.x + b.dx * slip, z: b.z + b.dz * slip, dx: b.dx * dir, dz: b.dz * dir, ...pickCar(b.x, b.z) });
  }
}

/** 掛直立招牌的店面型建築 */
export const SIGN_TYPES: ReadonlySet<FacadeType> = new Set<FacadeType>([
  'TW_Apartment_5F_A',
  'TW_Apartment_6F_B',
  'TW_Apartment_4F_C',
  'TW_Apartment_8F_D',
  'TW_Townhouse_Row',
  'TW_Arcade_Row',
  'TW_South_Townhouse_Row',
  'TW_South_Arcade_Row',
  'TW_Huasha_12F',
  'TW_Shop_Narrow_4F',
  'TW_Shop_Narrow_5F',
  'TW_Shop_Duo_3F',
  'TW_Walkup_5F_E',
  'TW_Corner_7F',
  'TW_Office_Small_10F',
  'TW_Elevator_9F',
  'TW_Hotel_14F',
]);

/** 一棟店面：正面中央的位置、正面朝外的方向、面寬與牆腳高度 */
export interface ShopFront {
  x: number;
  z: number;
  y: number;
  /** 正面朝外的單位向量 */
  nx: number;
  nz: number;
  w: number;
}

/** 招牌：掛在騎樓上方、垂直於牆面；連棟建築每間店面各一塊 */
export function planSigns(front: ShopFront, grid: RoadGrid, arts: number, out: StreetSign[]): void {
  const { x, z, nx, nz } = front;
  const main = grid.nearMain(x + nx * 2, z + nz * 2, 4);
  const bays = Math.max(1, Math.round(front.w / 6.5));
  // 沿牆面的方向
  const [ux, uz] = [nz, -nx];
  for (let i = 0; i <= bays; i++) {
    const t = -front.w / 2 + 0.35 + ((front.w - 0.7) * i) / bays;
    const [bx, bz] = [x + ux * t, z + uz * t];
    if (h2(bx, bz, 51) > (main ? 0.55 : 0.1)) continue;
    const w = 0.8 + h2(bx, bz, 52) * 0.35;
    const h = Math.min(5.4, w * (3.2 + h2(bx, bz, 53) * 1.6));
    const o = 0.3 + w / 2;
    out.push({ x: bx + nx * o, z: bz + nz * o, y: front.y, nx: ux, nz: uz, lift: 3.7 + h2(bx, bz, 54) * 0.9, w, h, art: Math.floor(h2(bx, bz, 55) * arts), lit: h2(bx, bz, 56) < 0.78 });
  }
}

/** 商業區大樓前廣場的樹：沿兩側與臨路邊緣種植，中央留給通行 */
export function planPlaza(q: Rect, grid: RoadGrid, open: (x: number, z: number) => boolean, out: StreetTree[]): void {
  const inset = 1.6;
  const [hw, hd] = [q.hw - inset, q.hd - inset];
  if (hw < 3 || hd < 1) return;
  const put = (a: number, b: number) => {
    const x = q.x + q.ux * a - q.uz * b;
    const z = q.z + q.uz * a + q.ux * b;
    if (h2(x, z, 57) > 0.86 || grid.hits(x, z, 1) || !open(x, z)) return;
    out.push({ x, z, species: Species.Broadleaf, h: 5.8 * (0.9 + h2(x, z, 58) * 0.35) });
  };
  const n = Math.max(1, Math.round((hw * 2) / 7.5));
  for (let i = 0; i <= n; i++) {
    // 正中央兩格是入口
    if (n >= 4 && Math.abs(i - n / 2) < 0.9) continue;
    const a = -hw + (2 * hw * i) / n;
    put(a, -hd);
    if (hd > 3.5) put(a, hd);
  }
}
