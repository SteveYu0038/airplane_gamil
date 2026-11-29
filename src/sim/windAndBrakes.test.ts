import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  cycleAutobrake,
  FIXED_TIME_STEP,
  FLAP_PROFILES,
  setWeather,
  stepFlightPhysics,
  type AircraftPhysicsState,
  type FlightControlInput,
} from './flightPhysics';
import {
  CALM_WEATHER,
  createWindState,
  parseWeather,
  snapMeanWind,
  stepWind,
  turbulenceScales,
  windDirectionWorld,
  windProfileFactor,
  type WeatherSettings,
} from './wind';
import { FixedStepAccumulator } from './fixedStep';
import { detectFlightEvents } from './flightEvents';
import { FlightInputController, KEYBOARD_ACTIONS } from '../scene/flightInput';
import { parseSettings } from '../game/settings';

const DT = FIXED_TIME_STEP;
const KT = 0.514444;

function neutral(): FlightControlInput {
  return { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false };
}

function run(s: AircraftPhysicsState, seconds: number, control: (input: FlightControlInput) => void = () => {}): void {
  const input = neutral();
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n && !s.crashed; i++) {
    control(input);
    stepFlightPhysics(s, input, DT);
  }
}

function weather(over: Partial<WeatherSettings>): WeatherSettings {
  return { ...CALM_WEATHER, ...over };
}

/** 空中、乾淨外型、配平中的狀態 */
function airborne(): AircraftPhysicsState {
  const s = createInitialAircraftState();
  s.position.set(0, 1500, 1500);
  s.velocity.set(0, 0, -110);
  s.quaternion.setFromEuler(new THREE.Euler(2 * THREE.MathUtils.DEG2RAD, 0, 0, 'YXZ'));
  s.flaps = 0;
  s.controls.flapDeg = FLAP_PROFILES[0].deflectionDeg;
  s.gearDeployed = false;
  s.gearProgress = 0;
  s.onGround = false;
  s.parkingBrake = false;
  s.throttle = 0.55;
  s.actualThrust = 0.55;
  return s;
}

/** 已在跑道上、油門慢車、以指定地速朝北滾行（落地滾行或中止起飛的情境） */
function rolling(speedKt: number): AircraftPhysicsState {
  const s = createInitialAircraftState();
  run(s, 1); // 先讓起落架壓縮穩定
  s.parkingBrake = false;
  s.flaps = 3;
  s.controls.flapDeg = FLAP_PROFILES[3].deflectionDeg;
  s.velocity.set(0, 0, -speedKt * KT);
  return s;
}

const groundSpeed = (s: AircraftPhysicsState) => Math.hypot(s.velocity.x, s.velocity.z);

// ---------------------------------------------------------------------------
// 風場模型
// ---------------------------------------------------------------------------

test('風向：北風吹向南（+Z）、東風吹向西（−X）；風速隨高度增加，1,000 m 以上不變', () => {
  const v = new THREE.Vector3();
  windDirectionWorld(0, v);
  assert.ok(Math.abs(v.x) < 1e-9 && Math.abs(v.z - 1) < 1e-9);
  windDirectionWorld(90, v);
  assert.ok(Math.abs(v.x + 1) < 1e-9 && Math.abs(v.z) < 1e-9);
  assert.ok(Math.abs(windProfileFactor(10) - 1) < 1e-9);
  assert.ok(windProfileFactor(2) < 1 && windProfileFactor(300) > 1.5);
  assert.equal(windProfileFactor(1000), windProfileFactor(5000));
});

test('亂流強度：無亂流為 0；中度大於輕度；低空垂直強度 = 0.1 × W20', () => {
  assert.equal(turbulenceScales('none', 300).sigmaW, 0);
  const light = turbulenceScales('light', 100);
  const moderate = turbulenceScales('moderate', 100);
  assert.ok(moderate.sigmaU > light.sigmaU && moderate.sigmaW > light.sigmaW);
  assert.ok(Math.abs(light.sigmaW - 0.1 * 15 * KT) < 1e-9);
  // 1,000～2,000 ft 之間連續
  const a = turbulenceScales('light', 1499 * 0.3048).sigmaU;
  const b = turbulenceScales('light', 1501 * 0.3048).sigmaU;
  assert.ok(Math.abs(a - b) < 0.01);
});

test('亂流統計：長時間取樣的標準差接近模型 σ', () => {
  const ws = createWindState(7);
  const w = weather({ turbulence: 'moderate' });
  const out = new THREE.Vector3();
  const h = 900; // 約 2,950 ft，取高空固定值 σ = 3 m/s
  let sum = 0;
  let sumSq = 0;
  const n = 120 * 600;
  for (let i = 0; i < n; i++) {
    stepWind(ws, w, h, 120, DT, out);
    sum += out.y;
    sumSq += out.y * out.y;
  }
  const mean = sum / n;
  const std = Math.sqrt(sumSq / n - mean * mean);
  assert.ok(Math.abs(std - 3) < 0.6, `σw ${std.toFixed(2)}`);
});

test('陣風：只在設定陣風時出現，且不超過平均風＋陣風增量', () => {
  const ws = createWindState(3);
  const out = new THREE.Vector3();
  const w = weather({ windFromDeg: 0, windSpeedKt: 10, gustKt: 15 });
  snapMeanWind(ws, w);
  let maxSpeed = 0;
  let minSpeed = Infinity;
  for (let i = 0; i < 120 * 120; i++) {
    stepWind(ws, w, 10, 60, DT, out);
    maxSpeed = Math.max(maxSpeed, out.length());
    minSpeed = Math.min(minSpeed, out.length());
  }
  assert.ok(maxSpeed > 10 * KT * 1.2, `最大 ${maxSpeed / KT} kt`);
  assert.ok(maxSpeed <= 25 * KT + 1e-6);
  assert.ok(Math.abs(minSpeed - 10 * KT) < 1e-6);
});

test('天氣設定：超出範圍夾住、風向換算到 0..359、損毀時回到無風', () => {
  const w = parseWeather({ windFromDeg: -10, windSpeedKt: 99, gustKt: -3, turbulence: 'extreme' });
  assert.equal(w.windFromDeg, 350);
  assert.equal(w.windSpeedKt, 40);
  assert.equal(w.gustKt, 0);
  assert.equal(w.turbulence, 'none');
  assert.deepEqual(parseWeather('broken'), { ...CALM_WEATHER });
  assert.deepEqual(parseSettings({ weather: { windSpeedKt: 12 } }).weather, { ...CALM_WEATHER, windSpeedKt: 12 });
});

// ---------------------------------------------------------------------------
// 風與飛機
// ---------------------------------------------------------------------------

test('停機煞車下 25 kt 正側風：不滑動、不墜毀，指示空速約等於風速', () => {
  const s = createInitialAircraftState();
  setWeather(s, weather({ windFromDeg: 90, windSpeedKt: 25 }), true);
  const p0 = s.position.clone();
  run(s, 15);
  const tel = computeFlightTelemetry(s);
  assert.equal(s.crashed, false);
  assert.ok(s.position.distanceTo(p0) < 0.5, `位移 ${s.position.distanceTo(p0)}`);
  assert.ok(tel.airspeedKnots > 15 && tel.airspeedKnots < 30, `IAS ${tel.airspeedKnots}`);
  assert.ok(Math.abs(tel.windFromDeg - 90) < 1 && Math.abs(tel.windSpeedKt - 25) < 6, `風 ${tel.windFromDeg}/${tel.windSpeedKt}`);
  assert.equal(s.controls.spoiler, 0, '靜止時地面擾流板不應因強風展開');
});

test('空中正側風：與氣團同行時航跡隨風偏移、機頭不變、無側滑', () => {
  const windy = airborne();
  const w = weather({ windFromDeg: 90, windSpeedKt: 30 }); // 東風 → 往西（−X）吹
  setWeather(windy, w, true);
  // 飛機原本就在這個氣團中飛行：地速 = 空速 + 風速
  const windAloft = 30 * KT * windProfileFactor(1500);
  windy.velocity.x -= windAloft;
  const x0 = windy.position.x;
  run(windy, 40);
  assert.equal(windy.crashed, false);
  const drift = windy.position.x - x0;
  assert.ok(Math.abs(drift + windAloft * 40) < 0.1 * windAloft * 40, `向西偏移 ${drift.toFixed(0)} m（預期約 ${(-windAloft * 40).toFixed(0)} m）`);
  const tel = computeFlightTelemetry(windy);
  const hdg = tel.headingDeg > 180 ? tel.headingDeg - 360 : tel.headingDeg;
  assert.ok(Math.abs(hdg) < 2, `航向 ${tel.headingDeg.toFixed(1)}°`);
  assert.ok(Math.abs(windy.sideslipDeg) < 1, `側滑 ${windy.sideslipDeg.toFixed(2)}°`);
});

test('飛行中改變風：平均風約 8 秒過渡，空速不會瞬間跳變；機頭順風向轉（風標效應）', () => {
  const s = airborne();
  run(s, 1);
  let maxJump = 0;
  let prevIas = s.indicatedAirspeed / KT;
  setWeather(s, weather({ windFromDeg: 90, windSpeedKt: 20 }));
  run(s, 30, () => {
    const ias = s.indicatedAirspeed / KT;
    maxJump = Math.max(maxJump, Math.abs(ias - prevIas));
    prevIas = ias;
  });
  assert.ok(maxJump < 0.5, `單步空速變化 ${maxJump.toFixed(3)} kt`);
  const hdg = computeFlightTelemetry(s).headingDeg;
  assert.ok(hdg > 1 && hdg < 20, `機頭應轉向東（迎風）${hdg.toFixed(1)}°`);
  assert.equal(s.crashed, false);
  const ws = createWindState();
  snapMeanWind(ws, weather({ windFromDeg: 0, windSpeedKt: 10 }));
  assert.ok(Math.abs(ws.meanZ - 10 * KT) < 1e-9);
});

test('亂流可重現：同一種子兩次飛行完全相同，不同種子則不同', () => {
  const make = (seed: number) => {
    const s = airborne();
    s.wind = createWindState(seed);
    setWeather(s, weather({ windFromDeg: 240, windSpeedKt: 15, gustKt: 10, turbulence: 'moderate' }), true);
    run(s, 20);
    return s;
  };
  const a = make(11);
  const b = make(11);
  const c = make(12);
  assert.deepEqual(a.position.toArray(), b.position.toArray());
  assert.deepEqual(a.quaternion.toArray(), b.quaternion.toArray());
  assert.notDeepEqual(a.position.toArray(), c.position.toArray());
  assert.equal(a.crashed, false);
});

// ---------------------------------------------------------------------------
// 固定步長與幀率無關
// ---------------------------------------------------------------------------

test('固定步長累加器：1/30 s 幀長的浮點誤差不會讓步數忽多忽少', () => {
  const acc = new FixedStepAccumulator(1 / 120);
  const counts = new Set<number>();
  for (let i = 0; i < 300; i++) counts.add(acc.run(1 / 30, () => {}));
  assert.deepEqual([...counts], [4]);
  const capped = new FixedStepAccumulator(1 / 120, 40);
  assert.equal(capped.run(10, () => {}), 40);
  assert.equal(capped.alpha, 0, '超過上限時丟棄剩餘時間');
});

test('幀率無關：30／60／120 fps 重播同一段操作，軌跡完全一致（含亂流）', () => {
  // 操作腳本以 1/30 s 為單位變化，讓三種幀率看到相同的輸入序列
  const script = (k: number, input: FlightControlInput) => {
    input.pitch = Math.sin(k * 0.05) * 0.3;
    input.roll = k % 90 < 45 ? 0.4 : -0.4;
    input.yaw = 0;
    input.throttleDelta = k % 120 < 60 ? 0.5 : -0.5;
  };
  const replay = (fps: number) => {
    const s = airborne();
    setWeather(s, weather({ windFromDeg: 200, windSpeedKt: 18, gustKt: 8, turbulence: 'light' }));
    const acc = new FixedStepAccumulator(FIXED_TIME_STEP);
    const input = neutral();
    for (let frame = 0; frame < fps * 20; frame++) {
      // 以整數運算取 1/30 s 區段，避免累加時間的浮點誤差
      script(Math.floor((frame * 30) / fps), input);
      acc.run(1 / fps, () => stepFlightPhysics(s, input, FIXED_TIME_STEP));
    }
    return s;
  };
  const a = replay(30);
  const b = replay(60);
  const c = replay(120);
  assert.equal(a.crashed, false);
  assert.deepEqual(b.position.toArray(), a.position.toArray());
  assert.deepEqual(c.position.toArray(), a.position.toArray());
  assert.deepEqual(c.quaternion.toArray(), a.quaternion.toArray());
});

// ---------------------------------------------------------------------------
// 反推力
// ---------------------------------------------------------------------------

test('反推力：地面慢車按住 Q 約 2 秒展開，縮短滾行距離；放開後收回', () => {
  const stopDistance = (reverse: boolean) => {
    const s = rolling(130);
    const z0 = s.position.z;
    let deployedAt: number | null = null;
    let t = 0;
    run(s, 60, (input) => {
      input.reverse = reverse && groundSpeed(s) > 60 * KT;
      t += DT;
      if (deployedAt === null && s.reverserPosition >= 0.98) deployedAt = t;
      if (groundSpeed(s) < 40 * KT) input.brake = true;
    });
    return { dist: z0 - s.position.z, deployedAt, s };
  };
  const plain = stopDistance(false);
  const rev = stopDistance(true);
  assert.ok(rev.deployedAt !== null && rev.deployedAt > 1.5 && rev.deployedAt < 2.6, `展開時間 ${rev.deployedAt}`);
  assert.ok(rev.dist < plain.dist - 150, `反推 ${rev.dist.toFixed(0)} m／無反推 ${plain.dist.toFixed(0)} m`);
  assert.equal(rev.s.reverserPosition, 0, '放開後應收回');
  assert.equal(rev.s.crashed, false);
});

test('反推力：空中或油門高於慢車時不會展開', () => {
  const air = airborne();
  run(air, 3, (input) => (input.reverse = true));
  assert.equal(air.reverserPosition, 0);
  const ground = createInitialAircraftState();
  ground.throttle = 0.3;
  run(ground, 3, (input) => (input.reverse = true));
  assert.equal(ground.reverserPosition, 0);
});

// ---------------------------------------------------------------------------
// 自動煞車
// ---------------------------------------------------------------------------

/** 自動煞車滾行：回傳 120→60 kt 的平均減速度（m/s²）與最終狀態 */
function autobrakeRun(clicks: number): { decel: number; s: AircraftPhysicsState } {
  const s = rolling(140);
  for (let i = 0; i < clicks; i++) cycleAutobrake(s);
  let t120: number | null = null;
  let t60: number | null = null;
  let t = 0;
  run(s, 60, () => {
    t += DT;
    const gs = groundSpeed(s) / KT;
    if (t120 === null && gs <= 120) t120 = t;
    if (t60 === null && gs <= 60) t60 = t;
  });
  assert.ok(t120 !== null && t60 !== null);
  return { decel: (60 * KT) / (t60! - t120!), s };
}

test('自動煞車：LO 約 1.7、MED 約 3 m/s²，MAX 最強，並煞停', () => {
  const lo = autobrakeRun(1);
  const med = autobrakeRun(2);
  const max = autobrakeRun(3);
  assert.equal(lo.s.autobrake, 'lo');
  assert.ok(Math.abs(lo.decel - 1.7) < 0.5, `LO ${lo.decel.toFixed(2)}`);
  assert.ok(Math.abs(med.decel - 3.0) < 0.6, `MED ${med.decel.toFixed(2)}`);
  assert.ok(max.decel > med.decel + 0.5, `MAX ${max.decel.toFixed(2)}`);
  for (const r of [lo, med, max]) {
    assert.ok(groundSpeed(r.s) < 0.5, `應已停住，剩 ${groundSpeed(r.s)}`);
    assert.equal(r.s.crashed, false);
  }
});

test('自動煞車：進場時油門高於慢車仍保持預位；作用中踩煞車或推油門即解除', () => {
  const air = airborne();
  cycleAutobrake(air);
  run(air, 2);
  assert.equal(air.autobrake, 'lo');
  assert.equal(air.autobrakeActive, false);

  const s = rolling(130);
  cycleAutobrake(s);
  cycleAutobrake(s);
  run(s, 4);
  assert.equal(s.autobrakeActive, true);
  run(s, 0.1, (input) => (input.brake = true));
  assert.equal(s.autobrake, 'off');

  const t = rolling(130);
  cycleAutobrake(t);
  cycleAutobrake(t);
  run(t, 4);
  assert.equal(t.autobrakeActive, true);
  t.throttle = 0.2;
  run(t, 0.1);
  assert.equal(t.autobrake, 'off');
});

test('事件與輸入：反推、自動煞車產生事件；Q 鍵反推、K 鍵切換自動煞車', () => {
  const s = rolling(130);
  cycleAutobrake(s);
  cycleAutobrake(s);
  let prev = computeFlightTelemetry(s);
  const seen: string[] = [];
  run(s, 6, (input) => {
    input.reverse = true;
    const next = computeFlightTelemetry(s);
    for (const e of detectFlightEvents(prev, next)) seen.push(e.type === 'autobrakeChanged' ? `ab:${e.mode}:${e.active}` : e.type);
    prev = next;
  });
  assert.ok(seen.includes('reverserChanged'), seen.join(','));
  assert.ok(seen.includes('ab:med:true'), seen.join(','));

  assert.equal(KEYBOARD_ACTIONS.KeyK, 'cycleAutobrake');
  const ctl = new FlightInputController();
  ctl.keyDown('KeyQ');
  assert.equal(ctl.sample(1 / 60, []).input.reverse, true);
  ctl.keyUp('KeyQ');
  assert.equal(ctl.sample(1 / 60, []).input.reverse, false);
});
