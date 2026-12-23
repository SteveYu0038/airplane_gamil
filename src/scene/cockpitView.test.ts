import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readGlbPoints } from './glbTestPoints';
import { CameraRig, COCKPIT_VIEW, cockpitVerticalFov, type CameraTargetPose } from './cameraRig';
import { PHYSICS_CONSTANTS } from '../sim/flightPhysics';

const DEG = Math.PI / 180;

test('駕駛艙視野：16:9 時水平視角等於設定值，垂直視角在合理範圍', () => {
  const v = cockpitVerticalFov(COCKPIT_VIEW.hFovDeg, 16 / 9);
  const h = (2 * Math.atan(Math.tan((v * DEG) / 2) * (16 / 9))) / DEG;
  assert.ok(Math.abs(h - COCKPIT_VIEW.hFovDeg) < 0.01, `水平視角 ${h}`);
  assert.ok(v > 40 && v < 55, `垂直視角 ${v}`);
  // 直立視窗不會超過上限、超寬螢幕不會低於下限
  assert.equal(cockpitVerticalFov(COCKPIT_VIEW.hFovDeg, 0.5), COCKPIT_VIEW.vFovMaxDeg);
  assert.equal(cockpitVerticalFov(COCKPIT_VIEW.hFovDeg, 5), COCKPIT_VIEW.vFovMinDeg);
});

test('座艙 v11：機長眼位看出去前窗下緣至少在水平線下 10°、上緣在水平線上 10° 以上', () => {
  const eye = PHYSICS_CONSTANTS.pilotEye;
  const eyeY = eye[1] + COCKPIT_VIEW.eyeOffset[1];
  const eyeZ = eye[2] + COCKPIT_VIEW.eyeOffset[2];
  // v11 模型量測（tools/blender/build_a320_cockpit_v11.py 回寫）：前窗下緣 (y 4.30, z −15.70)、上緣 (y 5.00, z −14.93)
  const below = Math.atan2(eyeY - 4.3, eyeZ - -15.7) / DEG;
  const above = Math.atan2(5.0 - eyeY, eyeZ - -14.93) / DEG;
  assert.ok(below >= 10, `下緣只在水平線下 ${below.toFixed(1)}°`);
  assert.ok(above >= 10, `上緣只在水平線上 ${above.toFixed(1)}°`);
  // 遮光罩前緣上緣（y 4.43, z −14.73）不得擋住前窗下緣的視線
  const glare = Math.atan2(eyeY - 4.43, eyeZ - -14.73) / DEG;
  assert.ok(glare > below, `遮光罩 ${glare.toFixed(1)}° 擋住前窗下緣 ${below.toFixed(1)}°`);
});

test('駕駛艙環視：拖曳轉頭、放開後回正，切換視角重置', () => {
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.35, 1000);
  const rig = new CameraRig(camera);
  rig.mode = 'cockpit';
  const pose: CameraTargetPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), rootPosition: new THREE.Vector3() };
  const forward = () => new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  for (let i = 0; i < 60; i++) rig.update(1 / 30, pose, 0);
  const f0 = forward();
  // 預設視線略向下、朝機頭
  assert.ok(f0.z < -0.95 && f0.y < 0, `預設視線 ${f0.toArray()}`);

  rig.beginCockpitLook(500, 300);
  assert.ok(rig.dragCockpitLook(300, 300)); // 往左拖 200 px → 往左看
  for (let i = 0; i < 60; i++) rig.update(1 / 30, pose, 0);
  assert.ok(forward().x < -0.5, `應轉向左側，實際 ${forward().toArray()}`);

  rig.endCockpitLook();
  for (let i = 0; i < 120; i++) rig.update(1 / 30, pose, 0);
  assert.ok(forward().distanceTo(f0) < 0.01, '放開後應回到正前方');

  rig.zoomOrbit(1000);
  assert.ok(rig.cockpitFovDeg > COCKPIT_VIEW.hFovDeg);
  rig.resetCockpitView();
  assert.equal(rig.cockpitFovDeg, COCKPIT_VIEW.hFovDeg);
});

test('駕駛艙環視：往上可越過頭頂看到 A350 頂板，畫面上方朝機尾', async () => {
  const { A350_1000_CONFIG } = await import('../sim/aircraftConfig');
  const camera = new THREE.PerspectiveCamera(cockpitVerticalFov(COCKPIT_VIEW.hFovDeg, 16 / 9), 16 / 9, 0.05, 1000);
  const rig = new CameraRig(camera);
  rig.mode = 'cockpit';
  rig.setAircraftView(A350_1000_CONFIG.pilotEye, { chaseDist: 60, chaseHeight: 12, chaseLookAhead: 20, orbitMin: 30, orbitMax: 200, orbitRadius: 80 });
  const pose: CameraTargetPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), rootPosition: new THREE.Vector3() };
  rig.beginCockpitLook(640, 360);
  rig.dragCockpitLook(640, 360 - 4000); // 往上拖到底 → 抬頭到上限
  for (let i = 0; i < 90; i++) rig.update(1 / 30, pose, 0);
  camera.updateMatrixWorld();
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const elevation = Math.atan2(forward.y, -forward.z) / DEG;
  assert.ok(Math.abs(elevation - (COCKPIT_VIEW.pitchUpLimitDeg - COCKPIT_VIEW.lookDownDeg)) < 1, `仰角 ${elevation}`);
  assert.ok(up.z > 0.5, `畫面上方應朝機尾（+Z），實際 ${up.toArray()}`);
  // 頂板面中心（v08 模型：Blender (0, 31.25, 6.45) → 根物件 (0, 6.45, −31.25)）要落在畫面內
  const center = new THREE.Vector3(0, 6.45, -31.25).project(camera);
  assert.ok(Math.abs(center.x) < 0.9 && Math.abs(center.y) < 0.9 && center.z < 1, `頂板中心投影 ${center.toArray()}`);
  // 越過頭頂後往右拖仍是往右看：頂板（在機長右側）往畫面中央移動
  rig.dragCockpitLook(640 + 150, 360 - 4000);
  for (let i = 0; i < 90; i++) rig.update(1 / 30, pose, 0);
  camera.updateMatrixWorld();
  const after = new THREE.Vector3(0, 6.45, -31.25).project(camera);
  assert.ok(Math.abs(after.x) < Math.abs(center.x), `往右拖後頂板應往中央移動：${center.x} → ${after.x}`);
});

test('A350 機長眼位：預設視線看得到完整的 PFD 與 ND，轉頭往後不會碰到頭枕', async () => {
  const { A350_1000_CONFIG } = await import('../sim/aircraftConfig');
  const read = await readGlbPoints('public/models/airbus_a350_1000.glb');
  const camera = new THREE.PerspectiveCamera(cockpitVerticalFov(COCKPIT_VIEW.hFovDeg, 16 / 9), 16 / 9, 0.05, 1000);
  const rig = new CameraRig(camera);
  rig.mode = 'cockpit';
  rig.setAircraftView(A350_1000_CONFIG.pilotEye, { chaseDist: 60, chaseHeight: 12, chaseLookAhead: 20, orbitMin: 30, orbitMax: 200, orbitRadius: 80 });
  const pose: CameraTargetPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), rootPosition: new THREE.Vector3() };
  for (let i = 0; i < 90; i++) rig.update(1 / 30, pose, 0);
  camera.updateMatrixWorld();
  for (const name of ['PFD_L', 'ND_L']) {
    for (const p of read(`SLX_A350_Cockpit_${name}`)) {
      const v = new THREE.Vector3(...p).project(camera);
      assert.ok(v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1, `${name} 超出畫面：${v.toArray().map((n) => n.toFixed(2))}`);
    }
  }
  const seat = read('SLX_A350_Cockpit_Seat_L').filter((p) => p[1] > 5.4);
  for (const dir of [-1, 1]) {
    rig.beginCockpitLook(640, 360);
    rig.dragCockpitLook(640 + dir * 4000, 360);
    for (let i = 0; i < 90; i++) rig.update(1 / 30, pose, 0);
    const gap = Math.min(...seat.map((p) => camera.position.distanceTo(new THREE.Vector3(...p))));
    assert.ok(gap > 0.1, `轉頭到底時眼睛距頭枕 ${gap.toFixed(3)} m`);
  }
});
