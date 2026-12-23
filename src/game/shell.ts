// 遊戲外殼狀態：主選單、起飛前設定、暫停與各面板的開關（純邏輯，可單元測試）。
// 規則只有一條：畫面上只要不是「單純飛行」，遊戲就暫停；關閉面板會回到前一層。

/** 底層畫面：welcome＝首次遊玩、menu＝主選單、flight＝飛行中 */
export type ShellBase = 'welcome' | 'menu' | 'flight';
/** 疊在底層之上的面板 */
export type ShellPanel = 'pause' | 'setup' | 'missions' | 'tutorial' | 'map' | 'settings' | 'credits' | 'controls';

export interface ShellState {
  base: ShellBase;
  /** 由下到上的面板；最後一個為目前顯示者 */
  stack: readonly ShellPanel[];
  /** 是否有可繼續的飛行（由暫停選單回到主選單後仍保留） */
  hasFlight: boolean;
}

export type ShellAction =
  | { type: 'toggle'; panel: ShellPanel }
  | { type: 'open'; panel: ShellPanel }
  /** 關閉最上層面板 */
  | { type: 'close' }
  /** Esc：關閉最上層；飛行中沒有面板時開啟暫停選單 */
  | { type: 'escape' }
  /** 新的飛行已就緒 */
  | { type: 'startFlight' }
  /** 繼續目前的飛行 */
  | { type: 'resume' }
  | { type: 'toMenu' };

export function initialShell(opts: { onboarded: boolean; skipMenu?: boolean }): ShellState {
  if (opts.skipMenu) return { base: 'flight', stack: [], hasFlight: true };
  return { base: opts.onboarded ? 'menu' : 'welcome', stack: [], hasFlight: false };
}

export function topPanel(s: ShellState): ShellPanel | null {
  return s.stack.length > 0 ? s.stack[s.stack.length - 1] : null;
}

/** 物理、任務計時與指引是否停止 */
export function isPaused(s: ShellState): boolean {
  return s.base !== 'flight' || s.stack.length > 0;
}

/** 聲音是否一併暫停；設定面板開啟時保留聲音，調整音量才聽得到效果 */
export function isAudioPaused(s: ShellState): boolean {
  return isPaused(s) && topPanel(s) !== 'settings';
}

export function shellReducer(s: ShellState, a: ShellAction): ShellState {
  switch (a.type) {
    case 'toggle':
      return topPanel(s) === a.panel ? shellReducer(s, { type: 'close' }) : shellReducer(s, { type: 'open', panel: a.panel });
    case 'open': {
      // 已在堆疊中時回到該層，避免同一面板重複疊加
      const at = s.stack.indexOf(a.panel);
      return { ...s, stack: at >= 0 ? s.stack.slice(0, at + 1) : [...s.stack, a.panel] };
    }
    case 'close':
      return s.stack.length === 0 ? s : { ...s, stack: s.stack.slice(0, -1) };
    case 'escape':
      if (s.stack.length > 0) return shellReducer(s, { type: 'close' });
      return s.base === 'flight' ? { ...s, stack: ['pause'] } : s;
    case 'startFlight':
      return { base: 'flight', stack: [], hasFlight: true };
    case 'resume':
      return s.hasFlight ? { ...s, base: 'flight', stack: [] } : s;
    case 'toMenu':
      return { ...s, base: 'menu', stack: [] };
  }
}
