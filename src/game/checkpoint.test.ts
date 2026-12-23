import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeFlightTelemetry, stepFlightPhysics, FIXED_TIME_STEP, cloneAircraftState, type AircraftPhysicsState, type FlightControlInput } from '../sim/flightPhysics';
import { createSpawnState } from '../sim/spawn';
import { CheckpointRecorder, isSafeToSave } from './checkpoint';
import { EventBus } from './eventBus';
import type { GameEvent } from './gameEvents';
import { MissionRunner } from './missions/missionRunner';
import type { MissionDefinition } from './missions/missionTypes';

const NEUTRAL: FlightControlInput = { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false };
const cruise = () =>
  createSpawnState({ kind: 'air', x: 0, z: 0, altitudeFt: 4000, headingDeg: 0, speedKt: 230, flaps: 0, gearDown: false, throttle: 0.55 });

const DEF: MissionDefinition = {
  id: 'checkpoint-test',
  title: '測試',
  summary: '測試',
  briefing: ['測試'],
  difficulty: 'intro',
  estMinutes: 1,
  start: { kind: 'air', x: 0, z: 0, altitudeFt: 4000, headingDeg: 0, speedKt: 230, flaps: 0, gearDown: false, throttle: 0.55, label: '測試' },
  objectives: [
    { kind: 'waypoint', text: '通過甲點', name: '甲點', x: 0, z: -1500, radiusM: 400 },
    { kind: 'waypoint', text: '通過乙點', name: '乙點', x: 0, z: -4000, radiusM: 400 },
  ],
};

function flight() {
  const bus = new EventBus<GameEvent>();
  const missions = new MissionRunner(bus, () => []);
  const recorder = new CheckpointRecorder();
  let state: AircraftPhysicsState = cruise();
  const run = (seconds: number, until?: () => boolean) => {
    for (let t = 0; t < seconds && !until?.(); t += 0.1) {
      for (let i = 0; i < 12; i++) stepFlightPhysics(state, NEUTRAL, FIXED_TIME_STEP);
      const telemetry = computeFlightTelemetry(state);
      missions.update({ dt: 0.1, x: state.position.x, z: state.position.z, telemetry });
      recorder.update(state, telemetry, missions);
    }
  };
  return { bus, missions, recorder, run, get: () => state, set: (s: AircraftPhysicsState) => (state = s) };
}

test('檢查點：複製的飛行狀態與原狀態互不影響，由此繼續的結果相同', () => {
  const a = cruise();
  for (let i = 0; i < 240; i++) stepFlightPhysics(a, NEUTRAL, FIXED_TIME_STEP);
  const saved = cloneAircraftState(a);
  const b = cloneAircraftState(saved);
  for (let i = 0; i < 240; i++) stepFlightPhysics(a, NEUTRAL, FIXED_TIME_STEP);
  assert.notEqual(saved.position.z, a.position.z);
  for (let i = 0; i < 240; i++) stepFlightPhysics(b, NEUTRAL, FIXED_TIME_STEP);
  assert.deepEqual(b.position.toArray(), a.position.toArray());
  assert.deepEqual(b.wind, a.wind);
});

test('檢查點：任務完成目標後保存，失敗後可回到該目標，用時與扣分一併回復並標示重試', () => {
  const f = flight();
  f.missions.start(DEF);
  f.recorder.reset();
  f.run(1);
  assert.equal(f.recorder.best(f.get().simTime), null, '完成第一個目標前沒有檢查點');
  f.run(60, () => f.missions.getHudState().activeIndex === 1);
  f.run(0.3);
  const point = f.recorder.best(f.get().simTime)!;
  assert.match(point.label, /通過甲點/);
  const savedElapsed = point.mission!.elapsedSec;

  f.run(2);
  f.bus.emit({ type: 'overspeed', active: true });
  f.bus.emit({ type: 'crash', reason: '測試' });
  assert.equal(f.missions.getStatus(), 'failed');
  f.run(0.2);
  const retry = f.recorder.best(f.get().simTime)!;
  assert.equal(retry, point, '失敗後仍保留檢查點');

  f.set(cloneAircraftState(retry.state));
  f.recorder.keep(retry);
  f.missions.resume(retry.mission!);
  assert.equal(f.missions.getStatus(), 'active');
  assert.equal(f.missions.getHudState().activeIndex, 1);
  assert.equal(f.missions.getHudState().elapsedSec, savedElapsed);
  assert.equal(f.recorder.best(f.get().simTime), retry, '可再次使用同一個檢查點');
  f.run(60, () => f.missions.getStatus() !== 'active');
  const result = f.missions.getResult()!;
  assert.equal(result.success, true);
  assert.equal(result.retries, 1);
  assert.equal(result.penalties.length, 0, '檢查點之後的扣分不保留');

  f.missions.start(DEF);
  f.missions.update({ dt: 0.1, x: 0, z: 0, telemetry: computeFlightTelemetry(cruise()) });
  f.bus.emit({ type: 'crash', reason: '測試' });
  assert.equal(f.missions.getResult()!.retries, 0, '從頭開始時重試次數歸零');
});

test('檢查點：自由飛行取至少 25 秒前的位置；剛起飛或重試後很快又失敗時的處理', () => {
  const f = flight();
  f.run(20);
  assert.equal(f.recorder.best(f.get().simTime), null);
  f.run(30);
  const point = f.recorder.best(f.get().simTime)!;
  const age = f.get().simTime - point.state.simTime;
  assert.ok(age >= 25 && age <= 36, `檢查點為 ${age.toFixed(1)} 秒前`);
  assert.match(point.label, /秒前/);
  f.set(cloneAircraftState(point.state));
  f.recorder.keep(point);
  f.run(5);
  assert.equal(f.recorder.best(f.get().simTime)?.state, point.state);
});

test('檢查點：地面、低空、失速、大坡度或急降時不保存', () => {
  const ok = computeFlightTelemetry(cruise());
  assert.equal(isSafeToSave(ok), true);
  for (const bad of [{ onGround: true }, { aglFeet: 200 }, { isStalling: true }, { overspeed: true }, { rollDeg: -50 }, { pitchDeg: -15 }, { verticalSpeedFpm: -3000 }]) {
    assert.equal(isSafeToSave({ ...ok, ...bad }), false, JSON.stringify(bad));
  }
});
