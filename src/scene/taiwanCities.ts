import * as THREE from 'three';
import { createGltfLoader } from './loaders/gltf';
import { loadRoadsInRect, waterMaskOf } from './roads/roadData';
import type { RoadLine } from './roads/roadTiles';
import { createCitySpecials, pickKitName, type CitySpecialSite, type CityStyle } from './cityDetail';
import { STRIDE, type BuildingField } from './buildings/buildingField';
import { FOOTPRINT, TINTS, TOWER_HEIGHT_M, TOWER_TINTS } from './buildings/catalog';
import type { FacadeType } from './buildings/facadeAtlas';
import { layoutCity, type Plaza } from './city/cityLayout';
import { SiteGrid } from './city/siteGrid';
import { RowBuilder, type Placed, type SiteKind } from './city/streetRows';
import { tuneTaipei101 } from './landmarks/taipei101';
import { isNearLighthouse } from './lighthouseSites';
import { isInPortYard, loadPortFor, portReadyFor } from './portLayout';
import { RectPlacer, rectsOverlap, type Rect } from './suburb/rectPlacer';
import { setTownCores, terrainDetailUniforms } from './terrainDetail';
import { valueNoise, type HouseStyle } from './suburb/suburbLayout';
import {
  LANDCOVER,
  getAirportBlendFactor,
  getWorldLayout,
  isInAirfield,
  isInLandmarkSite,
  loadTilesAround,
  tilesReadyAround,
  isInAnyRunwayCorridor,
  sampleLandcover,
  sampleTerrainHeight,
  sampleTerrainSlope,
} from '../sim/terrainData';

/**
 * 台灣各主要城市：
 * - 依 world_layout 的城市中心、地表分類與道路，沿街配置公寓、街屋與高樓；空地由市郊房屋（suburb/）補滿。
 * - 建築交給共用的 BuildingField 繪製：近景為城市套件細模，遠景為立面圖集盒子，60 km 內都看得到天際線。
 * - 離島沒有道路資料，沿用網格配置；金門以閩南古厝與洋樓、澎湖以硓𥑮石古厝搭配街屋。
 * - 台北101 先以分段外形的暫代模型標示，高精細模型載入後取代。
 */
export interface TaiwanCitiesBundle {
  group: THREE.Group;
  /** 每幀傳入相機位置：靠近才建立中南部城市 */
  update?: (cam: THREE.Vector3) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  /** 商業區大樓前的廣場（城市建立後才有） */
  plazas?: () => readonly Plaza[];
  /** 矩形範圍內已佔用的位置（建築、廟宇、校園）；範圍涉及尚未建立的城市時為 null */
  occupancy: (minX: number, minZ: number, maxX: number, maxZ: number) => Rect[] | null;
  dispose: () => void;
}

/** 建築分塊邊長（公尺）：每塊一個遠景繪製呼叫 */
const CHUNK_M = 2400;
/** 四角高差上限；牆腳往下延伸 3 m */
const MAX_SLOPE_M = 3.6;
/** 每座城市的建築上限（避免面數失控；數值需實機驗證） */
const CITY_CAP: Record<string, number> = {
  台北盆地: 14000,
  板橋新莊: 5200,
  桃園: 4000,
  中壢: 3200,
  金城: 2200,
  山外: 1200,
  台中: 7000,
  高雄: 7000,
  台南: 4800,
  新竹: 3200,
  馬公: 1600,
};
/** 每幀用於建立城市建築的時間上限（毫秒）：台北約 8 千棟，分散到數十幀，不會出現單次停頓 */
const CITY_BUILD_MS = 5;
/** 相機水平距離小於此值時，才載入城市所在分塊並建立建築（中南部城市不在啟動時建立） */
const CITY_BUILD_DISTANCE_M = 45000;
const DEFAULT_CAP = 1800;
/** 市中心主要道路旁，每 12 m 臨街為高樓的機率（遊戲設定） */
const TOWER_CHANCE: Record<string, number> = { 台北盆地: 0.07, 板橋新莊: 0.06, 桃園: 0.03, 中壢: 0.025, 台中: 0.04, 高雄: 0.035, 台南: 0.014, 新竹: 0.035 };
const DEFAULT_TOWER_CHANCE = 0.01;
/** 台北信義區：101 周圍的商業大樓街廓半徑（公尺） */
const XINYI_R_M = 640;
/** 台北 101 的場地：塔樓周圍與東側的購物中心（模型 +X 方向到 170 m） */
const siteOf101 = (t: { x: number; z: number }): Rect[] => [
  { x: t.x, z: t.z, ux: 1, uz: 0, hw: 120, hd: 120 },
  { x: t.x + 145, z: t.z, ux: 1, uz: 0, hw: 34, hd: 64 },
];
/** 101 周圍廣場的樹列：中心相對塔樓的位置、是否南北向、半長（公尺） */
const TREES_101: ReadonlyArray<readonly [number, number, boolean, number]> = [[-10, 100, false, 60], [95, 98, false, 34], [-88, 0, true, 62], [-20, -84, false, 40]];
/** 鋪面為主的市中心範圍（相對於城市半徑） */
const CORE_SHARE = 1.25;
/** 建築最低地面高度（海面為 0 m） */
const MIN_LAND_HEIGHT_M = 0.8;
/** 城市遠景隱藏距離：超過此距離的建築不繪製，限制中南部全建後的繪製呼叫 */
const CITY_HIDE_DISTANCE_M = 60000;

/** 先於城市街廓配置的大型建物（工業區、學校、醫院等） */
export interface CityNeighbours {
  ensure: (minX: number, minZ: number, maxX: number, maxZ: number) => Promise<void>;
  occupancy: (minX: number, minZ: number, maxX: number, maxZ: number) => Rect[] | null;
}

export function buildTaiwanCities(field: BuildingField, facilities?: CityNeighbours): TaiwanCitiesBundle {
  const group = new THREE.Group();
  group.name = 'TaiwanCities';
  const disposables: Array<{ dispose: () => void }> = [];
  const layout = getWorldLayout();
  if (!layout) return { group, setTimeOfDay: () => {}, occupancy: () => [], dispose: () => {} };
  let disposed = false;

  let seed = 20261129;
  /** 每座城市以名稱決定亂數種子：城市可依分塊載入順序延遲建立，外觀仍固定 */
  const seedFor = (id: string) => {
    let h = 20261129;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 2147483647;
    seed = h > 0 ? h : 1;
  };
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length) % arr.length];

  const tower101 = layout.landmarks.find((l) => l.id === 'taipei_101');
  /** 每座城市的廟宇、校園數量（需實機驗證） */
  const SPECIAL_COUNT: Record<string, { temple: number; school: number }> = {
    台北盆地: { temple: 10, school: 8 },
    板橋新莊: { temple: 4, school: 4 },
    桃園: { temple: 3, school: 3 },
    中壢: { temple: 3, school: 3 },
  };

  const cities = layout.sound_zones.filter((z) => z.type === 'city');
  const SPACING = 70;
  type CityZone = (typeof cities)[number];
  /** 各城市已佔用的位置；沒有項目＝城市尚未建立 */
  const occupied = new Map<string, Rect[]>();
  /** 商業區大樓前的廣場 */
  const plazaList: Plaza[] = [];
  const special = createCitySpecials();
  group.add(special.group);
  disposables.push(special);
  /** 建立一座城市的建築，交給共用的繪製系統；沒有道路資料時（讀取失敗、舊版世界資料）以網格散布。每隔一段工作 yield 一次，由 runJobs 分幀執行 */
  const buildCity = function* (city: CityZone, roads?: readonly RoadLine[], onWater: (x: number, z: number) => boolean = () => false): Generator<void> {
    seedFor(city.id);
    const citySpecials: CitySpecialSite[] = [];
    const name = city.name ?? city.id;
    const cap = CITY_CAP[name] ?? DEFAULT_CAP;
    const r = city.radius_m * 1.4;
    const rects: Rect[] = [];
    /** 大型建物與廠區平台：街廓、廟宇與校園都要讓開 */
    const taken = facilities?.occupancy(city.x - r, city.z - r, city.x + r, city.z + r) ?? [];
    const chunks = new Map<string, { x: number; z: number; data: number[]; topM: number }>();
    // 離島（金門、澎湖）：區域內為 1:1 比例，閩南合院與 2–4 層街屋
    const island = !!city.region;
    // 近景套件地區風格：離島、嘉義以南（遊戲 z > 80 km，約北緯 23.6° 以南）、其餘北中部
    const south = city.z > 80000;
    const style: CityStyle = island ? 'island' : south ? 'south' : 'north';
    const houses: HouseStyle = city.region === 'kinmen' || city.region === 'penghu' ? city.region : south ? 'south' : 'north';
    // 離島城鎮的公寓比例：金城、馬公較高，其餘鄉鎮以街屋與古厝為主（遊戲設定）
    const urbanity = !island || city.radius_m >= 1000 ? 1 : 0.5;
    const cells: Array<{ x: number; z: number; dc: number }> = [];
    // 離島聚落為緊密的合院與街屋，格距縮小（區域內為 1:1 比例）
    const step = island ? 26 : SPACING;
    for (let gx = city.x - r; gx <= city.x + r; gx += step) {
      for (let gz = city.z - r; gz <= city.z + r; gz += step) {
        const dc = Math.hypot(gx - city.x, gz - city.z) / r;
        if (dc > 1) continue;
        cells.push({ x: gx, z: gz, dc });
      }
    }
    // 廟宇與校園：先選址並保留空間（彼此相距 300 m 以上）
    const sc = SPECIAL_COUNT[name] ?? { temple: 1, school: 1 };
    const reserved: Array<{ x: number; z: number; r: number }> = [];
    for (const type of ['temple', 'school'] as const) {
      const want = type === 'temple' ? sc.temple : sc.school;
      let got = 0;
      for (let tries = 0; tries < want * 40 && got < want; tries++) {
        const c = cells[Math.floor(rand() * cells.length)];
        if (!c) break;
        const sx = c.x;
        const sz = c.z;
        const rr = type === 'temple' ? 40 : 95;
        if (sampleLandcover(sx, sz) !== LANDCOVER.urban || sampleTerrainHeight(sx, sz) < MIN_LAND_HEIGHT_M) continue;
        if (getAirportBlendFactor(sx, sz) < 0.95 || isInAnyRunwayCorridor(sx, sz) || isInAirfield(sx, sz, 100) || isInLandmarkSite(sx, sz, rr) || isInPortYard(sx, sz, rr) || isNearLighthouse(sx, sz, rr)) continue;
        if (sampleTerrainSlope(sx, sz) > 0.08) continue;
        if (tower101 && Math.hypot(sx - tower101.x, sz - tower101.z) < 300) continue;
        if (reserved.some((q) => Math.hypot(q.x - sx, q.z - sz) < 300)) continue;
        if (taken.some((q) => rectsOverlap(q, { x: sx, z: sz, ux: 1, uz: 0, hw: rr, hd: rr }))) continue;
        reserved.push({ x: sx, z: sz, r: rr });
        citySpecials.push({ type, x: sx, y: sampleTerrainHeight(sx, sz) - 0.2, z: sz, rot: (Math.floor(rand() * 4) * Math.PI) / 2 });
        got++;
      }
    }
    /** 地面層高度：四角高差過大的位置不蓋（回傳 null） */
    const groundOf = (q: Rect): number | null => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const h = sampleTerrainHeight(q.x + q.ux * q.hw * a - q.uz * q.hd * b, q.z + q.uz * q.hw * a + q.ux * q.hd * b);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      return hi - lo > MAX_SLOPE_M ? null : lo + (hi - lo) * 0.7 - 0.12;
    };
    /** 四角或中心在湖泊、寬河道內 */
    const inWater = (q: Rect): boolean =>
      onWater(q.x, q.z) || [[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([a, b]) => onWater(q.x + q.ux * q.hw * a - q.uz * q.hd * b, q.z + q.uz * q.hw * a + q.ux * q.hd * b));
    /** 登記一棟，依位置分到遠景分塊 */
    const addPlaced = (p: Placed) => {
      const cx = Math.floor(p.rect.x / CHUNK_M);
      const cz = Math.floor(p.rect.z / CHUNK_M);
      const key = `${cx}_${cz}`;
      let c = chunks.get(key);
      if (!c) chunks.set(key, (c = { x: cx * CHUNK_M, z: cz * CHUNK_M, data: [], topM: 0 }));
      RowBuilder.write(c.data, p, c.x, c.z);
      c.topM = Math.max(c.topM, (TOWER_HEIGHT_M[p.type] ?? 32) * p.sy);
    };
    /** 網格散布用：rect 的寬、深即實際尺寸，towerH 為高樓的目標高度 */
    const addBuilding = (type: FacadeType, q: Rect, y: number, rot: number, towerH = 0) => {
      const f = FOOTPRINT[type];
      const sy = towerH > 0 ? Math.min(1.45, Math.max(0.7, towerH / (TOWER_HEIGHT_M[type] ?? 32))) : 0.94 + rand() * 0.12;
      const t = pick((towerH > 0 ? TOWER_TINTS : TINTS) as Array<readonly [number, number, number]>);
      const v = 0.9 + rand() * 0.16;
      addPlaced({ type, rect: q, y, rot, sx: (q.hw * 2) / f.w, sy, sz: (q.hd * 2) / f.d, tint: [t[0] * v, t[1] * v, t[2] * v], rnd: rand() });
      rects.push(q);
    };
    /** 位置是否可蓋（地表分類、海面、機場、坡度、101、保留地） */
    const siteOk = (jx: number, jz: number, slopeMax: number, topM: number) => {
      if (sampleLandcover(jx, jz) !== LANDCOVER.urban) return false;
      // 地表分類的都市格可能延伸到港區海面（分塊 50 m 取樣），低於海面的位置不蓋建築
      if (sampleTerrainHeight(jx, jz) < MIN_LAND_HEIGHT_M) return false;
      if (getAirportBlendFactor(jx, jz) < 0.95) return false;
      if (isInAnyRunwayCorridor(jx, jz, topM) || isInAirfield(jx, jz, 24)) return false;
      // 地標場地：外擴一棟建築的半深
      if (isInLandmarkSite(jx, jz, 20) || isInPortYard(jx, jz, 20) || isNearLighthouse(jx, jz, 20)) return false;
      if (sampleTerrainSlope(jx, jz) > slopeMax) return false;
      if (tower101 && Math.hypot(jx - tower101.x, jz - tower101.z) < 120) return false;
      if (reserved.some((q) => Math.hypot(q.x - jx, q.z - jz) < q.r)) return false;
      return true;
    };
    /** 判斷進場面用的建物高度（公尺）：高樓取目標高度加屋頂設施，其餘以 7 層樓估計 */
    const topOf = (h: number) => (h > 0 ? h * 1.1 + 5 : 24);
    const highChanceAt = (jx: number, jz: number, dc: number) => {
      const near101 = tower101 ? Math.hypot(jx - tower101.x, jz - tower101.z) : 1e9;
      // 台北信義一帶（101 周邊 3 km）與市中心較多高樓
      return { near101, chance: island ? 0 : name === '台北盆地' ? (near101 < 2500 ? 0.12 : 0.05 * (1 - dc)) : 0.02 * (1 - dc) };
    };
    let count = 0;
    let work = 0;
    yield;
    if (roads && roads.length) {
      // 沿街配置：整條街連續排屋；沒選到的街道由市郊系統在靠近時補滿（見 city/cityLayout.ts）
      const kindOf = (x: number, z: number): number => {
        if (!siteOk(x, z, 0.18, 14) || onWater(x, z)) return 0;
        return isInAnyRunwayCorridor(x, z, 24) ? 2 : 1;
      };
      const KINDS: SiteKind[] = [null, 'town', 'low'];
      const grid = new SiteGrid(city.x - r, city.z - r, r * 2, kindOf);
      const keep: Rect[] = reserved.map((q) => ({ x: q.x, z: q.z, ux: 1, uz: 0, hw: q.r, hd: q.r }));
      if (tower101) keep.push(...siteOf101(tower101));
      keep.push(...taken);
      const { placed, areas, plazas } = yield* layoutCity(
        {
          x: city.x, z: city.z, r, cap, style: houses, island, urbanity,
          towers: island ? 0 : TOWER_CHANCE[name] ?? DEFAULT_TOWER_CHANCE,
          district: tower101 && name === '台北盆地' ? { x: tower101.x, z: tower101.z, rM: XINYI_R_M } : undefined,
        },
        roads,
        { kindAt: (x, z) => KINDS[grid.kindAt(x, z)], heightAt: (x, z) => grid.heightAt(x, z), clearAt: (x, z, topM) => !isInAnyRunwayCorridor(x, z, topM) },
        keep,
        rand
      );
      for (let i = 0; i < placed.length; i++) {
        addPlaced(placed[i]);
        if (i % 600 === 599) yield;
      }
      for (const q of areas) rects.push(q);
      plazaList.push(...plazas);
      if (tower101 && name === '台北盆地') for (const [dx, dz, turn, hw] of TREES_101) plazaList.push({ rect: { x: tower101.x + dx, z: tower101.z + dz, ux: turn ? 0 : 1, uz: turn ? 1 : 0, hw, hd: 6 }, y: 0 });
    } else {
      // 沒有道路資料（舊版世界資料、讀取失敗）：沿用網格散布，由市中心往外越外圍越稀疏
      cells.sort((a, b) => a.dc - b.dc);
      const placer = new RectPlacer([], { minX: city.x - r, maxX: city.x + r, minZ: city.z - r, maxZ: city.z + r });
      for (const q of taken) placer.add(q);
      for (const c of cells) {
        if (count >= cap) break;
        if (++work % 24 === 0) yield;
        const jx = c.x + (rand() - 0.5) * (island ? 6 : 22);
        const jz = c.z + (rand() - 0.5) * (island ? 6 : 22);
        if (rand() < 0.25 + c.dc * 0.35) continue; // 街道與空地
        if (!siteOk(jx, jz, 0.18, island ? 14 : 24)) continue;
        // 同一聚落朝向相近（以 180 m 的平滑雜訊決定），偶有轉 90° 的側屋
        const rot = valueNoise(jx / 180, jz / 180, 3) * Math.PI * 2 + (rand() < 0.2 ? Math.PI / 2 : 0) + (rand() - 0.5) * 0.08;
        const rectOf = (w: number, d: number): Rect => ({ x: jx, z: jz, ux: Math.cos(rot), uz: -Math.sin(rot), hw: w / 2, hd: d / 2 });
        const { near101, chance } = highChanceAt(jx, jz, c.dc);
        if (island && rand() < 0.35 + c.dc * 0.4) {
          // 傳統聚落：金門為紅磚閩南古厝與少量洋樓，澎湖為硓𥑮石古厝（比例為遊戲設定，需驗證）
          const old: FacadeType = city.region === 'penghu' ? 'TW_Coral_House' : rand() < 0.07 ? 'TW_Yanglou' : 'TW_Minnan_House';
          const q = rectOf(FOOTPRINT[old].w * (0.82 + rand() * 0.22), FOOTPRINT[old].d * (0.82 + rand() * 0.2));
          const y = groundOf(q);
          if (y === null || !placer.tryAdd(q)) continue;
          addBuilding(old, q, y, rot);
          count++;
          continue;
        }
        const h = rand() < chance ? 40 + rand() * (near101 < 2500 ? 110 : 50) : 0;
        // 公寓、透天厝：4–8 層；外圍較矮。金門城鎮以 2–4 層街屋為主（一般印象，需驗證）
        const floors = h > 0 ? Math.round(h / 3.3) : island ? Math.max(2, Math.round(2 + rand() * 2.4 - c.dc)) : Math.max(2, Math.round(4 + rand() * 4 - c.dc * 2));
        if (h > 0 && !siteOk(jx, jz, 0.18, topOf(h))) continue;
        const type = pickKitName({ kind: h > 0 ? 'tower' : 'low', x: jx, z: jz, w: 14 + rand() * 16, d: 12 + rand() * 18, h: h || floors * 3.2, floors, style }, () => true) as FacadeType;
        const f = FOOTPRINT[type];
        const q = rectOf(f.w * (0.75 + rand() * 0.25), f.d * (0.76 + rand() * 0.24));
        const y = groundOf(q);
        if (y === null || !placer.tryAdd(q)) continue;
        addBuilding(type, q, y, rot, h);
        count++;
      }
    }
    if (disposed) return;
    for (const c of chunks.values()) {
      field.add({ x: c.x, z: c.z, size: CHUNK_M, count: c.data.length / STRIDE, data: new Float32Array(c.data), farM: CITY_HIDE_DISTANCE_M, topM: c.topM });
    }
    for (const q of citySpecials) rects.push({ x: q.x, z: q.z, ux: 1, uz: 0, hw: q.type === 'temple' ? 40 : 95, hd: q.type === 'temple' ? 40 : 95 });
    occupied.set(city.id, rects);
    special.add(citySpecials);
  };

  /** 由近到遠建立城市：一次只處理一座（亂數序列共用），每幀最多用 CITY_BUILD_MS */
  const jobs: Array<{ city: CityZone; run: Generator<void> }> = [];
  let active: Generator<void> | null = null;
  const runJobs = (cam: THREE.Vector3) => {
    const t0 = performance.now();
    while (performance.now() - t0 < CITY_BUILD_MS) {
      if (!active) {
        if (!jobs.length) return;
        const d = (j: { city: CityZone }) => Math.hypot(cam.x - j.city.x, cam.z - j.city.z);
        const next = jobs.reduce((a, b) => (d(b) < d(a) ? b : a));
        jobs.splice(jobs.indexOf(next), 1);
        active = next.run;
      }
      if (active.next().done) active = null;
    }
  };

  // 啟動時建立：分塊已預載的城市（主機場、松山、花蓮周邊）；
  // 其餘城市（宜蘭、中南部、離島等）等相機接近、所在分塊載入後才建立，避免以 500 m 總覽網格取樣造成建築浮空或陷入地面
  const pending: CityZone[] = [];
  const roadReady: CityZone[] = [];
  for (const city of cities) {
    if (!city.region && tilesReadyAround(city.x, city.z, city.radius_m * 1.4) && portReadyFor(city.x, city.z, city.radius_m * 1.4)) {
      roadReady.push(city);
    } else {
      pending.push(city);
    }
  }
  /** 讀取城市範圍的道路後沿街建立；沒有道路資料時退回網格散布 */
  const buildWithRoads = (city: CityZone) => {
    const r = city.radius_m * 1.4 + 200;
    void Promise.all([loadRoadsInRect(city.x - r, city.z - r, city.x + r, city.z + r).catch(() => []), facilities?.ensure(city.x - r, city.z - r, city.x + r, city.z + r)])
      .then(([tiles]) => {
        if (disposed) return;
        jobs.push({ city, run: buildCity(city, tiles.flatMap((t) => t.lines), waterMaskOf(tiles)) });
      });
  };
  for (const city of roadReady) buildWithRoads(city);
  const started = new Set<string>();
  const updatePending = (cam: THREE.Vector3) => {
    for (const city of pending) {
      if (started.has(city.id)) continue;
      if (Math.hypot(cam.x - city.x, cam.z - city.z) > CITY_BUILD_DISTANCE_M) continue;
      started.add(city.id);
      const reach = city.radius_m * 1.4 + 200;
      void Promise.all([loadTilesAround(city.x, city.z, reach), loadPortFor(city.x, city.z, reach)]).then(() => {
        if (disposed) return;
        buildWithRoads(city);
      });
    }
  };

  // ---------------------------------------------------------------------------
  // 台北101 暫代模型：基座、8 節外擴的塔身、頂部與尖塔，總高約 508 m
  // ---------------------------------------------------------------------------
  const lm101Mat = new THREE.MeshStandardMaterial({
    color: 0x4e8a8a,
    roughness: 0.25,
    metalness: 0.55,
    emissive: 0x9fe8d8,
    emissiveIntensity: 0.0,
  });
  const lmBaseMat = new THREE.MeshStandardMaterial({ color: 0x9aa8ad, roughness: 0.6, metalness: 0.2 });
  const spireMat = new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.3, metalness: 0.8 });
  disposables.push(lm101Mat, lmBaseMat, spireMat);
  // 台北101 高精細模型的夜間窗光：白天關閉、黃昏開啟
  const glbEmissive: THREE.MeshStandardMaterial[] = [];
  let timeOfDay: 'day' | 'dusk' = 'day';
  const applyEmissive = () => glbEmissive.forEach((m) => (m.emissiveIntensity = timeOfDay === 'day' ? 0 : 1.1));
  if (tower101) {
    const t = new THREE.Group();
    t.name = 'Landmark_taipei_101';
    const gy = sampleTerrainHeight(tower101.x, tower101.z);
    t.position.set(tower101.x, gy, tower101.z);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => {
      disposables.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.castShadow = true;
      m.receiveShadow = true;
      t.add(m);
      return m;
    };
    // 方形截錐：CylinderGeometry 4 邊並旋轉 45°
    const frustum = (rTop: number, rBot: number, h: number) => {
      const g = new THREE.CylinderGeometry(rTop, rBot, h, 4, 1);
      g.rotateY(Math.PI / 4);
      return g;
    };
    add(new THREE.BoxGeometry(150, 30, 110), lmBaseMat, 15); // 購物中心基座
    add(frustum(24, 30, 100), lm101Mat, 30 + 50); // 塔基（向上略收）
    let y = 130;
    for (let i = 0; i < 8; i++) {
      add(frustum(31, 24, 30), lm101Mat, y + 15); // 8 節向上外擴
      y += 30;
    }
    add(frustum(14, 18, 30), lm101Mat, y + 15);
    y += 30;
    add(frustum(9, 11, 18), lm101Mat, y + 9);
    y += 18;
    add(new THREE.CylinderGeometry(0.8, 2.2, 508 - y, 8), spireMat, y + (508 - y) / 2);
    const col = new THREE.Group();
    col.name = 'Collider_LM_taipei_101';
    t.add(col);
    group.add(t);
    // 高精細模型（物件/台北101，v01）：載入完成後取代暫代模型；LOD0 近景、LOD1 2.5 km 以外
    createGltfLoader()
      .loadAsync('/models/landmark_taipei_101.glb')
      .then((gltf) => {
        const lod0 = gltf.scene.getObjectByName('LM_101_LOD0');
        const lod1 = gltf.scene.getObjectByName('LM_101_LOD1');
        if (!lod0 || !lod1) return;
        const lod = new THREE.LOD();
        lod.name = 'Landmark_taipei_101';
        lod.position.copy(t.position);
        lod0.position.set(0, 0, 0);
        lod1.position.set(0, 0, 0);
        lod.addLevel(lod0, 0);
        lod.addLevel(lod1, 2500);
        lod.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = true;
          m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mm) => {
            const sm = mm as THREE.MeshStandardMaterial;
            tuneTaipei101(sm);
            if (sm.emissiveMap) glbEmissive.push(sm);
            disposables.push(sm);
          });
          disposables.push(m.geometry);
        });
        applyEmissive();
        group.remove(t);
        group.add(lod);
      })
      .catch((err) => console.warn('[taiwanCities] 台北101 模型載入失敗，保留暫代模型：', err));
  }

  // 市中心與商業區的地面鋪面（terrainLand.ts）
  const cores = cities.filter((c) => !c.region).map((c) => ({ x: c.x, z: c.z, r: c.radius_m * CORE_SHARE }));
  if (tower101) terrainDetailUniforms.uTDPlaza.value.set(tower101.x, tower101.z, XINYI_R_M);
  const coreAt = new THREE.Vector3(Infinity, 0, 0);

  return {
    group,
    update: (cam) => {
      if (Math.hypot(cam.x - coreAt.x, cam.z - coreAt.z) > 500) {
        coreAt.copy(cam);
        setTownCores(cores, cam.x, cam.z);
      }
      updatePending(cam);
      runJobs(cam);
    },
    setTimeOfDay: (mode) => {
      timeOfDay = mode;
      special.setTimeOfDay(mode);
      applyEmissive();
      lm101Mat.emissiveIntensity = mode === 'day' ? 0.0 : 0.45;
    },
    plazas: () => plazaList,
    occupancy: (minX, minZ, maxX, maxZ) => {
      const out: Rect[] = [];
      for (const city of cities) {
        const r = city.radius_m * 1.4;
        if (Math.hypot(Math.max(minX - city.x, 0, city.x - maxX), Math.max(minZ - city.z, 0, city.z - maxZ)) > r) continue;
        const list = occupied.get(city.id);
        if (!list) return null;
        for (const q of list) {
          const m = Math.hypot(q.hw, q.hd);
          if (q.x + m > minX && q.x - m < maxX && q.z + m > minZ && q.z - m < maxZ) out.push(q);
        }
      }
      if (tower101) out.push(...siteOf101(tower101));
      return out;
    },
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
    },
  };
}
