import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  FLAP_PROFILES,
  PHYSICS_CONSTANTS,
  type AircraftPhysicsState,
  type FlapSetting,
  type FlightControlInput,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import { AIRCRAFT_MODEL_URLS, loadAirbusModel, type AircraftModelId, type AirbusModel } from './airbusModel';
import type { ProceduralTexturePack } from './proceduralTextures';
import type { TimeOfDay } from './environmentRig';

export interface AircraftRig {
  /** Root transform synced directly to flight physics position & quaternion */
  root: THREE.Group;
  /** Container holding either the default Airbus airliner or an imported GLB model */
  modelContainer: THREE.Group;
  /** Soft ground contact shadow mesh placed in world space below the aircraft */
  contactShadow: THREE.Mesh;
  /** Updates turbofan fan rotation, animated flaps, retractable landing gear, aviation beacons, landing light, and contact shadow */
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
  /** 目前顯示的機體模型：Blender 模型、程序化備援模型或使用者匯入檔 */
  getModelSource: () => 'blender' | 'procedural' | 'custom';
  /** 切換內建 Blender 機型（A320neo / 星宇 A350-1000） */
  setAircraftModel: (modelId: AircraftModelId) => Promise<void>;
  /** 目前選擇的內建機型 */
  getAircraftModel: () => AircraftModelId;
  /** Loads a user-uploaded Blender .glb/.gltf file, auto-scales & aligns it */
  loadCustomGlb: (file: File) => Promise<{ name: string; triangleCount: number }>;
  /** Restores the default procedural Airbus commercial airliner */
  restoreDefaultModel: () => void;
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
 * Dimensions: ~35.2m length × ~34.4m wingspan, grounded precisely to -PHYSICS_CONSTANTS.gearHeight (-3.15m).
 */
function buildAirbusAirlinerModel(textures: ProceduralTexturePack): {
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
  dispose: () => void;
} {
  const airlinerGroup = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // ---------------------------------------------------------------------------
  // Calibrated Commercial Aviation PBR Materials
  // ---------------------------------------------------------------------------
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

  // ---------------------------------------------------------------------------
  // 1. Cylindrical Commercial Fuselage (with Livery & Cabin Windows) + Sculpted Nose & Tail Cone
  // ---------------------------------------------------------------------------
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

  // Rounded Airbus Nose Section (Lathe profile curving cleanly to a rounded radome)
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
  // Slight downward nose droop characteristic of Airbus A320/A350 nose profile
  const nosePos = noseGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < nosePos.count; i++) {
    const zVal = nosePos.getZ(i); // 0 at tip, 5.4 at junction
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

  // Signature Airbus Dark Wrap-Around Cockpit Windshield Mask (A350 raccoon-mask aesthetic!)
  const windshieldGroup = new THREE.Group();
  windshieldGroup.position.set(0, 0.78, -12.6);

  // Curved dark glass visor hugging the nose slope
  const visorGeo = new THREE.CylinderGeometry(1.58, 1.76, 1.35, 18, 1, true, -Math.PI * 0.36, Math.PI * 0.72);
  visorGeo.rotateY(Math.PI);
  const visor = new THREE.Mesh(visorGeo, cockpitGlassMat);
  visor.position.set(0, 0.05, 0.68);
  visor.rotation.x = 0.28;
  windshieldGroup.add(visor);

  // Center & side structural windshield mullions for crisp 6-pane Airbus flight deck look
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

  // Tapered Aft Tail Cone with upward-sloping lower belly & metallic APU exhaust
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
  // Slope bottom upward toward tail for authentic tailstrike clearance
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

  // Metallic APU Exhaust Nozzle at tip of tail cone
  const apuGeo = new THREE.CylinderGeometry(0.22, 0.3, 0.75, 10);
  apuGeo.rotateX(Math.PI / 2);
  const apu = new THREE.Mesh(apuGeo, exhaustDarkMetalMat);
  apu.position.set(0, 1.18, 19.75);
  airlinerGroup.add(apu);
  disposables.push(apuGeo);

  // Under-Fuselage Wing-Box Belly Fairing
  const fairingGeo = new THREE.BoxGeometry(4.2, 1.15, 8.8);
  const fairing = new THREE.Mesh(fairingGeo, bellyGreyMat);
  fairing.position.set(0, -1.25, 0.4);
  fairing.castShadow = true;
  airlinerGroup.add(fairing);
  disposables.push(fairingGeo);

  // ---------------------------------------------------------------------------
  // 2. Swept Low-Mounted Wings + Signature Airbus Sharklets + Animated Flaps
  // ---------------------------------------------------------------------------
  const flapPivots: THREE.Object3D[] = [];

  const buildWing = (side: -1 | 1) => {
    const wingRoot = new THREE.Group();
    wingRoot.position.set(side * 1.75, -0.78, -2.0);
    wingRoot.rotation.z = side * 0.088; // +5° commercial airliner upward dihedral

    // Swept tapered main wing planform
    const wShape = new THREE.Shape();
    wShape.moveTo(0, -2.5); // Root leading edge
    wShape.lineTo(side * 15.1, 3.85); // Tip leading edge (~25° sweepback)
    wShape.lineTo(side * 15.1, 5.25); // Tip trailing edge
    wShape.lineTo(side * 4.2, 3.85); // Wing Yehudi kink
    wShape.lineTo(0, 3.95); // Root trailing edge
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

    // Signature Upward-Curved Airbus Sharklet Wingtip Device (painted airline navy & cyan)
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
    sharklet.rotation.z = side * -0.24; // Graceful outward cant
    sharklet.castShadow = true;
    wingRoot.add(sharklet);
    disposables.push(sharkGeo);

    // Cyan accent stripe on Sharklet
    const sharkStripeGeo = new THREE.BoxGeometry(0.19, 0.42, 1.05);
    const sharkStripe = new THREE.Mesh(sharkStripeGeo, airlineCyanMat);
    sharkStripe.position.set(side * 15.48, 1.55, 5.45);
    sharkStripe.rotation.z = side * -0.24;
    wingRoot.add(sharkStripe);
    disposables.push(sharkStripeGeo);

    // Wingtip Navigation Light (Red = Left/Port, Green = Right/Starboard) + White Strobe
    const navGeo = new THREE.SphereGeometry(0.18, 8, 8);
    const navMesh = new THREE.Mesh(navGeo, side === -1 ? portRedMat : stbdGreenMat);
    navMesh.position.set(side * 15.25, 0.05, 4.15);
    wingRoot.add(navMesh);

    const tipStrobeGeo = new THREE.SphereGeometry(0.14, 8, 8);
    const tipStrobe = new THREE.Mesh(tipStrobeGeo, strobeMat);
    tipStrobe.position.set(side * 15.32, 0.12, 5.05);
    wingRoot.add(tipStrobe);
    disposables.push(navGeo, tipStrobeGeo);

    // 2 Animated Deflecting Trailing-Edge Flaps per wing (Inboard & Outboard)
    const inFlapPivot = new THREE.Group();
    inFlapPivot.position.set(side * 2.5, -0.18, 3.92);
    const inFlapGeo = new THREE.BoxGeometry(3.8, 0.16, 1.15);
    inFlapGeo.translate(0, 0, 0.55);
    const inFlapMesh = new THREE.Mesh(inFlapGeo, bellyGreyMat);
    inFlapPivot.add(inFlapMesh);
    wingRoot.add(inFlapPivot);
    flapPivots.push(inFlapPivot);

    const outFlapPivot = new THREE.Group();
    outFlapPivot.position.set(side * 7.8, -0.16, 4.4);
    outFlapPivot.rotation.y = side * -0.14;
    const outFlapGeo = new THREE.BoxGeometry(4.6, 0.14, 0.92);
    outFlapGeo.translate(0, 0, 0.44);
    const outFlapMesh = new THREE.Mesh(outFlapGeo, bellyGreyMat);
    outFlapPivot.add(outFlapMesh);
    wingRoot.add(outFlapPivot);
    flapPivots.push(outFlapPivot);

    // Underwing Flap Track Fairing Canoes (authentic Airbus visual detail)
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

  // ---------------------------------------------------------------------------
  // 3. Twin Underwing High-Bypass Turbofan Engines (Cowling, Intake Lip, Spinning 16-Blade Fan, Exhaust)
  // ---------------------------------------------------------------------------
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

    // Aerodynamic engine pylon attaching nacelle beneath swept wing
    const pylon = new THREE.Mesh(pylonGeo, wingLightGreyMat);
    pylon.position.set(0, 1.15, 1.15);
    engGroup.add(pylon);

    // Outer white bypass cowling
    const nacelle = new THREE.Mesh(nacelleGeo, whiteGlossMat);
    nacelle.castShadow = true;
    nacelle.receiveShadow = true;
    engGroup.add(nacelle);

    // Navy cowl accent band
    const cowlBandGeo = new THREE.CylinderGeometry(1.19, 1.18, 0.55, 20, 1, true);
    cowlBandGeo.rotateX(Math.PI / 2);
    const cowlBand = new THREE.Mesh(cowlBandGeo, airlineCyanMat);
    cowlBand.position.set(0, 0, -1.35);
    engGroup.add(cowlBand);
    disposables.push(cowlBandGeo);

    // Gleaming brushed-aluminum intake leading lip
    const intakeLip = new THREE.Mesh(intakeLipGeo, intakeChromeMat);
    intakeLip.position.set(0, 0, -2.06);
    engGroup.add(intakeLip);

    // Dark recessed bypass cavity behind fan
    const cavity = new THREE.Mesh(fanCavityGeo, darkCavityMat);
    cavity.position.set(0, 0, -1.55);
    engGroup.add(cavity);

    // Spinning High-Bypass Turbofan Rotor (14 pitched titanium blades + cone spinner)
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
      blade.rotation.y = 0.42; // Aerodynamic fan pitch angle
      bladePivot.add(blade);
      fanRotor.add(bladePivot);
    }
    engGroup.add(fanRotor);
    fanDiscs.push(fanRotor);

    // Rear hot-section core nozzle & exhaust plug
    const coreNozzle = new THREE.Mesh(coreNozzleGeo, exhaustDarkMetalMat);
    coreNozzle.position.set(0, 0, 2.45);
    engGroup.add(coreNozzle);

    const exhaustCone = new THREE.Mesh(exhaustConeGeo, intakeChromeMat);
    exhaustCone.position.set(0, 0, 3.55);
    engGroup.add(exhaustCone);

    airlinerGroup.add(engGroup);
  });

  // ---------------------------------------------------------------------------
  // 4. Tall Swept Airbus Vertical Tail Stabilizer + Horizontal Tailplanes
  // ---------------------------------------------------------------------------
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

  // Sleek cyan & gold diagonal aviation livery bands flush on vertical tail fin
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

  // Swept Horizontal Tailplanes (Left & Right)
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

  // ---------------------------------------------------------------------------
  // 5. Fuselage Dorsal & Ventral Red Anti-Collision Beacon Strobes
  // ---------------------------------------------------------------------------
  const beaconGeo = new THREE.SphereGeometry(0.22, 10, 10);
  const dorsalBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  dorsalBeacon.position.set(0, 2.34, -0.5);
  const ventralBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  ventralBeacon.position.set(0, -1.86, 1.8);
  airlinerGroup.add(dorsalBeacon, ventralBeacon);
  disposables.push(beaconGeo);

  // ---------------------------------------------------------------------------
  // 6. Retractable 3-Point Tricycle Landing Gear (Grounded to -3.15m) + Nose Landing Light
  // ---------------------------------------------------------------------------
  const gearYBottom = -PROCEDURAL_GEAR_HEIGHT; // -3.15m（程序化模型自身座標）

  // Nose Landing Gear (x=0, z=-11.2, retracts forward into nose bay)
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

  // Bright Nose Gear Taxi / Landing Light + Volumetric Forward Light Beam (vivid at Dusk!)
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
  landingBeamMesh.rotation.x = -0.075; // Angled slightly down toward runway surface
  noseOleoGroup.add(landingBeamMesh);

  airlinerGroup.add(noseGearPivot);
  disposables.push(noseStrutGeo, noseWheelGeo, lampHousingGeo, lampLensGeo, landingBeamGeo, landingBeamMat);

  // Main Landing Gear Bogies (Left & Right, x = ±3.85, z = 1.4, retract inward into wing bay)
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

    const wheelCenterY = gearYBottom + 0.58 + 1.1; // Ensures tire bottom touches y = -3.15 exactly!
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
 * Creates the full AircraftRig supporting both the procedural Airbus A320/A350 commercial airliner
 * and runtime Blender `.glb` replacement via GLTFLoader.
 */
export function createAircraftRig(textures: ProceduralTexturePack): AircraftRig {
  const root = new THREE.Group();
  const modelContainer = new THREE.Group();
  root.add(modelContainer);

  const airbus = buildAirbusAirlinerModel(textures);
  airbus.airlinerGroup.position.copy(PROCEDURAL_MODEL_OFFSET);
  modelContainer.add(airbus.airlinerGroup);

  let activeCustomModel: THREE.Group | null = null;
  let activeModelId: AircraftModelId = 'a320neo';
  let loadSeq = 0;
  const cachedModels = new Map<AircraftModelId, AirbusModel>();
  let blenderModel: AirbusModel | null = null;
  let disposed = false;

  const activateBlenderModel = (model: AirbusModel) => {
    for (const m of cachedModels.values()) {
      m.scene.visible = false;
    }
    blenderModel = model;
    if (!model.scene.parent) {
      modelContainer.add(model.scene);
    }
    model.scene.visible = !activeCustomModel;
    if (!activeCustomModel) airbus.airlinerGroup.visible = false;
  };

  const setAircraftModel: AircraftRig['setAircraftModel'] = async (modelId: AircraftModelId) => {
    activeModelId = modelId;
    const seq = ++loadSeq;
    const cached = cachedModels.get(modelId);
    if (cached) {
      activateBlenderModel(cached);
      return;
    }
    try {
      const model = await loadAirbusModel(AIRCRAFT_MODEL_URLS[modelId]);
      if (disposed) {
        model.dispose();
        return;
      }
      cachedModels.set(modelId, model);
      if (seq === loadSeq) {
        activateBlenderModel(model);
      } else {
        model.scene.visible = false;
      }
      console.info(`[Airbus 模型] 已載入 ${modelId}（${model.triangleCount.toLocaleString()} 個三角形）`);
    } catch (err) {
      console.warn(`[Airbus 模型] 無法載入 ${modelId}，沿用目前模型。`, err);
    }
  };

  // 啟動時非同步載入預設 A320neo 模型
  void setAircraftModel('a320neo');
  let currentFlapAngleRad = THREE.MathUtils.degToRad(FLAP_PROFILES[1].deflectionDeg);

  // Wide soft radial contact shadow placed in world space beneath the airliner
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
    airbus.airlinerGroup.visible = !activeCustomModel && !blenderModel && !isCockpitView;
    if (activeCustomModel) {
      activeCustomModel.visible = !isCockpitView;
    }
    if (blenderModel) {
      // Blender 模型自行處理座艙視角（隱藏外觀、顯示座艙內裝）
      blenderModel.scene.visible = !activeCustomModel;
      if (!activeCustomModel) {
        blenderModel.update({ dt, elapsedTime, physics, pilotInput, telemetry, timeOfDay, isCockpitView });
      }
    }

    // 1. Spin twin turbofan blades proportionally to actual spooled N1%
    const fanSpinRadPerSec = 8 + n1Ratio * 48;
    for (let i = 0; i < airbus.fanDiscs.length; i++) {
      airbus.fanDiscs[i].rotation.z += fanSpinRadPerSec * dt;
    }

    // 2. Smoothly actuate wing flaps toward current Airbus flap configuration (0/1/2/FULL)
    const targetFlapRad = THREE.MathUtils.degToRad(FLAP_PROFILES[flaps].deflectionDeg);
    currentFlapAngleRad = THREE.MathUtils.lerp(
      currentFlapAngleRad,
      targetFlapRad,
      1 - Math.exp(-3.5 * dt)
    );
    for (let i = 0; i < airbus.flapPivots.length; i++) {
      airbus.flapPivots[i].rotation.x = -currentFlapAngleRad;
    }

    // 3. Animate 3-Point Tricycle Landing Gear Retraction & Touchdown Shock Compression
    const retractFrac = 1 - gearProgress; // 0 = down, 1 = stowed
    airbus.noseGearPivot.rotation.x = retractFrac * 1.48;
    airbus.leftMainGearPivot.rotation.z = retractFrac * 1.52;
    airbus.rightMainGearPivot.rotation.z = -retractFrac * 1.52;

    const gearVisible = gearProgress > 0.04;
    airbus.noseGearPivot.visible = gearVisible;
    airbus.leftMainGearPivot.visible = gearVisible;
    airbus.rightMainGearPivot.visible = gearVisible;

    // Visual shock strut compression (up to 0.42m vertical travel on touchdown)
    const compressOffset = gearCompression * 0.42;
    airbus.noseOleoGroup.position.y = compressOffset * 0.72;
    airbus.leftMainOleoGroup.position.y = compressOffset;
    airbus.rightMainOleoGroup.position.y = compressOffset;

    // 4. Aviation Lights: Red Anti-Collision Beacons, Wingtip Strobes & Nose Landing Light
    const beaconPulse = Math.sin(elapsedTime * 5.2);
    airbus.beaconMat.emissiveIntensity = beaconPulse > 0.78 ? 5.2 : 0.25;

    const strobeDouble = Math.sin(elapsedTime * 7.8) > 0.88;
    airbus.strobeMat.emissiveIntensity = strobeDouble ? 5.4 : 0.2;

    const isDusk = timeOfDay === 'dusk';
    const landingLightOn = gearProgress > 0.75;
    airbus.landingLampMat.emissiveIntensity = landingLightOn ? (isDusk ? 6.8 : 2.6) : 0.0;
    airbus.landingBeamMesh.visible = landingLightOn;
    airbus.landingBeamMat.opacity = isDusk ? 0.34 : 0.06;

    // 5. Ground Contact Shadow fading smoothly with AGL
    contactShadow.position.set(aircraftPos.x, groundY + 0.16, aircraftPos.z);
    const heightFade = THREE.MathUtils.clamp(1 - aglMeters / 65, 0, 1);
    shadowMat.opacity = 0.54 * heightFade * heightFade;
    const shadowSpread = 1 + aglMeters * 0.025;
    contactShadow.scale.set(shadowSpread, 1, shadowSpread);
    contactShadow.visible = heightFade > 0.02;
  };

  const loadCustomGlb: AircraftRig['loadCustomGlb'] = async (file: File) => {
    const buffer = await file.arrayBuffer();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      gltfLoader.parse(
        buffer,
        '',
        (result) => resolve(result),
        (err) => reject(err instanceof Error ? err : new Error('無法解析 GLB 模型檔案'))
      );
    });

    const wrapper = new THREE.Group();
    const loadedScene = gltf.scene;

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

    // Auto-scale & align imported Blender model to commercial airliner scale (~34.5m span/length)
    loadedScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(loadedScene);
    const size = new THREE.Vector3();
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const targetSize = 34.5;
    const scaleFactor = targetSize / maxDim;

    loadedScene.scale.setScalar(scaleFactor);
    loadedScene.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(loadedScene);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);

    loadedScene.position.x -= scaledCenter.x;
    loadedScene.position.z -= scaledCenter.z;
    loadedScene.position.y -= scaledBox.min.y + PHYSICS_CONSTANTS.gearHeight;

    wrapper.add(loadedScene);

    if (activeCustomModel) {
      modelContainer.remove(activeCustomModel);
      disposeObjectTree(activeCustomModel);
    }
    activeCustomModel = wrapper;
    modelContainer.add(activeCustomModel);
    airbus.airlinerGroup.visible = false;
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
    if (blenderModel) {
      blenderModel.scene.visible = true;
    } else {
      airbus.airlinerGroup.visible = true;
    }
  };

  const getModelSource: AircraftRig['getModelSource'] = () =>
    activeCustomModel ? 'custom' : blenderModel ? 'blender' : 'procedural';

  return {
    root,
    modelContainer,
    contactShadow,
    updateVisuals,
    setAircraftModel,
    getAircraftModel: () => activeModelId,
    loadCustomGlb,
    restoreDefaultModel,
    getModelSource,
    dispose: () => {
      disposed = true;
      airbus.dispose();
      for (const m of cachedModels.values()) {
        m.dispose();
      }
      cachedModels.clear();
      if (activeCustomModel) {
        disposeObjectTree(activeCustomModel);
      }
      shadowGeo.dispose();
      shadowMat.dispose();
    },
  };
}
