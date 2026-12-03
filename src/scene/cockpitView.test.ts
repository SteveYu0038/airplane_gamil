import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CameraRig, COCKPIT_VIEW, cockpitVerticalFov, type CameraTargetPose } from './cameraRig';
import { applyCockpitWindowWarp, COCKPIT_WINDOW_WARP_KNOTS, warpCockpitHeight } from './cockpitWindowWarp';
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

test('前窗修正：高度重映射單調遞增、節點對應正確、範圍外不變', () => {
  for (const [from, to] of COCKPIT_WINDOW_WARP_KNOTS) assert.ok(Math.abs(warpCockpitHeight(from) - to) < 1e-9);
  assert.equal(warpCockpitHeight(2.0), 2.0);
  assert.equal(warpCockpitHeight(6.0), 6.0);
  let prev = -Infinity;
  for (let y = 3.5; y <= 5.8; y += 0.01) {
    const w = warpCockpitHeight(y);
    assert.ok(w > prev, `y=${y.toFixed(2)} 非單調`);
    prev = w;
  }
});

test('前窗修正：機長眼位看出去前窗下緣至少在水平線下 10°', () => {
  const eye = PHYSICS_CONSTANTS.pilotEye;
  const eyeY = eye[1] + COCKPIT_VIEW.eyeOffset[1];
  const eyeZ = eye[2] + COCKPIT_VIEW.eyeOffset[2];
  // 模型量測：機長正前方前窗下緣 (y 4.58, z −15.70)、上緣 (y 4.90, z −14.93)
  const below = Math.atan2(eyeY - warpCockpitHeight(4.58), eyeZ - -15.7) / DEG;
  const above = Math.atan2(warpCockpitHeight(4.9) - eyeY, eyeZ - -14.93) / DEG;
  assert.ok(below >= 10, `下緣只在水平線下 ${below.toFixed(1)}°`);
  assert.ok(above >= 10, `上緣只在水平線上 ${above.toFixed(1)}°`);
});

test('前窗修正：只改指定座艙網格，不改其他物件', () => {
  const root = new THREE.Group();
  const mk = (name: string) => {
    const m = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 4.58, -15.7, 0, 4.9, -14.9, 0, 3.0, -15], 3)));
    m.name = name;
    root.add(m);
    return m;
  };
  const shell = mk('Airbus_Cockpit_Shell');
  const other = mk('Airbus_Fuselage');
  assert.equal(applyCockpitWindowWarp(root), 1);
  const ys = (m: THREE.Mesh) => Array.from({ length: 3 }, (_, i) => m.geometry.getAttribute('position').getY(i));
  assert.deepEqual(ys(shell).map((y) => +y.toFixed(3)), [4.3, 5.0, 3.0]);
  assert.deepEqual(ys(other).map((y) => +y.toFixed(3)), [4.58, 4.9, 3.0]);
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
