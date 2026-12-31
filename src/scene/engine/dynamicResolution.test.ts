import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamicResolution, DYN_MIN_INTERVAL_MS } from './dynamicResolution';
import { QUALITY_PROFILES, resolvePixelRatio } from './qualityProfiles';

const ULTRA = { minScale: 1, maxScale: 1.25, targetP95Ms: 25 };

/** 以固定幀時間跑 ms 毫秒，回傳過程中所有的倍率變化 */
function run(d: DynamicResolution, frameMs: number, ms: number): number[] {
  const changes: number[] = [];
  for (let t = 0; t < ms; t += frameMs) {
    const r = d.record(frameMs);
    if (r !== null) changes.push(r);
  }
  return changes;
}

test('動態解析度：幀時間充裕時維持上限', () => {
  const d = new DynamicResolution(ULTRA);
  assert.deepEqual(run(d, 16.7, 20000), []);
  assert.equal(d.currentScale, 1.25);
});

test('動態解析度：持續超標時逐步降到下限，且每次間隔至少 3 秒', () => {
  const d = new DynamicResolution(ULTRA);
  const changes = run(d, 33, DYN_MIN_INTERVAL_MS * 6);
  assert.deepEqual(changes, [1.2, 1.15, 1.1, 1.05, 1]);
  assert.equal(d.currentScale, 1);
  assert.deepEqual(run(d, 33, 10000), [], '已在下限不再變動');
});

test('動態解析度：恢復後才慢慢升回，介於目標與 87% 之間不動', () => {
  const d = new DynamicResolution(ULTRA);
  run(d, 33, DYN_MIN_INTERVAL_MS * 6);
  assert.deepEqual(run(d, 22, 20000), [], '22 ms 在 21.75–25 ms 之間，維持');
  const up = run(d, 16.7, 30000);
  assert.equal(up[0], 1.05);
  assert.equal(d.currentScale, 1.25);
});

test('動態解析度：單幀異常（切換分頁）不影響判斷', () => {
  const d = new DynamicResolution(ULTRA);
  for (let i = 0; i < 20; i++) assert.equal(d.record(1000), null);
  assert.equal(d.currentScale, 1.25);
});

test('動態解析度：關閉時回到上限；範圍為零（中、低）時不調整', () => {
  const d = new DynamicResolution(ULTRA);
  run(d, 33, DYN_MIN_INTERVAL_MS * 3);
  assert.ok(d.currentScale < 1.25);
  assert.equal(d.setEnabled(false), true);
  assert.equal(d.currentScale, 1.25);
  assert.deepEqual(run(d, 50, 20000), []);
  const fixed = new DynamicResolution({ minScale: 1, maxScale: 1, targetP95Ms: 17 });
  assert.deepEqual(run(fixed, 50, 20000), []);
});

test('動態解析度：畫質設定範圍（極致、高 0.75–1.0；S5 Mac 實測後放寬）與像素比計算', () => {
  assert.equal(QUALITY_PROFILES.ultra.dynamicScaleMin, 0.75);
  assert.equal(QUALITY_PROFILES.ultra.pixelRatioScale, 1);
  assert.equal(QUALITY_PROFILES.high.dynamicScaleMin, 0.75);
  assert.equal(QUALITY_PROFILES.medium.dynamicScaleMin, QUALITY_PROFILES.medium.pixelRatioScale);
  assert.equal(resolvePixelRatio('ultra', 2, false), 2);
  assert.equal(resolvePixelRatio('ultra', 2, false, 0.75), 1.5);
  assert.equal(resolvePixelRatio('high', 2, false, 0.85), 1.7);
  assert.equal(resolvePixelRatio('high', 2, true, 0.85), 1, '軟體繪製固定 1');
  // 像素比 3 的螢幕：上限夾在 2，動態倍率仍要能降（Codex #54 P2）
  assert.equal(resolvePixelRatio('high', 3, false), 2);
  assert.ok(Math.abs(resolvePixelRatio('high', 3, false, 0.85) - 1.7) < 1e-9);
  assert.ok(Math.abs(resolvePixelRatio('ultra', 3, false, 0.75) - 1.5) < 1e-9);
});

/** 模擬高更新率螢幕：倍率高於 limit 時幀時間為 slow，否則為 fast；回傳 ms 毫秒內的變更次數 */
function flipFlop(d: DynamicResolution, limit: number, slow: number, fast: number, ms: number): number {
  let changes = 0;
  for (let t = 0; t < ms; ) {
    const dt = d.currentScale > limit ? slow : fast;
    if (d.record(dt) !== null) changes++;
    t += dt;
  }
  return changes;
}

test('動態解析度：144 Hz 螢幕的幀時間跨在升降門檻兩側時，不會每幾秒來回切換', () => {
  const HIGH = { minScale: 0.75, maxScale: 1, targetP95Ms: 20 };
  const d = new DynamicResolution(HIGH);
  // 前 5 分鐘內逐漸放棄升級；之後 5 分鐘最多試一兩輪
  const first = flipFlop(d, 0.9, 20.83, 13.89, 300_000);
  const later = flipFlop(d, 0.9, 20.83, 13.89, 300_000);
  assert.ok(first <= 16, `前 5 分鐘 ${first} 次`);
  assert.ok(later <= 10, `後 5 分鐘 ${later} 次`);
  assert.ok(d.currentScale <= 0.95 && d.currentScale >= 0.85);
});

test('動態解析度：場景變輕後仍會升回上限，且撐過觀察期後恢復原本的升級速度', () => {
  const HIGH = { minScale: 0.75, maxScale: 1, targetP95Ms: 20 };
  const d = new DynamicResolution(HIGH);
  flipFlop(d, 0.9, 20.83, 13.89, 120_000);
  run(d, 6.94, 20_000);
  assert.equal(d.currentScale, 1, '餘裕很大時 20 秒內回到上限');
  run(d, 30, 4_000);
  assert.ok(d.currentScale < 1);
});

test('動態解析度：60 Hz 螢幕降過之後，順暢時也升得回來', () => {
  const d = new DynamicResolution({ minScale: 0.75, maxScale: 1, targetP95Ms: 20 });
  run(d, 33.3, 8_000);
  assert.ok(d.currentScale < 1);
  run(d, 16.7, 60_000);
  assert.equal(d.currentScale, 1);
});
