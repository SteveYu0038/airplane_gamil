import test from 'node:test';
import assert from 'node:assert/strict';
import { FixedStepAccumulator } from './fixedStep';
import { TIME_WARP_LIMITS, TimeWarpController, timeWarpBlock, warpedFrameSeconds, type TimeWarpContext } from './timeWarp';

const cruise: TimeWarpContext = {
  onGround: false,
  aglFt: 9000,
  destinationDistM: 80000,
  stallWarning: false,
  terrainReady: true,
  autoland: false,
};

test('時間加速：巡航時可切 1→2→4，最高 4×，可逐級調回', () => {
  const w = new TimeWarpController();
  assert.equal(w.step(1), 2);
  assert.equal(w.update(cruise).level, 2);
  assert.equal(w.step(1), 4);
  assert.equal(w.step(1), 4, '最高 4×');
  assert.equal(w.update(cruise).level, 4);
  assert.equal(w.step(-1), 2);
  assert.equal(w.step(-1), 1);
  assert.equal(w.step(-1), 1);
});

test('時間加速：地面、失速、自動降落、3,000 呎以下、距目的地 25 km 內不可加速', () => {
  assert.equal(timeWarpBlock(cruise), null);
  assert.equal(timeWarpBlock({ ...cruise, onGround: true }), 'ground');
  assert.equal(timeWarpBlock({ ...cruise, stallWarning: true }), 'stall');
  assert.equal(timeWarpBlock({ ...cruise, autoland: true }), 'autoland');
  assert.equal(timeWarpBlock({ ...cruise, aglFt: 2999 }), 'lowAltitude');
  assert.equal(timeWarpBlock({ ...cruise, destinationDistM: 24000 }), 'nearDestination');
  assert.equal(timeWarpBlock({ ...cruise, destinationDistM: null }), null, '沒有目的地時不受距離限制');
  assert.equal(timeWarpBlock({ ...cruise, terrainReady: false }), 'terrain');
});

test('時間加速：條件不允許時自動回 1× 並清除要求，條件恢復後不會自行再加速', () => {
  const w = new TimeWarpController();
  w.step(1);
  w.step(1);
  assert.equal(w.update(cruise).level, 4);
  const r = w.update({ ...cruise, aglFt: 2500 });
  assert.equal(r.level, 1);
  assert.equal(r.newBlock, 'lowAltitude');
  assert.equal(w.update({ ...cruise, aglFt: 2400 }).newBlock, null, '提示只在狀態改變那一幀出現');
  assert.equal(w.update(cruise).level, 1, '回到巡航後須重新按鍵');
  assert.equal(w.requestedLevel, 1);
});

test('時間加速：地形載入中只暫停，就緒後恢復原倍率', () => {
  const w = new TimeWarpController();
  w.step(1);
  assert.equal(w.update({ ...cruise, terrainReady: false }).level, 1);
  assert.equal(w.requestedLevel, 2);
  assert.equal(w.update(cruise).level, 2);
});

test('時間加速：模擬時間＝畫面時間 × 倍率，加速時單幀上限 0.32 秒且不慢於 1×', () => {
  assert.equal(warpedFrameSeconds(1 / 60, 1), 1 / 60);
  assert.ok(Math.abs(warpedFrameSeconds(1 / 60, 4) - 4 / 60) < 1e-12);
  assert.ok(Math.abs(warpedFrameSeconds(1 / 30, 4) - 4 / 30) < 1e-12, '30 fps 仍為完整 4×');
  assert.equal(warpedFrameSeconds(0.25, 4), 0.32);
  assert.equal(warpedFrameSeconds(0.25, 1), 0.25, '1× 維持原行為');
  assert.ok(TIME_WARP_LIMITS.maxFrameSimSec < 40 / 120, '不得超過累加器 40 步上限');
});

test('時間加速：4× 時固定步長物理每幀步數為 1× 的 4 倍（60 fps）', () => {
  const one = new FixedStepAccumulator(1 / 120, 40);
  const four = new FixedStepAccumulator(1 / 120, 40);
  let n1 = 0;
  let n4 = 0;
  for (let i = 0; i < 600; i++) {
    n1 += one.run(warpedFrameSeconds(1 / 60, 1), () => {});
    n4 += four.run(warpedFrameSeconds(1 / 60, 4), () => {});
  }
  assert.ok(Math.abs(n4 - 4 * n1) <= 2, `1× ${n1} 步、4× ${n4} 步`);
});
