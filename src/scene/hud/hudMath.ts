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

/** 飛行階段（與 src/guidance/flightPhase.ts 相同字串） */
export type HudPhase =
  | 'parked'
  | 'taxi'
  | 'takeoffRoll'
  | 'climb'
  | 'cruise'
  | 'descent'
  | 'approach'
  | 'final'
  | 'rollout'
  | 'crashed';

/** 進場資料（來自 guidance 的 ApproachGeometry） */
export interface HudApproachInput {
  /** 下滑道偏差（度；正值 = 偏高） */
  glideDevDeg: number;
  /** 航向道偏差（度；正值 = 在中心線右側） */
  locDevDeg: number;
  /** 至跑道頭水平距離（公尺） */
  distanceM: number;
}

/** 目的地為機場時的落地跑道頭（下降點與航線框下降剖面用） */
export interface HudLandingInput {
  x: number;
  z: number;
  elevationM: number;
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
  // ---- H2 ----
  phase: HudPhase;
  /** 飛機高度（公尺 MSL） */
  altitudeM: number;
  aglFt: number;
  verticalSpeedFpm: number;
  elapsedSec: number;
  approach: HudApproachInput | null;
  landing: HudLandingInput | null;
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
  /** 航線框（3D 世界層）：中心點 xyz × count、框面朝向（航跡方位，弧度） */
  route: { count: number; centers: Float32Array; headingRad: number };
  /** 下降點（T/D） */
  tod: { visible: boolean; onScreen: boolean; x: number; y: number; distanceM: number };
  /** 下滑道／航向道偏差刻度（點數，±2 為滿刻度；正值 = 指示菱形往下／往左） */
  glide: { visible: boolean; gsDots: number; locDots: number };
  /** −3° 參考線（相機航向兩側） */
  gsRef: { visible: boolean; x1: number; y1: number; x2: number; y2: number };
  /** 拉平提示 */
  flare: { visible: boolean; raFt: number; flash: boolean };
  /** 本幀各元素是否啟用（依模式與飛行階段自動精簡） */
  show: HudVisibility;
}

export interface HudVisibility {
  fpv: boolean;
  horizon: boolean;
  ticks: boolean;
  waypoint: boolean;
  eta: boolean;
  runway: boolean;
  route: boolean;
  tod: boolean;
  glide: boolean;
  flare: boolean;
}

/** 航線框：最多 8 框、每 1.5 km 一框（計畫書：每 1–2 km 一框、最多 8 框） */
export const HUD_ROUTE_MAX = 8;
export const HUD_ROUTE_SPACING_M = 1500;
/** 下降剖面角度（度）與瞄準點距跑道頭（公尺） */
export const HUD_DESCENT_DEG = 3;
const HUD_AIM_M = 300;
/** 自動精簡：離地低於此高度隱藏航線框與航點（呎） */
export const HUD_LOW_AGL_FT = 200;
/** 拉平提示高度（呎） */
export const HUD_FLARE_FT = 50;
/** 下滑道滿刻度（度，2 點）與航向道滿刻度（度，2 點）（參考一般 ILS 顯示比例，需驗證） */
const GS_FULL_DEG = 0.7;
const LOC_FULL_DEG = 2.5;

const GROUND_PHASES: ReadonlySet<HudPhase> = new Set(['parked', 'taxi', 'takeoffRoll', 'rollout', 'crashed']);

/**
 * 依模式與飛行階段決定顯示哪些元素（計畫書「依階段自動精簡」）：
 * - 地面：只顯示航向（地平線＋刻度）
 * - 離地 200 呎以下：只留 FPV、地平線、跑道外框、下滑道與拉平提示
 * - 精簡模式：不畫航線框、下降點、航向刻度與預計時間
 */
export function hudVisibility(mode: HudMode, phase: HudPhase, onGround: boolean, aglFt: number, out: HudVisibility): HudVisibility {
  const on = mode !== 'off';
  const full = mode === 'full';
  const ground = onGround || GROUND_PHASES.has(phase);
  const low = !ground && aglFt < HUD_LOW_AGL_FT;
  out.horizon = on;
  out.ticks = on && (full || ground);
  out.fpv = on && !ground;
  out.runway = on && !ground;
  out.waypoint = on && !ground && !low;
  out.eta = full && out.waypoint;
  out.route = full && !ground && !low && phase !== 'final';
  out.tod = full && !ground && !low;
  out.glide = on && !ground && (phase === 'approach' || phase === 'final');
  out.flare = on && !ground;
  return out;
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
    route: { count: 0, centers: new Float32Array(HUD_ROUTE_MAX * 3), headingRad: 0 },
    tod: { visible: false, onScreen: false, x: 0, y: 0, distanceM: 0 },
    glide: { visible: false, gsDots: 0, locDots: 0 },
    gsRef: { visible: false, x1: 0, y1: 0, x2: 0, y2: 0 },
    flare: { visible: false, raFt: 0, flash: false },
    show: { fpv: false, horizon: false, ticks: false, waypoint: false, eta: false, runway: false, route: false, tod: false, glide: false, flare: false },
  };
}

/**
 * 沿航線的目標高度（公尺）：維持目前高度朝目標高度以不超過 3° 的梯度變化；
 * 目的地為機場時，再以 3° 下降剖面（經瞄準點）為上限。distToGoM = 該點到航點的水平距離。
 */
export function routeAltitudeM(
  currentM: number,
  alongM: number,
  distToGoM: number,
  targetM: number | null,
  landing: HudLandingInput | null,
): number {
  const tan = Math.tan(HUD_DESCENT_DEG * DEG);
  let alt = currentM;
  if (targetM !== null) {
    const maxChange = tan * alongM;
    alt = currentM + Math.max(-maxChange, Math.min(maxChange, targetM - currentM));
  }
  if (landing) {
    const profile = landing.elevationM + tan * (Math.max(0, distToGoM) + HUD_AIM_M);
    alt = Math.min(alt, profile);
  }
  return alt;
}

/** 下降點距目的地（公尺）：由目前高度以 3° 下降到瞄準點所需的水平距離 */
export function todDistanceM(altitudeM: number, landing: HudLandingInput): number {
  return Math.max(0, (altitudeM - landing.elevationM) / Math.tan(HUD_DESCENT_DEG * DEG) - HUD_AIM_M);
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
  const show = hudVisibility(input.mode, input.phase, input.onGround, input.aglFt, out.show);

  // 1. 飛行路徑向量：速度方向的無限遠點（地面滑行時不顯示）
  const v = input.velocity;
  const speed = v.length();
  out.fpv.visible = false;
  if (show.fpv && speed > FPV_MIN_SPEED_MS) {
    projectToScreen(vp, v.x, v.y, v.z, 0, W, H, _p);
    if (onScreen(_p, W, H, 0)) {
      out.fpv.visible = true;
      out.fpv.x = _p.x;
      out.fpv.y = _p.y;
    }
  }

  // 2. 對齊地平線：相機航向 ±40° 兩個水平方向的無限遠點連線
  out.horizon.visible = false;
  if (show.horizon) {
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
    if (!show.ticks) continue;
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
  if (show.waypoint && wp) {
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
    if (!show.runway || !src) continue;
    projectToScreen(vp, src.x, src.y, src.z, 1, W, H, _p);
    if (!onScreen(_p, W, H, 0)) continue;
    lab.visible = true;
    lab.x = _p.x;
    lab.y = _p.y;
    lab.text = src.runway;
  }

  // 6. 航線框：由飛機朝航點，每 1.5 km 一框，高度依 routeAltitudeM
  const route = out.route;
  route.count = 0;
  if (show.route && wp) {
    const dx = wp.x - input.aircraftX;
    const dz = wp.z - input.aircraftZ;
    const dist = Math.hypot(dx, dz);
    if (dist > HUD_ROUTE_SPACING_M) {
      const ux = dx / dist;
      const uz = dz / dist;
      route.headingRad = Math.atan2(ux, -uz);
      // 目的地為機場時，最後 3 km 交給進場框門與跑道外框
      const stop = input.landing ? dist - 3000 : dist - 200;
      // 有高度限制時朝標示高度變化；否則維持目前高度（目的地為機場時再套下降剖面）
      const targetM = wp.minFt !== null || wp.maxFt !== null ? wp.y : null;
      for (let i = 0; i < HUD_ROUTE_MAX; i++) {
        const along = HUD_ROUTE_SPACING_M * (i + 1);
        if (along > stop) break;
        const c = route.centers;
        c[i * 3] = input.aircraftX + ux * along;
        c[i * 3 + 2] = input.aircraftZ + uz * along;
        c[i * 3 + 1] = routeAltitudeM(input.altitudeM, along, dist - along, targetM, input.landing);
        route.count++;
      }
    }
  }

  // 7. 下降點：目的地為機場且尚未到達下降點
  const tod = out.tod;
  tod.visible = false;
  if (show.tod && wp && input.landing) {
    const L = input.landing;
    const distToGo = Math.hypot(L.x - input.aircraftX, L.z - input.aircraftZ);
    const need = todDistanceM(input.altitudeM, L);
    const ahead = distToGo - need;
    if (ahead > 300) {
      const ux = (L.x - input.aircraftX) / distToGo;
      const uz = (L.z - input.aircraftZ) / distToGo;
      projectToScreen(vp, input.aircraftX + ux * ahead, input.altitudeM, input.aircraftZ + uz * ahead, 1, W, H, _p);
      tod.visible = true;
      tod.distanceM = ahead;
      tod.onScreen = onScreen(_p, W, H, 0);
      tod.x = _p.x;
      tod.y = _p.y;
    }
  }

  // 8. 下滑道／航向道偏差與 −3° 參考線（進場、五邊）
  const gl = out.glide;
  gl.visible = false;
  out.gsRef.visible = false;
  if (show.glide && input.approach && input.approach.distanceM < 15000) {
    gl.visible = true;
    gl.gsDots = Math.max(-2.5, Math.min(2.5, (input.approach.glideDevDeg / GS_FULL_DEG) * 2));
    gl.locDots = Math.max(-2.5, Math.min(2.5, (input.approach.locDevDeg / LOC_FULL_DEG) * 2));
    const h = input.cameraHeadingDeg * DEG;
    const pitch = -HUD_DESCENT_DEG * DEG;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const a = h - 6 * DEG;
    const b = h + 6 * DEG;
    projectToScreen(vp, Math.sin(a) * cp, sp, -Math.cos(a) * cp, 0, W, H, _p);
    projectToScreen(vp, Math.sin(b) * cp, sp, -Math.cos(b) * cp, 0, W, H, _q);
    if (_p.inFront && _q.inFront) {
      out.gsRef.visible = true;
      out.gsRef.x1 = _p.x;
      out.gsRef.y1 = _p.y;
      out.gsRef.x2 = _q.x;
      out.gsRef.y2 = _q.y;
    }
  }

  // 9. 拉平提示：離地 50 呎以下且在下降
  const fl = out.flare;
  fl.visible = show.flare && input.aglFt < HUD_FLARE_FT && input.verticalSpeedFpm < -50;
  fl.raFt = Math.max(0, Math.round(input.aglFt));
  fl.flash = Math.floor(input.elapsedSec * 3) % 2 === 0;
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
