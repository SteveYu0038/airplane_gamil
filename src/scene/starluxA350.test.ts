import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { A350_1000_CONFIG } from '../sim/aircraftConfig';
import { createInitialAircraftState } from '../sim/flightPhysics';
import { bindAirbusModel } from './airbusModel';
import { ExteriorLights } from './exteriorLights';

function buildSyntheticStarluxA350Scene(): {
  scene: THREE.Group;
  fuselage: THREE.Mesh;
  mask: THREE.Mesh;
  windshield: THREE.Mesh;
  cockpitInterior: THREE.Mesh;
  wingsGroup: THREE.Group;
  strobeMatL: THREE.MeshStandardMaterial;
  strobeMatR: THREE.MeshStandardMaterial;
  noseGearPivot: THREE.Group;
} {
  const scene = new THREE.Group();
  const root = new THREE.Group();
  root.name = 'STARLUX_A350_1000_Root';
  scene.add(root);

  for (const name of [
    'FX_SLX_Nav_L',
    'FX_SLX_Nav_R',
    'FX_SLX_Strobe_L',
    'FX_SLX_Strobe_R',
    'FX_SLX_Beacon_0',
    'FX_SLX_Beacon_1',
    'FX_SLX_TaxiLight',
  ]) {
    const fx = new THREE.Object3D();
    fx.name = name;
    root.add(fx);
  }

  const fuselageGroup = new THREE.Group();
  fuselageGroup.name = 'SLX_Fuselage_Group';
  root.add(fuselageGroup);

  const box = new THREE.BoxGeometry(1, 1, 1);
  const fuselage = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  fuselage.name = 'SLX_A350_Fuselage';
  const mask = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  mask.name = 'SLX_A350_Cockpit_Mask';
  const windshield = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  windshield.name = 'SLX_A350_Cockpit_Windshield';
  const cockpitInterior = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  cockpitInterior.name = 'SLX_A350_Cockpit_Interior';
  const beacons = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ emissiveIntensity: 2 }));
  beacons.name = 'SLX_A350_Beacons_Red';
  fuselageGroup.add(fuselage, mask, windshield, cockpitInterior, beacons);

  const wingsGroup = new THREE.Group();
  wingsGroup.name = 'SLX_Wings_Group';
  const strobeMatL = new THREE.MeshStandardMaterial({ emissiveIntensity: 3 });
  const strobeMatR = new THREE.MeshStandardMaterial({ emissiveIntensity: 3 });
  const strobeL = new THREE.Mesh(box, strobeMatL);
  strobeL.name = 'SLX_A350_StrobeLight_L';
  const strobeR = new THREE.Mesh(box, strobeMatR);
  strobeR.name = 'SLX_A350_StrobeLight_R';
  wingsGroup.add(strobeL, strobeR);
  root.add(wingsGroup);

  const noseGearPivot = new THREE.Group();
  noseGearPivot.name = 'SLX_Gear_Nose_Pivot';
  const noseLights = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ emissiveIntensity: 2 }));
  noseLights.name = 'SLX_A350_NoseGear_Lights';
  noseGearPivot.add(noseLights);

  const mainGearPivotL = new THREE.Group();
  mainGearPivotL.name = 'SLX_Gear_Main_L_Pivot';
  const mainGearPivotR = new THREE.Group();
  mainGearPivotR.name = 'SLX_Gear_Main_R_Pivot';
  const fanL = new THREE.Group();
  fanL.name = 'SLX_EngineFan_L_Pivot';
  const fanR = new THREE.Group();
  fanR.name = 'SLX_EngineFan_R_Pivot';
  root.add(noseGearPivot, mainGearPivotL, mainGearPivotR, fanL, fanR);

  return {
    scene,
    fuselage,
    mask,
    windshield,
    cockpitInterior,
    wingsGroup,
    strobeMatL,
    strobeMatR,
    noseGearPivot,
  };
}

test('ExteriorLights 同時支援 FX_Airbus_* 與 FX_SLX_* 掛點（各 8 顆光暈）', () => {
  const slx = buildSyntheticStarluxA350Scene();
  const slxLights = new ExteriorLights(slx.scene);
  assert.equal(slxLights.glowCount, 8);
  assert.ok(slx.scene.getObjectByName('FX_SLX_Strobe_L_Glow_strobe'));
  assert.ok(slx.scene.getObjectByName('FX_SLX_TaxiLight_Glow_landing'));
  slxLights.dispose();

  const a320Scene = new THREE.Group();
  for (const name of [
    'FX_Airbus_Nav_L',
    'FX_Airbus_Nav_R',
    'FX_Airbus_Beacon_0',
    'FX_Airbus_Beacon_1',
    'FX_Airbus_TaxiLight',
  ]) {
    const fx = new THREE.Object3D();
    fx.name = name;
    a320Scene.add(fx);
  }
  const a320Lights = new ExteriorLights(a320Scene);
  assert.equal(a320Lights.glowCount, 8);
  a320Lights.dispose();
});

test('bindAirbusModel 識別 STARLUX A350-1000、保留座艙視角內裝並控制頻閃燈與起落架', () => {
  const built = buildSyntheticStarluxA350Scene();
  const model = bindAirbusModel(built.scene, A350_1000_CONFIG);
  assert.equal(built.cockpitInterior.castShadow, false);
  assert.equal(built.fuselage.castShadow, true);

  const physics = createInitialAircraftState(A350_1000_CONFIG);
  physics.onGround = false;
  physics.gearProgress = 0.5;
  physics.actualThrust = 0.8;

  // 座艙視角：scene 與 SLX_A350_Cockpit_Interior 保留顯示，僅隱藏遮擋前方視線的外殼
  model.update({
    dt: 0.016,
    elapsedTime: 0.02,
    physics,
    pilotInput: null,
    telemetry: null,
    timeOfDay: 'day',
    isCockpitView: true,
  });

  assert.equal(built.scene.visible, true);
  assert.equal(built.cockpitInterior.visible, true);
  assert.equal(built.wingsGroup.visible, true);
  assert.equal(built.fuselage.visible, false);
  assert.equal(built.mask.visible, false);
  assert.equal(built.windshield.visible, false);
  assert.ok(Math.abs(built.noseGearPivot.rotation.x) > 0.1);

  const clonedStrobeMesh = built.scene.getObjectByName('SLX_A350_StrobeLight_L') as THREE.Mesh;
  const clonedStrobeMat = clonedStrobeMesh.material as THREE.MeshStandardMaterial;
  assert.ok(clonedStrobeMat.emissiveIntensity > 0, '空中於 0.02s 雙閃時段應點亮頻閃燈');

  // 切換回外部視角與滅燈時段
  model.update({
    dt: 0.016,
    elapsedTime: 0.5,
    physics,
    pilotInput: null,
    telemetry: null,
    timeOfDay: 'day',
    isCockpitView: false,
  });
  assert.equal(built.fuselage.visible, true);
  assert.equal(built.mask.visible, true);
  assert.equal(built.cockpitInterior.visible, true);
  assert.equal(clonedStrobeMat.emissiveIntensity, 0, '非閃爍時段頻閃燈應熄滅');

  model.dispose();
});
