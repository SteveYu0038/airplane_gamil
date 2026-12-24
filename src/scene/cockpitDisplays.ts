/**
 * 座艙即時顯示器：以 Canvas 繪製簡化版主飛行、導航、發動機與系統畫面，貼到 Blender 模型的螢幕平面。
 *
 * 依機型使用不同版面（DisplayLayout）：
 * - A320neo：Airbus_Cockpit_PFD_L/R、ND_L/R、ECAM_Upper、ECAM_Lower（0.2 × 0.2 m），畫布 256²。
 * - A350-1000 v03：SLX_A350_Cockpit_PFD_L/R、ND_L/R、EWD、SD，v19 加 OIS_L/R（15 吋 4:3），畫布 512 × 384（見 cockpitDisplaysWide.ts）。
 *   v34 加 FCU_Display：遮光罩四個顯示窗共用一張長條畫布，由左而右各占四分之一。
 *   v42 加 Annunciators：主警示、主警戒與自動駕駛按鍵指示條（見 cockpitAnnunciators.ts）。
 *
 * 模型註記：UV 0–1，U 向右、V 向上（駕駛視角）。glTF 匯出時 V 已翻轉為「上方 = 0」，
 * 因此 CanvasTexture 設 flipY = false，Canvas 第一列即為螢幕上緣。
 * 同類型的左右螢幕共用一張畫布。主飛行畫面每秒更新 12 次，其餘較低（見 REFRESH_SEC）。
 *
 * 畫面為遊戲用簡化示意，非 Airbus 實機顯示格式。
 */
import * as THREE from 'three';
import type { AutopilotStatus } from '../sim/autopilot';
import { getFlapLabel, type AircraftPhysicsState, type FlightTelemetry } from '../sim/flightPhysics';
import { ANNUNCIATOR_H, ANNUNCIATOR_W, AnnunciatorLogic, drawAnnunciators } from './cockpitAnnunciators';
import { AUX_H, AUX_W, FlightClock, drawAux } from './cockpitAuxDisplay';
import { AMBER, CYAN, GREEN, RED, SCREEN_BG, WHITE, text } from './displayDraw';
import { FCU_H, FCU_W, WIDE_H, WIDE_W, drawEwd, drawFcu, drawNdWide, drawOis, drawPfdWide, drawSd } from './cockpitDisplaysWide';

export type ScreenKind = 'pfd' | 'nd' | 'ecamUpper' | 'ecamLower' | 'ewd' | 'sd' | 'ois' | 'fcu' | 'annunciator' | 'aux';

export interface DisplayLayout {
  width: number;
  height: number;
  /** [螢幕網格名稱, 畫面類型] */
  screens: ReadonlyArray<readonly [string, ScreenKind]>;
}

export const A320_DISPLAY_LAYOUT: DisplayLayout = {
  width: 256,
  height: 256,
  screens: [
    ['Airbus_Cockpit_PFD_L', 'pfd'],
    ['Airbus_Cockpit_PFD_R', 'pfd'],
    ['Airbus_Cockpit_ND_L', 'nd'],
    ['Airbus_Cockpit_ND_R', 'nd'],
    ['Airbus_Cockpit_ECAM_Upper', 'ecamUpper'],
    ['Airbus_Cockpit_ECAM_Lower', 'ecamLower'],
  ],
};

export const A350_DISPLAY_LAYOUT: DisplayLayout = {
  width: WIDE_W,
  height: WIDE_H,
  screens: [
    ['SLX_A350_Cockpit_PFD_L', 'pfd'],
    ['SLX_A350_Cockpit_PFD_R', 'pfd'],
    ['SLX_A350_Cockpit_ND_L', 'nd'],
    ['SLX_A350_Cockpit_ND_R', 'nd'],
    ['SLX_A350_Cockpit_EWD', 'ewd'],
    ['SLX_A350_Cockpit_SD', 'sd'],
    ['SLX_A350_Cockpit_OIS_L', 'ois'],
    ['SLX_A350_Cockpit_OIS_R', 'ois'],
    ['SLX_A350_Cockpit_FCU_Display', 'fcu'],
    ['SLX_A350_Cockpit_Annunciators', 'annunciator'],
    ['SLX_A350_Cockpit_AuxDisplays', 'aux'],
  ],
};

/** 各畫面更新間隔（秒）：主飛行最頻繁，系統頁最慢，以減少畫布上傳量 */
export const REFRESH_SEC: Record<ScreenKind, number> = {
  pfd: 1 / 12,
  nd: 1 / 6,
  ecamUpper: 1 / 6,
  ewd: 1 / 6,
  ecamLower: 1 / 4,
  sd: 1 / 4,
  ois: 1 / 2,
  fcu: 1 / 6,
  annunciator: 1 / 12,
  aux: 1 / 6,
};

/** 與版面預設不同的畫布尺寸 */
const KIND_SIZE: Partial<Record<ScreenKind, readonly [number, number]>> = {
  fcu: [FCU_W, FCU_H],
  annunciator: [ANNUNCIATOR_W, ANNUNCIATOR_H],
  aux: [AUX_W, AUX_H],
};

interface Screen {
  kind: ScreenKind;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
  sinceRefresh: number;
}

export class CockpitDisplays {
  private readonly screens = new Map<ScreenKind, Screen>();
  private readonly annunciators = new AnnunciatorLogic();
  private readonly flightClock = new FlightClock();
  /** 找到並接上畫面的螢幕網格名稱 */
  readonly boundScreens: string[] = [];

  constructor(
    scene: THREE.Object3D,
    private readonly layout: DisplayLayout = A320_DISPLAY_LAYOUT
  ) {
    if (typeof document === 'undefined') return;
    for (const [name, kind] of layout.screens) {
      const node = scene.getObjectByName(name);
      if (!node) continue;
      const screen = this.screens.get(kind) ?? this.createScreen(kind);
      this.screens.set(kind, screen);
      this.boundScreens.push(name);
      node.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.material = screen.material;
          mesh.castShadow = false;
        }
      });
    }
  }

  private createScreen(kind: ScreenKind): Screen {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = KIND_SIZE[kind] ?? [this.layout.width, this.layout.height];
    const ctx = canvas.getContext('2d')!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, side: THREE.DoubleSide });
    return { kind, canvas, ctx, texture, material, sinceRefresh: Infinity };
  }

  update(dt: number, t: FlightTelemetry, physics: AircraftPhysicsState, autopilot?: AutopilotStatus | null): void {
    const wide = this.layout.width !== this.layout.height;
    for (const screen of this.screens.values()) {
      screen.sinceRefresh += dt;
      if (screen.sinceRefresh < REFRESH_SEC[screen.kind]) continue;
      const elapsed = Number.isFinite(screen.sinceRefresh) ? screen.sinceRefresh : 0;
      screen.sinceRefresh = 0;
      const { ctx } = screen;
      ctx.save();
      ctx.fillStyle = SCREEN_BG;
      ctx.fillRect(0, 0, screen.canvas.width, screen.canvas.height);
      if (screen.kind === 'fcu') drawFcu(ctx, autopilot ?? null);
      else if (screen.kind === 'annunciator') drawAnnunciators(ctx, this.annunciators.update(elapsed, t, autopilot ?? null));
      else if (screen.kind === 'aux') drawAux(ctx, t, this.flightClock.update(physics.simTime, t.onGround), new Date());
      else drawScreen(ctx, screen.kind, wide, t, physics);
      ctx.restore();
      screen.texture.needsUpdate = true;
    }
  }

  /** 螢幕亮度（夜間調暗，0..1） */
  setBrightness(b: number): void {
    for (const s of this.screens.values()) s.material.color.setScalar(Math.max(0, Math.min(1, b)));
  }

  dispose(): void {
    for (const s of this.screens.values()) {
      s.texture.dispose();
      s.material.dispose();
    }
    this.screens.clear();
  }
}

function drawScreen(ctx: CanvasRenderingContext2D, kind: Exclude<ScreenKind, 'fcu' | 'annunciator' | 'aux'>, wide: boolean, t: FlightTelemetry, physics: AircraftPhysicsState) {
  switch (kind) {
    case 'pfd':
      if (wide) drawPfdWide(ctx, t, physics);
      else drawPfd(ctx, t);
      return;
    case 'nd':
      if (wide) drawNdWide(ctx, t, physics);
      else drawNd(ctx, t, physics);
      return;
    case 'ecamUpper':
      drawEcamUpper(ctx, t, physics);
      return;
    case 'ecamLower':
      drawEcamLower(ctx, t, physics);
      return;
    case 'ewd':
      drawEwd(ctx, t, physics);
      return;
    case 'sd':
      drawSd(ctx, t, physics);
      return;
    case 'ois':
      drawOis(ctx, t, physics);
      return;
  }
}

/** 主飛行顯示器：姿態儀、空速帶、高度帶、垂直速度與航向 */
function drawPfd(ctx: CanvasRenderingContext2D, t: FlightTelemetry) {
  const cx = 128;
  const cy = 112;
  const pxPerDeg = 3.2;

  // 姿態儀
  ctx.save();
  ctx.beginPath();
  ctx.rect(52, 30, 152, 164);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate((-t.rollDeg * Math.PI) / 180); // 右坡度（正）時地平線逆時針轉
  ctx.translate(0, t.pitchDeg * pxPerDeg);
  ctx.fillStyle = '#2a7fd4';
  ctx.fillRect(-300, -600, 600, 600);
  ctx.fillStyle = '#7a4a22';
  ctx.fillRect(-300, 0, 600, 600);
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-300, 0);
  ctx.lineTo(300, 0);
  ctx.stroke();
  for (let p = -30; p <= 30; p += 5) {
    if (p === 0) continue;
    const y = -p * pxPerDeg;
    const w = p % 10 === 0 ? 26 : 12;
    ctx.beginPath();
    ctx.moveTo(-w, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if (p % 10 === 0) text(ctx, String(Math.abs(p)), w + 12, y, WHITE, 11);
  }
  ctx.restore();

  // 機身符號
  ctx.strokeStyle = '#ffd60a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 44, cy);
  ctx.lineTo(cx - 16, cy);
  ctx.lineTo(cx - 16, cy + 8);
  ctx.moveTo(cx + 44, cy);
  ctx.lineTo(cx + 16, cy);
  ctx.lineTo(cx + 16, cy + 8);
  ctx.stroke();
  ctx.fillStyle = '#ffd60a';
  ctx.fillRect(cx - 3, cy - 3, 6, 6);

  // 空速帶
  ctx.fillStyle = '#1a2229';
  ctx.fillRect(0, 30, 50, 164);
  for (let k = Math.floor(t.airspeedKnots / 10) * 10 - 40; k <= t.airspeedKnots + 40; k += 10) {
    if (k < 0) continue;
    const y = cy - (k - t.airspeedKnots) * 2;
    if (y < 34 || y > 190) continue;
    ctx.fillStyle = WHITE;
    ctx.fillRect(40, y - 1, 10, 2);
    if (k % 20 === 0) text(ctx, String(k), 20, y, WHITE, 12);
  }
  ctx.fillStyle = '#000';
  ctx.fillRect(0, cy - 12, 50, 24);
  text(ctx, String(Math.round(t.airspeedKnots)), 25, cy, t.overspeed ? RED : GREEN, 17);

  // 高度帶
  ctx.fillStyle = '#1a2229';
  ctx.fillRect(206, 30, 50, 164);
  for (let a = Math.floor(t.altitudeFeet / 100) * 100 - 400; a <= t.altitudeFeet + 400; a += 100) {
    const y = cy - (a - t.altitudeFeet) * 0.2;
    if (y < 34 || y > 190) continue;
    ctx.fillStyle = WHITE;
    ctx.fillRect(206, y - 1, 8, 2);
    if (a % 200 === 0) text(ctx, String(Math.round(a / 100)), 236, y, WHITE, 12);
  }
  ctx.fillStyle = '#000';
  ctx.fillRect(206, cy - 12, 50, 24);
  text(ctx, String(Math.round(t.altitudeFeet)), 231, cy, GREEN, 14);

  // 垂直速度與航向
  const vs = Math.round(t.verticalSpeedFpm / 100) * 100;
  text(ctx, `${vs > 0 ? '+' : ''}${vs}`, 231, 206, Math.abs(vs) > 2000 ? AMBER : GREEN, 13);
  ctx.fillStyle = '#1a2229';
  ctx.fillRect(52, 216, 152, 34);
  text(ctx, String(Math.round(t.headingDeg) % 360).padStart(3, '0'), 128, 233, WHITE, 20);
  text(ctx, `${t.controlLaw === 'normal' ? 'NORM' : 'DIRECT'}`, 26, 233, t.controlLaw === 'normal' ? GREEN : AMBER, 11);
  if (t.stallWarning) text(ctx, 'STALL', 128, 18, RED, 18);
  else text(ctx, `G ${t.gLoad.toFixed(1)}`, 128, 16, CYAN, 13);
}

/** 導航顯示器：航向弧、地速與真空速 */
function drawNd(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState) {
  const cx = 128;
  const cy = 200;
  const r = 150;
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();
  for (let d = 0; d < 360; d += 10) {
    const rel = ((d - t.headingDeg + 540) % 360) - 180;
    if (Math.abs(rel) > 60) continue;
    const ang = ((rel - 90) * Math.PI) / 180;
    const inner = d % 30 === 0 ? r - 14 : r - 8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
    ctx.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
    ctx.stroke();
    if (d % 30 === 0) {
      text(ctx, String(d / 10), cx + Math.cos(ang) * (r - 28), cy + Math.sin(ang) * (r - 28), WHITE, 13);
    }
  }
  ctx.fillStyle = '#ffd60a';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r - 2);
  ctx.lineTo(cx - 7, cy - r - 14);
  ctx.lineTo(cx + 7, cy - r - 14);
  ctx.closePath();
  ctx.fill();
  // 本機符號
  ctx.strokeStyle = '#ffd60a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 18);
  ctx.lineTo(cx, cy + 14);
  ctx.moveTo(cx - 16, cy - 4);
  ctx.lineTo(cx + 16, cy - 4);
  ctx.moveTo(cx - 7, cy + 10);
  ctx.lineTo(cx + 7, cy + 10);
  ctx.stroke();
  const groundSpeedKt = Math.hypot(physics.velocity.x, physics.velocity.z) * 1.943844;
  const tasKt = physics.trueAirspeed * 1.943844;
  text(ctx, `GS ${Math.round(groundSpeedKt)}`, 8, 16, WHITE, 13, 'left');
  text(ctx, `TAS ${Math.round(tasKt)}`, 8, 34, WHITE, 13, 'left');
  text(ctx, `HDG ${String(Math.round(t.headingDeg) % 360).padStart(3, '0')}`, 248, 16, GREEN, 13, 'right');
  text(ctx, `AGL ${Math.round(t.aglFeet)}`, 248, 34, CYAN, 13, 'right');
}

function drawN1Gauge(ctx: CanvasRenderingContext2D, cx: number, cy: number, n1: number, label: string) {
  const start = Math.PI * 0.8;
  const span = Math.PI * 1.25;
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 40, start, start + span);
  ctx.stroke();
  const frac = Math.min(Math.max(n1 / 110, 0), 1);
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, 34, start, start + span * frac);
  ctx.stroke();
  text(ctx, n1.toFixed(1), cx, cy + 6, GREEN, 18);
  text(ctx, label, cx, cy + 50, CYAN, 12);
}

/** ECAM 上螢幕：雙發 N1、油門、襟翼 */
function drawEcamUpper(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState) {
  drawN1Gauge(ctx, 66, 70, t.n1Pct, 'N1 % ENG1');
  drawN1Gauge(ctx, 190, 70, t.n1Pct, 'N1 % ENG2');
  text(ctx, `THR ${Math.round(t.throttlePct)}%`, 128, 150, CYAN, 16);
  text(ctx, 'FLAP', 128, 186, WHITE, 14);
  text(ctx, getFlapLabel(physics.config, t.flaps), 128, 212, GREEN, 22);
}

/** ECAM 下螢幕：起落架、擾流板、警示 */
function drawEcamLower(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState) {
  text(ctx, 'WHEEL', 128, 20, WHITE, 14);
  const gearColor = t.gearProgress > 0.98 ? GREEN : t.gearProgress < 0.02 ? '#55606a' : RED;
  const tri = (x: number, y: number) => {
    ctx.fillStyle = gearColor;
    ctx.beginPath();
    ctx.moveTo(x, y + 18);
    ctx.lineTo(x - 16, y - 10);
    ctx.lineTo(x + 16, y - 10);
    ctx.closePath();
    ctx.fill();
  };
  tri(128, 58);
  tri(70, 100);
  tri(186, 100);
  text(ctx, t.gearProgress > 0.98 ? 'DOWN' : t.gearProgress < 0.02 ? 'UP' : 'TRANSIT', 128, 136, gearColor === '#55606a' ? WHITE : gearColor, 15);
  const spoilerPct = Math.round(physics.controls.spoiler * 100);
  text(ctx, `SPLR ${spoilerPct}%`, 128, 168, spoilerPct > 0 ? CYAN : WHITE, 15);
  text(ctx, physics.parkingBrake ? 'PARK BRK' : t.isBraking ? 'BRAKES' : '', 128, 196, AMBER, 15);
  const warn = t.crashed ? 'CRASH' : t.tailStrike ? 'TAIL STRIKE' : t.overspeed ? 'OVERSPEED' : t.stallWarning ? 'STALL' : '';
  if (warn) text(ctx, warn, 128, 228, RED, 17);
}
