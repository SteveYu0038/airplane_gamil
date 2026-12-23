import { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import { missionSpawnSpec } from '../game/missions/missionCatalog';
import { MissionRunner } from '../game/missions/missionRunner';
import type { MissionDefinition, MissionResult } from '../game/missions/missionTypes';
import { FlightInputController } from '../scene/flightInput';
import type { AircraftCatalogEntry } from '../sim/aircraftCatalog';
import { detectFlightEvents } from '../sim/flightEvents';
import {
  computeFlightTelemetry,
  FIXED_TIME_STEP,
  stepFlaps,
  stepFlightPhysics,
  toggleLandingGear,
  type FlapSetting,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import { createSpawnState } from '../sim/spawn';
import { getAirports } from '../sim/terrainData';
import { computeFlightAssistCue, type FlightAssistCue } from './flightAssist';
import { GuidanceSystem } from './GuidanceSystem';

// 測試用「照教練操作的玩家」：只看教練的按鍵提示，延遲半秒後按下對應按鍵，不使用任何內部狀態。
// 用來驗證「完全照教練的指示操作，可以完成教學」。這是下限測試，不代表真人的操作感受。

const FRAME = 1 / 30;
const STEPS_PER_FRAME = Math.round(FRAME / FIXED_TIME_STEP);
/** 每隔幾幀看一次提示（0.2 秒） */
const LOOK_EVERY = 6;

const HOLD_KEYS: Record<string, string[]> = {
  '↓': ['ArrowDown'],
  '↑': ['ArrowUp'],
  '←': ['ArrowLeft'],
  '→': ['ArrowRight'],
  B: ['KeyB'],
  'Q / B': ['KeyQ', 'KeyB'],
};
const STICK_KEYS = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'KeyB', 'KeyQ'];
/** 短按：按下與放開的時間（秒） */
const TAP_ON_SEC = 0.2;
const TAP_OFF_SEC = 0.3;

export interface CoachRunOptions {
  /** 反應時間（秒） */
  reactionSec?: number;
  maxSec?: number;
  /** 每隔幾秒記錄一行狀態（除錯用） */
  logEverySec?: number;
  /** 每幀回報位置（航跡檢查用，例如確認航線不會撞上障礙物） */
  onFrame?: (position: { x: number; y: number; z: number }) => void;
}

export interface CoachRunResult {
  status: string;
  elapsedSec: number;
  result: MissionResult | null;
  /** 接地下沉率（fpm，正值）；未接地為 null */
  touchdownFpm: number | null;
  /** 教練與「下一步」互相矛盾的次數與內容 */
  conflicts: string[];
  overspeedSec: number;
  stallSec: number;
  maxAltitudeFt: number;
  /** 每分鐘提示變動次數 */
  cueChangesPerMin: number;
  activeObjective: string | null;
  log: string[];
}

/** 教練與「下一步」是否互相矛盾：油門方向相反，或襟翼、起落架的動作不同 */
export function cueConflict(cue: FlightAssistCue, next: { text: string; keyHint?: string } | null): string | null {
  if (!next?.keyHint) return null;
  const thr = cue.controls.throttle;
  if (thr) {
    const up = thr.key === 'W';
    if ((up && next.keyHint === 'S') || (!up && next.keyHint === 'W')) return `教練「${thr.label}」／下一步「${next.text}」`;
  }
  const cfg = cue.controls.configAction;
  const isConfig = (k: string) => k === 'F' || k === 'V' || k === 'G';
  if (cfg && isConfig(cfg.key) && isConfig(next.keyHint) && cfg.key !== next.keyHint) {
    return `教練「${cfg.label}」／下一步「${next.text}」`;
  }
  return null;
}

/** 以指定機型飛一次任務，全程只照教練提示操作 */
export function flyWithCoach(def: MissionDefinition, entry: AircraftCatalogEntry, options: CoachRunOptions = {}): CoachRunResult {
  const { reactionSec = 0.5, maxSec = 1200, logEverySec = 0, onFrame } = options;
  const spec = missionSpawnSpec(def, getAirports());
  if (!spec) throw new Error(`任務 ${def.id} 沒有起點`);
  const state = createSpawnState(spec, entry.config);
  const events = new EventBus<GameEvent>();
  const missions = new MissionRunner(events, getAirports);
  const guidance = new GuidanceSystem(
    events,
    { toggleGear: () => {}, stepFlaps: () => {}, cycleAutobrake: () => {}, toggleSpeedbrake: () => {} },
    { speech: null, speechInput: false },
  );
  guidance.setGuideSpeeds(entry.guideSpeeds);
  guidance.setFlightGoalSource(() => ({
    config: entry.config,
    missionGuidance: missions.getGuidance(),
    missionGoal: missions.getFlightGoal(),
  }));
  const input = new FlightInputController();
  events.emit({ type: 'reset' });
  missions.start(def);

  let telemetry: FlightTelemetry = computeFlightTelemetry(state);
  let touchdownFpm: number | null = null;
  let t = 0;
  let frame = 0;
  let overspeedSec = 0;
  let stallSec = 0;
  let maxAltitudeFt = 0;
  let lastAction = -10;
  let cueChanges = 0;
  let lastSignature = '';
  const pending: Array<{ at: number; keys: Set<string>; taps: Set<string>; action: string | null; throttlePct: number | null }> = [];
  let held = new Set<string>();
  let tapped = new Set<string>();
  let throttleGoal: number | null = null;
  const conflicts = new Set<string>();
  let conflictLooks = 0;
  const log: string[] = [];

  while (t < maxSec && missions.getStatus() === 'active') {
    const cue = computeFlightAssistCue({
      enabled: true,
      pilotMode: 'manual',
      phase: guidance.getPhase(),
      telemetry,
      hasFlown: guidance.getHasFlown(),
      guideSpeeds: entry.guideSpeeds,
      config: entry.config,
      x: state.position.x,
      z: state.position.z,
      airports: getAirports(),
      landingEnd: guidance.getLandingEnd(),
      approach: guidance.getApproach(),
      navTarget: null,
      missionGuidance: missions.getGuidance(),
      missionGoal: missions.getFlightGoal(),
    });
    if (frame % LOOK_EVERY === 0) {
      const { throttle, pitch, roll, configAction } = cue.controls;
      const keys = new Set<string>();
      const taps = new Set<string>();
      for (const tip of [throttle, pitch, roll]) for (const k of tip && !tip.prepare ? (HOLD_KEYS[tip.key] ?? []) : []) (tip?.tap ? taps : keys).add(k);
      pending.push({ at: t + reactionSec, keys, taps, action: configAction?.key ?? null, throttlePct: throttle?.targetPct ?? null });
      const signature = [throttle?.key, pitch?.key, roll?.key, configAction?.label].join('|');
      if (signature !== lastSignature) cueChanges++;
      lastSignature = signature;
      // 「下一步」每 0.25 秒更新一次，教練每幀更新；持續超過 0.5 秒才算互相矛盾
      const conflict = cueConflict(cue, guidance.getSnapshot().nextStep);
      conflictLooks = conflict ? conflictLooks + 1 : 0;
      if (conflict && conflictLooks >= 3) conflicts.add(conflict);
    }
    if (logEverySec > 0 && frame % Math.round(logEverySec / FRAME) === 0) {
      const c = cue.controls;
      log.push(
        [
          `${t.toFixed(0)}s`,
          `x${(state.position.x / 1000).toFixed(1)} z${(state.position.z / 1000).toFixed(1)}`,
          `${telemetry.airspeedKnots.toFixed(0)}kt ${telemetry.altitudeFeet.toFixed(0)}ft agl${telemetry.aglFeet.toFixed(0)} vs${telemetry.verticalSpeedFpm.toFixed(0)}`,
          `h${telemetry.headingDeg.toFixed(0)}→${cue.heading?.targetHeadingDeg.toFixed(0) ?? '-'} p${telemetry.pitchDeg.toFixed(1)} r${telemetry.rollDeg.toFixed(0)}→${cue.director?.targetBankDeg.toFixed(0) ?? '-'} thr${telemetry.throttlePct.toFixed(0)} f${telemetry.flaps} g${telemetry.gearDeployed ? 1 : 0}`,
          [c.throttle?.label, c.pitch?.label, c.roll?.label, c.configAction?.label].map((s) => s ?? '·').join(' / '),
          `下一步：${guidance.getSnapshot().nextStep?.text ?? '-'}`,
        ].join(' | '),
      );
    }

    while (pending.length > 0 && pending[0].at <= t) {
      const p = pending.shift()!;
      throttleGoal = p.throttlePct;
      held = p.keys;
      tapped = p.taps;
      if (p.action && t - lastAction > 1.5) {
        lastAction = t;
        if (p.action === 'F') stepFlaps(state, 1);
        else if (p.action === 'V') stepFlaps(state, -1);
        else if (p.action === 'G') toggleLandingGear(state);
        else if (p.action === 'K') state.autobrake = 'med';
        else if (p.action === '/') input.toggleSpeedbrake();
      }
    }
    // 短按提示：按 0.2 秒、放 0.3 秒；其他提示按住不放
    const tapDown = t % (TAP_ON_SEC + TAP_OFF_SEC) < TAP_ON_SEC;
    for (const k of STICK_KEYS) held.has(k) || (tapDown && tapped.has(k)) ? input.keyDown(k) : input.keyUp(k);
    // 油門：看著油門百分比按住 W／S，到達提示的數值就放開
    const thrErr = throttleGoal === null ? 0 : throttleGoal - telemetry.throttlePct;
    thrErr > 2 ? input.keyDown('KeyW') : input.keyUp('KeyW');
    thrErr < -2 || (throttleGoal === 0 && telemetry.throttlePct > 0) ? input.keyDown('KeyS') : input.keyUp('KeyS');

    const { input: control } = input.sample(FRAME, []);
    let touchdown: { x: number; z: number; telemetry: FlightTelemetry } | undefined;
    for (let i = 0; i < STEPS_PER_FRAME; i++) {
      stepFlightPhysics(state, control, FIXED_TIME_STEP);
      const next = computeFlightTelemetry(state);
      for (const e of detectFlightEvents(telemetry, next)) {
        if (e.type === 'touchdown' && !touchdown) {
          touchdown = { x: state.position.x, z: state.position.z, telemetry: next };
          touchdownFpm ??= Math.abs(e.sinkRateFpm);
        }
        events.emit(e);
      }
      telemetry = next;
    }
    onFrame?.(state.position);
    if (telemetry.overspeed) overspeedSec += FRAME;
    if (telemetry.isStalling || telemetry.stallWarning) stallSec += FRAME;
    maxAltitudeFt = Math.max(maxAltitudeFt, telemetry.altitudeFeet);
    missions.update({ dt: FRAME, x: state.position.x, z: state.position.z, telemetry, touchdown });
    guidance.update({ dt: FRAME, telemetry, x: state.position.x, z: state.position.z });
    t += FRAME;
    frame++;
  }

  const hud = missions.getHudState();
  const outcome: CoachRunResult = {
    status: missions.getStatus(),
    elapsedSec: t,
    result: missions.getResult(),
    touchdownFpm,
    conflicts: [...conflicts],
    overspeedSec,
    stallSec,
    maxAltitudeFt,
    cueChangesPerMin: cueChanges / (t / 60),
    activeObjective: hud.status === 'completed' ? null : (hud.objectives[hud.activeIndex]?.text ?? null),
    log,
  };
  missions.dispose();
  guidance.dispose();
  return outcome;
}
