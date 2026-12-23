import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import { DEFAULT_SETTINGS, parseSettings } from '../game/settings';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  FIXED_TIME_STEP,
  stepFlightPhysics,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import type { WorldAirport } from '../sim/terrainData';
import { CalloutTracker } from './callouts';
import { adviseFlight } from './flightAdvisor';
import { nextFlightPhase, type FlightPhase } from './flightPhase';
import { GuidanceCenter, type SpeechSink } from './GuidanceCenter';
import { computeLandingReport, GuidanceSystem } from './GuidanceSystem';
import { DEFAULT_GUIDANCE_SETTINGS, parseGuidanceSettings, type GuidanceMessage } from './guidanceTypes';
import {
  AIM_POINT_M,
  approachGeometry,
  bearingTo,
  chooseLandingEnd,
  detectApproachEnd,
  runwayDesignator,
  runwayEnds,
  windComponents,
} from './navMath';
import { isRoboticVoice, rankChineseVoices, resolveVoices, speechWatchdogSec } from './SpeechOutput';
import { handleTowerRequest, type TowerContext } from './towerController';
import { parseVoiceCommand } from './voiceCommands';

const AIRPORTS: WorldAirport[] = [
  { id: 'main', x: 0, z: 1380, heading_deg: 360, length_m: 3000, width_m: 45, elevation_m: 8 },
  { id: 'songshan', x: 16179.4, z: 1838.9, heading_deg: 96, length_m: 2605, width_m: 60, elevation_m: 6 },
  { id: 'hualien', x: 19484.1, z: 59685.7, heading_deg: 28, length_m: 2750, width_m: 45, elevation_m: 14 },
];

const MAIN_36 = runwayEnds(AIRPORTS[0]).find((e) => e.runway === '36')!;
const TAN3 = Math.tan((3 * Math.PI) / 180);

function telemetry(patch: Partial<FlightTelemetry> = {}): FlightTelemetry {
  return { ...computeFlightTelemetry(createInitialAircraftState()), ...patch };
}

// ---------------------------------------------------------------------------
// 導航幾何
// ---------------------------------------------------------------------------

test('導航：跑道編號與兩端跑道頭位置', () => {
  assert.equal(runwayDesignator(360), '36');
  assert.equal(runwayDesignator(0), '36');
  assert.equal(runwayDesignator(96), '10');
  assert.equal(runwayDesignator(276), '28');
  assert.equal(runwayDesignator(28), '03');
  assert.equal(runwayDesignator(208), '21');
  const ends = runwayEnds(AIRPORTS[0]);
  assert.deepEqual(ends.map((e) => e.runway), ['36', '18']);
  // 36 向北落地 → 跑道頭在南端 z = 2,880；18 向南 → 北端 z = −120
  assert.ok(Math.abs(ends[0].thresholdZ - 2880) < 1e-6);
  assert.ok(Math.abs(ends[1].thresholdZ + 120) < 1e-6);
  assert.ok(Math.abs(ends[0].thresholdX) < 1e-6);
});

test('導航：方位角（北 0、東 90、南 180、西 270）', () => {
  assert.ok(Math.abs(bearingTo(0, 0, 0, -100) - 0) < 1e-6);
  assert.ok(Math.abs(bearingTo(0, 0, 100, 0) - 90) < 1e-6);
  assert.ok(Math.abs(bearingTo(0, 0, 0, 100) - 180) < 1e-6);
  assert.ok(Math.abs(bearingTo(0, 0, -100, 0) - 270) < 1e-6);
});

test('導航：正好在 3° 下滑道與中心線上時偏差為 0；右偏與偏高的符號', () => {
  const d = 5000; // 跑道頭南方 5 km
  const onPath = approachGeometry(MAIN_36, 0, 2880 + d, 8 + (d + AIM_POINT_M) * TAN3);
  assert.ok(Math.abs(onPath.glideDevDeg) < 1e-6, `glide ${onPath.glideDevDeg}`);
  assert.ok(Math.abs(onPath.locDevDeg) < 1e-6);
  assert.ok(Math.abs(onPath.along + d) < 1e-6);
  const right = approachGeometry(MAIN_36, 200, 2880 + d, 8 + (d + AIM_POINT_M) * TAN3 + 150);
  assert.ok(right.cross > 0 && right.locDevDeg > 0, '東側 = 向北落地時的右側');
  assert.ok(right.glideDevDeg > 1, '高 150 m 應明顯偏高');
});

test('導航：逆風選跑道、無風依航向；風分量', () => {
  assert.equal(chooseLandingEnd(AIRPORTS[0], 90, 180, 15).runway, '18');
  assert.equal(chooseLandingEnd(AIRPORTS[0], 90, 0, 15).runway, '36');
  assert.equal(chooseLandingEnd(AIRPORTS[0], 170, 0, 2).runway, '18');
  const wc = windComponents(360, 90, 20);
  assert.ok(Math.abs(wc.head) < 1e-6 && Math.abs(wc.cross - 20) < 1e-6, '風從 090 吹向 36 跑道 = 右側正側風');
});

test('導航：自動偵測進場跑道（需在前方錐形內且航向一致）', () => {
  const g = detectApproachEnd(AIRPORTS, 0, 2880 + 8000, 450, 0);
  assert.equal(g?.end.runway, '36');
  assert.equal(detectApproachEnd(AIRPORTS, 0, 2880 + 8000, 450, 180), null, '背對跑道不算進場');
  assert.equal(detectApproachEnd(AIRPORTS, 0, 2880 + 40000, 450, 0), null, '超過 25 km 不算');
});

// ---------------------------------------------------------------------------
// 訊息中心
// ---------------------------------------------------------------------------

class FakeSpeech implements SpeechSink {
  public spoken: { text: string; interrupt: boolean }[] = [];
  public cancels = 0;
  speak(m: GuidanceMessage, interrupt: boolean): void {
    this.spoken.push({ text: m.speech, interrupt });
  }
  cancel(): void {
    this.cancels++;
  }
}

test('訊息中心：去重冷卻、字幕過期、指引關閉時略過 guide 頻道', () => {
  const c = new GuidanceCenter();
  assert.ok(c.post({ text: '偏高', key: 'gs', cooldownSec: 5 }));
  assert.equal(c.post({ text: '偏高', key: 'gs', cooldownSec: 5 }), null);
  c.update(5.1);
  assert.ok(c.post({ text: '偏高', key: 'gs', cooldownSec: 5 }));
  assert.equal(c.getSubtitles().length, 1, '同鍵字幕被取代而非重複');
  c.update(20);
  assert.equal(c.getSubtitles().length, 0);
  c.setHintsEnabled(false);
  assert.equal(c.post({ text: '提示' }), null);
  assert.ok(c.post({ text: '塔台', channel: 'tower' }), '塔台不受指引開關影響');
});

test('訊息中心：報高與高優先訊息中斷朗讀，本機發話只有提供朗讀文字才朗讀', () => {
  const c = new GuidanceCenter();
  const s = new FakeSpeech();
  c.setSpeechSink(s);
  c.post({ text: '一般提示', priority: 'advice' });
  c.post({ text: '五百', channel: 'callout', priority: 'caution' });
  c.post({ text: '我說的話', channel: 'pilot', speech: '' });
  c.post({ text: '只顯示', speech: '' });
  c.post({ text: '失速', priority: 'warning' });
  assert.deepEqual(s.spoken, [
    { text: '一般提示', interrupt: false },
    { text: '五百', interrupt: true },
    { text: '失速', interrupt: true },
  ]);
});

test('訊息中心：訂閱者收到訊息、例外不影響其他訂閱者', () => {
  const c = new GuidanceCenter();
  const got: string[] = [];
  const warn = console.warn;
  console.warn = () => {};
  try {
    c.subscribe(() => {
      throw new Error('x');
    });
    const off = c.subscribe((m) => got.push(m.text));
    c.post({ text: 'A', channel: 'mission' });
    off();
    c.post({ text: 'B', channel: 'mission' });
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(got, ['A']);
});

// ---------------------------------------------------------------------------
// 飛行階段、指引規則、報高
// ---------------------------------------------------------------------------

test('飛行階段：停機 → 起飛滾行 → 爬升 → 進場 → 最後進場 → 落地滾行 → 滑行', () => {
  let p: FlightPhase = 'parked';
  const step = (patch: Partial<FlightTelemetry>, hasFlown: boolean, dist: number | null = null) =>
    (p = nextFlightPhase(p, { telemetry: telemetry(patch), hasFlown, approachDistanceM: dist }));
  assert.equal(step({ onGround: true, groundSpeedKnots: 0, throttlePct: 0 }, false), 'parked');
  assert.equal(step({ onGround: true, onRunway: true, throttlePct: 100, groundSpeedKnots: 50 }, false), 'takeoffRoll');
  assert.equal(step({ onGround: false, aglFeet: 30, verticalSpeedFpm: 1500 }, true), 'climb');
  assert.equal(step({ onGround: false, aglFeet: 3500, verticalSpeedFpm: 0 }, true), 'cruise');
  assert.equal(step({ onGround: false, aglFeet: 2500, verticalSpeedFpm: -700 }, true, 15000), 'approach');
  assert.equal(step({ onGround: false, aglFeet: 1200, verticalSpeedFpm: -700 }, true, 6000), 'final');
  assert.equal(step({ onGround: true, groundSpeedKnots: 120 }, true), 'rollout');
  assert.equal(step({ onGround: true, groundSpeedKnots: 20, throttlePct: 0 }, true), 'taxi');
  assert.equal(step({ crashed: true }, true), 'crashed');
});

test('指引：起飛前依序提示襟翼、請求起飛、推油門；抬輪與收起落架', () => {
  const base = { hasFlown: false, landingEnd: null, approach: null, x: 0, z: 2820, missionActive: false };
  const t0 = telemetry({ onGround: true, onRunway: true, flaps: 0, gearDeployed: true });
  assert.equal(adviseFlight({ ...base, phase: 'parked', telemetry: t0, takeoffCleared: false }).nextStep?.keyHint, 'F');
  const t1 = telemetry({ onGround: true, onRunway: true, flaps: 1 });
  const parked = adviseFlight({ ...base, phase: 'parked', telemetry: t1, takeoffCleared: false }).nextStep;
  assert.equal(parked?.keyHint, 'W', '塔台許可為可選，不擋住起飛');
  assert.match(parked?.text ?? '', /按 T/);
  assert.equal(adviseFlight({ ...base, phase: 'parked', telemetry: t1, takeoffCleared: true }).nextStep?.keyHint, 'W');
  const roll = adviseFlight({ ...base, phase: 'takeoffRoll', telemetry: telemetry({ throttlePct: 100, airspeedKnots: 145, onGround: true }), takeoffCleared: true });
  assert.equal(roll.nextStep?.keyHint, '↓');
  assert.ok(roll.messages.some((m) => m.text === '抬輪' && m.channel === 'callout'));
  const climb = adviseFlight({
    ...base,
    hasFlown: true,
    phase: 'climb',
    telemetry: telemetry({ onGround: false, gearDeployed: true, verticalSpeedFpm: 1800, aglFeet: 200 }),
    takeoffCleared: true,
  });
  assert.equal(climb.nextStep?.keyHint, 'G');
});

test('指引：進場偏高、偏右與未放起落架的提示；任務中只保留安全與偏差提示', () => {
  const d = 6000;
  const g = approachGeometry(MAIN_36, 250, 2880 + d, 8 + (d + AIM_POINT_M) * TAN3 + 200);
  const t = telemetry({ onGround: false, aglFeet: 900, gearDeployed: false, flaps: 3, airspeedKnots: 140, verticalSpeedFpm: -700 });
  const ctx = { phase: 'final' as const, telemetry: t, hasFlown: true, takeoffCleared: true, landingEnd: MAIN_36, approach: g, x: 250, z: 2880 + d, missionActive: false };
  const keys = adviseFlight(ctx).messages.map((m) => m.key);
  assert.ok(keys.includes('gsHigh'));
  assert.ok(keys.includes('locRight'));
  assert.ok(keys.includes('gearNotDown'));
  assert.ok(keys.includes('unstable'));
  const missionKeys = adviseFlight({ ...ctx, missionActive: true }).messages.map((m) => m.key);
  assert.ok(missionKeys.includes('gsHigh') && missionKeys.includes('gearNotDown'));
  assert.ok(!missionKeys.includes('gearDownApp'), '任務中略過一般建議');
});

test('報高：起落架放下下降時依序報出，20 呎油門未收改報「收油門」，爬升後重新啟用', () => {
  const c = new CalloutTracker();
  const heard: string[] = [];
  for (let agl = 1200; agl >= 0; agl -= 5) heard.push(...c.update(agl, -700, true, false, agl < 25 ? 30 : 30));
  assert.deepEqual(heard, ['一千', '五百', '四百', '三百', '兩百', '一百', '五十', '四十', '三十', '收油門', '十']);
  assert.deepEqual(c.update(500, -700, true, false, 0), [], '不重複');
  c.update(1500, 2000, true, false, 100);
  assert.deepEqual(c.update(1000, -700, true, false, 0), ['一千'], '重飛後重新武裝');
  const up = new CalloutTracker();
  assert.deepEqual([...up.update(600, -700, false, false, 0), ...up.update(400, -700, false, false, 0)], [], '起落架收起不報');
});

// ---------------------------------------------------------------------------
// 塔台、語音指令、落地評分
// ---------------------------------------------------------------------------

function towerCtx(patch: Partial<TowerContext>): TowerContext {
  return {
    airports: AIRPORTS,
    x: 0,
    z: 2820,
    altitudeM: 8,
    headingDeg: 0,
    onGround: true,
    onRunway: true,
    groundSpeedKt: 0,
    aglFeet: 0,
    windFromDeg: 270,
    windSpeedKt: 8,
    weatherExtra: null,
    destinationId: null,
    ...patch,
  };
}

test('塔台：跑道上請求起飛獲准，跑道外或空中不准', () => {
  const ok = handleTowerRequest('takeoff', towerCtx({}));
  assert.equal(ok.granted, true);
  assert.match(ok.tower.text, /跑道 36 可以起飛/);
  assert.match(ok.tower.text, /風 270 度 8 節/);
  assert.equal(handleTowerRequest('takeoff', towerCtx({ onRunway: false })).granted, false);
  assert.equal(handleTowerRequest('takeoff', towerCtx({ onGround: false })).granted, false);
});

test('塔台：降落請求依目的地導向五邊定位點；已建立進場則許可落地', () => {
  const far = handleTowerRequest('landing', towerCtx({ onGround: false, x: 0, z: 1000, altitudeM: 1500, headingDeg: 0, windSpeedKt: 0, destinationId: 'songshan' }));
  assert.equal(far.granted, true);
  assert.equal(far.landingEnd?.airportId, 'songshan');
  assert.match(far.tower.text, /五邊定位點/);
  const est = handleTowerRequest('landing', towerCtx({ onGround: false, x: 0, z: 2880 + 8000, altitudeM: 450, headingDeg: 0, windSpeedKt: 0 }));
  assert.match(est.tower.text, /跑道 36 可以落地/);
  const wx = handleTowerRequest('weather', towerCtx({ weatherExtra: '小雨，能見度 5 公里', windFromDeg: 90, windSpeedKt: 20 }));
  assert.match(wx.tower.text, /小雨，能見度 5 公里/);
  assert.match(wx.tower.text, /側風約 20 節/);
  assert.match(handleTowerRequest('nearest', towerCtx({ x: 11000, z: 1800, onGround: false, onRunway: false })).tower.text, /最近機場為松山機場/);
});

test('語音指令：常見說法、誤辨字與無法辨識', () => {
  assert.deepEqual(parseVoiceCommand('塔台 請求起飛'), { kind: 'tower', request: 'takeoff' });
  assert.deepEqual(parseVoiceCommand('请求降落'), { kind: 'tower', request: 'landing' });
  assert.deepEqual(parseVoiceCommand('放下起落價'), { kind: 'gear', down: true });
  assert.deepEqual(parseVoiceCommand('收起落架'), { kind: 'gear', down: false });
  assert.deepEqual(parseVoiceCommand('收今翼'), { kind: 'flaps', direction: -1 });
  assert.deepEqual(parseVoiceCommand('重飛'), { kind: 'tower', request: 'goAround' });
  assert.deepEqual(parseVoiceCommand('最近的機場在哪'), { kind: 'tower', request: 'nearest' });
  assert.deepEqual(parseVoiceCommand('下一步怎麼做'), { kind: 'nextStep' });
  assert.equal(parseVoiceCommand('今天晚餐吃什麼'), null);
});

test('落地評分：跑道上柔和接地為優秀；重落地、跑道外', () => {
  const good = computeLandingReport(AIRPORTS, 1, 2880 - 400, 150, 135, true, false);
  assert.equal(good.runway, '36');
  assert.equal(good.grade, '優秀');
  assert.ok(Math.abs((good.touchdownDistanceM ?? 0) - 400) < 1);
  assert.equal(computeLandingReport(AIRPORTS, 0, 2480, 700, 135, true, true).grade, '重落地');
  const off = computeLandingReport(AIRPORTS, 500, 2480, 150, 135, false, false);
  assert.equal(off.grade, '跑道外');
  assert.equal(off.airportId, null);
});

test('中文聲音排序：zh-TW 本機優先，非中文排除', () => {
  const ranked = rankChineseVoices([
    { name: 'Samantha', lang: 'en-US', localService: true },
    { name: 'Google 國語（臺灣）', lang: 'zh-TW', localService: false },
    { name: 'Meijia', lang: 'zh-TW', localService: true },
    { name: 'Tingting', lang: 'zh-CN', localService: true },
  ]);
  assert.deepEqual(ranked.map((v) => v.name), ['Meijia', 'Google 國語（臺灣）', 'Tingting']);
});

test('設定：指引設定保存與驗證', () => {
  assert.deepEqual(DEFAULT_SETTINGS.guidance, DEFAULT_GUIDANCE_SETTINGS);
  const g = parseGuidanceSettings({ hints: false, voice: 'x', speechRate: 9 });
  assert.equal(g.hints, false);
  assert.equal(g.voice, DEFAULT_GUIDANCE_SETTINGS.voice);
  assert.equal(g.speechRate, 1.5);
  assert.deepEqual(parseSettings({}).guidance, DEFAULT_GUIDANCE_SETTINGS);
});

// ---------------------------------------------------------------------------
// 整合：以真實物理跑一次起飛
// ---------------------------------------------------------------------------

test('整合：T 開選單、1 請求起飛，滿推力滾行抬輪後依序經過起飛滾行與爬升階段', () => {
  const events = new EventBus<GameEvent>();
  const got: GameEvent[] = [];
  events.onAny((e) => got.push(e));
  let gearToggles = 0;
  const speech = new FakeSpeech();
  const g = new GuidanceSystem(
    events,
    { toggleGear: () => gearToggles++, stepFlaps: () => {}, cycleAutobrake: () => {}, toggleSpeedbrake: () => {} },
    { speech, speechInput: false, airports: () => AIRPORTS },
  );
  const s = createInitialAircraftState();
  const frame = (dt: number) => g.update({ dt, telemetry: computeFlightTelemetry(s), x: s.position.x, z: s.position.z });
  frame(0.3);
  assert.equal(g.handleKeyDown('KeyT', false), true);
  assert.equal(g.getSnapshot().radio.menuOpen, true);
  assert.equal(g.handleKeyDown('Digit1', false), true);
  assert.equal(g.getSnapshot().radio.menuOpen, false);
  const ex = got.find((e) => e.type === 'towerExchange');
  assert.ok(ex && ex.type === 'towerExchange' && ex.granted, '跑道上請求起飛應獲准');
  assert.equal(g.handleKeyDown('KeyW', false), false, '飛行按鍵不攔截');

  // 起飛：140 kt 抬頭
  let t = 0;
  let acc = 0;
  while (t < 60) {
    const tel = computeFlightTelemetry(s);
    const pitch = tel.airspeedKnots >= 140 && tel.pitchDeg < 12 ? 0.7 : 0;
    stepFlightPhysics(s, { throttleDelta: 1, pitch, roll: 0, yaw: 0, brake: false }, FIXED_TIME_STEP);
    t += FIXED_TIME_STEP;
    acc += FIXED_TIME_STEP;
    if (acc >= 1 / 30) {
      frame(acc);
      acc = 0;
    }
  }
  const phases = got.filter((e) => e.type === 'flightPhaseChanged').map((e) => (e.type === 'flightPhaseChanged' ? e.to : ''));
  assert.deepEqual(phases.slice(0, 2), ['takeoffRoll', 'climb']);
  assert.ok(speech.spoken.some((x) => x.text === '抬輪'), '應報抬輪');
  assert.ok(speech.spoken.some((x) => x.text.includes('收起落架')), '正爬升後提示收起落架');
  g.performIntent({ kind: 'gear', down: false });
  assert.equal(gearToggles, 1, '語音「收起落架」觸發一次');
  g.dispose();
});

test('整合：重飛後取消原落地跑道並改為爬升，1,500 呎以上才恢復進場判定', () => {
  const events = new EventBus<GameEvent>();
  const g = new GuidanceSystem(
    events,
    { toggleGear: () => {}, stepFlaps: () => {}, cycleAutobrake: () => {}, toggleSpeedbrake: () => {} },
    { speech: null, speechInput: false, airports: () => AIRPORTS },
  );
  // 36 跑道五邊 4 km、約 700 呎，航向 360
  const x = 0;
  const z = 2880 + 4000;
  const fly = (patch: Partial<FlightTelemetry>) =>
    g.update({ dt: 0.3, telemetry: telemetry({ onGround: false, onRunway: false, headingDeg: 0, gearDeployed: true, flaps: 3, ...patch }), x, z });
  fly({ aglFeet: 700, altitudeFeet: 726, verticalSpeedFpm: -700 });
  g.requestTower('landing');
  fly({ aglFeet: 690, altitudeFeet: 716, verticalSpeedFpm: -700 });
  assert.equal(g.getPhase(), 'final');
  g.requestTower('goAround');
  fly({ aglFeet: 750, altitudeFeet: 776, verticalSpeedFpm: 1500 });
  assert.equal(g.getPhase(), 'climb', '重飛後仍在進場錐形內也應為爬升');
  assert.equal(g.getSnapshot().approach, null);
  fly({ aglFeet: 1600, altitudeFeet: 1626, verticalSpeedFpm: -800 });
  assert.notEqual(g.getPhase(), 'climb', '1,500 呎以上恢復進場判定');
  g.dispose();
});

test('報高的 HUD 顯示文字：高度轉數字、收油門顯示 RETARD', async () => {
  const { calloutHudText } = await import('./callouts');
  assert.equal(calloutHudText('五百'), '500');
  assert.equal(calloutHudText('十'), '10');
  assert.equal(calloutHudText('收油門'), 'RETARD');
});

test('聲音選擇：指定名稱存在時採用，否則自動；塔台自動時取同語系另一個聲音', () => {
  const ranked = rankChineseVoices([
    { name: 'Google 國語（臺灣）', lang: 'zh-TW', localService: false },
    { name: 'Meijia', lang: 'zh-TW', localService: true },
    { name: 'Tingting', lang: 'zh-CN', localService: true },
  ]);
  assert.equal(ranked[0].name, 'Meijia');
  assert.deepEqual(resolveVoices(ranked, null, null), { guide: 'Meijia', tower: 'Google 國語（臺灣）' });
  assert.deepEqual(resolveVoices(ranked, 'Tingting', null), { guide: 'Tingting', tower: 'Tingting' });
  assert.deepEqual(resolveVoices(ranked, '不存在的聲音', 'Tingting'), { guide: 'Meijia', tower: 'Tingting' });
  assert.deepEqual(resolveVoices([], 'Meijia', null), { guide: null, tower: null });
});

test('聲音選擇：機械感重的聲音不自動當塔台，但可手動指定', () => {
  assert.equal(isRoboticVoice({ name: 'Eddy（中文（台灣））' }), true);
  assert.equal(isRoboticVoice({ name: '奶奶', voiceURI: 'com.apple.eloquence.zh-TW.Grandma' }), true);
  assert.equal(isRoboticVoice({ name: 'Meijia', voiceURI: 'com.apple.voice.compact.zh-TW.Meijia' }), false);
  const mac = rankChineseVoices([
    { name: 'Eddy (Chinese (Taiwan))', lang: 'zh-TW', localService: true },
    { name: 'Flo (Chinese (Taiwan))', lang: 'zh-TW', localService: true },
    { name: 'Meijia', lang: 'zh-TW', localService: true },
    { name: 'Tingting', lang: 'zh-CN', localService: true },
  ]);
  assert.equal(mac[0].name, 'Meijia');
  assert.equal(mac.at(-1)?.name, 'Tingting', '台灣的機械音仍排在其他地區聲音之前');
  assert.deepEqual(resolveVoices(mac, null, null), { guide: 'Meijia', tower: 'Meijia' });
  assert.equal(resolveVoices(mac, null, 'Eddy (Chinese (Taiwan))').tower, 'Eddy (Chinese (Taiwan))');
});

test('聲音選擇：塔台自動時優先採用已知的台灣男聲，高音質版本排在一般版本之前', () => {
  const edge = rankChineseVoices([
    { name: 'Microsoft HsiaoChen Online (Natural) - Chinese (Taiwan)', lang: 'zh-TW', localService: false },
    { name: 'Microsoft HsiaoYu Online (Natural) - Chinese (Taiwanese Mandarin)', lang: 'zh-TW', localService: false },
    { name: 'Microsoft YunJhe Online (Natural) - Chinese (Taiwan)', lang: 'zh-TW', localService: false },
  ]);
  const picked = resolveVoices(edge, null, null);
  assert.match(picked.guide ?? '', /HsiaoChen/);
  assert.match(picked.tower ?? '', /YunJhe/);
  const enhanced = rankChineseVoices([
    { name: 'Meijia', lang: 'zh-TW', localService: true },
    { name: 'Meijia (Enhanced)', lang: 'zh-TW', localService: true },
  ]);
  assert.equal(enhanced[0].name, 'Meijia (Enhanced)');
});

test('聲音設定：名稱需為非空字串，否則為自動（null）', () => {
  assert.equal(parseGuidanceSettings({}).voiceName, null);
  assert.equal(parseGuidanceSettings({ voiceName: 'Meijia', towerVoiceName: 3 }).voiceName, 'Meijia');
  assert.equal(parseGuidanceSettings({ voiceName: 'Meijia', towerVoiceName: 3 }).towerVoiceName, null);
  assert.equal(parseGuidanceSettings({ voiceName: '   ' }).voiceName, null);
});

test('語音看門狗：依字數與語速估計上限，瀏覽器沒回報結束時音量仍會恢復', () => {
  assert.ok(speechWatchdogSec('五百', 1) < speechWatchdogSec('藍天三二零，跑道三六可以起飛', 1));
  assert.ok(speechWatchdogSec('藍天三二零，跑道三六可以起飛', 1.5) < speechWatchdogSec('藍天三二零，跑道三六可以起飛', 0.7));
  assert.ok(speechWatchdogSec('長'.repeat(500), 1) <= 40);
});
