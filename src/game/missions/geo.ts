import type { WorldAirport } from '../../sim/terrainData';

// 任務用的幾何工具（純函式）。航向慣例與 HUD 相同：0° = 北（−Z）、90° = 東（+X）。

export const FEET_PER_METER = 3.28084;
export const METERS_PER_FOOT = 0.3048;

/** 航向（度）對應的水平單位向量 */
export function headingVector(headingDeg: number): { x: number; z: number } {
  const t = (headingDeg * Math.PI) / 180;
  return { x: Math.sin(t), z: -Math.cos(t) };
}

/** 由 (fromX, fromZ) 看向 (toX, toZ) 的方位（0..360 度） */
export function bearingDeg(fromX: number, fromZ: number, toX: number, toZ: number): number {
  const deg = (Math.atan2(toX - fromX, -(toZ - fromZ)) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** 角度差正規化到 −180..180 */
export function wrap180(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

/** 跑道編號：航向除以 10 四捨五入，0 改為 36，個位數補 0（例如 28° → 03） */
export function runwayDesignator(headingDeg: number): string {
  let n = Math.round((((headingDeg % 360) + 360) % 360) / 10);
  if (n === 0) n = 36;
  return String(n).padStart(2, '0');
}

/** 某一跑道方向（起飛或落地時面對的方向） */
export interface RunwayEnd {
  airportId: string;
  designator: string;
  headingDeg: number;
  /** 跑道頭（朝 headingDeg 起飛的起點，也是朝 headingDeg 落地的入口） */
  thresholdX: number;
  thresholdZ: number;
  lengthM: number;
  widthM: number;
  elevationM: number;
}

/** reverse = false 時使用機場資料的航向，true 時為反方向 */
export function runwayEnd(airport: WorldAirport, reverse: boolean): RunwayEnd {
  const heading = (airport.heading_deg + (reverse ? 180 : 0)) % 360;
  const f = headingVector(heading);
  const half = airport.length_m / 2;
  return {
    airportId: airport.id,
    designator: runwayDesignator(heading),
    headingDeg: heading,
    thresholdX: airport.x - f.x * half,
    thresholdZ: airport.z - f.z * half,
    lengthM: airport.length_m,
    widthM: airport.width_m,
    elevationM: airport.elevation_m,
  };
}

/**
 * 跑道中心線上的點：distM > 0 為跑道頭外（進場側）的延長線，distM < 0 為跑道內。
 */
export function pointOnCenterline(end: RunwayEnd, distM: number): { x: number; z: number } {
  const f = headingVector(end.headingDeg);
  return { x: end.thresholdX - f.x * distM, z: end.thresholdZ - f.z * distM };
}

/** 3° 下滑道在距跑道頭 distM 處的高度（呎 MSL；以跑道頭標高加 50 呎跑道頭穿越高度計） */
export function glideAltitudeFt(end: RunwayEnd, distM: number, glideDeg = 3): number {
  return (end.elevationM + Math.tan((glideDeg * Math.PI) / 180) * distM) * FEET_PER_METER + 50;
}

/** 以機場跑道中點為原點的跑道座標：along 沿機場航向、across 往航向右側 */
export function runwayLocal(airport: WorldAirport, x: number, z: number): { along: number; across: number } {
  const f = headingVector(airport.heading_deg);
  const dx = x - airport.x;
  const dz = z - airport.z;
  return { along: dx * f.x + dz * f.z, across: -dx * f.z + dz * f.x };
}

/** 是否在跑道鋪面範圍內（margin 公尺外擴） */
export function isOnAirportRunway(airport: WorldAirport, x: number, z: number, margin = 0): boolean {
  const { along, across } = runwayLocal(airport, x, z);
  return Math.abs(along) <= airport.length_m / 2 + margin && Math.abs(across) <= airport.width_m / 2 + margin;
}
