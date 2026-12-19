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

export interface IslandWorldBundle {
  group: THREE.Group;
  update: (elapsedTime: number, dt: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  /** 衛星分塊影像載入／釋放距離與開關（畫質分級用，見 docs/terrain-satellite.md） */
  setSatelliteRange: (range: Partial<SatelliteRange>) => void;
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

  const oceanUniforms = {
    uTime: { value: 0 },
    /** 海況 0（平靜）～1（大浪）：影響湧浪振幅與白浪多寡 */
    uSeaState: { value: 0.35 },
  };

  const oceanMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x0b5b7a),
    roughness: 0.3,
    metalness: 0.05,
    transparent: true,
    opacity: 0.92,
  });

  // W3 海浪：頂點只做大尺度起伏（網格約 2.5 km），細部湧浪與白浪在片段著色器以世界座標計算法向量
  oceanMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = oceanUniforms.uTime;
    shader.uniforms.uSeaState = oceanUniforms.uSeaState;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vOceanWorld;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 oceanWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        ${isSoftwareGl ? '' : 'transformed.y += sin(oceanWorld.x * 0.015 + uTime * 1.15) * 0.42 + cos(oceanWorld.z * 0.018 - uTime * 0.92) * 0.36;'}
        vOceanWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uSeaState;
        varying vec3 vOceanWorld;
        // 方向波的斜率（解析微分）：d = 方向、k = 波數、w = 角頻率、a = 振幅
        vec2 waveSlope(vec2 p, vec2 d, float k, float w, float a, inout float h) {
          float ph = dot(p, d) * k - uTime * w;
          h += sin(ph) * a;
          return d * cos(ph) * a * k;
        }
        float oceanHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float oceanNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(oceanHash(i), oceanHash(i + vec2(1.0, 0.0)), f.x), mix(oceanHash(i + vec2(0.0, 1.0)), oceanHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vOceanWorld.xz;
          float dist = length(cameraPosition - vOceanWorld);
          // 遠處淡出細部（避免閃爍），近處 4 組湧浪＋2 組風浪
          float detail = 1.0 - smoothstep(1500.0, 9000.0, dist);
          // 湧浪在 6～20 km 間淡出成平滑海面，避免遠處出現條紋
          float swellFade = 1.0 - smoothstep(6000.0, 20000.0, dist);
          float sea = 0.55 + uSeaState;
          float h = 0.0;
          vec2 g = vec2(0.0);
          g += waveSlope(p, normalize(vec2(0.82, 0.57)), 0.021, 0.62, 0.55 * sea, h);
          g += waveSlope(p, normalize(vec2(0.35, 0.94)), 0.034, 0.80, 0.32 * sea, h);
          g += waveSlope(p, normalize(vec2(-0.62, 0.78)), 0.058, 1.05, 0.16 * sea, h);
          g += waveSlope(p, normalize(vec2(0.97, -0.24)), 0.091, 1.32, 0.09 * sea, h);
          g *= (0.35 + 0.65 * detail) * swellFade;
          float wind = 0.0;
          vec2 gw = waveSlope(p, normalize(vec2(0.70, 0.71)), 0.42, 2.9, 0.012 * sea, wind)
                  + waveSlope(p, normalize(vec2(-0.20, 0.98)), 0.67, 3.6, 0.008 * sea, wind);
          g += gw * detail;
          vec3 nW = normalize(vec3(-g.x, 1.0, -g.y));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
          // 白浪：浪峰且雜訊高處，海況越大越多；只在近處繪製
          float crest = smoothstep(0.55, 1.05, h / max(0.4, sea));
          float n = oceanNoise(p * 0.045 + vec2(uTime * 0.05, 0.0)) * oceanNoise(p * 0.19 - vec2(0.0, uTime * 0.11));
          float foam = smoothstep(0.70 - 0.18 * uSeaState, 0.98, n + crest * 0.40) * detail;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 0.96), foam * 0.75);
          // 浪谷略深、浪峰略亮（次表面散射的簡化）
          diffuseColor.rgb *= 0.9 + 0.2 * smoothstep(-1.0, 1.0, h / max(0.4, sea));
        }`
      );
  };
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
  // 7. Instanced Distant Foothill & Mountain Conifer Forests
  // ---------------------------------------------------------------------------
  const treeCoords: Array<{ x: number; y: number; z: number; scale: number; rot: number; tint: number }> = [];
  let seed = 7719;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // 樹木：散布在主機場與台北盆地周邊的森林、田野邊緣（遠山以地表顏色呈現）
  const treeCenters = isWorldDataLoaded()
    ? [
        { x: 2000, z: 3000, r: 9000, n: 2600 },
        { x: 14000, z: 0, r: 9000, n: 2600 },
      ]
    : [{ x: 0, z: 0, r: WORLD_CONFIG.islandRadius * 0.78, n: 320 }];
  for (const tc of treeCenters) {
    let placed = 0;
    for (let i = 0; i < tc.n * 4 && placed < tc.n; i++) {
      const angle = nextRand() * Math.PI * 2;
      const dist = 360 + Math.sqrt(nextRand()) * tc.r;
      const tx = tc.x + Math.cos(angle) * dist;
      const tz = tc.z + Math.sin(angle) * dist;
      if (getAirportBlendFactor(tx, tz) < 0.85) continue;
      if (isInAnyRunwayCorridor(tx, tz) || isInAirportSite(tx, tz)) continue;
      const cover = sampleLandcover(tx, tz);
      if (cover !== LANDCOVER.forest && cover !== LANDCOVER.farmland) continue;
      if (cover === LANDCOVER.farmland && nextRand() < 0.85) continue;
      const ty = sampleTerrainHeight(tx, tz);
      const slope = sampleTerrainSlope(tx, tz);
      if (ty > 2 && ty < 1400 && slope < 0.6) {
        treeCoords.push({
          x: tx,
          y: ty,
          z: tz,
          scale: 1.6 + nextRand() * 1.2,
          rot: nextRand() * Math.PI * 2,
          tint: nextRand(),
        });
        placed++;
      }
    }
  }

  const trunkGeo = new THREE.CylinderGeometry(0.4, 0.62, 3.6, 5);
  trunkGeo.translate(0, 1.8, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4033,
    roughness: 0.92,
    metalness: 0.02,
  });
  const crownLowGeo = new THREE.ConeGeometry(3.6, 7.0, 6);
  crownLowGeo.translate(0, 6.0, 0);
  const crownTopGeo = new THREE.ConeGeometry(2.6, 6.0, 6);
  crownTopGeo.translate(0, 9.8, 0);
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.04,
  });
  disposables.push(trunkGeo, trunkMat, crownLowGeo, crownTopGeo, foliageMat);

  const count = treeCoords.length;
  if (count > 0) {
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const crownLowInst = new THREE.InstancedMesh(crownLowGeo, foliageMat, count);
    const crownTopInst = new THREE.InstancedMesh(crownTopGeo, foliageMat, count);
    const treeColor = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const t = treeCoords[i];
      dummy.position.set(t.x, t.y - 0.2, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();

      trunkInst.setMatrixAt(i, dummy.matrix);
      crownLowInst.setMatrixAt(i, dummy.matrix);
      crownTopInst.setMatrixAt(i, dummy.matrix);

      treeColor.setHSL(0.34 + (t.tint - 0.5) * 0.05, 0.42, 0.23 + t.tint * 0.1);
      crownLowInst.setColorAt(i, treeColor);
      treeColor.offsetHSL(0, 0.03, 0.04);
      crownTopInst.setColorAt(i, treeColor);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownLowInst.instanceMatrix.needsUpdate = true;
    crownTopInst.instanceMatrix.needsUpdate = true;
    if (crownLowInst.instanceColor) crownLowInst.instanceColor.needsUpdate = true;
    if (crownTopInst.instanceColor) crownTopInst.instanceColor.needsUpdate = true;
    trunkInst.computeBoundingSphere();
    crownLowInst.computeBoundingSphere();
    crownTopInst.computeBoundingSphere();

    group.add(trunkInst, crownLowInst, crownTopInst);
  }

  // Update loop for ocean ripples, airport radar, windsock, and tower beacon
  const update = (elapsedTime: number, dt: number) => {
    oceanUniforms.uTime.value = elapsedTime;
    seaScenery.update(seaCam, elapsedTime, dt);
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
      oceanMat.color.setHex(0x0b5b7a);
      lightBulbMat.emissiveIntensity = 1.5;
      terminalGlassMat.emissiveIntensity = 0.08;
    } else {
      oceanMat.color.setHex(0x1b3656);
      lightBulbMat.emissiveIntensity = 3.6; // Vivid runway & taxiway lighting at dusk
      terminalGlassMat.emissiveIntensity = 1.15; // Warm airport terminal interior glow
    }
  };

  return {
    group,
    update,
    setTimeOfDay,
    setSatelliteRange: (range) => terrain.setSatelliteRange(range),
    dispose: () => {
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
