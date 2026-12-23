import * as THREE from 'three';
import {
  approachGeometry,
  bearingTo,
  chooseLandingEnd,
  detectApproachEnd,
  headingDiff,
  normalizeHeading,
  windComponents,
  type ApproachGeometry,
  type RunwayEnd,
} from '../guidance/navMath';
import type { AircraftGuideSpeeds } from './aircraftCatalog';
import {
  getAircraftProfile,
  PHYSICS_CONSTANTS,
  type AircraftPhysicsState,
  type AutobrakeMode,
  type FlapSetting,
  type FlightControlInput,
  type FlightTelemetry,
} from './flightPhysics';
import type { WorldAirport } from './terrainData';

/** 正在進場的跑道，距離在「最近機場」的幾倍以內才優先（避免對準遠方機場時捨近求遠） */
const APPROACH_REACH = 2;
/** 直接進場可接受的順風（kt）；一般民航機落地順風限制多為 10～15 kt（依機型，需驗證） */
const MAX_TAILWIND_KT = 10;

export type PilotMode = 'manual' | 'autopilot';
export type AutopilotMode = 'hold' | 'autoland' | 'takeoff';
export type AutolandPhase = 'intercept' | 'glideslope' | 'flare' | 'rollout' | 'complete';

export interface AutopilotStatus {
  enabled: boolean;
  pilotMode: PilotMode;
  mode: AutopilotMode;
  autolandPhase: AutolandPhase | null;
  targetHeadingDeg: number;
  targetAltitudeFt: number;
  targetSpeedKt: number;
  runwayLabel: string | null;
  distanceKm: number | null;
  statusText: string;
}

export interface AutopilotStepContext {
  state: AircraftPhysicsState;
  telemetry: FlightTelemetry;
  dt: number;
  guideSpeeds: AircraftGuideSpeeds;
  airports: readonly WorldAirport[];
  landingEnd?: RunwayEnd | null;
  destinationId?: string | null;
  navTarget?: { x: number; z: number; label: string } | null;
}

export interface AutopilotStepOutput {
  input: FlightControlInput;
  desiredFlaps?: FlapSetting;
  desiredGear?: boolean;
  desiredAutobrake?: AutobrakeMode;
  status: AutopilotStatus;
  event?: 'autolandComplete' | 'takeoffComplete';
}

const DEG = Math.PI / 180;
const INTERCEPT_FIX_M = 9_000;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

/**
 * 雙發客機／教練機自動駕駛控制器（純函式步進，跑在 120 Hz 物理迴圈內）。
 * 支援：
 *  1. hold（定航定高定速／追蹤導航點）
 *  2. takeoff（跑道起飛離地、收輪收襟翼、爬升至 3,000 ft 後轉為 hold）
 *  3. autoland（對正延長中心線 → 3° 下滑道 → 自動收油門平飄 → 接地減速煞停）
 */
export class AutopilotController {
  private enabled = false;
  private mode: AutopilotMode = 'hold';
  private autolandPhase: AutolandPhase = 'intercept';
  private targetHeadingDeg = 360;
  private targetAltitudeFt = 3000;
  private targetSpeedKt = 240;
  private assignedEnd: RunwayEnd | null = null;
  private throttleIntegral = 0.5;
  private filteredAccel = 0;
  private prevTas = 0;
  private lastStatusText = '手動駕駛';

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getMode(): AutopilotMode {
    return this.mode;
  }

  public getStatus(): AutopilotStatus {
    return {
      enabled: this.enabled,
      pilotMode: this.enabled ? 'autopilot' : 'manual',
      mode: this.mode,
      autolandPhase: this.enabled && this.mode === 'autoland' ? this.autolandPhase : null,
      targetHeadingDeg: this.targetHeadingDeg,
      targetAltitudeFt: this.targetAltitudeFt,
      targetSpeedKt: this.targetSpeedKt,
      runwayLabel: this.assignedEnd ? `${this.assignedEnd.airportName} 跑道 ${this.assignedEnd.runway}` : null,
      distanceKm: null,
      statusText: this.enabled ? this.lastStatusText : '手動駕駛',
    };
  }

  public engageHold(state: AircraftPhysicsState, telemetry: FlightTelemetry, guideSpeeds: AircraftGuideSpeeds): void {
    this.enabled = true;
    this.mode = 'hold';
    this.assignedEnd = null;
    this.targetHeadingDeg = Math.round(telemetry.headingDeg / 5) * 5 || 360;
    this.targetAltitudeFt = Math.max(1000, Math.round(telemetry.altitudeFeet / 100) * 100);
    this.targetSpeedKt = clamp(
      Math.round(Math.max(telemetry.airspeedKnots, guideSpeeds.vapp + 15) / 5) * 5,
      guideSpeeds.vapp,
      guideSpeeds.cruiseKt + 30
    );
    this.syncOnEngage(state);
    this.lastStatusText = `定航定高：航向 ${String(Math.round(normalizeHeading(this.targetHeadingDeg)) || 360).padStart(3, '0')}° · ${Math.round(this.targetAltitudeFt)} 呎`;
  }

  public engageTakeoff(state: AircraftPhysicsState, telemetry: FlightTelemetry, guideSpeeds: AircraftGuideSpeeds): void {
    this.enabled = true;
    this.mode = 'takeoff';
    this.assignedEnd = null;
    this.targetHeadingDeg = Math.round(telemetry.headingDeg) || 360;
    this.targetAltitudeFt = 3000;
    this.targetSpeedKt = guideSpeeds.cruiseKt;
    this.syncOnEngage(state);
    this.lastStatusText = '自動起飛程序已啟動';
  }

  public engageAutoland(
    state: AircraftPhysicsState,
    telemetry: FlightTelemetry,
    guideSpeeds: AircraftGuideSpeeds,
    airports: readonly WorldAirport[],
    preferredEnd?: RunwayEnd | null,
    destinationId?: string | null
  ): boolean {
    const end =
      preferredEnd ??
      this.pickLandingRunway(
        airports,
        state.position.x,
        state.position.z,
        telemetry.altitudeFeet / PHYSICS_CONSTANTS.metersToFeet,
        telemetry.headingDeg,
        telemetry.windFromDeg,
        telemetry.windSpeedKt,
        destinationId ?? null
      );
    if (!end) return false;
    this.enabled = true;
    this.mode = 'autoland';
    this.assignedEnd = end;
    this.autolandPhase = telemetry.onGround ? 'rollout' : 'intercept';
    this.targetHeadingDeg = end.headingDeg;
    this.targetAltitudeFt = Math.round(end.elevationM * PHYSICS_CONSTANTS.metersToFeet + 2000);
    this.targetSpeedKt = guideSpeeds.vapp;
    this.syncOnEngage(state);
    this.lastStatusText = `自動進場降落：${end.airportName} 跑道 ${end.runway}`;
    return true;
  }

  public disengage(): void {
    this.enabled = false;
    this.assignedEnd = null;
    this.lastStatusText = '手動駕駛';
  }

  public reset(): void {
    this.disengage();
    this.mode = 'hold';
    this.autolandPhase = 'intercept';
    this.throttleIntegral = 0.5;
    this.filteredAccel = 0;
    this.prevTas = 0;
  }

  public adjustTargets(
    patch: {
      headingDeltaDeg?: number;
      altitudeDeltaFt?: number;
      speedDeltaKt?: number;
      headingDeg?: number;
      altitudeFt?: number;
      speedKt?: number;
    },
    guideSpeeds: AircraftGuideSpeeds
  ): void {
    if (patch.headingDeg !== undefined) this.targetHeadingDeg = normalizeHeading(patch.headingDeg);
    else if (patch.headingDeltaDeg !== undefined) {
      this.targetHeadingDeg = normalizeHeading(this.targetHeadingDeg + patch.headingDeltaDeg);
    }
    if (patch.altitudeFt !== undefined) this.targetAltitudeFt = clamp(patch.altitudeFt, 500, 35000);
    else if (patch.altitudeDeltaFt !== undefined) {
      this.targetAltitudeFt = clamp(this.targetAltitudeFt + patch.altitudeDeltaFt, 500, 35000);
    }
    if (patch.speedKt !== undefined) {
      this.targetSpeedKt = clamp(patch.speedKt, guideSpeeds.vapp - 5, guideSpeeds.cruiseKt + 60);
    } else if (patch.speedDeltaKt !== undefined) {
      this.targetSpeedKt = clamp(
        this.targetSpeedKt + patch.speedDeltaKt,
        guideSpeeds.vapp - 5,
        guideSpeeds.cruiseKt + 60
      );
    }
  }

  private syncOnEngage(state: AircraftPhysicsState): void {
    state.controlLaw = 'normal';
    this.throttleIntegral = clamp(state.throttle, 0, 1);
    this.filteredAccel = 0;
    this.prevTas = state.trueAirspeed;
  }

  /**
   * 選擇降落跑道：有指定目的地時用該機場；否則取最近的機場。
   * 但飛機若已對著某條跑道進場，且距離與最近的機場相差不多，就降落在那條跑道
   * （相鄰機場之間，直線距離最近的不一定是正在進場的那座；順風超過 10 kt 時改由該機場的逆風端降落）。
   */
  private pickLandingRunway(
    airports: readonly WorldAirport[],
    x: number,
    z: number,
    altitudeM: number,
    headingDeg: number,
    windFromDeg: number,
    windSpeedKt: number,
    destinationId: string | null
  ): RunwayEnd | null {
    if (airports.length === 0) return null;
    let target = destinationId ? airports.find((a) => a.id === destinationId) : undefined;
    if (!target) {
      let bestDist = Infinity;
      for (const a of airports) {
        const d = Math.hypot(a.x - x, a.z - z);
        if (d < bestDist) {
          bestDist = d;
          target = a;
        }
      }
      const approach = detectApproachEnd(airports, x, z, altitudeM, headingDeg);
      if (approach && approach.distanceM <= bestDist * APPROACH_REACH) {
        if (windComponents(approach.end.headingDeg, windFromDeg, windSpeedKt).head >= -MAX_TAILWIND_KT) return approach.end;
        target = airports.find((a) => a.id === approach.end.airportId) ?? target;
      }
    }
    if (!target) return null;
    return chooseLandingEnd(target, headingDeg, windFromDeg, windSpeedKt);
  }

  public step(ctx: AutopilotStepContext): AutopilotStepOutput {
    const { state, telemetry, dt, guideSpeeds } = ctx;
    if (!this.enabled || state.crashed) {
      return {
        input: { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false },
        status: this.getStatus(),
      };
    }

    // 確保自動駕駛一律跑在正常飛控律
    if (state.controlLaw !== 'normal') {
      state.controlLaw = 'normal';
    }

    const tas = state.trueAirspeed;
    const rawAccel = dt > 1e-4 ? (tas - this.prevTas) / dt : 0;
    this.prevTas = tas;
    this.filteredAccel += (rawAccel - this.filteredAccel) * (1 - Math.exp(-dt / 0.35));

    if (this.mode === 'takeoff') {
      return this.stepTakeoff(ctx);
    }
    if (this.mode === 'autoland') {
      return this.stepAutoland(ctx);
    }
    return this.stepHold(ctx, guideSpeeds);
  }

  private computeAutoThrottle(
    state: AircraftPhysicsState,
    telemetry: FlightTelemetry,
    targetSpeedKt: number,
    dt: number,
    maxFlapMargin = true
  ): { throttleSet: number; speedbrake: number } {
    const cfg = state.config;
    const limitKt = maxFlapMargin ? cfg.flapSettings[state.flaps].maxSpeedKt - 12 : 350;
    const safeTargetKt = Math.min(targetSpeedKt, limitKt);
    const speedErrKt = safeTargetKt - telemetry.airspeedKnots;
    const accelCmd = clamp(speedErrKt * 0.14, -2.5, 2.5);
    const accelErr = accelCmd - this.filteredAccel;
    const spoolScale = clamp(cfg.engine.spoolUpTau / 1.8, 0.45, 1.3);
    this.throttleIntegral = clamp(
      this.throttleIntegral + (speedErrKt * 0.008 + accelErr * 0.04) * spoolScale * dt,
      0,
      1
    );
    const throttleSet = clamp(this.throttleIntegral + speedErrKt * 0.032 + accelErr * 0.06, 0, 1);
    const speedbrake = telemetry.airspeedKnots > safeTargetKt + 18 && state.flaps < 3 && !state.onGround ? 0.65 : 0;
    return { throttleSet, speedbrake };
  }

  private computePitchCommand(
    state: AircraftPhysicsState,
    telemetry: FlightTelemetry,
    targetVsMs: number,
    guideSpeeds: AircraftGuideSpeeds,
    _dt: number,
    maxPitch = 0.6,
    kpGain = 0.14
  ): number {
    const profile = getAircraftProfile(state.config);
    const groundSpeed = Math.max(15, Math.hypot(state.velocity.x, state.velocity.z));
    const gammaDeg = Math.atan2(state.velocity.y, groundSpeed) / DEG;
    const targetGammaDeg = Math.atan2(targetVsMs, Math.max(20, groundSpeed)) / DEG;
    const pitchRateDeg = state.angularVelocity.x / DEG;
    const gammaErr = targetGammaDeg - gammaDeg;

    let pitch = clamp(kpGain * gammaErr - pitchRateDeg * 0.028, -maxPitch, maxPitch);

    // 防止低速失速：接近失速速度時主動微壓機頭
    if (!state.onGround && telemetry.airspeedKnots < guideSpeeds.vapp * 0.82 && state.aoaDeg > 9) {
      pitch = Math.min(pitch, -0.15);
    }
    // 防止仰角超過機尾觸地保護上限
    if (telemetry.pitchDeg > profile.rotationPitchLimitDeg - 2) {
      pitch = Math.min(pitch, -0.05);
    }
    return pitch;
  }

  private computeBankCommand(
    state: AircraftPhysicsState,
    telemetry: FlightTelemetry,
    targetBankDeg: number,
    gain = 2.2
  ): number {
    const bankErr = targetBankDeg - telemetry.rollDeg;
    const rollRateDeg = -state.angularVelocity.z / DEG;
    if (Math.abs(bankErr) < 0.18 && Math.abs(rollRateDeg) < 0.35) return 0;
    const pDes = clamp(bankErr * gain - rollRateDeg * 0.2, -14, 14);
    let cmd = clamp(pDes / 15, -1, 1);
    // Normal control law locks bankHold when |rollIn| <= 0.05; escape deadzone on active corrections
    if (!state.onGround && Math.abs(bankErr) >= 0.25 && Math.abs(cmd) < 0.06) {
      cmd = Math.sign(bankErr) * 0.065;
    }
    return cmd;
  }

  private computeLateralCommand(
    state: AircraftPhysicsState,
    telemetry: FlightTelemetry,
    desiredTrackDeg: number,
    maxBankDeg: number
  ): number {
    const groundSpeed = Math.hypot(state.velocity.x, state.velocity.z);
    let trackDeg = telemetry.headingDeg;
    if (groundSpeed > 15) {
      trackDeg = normalizeHeading(Math.atan2(state.velocity.x, -state.velocity.z) / DEG);
    }
    const hdgErr = headingDiff(trackDeg, desiredTrackDeg);
    const targetBankDeg = clamp(hdgErr * 1.4, -maxBankDeg, maxBankDeg);
    return this.computeBankCommand(state, telemetry, targetBankDeg, 2.2);
  }

  private stepHold(ctx: AutopilotStepContext, guideSpeeds: AircraftGuideSpeeds): AutopilotStepOutput {
    const { state, telemetry, dt, navTarget } = ctx;
    if (state.onGround) {
      return this.stepTakeoff(ctx);
    }

    let desiredTrack = this.targetHeadingDeg;
    let distKm: number | null = null;
    if (navTarget) {
      const distM = Math.hypot(navTarget.x - state.position.x, navTarget.z - state.position.z);
      distKm = distM / 1000;
      if (distM > 500) {
        desiredTrack = bearingTo(state.position.x, state.position.z, navTarget.x, navTarget.z);
        this.targetHeadingDeg = desiredTrack;
      }
    }

    const targetAltM = this.targetAltitudeFt / PHYSICS_CONSTANTS.metersToFeet;
    const altErrM = targetAltM - state.position.y;
    const targetVsMs = clamp(altErrM * 0.16, -6.5, 6.5);
    const pitch = this.computePitchCommand(state, telemetry, targetVsMs, guideSpeeds, dt);
    const roll = this.computeLateralCommand(state, telemetry, desiredTrack, 25);
    const { throttleSet, speedbrake } = this.computeAutoThrottle(state, telemetry, this.targetSpeedKt, dt);

    const hdgLabel = String(Math.round(normalizeHeading(desiredTrack)) || 360).padStart(3, '0');
    this.lastStatusText = navTarget
      ? `定航導引（${navTarget.label}）· 航向 ${hdgLabel}° · ${Math.round(this.targetAltitudeFt)} 呎`
      : `定航定高：航向 ${hdgLabel}° · ${Math.round(this.targetAltitudeFt)} 呎 · ${Math.round(this.targetSpeedKt)} 節`;

    return {
      input: {
        throttleDelta: 0,
        throttleSet,
        pitch,
        roll,
        yaw: 0,
        brake: false,
        speedbrake,
      },
      status: {
        enabled: true,
        pilotMode: 'autopilot',
        mode: 'hold',
        autolandPhase: null,
        targetHeadingDeg: desiredTrack,
        targetAltitudeFt: this.targetAltitudeFt,
        targetSpeedKt: this.targetSpeedKt,
        runwayLabel: navTarget?.label ?? null,
        distanceKm: distKm,
        statusText: this.lastStatusText,
      },
    };
  }

  private stepTakeoff(ctx: AutopilotStepContext): AutopilotStepOutput {
    const { state, telemetry, dt, guideSpeeds } = ctx;
    const profile = getAircraftProfile(state.config);
    let desiredFlaps: FlapSetting | undefined;
    let desiredGear: boolean | undefined;

    if (state.onGround) {
      if (state.flaps === 0) desiredFlaps = 1;
      if (!state.gearDeployed) desiredGear = true;
      const hdgErr = headingDiff(telemetry.headingDeg, this.targetHeadingDeg);
      const yaw = clamp(hdgErr * 0.04, -0.45, 0.45);
      let pitch = 0;
      if (telemetry.airspeedKnots >= guideSpeeds.vr) {
        const targetPitchDeg = Math.min(10.5, profile.rotationPitchLimitDeg - 2);
        const pitchRateDeg = state.angularVelocity.x / DEG;
        pitch = clamp((targetPitchDeg - telemetry.pitchDeg) * 0.14 - pitchRateDeg * 0.04, -0.2, 0.65);
      }
      this.lastStatusText =
        telemetry.airspeedKnots < guideSpeeds.vr
          ? `自動起飛滾行中（${Math.round(telemetry.airspeedKnots)}/${guideSpeeds.vr} 節）`
          : '自動起飛抬輪離地';
      return {
        input: { throttleDelta: 0, throttleSet: 1, pitch, roll: 0, yaw, brake: false },
        desiredFlaps,
        desiredGear,
        status: {
          enabled: true,
          pilotMode: 'autopilot',
          mode: 'takeoff',
          autolandPhase: null,
          targetHeadingDeg: this.targetHeadingDeg,
          targetAltitudeFt: 3000,
          targetSpeedKt: guideSpeeds.cruiseKt,
          runwayLabel: null,
          distanceKm: null,
          statusText: this.lastStatusText,
        },
      };
    }

    // 離地爬升：收起落架、超過 1,100 呎收襟翼、爬升至 3,000 呎轉定高巡航
    if (telemetry.gearDeployed && telemetry.aglFeet > 120 && telemetry.verticalSpeedFpm > 200) {
      desiredGear = false;
    }
    if (state.flaps > 0 && telemetry.aglFeet > 1100 && telemetry.airspeedKnots > guideSpeeds.vapp) {
      desiredFlaps = (state.flaps - 1) as FlapSetting;
    }

    const targetAltM = 3000 / PHYSICS_CONSTANTS.metersToFeet;
    const altErrM = targetAltM - state.position.y;
    const targetVsMs = clamp(altErrM * 0.18, -4, 11.0);
    const pitch = this.computePitchCommand(state, telemetry, targetVsMs, guideSpeeds, dt, 0.65);
    const roll = this.computeLateralCommand(state, telemetry, this.targetHeadingDeg, 18);
    const climbSpeedKt = state.flaps > 0 ? Math.min(guideSpeeds.flaps1 - 10, guideSpeeds.cruiseKt) : guideSpeeds.cruiseKt;
    const { throttleSet, speedbrake } = this.computeAutoThrottle(state, telemetry, climbSpeedKt, dt);

    let event: AutopilotStepOutput['event'];
    if (Math.abs(altErrM) < 45 && state.flaps === 0 && !state.gearDeployed) {
      this.mode = 'hold';
      this.targetAltitudeFt = 3000;
      this.targetSpeedKt = guideSpeeds.cruiseKt;
      event = 'takeoffComplete';
      this.lastStatusText = `已達 3,000 呎，轉為自動定航定高`;
    } else {
      this.lastStatusText = `自動爬升至 3,000 呎（目前 ${Math.round(telemetry.altitudeFeet)} 呎）`;
    }

    return {
      input: { throttleDelta: 0, throttleSet, pitch, roll, yaw: 0, brake: false, speedbrake },
      desiredFlaps,
      desiredGear,
      event,
      status: {
        enabled: true,
        pilotMode: 'autopilot',
        mode: this.mode,
        autolandPhase: null,
        targetHeadingDeg: this.targetHeadingDeg,
        targetAltitudeFt: 3000,
        targetSpeedKt: climbSpeedKt,
        runwayLabel: null,
        distanceKm: null,
        statusText: this.lastStatusText,
      },
    };
  }

  private stepAutoland(ctx: AutopilotStepContext): AutopilotStepOutput {
    const { state, telemetry, dt, guideSpeeds, airports } = ctx;
    const end =
      this.assignedEnd ??
      ctx.landingEnd ??
      this.pickLandingRunway(
        airports,
        state.position.x,
        state.position.z,
        telemetry.altitudeFeet / PHYSICS_CONSTANTS.metersToFeet,
        telemetry.headingDeg,
        telemetry.windFromDeg,
        telemetry.windSpeedKt,
        ctx.destinationId ?? null
      );

    if (!end) {
      return this.stepHold(ctx, guideSpeeds);
    }
    this.assignedEnd = end;

    const altM = telemetry.altitudeFeet / PHYSICS_CONSTANTS.metersToFeet;
    const g: ApproachGeometry = approachGeometry(end, state.position.x, state.position.z, altM);
    const runwayLabel = `${end.airportName} 跑道 ${end.runway}`;
    const distKm = g.distanceM / 1000;

    // 計算沿跑道中心線方向與垂直跑道右側的速度分量
    const hRad = end.headingDeg * DEG;
    const fx = Math.sin(hRad);
    const fz = -Math.cos(hRad);
    const rx = -fz;
    const rz = fx;
    const crossRate = state.velocity.x * rx + state.velocity.z * rz;
    const groundSpeed = Math.max(15, Math.hypot(state.velocity.x, state.velocity.z));

    let desiredFlaps: FlapSetting | undefined;
    let desiredGear: boolean | undefined;
    let desiredAutobrake: AutobrakeMode | undefined;
    let event: AutopilotStepOutput['event'];

    // 階段轉換：glideslope 涵蓋跑到瞄準點前（along < 500 m）以免通過跑道頭前誤跳回 intercept
    if (state.onGround && (this.autolandPhase === 'flare' || this.autolandPhase === 'glideslope' || this.autolandPhase === 'rollout' || this.autolandPhase === 'complete')) {
      this.autolandPhase = telemetry.groundSpeedKnots < 3 ? 'complete' : 'rollout';
    } else if (!state.onGround && telemetry.aglFeet < 58 && g.along > -500 && g.along < 900) {
      this.autolandPhase = 'flare';
    } else if (!state.onGround) {
      const alongOk = this.autolandPhase === 'glideslope' ? g.along < 500 : g.along < 150;
      const aligned =
        alongOk &&
        -g.along < 22_000 &&
        Math.abs(g.cross) < 1600 &&
        Math.abs(headingDiff(telemetry.headingDeg, end.headingDeg)) < 55;
      if (aligned) {
        this.autolandPhase = 'glideslope';
      } else if (this.autolandPhase !== 'flare') {
        this.autolandPhase = 'intercept';
      }
    }

    // ---- 1. 滾行與煞停 ----
    if (this.autolandPhase === 'rollout' || this.autolandPhase === 'complete') {
      const desiredHdg = end.headingDeg - clamp(g.cross * 0.45, -12, 12);
      const hdgErr = headingDiff(telemetry.headingDeg, desiredHdg);
      const yaw = clamp(hdgErr * 0.045, -0.65, 0.65);
      const rollRateDeg = -state.angularVelocity.z / DEG;
      const roll = clamp(-telemetry.rollDeg * 0.35 - rollRateDeg * 0.05, -0.5, 0.5);
      const reverse = telemetry.groundSpeedKnots > 60;
      const brake = telemetry.groundSpeedKnots > 2.5;
      const pitch = telemetry.pitchDeg > 1.8 ? -0.1 : -0.02;
      if (this.autolandPhase === 'complete') {
        this.lastStatusText = `自動降落完成：已停妥於${runwayLabel}`;
        event = 'autolandComplete';
      } else {
        this.lastStatusText = `自動落地滾行煞停中（${Math.round(telemetry.groundSpeedKnots)} 節）`;
      }
      return {
        input: {
          throttleDelta: 0,
          throttleSet: 0,
          pitch,
          roll,
          yaw,
          brake,
          reverse,
          speedbrake: 1,
        },
        desiredFlaps,
        desiredGear,
        desiredAutobrake,
        event,
        status: {
          enabled: true,
          pilotMode: 'autopilot',
          mode: 'autoland',
          autolandPhase: this.autolandPhase,
          targetHeadingDeg: end.headingDeg,
          targetAltitudeFt: Math.round(end.elevationM * PHYSICS_CONSTANTS.metersToFeet),
          targetSpeedKt: 0,
          runwayLabel,
          distanceKm: distKm,
          statusText: this.lastStatusText,
        },
      };
    }

    // ---- 2. 導入延長中心線（Intercept）----
    if (this.autolandPhase === 'intercept') {
      const fixX = end.thresholdX - fx * INTERCEPT_FIX_M;
      const fixZ = end.thresholdZ - fz * INTERCEPT_FIX_M;
      const fixBearing = bearingTo(state.position.x, state.position.z, fixX, fixZ);
      const fixDist = Math.hypot(fixX - state.position.x, fixZ - state.position.z);
      const targetAltFt = end.elevationM * PHYSICS_CONSTANTS.metersToFeet + (fixDist > 22000 ? 3500 : 2000);
      const targetAltM = targetAltFt / PHYSICS_CONSTANTS.metersToFeet;
      const targetVsMs = clamp((targetAltM - state.position.y) * 0.16, -6.5, 5.5);
      const targetSpdKt = Math.min(guideSpeeds.flaps1 - 12, guideSpeeds.cruiseKt);

      if (fixDist < 12000 && telemetry.airspeedKnots < guideSpeeds.flaps1 && state.flaps < 1) {
        desiredFlaps = 1;
      }

      const pitch = this.computePitchCommand(state, telemetry, targetVsMs, guideSpeeds, dt);
      const roll = this.computeLateralCommand(state, telemetry, fixBearing, 25);
      const { throttleSet, speedbrake } = this.computeAutoThrottle(state, telemetry, targetSpdKt, dt);

      this.lastStatusText = `自動進場導入：飛向${runwayLabel}五邊（${(fixDist / 1000).toFixed(1)} km）`;
      return {
        input: { throttleDelta: 0, throttleSet, pitch, roll, yaw: 0, brake: false, speedbrake },
        desiredFlaps,
        desiredGear,
        desiredAutobrake,
        status: {
          enabled: true,
          pilotMode: 'autopilot',
          mode: 'autoland',
          autolandPhase: 'intercept',
          targetHeadingDeg: fixBearing,
          targetAltitudeFt: Math.round(targetAltFt),
          targetSpeedKt: targetSpdKt,
          runwayLabel,
          distanceKm: distKm,
          statusText: this.lastStatusText,
        },
      };
    }

    // ---- 3. 3° 下滑道進場（Glideslope）與平飄（Flare）----
    // 漸進減速、放襟翼與起落架
    const d = g.distanceM;
    let targetSpdKt = guideSpeeds.vapp;
    if (d > 13000) targetSpdKt = Math.min(guideSpeeds.flaps1 - 15, guideSpeeds.cruiseKt);
    else if (d > 8500) targetSpdKt = guideSpeeds.flaps2 - 12;
    else if (d > 4200) targetSpdKt = guideSpeeds.flapsFull - 10;
    else targetSpdKt = guideSpeeds.vapp;

    if (d < 17000 && state.flaps < 1 && telemetry.airspeedKnots <= state.config.flapSettings[1].maxSpeedKt - 8) {
      desiredFlaps = 1;
    } else if (d < 12500 && state.flaps < 2 && telemetry.airspeedKnots <= state.config.flapSettings[2].maxSpeedKt - 8) {
      desiredFlaps = 2;
    } else if (d < 8200 && state.flaps < 3 && telemetry.airspeedKnots <= state.config.flapSettings[3].maxSpeedKt - 8) {
      desiredFlaps = 3;
    }
    if ((d < 10500 || g.heightM < 550) && !state.gearDeployed) {
      desiredGear = true;
    }
    if (d < 10500 && state.autobrake === 'off') {
      desiredAutobrake = 'med';
    }

    // 中心線追蹤：desiredCrossVel = -cross / tau（tau ≈ 9 s）換算航跡修正角
    const vCrossCmd = clamp(-g.cross / 9.0, -groundSpeed * 0.45, groundSpeed * 0.45);
    const trackOffsetDeg = Math.asin(clamp(vCrossCmd / groundSpeed, -0.5, 0.5)) / DEG;
    const dampingDeg = clamp((vCrossCmd - crossRate) * 0.35, -8, 8);
    const desiredTrack = normalizeHeading(end.headingDeg + clamp(trackOffsetDeg + dampingDeg, -28, 28));

    if (this.autolandPhase === 'flare') {
      const tFlare = clamp(telemetry.aglFeet / 58, 0, 1);
      const targetSinkMs = lerp(-0.55, -2.4, tFlare);
      let pitch = this.computePitchCommand(state, telemetry, targetSinkMs, guideSpeeds, dt, 0.92, 0.26);
      // 接地前確保維持抬頭姿態（約 +3.5°），主輪先觸地且引擎短艙不擦地
      if (telemetry.aglFeet < 45 && telemetry.pitchDeg < 3.2) {
        const pitchRateDeg = state.angularVelocity.x / DEG;
        pitch = Math.max(
          pitch,
          clamp((3.5 - telemetry.pitchDeg) * 0.22 - pitchRateDeg * 0.04, 0.06, 0.72)
        );
      }
      // 45 呎以下雙翼拉平，35 呎以下方向舵對正跑道並收油門
      const roll =
        telemetry.aglFeet < 45
          ? this.computeBankCommand(state, telemetry, 0, 2.8)
          : this.computeLateralCommand(state, telemetry, desiredTrack, 6);
      const hdgErr = headingDiff(telemetry.headingDeg, end.headingDeg);
      const yaw = telemetry.aglFeet < 35 ? clamp(hdgErr * 0.04, -0.5, 0.5) : 0;
      const throttleSet =
        telemetry.aglFeet < 30 ? 0 : this.computeAutoThrottle(state, telemetry, guideSpeeds.vapp - 3, dt).throttleSet;

      this.lastStatusText = `自動平飄拉平中（${Math.round(telemetry.aglFeet)} 呎）`;
      return {
        input: { throttleDelta: 0, throttleSet, pitch, roll, yaw, brake: false },
        desiredFlaps,
        desiredGear,
        desiredAutobrake,
        status: {
          enabled: true,
          pilotMode: 'autopilot',
          mode: 'autoland',
          autolandPhase: 'flare',
          targetHeadingDeg: end.headingDeg,
          targetAltitudeFt: Math.round(end.elevationM * PHYSICS_CONSTANTS.metersToFeet),
          targetSpeedKt: guideSpeeds.vapp,
          runwayLabel,
          distanceKm: distKm,
          statusText: this.lastStatusText,
        },
      };
    }

    // Glideslope 階段：250 呎以下限制最大追高下沉率，避免低空過度俯衝
    const errH = g.targetHeightM - g.heightM;
    const nominalSinkMs = -groundSpeed * Math.tan(end.glideDeg * DEG);
    const minSinkMs = telemetry.aglFeet < 250 ? Math.min(-2.8, nominalSinkMs * 1.25) : -7.0;
    const targetVsMs = clamp(nominalSinkMs + errH * 0.14, minSinkMs, 2.0);
    const maxBank = telemetry.aglFeet < 400 ? 10 : 18;
    const pitch = this.computePitchCommand(state, telemetry, targetVsMs, guideSpeeds, dt, 0.65, 0.14);
    const roll = this.computeLateralCommand(state, telemetry, desiredTrack, maxBank);
    const { throttleSet, speedbrake } = this.computeAutoThrottle(state, telemetry, targetSpdKt, dt);

    this.lastStatusText = `自動進場追蹤 ${runwayLabel}（${distKm.toFixed(1)} km）`;
    return {
      input: { throttleDelta: 0, throttleSet, pitch, roll, yaw: 0, brake: false, speedbrake },
      desiredFlaps,
      desiredGear,
      desiredAutobrake,
      status: {
        enabled: true,
        pilotMode: 'autopilot',
        mode: 'autoland',
        autolandPhase: 'glideslope',
        targetHeadingDeg: desiredTrack,
        targetAltitudeFt: Math.round((end.elevationM + g.targetHeightM) * PHYSICS_CONSTANTS.metersToFeet),
        targetSpeedKt: targetSpdKt,
        runwayLabel,
        distanceKm: distKm,
        statusText: this.lastStatusText,
      },
    };
  }
}
