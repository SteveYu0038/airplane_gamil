import type { MissionFlightGoal, MissionGuidance } from '../game/missions/missionTypes';
import type { AircraftGuideSpeeds } from '../sim/aircraftCatalog';
import type { AircraftConfig } from '../sim/aircraftConfig';
import { PHYSICS_CONSTANTS, type FlapSetting, type FlightTelemetry } from '../sim/flightPhysics';
import { sampleTerrainHeight, type WorldAirport } from '../sim/terrainData';
import type { FlightPhase } from './flightPhase';
import {
  AIM_POINT_M,
  approachGeometry,
  bearingTo,
  headingDiff,
  normalizeHeading,
  runwayEnds,
  type ApproachGeometry,
  type RunwayEnd,
} from './navMath';
import { climbGammaDeg, trimThrottle } from './powerModel';

// 飛行目標（純函式）：飛機「現在應該怎麼飛」的唯一判斷來源——航向、高度、航跡角、空速、
// 油門、襟翼與起落架。飛行輔助教練（flightAssist.ts）、「下一步」（flightAdvisor.ts）與
// 底部提示都由此推得，避免三處各算各的而互相矛盾。說明見 docs/guidance.md「飛行目標」。

const DEG = Math.PI / 180;
const M_PER_FT = 1 / PHYSICS_CONSTANTS.metersToFeet;
const KT_TO_MS = 1 / PHYSICS_CONSTANTS.msToKnots;
const G = PHYSICS_CONSTANTS.gravity;

/** 教練轉彎坡度（度）；標準儀器轉彎以 25° 為上限【根據一般理解，需驗證】 */
export const COACH_BANK_DEG = 25;
/** 五邊修正時的坡度上限（度） */
const APPROACH_BANK_DEG = 20;
/** 離地後保持跑道航向、不轉彎的高度（呎） */
const STRAIGHT_CLIMB_AGL_FT = 400;
/** 低於此高度而不在進場或拉平時，一律先直線爬升（呎） */
const GO_AROUND_AGL_FT = 250;
/** 收襟翼的最低離地高度（呎） */
const CLEAN_UP_AGL_FT = 500;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// 速度與組態
// ---------------------------------------------------------------------------

/** 各襟翼段的建議飛行速度（kt）：保留放下一段襟翼前的減速裕度 */
export function configSpeedKt(flaps: FlapSetting, speeds: AircraftGuideSpeeds): number {
  switch (flaps) {
    case 0:
      return speeds.cruiseKt;
    case 1:
      return speeds.flaps2 - 10;
    case 2:
      return speeds.flapsFull - 5;
    default:
      return speeds.vapp;
  }
}

/** 放到指定襟翼段前需低於的速度（kt） */
export function flapExtendSpeedKt(flaps: FlapSetting, speeds: AircraftGuideSpeeds): number {
  return flaps <= 1 ? speeds.flaps1 : flaps === 2 ? speeds.flaps2 : speeds.flapsFull;
}

/** 起落航線與轉場減速用的航線速度（襟翼 1） */
export function patternSpeedKt(speeds: AircraftGuideSpeeds): number {
  return configSpeedKt(1, speeds);
}

/** 協調轉彎半徑（公尺） */
export function turnRadiusM(speedKt: number, bankDeg = COACH_BANK_DEG): number {
  const v = speedKt * KT_TO_MS;
  return (v * v) / (G * Math.tan(bankDeg * DEG));
}

export interface ApproachPlan {
  speedKt: number;
  flaps: FlapSetting;
  gearDown: boolean;
}

/**
 * 進場減速與組態計畫：依距跑道頭距離決定速度、襟翼與起落架。
 * 距離以 A320（進場速度 140 kt）為準，其他機型依進場速度等比例縮放；
 * 約 7.5 公里（離地約 1,300 呎）前完成降落組態，1,000 呎時已穩定。
 */
export function approachPlan(distanceM: number, speeds: AircraftGuideSpeeds): ApproachPlan {
  const d = distanceM / clamp(speeds.vapp / 140, 0.6, 1.2);
  if (d > 14_000) return { speedKt: Math.min(speeds.flaps1 - 10, speeds.cruiseKt), flaps: 0, gearDown: false };
  if (d > 10_000) return { speedKt: configSpeedKt(1, speeds), flaps: 1, gearDown: false };
  if (d > 7_500) return { speedKt: configSpeedKt(2, speeds), flaps: 2, gearDown: true };
  return { speedKt: speeds.vapp, flaps: 3, gearDown: true };
}

// ---------------------------------------------------------------------------
// 目標
// ---------------------------------------------------------------------------

export type FlightTargetMode =
  /** 地面起飛滾行與抬輪 */
  | 'takeoff'
  /** 離地後直線爬升 */
  | 'climbOut'
  /** 依航向與高度飛行（任務目標、航點、目的地） */
  | 'enroute'
  /** 環繞地標 */
  | 'orbit'
  /** 前往五邊導入點 */
  | 'intercept'
  /** 五邊走廊：對正中心線並沿下滑道 */
  | 'approach'
  /** 拉平到接地 */
  | 'flare'
  /** 落地滾行 */
  | 'rollout'
  /** 沒有目標的自由飛行 */
  | 'free';

export interface FlightTargetInput {
  phase: FlightPhase;
  telemetry: FlightTelemetry;
  /** 本次飛行（重置後）是否曾經離地 */
  hasFlown: boolean;
  guideSpeeds: AircraftGuideSpeeds;
  config: AircraftConfig;
  x: number;
  z: number;
  airports: readonly WorldAirport[];
  landingEnd: RunwayEnd | null;
  approach: ApproachGeometry | null;
  navTarget: { x: number; z: number; label: string } | null;
  missionGuidance: MissionGuidance | null;
  missionGoal: MissionFlightGoal | null;
}

export interface FlightTargets {
  mode: FlightTargetMode;
  /** 目標名稱（航點、跑道、任務目標）；沒有目標時為 null */
  label: string | null;
  /** 應飛航向（度，已含側風修正）；null = 不指定 */
  headingDeg: number | null;
  /** 應有坡度（度，正值向右） */
  bankDeg: number;
  /** 建議高度（呎，平均海平面） */
  altitudeFt: number | null;
  /** 應有航跡角（度，正值爬升）；null = 不指定 */
  gammaDeg: number | null;
  speedKt: number | null;
  /** 建議油門（0..1）；null = 不指定 */
  throttle: number | null;
  flaps: FlapSetting | null;
  gearDown: boolean | null;
  distanceM: number | null;
  runwayEnd: RunwayEnd | null;
  approach: ApproachGeometry | null;
  fix: { x: number; z: number; altitudeM: number } | null;
}

/** 維持航跡 trackDeg 所需的機頭航向（度）：依風修正偏流 */
export function headingForTrack(trackDeg: number, t: FlightTelemetry): number {
  const tas = Math.max(40, t.airspeedKnots);
  const ratio = (t.windSpeedKt * Math.sin(headingDiff(trackDeg, t.windFromDeg) * DEG)) / tas;
  return normalizeHeading(trackDeg + Math.asin(clamp(ratio, -0.4, 0.4)) / DEG);
}

/** 進場修正航向時的預看時間（秒） */
const TURN_LEAD_SEC = 2;

/** 目前轉彎率（度／秒，正值向右） */
function turnRateDps(t: FlightTelemetry): number {
  const v = Math.max(30, t.airspeedKnots * KT_TO_MS);
  return (G * Math.tan(clamp(t.rollDeg, -60, 60) * DEG)) / v / DEG;
}

/** 目前航跡角（度） */
export function flightPathDeg(t: FlightTelemetry): number {
  const vs = t.verticalSpeedFpm / 60 * M_PER_FT;
  const v = Math.max(20, Math.max(t.airspeedKnots, t.groundSpeedKnots) * KT_TO_MS);
  return Math.asin(clamp(vs / v, -0.7, 0.7)) / DEG;
}

/** 前方地形的最小離地餘裕（呎） */
const TERRAIN_CLEARANCE_FT = 700;
/** 檢查前方地形的時間點（秒）：直線與以目前坡度轉彎兩條路徑 */
const TERRAIN_LOOK_SEC = [8, 16, 24, 32, 40] as const;

/** 飛越前方地形所需的最低高度（呎，平均海平面） */
function terrainFloorFt(input: FlightTargetInput): number {
  const { telemetry: t, x, z } = input;
  const v = Math.max(30, t.airspeedKnots * KT_TO_MS);
  const omega = turnRateDps(t);
  let highest = 0;
  for (const rate of omega === 0 ? [0] : [0, omega]) {
    let px = x;
    let pz = z;
    let hdg = t.headingDeg;
    let last = 0;
    for (const sec of TERRAIN_LOOK_SEC) {
      const dt = sec - last;
      last = sec;
      hdg += rate * dt;
      px += Math.sin(hdg * DEG) * v * dt;
      pz -= Math.cos(hdg * DEG) * v * dt;
      highest = Math.max(highest, sampleTerrainHeight(px, pz));
    }
  }
  return highest <= 0 ? 0 : highest / M_PER_FT + TERRAIN_CLEARANCE_FT;
}

/** 由高度差決定航跡角：約 12 秒內修正到目標高度，並限制爬升與下降角 */
function gammaForAltitude(input: FlightTargetInput, targetFt: number, speedKt: number): number {
  const { telemetry: t, config } = input;
  const v = Math.max(30, t.airspeedKnots * KT_TO_MS);
  const wanted = ((targetFt - t.altitudeFeet) * M_PER_FT) / (v * 12) / DEG;
  // 爬升角不超過剩餘推力所及；空速不足時保留一半推力用於加速
  const available = climbGammaDeg(config, {
    iasKt: t.airspeedKnots,
    altitudeFt: t.altitudeFeet,
    flaps: t.flaps,
    gearProgress: t.gearProgress,
    bankDeg: t.rollDeg,
  });
  const share = clamp(0.8 - (speedKt - t.airspeedKnots) * 0.015, 0.35, 0.8);
  // 超速時先減速再下降：下降角太大會讓空速減不下來
  const steepest = t.airspeedKnots > speedKt + 15 ? -2 : -4;
  return clamp(wanted, steepest, clamp(available * share, 1, 9));
}

/** 落地跑道端：指定或偵測到的進場跑道優先，否則選五邊導入點較近的一端 */
function pickLandingEnd(input: FlightTargetInput, airportId: string | null): RunwayEnd | null {
  const { landingEnd, approach, airports, x, z } = input;
  if (landingEnd && (!airportId || landingEnd.airportId === airportId)) return landingEnd;
  if (approach && (!airportId || approach.end.airportId === airportId)) return approach.end;
  const airport = airportId ? airports.find((a) => a.id === airportId) : undefined;
  if (!airport) return null;
  const [a, b] = runwayEnds(airport);
  const gate = (end: RunwayEnd) => {
    const f = centerlinePoint(end, 6000);
    return Math.hypot(f.x - x, f.z - z);
  };
  return gate(a) <= gate(b) ? a : b;
}

/** 跑道延長線上、跑道頭外 distM 公尺的點 */
function centerlinePoint(end: RunwayEnd, distM: number): { x: number; z: number } {
  const h = end.headingDeg * DEG;
  return { x: end.thresholdX - Math.sin(h) * distM, z: end.thresholdZ + Math.cos(h) * distM };
}

/** 下滑道在距跑道頭 distM 公尺處的高度（公尺，平均海平面） */
function glideHeightM(end: RunwayEnd, distM: number): number {
  return end.elevationM + (Math.max(0, distM) + AIM_POINT_M) * Math.tan(end.glideDeg * DEG);
}

/** 拉平時的預看時間（秒）：補償反應時間與機體抬頭的延遲 */
const FLARE_LEAD_SEC = 1.6;

/** 拉平：依機型起始高度，讓下沉率隨高度遞減到約 150 fpm 接地 */
export function flareSinkFpm(aglFt: number, flareStartFt: number, approachSinkFpm: number): number {
  const touchdown = 150;
  return touchdown + (Math.max(touchdown, approachSinkFpm) - touchdown) * clamp(aglFt / flareStartFt, 0, 1);
}

function runwayTargets(input: FlightTargetInput, end: RunwayEnd, label: string): FlightTargets {
  const { telemetry: t, guideSpeeds, x, z } = input;
  const altM = t.altitudeFeet * M_PER_FT;
  const g = approachGeometry(end, x, z, altM);
  const out = -g.along;
  const hdgOff = Math.abs(headingDiff(t.headingDeg, end.headingDeg));
  const base = {
    label,
    runwayEnd: end,
    approach: g,
    flaps: null as FlapSetting | null,
    gearDown: null as boolean | null,
    throttle: null,
  };

  // 走廊：在五邊延長線約 ±19° 的楔形範圍內，且大致朝向跑道（含由基線轉入五邊）
  const corridor = out < 18_000 && g.along < end.lengthM && Math.abs(g.cross) < Math.max(1600, 0.35 * out) && hdgOff < 100;
  if (corridor) {
    const plan = approachPlan(Math.max(0, out), guideSpeeds);
    const flaps = Math.max(plan.flaps, t.flaps) as FlapSetting;
    const speedKt = Math.min(plan.speedKt, t.flaps === 0 ? plan.speedKt : configSpeedKt(t.flaps, guideSpeeds));
    const flare = t.aglFeet < guideSpeeds.flareStartFt && out < 600;

    // 橫向：偏離越大，切入角越大（最多 45°），接近中心線時漸減
    const intercept = clamp(-g.cross * 0.06, -45, 45);
    const headingDeg = headingForTrack(normalizeHeading(end.headingDeg + intercept), t);
    const maxBank = t.aglFeet < 100 ? 5 : t.aglFeet < 300 ? 10 : hdgOff > 30 ? COACH_BANK_DEG : APPROACH_BANK_DEG;
    // 以目前坡度預估稍後的航向，提早改平，避免左右來回修正（廣體機滾轉反應較慢，影響更明顯）
    const aheadDeg = turnRateDps(t) * TURN_LEAD_SEC;
    const bankDeg = clamp((headingDiff(t.headingDeg, headingDeg) - aheadDeg) * 1.5, -maxBank, maxBank);

    // 縱向：沿 3° 下滑道；偏低時先平飛等待下滑道，偏高時加大下降角
    const v = Math.max(30, t.airspeedKnots * KT_TO_MS);
    let gammaDeg: number;
    if (flare) {
      const approachSink = v * Math.sin(end.glideDeg * DEG) * 60 * PHYSICS_CONSTANTS.metersToFeet;
      const aheadFt = t.aglFeet + (t.verticalSpeedFpm / 60) * FLARE_LEAD_SEC;
      const sink = flareSinkFpm(aheadFt, guideSpeeds.flareStartFt, approachSink);
      gammaDeg = -Math.asin(clamp((sink / 60) * M_PER_FT / v, 0, 0.2)) / DEG;
    } else {
      const errM = altM - glideHeightM(end, out);
      gammaDeg = clamp(-end.glideDeg - errM / (v * 9) / DEG, t.aglFeet < 500 ? -4.2 : -5.5, 0);
      // 還沒對正前不提早下降到低於 1,000 呎
      if (Math.abs(g.cross) > 900 && t.aglFeet < 1000) gammaDeg = Math.max(gammaDeg, 0);
    }
    return {
      ...base,
      mode: flare ? 'flare' : 'approach',
      headingDeg,
      bankDeg,
      altitudeFt: Math.round(glideHeightM(end, out) / M_PER_FT),
      gammaDeg,
      speedKt,
      flaps,
      gearDown: plan.gearDown || t.gearDeployed,
      distanceM: g.distanceM,
      fix: null,
    };
  }

  // 走廊外：以向量場導引到五邊，不必追著固定點打轉。
  // 離跑道夠遠時直接切向中心線（偏離大時以 90° 切入）；太近或已過跑道時，先沿平行跑道的
  // 下風邊飛離，拉開足夠的直線段後再轉回。
  const r = turnRadiusM(patternSpeedKt(guideSpeeds));
  const minOutM = Math.max(5500, 3500 + 2 * r);
  let trackDeg: number;
  if (out > minOutM) {
    trackDeg = end.headingDeg - clamp(g.cross / (1.6 * r), -1, 1) * 90;
  } else {
    // 下風邊在目前所在的一側，離中心線約兩個轉彎半徑
    const relative = headingDiff(end.headingDeg, t.headingDeg);
    const side = Math.abs(g.cross) > 0.4 * r ? Math.sign(g.cross) : relative >= 0 ? 1 : -1;
    trackDeg = end.headingDeg + 180 + clamp((g.cross - side * 2.2 * r) / (1.5 * r), -1, 1) * 60;
  }
  const headingDeg = headingForTrack(normalizeHeading(trackDeg), t);
  const gate = centerlinePoint(end, minOutM);
  const altitudeM = Math.max(glideHeightM(end, minOutM), end.elevationM + 300);
  const altitudeFt = Math.round(altitudeM / M_PER_FT / 100) * 100;
  const distanceM = Math.hypot(gate.x - x, gate.z - z);
  const speedKt = Math.min(guideSpeeds.cruiseKt, patternSpeedKt(guideSpeeds) + Math.max(0, (distanceM - 5000) / 1000) * DECEL_KT_PER_KM);
  return {
    ...base,
    label: `${label}五邊`,
    mode: 'intercept',
    headingDeg,
    bankDeg: bankFor(headingDiff(t.headingDeg, headingDeg)),
    altitudeFt,
    gammaDeg: gammaForAltitude(input, altitudeFt, speedKt),
    speedKt: Math.round(speedKt / 5) * 5,
    flaps: speedKt <= patternSpeedKt(guideSpeeds) + 5 ? 1 : null,
    distanceM,
    fix: { x: gate.x, z: gate.z, altitudeM },
  };
}

/** 減速距離：約每公里 5 節（慢車平飛減速的保守值，由物理模擬推得） */
const DECEL_KT_PER_KM = 5;

/** 飛向某點的航向與坡度；目標落在轉彎圈內時先直飛拉開距離，避免繞著目標打轉 */
function steerTo(input: FlightTargetInput, tx: number, tz: number, radiusM: number): { headingDeg: number; bankDeg: number } {
  const { telemetry: t, x, z } = input;
  const dist = Math.hypot(tx - x, tz - z);
  const track = bearingTo(x, z, tx, tz);
  const off = headingDiff(t.headingDeg, track);
  if (dist < 2 * radiusM && Math.abs(off) > 90) return { headingDeg: t.headingDeg, bankDeg: 0 };
  const headingDeg = headingForTrack(track, t);
  return { headingDeg, bankDeg: bankFor(headingDiff(t.headingDeg, headingDeg)) };
}

function bankFor(headingErrorDeg: number, maxBank = COACH_BANK_DEG): number {
  return clamp(headingErrorDeg * 1.1, -maxBank, maxBank);
}

function orbitTargets(input: FlightTargetInput, goal: MissionFlightGoal, guidance: MissionGuidance): FlightTargets {
  const { telemetry: t, guideSpeeds, x, z } = input;
  const speedKt = goal.speedKt ?? patternSpeedKt(guideSpeeds);
  const ring = goal.orbit!;
  const v = Math.max(30, t.airspeedKnots * KT_TO_MS);
  // 環繞半徑：以約 22° 坡度可維持的半徑，限制在環帶內側留 15% 餘裕
  const margin = (ring.maxRadiusM - ring.minRadiusM) * 0.15;
  const radius = clamp(turnRadiusM(speedKt, 22), ring.minRadiusM + margin, ring.maxRadiusM - margin);
  const altitudeFt = goal.targetFt ?? t.altitudeFeet;
  const common = {
    mode: 'orbit' as const,
    label: guidance.label,
    altitudeFt,
    gammaDeg: gammaForAltitude(input, altitudeFt, speedKt),
    speedKt,
    throttle: null,
    flaps: speedKt <= patternSpeedKt(guideSpeeds) + 5 ? (1 as FlapSetting) : null,
    gearDown: null,
    distanceM: guidance.distanceM,
    runwayEnd: null,
    approach: null,
    fix: { x: guidance.x, z: guidance.z, altitudeM: altitudeFt * M_PER_FT },
  };
  // 繞行方向：目標目前在左側就向左繞，在右側就向右繞
  const dir = guidance.relativeBearingDeg >= 0 ? 1 : -1;
  const dist = Math.hypot(guidance.x - x, guidance.z - z);
  // 切線航向：由目標方位偏 90°，再依徑向誤差向內或向外修正
  const radialErr = dist - radius;
  const inward = clamp((radialErr / radius) * 90, -45, 90);
  const track = normalizeHeading(guidance.bearingDeg - dir * (90 - inward));
  const headingDeg = headingForTrack(track, t);
  const inRing = Math.abs(radialErr) < radius * 0.5;
  const feedForward = inRing ? (dir * Math.atan((v * v) / (G * radius))) / DEG : 0;
  const bankDeg = clamp(feedForward + headingDiff(t.headingDeg, headingDeg) * 0.9, -30, 30);
  return { ...common, headingDeg, bankDeg };
}

function missionTargets(input: FlightTargetInput, goal: MissionFlightGoal): FlightTargets | null {
  const { telemetry: t, guideSpeeds, missionGuidance } = input;
  if (goal.kind === 'land') {
    const end = pickLandingEnd(input, goal.airportId);
    return end ? runwayTargets(input, end, `${end.airportName}跑道 ${end.runway}`) : null;
  }
  if (goal.kind === 'orbit' && goal.orbit && missionGuidance) return orbitTargets(input, goal, missionGuidance);

  const altitudeFt = goal.targetFt ?? Math.round(t.altitudeFeet / 100) * 100;
  let speed = goal.speedKt ?? guideSpeeds.cruiseKt;
  let lateral: { headingDeg: number; bankDeg: number };
  let distanceM: number | null = null;
  let fix: FlightTargets['fix'] = null;
  if (missionGuidance) {
    distanceM = missionGuidance.distanceM;
    // 前往較慢的航點時，依距離提早減速
    speed = Math.min(guideSpeeds.cruiseKt, speed + Math.max(0, (distanceM - missionGuidance.radiusM - 1500) / 1000) * DECEL_KT_PER_KM);
    lateral = steerTo(input, missionGuidance.x, missionGuidance.z, turnRadiusM(speed));
    fix = { x: missionGuidance.x, z: missionGuidance.z, altitudeM: altitudeFt * M_PER_FT };
  } else {
    const headingDeg = headingForTrack(goal.headingDeg, t);
    lateral = { headingDeg: goal.headingDeg, bankDeg: bankFor(headingDiff(t.headingDeg, goal.headingRequired ? goal.headingDeg : headingDeg)) };
  }
  // 航點指定的降落組態等減速到位再使用，之前依目前目標速度決定襟翼
  const slowed = goal.speedKt === null || speed <= goal.speedKt + 10;
  const flapsForSpeed: FlapSetting = speed <= patternSpeedKt(guideSpeeds) + 5 ? 1 : 0;
  return {
    mode: 'enroute',
    label: goal.label,
    ...lateral,
    altitudeFt,
    gammaDeg: gammaForAltitude(input, altitudeFt, speed),
    speedKt: Math.round(speed / 5) * 5,
    throttle: null,
    flaps: slowed && goal.flaps !== null ? goal.flaps : flapsForSpeed,
    gearDown: slowed && goal.gearDown !== null ? goal.gearDown : goal.gearDown ? null : false,
    distanceM,
    runwayEnd: null,
    approach: null,
    fix,
  };
}

const NO_TARGET: FlightTargets = {
  mode: 'free',
  label: null,
  headingDeg: null,
  bankDeg: 0,
  altitudeFt: null,
  gammaDeg: null,
  speedKt: null,
  throttle: null,
  flaps: null,
  gearDown: null,
  distanceM: null,
  runwayEnd: null,
  approach: null,
  fix: null,
};

function rawTargets(input: FlightTargetInput): FlightTargets {
  const { telemetry: t, guideSpeeds, missionGoal, landingEnd, approach, navTarget, phase } = input;
  if (missionGoal) {
    const m = missionTargets(input, missionGoal);
    if (m) return m;
  }
  const end = landingEnd ?? approach?.end ?? null;
  if (end && !t.onGround) return runwayTargets(input, end, `${end.airportName}跑道 ${end.runway}`);
  if (navTarget) {
    const altitudeFt = 3000;
    return {
      ...NO_TARGET,
      mode: 'enroute',
      label: navTarget.label,
      ...steerTo(input, navTarget.x, navTarget.z, turnRadiusM(guideSpeeds.cruiseKt)),
      altitudeFt,
      gammaDeg: gammaForAltitude(input, altitudeFt, guideSpeeds.cruiseKt),
      speedKt: guideSpeeds.cruiseKt,
      flaps: 0,
      gearDown: false,
      distanceM: Math.hypot(navTarget.x - input.x, navTarget.z - input.z),
      fix: { x: navTarget.x, z: navTarget.z, altitudeM: altitudeFt * M_PER_FT },
    };
  }
  if (phase === 'climb') {
    // 自由飛行起飛後：爬升到 3,000 呎，不指定航向
    return {
      ...NO_TARGET,
      altitudeFt: Math.max(3000, Math.round(t.altitudeFeet / 1000) * 1000),
      gammaDeg: gammaForAltitude(input, Math.max(3000, t.altitudeFeet + 500), guideSpeeds.cruiseKt),
      speedKt: guideSpeeds.cruiseKt,
      flaps: 0,
      gearDown: false,
    };
  }
  return NO_TARGET;
}

/** 計算目前的飛行目標 */
export function computeFlightTargets(input: FlightTargetInput): FlightTargets {
  const { telemetry: t, guideSpeeds, config, phase } = input;
  if (t.onGround) {
    // 剛接地或彈跳後，階段可能還停在進場或爬升，也視為落地滾行，避免閃過起飛提示
    const groundPhase = phase === 'parked' || phase === 'taxi' || phase === 'takeoffRoll';
    const landed = !groundPhase || (phase !== 'takeoffRoll' && input.hasFlown);
    const heading = input.missionGoal && !landed ? input.missionGoal.headingDeg : null;
    return landed
      ? { ...NO_TARGET, mode: 'rollout', throttle: 0, gearDown: true }
      : {
          ...NO_TARGET,
          mode: 'takeoff',
          headingDeg: heading,
          speedKt: guideSpeeds.vr,
          throttle: 1,
          flaps: Math.max(1, t.flaps) as FlapSetting,
          gearDown: true,
        };
  }

  let targets = rawTargets(input);
  if (targets.mode === 'free' && targets.gammaDeg === null) return targets;

  // 離地後先直線爬升並加速；400 呎以上才轉向，進場與拉平不受此限
  const landing = targets.mode === 'approach' || targets.mode === 'flare';
  // 飄過跑道後重飛時，階段仍是進場，因此低於 GO_AROUND_AGL_FT 也先直線爬升，避免貼地轉彎
  const lowAfterMiss = t.aglFeet < GO_AROUND_AGL_FT;
  if (!landing && ((phase === 'climb' && t.aglFeet < STRAIGHT_CLIMB_AGL_FT) || lowAfterMiss)) {
    targets = {
      ...targets,
      mode: targets.mode === 'free' ? 'free' : 'climbOut',
      headingDeg: input.missionGoal?.headingDeg ?? targets.headingDeg,
      bankDeg: 0,
      gammaDeg: Math.max(targets.gammaDeg ?? 0, 4),
      gearDown: false,
      flaps: t.flaps,
    };
  }

  // 前方地形：不足餘裕時先爬升
  if (!landing) {
    const floorFt = terrainFloorFt(input);
    if (floorFt > 0 && floorFt > (targets.altitudeFt ?? t.altitudeFeet)) {
      const speed = targets.speedKt ?? guideSpeeds.cruiseKt;
      const altitudeFt = Math.ceil(floorFt / 100) * 100;
      targets = { ...targets, altitudeFt, gammaDeg: Math.max(targets.gammaDeg ?? 0, gammaForAltitude(input, altitudeFt, speed)) };
    }
  }

  // 目前襟翼段的速度上限：收襟翼前不要加速超過限速
  let speedKt = targets.speedKt ?? guideSpeeds.cruiseKt;
  if (t.flaps > 0) speedKt = Math.min(speedKt, configSpeedKt(t.flaps, guideSpeeds));

  // 收襟翼需要足夠高度與速度
  let flaps = targets.flaps;
  if (flaps !== null && flaps < t.flaps && !landing) {
    const fastEnough = t.airspeedKnots >= configSpeedKt(t.flaps, guideSpeeds) - 8;
    if (t.aglFeet < CLEAN_UP_AGL_FT || !fastEnough) flaps = t.flaps;
  }

  // 油門：配平油門加上空速誤差修正；拉平時收到慢車
  const gamma = targets.gammaDeg ?? 0;
  let throttle: number;
  if (targets.mode === 'flare') {
    throttle = t.aglFeet <= guideSpeeds.flareStartFt * 0.8 ? 0 : t.throttlePct / 100;
  } else if (targets.mode === 'climbOut' || (!landing && lowAfterMiss) || (phase === 'climb' && t.aglFeet < STRAIGHT_CLIMB_AGL_FT)) {
    throttle = 1;
  } else {
    const trim = trimThrottle(
      config,
      { iasKt: speedKt, altitudeFt: t.altitudeFeet, flaps: t.flaps, gearProgress: t.gearProgress, bankDeg: t.rollDeg },
      gamma,
    );
    throttle = clamp(trim + (speedKt - t.airspeedKnots) * 0.015, 0, 1);
  }
  return { ...targets, speedKt, flaps, throttle };
}
