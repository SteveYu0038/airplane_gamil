// 難度預設（計畫 E「新手教學與難度」、D10「HUD 依難度預設顯示」）。
// 難度不另存欄位：它是「飛行輔助、HUD 模式、指引提示」三項設定的組合。
// 玩家套用預設後仍可個別調整；三項不符任何預設時顯示為「自訂」。

import type { GameSettings } from './settings';

export type DifficultyLevel = 'beginner' | 'standard' | 'realistic';

/** 難度控制的設定子集 */
export interface DifficultyPreset {
  flightAssist: boolean;
  hudMode: GameSettings['hudMode'];
  /** 飛行指引提示（下一步、操作建議） */
  hints: boolean;
}

export interface DifficultyOption extends DifficultyPreset {
  id: DifficultyLevel;
  label: string;
  description: string;
}

/**
 * 三級預設：
 * - 新手：完整 HUD（航線框、下滑道刻度、拉平提示）＋飛行輔助＋指引提示
 * - 標準：精簡 HUD＋飛行輔助＋指引提示（等同遊戲預設值）
 * - 擬真：關閉 HUD、飛行輔助與指引提示；自動報高與塔台語音保留（實機亦有）
 */
export const DIFFICULTY_OPTIONS: readonly DifficultyOption[] = Object.freeze([
  {
    id: 'beginner',
    label: '新手',
    description: '完整 HUD、飛行輔助與操作提示全開',
    flightAssist: true,
    hudMode: 'full',
    hints: true,
  },
  {
    id: 'standard',
    label: '標準',
    description: '精簡 HUD，保留飛行輔助與提示',
    flightAssist: true,
    hudMode: 'compact',
    hints: true,
  },
  {
    id: 'realistic',
    label: '擬真',
    description: '無 HUD、無輔助與提示，只保留報高',
    flightAssist: false,
    hudMode: 'off',
    hints: false,
  },
]);

export function difficultyPreset(level: DifficultyLevel): DifficultyPreset {
  const opt = DIFFICULTY_OPTIONS.find((o) => o.id === level) ?? DIFFICULTY_OPTIONS[1];
  return { flightAssist: opt.flightAssist, hudMode: opt.hudMode, hints: opt.hints };
}

/** 將難度套用到設定（回傳新物件，不修改輸入）；其他欄位（含語音、報高）不變 */
export function applyDifficulty(settings: GameSettings, level: DifficultyLevel): GameSettings {
  const p = difficultyPreset(level);
  return {
    ...settings,
    flightAssist: p.flightAssist,
    hudMode: p.hudMode,
    guidance: { ...settings.guidance, hints: p.hints },
  };
}

/** 由目前設定反推難度；三項不完全符合任一預設時回傳 'custom' */
export function matchDifficulty(s: DifficultyPreset): DifficultyLevel | 'custom' {
  const hit = DIFFICULTY_OPTIONS.find(
    (o) => o.flightAssist === s.flightAssist && o.hudMode === s.hudMode && o.hints === s.hints
  );
  return hit ? hit.id : 'custom';
}
