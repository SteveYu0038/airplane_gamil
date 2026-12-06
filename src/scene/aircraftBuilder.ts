import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  DEFAULT_AIRCRAFT_ID,
  getAircraftEntry,
  type AircraftCatalogEntry,
} from '../sim/aircraftCatalog';
import {
  type AircraftPhysicsState,
  type FlapSetting,
  type FlightControlInput,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import { loadAirbusModel, type AirbusModel } from './airbusModel';
import type { ProceduralTexturePack } from './proceduralTextures';
import type { TimeOfDay } from './environmentRig';

export interface CustomGlbOptions {
  /** 自動縮放目標最大軸長（公尺）；useOriginalScale 為 true 時忽略 */
  targetSizeM?: number;
  /** 繞垂直 Y 軸旋轉角度修正（度，例如 180 翻轉機頭朝向） */
  yawOffsetDeg?: number;
  /** 若模型已依 1 公尺 = 1 單位建模，直接採用原始 1:1 比例 */
  useOriginalScale?: boolean;
}

export interface AircraftRig {
  /** Root transform synced directly to flight physics position & quaternion */
  root: THREE.Group;
  /** Container holding either the default airliner/trainer or an imported GLB model */
  modelContainer: THREE.Group;
  /** Soft ground contact shadow mesh placed in world space below the aircraft */
  contactShadow: THREE.Mesh;
  /** Updates turbofan/propeller rotation, animated flaps, retractable landing gear, lights, and contact shadow */
  updateVisuals: (params: {
    elapsedTime: number;
    dt: number;
    n1Ratio: number; // 0..1 normalized N1%
    flaps: FlapSetting;
    gearProgress: number; // 0 = retracted, 1 = deployed
    gearCompression: number; // 0..1 touchdown shock compression
    timeOfDay: TimeOfDay;
    aglMeters: number;
    groundY: number;
    aircraftPos: THREE.Vector3;
    isCockpitView: boolean;
    /** Blender 模型可動件綁定所需的完整物理狀態與駕駛輸入 */
    physics: AircraftPhysicsState;
    pilotInput: FlightControlInput | null;
    telemetry: FlightTelemetry | null;
  }) => void;
  /** 切換機型（會釋放前一個外部 GLB 並套用新外觀、陰影與機體可動件） */
  selectAircraft: (entry: AircraftCatalogEntry) => Promise<void>;
  /** 目前顯示的機體模型：Blender 模型、程序化模型或使用者匯入檔 */
  getModelSource: () => 'blender' | 'procedural' | 'custom';
  /** Loads a user-uploaded Blender .glb/.gltf file, auto-scales & aligns it */
  loadCustomGlb: (
    file: File,
    options?: CustomGlbOptions
  ) => Promise<{ name: string; triangleCount: number }>;
  /** Restores the currently selected catalog aircraft model */
  restoreDefaultModel: () => void;
  dispose: () => void;
}

interface ProceduralVisualBundle {
  airlinerGroup: THREE.Group;
  fanDiscs: THREE.Object3D[];
  flapPivots: THREE.Object3D[];
  noseGearPivot: THREE.Group;
  leftMainGearPivot: THREE.Group;
  rightMainGearPivot: THREE.Group;
  noseOleoGroup: THREE.Group;
  leftMainOleoGroup: THREE.Group;
  rightMainOleoGroup: THREE.Group;
  beaconMat: THREE.MeshStandardMaterial;
  strobeMat: THREE.MeshStandardMaterial;
  landingLampMat: THREE.MeshStandardMaterial;
  landingBeamMesh: THREE.Mesh;
  landingBeamMat: THREE.MeshBasicMaterial;
  propSpinMultiplier?: number;
  dispose: () => void;
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else if (mesh.material) {
        mesh.material.dispose();
      }
    }
  });
}

/**
 * 程序化備援模型以機身中心線為原點、輪底在 y = −3.15 m；物理根物件座標（Blender 模型）
 * 原點在地面、主輪在 z = +2.0 m，因此以下列偏移對齊主輪接地點。
 */
const PROCEDURAL_GEAR_HEIGHT = 3.15;
const PROCEDURAL_MODEL_OFFSET = new THREE.Vector3(0, PROCEDURAL_GEAR_HEIGHT, 0.6);

/**
 * Builds an Airbus A320 / A350-style Commercial Airliner facing -Z (Forward).
 * Dimensions: ~35.2m length × ~34.4m wingspan, grounded precisely to -3.15m.
 */
function buildAirbusAirlinerModel(textures: ProceduralTexturePack): ProceduralVisualBundle {
  const airlinerGroup = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const fuselageLiveryMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.airlinerFuselageMap,
    roughnessMap: textures.aircraftRoughnessMap,
    roughness: 0.34,
    metalness: 0.18,
  });
  const whiteGlossMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.32,
    metalness: 0.16,
  });
  const wingLightGreyMat = new THREE.MeshStandardMaterial({
    color: 0xdbe3ec,
    roughness: 0.42,
    metalness: 0.24,
    roughnessMap: textures.aircraftRoughnessMap,
  });
  const bellyGreyMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.46,
    metalness: 0.22,
  });
  const airlineNavyMat = new THREE.MeshStandardMaterial({
    color: 0x0c4a6e,
    roughness: 0.3,
    metalness: 0.22,
  });
  const airlineCyanMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    roughness: 0.32,
    metalness: 0.2,
  });
  const airlineGoldMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.34,
    metalness: 0.35,
  });
  const cockpitGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x091a26,
    roughness: 0.08,
    metalness: 0.28,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });
  const intakeChromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.16,
    metalness: 0.92,
  });
  const fanTitaniumMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.34,
    metalness: 0.78,
  });
  const exhaustDarkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.28,
    metalness: 0.85,
  });
  const darkCavityMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.9,
    metalness: 0.1,
  });
  const strutMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.28,
    metalness: 0.82,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.92,
    metalness: 0.04,
  });
  const portRedMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 2.8,
  });
  const stbdGreenMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x22c55e,
    emissiveIntensity: 2.8,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xff1e1e,
    emissiveIntensity: 3.5,
  });
  const strobeMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xe0f2fe,
    emissiveIntensity: 2.6,
  });
  const landingLampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfffbeb,
    emissiveIntensity: 3.5,
  });

  disposables.push(
    fuselageLiveryMat,
    whiteGlossMat,
    wingLightGreyMat,
    bellyGreyMat,
    airlineNavyMat,
    airlineCyanMat,
    airlineGoldMat,
    cockpitGlassMat,
    intakeChromeMat,
    fanTitaniumMat,
    exhaustDarkMetalMat,
    darkCavityMat,
    strutMat,
    tireMat,
    portRedMat,
    stbdGreenMat,
    beaconMat,
    strobeMat,
    landingLampMat
  );

  const fuselageR = 2.02;
  const mainBodyLen = 20.6;
  const mainBodyGeo = new THREE.CylinderGeometry(fuselageR, fuselageR, mainBodyLen, 28, 1, true);
  mainBodyGeo.rotateX(Math.PI / 2);
  const mainBody = new THREE.Mesh(mainBodyGeo, fuselageLiveryMat);
  mainBody.position.set(0, 0.25, 0.2);
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  airlinerGroup.add(mainBody);
  disposables.push(mainBodyGeo);

  const nosePoints: THREE.Vector2[] = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.45, 0.22),
    new THREE.Vector2(0.95, 0.68),
    new THREE.Vector2(1.42, 1.48),
    new THREE.Vector2(1.78, 2.55),
    new THREE.Vector2(1.96, 3.85),
    new THREE.Vector2(fuselageR, 5.4),
  ];
  const noseGeo = new THREE.LatheGeometry(nosePoints, 28);
  noseGeo.rotateX(Math.PI / 2);
  const nosePos = noseGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < nosePos.count; i++) {
    const zVal = nosePos.getZ(i);
    const t = 1 - Math.min(1, zVal / 5.4);
    nosePos.setY(i, nosePos.getY(i) - t * t * 0.42);
  }
  noseGeo.computeVertexNormals();
  const noseMesh = new THREE.Mesh(noseGeo, whiteGlossMat);
  noseMesh.position.set(0, 0.25, -15.5);
  noseMesh.castShadow = true;
  noseMesh.receiveShadow = true;
  airlinerGroup.add(noseMesh);
  disposables.push(noseGeo);

  const windshieldGroup = new THREE.Group();
  windshieldGroup.position.set(0, 0.78, -12.6);
  const visorGeo = new THREE.CylinderGeometry(1.58, 1.76, 1.35, 18, 1, true, -Math.PI * 0.36, Math.PI * 0.72);
  visorGeo.rotateY(Math.PI);
  const visor = new THREE.Mesh(visorGeo, cockpitGlassMat);
  visor.position.set(0, 0.05, 0.68);
  visor.rotation.x = 0.28;
  windshieldGroup.add(visor);

  const mullionGeo = new THREE.BoxGeometry(0.11, 0.92, 0.25);
  [-0.55, 0, 0.55].forEach((ang) => {
    const m = new THREE.Mesh(mullionGeo, whiteGlossMat);
    const r = 1.67;
    m.position.set(Math.sin(ang) * r, 0.14, 0.68 - Math.cos(ang) * r);
    m.rotation.y = -ang;
    m.rotation.x = 0.28;
    windshieldGroup.add(m);
  });
  airlinerGroup.add(windshieldGroup);
  disposables.push(visorGeo, mullionGeo);

  const tailConePoints: THREE.Vector2[] = [
    new THREE.Vector2(fuselageR, 0),
    new THREE.Vector2(1.88, 2.2),
    new THREE.Vector2(1.45, 5.1),
    new THREE.Vector2(0.86, 7.6),
    new THREE.Vector2(0.28, 9.2),
    new THREE.Vector2(0.01, 9.45),
  ];
  const tailConeGeo = new THREE.LatheGeometry(tailConePoints, 24);
  tailConeGeo.rotateX(Math.PI / 2);
  const tcPos = tailConeGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tcPos.count; i++) {
    const zVal = tcPos.getZ(i);
    const t = Math.min(1, zVal / 9.45);
    tcPos.setY(i, tcPos.getY(i) + t * 0.95);
  }
  tailConeGeo.computeVertexNormals();
  const tailConeMesh = new THREE.Mesh(tailConeGeo, whiteGlossMat);
  tailConeMesh.position.set(0, 0.25, 10.5);
  tailConeMesh.castShadow = true;
  tailConeMesh.receiveShadow = true;
  airlinerGroup.add(tailConeMesh);
  disposables.push(tailConeGeo);

  const apuGeo = new THREE.CylinderGeometry(0.22, 0.3, 0.75, 10);
  apuGeo.rotateX(Math.PI / 2);
  const apu = new THREE.Mesh(apuGeo, exhaustDarkMetalMat);
  apu.position.set(0, 1.18, 19.75);
  airlinerGroup.add(apu);
  disposables.push(apuGeo);

  const fairingGeo = new THREE.BoxGeometry(4.2, 1.15, 8.8);
  const fairing = new THREE.Mesh(fairingGeo, bellyGreyMat);
  fairing.position.set(0, -1.25, 0.4);
  fairing.castShadow = true;
  airlinerGroup.add(fairing);
  disposables.push(fairingGeo);

  const flapPivots: THREE.Object3D[] = [];
  const buildWing = (side: -1 | 1) => {
    const wingRoot = new THREE.Group();
    wingRoot.position.set(side * 1.75, -0.78, -2.0);
    wingRoot.rotation.z = side * 0.088;

    const wShape = new THREE.Shape();
    wShape.moveTo(0, -2.5);
    wShape.lineTo(side * 15.1, 3.85);
    wShape.lineTo(side * 15.1, 5.25);
    wShape.lineTo(side * 4.2, 3.85);
    wShape.lineTo(0, 3.95);
    wShape.closePath();

    const wGeo = new THREE.ExtrudeGeometry(wShape, {
      depth: 0.42,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.14,
      bevelSegments: 2,
    });
    wGeo.rotateX(Math.PI / 2);
    const wingMesh = new THREE.Mesh(wGeo, wingLightGreyMat);
    wingMesh.castShadow = true;
    wingMesh.receiveShadow = true;
    wingRoot.add(wingMesh);
    disposables.push(wGeo);

    const sharkShape = new THREE.Shape();
    sharkShape.moveTo(0, 0);
    sharkShape.lineTo(1.42, 0);
    sharkShape.lineTo(2.25, 2.35);
    sharkShape.lineTo(1.55, 2.45);
    sharkShape.closePath();

    const sharkGeo = new THREE.ExtrudeGeometry(sharkShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 1,
    });
    sharkGeo.rotateY(-Math.PI / 2);
    const sharklet = new THREE.Mesh(sharkGeo, airlineNavyMat);
    sharklet.position.set(side * 15.1, -0.1, 3.82);
    sharklet.rotation.z = side * -0.24;
    sharklet.castShadow = true;
    wingRoot.add(sharklet);
    disposables.push(sharkGeo);

    const sharkStripeGeo = new THREE.BoxGeometry(0.19, 0.42, 1.05);
    const sharkStripe = new THREE.Mesh(sharkStripeGeo, airlineCyanMat);
    sharkStripe.position.set(side * 15.48, 1.55, 5.45);
    sharkStripe.rotation.z = side * -0.24;
    wingRoot.add(sharkStripe);
    disposables.push(sharkStripeGeo);

    const navGeo = new THREE.SphereGeometry(0.18, 8, 8);
    const navMesh = new THREE.Mesh(navGeo, side === -1 ? portRedMat : stbdGreenMat);
    navMesh.position.set(side * 15.25, 0.05, 4.15);
    wingRoot.add(navMesh);

    const tipStrobeGeo = new THREE.SphereGeometry(0.14, 8, 8);
    const tipStrobe = new THREE.Mesh(tipStrobeGeo, strobeMat);
    tipStrobe.position.set(side * 15.32, 0.12, 5.05);
    wingRoot.add(tipStrobe);
    disposables.push(navGeo, tipStrobeGeo);

    const inFlapPivot = new THREE.Group();
    inFlapPivot.position.set(side * 2.5, -0.18, 3.92);
    const inFlapGeo = new THREE.BoxGeometry(3.8, 0.16, 1.15);
    inFlapGeo.translate(0, 0, 0.55);
    inFlapPivot.add(new THREE.Mesh(inFlapGeo, bellyGreyMat));
    wingRoot.add(inFlapPivot);
    flapPivots.push(inFlapPivot);

    const outFlapPivot = new THREE.Group();
    outFlapPivot.position.set(side * 7.8, -0.16, 4.4);
    outFlapPivot.rotation.y = side * -0.14;
    const outFlapGeo = new THREE.BoxGeometry(4.6, 0.14, 0.92);
    outFlapGeo.translate(0, 0, 0.44);
    outFlapPivot.add(new THREE.Mesh(outFlapGeo, bellyGreyMat));
    wingRoot.add(outFlapPivot);
    flapPivots.push(outFlapPivot);

    const canoeGeo = new THREE.CylinderGeometry(0.16, 0.22, 2.2, 6);
    canoeGeo.rotateX(Math.PI / 2);
    [4.4, 7.6, 10.6].forEach((cx) => {
      const canoe = new THREE.Mesh(canoeGeo, whiteGlossMat);
      canoe.position.set(side * cx, -0.45, 3.45 + cx * 0.12);
      wingRoot.add(canoe);
    });
    disposables.push(inFlapGeo, outFlapGeo, canoeGeo);

    airlinerGroup.add(wingRoot);
  };
  buildWing(-1);
  buildWing(1);

  const fanDiscs: THREE.Object3D[] = [];
  const nacelleGeo = new THREE.CylinderGeometry(1.18, 1.12, 4.15, 22, 1, true);
  nacelleGeo.rotateX(Math.PI / 2);
  const intakeLipGeo = new THREE.TorusGeometry(1.16, 0.13, 10, 22);
  const fanCavityGeo = new THREE.CylinderGeometry(1.06, 1.06, 0.5, 18);
  fanCavityGeo.rotateX(Math.PI / 2);
  const spinnerGeo = new THREE.ConeGeometry(0.32, 0.85, 12);
  spinnerGeo.rotateX(-Math.PI / 2);
  const bladeGeo = new THREE.BoxGeometry(0.14, 0.92, 0.05);
  const coreNozzleGeo = new THREE.CylinderGeometry(0.68, 0.86, 1.55, 16);
  coreNozzleGeo.rotateX(Math.PI / 2);
  const exhaustConeGeo = new THREE.ConeGeometry(0.44, 1.35, 12);
  exhaustConeGeo.rotateX(Math.PI / 2);
  const pylonGeo = new THREE.BoxGeometry(0.54, 1.35, 3.8);
  disposables.push(
    nacelleGeo,
    intakeLipGeo,
    fanCavityGeo,
    spinnerGeo,
    bladeGeo,
    coreNozzleGeo,
    exhaustConeGeo,
    pylonGeo
  );

  ([-1, 1] as const).forEach((side) => {
    const engGroup = new THREE.Group();
    engGroup.position.set(side * 5.85, -1.48, -1.45);

    const pylon = new THREE.Mesh(pylonGeo, wingLightGreyMat);
    pylon.position.set(0, 1.15, 1.15);
    engGroup.add(pylon);

    const nacelle = new THREE.Mesh(nacelleGeo, whiteGlossMat);
    nacelle.castShadow = true;
    nacelle.receiveShadow = true;
    engGroup.add(nacelle);

    const cowlBandGeo = new THREE.CylinderGeometry(1.19, 1.18, 0.55, 20, 1, true);
    cowlBandGeo.rotateX(Math.PI / 2);
    const cowlBand = new THREE.Mesh(cowlBandGeo, airlineCyanMat);
    cowlBand.position.set(0, 0, -1.35);
    engGroup.add(cowlBand);
    disposables.push(cowlBandGeo);

    const intakeLip = new THREE.Mesh(intakeLipGeo, intakeChromeMat);
    intakeLip.position.set(0, 0, -2.06);
    engGroup.add(intakeLip);

    const cavity = new THREE.Mesh(fanCavityGeo, darkCavityMat);
    cavity.position.set(0, 0, -1.55);
    engGroup.add(cavity);

    const fanRotor = new THREE.Group();
    fanRotor.position.set(0, 0, -1.78);
    const spinner = new THREE.Mesh(spinnerGeo, darkCavityMat);
    spinner.position.set(0, 0, -0.32);
    fanRotor.add(spinner);

    for (let b = 0; b < 14; b++) {
      const ang = (b / 14) * Math.PI * 2;
      const bladePivot = new THREE.Group();
      bladePivot.rotation.z = ang;
      const blade = new THREE.Mesh(bladeGeo, fanTitaniumMat);
      blade.position.set(0, 0.54, 0);
      blade.rotation.y = 0.42;
      bladePivot.add(blade);
      fanRotor.add(bladePivot);
    }
    engGroup.add(fanRotor);
    fanDiscs.push(fanRotor);

    const coreNozzle = new THREE.Mesh(coreNozzleGeo, exhaustDarkMetalMat);
    coreNozzle.position.set(0, 0, 2.45);
    engGroup.add(coreNozzle);

    const exhaustCone = new THREE.Mesh(exhaustConeGeo, intakeChromeMat);
    exhaustCone.position.set(0, 0, 3.55);
    engGroup.add(exhaustCone);

    airlinerGroup.add(engGroup);
  });

  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(5.6, 0);
  finShape.lineTo(8.15, 6.95);
  finShape.lineTo(5.85, 6.95);
  finShape.closePath();

  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.34,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  finGeo.rotateY(-Math.PI / 2);
  finGeo.translate(0.17, 0, 0);
  const verticalTail = new THREE.Mesh(finGeo, airlineNavyMat);
  verticalTail.position.set(0, 1.85, 11.4);
  verticalTail.castShadow = true;
  airlinerGroup.add(verticalTail);
  disposables.push(finGeo);

  const tailStripeGeo = new THREE.BoxGeometry(0.51, 1.15, 3.15);
  const tailStripe = new THREE.Mesh(tailStripeGeo, airlineCyanMat);
  tailStripe.position.set(0, 5.25, 16.55);
  tailStripe.rotation.x = 0.36;
  airlinerGroup.add(tailStripe);

  const tailGoldGeo = new THREE.BoxGeometry(0.52, 0.32, 3.15);
  const tailGold = new THREE.Mesh(tailGoldGeo, airlineGoldMat);
  tailGold.position.set(0, 4.32, 16.22);
  tailGold.rotation.x = 0.36;
  airlinerGroup.add(tailGold);
  disposables.push(tailStripeGeo, tailGoldGeo);

  const buildTailplane = (side: -1 | 1) => {
    const tShape = new THREE.Shape();
    tShape.moveTo(0, -1.65);
    tShape.lineTo(side * 6.3, 1.25);
    tShape.lineTo(side * 6.3, 2.25);
    tShape.lineTo(0, 1.85);
    tShape.closePath();

    const tGeo = new THREE.ExtrudeGeometry(tShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.06,
      bevelSegments: 1,
    });
    tGeo.rotateX(Math.PI / 2);
    const tail = new THREE.Mesh(tGeo, wingLightGreyMat);
    tail.position.set(side * 0.85, 1.38, 15.6);
    tail.rotation.z = side * 0.095;
    tail.castShadow = true;
    airlinerGroup.add(tail);
    disposables.push(tGeo);
  };
  buildTailplane(-1);
  buildTailplane(1);

  const beaconGeo = new THREE.SphereGeometry(0.22, 10, 10);
  const dorsalBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  dorsalBeacon.position.set(0, 2.34, -0.5);
  const ventralBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  ventralBeacon.position.set(0, -1.86, 1.8);
  airlinerGroup.add(dorsalBeacon, ventralBeacon);
  disposables.push(beaconGeo);

  const gearYBottom = -PROCEDURAL_GEAR_HEIGHT;

  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, -1.35, -11.2);
  const noseOleoGroup = new THREE.Group();
  noseGearPivot.add(noseOleoGroup);

  const noseStrutGeo = new THREE.CylinderGeometry(0.14, 0.16, 1.65, 8);
  const noseStrut = new THREE.Mesh(noseStrutGeo, strutMat);
  noseStrut.position.set(0, -0.68, 0);
  noseOleoGroup.add(noseStrut);

  const noseWheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.24, 14);
  noseWheelGeo.rotateZ(Math.PI / 2);
  ([-0.24, 0.24] as const).forEach((wx) => {
    const w = new THREE.Mesh(noseWheelGeo, tireMat);
    w.position.set(wx, gearYBottom + 0.42 + 1.35, 0);
    w.castShadow = true;
    noseOleoGroup.add(w);
  });

  const lampHousingGeo = new THREE.BoxGeometry(0.46, 0.28, 0.22);
  const lampHousing = new THREE.Mesh(lampHousingGeo, strutMat);
  lampHousing.position.set(0, -0.95, -0.2);
  noseOleoGroup.add(lampHousing);

  const lampLensGeo = new THREE.SphereGeometry(0.18, 10, 10);
  const lampLens = new THREE.Mesh(lampLensGeo, landingLampMat);
  lampLens.position.set(0, -0.95, -0.32);
  noseOleoGroup.add(lampLens);

  const landingBeamGeo = new THREE.ConeGeometry(6.5, 48, 16, 1, true);
  landingBeamGeo.rotateX(Math.PI / 2);
  landingBeamGeo.translate(0, 0, -24);
  const landingBeamMat = new THREE.MeshBasicMaterial({
    color: 0xfff7d6,
    transparent: true,
    opacity: 0.08,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const landingBeamMesh = new THREE.Mesh(landingBeamGeo, landingBeamMat);
  landingBeamMesh.position.set(0, -0.95, -0.4);
  landingBeamMesh.rotation.x = -0.075;
  noseOleoGroup.add(landingBeamMesh);

  airlinerGroup.add(noseGearPivot);
  disposables.push(noseStrutGeo, noseWheelGeo, lampHousingGeo, lampLensGeo, landingBeamGeo, landingBeamMat);

  const mainStrutGeo = new THREE.CylinderGeometry(0.18, 0.2, 1.9, 8);
  const mainWheelGeo = new THREE.CylinderGeometry(0.58, 0.58, 0.34, 14);
  mainWheelGeo.rotateZ(Math.PI / 2);
  const bogieAxleGeo = new THREE.BoxGeometry(1.15, 0.2, 0.24);
  disposables.push(mainStrutGeo, mainWheelGeo, bogieAxleGeo);

  const buildMainGear = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 3.85, -1.1, 1.45);
    const oleo = new THREE.Group();
    pivot.add(oleo);

    const strut = new THREE.Mesh(mainStrutGeo, strutMat);
    strut.position.set(0, -0.82, 0);
    oleo.add(strut);

    const wheelCenterY = gearYBottom + 0.58 + 1.1;
    const axle = new THREE.Mesh(bogieAxleGeo, strutMat);
    axle.position.set(0, wheelCenterY, 0);
    oleo.add(axle);

    ([-0.42, 0.42] as const).forEach((wx) => {
      const wheel = new THREE.Mesh(mainWheelGeo, tireMat);
      wheel.position.set(wx, wheelCenterY, 0);
      wheel.castShadow = true;
      oleo.add(wheel);
    });

    airlinerGroup.add(pivot);
    return { pivot, oleo };
  };

  const leftMain = buildMainGear(-1);
  const rightMain = buildMainGear(1);

  return {
    airlinerGroup,
    fanDiscs,
    flapPivots,
    noseGearPivot,
    leftMainGearPivot: leftMain.pivot,
    rightMainGearPivot: rightMain.pivot,
    noseOleoGroup,
    leftMainOleoGroup: leftMain.oleo,
    rightMainOleoGroup: rightMain.oleo,
    beaconMat,
    strobeMat,
    landingLampMat,
    landingBeamMesh,
    landingBeamMat,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

/**
 * 區域支線噴射機 RJ-90（比例約 0.80×，搭配專屬青藍／琥珀塗裝與高平尾輪廓，輪底對齊 y = 0）。
 */
function buildRegionalJetModel(textures: ProceduralTexturePack): ProceduralVisualBundle {
  const bundle = buildAirbusAirlinerModel(textures);
  // 調整為區域噴射機比例並重設地面偏移（原輪底在 -3.15 * 0.80 = -2.52m）
  bundle.airlinerGroup.scale.setScalar(0.8);
  bundle.airlinerGroup.position.set(0, 2.52, 0.48);

  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    roughness: 0.3,
    metalness: 0.25,
  });
  const tTailGeo = new THREE.BoxGeometry(10.8, 0.22, 1.9);
  const tTail = new THREE.Mesh(tTailGeo, accentMat);
  tTail.position.set(0, 8.75, 17.8);
  tTail.castShadow = true;
  bundle.airlinerGroup.add(tTail);

  const prevDispose = bundle.dispose;
  bundle.dispose = () => {
    prevDispose();
    accentMat.dispose();
    tTailGeo.dispose();
  };
  return bundle;
}

/**
 * 雙發螺旋槳教練機 DA-62（16.2m 翼展 × 13.4m 機長，直接以根物件座標建模、輪底在 y = 0）。
 */
function buildTwinPropTrainerModel(textures: ProceduralTexturePack): ProceduralVisualBundle {
  const airlinerGroup = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const bodyWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.28,
    metalness: 0.14,
    roughnessMap: textures.aircraftRoughnessMap,
  });
  const cobaltMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.3,
    metalness: 0.25,
  });
  const orangeMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    roughness: 0.34,
    metalness: 0.22,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1f2e,
    roughness: 0.08,
    metalness: 0.3,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  });
  const propBladeMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.35,
    metalness: 0.6,
  });
  const propTipMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.4,
    metalness: 0.2,
  });
  const strutMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.3,
    metalness: 0.8,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.9,
    metalness: 0.05,
  });
  const portRedMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 2.8,
  });
  const stbdGreenMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x22c55e,
    emissiveIntensity: 2.8,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xff1e1e,
    emissiveIntensity: 3.5,
  });
  const strobeMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xe0f2fe,
    emissiveIntensity: 2.6,
  });
  const landingLampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfffbeb,
    emissiveIntensity: 3.5,
  });

  disposables.push(
    bodyWhiteMat,
    cobaltMat,
    orangeMat,
    glassMat,
    propBladeMat,
    propTipMat,
    strutMat,
    tireMat,
    portRedMat,
    stbdGreenMat,
    beaconMat,
    strobeMat,
    landingLampMat
  );

  // 1. 流線複合材質機身（中心在 y = 1.45m，機頭朝 -Z 至 -6.5m，機尾至 +6.4m）
  const cabinGeo = new THREE.CylinderGeometry(0.88, 0.92, 5.0, 20);
  cabinGeo.rotateX(Math.PI / 2);
  const cabin = new THREE.Mesh(cabinGeo, bodyWhiteMat);
  cabin.position.set(0, 1.42, -1.6);
  cabin.castShadow = true;
  cabin.receiveShadow = true;
  airlinerGroup.add(cabin);

  const noseGeo = new THREE.ConeGeometry(0.88, 2.4, 20);
  noseGeo.rotateX(-Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, bodyWhiteMat);
  nose.position.set(0, 1.38, -5.3);
  nose.castShadow = true;
  airlinerGroup.add(nose);

  const tailBoomGeo = new THREE.CylinderGeometry(0.32, 0.88, 5.6, 18);
  tailBoomGeo.rotateX(Math.PI / 2);
  const tailBoom = new THREE.Mesh(tailBoomGeo, bodyWhiteMat);
  tailBoom.position.set(0, 1.48, 3.6);
  tailBoom.castShadow = true;
  airlinerGroup.add(tailBoom);

  const canopyGeo = new THREE.SphereGeometry(0.84, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
  canopyGeo.scale(0.95, 0.72, 2.3);
  const canopy = new THREE.Mesh(canopyGeo, glassMat);
  canopy.position.set(0, 1.88, -2.05);
  airlinerGroup.add(canopy);

  const stripeGeo = new THREE.BoxGeometry(1.86, 0.14, 7.6);
  const stripe = new THREE.Mesh(stripeGeo, cobaltMat);
  stripe.position.set(0, 1.38, -0.5);
  airlinerGroup.add(stripe);

  const orangeTrimGeo = new THREE.BoxGeometry(1.88, 0.06, 7.0);
  const orangeTrim = new THREE.Mesh(orangeTrimGeo, orangeMat);
  orangeTrim.position.set(0, 1.26, -0.3);
  airlinerGroup.add(orangeTrim);

  disposables.push(cabinGeo, noseGeo, tailBoomGeo, canopyGeo, stripeGeo, orangeTrimGeo);

  // 2. 平直雙翼（翼展 16.2m，±8.1m）與上翹翼尖小翼、可動襟翼
  const flapPivots: THREE.Object3D[] = [];
  const buildWing = (side: -1 | 1) => {
    const wingGroup = new THREE.Group();
    wingGroup.position.set(side * 0.75, 1.22, -0.8);
    wingGroup.rotation.z = side * 0.065; // 上反角 3.7°

    const wShape = new THREE.Shape();
    wShape.moveTo(0, -1.1);
    wShape.lineTo(side * 7.35, -0.55);
    wShape.lineTo(side * 7.35, 0.85);
    wShape.lineTo(0, 1.35);
    wShape.closePath();

    const wGeo = new THREE.ExtrudeGeometry(wShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 1,
    });
    wGeo.rotateX(Math.PI / 2);
    const wingMesh = new THREE.Mesh(wGeo, bodyWhiteMat);
    wingMesh.castShadow = true;
    wingMesh.receiveShadow = true;
    wingGroup.add(wingMesh);

    const tipGeo = new THREE.BoxGeometry(0.12, 0.58, 1.25);
    const tip = new THREE.Mesh(tipGeo, orangeMat);
    tip.position.set(side * 7.4, 0.22, 0.15);
    tip.rotation.z = side * -0.32;
    wingGroup.add(tip);

    const navGeo = new THREE.SphereGeometry(0.11, 8, 8);
    const nav = new THREE.Mesh(navGeo, side === -1 ? portRedMat : stbdGreenMat);
    nav.position.set(side * 7.45, 0.05, -0.2);
    wingGroup.add(nav);

    const strobeGeo = new THREE.SphereGeometry(0.09, 8, 8);
    const strobe = new THREE.Mesh(strobeGeo, strobeMat);
    strobe.position.set(side * 7.45, 0.08, 0.65);
    wingGroup.add(strobe);

    const flapPivot = new THREE.Group();
    flapPivot.position.set(side * 2.9, -0.08, 1.15);
    const flapGeo = new THREE.BoxGeometry(3.3, 0.08, 0.56);
    flapGeo.translate(0, 0, 0.26);
    flapPivot.add(new THREE.Mesh(flapGeo, cobaltMat));
    wingGroup.add(flapPivot);
    flapPivots.push(flapPivot);

    disposables.push(wGeo, tipGeo, navGeo, strobeGeo, flapGeo);
    airlinerGroup.add(wingGroup);
  };
  buildWing(-1);
  buildWing(1);

  // 3. 翼上雙發引擎艙與 3 葉螺旋槳（位於 x = ±2.2, y = 1.35, z = -1.6）
  const fanDiscs: THREE.Object3D[] = [];
  const podGeo = new THREE.CylinderGeometry(0.42, 0.36, 2.35, 14);
  podGeo.rotateX(Math.PI / 2);
  const spinnerGeo = new THREE.ConeGeometry(0.26, 0.62, 12);
  spinnerGeo.rotateX(-Math.PI / 2);
  const propBladeGeo = new THREE.BoxGeometry(0.13, 0.92, 0.04);
  const propTipGeo = new THREE.BoxGeometry(0.13, 0.14, 0.045);
  disposables.push(podGeo, spinnerGeo, propBladeGeo, propTipGeo);

  ([-1, 1] as const).forEach((side) => {
    const eng = new THREE.Group();
    eng.position.set(side * 2.2, 1.35, -1.6);

    const pod = new THREE.Mesh(podGeo, bodyWhiteMat);
    pod.castShadow = true;
    eng.add(pod);

    const rotor = new THREE.Group();
    rotor.position.set(0, 0, -1.25);
    const spinner = new THREE.Mesh(spinnerGeo, cobaltMat);
    spinner.position.set(0, 0, -0.22);
    rotor.add(spinner);

    for (let b = 0; b < 3; b++) {
      const bp = new THREE.Group();
      bp.rotation.z = (b / 3) * Math.PI * 2;
      const blade = new THREE.Mesh(propBladeGeo, propBladeMat);
      blade.position.set(0, 0.48, 0);
      blade.rotation.y = 0.32;
      const tip = new THREE.Mesh(propTipGeo, propTipMat);
      tip.position.set(0, 0.89, 0);
      tip.rotation.y = 0.32;
      bp.add(blade, tip);
      rotor.add(bp);
    }
    eng.add(rotor);
    fanDiscs.push(rotor);
    airlinerGroup.add(eng);
  });

  // 4. 垂直尾翼與水平尾翼
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(1.75, 0);
  finShape.lineTo(2.45, 1.95);
  finShape.lineTo(1.55, 1.95);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  finGeo.rotateY(-Math.PI / 2);
  finGeo.translate(0.07, 0, 0);
  const vTail = new THREE.Mesh(finGeo, cobaltMat);
  vTail.position.set(0, 1.55, 4.4);
  vTail.castShadow = true;
  airlinerGroup.add(vTail);

  const hTailGeo = new THREE.BoxGeometry(4.6, 0.12, 1.05);
  const hTail = new THREE.Mesh(hTailGeo, bodyWhiteMat);
  hTail.position.set(0, 1.82, 6.0);
  hTail.castShadow = true;
  airlinerGroup.add(hTail);
  disposables.push(finGeo, hTailGeo);

  // 5. 防撞燈
  const beaconGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const dorsalBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  dorsalBeacon.position.set(0, 3.54, 6.2);
  const ventralBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  ventralBeacon.position.set(0, 0.72, 1.2);
  airlinerGroup.add(dorsalBeacon, ventralBeacon);
  disposables.push(beaconGeo);

  // 6. 可收放前三點起落架（輪底精確位於 y = 0）
  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 0.85, -4.4);
  const noseOleoGroup = new THREE.Group();
  noseGearPivot.add(noseOleoGroup);

  const noseStrutGeo = new THREE.CylinderGeometry(0.06, 0.07, 0.68, 8);
  const noseStrut = new THREE.Mesh(noseStrutGeo, strutMat);
  noseStrut.position.set(0, -0.34, 0);
  noseOleoGroup.add(noseStrut);

  const noseWheelGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.14, 12);
  noseWheelGeo.rotateZ(Math.PI / 2);
  const noseWheel = new THREE.Mesh(noseWheelGeo, tireMat);
  noseWheel.position.set(0, -0.85 + 0.22, 0);
  noseWheel.castShadow = true;
  noseOleoGroup.add(noseWheel);

  const lampHousingGeo = new THREE.BoxGeometry(0.2, 0.14, 0.12);
  const lampHousing = new THREE.Mesh(lampHousingGeo, strutMat);
  lampHousing.position.set(0, -0.5, -0.1);
  noseOleoGroup.add(lampHousing);

  const lampLensGeo = new THREE.SphereGeometry(0.1, 8, 8);
  const lampLens = new THREE.Mesh(lampLensGeo, landingLampMat);
  lampLens.position.set(0, -0.5, -0.16);
  noseOleoGroup.add(lampLens);

  const landingBeamGeo = new THREE.ConeGeometry(4.2, 32, 14, 1, true);
  landingBeamGeo.rotateX(Math.PI / 2);
  landingBeamGeo.translate(0, 0, -16);
  const landingBeamMat = new THREE.MeshBasicMaterial({
    color: 0xfff7d6,
    transparent: true,
    opacity: 0.08,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const landingBeamMesh = new THREE.Mesh(landingBeamGeo, landingBeamMat);
  landingBeamMesh.position.set(0, -0.5, -0.2);
  landingBeamMesh.rotation.x = -0.08;
  noseOleoGroup.add(landingBeamMesh);
  airlinerGroup.add(noseGearPivot);

  const mainStrutGeo = new THREE.CylinderGeometry(0.07, 0.08, 0.92, 8);
  const mainWheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.18, 12);
  mainWheelGeo.rotateZ(Math.PI / 2);
  disposables.push(noseStrutGeo, noseWheelGeo, lampHousingGeo, lampLensGeo, landingBeamGeo, landingBeamMat, mainStrutGeo, mainWheelGeo);

  const buildMainGear = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 2.1, 1.05, 0.85);
    const oleo = new THREE.Group();
    pivot.add(oleo);

    const strut = new THREE.Mesh(mainStrutGeo, strutMat);
    strut.position.set(0, -0.45, 0);
    oleo.add(strut);

    const wheel = new THREE.Mesh(mainWheelGeo, tireMat);
    wheel.position.set(0, -1.05 + 0.28, 0);
    wheel.castShadow = true;
    oleo.add(wheel);

    airlinerGroup.add(pivot);
    return { pivot, oleo };
  };
  const leftMain = buildMainGear(-1);
  const rightMain = buildMainGear(1);

  return {
    airlinerGroup,
    fanDiscs,
    flapPivots,
    noseGearPivot,
    leftMainGearPivot: leftMain.pivot,
    rightMainGearPivot: rightMain.pivot,
    noseOleoGroup,
    leftMainOleoGroup: leftMain.oleo,
    rightMainOleoGroup: rightMain.oleo,
    beaconMat,
    strobeMat,
    landingLampMat,
    landingBeamMesh,
    landingBeamMat,
    propSpinMultiplier: 2.2,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

/**
 * Creates the full AircraftRig supporting multiple catalog aircraft models,
 * procedural models, and runtime Blender `.glb` replacement via GLTFLoader.
 */
export function createAircraftRig(
  textures: ProceduralTexturePack,
  initialEntry: AircraftCatalogEntry = getAircraftEntry(DEFAULT_AIRCRAFT_ID)
): AircraftRig {
  const root = new THREE.Group();
  const modelContainer = new THREE.Group();
  root.add(modelContainer);

  let activeEntry = initialEntry;
  let airbusProcedural: ProceduralVisualBundle | null = null;
  let regionalProcedural: ProceduralVisualBundle | null = null;
  let propProcedural: ProceduralVisualBundle | null = null;
  let activeProcedural: ProceduralVisualBundle | null = null;

  let activeCustomModel: THREE.Group | null = null;
  let blenderModel: AirbusModel | null = null;
  let activeLoadToken = 0;
  let disposed = false;

  const ensureProceduralFor = (kind: AircraftCatalogEntry['model']['kind']): ProceduralVisualBundle => {
    if (kind === 'proceduralJet') {
      if (!regionalProcedural) {
        regionalProcedural = buildRegionalJetModel(textures);
        modelContainer.add(regionalProcedural.airlinerGroup);
      }
      return regionalProcedural;
    }
    if (kind === 'proceduralProp') {
      if (!propProcedural) {
        propProcedural = buildTwinPropTrainerModel(textures);
        modelContainer.add(propProcedural.airlinerGroup);
      }
      return propProcedural;
    }
    if (!airbusProcedural) {
      airbusProcedural = buildAirbusAirlinerModel(textures);
      airbusProcedural.airlinerGroup.position.copy(PROCEDURAL_MODEL_OFFSET);
      modelContainer.add(airbusProcedural.airlinerGroup);
    }
    return airbusProcedural;
  };

  const hideAllProcedurals = () => {
    if (airbusProcedural) airbusProcedural.airlinerGroup.visible = false;
    if (regionalProcedural) regionalProcedural.airlinerGroup.visible = false;
    if (propProcedural) propProcedural.airlinerGroup.visible = false;
  };

  let currentFlapAngleRad = THREE.MathUtils.degToRad(initialEntry.config.flapSettings[1].flapDeg);
  let shadowBaseScale = initialEntry.config.reference.span / 35.8;

  const shadowGeo = new THREE.PlaneGeometry(36, 38);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  const gltfLoader = new GLTFLoader();

  const clearExternalModels = () => {
    if (blenderModel) {
      modelContainer.remove(blenderModel.scene);
      blenderModel.dispose();
      blenderModel = null;
    }
    if (activeCustomModel) {
      modelContainer.remove(activeCustomModel);
      disposeObjectTree(activeCustomModel);
      activeCustomModel = null;
    }
  };

  const selectAircraft: AircraftRig['selectAircraft'] = async (entry) => {
    const token = ++activeLoadToken;
    activeEntry = entry;
    shadowBaseScale = entry.config.reference.span / 35.8;
    clearExternalModels();
    hideAllProcedurals();

    const spec = entry.model;
    if (spec.kind === 'proceduralJet' || spec.kind === 'proceduralProp') {
      activeProcedural = ensureProceduralFor(spec.kind);
      activeProcedural.airlinerGroup.visible = true;
      return;
    }

    // GLB 機型先顯示程序化模型以免載入期間畫面空白
    activeProcedural = ensureProceduralFor('airbusGlb');
    activeProcedural.airlinerGroup.visible = true;

    try {
      if (spec.kind === 'airbusGlb' || (spec.kind === 'glb' && spec.binding === 'airbus')) {
        const model = await loadAirbusModel(spec.url, entry.config);
        if (disposed || token !== activeLoadToken) {
          model.dispose();
          return;
        }
        blenderModel = model;
        modelContainer.add(model.scene);
        model.scene.visible = !activeCustomModel;
        if (!activeCustomModel) hideAllProcedurals();
        console.info(`[機型模型] 已載入 ${entry.name}（${model.triangleCount.toLocaleString()} 個三角形）`);
      } else if (spec.kind === 'glb') {
        const gltf = await gltfLoader.loadAsync(spec.url);
        if (disposed || token !== activeLoadToken) {
          disposeObjectTree(gltf.scene);
          return;
        }
        const wrapper = alignImportedScene(gltf.scene, {
          targetSizeM: spec.targetSizeM ?? entry.config.reference.span,
          yawOffsetDeg: spec.yawOffsetDeg ?? 0,
          useOriginalScale: spec.targetSizeM === undefined,
        }).wrapper;
        activeCustomModel = wrapper;
        modelContainer.add(wrapper);
        hideAllProcedurals();
      }
    } catch (err) {
      if (token === activeLoadToken) {
        console.warn(`[機型模型] 無法載入 ${entry.name}，改用程序化模型。`, err);
      }
    }
  };

  // 啟動時立即同步或非同步載入初始機型
  void selectAircraft(initialEntry);

  const updateVisuals: AircraftRig['updateVisuals'] = ({
    elapsedTime,
    dt,
    n1Ratio,
    flaps,
    gearProgress,
    gearCompression,
    timeOfDay,
    aglMeters,
    groundY,
    aircraftPos,
    isCockpitView,
    physics,
    pilotInput,
    telemetry,
  }) => {
    // Ground Contact Shadow 永遠依機型尺度與高度更新
    contactShadow.position.set(aircraftPos.x, groundY + 0.16, aircraftPos.z);
    const heightFade = THREE.MathUtils.clamp(1 - aglMeters / 65, 0, 1);
    shadowMat.opacity = 0.54 * heightFade * heightFade;
    const shadowSpread = shadowBaseScale * (1 + aglMeters * 0.025);
    contactShadow.scale.set(shadowSpread, 1, shadowSpread);
    contactShadow.visible = heightFade > 0.02;

    if (activeCustomModel) {
      activeCustomModel.visible = !isCockpitView;
      if (blenderModel) blenderModel.scene.visible = false;
      hideAllProcedurals();
      return;
    }

    if (blenderModel) {
      blenderModel.scene.visible = true;
      hideAllProcedurals();
      blenderModel.update({ dt, elapsedTime, physics, pilotInput, telemetry, timeOfDay, isCockpitView });
      return;
    }

    const vis = activeProcedural;
    if (!vis) return;
    vis.airlinerGroup.visible = !isCockpitView;
    if (isCockpitView) return;

    // 1. 渦扇風扇／螺旋槳旋轉
    const spinMul = vis.propSpinMultiplier ?? 1;
    const fanSpinRadPerSec = (8 + n1Ratio * 48) * spinMul;
    for (let i = 0; i < vis.fanDiscs.length; i++) {
      vis.fanDiscs[i].rotation.z += fanSpinRadPerSec * dt;
    }

    // 2. 襟翼偏轉動畫
    const targetFlapDeg = physics.config.flapSettings[flaps]?.flapDeg ?? 0;
    const targetFlapRad = THREE.MathUtils.degToRad(targetFlapDeg);
    currentFlapAngleRad = THREE.MathUtils.lerp(
      currentFlapAngleRad,
      targetFlapRad,
      1 - Math.exp(-3.5 * dt)
    );
    for (let i = 0; i < vis.flapPivots.length; i++) {
      vis.flapPivots[i].rotation.x = -currentFlapAngleRad;
    }

    // 3. 起落架收放與避震壓縮
    const retractFrac = 1 - gearProgress;
    vis.noseGearPivot.rotation.x = retractFrac * 1.48;
    vis.leftMainGearPivot.rotation.z = retractFrac * 1.52;
    vis.rightMainGearPivot.rotation.z = -retractFrac * 1.52;

    const gearVisible = gearProgress > 0.04;
    vis.noseGearPivot.visible = gearVisible;
    vis.leftMainGearPivot.visible = gearVisible;
    vis.rightMainGearPivot.visible = gearVisible;

    const compressOffset = gearCompression * 0.35;
    vis.noseOleoGroup.position.y = compressOffset * 0.72;
    vis.leftMainOleoGroup.position.y = compressOffset;
    vis.rightMainOleoGroup.position.y = compressOffset;

    // 4. 機外燈光
    const beaconPulse = Math.sin(elapsedTime * 5.2);
    vis.beaconMat.emissiveIntensity = beaconPulse > 0.78 ? 5.2 : 0.25;

    const strobeDouble = Math.sin(elapsedTime * 7.8) > 0.88;
    vis.strobeMat.emissiveIntensity = strobeDouble ? 5.4 : 0.2;

    const isDusk = timeOfDay === 'dusk';
    const landingLightOn = gearProgress > 0.75;
    vis.landingLampMat.emissiveIntensity = landingLightOn ? (isDusk ? 6.8 : 2.6) : 0.0;
    vis.landingBeamMesh.visible = landingLightOn;
    vis.landingBeamMat.opacity = isDusk ? 0.34 : 0.06;
  };

  function alignImportedScene(
    loadedScene: THREE.Group,
    options?: CustomGlbOptions
  ): { wrapper: THREE.Group; triangleCount: number } {
    const wrapper = new THREE.Group();
    let triangleCount = 0;
    loadedScene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const geo = mesh.geometry;
        if (geo.index) {
          triangleCount += Math.round(geo.index.count / 3);
        } else if (geo.attributes.position) {
          triangleCount += Math.round(geo.attributes.position.count / 3);
        }
      }
    });

    if (options?.yawOffsetDeg) {
      loadedScene.rotation.y += THREE.MathUtils.degToRad(options.yawOffsetDeg);
    }

    loadedScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(loadedScene);
    const size = new THREE.Vector3();
    box.getSize(size);

    if (!options?.useOriginalScale) {
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const targetSize = options?.targetSizeM ?? activeEntry.config.reference.span;
      const scaleFactor = targetSize / maxDim;
      loadedScene.scale.setScalar(scaleFactor);
      loadedScene.updateMatrixWorld(true);
    }

    const scaledBox = new THREE.Box3().setFromObject(loadedScene);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);

    loadedScene.position.x -= scaledCenter.x;
    loadedScene.position.z -= scaledCenter.z;
    loadedScene.position.y -= scaledBox.min.y + activeEntry.config.gearHeight;

    wrapper.add(loadedScene);
    return { wrapper, triangleCount };
  }

  const loadCustomGlb: AircraftRig['loadCustomGlb'] = async (file: File, options?: CustomGlbOptions) => {
    const buffer = await file.arrayBuffer();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      gltfLoader.parse(
        buffer,
        '',
        (result) => resolve(result),
        (err) => reject(err instanceof Error ? err : new Error('無法解析 GLB 模型檔案'))
      );
    });

    // 中止任何進行中的預設 GLB 非同步載入，避免競態蓋掉使用者剛匯入的模型
    activeLoadToken++;
    const { wrapper, triangleCount } = alignImportedScene(gltf.scene, options);

    if (activeCustomModel) {
      modelContainer.remove(activeCustomModel);
      disposeObjectTree(activeCustomModel);
    }
    activeCustomModel = wrapper;
    modelContainer.add(activeCustomModel);
    hideAllProcedurals();
    if (blenderModel) blenderModel.scene.visible = false;

    return {
      name: file.name,
      triangleCount,
    };
  };

  const restoreDefaultModel = () => {
    if (activeCustomModel) {
      modelContainer.remove(activeCustomModel);
      disposeObjectTree(activeCustomModel);
      activeCustomModel = null;
    }
    void selectAircraft(activeEntry);
  };

  const getModelSource: AircraftRig['getModelSource'] = () =>
    activeCustomModel ? 'custom' : blenderModel ? 'blender' : 'procedural';

  return {
    root,
    modelContainer,
    contactShadow,
    updateVisuals,
    selectAircraft,
    loadCustomGlb,
    restoreDefaultModel,
    getModelSource,
    dispose: () => {
      disposed = true;
      activeLoadToken++;
      airbusProcedural?.dispose();
      regionalProcedural?.dispose();
      propProcedural?.dispose();
      blenderModel?.dispose();
      if (activeCustomModel) {
        disposeObjectTree(activeCustomModel);
      }
      shadowGeo.dispose();
      shadowMat.dispose();
    },
  };
}
