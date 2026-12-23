import type { FlightTelemetry } from '../../sim/flightPhysics';
import type { WorldAirport } from '../../sim/terrainData';
import type { EventBus } from '../eventBus';
import type { GameEvent } from '../gameEvents';
import {
  bearingDeg,
  headingVector,
  isOnAirportRunway,
  runwayEnd,
  runwayLocal,
  wrap180,
  type RunwayEnd,
} from './geo';
import { gradeFor, scoreLanding, type LandingSample } from './landingScore';
import type {
  LandingScore,
  MissionDefinition,
  MissionFailCode,
  MissionFlightGoal,
  MissionGuidance,
  MissionHudState,
  MissionMapPoint,
  MissionObjective,
  MissionPenalty,
  MissionPromptPriority,
  MissionResult,
  MissionStatus,
} from './missionTypes';

// 任務進度判定（純邏輯，不依賴 Three.js 與 DOM，可單元測試）。
// FlightEngine 每幀呼叫 update()；飛行事件（接地、離地、超速、失速、機尾觸地、墜毀）由事件匯流排取得，
// 任務本身的事件（開始、目標完成、提示、結算）也發送到同一個匯流排，供聲音、指引、HUD 訂閱。

export interface MissionFrame {
  dt: number;
  /** 飛機根節點水平位置（公尺） */
  x: number;
  z: number;
  telemetry: FlightTelemetry;
  /**
   * 本幀接地那一個物理步的位置與遙測（同一幀可能跑多個物理步，幀尾狀態已在接地之後）。
   * 省略時以幀尾狀態代替。
   */
  touchdown?: { x: number; z: number; telemetry: FlightTelemetry };
}

/** 起飛判定：離地高度（呎） */
const TAKEOFF_AGL_FT = 50;
/** 落地完成：地速低於此值（kt） */
const LANDING_COMPLETE_GS_KT = 30;
/** 衝出跑道判定：鋪面外擴（公尺）與最低地速（kt） */
const EXCURSION_MARGIN_M = 6;
const EXCURSION_MIN_GS_KT = 20;
/** 接地後再次離地超過此秒數才算彈跳 */
const BOUNCE_MIN_AIRBORNE_SEC = 0.5;
/** 即將抵達航點的提示距離（公尺） */
const APPROACH_PROMPT_M = 3000;
/** 抵達航點前至少提早提示的秒數（依地速換算距離） */
const APPROACH_PROMPT_SEC = 12;
/** 轉彎小於此角度（度）時不另外提示 */
const MIN_TURN_HINT_DEG = 15;

/** 違規扣分 */
const PENALTY = {
  overspeed: { label: '超速', points: 5, cooldownSec: 15 },
  stall: { label: '失速', points: 10, cooldownSec: 10 },
  tailStrike: { label: '機尾觸地', points: 15, cooldownSec: 5 },
} as const;

type PenaltyKind = keyof typeof PENALTY;

interface LandingState {
  touchdown: (LandingSample & { at: number }) | null;
  bounces: number;
  /** 接地後離地的時間點（判定彈跳用） */
  liftoffAt: number | null;
}

/** 檢查點的任務進度（與飛行狀態一起保存，見 checkpoint.ts） */
export interface MissionSnapshot {
  def: MissionDefinition;
  /** 正在進行的目標 */
  index: number;
  elapsedSec: number;
  tookOff: boolean;
  penalties: readonly MissionPenalty[];
}

interface FlightQueueItem {
  type: 'touchdown' | 'liftoff';
  sinkRateFpm?: number;
}

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

function formatDistance(m: number): string {
  if (m >= 10000) return `${Math.round(m / 1000)} 公里`;
  if (m >= 1000) return `${(m / 1000).toFixed(1)} 公里`;
  return `${Math.round(m / 10) * 10} 公尺`;
}

function formatBearing(deg: number): string {
  return `${String(Math.round(deg) % 360).padStart(3, '0')}°`;
}

/** 高度範圍的建議飛行高度：有上下限取中值，只有單邊時保留 400 呎餘裕 */
function midAltitudeFt(minFt?: number, maxFt?: number): number | null {
  if (minFt !== undefined && maxFt !== undefined) return Math.round((minFt + maxFt) / 2 / 50) * 50;
  if (minFt !== undefined) return minFt + 400;
  if (maxFt !== undefined) return maxFt - 400;
  return null;
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class MissionRunner {
  private def: MissionDefinition | null = null;
  private status: MissionStatus = 'idle';
  private index = 0;
  private elapsed = 0;
  private tookOff = false;
  private penalties: MissionPenalty[] = [];
  /** 本次任務由檢查點重試的次數 */
  private retries = 0;
  private readonly penaltyAt = new Map<PenaltyKind, number>();
  private readonly promptAt = new Map<string, number>();
  private lastPrompt: { text: string; priority: MissionPromptPriority; at: number } | null = null;
  private guidance: MissionGuidance | null = null;
  private result: MissionResult | null = null;
  private landing: LandingState = { touchdown: null, bounces: 0, liftoffAt: null };
  private orbit = { accumDeg: 0, lastBearing: null as number | null, inBand: false, quarter: 0 };
  private approachPrompted = false;
  private readonly queue: FlightQueueItem[] = [];
  /** 最近一幀（宣告下一個目標時計算方位與距離用） */
  private lastFrame: MissionFrame | null = null;
  private readonly unsubscribe: Array<() => void> = [];

  constructor(
    private readonly events: EventBus<GameEvent>,
    private readonly getAirports: () => readonly WorldAirport[],
  ) {
    this.unsubscribe.push(
      events.on('touchdown', (e) => this.queue.push({ type: 'touchdown', sinkRateFpm: e.sinkRateFpm })),
      events.on('liftoff', () => this.queue.push({ type: 'liftoff' })),
      events.on('overspeed', (e) => {
        if (e.active) this.addPenalty('overspeed');
      }),
      events.on('stall', (e) => {
        if (e.active) this.addPenalty('stall');
      }),
      events.on('tailStrike', () => this.addPenalty('tailStrike')),
      events.on('crash', (e) => {
        if (this.status === 'active') this.fail('crash', `墜毀：${e.reason}`);
      }),
    );
  }

  // ---------------------------------------------------------------------------
  // 公開介面
  // ---------------------------------------------------------------------------

  public get active(): boolean {
    return this.status === 'active';
  }

  public get definition(): MissionDefinition | null {
    return this.def;
  }

  public getStatus(): MissionStatus {
    return this.status;
  }

  public getResult(): MissionResult | null {
    return this.result;
  }

  /** 開始（或重新開始）任務；呼叫端需先把飛機放到任務起點 */
  public start(def: MissionDefinition): void {
    this.retries = 0;
    this.enter({ def, index: 0, elapsedSec: 0, tookOff: def.start.kind === 'air', penalties: [] });
    this.events.emit({ type: 'missionStarted', missionId: def.id, title: def.title });
    this.prompt(`任務開始：${def.title}。${def.summary}`, 'info');
    this.announceObjective(null);
  }

  /** 目前進度，供檢查點保存；沒有進行中的任務時為 null */
  public snapshot(): MissionSnapshot | null {
    if (!this.def || this.status !== 'active') return null;
    return { def: this.def, index: this.index, elapsedSec: this.elapsed, tookOff: this.tookOff, penalties: [...this.penalties] };
  }

  /** 由檢查點繼續；用時與扣分回到檢查點當時，成績標示為重試。呼叫端需先還原飛行狀態 */
  public resume(snap: MissionSnapshot): void {
    this.retries += 1;
    this.enter(snap);
    this.prompt('已回到檢查點，請繼續飛行。', 'info');
    this.announceObjective(null);
  }

  private enter(snap: MissionSnapshot): void {
    this.def = snap.def;
    this.status = 'active';
    this.index = snap.index;
    this.elapsed = snap.elapsedSec;
    this.tookOff = snap.tookOff;
    this.penalties = [...snap.penalties];
    this.penaltyAt.clear();
    this.promptAt.clear();
    this.lastPrompt = null;
    this.guidance = null;
    this.result = null;
    this.queue.length = 0;
    this.lastFrame = null;
    this.resetObjectiveState();
  }

  /** 放棄任務（回到自由飛行） */
  public abort(): void {
    const def = this.def;
    const wasActive = this.status === 'active';
    this.clear();
    if (def && wasActive) this.events.emit({ type: 'missionAborted', missionId: def.id });
  }

  /** 關閉結算畫面、回到自由飛行 */
  public clear(): void {
    this.def = null;
    this.status = 'idle';
    this.guidance = null;
    this.result = null;
    this.lastPrompt = null;
    this.queue.length = 0;
  }

  public update(frame: MissionFrame): void {
    const def = this.def;
    if (!def || this.status !== 'active') {
      this.queue.length = 0;
      return;
    }
    this.elapsed += frame.dt;
    this.lastFrame = frame;
    const t = frame.telemetry;

    if (t.crashed) {
      this.fail('crash', `墜毀：${t.crashReason ?? '未知原因'}`);
      return;
    }

    // 飛行事件（同一幀可能有多個，依序處理）
    const queued = this.queue.splice(0);
    for (const item of queued) {
      this.handleFlightEvent(item, frame);
      if (this.status !== 'active') return;
    }

    const obj = def.objectives[this.index];
    if (!obj) return;
    this.guidance = this.computeGuidance(obj, frame);

    if (this.evaluate(obj, frame)) this.completeObjective();
  }

  public getGuidance(): MissionGuidance | null {
    return this.status === 'active' ? this.guidance : null;
  }

  /** 目前目標要求的航向、高度、速度與組態；沒有進行中的任務時為 null */
  public getFlightGoal(): MissionFlightGoal | null {
    const def = this.def;
    const obj = def?.objectives[this.index];
    if (!def || !obj || this.status !== 'active') return null;
    const goal: MissionFlightGoal = {
      kind: obj.kind,
      label: obj.text,
      headingDeg: this.referenceHeading(def),
      headingRequired: false,
      targetFt: null,
      speedKt: null,
      flaps: null,
      gearDown: null,
      airportId: null,
      orbit: null,
    };
    switch (obj.kind) {
      case 'takeoff':
      case 'configure':
        // 往下一個有高度要求的目標爬升（例如 3,000 呎）
        goal.targetFt = this.nextTargetFt(def) ?? 3000;
        goal.speedKt = this.nextSpeedKt(def);
        break;
      case 'altitude':
        goal.targetFt = obj.minFt + 200;
        break;
      case 'hold':
        goal.headingRequired = obj.headingDeg !== undefined;
        goal.targetFt = midAltitudeFt(obj.minFt, obj.maxFt);
        goal.speedKt = obj.speedKt ?? null;
        break;
      case 'waypoint':
        goal.label = obj.name;
        goal.targetFt = obj.targetFt ?? midAltitudeFt(obj.minFt, obj.maxFt);
        goal.speedKt = obj.speedKt ?? null;
        goal.flaps = obj.flaps ?? null;
        goal.gearDown = obj.gearDown ?? null;
        break;
      case 'orbit':
        goal.label = `環繞 ${obj.name}`;
        goal.targetFt = midAltitudeFt(obj.minFt, obj.maxFt);
        goal.speedKt = obj.speedKt ?? null;
        goal.orbit = { minRadiusM: obj.minRadiusM, maxRadiusM: obj.maxRadiusM };
        break;
      case 'land':
        goal.label = obj.airportName;
        goal.airportId = obj.airportId;
        break;
    }
    return goal;
  }

  /** 目前應保持的航向：由目前目標往回找最近一個有指定航向者，都沒有時為起點航向 */
  private referenceHeading(def: MissionDefinition): number {
    for (let i = this.index; i >= 0; i--) {
      const o = def.objectives[i];
      if (o?.kind === 'hold' && o.headingDeg !== undefined) return o.headingDeg;
    }
    const s = def.start;
    if (s.kind === 'air') return s.headingDeg;
    const airport = this.getAirports().find((a) => a.id === s.airportId);
    return airport ? runwayEnd(airport, s.reverse).headingDeg : 0;
  }

  private nextTargetFt(def: MissionDefinition): number | null {
    for (const o of def.objectives.slice(this.index)) {
      if (o.kind === 'altitude') return o.minFt + 200;
      if (o.kind === 'waypoint') return o.targetFt ?? midAltitudeFt(o.minFt, o.maxFt);
    }
    return null;
  }

  private nextSpeedKt(def: MissionDefinition): number | null {
    for (const o of def.objectives.slice(this.index)) if (o.kind === 'waypoint') return o.speedKt ?? null;
    return null;
  }

  public getHudState(): MissionHudState {
    const def = this.def;
    const obj = def?.objectives[this.index];
    return {
      status: this.status,
      missionId: def?.id ?? null,
      title: def?.title ?? '',
      objectives: (def?.objectives ?? []).map((o, i) => ({
        text: o.text,
        state:
          this.status === 'completed' || i < this.index
            ? 'done'
            : i === this.index && this.status === 'active'
              ? 'active'
              : 'pending',
      })),
      activeIndex: this.index,
      guidance: this.getGuidance(),
      elapsedSec: this.elapsed,
      progress:
        obj?.kind === 'orbit' && this.status === 'active'
          ? Math.min(1, Math.abs(this.orbit.accumDeg) / obj.degrees)
          : obj?.kind === 'hold' && this.status === 'active'
            ? Math.min(1, this.holdSec / obj.holdSec)
            : null,
      prompt: this.lastPrompt
        ? { text: this.lastPrompt.text, priority: this.lastPrompt.priority, ageSec: this.elapsed - this.lastPrompt.at }
        : null,
      result: this.result,
    };
  }

  /** 全景地圖用的任務航線；沒有進行中的任務時為 null */
  public getMapOverlay(): { route: MissionMapPoint[] } | null {
    const def = this.def;
    if (!def || this.status !== 'active') return null;
    const route: MissionMapPoint[] = [];
    def.objectives.forEach((o, i) => {
      const done = i < this.index;
      const active = i === this.index;
      if (o.kind === 'waypoint') route.push({ x: o.x, z: o.z, label: o.name, kind: 'waypoint', radiusM: o.radiusM, done, active });
      else if (o.kind === 'orbit') route.push({ x: o.x, z: o.z, label: o.name, kind: 'orbit', radiusM: (o.minRadiusM + o.maxRadiusM) / 2, done, active });
      else if (o.kind === 'land') {
        const a = this.getAirports().find((ap) => ap.id === o.airportId);
        if (a) route.push({ x: a.x, z: a.z, label: o.airportName, kind: 'airport', radiusM: a.length_m / 2, done, active });
      }
    });
    return { route };
  }

  public dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
  }

  // ---------------------------------------------------------------------------
  // 目標判定
  // ---------------------------------------------------------------------------

  private resetObjectiveState(): void {
    this.landing = { touchdown: null, bounces: 0, liftoffAt: null };
    this.orbit = { accumDeg: 0, lastBearing: null, inBand: false, quarter: 0 };
    this.approachPrompted = false;
    this.holdSec = 0;
  }

  /** 保持類目標已連續維持的秒數 */
  private holdSec = 0;

  private evaluateHold(obj: Extract<MissionObjective, { kind: 'hold' }>, frame: MissionFrame): boolean {
    const t = frame.telemetry;
    const tol = obj.headingTolDeg ?? 8;
    const hdgErr = obj.headingDeg === undefined ? 0 : Math.abs((((t.headingDeg - obj.headingDeg) % 360) + 540) % 360 - 180);
    const hdgOk = hdgErr <= tol;
    const altLow = obj.minFt !== undefined && t.altitudeFeet < obj.minFt;
    const altHigh = obj.maxFt !== undefined && t.altitudeFeet > obj.maxFt;
    // 轉彎中（航向尚未到）不檢查坡度，到達目標航向後才要求改平
    const bankOk = obj.maxBankDeg === undefined || !hdgOk || Math.abs(t.rollDeg) <= obj.maxBankDeg;
    const ok = !t.onGround && hdgOk && !altLow && !altHigh && bankOk;
    if (ok) {
      this.holdSec += frame.dt;
    } else {
      this.holdSec = 0;
      if (altLow) this.prompt(`高度偏低，請帶桿爬升到 ${fmtInt(obj.minFt!)} 呎以上`, 'warning', 'hold-alt', 12);
      else if (altHigh) this.prompt(`高度偏高，請輕推桿下降到 ${fmtInt(obj.maxFt!)} 呎以下`, 'warning', 'hold-alt', 12);
      else if (hdgOk && !bankOk) this.prompt('已到達航向，請反向壓桿把機翼改平', 'info', 'hold-bank', 12);
    }
    return this.holdSec >= obj.holdSec;
  }

  private evaluate(obj: MissionObjective, frame: MissionFrame): boolean {
    const t = frame.telemetry;
    switch (obj.kind) {
      case 'takeoff':
        if (!t.onGround && t.aglFeet > TAKEOFF_AGL_FT) {
          this.tookOff = true;
          return true;
        }
        return false;
      case 'configure': {
        const gearOk = !obj.gearUp || (!t.gearDeployed && t.gearProgress < 0.05);
        const flapsOk = !obj.flapsUp || t.flaps === 0;
        if (!t.onGround && !gearOk) this.prompt('正爬升率建立後請按 G 收起落架', 'info', 'cfg-gear', 25);
        else if (!t.onGround && !flapsOk && t.airspeedKnots > (obj.flapsUpKt ?? 180)) this.prompt('速度已足夠，請按 V 收襟翼', 'info', 'cfg-flaps', 25);
        return !t.onGround && gearOk && flapsOk;
      }
      case 'altitude':
        return t.altitudeFeet >= obj.minFt;
      case 'waypoint': {
        const g = this.guidance;
        if (!g) return false;
        // 提早提示：至少在判定通過前約 12 秒，並先告知下一個航向，讓玩家有時間準備轉彎
        const promptAtM = Math.max(APPROACH_PROMPT_M, obj.radiusM + t.groundSpeedKnots * 0.514444 * APPROACH_PROMPT_SEC);
        if (!this.approachPrompted && g.distanceM < promptAtM && obj.radiusM < g.distanceM) {
          this.approachPrompted = true;
          const turn = this.nextTurnText(obj, t.headingDeg);
          this.prompt(`即將抵達「${obj.name}」，距離 ${formatDistance(g.distanceM)}${turn ? `，接著${turn}` : ''}`, 'info');
        }
        if (g.distanceM > obj.radiusM * 2.5) return false;
        if (g.altitudeStatus === 'low') {
          this.prompt(`高度過低，通過「${obj.name}」需在 ${fmtInt(obj.minFt ?? 0)} 呎以上`, 'warning', 'alt', 10);
          return false;
        }
        if (g.altitudeStatus === 'high') {
          this.prompt(`高度過高，通過「${obj.name}」需在 ${fmtInt(obj.maxFt ?? 0)} 呎以下`, 'warning', 'alt', 10);
          return false;
        }
        return g.distanceM <= obj.radiusM;
      }
      case 'orbit':
        return this.evaluateOrbit(obj, frame);
      case 'hold':
        return this.evaluateHold(obj, frame);
      case 'land':
        return this.evaluateLanding(obj, frame);
    }
  }

  /** 通過航點後的轉彎方向與航向，例如「左轉航向 270」；差距很小時為 null */
  private nextTurnText(from: { x: number; z: number }, headingDeg: number): string | null {
    const next = this.def?.objectives[this.index + 1];
    if (!next) return null;
    let nextHeading: number;
    if (next.kind === 'waypoint' || next.kind === 'orbit') {
      nextHeading = bearingDeg(from.x, from.z, next.x, next.z);
    } else if (next.kind === 'land') {
      const airport = this.getAirports().find((a) => a.id === next.airportId);
      if (!airport) return null;
      nextHeading = this.approachEndFrom(airport, from).headingDeg;
    } else return null;
    const diff = wrap180(nextHeading - headingDeg);
    if (Math.abs(diff) < MIN_TURN_HINT_DEG) return null;
    const h = Math.round(nextHeading) % 360;
    return `${diff < 0 ? '左' : '右'}轉航向 ${String(h === 0 ? 360 : h).padStart(3, '0')}`;
  }

  /** 由某點進場時使用的跑道方向：該點在跑道頭外側、且離延長線較近的一端 */
  private approachEndFrom(airport: WorldAirport, p: { x: number; z: number }): RunwayEnd {
    const ends = [runwayEnd(airport, false), runwayEnd(airport, true)];
    const dist = (end: RunwayEnd) => Math.hypot(end.thresholdX - p.x, end.thresholdZ - p.z);
    return dist(ends[0]) <= dist(ends[1]) ? ends[0] : ends[1];
  }

  private altitudeStatus(altFt: number, minFt?: number, maxFt?: number): 'ok' | 'low' | 'high' | null {
    if (minFt === undefined && maxFt === undefined) return null;
    if (minFt !== undefined && altFt < minFt) return 'low';
    if (maxFt !== undefined && altFt > maxFt) return 'high';
    return 'ok';
  }

  private evaluateOrbit(obj: Extract<MissionObjective, { kind: 'orbit' }>, frame: MissionFrame): boolean {
    const dist = Math.hypot(frame.x - obj.x, frame.z - obj.z);
    const alt = this.altitudeStatus(frame.telemetry.altitudeFeet, obj.minFt, obj.maxFt);
    const inRing = dist >= obj.minRadiusM && dist <= obj.maxRadiusM;
    const inBand = inRing && alt !== 'low' && alt !== 'high';
    const brg = bearingDeg(obj.x, obj.z, frame.x, frame.z);

    if (inBand) {
      if (!this.orbit.inBand) {
        this.prompt(
          this.orbit.accumDeg === 0
            ? `已進入「${obj.name}」環繞範圍，開始繞行`
            : `回到環繞範圍，繼續繞行「${obj.name}」`,
          'info',
          'orbit-in',
          6,
        );
      }
      if (this.orbit.lastBearing !== null) this.orbit.accumDeg += wrap180(brg - this.orbit.lastBearing);
      this.orbit.lastBearing = brg;
      const done = Math.abs(this.orbit.accumDeg) / obj.degrees;
      const quarter = Math.floor(Math.min(done, 0.999) * 4);
      if (quarter > this.orbit.quarter) {
        this.orbit.quarter = quarter;
        this.prompt(`已環繞 ${quarter}/4 圈`, 'info');
      }
    } else {
      this.orbit.lastBearing = null;
      if (this.orbit.inBand) {
        let why = '';
        if (dist < obj.minRadiusM) why = `太靠近大樓，請保持 ${fmtInt(obj.minRadiusM)} 公尺以外`;
        else if (dist > obj.maxRadiusM) why = `距離太遠，請保持在 ${fmtInt(obj.maxRadiusM)} 公尺以內`;
        else if (alt === 'low') why = `高度過低，請爬升到 ${fmtInt(obj.minFt ?? 0)} 呎以上`;
        else why = `高度過高，請下降到 ${fmtInt(obj.maxFt ?? 0)} 呎以下`;
        this.prompt(`離開環繞範圍：${why}`, 'warning', 'orbit-out', 6);
      } else if (inRing && alt === 'low') {
        this.prompt(`高度過低，環繞「${obj.name}」需在 ${fmtInt(obj.minFt ?? 0)} 呎以上`, 'warning', 'alt', 10);
      } else if (inRing && alt === 'high') {
        this.prompt(`高度過高，環繞「${obj.name}」需在 ${fmtInt(obj.maxFt ?? 0)} 呎以下`, 'warning', 'alt', 10);
      }
    }
    this.orbit.inBand = inBand;
    return Math.abs(this.orbit.accumDeg) >= obj.degrees;
  }

  /** 依目前位置與航向，選出飛機正在對準的跑道方向 */
  private pickRunwayEnd(airport: WorldAirport, x: number, z: number, headingDeg: number): RunwayEnd {
    const ends = [runwayEnd(airport, false), runwayEnd(airport, true)];
    let best = ends[0];
    let bestScore = Infinity;
    for (const end of ends) {
      const f = headingVector(end.headingDeg);
      // 在進場側（跑道頭之前）且航向相近者優先
      const before = (x - end.thresholdX) * -f.x + (z - end.thresholdZ) * -f.z;
      const hdgErr = Math.abs(wrap180(headingDeg - end.headingDeg));
      const s = hdgErr + (before > -end.lengthM ? 0 : 90);
      if (s < bestScore) {
        bestScore = s;
        best = end;
      }
    }
    return best;
  }

  private evaluateLanding(obj: Extract<MissionObjective, { kind: 'land' }>, frame: MissionFrame): boolean {
    const t = frame.telemetry;
    const airport = this.getAirports().find((a) => a.id === obj.airportId);
    if (!airport) return false;

    // 彈跳：接地後離地超過一定時間
    if (this.landing.liftoffAt !== null) {
      if (t.onGround) this.landing.liftoffAt = null;
      else if (this.elapsed - this.landing.liftoffAt >= BOUNCE_MIN_AIRBORNE_SEC) {
        this.landing.bounces += 1;
        this.landing.liftoffAt = null;
        this.prompt('彈跳！保持姿態，讓飛機重新接地', 'warning');
      }
    }

    if (!this.landing.touchdown || !t.onGround) return false;

    if (!isOnAirportRunway(airport, frame.x, frame.z, EXCURSION_MARGIN_M) && t.groundSpeedKnots > EXCURSION_MIN_GS_KT) {
      this.fail('excursion', '衝出跑道');
      return false;
    }
    return t.groundSpeedKnots < LANDING_COMPLETE_GS_KT;
  }

  private handleFlightEvent(item: FlightQueueItem, frame: MissionFrame): void {
    const def = this.def;
    if (!def) return;
    const obj = def.objectives[this.index];

    if (item.type === 'liftoff') {
      if (obj?.kind === 'land' && this.landing.touchdown) this.landing.liftoffAt = this.elapsed;
      return;
    }

    // 接地：優先使用接地那一步的快照
    const snap = frame.touchdown ?? frame;
    const t = snap.telemetry;
    if (!this.tookOff) return;
    if (!obj || obj.kind !== 'land') {
      this.fail('earlyLanding', '尚未完成航線就落地');
      return;
    }
    if (this.landing.touchdown) return; // 彈跳後再次接地，沿用第一次的接地資料

    const airport = this.getAirports().find((a) => a.id === obj.airportId);
    if (!airport) return;
    if (t.gearProgress < 0.9) {
      this.fail('gearUp', '未放下起落架就接地');
      return;
    }
    if (!isOnAirportRunway(airport, snap.x, snap.z, 3)) {
      const otherAirport = this.getAirports().find((a) => a.id !== airport.id && isOnAirportRunway(a, snap.x, snap.z, 3));
      if (otherAirport) this.fail('wrongAirport', `降落在錯誤的機場（目標：${obj.airportName}）`);
      else this.fail('offRunway', '未在跑道上接地');
      return;
    }

    const end = this.pickRunwayEnd(airport, snap.x, snap.z, t.headingDeg);
    const f = headingVector(end.headingDeg);
    const touchdownDistanceM = (snap.x - end.thresholdX) * f.x + (snap.z - end.thresholdZ) * f.z;
    const { across } = runwayLocal(airport, snap.x, snap.z);
    this.landing.touchdown = {
      at: this.elapsed,
      sinkRateFpm: item.sinkRateFpm ?? Math.abs(Math.min(0, t.verticalSpeedFpm)),
      touchdownDistanceM,
      centerlineOffsetM: Math.abs(across),
      halfWidthM: airport.width_m / 2,
      pitchDeg: t.pitchDeg,
      rollDeg: t.rollDeg,
      headingErrorDeg: Math.abs(wrap180(t.headingDeg - end.headingDeg)),
      tailStrike: t.tailStrike,
      bounces: 0,
    };
    this.prompt(`${obj.airportName} ${end.designator} 跑道接地，請減速到 ${LANDING_COMPLETE_GS_KT} kt 以下`, 'info');
  }

  // ---------------------------------------------------------------------------
  // 導引
  // ---------------------------------------------------------------------------

  private computeGuidance(obj: MissionObjective, frame: MissionFrame): MissionGuidance | null {
    const t = frame.telemetry;
    let label: string;
    let x: number;
    let z: number;
    let minFt: number | undefined;
    let maxFt: number | undefined;
    let radiusM: number;
    let markerFt: number;

    switch (obj.kind) {
      case 'waypoint':
        ({ x, z, minFt, maxFt, radiusM } = obj);
        label = obj.name;
        markerFt = minFt !== undefined && maxFt !== undefined ? (minFt + maxFt) / 2 : (minFt ?? maxFt ?? 3000) + (minFt !== undefined ? 300 : -300);
        break;
      case 'orbit':
        ({ x, z, minFt, maxFt } = obj);
        radiusM = (obj.minRadiusM + obj.maxRadiusM) / 2;
        label = `環繞 ${obj.name}`;
        markerFt = minFt !== undefined && maxFt !== undefined ? (minFt + maxFt) / 2 : (minFt ?? 3000);
        break;
      case 'land': {
        const airport = this.getAirports().find((a) => a.id === obj.airportId);
        if (!airport) return null;
        const end = this.pickRunwayEnd(airport, frame.x, frame.z, t.headingDeg);
        const f = headingVector(end.headingDeg);
        // 目標點為瞄準點（跑道頭後 300 m）
        x = end.thresholdX + f.x * 300;
        z = end.thresholdZ + f.z * 300;
        radiusM = 60;
        label = `${obj.airportName} ${end.designator} 跑道`;
        markerFt = end.elevationM * 3.28084;
        break;
      }
      default:
        return null;
    }

    const dx = x - frame.x;
    const dz = z - frame.z;
    const distanceM = Math.hypot(dx, dz);
    const brg = bearingDeg(frame.x, frame.z, x, z);
    const gsMs = t.groundSpeedKnots * 0.514444;
    return {
      label,
      kind: obj.kind,
      x,
      z,
      distanceM,
      bearingDeg: brg,
      relativeBearingDeg: wrap180(brg - t.headingDeg),
      minFt: minFt ?? null,
      maxFt: maxFt ?? null,
      altitudeStatus: this.altitudeStatus(t.altitudeFeet, minFt, maxFt),
      etaSec: gsMs > 15 ? distanceM / gsMs : null,
      radiusM,
      markerFt,
    };
  }

  // ---------------------------------------------------------------------------
  // 進度、提示與結算
  // ---------------------------------------------------------------------------

  private announceObjective(frame: MissionFrame | null): void {
    const def = this.def;
    if (!def) return;
    const obj = def.objectives[this.index];
    if (!obj) return;
    this.events.emit({ type: 'missionObjective', missionId: def.id, index: this.index, total: def.objectives.length, text: obj.text });
    let text = `目標 ${this.index + 1}/${def.objectives.length}：${obj.text}`;
    if (frame && (obj.kind === 'waypoint' || obj.kind === 'orbit')) {
      const g = this.computeGuidance(obj, frame);
      if (g) text += `。方位 ${formatBearing(g.bearingDeg)}，距離 ${formatDistance(g.distanceM)}`;
    }
    this.prompt(text, 'info');
  }

  private completeObjective(): void {
    const def = this.def;
    if (!def) return;
    const obj = def.objectives[this.index];
    this.events.emit({
      type: 'missionObjectiveComplete',
      missionId: def.id,
      index: this.index,
      total: def.objectives.length,
      text: obj.text,
    });

    let landing: LandingScore | null = null;
    if (obj.kind === 'land' && this.landing.touchdown) {
      landing = scoreLanding({ ...this.landing.touchdown, bounces: this.landing.bounces });
    }

    this.index += 1;
    if (this.index >= def.objectives.length) {
      this.finish(landing);
      return;
    }
    this.resetObjectiveState();
    this.guidance = null;
    this.prompt(`完成：${obj.text}`, 'info');
    this.announceObjective(this.lastFrame);
  }

  private qualityPenalties(): MissionPenalty[] {
    const list = [...this.penalties];
    const par = this.def?.parTimeSec;
    if (par && this.elapsed > par) {
      const points = Math.min(20, Math.floor((this.elapsed - par) / 5));
      if (points > 0) list.push({ label: `超過標準時間 ${formatClock(par)}`, points });
    }
    return list;
  }

  private finish(landing: LandingScore | null): void {
    const def = this.def;
    if (!def) return;
    const penalties = this.qualityPenalties();
    const quality = Math.max(0, 100 - penalties.reduce((s, p) => s + p.points, 0));
    const landingOnly = def.objectives.length === 1 && def.objectives[0].kind === 'land';
    const score = landing
      ? Math.round(landingOnly ? 0.2 * quality + 0.8 * landing.total : 0.4 * quality + 0.6 * landing.total)
      : quality;
    const grade = gradeFor(score);
    this.status = 'completed';
    this.guidance = null;
    this.result = {
      missionId: def.id,
      success: true,
      score,
      grade,
      elapsedSec: this.elapsed,
      qualityScore: quality,
      penalties,
      landing,
      failReason: null,
      failCode: null,
      retries: this.retries,
    };
    this.prompt(`任務完成！評等 ${grade}，得分 ${score}`, 'info');
    this.events.emit({ type: 'missionCompleted', missionId: def.id, score, grade });
  }

  private fail(code: MissionFailCode, reason: string): void {
    const def = this.def;
    if (!def || this.status !== 'active') return;
    this.status = 'failed';
    this.guidance = null;
    const penalties = this.qualityPenalties();
    this.result = {
      missionId: def.id,
      success: false,
      score: 0,
      grade: 'D',
      elapsedSec: this.elapsed,
      qualityScore: Math.max(0, 100 - penalties.reduce((s, p) => s + p.points, 0)),
      penalties,
      landing: null,
      failReason: reason,
      failCode: code,
      retries: this.retries,
    };
    this.prompt(`任務失敗：${reason}`, 'warning');
    this.events.emit({ type: 'missionFailed', missionId: def.id, reason });
  }

  private addPenalty(kind: PenaltyKind): void {
    if (this.status !== 'active') return;
    const p = PENALTY[kind];
    const last = this.penaltyAt.get(kind);
    if (last !== undefined && this.elapsed - last < p.cooldownSec) return;
    this.penaltyAt.set(kind, this.elapsed);
    this.penalties.push({ label: p.label, points: p.points });
  }

  /** 發送提示；key 與 cooldownSec 用來避免同類提示重複洗版 */
  private prompt(text: string, priority: MissionPromptPriority, key?: string, cooldownSec = 0): void {
    const def = this.def;
    if (!def) return;
    if (key) {
      const last = this.promptAt.get(key);
      if (last !== undefined && this.elapsed - last < cooldownSec) return;
      this.promptAt.set(key, this.elapsed);
    }
    this.lastPrompt = { text, priority, at: this.elapsed };
    this.events.emit({ type: 'missionPrompt', missionId: def.id, text, priority });
  }
}
