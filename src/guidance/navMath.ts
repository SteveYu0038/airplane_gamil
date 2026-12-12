import type { WorldAirport } from '../sim/terrainData';

// 導航幾何（純函式）：跑道兩端、方位距離、進場下滑道與航向道偏差。
// 座標：+X = 東、−Z = 北；航向 0° = 北、90° = 東。
// 機場清單由世界資料（getAirports）提供，遊戲端只讀；新增機場不需改這裡。

/** 標準下滑道角度（ICAO 附約 14 精密進場常見 3°；世界資料有 PAPI 角度時以其為準） */
export const DEFAULT_GLIDE_DEG = 3;
/** 下滑道瞄準點距跑道頭距離（公尺；跑道瞄準點標線約在跑道頭後 300 m，依跑道長度而異，需驗證） */
export const AIM_POINT_M = 300;

const DEG = Math.PI / 180;

/** 機場中文名稱（世界資料只有 id）；未列出的機場顯示 id */
export const AIRPORT_NAMES: Readonly<Record<string, string>> = {
  main: '主機場',
  songshan: '松山機場',
  hualien: '花蓮機場',
  kinmen: '金門機場',
};

export function airportName(id: string): string {
  return AIRPORT_NAMES[id] ?? id;
}

/** 0..360 正規化 */
export function normalizeHeading(deg: number): number {
  const h = deg % 360;
  return h < 0 ? h + 360 : h;
}

/** 兩航向差（−180..180，正值 = b 在 a 右側） */
export function headingDiff(a: number, b: number): number {
  let d = normalizeHeading(b) - normalizeHeading(a);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/** 跑道編號（航向除以 10 四捨五入，兩位數；0 → 36） */
export function runwayDesignator(headingDeg: number): string {
  let n = Math.round(normalizeHeading(headingDeg) / 10);
  if (n === 0) n = 36;
  return String(n).padStart(2, '0');
}

/** 由 (x, z) 指向 (tx, tz) 的方位（度） */
export function bearingTo(x: number, z: number, tx: number, tz: number): number {
  return normalizeHeading(Math.atan2(tx - x, -(tz - z)) / DEG);
}

/** 單一跑道端（落地方向） */
export interface RunwayEnd {
  airportId: string;
  airportName: string;
  /** 跑道編號，例如 '36'、'10' */
  runway: string;
  /** 落地航向（度） */
  headingDeg: number;
  /** 跑道頭座標 */
  thresholdX: number;
  thresholdZ: number;
  elevationM: number;
  lengthM: number;
  glideDeg: number;
}

/** 機場的兩個跑道端 */
export function runwayEnds(a: WorldAirport, glideDeg = DEFAULT_GLIDE_DEG): RunwayEnd[] {
  const ends: RunwayEnd[] = [];
  for (const heading of [a.heading_deg, a.heading_deg + 180]) {
    const h = normalizeHeading(heading);
    const fx = Math.sin(h * DEG);
    const fz = -Math.cos(h * DEG);
    ends.push({
      airportId: a.id,
      airportName: airportName(a.id),
      runway: runwayDesignator(h),
      headingDeg: h,
      // 落地方向的跑道頭在中點「後方」半個跑道長
      thresholdX: a.x - fx * a.length_m * 0.5,
      thresholdZ: a.z - fz * a.length_m * 0.5,
      elevationM: a.elevation_m,
      lengthM: a.length_m,
      glideDeg,
    });
  }
  return ends;
}

/** 飛機相對某跑道端的進場幾何 */
export interface ApproachGeometry {
  end: RunwayEnd;
  /** 沿落地方向、相對跑道頭的位置（公尺；負值 = 還在跑道頭前方的進場段） */
  along: number;
  /** 橫向偏移（公尺；正值 = 在中心線右側） */
  cross: number;
  /** 至跑道頭的水平距離（公尺，恆為正） */
  distanceM: number;
  /** 相對跑道頭標高的高度（公尺） */
  heightM: number;
  /** 下滑道偏差（度；正值 = 偏高） */
  glideDevDeg: number;
  /** 航向道偏差（度；正值 = 在中心線右側） */
  locDevDeg: number;
  /** 此距離在下滑道上應有的高度（公尺，相對跑道頭） */
  targetHeightM: number;
}

export function approachGeometry(end: RunwayEnd, x: number, z: number, altitudeM: number): ApproachGeometry {
  const h = end.headingDeg * DEG;
  const fx = Math.sin(h);
  const fz = -Math.cos(h);
  const dx = x - end.thresholdX;
  const dz = z - end.thresholdZ;
  const along = dx * fx + dz * fz;
  // 右側向量 = (−fz, fx)
  const cross = dx * -fz + dz * fx;
  const distanceM = Math.hypot(dx, dz);
  const heightM = altitudeM - end.elevationM;
  // 下滑道以瞄準點為原點：在跑道頭前方 d 公尺處，下滑道高度 = (d + 瞄準點) · tan(角度)
  const toAim = Math.max(1, -along + AIM_POINT_M);
  const targetHeightM = toAim * Math.tan(end.glideDeg * DEG);
  const glideDevDeg = Math.atan2(heightM, toAim) / DEG - end.glideDeg;
  const locRange = Math.max(1, -along + end.lengthM);
  const locDevDeg = Math.atan2(cross, locRange) / DEG;
  return { end, along, cross, distanceM, heightM, glideDevDeg, locDevDeg, targetHeightM };
}

/** 機場方位與距離 */
export interface AirportBearing {
  airport: WorldAirport;
  name: string;
  bearingDeg: number;
  distanceM: number;
}

/** 依距離排序的機場清單 */
export function airportsByDistance(airports: readonly WorldAirport[], x: number, z: number): AirportBearing[] {
  return airports
    .map((a) => ({
      airport: a,
      name: airportName(a.id),
      bearingDeg: bearingTo(x, z, a.x, a.z),
      distanceM: Math.hypot(a.x - x, a.z - z),
    }))
    .sort((p, q) => p.distanceM - q.distanceM);
}

/**
 * 選擇落地跑道端：
 * 1. 風速 ≥ 5 kt 時選逆風分量較大的一端（航空器原則上逆風起降）；
 * 2. 否則選與飛機目前航向較一致的一端（減少繞場）。
 */
export function chooseLandingEnd(
  airport: WorldAirport,
  aircraftHeadingDeg: number,
  windFromDeg: number,
  windSpeedKt: number,
  glideDeg = DEFAULT_GLIDE_DEG,
): RunwayEnd {
  const [a, b] = runwayEnds(airport, glideDeg);
  if (windSpeedKt >= 5) {
    const headA = Math.cos(headingDiff(a.headingDeg, windFromDeg) * DEG);
    const headB = Math.cos(headingDiff(b.headingDeg, windFromDeg) * DEG);
    if (Math.abs(headA - headB) > 0.2) return headA > headB ? a : b;
  }
  return Math.abs(headingDiff(aircraftHeadingDeg, a.headingDeg)) <= Math.abs(headingDiff(aircraftHeadingDeg, b.headingDeg))
    ? a
    : b;
}

/**
 * 自動找出飛機「正在進場」的跑道端：飛機在跑道頭前方 25 km 內、
 * 橫向偏差 < 25°、航向與跑道差 < 50°。找不到回傳 null。
 */
export function detectApproachEnd(
  airports: readonly WorldAirport[],
  x: number,
  z: number,
  altitudeM: number,
  headingDeg: number,
): ApproachGeometry | null {
  let best: ApproachGeometry | null = null;
  for (const a of airports) {
    for (const end of runwayEnds(a)) {
      const g = approachGeometry(end, x, z, altitudeM);
      if (g.along > 0 || -g.along > 25_000) continue;
      if (Math.abs(g.locDevDeg) > 25) continue;
      if (Math.abs(headingDiff(headingDeg, end.headingDeg)) > 50) continue;
      if (!best || g.distanceM < best.distanceM) best = g;
    }
  }
  return best;
}

/** 風相對跑道的分量（kt）：head 正值 = 逆風、cross 正值 = 由右側吹來 */
export function windComponents(runwayHeadingDeg: number, windFromDeg: number, windSpeedKt: number): { head: number; cross: number } {
  const d = headingDiff(runwayHeadingDeg, windFromDeg) * DEG;
  return { head: windSpeedKt * Math.cos(d), cross: windSpeedKt * Math.sin(d) };
}

/** 方位以三位數表示（例如 5 → '005'） */
export function formatHeading(deg: number): string {
  const n = Math.round(normalizeHeading(deg));
  return String(n === 0 ? 360 : n).padStart(3, '0');
}

/** 距離（公里，一位小數；10 公里以上取整數） */
export function formatKm(m: number): string {
  const km = m / 1000;
  return km >= 10 ? String(Math.round(km)) : km.toFixed(1);
}
