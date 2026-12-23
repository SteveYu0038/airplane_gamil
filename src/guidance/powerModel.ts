import type { AircraftConfig } from '../sim/aircraftConfig';
import type { FlapSetting } from '../sim/flightPhysics';

// 配平油門估算（純函式）：由機型設定檔的重量、阻力與推力，估算「維持某空速與航跡角」所需的油門。
// 飛行輔助教練用它給出具體的油門百分比（例如「收油門到約 35%」），而不是只說加或收，
// 玩家不必反覆來回修正。公式與 flightPhysics.ts 相同（阻力極曲線、推力隨密度與馬赫數遞減），
// 忽略水平尾翼配平阻力與地面效應，誤差由空速回授修正。

const DEG = Math.PI / 180;
const G = 9.80665;
const RHO0 = 1.225;
const KT_TO_MS = 0.514444;
const FT_TO_M = 0.3048;
/** 標準大氣海平面音速（m/s） */
const SOUND_SPEED_SL = 340.3;

export interface PowerState {
  /** 指示空速（kt） */
  iasKt: number;
  altitudeFt: number;
  flaps: FlapSetting;
  /** 起落架位置 0..1 */
  gearProgress: number;
  /** 坡度（度） */
  bankDeg?: number;
}

/** 標準大氣密度比（對流層） */
function densityRatio(altitudeFt: number): number {
  const h = Math.max(0, altitudeFt) * FT_TO_M;
  return Math.pow(Math.max(0.2, 1 - 2.25577e-5 * h), 4.2559);
}

/** 阻力與重量之比（無因次） */
export function dragToWeight(config: AircraftConfig, s: PowerState): number {
  const v = Math.max(20, s.iasKt * KT_TO_MS);
  const q = 0.5 * RHO0 * v * v;
  const area = config.reference.wingArea;
  const weight = config.mass * G;
  const loadFactor = 1 / Math.max(0.5, Math.cos((s.bankDeg ?? 0) * DEG));
  const wing = config.surfaces.find((sf) => sf.isWing);
  const inducedK = wing ? 1 / (Math.PI * wing.oswald * wing.aspectRatio) : 0.04;
  const profileCd = config.surfaces.reduce((sum, sf) => sum + sf.cd0 * sf.area, 0) / area;
  const cl = (weight * loadFactor) / (q * area);
  const cd =
    profileCd +
    config.fuselageCd0 +
    config.flapSettings[s.flaps].cd0Penalty +
    config.gearCd0 * s.gearProgress +
    inducedK * cl * cl;
  return (q * area * cd) / weight;
}

/** 全油門推力與重量之比（含高度與馬赫數遞減） */
function fullThrustToWeight(config: AircraftConfig, s: PowerState): number {
  const sigma = densityRatio(s.altitudeFt);
  const mach = (s.iasKt * KT_TO_MS) / Math.sqrt(sigma) / SOUND_SPEED_SL;
  const lapse = Math.pow(sigma, config.engine.densityExponent) * Math.max(0.4, 1 - config.engine.machLapse * mach);
  const thrust = config.engines.reduce((sum, e) => sum + e.maxStaticThrust, 0);
  return (thrust * lapse) / (config.mass * G);
}

/** 在指定航跡角（度，正值爬升）維持空速所需的油門（0..1） */
export function trimThrottle(config: AircraftConfig, s: PowerState, gammaDeg: number): number {
  const need = dragToWeight(config, s) + Math.sin(gammaDeg * DEG);
  const idle = config.engine.idleFraction;
  const fraction = need / fullThrustToWeight(config, s);
  return Math.min(1, Math.max(0, (fraction - idle) / (1 - idle)));
}

/** 指定油門下能維持空速的最大爬升角（度） */
export function climbGammaDeg(config: AircraftConfig, s: PowerState, throttle = 0.95): number {
  const idle = config.engine.idleFraction;
  const excess = fullThrustToWeight(config, s) * (idle + (1 - idle) * throttle) - dragToWeight(config, s);
  return Math.asin(Math.min(0.5, Math.max(-0.2, excess))) / DEG;
}
