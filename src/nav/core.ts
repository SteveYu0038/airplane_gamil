// 共用導航基礎（第二輪 B4：合併 game/navMath 與 guidance/navMath 的重複實作）。
// 純函式，不相依 DOM / Three.js。座標：+X = 東、−Z = 北；航向 0° = 北、90° = 東（順時針）。
// 地圖（src/game/navMath.ts）、指引與自動駕駛（src/guidance/navMath.ts）、任務都從這裡取用，
// 確保方位、跑道編號與機場名稱只有一份定義。

import type { WorldAirport } from '../sim/terrainData';

/** 1 海里 = 1,852 公尺（國際定義） */
export const M_PER_NM = 1852;
/** 1 公尺 = 3.28084 英尺 */
export const FT_PER_M = 3.28084;
/** 1 節 = 1,852 m/h = 0.514444 m/s */
export const MS_PER_KT = 1852 / 3600;

const RAD_TO_DEG = 180 / Math.PI;

/** 角度正規化到 [0, 360) */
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

/** 相對方位：目標在機頭的左（負）或右（正），範圍 (−180, 180] */
export function relativeBearingDeg(bearing: number, heading: number): number {
  let d = normalizeHeading(bearing - heading);
  if (d > 180) d -= 360;
  return d;
}

/** 由 (x, z) 指向 (tx, tz) 的真方位（度，0 = 北、順時針）；同一點回傳 0 */
export function bearingTo(x: number, z: number, tx: number, tz: number): number {
  const dx = tx - x;
  const dNorth = -(tz - z);
  if (dx === 0 && dNorth === 0) return 0;
  return normalizeHeading(Math.atan2(dx, dNorth) * RAD_TO_DEG);
}

/** 水平距離（公尺） */
export function distanceM(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.hypot(toX - fromX, toZ - fromZ);
}

/** 單一跑道端編號（航向除以 10 四捨五入，兩位數；0 → 36） */
export function runwayDesignator(headingDeg: number): string {
  let n = Math.round(normalizeHeading(headingDeg) / 10) % 36;
  if (n === 0) n = 36;
  return String(n).padStart(2, '0');
}

/** 跑道兩端編號 [沿航向端, 反向端]（由航向推算） */
export function runwayDesignators(headingDeg: number): [string, string] {
  return [runwayDesignator(headingDeg), runwayDesignator(headingDeg + 180)];
}

/** 機場跑道兩端編號：世界資料有指定 designators 時以其為準，否則由航向推算 */
export function airportDesignators(a: Pick<WorldAirport, 'heading_deg' | 'designators'>): [string, string] {
  return a.designators ?? runwayDesignators(a.heading_deg);
}

/**
 * 機場顯示名稱（世界資料只有代碼時使用）。新增機場時只需在此補一列，
 * 或在 world_layout 的機場資料填 name / short_name（優先採用）。
 */
export const AIRPORT_INFO: Readonly<Record<string, { name: string; short: string }>> = {
  main: { name: '主機場', short: '主機場' },
  songshan: { name: '松山機場', short: '松山' },
  hualien: { name: '花蓮機場', short: '花蓮' },
  kinmen: { name: '金門機場', short: '金門' },
  kaohsiung: { name: '高雄小港機場', short: '高雄' },
  penghu: { name: '澎湖機場', short: '澎湖' },
  // 虛構主題島（W4）
  windmill: { name: '風車島機場', short: '風車島' },
  bluebay: { name: '藍灣島機場', short: '藍灣島' },
};

type NamedAirport = string | Pick<WorldAirport, 'id' | 'name' | 'short_name'>;

/** 機場中文名稱；未列出且資料未填名稱時顯示代碼 */
export function airportName(airport: NamedAirport): string {
  if (typeof airport !== 'string' && airport.name) return airport.name;
  const id = typeof airport === 'string' ? airport : airport.id;
  return AIRPORT_INFO[id]?.name ?? id;
}

/** 機場短名稱（小地圖邊緣指示等空間有限處） */
export function airportShortName(airport: NamedAirport): string {
  if (typeof airport !== 'string' && airport.short_name) return airport.short_name;
  const id = typeof airport === 'string' ? airport : airport.id;
  return AIRPORT_INFO[id]?.short ?? (typeof airport !== 'string' && airport.name ? airport.name : id);
}
