// 程序化雙發螺旋槳教練機 DA-62 模型（第二輪 B2：由 aircraftBuilder 抽出）。

import * as THREE from 'three';
import type { ProceduralTexturePack } from '../proceduralTextures';
import type { ProceduralVisualBundle } from './procedural';

/**
 * 雙發螺旋槳教練機 DA-62（16.2m 翼展 × 13.4m 機長，直接以根物件座標建模、輪底在 y = 0）。
 */
export function buildTwinPropTrainerModel(textures: ProceduralTexturePack): ProceduralVisualBundle {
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

