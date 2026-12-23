import assert from 'node:assert/strict';
import test from 'node:test';
import { computeFlightTelemetry, createInitialAircraftState, type FlightTelemetry } from '../sim/flightPhysics';
import type { WorldAirport } from '../sim/terrainData';
import { AtcDirector, READBACK_TIMEOUT_SEC, type AtcFrame, type RadioMessage } from './atcDirector';
import type { FlightPhase } from './flightPhase';
import { approachGeometry, runwayEnds } from './navMath';
import { assignedHeading, speakHeading, speakKm, speakNumbers, zhDigits, zhInteger, zhQuantity } from './radioPhrases';
import { handleTowerRequest, towerMenuFor, turnPhrase, verticalPhrase, type TowerContext, type TowerRequest } from './towerController';
import { TRAFFIC_SCRIPTS } from './trafficChatter';

// 無線電：數字念法、對話腳本、複誦流程與主動通話。

const AIRPORTS: WorldAirport[] = [
  { id: 'main', x: 0, z: 1380, heading_deg: 360, length_m: 3000, width_m: 45, elevation_m: 8 },
  { id: 'songshan', x: 16000, z: 1800, heading_deg: 96, length_m: 2605, width_m: 60, elevation_m: 5 },
];
const MAIN_36 = runwayEnds(AIRPORTS[0]).find((e) => e.runway === '36')!;
const BASE = computeFlightTelemetry(createInitialAircraftState());

function ctx(patch: Partial<TowerContext> = {}): TowerContext {
  return {
    airports: AIRPORTS, x: 0, z: 2820, altitudeM: 8, headingDeg: 0, onGround: true, onRunway: true, groundSpeedKt: 0,
    aglFeet: 0, windFromDeg: 340, windSpeedKt: 8, weatherExtra: null, destinationId: null, ...patch,
  };
}

/** 模擬每 0.1 秒一幀，收集送出的訊息 */
class Radio {
  public log: RadioMessage[] = [];
  public frame: AtcFrame = {
    dt: 0.1, telemetry: BASE, x: 0, z: 2820, phase: 'parked', hasFlown: false, takeoffCleared: false, landingEnd: null,
    approach: null, missionActive: false, destinationId: null, airports: AIRPORTS, chatter: false,
  };
  constructor(public readonly atc = new AtcDirector(() => 0)) {}
  run(seconds: number, patch: Partial<Omit<AtcFrame, 'telemetry'>> & { t?: Partial<FlightTelemetry> } = {}): RadioMessage[] {
    const { t, ...rest } = patch;
    this.frame = { ...this.frame, ...rest, telemetry: { ...this.frame.telemetry, ...t } };
    const from = this.log.length;
    for (let i = 0; i < Math.round(seconds * 10); i++) this.log.push(...this.atc.update(this.frame));
    return this.log.slice(from);
  }
  request(r: TowerRequest, patch: Partial<TowerContext> = {}) {
    const reply = handleTowerRequest(r, ctx(patch));
    this.atc.exchange(reply);
    return reply;
  }
}

/** 主機場 36 跑道五邊、距跑道頭 distanceM、在 3° 下滑道附近 */
function onFinal(distanceM: number, glideOffsetM = 0) {
  const z = MAIN_36.thresholdZ + distanceM;
  const altitudeM = MAIN_36.elevationM + (distanceM + 300) * Math.tan((3 * Math.PI) / 180) + glideOffsetM;
  return {
    x: 0, z, approach: approachGeometry(MAIN_36, 0, z, altitudeM), hasFlown: true, phase: 'approach' as FlightPhase,
    t: {
      onGround: false, onRunway: false, headingDeg: 0, aglFeet: altitudeM * 3.28, altitudeFeet: altitudeM * 3.28,
      verticalSpeedFpm: -700, throttlePct: 35, gearDeployed: true, groundSpeedKnots: 140,
    },
  };
}

test('無線電數字：一般念法，百千萬用「兩」，跑道與呼號逐位念', () => {
  const cases: [number, string][] = [
    [0, '零'], [2, '二'], [10, '十'], [12, '十二'], [20, '二十'], [105, '一百零五'], [110, '一百一十'], [200, '兩百'], [250, '兩百五十'],
    [1500, '一千五百'], [2000, '兩千'], [3050, '三千零五十'], [10_000, '一萬'], [12_500, '一萬兩千五百'], [20_300, '兩萬零三百'],
  ];
  for (const [n, zh] of cases) assert.equal(zhInteger(n), zh);
  assert.equal(zhDigits('09'), '零九');
  assert.equal(zhQuantity(2), '兩');
  assert.equal(zhQuantity(3.4, 1), '三點四');
  assert.equal(speakKm(9960), '十公里');
  assert.equal(speakKm(234_000), '兩百三十公里');
  assert.equal(speakNumbers('雲幕 1,600 呎'), '雲幕 一千六百 呎');
  assert.equal(assignedHeading(2), 360);
  assert.equal(speakHeading(182.4), '航向一百八十度');
});

test('無線電：所有塔台與他機的朗讀文字都不含阿拉伯數字與空白', () => {
  const requests: TowerRequest[] = ['takeoff', 'landing', 'weather', 'nearest', 'goAround', 'radioCheck', 'vacated', 'emergency'];
  const contexts = [ctx(), ctx({ onGround: false, onRunway: false, z: -9000, altitudeM: 900, weatherExtra: '降雨，能見度 4 公里，雲幕 1,600 呎', destinationId: 'songshan' })];
  for (const r of requests) {
    for (const c of contexts) {
      const reply = handleTowerRequest(r, c);
      const lines = [reply.pilot, reply.tower, reply.readback?.readback, reply.readback?.repeat, reply.readback?.unable?.reply];
      for (const l of lines) if (l) assert.doesNotMatch(l.speech, /[0-9\s]/, `${r}：${l.speech}`);
    }
  }
  for (const s of TRAFFIC_SCRIPTS) for (const l of s.lines) assert.doesNotMatch(l.speech, /[0-9\s@]/, l.speech);
});

test('無線電選單：依地面、空中、已指定跑道與緊急狀況調整，起飛許可固定在第一項', () => {
  const base = { onGround: true, hasFlown: false, approachAssigned: false, emergency: false };
  const ids = (p: Partial<typeof base>) => towerMenuFor({ ...base, ...p }).map((i) => i.request);
  assert.equal(ids({})[0], 'takeoff');
  assert.equal(ids({ hasFlown: true })[0], 'vacated');
  assert.ok(!ids({ onGround: false }).includes('goAround'), '尚未進場不顯示重飛');
  assert.deepEqual(ids({ onGround: false, approachAssigned: true }).slice(0, 2), ['landing', 'goAround']);
  assert.ok(!ids({ onGround: false, emergency: true }).includes('emergency'));
});

test('無線電：轉向與高度指示依目前狀態給左右轉、爬升或保持', () => {
  assert.match(turnPhrase(10, 90).text, /^右轉航向 090/);
  assert.match(turnPhrase(10, 300).text, /^左轉航向 300/);
  assert.match(turnPhrase(85, 90).text, /^保持航向/);
  assert.match(verticalPhrase(5000, 2000).text, /^下降至/);
  assert.match(verticalPhrase(800, 2000).text, /^爬升至/);
  assert.match(verticalPhrase(2100, 2000).text, /^保持/);
});

test('複誦：本機先說、塔台後說；玩家按 1 複誦後塔台回「複誦正確」', () => {
  const r = new Radio();
  r.request('takeoff');
  const first = r.run(0.1);
  assert.deepEqual(first.map((m) => m.station), ['pilot'], '塔台等本機說完才回覆');
  const reply = r.run(6);
  assert.deepEqual(reply.map((m) => m.station), ['tower']);
  assert.match(r.atc.getPrompt()!.options[0], /跑道 36 可以起飛/);
  assert.equal(r.atc.getPrompt()!.options.length, 3);
  assert.equal(r.atc.respond(0), true);
  assert.equal(r.atc.getPrompt(), null);
  const after = r.run(20);
  assert.deepEqual(after.map((m) => m.station), ['pilot', 'tower']);
  assert.equal(after[1].text, '複誦正確。');
  assert.equal(r.atc.respond(0), false, '沒有等待中的複誦');
});

test('複誦：逾時由副駕駛代答；請再說一次會重複並重新等待；無法遵守取消許可', () => {
  const r = new Radio();
  r.request('takeoff');
  r.run(6);
  r.atc.respond(1);
  const again = r.run(18);
  assert.deepEqual(again.map((m) => m.station), ['pilot', 'tower']);
  assert.ok(r.atc.getPrompt(), '重複後重新等待');
  const late = r.run(10 + READBACK_TIMEOUT_SEC);
  assert.equal(late[0].station, 'copilot');

  r.request('takeoff');
  r.run(12);
  r.atc.respond(2);
  const cancelled = r.run(20);
  assert.equal(cancelled.at(-1)?.effect, 'takeoffCancelled');
});

test('移交：起飛許可後通過 1,200 呎移交近場台；任務中與未獲許可時不移交', () => {
  const r = new Radio();
  r.atc.notifyLiftoff(true, false);
  const climb = { phase: 'climb' as FlightPhase, hasFlown: true, t: { onGround: false, onRunway: false, aglFeet: 800, verticalSpeedFpm: 1800 } };
  assert.equal(r.run(5, climb).length, 0);
  const said = r.run(60, { t: { aglFeet: 1300 } });
  assert.deepEqual(said.map((m) => m.station), ['tower', 'copilot', 'copilot', 'approach']);
  assert.match(said[3].text, /雷達已識別/);

  for (const [cleared, mission] of [[false, false], [true, true]] as const) {
    const q = new Radio();
    q.atc.notifyLiftoff(cleared, mission);
    assert.equal(q.run(30, { ...climb, t: { ...climb.t, aglFeet: 2000 } }).length, 0);
  }
});

test('進場：建立五邊後塔台主動許可落地，只說一次；任務中且未請求時保持安靜', () => {
  const r = new Radio();
  const said = r.run(30, onFinal(8000));
  assert.match(said[0].text, /跑道 36 可以落地/);
  assert.equal(said.filter((m) => m.station === 'tower').length, 1);
  assert.equal(r.run(30, onFinal(3000)).length, 0);

  const quiet = new Radio();
  assert.equal(quiet.run(30, { ...onFinal(8000), missionActive: true }).length, 0);
  assert.ok(quiet.run(5, { ...onFinal(7000), missionActive: true, landingEnd: MAIN_36 }).length > 0, '玩家請求過的進場仍給許可');
});

test('進場提醒：未放起落架與高度過低；落地許可後加滿油門爬升視為重飛', () => {
  const r = new Radio();
  r.run(25, { ...onFinal(8000), landingEnd: MAIN_36 });
  const gear = r.run(5, { ...onFinal(6000), t: { ...onFinal(6000).t, gearDeployed: false } });
  assert.match(gear[0].text, /起落架沒有放下/);
  const low = r.run(5, onFinal(5000, -160));
  assert.match(low[0].text, /高度過低/);
  const f = onFinal(3000);
  r.run(10, onFinal(4000));
  const around = r.run(8, { ...f, t: { ...f.t, throttlePct: 100, verticalSpeedFpm: 1500 } });
  assert.equal(around[0].effect, 'goAround');
  assert.match(around[0].text, /看到你重飛/);
});

test('落地後：塔台致意一次，減速後副駕駛聯絡地面台', () => {
  const r = new Radio();
  r.run(25, { ...onFinal(8000), landingEnd: MAIN_36 });
  r.atc.notifyTouchdown('main', true);
  r.atc.notifyTouchdown('main', true);
  const roll = r.run(12, { phase: 'rollout', approach: null, t: { onGround: true, onRunway: true, aglFeet: 0, groundSpeedKnots: 90, verticalSpeedFpm: 0 } });
  assert.equal(roll.filter((m) => /歡迎來到/.test(m.text)).length, 1);
  const taxi = r.run(20, { phase: 'taxi', t: { groundSpeedKnots: 15 } });
  assert.deepEqual(taxi.map((m) => m.station), ['copilot', 'ground']);
  assert.equal(r.run(40).length, 0);
});

test('緊急狀況：指定最近機場優先落地，選單改為一般進場', () => {
  const r = new Radio();
  const reply = r.request('emergency', { onGround: false, onRunway: false, x: 14000, z: 9000, altitudeM: 1200 });
  assert.equal(reply.landingEnd?.airportId, 'songshan');
  assert.equal(r.atc.inEmergency, true);
  r.atc.reset();
  assert.equal(r.atc.inEmergency, false);
});

test('他機對話：只在平靜階段播放，任務、最後進場與關閉設定時不播放', () => {
  const quiet = { chatter: true };
  const parked = new Radio();
  const said = parked.run(90, quiet);
  assert.ok(said.some((m) => m.station === 'traffic'), '停機時應聽到他機對話');
  assert.ok(said.every((m) => m.speech.length > 0));
  assert.equal(new Radio().run(300, { chatter: false }).length, 0);
  assert.equal(new Radio().run(300, { chatter: true, missionActive: true }).length, 0);
  const busy = new Radio();
  busy.run(30, onFinal(8000));
  assert.equal(busy.run(300, { ...onFinal(3000), phase: 'final', chatter: true }).length, 0);
});

test('關閉本機發話朗讀：仍有字幕但不朗讀，塔台照常', () => {
  const r = new Radio();
  r.atc.pilotVoice = false;
  r.request('radioCheck');
  const said = r.run(5);
  assert.equal(said[0].speech, '');
  assert.ok(said[0].text.length > 0);
  assert.ok(said[1].speech.length > 0);
});
