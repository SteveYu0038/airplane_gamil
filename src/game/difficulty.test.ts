import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, parseSettings } from './settings';
import { applyDifficulty, DIFFICULTY_OPTIONS, difficultyPreset, matchDifficulty } from './difficulty';

const presetOf = (s: ReturnType<typeof parseSettings>) => ({ flightAssist: s.flightAssist, hudMode: s.hudMode, hints: s.guidance.hints });

test('難度：遊戲預設值等同「標準」', () => {
  assert.equal(matchDifficulty(presetOf(parseSettings(null))), 'standard');
  assert.deepEqual(difficultyPreset('standard'), { flightAssist: true, hudMode: DEFAULT_SETTINGS.hudMode, hints: true });
});

test('難度：套用後反推回同一級，且不更動其他設定（報高、語音保留）', () => {
  const base = parseSettings({ quality: 'low', guidance: { callouts: true, voice: false } });
  for (const opt of DIFFICULTY_OPTIONS) {
    const s = applyDifficulty(base, opt.id);
    assert.equal(matchDifficulty(presetOf(s)), opt.id);
    assert.equal(s.quality, 'low');
    assert.equal(s.guidance.callouts, true);
    assert.equal(s.guidance.voice, false);
  }
  // 不修改輸入
  assert.equal(base.hudMode, 'compact');
});

test('難度：新手顯示完整 HUD、擬真關閉 HUD 與輔助；個別調整後成為自訂', () => {
  assert.equal(difficultyPreset('beginner').hudMode, 'full');
  const real = difficultyPreset('realistic');
  assert.equal(real.hudMode, 'off');
  assert.equal(real.flightAssist, false);
  assert.equal(real.hints, false);
  assert.equal(matchDifficulty({ ...real, hudMode: 'compact' }), 'custom');
});
