import type { AircraftGuideSpeeds } from '../sim/aircraftCatalog';
import type { PilotMode } from '../sim/autopilot';
import type { FlightTelemetry } from '../sim/flightPhysics';
import type { FlightPhase } from './flightPhase';
import type { GuidanceMessageInput, NextStep } from './guidanceTypes';
import { bearingTo, formatHeading, formatKm, headingDiff, type ApproachGeometry, type RunwayEnd } from './navMath';
import { FINAL_FIX_M } from './towerController';

// 飛行指引規則（純函式）：依飛行階段與遙測給出「下一步」與一次性提示。
// 速度門檻：抬輪 140 kt 由本遊戲物理模擬實測（滿推力、CONF 1，140 kt 開始抬頭約 151 kt 離地）；
// 進場速度 140 kt 與各段襟翼減速目標為遊戲建議值，參考公開 A320 資料常見範圍（需以 FCOM 驗證）。

export const GUIDE_SPEEDS = {
  /** 起飛滾行報「一百節」 */
  v100: 100,
  /** 抬輪速度 */
  vr: 140,
  /** 最後進場目標速度 */
  vapp: 140,
  /** 放襟翼 1 前減速目標（VFE CONF 1 = 230） */
  flaps1: 220,
  /** 放襟翼 2 前減速目標（VFE CONF 2 = 200） */
  flaps2: 195,
  /** 放全襟翼前減速目標（VFE FULL = 177） */
  flapsFull: 170,
} as const;

type SpeedProfile = typeof GUIDE_SPEEDS | AircraftGuideSpeeds;

/** 下滑道偏差提示門檻（度） */
export const GLIDE_TOLERANCE_DEG = 0.7;
/** 航向道偏差提示門檻（度） */
export const LOC_TOLERANCE_DEG = 1.5;

export interface AdvisorContext {
  phase: FlightPhase;
  telemetry: FlightTelemetry;
  hasFlown: boolean;
  /** 已取得起飛許可 */
  takeoffCleared: boolean;
  /** 塔台指定的落地跑道端（未請求為 null） */
  landingEnd: RunwayEnd | null;
  /** 相對目前進場跑道（指定或自動偵測）的幾何；不在進場區為 null */
  approach: ApproachGeometry | null;
  /** 飛機位置（求前往五邊定位點的航向） */
  x: number;
  z: number;
  /** 任務進行中：只保留安全相關與進場偏差提示 */
  missionActive: boolean;
  /** 依所選機型代入建議速度；省略時預設使用 A320 建議速度 */
  guideSpeeds?: AircraftGuideSpeeds;
  /** 目前駕駛模式（自動駕駛時抑制手動囉唆提示） */
  pilotMode?: PilotMode;
  /** 是否開啟手動飛行輔助（強化航向轉向提醒） */
  flightAssist?: boolean;
  /** 地圖選定的遠距離導航目標 */
  navTarget?: { label: string; bearingDeg: number; distanceM: number } | null;
}

export interface AdvisorResult {
  nextStep: NextStep | null;
  messages: GuidanceMessageInput[];
}

export function adviseFlight(ctx: AdvisorContext): AdvisorResult {
  const t = ctx.telemetry;
  const speeds: SpeedProfile = ctx.guideSpeeds ?? GUIDE_SPEEDS;
  const msgs: GuidanceMessageInput[] = [];
  let next: NextStep | null = null;
  const advice = (key: string, text: string, opts: Partial<GuidanceMessageInput> = {}) =>
    msgs.push({ key, text, channel: 'guide', priority: 'advice', cooldownSec: 30, ...opts });
  const caution = (key: string, text: string, opts: Partial<GuidanceMessageInput> = {}) =>
    msgs.push({ key, text, channel: 'guide', priority: 'caution', cooldownSec: 10, ...opts });

  if (ctx.pilotMode === 'autopilot' && ctx.phase !== 'crashed') {
    if (t.overspeed && !t.onGround) {
      caution('overspeed', '超過目前襟翼限速，注意自動油門減速或調整目標速度。', { speech: '超速，注意減速' });
    }
    return {
      nextStep: { text: '自動駕駛進行中，按 P 可隨時切回手動接管', keyHint: 'P' },
      messages: msgs,
    };
  }

  switch (ctx.phase) {
    case 'crashed':
      next = { text: '飛機已損毀，按 R 重置', keyHint: 'R' };
      break;

    case 'parked':
    case 'taxi': {
      if (ctx.hasFlown) {
        next = { text: '已安全停妥。按 R 重新開始，或對正跑道後再次起飛', keyHint: 'R' };
        break;
      }
      if (!t.onRunway) {
        next = { text: '滑行進入跑道並對正中心線（A／D 轉向）', keyHint: 'A/D' };
      } else if (t.flaps === 0) {
        next = { text: '起飛前放下襟翼 1 段', keyHint: 'F' };
        advice('preFlaps', '起飛前請按 F 放下襟翼 1 段。', { speech: '起飛前請放下襟翼一段' });
      } else if (!t.gearDeployed) {
        next = { text: '放下起落架', keyHint: 'G' };
      } else if (!ctx.takeoffCleared) {
        next = { text: '按 T 開啟無線電，向塔台請求起飛許可', keyHint: 'T' };
      } else {
        next = { text: '按住 W 推油門至 100%，開始起飛滾行', keyHint: 'W' };
      }
      break;
    }

    case 'takeoffRoll': {
      if (ctx.hasFlown && t.throttlePct < 60) {
        // 落地後滾行
        next = rolloutStep(t);
        break;
      }
      if (t.throttlePct < 60 && t.airspeedKnots > 30) {
        next = { text: '中止起飛：收油門、按住 B 煞車', keyHint: 'B' };
        break;
      }
      if (t.airspeedKnots < speeds.vr) {
        next = { text: `保持中心線（A／D），${speeds.vr} 節時拉桿抬頭`, keyHint: 'A/D' };
        if (t.airspeedKnots >= speeds.v100) {
          msgs.push({ key: 'v100', text: '一百節', channel: 'callout', priority: 'advice', cooldownSec: 120 });
        }
      } else {
        next = { text: '抬輪！按住 ↓ 拉桿，抬頭至約 10 度', keyHint: '↓' };
        msgs.push({ key: 'vr', text: '抬輪', channel: 'callout', priority: 'caution', cooldownSec: 120 });
      }
      if (t.pitchDeg > 11) caution('tailRisk', '抬頭角過大，注意機尾觸地！', { speech: '抬頭過大，小心機尾' });
      break;
    }

    case 'climb': {
      if (t.gearDeployed && t.verticalSpeedFpm > 300 && t.aglFeet > 50) {
        next = { text: '正爬升率，收起落架', keyHint: 'G' };
        advice('gearUp', '正爬升率，按 G 收起落架。', { speech: '正爬升，收起落架', cooldownSec: 60 });
      } else if (t.flaps > 0 && t.aglFeet > 1000) {
        next = { text: '高度 1,000 呎以上，收襟翼', keyHint: 'V' };
        advice('flapsUp', '高度一千呎以上，按 V 逐段收襟翼。', { speech: '收襟翼', cooldownSec: 60 });
      } else {
        next = { text: '保持爬升姿態約 10～15 度，爬升至 3,000 呎' };
      }
      if (t.pitchDeg > 22) caution('pitchHigh', '仰角過大，稍微推桿。', { speech: '仰角過大，稍微推桿' });
      break;
    }

    case 'cruise':
    case 'descent': {
      if (ctx.landingEnd) {
        const end = ctx.landingEnd;
        const h = (end.headingDeg * Math.PI) / 180;
        const fixX = end.thresholdX - Math.sin(h) * FINAL_FIX_M;
        const fixZ = end.thresholdZ + Math.cos(h) * FINAL_FIX_M;
        const brg = bearingTo(ctx.x, ctx.z, fixX, fixZ);
        const dist = Math.hypot(fixX - ctx.x, fixZ - ctx.z);
        if (dist < 2500) {
          next = { text: `轉向航向 ${formatHeading(end.headingDeg)} 對正跑道 ${end.runway}，下降至 2,000 呎` };
        } else {
          next = { text: `飛航向 ${formatHeading(brg)} 前往${end.airportName}跑道 ${end.runway} 五邊，距離 ${formatKm(dist)} 公里` };
          const off = headingDiff(t.headingDeg, brg);
          const threshold = ctx.flightAssist ? 25 : 35;
          if (Math.abs(off) > threshold) {
            advice('headingGuide', `${off > 0 ? '向右' : '向左'}轉至航向 ${formatHeading(brg)}。`, {
              speech: `${off > 0 ? '向右' : '向左'}轉，航向 ${Math.round(brg)} 度`,
              cooldownSec: ctx.flightAssist ? 18 : 25,
            });
          }
        }
      } else if (ctx.navTarget) {
        const off = headingDiff(t.headingDeg, ctx.navTarget.bearingDeg);
        next = {
          text: `飛往 ${ctx.navTarget.label}（航向 ${formatHeading(ctx.navTarget.bearingDeg)} · ${formatKm(ctx.navTarget.distanceM)} 公里）`,
        };
        if (ctx.flightAssist && Math.abs(off) > 25) {
          advice('headingGuide', `${off > 0 ? '向右' : '向左'}轉至航向 ${formatHeading(ctx.navTarget.bearingDeg)} 前往${ctx.navTarget.label}。`, {
            speech: `${off > 0 ? '向右' : '向左'}轉，航向 ${Math.round(ctx.navTarget.bearingDeg)} 度`,
            cooldownSec: 18,
          });
        }
      } else {
        next = { text: '自由飛行中。按 T 向塔台請求降落，或按 O 啟動自動降落', keyHint: 'T/O' };
      }
      break;
    }

    case 'approach':
    case 'final': {
      next = approachAdvice(ctx, msgs, speeds);
      break;
    }

    case 'rollout':
      next = rolloutStep(t);
      if (t.reverserDeployed && t.groundSpeedKnots < 70) {
        advice('revStow', '七十節，放開 Q 收反推。', { speech: '七十節，收反推', cooldownSec: 60 });
      }
      break;
  }

  // 共通：超速、失速前兆（警示音另由聲音系統處理）
  if (t.overspeed && !t.onGround) caution('overspeed', '超過目前襟翼限速，收油門減速或收襟翼！', { speech: '超速，減速' });

  const filtered = ctx.missionActive
    ? msgs.filter((m) => m.priority === 'caution' || m.priority === 'warning' || m.channel === 'callout' || m.key?.startsWith('gs') || m.key?.startsWith('loc'))
    : msgs;
  return { nextStep: next, messages: filtered };
}

function rolloutStep(t: FlightTelemetry): NextStep {
  if (t.throttlePct > 5) return { text: '收油門至慢車', keyHint: 'S' };
  if (t.groundSpeedKnots > 70) return { text: '按住 Q 反推、按住 B 煞車（或使用自動煞車）', keyHint: 'Q/B' };
  return { text: '持續煞車減速，放開反推', keyHint: 'B' };
}

function approachAdvice(ctx: AdvisorContext, msgs: GuidanceMessageInput[], speeds: SpeedProfile): NextStep {
  const t = ctx.telemetry;
  const g = ctx.approach;
  if (!g) return { text: '對正跑道，保持 3° 下滑道' };
  const d = g.distanceM;
  const rw = `跑道 ${g.end.runway}`;
  const push = (m: GuidanceMessageInput) => msgs.push({ channel: 'guide', ...m });

  // 1. 組態：依距離逐步減速、放襟翼與起落架
  let step: NextStep | null = null;
  if (t.flaps < 1 && d < 20_000) {
    step = t.airspeedKnots > speeds.flaps1
      ? { text: `減速至 ${speeds.flaps1} 節以下（收油門），再放襟翼 1`, keyHint: 'S' }
      : { text: '放襟翼 1', keyHint: 'F' };
  } else if (t.flaps < 2 && d < 15_000) {
    step = t.airspeedKnots > speeds.flaps2
      ? { text: `減速至 ${speeds.flaps2} 節以下，再放襟翼 2`, keyHint: 'S' }
      : { text: '放襟翼 2', keyHint: 'F' };
  } else if (!t.gearDeployed && d < 12_000) {
    step = { text: '放下起落架', keyHint: 'G' };
    push({ key: 'gearDownApp', text: '按 G 放下起落架。', speech: '放下起落架', priority: 'advice', cooldownSec: 20 });
  } else if (t.flaps < 3 && d < 9_000) {
    step = t.airspeedKnots > speeds.flapsFull
      ? { text: `減速至 ${speeds.flapsFull} 節以下，再放全襟翼`, keyHint: 'S' }
      : { text: '放全襟翼（FULL）', keyHint: 'F' };
  }
  if (!t.gearDeployed && t.aglFeet < 1000) {
    push({ key: 'gearNotDown', text: '起落架未放下！立即按 G。', speech: '起落架未放下', priority: 'warning', cooldownSec: 6 });
  }

  // 2. 下滑道與航向道偏差（距跑道頭 0.4～15 km）
  const inRange = d < 15_000 && g.along < -400;
  if (inRange && t.aglFeet > 60) {
    if (g.glideDevDeg > GLIDE_TOLERANCE_DEG) {
      push({ key: 'gsHigh', text: '偏高：收油門、稍推桿增加下降率。', speech: '偏高，增加下降率', priority: 'advice', cooldownSec: 9 });
    } else if (g.glideDevDeg < -GLIDE_TOLERANCE_DEG) {
      push({
        key: 'gsLow',
        text: '偏低：加油門、減少下降率。',
        speech: '偏低，減少下降率',
        priority: g.glideDevDeg < -1.5 ? 'caution' : 'advice',
        cooldownSec: 9,
      });
    }
    if (g.locDevDeg > LOC_TOLERANCE_DEG) {
      push({ key: 'locRight', text: '偏右：向左修正對正中心線。', speech: '偏右，向左修正', priority: 'advice', cooldownSec: 9 });
    } else if (g.locDevDeg < -LOC_TOLERANCE_DEG) {
      push({ key: 'locLeft', text: '偏左：向右修正對正中心線。', speech: '偏左，向右修正', priority: 'advice', cooldownSec: 9 });
    }
  }

  // 3. 速度（最後進場組態後）
  if (t.flaps >= 2 && d < 10_000 && t.aglFeet > 50) {
    if (t.airspeedKnots > speeds.vapp + 20) {
      push({ key: 'fast', text: `速度太快，收油門至約 ${speeds.vapp} 節。`, speech: '速度太快，收油門', priority: 'advice', cooldownSec: 12 });
    } else if (t.airspeedKnots < speeds.vapp - 15) {
      push({ key: 'slow', text: '速度太慢，加油門！', speech: '速度太慢，加油門', priority: 'caution', cooldownSec: 8 });
    }
  }

  // 4. 穩定進場檢查（1,000 呎以下）
  if (ctx.phase === 'final' && t.aglFeet < 1000 && t.aglFeet > 200) {
    const unstable =
      !t.gearDeployed || t.flaps < 2 || Math.abs(g.glideDevDeg) > 1.2 || Math.abs(g.locDevDeg) > 3 ||
      t.airspeedKnots > speeds.vapp + 25 || t.airspeedKnots < speeds.vapp - 20 || t.verticalSpeedFpm < -1200;
    if (unstable) {
      push({
        key: 'unstable',
        text: '進場不穩定，建議重飛（推滿油門、抬頭，按 T 報告重飛）。',
        speech: '進場不穩定，建議重飛',
        priority: 'caution',
        cooldownSec: 60,
      });
    }
  }

  if (step) return step;
  if (t.aglFeet < 60) return { text: '收油門、輕拉桿平飄，主輪先著地', keyHint: 'S' };
  return { text: `對正${rw}，保持 3° 下滑道與 ${speeds.vapp} 節` };
}
