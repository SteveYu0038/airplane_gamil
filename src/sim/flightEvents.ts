import type { AutobrakeMode, ControlLaw, FlapSetting, FlightTelemetry } from './flightPhysics';

// 由前後兩幀遙測比對出飛行事件（純函式，可單元測試）。
// 聲音、操作回饋、教學、塔台都以這些事件為依據，不直接讀物理細節。

/** 起落架收放完成的判定門檻（gearProgress 0..1） */
const GEAR_TRANSIT_EPS = 0.001;

export type FlightEvent =
  /** 離地（輪上無重量） */
  | { type: 'liftoff'; airspeedKnots: number }
  /** 接地；sinkRateFpm 為正值的下沉率 */
  | { type: 'touchdown'; sinkRateFpm: number; hard: boolean; onRunway: boolean; airspeedKnots: number }
  /** 起落架桿位置改變（down = 放下指令） */
  | { type: 'gearCommand'; down: boolean }
  /** 起落架收放動作完成 */
  | { type: 'gearTransitComplete'; down: boolean }
  /** 襟翼手柄改變 */
  | { type: 'flapsChanged'; from: FlapSetting; to: FlapSetting }
  /** 失速預警開始或結束 */
  | { type: 'stallWarning'; active: boolean }
  /** 失速開始或結束 */
  | { type: 'stall'; active: boolean }
  /** 超速開始或結束 */
  | { type: 'overspeed'; active: boolean }
  /** 機尾觸地 */
  | { type: 'tailStrike' }
  /** 墜毀 */
  | { type: 'crash'; reason: string }
  /** 飛控律切換 */
  | { type: 'controlLawChanged'; law: ControlLaw }
  /** 反推力展開或收回到位 */
  | { type: 'reverserChanged'; deployed: boolean }
  /** 自動煞車檔位改變，或開始／停止作用 */
  | { type: 'autobrakeChanged'; mode: AutobrakeMode; active: boolean };

export type FlightEventType = FlightEvent['type'];

/**
 * 比對前後兩幀遙測，回傳這一幀發生的事件（依發生順序）。
 * prev 為 null（剛開始或剛重置）時不產生任何事件，避免重置瞬間誤判。
 */
export function detectFlightEvents(prev: FlightTelemetry | null, next: FlightTelemetry): FlightEvent[] {
  if (!prev) return [];
  const events: FlightEvent[] = [];

  if (!prev.crashed && next.crashed) {
    events.push({ type: 'crash', reason: next.crashReason ?? '未知原因' });
    return events;
  }
  if (next.crashed) return events;

  if (prev.controlLaw !== next.controlLaw) {
    events.push({ type: 'controlLawChanged', law: next.controlLaw });
  }

  if (prev.onGround && !next.onGround) {
    events.push({ type: 'liftoff', airspeedKnots: next.airspeedKnots });
  } else if (!prev.onGround && next.onGround) {
    const fpm = next.lastTouchdownFpm ?? next.verticalSpeedFpm;
    events.push({
      type: 'touchdown',
      sinkRateFpm: Math.abs(Math.min(0, fpm)),
      hard: next.hardLanding,
      onRunway: next.onRunway,
      airspeedKnots: next.airspeedKnots,
    });
  }

  if (!prev.tailStrike && next.tailStrike) {
    events.push({ type: 'tailStrike' });
  }

  if (prev.gearDeployed !== next.gearDeployed) {
    events.push({ type: 'gearCommand', down: next.gearDeployed });
  }
  if (prev.gearProgress < 1 - GEAR_TRANSIT_EPS && next.gearProgress >= 1 - GEAR_TRANSIT_EPS) {
    events.push({ type: 'gearTransitComplete', down: true });
  } else if (prev.gearProgress > GEAR_TRANSIT_EPS && next.gearProgress <= GEAR_TRANSIT_EPS) {
    events.push({ type: 'gearTransitComplete', down: false });
  }

  if (prev.flaps !== next.flaps) {
    events.push({ type: 'flapsChanged', from: prev.flaps, to: next.flaps });
  }

  if (prev.stallWarning !== next.stallWarning) {
    events.push({ type: 'stallWarning', active: next.stallWarning });
  }
  if (prev.isStalling !== next.isStalling) {
    events.push({ type: 'stall', active: next.isStalling });
  }
  if (prev.overspeed !== next.overspeed) {
    events.push({ type: 'overspeed', active: next.overspeed });
  }

  if (prev.reverserDeployed !== next.reverserDeployed) {
    events.push({ type: 'reverserChanged', deployed: next.reverserDeployed });
  }
  if (prev.autobrake !== next.autobrake || prev.autobrakeActive !== next.autobrakeActive) {
    events.push({ type: 'autobrakeChanged', mode: next.autobrake, active: next.autobrakeActive });
  }

  return events;
}
