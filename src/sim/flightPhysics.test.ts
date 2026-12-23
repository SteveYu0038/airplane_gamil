import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SimplexNoise2D } from './noise';
import {
  RUNWAY_CONFIG,
  RUNWAY_NORTH_END_Z,
  RUNWAY_SOUTH_END_Z,
  WORLD_CONFIG,
  isInFlightCorridor,
  isOnRunway,
  sampleBiomeColor,
  sampleTerrainHeight,
} from './terrainData';
import { createAtmosphereSample, sampleAtmosphere } from './atmosphere';
import {
  ACTIVE_AIRCRAFT_CONFIG,
  ROOT_OFFSET_FROM_CG,
  TAIL_STRIKE_PITCH_DEG,
  FIXED_TIME_STEP,
  FLAP_PROFILES,
  PHYSICS_CONSTANTS,
  computeFlightTelemetry,
  createInitialAircraftState,
  cycleFlaps,
  setControlLaw,
  stepFlaps,
  stepFlightPhysics,
  toggleLandingGear,
  type AircraftPhysicsState,
  type FlightControlInput,
} from './flightPhysics';
import {
  FlightInputController,
  applyAxisCurve,
  rampAxis,
  type GamepadSnapshot,
} from '../scene/flightInput';

const DT = 1 / 60;

function neutral(): FlightControlInput {
  return { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false };
}

/** 以固定輸入函式模擬一段時間；回傳每步之後的回呼可用來檢查狀態 */
function simulate(
  state: AircraftPhysicsState,
  seconds: number,
  control: (input: FlightControlInput, t: number) => void,
  each?: (t: number) => void
): void {
  const input = neutral();
  for (let t = 0; t < seconds; t += DT) {
    control(input, t);
    stepFlightPhysics(state, input, DT);
    each?.(t);
    if (state.crashed) return;
  }
}

/** 建立空中、配平中的狀態（無起落架接觸） */
function airborneState(opts: { altitude?: number; speedMs?: number; flaps?: 0 | 1 | 2 | 3; throttle?: number } = {}): AircraftPhysicsState {
  const s = createInitialAircraftState();
  const speed = opts.speedMs ?? 110;
  s.position.set(0, opts.altitude ?? 1500, 1500);
  s.velocity.set(0, 0, -speed);
  s.quaternion.setFromEuler(new THREE.Euler(2 * THREE.MathUtils.DEG2RAD, 0, 0, 'YXZ'));
  s.flaps = opts.flaps ?? 0;
  s.controls.flapDeg = FLAP_PROFILES[s.flaps].deflectionDeg;
  s.gearDeployed = false;
  s.gearProgress = 0;
  s.onGround = false;
  s.throttle = opts.throttle ?? 0.55;
  s.actualThrust = s.throttle;
  return s;
}

/** 讓飛機以中立桿飛一段時間，使飛控積分項收斂 */
function settle(s: AircraftPhysicsState, seconds = 12): void {
  simulate(s, seconds, () => {});
}

// ---------------------------------------------------------------------------
// 地形與跑道
// ---------------------------------------------------------------------------

test('SimplexNoise2D 具決定性且有界', () => {
  const n1 = new SimplexNoise2D(12345);
  const n2 = new SimplexNoise2D(12345);
  for (let i = -5; i <= 5; i++) {
    const a = n1.fbm(i * 0.37, i * -0.29, 4);
    const b = n2.fbm(i * 0.37, i * -0.29, 4);
    assert.equal(a, b);
    assert.ok(a >= -1.2 && a <= 1.2, `雜訊超出範圍：${a}`);
  }
});

test('3,000 × 45 m 跑道全長平坦，延伸到海上的南段同樣位於機場高程', () => {
  assert.equal(RUNWAY_CONFIG.length, 3000);
  assert.equal(RUNWAY_CONFIG.width, 45);
  for (let z = RUNWAY_NORTH_END_Z; z <= RUNWAY_SOUTH_END_Z; z += 50) {
    for (const dx of [-0.45, 0, 0.45]) {
      const h = sampleTerrainHeight(RUNWAY_CONFIG.centerX + dx * RUNWAY_CONFIG.width, z);
      assert.ok(Math.abs(h - RUNWAY_CONFIG.elevation) < 0.05, `z=${z} 高程 ${h}`);
    }
    assert.equal(isOnRunway(RUNWAY_CONFIG.centerX, z), true);
  }
  assert.ok(RUNWAY_CONFIG.spawnZ < RUNWAY_SOUTH_END_Z && RUNWAY_CONFIG.spawnZ > RUNWAY_SOUTH_END_Z - 150);
  assert.equal(isInFlightCorridor(0, RUNWAY_NORTH_END_Z - 500), true);
  assert.equal(isInFlightCorridor(0, RUNWAY_SOUTH_END_Z + 500), true);
  assert.equal(isInFlightCorridor(500, 100), false);
});

test('都會地形保留遠方山脈與海灣水道', () => {
  const bayWater = sampleTerrainHeight(0, -390);
  assert.ok(bayWater < -2, `海灣應低於海平面，實際 ${bayWater}`);
  let maxH = -Infinity;
  for (let x = -1400; x <= 1400; x += 120) {
    for (let z = -1700; z <= -700; z += 120) {
      maxH = Math.max(maxH, sampleTerrainHeight(x, z));
    }
  }
  assert.ok(maxH > 130, `遠方山脈應高於 130 m，實際 ${maxH}`);
  const snowCol = sampleBiomeColor(180, 0.1, 0, 0);
  assert.ok(snowCol.r > 0.85 && snowCol.b > 0.85);
});

// ---------------------------------------------------------------------------
// 大氣
// ---------------------------------------------------------------------------

test('ISA 大氣：海平面與 11 km 對流層頂數值符合 U.S. Standard Atmosphere 1976', () => {
  const a = createAtmosphereSample();
  sampleAtmosphere(0, a);
  assert.ok(Math.abs(a.density - 1.225) < 0.001);
  assert.ok(Math.abs(a.speedOfSound - 340.3) < 0.5);
  sampleAtmosphere(11000, a);
  assert.ok(Math.abs(a.temperature - 216.65) < 0.01);
  assert.ok(Math.abs(a.density - 0.3639) < 0.003, `11 km 密度 ${a.density}`);
});

// ---------------------------------------------------------------------------
// 地面與起降
// ---------------------------------------------------------------------------

test('停放時靜止於三點起落架上，不漂移也不彈跳', () => {
  const s = createInitialAircraftState();
  const z0 = s.position.z;
  simulate(s, 5, () => {});
  const tel = computeFlightTelemetry(s);
  assert.equal(tel.onGround, true);
  assert.equal(tel.crashed, false);
  assert.ok(Math.abs(s.position.z - z0) < 0.5, `停放位移 ${s.position.z - z0}`);
  assert.ok(Math.abs(tel.pitchDeg) < 1.5, `停放俯仰 ${tel.pitchDeg}`);
  assert.ok(s.velocity.length() < 0.05);
  assert.ok(tel.gearCompression > 0.1 && tel.gearCompression < 1, `避震壓縮 ${tel.gearCompression}`);
});

test('引擎轉速延遲：推滿油門後 N1 需數秒才跟上', () => {
  const s = createInitialAircraftState();
  const input = neutral();
  input.throttleDelta = 1;
  input.brake = true;
  for (let t = 0; t < 2; t += DT) stepFlightPhysics(s, input, DT);
  assert.ok(s.throttle > 0.95);
  assert.ok(s.actualThrust < 0.75, `2 秒後實際推力不應立即到位：${s.actualThrust}`);
  input.throttleDelta = 0;
  for (let t = 0; t < 8; t += DT) stepFlightPhysics(s, input, DT);
  assert.ok(s.actualThrust > 0.95);
});

test('起飛：推滿油門、約 140 kt 抬輪，在跑道內離地且無機尾觸地', () => {
  const s = createInitialAircraftState();
  let liftoffZ: number | null = null;
  let tailStrike = false;
  let maxPitch = 0;
  simulate(
    s,
    60,
    (input) => {
      input.throttleDelta = 1;
      const tel = computeFlightTelemetry(s);
      input.pitch = tel.airspeedKnots > 140 && tel.pitchDeg < 12 && tel.aglFeet < 200 ? 1 : 0;
    },
    () => {
      if (liftoffZ === null && !s.onGround) liftoffZ = s.position.z;
      tailStrike ||= s.tailStrike;
      maxPitch = Math.max(maxPitch, computeFlightTelemetry(s).pitchDeg);
    }
  );
  assert.equal(s.crashed, false, s.crashReason ?? '');
  assert.notEqual(liftoffZ, null, '應該離地');
  assert.ok(liftoffZ! > RUNWAY_NORTH_END_Z, `離地點 z=${liftoffZ} 應在跑道內`);
  assert.equal(tailStrike, false);
  assert.ok(maxPitch < 16, `最大俯仰 ${maxPitch}`);
  const tel = computeFlightTelemetry(s);
  assert.ok(tel.altitudeFeet > 1000, `一分鐘後高度 ${tel.altitudeFeet} ft`);
});

test('地面上起落架互鎖無法收起；空中可收放，收起減少阻力', () => {
  const ground = createInitialAircraftState();
  toggleLandingGear(ground);
  assert.equal(ground.gearDeployed, true);

  const up = airborneState({ throttle: 0 });
  const down = airborneState({ throttle: 0 });
  down.gearDeployed = true;
  down.gearProgress = 1;
  simulate(up, 6, () => {});
  simulate(down, 6, () => {});
  assert.ok(up.indicatedAirspeed > down.indicatedAirspeed + 0.5, `收輪 ${up.indicatedAirspeed} vs 放輪 ${down.indicatedAirspeed}`);
  toggleLandingGear(up);
  assert.equal(up.gearDeployed, true);
});

test('襟翼循環與逐段收放', () => {
  const s = createInitialAircraftState();
  assert.equal(s.flaps, 1);
  assert.equal(cycleFlaps(s), 2);
  assert.equal(cycleFlaps(s), 3);
  assert.equal(cycleFlaps(s), 0);
  assert.equal(stepFlaps(s, -1), 0);
  assert.equal(stepFlaps(s, 1), 1);
  assert.ok(FLAP_PROFILES[3].deflectionDeg > FLAP_PROFILES[1].deflectionDeg);
});

test('襟翼放下：同速度下維持平飛所需攻角較小', () => {
  const clean = airborneState({ speedMs: 85, flaps: 0 });
  const full = airborneState({ speedMs: 85, flaps: 3 });
  settle(clean, 15);
  settle(full, 15);
  assert.ok(full.aoaDeg < clean.aoaDeg - 2, `FULL 攻角 ${full.aoaDeg} vs 收起 ${clean.aoaDeg}`);
});

test('進場速度短拉桿：放開後不會低頭，下降率應減緩（攻角保護不可吃掉正常進場的拉桿）', () => {
  const run = (pullSec: number) => {
    const s = airborneState({ altitude: 900, speedMs: 75, flaps: 3, throttle: 0.4 });
    s.gearDeployed = true;
    s.gearProgress = 1;
    settle(s, 15);
    const before = s.velocity.y;
    simulate(s, pullSec, (input) => {
      input.pitch = 0.5;
    });
    settle(s, 4);
    return s.velocity.y - before;
  };
  const idle = run(0);
  assert.ok(run(0.4) - idle > 0.3, '短拉 0.4 秒後應比不拉桿少下沉');
  assert.ok(run(1) - idle > 1.2, '拉 1 秒後效果應更明顯');
});

test('進場落地：3° 下滑、輕觸地、地面擾流板與煞車在跑道內停住', () => {
  const s = createInitialAircraftState();
  const gs = 3 * THREE.MathUtils.DEG2RAD;
  const aim = RUNWAY_SOUTH_END_Z - 400;
  const dist0 = 2500;
  s.position.set(0, 8 + 3 + dist0 * Math.tan(gs), aim + dist0);
  s.velocity.set(0, -70 * Math.sin(gs), -70 * Math.cos(gs));
  s.quaternion.setFromEuler(new THREE.Euler(2 * THREE.MathUtils.DEG2RAD, 0, 0, 'YXZ'));
  s.flaps = 3;
  s.controls.flapDeg = FLAP_PROFILES[3].deflectionDeg;
  s.onGround = false;
  s.throttle = 0.45;
  s.actualThrust = 0.45;

  let touchdownFpm: number | null = null;
  let flare = false;
  let maxSpoiler = 0;
  simulate(
    s,
    120,
    (input) => {
      const tel = computeFlightTelemetry(s);
      if (!s.onGround && touchdownFpm === null) {
        if (tel.aglFeet < 40) flare = true;
        const target = 8 + Math.max(0, s.position.z - aim) * Math.tan(gs);
        const err = target - (tel.aglFeet / 3.28084 + 8);
        if (!flare) {
          input.pitch = THREE.MathUtils.clamp(0.04 * err - 0.0012 * (tel.verticalSpeedFpm + 740), -0.6, 0.6);
          input.throttleDelta = THREE.MathUtils.clamp((137 - tel.airspeedKnots) * 0.3, -1, 1);
        } else {
          input.throttleDelta = -1;
          // 目標下沉率隨高度遞減（指數拉平）；固定以 150 fpm 為目標會在 20 呎改平，之後減速下墜
          const targetSinkFpm = 100 + 14 * tel.aglFeet;
          input.pitch = THREE.MathUtils.clamp(0.002 * (-tel.verticalSpeedFpm - targetSinkFpm), 0, 0.6);
        }
      } else {
        input.pitch = 0;
        input.throttleDelta = -1;
        input.brake = true;
      }
    },
    () => {
      if (touchdownFpm === null && s.lastTouchdownFpm !== null) touchdownFpm = s.lastTouchdownFpm;
      maxSpoiler = Math.max(maxSpoiler, s.controls.spoiler);
    }
  );
  assert.equal(s.crashed, false, s.crashReason ?? '');
  assert.notEqual(touchdownFpm, null);
  assert.ok(Math.abs(touchdownFpm!) < 360, `觸地率 ${touchdownFpm} fpm`);
  assert.ok(maxSpoiler > 0.9, '地面擾流板應自動展開');
  assert.ok(s.velocity.length() < 2, `應已停住，剩餘速度 ${s.velocity.length()}`);
  assert.ok(s.position.z > RUNWAY_NORTH_END_Z, '應停在跑道內');
});

test('收輪機腹重落地與觸水都會墜毀，並回報原因', () => {
  const belly = airborneState({ altitude: 8 + 4, speedMs: 70, throttle: 0 });
  belly.velocity.y = -5;
  simulate(belly, 5, () => {});
  assert.equal(belly.crashed, true);
  assert.ok(belly.crashReason);
  assert.equal(belly.crashInfo?.gearDown, false);
  assert.ok((belly.crashInfo?.sinkRateFpm ?? 0) > 400, '保留撞擊當下的下沉率');

  const sea = airborneState({ altitude: 6, speedMs: 70, throttle: 0 });
  sea.position.set(0, 6, -390); // 海灣水道上空
  sea.velocity.y = -3;
  simulate(sea, 5, () => {});
  assert.equal(sea.crashed, true);
  assert.equal(sea.crashReason, '墜海');
  assert.equal(sea.crashInfo?.cause, 'water');
});

// ---------------------------------------------------------------------------
// 擬真飛控
// ---------------------------------------------------------------------------

test('正常律：放手保持航跡，不會自行俯仰發散', () => {
  const s = airborneState();
  settle(s);
  const p0 = computeFlightTelemetry(s).pitchDeg;
  const vs0 = computeFlightTelemetry(s).verticalSpeedFpm;
  simulate(s, 15, () => {});
  const tel = computeFlightTelemetry(s);
  assert.ok(Math.abs(tel.pitchDeg - p0) < 3, `俯仰 ${p0} → ${tel.pitchDeg}`);
  assert.ok(Math.abs(tel.verticalSpeedFpm - vs0) < 800, `垂直速度 ${vs0} → ${tel.verticalSpeedFpm}`);
  assert.ok(Math.abs(tel.rollDeg) < 1);
});

test('正常律滾轉：右桿向右滾轉，放手後保持坡度並協調轉彎', () => {
  const s = airborneState();
  settle(s);
  const hdg0 = computeFlightTelemetry(s).headingDeg;
  simulate(s, 2, (input) => (input.roll = 1));
  const bankAtRelease = computeFlightTelemetry(s).rollDeg;
  assert.ok(bankAtRelease > 15 && bankAtRelease < 40, `放手時坡度 ${bankAtRelease}`);
  simulate(s, 10, () => {});
  const tel = computeFlightTelemetry(s);
  assert.ok(Math.abs(tel.rollDeg - bankAtRelease) < 4, `坡度保持 ${bankAtRelease} → ${tel.rollDeg}`);
  const turned = (tel.headingDeg - hdg0 + 360) % 360;
  assert.ok(turned > 10 && turned < 180, `向右轉 ${turned}°`);
  assert.ok(Math.abs(s.sideslipDeg) < 3, `側滑 ${s.sideslipDeg}`);
  assert.ok(tel.gLoad > 1.05, `轉彎負載 ${tel.gLoad}`);
});

test('正常律坡度保護：滿桿不超過約 67°，放手後回到 33°', () => {
  const s = airborneState({ speedMs: 130, throttle: 0.7 });
  settle(s);
  let maxBank = 0;
  simulate(s, 8, (input) => (input.roll = 1), () => (maxBank = Math.max(maxBank, computeFlightTelemetry(s).rollDeg)));
  assert.ok(maxBank < 70, `最大坡度 ${maxBank}`);
  simulate(s, 15, () => {});
  const bank = computeFlightTelemetry(s).rollDeg;
  assert.ok(Math.abs(bank - 33) < 4, `放手後坡度 ${bank}`);
});

test('正常律攻角保護：慢車拉滿桿不會失速', () => {
  const s = airborneState({ throttle: 0 });
  settle(s, 4);
  let stalled = false;
  simulate(s, 50, (input) => (input.pitch = 1), () => (stalled ||= s.isStalling));
  assert.equal(stalled, false);
  assert.equal(s.crashed, false);
});

test('直接律：慢車拉滿桿可以進入失速', () => {
  const s = airborneState({ throttle: 0, speedMs: 85, flaps: 0 });
  setControlLaw(s, 'direct');
  let stalled = false;
  simulate(s, 30, (input) => (input.pitch = 1), () => (stalled ||= s.isStalling));
  assert.equal(stalled, true);
});

test('高速保護：襟翼放下時超過 VFE 會自動抬頭減速', () => {
  const s = airborneState({ speedMs: 125, flaps: 1, throttle: 1 }); // 約 243 kt > VFE 230
  let maxKt = 0;
  simulate(s, 20, (input) => (input.pitch = -0.3), () => (maxKt = Math.max(maxKt, computeFlightTelemetry(s).airspeedKnots)));
  assert.ok(maxKt < 275, `最高空速 ${maxKt} kt`);
});

test('激烈機動後四元數維持單位長度', () => {
  const s = airborneState({ speedMs: 140, throttle: 0.8 });
  simulate(s, 20, (input, t) => {
    input.roll = Math.sin(t * 1.3);
    input.pitch = Math.cos(t * 0.9);
    input.yaw = Math.sin(t * 0.5);
  });
  const q = s.quaternion;
  assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-6);
  assert.equal(Number.isFinite(s.position.x + s.position.y + s.position.z), true);
});

test('單次步進時間上限，避免分頁切回時數值爆炸', () => {
  const s = createInitialAircraftState();
  const before = s.simTime;
  stepFlightPhysics(s, neutral(), 5);
  assert.ok(s.simTime - before <= PHYSICS_CONSTANTS.maxDeltaTime + 1e-9);
  assert.ok(FIXED_TIME_STEP <= 1 / 100);
});

test('地面效應：極低高度時旗標成立', () => {
  const s = airborneState({ altitude: 8 + 3.2 + 6, speedMs: 75, flaps: 3, throttle: 0.4 });
  s.position.z = RUNWAY_CONFIG.centerZ;
  stepFlightPhysics(s, neutral(), DT);
  assert.equal(s.inGroundEffect, true);
  const high = airborneState({ altitude: 800 });
  stepFlightPhysics(high, neutral(), DT);
  assert.equal(high.inGroundEffect, false);
});

// ---------------------------------------------------------------------------
// 電腦輸入
// ---------------------------------------------------------------------------

test('輸入曲線：死區歸零、滿量為 1、中心較細膩', () => {
  const curve = { deadzone: 0.1, expo: 0.4 };
  assert.equal(applyAxisCurve(0.05, curve), 0);
  assert.equal(applyAxisCurve(1, curve), 1);
  assert.equal(applyAxisCurve(-1, curve), -1);
  const half = applyAxisCurve(0.55, curve);
  assert.ok(half > 0 && half < 0.5);
});

test('鍵盤漸進軸：按住逐步到滿量，放開後回中', () => {
  let v = 0;
  for (let i = 0; i < 10; i++) v = rampAxis(v, 1, 0.05, 2, 4);
  assert.ok(v > 0.9 && v <= 1);
  v = rampAxis(v, 0, 0.1, 2, 4);
  assert.ok(v < 0.7);
});

test('遊戲手把 standard mapping：左搖桿俯仰滾轉、RT 加油門、按鈕單次觸發', () => {
  const ctl = new FlightInputController();
  const pad = (axes: number[], pressed: number[] = [], values: Record<number, number> = {}): GamepadSnapshot => ({
    id: 'Test Pad',
    mapping: 'standard',
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: values[i] ?? (pressed.includes(i) ? 1 : 0) })),
  });
  let r = ctl.sample(DT, [pad([0.8, 1, 0, 0], [7], { 7: 1 })]);
  assert.ok(r.input.roll > 0.5);
  assert.ok(r.input.pitch > 0.9, '搖桿往後 = 拉桿');
  assert.equal(r.input.throttleDelta, 1);
  assert.equal(ctl.activeDevice, 'gamepad');
  r = ctl.sample(DT, [pad([0, 0, 0, 0], [2])]);
  assert.deepEqual(r.actions, ['toggleGear']);
  r = ctl.sample(DT, [pad([0, 0, 0, 0], [2])]);
  assert.deepEqual(r.actions, [], '按住不重複觸發');
});

test('飛行搖桿：油門軸移動後才接管油門桿位置', () => {
  const ctl = new FlightInputController();
  const stick = (throttleAxis: number): GamepadSnapshot => ({
    id: 'Test HOTAS',
    mapping: '',
    axes: [0, 0, throttleAxis, 0, 0, 0],
    buttons: Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })),
  });
  let r = ctl.sample(DT, [stick(0)]);
  assert.equal(r.input.throttleSet, undefined);
  r = ctl.sample(DT, [stick(-1)]);
  assert.equal(r.input.throttleSet, 1, '推到底 = 全推力');
  r = ctl.sample(DT, [stick(1)]);
  assert.equal(r.input.throttleSet, 0);
});

test('Blender 模型幾何：停放姿態、機尾觸地角與短艙離地', () => {
  const s = createInitialAircraftState();
  simulate(s, 3, () => {});
  assert.equal(s.crashed, false, s.crashReason ?? '');
  // 停放時根節點（模型原點＝未壓縮輪底）應略低於地面，差值即避震靜態壓縮（約 0.08–0.2 m）
  const root = ROOT_OFFSET_FROM_CG.clone().applyQuaternion(s.quaternion).add(s.position);
  const ground = sampleTerrainHeight(root.x, root.z);
  const sag = ground - root.y;
  assert.ok(sag > 0.05 && sag < 0.25, `靜態壓縮 ${sag.toFixed(3)} m`);
  // 機尾觸地角：模型 Ref_Tail_Strike 未壓縮為 15.3°，計入靜態壓縮後應在 13–15.5°
  assert.ok(TAIL_STRIKE_PITCH_DEG > 13 && TAIL_STRIKE_PITCH_DEG < 15.5, `機尾觸地角 ${TAIL_STRIKE_PITCH_DEG}`);
  // 引擎短艙停放時不得觸地
  const pod = ACTIVE_AIRCRAFT_CONFIG.contacts.find((c) => c.id === 'engine_pod_L')!;
  const cg = new THREE.Vector3(...ACTIVE_AIRCRAFT_CONFIG.cg);
  const podWorld = new THREE.Vector3(...pod.position).sub(cg).applyQuaternion(s.quaternion).add(s.position);
  assert.ok(podWorld.y - sampleTerrainHeight(podWorld.x, podWorld.z) > 0.08, '短艙離地裕度不足');
});

test('世界邊界：可飛出主機場 7.5 km 以外，只在北台灣地形範圍邊緣被擋下', () => {
  const s = airborneState({ altitude: 1500 });
  s.position.set(15000, 1500, 1800); // 松山機場附近
  stepFlightPhysics(s, neutral(), DT);
  assert.ok(s.position.x > 14900, `飛機被拉回到 x = ${s.position.x.toFixed(0)}`);
  s.position.set(WORLD_CONFIG.maxX + 500, 1500, WORLD_CONFIG.maxZ + 500);
  stepFlightPhysics(s, neutral(), DT);
  assert.ok(s.position.x <= WORLD_CONFIG.maxX && s.position.z <= WORLD_CONFIG.maxZ, '應停在世界範圍內');
});
