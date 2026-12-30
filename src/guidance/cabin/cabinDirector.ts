import type { FlightTelemetry } from '../../sim/flightPhysics';
import type { WorldAirport } from '../../sim/terrainData';
import type { WeatherPreset } from '../../sim/weather';
import type { TurbulenceLevel } from '../../sim/wind';
import { MS_PER_KT } from '../../nav/core';
import type { FlightPhase } from '../flightPhase';
import { airportsByDistance, bearingTo, headingDiff, type ApproachGeometry, type RunwayEnd } from '../navMath';
import { SIGHT_BY_ID, type Sight } from './cabinPlaces';
import {
  arrivalScript,
  cabinLineSec,
  cruiseScript,
  departedScript,
  descentScript,
  emergencyScript,
  goAroundScript,
  landingScript,
  sightScript,
  takeoffScript,
  turbulenceScript,
  welcomeScript,
  type AnnouncementId,
  type CabinLang,
  type CabinFlight,
  type CabinLine,
  type CabinWeather,
} from './cabinScripts';

// 機長廣播導演（純邏輯，不含瀏覽器 API）：依飛行進度決定何時廣播、廣播什麼，並逐句送出。
// - 讓位：塔台通話、報高、指引或任務提示說話時等待，說完再從下一句接續；被高優先警示打斷的那一句會重念。
// - 過時就停：每則廣播都有「仍然適用」的條件（例如開始起飛滾行後不再念歡迎詞），不成立時在句子之間結束。
// - 每個航段每則只播一次；落地停下後再次起飛視為新航段。重置後 10 分鐘內不重複同一航班的歡迎詞與巡航廣播。
// 門檻皆為遊戲設計值（實際航班多在巡航與下降前廣播，低高度航段會盡量避免非必要廣播）。

export interface CabinPlace {
  id: string;
  x: number;
  z: number;
}

/** 引擎提供的航班與環境資料 */
export interface CabinInfo {
  flight: CabinFlight;
  timeOfDay: 'day' | 'dusk' | 'night';
  weather: { preset: WeatherPreset; visibilityM: number; ceilingFt: number | null };
  turbulence: TurbulenceLevel;
  /** 機型巡航速度（kt），起飛前估算航程用 */
  cruiseKt: number;
  /** 時間加速倍率 */
  timeWarp: number;
  /** 地標與島嶼位置 */
  places: readonly CabinPlace[];
}

export interface CabinFrame {
  /** 實際經過秒數（不受時間加速影響） */
  dt: number;
  telemetry: FlightTelemetry;
  x: number;
  z: number;
  phase: FlightPhase;
  /** 已獲起飛許可且這次重置後尚未離地 */
  takeoffCleared: boolean;
  landingEnd: RunwayEnd | null;
  approach: ApproachGeometry | null;
  /** 任務中只播起飛、下降、降落與安全相關的廣播，不和任務提示搶話 */
  missionActive: boolean;
  destinationId: string | null;
  airports: readonly WorldAirport[];
  /** 無線電通話中或等待複誦 */
  radioBusy: boolean;
  /** 朗讀端是否正在發聲；無法朗讀該語言（關閉語音、找不到聲音）時回傳 null，改用估計時間 */
  speaking: (lang: CabinLang) => boolean | null;
  info: CabinInfo;
}

export type CabinChime = 'pa' | 'seatbelt';

export type CabinAction = { kind: 'chime'; chime: CabinChime } | { kind: 'line'; line: CabinLine; id: AnnouncementId; /** 估計朗讀秒數 */ sec: number };

interface Announcement {
  id: AnnouncementId;
  chime: CabinChime;
  lines: CabinLine[];
  relevant: (f: CabinFrame) => boolean;
}

interface Playing extends Announcement {
  index: number;
  state: 'wait' | 'line';
  /** 進入目前狀態的時間 */
  at: number;
  /** 等待狀態：最早可以說下一句的間隔 */
  gapSec: number;
  /** 目前這句是否已聽到發聲 */
  heard: boolean;
  repeats: number;
}

/** 提示鐘聲後多久開口 */
const LEAD_SEC = 1.3;
/** 同一語言的句間與中英文之間的停頓 */
const SENTENCE_GAP_SEC = 0.3;
const LANGUAGE_GAP_SEC = 0.8;
/** 被打斷後，安靜多久再接續 */
const RESUME_QUIET_SEC = 1.2;
/** 等待他人說話超過此秒數就放棄剩餘內容 */
const HOLD_LIMIT_SEC = 40;
/** 同一句最多重念次數 */
const MAX_REPEATS = 2;
/** 重置後多久內不重複同一航班的歡迎詞與巡航廣播 */
const REPEAT_WINDOW_SEC = 600;
/** 兩則景點介紹、氣流廣播的最短間隔 */
const SIGHT_INTERVAL_SEC = 100;
const TURBULENCE_INTERVAL_SEC = 300;
/** 起飛後多久內可以播「已經順利起飛」 */
const DEPARTED_WINDOW_SEC = 150;
/** 目的地在此距離內視為從同一座機場起降（繞場或觀光） */
const SAME_AIRPORT_M = 5000;
/** 重飛後多久內有效 */
const GO_AROUND_WINDOW_SEC = 90;

interface Leg {
  airborneAt: number | null;
  /** 由空中情境開始（沒有起飛過程） */
  airStart: boolean;
  welcomed: boolean;
  done: Set<AnnouncementId>;
  /** 已說過目的地天氣 */
  toldWeather: boolean;
  touchdown: { airportId: string; hard: boolean; at: number } | null;
}

const newLeg = (): Leg => ({ airborneAt: null, airStart: false, welcomed: false, done: new Set(), toldWeather: false, touchdown: null });

export class CabinDirector {
  private clock = 0;
  private leg = newLeg();
  private playing: Playing | null = null;
  /** 其他人聲預計說到何時 */
  private otherUntil = 0;
  private lastBusyAt = 0;
  private lastEndedAt = -Infinity;
  private resetAt = 0;
  private cruiseSec = 0;
  private descentSec = 0;
  private goAroundAt = -Infinity;
  private emergencyAirport: string | null = null;
  private inEmergency = false;
  private readonly seenSights = new Set<string>();
  private lastSightAt = -Infinity;
  private lastTurbulenceAt = -Infinity;
  private readonly recent = new Map<AnnouncementId, { key: string; at: number }>();

  /** 飛機重置：停止廣播並開始新航段 */
  public reset(): void {
    this.playing = null;
    this.leg = newLeg();
    this.resetAt = this.clock;
    this.cruiseSec = 0;
    this.descentSec = 0;
    this.goAroundAt = -Infinity;
    this.emergencyAirport = null;
    this.inEmergency = false;
    this.lastTurbulenceAt = -Infinity;
    if (this.clock - this.lastSightAt > REPEAT_WINDOW_SEC) this.seenSights.clear();
  }

  /** 正在廣播（含句間停頓） */
  public get active(): AnnouncementId | null {
    return this.playing?.id ?? null;
  }

  /** 正在念其中一句：航管的主動通話等這句說完 */
  public get midLine(): boolean {
    return this.playing?.state === 'line';
  }

  /** 其他頻道有人聲（指引、任務、無線電）；seconds 為估計長度 */
  public noteOtherSpeech(seconds: number): void {
    this.otherUntil = Math.max(this.otherUntil, this.clock + seconds);
  }

  /** 高優先的提示或報高打斷了朗讀：目前這句之後重念 */
  public noteInterrupted(seconds: number): void {
    this.noteOtherSpeech(seconds);
    const p = this.playing;
    if (!p || p.state !== 'line') return;
    p.repeats += 1;
    if (p.repeats > MAX_REPEATS) {
      this.finish();
      return;
    }
    this.wait(p, RESUME_QUIET_SEC);
  }

  public notifyGoAround(): void {
    this.supersede();
    this.goAroundAt = this.clock;
    this.leg.done.delete('landing');
    this.leg.done.delete('goAround');
  }

  public notifyEmergency(airportId: string): void {
    this.supersede();
    this.emergencyAirport = airportId;
    this.inEmergency = true;
  }

  /** 情況改變：目前的廣播說完這一句就結束，讓後續說明先播 */
  private supersede(): void {
    if (this.playing) this.playing.relevant = () => false;
  }

  /** 接地；跑道外或不明機場不廣播 */
  public notifyTouchdown(airportId: string | null, hard: boolean): void {
    if (!airportId) return;
    // 彈跳只保留較重的一次
    this.leg.touchdown = { airportId, hard: hard || (this.leg.touchdown?.hard ?? false), at: this.clock };
  }

  /** 推進時鐘，回傳要播放的鐘聲與句子 */
  public update(f: CabinFrame): CabinAction[] {
    const dt = Math.max(0, f.dt);
    this.clock += dt;
    if (f.phase === 'crashed') {
      this.playing = null;
      return [];
    }
    this.trackLeg(f, dt);
    const lineOn = this.playing?.state === 'line';
    if (f.radioBusy || this.clock < this.otherUntil || (f.speaking('zh') === true && !lineOn)) this.lastBusyAt = this.clock;

    if (this.playing) return this.advance(f, this.playing);
    const next = this.pick(f);
    if (!next) return [];
    this.leg.done.add(next.id);
    this.playing = { ...next, index: 0, state: 'wait', at: this.clock, gapSec: LEAD_SEC, heard: false, repeats: 0 };
    return [{ kind: 'chime', chime: next.chime }];
  }

  // ---------------------------------------------------------------------------
  // 逐句播放
  // ---------------------------------------------------------------------------

  private advance(f: CabinFrame, p: Playing): CabinAction[] {
    const elapsed = this.clock - p.at;
    if (p.state === 'line') {
      if (!this.lineFinished(f, p, elapsed)) return [];
      const prev = p.lines[p.index];
      p.index += 1;
      p.repeats = 0;
      if (p.id === 'welcome' && p.index >= 2) this.leg.welcomed = true;
      if (p.index >= p.lines.length) {
        this.finish();
        return [];
      }
      this.wait(p, p.lines[p.index].lang === prev.lang ? SENTENCE_GAP_SEC : LANGUAGE_GAP_SEC);
      return [];
    }
    if (!p.relevant(f) || elapsed > HOLD_LIMIT_SEC) {
      this.finish();
      return [];
    }
    // 等待期間有人說話：等對方說完並留一點空檔
    const interrupted = this.lastBusyAt > p.at;
    if (elapsed < p.gapSec || (interrupted && this.clock - this.lastBusyAt < RESUME_QUIET_SEC)) return [];
    p.state = 'line';
    p.at = this.clock;
    p.heard = false;
    const line = p.lines[p.index];
    return [{ kind: 'line', line, id: p.id, sec: cabinLineSec(line) }];
  }

  private lineFinished(f: CabinFrame, p: Playing, elapsed: number): boolean {
    const line = p.lines[p.index];
    const est = cabinLineSec(line);
    const speaking = f.speaking(line.lang);
    if (speaking === null) return elapsed >= est;
    if (speaking) p.heard = true;
    // 部分瀏覽器不送出開始或結束事件：以估計時間為上限
    if (elapsed > est * 2 + 3) return true;
    return p.heard ? !speaking : elapsed >= Math.max(3, est);
  }

  private wait(p: Playing, gapSec: number): void {
    p.state = 'wait';
    p.at = this.clock;
    p.gapSec = gapSec;
  }

  private finish(): void {
    this.playing = null;
    this.lastEndedAt = this.clock;
  }

  // ---------------------------------------------------------------------------
  // 航段狀態
  // ---------------------------------------------------------------------------

  private trackLeg(f: CabinFrame, dt: number): void {
    const t = f.telemetry;
    const leg = this.leg;
    if (!t.onGround && leg.airborneAt === null && t.aglFeet > 50) {
      leg.airborneAt = this.clock;
      leg.airStart = !leg.done.has('takeoff') && this.clock - this.resetAt < 2 && t.aglFeet > 500;
    } else if (!t.onGround && leg.touchdown && t.aglFeet > 100) {
      // 觸地重飛：進場相關的廣播可以再播一次
      leg.touchdown = null;
      leg.done.delete('landing');
      leg.done.delete('descent');
    } else if (leg.touchdown && f.phase === 'takeoffRoll' && leg.done.has('arrival') && this.playing?.id !== 'arrival') {
      // 落地並道別後再次起飛：視為新航段（仍是同一位機長，不重複歡迎詞）
      this.leg = { ...newLeg(), welcomed: true, done: new Set(['welcome']) };
    }
    this.cruiseSec = f.phase === 'cruise' ? this.cruiseSec + dt : 0;
    this.descentSec = f.phase === 'descent' ? this.descentSec + dt : 0;
  }

  // ---------------------------------------------------------------------------
  // 選擇下一則廣播（依重要性排序）
  // ---------------------------------------------------------------------------

  private pick(f: CabinFrame): Announcement | null {
    const quiet = this.clock - this.lastBusyAt;
    const since = this.clock - this.lastEndedAt;
    if (quiet < 0.8) return null;
    const cue = this.emergency(f) ?? this.goAround(f) ?? this.arrival(f) ?? this.landing(f) ?? this.takeoff(f);
    if (cue) return cue;
    if (quiet < 1.5 || since < 6) return null;
    const notice = this.turbulence(f) ?? this.descent(f);
    if (notice) return notice;
    if (f.missionActive || this.inEmergency || quiet < 2.5) return null;
    return this.welcome(f) ?? this.departed(f) ?? (since >= 20 ? this.cruise(f) : null) ?? (since >= 45 ? this.sight(f) : null);
  }

  private pending(id: AnnouncementId): boolean {
    return !this.leg.done.has(id);
  }

  private weather(f: CabinFrame): CabinWeather {
    const { weather, turbulence } = f.info;
    return { preset: weather.preset, bumpy: weather.preset === 'thunderstorm' || turbulence === 'moderate' };
  }

  private evening(f: CabinFrame): boolean {
    return f.info.timeOfDay !== 'day';
  }

  /** 距機場公尺數；找不到時為 null */
  private distanceTo(f: CabinFrame, airportId: string | null): number | null {
    const a = airportId ? f.airports.find((ap) => ap.id === airportId) : undefined;
    return a ? Math.hypot(a.x - f.x, a.z - f.z) : null;
  }

  /** 預估抵達分鐘數：直飛時間加上進場或起降所需的餘裕 */
  private minutes(f: CabinFrame, distanceM: number, speedKt: number, marginMin: number): number {
    const kt = Math.max(speedKt, f.info.cruiseKt * 0.6);
    return Math.max(1, Math.round(distanceM / (kt * MS_PER_KT) / 60 + marginMin));
  }

  /** 重置後短時間內，同一航班不重複相同內容 */
  private repeated(id: AnnouncementId, f: CabinFrame): boolean {
    const key = this.flightKey(f);
    const r = this.recent.get(id);
    return r !== undefined && r.key === key && r.at < this.resetAt && this.clock - r.at < REPEAT_WINDOW_SEC;
  }

  private remember(id: AnnouncementId, f: CabinFrame): void {
    this.recent.set(id, { key: this.flightKey(f), at: this.clock });
  }

  private flightKey(f: CabinFrame): string {
    const { flight } = f.info;
    return `${flight.airline.zh}${flight.number}>${f.destinationId ?? ''}`;
  }

  private emergency(f: CabinFrame): Announcement | null {
    const id = this.emergencyAirport;
    if (!id) return null;
    this.emergencyAirport = null;
    if (f.telemetry.onGround) return null;
    return { id: 'emergency', chime: 'pa', lines: emergencyScript(id), relevant: airborne };
  }

  private goAround(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    if (this.inEmergency || this.clock - this.goAroundAt > GO_AROUND_WINDOW_SEC || !this.pending('goAround')) return null;
    if (t.onGround || t.aglFeet < 1000 || t.verticalSpeedFpm < -300) return null;
    return { id: 'goAround', chime: 'pa', lines: goAroundScript(), relevant: airborne };
  }

  private arrival(f: CabinFrame): Announcement | null {
    const td = this.leg.touchdown;
    const t = f.telemetry;
    if (!td || !this.pending('arrival') || !t.onGround || t.groundSpeedKnots > 28 || this.clock - td.at < 4) return null;
    this.inEmergency = false;
    return {
      id: 'arrival',
      chime: 'pa',
      lines: arrivalScript({ flight: f.info.flight, airportId: td.airportId, evening: this.evening(f), hard: td.hard, weather: this.weather(f) }),
      // 開始下一趟起飛滾行時不再說「歡迎來到」
      relevant: (g) => g.telemetry.onGround && !(g.telemetry.throttlePct > 60 && g.telemetry.groundSpeedKnots > 25),
    };
  }

  private landing(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    const g = f.approach;
    if (!this.pending('landing') || t.onGround || !g || g.along >= 0) return null;
    if (f.phase !== 'approach' && f.phase !== 'final') return null;
    const aligned = Math.abs(g.locDevDeg) < 8 && Math.abs(headingDiff(t.headingDeg, g.end.headingDeg)) < 30;
    // 只是低空飛越跑道延長線時不算準備降落
    if (!t.gearDeployed && f.landingEnd === null) return null;
    // 一般在一千呎報高前說完；低高度繞場時最晚離地 750 呎開始
    if (!aligned || g.distanceM > 14_000 || g.distanceM < 3500 || t.aglFeet < 750 || t.verticalSpeedFpm > 300) return null;
    return {
      id: 'landing',
      chime: 'seatbelt',
      lines: landingScript(this.pending('descent')),
      relevant: (x) => !x.telemetry.onGround && x.telemetry.aglFeet > 550 && x.telemetry.verticalSpeedFpm < 600,
    };
  }

  private takeoff(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    if (!this.pending('takeoff') || !t.onGround || this.leg.airborneAt !== null) return null;
    const rolling = f.phase === 'takeoffRoll' && t.airspeedKnots < 70;
    // 已獲起飛許可但還停著：先播完歡迎詞
    const cleared = f.takeoffCleared && f.phase !== 'takeoffRoll' && (f.missionActive || !this.pending('welcome') || this.repeated('welcome', f));
    if (!rolling && !cleared) return null;
    return {
      id: 'takeoff',
      chime: 'seatbelt',
      lines: takeoffScript(),
      relevant: (g) => g.telemetry.onGround && g.telemetry.airspeedKnots < 90,
    };
  }

  private turbulence(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    if (!this.weather(f).bumpy || t.onGround || t.aglFeet < 1500 || nearRunway(f)) return null;
    if (this.clock - this.lastTurbulenceAt < TURBULENCE_INTERVAL_SEC) return null;
    this.lastTurbulenceAt = this.clock;
    return { id: 'turbulence', chime: 'seatbelt', lines: turbulenceScript(), relevant: airborne };
  }

  private descent(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    const at = this.leg.airborneAt;
    if (!this.pending('descent') || t.onGround || at === null || t.aglFeet < 1000 || nearRunway(f)) return null;
    // 剛起飛的起落航線不算下降
    if (!this.leg.airStart && this.clock - at < 45) return null;
    let airportId = f.landingEnd?.airportId ?? f.destinationId ?? f.approach?.end.airportId ?? null;
    let d = this.distanceTo(f, airportId);
    if (airportId === null || d === null) {
      // 沒有指定目的地：放下起落架，或持續下降 25 秒並朝向最近的機場時，才視為準備降落（低空觀光時不誤播）
      const nearest = airportsByDistance(f.airports, f.x, f.z)[0];
      if (!nearest || nearest.distanceM > 30_000 || t.aglFeet > 7000) return null;
      if (!t.gearDeployed && (this.descentSec < 25 || !this.headingTo(f, nearest.airport.id, 60))) return null;
      airportId = nearest.airport.id;
      d = nearest.distanceM;
    }
    // 繞場的三邊背向機場，等放下起落架才算準備降落
    const arriving =
      (this.descentSec >= 4 && (t.gearDeployed || this.headingTo(f, airportId, 90))) ||
      (f.phase === 'approach' && f.approach?.end.airportId === airportId) ||
      (f.landingEnd !== null && d < 18_000);
    if (!arriving || d > 35_000) return null;
    const weather = this.weather(f);
    const tellWeather = !this.leg.toldWeather;
    this.leg.toldWeather = true;
    return {
      id: 'descent',
      chime: 'seatbelt',
      lines: descentScript({ airportId, minutes: this.minutes(f, d, t.groundSpeedKnots, 1.5), started: t.verticalSpeedFpm < -200, weather, tellWeather }),
      relevant: (g) => !g.telemetry.onGround && !onShortFinal(g) && !(g.telemetry.throttlePct > 85 && g.telemetry.verticalSpeedFpm > 1000),
    };
  }

  private welcome(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    if (!this.pending('welcome') || !t.onGround || this.leg.airborneAt !== null || this.leg.touchdown) return null;
    if ((f.phase !== 'parked' && f.phase !== 'taxi') || t.throttlePct > 50 || this.clock - this.resetAt < 3) return null;
    if (this.repeated('welcome', f)) {
      this.leg.welcomed = true;
      return null;
    }
    this.remember('welcome', f);
    let d = this.distanceTo(f, f.destinationId);
    if (d !== null && d < SAME_AIRPORT_M) d = null;
    return {
      id: 'welcome',
      chime: 'pa',
      lines: welcomeScript({
        flight: f.info.flight,
        evening: this.evening(f),
        destinationId: d === null ? null : f.destinationId,
        minutes: d === null ? null : this.minutes(f, d, f.info.cruiseKt, 3),
        weather: this.weather(f),
      }),
      relevant: (g) => g.telemetry.onGround && g.phase !== 'takeoffRoll',
    };
  }

  private departed(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    if (!this.pending('departed') || t.onGround || this.leg.airborneAt === null || this.leg.airStart) return null;
    if (this.clock - this.leg.airborneAt > DEPARTED_WINDOW_SEC || f.landingEnd !== null) return null;
    if ((f.phase !== 'climb' && f.phase !== 'cruise') || t.aglFeet < 1000) return null;
    return { id: 'departed', chime: 'pa', lines: departedScript(), relevant: airborne };
  }

  /** 正飛往不遠的目的地：不再播巡航與景點，等下降廣播 */
  private nearDestination(f: CabinFrame): boolean {
    if (f.landingEnd !== null) return true;
    const d = this.distanceTo(f, f.destinationId);
    return d !== null && d < 22_000 && this.headingTo(f, f.destinationId, 60);
  }

  /** 機頭是否朝向機場（左右各 withinDeg 度內） */
  private headingTo(f: CabinFrame, airportId: string | null, withinDeg: number): boolean {
    const a = f.airports.find((ap) => ap.id === airportId);
    return a !== undefined && Math.abs(headingDiff(f.telemetry.headingDeg, bearingTo(f.x, f.z, a.x, a.z))) < withinDeg;
  }

  private cruise(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    if (!this.pending('cruise') || t.onGround || this.leg.airborneAt === null || t.aglFeet < 1500 || nearRunway(f)) return null;
    const level = this.cruiseSec >= 8 && Math.abs(t.verticalSpeedFpm) < 700;
    if (!level || this.nearDestination(f) || this.repeated('cruise', f)) return null;
    this.remember('cruise', f);
    const d = this.distanceTo(f, f.destinationId);
    const introduce = !this.leg.welcomed && !this.repeated('welcome', f);
    if (introduce) this.remember('welcome', f);
    if (d !== null) this.leg.toldWeather = true;
    return {
      id: 'cruise',
      chime: 'pa',
      lines: cruiseScript({
        flight: f.info.flight,
        evening: this.evening(f),
        introduce,
        destinationId: d === null ? null : f.destinationId,
        minutes: d === null ? null : this.minutes(f, d, t.groundSpeedKnots, 2),
        altitudeFt: t.altitudeFeet,
        groundSpeedKt: t.groundSpeedKnots,
        weather: this.weather(f),
      }),
      relevant: (g) => !g.telemetry.onGround && !nearRunway(g),
    };
  }

  /** 沿途景點：在機身左右側、看得到、而且不急著準備降落時 */
  private sight(f: CabinFrame): Announcement | null {
    const t = f.telemetry;
    if (t.onGround || t.aglFeet < 1500 || Math.abs(t.rollDeg) > 15 || f.info.timeWarp > 1) return null;
    if (f.phase !== 'cruise' && f.phase !== 'climb' && f.phase !== 'descent') return null;
    if (this.clock - this.lastSightAt < SIGHT_INTERVAL_SEC || this.nearDestination(f) || this.weather(f).bumpy || nearRunway(f)) return null;
    // 先有機長的飛行狀況廣播，再介紹景點
    if (this.pending('departed') && this.pending('cruise') && !this.repeated('cruise', f)) return null;
    const found = findSight(f, this.seenSights);
    if (!found) return null;
    this.seenSights.add(found.sight.id);
    this.lastSightAt = this.clock;
    return {
      id: 'sight',
      chime: 'pa',
      lines: sightScript(found.sight, found.side),
      relevant: airborne,
    };
  }
}

/** 已對正跑道且接近，準備降落中 */
function nearRunway(f: CabinFrame): boolean {
  return f.phase === 'final' || (f.phase === 'approach' && f.approach !== null && f.approach.distanceM < 9000);
}

/** 最後進場的低高度：不再廣播 */
function onShortFinal(f: CabinFrame): boolean {
  return f.phase === 'final' && f.telemetry.aglFeet < 1100;
}

/** 短廣播的適用條件：還在空中且不在最後進場低高度，確保中英文都說完 */
function airborne(f: CabinFrame): boolean {
  return !f.telemetry.onGround && !onShortFinal(f);
}

/** 找出左右兩側看得到、還沒介紹過的最近景點 */
export function findSight(f: CabinFrame, seen: ReadonlySet<string>): { sight: Sight; side: 'left' | 'right' } | null {
  const { weather, timeOfDay, places } = f.info;
  // 在雲幕上方看不到地面
  if (weather.ceilingFt !== null && f.telemetry.altitudeFeet > weather.ceilingFt) return null;
  let best: { sight: Sight; side: 'left' | 'right' } | null = null;
  let bestD = Infinity;
  for (const p of places) {
    const sight = SIGHT_BY_ID.get(p.id);
    if (!sight || seen.has(p.id) || (timeOfDay === 'night' && !sight.night)) continue;
    const d = Math.hypot(p.x - f.x, p.z - f.z);
    if (d >= bestD || d < 2000 || d > sight.maxKm * 1000 || d * 1.2 > weather.visibilityM) continue;
    const rel = headingDiff(f.telemetry.headingDeg, bearingTo(f.x, f.z, p.x, p.z));
    if (Math.abs(rel) < 30 || Math.abs(rel) > 105) continue;
    bestD = d;
    best = { sight, side: rel < 0 ? 'left' : 'right' };
  }
  return best;
}
