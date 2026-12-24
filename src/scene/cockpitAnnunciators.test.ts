import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AutopilotStatus } from '../sim/autopilot';
import type { FlightTelemetry } from '../sim/flightPhysics';
import { AnnunciatorLogic, CAUTION_HOLD_SEC, ecamAlerts } from './cockpitAnnunciators';
import { A350_DISPLAY_LAYOUT } from './cockpitDisplays';

const flight = (over: Partial<FlightTelemetry> = {}) =>
  ({
    crashed: false,
    isStalling: false,
    stallWarning: false,
    overspeed: false,
    tailStrike: false,
    hardLanding: false,
    onGround: false,
    gearProgress: 1,
    aglFeet: 3000,
    throttlePct: 60,
    ...over,
  }) as FlightTelemetry;

const ap = (over: Partial<AutopilotStatus>) => ({ enabled: true, mode: 'hold', ...over }) as AutopilotStatus;

test('主警示燈：失速、超速與低空未放起落架時每秒閃兩次，狀況解除即熄滅', () => {
  for (const over of [{ stallWarning: true }, { overspeed: true }, { gearProgress: 0, aglFeet: 500, throttlePct: 10 }]) {
    const logic = new AnnunciatorLogic();
    assert.equal(logic.update(0.01, flight(over), null).warning, true, '一出現就亮');
    const seen = Array.from({ length: 20 }, () => logic.update(0.05, flight(over), null).warning);
    const edges = seen.filter((v, i) => i > 0 && v !== seen[i - 1]).length;
    assert.ok(edges >= 3 && edges <= 4, `一秒內切換 ${edges} 次`);
    assert.equal(logic.update(0.05, flight(), null).warning, false);
  }
});

test('主警戒燈：重落地後亮起，沒有新項目時到時間熄滅；再次發生會重新亮起', () => {
  const logic = new AnnunciatorLogic();
  const hard = flight({ hardLanding: true, onGround: true });
  assert.deepEqual([logic.update(0.1, hard, null).caution, logic.update(0.1, hard, null).warning], [true, false]);
  assert.equal(logic.update(CAUTION_HOLD_SEC, hard, null).caution, false);
  assert.equal(logic.update(0.1, { ...hard, tailStrike: true }, null).caution, true, '新增項目重新亮起');
  assert.equal(logic.update(0.1, flight(), null).caution, false);
  assert.equal(logic.update(0.1, hard, null).caution, true, '再次重落地');
});

test('自動駕駛指示條：手動全暗、接通亮 AP1 與 A/THR、自動降落再亮 AP2 與 APPR', () => {
  const lamps = (s: AutopilotStatus | null) => {
    const { ap1, ap2, athr, appr } = new AnnunciatorLogic().update(0.1, flight(), s);
    return [ap1, ap2, athr, appr];
  };
  assert.deepEqual(lamps(null), [false, false, false, false]);
  assert.deepEqual(lamps(ap({ enabled: false, mode: 'autoland' })), [false, false, false, false]);
  assert.deepEqual(lamps(ap({})), [true, false, true, false]);
  assert.deepEqual(lamps(ap({ mode: 'autoland' })), [true, true, true, true]);
});

test('EWD 警示清單：警告與注意分級', () => {
  const t = flight({ overspeed: true, hardLanding: true });
  assert.deepEqual(ecamAlerts(t), [
    { text: 'OVERSPEED', level: 'warning' },
    { text: 'HARD LANDING', level: 'caution' },
  ]);
});

test('A350-1000 v42：模型有燈號節點，並列入座艙顯示器', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as { nodes: { name?: string; mesh?: number }[] };
  const name = 'SLX_A350_Cockpit_Annunciators';
  assert.ok(json.nodes.some((n) => n.name === name && n.mesh !== undefined));
  assert.ok(A350_DISPLAY_LAYOUT.screens.some(([n, kind]) => n === name && kind === 'annunciator'));
});
