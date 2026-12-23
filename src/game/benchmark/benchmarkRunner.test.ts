import test from 'node:test';
import assert from 'node:assert/strict';
import { ABLATION_VARIANTS, BENCH_SCENES, RUNWAY_VARIANTS, buildPlan } from './benchmarkRunner';

test('效能基準：標準模式 3 場景 × 4 畫質', () => {
  const plan = buildPlan('standard');
  assert.equal(plan.length, BENCH_SCENES.length * 4);
  assert.ok(plan.every((s) => !s.variant));
});

test('效能基準：拆解模式在台北進場「高」畫質逐項關閉，第一段為未覆寫的基準', () => {
  const plan = buildPlan('ablate');
  assert.equal(plan.length, ABLATION_VARIANTS.length);
  assert.ok(plan.every((s) => s.scene.id === 'taipei-approach' && s.quality === 'high'));
  assert.equal(plan[0].variant?.override, null);
  assert.equal(new Set(ABLATION_VARIANTS.map((v) => v.id)).size, ABLATION_VARIANTS.length, '變體代號不重複');
});

test('效能基準：跑道拆解模式在座艙跑道「高」畫質逐項關閉', () => {
  const plan = buildPlan('ablate-runway');
  assert.equal(plan.length, RUNWAY_VARIANTS.length);
  assert.ok(plan.every((s) => s.scene.id === 'cockpit-runway' && s.quality === 'high'));
  assert.equal(plan[0].variant?.override, null);
  assert.equal(new Set(RUNWAY_VARIANTS.map((v) => v.id)).size, RUNWAY_VARIANTS.length, '變體代號不重複');
});
