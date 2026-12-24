import * as THREE from 'three';
import {
  BAY_CHANNEL,
  RUNWAY_CONFIG,
  getAirportBlendFactor,
  getBayChannelFactor,
  isInFlightCorridor,
  sampleTerrainHeight,
  sampleTerrainSlope,
} from '../sim/terrainData';
import type { ProceduralTexturePack } from './proceduralTextures';
import { isWorldDataLoaded } from '../sim/terrainData';
import type { BuildingField } from './buildings/buildingField';
import type { Plaza } from './city/cityLayout';
import type { Rect } from './suburb/rectPlacer';
import { buildTaiwanCities, type CityNeighbours } from './taiwanCities';

export interface UrbanMetropolisBundle {
  group: THREE.Group;
  /** 每幀傳入相機位置（台灣城市近景細模用；舊版虛構都會沒有） */
  update?: (cam: THREE.Vector3) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  /** 矩形範圍內已佔用的位置；範圍涉及尚未建立的城市時為 null（只有台灣城市提供） */
  occupancy?: (minX: number, minZ: number, maxX: number, maxZ: number) => Rect[] | null;
  /** 商業區大樓前的廣場（只有台灣城市提供） */
  plazas?: () => readonly Plaza[];
  dispose: () => void;
}

interface BuildingSpec {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  tint: THREE.Color;
  hasSpire: boolean;
}

/**
 * Builds a high-efficiency 3D Urban Metropolis strictly utilizing THREE.InstancedMesh
 * for CBD skyscrapers, mid-rise residential/commercial blocks, grid avenues, streetlights,
 * and urban park trees, plus twin signature Cross-Bay Cable-Stayed Bridges flanking the
 * clear airport departure corridor.
 */
export function buildUrbanMetropolis(
  textures: ProceduralTexturePack,
  buildings: BuildingField,
  facilities?: CityNeighbours
): UrbanMetropolisBundle {
  // 已載入北台灣地形：改用依真實地形分布的台灣城市（舊的虛構都會只在退回程序地形時使用）
  if (isWorldDataLoaded()) return buildTaiwanCities(buildings, facilities);
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  let seed = 202509;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // ---------------------------------------------------------------------------
  // 1. Collect City Grid Blocks (CBD Skyscrapers + Mid-Rise Districts + Parks)
  // ---------------------------------------------------------------------------
  const cbdBuildings: BuildingSpec[] = [];
  const midBuildings: BuildingSpec[] = [];
  const roadStrips: Array<{ x: number; y: number; z: number; sx: number; sz: number; rotY: number }> = [];
  const streetLights: Array<{ x: number; y: number; z: number }> = [];
  const parkTrees: Array<{ x: number; y: number; z: number; scale: number; tint: number }> = [];

  const cbdPalette = [
    new THREE.Color(0xcbd5e1),
    new THREE.Color(0x94a3b8),
    new THREE.Color(0xbfdbfe),
    new THREE.Color(0xdbeafe),
    new THREE.Color(0xa5b4fc).lerp(new THREE.Color(0xcbd5e1), 0.7),
  ];

  const midPalette = [
    new THREE.Color(0xd6d3d1),
    new THREE.Color(0xcbd5e1),
    new THREE.Color(0xe2d9cc),
    new THREE.Color(0xbcc6d1),
    new THREE.Color(0xc8c0b4),
  ];

  const gridSpacing = 62;
  const addUrbanBlock = (
    gx: number,
    gz: number,
    district: 'eastCBD' | 'westMarina' | 'northBay'
  ) => {
    // Strictly keep runway departure/approach corridor & airport apron obstacle-free
    if (isInFlightCorridor(gx, gz)) return;
    if (getAirportBlendFactor(gx, gz) < 0.82) return;
    if (getBayChannelFactor(gx, gz) > 0.08) return;

    const groundY = sampleTerrainHeight(gx, gz);
    const slope = sampleTerrainSlope(gx, gz);
    if (groundY < 5.2 || groundY > 15.5 || slope > 0.22) return;

    // Carve designated urban green parks (no skyscrapers, cluster park trees instead)
    const isEastPark = gx > 540 && gx < 710 && gz > 180 && gz < 390;
    const isWestPark = gx < -440 && gx > -630 && gz > 90 && gz < 310;
    const isNorthPark = Math.abs(gx) > 210 && Math.abs(gx) < 350 && gz < -600 && gz > -740;

    if (isEastPark || isWestPark || isNorthPark) {
      for (let t = 0; t < 4; t++) {
        const tx = gx + (rand() - 0.5) * 42;
        const tz = gz + (rand() - 0.5) * 42;
        const ty = sampleTerrainHeight(tx, tz);
        if (ty > 5.0) {
          parkTrees.push({
            x: tx,
            y: ty,
            z: tz,
            scale: 0.78 + rand() * 0.45,
            tint: rand(),
          });
        }
      }
      return;
    }

    // Determine CBD skyscraper core vs mid-rise commercial/residential ring
    let cbdWeight = 0;
    if (district === 'eastCBD') {
      const distCore = Math.hypot(gx - 480, gz - 140);
      cbdWeight = Math.max(0, 1 - distCore / 420);
    } else if (district === 'northBay') {
      const distCore = Math.min(
        Math.hypot(gx - 340, gz + 690),
        Math.hypot(gx + 340, gz + 690)
      );
      cbdWeight = Math.max(0, 1 - distCore / 360);
    } else {
      // West Marina has a compact waterfront business cluster + mid-rise residential
      const distCore = Math.hypot(gx + 340, gz - 60);
      cbdWeight = Math.max(0, 0.75 - distCore / 320);
    }

    const isHighRise = cbdWeight > 0.26 && rand() < 0.78;
    if (isHighRise) {
      const w = 20 + rand() * 18;
      const d = 20 + rand() * 18;
      const h = 52 + cbdWeight * 105 + rand() * 34;
      cbdBuildings.push({
        x: gx + (rand() - 0.5) * 7,
        y: groundY,
        z: gz + (rand() - 0.5) * 7,
        w,
        h,
        d,
        tint: cbdPalette[Math.floor(rand() * cbdPalette.length)],
        hasSpire: h > 105 && rand() > 0.4,
      });
    } else {
      // Place 1–2 mid-rise residential/commercial buildings per block
      const subCount = rand() > 0.45 ? 2 : 1;
      for (let s = 0; s < subCount; s++) {
        const ox = subCount === 2 ? (s === 0 ? -12 : 12) : (rand() - 0.5) * 10;
        const oz = (rand() - 0.5) * 12;
        const bx = gx + ox;
        const bz = gz + oz;
        const by = sampleTerrainHeight(bx, bz);
        if (by < 5.2 || isInFlightCorridor(bx, bz)) continue;
        midBuildings.push({
          x: bx,
          y: by,
          z: bz,
          w: subCount === 2 ? 15 + rand() * 7 : 22 + rand() * 14,
          h: 15 + rand() * 28 + cbdWeight * 16,
          d: 16 + rand() * 14,
          tint: midPalette[Math.floor(rand() * midPalette.length)],
          hasSpire: false,
        });
      }
    }
  };

  // Populate East CBD & Waterfront (x: 280..910, z: -180..700)
  for (let gx = 285; gx <= 905; gx += gridSpacing) {
    for (let gz = -175; gz <= 695; gz += gridSpacing) {
      addUrbanBlock(gx, gz, 'eastCBD');
    }
  }

  // Populate West Marina & Commercial-Residential City (x: -900..-210, z: -180..700)
  for (let gx = -890; gx <= -215; gx += gridSpacing) {
    for (let gz = -175; gz <= 695; gz += gridSpacing) {
      addUrbanBlock(gx, gz, 'westMarina');
    }
  }

  // Populate North Bay Downtown Skyline across the channel (x: -840..840, z: -920..-580)
  for (let gx = -830; gx <= 830; gx += gridSpacing) {
    for (let gz = -900; gz <= -585; gz += gridSpacing) {
      addUrbanBlock(gx, gz, 'northBay');
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Grid Road Network & Instanced Streetlights
  // ---------------------------------------------------------------------------
  const addRoadSegment = (
    x: number,
    z: number,
    width: number,
    length: number,
    rotY: number,
    addLights: boolean
  ) => {
    const y = RUNWAY_CONFIG.elevation + 0.12;
    roadStrips.push({ x, y, z, sx: width, sz: length, rotY });

    if (addLights) {
      const steps = Math.max(2, Math.floor(length / 78));
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      for (let i = 0; i <= steps; i++) {
        const localZ = -length * 0.46 + (i / steps) * (length * 0.92);
        const sideOffset = width * 0.5 + 1.8;
        const lx = x + localZ * sinR + sideOffset * cosR;
        const lz = z + localZ * cosR - sideOffset * sinR;
        if (!isInFlightCorridor(lx, lz) && getBayChannelFactor(lx, lz) < 0.08) {
          const ly = sampleTerrainHeight(lx, lz);
          if (ly > 5.5 && ly < 14) {
            streetLights.push({ x: lx, y: ly, z: lz });
          }
        }
      }
    }
  };

  // East CBD N-S & E-W arterial avenues
  for (let ax = 254; ax <= 874; ax += gridSpacing * 2) {
    addRoadSegment(ax, 260, 14, 880, 0, true);
  }
  for (let az = -144; az <= 660; az += gridSpacing * 2) {
    addRoadSegment(580, az, 14, 650, Math.PI / 2, true);
  }

  // West Marina N-S & E-W arterial avenues
  for (let ax = -860; ax <= -240; ax += gridSpacing * 2) {
    addRoadSegment(ax, 260, 14, 880, 0, true);
  }
  for (let az = -144; az <= 660; az += gridSpacing * 2) {
    addRoadSegment(-550, az, 14, 650, Math.PI / 2, false);
  }

  // North Bay Waterfront Boulevard (split west & east of open flight corridor)
  addRoadSegment(-510, -562, 16, 660, Math.PI / 2, true);
  addRoadSegment(510, -562, 16, 660, Math.PI / 2, true);
  addRoadSegment(-510, -748, 14, 660, Math.PI / 2, false);
  addRoadSegment(510, -748, 14, 660, Math.PI / 2, false);

  // ---------------------------------------------------------------------------
  // 3. Build InstancedMesh Batches (Low Draw Call Performance Guardrail)
  // ---------------------------------------------------------------------------
  const dummy = new THREE.Object3D();

  // 3a. CBD Glass Skyscrapers + Rooftop Mechanical Crowns + Spires
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0);
  disposables.push(boxGeo);

  const cbdGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.buildingGlassDayMap,
    emissive: new THREE.Color(0xffe0a3),
    emissiveMap: textures.buildingGlassEmissiveMap,
    emissiveIntensity: 0.04,
    roughness: 0.28,
    metalness: 0.52,
  });
  const roofCrownMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.65,
    metalness: 0.35,
  });
  const spireMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.4,
    metalness: 0.75,
  });
  const obsLightMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });
  disposables.push(cbdGlassMat, roofCrownMat, spireMat, obsLightMat);

  if (cbdBuildings.length > 0) {
    const cbdInst = new THREE.InstancedMesh(boxGeo, cbdGlassMat, cbdBuildings.length);
    const crownInst = new THREE.InstancedMesh(boxGeo, roofCrownMat, cbdBuildings.length);
    cbdInst.castShadow = false;
    cbdInst.receiveShadow = true;

    const spireSpecs: Array<{ x: number; y: number; z: number; h: number }> = [];

    cbdBuildings.forEach((b, i) => {
      dummy.position.set(b.x, b.y - 1.5, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.w, b.h + 1.5, b.d);
      dummy.updateMatrix();
      cbdInst.setMatrixAt(i, dummy.matrix);
      cbdInst.setColorAt(i, b.tint);

      // Stepped architectural crown / mechanical penthouse
      const crownH = 3.2 + (i % 3) * 1.8;
      dummy.position.set(b.x, b.y + b.h, b.z);
      dummy.scale.set(b.w * 0.68, crownH, b.d * 0.68);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);

      if (b.hasSpire) {
        spireSpecs.push({ x: b.x, y: b.y + b.h + crownH, z: b.z, h: 16 + (i % 5) * 4 });
      }
    });

    cbdInst.instanceMatrix.needsUpdate = true;
    if (cbdInst.instanceColor) cbdInst.instanceColor.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    cbdInst.computeBoundingSphere();
    crownInst.computeBoundingSphere();
    group.add(cbdInst, crownInst);

    if (spireSpecs.length > 0) {
      const spireGeo = new THREE.CylinderGeometry(0.18, 0.55, 1, 5);
      spireGeo.translate(0, 0.5, 0);
      const obsGeo = new THREE.SphereGeometry(0.75, 6, 6);
      disposables.push(spireGeo, obsGeo);

      const spireInst = new THREE.InstancedMesh(spireGeo, spireMat, spireSpecs.length);
      const obsInst = new THREE.InstancedMesh(obsGeo, obsLightMat, spireSpecs.length);

      spireSpecs.forEach((sp, idx) => {
        dummy.position.set(sp.x, sp.y, sp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, sp.h, 1);
        dummy.updateMatrix();
        spireInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(sp.x, sp.y + sp.h + 0.5, sp.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        obsInst.setMatrixAt(idx, dummy.matrix);
      });
      spireInst.instanceMatrix.needsUpdate = true;
      obsInst.instanceMatrix.needsUpdate = true;
      spireInst.computeBoundingSphere();
      obsInst.computeBoundingSphere();
      group.add(spireInst, obsInst);
    }
  }

  // 3b. Mid-Rise Commercial & Residential Buildings (InstancedMesh)
  const midRiseMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.buildingResDayMap,
    emissive: new THREE.Color(0xffcc80),
    emissiveMap: textures.buildingResEmissiveMap,
    emissiveIntensity: 0.02,
    roughness: 0.78,
    metalness: 0.08,
  });
  disposables.push(midRiseMat);

  if (midBuildings.length > 0) {
    const midInst = new THREE.InstancedMesh(boxGeo, midRiseMat, midBuildings.length);
    midInst.castShadow = false;
    midInst.receiveShadow = true;

    midBuildings.forEach((b, i) => {
      dummy.position.set(b.x, b.y - 1.2, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.w, b.h + 1.2, b.d);
      dummy.updateMatrix();
      midInst.setMatrixAt(i, dummy.matrix);
      midInst.setColorAt(i, b.tint);
    });
    midInst.instanceMatrix.needsUpdate = true;
    if (midInst.instanceColor) midInst.instanceColor.needsUpdate = true;
    midInst.computeBoundingSphere();
    group.add(midInst);
  }

  // 3c. Grid Urban Roads (InstancedMesh)
  const roadGeo = new THREE.PlaneGeometry(1, 1);
  roadGeo.rotateX(-Math.PI / 2);
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.roadAsphaltMap,
    roughness: 0.9,
    metalness: 0.04,
  });
  disposables.push(roadGeo, roadMat);

  if (roadStrips.length > 0) {
    const roadInst = new THREE.InstancedMesh(roadGeo, roadMat, roadStrips.length);
    roadInst.receiveShadow = true;
    roadStrips.forEach((r, i) => {
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(0, r.rotY, 0);
      dummy.scale.set(r.sx, 1, r.sz);
      dummy.updateMatrix();
      roadInst.setMatrixAt(i, dummy.matrix);
    });
    roadInst.instanceMatrix.needsUpdate = true;
    roadInst.computeBoundingSphere();
    group.add(roadInst);
  }

  // 3d. Instanced Urban Streetlights (Posts + Emissive Lamps)
  const streetPostGeo = new THREE.CylinderGeometry(0.16, 0.22, 8.5, 5);
  streetPostGeo.translate(0, 4.25, 0);
  const streetPostMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.6,
    metalness: 0.6,
  });
  const streetLampGeo = new THREE.SphereGeometry(0.55, 6, 6);
  const streetLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff3c4,
    emissive: 0xffb84d,
    emissiveIntensity: 0.25,
    roughness: 0.2,
  });
  disposables.push(streetPostGeo, streetPostMat, streetLampGeo, streetLampMat);

  if (streetLights.length > 0) {
    const slPostInst = new THREE.InstancedMesh(streetPostGeo, streetPostMat, streetLights.length);
    const slLampInst = new THREE.InstancedMesh(streetLampGeo, streetLampMat, streetLights.length);
    streetLights.forEach((sl, i) => {
      dummy.position.set(sl.x, sl.y, sl.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      slPostInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sl.x, sl.y + 8.7, sl.z);
      dummy.updateMatrix();
      slLampInst.setMatrixAt(i, dummy.matrix);
    });
    slPostInst.instanceMatrix.needsUpdate = true;
    slLampInst.instanceMatrix.needsUpdate = true;
    slPostInst.computeBoundingSphere();
    slLampInst.computeBoundingSphere();
    group.add(slPostInst, slLampInst);
  }

  // 3e. Instanced Urban Park Trees (Rounded broadleaf canopy + trunk)
  if (parkTrees.length > 0) {
    const pTrunkGeo = new THREE.CylinderGeometry(0.32, 0.48, 3.0, 5);
    pTrunkGeo.translate(0, 1.5, 0);
    const pTrunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.92 });
    const pCrownGeo = new THREE.DodecahedronGeometry(3.4, 0);
    pCrownGeo.translate(0, 5.2, 0);
    const pCrownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84 });
    disposables.push(pTrunkGeo, pTrunkMat, pCrownGeo, pCrownMat);

    const ptTrunkInst = new THREE.InstancedMesh(pTrunkGeo, pTrunkMat, parkTrees.length);
    const ptCrownInst = new THREE.InstancedMesh(pCrownGeo, pCrownMat, parkTrees.length);
    const col = new THREE.Color();

    parkTrees.forEach((pt, i) => {
      dummy.position.set(pt.x, pt.y - 0.1, pt.z);
      dummy.rotation.set(0, pt.tint * Math.PI * 2, 0);
      dummy.scale.setScalar(pt.scale);
      dummy.updateMatrix();
      ptTrunkInst.setMatrixAt(i, dummy.matrix);
      ptCrownInst.setMatrixAt(i, dummy.matrix);

      col.setHSL(0.31 + (pt.tint - 0.5) * 0.06, 0.48, 0.28 + pt.tint * 0.12);
      ptCrownInst.setColorAt(i, col);
    });
    ptTrunkInst.instanceMatrix.needsUpdate = true;
    ptCrownInst.instanceMatrix.needsUpdate = true;
    if (ptCrownInst.instanceColor) ptCrownInst.instanceColor.needsUpdate = true;
    ptTrunkInst.computeBoundingSphere();
    ptCrownInst.computeBoundingSphere();
    group.add(ptTrunkInst, ptCrownInst);
  }

  // ---------------------------------------------------------------------------
  // 4. Twin Signature Cross-Bay Cable-Stayed Bridges (East & West of Corridor)
  // ---------------------------------------------------------------------------
  const bridgeConcreteMat = new THREE.MeshStandardMaterial({
    color: 0xdce3eb,
    roughness: 0.68,
    metalness: 0.16,
  });
  const bridgeSteelMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.45,
    metalness: 0.65,
  });
  const bridgeCableMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.35,
    metalness: 0.75,
  });
  const bridgeGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfff7ed,
    emissive: 0xfbbf24,
    emissiveIntensity: 0.3,
    roughness: 0.2,
  });
  disposables.push(bridgeConcreteMat, bridgeSteelMat, bridgeCableMat, bridgeGlowMat);

  const deckSpan = 410;
  const deckGeo = new THREE.BoxGeometry(20, 2.4, deckSpan);
  const deckRoadGeo = new THREE.PlaneGeometry(17.5, deckSpan);
  deckRoadGeo.rotateX(-Math.PI / 2);
  const pylonLegGeo = new THREE.BoxGeometry(3.2, 78, 4.4);
  const pylonCrossGeo = new THREE.BoxGeometry(24, 3.6, 4.0);
  const pierGeo = new THREE.BoxGeometry(22, 24, 9);
  const cableGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 4);
  const bridgeLampGeo = new THREE.BoxGeometry(0.8, 0.8, 1.8);
  disposables.push(
    deckGeo,
    deckRoadGeo,
    pylonLegGeo,
    pylonCrossGeo,
    pierGeo,
    cableGeo,
    bridgeLampGeo
  );

  // Place East Bay Bridge (x = 340) & West Harbor Bridge (x = -340) spanning the coastal channel
  const bridgeXs = [340, -340];
  const cableInstances: THREE.Matrix4[] = [];
  const bridgeLampInstances: THREE.Matrix4[] = [];
  const upVec = new THREE.Vector3(0, 1, 0);
  const cableDir = new THREE.Vector3();
  const cableQuat = new THREE.Quaternion();
  const cableMid = new THREE.Vector3();

  bridgeXs.forEach((bx) => {
    const channelCenterZ = BAY_CHANNEL.centerZ + Math.sin(bx * 0.0018) * 42;
    const deckY = RUNWAY_CONFIG.elevation + 11.5;

    const bGroup = new THREE.Group();
    bGroup.position.set(bx, 0, channelCenterZ);

    // Main roadway deck + road texture top
    const deckMesh = new THREE.Mesh(deckGeo, bridgeSteelMat);
    deckMesh.position.set(0, deckY, 0);
    deckMesh.receiveShadow = true;
    bGroup.add(deckMesh);

    const deckRoad = new THREE.Mesh(deckRoadGeo, roadMat);
    deckRoad.position.set(0, deckY + 1.24, 0);
    bGroup.add(deckRoad);

    // Two approach ramp abutments descending to coastal road elevation
    const rampGeo = new THREE.BoxGeometry(19, 2.2, 66);
    disposables.push(rampGeo);
    ([-1, 1] as const).forEach((endSign) => {
      const ramp = new THREE.Mesh(rampGeo, bridgeConcreteMat);
      ramp.position.set(0, deckY - 5.6, endSign * (deckSpan * 0.5 + 30));
      ramp.rotation.x = endSign * 0.175;
      bGroup.add(ramp);
    });

    // Twin iconic H-frame suspension pylons
    const pylonZs = [-88, 88];
    pylonZs.forEach((pz) => {
      const pier = new THREE.Mesh(pierGeo, bridgeConcreteMat);
      pier.position.set(0, 1, pz);
      bGroup.add(pier);

      ([-1, 1] as const).forEach((side) => {
        const leg = new THREE.Mesh(pylonLegGeo, bridgeConcreteMat);
        leg.position.set(side * 11.2, 34, pz);
        bGroup.add(leg);

        // Red/amber aviation pylon top beacon
        const topBeacon = new THREE.Mesh(bridgeLampGeo, obsLightMat);
        topBeacon.position.set(side * 11.2, 73.5, pz);
        bGroup.add(topBeacon);

        // Fan of 6 cable stays forward and aft per leg (instanced globally)
        for (let k = 1; k <= 6; k++) {
          const anchorY = 46 + k * 4.2;
          ([-1, 1] as const).forEach((dirSign) => {
            const deckZ = pz + dirSign * (14 + k * 12);
            const pStart = new THREE.Vector3(bx + side * 11.0, anchorY, channelCenterZ + pz);
            const pEnd = new THREE.Vector3(bx + side * 9.6, deckY + 1.0, channelCenterZ + deckZ);
            cableDir.subVectors(pEnd, pStart);
            const len = cableDir.length();
            cableMid.addVectors(pStart, pEnd).multiplyScalar(0.5);
            cableQuat.setFromUnitVectors(upVec, cableDir.clone().normalize());

            const mat = new THREE.Matrix4().compose(
              cableMid,
              cableQuat,
              new THREE.Vector3(1, len, 1)
            );
            cableInstances.push(mat);
          });
        }
      });

      // Upper & mid crossbeams tying the twin pylon legs
      const upperCross = new THREE.Mesh(pylonCrossGeo, bridgeConcreteMat);
      upperCross.position.set(0, 68, pz);
      const midCross = new THREE.Mesh(pylonCrossGeo, bridgeConcreteMat);
      midCross.position.set(0, 42, pz);
      bGroup.add(upperCross, midCross);
    });

    // Deck edge illumination lights along the entire bridge span
    for (let lz = -deckSpan * 0.47; lz <= deckSpan * 0.47; lz += 22) {
      ([-1, 1] as const).forEach((side) => {
        const m = new THREE.Matrix4().makeTranslation(
          bx + side * 9.8,
          deckY + 2.2,
          channelCenterZ + lz
        );
        bridgeLampInstances.push(m);
      });
    }

    group.add(bGroup);
  });

  // Commit all bridge cables & deck lights into just 2 InstancedMeshes!
  if (cableInstances.length > 0) {
    const cableInst = new THREE.InstancedMesh(cableGeo, bridgeCableMat, cableInstances.length);
    cableInstances.forEach((m, i) => cableInst.setMatrixAt(i, m));
    cableInst.instanceMatrix.needsUpdate = true;
    cableInst.computeBoundingSphere();
    group.add(cableInst);
  }

  if (bridgeLampInstances.length > 0) {
    const bLampInst = new THREE.InstancedMesh(
      bridgeLampGeo,
      bridgeGlowMat,
      bridgeLampInstances.length
    );
    bridgeLampInstances.forEach((m, i) => bLampInst.setMatrixAt(i, m));
    bLampInst.instanceMatrix.needsUpdate = true;
    bLampInst.computeBoundingSphere();
    group.add(bLampInst);
  }

  // Dynamic Day <-> Dusk Metropolis Illumination Toggle
  const setTimeOfDay = (mode: 'day' | 'dusk') => {
    if (mode === 'day') {
      cbdGlassMat.emissiveIntensity = 0.04;
      midRiseMat.emissiveIntensity = 0.02;
      streetLampMat.emissiveIntensity = 0.25;
      bridgeGlowMat.emissiveIntensity = 0.3;
      obsLightMat.emissiveIntensity = 1.6;
    } else {
      cbdGlassMat.emissiveIntensity = 1.45;
      midRiseMat.emissiveIntensity = 1.25;
      streetLampMat.emissiveIntensity = 3.4;
      bridgeGlowMat.emissiveIntensity = 2.9;
      obsLightMat.emissiveIntensity = 3.2;
    }
  };

  return {
    group,
    setTimeOfDay,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
