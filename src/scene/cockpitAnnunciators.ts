/**
 * 遮光罩燈號（A350-1000 v42 起）：主警示、主警戒與自動駕駛按鍵指示條。
 *
 * 警告項目與發動機／警示顯示器（EWD）共用同一份清單，燈號與畫面文字不會不一致。
 * 節點 SLX_A350_Cockpit_Annunciators 的 UV 橫向分格：主警示 0～1/4、主警戒 1/4～1/2，AP1、AP2、A/THR、APPR 各 1/8。
 */
import type { AutopilotStatus } from '../sim/autopilot';
import type { FlightTelemetry } from '../sim/flightPhysics';
import { AMBER, GREEN, RED, text } from './displayDraw';

export const ANNUNCIATOR_W = 512;
export const ANNUNCIATOR_H = 64;

/** 主警示燈每秒閃爍次數 */
const WARNING_FLASH_HZ = 2;
/** 主警戒燈在沒有新項目後維持的秒數；遊戲沒有按熄燈號的操作，視為機組已確認 */
export const CAUTION_HOLD_SEC = 10;

export interface EcamAlert {
  text: string;
  level: 'warning' | 'caution';
}

/** 目前的警告（紅）與注意（琥珀）項目，依重要性排列 */
export function ecamAlerts(t: FlightTelemetry): EcamAlert[] {
  const out: EcamAlert[] = [];
  if (t.crashed) out.push({ text: 'CRASH', level: 'warning' });
  if (t.isStalling || t.stallWarning) out.push({ text: 'STALL', level: 'warning' });
  if (t.overspeed) out.push({ text: 'OVERSPEED', level: 'warning' });
  if (t.tailStrike) out.push({ text: 'TAIL STRIKE', level: 'caution' });
  if (t.hardLanding) out.push({ text: 'HARD LANDING', level: 'caution' });
  if (!t.onGround && t.gearProgress < 0.98 && t.aglFeet < 750 && t.throttlePct < 30) out.push({ text: 'GEAR NOT DOWN', level: 'warning' });
  return out;
}

export interface AnnunciatorState {
  warning: boolean;
  caution: boolean;
  ap1: boolean;
  ap2: boolean;
  athr: boolean;
  appr: boolean;
}

/** 保存閃爍相位與主警戒燈的剩餘秒數 */
export class AnnunciatorLogic {
  private flash = 0;
  private cautionLeft = 0;
  private seen: ReadonlySet<string> = new Set();

  update(dt: number, t: FlightTelemetry, ap: AutopilotStatus | null): AnnunciatorState {
    const alerts = ecamAlerts(t);
    const cautions = new Set(alerts.filter((a) => a.level === 'caution').map((a) => a.text));
    this.cautionLeft = Math.max(0, this.cautionLeft - dt);
    if ([...cautions].some((c) => !this.seen.has(c))) this.cautionLeft = CAUTION_HOLD_SEC;
    if (cautions.size === 0) this.cautionLeft = 0;
    this.seen = cautions;

    const warned = alerts.some((a) => a.level === 'warning');
    this.flash = warned ? (this.flash + dt * WARNING_FLASH_HZ) % 1 : 0; // 警告一出現先亮
    const on = !!ap?.enabled;
    const autoland = on && ap.mode === 'autoland';
    return {
      warning: warned && this.flash < 0.5,
      caution: this.cautionLeft > 0,
      ap1: on,
      ap2: autoland, // 自動降落時兩套自動駕駛都接通
      athr: on, // 遊戲的自動駕駛一併控制推力
      appr: autoland,
    };
  }
}

function drawMasterLamp(ctx: CanvasRenderingContext2D, x: number, label: string, on: boolean, lit: string, dim: string) {
  const w = ANNUNCIATOR_W / 4;
  ctx.fillStyle = on ? lit : '#0b0d10';
  ctx.fillRect(x, 0, w, ANNUNCIATOR_H);
  const ink = on ? '#120a04' : dim;
  text(ctx, 'MASTER', x + w / 2, 20, ink, 25);
  text(ctx, label, x + w / 2, 45, ink, 25);
}

export function drawAnnunciators(ctx: CanvasRenderingContext2D, s: AnnunciatorState): void {
  const w = ANNUNCIATOR_W;
  drawMasterLamp(ctx, 0, 'WARN', s.warning, RED, '#5a2320');
  drawMasterLamp(ctx, w / 4, 'CAUT', s.caution, AMBER, '#57431c');
  [s.ap1, s.ap2, s.athr, s.appr].forEach((on, i) => {
    ctx.fillStyle = on ? GREEN : '#2a2f2c';
    ctx.fillRect(w / 2 + (i * w) / 8, 0, w / 8, ANNUNCIATOR_H);
  });
}
