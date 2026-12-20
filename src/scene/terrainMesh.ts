import * as THREE from 'three';
import {
  AIRPORT_CONFIG,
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
} from '../sim/terrainData';
import { buildAirportLights } from './airportLights';
import { buildSecondaryAirports } from './secondaryAirports';
import { buildKinmenScenery } from './kinmenScenery';
import { buildSeaScenery } from './seaScenery';
import { buildThemeIslands } from './themeIslands';
import { buildSouthLandmarks } from './southLandmarks';
import { buildAirfieldDetails } from './airfieldDetails';
import { createTerrainStreamer } from './terrainStreamer';
import type { ProceduralTexturePack } from './proceduralTextures';
import type { SatelliteRange } from './terrainSatellite';
import { buildUrbanMetropolis } from './urbanCity';
import { RoadSystem, type RoadSettings, type RoadStats } from './roads/roadSystem';
import { CoastField } from './water/coastField';
import { createOceanMaterial, OCEAN_DAY_COLOR, OCEAN_DUSK_COLOR } from './water/oceanMaterial';
import { seaLookFromWind } from './water/seaState';
import { VegetationSystem, type VegetationSettings, type VegetationStats } from './vegetation/vegetationSystem';

export interface IslandWorldBundle {
  group: THREE.Group;
  update: (elapsedTime: number, dt: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  /** 衛星分塊影像載入／釋放距離與開關（畫質分級用，見 docs/terrain-satellite.md） */
  setSatelliteRange: (range: Partial<SatelliteRange>) => void;
  /** V4 植被：畫質設定、遠景圖集烘焙（需繪製器）與統計 */
  setVegetation: (settings: VegetationSettings) => void;
  prepareVegetation: (renderer: THREE.WebGLRenderer) => void;
  getVegetationStats: () => VegetationStats;
  /** V5 道路、鐵路、河川：畫質設定與統計 */
  setRoads: (settings: RoadSettings) => void;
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
  const ocean = createOceanMaterial(isSoftwareGl, coastNear, coastFar);
  const oceanUniforms = ocean.uniforms;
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
  const seaScenery = buildSeaScenery();
  group.add(seaScenery.group);
  // W4 虛構主題島（風車島、藍灣島）：靠近時才載入 island_kit.glb
  const themeIslands = buildThemeIslands();
  group.add(themeIslands.group);

  // ---------------------------------------------------------------------------
  // 3. International Airport Runway 36/18, Parallel Taxiway & Apron
  // ---------------------------------------------------------------------------
  const runwayY = RUNWAY_CONFIG.elevation + 0.07;

  // Wide concrete blast shoulder beneath runway
  const apronGeo = new THREE.PlaneGeometry(RUNWAY_CONFIG.width + 14, RUNWAY_CONFIG.length + 28);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x4b5258,
    roughness: 0.94,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(apronGeo, apronMat);

  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.position.set(RUNWAY_CONFIG.centerX, runwayY - 0.03, RUNWAY_CONFIG.centerZ);
  apronMesh.receiveShadow = true;
  group.add(apronMesh);

  // 主跑道 3,000 × 45 m
  const runwayGeo = new THREE.PlaneGeometry(RUNWAY_CONFIG.width, RUNWAY_CONFIG.length);
  runwayGeo.rotateX(-Math.PI / 2);
  const runwayMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.runwayColorMap,
    bumpMap: textures.runwayBumpMap,
    bumpScale: 0.07,
    roughness: 0.84,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  disposables.push(runwayGeo, runwayMat);

  const runwayMesh = new THREE.Mesh(runwayGeo, runwayMat);
  runwayMesh.position.set(RUNWAY_CONFIG.centerX, runwayY, RUNWAY_CONFIG.centerZ);
  runwayMesh.receiveShadow = true;
  group.add(runwayMesh);

  // Parallel East Taxiway (Alpha) + 4 connecting exits
  const taxiwayMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.taxiwayColorMap,
    roughness: 0.88,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const taxiwayX = RUNWAY_CONFIG.centerX + 66;
  const taxiwayLen = RUNWAY_CONFIG.length - 40;
  const taxiwayGeo = new THREE.PlaneGeometry(18, taxiwayLen);
  taxiwayGeo.rotateX(-Math.PI / 2);
  disposables.push(taxiwayMat, taxiwayGeo);

  const taxiwayMesh = new THREE.Mesh(taxiwayGeo, taxiwayMat);
  taxiwayMesh.position.set(taxiwayX, runwayY - 0.01, RUNWAY_CONFIG.centerZ);
  taxiwayMesh.receiveShadow = true;
  group.add(taxiwayMesh);

  // 4 Taxiway exit links connecting Runway 36/18 to Taxiway Alpha
  const exitLinkGeo = new THREE.PlaneGeometry(42, 16);
  exitLinkGeo.rotateX(-Math.PI / 2);
  const exitLinkMat = new THREE.MeshStandardMaterial({
    color: 0x353b44,
    roughness: 0.89,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(exitLinkGeo, exitLinkMat);

  // 滑行道出口：沿跑道每約 500 m 一處
  const runwayNorthZ = RUNWAY_CONFIG.centerZ - RUNWAY_CONFIG.length * 0.5;
  const exitZs: number[] = [];
  for (let d = 60; d <= RUNWAY_CONFIG.length - 60; d += 480) exitZs.push(runwayNorthZ + d);
  exitZs.forEach((ez) => {
    const link = new THREE.Mesh(exitLinkGeo, exitLinkMat);
    link.position.set(RUNWAY_CONFIG.centerX + 43, runwayY - 0.02, ez);
    link.receiveShadow = true;
    group.add(link);
  });

  // Concrete Terminal Gate Apron Ramp
  const termApronGeo = new THREE.PlaneGeometry(92, 420);
  termApronGeo.rotateX(-Math.PI / 2);
  const termApronMat = new THREE.MeshStandardMaterial({
    color: 0x5c646d,
    roughness: 0.92,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(termApronGeo, termApronMat);
  const termApron = new THREE.Mesh(termApronGeo, termApronMat);
  termApron.position.set(RUNWAY_CONFIG.centerX + 120, runwayY - 0.025, AIRPORT_CONFIG.terminalCenterZ);
  termApron.receiveShadow = true;
  group.add(termApron);

  // ---------------------------------------------------------------------------
  // 4. Instanced Runway & Taxiway Edge Lighting (Single Batched InstancedMesh)
  // ---------------------------------------------------------------------------
  const lightPostGeo = new THREE.CylinderGeometry(0.14, 0.2, 0.72, 6);
  const lightPostMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.7,
    metalness: 0.4,
  });
  const lightBulbGeo = new THREE.SphereGeometry(0.32, 8, 8);
  const lightBulbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.5,
    roughness: 0.2,
    metalness: 0.1,
  });
  disposables.push(lightPostGeo, lightPostMat, lightBulbGeo, lightBulbMat);

  const lightPositions: Array<{ x: number; z: number; color: THREE.Color }> = [];
  const halfL = RUNWAY_CONFIG.length * 0.5;
  const edgeStep = 30;

  // 跑道邊燈、跑道頭燈與 PAPI 改由 airportLights.ts 統一建立（三座機場同一套命名）；此處只保留滑行道藍燈
  // Parallel Taxiway blue edge lights
  const blueCol = new THREE.Color(0x38bdf8);
  for (let z = RUNWAY_CONFIG.centerZ - halfL + 40; z <= RUNWAY_CONFIG.centerZ + halfL - 40; z += 44) {
    lightPositions.push({ x: taxiwayX - 10.2, z, color: blueCol });
    lightPositions.push({ x: taxiwayX + 10.2, z, color: blueCol });
  }

  const postInst = new THREE.InstancedMesh(lightPostGeo, lightPostMat, lightPositions.length);
  const bulbInst = new THREE.InstancedMesh(lightBulbGeo, lightBulbMat, lightPositions.length);
  const dummy = new THREE.Object3D();

  lightPositions.forEach((lp, idx) => {
    dummy.position.set(lp.x, RUNWAY_CONFIG.elevation + 0.36, lp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    postInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(lp.x, RUNWAY_CONFIG.elevation + 0.85, lp.z);
    dummy.updateMatrix();
    bulbInst.setMatrixAt(idx, dummy.matrix);
    bulbInst.setColorAt(idx, lp.color);
  });
  postInst.instanceMatrix.needsUpdate = true;
  bulbInst.instanceMatrix.needsUpdate = true;
  if (bulbInst.instanceColor) bulbInst.instanceColor.needsUpdate = true;
  postInst.computeBoundingSphere();
  bulbInst.computeBoundingSphere();
  group.add(postInst, bulbInst);

  // ---------------------------------------------------------------------------
  // 5. Modern Composite Airport Terminal + 3 Jet Bridges (空橋) + Control Tower
  // ---------------------------------------------------------------------------
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xdbe2ea,
    roughness: 0.74,
    metalness: 0.1,
  });
  const trimSlateMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.48,
    metalness: 0.5,
  });
  const roofSilverMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.34,
    metalness: 0.62,
  });
  const terminalGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x164e63,
    emissive: new THREE.Color(0xffdfa3),
    emissiveIntensity: 0.08,
    roughness: 0.15,
    metalness: 0.32,
    clearcoat: 1.0,
  });
  const accentBlueMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    roughness: 0.4,
    metalness: 0.25,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 2.2,
    roughness: 0.25,
  });
  disposables.push(
    concreteMat,
    trimSlateMat,
    roofSilverMat,
    terminalGlassMat,
    accentBlueMat,
    beaconMat
  );

  // 5a. Main Passenger Terminal Concourse (East of Apron)
  const terminalGroup = new THREE.Group();
  terminalGroup.position.set(RUNWAY_CONFIG.centerX + 158, RUNWAY_CONFIG.elevation, AIRPORT_CONFIG.terminalCenterZ + 10);

  const concourseBaseGeo = new THREE.BoxGeometry(34, 15, 220);
  const concourseBase = new THREE.Mesh(concourseBaseGeo, concreteMat);
  concourseBase.position.set(0, 7.5, 0);
  concourseBase.castShadow = true;
  concourseBase.receiveShadow = true;
  terminalGroup.add(concourseBase);

  // Full-length panoramic glass curtain wall facing the apron (-X)
  const termGlassGeo = new THREE.BoxGeometry(2.2, 11.2, 208);
  const termGlass = new THREE.Mesh(termGlassGeo, terminalGlassMat);
  termGlass.position.set(-16.6, 8.2, 0);
  terminalGroup.add(termGlass);

  // Sweeping modern wing-shaped metallic roof canopy overhanging the concourse
  const roofCanopyGeo = new THREE.BoxGeometry(44, 1.8, 232);
  const roofCanopy = new THREE.Mesh(roofCanopyGeo, roofSilverMat);
  roofCanopy.position.set(-2, 16.2, 0);
  roofCanopy.rotation.z = 0.045;
  roofCanopy.castShadow = true;
  terminalGroup.add(roofCanopy);

  // Airline blue architectural fascia band
  const fasciaGeo = new THREE.BoxGeometry(44.5, 1.3, 232.4);
  const fascia = new THREE.Mesh(fasciaGeo, accentBlueMat);
  fascia.position.set(-2, 15.1, 0);
  fascia.rotation.z = 0.045;
  terminalGroup.add(fascia);

  // 3 Detailed Jet Bridges (空橋) extending west onto apron parking stands
  const jbRotundaGeo = new THREE.CylinderGeometry(3.2, 3.2, 11, 10);
  const jbTunnelGeo = new THREE.BoxGeometry(26, 3.4, 3.2);
  const jbCabGeo = new THREE.BoxGeometry(5.5, 3.8, 4.4);
  const jbLegGeo = new THREE.CylinderGeometry(0.45, 0.55, 6.2, 6);
  const jbWheelGeo = new THREE.BoxGeometry(2.4, 1.2, 3.4);
  disposables.push(
    concourseBaseGeo,
    termGlassGeo,
    roofCanopyGeo,
    fasciaGeo,
    jbRotundaGeo,
    jbTunnelGeo,
    jbCabGeo,
    jbLegGeo,
    jbWheelGeo
  );

  const gateZs = [-72, 0, 72];
  gateZs.forEach((gz) => {
    const jb = new THREE.Group();
    jb.position.set(-17, 0, gz);

    const rotunda = new THREE.Mesh(jbRotundaGeo, concreteMat);
    rotunda.position.set(-2, 5.5, 0);
    jb.add(rotunda);

    const tunnel = new THREE.Mesh(jbTunnelGeo, roofSilverMat);
    tunnel.position.set(-15, 7.6, 4.5);
    tunnel.rotation.y = 0.28;
    tunnel.castShadow = true;
    jb.add(tunnel);

    const cab = new THREE.Mesh(jbCabGeo, trimSlateMat);
    cab.position.set(-27.8, 7.5, 8.2);
    jb.add(cab);

    const leg = new THREE.Mesh(jbLegGeo, trimSlateMat);
    leg.position.set(-23.5, 3.1, 7.0);
    jb.add(leg);

    const wheelBase = new THREE.Mesh(jbWheelGeo, trimSlateMat);
    wheelBase.position.set(-23.5, 0.6, 7.0);
    jb.add(wheelBase);

    terminalGroup.add(jb);
  });

  group.add(terminalGroup);

  // 5b. Tall International Control Tower (North of Terminal)
  const towerGroup = new THREE.Group();
  towerGroup.position.set(RUNWAY_CONFIG.centerX + 132, RUNWAY_CONFIG.elevation, AIRPORT_CONFIG.terminalCenterZ - 145);

  const baseGeo = new THREE.BoxGeometry(14, 4.5, 14);
  const baseMesh = new THREE.Mesh(baseGeo, concreteMat);
  baseMesh.position.y = 2.25;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  towerGroup.add(baseMesh);

  const shaftGeo = new THREE.CylinderGeometry(3.6, 5.2, 22.5, 10);
  const shaftMesh = new THREE.Mesh(shaftGeo, concreteMat);
  shaftMesh.position.y = 15.2;
  shaftMesh.castShadow = true;
  towerGroup.add(shaftMesh);

  const deckGeo = new THREE.CylinderGeometry(7.2, 5.2, 1.8, 10);
  const deckMesh = new THREE.Mesh(deckGeo, trimSlateMat);
  deckMesh.position.y = 26.8;
  towerGroup.add(deckMesh);

  const cabGeo = new THREE.CylinderGeometry(7.6, 6.4, 4.4, 10);
  const cabMesh = new THREE.Mesh(cabGeo, terminalGlassMat);
  cabMesh.position.y = 29.8;
  towerGroup.add(cabMesh);

  const roofGeo = new THREE.CylinderGeometry(8.2, 7.8, 1.1, 10);
  const roofMesh = new THREE.Mesh(roofGeo, concreteMat);
  roofMesh.position.y = 32.5;
  towerGroup.add(roofMesh);

  const radarPivot = new THREE.Group();
  radarPivot.position.y = 34.4;
  const radarMastGeo = new THREE.CylinderGeometry(0.26, 0.34, 2.2, 6);
  const radarMast = new THREE.Mesh(radarMastGeo, trimSlateMat);
  const radarBarGeo = new THREE.BoxGeometry(5.6, 1.0, 0.4);
  const radarBar = new THREE.Mesh(radarBarGeo, concreteMat);
  radarBar.position.y = 1.0;
  radarPivot.add(radarMast, radarBar);
  towerGroup.add(radarPivot);

  const beaconGeo = new THREE.SphereGeometry(0.55, 10, 10);
  const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
  beaconMesh.position.set(4.2, 33.8, 0);
  towerGroup.add(beaconMesh);

  disposables.push(baseGeo, shaftGeo, deckGeo, cabGeo, roofGeo, radarMastGeo, radarBarGeo, beaconGeo);
  group.add(towerGroup);

  // 5c. Wide-Body Maintenance Hangar (South of Terminal)
  const hangarGroup = new THREE.Group();
  hangarGroup.position.set(RUNWAY_CONFIG.centerX + 150, RUNWAY_CONFIG.elevation, AIRPORT_CONFIG.terminalCenterZ + 220);
  const hangarRoofMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.48,
    metalness: 0.55,
  });
  const hangarAccentMat = new THREE.MeshStandardMaterial({
    color: 0xea580c,
    roughness: 0.55,
    metalness: 0.2,
  });
  const hangarDoorMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.72,
    metalness: 0.35,
  });
  disposables.push(hangarRoofMat, hangarAccentMat, hangarDoorMat);

  const hangarBodyGeo = new THREE.BoxGeometry(42, 16, 52);
  const hangarBody = new THREE.Mesh(hangarBodyGeo, concreteMat);
  hangarBody.position.y = 8;
  hangarBody.castShadow = true;
  hangarBody.receiveShadow = true;
  hangarGroup.add(hangarBody);

  const hangarArchGeo = new THREE.CylinderGeometry(21.2, 21.2, 52.6, 16, 1, false, 0, Math.PI);
  hangarArchGeo.rotateZ(Math.PI / 2);
  hangarArchGeo.rotateY(Math.PI / 2);
  const hangarArch = new THREE.Mesh(hangarArchGeo, hangarRoofMat);
  hangarArch.position.y = 15.6;
  hangarArch.scale.set(1, 0.34, 1);
  hangarGroup.add(hangarArch);

  const bayDoorGeo = new THREE.BoxGeometry(0.8, 12.5, 38);
  const bayDoor = new THREE.Mesh(bayDoorGeo, hangarDoorMat);
  bayDoor.position.set(-21.2, 6.25, 0);
  hangarGroup.add(bayDoor);

  const stripeGeo = new THREE.BoxGeometry(42.5, 1.6, 52.5);
  const stripeMesh = new THREE.Mesh(stripeGeo, accentBlueMat);
  stripeMesh.position.y = 14.5;
  hangarGroup.add(stripeMesh);

  disposables.push(hangarBodyGeo, hangarArchGeo, bayDoorGeo, stripeGeo);
  group.add(hangarGroup);

  // 5d. Animated Windsock on West Side of Runway 36 Threshold
  const windsockGroup = new THREE.Group();
  windsockGroup.position.set(RUNWAY_CONFIG.centerX - 38, RUNWAY_CONFIG.elevation, RUNWAY_CONFIG.spawnZ - 35);
  const poleGeo = new THREE.CylinderGeometry(0.14, 0.2, 8.5, 6);
  const poleMesh = new THREE.Mesh(poleGeo, concreteMat);
  poleMesh.position.y = 4.25;
  const sockGeo = new THREE.ConeGeometry(0.75, 4.2, 8, 1, true);
  sockGeo.rotateZ(-Math.PI / 2);
  sockGeo.translate(2.1, 0, 0);
  const sockMesh = new THREE.Mesh(sockGeo, hangarAccentMat);
  sockMesh.position.y = 8.0;
  windsockGroup.add(poleMesh, sockMesh);
  disposables.push(poleGeo, sockGeo);
  group.add(windsockGroup);

  // ---------------------------------------------------------------------------
  // 6. High-Efficiency 3D Urban Metropolis (InstancedMesh CBD, Bridges, Roads)
  // ---------------------------------------------------------------------------
  const metropolis = buildUrbanMetropolis(textures);
  group.add(metropolis.group);

  // 四座機場的跑道燈與 PAPI
  const airportLights = buildAirportLights();
  group.add(airportLights.group);

  // 松山、花蓮機場（階段 1 簡化版；高精細模型於後續階段替換）
  const secondaryAirports = buildSecondaryAirports(textures);
  group.add(secondaryAirports.group);

  // 金門區域景物：金門大橋、防風林（附加區域未載入時為空群組）
  const kinmenScenery = buildKinmenScenery();
  group.add(kinmenScenery.group);
  // 中南部地標（85 大樓、鵝鑾鼻燈塔、高雄港、日月潭）：相機接近時才載入分塊並建立
  const southLandmarks = buildSouthLandmarks();
  group.add(southLandmarks.group);
  // 機場地面細節（Q2）：滑行道標誌牌、進場燈架、儀降天線
  const airfieldDetails = buildAirfieldDetails();
  group.add(airfieldDetails.group);

  // ---------------------------------------------------------------------------
  // 7. V4 全島植被：依相機位置串流的樹木（取代原本主機場周邊兩區的圓錐樹）
  // ---------------------------------------------------------------------------
  const vegetation = new VegetationSystem(terrain);
  group.add(vegetation.group);

  // V5 道路、鐵路、河川（OpenStreetMap 向量分塊，靠近才載入）
  const roads = new RoadSystem(terrain);
  group.add(roads.group);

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
    }
    seaScenery.update(seaCam, elapsedTime, dt);
    vegetation.update(seaCam, dt);
    roads.update(seaCam, dt);
    // 海岸場建置分散在多幀：近場每幀 1.5 ms、遠場 0.5 ms；幀很慢時（軟體繪製）改用幀時間的 4%／1.5%，
    // 否則每秒只有幾幀時要數分鐘才建好。尚未就緒時沒有東西可顯示，近場預算加倍。
    const frameMs = dt * 1000;
    coastNear.update(seaCam.x, seaCam.z, dt, Math.max(1.5, frameMs * 0.04) * (coastNear.ready ? 1 : 2));
    coastFar.update(seaCam.x, seaCam.z, dt, Math.max(0.5, frameMs * 0.015));
    themeIslands.update(seaCam, elapsedTime);
    secondaryAirports.update(elapsedTime);
    radarPivot.rotation.y += dt * 1.15;
    sockMesh.rotation.y = 0.25 + Math.sin(elapsedTime * 2.4) * 0.16;
    sockMesh.rotation.z = Math.sin(elapsedTime * 3.8) * 0.07;
    beaconMat.emissiveIntensity = 1.2 + Math.max(0, Math.sin(elapsedTime * 3.2)) * 2.2;
  };

  const setTimeOfDay = (mode: 'day' | 'dusk') => {
    metropolis.setTimeOfDay(mode);
    secondaryAirports.setTimeOfDay(mode);
    kinmenScenery.setTimeOfDay(mode);
    southLandmarks.setTimeOfDay(mode);
    seaScenery.setTimeOfDay(mode);
    themeIslands.setTimeOfDay(mode);
    airportLights.setTimeOfDay(mode);
    if (mode === 'day') {
      oceanMat.color.setHex(OCEAN_DAY_COLOR);
      lightBulbMat.emissiveIntensity = 1.5;
      terminalGlassMat.emissiveIntensity = 0.08;
    } else {
      oceanMat.color.setHex(OCEAN_DUSK_COLOR);
      lightBulbMat.emissiveIntensity = 3.6; // Vivid runway & taxiway lighting at dusk
      terminalGlassMat.emissiveIntensity = 1.15; // Warm airport terminal interior glow
    }
  };

  return {
    group,
    update,
    setTimeOfDay,
    setSatelliteRange: (range) => terrain.setSatelliteRange(range),
    setVegetation: (settings) => vegetation.apply(settings),
    prepareVegetation: (renderer) => vegetation.prepare(renderer),
    getVegetationStats: () => vegetation.getStats(),
    setRoads: (settings) => roads.apply(settings),
    getRoadStats: () => roads.getStats(),
    setSeaWind: (kt, fromDeg) => Object.assign(seaTarget, seaLookFromWind(kt, fromDeg)),
    getWaterStats: () => ({ coastReady: coastNear.ready, coastBuilds: coastNear.buildCount }),
    getTerrainStats: () => {
      const t = terrain.getStats();
      return { pending: t.pending, satelliteTiles: t.satelliteTiles };
    },
    dispose: () => {
      vegetation.dispose();
      roads.dispose();
      metropolis.dispose();
      secondaryAirports.dispose();
      kinmenScenery.dispose();
      southLandmarks.dispose();
      seaScenery.dispose();
      themeIslands.dispose();
      airfieldDetails.dispose();
      airportLights.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
