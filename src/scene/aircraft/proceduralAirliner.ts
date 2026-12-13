// 程序化客機模型：A320／A350 外型備援與區域噴射機 RJ-90（第二輪 B2：由 aircraftBuilder 抽出）。

import * as THREE from 'three';
import type { ProceduralTexturePack } from '../proceduralTextures';
import { PROCEDURAL_GEAR_HEIGHT, type ProceduralVisualBundle } from './procedural';

/**
 * Builds an Airbus A320 / A350-style Commercial Airliner facing -Z (Forward).
 * Dimensions: ~35.2m length × ~34.4m wingspan, grounded precisely to -3.15m.
 */
export function buildAirbusAirlinerModel(textures: ProceduralTexturePack): ProceduralVisualBundle {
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
export function buildRegionalJetModel(textures: ProceduralTexturePack): ProceduralVisualBundle {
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

