import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildHudFrame, createHudFrame, formatHudDistance, formatHudEta, nextHudMode, projectToScreen, type HudInput } from './hudMath';

const W = 1600;
const H = 900;

function camera(fov: number, headingDeg = 0, pitchDeg = 0, pos = new THREE.Vector3(0, 1000, 0)) {
  const cam = new THREE.PerspectiveCamera(fov, W / H, 0.35, 100000);
  cam.position.copy(pos);
  cam.rotation.set(pitchDeg * (Math.PI / 180), -headingDeg * (Math.PI / 180), 0, 'YXZ');
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
}

/** 由螢幕座標反推相對畫面中心的水平角（度） */
function screenAngleX(x: number, fov: number): number {
  const tanHalfV = Math.tan((fov / 2) * (Math.PI / 180));
  const tanHalfH = tanHalfV * (W / H);
  return (Math.atan(((x - W / 2) / (W / 2)) * tanHalfH) * 180) / Math.PI;
}

function baseInput(vp: THREE.Matrix4, patch: Partial<HudInput> = {}): HudInput {
  return {
    mode: 'compact',
    width: W,
    height: H,
    viewProj: vp,
    velocity: new THREE.Vector3(0, 0, -100),
    cameraHeadingDeg: 0,
    aircraftX: 0,
    aircraftZ: 0,
    groundSpeedKt: 200,
    onGround: false,
    waypoint: null,
    runwayLabels: [],
    ...patch,
  };
}

test('HUD 投影：FOV 40°～100° 下方向投影的角度誤差 < 0.5°（H1 驗收）', () => {
  for (const fov of [40, 58, 80, 100]) {
    for (const deg of [-25, -10, 0, 5, 18]) {
      const vp = camera(fov);
      const p = projectToScreen(vp, Math.sin((deg * Math.PI) / 180), 0, -Math.cos((deg * Math.PI) / 180), 0, W, H, { x: 0, y: 0, inFront: false });
      assert.ok(p.inFront);
      assert.ok(Math.abs(screenAngleX(p.x, fov) - deg) < 0.5, `FOV ${fov} 角度 ${deg}° 投影誤差過大`);
    }
  }
});

test('HUD 飛行路徑向量：水平直飛在畫面中心；爬升時在地平線上方；地面不顯示', () => {
  const vp = camera(58);
  const f = buildHudFrame(baseInput(vp), createHudFrame());
  assert.ok(f.fpv.visible);
  assert.ok(Math.abs(f.fpv.x - W / 2) < 0.5 && Math.abs(f.fpv.y - H / 2) < 0.5);
  assert.ok(f.horizon.visible);
  assert.ok(Math.abs(f.horizon.y1 - H / 2) < 0.5 && Math.abs(f.horizon.y2 - H / 2) < 0.5, '水平相機時地平線在畫面中線');

  const climb = buildHudFrame(baseInput(vp, { velocity: new THREE.Vector3(0, 10, -100) }), createHudFrame());
  assert.ok(climb.fpv.y < H / 2 - 10, '爬升時 FPV 在中心上方');

  const ground = buildHudFrame(baseInput(vp, { onGround: true }), createHudFrame());
  assert.equal(ground.fpv.visible, false);
});

test('HUD 地平線：相機抬頭時地平線下移、滾轉時傾斜', () => {
  const up = buildHudFrame(baseInput(camera(58, 0, 10)), createHudFrame());
  assert.ok(up.horizon.y1 > H / 2 + 50);
  const cam = new THREE.PerspectiveCamera(58, W / H, 0.35, 100000);
  cam.position.set(0, 1000, 0);
  cam.rotation.set(0, 0, (20 * Math.PI) / 180, 'YXZ');
  cam.updateMatrixWorld(true);
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const rolled = buildHudFrame(baseInput(vp), createHudFrame());
  const ang = (Math.atan2(rolled.horizon.y2 - rolled.horizon.y1, rolled.horizon.x2 - rolled.horizon.x1) * 180) / Math.PI;
  assert.ok(Math.abs(Math.abs(ang) - 20) < 0.5, `地平線傾角 ${ang.toFixed(2)}°`);
});

test('HUD 航點：畫面內顯示位置；在後方或側面時以邊緣箭頭指向正確一側', () => {
  const vp = camera(58);
  const ahead = buildHudFrame(
    baseInput(vp, { waypoint: { label: 'A', x: 0, y: 1000, z: -5000, minFt: null, maxFt: null } }),
    createHudFrame(),
  );
  assert.ok(ahead.waypoint.visible && ahead.waypoint.onScreen);
  assert.ok(Math.abs(ahead.waypoint.x - W / 2) < 1);
  assert.equal(Math.round(ahead.waypoint.distanceM), 5000);
  assert.ok(ahead.waypoint.etaSec !== null && Math.abs(ahead.waypoint.etaSec - 5000 / (200 * 0.514444)) < 0.5);

  const right = buildHudFrame(baseInput(vp, { waypoint: { label: 'R', x: 5000, y: 1000, z: 0, minFt: null, maxFt: null } }), createHudFrame());
  assert.equal(right.waypoint.onScreen, false);
  assert.ok(right.waypoint.x > W - 0.2 * W - 1, `正右方的航點箭頭應在右緣：${right.waypoint.x},${right.waypoint.y}`);

  const behindLeft = buildHudFrame(
    baseInput(vp, { waypoint: { label: 'B', x: -3000, y: 1000, z: 5000, minFt: null, maxFt: null } }),
    createHudFrame(),
  );
  assert.equal(behindLeft.waypoint.onScreen, false);
  assert.ok(behindLeft.waypoint.x < W / 2, '左後方的航點箭頭應在左半邊');
});

test('HUD 模式：關閉時不輸出任何元素；Y 循環切換', () => {
  const f = buildHudFrame(
    baseInput(camera(58), {
      mode: 'off',
      waypoint: { label: 'A', x: 0, y: 1000, z: -5000, minFt: null, maxFt: null },
      runwayLabels: [{ runway: '36', x: 0, y: 0, z: -3000 }],
    }),
    createHudFrame(),
  );
  assert.equal(f.fpv.visible || f.horizon.visible || f.waypoint.visible || f.runwayLabels[0].visible, false);
  assert.equal(nextHudMode('off'), 'compact');
  assert.equal(nextHudMode('compact'), 'full');
  assert.equal(nextHudMode('full'), 'off');
  const full = buildHudFrame(baseInput(camera(58), { mode: 'full' }), createHudFrame());
  assert.ok(full.ticks.some((t) => t.visible && t.deg === 0), '完整模式在正前方有 0° 航向刻度');
});

test('HUD 文字格式', () => {
  assert.equal(formatHudDistance(850), '850 m');
  assert.equal(formatHudDistance(4321), '4.3 km');
  assert.equal(formatHudDistance(38200), '38 km');
  assert.equal(formatHudEta(null), '--:--');
  assert.equal(formatHudEta(125), '2:05');
});
