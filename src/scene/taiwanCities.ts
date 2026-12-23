import * as THREE from 'three';
import { applyWindowLights } from './night/windowLights';
import { createGltfLoader } from './loaders/gltf';
import { FrontagePlacer } from './roads/frontage';
import { loadRoadsInRect } from './roads/roadData';
import type { RoadLine } from './roads/roadTiles';
import { createCityDetail, pickKitName, type CityBuildingRef, type CitySpecialSite, type CityStyle } from './cityDetail';
import type { FacadeType } from './buildings/facadeAtlas';
import type { Rect } from './suburb/rectPlacer';
import { FOOTPRINT } from './suburb/suburbLayout';
import {
  LANDCOVER,
  getAirportBlendFactor,
  getWorldLayout,
  isInAirportSite,
  isInLandmarkSite,
  loadTilesAround,
  tilesReadyAround,
  isInAnyRunwayCorridor,
  sampleLandcover,
  sampleTerrainHeight,
  sampleTerrainSlope,
} from '../sim/terrainData';

/**
 * 北台灣城市（階段 1 佔位版）：
 * - 依 world_layout 的城市中心與地表分類「城市」格，以實例化方塊鋪出街廓。
 * - 台灣特色先從空中最明顯的元素做起：公寓頂樓鐵皮加蓋（藍、綠、紅褐）與水塔、磁磚外牆配色。
 * - 台北101 以分段外形的暫代模型標示位置與高度，高精細模型於後續階段以 Blender 資產替換。
 */
export interface TaiwanCitiesBundle {
  group: THREE.Group;
  /** 每幀傳入相機位置：近處城市換成套件細模 */
  update?: (cam: THREE.Vector3) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  /** 矩形範圍內已佔用的位置（建築、廟宇、校園）；範圍涉及尚未建立的城市時為 null */
  occupancy: (minX: number, minZ: number, maxX: number, maxZ: number) => Rect[] | null;
  dispose: () => void;
}

interface Box {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rot: number;
  color: THREE.Color;
}

const WALL_COLORS = [0xd9cfbf, 0xe8e4dc, 0xbfb6a8, 0xcdbba0, 0xd8c8c0, 0xa9a9a6, 0xe2d6c2, 0xc4c9cc].map(
  (c) => new THREE.Color(c)
);
const TOWER_COLORS = [0x8fa6b8, 0x9fb3c2, 0x7f95a6, 0xb7c3cc, 0x6f8796].map((c) => new THREE.Color(c));
const SHED_COLORS = [0x2f6fa6, 0x3d8c6a, 0x2a7f8f, 0x8a4b36, 0x5d7fa8, 0x9aa4ad].map((c) => new THREE.Color(c));
const TANK_COLORS = [0xd8dde2, 0xc8ced4, 0x3b6fb0, 0xe6e6e6].map((c) => new THREE.Color(c));
/** 金門傳統閩南聚落：紅磚牆、紅瓦（燕尾脊以雙坡屋頂簡化；配色依一般印象，需驗證） */
const BRICK_COLORS = [0xb0604a, 0xa85a44, 0xbf7258, 0xc9a58a, 0xd8cbb8].map((c) => new THREE.Color(c));
const TILE_COLORS = [0xa3402c, 0x9a3a28, 0xb24a32, 0x8c3a2a].map((c) => new THREE.Color(c));

/** 每座城市的建築上限（避免面數失控；數值需實機驗證） */
const CITY_CAP: Record<string, number> = {
  台北盆地: 7000,
  板橋新莊: 2600,
  桃園: 2200,
  中壢: 1800,
  金城: 2200,
  山外: 1200,
  台中: 3200,
  高雄: 3200,
  台南: 2400,
  新竹: 1800,
  馬公: 1600,
};
/** 相機水平距離小於此值時，才載入城市所在分塊並建立建築（中南部城市不在啟動時建立） */
const CITY_BUILD_DISTANCE_M = 45000;
const DEFAULT_CAP = 1200;
/** 建築最低地面高度（海面為 0 m） */
const MIN_LAND_HEIGHT_M = 0.8;
/** 城市遠景隱藏距離：超過此距離的城市（含其所有實例網格）不繪製，限制中南部全建後的繪製呼叫 */
const CITY_HIDE_DISTANCE_M = 60000;

export function buildTaiwanCities(): TaiwanCitiesBundle {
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
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0);
  disposables.push(boxGeo);
  const bldgMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.02 });
  const towerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.45 });
  const shedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.35 });
  const tankMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.6 });
  disposables.push(bldgMat, towerMat, shedMat, tankMat);
  // V9 窗光：方塊建築夜間依格子畫出亮暗不一的窗戶（辦公塔樓點燈比例較高）
  applyWindowLights(bldgMat, { frame: true, litRatio: 0.5 });
  applyWindowLights(towerMat, { frame: true, litRatio: 0.62 });

  const dummy = new THREE.Object3D();
  // 雙坡屋頂（單位三角柱：寬 1、高 1、長 1，屋脊沿本地 Z）
  const gableGeo = new THREE.BufferGeometry();
  {
    const v = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0, 1, 0.5];
    const idx = [0, 2, 1, 3, 4, 5, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 4, 0, 1, 4, 0, 4, 3];
    gableGeo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    gableGeo.setIndex(idx);
    const ng = gableGeo.toNonIndexed();
    ng.computeVertexNormals();
    gableGeo.copy(ng);
    ng.dispose();
  }
  disposables.push(gableGeo);
  const tileMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.0 });
  disposables.push(tileMat);
  /** 每座城市一個群組，依相機距離切換可見 */
  const cityGroups: Array<{ g: THREE.Group; x: number; z: number; r: number }> = [];
  let targetGroup: THREE.Group = group;
  const addInstanced = (name: string, boxes: Box[], mat: THREE.Material, geo: THREE.BufferGeometry = boxGeo): THREE.InstancedMesh | null => {
    // 延遲建立的城市可能在釋放之後才完成
    if (disposed) return null;
    if (!boxes.length) return null;
    const inst = new THREE.InstancedMesh(geo, mat, boxes.length);
    inst.name = name;
    boxes.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.rot, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      inst.setColorAt(i, b.color);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.castShadow = false;
    inst.receiveShadow = true;
    targetGroup.add(inst);
    return inst;
  };
  const boxMatrix = (b: Box) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.set(0, b.rot, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  };
  const allRefs: CityBuildingRef[] = [];
  const specials: CitySpecialSite[] = [];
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
  const markOccupied = (city: CityZone, refs: readonly CityBuildingRef[], sites: readonly CitySpecialSite[]) => {
    const list: Rect[] = refs.map((b) => {
      // 近景換成套件細模後的實際大小（見 cityDetail 的縮放範圍）
      const f = FOOTPRINT[pickKitName(b, () => true) as FacadeType];
      const fit = (v: number, base: number) => (base * Math.min(1.3, Math.max(0.75, v / base))) / 2;
      return { x: b.x, z: b.z, ux: Math.cos(b.rot), uz: -Math.sin(b.rot), hw: Math.max(b.w / 2, fit(b.w, f.w)), hd: Math.max(b.d / 2, fit(b.d, f.d)) };
    });
    for (const s of sites) {
      const r = s.type === 'temple' ? 40 : 95;
      list.push({ x: s.x, z: s.z, ux: 1, uz: 0, hw: r, hd: r });
    }
    occupied.set(city.id, list);
  };
  /** 建立一座城市的方塊建築；回傳近景細模用的建築參照與廟宇、校園位置 */
  const buildCity = (city: CityZone, roads?: readonly RoadLine[]): { refs: CityBuildingRef[]; specials: CitySpecialSite[] } => {
    seedFor(city.id);
    const cityRefs: CityBuildingRef[] = [];
    const citySpecials: CitySpecialSite[] = [];
    const name = city.name ?? city.id;
    const cap = CITY_CAP[name] ?? DEFAULT_CAP;
    const r = city.radius_m * 1.4;
    const lows: Box[] = [];
    const towers: Box[] = [];
    const sheds: Box[] = [];
    const tanks: Box[] = [];
    const roofs: Box[] = [];
    // 離島（金門、澎湖）：區域內為 1:1 比例，閩南合院與 2–4 層街屋
    const kinmen = !!city.region;
    // 近景套件地區風格：離島、嘉義以南（遊戲 z > 80 km，約北緯 23.6° 以南）、其餘北中部
    const style: CityStyle = kinmen ? 'island' : city.z > 80000 ? 'south' : 'north';
    const cells: Array<{ x: number; z: number; dc: number }> = [];
    // 離島聚落為緊密的合院與街屋，格距縮小（區域內為 1:1 比例）
    const step = kinmen ? 26 : SPACING;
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
        if (getAirportBlendFactor(sx, sz) < 0.95 || isInAnyRunwayCorridor(sx, sz) || isInAirportSite(sx, sz, 100) || isInLandmarkSite(sx, sz, rr)) continue;
        if (sampleTerrainSlope(sx, sz) > 0.08) continue;
        if (tower101 && Math.hypot(sx - tower101.x, sz - tower101.z) < 300) continue;
        if (reserved.some((q) => Math.hypot(q.x - sx, q.z - sz) < 300)) continue;
        reserved.push({ x: sx, z: sz, r: rr });
        citySpecials.push({ type, x: sx, y: sampleTerrainHeight(sx, sz) - 0.2, z: sz, rot: (Math.floor(rand() * 4) * Math.PI) / 2 });
        got++;
      }
    }
    const refs: Array<CityBuildingRef & { _i: number; _shed: number; _tank: number }> = [];
    /** 頂樓鐵皮加蓋與水塔（公寓、透天厝） */
    const addRoofItems = (ref: (typeof refs)[number], jx: number, jz: number, y: number, w: number, d: number, h: number, rot: number) => {
      if (rand() < (kinmen ? 0.22 : 0.62)) {
        sheds.push({
          x: jx + (rand() - 0.5) * w * 0.2,
          y: y + h,
          z: jz + (rand() - 0.5) * d * 0.2,
          w: w * (0.6 + rand() * 0.3),
          h: 2.6 + rand() * 0.8,
          d: d * (0.6 + rand() * 0.3),
          rot,
          color: pick(SHED_COLORS),
        });
        ref._shed = sheds.length - 1;
      }
      if (rand() < 0.55) {
        const s = 2.2 + rand() * 1.2;
        tanks.push({
          x: jx + (rand() - 0.5) * w * 0.5,
          y: y + h + (rand() < 0.5 ? 3.2 : 0),
          z: jz + (rand() - 0.5) * d * 0.5,
          w: s,
          h: s * 1.1,
          d: s,
          rot,
          color: pick(TANK_COLORS),
        });
        ref._tank = tanks.length - 1;
      }
    };
    const addTower = (jx: number, jz: number, y: number, w: number, d: number, h: number, rot: number) => {
      towers.push({ x: jx, y, z: jz, w, h, d, rot, color: pick(TOWER_COLORS) });
      refs.push({ kind: 'tower', x: jx, y, z: jz, w, d, h, floors: Math.round(h / 3.3), rot, style, boxes: [], _i: towers.length - 1, _shed: -1, _tank: -1 });
    };
    const addLow = (jx: number, jz: number, y: number, w: number, d: number, floors: number, rot: number) => {
      const h = floors * 3.2;
      lows.push({ x: jx, y, z: jz, w, h, d, rot, color: pick(WALL_COLORS) });
      const ref = { kind: 'low' as const, x: jx, y, z: jz, w, d, h, floors, rot, style, boxes: [], _i: lows.length - 1, _shed: -1, _tank: -1 };
      refs.push(ref);
      addRoofItems(ref, jx, jz, y, w, d, h, rot);
    };
    /** 位置是否可蓋（地表分類、海面、機場、坡度、101、保留地） */
    const siteOk = (jx: number, jz: number, slopeMax: number) => {
      if (sampleLandcover(jx, jz) !== LANDCOVER.urban) return false;
      // 地表分類的都市格可能延伸到港區海面（分塊 50 m 取樣），低於海面的位置不蓋建築
      if (sampleTerrainHeight(jx, jz) < MIN_LAND_HEIGHT_M) return false;
      if (getAirportBlendFactor(jx, jz) < 0.95) return false;
      if (isInAnyRunwayCorridor(jx, jz) || isInAirportSite(jx, jz)) return false;
      // 地標場地：外擴一棟建築的半深
      if (isInLandmarkSite(jx, jz, 20)) return false;
      if (sampleTerrainSlope(jx, jz) > slopeMax) return false;
      if (tower101 && Math.hypot(jx - tower101.x, jz - tower101.z) < 120) return false;
      if (reserved.some((q) => Math.hypot(q.x - jx, q.z - jz) < q.r)) return false;
      return true;
    };
    const highChanceAt = (jx: number, jz: number, dc: number) => {
      const near101 = tower101 ? Math.hypot(jx - tower101.x, jz - tower101.z) : 1e9;
      // 台北信義一帶（101 周邊 3 km）與市中心較多高樓
      return { near101, chance: kinmen ? 0 : name === '台北盆地' ? (near101 < 2500 ? 0.12 : 0.05 * (1 - dc)) : 0.02 * (1 - dc) };
    };
    let count = 0;
    if (roads && roads.length && !kinmen) {
      // V5 沿街配置：沿道路兩側臨街擺放、正面朝路；沒有道路的空地不蓋
      const placer = new FrontagePlacer(roads, { minX: city.x - r, maxX: city.x + r, minZ: city.z - r, maxZ: city.z + r }, city);
      for (const q of reserved) placer.reserve(q.x, q.z, q.r);
      if (tower101) placer.reserve(tower101.x, tower101.z, 120);
      // 錨點依距市中心排序；道路密的大城市錨點數遠多於上限，先依比例抽樣，讓建築分布到整個市區而不是只擠在市中心
      // （約 1/3 的錨點會因地表分類、坡度、重疊被拒絕，故乘 3）
      const inside = placer.anchors.reduce((n, a) => n + (a.dist <= r ? 1 : 0), 0);
      const keep = Math.min(1, (cap * 3) / Math.max(1, inside));
      for (const a of placer.anchors) {
        if (count >= cap) break;
        const dc = a.dist / r;
        if (dc > 1) continue;
        const { near101, chance } = highChanceAt(a.x, a.z, dc);
        // 信義計畫區一帶（101 周邊 2.5 km）建築較密
        if (rand() > keep * (near101 < 2500 ? 1.8 : 1)) continue;
        // 外圍較稀疏
        if (rand() < 0.1 + dc * 0.45) continue;
        // 高樓只臨主要道路、縣道與鄉道（巷道不蓋高樓，比例提高以維持與網格版相近的高樓數）
        const tower = a.kind <= 5 && rand() < chance * 3;
        const w = tower ? 22 + rand() * 18 : 9 + rand() * 13;
        const d = tower ? w * (0.8 + rand() * 0.4) : 12 + rand() * 12;
        const off = 2.5 + d * 0.5;
        const px = a.x + a.nx * off;
        const pz = a.z + a.nz * off;
        if (!siteOk(px, pz, 0.18)) continue;
        const p = placer.tryPlace(a, w, d);
        if (!p) continue;
        const y = sampleTerrainHeight(p.x, p.z) - 0.5;
        if (tower) addTower(p.x, p.z, y, w, d, 40 + rand() * (near101 < 2500 ? 110 : 50), p.rot);
        else addLow(p.x, p.z, y, w, d, Math.max(2, Math.round(4 + rand() * 4 - dc * 2)), p.rot);
        count++;
      }
    } else {
      // 沒有道路資料（舊版世界資料、離島）：沿用網格散布，由市中心往外越外圍越稀疏
      cells.sort((a, b) => a.dc - b.dc);
      for (const c of cells) {
        if (count >= cap) break;
        const jx = c.x + (rand() - 0.5) * (kinmen ? 6 : 22);
        const jz = c.z + (rand() - 0.5) * (kinmen ? 6 : 22);
        if (rand() < 0.25 + c.dc * 0.35) continue; // 街道與空地
        if (!siteOk(jx, jz, 0.18)) continue;
        const y = sampleTerrainHeight(jx, jz) - 0.5;
        const rot = (Math.floor(rand() * 4) * Math.PI) / 2 + (rand() - 0.5) * 0.08;
        const { near101, chance } = highChanceAt(jx, jz, c.dc);
        if (kinmen && rand() < 0.35 + c.dc * 0.4) {
          // 金門傳統合院：一層紅磚牆＋紅瓦雙坡屋頂；不換近景套件（套件為台灣本島公寓）
          const w = 11 + rand() * 6;
          const d = 9 + rand() * 4;
          const h = 3.8 + rand() * 0.8;
          lows.push({ x: jx, y, z: jz, w, h, d, rot, color: pick(BRICK_COLORS) });
          roofs.push({ x: jx, y: y + h, z: jz, w: w + 0.8, h: 2.2 + rand() * 0.6, d: d + 0.8, rot: rot + Math.PI / 2, color: pick(TILE_COLORS) });
          count++;
          continue;
        }
        if (rand() < chance) {
          const w = 22 + rand() * 18;
          addTower(jx, jz, y, w, w * (0.8 + rand() * 0.4), 40 + rand() * (near101 < 2500 ? 110 : 50), rot);
        } else {
          // 公寓、透天厝：4–8 層；外圍較矮。金門城鎮以 2–4 層街屋為主（一般印象，需驗證）
          const floors = kinmen ? Math.max(2, Math.round(2 + rand() * 2.4 - c.dc)) : Math.max(2, Math.round(4 + rand() * 4 - c.dc * 2));
          addLow(jx, jz, y, 14 + rand() * 16, 12 + rand() * 18, floors, rot);
        }
        count++;
      }
    }
    const cg = new THREE.Group();
    cg.name = `City_${city.id}`;
    group.add(cg);
    cityGroups.push({ g: cg, x: city.x, z: city.z, r: city.radius_m });
    targetGroup = cg;
    const mLow = addInstanced(`City_${city.id}_Low`, lows, bldgMat);
    const mTower = addInstanced(`City_${city.id}_Tower`, towers, towerMat);
    const mShed = addInstanced(`City_${city.id}_RoofShed`, sheds, shedMat);
    const mTank = addInstanced(`City_${city.id}_WaterTank`, tanks, tankMat);
    addInstanced(`City_${city.id}_TileRoof`, roofs, tileMat, gableGeo);
    targetGroup = group;
    for (const r of refs) {
      if (r.kind === 'tower' && mTower) r.boxes.push({ mesh: mTower, index: r._i, matrix: boxMatrix(towers[r._i]) });
      if (r.kind === 'low' && mLow) r.boxes.push({ mesh: mLow, index: r._i, matrix: boxMatrix(lows[r._i]) });
      if (r._shed >= 0 && mShed) r.boxes.push({ mesh: mShed, index: r._shed, matrix: boxMatrix(sheds[r._shed]) });
      if (r._tank >= 0 && mTank) r.boxes.push({ mesh: mTank, index: r._tank, matrix: boxMatrix(tanks[r._tank]) });
      cityRefs.push(r);
    }
    return { refs: cityRefs, specials: citySpecials };
  };

  // 啟動時建立：離島區域（地形已整區載入）與分塊已預載的城市（主機場、松山、花蓮周邊）；
  // 其餘城市（宜蘭、中南部等）等相機接近、所在分塊載入後才建立，避免以 500 m 總覽網格取樣造成建築浮空或陷入地面
  const pending: CityZone[] = [];
  const roadReady: CityZone[] = [];
  for (const city of cities) {
    if (city.region) {
      // 離島區域：v01 道路資料不含離島（投影不同），沿用網格散布
      const res = buildCity(city);
      markOccupied(city, res.refs, res.specials);
      allRefs.push(...res.refs);
      specials.push(...res.specials);
    } else if (tilesReadyAround(city.x, city.z, city.radius_m * 1.4)) {
      roadReady.push(city);
    } else {
      pending.push(city);
    }
  }
  // 近景細模（台灣城市建築套件）與廟宇、校園
  const detail = createCityDetail(allRefs, specials);
  group.add(detail.group);
  disposables.push(detail);
  /** 讀取城市範圍的道路後沿街建立；沒有道路資料時退回網格散布 */
  const buildWithRoads = (city: CityZone) => {
    const r = city.radius_m * 1.4 + 200;
    void loadRoadsInRect(city.x - r, city.z - r, city.x + r, city.z + r)
      .catch(() => [])
      .then((tiles) => {
        if (disposed) return;
        const lines = tiles.flatMap((t) => t.lines);
        const res = buildCity(city, lines);
        markOccupied(city, res.refs, res.specials);
        detail.addBuildings(res.refs, res.specials);
      });
  };
  for (const city of roadReady) buildWithRoads(city);
  const started = new Set<string>();
  const updatePending = (cam: THREE.Vector3) => {
    for (const city of pending) {
      if (started.has(city.id)) continue;
      if (Math.hypot(cam.x - city.x, cam.z - city.z) > CITY_BUILD_DISTANCE_M) continue;
      started.add(city.id);
      void loadTilesAround(city.x, city.z, city.radius_m * 1.4 + 200).then(() => {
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

  return {
    group,
    update: (cam) => {
      updatePending(cam);
      for (const c of cityGroups) c.g.visible = Math.hypot(cam.x - c.x, cam.z - c.z) - c.r < CITY_HIDE_DISTANCE_M;
      detail.update(cam);
    },
    setTimeOfDay: (mode) => {
      timeOfDay = mode;
      detail.setTimeOfDay(mode);
      applyEmissive();
      lm101Mat.emissiveIntensity = mode === 'day' ? 0.0 : 0.45;
      towerMat.emissive.setHex(mode === 'day' ? 0x000000 : 0x9a8466);
      bldgMat.emissive.setHex(mode === 'day' ? 0x000000 : 0x7a6247);
    },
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
      if (tower101) out.push({ x: tower101.x, z: tower101.z, ux: 1, uz: 0, hw: 120, hd: 120 });
      return out;
    },
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
    },
  };
}
