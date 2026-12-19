import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildHudFrame,
  combinerRect,
  createHudFrame,
  hudWeatherLook,
  COMBINER_HALF_V_DEG,
  HUD_CALLOUT_SEC,
  formatHudDistance,
  formatHudEta,
  hudVisibility,
  nextHudMode,
  projectToScreen,
  routeAltitudeM,
  todDistanceM,
  HUD_ROUTE_MAX,
  type HudInput,
  type HudVisibility,
} from './hudMath';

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
    phase: 'cruise',
    altitudeM: 1000,
    aglFt: 3000,
    verticalSpeedFpm: 0,
    elapsedSec: 0,
    approach: null,
    landing: null,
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

const vis = (): HudVisibility => ({ fpv: false, horizon: false, ticks: false, waypoint: false, eta: false, runway: false, route: false, tod: false, glide: false, flare: false });

test('HUD 自動精簡（H2）：地面只留航向；200 呎以下只留進場元素；精簡模式不畫航線框', () => {
  const ground = hudVisibility('full', 'taxi', true, 0, vis());
  assert.deepEqual(
    Object.entries(ground).filter(([, v]) => v).map(([k]) => k).sort(),
    ['horizon', 'ticks'],
  );
  const low = hudVisibility('full', 'final', false, 150, vis());
  assert.equal(low.route || low.waypoint || low.tod, false, '200 呎以下不畫航線框、航點、下降點');
  assert.ok(low.fpv && low.runway && low.glide && low.flare, '200 呎以下保留 FPV、跑道外框、下滑道、拉平');
  const cruiseFull = hudVisibility('full', 'cruise', false, 5000, vis());
  assert.ok(cruiseFull.route && cruiseFull.tod && cruiseFull.eta && !cruiseFull.glide);
  const cruiseCompact = hudVisibility('compact', 'cruise', false, 5000, vis());
  assert.ok(cruiseCompact.waypoint && cruiseCompact.fpv && !cruiseCompact.route && !cruiseCompact.tod && !cruiseCompact.eta);
  const off = hudVisibility('off', 'cruise', false, 5000, vis());
  assert.equal(Object.values(off).some(Boolean), false);
});

test('HUD 航線框（H2）：沿航線每 1.5 km 一框、最多 8 框；高度變化不超過 3°', () => {
  const vp = camera(58);
  const f = buildHudFrame(
    baseInput(vp, { mode: 'full', waypoint: { label: 'WP', x: 0, y: 2000, z: -30000, minFt: 6000, maxFt: null } }),
    createHudFrame(),
  );
  assert.equal(f.route.count, HUD_ROUTE_MAX);
  for (let i = 0; i < f.route.count; i++) {
    const along = 1500 * (i + 1);
    assert.ok(Math.abs(f.route.centers[i * 3]) < 1e-6);
    assert.ok(Math.abs(f.route.centers[i * 3 + 2] + along) < 1e-3);
    const climb = f.route.centers[i * 3 + 1] - 1000;
    assert.ok(climb > 0 && climb <= Math.tan((3 * Math.PI) / 180) * along + 1e-3, `第 ${i + 1} 框爬升 ${climb.toFixed(1)} m 超過 3°`);
  }
  // 航點只在 4 km 外：只有 2 框
  const near = buildHudFrame(
    baseInput(vp, { mode: 'full', waypoint: { label: 'WP', x: 0, y: 1000, z: -4000, minFt: null, maxFt: null } }),
    createHudFrame(),
  );
  assert.equal(near.route.count, 2);
  // 精簡模式不畫
  const compact = buildHudFrame(
    baseInput(vp, { waypoint: { label: 'WP', x: 0, y: 1000, z: -30000, minFt: null, maxFt: null } }),
    createHudFrame(),
  );
  assert.equal(compact.route.count, 0);
});

test('HUD 下降點（H2）：3° 下降剖面；下降點之後航線框依剖面降低', () => {
  const landing = { x: 0, z: -60000, elevationM: 10 };
  const need = todDistanceM(1000, landing);
  assert.ok(Math.abs(need - (990 / Math.tan((3 * Math.PI) / 180) - 300)) < 1e-6);
  // 剖面：離跑道頭 5 km 時高度上限約 10 + tan3°×5300
  assert.ok(Math.abs(routeAltitudeM(1000, 1000, 5000, null, landing) - (10 + Math.tan((3 * Math.PI) / 180) * 5300)) < 1e-6);
  assert.equal(routeAltitudeM(1000, 1000, 50000, null, landing), 1000, '下降點前維持高度');

  const vp = camera(58);
  const f = buildHudFrame(
    baseInput(vp, { mode: 'full', waypoint: { label: '機場', x: 0, y: 10, z: -60000, minFt: null, maxFt: null }, landing }),
    createHudFrame(),
  );
  assert.ok(f.tod.visible);
  assert.ok(Math.abs(f.tod.distanceM - (60000 - need)) < 1e-3);
  assert.ok(f.tod.onScreen, '正前方的下降點應在畫面內');
});

test('HUD 下滑道偏差與拉平（H2）：偏高時菱形往下、偏右時菱形往左；50 呎以下下降中顯示拉平', () => {
  const vp = camera(58);
  const f = buildHudFrame(
    baseInput(vp, { phase: 'final', aglFt: 800, approach: { glideDevDeg: 0.35, locDevDeg: 1.25, distanceM: 4000 } }),
    createHudFrame(),
  );
  assert.ok(f.glide.visible);
  assert.ok(Math.abs(f.glide.gsDots - 1) < 1e-9);
  assert.ok(Math.abs(f.glide.locDots - 1) < 1e-9);
  assert.ok(f.gsRef.visible && f.gsRef.y1 > H / 2, '−3° 參考線在地平線下方');
  const cruise = buildHudFrame(baseInput(vp, { approach: { glideDevDeg: 0, locDevDeg: 0, distanceM: 4000 } }), createHudFrame());
  assert.equal(cruise.glide.visible, false, '巡航階段不顯示下滑道');

  const flare = buildHudFrame(baseInput(vp, { phase: 'final', aglFt: 35, verticalSpeedFpm: -600 }), createHudFrame());
  assert.ok(flare.flare.visible);
  assert.equal(flare.flare.raFt, 35);
  const climbing = buildHudFrame(baseInput(vp, { phase: 'climb', aglFt: 35, verticalSpeedFpm: 900 }), createHudFrame());
  assert.equal(climbing.flare.visible, false, '起飛爬升不顯示拉平');
});

// ---- H3 ----

test('投影鏡範圍：以機頭投影為中心、垂直半角換算像素並夾在畫面內', () => {
  const fov = 60;
  const r = combinerRect(W, H, fov, { x: W / 2, y: H / 2 - 100, inFront: true }, { x: 0, y: 0, w: 0, h: 0 });
  const pxPerTan = H / 2 / Math.tan((fov / 2) * (Math.PI / 180));
  assert.ok(Math.abs(r.h / 2 - Math.tan(COMBINER_HALF_V_DEG * (Math.PI / 180)) * pxPerTan) < 0.01);
  assert.ok(Math.abs(r.y + r.h / 2 - (H / 2 - 100)) < 0.01, '中心應在機頭投影');
  // 機頭在畫面外：仍夾在畫面內；在後方：以畫面中心代替
  const edge = combinerRect(W, H, fov, { x: W / 2, y: -500, inFront: true }, { x: 0, y: 0, w: 0, h: 0 });
  assert.equal(edge.y, 0);
  const back = combinerRect(W, H, fov, { x: 0, y: 0, inFront: false }, { x: 0, y: 0, w: 0, h: 0 });
  assert.ok(Math.abs(back.x + back.w / 2 - W / 2) < 0.01 && Math.abs(back.y + back.h / 2 - H / 2) < 0.01);
});

test('投影鏡裁切：畫面外航點箭頭夾在投影鏡邊上，而非全畫面邊緣', () => {
  const vp = camera(60);
  const clip = { x: 600, y: 250, w: 400, h: 400 };
  const f = buildHudFrame(baseInput(vp, { waypoint: { label: 'X', x: 5000, y: 1000, z: -100, minFt: null, maxFt: null }, clip }), createHudFrame());
  assert.ok(f.clip.active);
  assert.ok(f.waypoint.visible && !f.waypoint.onScreen);
  assert.ok(f.waypoint.x <= clip.x + clip.w && f.waypoint.x >= clip.x, `箭頭 x ${f.waypoint.x} 應在投影鏡內`);
  const full = buildHudFrame(baseInput(vp, { waypoint: { label: 'X', x: 5000, y: 1000, z: -100, minFt: null, maxFt: null } }), createHudFrame());
  assert.ok(!full.clip.active && full.clip.w === W);
});

test('天候亮度：夜間低能見度降亮度、白天霧雨加深描邊', () => {
  const o = { brightness: 0, halo: 0 };
  assert.deepEqual(hudWeatherLook('day', 50000, 0, o), { brightness: 1, halo: 0.85 });
  assert.equal(hudWeatherLook('dusk', 50000, 0, o).brightness, 0.8);
  assert.equal(hudWeatherLook('night', 50000, 0, o).brightness, 0.55);
  assert.ok(Math.abs(hudWeatherLook('night', 500, 0, o).brightness - 0.45) < 1e-9);
  assert.ok(Math.abs(hudWeatherLook('day', 500, 0, o).halo - 1) < 1e-9);
  assert.ok(hudWeatherLook('day', 20000, 0.6, o).halo > 0.9);
});

test('警示閃示：失速優先於超速、HUD 關閉不顯示、4 Hz 閃爍', () => {
  const vp = camera(60);
  const f = createHudFrame();
  buildHudFrame(baseInput(vp, { alerts: { stallWarning: true, overspeed: true } }), f);
  assert.ok(f.alert.visible);
  assert.equal(f.alert.text, '失速');
  buildHudFrame(baseInput(vp, { alerts: { stallWarning: false, overspeed: true } }), f);
  assert.equal(f.alert.text, '超速');
  buildHudFrame(baseInput(vp, { mode: 'off', alerts: { stallWarning: true, overspeed: false } }), f);
  assert.ok(!f.alert.visible);
  const a = buildHudFrame(baseInput(vp, { elapsedSec: 0.1, alerts: { stallWarning: true, overspeed: false } }), createHudFrame()).alert.flash;
  const b = buildHudFrame(baseInput(vp, { elapsedSec: 0.35, alerts: { stallWarning: true, overspeed: false } }), createHudFrame()).alert.flash;
  assert.notEqual(a, b);
});

test('報高同步：報出後 1.5 秒內顯示並淡出，地面不顯示', () => {
  const vp = camera(60);
  const f = createHudFrame();
  buildHudFrame(baseInput(vp, { aglFt: 480, callout: { text: '500', ageSec: 0.2 } }), f);
  assert.ok(f.callout.visible && f.callout.text === '500' && f.callout.alpha === 1);
  buildHudFrame(baseInput(vp, { aglFt: 480, callout: { text: '500', ageSec: HUD_CALLOUT_SEC - 0.25 } }), f);
  assert.ok(f.callout.visible && f.callout.alpha < 0.6);
  buildHudFrame(baseInput(vp, { aglFt: 480, callout: { text: '500', ageSec: HUD_CALLOUT_SEC + 0.1 } }), f);
  assert.ok(!f.callout.visible);
  buildHudFrame(baseInput(vp, { onGround: true, phase: 'rollout', callout: { text: '10', ageSec: 0.1 } }), f);
  assert.ok(!f.callout.visible);
});
