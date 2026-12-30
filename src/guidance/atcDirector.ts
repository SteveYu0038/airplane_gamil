import type { FlightTelemetry } from '../sim/flightPhysics';
import type { WorldAirport } from '../sim/terrainData';
import type { FlightPhase } from './flightPhase';
import type { GuidancePriority } from './guidanceTypes';
import { airportName, headingDiff, type ApproachGeometry, type RunwayEnd } from './navMath';
import { assignedHeading, speakHeading, speakRunway } from './radioPhrases';
import {
  APPROACH_UNIT,
  callOwnship,
  CALLSIGN,
  CALLSIGN_SPEECH,
  departureEnd,
  finalFix,
  GROUND_UNIT,
  joinLines,
  landingClearance,
  line,
  readbackLine,
  towerName,
  turnPhrase,
  windPhrase,
  type AtcEffect,
  type RadioStation,
  type ReadbackSpec,
  type TowerLine,
  type TowerReply,
} from './towerController';
import { TRAFFIC_SCRIPTS, type TrafficScript } from './trafficChatter';

// 航管流程導演：安排無線電通話的先後順序，並依飛行狀況主動發話。
// - 一次只讓一方說話：本機呼叫 → 航管回覆 → 複誦，中間留短暫間隔。
// - 需要複誦的指示會開出選項（1 複誦、2 請再說一次、3 無法遵守）；玩家忙著飛行時由副駕駛代為複誦，不會中斷流程、也不扣分。
// - 主動通話：起飛移交近場台、攔截五邊、落地許可、起落架與低高度提醒、發現重飛、落地後聯絡地面台、其他航機對話。
// 不含瀏覽器 API；由 GuidanceSystem 每幀呼叫 update() 並送出回傳的訊息。

export interface RadioMessage {
  station: RadioStation;
  /** 字幕前綴（塔台、近場台、晨星 851…） */
  speaker: string;
  text: string;
  speech: string;
  priority: GuidancePriority;
  /** 送出時對指引系統的影響 */
  effect?: AtcEffect;
  readback?: ReadbackSpec;
  /** 複誦完成後接續的通話 */
  followUp?: readonly RadioMessage[];
}

export interface AtcFrame {
  /** 實際經過秒數（不受時間加速影響） */
  dt: number;
  telemetry: FlightTelemetry;
  x: number;
  z: number;
  phase: FlightPhase;
  hasFlown: boolean;
  takeoffCleared: boolean;
  landingEnd: RunwayEnd | null;
  approach: ApproachGeometry | null;
  missionActive: boolean;
  destinationId: string | null;
  airports: readonly WorldAirport[];
  /** 是否播放其他航機的對話 */
  chatter: boolean;
  /** 機長正在念一句機上廣播：主動通話等這句說完再開始 */
  cabinSpeaking?: boolean;
}

/** 等待玩家回應的複誦選項 */
export interface ReadbackPrompt {
  options: readonly string[];
  /** 剩餘秒數（倒數條） */
  secondsLeft: number;
}

/** 航管說完後，等待玩家複誦的秒數；逾時由副駕駛代答 */
export const READBACK_TIMEOUT_SEC = 7;
/** 兩段通話之間的間隔（秒） */
const GAP_SEC = 0.45;
/** 其他航機對話間隔（秒） */
const CHATTER_FIRST_SEC = 45;
const CHATTER_MIN_SEC = 80;
const CHATTER_SPAN_SEC = 80;
/** 其他提示（指引、任務）說完後多久才播放他機對話（秒） */
const CHATTER_QUIET_SEC = 8;

const STATION_LABEL: Readonly<Record<Exclude<RadioStation, 'traffic'>, string>> = {
  tower: '塔台',
  approach: APPROACH_UNIT,
  ground: GROUND_UNIT,
  pilot: '本機',
  copilot: '副駕駛',
};

/** 依字數估計通話時間（中文約每秒 5 字）；沒有朗讀時留給玩家看字幕的最短時間 */
export function radioDurationSec(speech: string): number {
  return speech ? 0.5 + speech.length * 0.2 : 0.6;
}

const own = (): TowerLine => line(CALLSIGN, CALLSIGN_SPEECH);
const sentence = (...parts: (TowerLine | null)[]): TowerLine => {
  const l = joinLines(...parts);
  return { text: `${l.text}。`, speech: l.speech };
};

export class AtcDirector {
  private clock = 0;
  private busyUntil = 0;
  private queue: { at: number; message: RadioMessage }[] = [];
  private pending: { spec: ReadbackSpec; followUp: readonly RadioMessage[]; expiresAt: number } | null = null;

  private handoff: 'idle' | 'due' | 'done' = 'idle';
  private rollingNoticed = false;
  private interceptKey: string | null = null;
  private landingClearedKey: string | null = null;
  private gearWarned = false;
  private lowWarnAt = -Infinity;
  private goAroundTimer = 0;
  private groundCall: 'idle' | 'due' | 'done' = 'idle';
  private emergency = false;
  private otherSpeechAt = -Infinity;
  private nextChatterAt = CHATTER_FIRST_SEC;
  private recentScripts: TrafficScript[] = [];

  /** 朗讀本機與副駕駛發話時為 true；關閉時只顯示字幕，間隔也縮短 */
  public pilotVoice = true;

  constructor(private readonly random: () => number = Math.random) {}

  public reset(): void {
    this.queue = [];
    this.pending = null;
    this.busyUntil = this.clock;
    this.handoff = 'idle';
    this.rollingNoticed = false;
    this.interceptKey = null;
    this.landingClearedKey = null;
    this.gearWarned = false;
    this.lowWarnAt = -Infinity;
    this.goAroundTimer = 0;
    this.groundCall = 'idle';
    this.emergency = false;
    this.nextChatterAt = this.clock + CHATTER_FIRST_SEC;
  }

  public get inEmergency(): boolean {
    return this.emergency;
  }

  /** 通話進行中、排隊中或等待複誦 */
  public get busy(): boolean {
    return !this.isIdle();
  }

  public getPrompt(): ReadbackPrompt | null {
    if (!this.pending) return null;
    const { spec } = this.pending;
    const options = [`複誦：${spec.readback.text.replace(/。$/, '')}`, '請再說一次'];
    if (spec.unable) options.push('無法遵守');
    return { options, secondsLeft: Math.max(0, this.pending.expiresAt - this.clock) };
  }

  /** 指引、任務等其他語音發出時呼叫：暫緩他機對話 */
  public noteOtherSpeech(): void {
    this.otherSpeechAt = this.clock;
  }

  /** 玩家主動呼叫：本機先說，航管隨後回覆 */
  public exchange(reply: TowerReply): void {
    // 新的呼叫優先於尚未回答的複誦與排隊中的他機對話
    this.pending = null;
    this.queue = this.queue.filter((q) => q.message.station !== 'traffic' && !q.message.followUp);
    if (reply.clearedToLand && reply.landingEnd) this.landingClearedKey = runwayKey(reply.landingEnd);
    if (reply.request === 'goAround' && reply.granted) this.clearApproach();
    if (reply.request === 'emergency' && reply.granted) this.emergency = true;
    if (reply.request === 'vacated' && reply.granted) this.groundCall = 'done';
    if (reply.request === 'landing' && reply.granted) this.handoff = 'done';
    this.say({ station: 'pilot', ...reply.pilot, priority: 'info' });
    this.say({ station: reply.station, ...reply.tower, priority: 'advice', readback: reply.readback ?? undefined });
  }

  /** 玩家回應複誦：0 複誦、1 請再說一次、2 無法遵守；回傳是否有等待中的複誦 */
  public respond(choice: number): boolean {
    const p = this.pending;
    if (!p) return false;
    const { spec } = p;
    if (choice === 1) {
      this.pending = null;
      this.say({ station: 'pilot', ...sentence(line('請再說一次'), own()), priority: 'info' });
      this.say({ station: spec.station, ...spec.repeat, priority: 'advice', readback: spec, followUp: p.followUp });
      return true;
    }
    if (choice === 2 && spec.unable) {
      this.pending = null;
      this.say({ station: 'pilot', ...sentence(line('無法遵守'), own()), priority: 'info' });
      this.say({ station: spec.station, ...spec.unable.reply, priority: 'advice', effect: spec.unable.effect });
      if (spec.unable.effect === 'goAround' || spec.unable.effect === 'approachCancelled') this.clearApproach();
      return true;
    }
    if (choice !== 0) return true;
    this.pending = null;
    this.say({ station: 'pilot', ...spec.readback, priority: 'info' });
    this.say({ station: spec.station, ...line('複誦正確。', '複誦正確'), priority: 'info' });
    this.sayAll(p.followUp);
    return true;
  }

  public notifyLiftoff(takeoffCleared: boolean, missionActive: boolean): void {
    this.landingClearedKey = null;
    this.gearWarned = false;
    this.groundCall = 'idle';
    this.handoff = takeoffCleared && !missionActive ? 'due' : 'done';
  }

  /** 接地：只在塔台知道本機要落地時致意（一次飛行一次，彈跳不重複） */
  public notifyTouchdown(airportId: string | null, landingAssigned: boolean): void {
    if (!airportId || this.groundCall !== 'idle' || !(landingAssigned || this.landingClearedKey)) return;
    this.pending = null;
    this.groundCall = 'due';
    this.say({
      station: 'tower',
      ...sentence(
        callOwnship(towerName(airportId)),
        line(`歡迎來到${airportName(airportId)}`),
        line('減速後脫離跑道'),
        this.emergency ? line('消防救護車在旁待命') : null,
      ),
      priority: 'info',
    });
  }

  /** 推進時鐘，回傳本幀要送出的訊息 */
  public update(f: AtcFrame): RadioMessage[] {
    this.clock += Math.max(0, f.dt);
    if (f.phase === 'crashed') {
      this.queue = [];
      this.pending = null;
      return [];
    }
    if (this.pending && this.clock >= this.pending.expiresAt) {
      // 玩家未回應：由副駕駛代為複誦
      const p = this.pending;
      this.pending = null;
      this.say({ station: 'copilot', ...p.spec.readback, priority: 'info' });
      this.sayAll(p.followUp);
    }
    this.evaluateSafety(f);
    if (!f.cabinSpeaking && this.isIdle()) this.evaluateFlow(f);

    const out: RadioMessage[] = [];
    while (this.queue.length > 0 && this.clock >= Math.max(this.queue[0].at, this.busyUntil)) {
      const { message } = this.queue.shift()!;
      this.busyUntil = this.clock + radioDurationSec(message.speech) + GAP_SEC;
      if (message.readback) {
        this.pending = {
          spec: message.readback,
          followUp: message.followUp ?? [],
          expiresAt: this.busyUntil + READBACK_TIMEOUT_SEC,
        };
      }
      out.push(message);
      if (message.effect === 'goAround') this.clearApproach();
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 內部
  // ---------------------------------------------------------------------------

  private isIdle(): boolean {
    return this.queue.length === 0 && this.pending === null && this.clock >= this.busyUntil;
  }

  private say(m: Omit<RadioMessage, 'speaker'> & { speaker?: string }, delay = 0): void {
    const speaker = m.speaker ?? (m.station === 'traffic' ? '他機' : STATION_LABEL[m.station]);
    const silent = !this.pilotVoice && (m.station === 'pilot' || m.station === 'copilot');
    this.queue.push({ at: this.clock + delay, message: { ...m, speaker, speech: silent ? '' : m.speech } });
  }

  private sayAll(messages: readonly RadioMessage[]): void {
    for (const m of messages) this.say(m);
  }

  private clearApproach(): void {
    this.landingClearedKey = null;
    this.interceptKey = null;
    this.gearWarned = false;
    this.goAroundTimer = 0;
  }

  /** 安全提醒：可插在其他通話之前 */
  private evaluateSafety(f: AtcFrame): void {
    const t = f.telemetry;
    const g = f.approach;
    const onFinal = !t.onGround && g !== null && g.along < 0 && (f.phase === 'final' || f.phase === 'approach');
    const talkingToTower = f.landingEnd !== null || this.landingClearedKey !== null;
    if (!onFinal || !talkingToTower) {
      this.goAroundTimer = 0;
      return;
    }

    if (!this.gearWarned && !t.gearDeployed && g.distanceM < 6500 && g.distanceM > 900) {
      this.gearWarned = true;
      this.urgent('tower', sentence(callOwnship(towerName(g.end.airportId)), line('起落架沒有放下'), line('請確認')));
    }
    if (g.glideDevDeg < -1.5 && g.distanceM > 2500 && g.distanceM < 12_000 && t.aglFeet < 1500 && this.clock - this.lowWarnAt > 25) {
      this.lowWarnAt = this.clock;
      this.urgent('tower', sentence(own(), line('高度過低'), line('立即檢查高度')));
    }

    // 已獲落地許可卻加滿油門爬升：塔台主動確認重飛
    const climbingAway = t.throttlePct > 85 && t.verticalSpeedFpm > 600 && t.aglFeet < 2000;
    this.goAroundTimer = climbingAway && this.landingClearedKey !== null ? this.goAroundTimer + f.dt : 0;
    if (this.goAroundTimer > 2.5) {
      this.pending = null;
      this.queue = [];
      this.clearApproach();
      this.say({
        station: 'tower',
        ...sentence(
          callOwnship(towerName(g.end.airportId)),
          line('看到你重飛'),
          line('保持跑道航向'),
          line('爬升至 3,000 呎', '爬升至三千呎'),
          line('準備好再請求進場'),
        ),
        priority: 'advice',
        effect: 'goAround',
      });
    }
  }

  /** 緊急提醒放到佇列最前面，並取代排隊中的他機對話 */
  private urgent(station: RadioStation, l: TowerLine): void {
    this.queue = this.queue.filter((q) => q.message.station !== 'traffic');
    this.say({ station, ...l, priority: 'caution' });
    const item = this.queue.pop()!;
    this.queue.unshift({ ...item, at: this.clock });
  }

  /** 依飛行進度安排通話（頻道空閒時才評估，一次只發起一段） */
  private evaluateFlow(f: AtcFrame): void {
    const t = f.telemetry;

    // 沒有先請求許可就起飛：塔台補發許可，不打斷玩家
    if (f.phase === 'takeoffRoll' && !f.hasFlown && !f.takeoffCleared && !this.rollingNoticed && !f.missionActive) {
      this.rollingNoticed = true;
      const rw = departureEnd({ airports: f.airports, x: f.x, z: f.z, headingDeg: t.headingDeg });
      if (rw) {
        this.say({
          station: 'tower',
          ...sentence(
            callOwnship(towerName(rw.airportId)),
            line('跑道淨空'),
            windPhrase(t.windFromDeg, t.windSpeedKt),
            line(`跑道 ${rw.runway} 可以起飛`, `${speakRunway(rw.runway)}，可以起飛`),
          ),
          priority: 'info',
          effect: 'takeoffCleared',
        });
        return;
      }
    }

    // 起飛後移交近場台
    if (this.handoff === 'due' && !t.onGround && t.aglFeet > 1200) {
      this.handoff = 'done';
      if (!f.landingEnd && !this.emergency) {
        this.sayHandoff(f);
        return;
      }
    }

    if (f.landingEnd && !t.onGround && this.evaluateIntercept(f, f.landingEnd)) return;
    if (this.evaluateLandingClearance(f)) return;

    // 落地減速後聯絡地面台
    if (this.groundCall === 'due' && t.onGround && t.groundSpeedKnots < 30) {
      this.groundCall = 'done';
      this.emergency = false;
      this.say({ station: 'copilot', ...sentence(line(GROUND_UNIT), own(), line('已落地減速')), priority: 'info' });
      this.say({
        station: 'ground',
        ...sentence(callOwnship(GROUND_UNIT), line('收到'), line('滑行到停機位'), line('本次飛行辛苦了')),
        priority: 'info',
      });
      return;
    }

    this.evaluateChatter(f);
  }

  private sayHandoff(f: AtcFrame): void {
    const contact = line(`聯絡${APPROACH_UNIT}`);
    const dest = f.destinationId ? f.airports.find((a) => a.id === f.destinationId) : undefined;
    this.say({
      station: 'tower',
      ...sentence(own(), contact, line('祝飛行順利')),
      priority: 'info',
      readback: {
        readback: readbackLine(contact),
        repeat: sentence(own(), contact),
        station: 'tower',
        unable: null,
      },
      followUp: [
        {
          station: 'copilot',
          speaker: STATION_LABEL.copilot,
          ...sentence(line(APPROACH_UNIT), own(), line('離場爬升中')),
          priority: 'info',
        },
        {
          station: 'approach',
          speaker: STATION_LABEL.approach,
          ...sentence(
            callOwnship(APPROACH_UNIT),
            line('雷達已識別'),
            line('爬升至 5,000 呎', '爬升至五千呎'),
            dest ? line(`自行導航至${airportName(dest)}`) : line('可自由飛行'),
            line('要降落時再呼叫'),
          ),
          priority: 'info',
        },
      ],
    });
  }

  /** 接近五邊定位點：指示攔截五邊並移交塔台 */
  private evaluateIntercept(f: AtcFrame, rw: RunwayEnd): boolean {
    const key = runwayKey(rw);
    if (this.interceptKey === key || this.landingClearedKey === key || f.phase === 'final') return false;
    const fix = finalFix(rw);
    if (Math.hypot(fix.x - f.x, fix.z - f.z) > 3500) return false;
    this.interceptKey = key;
    const heading = assignedHeading(rw.headingDeg);
    // 差距大於 150 度時左右轉都合理，只說航向
    const off = Math.abs(headingDiff(f.telemetry.headingDeg, heading));
    const turn = off > 150 ? line(`轉向航向 ${heading}`, `轉向${speakHeading(heading)}`) : turnPhrase(f.telemetry.headingDeg, heading);
    const intercept = line(`攔截跑道 ${rw.runway} 五邊`, `攔截${speakRunway(rw.runway)}五邊`);
    this.say({
      station: 'approach',
      ...sentence(callOwnship(APPROACH_UNIT), turn, intercept, line('聯絡塔台')),
      priority: 'advice',
      readback: {
        readback: readbackLine(joinLines(turn, intercept)),
        repeat: sentence(own(), turn, intercept),
        station: 'approach',
        unable: {
          reply: sentence(own(), line('收到'), line('保持目前航向與高度'), line('準備好再呼叫')),
          effect: 'approachCancelled',
        },
      },
    });
    return true;
  }

  /** 建立五邊後主動發出落地許可（玩家不必再按無線電） */
  private evaluateLandingClearance(f: AtcFrame): boolean {
    const t = f.telemetry;
    const g = f.approach;
    if (this.landingClearedKey !== null && !t.onGround && t.aglFeet > 3000 && g === null) this.landingClearedKey = null;
    if (t.onGround || !g || g.along >= 0 || this.landingClearedKey !== null) return false;
    if (f.phase !== 'approach' && f.phase !== 'final') return false;
    // 任務中只回應玩家自己請求過的進場，避免和任務提示搶話
    if (f.missionActive && !f.landingEnd) return false;
    if (f.landingEnd && runwayKey(f.landingEnd) !== runwayKey(g.end)) return false;
    const aligned = Math.abs(g.locDevDeg) < 5 && Math.abs(headingDiff(t.headingDeg, g.end.headingDeg)) < 25;
    if (!aligned || g.distanceM > 8500 || g.distanceM < 1200) return false;
    this.landingClearedKey = runwayKey(g.end);
    const c = landingClearance(g.end, t.windFromDeg, t.windSpeedKt);
    this.say({ station: 'tower', ...c.tower, priority: 'advice', readback: c.readback });
    return true;
  }

  /** 其他航機的對話：只在不忙、沒有任務與其他語音時播放 */
  private evaluateChatter(f: AtcFrame): void {
    if (this.clock < this.nextChatterAt) return;
    const t = f.telemetry;
    const calm =
      f.phase === 'parked' ||
      f.phase === 'taxi' ||
      ((f.phase === 'cruise' || f.phase === 'descent' || f.phase === 'climb') && t.aglFeet > 2000);
    if (!f.chatter || f.missionActive || this.emergency || !calm || this.clock - this.otherSpeechAt < CHATTER_QUIET_SEC) {
      this.nextChatterAt = this.clock + CHATTER_QUIET_SEC;
      return;
    }
    this.nextChatterAt = this.clock + CHATTER_MIN_SEC + this.random() * CHATTER_SPAN_SEC;
    const station = t.onGround ? 'tower' : 'approach';
    const pool = TRAFFIC_SCRIPTS.filter((s) => s.station === station && !this.recentScripts.includes(s));
    const script = pool[Math.min(pool.length - 1, Math.floor(this.random() * pool.length))];
    if (!script) return;
    this.recentScripts = [...this.recentScripts, script].slice(-6);
    for (const part of script.lines) {
      this.say({
        station: part.from === 'traffic' ? 'traffic' : station,
        speaker: part.from === 'traffic' ? script.callsign : undefined,
        text: part.text,
        speech: part.speech,
        priority: 'info',
      });
    }
  }
}

function runwayKey(rw: RunwayEnd): string {
  return `${rw.airportId}:${rw.runway}`;
}

