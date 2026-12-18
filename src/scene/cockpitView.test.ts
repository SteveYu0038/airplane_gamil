import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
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
