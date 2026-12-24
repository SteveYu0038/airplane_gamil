import * as THREE from 'three';
import {
  LANDCOVER,
  RUNWAY_CONFIG,
  WORLD_CONFIG,
  getAirportBlendFactor,
  isInAirportSite,
  isInAnyRunwayCorridor,
  isWorldDataLoaded,
  sampleLandcover,
  sampleTerrainHeight,
  sampleTerrainSlope,
  getIslands,
} from '../sim/terrainData';
import { SP_TOWN } from '../sim/isles/sites';
import { buildAirportLights } from './airportLights';
import { applyPavementDetail, createDesignatorTexture, pavementPlane } from './pavementDetail';
import { buildSecondaryAirports, type SecondaryAirportsBundle } from './secondaryAirports';
import { buildMainAirport, type MainAirportBundle } from './mainAirport';
import type { LandsideSink } from './airportSite';
import { kinmenWindbreaks } from './vegetation/windbreaks';
import { PortKits, type PortKitStats } from './port/portKits';
import { defineShipLoads } from './port/portTerminal';
import { buildSeaScenery } from './seaScenery';
import { IsleSystem, type IsleSettings } from './isles/isleSystem';
import { buildFantasyRealm, type FantasyRealmBundle } from './fantasy/fantasyRealm';
import { buildSouthLandmarks } from './southLandmarks';
import { buildLandmarkSystem, type LandmarkRange, type LandmarkStats } from './landmarks/landmarkSystem';
import { buildAirfieldDetails } from './airfieldDetails';
import { AirfieldFences } from './airfieldFence';
import { createTerrainStreamer } from './terrainStreamer';
import type { ProceduralTexturePack } from './proceduralTextures';
import type { SatelliteRange } from './terrainSatellite';
import { buildUrbanMetropolis } from './urbanCity';
import { RoadSystem, type RoadSettings, type RoadStats } from './roads/roadSystem';
import { HarborSystem, type HarborSettings, type HarborStats } from './harbor/harborSystem';
import { DamSystem, type DamSettings, type DamStats } from './dams/damSystem';
import { EnergySystem, type EnergySettings, type EnergyStats } from './energy/energySystem';
import { FacilitySystem, type FacilitySettings, type FacilityStats } from './facility/facilitySystem';
import { StationSites } from './rail/stationData';
import { createSportsSystem } from './sports/sportsSystem';
import { TowersSystem } from './towers/towerSystem';
import { createTempleSystem } from './temple/templeSystem';
import { ZoneSystem, type ZoneSettings, type ZoneStats } from './zones/zoneSystem';
import { PowerSiteSystem, type SiteSettings, type SiteStats } from './power/siteSystem';
import { PowerSystem, type PowerSettings, type PowerStats } from './power/powerSystem';
import { CoastField } from './water/coastField';
import { createOceanMaterial, OCEAN_DAY_COLOR, OCEAN_DUSK_COLOR } from './water/oceanMaterial';
import { coastTurbidity, estuaryTint, seaLookFromWind } from './water/seaState';
import { createShadeResolve } from './atmosphere/shadeUnion';
import { BuildingField, type BuildingFieldStats } from './buildings/buildingField';
import { SuburbSystem, type SuburbSettings, type SuburbStats } from './suburb/suburbSystem';
import { StreetSystem, type StreetSettings, type StreetStats } from './street/streetSystem';
import { GreatBridgeSystem, type GreatBridgeSettings, type GreatBridgeStats } from './bridges/greatBridgeSystem';
import { CliffSystem, type CliffSettings, type CliffStats } from './cliffs/cliffSystem';
import { disposeMountainTextures, loadMountainTextures, setMountainTreeDistance } from './terrainMountain';
import { VegetationSystem, type VegetationSettings, type VegetationStats } from './vegetation/vegetationSystem';

export interface IslandWorldBundle {
  group: THREE.Group;
  update: (elapsedTime: number, dt: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  /** 奇幻區域「浮光群島」：接近才載入，可由設定關閉 */
  fantasy: FantasyRealmBundle;
  /** 衛星分塊影像載入／釋放距離與開關（畫質分級用，見 docs/terrain-satellite.md） */
  setSatelliteRange: (range: Partial<SatelliteRange>) => void;
  /** V4 植被：畫質設定、遠景圖集烘焙（需繪製器）與統計 */
  setVegetation: (settings: VegetationSettings) => void;
  prepareVegetation: (renderer: THREE.WebGLRenderer) => void;
  getVegetationStats: () => VegetationStats;
  /** 市郊房屋：畫質設定、立面圖集烘焙（需繪製器）與統計 */
  setSuburbs: (settings: SuburbSettings) => void;
  prepareBuildings: (renderer: THREE.WebGLRenderer) => void;
  getSuburbStats: () => SuburbStats;
  /** 主要城市與市郊的房屋合計 */
  getBuildingStats: () => BuildingFieldStats;
  /** V5 道路、鐵路、河川：畫質設定與統計 */
  setRoads: (settings: RoadSettings) => void;
  /** 防波堤、突堤與消波塊的顯示距離 */
  setHarbors: (settings: HarborSettings) => void;
  /** 山區與海崖的立體岩石：畫質設定與統計 */
  setCliffs: (settings: CliffSettings) => void;
  getCliffStats: () => CliffStats;
  setGreatBridges: (settings: GreatBridgeSettings) => void;
  getGreatBridgeStats: () => GreatBridgeStats;
  setStreets: (settings: StreetSettings) => void;
  getStreetStats: () => StreetStats;
  getHarborStats: () => HarborStats;
  setDams: (settings: DamSettings) => void;
  getDamStats: () => DamStats;
  /** 輸電鐵塔與電力線 */
  setPower: (settings: PowerSettings) => void;
  getPowerStats: () => PowerStats;
  /** 太陽光電場與陸上風機 */
  setEnergy: (settings: EnergySettings) => void;
  getEnergyStats: () => EnergyStats;
  /** 變電所：顯示距離依畫質 */
  setPowerSites: (settings: SiteSettings) => void;
  /** 主題島聚落：顯示距離依畫質 */
  setIsles: (settings: IsleSettings) => void;
  getIsleStats: IsleSystem['getStats'];
  getPowerSiteStats: () => SiteStats;
  /** 各地大型建物（工業區、學校、醫院等）：顯示距離依畫質 */
  setFacilities: (settings: FacilitySettings) => void;
  getFacilityStats: () => FacilityStats;
  /** 校園、公園、球場等用地的地面 */
  setZones: (settings: ZoneSettings) => void;
  getZoneStats: () => ZoneStats;
  /** 更新用地的地面圖；須在主畫面繪製之前呼叫 */
  renderZones: (renderer: THREE.WebGLRenderer, dt: number) => void;
  /** WebGL 內容恢復後，用地的地面圖要重畫 */
  invalidateZones: () => void;
  /** 機場近景細部（空橋、地勤車、標線、停放客機）的顯示距離（公尺，依畫質） */
  setAirportDetail: (distanceM: number) => void;
  /** 各地地標的分層與隱藏距離（依畫質） */
  setLandmarkRange: (range: LandmarkRange) => void;
  getLandmarkStats: () => LandmarkStats;
  /** 港口與海上模型套件的下載與顯示狀態 */
  getPortStats: () => PortKitStats;
  getMainAirportStats: MainAirportBundle['getStats'];
  /** 其他機場場站的下載與顯示狀態 */
  getAirportSiteStats: SecondaryAirportsBundle['getStats'];
  getRoadStats: () => RoadStats;
  /** V6 海況：地面平均風速（kt）與來向（度）→ 湧浪、白浪、碎浪 */
  setSeaWind: (windSpeedKt: number, windFromDeg: number) => void;
  /** V6 海岸場是否已建好（煙霧測試用） */
  getWaterStats: () => { coastReady: boolean; coastBuilds: number };
  /** 地形串流：待建區塊數與已載入的衛星分塊數（效能基準用） */
  getTerrainStats: () => { pending: number; satelliteTiles: number };
  dispose: () => void;
}

/**
 * Builds the procedural coastal metropolis terrain, expansive ocean with wave ripples,
 * commercial international airport (3,000m runway, parallel taxiway, modern terminal with
 * 3 jet bridges, control tower, hangar, windsock, and runway/taxiway lighting),
 * high-efficiency InstancedMesh urban city + cross-bay bridges, and distant mountain forests.
 */
export function buildIslandWorld(
  textures: ProceduralTexturePack,
  isSoftwareGl: boolean
): IslandWorldBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const _camPos = new THREE.Vector3();
  const seaCam = new THREE.Vector3(0, 0, 0);

  // ---------------------------------------------------------------------------
  // 1. Procedural Simplex-Noise Coastal Metropolis & Mountain Terrain Mesh
  // ---------------------------------------------------------------------------
  // 北台灣地形分塊串流（階段 1）：取代原本 6.4 km 的單一網格
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    bumpMap: textures.terrainBumpMap,
    bumpScale: 0.32,
  });
  disposables.push(terrainMat);
  const terrain = createTerrainStreamer(terrainMat);
  terrain.primeAt(new THREE.Vector3(RUNWAY_CONFIG.centerX, 30, RUNWAY_CONFIG.spawnZ));
  group.add(terrain.group);
  disposables.push(terrain);

  // ---------------------------------------------------------------------------
  // 2. Coastal Bay & Ocean Surface with PBR Wave Ripples
  // ---------------------------------------------------------------------------
  const oceanGeo = new THREE.PlaneGeometry(240000, 240000, 96, 96);
  oceanGeo.rotateX(-Math.PI / 2);
  disposables.push(oceanGeo);

  // V6 海岸場：近場 512² × 24 m（岸邊碎浪、沖刷帶）、遠場 256² × 400 m（大範圍水色）
  const coastNear = new CoastField({
    size: 512,
    cellM: 24,
    recenterM: 2000,
    sample: (x, z) => terrain.surfaceHeight(x, z) ?? sampleTerrainHeight(x, z),
  });
  const coastFar = new CoastField({ size: 256, cellM: 400, recenterM: 20000, sample: sampleTerrainHeight });
  terrain.onSurfaceChanged((r) => coastNear.markDirty(r));
  disposables.push(coastNear, coastFar);
  const ocean = createOceanMaterial(coastNear, coastFar);
  const oceanUniforms = ocean.uniforms;
  const atoll = getIslands().find((i) => i.theme === 'SP');
  if (atoll) oceanUniforms.uReef.value.set(atoll.x, atoll.z, 1 / SP_TOWN.a, 1 / SP_TOWN.b);
  const oceanMat = ocean.material;
  // 海況隨風改變時約 4 秒平滑過渡（玩家改風速是瞬間的）
  const seaLook = seaLookFromWind(0, 0);
  const seaTarget = { ...seaLook };
  ocean.setSeaLook(seaLook);
  disposables.push(oceanMat);

  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.y = WORLD_CONFIG.waterLevel;
  oceanMesh.receiveShadow = true;
  // 海面平鋪在海平面，不投遠距陰影（V7b）
  oceanMesh.userData.noFarShadow = true;
  oceanMesh.frustumCulled = false;
  // 每幀由海面的繪製前回呼取得相機位置：海面跟隨相機（以 2 km 為單位對齊），並驅動地形串流
  oceanMesh.onBeforeRender = (_r, _s, camera) => {
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    const cp = camera.getWorldPosition(_camPos);
    const sx = Math.round(cp.x / 2000) * 2000;
    const sz = Math.round(cp.z / 2000) * 2000;
    if (oceanMesh.position.x !== sx || oceanMesh.position.z !== sz) {
      oceanMesh.position.x = sx;
      oceanMesh.position.z = sz;
      oceanMesh.updateMatrixWorld();
    }
    terrain.update(cp);
    metropolis.update?.(cp);
    southLandmarks.update(cp, oceanUniforms.uTime.value);
    seaCam.copy(cp);
  };
  group.add(oceanMesh);

  // W3 海面景物：船隻、離岸風場、海豚與鯨魚、燈塔（單一 BatchedMesh＋燈光 Points＋船尾浪）
  // 港口與海上模型套件（起重機、貨櫃、船隻、風機），由海面景物與高雄港共用
  const portKits = new PortKits();
  defineShipLoads(portKits);
  group.add(portKits.group);
  const seaScenery = buildSeaScenery(portKits);
  group.add(seaScenery.group);
  // 虛構主題島（8 座）的聚落、地標與水岸景物：靠近時才下載程式並產生
  const isles = new IsleSystem({ plant: (trees) => vegetation.plant(trees), addZones: (list) => zones.addLocal(list) });
  group.add(isles.group);
  const fantasy = buildFantasyRealm();
  group.add(fantasy.group);

  // ---------------------------------------------------------------------------
  // 3. 主機場跑道 36/18（場站建物與鋪面見 mainAirport.ts）
  // ---------------------------------------------------------------------------
  const runwayY = RUNWAY_CONFIG.elevation + 0.07;

  // 道肩：兩側各 7 m、跑道頭外各 60 m（含黃色人字紋）；鋪面細節見 pavementDetail.ts
  const runwaySize = { lengthM: RUNWAY_CONFIG.length, widthM: RUNWAY_CONFIG.width };
  const shoulderGeo = pavementPlane(RUNWAY_CONFIG.width + 14, RUNWAY_CONFIG.length + 120);
  const shoulderMat = new THREE.MeshStandardMaterial();
  applyPavementDetail(shoulderMat, 'shoulder', runwaySize);
  disposables.push(shoulderGeo, shoulderMat);

  const shoulderMesh = new THREE.Mesh(shoulderGeo, shoulderMat);
  shoulderMesh.position.set(RUNWAY_CONFIG.centerX, runwayY - 0.03, RUNWAY_CONFIG.centerZ);
  shoulderMesh.receiveShadow = true;
  group.add(shoulderMesh);

  // 主跑道 3,000 × 45 m
  const runwayGeo = pavementPlane(RUNWAY_CONFIG.width, RUNWAY_CONFIG.length);
  const runwayMat = new THREE.MeshStandardMaterial();
  const designatorMap = createDesignatorTexture(['36', '18']);
  applyPavementDetail(runwayMat, 'runway', { ...runwaySize, designatorMap });
  disposables.push(runwayGeo, runwayMat, designatorMap);

  const runwayMesh = new THREE.Mesh(runwayGeo, runwayMat);
  runwayMesh.position.set(RUNWAY_CONFIG.centerX, runwayY, RUNWAY_CONFIG.centerZ);
  runwayMesh.receiveShadow = true;
  group.add(runwayMesh);

  // 滑行道、停機坪、航廈、塔台、棚廠由機場套件 v10 的 APT_Site_main 提供（mainAirport.ts）
  // 場站的停放車輛與陸側樹木：下載完成後才會呼叫，此時街道與植被系統都已建立
  const onLandside: LandsideSink = ({ cars, trees }) => {
    streets.park(cars);
    vegetation.plant(trees);
  };
  const mainAirport = buildMainAirport(onLandside);
  group.add(mainAirport.group);

  // 4. Animated Windsock on West Side of Runway 36 Threshold
  const windsockGroup = new THREE.Group();
  windsockGroup.position.set(RUNWAY_CONFIG.centerX - 38, RUNWAY_CONFIG.elevation, RUNWAY_CONFIG.spawnZ - 35);
  const poleGeo = new THREE.CylinderGeometry(0.14, 0.2, 8.5, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.74, metalness: 0.1 });
  const sockMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide });
  const poleMesh = new THREE.Mesh(poleGeo, poleMat);
  poleMesh.position.y = 4.25;
  const sockGeo = new THREE.ConeGeometry(0.75, 4.2, 8, 1, true);
  sockGeo.rotateZ(-Math.PI / 2);
  sockGeo.translate(2.1, 0, 0);
  const sockMesh = new THREE.Mesh(sockGeo, sockMat);
  sockMesh.position.y = 8.0;
  windsockGroup.add(poleMesh, sockMesh);
  disposables.push(poleGeo, sockGeo, poleMat, sockMat);
  group.add(windsockGroup);

  // ---------------------------------------------------------------------------
  // 6. High-Efficiency 3D Urban Metropolis (InstancedMesh CBD, Bridges, Roads)
  // ---------------------------------------------------------------------------
  // 主要城市與市郊共用的建築繪製（近景細模、遠景立面圖集、地面影子）
  const buildings = new BuildingField('Buildings');
  group.add(buildings.group);
  // 工業區、科學園區、學校、醫院等大型建物：先於城市街廓與市郊房屋配置
  // 校園、公園、墓園、球場等用地：地面另行繪製，街屋不蓋在裡面
  const zones = new ZoneSystem();
  const facilities = new FacilitySystem((items) => zones.addBuildings(items));
  group.add(facilities.group);
  // 廟宇、佛寺、祠堂與教堂：避讓方式與大型建物相同
  const temples = createTempleSystem((trees) => vegetation.plant(trees));
  group.add(temples.group);
  // 輸電鐵塔與電力線；房屋與樹木要讓出塔腳與線下空間
  const power = new PowerSystem((x, z) => terrain.surfaceHeight(x, z) ?? sampleTerrainHeight(x, z), sampleTerrainHeight);
  terrain.onSurfaceChanged((rect) => power.markDirty(rect));
  group.add(power.group);
  // 運動場館、球場器材、司令台、校園圍牆與校門（第六輪補修三十）
  const sports = createSportsSystem();
  group.add(sports.group);
  // 通訊塔、雷達、水塔、筒倉，以及纜車、摩天輪與雲霄飛車（第六輪補修三十一）
  const towers = new TowersSystem();
  group.add(towers.group);
  // 車站的月台、站房與高架大廳
  const stations = new StationSites();
  const metropolis = buildUrbanMetropolis(textures, buildings, {
    ensure: async (x0, z0, x1, z1) => {
      await Promise.all([power.ensure(), facilities.ensure(x0, z0, x1, z1), temples.ensure(x0, z0, x1, z1), sports.ensure(x0, z0, x1, z1), towers.ensure(x0, z0, x1, z1), zones.ensure(x0, z0, x1, z1), stations.ensure()]);
    },
    occupancy: (x0, z0, x1, z1) => {
      const large = facilities.occupancy(x0, z0, x1, z1);
      const holy = temples.occupancy(x0, z0, x1, z1);
      const venues = sports.occupancy(x0, z0, x1, z1);
      const tall = towers.occupancy(x0, z0, x1, z1);
      const lots = zones.occupancy(x0, z0, x1, z1);
      const rail = stations.occupancy(x0, z0, x1, z1);
      const lines = power.occupancy(x0, z0, x1, z1);
      return large && holy && venues && tall && lots && rail && lines && [...large, ...holy, ...venues, ...tall, ...lots, ...rail, ...lines];
    },
  });
  group.add(metropolis.group);

  // 四座機場的跑道燈與 PAPI
  const airportLights = buildAirportLights();
  group.add(airportLights.group);

  // 其他機場：實際配置場站靠近才下載；機場套件只載入一次，載入後同時掛上主機場場站
  const secondaryAirports = buildSecondaryAirports((kit) => {
    if (!mainAirport.mount(kit)) console.warn('[mainAirport] 機場套件缺少 APT_Site_main');
  }, onLandside);
  group.add(secondaryAirports.group);

  // 中南部地標（85 大樓、鵝鑾鼻燈塔、高雄港、日月潭）：相機接近時才載入分塊並建立
  const southLandmarks = buildSouthLandmarks(portKits);
  group.add(southLandmarks.group);
  // 各地特色建築（第四輪）：精細模型套件，靠近才下載
  const landmarks = buildLandmarkSystem((trees) => vegetation.plant(trees));
  group.add(landmarks.group);
  // 機場地面細節（Q2）：滑行道標誌牌、進場燈架、儀降天線
  const airfieldDetails = buildAirfieldDetails();
  group.add(airfieldDetails.group);
  // 機場圍籬：沿圍界規劃
  const fences = new AirfieldFences(terrain);
  group.add(fences.group);

  // 太陽光電場與陸上風機
  const energy = new EnergySystem((x, z) => terrain.surfaceHeight(x, z) ?? sampleTerrainHeight(x, z));
  terrain.onSurfaceChanged((rect) => energy.markDirty(rect));
  group.add(energy.group);
  // 變電所：整地平台、開關場、變壓器與設備大樓
  const powerSites = new PowerSiteSystem();
  group.add(powerSites.group);

  // 市郊房屋：沿道路串流，主要城市之外的市街與農村
  const suburbs = new SuburbSystem(buildings, (minX, minZ, maxX, maxZ) => {
    const city = metropolis.occupancy ? metropolis.occupancy(minX, minZ, maxX, maxZ) : [];
    const lines = power.occupancy(minX, minZ, maxX, maxZ);
    const plants = energy.occupancy(minX, minZ, maxX, maxZ);
    const sites = powerSites.occupancy(minX, minZ, maxX, maxZ);
    const large = facilities.occupancy(minX, minZ, maxX, maxZ);
    const holy = temples.occupancy(minX, minZ, maxX, maxZ);
    const venues = sports.occupancy(minX, minZ, maxX, maxZ);
    const tall = towers.occupancy(minX, minZ, maxX, maxZ);
    const lots = zones.occupancy(minX, minZ, maxX, maxZ);
    const rail = stations.occupancy(minX, minZ, maxX, maxZ);
    return city && lines && plants && sites && large && holy && venues && tall && lots && rail && [...city, ...lines, ...plants, ...sites, ...large, ...holy, ...venues, ...tall, ...lots, ...rail];
  });

  // ---------------------------------------------------------------------------
  // 7. V4 全島植被：依相機位置串流的樹木（取代原本主機場周邊兩區的圓錐樹）
  // ---------------------------------------------------------------------------
  // V5 道路、鐵路、河川（OpenStreetMap 向量分塊，靠近才載入）；樹木要避開其中的水面
  const roads = new RoadSystem(terrain, stations);
  const vegetation = new VegetationSystem(terrain, suburbs, {
    state: (x0, z0, x1, z1) => {
      const water = roads.state(x0, z0, x1, z1);
      if (power.waiting || energy.waiting || powerSites.waiting || !facilities.ready(x0, z0, x1, z1) || !temples.ready(x0, z0, x1, z1) || !sports.ready(x0, z0, x1, z1) || !towers.ready(x0, z0, x1, z1) || !zones.ready(x0, z0, x1, z1) || !isles.ready(x0, z0, x1, z1)) return 'wait';
      return water === 'none' && (power.enabled || energy.enabled || powerSites.enabled || facilities.enabled) ? 'ok' : water;
    },
    covers: (x, z) => roads.covers(x, z) || power.covers(x, z) || energy.covers(x, z) || powerSites.covers(x, z) || facilities.covers(x, z) || temples.covers(x, z) || sports.covers(x, z) || towers.covers(x, z) || stations.covers(x, z) || zones.trees(x, z) === 0 || isles.covers(x, z),
    density: (x, z) => zones.trees(x, z),
  });
  group.add(vegetation.group);
  // 金門農田的木麻黃林帶
  vegetation.plant(kinmenWindbreaks());

  // 樹影與房屋影子的合併
  const shadeResolve = createShadeResolve();
  group.add(shadeResolve);
  disposables.push(shadeResolve.geometry, shadeResolve.material);

  group.add(roads.group);

  // 人工岸線：全台防波堤、突堤與消波塊
  const harbors = new HarborSystem();
  group.add(harbors.group);

  // 水庫大壩、攔河堰與低堰；壩址的地形保持最細格線
  const dams = new DamSystem((sites, farM) => terrain.setDetailSites(sites, farM));
  group.add(dams.group);
  // 大型橋梁：金門大橋、澎湖跨海大橋與高屏溪斜張橋
  const greatBridges = new GreatBridgeSystem((x, z) => terrain.surfaceHeight(x, z) ?? sampleTerrainHeight(x, z), sampleTerrainHeight);
  terrain.onSurfaceChanged((rect) => greatBridges.markDirty(rect));
  group.add(greatBridges.group);
  // 崖面突岩、崖腳落石與岸邊巨礫
  const cliffs = new CliffSystem(terrain);
  group.add(cliffs.group);

  // 市街的行道樹、停放汽機車與招牌
  const streets = new StreetSystem(terrain, suburbs, buildings, metropolis.plazas ?? (() => []), (trees) => vegetation.plant(trees), zones);
  group.add(streets.group);

  // Update loop for ocean ripples, airport radar, windsock, and tower beacon
  const update = (elapsedTime: number, dt: number) => {
    oceanUniforms.uTime.value = elapsedTime;
    {
      const k = 1 - Math.exp(-dt / 4);
      seaLook.seaState += (seaTarget.seaState - seaLook.seaState) * k;
      seaLook.whitecap += (seaTarget.whitecap - seaLook.whitecap) * k;
      // 風向以角度沿最短弧內插（向量直接相加在風向反轉 180° 時會卡住不動）
      const a0 = Math.atan2(seaLook.dirZ, seaLook.dirX);
      let da = Math.atan2(seaTarget.dirZ, seaTarget.dirX) - a0;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      const a1 = a0 + da * k;
      seaLook.dirX = Math.cos(a1);
      seaLook.dirZ = Math.sin(a1);
      ocean.setSeaLook(seaLook);
      // 近岸混濁度隨相機所在海域平滑變化
      oceanUniforms.uTurbid.value += (coastTurbidity(seaCam.x, seaCam.z) - oceanUniforms.uTurbid.value) * k;
      oceanUniforms.uEstuary.value += (estuaryTint(seaCam.x, seaCam.z) - oceanUniforms.uEstuary.value) * k;
    }
    seaScenery.update(seaCam, elapsedTime, dt);
    portKits.update(seaCam, elapsedTime);
    void loadMountainTextures();
    vegetation.update(seaCam, dt);
    roads.update(seaCam, dt);
    harbors.update(seaCam, elapsedTime, dt);
    dams.update(seaCam, elapsedTime);
    if (isWorldDataLoaded()) {
      power.load();
      energy.load();
    }
    power.update(seaCam, elapsedTime, dt);
    energy.update(seaCam, elapsedTime, dt);
    powerSites.update(seaCam, elapsedTime);
    facilities.update(seaCam);
    temples.update(seaCam);
    sports.update(seaCam);
    towers.update(seaCam, elapsedTime);
    zones.update(seaCam);
    cliffs.update(seaCam, dt);
    if (isWorldDataLoaded()) greatBridges.update(seaCam, elapsedTime, dt);
    suburbs.update(seaCam, dt);
    buildings.update(seaCam);
    streets.update(seaCam, dt);
    // 海岸場建置分散在多幀：近場每幀 1.5 ms、遠場 0.5 ms；幀很慢時（軟體繪製）改用幀時間的 4%／1.5%，
    // 否則每秒只有幾幀時要數分鐘才建好。尚未就緒時沒有東西可顯示，近場預算加倍。
    const frameMs = dt * 1000;
    coastNear.update(seaCam.x, seaCam.z, dt, Math.max(1.5, frameMs * 0.04) * (coastNear.ready ? 1 : 2));
    coastFar.update(seaCam.x, seaCam.z, dt, Math.max(0.5, frameMs * 0.015));
    isles.update(seaCam, elapsedTime);
    fantasy.update(seaCam, elapsedTime, dt);
    landmarks.update(seaCam, elapsedTime);
    secondaryAirports.update(seaCam, elapsedTime, dt);
    mainAirport.update(seaCam, elapsedTime, dt);
    fences.update(seaCam, dt);
    airportLights.update(seaCam);
    sockMesh.rotation.y = 0.25 + Math.sin(elapsedTime * 2.4) * 0.16;
    sockMesh.rotation.z = Math.sin(elapsedTime * 3.8) * 0.07;
  };

  const setTimeOfDay = (mode: 'day' | 'dusk') => {
    metropolis.setTimeOfDay(mode);
    buildings.setTimeOfDay(mode);
    secondaryAirports.setTimeOfDay(mode);
    greatBridges.setTimeOfDay(mode);
    southLandmarks.setTimeOfDay(mode);
    landmarks.setTimeOfDay(mode);
    seaScenery.setTimeOfDay(mode);
    harbors.setTimeOfDay(mode);
    dams.setTimeOfDay(mode);
    power.setTimeOfDay(mode);
    energy.setTimeOfDay(mode);
    powerSites.setTimeOfDay(mode);
    facilities.setTimeOfDay(mode);
    temples.setTimeOfDay(mode);
    sports.setTimeOfDay(mode);
    towers.setTimeOfDay(mode);
    airportLights.setTimeOfDay(mode);
    if (mode === 'day') {
      oceanMat.color.setHex(OCEAN_DAY_COLOR);
    } else {
      oceanMat.color.setHex(OCEAN_DUSK_COLOR);
    }
  };

  return {
    group,
    update,
    setTimeOfDay,
    fantasy,
    setSatelliteRange: (range) => terrain.setSatelliteRange(range),
    setVegetation: (settings) => {
      vegetation.apply(settings);
      setMountainTreeDistance(settings.enabled ? settings.farM : 0);
    },
    prepareVegetation: (renderer) => vegetation.prepare(renderer),
    getVegetationStats: () => vegetation.getStats(),
    setSuburbs: (settings) => suburbs.apply(settings),
    prepareBuildings: (renderer) => {
      if (isWorldDataLoaded()) buildings.prepare(renderer);
    },
    getSuburbStats: () => suburbs.getStats(),
    getBuildingStats: () => buildings.getStats(),
    setRoads: (settings) => roads.apply(settings),
    setHarbors: (settings) => harbors.apply(settings),
    getHarborStats: () => harbors.getStats(),
    setDams: (settings) => dams.apply(settings),
    getDamStats: () => dams.getStats(),
    setPower: (settings) => power.apply(settings),
    getPowerStats: () => power.getStats(),
    setEnergy: (settings) => energy.apply(settings),
    getEnergyStats: () => energy.getStats(),
    setPowerSites: (settings) => powerSites.apply(settings),
    getPowerSiteStats: () => powerSites.getStats(),
    setIsles: (settings) => isles.apply(settings),
    getIsleStats: () => isles.getStats(),
    setFacilities: (settings) => {
      facilities.apply(settings);
      temples.apply(settings);
      sports.apply(settings);
      towers.apply(settings);
    },
    getFacilityStats: () => facilities.getStats(),
    setZones: (settings) => zones.apply(settings),
    getZoneStats: () => zones.getStats(),
    renderZones: (renderer, dt) => zones.render(renderer, seaCam, Math.max(0, seaCam.y - Math.max(0, sampleTerrainHeight(seaCam.x, seaCam.z))), dt),
    invalidateZones: () => zones.invalidate(),
    setCliffs: (settings) => cliffs.apply(settings),
    getCliffStats: () => cliffs.getStats(),
    setGreatBridges: (settings) => greatBridges.apply(settings),
    getGreatBridgeStats: () => greatBridges.getStats(),
    setStreets: (settings) => streets.apply(settings),
    getStreetStats: () => streets.getStats(),
    setAirportDetail: (m) => {
      mainAirport.setDetailDistance(m);
      secondaryAirports.setDetailDistance(m);
      fences.setDetailDistance(m);
    },
    setLandmarkRange: (r) => {
      landmarks.setRange(r);
      portKits.setRange(r);
    },
    getPortStats: () => portKits.getStats(),
    getLandmarkStats: () => landmarks.getStats(),
    getMainAirportStats: () => mainAirport.getStats(),
    getAirportSiteStats: () => secondaryAirports.getStats(),
    getRoadStats: () => roads.getStats(),
    setSeaWind: (kt, fromDeg) => {
      Object.assign(seaTarget, seaLookFromWind(kt, fromDeg));
      energy.setWind(kt, fromDeg);
      seaScenery.setWind(kt, fromDeg);
    },
    getWaterStats: () => ({ coastReady: coastNear.ready, coastBuilds: coastNear.buildCount }),
    getTerrainStats: () => {
      const t = terrain.getStats();
      return { pending: t.pending, satelliteTiles: t.satelliteTiles };
    },
    dispose: () => {
      vegetation.dispose();
      disposeMountainTextures();
      suburbs.dispose();
      roads.dispose();
      harbors.dispose();
      dams.dispose();
      power.dispose();
      energy.dispose();
      powerSites.dispose();
      facilities.dispose();
      temples.dispose();
      sports.dispose();
      towers.dispose();
      zones.dispose();
      cliffs.dispose();
      greatBridges.dispose();
      streets.dispose();
      metropolis.dispose();
      buildings.dispose();
      secondaryAirports.dispose();
      southLandmarks.dispose();
      landmarks.dispose();
      seaScenery.dispose();
      portKits.dispose();
      isles.dispose();
      fantasy.dispose();
      airfieldDetails.dispose();
      fences.dispose();
      airportLights.dispose();
      mainAirport.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
