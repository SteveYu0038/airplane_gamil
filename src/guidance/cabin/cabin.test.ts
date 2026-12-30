import assert from 'node:assert/strict';
import test from 'node:test';
import { EventBus } from '../../game/eventBus';
import type { GameEvent } from '../../game/gameEvents';
import { AIRCRAFT_CATALOG } from '../../sim/aircraftCatalog';
import { computeFlightTelemetry, createInitialAircraftState, type FlightTelemetry } from '../../sim/flightPhysics';
import type { WorldAirport } from '../../sim/terrainData';
import type { WeatherPreset } from '../../sim/weather';
import { AtcDirector, type AtcFrame } from '../atcDirector';
import type { FlightPhase } from '../flightPhase';
import { GuidanceSystem } from '../GuidanceSystem';
import type { SpeechSink } from '../GuidanceCenter';
import { DEFAULT_GUIDANCE_SETTINGS, parseGuidanceSettings, type GuidanceMessage } from '../guidanceTypes';
import { approachGeometry, runwayEnds } from '../navMath';
import { rankEnglishVoices, resolveCaptainVoices, type VoiceInfo } from '../SpeechOutput';
import { CALLSIGN, CALLSIGN_SPEECH } from '../towerController';
import { CabinDirector, findSight, type CabinFrame, type CabinInfo } from './cabinDirector';
import { airportNameEn, SIGHTS } from './cabinPlaces';
import {
  arrivalScript,
  cabinLineSec,
  cruiseScript,
  departedScript,
  descentScript,
  emergencyScript,
  enDigits,
  goAroundScript,
  landingScript,
  sightScript,
  takeoffScript,
  turbulenceScript,
  welcomeScript,
  type AnnouncementId,
  type CabinLine,
} from './cabinScripts';

// 機長廣播：廣播詞內容、播放時機、讓位規則、聲音選擇與整合。

const AIRPORTS: WorldAirport[] = [
  { id: 'main', x: 0, z: 1380, heading_deg: 360, length_m: 3000, width_m: 45, elevation_m: 8 },
  { id: 'songshan', x: 0, z: -58_000, heading_deg: 360, length_m: 2605, width_m: 60, elevation_m: 5 },
];
const SONGSHAN_36 = runwayEnds(AIRPORTS[1]).find((e) => e.runway === '36')!;
const BASE = computeFlightTelemetry(createInitialAircraftState());
const FLIGHT = { airline: { zh: '藍天航空', en: 'Blue Sky Airways' }, number: '320' };
const PRESETS: WeatherPreset[] = ['clear', 'cloudy', 'overcast', 'rain', 'thunderstorm', 'fog'];

// ---------------------------------------------------------------------------
// 廣播詞
// ---------------------------------------------------------------------------

function allScripts(): CabinLine[][] {
  const out: CabinLine[][] = [
    takeoffScript(), departedScript(), turbulenceScript(), goAroundScript(), landingScript(true), landingScript(false),
    ...AIRPORTS.map((a) => emergencyScript(a.id)),
    ...SIGHTS.flatMap((s) => [sightScript(s, 'left'), sightScript(s, 'right')]),
  ];
  for (const preset of PRESETS) {
    for (const bumpy of [false, true]) {
      const weather = { preset, bumpy };
      for (const evening of [false, true]) {
        for (const destinationId of [null, 'songshan', 'windmill']) {
          const minutes = destinationId ? 12 : null;
          out.push(welcomeScript({ flight: FLIGHT, evening, destinationId, minutes, weather }));
          for (const introduce of [false, true]) {
            out.push(cruiseScript({ flight: FLIGHT, evening, introduce, destinationId, minutes, altitudeFt: 12_480, groundSpeedKt: 287, weather }));
          }
        }
        for (const hard of [false, true]) out.push(arrivalScript({ flight: FLIGHT, airportId: 'songshan', evening, hard, weather }));
      }
      for (const started of [false, true]) out.push(descentScript({ airportId: 'main', minutes: 1, started, weather, tellWeather: true }));
    }
  }
  return out;
}

test('廣播詞：每則先說完中文再說英文，兩種語言都有', () => {
  for (const lines of allScripts()) {
    const langs = lines.map((l) => l.lang).join(',');
    assert.match(langs, /^zh(,zh)*,en(,en)*$/, lines[0].text);
  }
});

test('廣播詞：每句約 7 秒內說完，中文朗讀沒有阿拉伯數字，英文字幕沒有中文', () => {
  for (const l of allScripts().flat()) {
    assert.ok(cabinLineSec(l) <= 7.4, `${cabinLineSec(l).toFixed(1)} 秒：${l.text}`);
    if (l.lang === 'zh') assert.doesNotMatch(l.speech, /[0-9]/, l.speech);
    else assert.doesNotMatch(l.text + l.speech, /[\u3400-\u9fff]/, l.text);
    assert.doesNotMatch(l.text, /undefined|NaN|null/);
  }
});

test('廣播詞：英文班機號碼逐位念，單複數與地名正確', () => {
  assert.equal(enDigits('350'), 'three five zero');
  const w = welcomeScript({ flight: FLIGHT, evening: true, destinationId: 'songshan', minutes: 1, weather: { preset: 'clear', bumpy: false } });
  assert.match(w[0].text, /晚安.*藍天航空 320 班機/);
  assert.match(w[0].speech, /藍天航空三二零班機/);
  assert.ok(w.some((l) => l.text === 'Welcome aboard Blue Sky Airways flight 320 to Songshan Airport.' && l.speech.includes('three two zero')));
  assert.ok(w.some((l) => l.text.endsWith('about 1 minute.')));
  assert.equal(new Set(SIGHTS.map((s) => s.id)).size, SIGHTS.length, '景點代碼不重複');
  assert.equal(airportNameEn('unknown'), 'our destination airport');
});

test('機型：客機都有虛構航空公司，雙螺旋槳教練機沒有客艙廣播', () => {
  const by = new Map(AIRCRAFT_CATALOG.map((a) => [a.id, a]));
  assert.equal(by.get('light_trainer')?.airline, null);
  for (const id of ['a320neo', 'a350_1000', 'regional_jet'] as const) {
    const e = by.get(id)!;
    assert.ok(e.airline);
    assert.ok(e.callsign.text.endsWith(e.airline.flightNumber), '班機號碼與無線電呼號一致');
    assert.ok(e.airline.zh.startsWith(e.callsign.text.split(' ')[0]), '航空公司與無線電呼號一致');
  }
});

// ---------------------------------------------------------------------------
// 播放時機
// ---------------------------------------------------------------------------

interface Said {
  id: AnnouncementId;
  line: CabinLine;
  at: number;
}

const INFO: CabinInfo = {
  flight: FLIGHT, timeOfDay: 'day', weather: { preset: 'clear', visibilityM: 40_000, ceilingFt: null }, turbulence: 'none',
  cruiseKt: 290, timeWarp: 1, places: [],
};

/** 每 0.1 秒一步；以估計時間模擬朗讀 */
class Cabin {
  public readonly director = new CabinDirector();
  public readonly said: Said[] = [];
  public chimes: string[] = [];
  public time = 0;
  private speakUntil = 0;
  public frame: CabinFrame = {
    dt: 0.1, telemetry: BASE, x: 0, z: 2820, phase: 'parked', takeoffCleared: false, landingEnd: null, approach: null,
    missionActive: false, destinationId: null, airports: AIRPORTS, radioBusy: false, speaking: () => this.time < this.speakUntil, info: INFO,
  };
  run(seconds: number, patch: Partial<Omit<CabinFrame, 'telemetry' | 'info'>> & { t?: Partial<FlightTelemetry>; info?: Partial<CabinInfo> } = {}): AnnouncementId[] {
    const { t, info, ...rest } = patch;
    this.frame = { ...this.frame, ...rest, telemetry: { ...this.frame.telemetry, ...t }, info: { ...this.frame.info, ...info } };
    const from = this.said.length;
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      this.time += 0.1;
      for (const a of this.director.update(this.frame)) {
        if (a.kind === 'chime') this.chimes.push(a.chime);
        else {
          this.said.push({ id: a.id, line: a.line, at: this.time });
          this.speakUntil = this.time + a.sec;
        }
      }
    }
    return [...new Set(this.said.slice(from).map((s) => s.id))];
  }
  /** 朗讀被打斷：報高或警示說 seconds 秒 */
  interrupt(seconds: number): void {
    this.speakUntil = this.time + seconds;
    this.director.noteInterrupted(seconds);
  }
  lines(id: AnnouncementId): string[] {
    return this.said.filter((s) => s.id === id).map((s) => s.line.text);
  }
}

const ROLL = { phase: 'takeoffRoll' as FlightPhase, t: { throttlePct: 100, airspeedKnots: 40, groundSpeedKnots: 40 } };
const CLIMB = {
  phase: 'climb' as FlightPhase, z: -3000,
  t: { onGround: false, onRunway: false, aglFeet: 2000, altitudeFeet: 2030, verticalSpeedFpm: 1800, airspeedKnots: 200, groundSpeedKnots: 200, headingDeg: 0, gearDeployed: false },
};
const CRUISE = { phase: 'cruise' as FlightPhase, z: -12_000, t: { ...CLIMB.t, aglFeet: 9000, altitudeFeet: 9030, verticalSpeedFpm: 0, airspeedKnots: 290, groundSpeedKnots: 300 } };

/** 松山 36 五邊 distanceM，沿 3° 下滑道 */
function onFinal(distanceM: number, phase: FlightPhase = 'approach') {
  const z = SONGSHAN_36.thresholdZ + distanceM;
  const altitudeM = SONGSHAN_36.elevationM + (distanceM + 300) * Math.tan((3 * Math.PI) / 180);
  return {
    phase, x: SONGSHAN_36.thresholdX, z, approach: approachGeometry(SONGSHAN_36, SONGSHAN_36.thresholdX, z, altitudeM), landingEnd: SONGSHAN_36,
    t: { onGround: false, aglFeet: altitudeM * 3.28, altitudeFeet: altitudeM * 3.28, verticalSpeedFpm: -700, throttlePct: 35, gearDeployed: true, groundSpeedKnots: 140, airspeedKnots: 140 },
  };
}
const ROLLOUT = { phase: 'taxi' as FlightPhase, approach: null, t: { onGround: true, onRunway: true, aglFeet: 0, verticalSpeedFpm: 0, groundSpeedKnots: 15, airspeedKnots: 15, throttlePct: 0 } };

test('完整航程：歡迎→起飛→爬升→巡航→下降→降落→抵達，每則一次', () => {
  const c = new Cabin();
  assert.deepEqual(c.run(60, { destinationId: 'songshan' }), ['welcome']);
  assert.match(c.lines('welcome')[1], /飛往松山機場，飛行時間大約 \d+ 分鐘/);
  assert.deepEqual(c.run(12, { takeoffCleared: true }), ['takeoff'], '獲得起飛許可、還沒加油門時先請組員就座');
  assert.deepEqual(c.run(15, { ...ROLL, takeoffCleared: false }), []);
  assert.deepEqual(c.run(40, CLIMB), ['departed']);
  assert.deepEqual(c.run(80, CRUISE), ['cruise']);
  assert.match(c.lines('cruise').join(), /9,000 呎.*2,750 公尺/s);
  assert.deepEqual(c.run(60, { phase: 'descent', z: -35_000, t: { aglFeet: 5000, altitudeFeet: 5030, verticalSpeedFpm: -1200 } }), ['descent']);
  assert.ok(!c.lines('descent').some((l) => l.includes('天氣')), '巡航時說過目的地天氣就不重複');
  assert.deepEqual(c.run(15, onFinal(10_000)), ['landing']);
  assert.deepEqual(c.run(10, onFinal(2000, 'final')), []);
  c.director.notifyTouchdown('songshan', false);
  assert.deepEqual(c.run(20, { ...ROLLOUT, t: { ...ROLLOUT.t, groundSpeedKnots: 90 } }), [], '減速前不廣播');
  assert.deepEqual(c.run(60, ROLLOUT), ['arrival']);
  assert.match(c.lines('arrival')[0], /歡迎來到松山機場/);
  assert.deepEqual(c.chimes, ['pa', 'seatbelt', 'pa', 'pa', 'seatbelt', 'seatbelt', 'pa']);
  assert.deepEqual(c.run(60), [], '停在原地不重複');
});

test('同一座機場起降的低高度繞場：歡迎詞說觀光飛行，放下起落架才播下降，低高度仍播準備降落', () => {
  const c = new Cabin();
  const main36 = runwayEnds(AIRPORTS[0]).find((e) => e.runway === '36')!;
  c.run(60, { destinationId: 'main' });
  assert.match(c.lines('welcome')[1], /觀光飛行/);
  c.run(8, ROLL);
  assert.deepEqual(c.run(30, { ...CLIMB, t: { ...CLIMB.t, aglFeet: 1100, altitudeFeet: 1130 } }), ['departed']);
  // 三邊：背向機場、高度略有起伏
  assert.deepEqual(c.run(20, { phase: 'descent', x: -5000, z: 6000, t: { aglFeet: 1500, headingDeg: 180, verticalSpeedFpm: -350 } }), []);
  assert.deepEqual(c.run(45, { t: { gearDeployed: true, aglFeet: 1200 } }), ['descent']);
  const z = main36.thresholdZ + 5000;
  const t = { headingDeg: 0, aglFeet: 850, verticalSpeedFpm: -700, gearDeployed: true };
  assert.deepEqual(c.run(12, { phase: 'approach', x: 0, z, approach: approachGeometry(main36, 0, z, 270), landingEnd: main36, t }), ['landing']);
});

test('短廣播開始後，即使階段短暫變成進場也會說完中英文', () => {
  const c = new Cabin();
  c.run(8, { ...ROLL, missionActive: false });
  c.run(9, CLIMB);
  assert.equal(c.director.active, 'departed');
  c.run(30, { ...onFinal(8000), landingEnd: null, t: { ...CLIMB.t } });
  assert.equal(c.lines('departed').length, departedScript().length);
});

test('沒有目的地的低空觀光：短暫下降不算準備降落，持續下降並朝向機場才播', () => {
  const c = new Cabin();
  c.run(1, { ...CRUISE, z: 20_000 });
  c.run(80);
  assert.deepEqual(c.run(12, { phase: 'descent', t: { aglFeet: 3000, verticalSpeedFpm: -800 } }), []);
  assert.deepEqual(c.run(30), ['descent']);
  assert.match(c.lines('descent')[1], /主機場/);
});

test('第二航段：道別後再次起飛會重新請組員就座與播報爬升，不重複歡迎詞', () => {
  const c = new Cabin();
  c.run(60, { destinationId: 'songshan' });
  c.run(10, ROLL);
  c.run(30, CLIMB);
  c.run(5, onFinal(2000, 'final'));
  c.director.notifyTouchdown('songshan', false);
  c.run(60, ROLLOUT);
  assert.deepEqual(c.run(10, { ...ROLL, landingEnd: null, destinationId: 'main' }), ['takeoff']);
  assert.deepEqual(c.run(30, { ...CLIMB, z: -61_000 }), ['departed']);
  assert.equal(c.lines('welcome').length, welcomeScript({ flight: FLIGHT, evening: false, destinationId: 'songshan', minutes: 9, weather: { preset: 'clear', bumpy: false } }).length);
});

test('歡迎詞念到一半開始滾行：這句說完就停，改請組員就座', () => {
  const c = new Cabin();
  c.run(12);
  const before = c.lines('welcome').length;
  assert.ok(before >= 1 && before < 5);
  const ids = c.run(12, ROLL);
  assert.ok(c.lines('welcome').length <= before + 1);
  assert.equal(ids.at(-1), 'takeoff');
});

test('讓位：塔台通話時等待，說完再接下一句；超過 40 秒就放棄', () => {
  const c = new Cabin();
  c.run(8);
  const n = c.said.length;
  c.run(6, { radioBusy: true });
  const m = c.said.length;
  assert.ok(m <= n + 1, '通話中不開始新的句子');
  assert.equal(c.run(12, { radioBusy: true }).length, 0);
  c.run(1, { radioBusy: false });
  assert.equal(c.said.length, m, '留一點空檔');
  c.run(4);
  assert.equal(c.said.length, m + 1, '從下一句接續');
  c.run(60, { radioBusy: true });
  assert.equal(c.director.active, null);
});

test('被報高打斷的句子會重念，最多兩次', () => {
  const c = new Cabin();
  c.run(5);
  const first = c.said[0].line.text;
  for (let i = 0; i < 2; i++) {
    c.interrupt(0.8);
    c.run(3);
    assert.equal(c.said.at(-1)!.line.text, first, `第 ${i + 1} 次重念`);
  }
  c.interrupt(0.8);
  c.run(3);
  assert.equal(c.said.length, 3, '第三次打斷後放棄這一則');
});

test('沒有可用的聲音時，字幕依估計時間逐句前進', () => {
  const c = new Cabin();
  c.run(70, { speaking: () => null });
  const gaps = c.said.slice(1).map((s, i) => s.at - c.said[i].at - cabinLineSec(c.said[i].line));
  assert.equal(c.said.length, 9);
  for (const g of gaps) assert.ok(g > 0.1 && g < 1.4, `句間 ${g.toFixed(2)} 秒`);
});

test('瀏覽器不回報朗讀開始時，以估計時間繼續', () => {
  const c = new Cabin();
  c.run(80, { speaking: () => false });
  assert.equal(c.said.length, 9);
});

test('重飛：爬升到安全高度後說明，之後可再次播放降落廣播', () => {
  const c = new Cabin();
  c.run(1, onFinal(12_000));
  c.run(30, onFinal(10_000));
  assert.ok(c.lines('landing').length > 0 || c.lines('descent').length > 0);
  c.run(15, onFinal(8000));
  c.director.notifyGoAround();
  assert.deepEqual(c.run(5, { ...CLIMB, z: SONGSHAN_36.thresholdZ, landingEnd: null, approach: null, t: { ...CLIMB.t, aglFeet: 600 } }), [], '低高度先專心飛行');
  assert.deepEqual(c.run(40, { t: { aglFeet: 1800 } }), ['goAround']);
  assert.deepEqual(c.run(15, onFinal(10_000)), ['landing']);
});

test('緊急狀況：打斷進行中的廣播先說明，並暫停觀光與巡航內容', () => {
  const c = new Cabin();
  c.run(30, { ...CRUISE, destinationId: 'songshan' });
  assert.equal(c.director.active, 'cruise');
  c.director.notifyEmergency('main');
  const ids = c.run(60);
  assert.equal(ids.at(-1), 'emergency');
  assert.match(c.lines('emergency').join(), /主機場/);
  assert.deepEqual(c.run(200, { info: { places: [{ id: 'taipei_101', x: 5000, z: CRUISE.z }] } }), []);
});

test('空中開始：第一次巡航廣播補上航班問候', () => {
  const c = new Cabin();
  c.run(60, CRUISE);
  assert.match(c.lines('cruise')[0], /歡迎搭乘藍天航空 320 班機/);
  assert.equal(c.lines('departed').length, 0);
});

test('任務中只播起飛、下降、降落，不播歡迎詞與巡航', () => {
  const c = new Cabin();
  assert.deepEqual(c.run(40, { missionActive: true }), []);
  assert.deepEqual(c.run(8, ROLL), ['takeoff']);
  assert.deepEqual(c.run(40, CLIMB), []);
  assert.deepEqual(c.run(60, CRUISE), []);
  assert.deepEqual(c.run(15, onFinal(12_000)), ['landing', 'descent'].filter((id) => c.lines(id as AnnouncementId).length > 0));
});

test('重置：10 分鐘內同一航班不重複歡迎詞，換目的地或過久才重播', () => {
  const c = new Cabin();
  c.run(60, { destinationId: 'songshan' });
  c.director.reset();
  assert.deepEqual(c.run(30), []);
  c.director.reset();
  assert.deepEqual(c.run(30, { destinationId: 'main' }), ['welcome']);
  c.run(600);
  c.director.reset();
  assert.deepEqual(c.run(30), ['welcome']);
});

test('墜毀：立即停止', () => {
  const c = new Cabin();
  c.run(5);
  assert.deepEqual(c.run(20, { phase: 'crashed' }), []);
  assert.equal(c.director.active, null);
});

test('亂流廣播：中度亂流或雷雨時播出，至少間隔 5 分鐘', () => {
  const c = new Cabin();
  c.run(10, { ...CRUISE, info: { turbulence: 'moderate' } });
  assert.equal(c.said[0].id, 'turbulence');
  c.run(200);
  assert.equal(c.lines('turbulence').length, turbulenceScript().length);
});

test('景點：左右側判斷、能見度、雲幕、夜間與不重複', () => {
  const base = new Cabin().frame;
  const at = (x: number, z: number, info: Partial<CabinInfo> = {}, seen = new Set<string>()) =>
    findSight({ ...base, x: 0, z: 0, telemetry: { ...base.telemetry, ...CRUISE.t }, info: { ...INFO, places: [{ id: 'taipei_101', x, z }, { id: 'yangmingshan', x: 0, z: -5000 }], ...info } }, seen);
  assert.equal(at(5000, 0)?.side, 'right');
  assert.equal(at(-5000, 0)?.side, 'left');
  assert.equal(at(0, 5000), null, '正後方看不到');
  assert.equal(at(20_000, 0), null, '太遠');
  assert.equal(at(5000, 0, { weather: { preset: 'fog', visibilityM: 3000, ceilingFt: null } }), null);
  assert.equal(at(5000, 0, { weather: { preset: 'overcast', visibilityM: 40_000, ceilingFt: 3000 } }), null, '在雲上');
  assert.ok(at(5000, 0, { timeOfDay: 'night' }), '台北 101 夜間有燈光');
  assert.equal(at(5000, 0, {}, new Set(['taipei_101'])), null);
});

test('景點：巡航廣播之後才介紹，時間加速時不播', () => {
  const places = [{ id: 'taipei_101', x: 5000, z: CRUISE.z }];
  const c = new Cabin();
  assert.deepEqual(c.run(170, { ...CRUISE, info: { places } }), ['cruise', 'sight']);
  const fast = new Cabin();
  assert.deepEqual(fast.run(170, { ...CRUISE, info: { places, timeWarp: 4 } }), ['cruise']);
});

// ---------------------------------------------------------------------------
// 與塔台、設定、聲音的整合
// ---------------------------------------------------------------------------

test('航管主動通話等機長這一句說完', () => {
  // 沒有先請求許可就滾行：塔台會主動補發許可
  const frame: AtcFrame = {
    dt: 0.1, telemetry: { ...BASE, ...ROLL.t }, x: 0, z: 2820, phase: 'takeoffRoll', hasFlown: false, takeoffCleared: false, landingEnd: null,
    approach: null, missionActive: false, destinationId: null, airports: AIRPORTS, chatter: false,
  };
  const firstCall = (cabinSpeaking: boolean) => {
    const atc = new AtcDirector(() => 0);
    for (let i = 0; i < 300; i++) if (atc.update({ ...frame, cabinSpeaking }).length > 0) return i;
    return null;
  };
  assert.notEqual(firstCall(false), null);
  assert.equal(firstCall(true), null);
});

const v = (name: string, lang: string, localService = true): VoiceInfo => ({ name, lang, localService });

test('英文聲音：排除趣味聲音，自然聲音優先；機長中英文盡量同性別', () => {
  const ranked = rankEnglishVoices([v('Zarvox', 'en-US'), v('Eddy (English (US))', 'en-US'), v('Tessa', 'en-ZA'), v('Samantha', 'en-US'), v('Daniel', 'en-GB'), v('Meijia', 'zh-TW')]);
  assert.deepEqual(ranked.map((x) => x.name), ['Samantha', 'Daniel', 'Tessa', 'Eddy (English (US))']);

  const female = [v('Meijia', 'zh-TW')];
  assert.deepEqual(resolveCaptainVoices(female, ranked, { guide: 'Meijia', tower: 'Meijia' }, null, null), { zh: 'Meijia', en: 'Samantha' });
  const edge = ['HsiaoChen', 'YunJhe', 'HsiaoYu'].map((n) => v(`Microsoft ${n} Online (Natural) - Chinese (Taiwan)`, 'zh-TW', false));
  const taken = { guide: edge[0].name, tower: edge[1].name };
  assert.deepEqual(resolveCaptainVoices(edge, ranked, taken, null, null), { zh: edge[2].name, en: 'Samantha' });
  assert.deepEqual(resolveCaptainVoices(edge, ranked, taken, edge[1].name, null), { zh: edge[1].name, en: 'Daniel' });
  assert.equal(resolveCaptainVoices(edge, ranked, taken, null, 'Tessa').en, 'Tessa');
  assert.deepEqual(resolveCaptainVoices(edge, [], taken, null, null).en, null, '沒有英文聲音時只顯示字幕');
});

test('設定：機長廣播預設開啟，舊設定自動補上，可指定中英文聲音', () => {
  assert.equal(DEFAULT_GUIDANCE_SETTINGS.captainPa, true);
  const old = parseGuidanceSettings({ hints: true, voice: false });
  assert.equal(old.captainPa, true);
  assert.equal(old.captainVoiceName, null);
  const set = parseGuidanceSettings({ captainPa: false, captainVoiceName: 'Meijia', captainEnglishVoiceName: 'Daniel' });
  assert.deepEqual([set.captainPa, set.captainVoiceName, set.captainEnglishVoiceName], [false, 'Meijia', 'Daniel']);
});

test('整合：廣播送出鐘聲事件與中英文字幕；關閉設定或沒有客艙時不播', async () => {
  const events = new EventBus<GameEvent>();
  const chimes: string[] = [];
  events.onAny((e) => e.type === 'cabinChime' && chimes.push(e.chime));
  const spoken: GuidanceMessage[] = [];
  const speech: SpeechSink = { speak: (m) => void spoken.push(m), cancel: () => {} };
  const g = new GuidanceSystem(
    events,
    { toggleGear: () => {}, stepFlaps: () => {}, cycleAutobrake: () => {}, toggleSpeedbrake: () => {} },
    { speech, speechInput: false, airports: () => AIRPORTS },
  );
  let info: CabinInfo | null = null;
  g.setCabinInfoSource(() => info);
  const run = (sec: number) => {
    for (let i = 0; i < sec * 10; i++) g.update({ dt: 0.1, telemetry: BASE, x: 0, z: 2820 });
  };
  const cabin = () => spoken.filter((m) => m.channel === 'cabin');
  run(1);
  assert.equal(cabin().length, 0);
  info = INFO;
  run(1);
  await import('./cabinDirector');
  await new Promise((r) => setTimeout(r, 0));
  run(90);
  assert.equal(chimes[0], 'pa');
  const langs = cabin().map((m) => m.lang);
  assert.ok(langs.includes('zh') && langs.includes('en'));
  assert.ok(langs.lastIndexOf('zh') < langs.indexOf('en'), '先中文、再英文');
  assert.equal(cabin().at(-1)!.speaker, 'Captain');

  const count = cabin().length;
  g.setSettings({ ...DEFAULT_GUIDANCE_SETTINGS, captainPa: false });
  run(30);
  assert.equal(cabin().length, count);
  g.dispose();
});

test('整合：更換機型後，塔台呼號與機長廣播的航班一致', () => {
  const before = { text: CALLSIGN, speech: CALLSIGN_SPEECH };
  const g = new GuidanceSystem(
    new EventBus<GameEvent>(),
    { toggleGear: () => {}, stepFlaps: () => {}, cycleAutobrake: () => {}, toggleSpeedbrake: () => {} },
    { speech: null, speechInput: false, airports: () => AIRPORTS },
  );
  g.setCallsign(AIRCRAFT_CATALOG.find((a) => a.id === 'a350_1000')!.callsign);
  g.update({ dt: 0.3, telemetry: BASE, x: 0, z: 2820 });
  g.requestTower('takeoff');
  g.update({ dt: 0.3, telemetry: BASE, x: 0, z: 2820 });
  assert.match(g.getSnapshot().subtitles.map((m) => m.text).join(), /晨星 350/);
  g.setCallsign(before);
  g.dispose();
});
