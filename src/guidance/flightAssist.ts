import type { MissionGuidance } from '../game/missions/missionTypes';
import type { AircraftGuideSpeeds } from '../sim/aircraftCatalog';
import type { PilotMode } from '../sim/autopilot';
import { PHYSICS_CONSTANTS, type FlightTelemetry } from '../sim/flightPhysics';
import type { WorldAirport } from '../sim/terrainData';
import { FLIGHT_PHASE_LABELS, type FlightPhase } from './flightPhase';
import {
  AIM_POINT_M,
  airportsByDistance,
  approachGeometry,
  bearingTo,
  chooseLandingEnd,
  headingDiff,
  normalizeHeading,
  type ApproachGeometry,
  type RunwayEnd,
} from './navMath';

const DEG = Math.PI / 180;
const INTERCEPT_FIX_M = 9_000;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface FlightAssistInput {
  enabled: boolean;
  pilotMode: PilotMode;
  phase: FlightPhase;
  telemetry: FlightTelemetry;
  guideSpeeds: AircraftGuideSpeeds;
  x: number;
  z: number;
  airports: readonly WorldAirport[];
  landingEnd: RunwayEnd | null;
  approach: ApproachGeometry | null;
  navTarget: { x: number; z: number; label: string } | null;
  missionGuidance: MissionGuidance | null;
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

function buildRunwayFix(end: RunwayEnd): { x: number; z: number; altitudeM: number } {
  const hRad = end.headingDeg * DEG;
  const fx = Math.sin(hRad);
  const fz = -Math.cos(hRad);
  return {
    x: end.thresholdX - fx * INTERCEPT_FIX_M,
    z: end.thresholdZ - fz * INTERCEPT_FIX_M,
    altitudeM: end.elevationM + 600,
  };
}

function recommendedApproachSpeed(distanceM: number, speeds: AircraftGuideSpeeds): number {
  if (distanceM > 14_000) return Math.min(speeds.flaps1 - 12, speeds.cruiseKt);
  if (distanceM > 9_000) return speeds.flaps2 - 10;
  if (distanceM > 4_800) return speeds.flapsFull - 8;
  return speeds.vapp;
}

function computeRunwayTarget(
  end: RunwayEnd,
  existingApproach: ApproachGeometry | null,
  labelPrefix: string | null,
  x: number,
  z: number,
  altitudeM: number,
  headingDeg: number,
  speeds: AircraftGuideSpeeds
): {
  heading: FlightAssistHeadingCue;
  approach: ApproachGeometry;
  isAlignedCorridor: boolean;
} {
  const g =
    existingApproach &&
    existingApproach.end.airportId === end.airportId &&
    existingApproach.end.runway === end.runway
      ? existingApproach
      : approachGeometry(end, x, z, altitudeM);

  const hdgDiff = Math.abs(headingDiff(headingDeg, end.headingDeg));
  const isAlignedCorridor = g.along < 600 && -g.along < 18_000 && Math.abs(g.cross) < 1600 && hdgDiff < 60;
  const labelBase = labelPrefix ?? `${end.airportName} 跑道 ${end.runway}`;

  if (isAlignedCorridor) {
    // 依橫向偏移給予平滑攔截航向（最多修正 ±25°），並按 3° 下滑道計算建議高度
    const interceptAngle = clamp(-g.cross * 0.045, -25, 25);
    const targetHeadingDeg = normalizeHeading(end.headingDeg + interceptAngle);
    const err = headingDiff(headingDeg, targetHeadingDeg);
    const desiredHeightM =
      g.along > 0
        ? 0
        : (Math.max(0, -g.along) + AIM_POINT_M) * Math.tan(end.glideDeg * DEG);
    const recAltFt = Math.round((end.elevationM + desiredHeightM) * PHYSICS_CONSTANTS.metersToFeet);
    return {
      isAlignedCorridor: true,
      approach: g,
      heading: {
        targetLabel: `${labelBase}（五邊走廊）`,
        targetHeadingDeg,
        headingErrorDeg: err,
        turnDirection: Math.abs(err) < 4 ? 'center' : err > 0 ? 'right' : 'left',
        distanceKm: g.distanceM / 1000,
        recommendedAltFt: recAltFt,
        recommendedSpeedKt: recommendedApproachSpeed(g.distanceM, speeds),
        runwayEnd: end,
        isApproachCorridor: true,
        fixPosition: null,
      },
    };
  }

  const fix = buildRunwayFix(end);
  const fixBearing = bearingTo(x, z, fix.x, fix.z);
  const fixDistM = Math.hypot(fix.x - x, fix.z - z);
  const err = headingDiff(headingDeg, fixBearing);
  const recAltFt = Math.round(fix.altitudeM * PHYSICS_CONSTANTS.metersToFeet);
  return {
    isAlignedCorridor: false,
    approach: g,
    heading: {
      targetLabel: `${labelBase} 五邊導入點`,
      targetHeadingDeg: fixBearing,
      headingErrorDeg: err,
      turnDirection: Math.abs(err) < 4 ? 'center' : err > 0 ? 'right' : 'left',
      distanceKm: fixDistM / 1000,
      recommendedAltFt: recAltFt,
      recommendedSpeedKt: Math.min(speeds.flaps1 - 10, speeds.cruiseKt),
      runwayEnd: end,
      isApproachCorridor: false,
      fixPosition: fix,
    },
  };
}

function buildApproachChecklist(
  telemetry: FlightTelemetry,
  speeds: AircraftGuideSpeeds
): FlightAssistChecklistItem[] {
  const raw: Array<{ id: string; label: string; done: boolean }> = [
    { id: 'flaps1', label: `放襟翼 1+（低於 ${speeds.flaps1} kt）`, done: telemetry.flaps >= 1 },
    { id: 'gear', label: '放下起落架 (G)', done: telemetry.gearDeployed },
    { id: 'flapsFull', label: '放全襟翼 FULL (F)', done: telemetry.flaps >= 3 },
    { id: 'autobrake', label: '設定自動煞車 (K)', done: telemetry.autobrake !== 'off' },
    {
      id: 'flare',
      label: `30 呎收油門拉平（目標 ${speeds.vapp} kt）`,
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

/**
 * 計算手動駕駛時的飛行輔助提示、Flight Director 目標姿態與進場檢查表。
 * 純函式、無配置外部副作用，供 UI 面板與 3D 進場引導廊道共用。
 */
export function computeFlightAssistCue(input: FlightAssistInput): FlightAssistCue {
  const {
    enabled,
    pilotMode,
    phase,
    telemetry,
    guideSpeeds,
    x,
    z,
    airports,
    landingEnd,
    approach,
    navTarget,
    missionGuidance,
  } = input;

  const phaseLabel = FLIGHT_PHASE_LABELS[phase];
  const active = enabled && pilotMode === 'manual' && !telemetry.crashed;

  if (!active) {
    return {
      enabled: false,
      phaseLabel,
      heading: null,
      director: null,
      controls: { throttle: null, pitch: null, roll: null, configAction: null },
      checklist: [],
    };
  }

  const altM = telemetry.altitudeFeet / PHYSICS_CONSTANTS.metersToFeet;
  let headingCue: FlightAssistHeadingCue | null = null;
  let activeApproach: ApproachGeometry | null = approach;

  // ---- 1. 航向目標優先序 ----
  if (missionGuidance) {
    if (missionGuidance.kind === 'land' && (landingEnd || approach)) {
      const targetEnd = landingEnd ?? approach!.end;
      const res = computeRunwayTarget(
        targetEnd,
        approach,
        missionGuidance.label,
        x,
        z,
        altM,
        telemetry.headingDeg,
        guideSpeeds
      );
      headingCue = res.heading;
      activeApproach = res.approach;
    } else {
      const targetAltFt =
        missionGuidance.minFt != null && missionGuidance.maxFt != null
          ? Math.round((missionGuidance.minFt + missionGuidance.maxFt) / 2)
          : missionGuidance.markerFt;
      const err = headingDiff(telemetry.headingDeg, missionGuidance.bearingDeg);
      headingCue = {
        targetLabel: missionGuidance.label,
        targetHeadingDeg: normalizeHeading(missionGuidance.bearingDeg),
        headingErrorDeg: err,
        turnDirection: Math.abs(err) < 4 ? 'center' : err > 0 ? 'right' : 'left',
        distanceKm: missionGuidance.distanceM / 1000,
        recommendedAltFt: targetAltFt,
        recommendedSpeedKt: guideSpeeds.cruiseKt,
        runwayEnd: null,
        isApproachCorridor: false,
        fixPosition: {
          x: missionGuidance.x,
          z: missionGuidance.z,
          altitudeM: targetAltFt / PHYSICS_CONSTANTS.metersToFeet,
        },
      };
    }
  } else if (landingEnd) {
    const res = computeRunwayTarget(
      landingEnd,
      approach,
      null,
      x,
      z,
      altM,
      telemetry.headingDeg,
      guideSpeeds
    );
    headingCue = res.heading;
    activeApproach = res.approach;
  } else if (approach) {
    const res = computeRunwayTarget(
      approach.end,
      approach,
      null,
      x,
      z,
      altM,
      telemetry.headingDeg,
      guideSpeeds
    );
    headingCue = res.heading;
    activeApproach = res.approach;
  } else if (navTarget) {
    const brg = bearingTo(x, z, navTarget.x, navTarget.z);
    const distM = Math.hypot(navTarget.x - x, navTarget.z - z);
    const err = headingDiff(telemetry.headingDeg, brg);
    headingCue = {
      targetLabel: navTarget.label,
      targetHeadingDeg: brg,
      headingErrorDeg: err,
      turnDirection: Math.abs(err) < 4 ? 'center' : err > 0 ? 'right' : 'left',
      distanceKm: distM / 1000,
      recommendedAltFt: 3000,
      recommendedSpeedKt: guideSpeeds.cruiseKt,
      runwayEnd: null,
      isApproachCorridor: false,
      fixPosition: {
        x: navTarget.x,
        z: navTarget.z,
        altitudeM: 3000 / PHYSICS_CONSTANTS.metersToFeet,
      },
    };
  } else if (!telemetry.onGround && airports.length > 0) {
    const nearest = airportsByDistance(airports, x, z)[0]?.airport;
    if (nearest) {
      const fallbackEnd = chooseLandingEnd(
        nearest,
        telemetry.headingDeg,
        telemetry.windFromDeg,
        telemetry.windSpeedKt
      );
      const res = computeRunwayTarget(
        fallbackEnd,
        null,
        null,
        x,
        z,
        altM,
        telemetry.headingDeg,
        guideSpeeds
      );
      headingCue = res.heading;
      activeApproach = res.approach;
    }
  }

  // ---- 2. Flight Director 目標俯仰與坡度 ----
  let director: FlightAssistDirectorCue | null = null;
  if (!telemetry.onGround) {
    let targetPitchDeg = 2.5;
    if (headingCue?.isApproachCorridor && activeApproach) {
      if (telemetry.aglFeet < 40) {
        targetPitchDeg = 4.0;
      } else {
        // 下滑道偏高則減少仰角（低頭），偏低則略抬高
        targetPitchDeg = clamp(1.5 - activeApproach.glideDevDeg * 1.4, -7, 7);
      }
    } else if (phase === 'climb') {
      targetPitchDeg = 10;
    } else if (headingCue?.recommendedAltFt != null) {
      const altErrFt = headingCue.recommendedAltFt - telemetry.altitudeFeet;
      targetPitchDeg = clamp(2.0 + altErrFt * 0.008, -7, 10);
    }

    const hdgErr = headingCue?.headingErrorDeg ?? 0;
    const maxBank = headingCue?.isApproachCorridor ? 16 : 25;
    const targetBankDeg = clamp(hdgErr * 0.75, -maxBank, maxBank);

    director = {
      targetPitchDeg,
      targetBankDeg,
      pitchDeltaDeg: targetPitchDeg - telemetry.pitchDeg,
      bankDeltaDeg: targetBankDeg - telemetry.rollDeg,
    };
  }

  // ---- 3. 3 軸即時按鍵操作指引與組態建議 ----
  const controls: FlightAssistCue['controls'] = {
    throttle: null,
    pitch: null,
    roll: null,
    configAction: null,
  };

  if (telemetry.onGround) {
    if (phase === 'rollout' || (phase === 'taxi' && telemetry.lastTouchdownFpm !== null)) {
      if (telemetry.groundSpeedKnots > 65) {
        controls.throttle = { key: 'Q / B', label: '開反推力並按住煞車', urgent: true };
      } else if (telemetry.groundSpeedKnots > 8) {
        controls.throttle = { key: 'B', label: '按住煞車減速至停妥' };
      }
      if (telemetry.pitchDeg > 2) {
        controls.pitch = { key: '↑', label: '輕推機頭壓平前輪' };
      }
    } else {
      if (telemetry.airspeedKnots >= guideSpeeds.vr) {
        controls.throttle = { key: 'W', label: '保持全推力離地', urgent: true };
        controls.pitch = { key: '↓', label: '輕拉機頭（6~10°）抬輪起飛', urgent: true };
      } else {
        controls.throttle = {
          key: 'W',
          label: `推滿油門加速至 Vr ${guideSpeeds.vr} 節`,
        };
      }
      if (telemetry.flaps === 0) {
        controls.configAction = { key: 'F', label: '放襟翼 1 準備起飛' };
      }
    }
  } else {
    const recSpd = headingCue?.recommendedSpeedKt ?? guideSpeeds.cruiseKt;
    if (telemetry.isStalling || telemetry.stallWarning) {
      controls.pitch = { key: '↑', label: '立即壓低機頭降攻角', urgent: true };
      controls.throttle = { key: 'W', label: '推滿油門恢復空速', urgent: true };
    } else if (telemetry.overspeed) {
      controls.throttle = { key: 'S / /', label: '收油門或開減速板降速', urgent: true };
    } else {
      if (headingCue?.isApproachCorridor && telemetry.aglFeet < 32) {
        if (telemetry.throttlePct > 12) {
          controls.throttle = { key: 'S', label: '收油門慢車準備接地', urgent: true };
        }
      } else if (telemetry.airspeedKnots < recSpd - 10) {
        controls.throttle = { key: 'W', label: `補油門加速至 ${recSpd} kt` };
      } else if (telemetry.airspeedKnots > recSpd + 12) {
        controls.throttle = { key: 'S', label: `收油門減速至 ${recSpd} kt` };
      }

      if (director) {
        if (director.pitchDeltaDeg > 2.5) {
          controls.pitch = { key: '↓', label: '輕拉抬頭追隨引導線' };
        } else if (director.pitchDeltaDeg < -2.5) {
          controls.pitch = { key: '↑', label: '輕推壓頭下修航跡' };
        }
        if (director.bankDeltaDeg > 4) {
          controls.roll = { key: '→', label: '向右壓坡度轉向目標航向' };
        } else if (director.bankDeltaDeg < -4) {
          controls.roll = { key: '←', label: '向左壓坡度轉向目標航向' };
        }
      }
    }

    // 組態動作提示
    if (phase === 'climb') {
      if (telemetry.aglFeet > 150 && telemetry.gearDeployed) {
        controls.configAction = { key: 'G', label: '收起落架', urgent: true };
      } else if (telemetry.aglFeet > 1100 && telemetry.flaps > 0) {
        controls.configAction = { key: 'V', label: '收上襟翼加速爬升' };
      }
    } else if (phase === 'approach' || phase === 'final' || headingCue?.isApproachCorridor) {
      const distM = activeApproach?.distanceM ?? ((headingCue?.distanceKm ?? 20) * 1000);
      if (telemetry.aglFeet < 32 && telemetry.throttlePct > 15) {
        controls.configAction = { key: 'S', label: '30 呎平飄：收油門至慢車', urgent: true };
      } else if (distM < 14_000 && telemetry.flaps < 1) {
        controls.configAction = { key: 'F', label: '放襟翼 1 段', urgent: telemetry.airspeedKnots < guideSpeeds.flaps1 };
      } else if (distM < 10_500 && !telemetry.gearDeployed) {
        controls.configAction = { key: 'G', label: '放下起落架', urgent: true };
      } else if (distM < 8_500 && telemetry.flaps < 3) {
        controls.configAction = { key: 'F', label: '繼續放襟翼至 FULL' };
      } else if (distM < 7_500 && telemetry.autobrake === 'off') {
        controls.configAction = { key: 'K', label: '開啟自動煞車 LO / MED' };
      }
    }
  }

  // ---- 4. 降落檢查表 ----
  const showChecklist =
    phase === 'approach' ||
    phase === 'final' ||
    Boolean(headingCue?.isApproachCorridor) ||
    (!telemetry.onGround && landingEnd !== null);

  return {
    enabled: true,
    phaseLabel,
    heading: headingCue,
    director,
    controls,
    checklist: showChecklist ? buildApproachChecklist(telemetry, guideSpeeds) : [],
  };
}
