import assert from 'node:assert/strict';
import test from 'node:test';
import type { MissionFlightGoal } from '../game/missions/missionTypes';
import { AIRCRAFT_CATALOG, getAircraftEntry } from '../sim/aircraftCatalog';
import { computeFlightTelemetry, type FlapSetting, type FlightTelemetry } from '../sim/flightPhysics';
import { createSpawnState } from '../sim/spawn';
import { getAirports, setWorldDataForTesting } from '../sim/terrainData';
import { loadWorldFixture } from '../sim/worldFixture';
import { adviseFlight } from './flightAdvisor';
import { computeFlightAssistCue } from './flightAssist';
import {
  approachPlan,
  computeFlightTargets,
  configSpeedKt,
  flareSinkFpm,
  headingForTrack,
  turnRadiusM,
  type FlightTargetInput,
} from './flightTargets';
import { approachGeometry, headingDiff, runwayEnds } from './navMath';
import { trimThrottle } from './powerModel';

setWorldDataForTesting(loadWorldFixture());

const A320 = getAircraftEntry('a320neo');

function airborne(over: Partial<FlightTelemetry> = {}, entry = A320): FlightTelemetry {
  const s = createSpawnState({ kind: 'air', x: -60000, z: 60000, altitudeFt: 3000, headingDeg: 90, speedKt: 250, flaps: 0, gearDown: false, throttle: 0.4 }, entry.config);
  return { ...computeFlightTelemetry(s), ...over };
}

function input(over: Partial<FlightTargetInput> = {}): FlightTargetInput {
  return {
    phase: 'cruise',
    telemetry: airborne(),
    hasFlown: true,
    guideSpeeds: A320.guideSpeeds,
    config: A320.config,
    x: -60000,
    z: 60000,
    airports: getAirports(),
    landingEnd: null,
    approach: null,
    navTarget: null,
    missionGuidance: null,
    missionGoal: null,
    ...over,
  };
}

const goal = (over: Partial<MissionFlightGoal> = {}): MissionFlightGoal => ({
  kind: 'hold',
  label: '保持航向',
  headingDeg: 270,
  headingRequired: true,
  targetFt: 5000,
  speedKt: 250,
  flaps: null,
  gearDown: null,
  airportId: null,
  orbit: null,
  ...over,
});

test('飛行目標：沒有目的地時不指定航向，也不導向最近的機場', () => {
  const targets = computeFlightTargets(input());
  assert.equal(targets.mode, 'free');
  assert.equal(targets.headingDeg, null);
  const cue = computeFlightAssistCue({ ...input(), enabled: true, pilotMode: 'manual' });
  assert.equal(cue.heading, null);
  assert.equal(cue.controls.roll, null);
});

test('飛行目標：任務要求的航向與高度優先', () => {
  const targets = computeFlightTargets(input({ missionGoal: goal() }));
  assert.equal(targets.headingDeg, 270);
  assert.equal(targets.altitudeFt, 5000);
  assert.ok((targets.gammaDeg ?? 0) > 1, '低於目標高度應爬升');
  assert.ok((targets.throttle ?? 0) > trimThrottle(A320.config, { iasKt: 250, altitudeFt: 3000, flaps: 0, gearProgress: 0 }, 0), '爬升需要較大油門');
});

test('飛行目標：教練與「下一步」對同一個狀態給出相同的構型動作', () => {
  const end = runwayEnds(getAirports()[0])[0];
  const h = (end.headingDeg * Math.PI) / 180;
  for (const outM of [12000, 9000, 6000]) {
    for (const flaps of [0, 1, 2] as FlapSetting[]) {
      const x = end.thresholdX - Math.sin(h) * outM;
      const z = end.thresholdZ + Math.cos(h) * outM;
      const speedKt = configSpeedKt(flaps, A320.guideSpeeds) - (flaps === 0 ? 60 : 0);
      const s = createSpawnState({ kind: 'air', x, z, altitudeFt: 1800, headingDeg: end.headingDeg, speedKt, flaps, gearDown: false, throttle: 0.3 }, A320.config);
      const telemetry = computeFlightTelemetry(s);
      const approach = approachGeometry(end, x, z, telemetry.altitudeFeet * 0.3048);
      const base = input({ phase: 'approach', telemetry, x, z, landingEnd: end, approach });
      const cue = computeFlightAssistCue({ ...base, enabled: true, pilotMode: 'manual' });
      const next = adviseFlight({ ...base, takeoffCleared: true, missionActive: false }).nextStep;
      if (cue.controls.configAction) {
        assert.equal(next?.keyHint, cue.controls.configAction.key, `${outM} m、襟翼 ${flaps}`);
        assert.equal(next?.text, cue.controls.configAction.label);
      }
    }
  }
});

test('飛行目標：五邊走廊外先拉開直線段，已在五邊延長線上則對正中心線', () => {
  const end = runwayEnds(getAirports()[0])[0];
  const h = (end.headingDeg * Math.PI) / 180;
  const at = (alongM: number, crossM: number, headingDeg: number) => {
    const x = end.thresholdX + Math.sin(h) * alongM + Math.cos(h) * crossM;
    const z = end.thresholdZ - Math.cos(h) * alongM + Math.sin(h) * crossM;
    const telemetry = airborne({ headingDeg, airspeedKnots: 185, altitudeFeet: 1500, aglFeet: 1500, rollDeg: 0 });
    return computeFlightTargets(input({ telemetry, x, z, landingEnd: end }));
  };
  const beside = at(1000, 4000, end.headingDeg);
  assert.equal(beside.mode, 'intercept');
  assert.ok(Math.abs(headingDiff(beside.headingDeg!, end.headingDeg + 180)) < 65, '跑道側方應先往下風方向飛離');
  const farRight = at(-16000, 9000, end.headingDeg + 180);
  assert.ok(Math.abs(headingDiff(farRight.headingDeg!, end.headingDeg - 90)) < 5, '右側遠處應向左切向中心線');
  const aligned = at(-9000, 0, end.headingDeg);
  assert.equal(aligned.mode, 'approach');
  assert.ok(Math.abs(headingDiff(aligned.headingDeg!, end.headingDeg)) < 1);
});

test('飛行目標：前方有山時提高建議高度', () => {
  // 松山東方的山區（世界座標 31.6 km、1.0 km 附近）
  const telemetry = airborne({ altitudeFeet: 1300, aglFeet: 700, headingDeg: 0, airspeedKnots: 188 });
  const targets = computeFlightTargets(input({ telemetry, x: 31500, z: 3000, missionGoal: goal({ headingDeg: 0, targetFt: 1300, speedKt: 185 }) }));
  assert.ok((targets.altitudeFt ?? 0) > 1300, `建議高度 ${targets.altitudeFt}`);
  assert.ok((targets.gammaDeg ?? 0) > 0);
});

test('飛行目標：側風時機頭偏向上風側', () => {
  const t = airborne({ windFromDeg: 0, windSpeedKt: 30, airspeedKnots: 150 });
  const hdg = headingForTrack(90, t);
  assert.ok(hdg < 90 && hdg > 75, `航跡 090、北風 30 節，機頭應偏北：${hdg.toFixed(1)}`);
});

test('進場計畫：速度與構型依距離遞減，並依機型進場速度縮放', () => {
  for (const { guideSpeeds } of AIRCRAFT_CATALOG) {
    const far = approachPlan(18_000, guideSpeeds);
    const mid = approachPlan(9_000, guideSpeeds);
    const near = approachPlan(4_000, guideSpeeds);
    assert.ok(far.speedKt >= mid.speedKt && mid.speedKt >= near.speedKt);
    assert.deepEqual(near, { speedKt: guideSpeeds.vapp, flaps: 3, gearDown: true });
  }
  assert.ok(turnRadiusM(185) > 3 * turnRadiusM(90), '轉彎半徑隨速度平方增加');
});

test('拉平：目標下沉率由進場值遞減到約 150 fpm', () => {
  assert.equal(flareSinkFpm(30, 30, 730), 730);
  assert.equal(flareSinkFpm(0, 30, 730), 150);
  assert.ok(flareSinkFpm(15, 30, 730) < 500);
});
