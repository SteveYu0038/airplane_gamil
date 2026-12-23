import test from 'node:test';
import assert from 'node:assert/strict';
import { airfieldPlan, insidePlan, isNearPlan, RING_OFFSET_M } from './airfield';
import { AIRFIELD_PLANS } from './airfieldPlan';

const IDS = Object.keys(AIRFIELD_PLANS);
/** 折線沿線每隔 step 公尺取一點 */
function* along(p: readonly number[], step: number): Generator<[number, number]> {
  for (let i = 2; i < p.length; i += 2) {
    const [ax, ay, bx, by] = [p[i - 2], p[i - 1], p[i], p[i + 1]];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 0; k < n; k++) yield [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
  }
}

test('圍界規劃：六座實際機場都有，虛構機場沒有', () => {
  assert.deepEqual([...IDS].sort(), ['hualien', 'kaohsiung', 'kinmen', 'main', 'penghu', 'songshan']);
  assert.equal(airfieldPlan('isl_hot_spring'), null);
});

test('圍界與外環道路頭尾相接；圍籬與巡場道路在圍界內，外環道路在圍界外', () => {
  for (const id of IDS) {
    const p = airfieldPlan(id)!;
    for (const loop of [p.bound, p.ring]) {
      assert.ok(loop.length >= 8, id);
      assert.deepEqual(loop.slice(0, 2), loop.slice(-2), `${id} 應為封閉折線`);
    }
    for (const line of p.fence) for (const [a, l] of along(line, 20)) assert.ok(insidePlan(p, a, l, 1), `${id} 圍籬 (${a}, ${l}) 在圍界外`);
    for (const line of p.patrol) for (const [a, l] of along(line, 20)) assert.ok(insidePlan(p, a, l, 1), `${id} 巡場道路 (${a}, ${l}) 在圍界外`);
    for (const [a, l] of along(p.ring, 20)) {
      assert.ok(!insidePlan(p, a, l, 0), `${id} 外環道路 (${a}, ${l}) 在圍界內`);
      assert.ok(insidePlan(p, a, l, RING_OFFSET_M + 12), `${id} 外環道路 (${a}, ${l}) 離圍界太遠`);
    }
  }
});

test('過河橋區段在外環道路範圍內、由前往後不重疊', () => {
  for (const id of IDS) {
    const p = airfieldPlan(id)!;
    let total = 0;
    for (let i = 2; i < p.ring.length; i += 2) total += Math.hypot(p.ring[i] - p.ring[i - 2], p.ring[i + 1] - p.ring[i - 1]);
    let at = 0;
    for (const [from, to] of p.bridges) {
      assert.ok(from >= at && to > from && to <= total, `${id} 橋 ${from}～${to}`);
      at = to;
    }
  }
});

test('圍界判定：距離外擴、遠處不套用', () => {
  const p = airfieldPlan('main')!;
  assert.ok(insidePlan(p, 0, 0));
  const maxA = Math.max(...p.bound.filter((_, i) => i % 2 === 0));
  const at = p.bound.indexOf(maxA);
  const l = p.bound[at + 1];
  assert.ok(!insidePlan(p, maxA + 20, l));
  assert.ok(insidePlan(p, maxA + 20, l, 21));
  assert.ok(isNearPlan(p, maxA + 500, l));
  assert.ok(!isNearPlan(p, maxA + 700, l));
});
