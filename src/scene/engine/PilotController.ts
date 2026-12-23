// 自動駕駛與手動飛行輔助接線（第二輪 B1：由 FlightEngine 抽出）。
// 負責手動／自動切換、自動起飛／定航定高／自動降落、大幅手動操作時交還控制權、
// 飛行輔助提示計算，以及對 HUD 與指引的狀態通知。

import { computeFlightTelemetry, FIXED_TIME_STEP, type AircraftPhysicsState, type FlightTelemetry } from '../../sim/flightPhysics';
import type { FlightControlInput } from '../../sim/flightPhysics';
import type { AircraftCatalogEntry } from '../../sim/aircraftCatalog';
import { AutopilotController, type AutopilotStatus, type PilotMode } from '../../sim/autopilot';
import { getAirports } from '../../sim/terrainData';
import { computeFlightAssistCue, type FlightAssistCue } from '../../guidance/flightAssist';
import type { GuidanceSystem } from '../../guidance/GuidanceSystem';
import type { MissionRunner } from '../../game/missions/missionRunner';

export type NavTarget = { x: number; z: number; label: string } | null;

export interface PilotControllerDeps {
  guidance: GuidanceSystem;
  missions: MissionRunner;
  getPhysics: () => AircraftPhysicsState;
  /** 上一物理步的遙測（重置後為 null） */
  getTelemetry: () => FlightTelemetry | null;
  getAircraft: () => AircraftCatalogEntry;
  onAutopilotStatus?: (status: AutopilotStatus) => void;
  onFlightAssistCue?: (cue: FlightAssistCue) => void;
}

/** 單一物理步的自動駕駛結果 */
export interface PilotStepResult {
  input: FlightControlInput;
  /** 大幅手動操作而解除自動駕駛 */
  overridden: boolean;
  event: 'autolandComplete' | 'takeoffComplete' | null;
}

/** 空中持續大幅推拉／壓桿（> 0.75）超過此秒數即交還手動控制權 */
const MANUAL_OVERRIDE_SEC = 0.35;

export class PilotController {
  private readonly autopilot = new AutopilotController();
  private assistEnabled: boolean;
  private navTarget: NavTarget = null;
  private overrideTimer = 0;
  /** 本幀開始時自動降落是否已完成（避免重複宣告） */
  private autolandWasComplete = false;

  constructor(private readonly deps: PilotControllerDeps, flightAssist = true) {
    this.assistEnabled = flightAssist;
    document.body.dataset.pilotMode = 'manual';
    document.body.dataset.flightAssist = flightAssist ? 'on' : 'off';
  }

  get flightAssistEnabled(): boolean {
    return this.assistEnabled;
  }

  get target(): NavTarget {
    return this.navTarget;
  }

  getStatus(): AutopilotStatus {
    return this.autopilot.getStatus();
  }

  isEnabled(): boolean {
    return this.autopilot.isEnabled();
  }

  setPilotMode(mode: PilotMode): void {
    const physics = this.deps.getPhysics();
    const tel = this.telemetry();
    const guide = this.deps.getAircraft().guideSpeeds;
    if (mode === 'manual') {
      this.autopilot.disengage();
      this.markManual();
      this.deps.guidance.announce('已切換為手動駕駛模式', '手動駕駛');
    } else {
      if (physics.onGround) this.autopilot.engageTakeoff(physics, tel, guide);
      else this.autopilot.engageHold(physics, tel, guide);
      this.markAutopilot();
      this.deps.guidance.announce('自動駕駛已啟動', '自動駕駛啟動');
    }
    this.emit(tel);
  }

  togglePilotMode(): void {
    this.setPilotMode(this.autopilot.isEnabled() ? 'manual' : 'autopilot');
  }

  engageAutoTakeoff(): void {
    const tel = this.telemetry();
    this.autopilot.engageTakeoff(this.deps.getPhysics(), tel, this.deps.getAircraft().guideSpeeds);
    this.markAutopilot();
    this.deps.guidance.announce('自動起飛程序已啟動', '自動起飛啟動');
    this.emit(tel);
  }

  setHold(): void {
    const tel = this.telemetry();
    this.autopilot.engageHold(this.deps.getPhysics(), tel, this.deps.getAircraft().guideSpeeds);
    this.markAutopilot();
    this.emit(tel);
  }

  engageAutoland(): boolean {
    const tel = this.telemetry();
    const g = this.deps.guidance;
    const ok = this.autopilot.engageAutoland(
      this.deps.getPhysics(),
      tel,
      this.deps.getAircraft().guideSpeeds,
      getAirports(),
      g.getLandingEnd(),
      g.getDestination(),
    );
    if (ok) {
      this.markAutopilot();
      g.announce('已啟動自動進場降落程序', '自動降落啟動');
      this.emit(tel);
    }
    return ok;
  }

  adjustTargets(patch: Parameters<AutopilotController['adjustTargets']>[0]): void {
    this.autopilot.adjustTargets(patch, this.deps.getAircraft().guideSpeeds);
    this.deps.onAutopilotStatus?.(this.autopilot.getStatus());
  }

  setFlightAssistEnabled(enabled: boolean): void {
    this.assistEnabled = enabled;
    this.deps.guidance.setFlightAssist(enabled);
    document.body.dataset.flightAssist = enabled ? 'on' : 'off';
    this.emit(this.telemetry());
  }

  toggleFlightAssist(): void {
    this.setFlightAssistEnabled(!this.assistEnabled);
    this.deps.guidance.announce(this.assistEnabled ? '手動飛行輔助已開啟' : '手動飛行輔助已關閉');
  }

  setNavTarget(target: NavTarget): void {
    this.navTarget = target;
    this.deps.guidance.setNavTarget(target);
  }

  /** 重置飛機時：解除自動駕駛並回到手動 */
  reset(): void {
    this.autopilot.reset();
    this.overrideTimer = 0;
    this.deps.guidance.setPilotMode('manual');
    document.body.dataset.pilotMode = 'manual';
  }

  /** 每幀物理開始前呼叫 */
  beginFrame(): void {
    this.autolandWasComplete = this.autopilot.getStatus().autolandPhase === 'complete';
  }

  /** 單一物理步：自動駕駛啟用時計算操縱量並套用襟翼、起落架、自動煞車；否則沿用玩家輸入 */
  step(pilotInput: FlightControlInput): PilotStepResult {
    const physics = this.deps.getPhysics();
    const result: PilotStepResult = { input: pilotInput, overridden: false, event: null };
    if (!this.autopilot.isEnabled() || physics.crashed) return result;

    if (!physics.onGround && (Math.abs(pilotInput.pitch) > 0.75 || Math.abs(pilotInput.roll) > 0.75)) {
      this.overrideTimer += FIXED_TIME_STEP;
    } else {
      this.overrideTimer = 0;
    }
    if (this.overrideTimer > MANUAL_OVERRIDE_SEC) {
      this.autopilot.disengage();
      this.overrideTimer = 0;
      result.overridden = true;
      return result;
    }

    const g = this.deps.guidance;
    const out = this.autopilot.step({
      state: physics,
      telemetry: this.telemetry(),
      dt: FIXED_TIME_STEP,
      guideSpeeds: this.deps.getAircraft().guideSpeeds,
      airports: getAirports(),
      landingEnd: g.getLandingEnd(),
      destinationId: g.getDestination(),
      navTarget: this.navTarget,
    });
    if (out.desiredFlaps !== undefined) physics.flaps = out.desiredFlaps;
    if (out.desiredGear !== undefined && !(physics.onGround && physics.gearDeployed)) physics.gearDeployed = out.desiredGear;
    if (out.desiredAutobrake !== undefined) physics.autobrake = out.desiredAutobrake;
    result.input = out.input;
    if (out.event === 'takeoffComplete') result.event = 'takeoffComplete';
    else if (out.event === 'autolandComplete' && !this.autolandWasComplete) {
      this.autolandWasComplete = true;
      result.event = 'autolandComplete';
    }
    return result;
  }

  /** 物理跑完後：宣告手動接管或自動駕駛程序完成 */
  endFrame(telemetry: FlightTelemetry, overridden: boolean, event: PilotStepResult['event']): void {
    const g = this.deps.guidance;
    if (overridden) {
      this.markManual();
      g.announce('偵測到大幅手動操作，已切回手動駕駛');
    } else if (event === 'takeoffComplete') {
      g.announce('已爬升至 3,000 呎，轉為自動定航定高');
    } else if (event === 'autolandComplete') {
      g.announce('自動降落完成，已安全停妥於跑道');
    } else return;
    this.emit(telemetry);
  }

  buildAssistCue(telemetry: FlightTelemetry): FlightAssistCue {
    const physics = this.deps.getPhysics();
    const g = this.deps.guidance;
    return computeFlightAssistCue({
      enabled: this.assistEnabled,
      pilotMode: this.autopilot.isEnabled() ? 'autopilot' : 'manual',
      phase: g.getPhase(),
      telemetry,
      hasFlown: g.getHasFlown(),
      guideSpeeds: this.deps.getAircraft().guideSpeeds,
      config: this.deps.getAircraft().config,
      x: physics.position.x,
      z: physics.position.z,
      airports: getAirports(),
      landingEnd: g.getLandingEnd(),
      approach: g.getApproach(),
      navTarget: this.navTarget,
      missionGuidance: this.deps.missions.getGuidance(),
      missionGoal: this.deps.missions.getFlightGoal(),
    });
  }

  /** 通知 HUD 自動駕駛狀態與飛行輔助提示 */
  emit(telemetry: FlightTelemetry, cue: FlightAssistCue = this.buildAssistCue(telemetry)): void {
    this.deps.onAutopilotStatus?.(this.autopilot.getStatus());
    this.deps.onFlightAssistCue?.(cue);
  }

  private telemetry(): FlightTelemetry {
    return this.deps.getTelemetry() ?? computeFlightTelemetry(this.deps.getPhysics());
  }

  private markAutopilot(): void {
    this.overrideTimer = 0;
    this.deps.guidance.setPilotMode('autopilot');
    document.body.dataset.pilotMode = 'autopilot';
  }

  private markManual(): void {
    this.overrideTimer = 0;
    this.deps.guidance.setPilotMode('manual');
    document.body.dataset.pilotMode = 'manual';
  }
}
