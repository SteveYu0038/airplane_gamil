import { cloneAircraftState, type AircraftPhysicsState, type FlightTelemetry } from '../sim/flightPhysics';
import type { MissionRunner, MissionSnapshot } from './missions/missionRunner';

// 檢查點：在安全的飛行狀態下保存整架飛機的狀態，失敗後可由此重試。
// - 任務：每完成一個目標後保存一次；完成當下姿態不穩時，等恢復平穩才保存。
// - 自由飛行：每 10 秒保存一次，失敗時取至少 25 秒前的那一個，留下修正的時間。

export interface FlightCheckpoint {
  state: AircraftPhysicsState;
  mission: MissionSnapshot | null;
  /** 顯示用說明，例如「完成『通過側風邊』之後」、「約 30 秒前」 */
  label: string;
}

/** 自由飛行的保存間隔與保留數量 */
const ROLLING_INTERVAL_SEC = 10;
const ROLLING_KEEP = 6;
/** 自由飛行的檢查點至少要早於失敗這麼多秒 */
const ROLLING_MIN_AGE_SEC = 25;
/** 可保存的最低離地高度（呎） */
const MIN_AGL_FT = 300;

/** 狀態平穩，由此重試有足夠的高度與時間反應 */
export function isSafeToSave(t: FlightTelemetry): boolean {
  return (
    !t.onGround &&
    !t.crashed &&
    !t.isStalling &&
    !t.stallWarning &&
    !t.overspeed &&
    t.aglFeet >= MIN_AGL_FT &&
    Math.abs(t.rollDeg) <= 35 &&
    t.pitchDeg >= -10 &&
    t.pitchDeg <= 20 &&
    t.verticalSpeedFpm >= -2000
  );
}

export class CheckpointRecorder {
  /** 任務檢查點（最近一個目標） */
  private missionPoint: FlightCheckpoint | null = null;
  private rolling: AircraftPhysicsState[] = [];
  /** 自由飛行上次重試的位置；重試後很快又失敗時沿用 */
  private kept: FlightCheckpoint | null = null;
  private missionId: string | null = null;
  private objectiveIndex = 0;
  private pending = false;

  /** 新的飛行：清除所有檢查點 */
  reset(): void {
    this.missionPoint = null;
    this.rolling = [];
    this.kept = null;
    this.missionId = null;
    this.objectiveIndex = 0;
    this.pending = false;
  }

  /** 每幀在任務進度更新後呼叫；暫停時不呼叫 */
  update(state: AircraftPhysicsState, telemetry: FlightTelemetry, missions: Pick<MissionRunner, 'snapshot' | 'getStatus'>): void {
    const mission = missions.snapshot();
    if (mission) {
      if (mission.def.id !== this.missionId) {
        this.reset();
        this.missionId = mission.def.id;
        this.objectiveIndex = mission.index;
      } else if (mission.index !== this.objectiveIndex) {
        this.objectiveIndex = mission.index;
        this.pending = true;
      }
      if (this.pending && isSafeToSave(telemetry)) {
        this.pending = false;
        const done = mission.def.objectives[mission.index - 1];
        this.missionPoint = { state: cloneAircraftState(state), mission, label: done ? `完成「${done.text}」之後` : '最近的檢查點' };
      }
      return;
    }
    // 任務已失敗：保留檢查點供重試；已完成或放棄則回到自由飛行
    if (missions.getStatus() === 'failed') return;
    if (this.missionId !== null) this.reset();
    const last = this.rolling[this.rolling.length - 1];
    if ((!last || state.simTime - last.simTime >= ROLLING_INTERVAL_SEC) && isSafeToSave(telemetry)) {
      this.rolling.push(cloneAircraftState(state));
      if (this.rolling.length > ROLLING_KEEP) this.rolling.shift();
    }
  }

  /** 失敗時可用的檢查點；沒有時為 null（只能從頭開始） */
  best(nowSimTime: number): FlightCheckpoint | null {
    if (this.missionId !== null) return this.missionPoint;
    for (let i = this.rolling.length - 1; i >= 0; i--) {
      const age = nowSimTime - this.rolling[i].simTime;
      if (age >= ROLLING_MIN_AGE_SEC) return { state: this.rolling[i], mission: null, label: `約 ${Math.round(age / 5) * 5} 秒前` };
    }
    return this.kept;
  }

  /** 由檢查點重試後保留同一個檢查點，可再次使用 */
  keep(point: FlightCheckpoint): void {
    this.reset();
    if (point.mission) {
      this.missionId = point.mission.def.id;
      this.objectiveIndex = point.mission.index;
      this.missionPoint = point;
    } else {
      this.kept = { ...point, label: '上次重試的位置' };
    }
  }
}
