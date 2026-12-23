import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CrashInfo } from '../sim/flightPhysics';
import { getAircraftEntry } from '../sim/aircraftCatalog';
import { explainFailure, type FailureReport } from './failure';
import type { MissionFailCode } from './missions/missionTypes';

const a320 = getAircraftEntry('a320neo');
const BASE: CrashInfo = { cause: 'gear', part: 'gear_main_L', sinkRateFpm: 1200, bankDeg: 0, pitchDeg: 2, indicatedKt: 138, gearDown: true, stalled: false };
const crash = (patch: Partial<CrashInfo>): FailureReport =>
  explainFailure({ crash: { ...BASE, ...patch }, failCode: null, failReason: null, config: a320.config, guide: a320.guideSpeeds });
const text = (r: FailureReport) => [r.title, r.cause, ...r.advice].join(' ');

test('失敗說明：落地過重時寫出實際下沉率、機型上限與拉平高度', () => {
  const r = crash({});
  assert.equal(r.title, '落地過重，起落架損毀');
  assert.match(r.cause, /1,200 呎.*約每分鐘 980 呎/);
  assert.match(text(r), /離地約 30 呎/);
});

test('失敗說明：機翼傾斜接地時指出哪一側的發動機先碰地', () => {
  const r = crash({ cause: 'structure', part: 'engine_pod_L', bankDeg: -9, sinkRateFpm: 500 });
  assert.match(r.title, /發動機碰到地面/);
  assert.match(r.cause, /向左傾斜 9 度，左側發動機/);
  assert.match(r.advice[0], /改平/);
});

test('失敗說明：未放起落架、落海、失速、撞地各有對應的作法', () => {
  assert.equal(crash({ cause: 'belly', part: 'belly_rear', gearDown: false, sinkRateFpm: 600 }).title, '沒有放下起落架');
  assert.match(crash({ cause: 'water', part: null }).advice.join(''), /500 呎/);
  assert.match(crash({ cause: 'water', part: null, stalled: true }).advice[0], /先推機頭/);
  assert.equal(crash({ cause: 'structure', part: 'nose_cone', sinkRateFpm: 5000, pitchDeg: -20 }).title, '撞上地面');
  assert.equal(crash({ cause: 'structure', part: 'nose_cone', sinkRateFpm: 700, pitchDeg: -5 }).title, '機頭先碰到地面');
});

test('失敗說明：撞上浮空島時寫出名稱、速度與避開的作法', () => {
  const r = crash({ cause: 'obstacle', part: '浮光群島', indicatedKt: 212, sinkRateFpm: 0 });
  assert.equal(r.title, '撞上浮光群島');
  assert.match(r.cause, /212 節/);
  assert.match(r.advice.join(''), /光環中央.*185 節/);
});

test('失敗說明：所有情況都有原因與 1～3 項作法，且不出現內部代號', () => {
  const reports: FailureReport[] = [];
  for (const cause of ['water', 'gear', 'belly', 'structure'] as const) {
    for (const part of [null, 'engine_pod_R', 'wingtip_R', 'nose_cone', 'roof', 'belly_front']) {
      for (const bankDeg of [0, 12]) for (const sinkRateFpm of [400, 4000]) for (const stalled of [false, true]) for (const gearDown of [false, true]) reports.push(crash({ cause, part, bankDeg, sinkRateFpm, stalled, gearDown }));
    }
  }
  const codes: (MissionFailCode | null)[] = ['earlyLanding', 'gearUp', 'wrongAirport', 'offRunway', 'excursion', 'crash', null];
  for (const failCode of codes) reports.push(explainFailure({ crash: null, failCode, failReason: '測試', config: a320.config, guide: a320.guideSpeeds }));
  for (const r of reports) {
    assert.ok(r.title && r.cause);
    assert.ok(r.advice.length >= 1 && r.advice.length <= 3, text(r));
    assert.doesNotMatch(text(r), /_|undefined|NaN|null/);
  }
});
