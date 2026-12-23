/**
 * 4:3 寬版座艙顯示器畫面（A350-1000 v03 起，15 吋螢幕；v19 起共 8 面）
 *
 * 畫布 512 × 384，第一列為螢幕上緣。畫面為遊戲用簡化示意，配置參考長程廣體客機座艙常見的資訊分區
 * （主飛行、導航、發動機與警示、系統、資訊），非 Airbus 實機顯示格式。
 */
import type { AutopilotStatus } from '../sim/autopilot';
import { getFlapLabel, type AircraftPhysicsState, type FlightTelemetry } from '../sim/flightPhysics';
import {
  AMBER,
  CYAN,
  GREEN,
  GREY,
  GROUND,
  RED,
  SKY,
  TAPE_BG,
  WHITE,
  YELLOW,
  hdg3,
  relAngle,
  text,
} from './displayDraw';

export const WIDE_W = 512;
export const WIDE_H = 384;

/** 遮光罩顯示窗畫布：四個窗各 256 × 48 */
export const FCU_W = 1024;
export const FCU_H = 48;

const KT_PER_MS = 1.943844;

/** 四個顯示窗的文字：速度、航向、高度、垂直速度。未接通自動駕駛時沒有目標值，顯示橫線。 */
export function fcuTexts(ap: AutopilotStatus | null): [string, string, string, string] {
  if (!ap?.enabled) return ['---', '---', '-----', '-----'];
  const hdg = Math.round(((ap.targetHeadingDeg % 360) + 360) % 360) || 360;
  return [
    String(Math.round(ap.targetSpeedKt)).padStart(3, '0'),
    String(hdg).padStart(3, '0'),
    String(Math.round(ap.targetAltitudeFt)).padStart(5, '0'),
    '-----', // 遊戲的自動駕駛依高度差自行決定升降率，沒有可選的垂直速度
  ];
}

export function drawFcu(ctx: CanvasRenderingContext2D, ap: AutopilotStatus | null): void {
  fcuTexts(ap).forEach((s, i) => text(ctx, s, (i + 0.5) * (FCU_W / 4), FCU_H / 2 + 1, AMBER, 42));
}

/** 飛航模式列（畫面頂端）：推力、襟翼、飛控律、起落架 */
function drawModeStrip(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState) {
  const cols = [
    { s: t.reverserDeployed ? 'REV' : t.throttlePct >= 95 ? 'TOGA' : `THR ${Math.round(t.throttlePct)}`, c: t.reverserDeployed ? AMBER : GREEN },
    { s: `FLAP ${getFlapLabel(physics.config, t.flaps)}`, c: CYAN },
    { s: t.controlLaw === 'normal' ? 'NORM LAW' : 'DIRECT', c: t.controlLaw === 'normal' ? GREEN : AMBER },
    { s: t.gearProgress > 0.98 ? 'GEAR DN' : t.gearProgress < 0.02 ? 'GEAR UP' : 'GEAR TRN', c: t.gearProgress > 0.02 && t.gearProgress < 0.98 ? AMBER : WHITE },
  ];
  ctx.strokeStyle = GREY;
  ctx.lineWidth = 2;
  for (let i = 0; i < cols.length; i++) {
    const x0 = (i * WIDE_W) / cols.length;
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(x0, 4);
      ctx.lineTo(x0, 40);
      ctx.stroke();
    }
    text(ctx, cols[i].s, x0 + WIDE_W / cols.length / 2, 22, cols[i].c, 18);
  }
}

/** 主飛行顯示器：姿態儀、空速帶、高度帶、垂直速度、航向帶 */
export function drawPfdWide(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState): void {
  drawModeStrip(ctx, t, physics);
  const cx = 256;
  const cy = 190;
  const pxPerDeg = 5;
  const top = 50;
  const bottom = 326;

  // 姿態儀
  ctx.save();
  ctx.beginPath();
  ctx.rect(122, top, 268, bottom - top);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate((-t.rollDeg * Math.PI) / 180);
  ctx.translate(0, t.pitchDeg * pxPerDeg);
  ctx.fillStyle = SKY;
  ctx.fillRect(-500, -900, 1000, 900);
  ctx.fillStyle = GROUND;
  ctx.fillRect(-500, 0, 1000, 900);
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-500, 0);
  ctx.lineTo(500, 0);
  ctx.stroke();
  for (let p = -30; p <= 30; p += 2.5) {
    if (p === 0) continue;
    const y = -p * pxPerDeg;
    const w = p % 10 === 0 ? 40 : p % 5 === 0 ? 22 : 10;
    ctx.beginPath();
    ctx.moveTo(-w, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if (p % 10 === 0) {
      text(ctx, String(Math.abs(p)), -w - 16, y, WHITE, 14);
      text(ctx, String(Math.abs(p)), w + 16, y, WHITE, 14);
    }
  }
  ctx.restore();

  // 坡度刻度與指標
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 2;
  const rr = 118;
  for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const a = ((b - 90) * Math.PI) / 180;
    const inner = b % 30 === 0 ? rr - 14 : rr - 8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-t.rollDeg * Math.PI) / 180);
  ctx.fillStyle = Math.abs(t.rollDeg) > 35 ? AMBER : YELLOW;
  ctx.beginPath();
  ctx.moveTo(0, -rr + 2);
  ctx.lineTo(-9, -rr + 16);
  ctx.lineTo(9, -rr + 16);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 機身符號
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 8;
  const wings = () => {
    ctx.beginPath();
    ctx.moveTo(cx - 76, cy);
    ctx.lineTo(cx - 28, cy);
    ctx.lineTo(cx - 28, cy + 12);
    ctx.moveTo(cx + 76, cy);
    ctx.lineTo(cx + 28, cy);
    ctx.lineTo(cx + 28, cy + 12);
    ctx.stroke();
  };
  wings();
  ctx.strokeStyle = YELLOW;
  ctx.lineWidth = 5;
  wings();
  ctx.fillStyle = YELLOW;
  ctx.fillRect(cx - 4, cy - 4, 8, 8);

  // 空速帶
  const sx0 = 14;
  const sx1 = 104;
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(sx0, top, sx1 - sx0, bottom - top);
  const ktPx = 2.6;
  for (let k = Math.floor(t.airspeedKnots / 10) * 10 - 60; k <= t.airspeedKnots + 60; k += 10) {
    if (k < 30) continue;
    const y = cy - (k - t.airspeedKnots) * ktPx;
    if (y < top + 4 || y > bottom - 4) continue;
    ctx.fillStyle = WHITE;
    ctx.fillRect(sx1 - 14, y - 1, 14, 2);
    if (k % 20 === 0) text(ctx, String(k), sx0 + 34, y, WHITE, 16);
  }
  ctx.fillStyle = '#000';
  ctx.fillRect(sx0, cy - 17, sx1 - sx0, 34);
  ctx.strokeStyle = YELLOW;
  ctx.lineWidth = 2;
  ctx.strokeRect(sx0, cy - 17, sx1 - sx0, 34);
  text(ctx, String(Math.round(t.airspeedKnots)), (sx0 + sx1) / 2, cy, t.overspeed ? RED : GREEN, 24);

  // 高度帶
  const ax0 = 404;
  const ax1 = 478;
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(ax0, top, ax1 - ax0, bottom - top);
  const ftPx = 0.24;
  for (let a = Math.floor(t.altitudeFeet / 100) * 100 - 600; a <= t.altitudeFeet + 600; a += 100) {
    const y = cy - (a - t.altitudeFeet) * ftPx;
    if (y < top + 4 || y > bottom - 4) continue;
    ctx.fillStyle = WHITE;
    ctx.fillRect(ax0, y - 1, 10, 2);
    if (a % 500 === 0) text(ctx, String(Math.round(a / 100)).padStart(3, '0'), ax0 + 42, y, WHITE, 15);
  }
  ctx.fillStyle = '#000';
  ctx.fillRect(ax0, cy - 17, ax1 - ax0 + 2, 34);
  ctx.strokeStyle = YELLOW;
  ctx.strokeRect(ax0, cy - 17, ax1 - ax0 + 2, 34);
  text(ctx, String(Math.round(t.altitudeFeet)), (ax0 + ax1) / 2 + 1, cy, GREEN, 18);

  // 垂直速度（右緣條）
  const vx = 482;
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(vx, top + 30, 26, bottom - top - 60);
  const vs = t.verticalSpeedFpm;
  const vsPx = Math.sign(vs) * Math.min(Math.sqrt(Math.abs(vs) / 6000), 1) * ((bottom - top - 60) / 2);
  ctx.strokeStyle = Math.abs(vs) > 6000 ? AMBER : GREEN;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(vx + 26, cy);
  ctx.lineTo(vx + 4, cy - vsPx);
  ctx.stroke();
  if (Math.abs(vs) >= 200) text(ctx, String(Math.round(Math.abs(vs) / 100)), vx + 13, vs > 0 ? top + 18 : bottom - 18, GREEN, 13);

  // 航向帶
  const hy0 = 336;
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(122, hy0, 268, 42);
  for (let d = Math.floor(t.headingDeg / 5) * 5 - 30; d <= t.headingDeg + 30; d += 5) {
    const x = cx + relAngle(d, t.headingDeg) * 4.2;
    if (x < 128 || x > 384) continue;
    ctx.fillStyle = WHITE;
    ctx.fillRect(x - 1, hy0, 2, d % 10 === 0 ? 12 : 7);
    if (d % 10 === 0) text(ctx, String((((d % 360) + 360) % 360) / 10), x, hy0 + 26, WHITE, 14);
  }
  ctx.fillStyle = YELLOW;
  ctx.fillRect(cx - 1, hy0 - 6, 3, 20);

  // 左下：飛控律；上方：失速／負載
  if (t.stallWarning || t.isStalling) text(ctx, 'STALL', cx, top + 20, RED, 24);
  text(ctx, `G ${t.gLoad.toFixed(1)}`, 60, 356, CYAN, 15);
  text(ctx, `AOA ${t.aoaDeg.toFixed(1)}`, 450, 356, CYAN, 14);
}

/** 導航顯示器：弧形航向、距離環、風向箭頭、地速與真空速 */
export function drawNdWide(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState): void {
  const cx = 256;
  const cy = 338;
  const r = 270;
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 1.22, Math.PI * 1.78);
  ctx.stroke();
  // 距離環（虛線）
  ctx.setLineDash([6, 8]);
  ctx.strokeStyle = GREY;
  for (const k of [0.33, 0.66]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * k, Math.PI * 1.2, Math.PI * 1.8);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = WHITE;
  for (let d = 0; d < 360; d += 5) {
    const rel = relAngle(d, t.headingDeg);
    if (Math.abs(rel) > 48) continue;
    const ang = ((rel - 90) * Math.PI) / 180;
    const inner = d % 10 === 0 ? r - 18 : r - 9;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
    ctx.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
    ctx.stroke();
    if (d % 30 === 0) text(ctx, String(d / 10), cx + Math.cos(ang) * (r - 36), cy + Math.sin(ang) * (r - 36), WHITE, 17);
  }
  ctx.fillStyle = YELLOW;
  ctx.fillRect(cx - 2, cy - r - 18, 4, 18);
  // 本機符號
  ctx.strokeStyle = YELLOW;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 26);
  ctx.lineTo(cx, cy + 18);
  ctx.moveTo(cx - 24, cy - 6);
  ctx.lineTo(cx + 24, cy - 6);
  ctx.moveTo(cx - 10, cy + 14);
  ctx.lineTo(cx + 10, cy + 14);
  ctx.stroke();

  // 風向箭頭（左上，箭頭指向風吹往的方向）
  const gs = t.groundSpeedKnots;
  const tas = physics.trueAirspeed * KT_PER_MS;
  text(ctx, `GS ${Math.round(gs)}`, 12, 20, WHITE, 18, 'left');
  text(ctx, `TAS ${Math.round(tas)}`, 130, 20, WHITE, 18, 'left');
  text(ctx, `${hdg3(t.windFromDeg)}/${Math.round(t.windSpeedKt)}`, 12, 46, CYAN, 17, 'left');
  if (t.windSpeedKt >= 2) {
    const a = ((relAngle(t.windFromDeg + 180, t.headingDeg) - 90) * Math.PI) / 180;
    const wx = 40;
    const wy = 86;
    ctx.strokeStyle = CYAN;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(wx - Math.cos(a) * 20, wy - Math.sin(a) * 20);
    ctx.lineTo(wx + Math.cos(a) * 20, wy + Math.sin(a) * 20);
    ctx.lineTo(wx + Math.cos(a + 2.6) * 10 + Math.cos(a) * 20, wy + Math.sin(a + 2.6) * 10 + Math.sin(a) * 20);
    ctx.stroke();
  }
  text(ctx, `HDG ${hdg3(t.headingDeg)}`, 500, 20, GREEN, 18, 'right');
  text(ctx, `AGL ${Math.round(t.aglFeet)}`, 500, 46, CYAN, 17, 'right');
  text(ctx, 'ARC', 500, 366, WHITE, 14, 'right');
}

function drawN1(ctx: CanvasRenderingContext2D, cx: number, cy: number, n1: number, thr: number, label: string) {
  const start = Math.PI * 0.75;
  const span = Math.PI * 1.25;
  const R = 70;
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, R, start, start + span);
  ctx.stroke();
  // 紅線（110%）
  ctx.strokeStyle = RED;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, start + span * 0.97, start + span);
  ctx.stroke();
  const frac = Math.min(Math.max(n1 / 110, 0), 1);
  ctx.fillStyle = 'rgba(60, 240, 106, 0.18)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R - 4, start, start + span * frac);
  ctx.closePath();
  ctx.fill();
  const a = start + span * frac;
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(a) * (R - 6), cy + Math.sin(a) * (R - 6));
  ctx.stroke();
  // 油門指令（青色小三角）
  const ta = start + span * Math.min(Math.max(thr / 110, 0), 1);
  ctx.fillStyle = CYAN;
  ctx.beginPath();
  ctx.arc(cx + Math.cos(ta) * (R + 8), cy + Math.sin(ta) * (R + 8), 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#000';
  ctx.fillRect(cx + 6, cy + 14, 76, 32);
  ctx.strokeStyle = GREY;
  ctx.lineWidth = 2;
  ctx.strokeRect(cx + 6, cy + 14, 76, 32);
  text(ctx, n1.toFixed(1), cx + 44, cy + 30, GREEN, 22);
  text(ctx, label, cx - 30, cy + 62, WHITE, 15);
}

/** 發動機與警示顯示（EWD）：雙發 N1、油門、襟翼位置、警示與備忘 */
export function drawEwd(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState): void {
  // 實際模型兩具發動機共用同一推力值
  drawN1(ctx, 120, 100, t.n1Pct, t.throttlePct, 'ENG 1');
  drawN1(ctx, 340, 100, t.n1Pct, t.throttlePct, 'ENG 2');
  text(ctx, 'N1 %', 256, 40, CYAN, 16);
  // 襟翼／縫翼示意
  const label = getFlapLabel(physics.config, t.flaps);
  text(ctx, 'S', 352, 200, WHITE, 16);
  text(ctx, 'F', 488, 200, WHITE, 16);
  text(ctx, 'FLAP', 420, 186, WHITE, 14);
  text(ctx, label, 420, 214, CYAN, 22);
  ctx.strokeStyle = GREY;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(4, 236);
  ctx.lineTo(508, 236);
  ctx.stroke();
  // 警示與備忘區
  const warnings: Array<[string, string]> = [];
  if (t.crashed) warnings.push(['CRASH', RED]);
  if (t.isStalling || t.stallWarning) warnings.push(['STALL', RED]);
  if (t.overspeed) warnings.push(['OVERSPEED', RED]);
  if (t.tailStrike) warnings.push(['TAIL STRIKE', AMBER]);
  if (t.hardLanding) warnings.push(['HARD LANDING', AMBER]);
  if (!t.onGround && t.gearProgress < 0.98 && t.aglFeet < 750 && t.throttlePct < 30) warnings.push(['GEAR NOT DOWN', RED]);
  const memos: Array<[string, string]> = [];
  if (physics.parkingBrake) memos.push(['PARK BRK', GREEN]);
  if (t.autobrake !== 'off') memos.push([`AUTO BRK ${t.autobrake.toUpperCase()}`, GREEN]);
  if (physics.controls.spoiler > 0.05) memos.push(['SPEED BRK', t.onGround ? GREEN : AMBER]);
  if (t.reverserDeployed) memos.push(['REV', GREEN]);
  if (t.inGroundEffect) memos.push(['GND EFF', CYAN]);
  warnings.slice(0, 4).forEach(([s, c], i) => text(ctx, s, 16, 262 + i * 30, c, 20, 'left'));
  memos.slice(0, 4).forEach(([s, c], i) => text(ctx, s, 300, 262 + i * 30, c, 18, 'left'));
  text(ctx, `THR ${Math.round(t.throttlePct)}%`, 256, 204, CYAN, 18);
}

/** 系統顯示（SD）：機輪頁（起落架、煞車、擾流板、反推） */
export function drawSd(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState): void {
  text(ctx, 'WHEEL', 256, 22, WHITE, 20);
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(206, 36);
  ctx.lineTo(306, 36);
  ctx.stroke();
  // 擾流板（每側 7 片）
  const sp = physics.controls.spoiler;
  for (let i = 0; i < 7; i++) {
    for (const side of [-1, 1]) {
      const x = 256 + side * (40 + i * 26);
      const up = sp > 0.05;
      ctx.strokeStyle = up ? GREEN : WHITE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 9, 74);
      ctx.lineTo(x + 9, 74);
      ctx.stroke();
      if (up) {
        ctx.fillStyle = GREEN;
        ctx.beginPath();
        ctx.moveTo(x, 54);
        ctx.lineTo(x - 7, 68);
        ctx.lineTo(x + 7, 68);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  text(ctx, 'SPLR', 256, 96, CYAN, 14);
  // 起落架
  const down = t.gearProgress > 0.98;
  const up = t.gearProgress < 0.02;
  const gearColor = down ? GREEN : up ? GREY : RED;
  const gear = (x: number, y: number, label: string) => {
    ctx.fillStyle = gearColor;
    ctx.beginPath();
    ctx.moveTo(x, y + 22);
    ctx.lineTo(x - 20, y - 12);
    ctx.lineTo(x + 20, y - 12);
    ctx.closePath();
    ctx.fill();
    text(ctx, label, x, y + 38, WHITE, 13);
  };
  gear(256, 140, 'NOSE');
  gear(150, 190, 'L MAIN');
  gear(362, 190, 'R MAIN');
  text(ctx, down ? 'DOWN' : up ? 'UP' : 'TRANSIT', 256, 214, down ? GREEN : up ? WHITE : AMBER, 18);
  // 煞車
  ctx.strokeStyle = GREY;
  ctx.beginPath();
  ctx.moveTo(4, 252);
  ctx.lineTo(508, 252);
  ctx.stroke();
  const brakePct = Math.round(t.brakeFraction * 100);
  text(ctx, 'BRAKES', 20, 276, WHITE, 16, 'left');
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(110, 266, 160, 20);
  ctx.fillStyle = brakePct > 0 ? GREEN : GREY;
  ctx.fillRect(110, 266, 1.6 * brakePct, 20);
  text(ctx, `${brakePct}%`, 300, 276, brakePct > 0 ? GREEN : WHITE, 16, 'left');
  text(ctx, physics.parkingBrake ? 'PARK BRK ON' : '', 492, 276, AMBER, 16, 'right');
  text(ctx, `AUTO BRK ${t.autobrake.toUpperCase()}${t.autobrakeActive ? ' ACTIVE' : ''}`, 20, 310, t.autobrake === 'off' ? WHITE : GREEN, 16, 'left');
  text(ctx, `REV ${Math.round(t.reverserPosition * 100)}%`, 492, 310, t.reverserDeployed ? GREEN : WHITE, 16, 'right');
  // 底列：地速與風
  ctx.strokeStyle = GREY;
  ctx.beginPath();
  ctx.moveTo(4, 336);
  ctx.lineTo(508, 336);
  ctx.stroke();
  text(ctx, `GS ${Math.round(t.groundSpeedKnots)} KT`, 20, 360, WHITE, 16, 'left');
  text(ctx, `WIND ${hdg3(t.windFromDeg)}/${Math.round(t.windSpeedKt)}`, 492, 360, CYAN, 16, 'right');
}

/** 3° 下滑道每海里下降高度（ft）：6076 × tan 3° */
const FT_PER_NM_3DEG = 318.4;

/**
 * 資訊螢幕（OIS，A350 主儀表板兩側外側）：飛航摘要、風分量、下降剖面與最近一次落地。
 * 內容只取自遊戲既有的遙測資料；版面為遊戲用簡化示意，非實機資訊系統畫面。
 */
export function drawOis(ctx: CanvasRenderingContext2D, t: FlightTelemetry, physics: AircraftPhysicsState): void {
  // 標題列
  ctx.fillStyle = '#16324a';
  ctx.fillRect(0, 0, WIDE_W, 34);
  text(ctx, 'FLT INFO', 12, 18, WHITE, 18, 'left');
  text(ctx, 'B-35010', 500, 18, CYAN, 17, 'right');

  // 風：以機頭朝上的羅盤顯示，並換算為頂風與側風分量
  const cx = 116;
  const cy = 142;
  const r = 78;
  ctx.strokeStyle = GREY;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = WHITE;
  for (let d = 0; d < 360; d += 30) {
    const a = ((relAngle(d, t.headingDeg) - 90) * Math.PI) / 180;
    const inner = d % 90 === 0 ? r - 12 : r - 7;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.stroke();
    if (d % 90 === 0) text(ctx, 'NESW'[d / 90], cx + Math.cos(a) * (r - 24), cy + Math.sin(a) * (r - 24), WHITE, 15);
  }
  // 本機輪廓（機頭朝上）
  ctx.strokeStyle = YELLOW;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 24);
  ctx.lineTo(cx, cy + 22);
  ctx.moveTo(cx - 22, cy + 4);
  ctx.lineTo(cx, cy - 6);
  ctx.lineTo(cx + 22, cy + 4);
  ctx.moveTo(cx - 9, cy + 22);
  ctx.lineTo(cx + 9, cy + 22);
  ctx.stroke();
  const windRel = (relAngle(t.windFromDeg, t.headingDeg) * Math.PI) / 180;
  if (t.windSpeedKt >= 2) {
    // 箭頭由風的來向指向本機
    const a = windRel - Math.PI / 2;
    const tip = r - 34;
    const px = cx + Math.cos(a) * tip;
    const py = cy + Math.sin(a) * tip;
    ctx.strokeStyle = CYAN;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r + 6), cy + Math.sin(a) * (r + 6));
    ctx.lineTo(px, py);
    ctx.moveTo(px + Math.cos(a + 0.5) * 12, py + Math.sin(a + 0.5) * 12);
    ctx.lineTo(px, py);
    ctx.lineTo(px + Math.cos(a - 0.5) * 12, py + Math.sin(a - 0.5) * 12);
    ctx.stroke();
  }
  const head = Math.round(t.windSpeedKt * Math.cos(windRel));
  const cross = Math.round(t.windSpeedKt * Math.sin(windRel));

  // 右側資料欄
  const row = (y: number, label: string, value: string, color = GREEN) => {
    text(ctx, label, 226, y, WHITE, 16, 'left');
    text(ctx, value, 500, y, color, 18, 'right');
  };
  row(58, 'WIND', `${hdg3(t.windFromDeg)}/${Math.round(t.windSpeedKt)} KT`, CYAN);
  row(86, head >= 0 ? 'HEADWIND' : 'TAILWIND', `${Math.abs(head)} KT`, head < -10 ? AMBER : GREEN);
  row(114, 'CROSSWIND', cross === 0 ? '0 KT' : `${cross > 0 ? 'R' : 'L'} ${Math.abs(cross)} KT`, Math.abs(cross) > 25 ? AMBER : GREEN);
  row(142, 'MASS', `${(physics.config.mass / 1000).toFixed(0)} T`);
  row(170, 'LOAD', `${t.gLoad.toFixed(2)} G`, t.gLoad > 2.5 || t.gLoad < 0 ? AMBER : GREEN);
  row(198, 'AOA', `${t.aoaDeg.toFixed(1)}°`);

  // 下降剖面：以目前離地高度換算 3° 下滑所需距離
  ctx.strokeStyle = GREY;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(4, 236);
  ctx.lineTo(508, 236);
  ctx.moveTo(306, 236);
  ctx.lineTo(306, 380);
  ctx.stroke();
  text(ctx, 'DESCENT 3°', 12, 256, WHITE, 16, 'left');
  ctx.strokeStyle = WHITE;
  ctx.beginPath();
  ctx.moveTo(20, 366);
  ctx.lineTo(290, 366);
  ctx.stroke();
  if (t.onGround) {
    text(ctx, 'ON GROUND', 155, 318, GREEN, 20);
  } else {
    ctx.strokeStyle = CYAN;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(30, 286);
    ctx.lineTo(280, 366);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = YELLOW;
    ctx.beginPath();
    ctx.arc(30, 286, 5, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, `${(t.aglFeet / FT_PER_NM_3DEG).toFixed(1)} NM`, 290, 296, GREEN, 20, 'right');
    // 目前地速下維持 3° 所需下沉率
    text(ctx, `V/S ${-Math.round((t.groundSpeedKnots * FT_PER_NM_3DEG) / 60 / 10) * 10}`, 290, 322, CYAN, 16, 'right');
  }

  // 最近一次落地
  text(ctx, 'LAST LDG', 318, 256, WHITE, 16, 'left');
  if (t.lastTouchdownFpm === null) {
    text(ctx, '---', 412, 306, GREY, 24);
  } else {
    text(ctx, `${Math.round(Math.abs(t.lastTouchdownFpm))}`, 412, 302, t.hardLanding ? AMBER : GREEN, 30);
    text(ctx, 'FT/MIN', 412, 332, WHITE, 15);
    if (t.hardLanding) text(ctx, 'HARD', 412, 360, AMBER, 17);
  }
}
