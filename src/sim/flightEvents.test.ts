import test from 'node:test';
import assert from 'node:assert/strict';
import { detectFlightEvents, type FlightEvent } from './flightEvents';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  stepFlightPhysics,
  type FlightControlInput,
  type FlightTelemetry,
} from './flightPhysics';

const BASE: FlightTelemetry = computeFlightTelemetry(createInitialAircraftState());

function tel(over: Partial<FlightTelemetry>): FlightTelemetry {
  return { ...BASE, ...over };
}

const types = (events: FlightEvent[]) => events.map((e) => e.type);

test('飛行事件：prev 為 null（開始或重置）時不產生事件', () => {
  assert.deepEqual(detectFlightEvents(null, tel({ onGround: false, flaps: 3 })), []);
});

test('飛行事件：狀態沒變時不產生事件', () => {
  assert.deepEqual(detectFlightEvents(BASE, tel({})), []);
});

test('飛行事件：離地與接地，接地下沉率取正值並帶重落地旗標', () => {
  const air = tel({ onGround: false, airspeedKnots: 150 });
  assert.deepEqual(detectFlightEvents(tel({ onGround: true }), air), [{ type: 'liftoff', airspeedKnots: 150 }]);

  const down = detectFlightEvents(
    air,
    tel({ onGround: true, lastTouchdownFpm: -620, hardLanding: true, onRunway: true, airspeedKnots: 138 }),
  );
  assert.deepEqual(down, [{ type: 'touchdown', sinkRateFpm: 620, hard: true, onRunway: true, airspeedKnots: 138 }]);
});

test('飛行事件：起落架桿與收放完成分開回報', () => {
  const lever = detectFlightEvents(tel({ gearDeployed: true, gearProgress: 1 }), tel({ gearDeployed: false, gearProgress: 0.98 }));
  assert.deepEqual(lever, [{ type: 'gearCommand', down: false }]);

  const up = detectFlightEvents(tel({ gearDeployed: false, gearProgress: 0.01 }), tel({ gearDeployed: false, gearProgress: 0 }));
  assert.deepEqual(up, [{ type: 'gearTransitComplete', down: false }]);

  const down = detectFlightEvents(tel({ gearDeployed: true, gearProgress: 0.99 }), tel({ gearDeployed: true, gearProgress: 1 }));
  assert.deepEqual(down, [{ type: 'gearTransitComplete', down: true }]);
});

test('飛行事件：襟翼、失速預警、失速、超速、飛控律、機尾觸地', () => {
  const events = detectFlightEvents(
    tel({ flaps: 1, stallWarning: false, isStalling: false, overspeed: false, controlLaw: 'normal', tailStrike: false }),
    tel({ flaps: 2, stallWarning: true, isStalling: true, overspeed: true, controlLaw: 'direct', tailStrike: true }),
  );
  assert.deepEqual(types(events), ['controlLawChanged', 'tailStrike', 'flapsChanged', 'stallWarning', 'stall', 'overspeed']);
  assert.deepEqual(events.find((e) => e.type === 'flapsChanged'), { type: 'flapsChanged', from: 1, to: 2 });
});

test('飛行事件：墜毀只回報一次墜毀事件，之後不再產生事件', () => {
  const crash = detectFlightEvents(tel({}), tel({ crashed: true, crashReason: '墜海', onGround: false, flaps: 3 }));
  assert.deepEqual(crash, [{ type: 'crash', reason: '墜海' }]);
  assert.deepEqual(detectFlightEvents(tel({ crashed: true }), tel({ crashed: true, flaps: 2 })), []);
});

test('飛行事件整合：模擬起飛會依序得到襟翼不變、離地、收輪指令與收輪完成', () => {
  const s = createInitialAircraftState();
  const input: FlightControlInput = { throttleDelta: 1, pitch: 0, roll: 0, yaw: 0, brake: false };
  const events: FlightEvent[] = [];
  let prev: FlightTelemetry | null = null;
  const dt = 1 / 60;
  for (let t = 0; t < 70 && !s.crashed; t += dt) {
    const now = computeFlightTelemetry(s);
    input.pitch = now.airspeedKnots > 140 && now.pitchDeg < 12 && now.aglFeet < 200 ? 1 : 0;
    // 離地 300 ft 以上收起落架
    if (now.aglFeet > 300 && s.gearDeployed) s.gearDeployed = false;
    stepFlightPhysics(s, input, dt);
    const next = computeFlightTelemetry(s);
    events.push(...detectFlightEvents(prev, next));
    prev = next;
  }
  assert.equal(s.crashed, false, s.crashReason ?? '');
  const seq = types(events).filter((t) => ['liftoff', 'gearCommand', 'gearTransitComplete'].includes(t));
  assert.deepEqual(seq, ['liftoff', 'gearCommand', 'gearTransitComplete']);
  assert.ok(!types(events).includes('touchdown'), '正常起飛不應有接地事件');
});
