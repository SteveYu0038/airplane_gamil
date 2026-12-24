import { STRIDE } from '../buildings/buildingField';
import { FOOTPRINT, weighted, type Weighted } from '../buildings/catalog';
import type { FacadeType } from '../buildings/facadeAtlas';
import { FRONTAGE_KINDS, marchRow, RowBuilder, type Room, type RowPlan, type RowSite, type SiteKind } from '../city/streetRows';
import { RoadKind, type RoadLine } from '../roads/roadTiles';
import { RectPlacer, type Rect } from './rectPlacer';

/**
 * 市郊房屋配置：沿 OpenStreetMap 道路兩側排出連續的街屋、公寓與透天，農地則是零星農舍、三合院與鐵皮廠房。
 * 純函式（地形、地表分類由呼叫端提供），同一分塊每次結果相同；以產生器分段執行，不會卡住單一畫面。
 * 建築種類與比例為遊戲設定，非實際建物資料。沿街排列的方法見 city/streetRows.ts。
 */

export type { SiteKind };

/** 房屋樣式：北中部、嘉義以南、金門、澎湖 */
export type HouseStyle = 'north' | 'south' | 'kinmen' | 'penghu';

export interface SuburbSite extends RowSite {
  style: HouseStyle;
  /** 市街程度 0–1：越高越多公寓與樓房 */
  urbanity: number;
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
    ['TW_Shop_Duo_3F', main ? 1.6 : 1.1],
    ['TW_Shop_Narrow_4F', main ? 0.9 : 0.7],
    ['TW_Shop_Narrow_5F', main ? 1 : 0.6],
    ['TW_Walkup_5F_E', 0.8 + 1.8 * u],
    ['TW_Apartment_4F_C', 2.4],
    ['TW_Apartment_5F_A', 0.7 + 2 * u],
    ['TW_Apartment_6F_B', 0.3 + 1.5 * u],
    ['TW_Corner_7F', main ? 0.2 + 0.9 * u : 0.1 * u],
    ['TW_Apartment_8F_D', main ? 0.1 + 0.9 * u : 0.3 * u],
    ['TW_Elevator_9F', main ? 0.1 + 1.1 * u : 0.45 * u],
    ['TW_Office_Small_10F', main ? 0.9 * u * u : 0.05 * u],
    ['TW_Hotel_14F', main ? 0.4 * u * u : 0],
    ['TW_Huasha_12F', main ? 0.45 * u * u : 0.12 * u * u],
    ['TW_Complex_15F', main ? 0.22 * u * u : 0.05 * u * u],
  ];
}

const FARM_HOUSES: Record<HouseStyle, Weighted> = {
  north: [['TW_Sanheyuan', 1.3], ['TW_Apartment_4F_C', 1.6], ['TW_Townhouse_Row', 2], ['TW_Factory_Metal', 2.2]],
  south: [['TW_Sanheyuan', 2.6], ['TW_Apartment_4F_C', 1.6], ['TW_South_Townhouse_Row', 2], ['TW_Factory_Metal', 2.2]],
  kinmen: [['TW_Minnan_House', 3.2], ['TW_Townhouse_Row', 1.6], ['TW_Apartment_4F_C', 0.4], ['TW_Factory_Metal', 0.3]],
  penghu: [['TW_Coral_House', 2.4], ['TW_South_Townhouse_Row', 2], ['TW_Apartment_4F_C', 0.5], ['TW_Factory_Metal', 0.3]],
};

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
  for (const r of occupied) placer.add(r);
  yield;
  const b = new RowBuilder(placer, site, rand);
  const order = [...lines].filter((l) => FRONTAGE_KINDS.has(l.kind) && !l.bridge).sort((p, q) => p.kind - q.kind);
  for (const ln of order) {
    for (const side of [1, -1] as const) {
      yield* marchRow(b, ln, side, bounds, (kind, ex, ez, prev, room) => planHouse(kind, ln.kind, ex, ez, prev, room, site.style, site.urbanity, rand), (r, nx, nz, w, kind) => {
        if (kind !== 'farm') backRow(b, r, nx, nz, w, kind, site.style, site.urbanity);
      });
    }
    yield;
  }
  const out: number[] = [];
  for (const p of b.placed) RowBuilder.write(out, p, cell.x, cell.z);
  return { count: out.length / STRIDE, data: new Float32Array(out), placer };
}

/**
 * 只留下放得進可用面寬與深度的款式（面寬可縮 18%、深度可縮 24%）；地方夠寬時，小面寬的款式減半。
 * 都放不下時回傳原清單，由補滿規則處理。
 */
export function fitting(list: Weighted, room: Room): Weighted {
  const ok = list
    .filter(([t]) => FOOTPRINT[t].w * 0.82 <= room.w * 1.2 && FOOTPRINT[t].d * 0.76 <= room.d)
    .map(([t, w]) => [t, room.w >= 25 && FOOTPRINT[t].w < 11 ? w * 0.5 : w] as const);
  return ok.length ? ok : list;
}

/** 抽選款式：盡量不與前一棟相同，且不連續三棟同款；古厝聚落本來就是整片相同，不受此限 */
export function pickType(list: Weighted, prev: readonly FacadeType[], rand: () => number): FacadeType {
  let t = weighted(list, rand());
  if (prev[0] === t && !isOldHouse(t) && (prev[1] === t || rand() < 0.75)) {
    const rest = list.filter(([n]) => n !== t);
    if (rest.length) t = weighted(rest, rand());
  }
  return t;
}

/** 房屋離路緣的退縮（公尺）：主要道路留人行道（行道樹、機車格），巷道只留牆前的零碎空間；離島街道較窄 */
export function sidewalkOf(road: number, kind: 'town' | 'low' | 'farm', island: boolean): number {
  if (kind !== 'town' || island) return 0.8;
  return road <= RoadKind.secondary ? 2.6 : road === RoadKind.tertiary ? 2 : 0.8;
}

/** 一般房屋的臨街計畫：市街連續成排，農地零星分布；回傳數字表示留空幾公尺 */
export function planHouse(kind: 'town' | 'low' | 'farm', road: number, ex: number, ez: number, prev: readonly FacadeType[], room: Room, style: HouseStyle, urbanity: number, rand: () => number): RowPlan | number {
  const island = isIsland(style);
  const industry = island ? 0 : valueNoise(ex / 620, ez / 620, 5);
  if (kind === 'farm') {
    // 農地：聚落處較密，其餘零星。離島是集村：房屋集中在聚落範圍（地表分類的市街），農地上只有零星農舍
    const hamlet = valueNoise(ex / 260, ez / 260, 9);
    const chance = (hamlet > 0.68 ? 0.42 : hamlet > 0.5 ? 0.08 : 0.018) * (island ? 0.15 : 1);
    if (rand() > chance) return 14;
    const type = industry > 0.66 && rand() < 0.7 ? 'TW_Factory_Metal' : weighted(FARM_HOUSES[style], rand());
    return { type, setback: 3 + rand() * 9, wScale: (0.8 + rand() * 0.3) * (type.endsWith('Row') ? 0.62 : 1), h: 0, gap: 6 + rand() * 20, infill: false };
  }
  // 空地與停車場：市中心少、外圍多
  if (rand() < 0.05 - 0.035 * urbanity) return 7 + rand() * 10;
  const type = industry > 0.7 && rand() < 0.6 * (1.15 - urbanity) ? 'TW_Factory_Metal' : pickType(fitting(kind === 'low' ? FARM_HOUSES[style] : townTypes(road, style, urbanity), room), prev, rand);
  // 街屋相連；古厝之間留巷道。離島不用窄面寬街屋補滿，維持傳統民居的比例
  const gap = isOldHouse(type) ? 1.2 + rand() * 2.4 : rand() < 0.76 + 0.18 * urbanity ? 0.2 : 1.5 + rand() * 2.4;
  return { type, setback: type === 'TW_Factory_Metal' ? 2 + rand() * 3 : sidewalkOf(road, kind, island) + rand() * 0.6, wScale: 0.82 + rand() * 0.28, h: 0, gap, infill: !island };
}

/** 街廓內側第二排：隔一條防火巷，背對背 */
export function backRow(b: RowBuilder, front: Rect, nx: number, nz: number, w: number, kind: 'town' | 'low', style: HouseStyle, urbanity: number): void {
  if (b.rand() > 0.8) return;
  const back = weighted(kind === 'low' ? FARM_HOUSES[style] : townTypes(RoadKind.residential, style, urbanity * 0.7), b.rand());
  const g = FOOTPRINT[back];
  const gap = 1.6 + b.rand() * 2;
  for (const kd of [1, 0.76]) {
    const d = g.d * kd;
    const o = front.hd + gap + d / 2;
    if (b.put(back, front.x + nx * o, front.z + nz * o, nx, nz, Math.min(g.w * 1.1, Math.max(g.w * 0.75, w)), d)) return;
  }
}
