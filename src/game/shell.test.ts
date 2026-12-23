import assert from 'node:assert/strict';
import test from 'node:test';
import { initialShell, isAudioPaused, isPaused, shellReducer, topPanel, type ShellAction, type ShellState } from './shell';

const run = (s: ShellState, ...actions: ShellAction[]) => actions.reduce(shellReducer, s);
const flying = initialShell({ onboarded: true, skipMenu: true });

test('遊戲外殼：首次遊玩先到歡迎畫面，之後直接進主選單；選單期間暫停', () => {
  assert.equal(initialShell({ onboarded: false }).base, 'welcome');
  const menu = initialShell({ onboarded: true });
  assert.equal(menu.base, 'menu');
  assert.ok(isPaused(menu));
  assert.equal(isPaused(run(menu, { type: 'startFlight' })), false);
});

test('遊戲外殼：Esc 開啟暫停選單，再按一次繼續飛行', () => {
  const paused = run(flying, { type: 'escape' });
  assert.equal(topPanel(paused), 'pause');
  assert.ok(isPaused(paused) && isAudioPaused(paused));
  assert.equal(isPaused(run(paused, { type: 'escape' })), false);
});

test('遊戲外殼：任務、地圖、設定、起飛設定開啟時自動暫停，關閉後繼續', () => {
  for (const panel of ['missions', 'map', 'settings', 'setup'] as const) {
    const open = run(flying, { type: 'toggle', panel });
    assert.ok(isPaused(open), panel);
    assert.equal(isPaused(run(open, { type: 'toggle', panel })), false, panel);
    assert.equal(isPaused(run(open, { type: 'escape' })), false, panel);
  }
  // 設定面板要聽得到音量變化
  assert.equal(isAudioPaused(run(flying, { type: 'open', panel: 'settings' })), false);
});

test('遊戲外殼：由暫停選單開啟的面板，關閉後回到暫停選單', () => {
  const s = run(flying, { type: 'escape' }, { type: 'open', panel: 'settings' }, { type: 'open', panel: 'credits' });
  assert.deepEqual(s.stack, ['pause', 'settings', 'credits']);
  assert.deepEqual(run(s, { type: 'escape' }, { type: 'escape' }).stack, ['pause']);
  assert.deepEqual(run(s, { type: 'open', panel: 'pause' }).stack, ['pause'], '回到已開啟的面板時不重複疊加');
});

test('遊戲外殼：回主選單後可繼續原本的飛行；沒有飛行時不可繼續', () => {
  const menu = run(flying, { type: 'escape' }, { type: 'toMenu' });
  assert.equal(menu.base, 'menu');
  assert.ok(menu.hasFlight && isPaused(menu));
  assert.equal(isPaused(run(menu, { type: 'resume' })), false);
  const fresh = initialShell({ onboarded: true });
  assert.equal(run(fresh, { type: 'resume' }).base, 'menu');
  assert.equal(run(fresh, { type: 'escape' }).base, 'menu', '主選單按 Esc 不會離開');
});
