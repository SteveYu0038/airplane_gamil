import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CameraShake, rumbleIntensity, touchdownImpulse, type ShakeFrame } from './cameraShake';
import { ParticleEffects } from './particleEffects';
import { beaconFlash, exteriorLightState, ExteriorLights, strobeFlash, type LightPhaseInput } from './exteriorLights';
import { FlightFeedback } from './flightFeedback';
import { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import { createInitialAircraftState } from '../sim/flightPhysics';
import { parseSettings } from '../game/settings';

const frame = (over: Partial<ShakeFrame>): ShakeFrame => ({
  dt: 1 / 60,
  onGround: true,
  onRunway: true,
  groundSpeedMs: 0,
  buffeting: false,
  n1Ratio: 0,
  ...over,
});

/** 跑一段時間，回傳震動角度與位移的最大值 */
function peak(shake: CameraShake, seconds: number, f: Partial<ShakeFrame>): { angle: number; dy: number } {
  let angle = 0;
  let dy = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    const o = shake.update(frame(f));
    angle = Math.max(angle, Math.abs(o.pitch), Math.abs(o.roll), Math.abs(o.yaw));
    dy = Math.max(dy, Math.abs(o.dy));
  }
  return { angle, dy };
}

// ---------------------------------------------------------------------------
// 鏡頭震動
// ---------------------------------------------------------------------------

test('鏡頭震動：停住或空中沒有滾行震動；越快越強；草地比鋪面強', () => {
  assert.equal(rumbleIntensity(true, 0, true), 0);
  assert.equal(rumbleIntensity(false, 70, true), 0);
  assert.ok(rumbleIntensity(true, 20, true) < rumbleIntensity(true, 60, true));
  assert.ok(rumbleIntensity(true, 20, false) > rumbleIntensity(true, 20, true));
  const still = peak(new CameraShake(), 2, { groundSpeedMs: 0 });
  assert.equal(still.angle, 0);
  const fast = peak(new CameraShake(), 2, { groundSpeedMs: 70 });
  assert.ok(fast.angle > 0 && fast.angle < 0.5 * (Math.PI / 180), `滾行角度 ${fast.angle}`);
});

test('鏡頭震動：接地衝擊隨下沉率增強並在 1 秒多內衰減；關閉時完全沒有', () => {
  assert.ok(touchdownImpulse(150) < touchdownImpulse(600));
  assert.equal(touchdownImpulse(5000), 1);
  const soft = new CameraShake();
  soft.trigger(touchdownImpulse(150));
  const hard = new CameraShake();
  hard.trigger(touchdownImpulse(700));
  const a = peak(soft, 0.3, { onGround: false });
  const b = peak(hard, 0.3, { onGround: false });
  assert.ok(b.dy > a.dy * 2, `輕 ${a.dy} 重 ${b.dy}`);
  const after = peak(hard, 0.5, { onGround: false });
  peak(hard, 1.5, { onGround: false });
  const settled = peak(hard, 0.2, { onGround: false });
  assert.ok(settled.dy < after.dy * 0.05, '衝擊應衰減');

  const off = new CameraShake();
  off.enabled = false;
  off.trigger(1);
  const none = peak(off, 1, { groundSpeedMs: 70, buffeting: true });
  assert.equal(none.angle + none.dy, 0);
});

test('鏡頭震動：失速抖振有感；設定欄位損毀時預設開啟', () => {
  const b = peak(new CameraShake(), 1, { onGround: false, buffeting: true });
  assert.ok(b.angle > 0.1 * (Math.PI / 180));
  assert.equal(parseSettings({ cameraShake: 'x' }).cameraShake, true);
  assert.equal(parseSettings({ cameraShake: false }).cameraShake, false);
});

// ---------------------------------------------------------------------------
// 粒子
// ---------------------------------------------------------------------------

test('粒子：發射後存活、隨壽命消失；容量用完時循環覆蓋，不會增加', () => {
  const fx = new ParticleEffects(64);
  const wind = new THREE.Vector3(5, 0, 0);
  fx.emit('tireSmoke', { count: 20, position: new THREE.Vector3(0, 0, 0) });
  fx.update(1 / 60, wind, 600);
  assert.equal(fx.activeCount, 20);
  assert.equal(fx.points.visible, true);
  fx.emit('splash', { count: 200, position: new THREE.Vector3(0, 0, 0), velocity: new THREE.Vector3(0, 10, 0) });
  assert.equal(fx.activeCount, 64);
  for (let i = 0; i < 60 * 10; i++) fx.update(1 / 60, wind, 600);
  assert.equal(fx.activeCount, 0);
  assert.equal(fx.points.visible, false);
});

test('粒子：煙被風帶走、水花受重力落下', () => {
  const smoke = new ParticleEffects(8);
  smoke.emit('tireSmoke', { count: 1, position: new THREE.Vector3(0, 0, 0), spread: 0, jitter: 0 });
  for (let i = 0; i < 120; i++) smoke.update(1 / 60, new THREE.Vector3(8, 0, 0), 600);
  const pos = smoke.points.geometry.attributes.position.array as Float32Array;
  assert.ok(pos[0] > 4, `煙應順風飄移 ${pos[0]}`);

  const splash = new ParticleEffects(8);
  splash.emit('splash', { count: 1, position: new THREE.Vector3(0, 0, 0), spread: 0, jitter: 0, velocity: new THREE.Vector3(0, 10, 0) });
  let maxY = 0;
  for (let i = 0; i < 100; i++) {
    splash.update(1 / 60, new THREE.Vector3(), 600);
    maxY = Math.max(maxY, (splash.points.geometry.attributes.position.array as Float32Array)[1]);
  }
  const y = (splash.points.geometry.attributes.position.array as Float32Array)[1];
  assert.ok(maxY > 3 && y < maxY, `水花最高 ${maxY.toFixed(1)} m，之後落下到 ${y.toFixed(1)} m`);
});

test('回饋總管：接地噴輪胎煙、撞擊冒煙、墜海水花；重置清空', () => {
  const bus = new EventBus<GameEvent>();
  const scene = new THREE.Scene();
  const fb = new FlightFeedback(bus, scene);
  const physics = createInitialAircraftState();
  const f = {
    dt: 1 / 60,
    physics,
    onRunway: true,
    rootPosition: new THREE.Vector3(),
    rootQuaternion: new THREE.Quaternion(),
    pixelScale: 600,
  };
  const wind = new THREE.Vector3();
  fb.update(f, wind);
  bus.emit({ type: 'touchdown', sinkRateFpm: 300, hard: false, onRunway: true, airspeedKnots: 135 });
  fb.update(f, wind);
  assert.ok(fb.particles.activeCount >= 40, `輪胎煙 ${fb.particles.activeCount}`);

  bus.emit({ type: 'reset' });
  assert.equal(fb.particles.activeCount, 0);

  physics.crashed = true;
  bus.emit({ type: 'crash', reason: '結構觸地（nose_cone）' });
  for (let i = 0; i < 120; i++) fb.update(f, wind);
  const landCount = fb.particles.activeCount;
  assert.ok(landCount > 100, `撞擊粒子 ${landCount}`);

  bus.emit({ type: 'reset' });
  bus.emit({ type: 'crash', reason: '墜海' });
  fb.update(f, wind);
  assert.ok(fb.particles.activeCount > 100, '墜海水花');
  fb.dispose();
  assert.equal(scene.children.length, 0);
});

// ---------------------------------------------------------------------------
// 機外燈光
// ---------------------------------------------------------------------------

const phase = (over: Partial<LightPhaseInput>): LightPhaseInput => ({
  onGround: true,
  onRunway: true,
  groundSpeedKnots: 0,
  throttle: 0,
  gearProgress: 1,
  altitudeFeet: 30,
  ...over,
});

test('機外燈光：停機只開導航與防撞燈；滑行開滑行燈；起飛滾行開頻閃與著陸燈', () => {
  const parked = exteriorLightState(phase({}));
  assert.deepEqual(parked, { nav: true, beacon: true, strobe: false, landing: false, taxi: false, logo: false, wing: false });
  const taxi = exteriorLightState(phase({ groundSpeedKnots: 15, onRunway: false }));
  assert.equal(taxi.taxi, true);
  assert.equal(taxi.strobe, false);
  const takeoff = exteriorLightState(phase({ throttle: 0.9, groundSpeedKnots: 20 }));
  assert.equal(takeoff.strobe, true);
  assert.equal(takeoff.landing, true);
});

test('機外燈光：空中收輪關著陸燈、頻閃保持；10,000 ft 以上不開著陸燈', () => {
  const climb = exteriorLightState(phase({ onGround: false, onRunway: false, gearProgress: 0, altitudeFeet: 3000 }));
  assert.equal(climb.landing, false);
  assert.equal(climb.strobe, true);
  const approach = exteriorLightState(phase({ onGround: false, onRunway: false, gearProgress: 1, altitudeFeet: 2000 }));
  assert.equal(approach.landing, true);
  const high = exteriorLightState(phase({ onGround: false, onRunway: false, gearProgress: 1, altitudeFeet: 12000 }));
  assert.equal(high.landing, false);
});

test('機外燈光：防撞燈約每秒一閃、頻閃雙閃；光暈掛在 FX_* 掛點上', () => {
  let beaconOn = 0;
  let strobeEdges = 0;
  let prev = false;
  for (let i = 0; i < 1200; i++) {
    const t = i / 100; // 12 秒
    if (beaconFlash(t)) beaconOn++;
    const s = strobeFlash(t);
    if (s && !prev) strobeEdges++;
    prev = s;
  }
  assert.ok(beaconOn > 100 && beaconOn < 150, `防撞燈亮 ${beaconOn}/1200`);
  assert.equal(strobeEdges, 20, '12 秒內 10 次雙閃');

  const root = new THREE.Group();
  for (const n of ['FX_Airbus_Nav_L', 'FX_Airbus_Nav_R', 'FX_Airbus_Beacon_0', 'FX_Airbus_Beacon_1', 'FX_Airbus_TaxiLight']) {
    const o = new THREE.Object3D();
    o.name = n;
    root.add(o);
  }
  const lights = new ExteriorLights(root);
  assert.equal(lights.glowCount, 8);
  lights.update(0.02, phase({ onGround: false, onRunway: false, gearProgress: 0, altitudeFeet: 3000 }), true);
  const navL = root.getObjectByName('FX_Airbus_Nav_L')!;
  const visible = navL.children.filter((c) => c.visible).map((c) => c.name);
  assert.ok(visible.some((n) => n.endsWith('_nav')) && visible.some((n) => n.endsWith('_strobe')), visible.join(','));
  lights.dispose();
  assert.equal(navL.children.length, 0);
  // 找不到掛點（程式生成的備用機型）時不出錯
  assert.equal(new ExteriorLights(new THREE.Group()).glowCount, 0);
});
