// AR 飛行指引 HUD（世界地圖計畫 H1）的純計算：把世界座標與方向投影到螢幕，組成每幀的 HudFrame。
// 不依賴 DOM，可單元測試；所有輸出寫入預先配置的物件，每幀零動態配置。
// 座標：+X = 東、−Z = 北、+Y = 上；航向 0° = 北、90° = 東。

import * as THREE from 'three';

export type HudMode = 'off' | 'compact' | 'full';
export const HUD_MODES: readonly HudMode[] = ['off', 'compact', 'full'];
export type HudColor = 'cyan' | 'green';

export function nextHudMode(mode: HudMode): HudMode {
  return HUD_MODES[(HUD_MODES.indexOf(mode) + 1) % HUD_MODES.length];
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** 在相機前方（齊次座標 w > 0） */
  inFront: boolean;
  /** 在相機後方（w < 0）；正側面（w ≈ 0）兩者皆為 false */
  behind?: boolean;
}

const _v4 = new THREE.Vector4();

/**
 * 投影到螢幕像素（左上為原點）。w = 1 為位置、w = 0 為方向（無限遠點，與距離無關，適合飛行路徑向量與地平線）。
 * viewProj = camera.projectionMatrix × camera.matrixWorldInverse。
 */
export function projectToScreen(
  viewProj: THREE.Matrix4,
  x: number,
  y: number,
  z: number,
  w: 0 | 1,
  width: number,
  height: number,
  out: ScreenPoint,
): ScreenPoint {
  _v4.set(x, y, z, w).applyMatrix4(viewProj);
  const cw = _v4.w;
  out.inFront = cw > 1e-6;
  out.behind = cw < -1e-6;
  // 相機後方的點以 |w| 除，維持左右方向正確（畫面外箭頭用）
  const d = Math.abs(cw) < 1e-6 ? 1e-6 : Math.abs(cw);
  const nx = _v4.x / d;
  const ny = _v4.y / d;
  out.x = ((nx + 1) / 2) * width;
  out.y = ((1 - ny) / 2) * height;
  return out;
}

/** 畫面外目標的邊緣箭頭：由畫面中心往目標方向，夾在內縮 margin 的矩形邊上 */
export function clampToEdge(
  p: ScreenPoint,
  width: number,
  height: number,
  marginX: number,
  marginY: number,
  out: { x: number; y: number; angle: number },
): void {
  const cx = width / 2;
  const cy = height / 2;
  const dx = p.x - cx;
  let dy = p.y - cy;
  // projectToScreen 以 |w| 相除，後方點的左右上下已與相機座標一致；
  // 正後方附近無法判斷方向時，指向下方（「回頭」）
  if (p.behind && Math.abs(dx) < 1 && Math.abs(dy) < 1) dy = 1;
  const hw = Math.max(1, cx - marginX);
  const hh = Math.max(1, cy - marginY);
  const s = 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh, 1e-9);
  out.x = cx + dx * s;
  out.y = cy + dy * s;
  out.angle = Math.atan2(dy, dx);
}

export interface HudWaypointInput {
  label: string;
  x: number;
  /** 標示高度（公尺 MSL） */
  y: number;
  z: number;
  minFt: number | null;
  maxFt: number | null;
}

export interface HudRunwayLabelInput {
  runway: string;
  x: number;
  y: number;
  z: number;
}

export interface HudInput {
  mode: HudMode;
  width: number;
  height: number;
  viewProj: THREE.Matrix4;
  /** 飛機速度（m/s，世界座標） */
  velocity: THREE.Vector3;
  /** 相機前方的水平航向（度） */
  cameraHeadingDeg: number;
  aircraftX: number;
  aircraftZ: number;
  groundSpeedKt: number;
  onGround: boolean;
  waypoint: HudWaypointInput | null;
  /** 15 km 內的跑道頭（標示跑道編號） */
  runwayLabels: readonly HudRunwayLabelInput[];
}

export const HUD_MAX_RUNWAY_LABELS = 8;
/** 地平線上的航向刻度：相機航向 ±40°，每 10° 一格 */
export const HUD_HEADING_TICKS = 9;

export interface HudFrame {
  mode: HudMode;
  fpv: { visible: boolean; x: number; y: number };
  horizon: { visible: boolean; x1: number; y1: number; x2: number; y2: number };
  ticks: Array<{ visible: boolean; x: number; y: number; deg: number }>;
  waypoint: {
    visible: boolean;
    onScreen: boolean;
    x: number;
    y: number;
    angle: number;
    label: string;
    distanceM: number;
    etaSec: number | null;
    minFt: number | null;
    maxFt: number | null;
  };
  runwayLabels: Array<{ visible: boolean; x: number; y: number; text: string }>;
}

export function createHudFrame(): HudFrame {
  return {
    mode: 'compact',
    fpv: { visible: false, x: 0, y: 0 },
    horizon: { visible: false, x1: 0, y1: 0, x2: 0, y2: 0 },
    ticks: Array.from({ length: HUD_HEADING_TICKS }, () => ({ visible: false, x: 0, y: 0, deg: 0 })),
    waypoint: {
      visible: false,
      onScreen: false,
      x: 0,
      y: 0,
      angle: 0,
      label: '',
      distanceM: 0,
      etaSec: null,
      minFt: null,
      maxFt: null,
    },
    runwayLabels: Array.from({ length: HUD_MAX_RUNWAY_LABELS }, () => ({ visible: false, x: 0, y: 0, text: '' })),
  };
}

const DEG = Math.PI / 180;
const MS_PER_KT = 1852 / 3600;
/** 飛行路徑向量需要的最低速度（m/s）；太慢時方向不穩定 */
const FPV_MIN_SPEED_MS = 15;
/** 畫面外箭頭的內縮邊界：避開左右的速度帶、高度帶與上方模式列（像素） */
const EDGE_MARGIN_X_PX = 240;
const EDGE_MARGIN_Y_PX = 140;

const _p: ScreenPoint = { x: 0, y: 0, inFront: false, behind: false };
const _q: ScreenPoint = { x: 0, y: 0, inFront: false, behind: false };
const _edge = { x: 0, y: 0, angle: 0 };

function onScreen(p: ScreenPoint, w: number, h: number, mx: number, my = mx): boolean {
  return p.inFront && p.x >= mx && p.x <= w - mx && p.y >= my && p.y <= h - my;
}

/** 組成本幀 HUD 資料（寫入 out） */
export function buildHudFrame(input: HudInput, out: HudFrame): HudFrame {
  const { width: W, height: H, viewProj: vp } = input;
  out.mode = input.mode;
  const active = input.mode !== 'off';

  // 1. 飛行路徑向量：速度方向的無限遠點（地面滑行時不顯示）
  const v = input.velocity;
  const speed = v.length();
  out.fpv.visible = false;
  if (active && !input.onGround && speed > FPV_MIN_SPEED_MS) {
    projectToScreen(vp, v.x, v.y, v.z, 0, W, H, _p);
    if (onScreen(_p, W, H, 0)) {
      out.fpv.visible = true;
      out.fpv.x = _p.x;
      out.fpv.y = _p.y;
    }
  }

  // 2. 對齊地平線：相機航向 ±40° 兩個水平方向的無限遠點連線
  out.horizon.visible = false;
  if (active) {
    const h = input.cameraHeadingDeg * DEG;
    const a = h - 40 * DEG;
    const b = h + 40 * DEG;
    projectToScreen(vp, Math.sin(a), 0, -Math.cos(a), 0, W, H, _p);
    projectToScreen(vp, Math.sin(b), 0, -Math.cos(b), 0, W, H, _q);
    if (_p.inFront && _q.inFront) {
      out.horizon.visible = true;
      out.horizon.x1 = _p.x;
      out.horizon.y1 = _p.y;
      out.horizon.x2 = _q.x;
      out.horizon.y2 = _q.y;
    }
  }

  // 3. 航向刻度（完整模式）：地平線上每 10°
  const base = Math.round(input.cameraHeadingDeg / 10) * 10 - 40;
  for (let i = 0; i < HUD_HEADING_TICKS; i++) {
    const t = out.ticks[i];
    t.visible = false;
    if (input.mode !== 'full') continue;
    const deg = (((base + i * 10) % 360) + 360) % 360;
    projectToScreen(vp, Math.sin(deg * DEG), 0, -Math.cos(deg * DEG), 0, W, H, _p);
    if (!onScreen(_p, W, H, 0)) continue;
    t.visible = true;
    t.x = _p.x;
    t.y = _p.y;
    t.deg = deg;
  }

  // 4. 航點標示：畫面內畫菱形與文字，畫面外以邊緣箭頭指示
  const wp = input.waypoint;
  const o = out.waypoint;
  o.visible = false;
  if (active && wp) {
    projectToScreen(vp, wp.x, wp.y, wp.z, 1, W, H, _p);
    o.visible = true;
    o.label = wp.label;
    o.distanceM = Math.hypot(wp.x - input.aircraftX, wp.z - input.aircraftZ);
    o.etaSec = input.groundSpeedKt >= 30 ? o.distanceM / (input.groundSpeedKt * MS_PER_KT) : null;
    o.minFt = wp.minFt;
    o.maxFt = wp.maxFt;
    // 小畫面時邊界按比例縮小
    const mx = Math.min(EDGE_MARGIN_X_PX, W * 0.2);
    const my = Math.min(EDGE_MARGIN_Y_PX, H * 0.2);
    o.onScreen = onScreen(_p, W, H, mx, my);
    if (o.onScreen) {
      o.x = _p.x;
      o.y = _p.y;
      o.angle = 0;
    } else {
      clampToEdge(_p, W, H, mx, my, _edge);
      o.x = _edge.x;
      o.y = _edge.y;
      o.angle = _edge.angle;
    }
  }

  // 5. 跑道編號（跑道外框本身由 3D 世界層繪製）
  for (let i = 0; i < HUD_MAX_RUNWAY_LABELS; i++) {
    const lab = out.runwayLabels[i];
    lab.visible = false;
    const src = input.runwayLabels[i];
    if (!active || !src) continue;
    projectToScreen(vp, src.x, src.y, src.z, 1, W, H, _p);
    if (!onScreen(_p, W, H, 0)) continue;
    lab.visible = true;
    lab.x = _p.x;
    lab.y = _p.y;
    lab.text = src.runway;
  }
  return out;
}

/** 距離文字：1 km 以上顯示公里（一位小數），以下顯示公尺 */
export function formatHudDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m / 10) * 10} m`;
}

/** 到達時間文字 m:ss */
export function formatHudEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--:--';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
