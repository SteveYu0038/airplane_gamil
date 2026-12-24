import { FOOTPRINT, TOWER_HEIGHT_M, weighted, type Weighted } from '../buildings/catalog';
import type { FacadeType } from '../buildings/facadeAtlas';
import { KIND_STYLE, RoadKind, type RoadLine } from '../roads/roadTiles';
import { RectPlacer, type Rect } from '../suburb/rectPlacer';
import { backRow, fitting, planHouse, valueNoise, type HouseStyle } from '../suburb/suburbLayout';
import { FRONTAGE_KINDS, marchRow, RowBuilder, type Placed, type Room, type RowPlan, type RowSite } from './streetRows';

/**
 * 主要城市的街廓配置（純函式，以產生器分段執行）：
 * 1. 商業區（台北信義區）：主要道路旁的大基地，辦公大樓與住宅大樓退縮留出廣場。
 * 2. 高樓：主要道路旁放得下的大街廓，成群分布。
 * 3. 主要道路：整條街連續排屋，商辦、旅館、電梯大樓夾雜街屋，偶有百貨。
 * 4. 巷道：以「整條街」為單位抽選，直到城市的建築上限；沒選到的街道由市郊系統在靠近時補滿。
 * 以整條街為單位而不是逐棟抽選，遠近兩套系統銜接後街面仍是連續的。
 * 高樓的位置、高度與比例為遊戲設定，非實際建物資料。
 */

export interface CityArea {
  x: number;
  z: number;
  /** 範圍半徑（公尺） */
  r: number;
  /** 建築數上限 */
  cap: number;
  style: HouseStyle;
  /** 離島：沒有高樓 */
  island: boolean;
  /** 市中心的市街程度 0–1 */
  urbanity: number;
  /** 市中心主要道路旁，每 12 m 臨街為高樓的機率 */
  towers: number;
  /** 商業區：中心、半徑、中心保留半徑（地標本身） */
  district?: { x: number; z: number; rM: number };
}

/** 商業區的廣場：建築前方退縮的空地，供行道樹、鋪面與停車配置 */
export interface Plaza {
  /** 廣場矩形；ux、uz 為沿街方向 */
  rect: Rect;
  y: number;
}

export interface CityLayout {
  placed: Placed[];
  /** 占用的範圍（含大樓前後保留的空地） */
  areas: Rect[];
  plazas: Plaza[];
}

/** 高樓款式（權重）：依目標高度分級 */
function towerTypes(h: number): Weighted {
  if (h >= 88) return [['TW_Office_Glass_24F', 3], ['TW_Office_28F', 2], ['TW_Residential_30F', 1.6], ['TW_Residential_26F_B', 2]];
  if (h >= 56) return [['TW_Office_Stone_16F', 2], ['TW_Office_Slab_18F', 2], ['TW_Residential_20F', 1.4], ['TW_Residential_26F_B', 1.6], ['TW_Residential_30F', 0.8]];
  return [['TW_Huasha_12F', 2], ['TW_Hotel_14F', 2.4], ['TW_Complex_15F', 1], ['TW_Office_Small_10F', 1.6]];
}
/** 百貨商場的機率（主要道路旁每棟） */
const MALL_CHANCE = 0.008;
/** 商業區基地放不下大樓時改用的較小款式 */
const DISTRICT_SMALL: readonly FacadeType[] = ['TW_Residential_26F_B', 'TW_Office_28F', 'TW_Office_Stone_16F', 'TW_Hotel_14F', 'TW_Office_Small_10F'];

function without(list: Weighted, prev: readonly FacadeType[]): Weighted {
  const rest = list.filter(([t]) => t !== prev[0]);
  return rest.length ? rest : list;
}

export function* layoutCity(area: CityArea, lines: readonly RoadLine[], site: RowSite, reserved: readonly Rect[], rand: () => number): Generator<void, CityLayout> {
  const bounds = { minX: area.x - area.r, maxX: area.x + area.r, minZ: area.z - area.r, maxZ: area.z + area.r };
  const placer = new RectPlacer(lines, bounds);
  for (const q of reserved) placer.add(q);
  const plazas: Plaza[] = [];
  const b = new RowBuilder(placer, site, rand);
  yield;

  const dcAt = (x: number, z: number) => Math.hypot(x - area.x, z - area.z) / area.r;
  const streets: Array<{ ln: RoadLine; dc: number; len: number }> = [];
  for (const ln of lines) {
    if (!FRONTAGE_KINDS.has(ln.kind) || ln.bridge || !KIND_STYLE[ln.kind]) continue;
    const p = ln.pts;
    const m = Math.floor(p.length / 4) * 2;
    const dc = dcAt(p[m], p[m + 1]);
    if (dc > 1) continue;
    let len = 0;
    for (let i = 3; i < p.length; i += 2) len += Math.hypot(p[i - 1] - p[i - 3], p[i] - p[i - 2]);
    streets.push({ ln, dc, len });
  }
  yield;
  const mains = streets.filter((s) => s.ln.kind <= RoadKind.tertiary).sort((a, c) => a.ln.kind - c.ln.kind || a.dc - c.dc);
  const lanes = streets.filter((s) => s.ln.kind > RoadKind.tertiary).sort((a, c) => a.dc - c.dc);

  // 1. 商業區
  const d = area.district;
  if (d) {
    const inDistrict = (x: number, z: number) => Math.hypot(x - d.x, z - d.z) < d.rM;
    const box = { minX: d.x - d.rM, maxX: d.x + d.rM, minZ: d.z - d.rM, maxZ: d.z + d.rM };
    for (const { ln } of mains) {
      for (const side of [1, -1] as const) {
        yield* marchRow(b, ln, side, box, (kind, ex, ez, prev) => {
          if (kind !== 'town' || !inDistrict(ex, ez)) return 10;
          // 越靠近中心越高：約 180 m 遞減到 70 m
          const t = Math.hypot(ex - d.x, ez - d.z) / d.rM;
          const h = 72 + (1 - t) * 60 + rand() * 48;
          const type = weighted(without(towerTypes(h), prev), rand());
          return districtPlan(type, h, rand);
        }, (r, nx, nz, _w, _k, plan) => {
          const lot = plan.lot!;
          const o = r.hd + lot.front / 2;
          plazas.push({ rect: { x: r.x - nx * o, z: r.z - nz * o, ux: r.ux, uz: r.uz, hw: r.hw + lot.side, hd: lot.front / 2 }, y: site.heightAt(r.x - nx * o, r.z - nz * o) });
        });
        // 剩下的小基地：較小的辦公與旅館大樓
        yield* marchRow(b, ln, side, box, (kind, ex, ez, prev) => {
          if (kind !== 'town' || !inDistrict(ex, ez)) return 10;
          const list = DISTRICT_SMALL.filter((t) => t !== prev[0]);
          const type = list[Math.floor(rand() * list.length)];
          return { type, setback: 2, wScale: 0.8 + rand() * 0.2, h: TOWER_HEIGHT_M[type]! * (0.85 + rand() * 0.3), gap: 3 + rand() * 4, infill: false };
        });
      }
    }
  }

  // 2. 高樓：先占主要道路旁放得下的大街廓，成群分布（900 m 尺度的疏密），之後的街屋再與它們相接
  if (!area.island) {
    for (const s of mains) {
      if (s.dc > 0.8) continue;
      for (const side of [1, -1] as const) {
        yield* marchRow(b, s.ln, side, bounds, (kind, ex, ez, prev, room) => {
          if (kind !== 'town' || room.w < 13) return 6;
          const cluster = 0.25 + 1.6 * valueNoise(ex / 450, ez / 450, 21);
          if (rand() > area.towers * (1 - dcAt(ex, ez)) * cluster) return 12;
          const h = 40 + Math.pow(rand(), 1.3) * 78;
          return { type: weighted(without(fitting(towerTypes(h), room), prev), rand()), setback: 2 + rand() * 3, wScale: 0.85 + rand() * 0.3, h, gap: 14 + rand() * 40, infill: false };
        });
      }
    }
  }

  // 3. 主要道路的街屋與商辦；4. 巷道
  const urbanityAt = (dc: number) => area.urbanity * (1 - dc * 0.6);
  const planStreet = (road: number, dc: number) => (kind: 'town' | 'low' | 'farm', ex: number, ez: number, prev: readonly FacadeType[], room: Room): RowPlan | number => {
    if (kind === 'farm') return 12;
    if (kind === 'town' && !area.island && road <= RoadKind.tertiary) {
      if (road <= RoadKind.secondary && dc < 0.65 && rand() < MALL_CHANCE) return { type: 'TW_Mall_9F', setback: 5, wScale: 0.85 + rand() * 0.25, h: 38 + rand() * 14, gap: 4, infill: true };
    }
    return planHouse(kind, road, ex, ez, prev, room, area.style, urbanityAt(dc), rand);
  };
  function* fill(s: { ln: RoadLine; dc: number }): Generator<void> {
    for (const side of [1, -1] as const) {
      if (b.placed.length >= area.cap) return;
      yield* marchRow(b, s.ln, side, bounds, planStreet(s.ln.kind, s.dc), (r, nx, nz, w, kind) => {
        if (kind !== 'farm') backRow(b, r, nx, nz, w, kind, area.style, urbanityAt(s.dc));
      });
    }
  }
  // 街道總長遠多於上限時，依比例抽選整條街：市中心較密、外圍較疏，建築才會分布到整個市區
  const perM = 1 / 9;
  const want = (list: typeof streets) => list.reduce((n, s) => n + s.len * 2 * perM * (1.25 - s.dc), 0);
  const share = (list: typeof streets, room: number) => Math.min(1, room / Math.max(1, want(list)));
  const km = share(mains, area.cap * 0.62);
  for (const s of mains) if (rand() < km * (1.25 - s.dc)) yield* fill(s);
  const kl = share(lanes, Math.max(0, area.cap - b.placed.length));
  for (const s of lanes) if (rand() < kl * (1.25 - s.dc)) yield* fill(s);
  return { placed: b.placed, areas: b.areas, plazas };
}

/** 商業區大樓的基地：前方廣場、兩側與後方留空 */
function districtPlan(type: FacadeType, h: number, rand: () => number): RowPlan {
  const front = 7 + rand() * 6;
  const slim = FOOTPRINT[type].w > 35 ? 0.72 : 0.86;
  return { type, setback: 1.5, wScale: slim + rand() * 0.2, h, gap: 1, infill: false, lot: { front, back: 4, side: 4 + rand() * 3 } };
}
