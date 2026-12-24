import type { IsleTheme } from '../../../sim/isles/sites';
import { ISLE_KITS } from '../kit';
import { meshGround } from './ground';
import { Town, type TownPlan } from './town';
import { planEU } from './towns/eu';
import { planGR } from './towns/gr';
import { planJP } from './towns/jp';
import { planME } from './towns/me';
import { planNL } from './towns/nl';
import { planNO } from './towns/no';
import { planSEA } from './towns/sea';
import { planSP } from './towns/sp';

const PLANS: Readonly<Record<IsleTheme, (t: Town) => Generator<void>>> = { NL: planNL, GR: planGR, EU: planEU, JP: planJP, NO: planNO, SP: planSP, SEA: planSEA, ME: planME };

/** 產生一座島的聚落配置；(cx, cz) 為島中心的世界座標。分段執行，呼叫端可分散到多個影格 */
export function* planSteps(theme: IsleTheme, cx: number, cz: number): Generator<void, TownPlan> {
  const ground = meshGround();
  const t = new Town(theme, ISLE_KITS[theme], (x, z) => ground(cx + x, cz + z), 0x51ed + theme.charCodeAt(0) * 7919 + theme.charCodeAt(1) * 104729);
  yield* PLANS[theme](t);
  return t.done();
}

/** 一次算完（測試與工具用） */
export function planTown(theme: IsleTheme, cx: number, cz: number): TownPlan {
  const steps = planSteps(theme, cx, cz);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}
