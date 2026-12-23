import type { PilotMode } from '../sim/autopilot';
import type { AircraftGuideSpeeds } from '../sim/aircraftCatalog';
import { getAircraftProfile, PHYSICS_CONSTANTS, type FlightTelemetry } from '../sim/flightPhysics';
import { FLIGHT_PHASE_LABELS } from './flightPhase';
import {
  computeFlightTargets,
  flapExtendSpeedKt,
  flightPathDeg,
  type FlightTargetInput,
  type FlightTargets,
} from './flightTargets';
import { formatHeading, headingDiff, type RunwayEnd } from './navMath';

// 飛行輔助教練：把「飛行目標」（flightTargets.ts）轉成玩家可以直接照做的按鍵提示、
// Flight Director 目標姿態與降落檢查表。純函式，供 UI 面板與 3D 進場引導廊道共用。

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface FlightAssistInput extends FlightTargetInput {
  enabled: boolean;
  pilotMode: PilotMode;
}

export interface FlightAssistHeadingCue {
  targetLabel: string;
  targetHeadingDeg: number;
  headingErrorDeg: number;
  turnDirection: 'left' | 'right' | 'center';
  distanceKm: number | null;
  recommendedAltFt: number | null;
  recommendedSpeedKt: number;
  runwayEnd: RunwayEnd | null;
  isApproachCorridor: boolean;
  fixPosition: { x: number; z: number; altitudeM: number } | null;
}

export interface FlightAssistDirectorCue {
  targetPitchDeg: number;
  targetBankDeg: number;
  pitchDeltaDeg: number;
  bankDeltaDeg: number;
}

export interface FlightAssistActionTip {
  key: string;
  label: string;
  urgent?: boolean;
  /** 油門提示的目標百分比（0..100） */
  targetPct?: number;
  /** true = 小幅修正，短按即可；false 或省略 = 按住 */
  tap?: boolean;
  /** 預告：先準備，還不要按 */
  prepare?: boolean;
}

export interface FlightAssistChecklistItem {
  id: string;
  label: string;
  done: boolean;
  current: boolean;
}

export interface FlightAssistCue {
  enabled: boolean;
  phaseLabel: string;
  heading: FlightAssistHeadingCue | null;
  director: FlightAssistDirectorCue | null;
  controls: {
    throttle: FlightAssistActionTip | null;
    pitch: FlightAssistActionTip | null;
    roll: FlightAssistActionTip | null;
    configAction: FlightAssistActionTip | null;
  };
  checklist: FlightAssistChecklistItem[];
}

function headingCue(targets: FlightTargets, headingDeg: number): FlightAssistHeadingCue | null {
  if (targets.headingDeg === null || targets.mode === 'takeoff') return null;
  const err = headingDiff(headingDeg, targets.headingDeg);
  const corridor = targets.mode === 'approach' || targets.mode === 'flare';
  return {
    targetLabel: `${targets.label ?? '保持航向'}${corridor ? '（五邊走廊）' : ''}`,
    targetHeadingDeg: targets.headingDeg,
    headingErrorDeg: err,
    turnDirection: Math.abs(err) < 4 ? 'center' : err > 0 ? 'right' : 'left',
    distanceKm: targets.distanceM === null ? null : targets.distanceM / 1000,
    recommendedAltFt: targets.altitudeFt,
    recommendedSpeedKt: Math.round(targets.speedKt ?? 0),
    runwayEnd: targets.runwayEnd,
    isApproachCorridor: corridor,
    fixPosition: targets.fix,
  };
}

function buildApproachChecklist(telemetry: FlightTelemetry, speeds: AircraftGuideSpeeds): FlightAssistChecklistItem[] {
  const raw: Array<{ id: string; label: string; done: boolean }> = [
    { id: 'flaps1', label: `放襟翼 1+（低於 ${speeds.flaps1} kt）`, done: telemetry.flaps >= 1 },
    { id: 'gear', label: '放下起落架 (G)', done: telemetry.gearDeployed },
    { id: 'flapsFull', label: '放全襟翼 FULL (F)', done: telemetry.flaps >= 3 },
    { id: 'autobrake', label: '設定自動煞車 (K)', done: telemetry.autobrake !== 'off' },
    {
      id: 'flare',
      label: `${speeds.flareStartFt} 呎開始輕拉平飄，再收油門（目標 ${speeds.vapp} kt）`,
      done: telemetry.onGround && telemetry.groundSpeedKnots < 35,
    },
  ];
  let markedCurrent = false;
  return raw.map((item) => {
    const current = !item.done && !markedCurrent;
    if (current) markedCurrent = true;
    return { ...item, current };
  });
}

const round5 = (pct: number) => Math.round(pct / 5) * 5;

/** 俯仰與滾轉提示的提前量（秒）：以目前的變化率預估放開按鍵後會停在哪裡，避免修正過頭 */
const PITCH_LEAD_SEC = 1.3;
const ROLL_LEAD_SEC = 1;
/** 需要的改變小於此角度時提示短按 */
const TAP_PITCH_DEG = 3.5;
const TAP_ROLL_DEG = 12;
/** 拉平時間只有數秒，較小的差值就要按住才來得及 */
const TAP_FLARE_DEG = 1.2;

/** 油門提示門檻（百分點） */
const THROTTLE_DEADBAND = 7;

function throttleTip(targets: FlightTargets, t: FlightTelemetry, speeds: AircraftGuideSpeeds): FlightAssistActionTip | null {
  if (targets.throttle === null) return null;
  const target = targets.throttle * 100;
  if (targets.mode === 'flare') {
    return target <= 0 && t.throttlePct > 3
      ? { key: 'S', label: '收油門到慢車，準備接地', urgent: true, targetPct: 0 }
      : null;
  }
  const delta = target - t.throttlePct;
  if (Math.abs(delta) <= THROTTLE_DEADBAND) return null;
  const pct = round5(target);
  const speed = Math.round(targets.speedKt ?? speeds.cruiseKt);
  if (targets.mode === 'climbOut') return { key: 'W', label: '保持起飛推力 100%', targetPct: 100 };
  return delta > 0
    ? { key: 'W', label: `補油門到約 ${pct}%（目標 ${speed} kt）`, targetPct: pct }
    : { key: 'S', label: `收油門到約 ${pct}%（目標 ${speed} kt）`, targetPct: pct };
}

/** 目前航跡角的變化率（度／秒）：由負載因數推得 */
function flightPathRateDps(t: FlightTelemetry): number {
  const v = Math.max(30, t.airspeedKnots / PHYSICS_CONSTANTS.msToKnots);
  const lift = t.gLoad * Math.cos((t.rollDeg * Math.PI) / 180) - 1;
  return ((PHYSICS_CONSTANTS.gravity * lift) / v) * (180 / Math.PI);
}

function pitchTip(targets: FlightTargets, director: FlightAssistDirectorCue, t: FlightTelemetry, speeds: AircraftGuideSpeeds): FlightAssistActionTip | null {
  const d = director.pitchDeltaDeg - flightPathRateDps(t) * PITCH_LEAD_SEC;
  if (targets.mode === 'flare') {
    if (d > 0.4) {
      const tap = d < TAP_FLARE_DEG;
      return { key: '↓', label: tap ? '拉平：輕點拉桿，保持機頭略高到接地' : '拉平：拉起機頭', urgent: true, tap };
    }
    if (d < -2) return { key: '↑', label: '放鬆拉桿，避免飄起', urgent: true, tap: true };
    return null;
  }
  const tap = Math.abs(d) < TAP_PITCH_DEG;
  const band = targets.mode === 'approach' ? 0.9 : 1.6;
  if (d > band) {
    if (targets.mode === 'approach') return { key: '↓', label: '輕拉機頭，減緩下降', tap };
    return { key: '↓', label: targets.gammaDeg !== null && targets.gammaDeg > 1 ? '輕拉機頭爬升' : '輕拉機頭保持高度', tap };
  }
  if (d < -band) {
    if (targets.mode === 'approach') return { key: '↑', label: '輕推機頭，沿下滑道下降', tap };
    return { key: '↑', label: targets.gammaDeg !== null && targets.gammaDeg < -1 ? '輕推機頭下降' : '輕推機頭改平', tap };
  }
  if (targets.mode === 'approach' && t.aglFeet < 100 && t.aglFeet > speeds.flareStartFt) {
    return { key: '↓', label: `準備拉平：${speeds.flareStartFt} 呎開始輕拉`, prepare: true };
  }
  return null;
}

function rollTip(targets: FlightTargets, director: FlightAssistDirectorCue, t: FlightTelemetry): FlightAssistActionTip | null {
  const band = targets.mode === 'approach' || targets.mode === 'flare' ? 2 : 4;
  const d = director.bankDeltaDeg - t.rollRateDps * ROLL_LEAD_SEC;
  if (Math.abs(d) <= band) return null;
  const right = d > 0;
  const level = Math.abs(targets.bankDeg) < 3;
  const label = level
    ? '反向壓桿改平'
    : `向${right ? '右' : '左'}壓坡度${targets.headingDeg === null ? '' : `，轉到航向 ${formatHeading(targets.headingDeg)}`}`;
  return { key: right ? '→' : '←', label, tap: Math.abs(d) < TAP_ROLL_DEG };
}

/** 構型動作（襟翼、起落架、自動煞車）；「下一步」也使用同一個判斷 */
export function configActionTip(targets: FlightTargets, t: FlightTelemetry, speeds: AircraftGuideSpeeds): FlightAssistActionTip | null {
  const landing = targets.mode === 'approach' || targets.mode === 'flare';
  if (targets.gearDown === false && t.gearDeployed && t.aglFeet > 50 && t.verticalSpeedFpm > 300) {
    return { key: 'G', label: '正爬升，收起落架', urgent: true };
  }
  if (targets.gearDown === true && !t.gearDeployed) return { key: 'G', label: '放下起落架', urgent: true };
  if (targets.flaps !== null && targets.flaps > t.flaps) {
    const next = Math.min(3, t.flaps + 1) as 1 | 2 | 3;
    if (t.airspeedKnots <= flapExtendSpeedKt(next, speeds)) {
      return { key: 'F', label: next === 3 ? '放全襟翼 FULL' : `放襟翼 ${next}` };
    }
  }
  if (targets.flaps !== null && targets.flaps < t.flaps && !landing) {
    return { key: 'V', label: t.flaps === 1 ? '收起襟翼' : `收襟翼到 ${t.flaps - 1}` };
  }
  // 減速板：油門已在慢車仍明顯過快時使用，接近目標速度就收回
  const over = targets.speedKt === null ? 0 : t.airspeedKnots - targets.speedKt;
  const brakeOut = t.spoilerPosition > 0.05;
  if (brakeOut && (over < 8 || t.throttlePct > 25 || t.aglFeet < 500)) return { key: '/', label: '收回減速板' };
  if (!brakeOut && over > 20 && t.throttlePct <= 5 && t.aglFeet > 800 && t.flaps < 3) return { key: '/', label: '開減速板減速' };
  if (landing && t.autobrake === 'off' && t.flaps >= 3 && t.aglFeet > 200) return { key: 'K', label: '設定自動煞車 LO 或 MED' };
  return null;
}

const NO_CONTROLS: FlightAssistCue['controls'] = { throttle: null, pitch: null, roll: null, configAction: null };

/** 計算手動駕駛時的飛行輔助提示、Flight Director 目標姿態與進場檢查表 */
export function computeFlightAssistCue(input: FlightAssistInput): FlightAssistCue {
  const { enabled, pilotMode, phase, telemetry: t, guideSpeeds } = input;
  const phaseLabel = FLIGHT_PHASE_LABELS[phase];
  if (!enabled || pilotMode !== 'manual' || t.crashed) {
    return { enabled: false, phaseLabel, heading: null, director: null, controls: NO_CONTROLS, checklist: [] };
  }

  const targets = computeFlightTargets(input);
  const controls = { ...NO_CONTROLS };

  // ---- 地面 ----
  if (t.onGround) {
    if (targets.mode === 'rollout') {
      if (t.throttlePct > 3) controls.throttle = { key: 'S', label: '收油門到慢車', urgent: true, targetPct: 0 };
      else if (t.groundSpeedKnots > 65) controls.throttle = { key: 'Q / B', label: '開反推力並按住煞車', urgent: true };
      else if (t.groundSpeedKnots > 8) controls.throttle = { key: 'B', label: '按住煞車減速至停妥' };
      if (t.pitchDeg > 2 && t.groundSpeedKnots < guideSpeeds.vapp - 15) controls.pitch = { key: '↑', label: '輕推機頭，放下鼻輪' };
    } else {
      if (t.flaps === 0) controls.configAction = { key: 'F', label: '放襟翼 1 準備起飛' };
      if (t.airspeedKnots >= guideSpeeds.vr) {
        const rotate = Math.min(8, getAircraftProfile(input.config).rotationPitchLimitDeg - 1.5);
        controls.throttle = { key: 'W', label: '保持起飛推力 100%', targetPct: 100 };
        if (t.pitchDeg < rotate) controls.pitch = { key: '↓', label: `抬輪：輕拉機頭到約 ${Math.round(rotate)}°`, urgent: true };
      } else {
        controls.throttle = { key: 'W', label: `推滿油門，加速到 ${guideSpeeds.vr} kt 抬輪`, targetPct: 100 };
      }
    }
    return { enabled: true, phaseLabel, heading: null, director: null, controls, checklist: [] };
  }

  // ---- 空中：Flight Director 目標姿態 ----
  // 正常律放開桿即保持航跡，俯仰要改變的角度就是「應有航跡角 − 目前航跡角」。
  let director: FlightAssistDirectorCue | null = null;
  if (targets.gammaDeg !== null) {
    const targetPitchDeg = clamp(t.pitchDeg + targets.gammaDeg - flightPathDeg(t), -10, 15);
    director = {
      targetPitchDeg,
      targetBankDeg: targets.bankDeg,
      pitchDeltaDeg: targetPitchDeg - t.pitchDeg,
      bankDeltaDeg: targets.headingDeg === null ? 0 : targets.bankDeg - t.rollDeg,
    };
  }

  if (t.isStalling || t.stallWarning) {
    controls.pitch = { key: '↑', label: '立即壓低機頭，降低攻角', urgent: true };
    controls.throttle = { key: 'W', label: '推滿油門恢復空速', urgent: true, targetPct: 100 };
  } else if (t.overspeed) {
    controls.throttle = { key: 'S / /', label: '收油門或開減速板降速', urgent: true, targetPct: 0 };
  } else {
    controls.throttle = throttleTip(targets, t, guideSpeeds);
    if (director) {
      controls.pitch = pitchTip(targets, director, t, guideSpeeds);
      controls.roll = rollTip(targets, director, t);
    }
    controls.configAction = configActionTip(targets, t, guideSpeeds);
  }

  const showChecklist = targets.mode === 'approach' || targets.mode === 'flare' || targets.mode === 'intercept';
  return {
    enabled: true,
    phaseLabel,
    heading: headingCue(targets, t.headingDeg),
    director,
    controls,
    checklist: showChecklist ? buildApproachChecklist(t, guideSpeeds) : [],
  };
}
