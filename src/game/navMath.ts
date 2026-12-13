// 全景地圖與小地圖的導航計算（純邏輯，不相依 DOM / Three.js，可單元測試）。
// 座標慣例與遊戲相同：+X = 東、−Z = 北；航向 0° = 北、90° = 東（順時針）。

import type { WorldAirport, WorldLayout } from '../sim/terrainData';

/** 1 海里 = 1,852 公尺（國際定義） */
export const M_PER_NM = 1852;
/** 1 公尺 = 3.28084 英尺 */
export const FT_PER_M = 3.28084;
/** 1 節 = 1,852 m/h = 0.514444 m/s */
export const MS_PER_KT = 1852 / 3600;

/** 地圖用的飛機即時姿態（由 FlightEngine.getNavPose 提供） */
export interface NavPose {
  /** 世界座標 X（東，公尺） */
  x: number;
  /** 世界座標 Z（南，公尺；北為負） */
  z: number;
  /** 機頭航向（度，0 = 北） */
  headingDeg: number;
  /** 地面航跡方向（度，地速過低時等於航向） */
  trackDeg: number;
  /** 地速（節） */
  groundSpeedKt: number;
  /** 氣壓高度（英尺，以海平面計） */
  altitudeFt: number;
}

export type NavPoiKind = 'airport' | 'landmark' | 'city';

export interface NavRunway {
  headingDeg: number;
  lengthM: number;
  widthM: number;
  /** 跑道編號 [沿航向端, 反向端]，例如 ['36', '18'] */
  designators: [string, string];
}

/** 地圖上的興趣點（機場、地標、城市） */
export interface NavPoi {
  id: string;
  kind: NavPoiKind;
  name: string;
  /** 短名稱（小地圖邊緣指示用） */
  shortName: string;
  x: number;
  z: number;
  runway?: NavRunway;
}

/** 機場顯示名稱（world_layout 只有代碼）；與指引工作串 src/guidance/navMath.ts 的 AIRPORT_NAMES 一致 */
export const AIRPORT_NAMES: Record<string, { name: string; short: string }> = {
  main: { name: '主機場', short: '主機場' },
  songshan: { name: '松山機場', short: '松山' },
  hualien: { name: '花蓮機場', short: '花蓮' },
  kinmen: { name: '金門機場', short: '金門' },
};

/** 角度正規化到 [0, 360) */
export function normalizeDeg(deg: number): number {
  const d = deg % 360;
  return d < 0 ? d + 360 : d;
}

/** 從 A 點到 B 點的真方位（度，0 = 北、順時針） */
export function bearingDeg(fromX: number, fromZ: number, toX: number, toZ: number): number {
  const dx = toX - fromX;
  const dNorth = -(toZ - fromZ);
  if (dx === 0 && dNorth === 0) return 0;
  return normalizeDeg((Math.atan2(dx, dNorth) * 180) / Math.PI);
}

/** 水平距離（公尺） */
export function distanceM(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.hypot(toX - fromX, toZ - fromZ);
}

/** 相對方位：目標在機頭的左（負）或右（正），範圍 (−180, 180] */
export function relativeBearingDeg(bearing: number, heading: number): number {
  let d = normalizeDeg(bearing - heading);
  if (d > 180) d -= 360;
  return d;
}

const CARDINAL_8 = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'] as const;

/** 八方位中文名稱（每 45° 一個扇區，以方位為中心 ±22.5°） */
export function cardinal8(deg: number): string {
  const idx = Math.round(normalizeDeg(deg) / 45) % 8;
  return CARDINAL_8[idx];
}

/** 三位數方位格式：7 → "007°"、360 → "360°"（航空慣例以 360 取代 000） */
export function formatBearing(deg: number): string {
  let n = Math.round(normalizeDeg(deg));
  if (n === 0) n = 360;
  return `${String(n).padStart(3, '0')}°`;
}

/** 距離文字：1 km 以下顯示公尺，以上顯示公里與海里 */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  const nm = m / M_PER_NM;
  return `${km < 100 ? km.toFixed(1) : Math.round(km)} km（${nm < 100 ? nm.toFixed(1) : Math.round(nm)} NM）`;
}

/** 精簡距離文字（小地圖用）：850 m、12.3 km */
export function formatDistanceShort(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  return `${km < 100 ? km.toFixed(1) : Math.round(km)} km`;
}

/** 依目前地速估計到達時間（秒）；地速太低時回傳 null */
export function etaSeconds(distance: number, groundSpeedKt: number): number | null {
  if (groundSpeedKt < 30) return null;
  return distance / (groundSpeedKt * MS_PER_KT);
}

/** 時間文字：mm:ss 或 h:mm:ss */
export function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const mm = String(m).padStart(2, '0');
  const sss = String(ss).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${sss}` : `${mm}:${sss}`;
}

/** 跑道編號：磁/真航向除以 10 四捨五入，0 以 36 表示；回傳 [沿航向端, 反向端] */
export function runwayDesignators(headingDeg: number): [string, string] {
  const num = (h: number) => {
    let n = Math.round(normalizeDeg(h) / 10) % 36;
    if (n === 0) n = 36;
    return String(n).padStart(2, '0');
  };
  return [num(headingDeg), num(headingDeg + 180)];
}

/** 由世界資料建立地圖興趣點清單（機場、地標、城市） */
export function buildPois(layout: WorldLayout | null, airports: readonly WorldAirport[]): NavPoi[] {
  const pois: NavPoi[] = [];
  for (const a of airports) {
    const label = AIRPORT_NAMES[a.id] ?? { name: `${a.id} 機場`, short: a.id };
    pois.push({
      id: `apt_${a.id}`,
      kind: 'airport',
      name: label.name,
      shortName: label.short,
      x: a.x,
      z: a.z,
      runway: {
        headingDeg: a.heading_deg,
        lengthM: a.length_m,
        widthM: a.width_m,
        designators: runwayDesignators(a.heading_deg),
      },
    });
  }
  if (layout) {
    for (const l of layout.landmarks) {
      // 名稱中的括號補充說明不放進短名稱
      pois.push({ id: `lm_${l.id}`, kind: 'landmark', name: l.name, shortName: l.name.replace(/（.*）/, ''), x: l.x, z: l.z });
    }
    for (const zone of layout.sound_zones) {
      if (zone.type !== 'city' || !zone.name) continue;
      pois.push({ id: `city_${zone.id}`, kind: 'city', name: zone.name, shortName: zone.name, x: zone.x, z: zone.z });
    }
  }
  return pois;
}

/** 最近的興趣點（可限定種類）；清單為空時回傳 null */
export function nearestPoi(
  pois: readonly NavPoi[],
  x: number,
  z: number,
  kind?: NavPoiKind,
): { poi: NavPoi; distance: number; bearing: number } | null {
  let best: NavPoi | null = null;
  let bestD = Infinity;
  for (const p of pois) {
    if (kind && p.kind !== kind) continue;
    const d = distanceM(x, z, p.x, p.z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best ? { poi: best, distance: bestD, bearing: bearingDeg(x, z, best.x, best.z) } : null;
}

/**
 * 航跡記錄：每移動 minSpacingM 公尺記一點；超過上限時每隔一點刪除一點（保留整段航跡的形狀）。
 * 座標以交錯陣列 [x0, z0, x1, z1, …] 存放，方便繪圖迴圈直接讀取。
 */
export class TrackRecorder {
  private readonly coords: number[] = [];
  /** 每次清除時遞增，讓繪圖端知道航跡已重置 */
  public version = 0;

  constructor(
    public readonly minSpacingM = 120,
    public readonly maxPoints = 3000,
  ) {}

  public get length(): number {
    return this.coords.length / 2;
  }

  public get points(): readonly number[] {
    return this.coords;
  }

  /** 記錄目前位置；回傳是否新增了一點 */
  public push(x: number, z: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    const n = this.coords.length;
    if (n >= 2) {
      const lx = this.coords[n - 2];
      const lz = this.coords[n - 1];
      const d = Math.hypot(x - lx, z - lz);
      if (d < this.minSpacingM) return false;
      // 瞬間大幅位移（重置、傳送）視為新航跡
      if (d > 5000) this.clear();
    }
    this.coords.push(x, z);
    if (this.length > this.maxPoints) this.decimate();
    return true;
  }

  public clear(): void {
    this.coords.length = 0;
    this.version++;
  }

  /** 保留第一點與最後一點，中間每隔一點刪除 */
  private decimate(): void {
    const kept: number[] = [];
    const n = this.length;
    for (let i = 0; i < n; i++) {
      if (i % 2 === 0 || i === n - 1) kept.push(this.coords[i * 2], this.coords[i * 2 + 1]);
    }
    this.coords.length = 0;
    this.coords.push(...kept);
  }
}

/** 地圖視圖：中心點、比例（像素/公尺）、旋轉（航向朝上時為航向） */
export interface MapView {
  centerX: number;
  centerZ: number;
  /** 每公尺幾個像素 */
  pxPerM: number;
  /** 畫面向上方向的真方位（0 = 北方朝上） */
  upDeg: number;
  /** 畫布中心像素座標 */
  originPx: number;
  originPy: number;
}

/** 世界座標 → 畫面像素 */
export function worldToScreen(view: MapView, x: number, z: number): [number, number] {
  const dx = x - view.centerX;
  const dz = z - view.centerZ;
  const r = (view.upDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  // 先把世界向量轉到「畫面向上 = upDeg」的座標，再換成像素（畫面 y 向下）
  const east = dx * c - -dz * s;
  const north = dx * s + -dz * c;
  return [view.originPx + east * view.pxPerM, view.originPy - north * view.pxPerM];
}

/** 畫面像素 → 世界座標（worldToScreen 的反函數） */
export function screenToWorld(view: MapView, px: number, py: number): [number, number] {
  const east = (px - view.originPx) / view.pxPerM;
  const north = -(py - view.originPy) / view.pxPerM;
  const r = (view.upDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const dx = east * c + north * s;
  const dNorth = -east * s + north * c;
  return [view.centerX + dx, view.centerZ - dNorth];
}

/** 比例尺：選一個「好讀」的長度（1、2、5 × 10^n 公尺），使其像素長度不超過 maxPx */
export function niceScaleBar(pxPerM: number, maxPx: number): { meters: number; px: number; label: string } {
  const maxM = maxPx / pxPerM;
  const pow = Math.pow(10, Math.floor(Math.log10(maxM)));
  let meters = pow;
  for (const k of [5, 2, 1]) {
    if (k * pow <= maxM) {
      meters = k * pow;
      break;
    }
  }
  const label = meters >= 1000 ? `${meters / 1000} km` : `${meters} m`;
  return { meters, px: meters * pxPerM, label };
}
