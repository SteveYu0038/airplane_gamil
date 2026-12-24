import type { IsleKit } from './common';
import { COMMON } from './common';
import { EU_KIT } from './eu';
import { GR_KIT } from './gr';
import { JP_KIT } from './jp';
import { ME_KIT } from './me';
import { NL_KIT } from './nl';
import { NO_KIT } from './no';
import { SEA_KIT } from './sea';
import { SP_KIT } from './sp';

/** 各主題島可用的零件：共用小件＋該主題的建築 */
export const ISLE_KITS: Readonly<Record<string, IsleKit>> = {
  NL: { ...COMMON, ...NL_KIT },
  GR: { ...COMMON, ...GR_KIT },
  EU: { ...COMMON, ...EU_KIT },
  JP: { ...COMMON, ...JP_KIT },
  NO: { ...COMMON, ...NO_KIT },
  SP: { ...COMMON, ...SP_KIT },
  SEA: { ...COMMON, ...SEA_KIT },
  ME: { ...COMMON, ...ME_KIT },
};
export const ALL_PARTS: IsleKit = Object.assign({}, ...Object.values(ISLE_KITS));
