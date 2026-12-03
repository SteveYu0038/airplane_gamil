import type { FlightTelemetry } from '../sim/flightPhysics';

// 飛行階段判定（純函式，含遲滯避免邊界來回跳動）。
// 階段劃分參考 ICAO／CAST 飛行階段分類（Phase of Flight Definitions）簡化而成，名稱為遊戲用。

export type FlightPhase =
  | 'parked'
  | 'taxi'
  | 'takeoffRoll'
  | 'climb'
  | 'cruise'
  | 'descent'
  | 'approach'
  | 'final'
  | 'rollout'
  | 'crashed';

export const FLIGHT_PHASE_LABELS: Readonly<Record<FlightPhase, string>> = {
  parked: '停機',
  taxi: '滑行',
  takeoffRoll: '起飛滾行',
  climb: '爬升',
  cruise: '巡航',
  descent: '下降',
  approach: '進場',
  final: '最後進場',
  rollout: '落地滾行',
  crashed: '墜毀',
};

export interface PhaseContext {
  telemetry: FlightTelemetry;
  /** 本次飛行（重置後）是否曾經離地 */
  hasFlown: boolean;
  /** 飛機是否在某跑道端的進場區（navMath.detectApproachEnd 有結果）；null = 不在 */
  approachDistanceM: number | null;
}

/** 起飛滾行判定：油門 ≥ 此值 */
const TAKEOFF_THROTTLE_PCT = 60;

export function nextFlightPhase(prev: FlightPhase, ctx: PhaseContext): FlightPhase {
  const t = ctx.telemetry;
  if (t.crashed) return 'crashed';

  if (t.onGround) {
    const gs = t.groundSpeedKnots;
    if (ctx.hasFlown && (prev === 'rollout' || prev === 'final' || prev === 'approach' || prev === 'descent' || !isGroundPhase(prev))) {
      // 落地後：減速到滑行速度以下才轉為滑行
      return gs > 35 ? 'rollout' : gs > 2 ? 'taxi' : 'parked';
    }
    if (prev === 'rollout') return gs > 35 ? 'rollout' : gs > 2 ? 'taxi' : 'parked';
    if (t.throttlePct >= TAKEOFF_THROTTLE_PCT && t.onRunway) return 'takeoffRoll';
    if (prev === 'takeoffRoll' && t.airspeedKnots > 30) return 'takeoffRoll'; // 中止起飛減速中仍算滾行
    return gs > 2 ? 'taxi' : 'parked';
  }

  const agl = t.aglFeet;
  const vs = t.verticalSpeedFpm;
  const dist = ctx.approachDistanceM;

  // 進場：在跑道進場區、高度 < 4,000 ft AGL，且不是剛起飛爬升中
  const climbingOut = prev === 'takeoffRoll' || (prev === 'climb' && vs > 300);
  if (dist !== null && !climbingOut && agl < 4000) {
    if (dist < 7000 && agl < 1600) return 'final';
    // 已在最後進場時，放寬條件避免跳回
    if (prev === 'final' && dist < 9000 && agl < 2200) return 'final';
    return 'approach';
  }

  if (prev === 'takeoffRoll') return 'climb';
  if (vs > 500 || (prev === 'climb' && vs > 150)) return 'climb';
  if (vs < -500 || (prev === 'descent' && vs < -150)) return 'descent';
  if (prev === 'climb' && agl < 1500) return 'climb';
  return 'cruise';
}

function isGroundPhase(p: FlightPhase): boolean {
  return p === 'parked' || p === 'taxi' || p === 'takeoffRoll' || p === 'rollout';
}
