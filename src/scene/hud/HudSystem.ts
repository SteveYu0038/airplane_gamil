// AR 飛行指引 HUD（世界地圖計畫 H1）：
// - 3D 世界層：15 km 內機場的跑道外框與延伸中心線（不受霧影響、永遠畫在最上層，如同投影在 HUD 玻璃上）
// - 螢幕層：單一 2D canvas，於引擎繪製迴圈中直接繪製（不經 React 狀態）——飛行路徑向量、地平線、航點、跑道編號
// 資料計算在 hudMath.ts（純函式、可測試）；本檔只負責繪製，每幀零動態配置（文字字串除外）。

import * as THREE from 'three';
import { runwayEnds, type RunwayEnd } from '../../guidance/navMath';
import type { WorldAirport } from '../../sim/terrainData';
import {
  buildHudFrame,
  createHudFrame,
  formatHudDistance,
  formatHudEta,
  HUD_MAX_RUNWAY_LABELS,
  type HudColor,
  type HudFrame,
  type HudInput,
  type HudMode,
  type HudRunwayLabelInput,
  type HudWaypointInput,
} from './hudMath';

/** 顯示跑道外框與編號的距離（公尺，計畫書：距跑道 15 km 內） */
export const HUD_RUNWAY_RANGE_M = 15000;
/** 延伸中心線長度與虛線段長（公尺） */
const CENTERLINE_EXT_M = 4000;
const DASH_M = 160;

const COLORS: Record<HudColor, { css: string; hex: number }> = {
  cyan: { css: '#67e8f9', hex: 0x67e8f9 },
  green: { css: '#4ade80', hex: 0x4ade80 },
};

const DEG = Math.PI / 180;

interface RunwayItem {
  airport: WorldAirport;
  ends: RunwayEnd[];
  lines: THREE.LineSegments;
}

export interface HudUpdate {
  camera: THREE.PerspectiveCamera;
  velocity: THREE.Vector3;
  aircraftX: number;
  aircraftZ: number;
  groundSpeedKt: number;
  onGround: boolean;
  waypoint: HudWaypointInput | null;
  /** 0..1：日夜亮度（白天 1、黃昏 0.8、夜間 0.55） */
  brightness: number;
}

export class HudSystem {
  public readonly group = new THREE.Group();
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly material: THREE.LineBasicMaterial;
  private readonly runways: RunwayItem[] = [];
  private readonly frame: HudFrame = createHudFrame();
  private readonly viewProj = new THREE.Matrix4();
  private readonly camDir = new THREE.Vector3();
  private readonly labelInputs: HudRunwayLabelInput[] = [];
  private readonly input: HudInput;
  private mode: HudMode = 'compact';
  private color: HudColor = 'cyan';
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private drawnEmpty = false;

  constructor(private readonly container: HTMLElement, airports: readonly WorldAirport[], private readonly pixelRatio: () => number) {
    this.group.name = 'HudWorldLayer';
    this.material = new THREE.LineBasicMaterial({
      color: COLORS.cyan.hex,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    for (const a of airports) {
      const lines = new THREE.LineSegments(buildRunwayGeometry(a), this.material);
      lines.name = `HudRunway_${a.id}`;
      lines.renderOrder = 20;
      lines.frustumCulled = false;
      lines.visible = false;
      this.group.add(lines);
      this.runways.push({ airport: a, ends: runwayEnds(a), lines });
    }
    for (let i = 0; i < HUD_MAX_RUNWAY_LABELS; i++) this.labelInputs.push({ runway: '', x: 0, y: 0, z: 0 });

    this.canvas = document.createElement('canvas');
    this.canvas.dataset.testid = 'hud-canvas';
    Object.assign(this.canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '1',
    } satisfies Partial<CSSStyleDeclaration>);
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this.input = {
      mode: this.mode,
      width: 1,
      height: 1,
      viewProj: this.viewProj,
      velocity: new THREE.Vector3(),
      cameraHeadingDeg: 0,
      aircraftX: 0,
      aircraftZ: 0,
      groundSpeedKt: 0,
      onGround: true,
      waypoint: null,
      runwayLabels: [],
    };
    document.body.dataset.hudMode = this.mode;
  }

  getMode(): HudMode {
    return this.mode;
  }

  setMode(mode: HudMode): void {
    this.mode = mode;
    document.body.dataset.hudMode = mode;
  }

  setColor(color: HudColor): void {
    this.color = color;
    this.material.color.setHex(COLORS[color].hex);
  }

  update(u: HudUpdate): void {
    const active = this.mode !== 'off';
    // 3D 跑道外框：15 km 內才顯示
    let nLabels = 0;
    for (const r of this.runways) {
      const near = active && Math.hypot(r.airport.x - u.aircraftX, r.airport.z - u.aircraftZ) < HUD_RUNWAY_RANGE_M;
      r.lines.visible = near;
      if (!near) continue;
      for (const e of r.ends) {
        if (nLabels >= HUD_MAX_RUNWAY_LABELS) break;
        const rad = e.headingDeg * DEG;
        const L = this.labelInputs[nLabels++];
        // 編號標在跑道頭內側 60 m（與地面標線位置相近）
        L.runway = e.runway;
        L.x = e.thresholdX + Math.sin(rad) * 60;
        L.z = e.thresholdZ - Math.cos(rad) * 60;
        L.y = e.elevationM + 1;
      }
    }
    this.material.opacity = 0.85 * u.brightness;

    this.resize();
    const cam = u.camera;
    cam.updateMatrixWorld();
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    cam.getWorldDirection(this.camDir);
    const inp = this.input;
    inp.mode = this.mode;
    inp.width = this.cssW;
    inp.height = this.cssH;
    inp.velocity.copy(u.velocity);
    inp.cameraHeadingDeg = Math.atan2(this.camDir.x, -this.camDir.z) / DEG;
    inp.aircraftX = u.aircraftX;
    inp.aircraftZ = u.aircraftZ;
    inp.groundSpeedKt = u.groundSpeedKt;
    inp.onGround = u.onGround;
    inp.waypoint = u.waypoint;
    // 只傳入本幀有效的跑道編號（避免每幀配置新陣列：以長度截斷共用陣列的檢視）
    (inp as { runwayLabels: readonly HudRunwayLabelInput[] }).runwayLabels = this.labelSlice(nLabels);
    buildHudFrame(inp, this.frame);
    this.draw(u.brightness);
  }

  private labelViews: HudRunwayLabelInput[][] = [];
  private labelSlice(n: number): HudRunwayLabelInput[] {
    if (!this.labelViews[n]) this.labelViews[n] = this.labelInputs.slice(0, n);
    return this.labelViews[n];
  }

  private resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const dpr = Math.min(2, this.pixelRatio());
    if (w === this.cssW && h === this.cssH && dpr === this.dpr) return;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  private draw(brightness: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const f = this.frame;
    if (f.mode === 'off') {
      if (!this.drawnEmpty) ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.drawnEmpty = true;
      return;
    }
    this.drawnEmpty = false;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    const col = COLORS[this.color].css;
    ctx.globalAlpha = brightness;
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    // 文字加深色描邊，亮背景（雲、跑道、城市）上仍可讀
    ctx.shadowColor = 'rgba(0, 20, 30, 0.85)';
    ctx.shadowBlur = 0;

    // 地平線：延伸到畫面兩側，中央留空讓 FPV 清楚
    const hz = f.horizon;
    if (hz.visible) {
      const dx = hz.x2 - hz.x1;
      const dy = hz.y2 - hz.y1;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      // 畫面中心在地平線上的投影點
      const t = (this.cssW / 2 - hz.x1) * ux + (this.cssH / 2 - hz.y1) * uy;
      const mx = hz.x1 + ux * t;
      const my = hz.y1 + uy * t;
      const span = Math.hypot(this.cssW, this.cssH);
      const gap = 70;
      this.glowLine(ctx, mx - ux * span, my - uy * span, mx - ux * gap, my - uy * gap, 0.55);
      this.glowLine(ctx, mx + ux * gap, my + uy * gap, mx + ux * span, my + uy * span, 0.55);
      // 航向刻度（完整模式）
      ctx.textAlign = 'center';
      for (const tk of f.ticks) {
        if (!tk.visible) continue;
        const major = tk.deg % 30 === 0;
        const nx = uy;
        const ny = -ux; // 地平線的「上方」法向
        const l = major ? 10 : 6;
        this.glowLine(ctx, tk.x, tk.y, tk.x + nx * l, tk.y + ny * l, 0.7);
        if (major) this.text(ctx, String(tk.deg / 10).padStart(2, '0'), tk.x + nx * 20, tk.y + ny * 20);
      }
    }

    // 飛行路徑向量
    if (f.fpv.visible) {
      const { x, y } = f.fpv;
      ctx.globalAlpha = brightness;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.moveTo(x - 8, y);
      ctx.lineTo(x - 22, y);
      ctx.moveTo(x + 8, y);
      ctx.lineTo(x + 22, y);
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x, y - 16);
      ctx.stroke();
    }

    // 跑道編號
    ctx.textAlign = 'center';
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    for (const lab of f.runwayLabels) {
      if (!lab.visible) continue;
      this.text(ctx, lab.text, lab.x, lab.y - 14);
    }

    // 航點
    const wp = f.waypoint;
    if (wp.visible) {
      ctx.font = '600 12px "JetBrains Mono", "Noto Sans TC", ui-monospace, monospace';
      const dist = formatHudDistance(wp.distanceM);
      const info = f.mode === 'full' ? `${dist} · ${formatHudEta(wp.etaSec)}` : dist;
      const alt =
        f.mode === 'full' && (wp.minFt !== null || wp.maxFt !== null)
          ? wp.minFt !== null && wp.maxFt !== null
            ? `${wp.minFt}–${wp.maxFt} ft`
            : wp.minFt !== null
              ? `≥ ${wp.minFt} ft`
              : `≤ ${wp.maxFt} ft`
          : '';
      ctx.lineWidth = 2;
      if (wp.onScreen) {
        ctx.beginPath();
        ctx.moveTo(wp.x, wp.y - 10);
        ctx.lineTo(wp.x + 10, wp.y);
        ctx.lineTo(wp.x, wp.y + 10);
        ctx.lineTo(wp.x - 10, wp.y);
        ctx.closePath();
        ctx.stroke();
        ctx.textAlign = 'left';
        this.text(ctx, wp.label, wp.x + 16, wp.y - 8);
        this.text(ctx, info, wp.x + 16, wp.y + 8);
        if (alt) this.text(ctx, alt, wp.x + 16, wp.y + 24);
      } else {
        // 畫面外：邊緣箭頭，文字放在箭頭內側
        ctx.save();
        ctx.translate(wp.x, wp.y);
        ctx.rotate(wp.angle);
        ctx.beginPath();
        ctx.moveTo(14, 0);
        ctx.lineTo(-8, -10);
        ctx.lineTo(-4, 0);
        ctx.lineTo(-8, 10);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        const ix = wp.x - Math.cos(wp.angle) * 34;
        const iy = wp.y - Math.sin(wp.angle) * 34;
        ctx.textAlign = Math.cos(wp.angle) > 0.3 ? 'right' : Math.cos(wp.angle) < -0.3 ? 'left' : 'center';
        this.text(ctx, wp.label, ix, iy - 8);
        this.text(ctx, info, ix, iy + 8);
      }
    }
    ctx.globalAlpha = 1;
  }

  private text(ctx: CanvasRenderingContext2D, str: string, x: number, y: number): void {
    ctx.shadowBlur = 3;
    ctx.fillText(str, x, y);
    ctx.shadowBlur = 0;
  }

  /** 細線加一層低透明度寬線，模擬 HUD 發光（不使用全螢幕後處理） */
  private glowLine(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, alpha: number): void {
    const a = ctx.globalAlpha;
    ctx.globalAlpha = a * alpha * 0.25;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.globalAlpha = a * alpha;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = a;
  }

  dispose(): void {
    for (const r of this.runways) r.lines.geometry.dispose();
    this.material.dispose();
    this.canvas.remove();
  }
}

/** 跑道外框（四邊）與兩端延伸中心線虛線，座標為世界座標，高於跑道面 0.5 m */
export function buildRunwayGeometry(a: WorldAirport): THREE.BufferGeometry {
  const h = a.heading_deg * DEG;
  const fx = Math.sin(h);
  const fz = -Math.cos(h);
  const rx = Math.cos(h);
  const rz = Math.sin(h);
  const halfL = a.length_m / 2;
  const halfW = a.width_m / 2;
  const y = a.elevation_m + 0.5;
  const pts: number[] = [];
  const p = (along: number, side: number) => [a.x + fx * along + rx * side, y, a.z + fz * along + rz * side];
  const seg = (a1: number, s1: number, a2: number, s2: number) => pts.push(...p(a1, s1), ...p(a2, s2));
  seg(-halfL, -halfW, halfL, -halfW);
  seg(halfL, -halfW, halfL, halfW);
  seg(halfL, halfW, -halfL, halfW);
  seg(-halfL, halfW, -halfL, -halfW);
  for (const dir of [1, -1]) {
    for (let d = 300; d + DASH_M <= CENTERLINE_EXT_M; d += DASH_M * 2) {
      seg(dir * (halfL + d), 0, dir * (halfL + d + DASH_M), 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
}
