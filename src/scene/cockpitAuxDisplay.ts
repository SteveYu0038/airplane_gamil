/**
 * 主儀表板下半部的即時畫面（A350-1000 v44 起）：備用儀表、起落架狀態燈、時鐘與自動煞車燈。
 *
 * 節點 SLX_A350_Cockpit_AuxDisplays 共用一張 512 × 256 畫布，分格與 tools/blender/a350_v44/lower_panel_layout_v44.py 相同：
 * 備用儀表 0～256（正方形）、起落架燈 256～512 × 0～128、時鐘 256～512 × 128～224、自動煞車三燈 256～512 × 226～254。
 */
import type { AutobrakeMode, FlightTelemetry } from '../sim/flightPhysics';
import { AMBER, CYAN, GREEN, GROUND, RED, SCREEN_BG, SKY, TAPE_BG, WHITE, YELLOW, text } from './displayDraw';

export const AUX_W = 512;
export const AUX_H = 256;

const AUTOBRAKE_ORDER: readonly AutobrakeMode[] = ['lo', 'med', 'max'];

export type GearLight = 'up' | 'transit' | 'down';

/** 起落架狀態燈：放下鎖定亮綠燈，移動中亮紅燈，收起後全暗 */
export function gearLight(gearProgress: number): GearLight {
  if (gearProgress >= 0.98) return 'down';
  return gearProgress <= 0.02 ? 'up' : 'transit';
}

/** 秒數 → `H:MM:SS` */
export function clockText(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const two = (v: number) => String(v).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** 累計空中時間（模擬時間，含時間加速）。落地後再起飛繼續累計；重新開始飛行時模擬時間倒退，據此歸零 */
export class FlightClock {
  private airborneSec = 0;
  private lastSimTime = 0;

  update(simTime: number, onGround: boolean): number {
    if (simTime < this.lastSimTime) {
      this.airborneSec = 0;
      this.lastSimTime = 0;
    }
    if (!onGround) this.airborneSec += simTime - this.lastSimTime;
    this.lastSimTime = simTime;
    return this.airborneSec;
  }
}

function clipTo(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
}

/** 備用儀表：姿態、空速、高度與航向，資料與主飛行顯示器相同 */
function drawStandby(ctx: CanvasRenderingContext2D, t: FlightTelemetry) {
  const cx = 128;
  const cy = 118;
  const pxPerDeg = 4;
  ctx.save();
  clipTo(ctx, 52, 14, 152, 208);
  ctx.translate(cx, cy);
  ctx.rotate((-t.rollDeg * Math.PI) / 180);
  const horizon = Math.max(-90, Math.min(90, t.pitchDeg)) * pxPerDeg;
  ctx.fillStyle = SKY;
  ctx.fillRect(-300, horizon - 600, 600, 600);
  ctx.fillStyle = GROUND;
  ctx.fillRect(-300, horizon, 600, 600);
  ctx.fillStyle = WHITE;
  ctx.fillRect(-300, horizon - 1, 600, 2);
  for (let p = -30; p <= 30; p += 5) {
    if (p === 0) continue;
    const half = p % 10 === 0 ? 28 : 14;
    const y = horizon - p * pxPerDeg;
    ctx.fillStyle = WHITE;
    ctx.fillRect(-half, y - 1, half * 2, 2);
    if (p % 10 === 0) text(ctx, String(Math.abs(p)), half + 12, y, WHITE, 13);
  }
  ctx.restore();

  // 飛機符號
  ctx.fillStyle = YELLOW;
  ctx.fillRect(cx - 46, cy - 2, 28, 5);
  ctx.fillRect(cx + 18, cy - 2, 28, 5);
  ctx.fillRect(cx - 3, cy - 3, 6, 6);

  drawTape(ctx, 0, 52, t.airspeedKnots, 20, 1.6, (v) => String(v));
  drawTape(ctx, 204, 52, t.altitudeFeet, 200, 0.16, (v) => String(v / 100).padStart(3, '0'));
  const boxes: [number, number, string][] = [
    [0, 52, String(Math.round(Math.max(0, t.airspeedKnots)))],
    [194, 62, String(Math.round(t.altitudeFeet / 20) * 20)],
  ];
  for (const [x, w, s] of boxes) {
    ctx.fillStyle = SCREEN_BG;
    ctx.fillRect(x, cy - 13, w, 26);
    ctx.strokeStyle = YELLOW;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, cy - 13, w - 2, 26);
    text(ctx, s, x + w / 2, cy + 1, GREEN, 17);
  }
  ctx.fillStyle = SCREEN_BG;
  ctx.fillRect(0, 222, 256, 34);
  text(ctx, `HDG ${String(((Math.round(t.headingDeg) % 360) + 360) % 360).padStart(3, '0')}`, 128, 240, WHITE, 18);
}

function drawTape(ctx: CanvasRenderingContext2D, x: number, w: number, value: number, step: number, pxPerUnit: number, label: (v: number) => string) {
  ctx.save();
  clipTo(ctx, x, 14, w, 208);
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(x, 14, w, 208);
  const first = Math.ceil((value - 110 / pxPerUnit) / step) * step;
  for (let v = Math.max(0, first); v <= value + 110 / pxPerUnit; v += step) text(ctx, label(v), x + w / 2, 118 - (v - value) * pxPerUnit, WHITE, 14);
  ctx.restore();
}

function drawGearLights(ctx: CanvasRenderingContext2D, progress: number) {
  const state = gearLight(progress);
  for (let i = 0; i < 3; i++) {
    const cx = 256 + 43 + i * 85;
    const top = i === 1 ? 14 : 34; // 前輪燈較高，與輪位排列一致
    const lit = state === 'down';
    ctx.beginPath();
    ctx.moveTo(cx - 24, top);
    ctx.lineTo(cx + 24, top);
    ctx.lineTo(cx, top + 38);
    ctx.closePath();
    ctx.fillStyle = lit ? GREEN : '#101a14';
    ctx.fill();
    ctx.strokeStyle = lit ? GREEN : '#2a3a30';
    ctx.lineWidth = 3;
    ctx.stroke();
    text(ctx, 'UNLK', cx, top + 58, state === 'transit' ? RED : '#33191a', 21);
  }
}

/** 遊戲只有日、昏、夜三種時段，沒有時刻，UTC 取電腦時間 */
function drawClock(ctx: CanvasRenderingContext2D, airborneSec: number, now: Date) {
  text(ctx, 'UTC', 268, 152, CYAN, 16, 'left');
  text(ctx, now.toISOString().slice(11, 19), 500, 152, GREEN, 32, 'right');
  text(ctx, 'FLT', 268, 198, CYAN, 16, 'left');
  text(ctx, clockText(airborneSec), 500, 198, WHITE, 32, 'right');
}

export function drawAux(ctx: CanvasRenderingContext2D, t: FlightTelemetry, airborneSec: number, now: Date): void {
  drawStandby(ctx, t);
  ctx.fillStyle = SCREEN_BG;
  ctx.fillRect(256, 0, 256, 256);
  drawGearLights(ctx, t.gearProgress);
  drawClock(ctx, airborneSec, now);
  AUTOBRAKE_ORDER.forEach((mode, i) => {
    ctx.fillStyle = t.autobrake === mode ? (t.autobrakeActive ? GREEN : AMBER) : '#20262b';
    ctx.fillRect(256 + 85 * i, 226, 85, 28);
  });
}
