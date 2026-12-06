import test from 'node:test';
import assert from 'node:assert/strict';
import { getAircraftEntry } from './aircraftCatalog';
import { AutopilotController } from './autopilot';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  FIXED_TIME_STEP,
  setWeather,
  stepFlightPhysics,
  type AutobrakeMode,
  type FlapSetting,
} from './flightPhysics';
import { createSpawnState } from './spawn';
import type { WorldAirport } from './terrainData';
import { CALM_WEATHER } from './wind';
import { headingDiff } from '../guidance/navMath';

const AIRPORTS: WorldAirport[] = [
  { id: 'main', x: 0, z: 1380, heading_deg: 360, length_m: 3000, width_m: 45, elevation_m: 8 },
];

const DT = FIXED_TIME_STEP;

function applyApDiscrete(
  state: ReturnType<typeof createInitialAircraftState>,
  desiredFlaps?: FlapSetting,
  desiredGear?: boolean,
  desiredAutobrake?: AutobrakeMode
): void {
  if (desiredFlaps !== undefined) state.flaps = desiredFlaps;
  if (desiredGear !== undefined && !(state.onGround && state.gearDeployed)) {
    state.gearDeployed = desiredGear;
  }
  if (desiredAutobrake !== undefined) state.autobrake = desiredAutobrake;
}

test('自動駕駛（hold）：空中定航定高定速應穩定收斂至目標', () => {
  const entry = getAircraftEntry('a320neo');
  const ap = new AutopilotController();
  const s = createSpawnState(
    {
      kind: 'air',
      x: 0,
      z: 5000,
      altitudeFt: 2400,
      headingDeg: 330,
      speedKt: 210,
      flaps: 0,
      gearDown: false,
      throttle: 0.55,
      pitchDeg: 2,
    },
    entry.config
  );
  let tel = computeFlightTelemetry(s);
  ap.engageHold(s, tel, entry.guideSpeeds);
  ap.adjustTargets({ headingDeg: 15, altitudeFt: 3200, speedKt: 250 }, entry.guideSpeeds);

  for (let t = 0; t < 65; t += DT) {
    tel = computeFlightTelemetry(s);
    const out = ap.step({
      state: s,
      telemetry: tel,
      dt: DT,
      guideSpeeds: entry.guideSpeeds,
      airports: AIRPORTS,
    });
    applyApDiscrete(s, out.desiredFlaps, out.desiredGear, out.desiredAutobrake);
    stepFlightPhysics(s, out.input, DT);
    assert.equal(s.crashed, false, s.crashReason ?? '');
  }

  tel = computeFlightTelemetry(s);
  assert.ok(Math.abs(headingDiff(tel.headingDeg, 15)) < 4, `航向偏差過大：${tel.headingDeg.toFixed(1)}°`);
  assert.ok(Math.abs(tel.altitudeFeet - 3200) < 120, `高度偏差過大：${tel.altitudeFeet.toFixed(0)} ft`);
  assert.ok(Math.abs(tel.airspeedKnots - 250) < 10, `空速偏差過大：${tel.airspeedKnots.toFixed(1)} kt`);
});

test('自動駕駛（takeoff）：自動完成起飛離地、收輪收襟翼並爬升到 3,000 呎', () => {
  const entry = getAircraftEntry('regional_jet');
  const ap = new AutopilotController();
  const s = createInitialAircraftState(entry.config);
  let tel = computeFlightTelemetry(s);
  ap.engageTakeoff(s, tel, entry.guideSpeeds);

  let tookOff = false;
  let completed = false;
  for (let t = 0; t < 130; t += DT) {
    tel = computeFlightTelemetry(s);
    const out = ap.step({
      state: s,
      telemetry: tel,
      dt: DT,
      guideSpeeds: entry.guideSpeeds,
      airports: AIRPORTS,
    });
    applyApDiscrete(s, out.desiredFlaps, out.desiredGear, out.desiredAutobrake);
    stepFlightPhysics(s, out.input, DT);
    assert.equal(s.crashed, false, s.crashReason ?? '');
    if (!s.onGround && tel.aglFeet > 50) tookOff = true;
    if (out.event === 'takeoffComplete') {
      completed = true;
      break;
    }
  }
  assert.equal(tookOff, true, '自動起飛應成功離地');
  assert.equal(completed, true, '應自動爬升至 3,000 呎並收妥起落架與襟翼');
  assert.equal(s.gearDeployed, false);
  assert.equal(s.flaps, 0);
});

for (const id of ['a320neo', 'a350_1000', 'light_trainer'] as const) {
  test(`自動駕駛（autoland + 10 kt 側風）：${id} 從五邊進場自動平飄接地並安全煞停於跑道`, () => {
    const entry = getAircraftEntry(id);
    const ap = new AutopilotController();
    // 跑道 36 跑道頭在 z = 2880；起點設於跑道頭前方 6.8 km（z = 9680），略偏右 220 m、航向 350° 並含 10 kt 正側風
    const s = createSpawnState(
      {
        kind: 'air',
        x: 220,
        z: 2880 + 6800,
        altitudeFt: 1350,
        headingDeg: 350,
        speedKt: entry.guideSpeeds.flaps2,
        flaps: 1,
        gearDown: false,
        throttle: 0.48,
        pitchDeg: 1,
      },
      entry.config
    );
    setWeather(s, { ...CALM_WEATHER, windFromDeg: 90, windSpeedKt: 10 }, true);

    let tel = computeFlightTelemetry(s);
    const ok = ap.engageAutoland(s, tel, entry.guideSpeeds, AIRPORTS, null, 'main');
    assert.equal(ok, true);

    let touchdownFpm: number | null = null;
    let touchdownOnRunway = false;
    let completed = false;
    for (let t = 0; t < 185; t += DT) {
      const prevOnGround = s.onGround;
      tel = computeFlightTelemetry(s);
      const out = ap.step({
        state: s,
        telemetry: tel,
        dt: DT,
        guideSpeeds: entry.guideSpeeds,
        airports: AIRPORTS,
      });
      applyApDiscrete(s, out.desiredFlaps, out.desiredGear, out.desiredAutobrake);
      stepFlightPhysics(s, out.input, DT);
      assert.equal(s.crashed, false, `${id} 自動降落墜毀：${s.crashReason} (t=${t.toFixed(1)}s)`);

      const nextTel = computeFlightTelemetry(s);
      if (!prevOnGround && nextTel.onGround && touchdownFpm === null) {
        touchdownFpm = Math.abs(nextTel.lastTouchdownFpm ?? nextTel.verticalSpeedFpm);
        touchdownOnRunway = nextTel.onRunway;
      }
      if (out.event === 'autolandComplete') {
        completed = true;
        break;
      }
    }

    const finalTel = computeFlightTelemetry(s);
    assert.notEqual(touchdownFpm, null, `${id} 應完成接地`);
    assert.equal(touchdownOnRunway, true, `${id} 應降落在跑道鋪面內（x=${s.position.x.toFixed(1)}, z=${s.position.z.toFixed(1)}）`);
    assert.ok((touchdownFpm ?? 9999) < 450, `${id} 接地下沉率過重：${touchdownFpm} fpm`);
    assert.equal(completed, true, `${id} 應自動煞停完成 rollout（gs=${finalTel.groundSpeedKnots.toFixed(1)} kt）`);
    assert.equal(finalTel.onRunway, true, `${id} 煞停後應仍位於跑道內`);
  });
}
