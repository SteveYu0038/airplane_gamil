import * as THREE from 'three';
import { RUNWAY_CONFIG, WORLD_CONFIG, getWorldBounds, isOnRunway, sampleTerrainHeight } from './terrainData';
import { createAtmosphereSample, ISA, sampleAtmosphere } from './atmosphere';
import { A320_CONFIG, type AeroSurfaceConfig, type AircraftConfig } from './aircraftConfig';
import { CALM_WEATHER, createWindState, snapMeanWind, stepWind, type WeatherSettings, type WindState } from './wind';

/**
 * 飛行物理核心（六自由度剛體 + 逐翼面氣動模型）。
 *
 * - 機體座標 = 飛機根節點本地座標（x 右、y 上、z 後，機頭朝 −Z），原點移到重心。
 * - 力在世界座標加總，力矩在機體座標加總；角速度 ω 以機體座標表示：
 *   ω.x > 0 = 抬頭、ω.y > 0 = 機頭向左、ω.z > 0 = 向左滾轉。
 * - 每個翼面依自身的局部風速與攻角計算升力、阻力與力矩，因此穩定性與阻尼自然產生。
 * - 以固定步長積分（FIXED_TIME_STEP），呼叫端傳入較長的 dt 時會自動切成多個固定步。
 *
 * 理論依據：升阻力方程與升力線理論（Anderson《Introduction to Flight》）、
 * 剛體方程（Stevens & Lewis《Aircraft Control and Simulation》）、
 * 操縱面效率（薄翼理論）、地面效應（McCormick《Aerodynamics, Aeronautics, and Flight Mechanics》）。
 */

export type FlapSetting = 0 | 1 | 2 | 3; // 0 = UP, 1 = CONF 1, 2 = CONF 2, 3 = FULL
export type ControlLaw = 'normal' | 'direct';
/** 自動煞車檔位（MAX 為中止起飛用的全力煞車） */
export type AutobrakeMode = 'off' | 'lo' | 'med' | 'max';
export const AUTOBRAKE_MODES: readonly AutobrakeMode[] = ['off', 'lo', 'med', 'max'];
export const AUTOBRAKE_LABELS: Record<AutobrakeMode, string> = { off: 'OFF', lo: 'LO', med: 'MED', max: 'MAX' };

const CONFIG: AircraftConfig = A320_CONFIG;

export const FLAP_LABELS: Record<FlapSetting, string> = {
  0: CONFIG.flapSettings[0].label,
  1: CONFIG.flapSettings[1].label,
  2: CONFIG.flapSettings[2].label,
  3: CONFIG.flapSettings[3].label,
};

export interface FlapAeroProfile {
  /** 襟翼動畫與氣動偏角（度） */
  deflectionDeg: number;
  /** 額外型阻 */
  cdPenalty: number;
}

export const FLAP_PROFILES: Record<FlapSetting, FlapAeroProfile> = {
  0: { deflectionDeg: CONFIG.flapSettings[0].flapDeg, cdPenalty: CONFIG.flapSettings[0].cd0Penalty },
  1: { deflectionDeg: CONFIG.flapSettings[1].flapDeg, cdPenalty: CONFIG.flapSettings[1].cd0Penalty },
  2: { deflectionDeg: CONFIG.flapSettings[2].flapDeg, cdPenalty: CONFIG.flapSettings[2].cd0Penalty },
  3: { deflectionDeg: CONFIG.flapSettings[3].flapDeg, cdPenalty: CONFIG.flapSettings[3].cd0Penalty },
};

export interface FlightControlInput {
  /** +1 增加油門（W），−1 減少油門（S） */
  throttleDelta: number;
  /** +1 拉桿抬頭，−1 推桿低頭 */
  pitch: number;
  /** +1 向右滾轉，−1 向左滾轉 */
  roll: number;
  /** +1 向右偏航，−1 向左偏航 */
  yaw: number;
  /** 按住輪煞（B） */
  brake: boolean;
  /** 油門桿絕對位置（0..1，飛行搖桿油門軸）；有值時取代 throttleDelta */
  throttleSet?: number;
  /** 空中減速板手柄（0..1） */
  speedbrake?: number;
  /** 按住反推力（Q）：僅在地面且油門慢車時展開 */
  reverse?: boolean;
}

export interface FlightTelemetry {
  airspeedKnots: number;
  altitudeFeet: number;
  aglFeet: number;
  /** 油門桿位置（0..100%） */
  throttlePct: number;
  /** 引擎實際轉速 N1%（慢車約 22%，起飛推力 100%） */
  n1Pct: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  /** 擾流板位置（0..1；空中減速板全開為 0.5） */
  spoilerPosition: number;
  /** 滾轉率（度／秒，正值向右） */
  rollRateDps: number;
  aoaDeg: number;
  verticalSpeedFpm: number;
  flaps: FlapSetting;
  gearDeployed: boolean;
  /** 0 = 收起、1 = 放下 */
  gearProgress: number;
  /** 主起落架避震壓縮量（0..1） */
  gearCompression: number;
  /** 最近一次觸地下沉率（fpm，負值），未觸地為 null */
  lastTouchdownFpm: number | null;
  inGroundEffect: boolean;
  onGround: boolean;
  onRunway: boolean;
  isStalling: boolean;
  isBraking: boolean;
  crashed: boolean;
  /** 超過目前組態限速（VMO 或襟翼 VFE） */
  overspeed: boolean;
  /** 墜毀原因 */
  crashReason: string | null;
  /** 機體垂直方向負載因數（g） */
  gLoad: number;
  /** 接近失速的預警（尚未失速） */
  stallWarning: boolean;
  /** 目前飛控律 */
  controlLaw: ControlLaw;
  /** 地速（kt） */
  groundSpeedKnots: number;
  /** 飛機所在位置的水平風：風吹來的方向（度）與風速（kt），含陣風與亂流 */
  windFromDeg: number;
  windSpeedKt: number;
  /** 反推力裝置位置（0 收起、1 全展） */
  reverserPosition: number;
  /** 反推力已展開（位置 ≥ 0.9） */
  reverserDeployed: boolean;
  autobrake: AutobrakeMode;
  /** 自動煞車正在作用 */
  autobrakeActive: boolean;
  /** 實際煞車量（0..1，人工與自動合計） */
  brakeFraction: number;
  /** 機尾觸地 */
  tailStrike: boolean;
  /** 最近一次觸地為重落地 */
  hardLanding: boolean;
}

export interface ControlSurfaceState {
  /** 升降舵偏角（度，正值 = 後緣向下） */
  elevatorDeg: number;
  /** 副翼偏角（度，正值 = 向右滾轉指令；右副翼上偏、左副翼下偏） */
  aileronDeg: number;
  /** 方向舵偏角（度，正值 = 尾翼受力朝 +x，機頭向左） */
  rudderDeg: number;
  /** 擾流板展開量（0..1） */
  spoiler: number;
  /** 襟翼實際偏角（度） */
  flapDeg: number;
  /** 鼻輪轉向角（度，正值 = 向右） */
  noseSteerDeg: number;
}

export interface FlightControlSystemState {
  /** 俯仰積分項（度，等同自動配平量） */
  pitchIntegral: number;
  /** 滾轉積分項（度） */
  rollIntegral: number;
  /** 放手時要保持的坡度（度） */
  bankHoldDeg: number;
  bankHoldActive: boolean;
  /** 攻角保護迴路是否啟動 */
  alphaProtActive: boolean;
  /** 攻角保護積分項（度，升降舵） */
  alphaIntegral: number;
}

/** 墜毀的種類 */
export type CrashCause = 'water' | 'gear' | 'belly' | 'structure' | 'obstacle';

/** 撞擊當下的狀態，供失敗說明使用（墜毀後速度歸零，之後無法再取得） */
export interface CrashInfo {
  cause: CrashCause;
  /** 先觸地的部位（接觸點 id）；觸水時為 null；撞上空中實體時為該實體的名稱 */
  part: string | null;
  sinkRateFpm: number;
  bankDeg: number;
  pitchDeg: number;
  indicatedKt: number;
  gearDown: boolean;
  /** 撞擊前處於失速 */
  stalled: boolean;
}

export interface AircraftPhysicsState {
  /** 所屬機型設定（支援多機型動態切換） */
  config: AircraftConfig;
  /** 重心世界座標（m） */
  position: THREE.Vector3;
  /** 重心世界速度（m/s） */
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** 機體角速度（rad/s）：x 俯仰（抬頭為正）、y 偏航（機頭向左為正）、z 滾轉（向左為正） */
  angularVelocity: THREE.Vector3;
  /** 油門桿（0..1） */
  throttle: number;
  /** 引擎實際輸出（0..1），落後於油門桿 */
  actualThrust: number;
  flaps: FlapSetting;
  gearDeployed: boolean;
  gearProgress: number;
  gearCompression: number;
  /** 保留舊介面：避震壓縮速度（目前由各輪彈簧計算，不再使用） */
  gearCompressionVel: number;
  lastTouchdownFpm: number | null;
  touchdownTimer: number;
  inGroundEffect: boolean;
  /** 任一主輪或鼻輪受力（輪上有重量） */
  onGround: boolean;
  /** 停機煞車（起始時設定，推油門超過 5% 自動釋放） */
  parkingBrake: boolean;
  isStalling: boolean;
  stallWarning: boolean;
  isBraking: boolean;
  crashed: boolean;
  /** 墜毀原因（未墜毀為 null） */
  crashReason: string | null;
  /** 撞擊當下的狀態（未墜毀為 null） */
  crashInfo: CrashInfo | null;
  tailStrike: boolean;
  hardLanding: boolean;
  aoaDeg: number;
  /** 側滑角（度，正值 = 機體相對空氣向右移動） */
  sideslipDeg: number;
  /** 真空速（m/s） */
  trueAirspeed: number;
  /** 指示空速（m/s） */
  indicatedAirspeed: number;
  /** 機體垂直方向負載因數（g） */
  gLoad: number;
  controlLaw: ControlLaw;
  controls: ControlSurfaceState;
  fcs: FlightControlSystemState;
  /** 各翼面氣流分離程度（0 附著、1 完全失速），順序同設定檔 */
  surfaceSeparation: number[];
  /** 各翼面目前的失速目標（遲滯判定用） */
  surfaceStallTarget: number[];
  /** 各接觸點壓縮量（m），順序同設定檔 */
  contactCompression: number[];
  /** 主翼平均升力係數（下洗計算用） */
  wingLiftCoefficient: number;
  /** 模擬累積時間（s） */
  simTime: number;
  /** 天氣設定（風、陣風、亂流） */
  weather: WeatherSettings;
  /** 風場模型內部狀態（含亂數種子，可重現） */
  wind: WindState;
  /** 目前所在位置的世界座標風速（m/s，空氣相對地面） */
  windWorld: THREE.Vector3;
  /** 反推力裝置位置（0..1） */
  reverserPosition: number;
  autobrake: AutobrakeMode;
  autobrakeActive: boolean;
  /** 地面擾流板展開後經過的時間（s，自動煞車延遲用） */
  autobrakeTimer: number;
  /** 實際煞車量（0..1） */
  brakeFraction: number;
  /** 濾波後的地速減速度（m/s²，自動煞車回授用） */
  decelFiltered: number;
  /** 上一步地速（m/s） */
  prevGroundSpeed: number;
}

export const FIXED_TIME_STEP = 1 / 120;

export const PHYSICS_CONSTANTS = {
  /** 單次呼叫可模擬的最長時間（s），避免分頁切回時數值爆炸 */
  maxDeltaTime: 0.05,
  gravity: ISA.gravity,
  mass: CONFIG.mass,
  maxThrust: CONFIG.engines.reduce((sum, e) => sum + e.maxStaticThrust, 0),
  gearHeight: CONFIG.gearHeight,
  bellyHeight: CONFIG.bellyHeight,
  /** 駕駛眼位（根物件座標） */
  pilotEye: CONFIG.pilotEye,
  wingArea: CONFIG.reference.wingArea,
  groundEffectHeightMeters: CONFIG.reference.span,
  msToKnots: 1.943844,
  metersToFeet: 3.28084,
  /** 數值安全上限（m/s），正常飛行不會觸及 */
  safetySpeedLimit: 400,
  /** 世界水平邊界：距地形資料邊緣的內縮距離（m）；邊界本身取 getWorldBounds()（北台灣 + 附加區域的外接矩形） */
  worldBoundaryInset: 200,
} as const;

// ---------------------------------------------------------------------------
// 由設定檔預先計算的翼面與接觸點資料（支援多機型快取）
// ---------------------------------------------------------------------------

interface SurfaceRuntime {
  cfg: AeroSurfaceConfig;
  /** 相對重心位置（機體座標） */
  r: THREE.Vector3;
  /** 弦向（朝前）、法向、翼展（俯仰軸 = f × n） */
  f: THREE.Vector3;
  n: THREE.Vector3;
  pitchAxis: THREE.Vector3;
  /** 2D 翼型升力斜率經後掠修正（每弧度） */
  sectionSlope: number;
  zeroLiftAlpha: number;
  stallAlpha: number;
  negStallAlpha: number;
  /** 操縱面效率 τ（薄翼理論） */
  controlTau: number;
  flapTau: number;
}

interface ContactRuntime {
  index: number;
  kind: AircraftConfig['contacts'][number]['kind'];
  r: THREE.Vector3;
  stiffness: number;
  damping: number;
  travel: number;
  braked: boolean;
  steerable: boolean;
}

export interface CompiledAircraftProfile {
  config: AircraftConfig;
  cg: THREE.Vector3;
  rootOffsetFromCg: THREE.Vector3;
  surfaces: SurfaceRuntime[];
  contacts: ContactRuntime[];
  inertia: THREE.Vector3;
  mass: number;
  weight: number;
  wingSurfaceIndices: number[];
  wingAspectRatio: number;
  parkedCgHeight: number;
  tailStrikePitchDeg: number;
  rotationPitchLimitDeg: number;
  maxThrust: number;
}

const DEG = Math.PI / 180;
/** 平板正向力係數（大攻角失速後區段）【根據一般理解約 2.0，需驗證】 */
const FLAT_PLATE_CN = 1.98;
/** 失速遲滯（rad）：需降到失速攻角減此值才恢復附著 */
const STALL_HYSTERESIS = 3 * DEG;
/** 氣流分離與重新附著的時間常數（s）【調校】 */
const SEPARATION_TAU = 0.25;
/** 大偏角操縱面效率修正（薄翼理論在大偏角高估）【調校】 */
const CONTROL_EFFECTIVENESS = 0.6;
const FLAP_EFFECTIVENESS = 0.5;
/** 失速攻角隨操縱面偏轉的增量比例（CLmax 增量小於 CL0 增量）【調校】 */
const STALL_SHIFT_FROM_CONTROL = 0.6;
/** 攻角保護迴路待命時，積分項追蹤配平舵量的時間常數（秒） */
const ALPHA_TRIM_FOLLOW_SEC = 1.5;

/** 薄翼理論操縱面效率：θf = acos(2cf − 1)，τ = 1 − (θf − sin θf) / π */
function thinAirfoilFlapTau(chordFraction: number): number {
  if (chordFraction <= 0) return 0;
  const thetaF = Math.acos(2 * chordFraction - 1);
  return 1 - (thetaF - Math.sin(thetaF)) / Math.PI;
}

function mainStaticCompression(contacts: readonly ContactRuntime[], weight: number): number {
  const nose = contacts.find((c) => c.kind === 'nose');
  const mains = contacts.filter((c) => c.kind === 'main');
  if (!nose || mains.length === 0) return 0.2;
  const mainZ = mains[0].r.z;
  const noseFraction = mainZ / (mainZ - nose.r.z);
  return (weight * (1 - noseFraction)) / mains.length / mains[0].stiffness;
}

function computeParkedCgHeight(contacts: readonly ContactRuntime[], weight: number): number {
  const mainContact = contacts.find((c) => c.kind === 'main');
  return -(mainContact ? mainContact.r.y : -3) - mainStaticCompression(contacts, weight);
}

function computeTailStrikePitchDeg(contacts: readonly ContactRuntime[], weight: number): number {
  const main = contacts.find((c) => c.kind === 'main');
  if (!main) return 10;
  const compression = mainStaticCompression(contacts, weight);
  let minDeg = 90;
  for (const c of contacts) {
    if (c.kind !== 'tail') continue;
    const dz = c.r.z - main.r.z;
    const dy = c.r.y - main.r.y - compression;
    if (dz > 0.1) minDeg = Math.min(minDeg, Math.atan2(dy, dz) / DEG);
  }
  return minDeg;
}

const PROFILE_CACHE = new WeakMap<AircraftConfig, CompiledAircraftProfile>();

export function getAircraftProfile(config: AircraftConfig = CONFIG): CompiledAircraftProfile {
  const cached = PROFILE_CACHE.get(config);
  if (cached) return cached;

  const cg = new THREE.Vector3(...config.cg);
  const rootOffsetFromCg = new THREE.Vector3().copy(cg).multiplyScalar(-1);
  const xAxis = new THREE.Vector3(1, 0, 0);
  const zAxis = new THREE.Vector3(0, 0, 1);

  const surfaces: SurfaceRuntime[] = config.surfaces.map((cfg) => {
    const r = new THREE.Vector3(...cfg.position).sub(cg);
    const f = new THREE.Vector3(0, 0, -1);
    const n = cfg.vertical ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    if (!cfg.vertical && cfg.incidenceDeg !== 0) {
      const qi = new THREE.Quaternion().setFromAxisAngle(xAxis, cfg.incidenceDeg * DEG);
      f.applyQuaternion(qi);
      n.applyQuaternion(qi);
    }
    if (!cfg.vertical && cfg.dihedralDeg !== 0) {
      const side = Math.sign(cfg.position[0]) || 1;
      const qd = new THREE.Quaternion().setFromAxisAngle(zAxis, side * cfg.dihedralDeg * DEG);
      f.applyQuaternion(qd);
      n.applyQuaternion(qd);
    }
    const pitchAxis = new THREE.Vector3().crossVectors(f, n).normalize();
    const sectionSlope = 2 * Math.PI * 0.95 * Math.cos(cfg.sweepDeg * DEG);
    return {
      cfg,
      r,
      f,
      n,
      pitchAxis,
      sectionSlope,
      zeroLiftAlpha: cfg.zeroLiftAlphaDeg * DEG,
      stallAlpha: cfg.stallAlphaDeg * DEG,
      negStallAlpha: cfg.negStallAlphaDeg * DEG,
      controlTau: thinAirfoilFlapTau(cfg.controlChordFraction),
      flapTau: thinAirfoilFlapTau(0.3),
    };
  });

  const contacts: ContactRuntime[] = config.contacts.map((c, index) => ({
    index,
    kind: c.kind,
    r: new THREE.Vector3(...c.position).sub(cg),
    stiffness: c.stiffness,
    damping: c.damping,
    travel: c.travel,
    braked: c.braked,
    steerable: c.steerable,
  }));

  const inertia = new THREE.Vector3(...config.inertia);
  const mass = config.mass;
  const weight = mass * ISA.gravity;
  const wingSurfaceIndices = surfaces.map((s, i) => (s.cfg.isWing ? i : -1)).filter((i) => i >= 0);
  const wingAspectRatio = config.reference.span ** 2 / config.reference.wingArea;
  const parkedCgHeight = computeParkedCgHeight(contacts, weight);
  const tailStrikePitchDeg = computeTailStrikePitchDeg(contacts, weight);
  const rotationPitchLimitDeg = tailStrikePitchDeg - 2.5;
  const maxThrust = config.engines.reduce((sum, e) => sum + e.maxStaticThrust, 0);

  const profile: CompiledAircraftProfile = {
    config,
    cg,
    rootOffsetFromCg,
    surfaces,
    contacts,
    inertia,
    mass,
    weight,
    wingSurfaceIndices,
    wingAspectRatio,
    parkedCgHeight,
    tailStrikePitchDeg,
    rotationPitchLimitDeg,
    maxThrust,
  };
  PROFILE_CACHE.set(config, profile);
  return profile;
}

export function getFlapLabel(config: AircraftConfig, flaps: FlapSetting): string {
  return config.flapSettings[flaps]?.label ?? FLAP_LABELS[flaps];
}

const DEFAULT_PROFILE = getAircraftProfile(CONFIG);

/** 根節點相對重心的位置（機體座標），供渲染同步與相容匯出使用 */
export const ROOT_OFFSET_FROM_CG = DEFAULT_PROFILE.rootOffsetFromCg;

// ---------------------------------------------------------------------------
// 暫存物件（每步零配置）
// ---------------------------------------------------------------------------
const _qInv = new THREE.Quaternion();
const _vBodyAir = new THREE.Vector3();
const _vLocal = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
const _forceBody = new THREE.Vector3();
const _momentBody = new THREE.Vector3();
const _forceWorld = new THREE.Vector3();
const _aeroPropForceWorld = new THREE.Vector3();
const _surfForce = new THREE.Vector3();
const _liftDir = new THREE.Vector3();
const _dragDir = new THREE.Vector3();
const _pointWorld = new THREE.Vector3();
const _pointVel = new THREE.Vector3();
const _rWorld = new THREE.Vector3();
const _omegaWorld = new THREE.Vector3();
const _fwdWorld = new THREE.Vector3();
const _rightWorld = new THREE.Vector3();
const _upWorld = new THREE.Vector3();
const _rollDir = new THREE.Vector3();
const _sideDir = new THREE.Vector3();
const _contactForce = new THREE.Vector3();
const _Iw = new THREE.Vector3();
const _gyro = new THREE.Vector3();
const _omegaDot = new THREE.Vector3();
const _dq = new THREE.Quaternion();
const _atmo = createAtmosphereSample();

// ---------------------------------------------------------------------------
// 初始化與指令
// ---------------------------------------------------------------------------

/** 抬輪保護俯仰上限（度）：機尾觸地角減 2.5° 裕度【調校】（預設 A320 相容匯出） */
export const TAIL_STRIKE_PITCH_DEG = DEFAULT_PROFILE.tailStrikePitchDeg;
export const ROTATION_PITCH_LIMIT_DEG = DEFAULT_PROFILE.rotationPitchLimitDeg;

/**
 * 建立停在跑道南端、機頭朝北（−Z）、CONF 1、起落架放下的初始狀態。
 */
export function createInitialAircraftState(config: AircraftConfig = CONFIG): AircraftPhysicsState {
  const profile = getAircraftProfile(config);
  const groundY = sampleTerrainHeight(RUNWAY_CONFIG.centerX, RUNWAY_CONFIG.spawnZ);
  return {
    config,
    position: new THREE.Vector3(RUNWAY_CONFIG.centerX, groundY + profile.parkedCgHeight, RUNWAY_CONFIG.spawnZ),
    velocity: new THREE.Vector3(0, 0, 0),
    quaternion: new THREE.Quaternion(),
    angularVelocity: new THREE.Vector3(0, 0, 0),
    throttle: 0,
    actualThrust: 0,
    flaps: 1,
    gearDeployed: true,
    gearProgress: 1,
    gearCompression: 0,
    gearCompressionVel: 0,
    lastTouchdownFpm: null,
    touchdownTimer: 0,
    inGroundEffect: true,
    onGround: true,
    parkingBrake: true,
    isStalling: false,
    stallWarning: false,
    isBraking: false,
    crashed: false,
    crashReason: null,
    crashInfo: null,
    tailStrike: false,
    hardLanding: false,
    aoaDeg: 0,
    sideslipDeg: 0,
    trueAirspeed: 0,
    indicatedAirspeed: 0,
    gLoad: 1,
    controlLaw: 'normal',
    controls: {
      elevatorDeg: 0,
      aileronDeg: 0,
      rudderDeg: 0,
      spoiler: 0,
      flapDeg: config.flapSettings[1].flapDeg,
      noseSteerDeg: 0,
    },
    fcs: { pitchIntegral: 0, rollIntegral: 0, bankHoldDeg: 0, bankHoldActive: false, alphaProtActive: false, alphaIntegral: 0 },
    surfaceSeparation: profile.surfaces.map(() => 0),
    surfaceStallTarget: profile.surfaces.map(() => 0),
    contactCompression: profile.contacts.map(() => 0),
    wingLiftCoefficient: 0,
    simTime: 0,
    weather: { ...CALM_WEATHER },
    wind: createWindState(),
    windWorld: new THREE.Vector3(),
    reverserPosition: 0,
    autobrake: 'off',
    autobrakeActive: false,
    autobrakeTimer: 0,
    brakeFraction: 0,
    decelFiltered: 0,
    prevGroundSpeed: 0,
  };
}

/**
 * 套用天氣設定（保留風場亂數狀態，讓同一次飛行可重現）。
 * 預設平均風以約 8 秒過渡；`immediate` 為 true 時立即生效（重置飛機、測試用）。
 */
export function setWeather(state: AircraftPhysicsState, weather: WeatherSettings, immediate = false): void {
  state.weather = { ...weather };
  if (immediate) snapMeanWind(state.wind, state.weather);
}

/** 循環切換自動煞車：OFF → LO → MED → MAX → OFF；作用中切換會立即改用新檔位 */
export function cycleAutobrake(state: AircraftPhysicsState): AutobrakeMode {
  const i = AUTOBRAKE_MODES.indexOf(state.autobrake);
  state.autobrake = AUTOBRAKE_MODES[(i + 1) % AUTOBRAKE_MODES.length];
  if (state.autobrake === 'off') state.autobrakeActive = false;
  return state.autobrake;
}


/** 循環切換襟翼：0 → 1 → 2 → FULL → 0 */
export function cycleFlaps(state: AircraftPhysicsState): FlapSetting {
  state.flaps = ((state.flaps + 1) % 4) as FlapSetting;
  return state.flaps;
}

/** 襟翼往下（+1）或往上（−1）一段 */
export function stepFlaps(state: AircraftPhysicsState, direction: 1 | -1): FlapSetting {
  state.flaps = Math.min(3, Math.max(0, state.flaps + direction)) as FlapSetting;
  return state.flaps;
}

/** 切換起落架（地面上輪上有重量時禁止收起） */
export function toggleLandingGear(state: AircraftPhysicsState): boolean {
  if (state.onGround && state.gearDeployed) {
    return state.gearDeployed;
  }
  state.gearDeployed = !state.gearDeployed;
  return state.gearDeployed;
}

export function setControlLaw(state: AircraftPhysicsState, law: ControlLaw): void {
  state.controlLaw = law;
  state.fcs.pitchIntegral = -state.controls.elevatorDeg;
  state.fcs.rollIntegral = 0;
  state.fcs.bankHoldActive = false;
}

// ---------------------------------------------------------------------------
// 姿態工具
// ---------------------------------------------------------------------------

/** 俯仰角與坡度（弧度）：坡度正值 = 右翼向下 */
function attitudeAngles(q: THREE.Quaternion): { pitch: number; bank: number } {
  _fwdWorld.set(0, 0, -1).applyQuaternion(q);
  _rightWorld.set(1, 0, 0).applyQuaternion(q);
  _upWorld.set(0, 1, 0).applyQuaternion(q);
  const pitch = Math.asin(THREE.MathUtils.clamp(_fwdWorld.y, -1, 1));
  const bank = Math.atan2(-_rightWorld.y, _upWorld.y);
  return { pitch, bank };
}

function moveToward(current: number, target: number, maxStep: number): number {
  if (target > current) return Math.min(target, current + maxStep);
  return Math.max(target, current - maxStep);
}

// ---------------------------------------------------------------------------
// 飛控律
// ---------------------------------------------------------------------------

/**
 * 擬真飛控（客機式，參考 Airbus 正常律的公開描述，數值需以 FCOM 驗證）：
 * - 俯仰：桿量 = 負載因數增量指令，放手保持航跡，含坡度補償（至 33°）、攻角保護、俯仰姿態保護。
 * - 滾轉：桿量 = 滾轉率指令（最大 15°/s），放手保持坡度（超過 33° 自動回到 33°），坡度上限 67°。
 * - 偏航：轉彎協調與偏航阻尼，踏板疊加方向舵指令。
 * 地面上俯仰與滾轉採直接律。
 */
function computeControlCommands(
  state: AircraftPhysicsState,
  input: FlightControlInput,
  dt: number,
  profile: CompiledAircraftProfile
): { elevator: number; aileron: number; rudder: number } {
  const cfg = profile.config;
  const ctl = cfg.controls;
  const [elevDownMax, elevUpMax] = ctl.elevatorMaxDeg;
  const pitchIn = THREE.MathUtils.clamp(input.pitch, -1, 1);
  const rollIn = THREE.MathUtils.clamp(input.roll, -1, 1);
  const yawIn = THREE.MathUtils.clamp(input.yaw, -1, 1);

  const directElevator = pitchIn > 0 ? -pitchIn * elevUpMax : -pitchIn * elevDownMax;
  const directAileron = rollIn * ctl.aileronMaxDeg;
  const directRudder = -yawIn * ctl.rudderMaxDeg;

  const v = Math.max(state.trueAirspeed, 1);
  const { pitch, bank } = attitudeAngles(state.quaternion);
  const bankDeg = bank / DEG;
  const pitchDeg = pitch / DEG;

  // ---- 偏航：協調轉彎 + 偏航阻尼 ----
  const rCoord = state.onGround ? 0 : (-ISA.gravity * Math.sin(bank)) / v;
  const yawDamper = state.onGround ? 0 : -40 * (state.angularVelocity.y - rCoord) - 0.6 * state.sideslipDeg;
  const rudder = THREE.MathUtils.clamp(directRudder + yawDamper, -ctl.rudderMaxDeg, ctl.rudderMaxDeg);

  const lowEnergy = state.indicatedAirspeed < 35;
  if (state.controlLaw === 'direct' || state.onGround || lowEnergy) {
    let elevator = directElevator;
    if (state.controlLaw === 'normal' && state.onGround && pitchIn <= 0 && pitchDeg > 0.3) {
      // 地面俯仰保持（遊戲輔助）：主輪離重心僅約 1.1 m，未拉桿時以升降舵抑制自行抬頭，
      // 並讓落地後的機頭以約 2°/s 以內的速率放下，模擬實機起飛配平與駕駛員的下壓操作。
      const qCmd = Math.max(pitchIn * 3.5 - 0.4 * pitchDeg, -2);
      const qMeas = state.angularVelocity.x / DEG;
      elevator = THREE.MathUtils.clamp(-10 * (qCmd - qMeas), -elevUpMax, elevDownMax);
    } else if (state.controlLaw === 'normal' && state.onGround && pitchIn > 0) {
      // 抬輪輔助（遊戲調校，非 Airbus 實機邏輯）：拉桿量對應抬頭率指令，滿桿約 4°/s，
      // 避免鍵盤的開關式輸入造成過快抬頭與機尾觸地。速度不足時仍會給滿舵。
      // 機尾觸地保護（遊戲輔助）：俯仰接近 rotationPitchLimitDeg 時漸減抬頭率
      const qCmd = Math.min(pitchIn * 3.5, 1.5 * (profile.rotationPitchLimitDeg - pitchDeg));
      const qMeas = state.angularVelocity.x / DEG;
      elevator = THREE.MathUtils.clamp(-10 * (qCmd - qMeas), -elevUpMax, elevDownMax);
    }
    // 直接律：地面或速度過低時，積分項跟隨目前偏角，以便切回正常律時無跳動
    state.fcs.pitchIntegral = -elevator;
    state.fcs.rollIntegral = 0;
    state.fcs.bankHoldActive = false;
    state.fcs.alphaProtActive = false;
    return { elevator, aileron: directAileron, rudder };
  }

  // ---- 俯仰：C* 型負載因數指令 ----
  const flapCfg = cfg.flapSettings[state.flaps];
  const nMax = flapCfg.maxLoadFactor;
  const nMin = state.flaps > 0 ? 0 : -1;
  const compBank = Math.min(Math.abs(bank), 33 * DEG);
  const nBase = Math.cos(pitch) / Math.cos(compBank);
  let nCmd = pitchIn >= 0 ? nBase + pitchIn * (nMax - nBase) : nBase + pitchIn * (nBase - nMin);

  // 攻角保護：接近失速攻角時，以攻角指令取代負載因數指令
  const alphaStall = wingBodyStallAlphaDeg(state, profile);
  const alphaProt = alphaStall - 5;
  const alphaMax = alphaStall - 2;
  const alphaCmd = alphaProt + Math.max(0, pitchIn) * (alphaMax - alphaProt);
  // 俯仰姿態保護：+30° / −15°
  if (pitchDeg > 25) nCmd = Math.min(nCmd, nBase - 0.08 * (pitchDeg - 25));
  if (pitchDeg < -12) nCmd = Math.max(nCmd, nBase + 0.08 * (-12 - pitchDeg));
  nCmd = THREE.MathUtils.clamp(nCmd, nMin, nMax);

  // 高速保護：超過 VMO（或襟翼限速 VFE）後自動加入抬頭指令，並削弱推桿權限
  const vLimitKt = flapCfg.maxSpeedKt;
  const iasKt = state.indicatedAirspeed * 1.943844;
  const overspeedKt = iasKt - (vLimitKt + 6);
  if (overspeedKt > 0) {
    nCmd = Math.max(nCmd, nBase + Math.min(0.5, 0.04 * overspeedKt));
  }

  const vCo = 120; // C* 交叉速度（m/s）
  // 穩定協調轉彎時機體本身就有俯仰率 q = Ω·sinφ·cosθ（Ω = g·tanφ / V），需扣除，否則轉彎時會被誤判為拉起
  const clampedBank = THREE.MathUtils.clamp(bank, -67 * DEG, 67 * DEG);
  const qTurn = ((ISA.gravity / v) * Math.sin(clampedBank) * Math.tan(clampedBank)) * Math.cos(pitch);
  const q = state.angularVelocity.x - qTurn;
  const nRate = (vCo / ISA.gravity) * q; // 俯仰率換算的等效負載因數
  // C* = Δn + (Vco/g)·q；指令 Δn = nCmd − nBase，量測 Δn = gLoad − nBase
  nCmd = THREE.MathUtils.clamp(nCmd, nMin, nMax);
  const cStarCmd = nCmd - nBase;
  const cStarMeas = state.gLoad - nBase + nRate;
  const err = cStarCmd - cStarMeas;

  const kp = 5.0;
  const ki = 6.0;
  const elevatorUnsat = -(kp * err) - state.fcs.pitchIntegral;
  const elevatorSaturated = elevatorUnsat > elevDownMax || elevatorUnsat < -elevUpMax;
  if (!elevatorSaturated || Math.sign(err) !== Math.sign(-elevatorUnsat)) {
    state.fcs.pitchIntegral += ki * err * dt;
  }
  state.fcs.pitchIntegral = THREE.MathUtils.clamp(state.fcs.pitchIntegral, -elevDownMax, elevUpMax);
  let elevator = THREE.MathUtils.clamp(-(kp * err) - state.fcs.pitchIntegral, -elevUpMax, elevDownMax);

  // 攻角保護（獨立攻角迴路，與 C* 迴路取較低頭者）：放手保持 α prot，拉滿桿為 α max
  const fcs = state.fcs;
  const alphaErr = alphaCmd - state.aoaDeg;
  if (!fcs.alphaProtActive && state.aoaDeg > alphaProt - 2 && pitchIn >= 0) {
    fcs.alphaProtActive = true;
    fcs.alphaIntegral = state.controls.elevatorDeg;
  } else if (fcs.alphaProtActive && (state.aoaDeg < alphaProt - 4 || pitchIn < -0.3)) {
    fcs.alphaProtActive = false;
  }
  if (fcs.alphaProtActive) {
    const qDeg = q / DEG;
    const elevatorAlpha = THREE.MathUtils.clamp(fcs.alphaIntegral - 3.0 * alphaErr + 3.0 * qDeg, -elevUpMax, elevDownMax);
    if (elevatorAlpha >= elevator) {
      // 攻角迴路接手：積分並同步 C* 積分項，避免積分飽和
      elevator = elevatorAlpha;
      fcs.alphaIntegral = THREE.MathUtils.clamp(fcs.alphaIntegral - 1.5 * alphaErr * dt, -elevUpMax, elevDownMax);
      // 同步時以「放開桿」的誤差計算：若把拉桿量也算進去，放開桿的瞬間 C* 迴路會多出一段低頭指令，
      // 造成進場速度下短拉桿反而低頭
      fcs.pitchIntegral = -elevator + kp * cStarMeas;
    } else {
      // C* 迴路主導時，攻角迴路積分以低通緩慢追蹤配平舵量。若每一步都追蹤到與目前輸出相同，
      // 兩迴路取較低頭者就等於不准再拉桿，正常進場攻角下會吃掉短拉桿的指令
      fcs.alphaIntegral += (elevator - fcs.alphaIntegral) * Math.min(1, dt / ALPHA_TRIM_FOLLOW_SEC);
    }
  }

  // ---- 滾轉：滾轉率指令 + 坡度保持 ----
  const pMeas = -state.angularVelocity.z / DEG; // 度/秒，向右為正
  let pCmd: number;
  if (Math.abs(rollIn) > 0.05) {
    pCmd = rollIn * 15;
    state.fcs.bankHoldActive = false;
  } else {
    if (!state.fcs.bankHoldActive) {
      state.fcs.bankHoldActive = true;
      state.fcs.bankHoldDeg = THREE.MathUtils.clamp(bankDeg, -33, 33);
    }
    pCmd = THREE.MathUtils.clamp(0.8 * (state.fcs.bankHoldDeg - bankDeg), -15, 15);
  }
  // 坡度保護：接近 67° 時滾轉率指令漸減，避免衝過上限
  pCmd = Math.min(pCmd, 0.9 * (66 - bankDeg));
  pCmd = Math.max(pCmd, 0.9 * (-66 - bankDeg));
  const pErr = pCmd - pMeas;
  state.fcs.rollIntegral = THREE.MathUtils.clamp(state.fcs.rollIntegral + 0.6 * pErr * dt, -8, 8);
  const aileron = THREE.MathUtils.clamp(0.9 * pErr + state.fcs.rollIntegral, -ctl.aileronMaxDeg, ctl.aileronMaxDeg);

  return { elevator, aileron, rudder };
}

/** 主翼目前組態下的機體失速攻角（度，近似值，供攻角保護使用） */
function wingBodyStallAlphaDeg(state: AircraftPhysicsState, profile: CompiledAircraftProfile): number {
  const wing = profile.surfaces[profile.wingSurfaceIndices[0]];
  const flapCfg = profile.config.flapSettings[state.flaps];
  const flapShift = (FLAP_EFFECTIVENESS * wing.flapTau * flapCfg.flapDeg) * (1 - STALL_SHIFT_FROM_CONTROL);
  return (
    wing.cfg.stallAlphaDeg + wing.cfg.zeroLiftAlphaDeg - wing.cfg.incidenceDeg + flapCfg.slatStallBonusDeg - flapShift
  );
}

// ---------------------------------------------------------------------------
// 主步進
// ---------------------------------------------------------------------------

/**
 * 推進飛行物理 `rawDt` 秒。內部以 FIXED_TIME_STEP 固定步長積分；
 * 單次呼叫最多模擬 PHYSICS_CONSTANTS.maxDeltaTime 秒。
 */
export function stepFlightPhysics(
  state: AircraftPhysicsState,
  input: FlightControlInput,
  rawDt: number,
  heightSampler: (x: number, z: number) => number = sampleTerrainHeight
): void {
  const dt = Math.min(Math.max(rawDt, 0), PHYSICS_CONSTANTS.maxDeltaTime);
  if (dt <= 0 || state.crashed) return;
  const profile = getAircraftProfile(state.config);
  const steps = Math.max(1, Math.round(dt / FIXED_TIME_STEP));
  const h = dt / steps;
  for (let i = 0; i < steps && !state.crashed; i++) {
    integrateStep(state, input, h, heightSampler, profile);
  }
}

function integrateStep(
  state: AircraftPhysicsState,
  input: FlightControlInput,
  dt: number,
  heightSampler: (x: number, z: number) => number,
  profile: CompiledAircraftProfile
): void {
  const cfg = profile.config;
  state.simTime += dt;

  // 1. 油門桿與引擎轉速延遲
  if (input.throttleSet !== undefined) {
    state.throttle = THREE.MathUtils.clamp(input.throttleSet, 0, 1);
  } else if (input.throttleDelta !== 0) {
    state.throttle = THREE.MathUtils.clamp(state.throttle + input.throttleDelta * 0.55 * dt, 0, 1);
  }
  if (state.parkingBrake && state.throttle > 0.05) state.parkingBrake = false;

  // 反推力：地面、油門慢車時按住才展開；放開後待引擎回到慢車附近才收回。
  // 反推展開期間正推力指令視為慢車，避免同時推油門產生大反推。
  const eng = cfg.engine;
  const reverseRequest = !!input.reverse && state.onGround && state.throttle < 0.05;
  const reverserTarget = reverseRequest ? 1 : state.actualThrust > 0.08 && state.reverserPosition > 0 ? state.reverserPosition : 0;
  state.reverserPosition = moveToward(state.reverserPosition, reverserTarget, dt / eng.reverserDeployTime);
  const reverseThrustCommand = reverseRequest && state.reverserPosition >= 0.98 ? eng.reverseMaxOutput : 0;
  const n1Target = state.reverserPosition > 0.02 ? reverseThrustCommand : state.throttle;
  const spoolTau = n1Target >= state.actualThrust ? eng.spoolUpTau : eng.spoolDownTau;
  state.actualThrust += (n1Target - state.actualThrust) * (1 - Math.exp(-dt / spoolTau));
  if (Math.abs(n1Target - state.actualThrust) < 0.0005) state.actualThrust = n1Target;

  // 2. 起落架收放
  const targetGear = state.gearDeployed ? 1 : 0;
  state.gearProgress = moveToward(state.gearProgress, targetGear, dt / cfg.gearCycleTime);

  if (state.touchdownTimer > 0) {
    state.touchdownTimer = Math.max(0, state.touchdownTimer - dt);
    if (state.touchdownTimer === 0) {
      state.lastTouchdownFpm = null;
      state.hardLanding = false;
    }
  }

  // 3. 大氣與空速
  const atmo = sampleAtmosphere(state.position.y, _atmo);
  const rho = atmo.density;
  _qInv.copy(state.quaternion).invert();
  // 風：相對空氣速度 = 地速 − 風速
  const windAgl = Math.max(0, state.position.y - Math.max(heightSampler(state.position.x, state.position.z), WORLD_CONFIG.waterLevel));
  stepWind(state.wind, state.weather, windAgl, state.trueAirspeed, dt, state.windWorld);
  _vBodyAir.copy(state.velocity).sub(state.windWorld).applyQuaternion(_qInv);
  const groundSpeed = Math.hypot(state.velocity.x, state.velocity.z);
  const tas = _vBodyAir.length();
  state.trueAirspeed = tas;
  state.indicatedAirspeed = tas * Math.sqrt(atmo.densityRatio);
  state.aoaDeg = tas > 3 ? Math.atan2(-_vBodyAir.y, Math.max(0.5, -_vBodyAir.z)) / DEG : 0;
  state.sideslipDeg = tas > 3 ? Math.asin(THREE.MathUtils.clamp(_vBodyAir.x / tas, -1, 1)) / DEG : 0;

  // 4. 飛控指令與致動器
  const cmd = computeControlCommands(state, input, dt, profile);
  const rate = cfg.controls.actuatorRateDegPerSec * dt;
  const c = state.controls;
  c.elevatorDeg = moveToward(c.elevatorDeg, cmd.elevator, rate);
  c.aileronDeg = moveToward(c.aileronDeg, cmd.aileron, rate);
  c.rudderDeg = moveToward(c.rudderDeg, cmd.rudder, rate);
  c.flapDeg = moveToward(c.flapDeg, cfg.flapSettings[state.flaps].flapDeg, 2.0 * dt);

  // 地面擾流板：輪上有重量、油門慢車、地速（輪速）高於約 30 kt 時自動展開
  // 空中減速板：手柄量的一半（空中最大偏角受限），襟翼 FULL 時禁用【簡化，需驗證】
  const groundSpoilerArmed = state.onGround && state.throttle < 0.05 && groundSpeed > 15;
  const flightSpoiler = state.flaps === 3 ? 0 : 0.5 * THREE.MathUtils.clamp(input.speedbrake ?? 0, 0, 1);
  c.spoiler = moveToward(c.spoiler, groundSpoilerArmed ? 1 : flightSpoiler, 1.5 * dt);

  // 鼻輪轉向：低速大角度（舵柄），高速只剩踏板小角度（依地速）
  const steerBlend = THREE.MathUtils.clamp((groundSpeed - 5) / 25, 0, 1);
  const steerMax = THREE.MathUtils.lerp(cfg.controls.noseSteerLowSpeedDeg, cfg.controls.noseSteerHighSpeedDeg, steerBlend);
  c.noseSteerDeg = moveToward(c.noseSteerDeg, THREE.MathUtils.clamp(input.yaw, -1, 1) * steerMax, 40 * dt);

  // 5. 氣動力與力矩（機體座標）
  _forceBody.set(0, 0, 0);
  _momentBody.set(0, 0, 0);

  const flapCfg = cfg.flapSettings[state.flaps];
  const slatBonus = flapCfg.slatStallBonusDeg * DEG * (c.flapDeg / Math.max(1, flapCfg.flapDeg || 1) > 0 || state.flaps > 0 ? 1 : 0);
  const downwash = (2 * state.wingLiftCoefficient) / (Math.PI * profile.wingAspectRatio);
  let wingClSum = 0;
  let wingAreaSum = 0;
  let anyWingStalled = false;
  let stallWarn = false;
  let groundEffectActive = false;

  for (let i = 0; i < profile.surfaces.length; i++) {
    const s = profile.surfaces[i];
    const scfg = s.cfg;

    // 局部風速 v = v_cg + ω × r
    _vLocal.crossVectors(state.angularVelocity, s.r).add(_vBodyAir);
    const uf = _vLocal.dot(s.f);
    const un = _vLocal.dot(s.n);
    const v2 = uf * uf + un * un;
    if (v2 < 0.25) continue;
    const vIn = Math.sqrt(v2);

    let alpha = Math.atan2(-un, uf);
    if (scfg.inDownwash) alpha -= downwash;

    // 操縱面與襟翼造成的等效攻角增量
    let controlDeg = 0;
    if (scfg.control === 'aileron') controlDeg = scfg.controlSign * c.aileronDeg; // 右翼 controlSign = −1：正副翼 → 右翼升力減少 → 向右滾轉
    else if (scfg.control === 'elevator') controlDeg = c.elevatorDeg;
    else if (scfg.control === 'rudder') controlDeg = c.rudderDeg;
    const alphaControl = CONTROL_EFFECTIVENESS * s.controlTau * scfg.controlSpanFraction * controlDeg * DEG;
    const alphaFlap = FLAP_EFFECTIVENESS * s.flapTau * scfg.flapSpanFraction * c.flapDeg * DEG;
    const alphaIncrement = alphaControl + alphaFlap;
    const alphaEff = alpha - s.zeroLiftAlpha + alphaIncrement;

    // 地面效應（McCormick）：φ = (16h/b)² / (1 + (16h/b)²)
    let phi = 1;
    if (scfg.groundEffect) {
      _pointWorld.copy(s.r).applyQuaternion(state.quaternion).add(state.position);
      const ground = Math.max(heightSampler(_pointWorld.x, _pointWorld.z), WORLD_CONFIG.waterLevel);
      const hAgl = Math.max(0.5, _pointWorld.y - ground);
      const k = (16 * hAgl) / cfg.reference.span;
      phi = (k * k) / (1 + k * k);
      if (phi < 0.95) groundEffectActive = true;
    }

    // 有限翼展升力斜率（升力線理論），地面效應等效提高展弦比
    const a0 = s.sectionSlope;
    const liftSlope = a0 / (1 + (a0 * phi) / (Math.PI * scfg.oswald * scfg.aspectRatio));

    // 失速邊界（含縫翼與操縱面造成的偏移）與遲滯
    const posStall = s.stallAlpha + (scfg.isWing ? slatBonus : 0) + STALL_SHIFT_FROM_CONTROL * alphaIncrement;
    const negStall = s.negStallAlpha + STALL_SHIFT_FROM_CONTROL * alphaIncrement;
    let target = state.surfaceStallTarget[i];
    if (alphaEff > posStall || alphaEff < negStall) target = 1;
    else if (alphaEff < posStall - STALL_HYSTERESIS && alphaEff > negStall + STALL_HYSTERESIS) target = 0;
    state.surfaceStallTarget[i] = target;
    const sep = state.surfaceSeparation[i] + (target - state.surfaceSeparation[i]) * (1 - Math.exp(-dt / SEPARATION_TAU));
    state.surfaceSeparation[i] = sep;

    // 附著流（線性）與失速後（平板近似）升力係數
    const alphaClamped = THREE.MathUtils.clamp(alphaEff, negStall - 4 * DEG, posStall + 4 * DEG);
    const clAttached = liftSlope * alphaClamped;
    const clSeparated = FLAT_PLATE_CN * Math.sin(alphaEff) * Math.cos(alphaEff);
    let cl = (1 - sep) * clAttached + sep * clSeparated;
    let cd =
      scfg.cd0 +
      (1 - sep) * ((clAttached * clAttached * phi) / (Math.PI * scfg.oswald * scfg.aspectRatio)) +
      sep * FLAT_PLATE_CN * Math.sin(alphaEff) ** 2;

    if (scfg.isWing) {
      cl *= 1 - 0.6 * c.spoiler * c.spoiler; // 地面全展約減 60% 升力，空中半展約減 15%【調校】
      cd += 0.06 * c.spoiler;
      wingClSum += cl * scfg.area;
      wingAreaSum += scfg.area;
      if (sep > 0.5) anyWingStalled = true;
      if (alphaEff > posStall - 2.5 * DEG) stallWarn = true;
    }

    const qDyn = 0.5 * rho * v2;
    const lift = qDyn * scfg.area * cl;
    const drag = qDyn * scfg.area * cd;

    // 升力垂直於平面內相對風，阻力與平面內速度反向
    _liftDir.copy(s.f).multiplyScalar(-un / vIn).addScaledVector(s.n, uf / vIn);
    _dragDir.copy(s.f).multiplyScalar(-uf / vIn).addScaledVector(s.n, -un / vIn);
    _surfForce.copy(_liftDir).multiplyScalar(lift).addScaledVector(_dragDir, drag);

    _forceBody.add(_surfForce);
    _tmp.crossVectors(s.r, _surfForce);
    _momentBody.add(_tmp);

    // 翼型 Cm0 與操縱面載荷（壓力中心約在 50% 弦）造成的俯仰力矩
    const cmControl = -0.25 * liftSlope * alphaIncrement * (1 - sep);
    const pitchMoment = (scfg.cm0 + cmControl) * qDyn * scfg.area * scfg.chord;
    _momentBody.addScaledVector(s.pitchAxis, pitchMoment);
  }

  state.wingLiftCoefficient = wingAreaSum > 0 ? wingClSum / wingAreaSum : 0;
  state.isStalling = anyWingStalled && !state.onGround;
  state.stallWarning = stallWarn && !anyWingStalled && !state.onGround && tas > 20;
  state.inGroundEffect = groundEffectActive;

  // 機身阻力與機身不穩定力矩（Munk 效應的簡化）
  if (tas > 0.5) {
    const qBody = 0.5 * rho * tas * tas;
    const cdTotal = cfg.fuselageCd0 + flapCfg.cd0Penalty * (c.flapDeg / Math.max(1, flapCfg.flapDeg || 1)) + cfg.gearCd0 * state.gearProgress;
    _forceBody.addScaledVector(_vBodyAir, (-qBody * cfg.reference.wingArea * cdTotal) / tas);
    const alphaRad = THREE.MathUtils.clamp(state.aoaDeg * DEG, -0.35, 0.35);
    const betaRad = THREE.MathUtils.clamp(state.sideslipDeg * DEG, -0.35, 0.35);
    _momentBody.x += cfg.fuselageCmAlpha * alphaRad * qBody * cfg.reference.wingArea * cfg.reference.mac;
    // 正 β（向右側滑）時，穩定的 Cnβ 讓機頭轉向右（ω.y 為負）；fuselageCnBeta 為負值 → 不穩定方向
    _momentBody.y += cfg.fuselageCnBeta * betaRad * qBody * cfg.reference.wingArea * cfg.reference.span;
  }

  // 6. 推力（作用於引擎位置，引擎在重心下方 → 加油門抬頭）
  const machNumber = tas / atmo.speedOfSound;
  const lapse = Math.pow(atmo.densityRatio, eng.densityExponent) * Math.max(0.4, 1 - eng.machLapse * machNumber);
  const thrustFraction = eng.idleFraction + (1 - eng.idleFraction) * state.actualThrust;
  // 反推門展開時，正推力逐漸轉為向後（全展時為 −效率 × 推力）
  const thrustDirection = 1 - state.reverserPosition * (1 + eng.reverseEfficiency);
  for (const engine of cfg.engines) {
    const thrust = engine.maxStaticThrust * thrustFraction * lapse * thrustDirection;
    _tmp2.set(0, 0, -thrust);
    _forceBody.add(_tmp2);
    _tmp.set(engine.position[0], engine.position[1], engine.position[2]).sub(profile.cg);
    _momentBody.add(_tmp.cross(_tmp2));
  }

  // 機體力轉世界座標（預先配置暫存向量，每步零配置）
  _forceWorld.copy(_forceBody).applyQuaternion(state.quaternion);
  _aeroPropForceWorld.copy(_forceWorld);

  // 7. 煞車（人工＋自動煞車）與起落架、結構接觸（世界座標力，轉回機體力矩）
  updateBrakes(state, input, groundSpeed, dt, profile);
  const contactResult = applyGroundContacts(state, input, dt, heightSampler, profile);
  if (state.crashed) return;

  // 負載因數 = 非重力比力在機體上方向的分量 / g
  _upWorld.set(0, 1, 0).applyQuaternion(state.quaternion);
  state.gLoad = (_aeroPropForceWorld.add(_contactForce).dot(_upWorld)) / profile.weight;

  // 8. 平移積分（半隱式歐拉）
  _forceWorld.add(_contactForce);
  _forceWorld.y -= profile.weight;
  state.velocity.addScaledVector(_forceWorld, dt / profile.mass);
  const speed = state.velocity.length();
  if (speed > PHYSICS_CONSTANTS.safetySpeedLimit) {
    state.velocity.multiplyScalar(PHYSICS_CONSTANTS.safetySpeedLimit / speed);
  }
  state.position.addScaledVector(state.velocity, dt);

  // 世界邊界：北台灣地形範圍（原本為 7.5 km 半徑圓，飛不到松山與花蓮機場）
  const inset = PHYSICS_CONSTANTS.worldBoundaryInset;
  const wb = getWorldBounds();
  state.position.x = THREE.MathUtils.clamp(state.position.x, wb.minX + inset, wb.maxX - inset);
  state.position.z = THREE.MathUtils.clamp(state.position.z, wb.minZ + inset, wb.maxZ - inset);

  // 9. 轉動積分：I·ω̇ = M − ω × (I·ω)
  _momentBody.add(contactResult);
  _Iw.copy(state.angularVelocity).multiply(profile.inertia);
  _gyro.crossVectors(state.angularVelocity, _Iw);
  _omegaDot.copy(_momentBody).sub(_gyro).divide(profile.inertia);
  state.angularVelocity.addScaledVector(_omegaDot, dt);

  // 四元數更新：q̇ = ½ q ⊗ ω（機體座標）
  const w = state.angularVelocity;
  const angle = w.length() * dt;
  if (angle > 1e-9) {
    _tmp.copy(w).normalize();
    _dq.setFromAxisAngle(_tmp, angle);
    state.quaternion.multiply(_dq);
  }
  state.quaternion.normalize();
}

/**
 * 煞車量：人工煞車（B）直接全力；自動煞車在地面擾流板展開並經過延遲後，
 * 以減速度回授調整煞車量（LO、MED），MAX 直接全力。
 * 人工煞車或推油門超過慢車會解除自動煞車（參考 Airbus 公開描述，需以 FCOM 驗證）。
 */
function updateBrakes(
  state: AircraftPhysicsState,
  input: FlightControlInput,
  groundSpeed: number,
  dt: number,
  profile: CompiledAircraftProfile
): void {
  const ab = profile.config.autobrake;
  // 地速減速度（一階低通，時間常數約 0.25 s）
  const rawDecel = (state.prevGroundSpeed - groundSpeed) / dt;
  state.decelFiltered += (rawDecel - state.decelFiltered) * (1 - Math.exp(-dt / 0.25));
  state.prevGroundSpeed = groundSpeed;

  // 作用中才會被解除：預位時（進場或起飛滾行）油門高於慢車屬正常，不解除
  if (state.autobrakeActive && (input.brake || state.throttle > 0.05)) {
    state.autobrake = 'off';
    state.autobrakeActive = false;
  }

  const spoilersOut = state.onGround && state.controls.spoiler > 0.5;
  state.autobrakeTimer = spoilersOut ? state.autobrakeTimer + dt : 0;
  const delay = state.autobrake === 'lo' ? ab.delayLo : state.autobrake === 'med' ? ab.delayMed : 0;
  if (state.autobrake !== 'off' && spoilersOut && state.autobrakeTimer >= delay) state.autobrakeActive = true;
  if (!state.onGround) state.autobrakeActive = false;

  let auto = 0;
  if (state.autobrakeActive) {
    if (state.autobrake === 'max') {
      auto = 1;
    } else {
      const target = state.autobrake === 'lo' ? ab.decelLo : ab.decelMed;
      // 積分式回授：減速不足就加煞車，超過就放鬆；停住後保持煞車
      const prev = state.brakeFraction;
      auto = groundSpeed < 1 ? Math.max(prev, 0.3) : THREE.MathUtils.clamp(prev + (target - state.decelFiltered) * 0.6 * dt, 0, 1);
    }
  }
  const manual = input.brake ? 1 : 0;
  state.brakeFraction = state.onGround || manual ? Math.max(manual, auto) : 0;
}

/**
 * 計算所有接觸點的彈簧阻尼力與摩擦力。
 * 世界座標合力寫入 `_contactForce`，回傳機體座標力矩。
 */
const _contactMoment = new THREE.Vector3();
const _crashEuler = new THREE.Euler();
/** 全濕跑道的煞車與側向摩擦損失比例【遊戲設定，需驗證】 */
export const WET_BRAKE_LOSS = 0.45;
export const WET_SIDE_LOSS = 0.25;

function applyGroundContacts(
  state: AircraftPhysicsState,
  input: FlightControlInput,
  dt: number,
  heightSampler: (x: number, z: number) => number,
  profile: CompiledAircraftProfile
): THREE.Vector3 {
  _contactForce.set(0, 0, 0);
  _contactMoment.set(0, 0, 0);
  _omegaWorld.copy(state.angularVelocity).applyQuaternion(state.quaternion);
  _fwdWorld.set(0, 0, -1).applyQuaternion(state.quaternion);
  _rightWorld.set(1, 0, 0).applyQuaternion(state.quaternion);

  const wasOnGround = state.onGround;
  let wheelLoad = false;
  let mainLoad = false;
  let maxMainCompression = 0;
  let tailStrike = false;
  const brakeFraction = state.parkingBrake ? 1 : state.brakeFraction;
  const brakeActive = brakeFraction > 0.01;
  const gearDown = state.gearProgress > 0.98;
  const cfg = profile.config;
  const ground = cfg.ground;
  // 濕跑道：煞車摩擦降為乾跑道約 55%、側向摩擦約 75%（遊戲近似值，需驗證；
  // 認證規範如 EASA CS 25.109 以速度相關公式計算濕跑道煞車係數，此處簡化為固定比例）
  const wet = Math.min(1, Math.max(0, state.weather.runwayWetness ?? 0));
  const wetBrakeFactor = 1 - WET_BRAKE_LOSS * wet;
  const wetSideFactor = 1 - WET_SIDE_LOSS * wet;
  const sinkRate = -state.velocity.y;

  for (const contact of profile.contacts) {
    const isWheel = contact.kind === 'nose' || contact.kind === 'main';
    if (isWheel && !gearDown) {
      state.contactCompression[contact.index] = 0;
      continue;
    }
    _rWorld.copy(contact.r).applyQuaternion(state.quaternion);
    _pointWorld.copy(_rWorld).add(state.position);
    const terrainY = heightSampler(_pointWorld.x, _pointWorld.z);
    const surfaceY = Math.max(terrainY, WORLD_CONFIG.waterLevel);
    const penetration = surfaceY - _pointWorld.y;
    if (penetration <= 0) {
      state.contactCompression[contact.index] = 0;
      continue;
    }

    // 接觸點速度 v_p = v + ω × r
    _pointVel.crossVectors(_omegaWorld, _rWorld).add(state.velocity);

    // 觸水或非起落架結構觸地 → 墜毀；機尾觸地只警示
    const overWater = terrainY < WORLD_CONFIG.waterLevel + 0.1;
    if (overWater || contact.kind === 'structure') {
      const part = cfg.contacts[contact.index].id;
      if (overWater) crash(state, 'water', null, '墜海');
      else crash(state, 'structure', part, `${structureName(part)}觸地`);
      return _contactMoment;
    }
    if (contact.kind === 'belly' && sinkRate > 2.2) {
      crash(state, 'belly', cfg.contacts[contact.index].id, '機腹重擊地面');
      return _contactMoment;
    }
    if (contact.kind === 'tail') tailStrike = true;
    if (contact.kind === 'main' && !wasOnGround && sinkRate > ground.crashSinkRate) {
      crash(state, 'gear', cfg.contacts[contact.index].id, '下沉率過大，起落架損毀');
      return _contactMoment;
    }

    const compression = Math.min(penetration, contact.travel * 1.5);
    state.contactCompression[contact.index] = compression;
    // 超過行程時以更硬的彈簧模擬觸底
    const bottomOut = Math.max(0, penetration - contact.travel);
    let normal = contact.stiffness * compression + contact.stiffness * 4 * bottomOut - contact.damping * _pointVel.y;
    normal = Math.max(0, normal);

    // 地面摩擦：沿輪子滾動方向與側向分解
    _rollDir.copy(_fwdWorld);
    if (contact.steerable) {
      _rollDir.applyAxisAngle(_upWorld.set(0, 1, 0).applyQuaternion(state.quaternion), -state.controls.noseSteerDeg * DEG);
    }
    _rollDir.y = 0;
    if (_rollDir.lengthSq() < 1e-6) _rollDir.set(0, 0, -1);
    _rollDir.normalize();
    _sideDir.set(-_rollDir.z, 0, _rollDir.x); // 水平面上垂直於滾動方向
    const vRoll = _pointVel.dot(_rollDir);
    const vSide = _pointVel.dot(_sideDir);

    let longMu: number;
    let sideMu: number;
    if (isWheel) {
      const paved = isOnRunway(_pointWorld.x, _pointWorld.z) || Math.abs(terrainY - RUNWAY_CONFIG.elevation) < 0.05;
      longMu = paved ? ground.rollingPaved : ground.rollingGrass;
      if (contact.braked && brakeActive) longMu += ground.brakeFriction * brakeFraction * wetBrakeFactor;
      sideMu = ground.lateralFriction * wetSideFactor;
    } else {
      longMu = 0.45;
      sideMu = 0.45;
    }
    // 平滑化庫侖摩擦，避免低速抖動
    // 煞車時以較小的平滑速度近似靜摩擦，讓飛機能在慢車推力下停住
    const smoothV = contact.braked && brakeActive ? THREE.MathUtils.lerp(0.4, 0.05, brakeFraction) : 0.4;
    const longForce = -longMu * normal * THREE.MathUtils.clamp(vRoll / smoothV, -1, 1);
    const sideForce = -sideMu * normal * THREE.MathUtils.clamp(vSide / 0.3, -1, 1);

    _tmp2.set(0, normal, 0).addScaledVector(_rollDir, longForce).addScaledVector(_sideDir, sideForce);
    _contactForce.add(_tmp2);
    _tmp.crossVectors(_rWorld, _tmp2);
    _contactMoment.add(_tmp);

    if (isWheel && normal > 0) {
      wheelLoad = true;
      if (contact.kind === 'main') {
        mainLoad = true;
        maxMainCompression = Math.max(maxMainCompression, compression / contact.travel);
      }
    }
  }

  // 觸地紀錄
  if (mainLoad && !wasOnGround && sinkRate > 0.15) {
    state.lastTouchdownFpm = -Math.round(sinkRate * PHYSICS_CONSTANTS.metersToFeet * 60);
    state.hardLanding = sinkRate > ground.hardLandingSinkRate;
    state.touchdownTimer = 5.5;
  }
  state.onGround = wheelLoad || state.contactCompression.some((v, i) => v > 0 && profile.contacts[i].kind === 'belly');
  state.isBraking = state.onGround && brakeFraction > 0.05;
  state.tailStrike = tailStrike;
  state.gearCompression = THREE.MathUtils.clamp(maxMainCompression, 0, 1);
  void dt;

  // 力矩轉回機體座標
  _contactMoment.applyQuaternion(_qInv.copy(state.quaternion).invert());
  return _contactMoment;
}

/** 結構接觸點的一般名稱 */
function structureName(id: string): string {
  if (id.startsWith('engine')) return '發動機';
  if (id.startsWith('wingtip')) return '翼尖';
  if (id.startsWith('nose')) return '機頭';
  return '機身';
}

/** 撞上地形以外的實體（例如浮空島）：由引擎的碰撞檢查呼叫；已墜毀時不重複處理 */
export function crashFromCollision(state: AircraftPhysicsState, obstacle: string): void {
  if (!state.crashed) crash(state, 'obstacle', obstacle, `撞上${obstacle}`);
}

function crash(state: AircraftPhysicsState, cause: CrashCause, part: string | null, reason: string): void {
  _crashEuler.setFromQuaternion(state.quaternion, 'YXZ');
  state.crashReason = reason;
  state.crashInfo = {
    cause,
    part,
    sinkRateFpm: Math.max(0, -state.velocity.y * PHYSICS_CONSTANTS.metersToFeet * 60),
    bankDeg: -THREE.MathUtils.radToDeg(_crashEuler.z),
    pitchDeg: THREE.MathUtils.radToDeg(_crashEuler.x),
    indicatedKt: state.indicatedAirspeed * PHYSICS_CONSTANTS.msToKnots,
    gearDown: state.gearProgress > 0.9,
    stalled: state.isStalling,
  };
  state.velocity.set(0, 0, 0);
  state.angularVelocity.set(0, 0, 0);
  state.throttle = 0;
  state.actualThrust = 0;
  state.onGround = true;
  state.isStalling = false;
  state.stallWarning = false;
  state.crashed = true;
}

/** 複製完整飛行狀態（檢查點用）；機型設定沿用同一份 */
export function cloneAircraftState(s: AircraftPhysicsState): AircraftPhysicsState {
  return {
    ...s,
    position: s.position.clone(),
    velocity: s.velocity.clone(),
    quaternion: s.quaternion.clone(),
    angularVelocity: s.angularVelocity.clone(),
    windWorld: s.windWorld.clone(),
    controls: { ...s.controls },
    fcs: { ...s.fcs },
    surfaceSeparation: [...s.surfaceSeparation],
    surfaceStallTarget: [...s.surfaceStallTarget],
    contactCompression: [...s.contactCompression],
    weather: { ...s.weather },
    wind: { ...s.wind },
  };
}

/** 依重心狀態計算渲染根節點的世界位置 */
export function getRootWorldPosition(state: AircraftPhysicsState, out: THREE.Vector3): THREE.Vector3 {
  const profile = getAircraftProfile(state.config);
  return out.copy(profile.rootOffsetFromCg).applyQuaternion(state.quaternion).add(state.position);
}

/** 主輪接地點高度（m，世界座標），用於高度表 */
function mainGearBottomY(state: AircraftPhysicsState, profile: CompiledAircraftProfile): number {
  const main = profile.contacts.find((c) => c.kind === 'main');
  const belly = profile.contacts.find((c) => c.kind === 'belly');
  const ref = state.gearProgress > 0.5 ? main : belly;
  if (!ref) return state.position.y;
  _tmp.copy(ref.r).applyQuaternion(state.quaternion).add(state.position);
  return _tmp.y;
}

/**
 * 由物理狀態產生 HUD 遙測資料。
 */
export function computeFlightTelemetry(
  state: AircraftPhysicsState,
  heightSampler: (x: number, z: number) => number = sampleTerrainHeight
): FlightTelemetry {
  const profile = getAircraftProfile(state.config);
  const { pitch, bank } = attitudeAngles(state.quaternion);
  _fwdWorld.set(0, 0, -1).applyQuaternion(state.quaternion);
  let headingDeg = THREE.MathUtils.radToDeg(Math.atan2(_fwdWorld.x, -_fwdWorld.z));
  if (headingDeg < 0) headingDeg += 360;
  headingDeg %= 360;

  const bottomY = mainGearBottomY(state, profile);
  const terrainY = Math.max(heightSampler(state.position.x, state.position.z), WORLD_CONFIG.waterLevel);
  const aglMeters = Math.max(0, bottomY - terrainY);
  const mslMeters = Math.max(0, bottomY);
  const n1Pct = Math.round(22 + state.actualThrust * 78);

  return {
    airspeedKnots: state.indicatedAirspeed * PHYSICS_CONSTANTS.msToKnots,
    altitudeFeet: mslMeters * PHYSICS_CONSTANTS.metersToFeet,
    aglFeet: aglMeters * PHYSICS_CONSTANTS.metersToFeet,
    throttlePct: Math.round(state.throttle * 100),
    n1Pct,
    headingDeg,
    pitchDeg: pitch / DEG,
    rollDeg: bank / DEG,
    rollRateDps: -state.angularVelocity.z / DEG,
    aoaDeg: state.aoaDeg,
    verticalSpeedFpm: state.velocity.y * PHYSICS_CONSTANTS.metersToFeet * 60,
    flaps: state.flaps,
    gearDeployed: state.gearDeployed,
    gearProgress: state.gearProgress,
    gearCompression: state.gearCompression,
    lastTouchdownFpm: state.lastTouchdownFpm,
    inGroundEffect: state.inGroundEffect,
    onGround: state.onGround,
    onRunway: state.onGround && isOnRunway(state.position.x, state.position.z),
    isStalling: state.isStalling,
    isBraking: state.isBraking,
    crashed: state.crashed,
    overspeed: state.indicatedAirspeed * PHYSICS_CONSTANTS.msToKnots > profile.config.flapSettings[state.flaps].maxSpeedKt,
    crashReason: state.crashReason,
    gLoad: state.gLoad,
    stallWarning: state.stallWarning,
    controlLaw: state.controlLaw,
    tailStrike: state.tailStrike,
    hardLanding: state.hardLanding,
    groundSpeedKnots: Math.hypot(state.velocity.x, state.velocity.z) * PHYSICS_CONSTANTS.msToKnots,
    ...horizontalWind(state.windWorld),
    spoilerPosition: state.controls.spoiler,
    reverserPosition: state.reverserPosition,
    reverserDeployed: state.reverserPosition >= 0.9,
    autobrake: state.autobrake,
    autobrakeActive: state.autobrakeActive,
    brakeFraction: state.parkingBrake ? 1 : state.brakeFraction,
  };
}

/** 世界風速 → 風吹來的方向（度，0 = 北）與水平風速（kt） */
function horizontalWind(w: THREE.Vector3): { windFromDeg: number; windSpeedKt: number } {
  const speed = Math.hypot(w.x, w.z);
  if (speed < 0.05) return { windFromDeg: 0, windSpeedKt: 0 };
  // 空氣流向為 (−sinθ, cosθ)（θ = 風吹來的方向），反推 θ
  let deg = THREE.MathUtils.radToDeg(Math.atan2(-w.x, w.z));
  if (deg < 0) deg += 360;
  return { windFromDeg: deg % 360, windSpeedKt: speed * PHYSICS_CONSTANTS.msToKnots };
}

/** 機型設定（供 HUD 或設定介面讀取） */
export const ACTIVE_AIRCRAFT_CONFIG = CONFIG;
