// 小地圖與全景地圖共用的 Canvas 2D 繪圖函式。
// 所有疊加物件（航跡、機場、地標、任務航線）都先投影成螢幕座標再畫，文字因此永遠保持正立。

import {
  bearingTo,
  distanceM,
  worldToScreen,
  type MapView,
  type NavPoi,
  type NavPose,
  type TrackRecorder,
} from '../../game/navMath';
import { SKY_ISLES } from '../../sim/skyIslesLayout';
import type { MapRaster } from './mapRaster';

/** 任務工作串提供的地圖疊加資料（engine.missions.getMapOverlay()） */
export interface MissionMapOverlay {
  route: Array<{
    x: number;
    z: number;
    label: string;
    kind: 'waypoint' | 'orbit' | 'airport';
    radiusM: number;
    done: boolean;
    active: boolean;
  }>;
}

/** 地圖資料來源（由 App 組合後傳給小地圖與全景地圖） */
export interface MapDataSource {
  getPose(): NavPose | null;
  getMissionOverlay(): MissionMapOverlay | null;
  track: TrackRecorder;
  pois: readonly NavPoi[];
  /** 可飛行範圍半徑（以原點為圓心，公尺） */
  boundaryRadiusM: number;
}

export const MAP_COLORS = {
  track: 'rgba(103, 232, 249, 0.9)',
  trackHalo: 'rgba(4, 20, 26, 0.7)',
  target: '#f0abfc',
  targetLine: 'rgba(240, 171, 252, 0.95)',
  missionActive: '#e879f9',
  missionDone: 'rgba(148, 163, 184, 0.8)',
  missionPending: 'rgba(250, 232, 255, 0.9)',
  airport: '#f8fafc',
  airportLabel: '#ecfeff',
  /** 虛構主題島與其機場 */
  fictional: '#fcd34d',
  landmark: '#fcd34d',
  /** 浮光群島（虛構奇幻區域） */
  skyIsle: 'rgba(126, 190, 150, 0.85)',
  skyIsleEdge: 'rgba(216, 180, 254, 0.9)',
  skyRing: '#fde68a',
  city: 'rgba(226, 232, 240, 0.85)',
  boundary: 'rgba(248, 113, 113, 0.75)',
  aircraft: '#fde047',
  textHalo: 'rgba(3, 14, 18, 0.9)',
  north: '#f87171',
} as const;

/**
 * 依視圖畫出底圖。附加區域（金門、主題島等）疊在主網格之上：主網格在這些位置只有海面，
 * 且與地形取樣的優先順序相同。
 */
export function drawRaster(ctx: CanvasRenderingContext2D, raster: MapRaster, view: MapView, viewRadiusPx: number): void {
  drawRasterLayer(ctx, raster, view, viewRadiusPx);
  for (const extra of raster.extras) drawRasterLayer(ctx, extra, view, viewRadiusPx);
}

/** 畫單一張底圖（只取畫面附近的一塊來源影像，降低大圖縮放的成本） */
function drawRasterLayer(ctx: CanvasRenderingContext2D, raster: MapRaster, view: MapView, viewRadiusPx: number): void {
  const radiusM = viewRadiusPx / view.pxPerM;
  const mpp = raster.metersPerPx;
  const sx0 = Math.max(0, Math.floor((view.centerX - radiusM - raster.originX) / mpp));
  const sy0 = Math.max(0, Math.floor((view.centerZ - radiusM - raster.originZ) / mpp));
  const sx1 = Math.min(raster.canvas.width, Math.ceil((view.centerX + radiusM - raster.originX) / mpp));
  const sy1 = Math.min(raster.canvas.height, Math.ceil((view.centerZ + radiusM - raster.originZ) / mpp));
  if (sx1 <= sx0 || sy1 <= sy0) return;

  ctx.save();
  ctx.translate(view.originPx, view.originPy);
  ctx.rotate((-view.upDeg * Math.PI) / 180);
  ctx.scale(view.pxPerM, view.pxPerM);
  ctx.translate(-view.centerX, -view.centerZ);
  ctx.imageSmoothingEnabled = view.pxPerM * mpp < 3;
  ctx.drawImage(
    raster.canvas,
    sx0,
    sy0,
    sx1 - sx0,
    sy1 - sy0,
    raster.originX + sx0 * mpp,
    raster.originZ + sy0 * mpp,
    (sx1 - sx0) * mpp,
    (sy1 - sy0) * mpp,
  );
  ctx.restore();
}

/** 浮光群島：浮空島以圓形、光環以短線表示（不屬於地形網格，另外繪製） */
export function drawSkyIsles(ctx: CanvasRenderingContext2D, view: MapView): void {
  const { center, isles, rings } = SKY_ISLES;
  ctx.save();
  for (const isle of isles) {
    const [x, y] = worldToScreen(view, center.x + isle.x, center.z + isle.z);
    const r = Math.max(0.8, isle.r * view.pxPerM);
    ctx.fillStyle = MAP_COLORS.skyIsle;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (r > 3) {
      ctx.strokeStyle = MAP_COLORS.skyIsleEdge;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  // 光環太小時不畫，避免縮小後擠成一團
  if (view.pxPerM > 0.012) {
    ctx.strokeStyle = MAP_COLORS.skyRing;
    ctx.lineWidth = 2;
    for (const ring of rings) {
      const h = (ring.heading_deg * Math.PI) / 180;
      const half = Math.max(ring.inner_r, 3.5 / view.pxPerM);
      const dx = Math.cos(h) * half;
      const dz = Math.sin(h) * half;
      ctx.beginPath();
      ctx.moveTo(...worldToScreen(view, center.x + ring.x - dx, center.z + ring.z - dz));
      ctx.lineTo(...worldToScreen(view, center.x + ring.x + dx, center.z + ring.z + dz));
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** 帶描邊的文字（地圖上任何底色都看得清楚） */
export function haloText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  font: string,
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle',
): void {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = MAP_COLORS.textHalo;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** 可飛行範圍邊界（虛線圓） */
export function drawBoundary(ctx: CanvasRenderingContext2D, view: MapView, radiusM: number): void {
  if (!(radiusM > 0)) return;
  const [cx, cy] = worldToScreen(view, 0, 0);
  ctx.save();
  ctx.strokeStyle = MAP_COLORS.boundary;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.arc(cx, cy, radiusM * view.pxPerM, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** 飛行航跡 */
export function drawTrack(ctx: CanvasRenderingContext2D, view: MapView, track: TrackRecorder, pose: NavPose | null): void {
  const pts = track.points;
  if (pts.length < 2) return;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) {
    const [x, y] = worldToScreen(view, pts[i], pts[i + 1]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  if (pose) {
    const [x, y] = worldToScreen(view, pose.x, pose.z);
    ctx.lineTo(x, y);
  }
  ctx.strokeStyle = MAP_COLORS.trackHalo;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = MAP_COLORS.track;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

/** 文字標籤只畫在這個圓內（小地圖避免與羅盤環文字重疊） */
export interface LabelClip {
  cx: number;
  cy: number;
  r: number;
}

function insideClip(clip: LabelClip | undefined, x: number, y: number): boolean {
  return !clip || Math.hypot(x - clip.cx, y - clip.cy) <= clip.r;
}

/** 機場：依實際長寬畫出跑道（太小時以最小長度顯示），並標跑道編號 */
export function drawAirports(
  ctx: CanvasRenderingContext2D,
  view: MapView,
  pois: readonly NavPoi[],
  opts: { labels: boolean; fontPx: number; highlightId?: string | null; labelClip?: LabelClip },
): void {
  for (const p of pois) {
    if (p.kind !== 'airport' || !p.runway) continue;
    const rw = p.runway;
    const [cx, cy] = worldToScreen(view, p.x, p.z);
    const angle = ((rw.headingDeg - view.upDeg) * Math.PI) / 180;
    const lenPx = Math.max(10, rw.lengthM * view.pxPerM);
    const widPx = Math.max(3, rw.widthM * view.pxPerM);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    // 機場範圍圓（讓縮小時也找得到）
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(lenPx * 0.62, 9), 0, Math.PI * 2);
    ctx.strokeStyle = p.id === opts.highlightId ? MAP_COLORS.target : p.fictional ? MAP_COLORS.fictional : 'rgba(248, 250, 252, 0.7)';
    ctx.lineWidth = p.id === opts.highlightId ? 2.5 : 1.5;
    // 虛構機場：虛線範圍圓
    if (p.fictional) ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(-widPx / 2 - 1, -lenPx / 2 - 1, widPx + 2, lenPx + 2);
    ctx.fillStyle = MAP_COLORS.airport;
    ctx.fillRect(-widPx / 2, -lenPx / 2, widPx, lenPx);
    ctx.restore();

    if (opts.labels && insideClip(opts.labelClip, cx, cy)) {
      const r = Math.max(lenPx * 0.62, 9);
      haloText(ctx, p.fictional ? `${p.name}（虛構）` : p.name, cx, cy - r - opts.fontPx * 0.75, p.fictional ? MAP_COLORS.fictional : MAP_COLORS.airportLabel, `700 ${opts.fontPx}px "Noto Sans TC", sans-serif`);
      // 跑道兩端編號（跑道夠長時才標）
      if (lenPx > 46) {
        const dx = Math.sin(angle);
        const dy = -Math.cos(angle);
        const off = lenPx / 2 + opts.fontPx * 0.8;
        const small = `600 ${Math.round(opts.fontPx * 0.8)}px "JetBrains Mono", monospace`;
        // 沿航向端的編號寫在跑道起點（航機從反向端起飛前看到的是本端編號）
        haloText(ctx, rw.designators[0], cx - dx * off, cy - dy * off, '#e2e8f0', small);
        haloText(ctx, rw.designators[1], cx + dx * off, cy + dy * off, '#e2e8f0', small);
      }
    }
  }
}

/** 標籤外框 [左, 上, 右, 下]（畫面像素） */
export type LabelBox = readonly [number, number, number, number];
/** 與已放置的標籤都不重疊時登記並回傳 true；重疊則回傳 false（不畫，標記仍在） */
export function reserveLabel(placed: LabelBox[], box: LabelBox): boolean {
  if (placed.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) return false;
  placed.push(box);
  return true;
}

/** 地標與城市名稱：地標密集時（例如台北市區）只畫不重疊的名稱，放大後陸續出現；目標地標優先 */
export function drawLandmarks(
  ctx: CanvasRenderingContext2D,
  view: MapView,
  pois: readonly NavPoi[],
  opts: { cities: boolean; fontPx: number; useShortName: boolean; highlightId?: string | null; labelClip?: LabelClip },
): void {
  const placed: LabelBox[] = [];
  const labels: Array<{ name: string; x: number; y: number }> = [];
  for (const p of pois) {
    if (p.kind === 'airport') continue;
    if (p.kind === 'city' && !opts.cities) continue;
    const [x, y] = worldToScreen(view, p.x, p.z);
    const name = opts.useShortName ? p.shortName : p.name;
    const showLabel = insideClip(opts.labelClip, x, y);
    if (p.kind === 'city') {
      if (!showLabel) continue;
      haloText(ctx, name, x, y, MAP_COLORS.city, `500 ${Math.round(opts.fontPx * 0.92)}px "Noto Sans TC", sans-serif`);
      continue;
    }
    const s = 4.5;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = p.id === opts.highlightId ? MAP_COLORS.target : MAP_COLORS.landmark;
    ctx.strokeStyle = MAP_COLORS.textHalo;
    ctx.lineWidth = 1.5;
    ctx.fillRect(-s, -s, s * 2, s * 2);
    ctx.strokeRect(-s, -s, s * 2, s * 2);
    ctx.restore();
    if (!showLabel) continue;
    if (p.id === opts.highlightId) labels.unshift({ name, x, y });
    else labels.push({ name, x, y });
  }
  const font = `600 ${opts.fontPx}px "Noto Sans TC", sans-serif`;
  ctx.save();
  ctx.font = font;
  const visible = labels.filter((l) => {
    const h = opts.fontPx * 0.62;
    return reserveLabel(placed, [l.x + 6, l.y - h, l.x + 10 + ctx.measureText(l.name).width, l.y + h]);
  });
  ctx.restore();
  for (const l of visible) haloText(ctx, l.name, l.x + 8, l.y, '#fef3c7', font, 'left');
}

/** 任務航線（任務工作串提供；無任務時不畫） */
export function drawMission(ctx: CanvasRenderingContext2D, view: MapView, overlay: MissionMapOverlay | null, fontPx: number): void {
  if (!overlay || !Array.isArray(overlay.route) || overlay.route.length === 0) return;
  const route = overlay.route;
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = MAP_COLORS.missionPending;
  ctx.beginPath();
  route.forEach((wp, i) => {
    const [x, y] = worldToScreen(view, wp.x, wp.z);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.setLineDash([]);
  for (const wp of route) {
    const [x, y] = worldToScreen(view, wp.x, wp.z);
    const color = wp.active ? MAP_COLORS.missionActive : wp.done ? MAP_COLORS.missionDone : MAP_COLORS.missionPending;
    if (wp.kind === 'orbit' && wp.radiusM > 0) {
      ctx.beginPath();
      ctx.arc(x, y, Math.max(6, wp.radiusM * view.pxPerM), 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = wp.active ? 2.5 : 1.5;
      ctx.stroke();
    }
    // 航點符號：四角星（航空圖常見的航點標記簡化）
    const r = wp.active ? 7 : 5;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const rr = k % 2 === 0 ? r : r * 0.4;
      const px = x + Math.sin(a) * rr;
      const py = y - Math.cos(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = MAP_COLORS.textHalo;
    ctx.lineWidth = 1;
    ctx.stroke();
    if (wp.label) haloText(ctx, wp.label, x, y + r + fontPx * 0.7, color, `600 ${fontPx}px "Noto Sans TC", sans-serif`);
  }
  ctx.restore();
}

/** 從飛機到目的地的直飛線 */
export function drawTargetLine(ctx: CanvasRenderingContext2D, view: MapView, pose: NavPose, target: NavPoi): void {
  const [ax, ay] = worldToScreen(view, pose.x, pose.z);
  const [tx, ty] = worldToScreen(view, target.x, target.z);
  ctx.save();
  ctx.strokeStyle = MAP_COLORS.targetLine;
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 6]);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  ctx.restore();
}

/** 飛機符號（機頭朝向 headingDeg − upDeg）；另畫一條航跡方向預測線 */
export function drawAircraft(ctx: CanvasRenderingContext2D, view: MapView, pose: NavPose, size: number, predictPx = 0): void {
  const [x, y] = worldToScreen(view, pose.x, pose.z);
  if (predictPx > 0 && pose.groundSpeedKt > 30) {
    const a = ((pose.trackDeg - view.upDeg) * Math.PI) / 180;
    ctx.save();
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(a) * predictPx, y - Math.cos(a) * predictPx);
    ctx.stroke();
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(((pose.headingDeg - view.upDeg) * Math.PI) / 180);
  const s = size / 2;
  // 簡化客機剪影：機身、主翼、水平尾翼
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.14, -s * 0.62);
  ctx.lineTo(s * 0.14, -s * 0.18);
  ctx.lineTo(s * 0.95, s * 0.2);
  ctx.lineTo(s * 0.95, s * 0.36);
  ctx.lineTo(s * 0.14, s * 0.16);
  ctx.lineTo(s * 0.12, s * 0.62);
  ctx.lineTo(s * 0.42, s * 0.84);
  ctx.lineTo(s * 0.42, s * 0.96);
  ctx.lineTo(0, s * 0.86);
  ctx.lineTo(-s * 0.42, s * 0.96);
  ctx.lineTo(-s * 0.42, s * 0.84);
  ctx.lineTo(-s * 0.12, s * 0.62);
  ctx.lineTo(-s * 0.14, s * 0.16);
  ctx.lineTo(-s * 0.95, s * 0.36);
  ctx.lineTo(-s * 0.95, s * 0.2);
  ctx.lineTo(-s * 0.14, -s * 0.18);
  ctx.lineTo(-s * 0.14, -s * 0.62);
  ctx.closePath();
  ctx.fillStyle = MAP_COLORS.aircraft;
  ctx.strokeStyle = MAP_COLORS.textHalo;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

/** 指北針玫瑰（全景地圖左上角） */
export function drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, upDeg: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(5, 20, 25, 0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.rotate((-upDeg * Math.PI) / 180);
  for (let d = 0; d < 360; d += 30) {
    const a = (d * Math.PI) / 180;
    const inner = d % 90 === 0 ? r * 0.72 : r * 0.84;
    ctx.beginPath();
    ctx.moveTo(Math.sin(a) * inner, -Math.cos(a) * inner);
    ctx.lineTo(Math.sin(a) * r * 0.96, -Math.cos(a) * r * 0.96);
    ctx.strokeStyle = 'rgba(209, 250, 229, 0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // 北針（紅）與南針（淺色）
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.62);
  ctx.lineTo(r * 0.13, 0);
  ctx.lineTo(-r * 0.13, 0);
  ctx.closePath();
  ctx.fillStyle = MAP_COLORS.north;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, r * 0.62);
  ctx.lineTo(r * 0.13, 0);
  ctx.lineTo(-r * 0.13, 0);
  ctx.closePath();
  ctx.fillStyle = '#e2e8f0';
  ctx.fill();
  const labels: Array<[string, number, string]> = [
    ['北', 0, MAP_COLORS.north],
    ['東', 90, '#d1fae5'],
    ['南', 180, '#d1fae5'],
    ['西', 270, '#d1fae5'],
  ];
  for (const [t, d, c] of labels) {
    const a = (d * Math.PI) / 180;
    ctx.save();
    ctx.translate(Math.sin(a) * r * 1.0, -Math.cos(a) * r * 1.0);
    ctx.rotate((upDeg * Math.PI) / 180);
    haloText(ctx, t, 0, 0, c, `700 ${Math.round(r * 0.36)}px "Noto Sans TC", sans-serif`);
    ctx.restore();
  }
  ctx.restore();
}

/** 目的地方位與距離（給資訊列用） */
export function targetInfo(pose: NavPose, target: NavPoi): { bearing: number; distance: number } {
  return { bearing: bearingTo(pose.x, pose.z, target.x, target.z), distance: distanceM(pose.x, pose.z, target.x, target.z) };
}

/** 依 devicePixelRatio 調整畫布實際解析度；回傳 CSS 像素尺寸 */
export function fitCanvas(canvas: HTMLCanvasElement): { w: number; h: number; dpr: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  return { w, h, dpr };
}
