import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 中央台面板（v47）。模型座標：機頭朝 −Z、上為 +Y；中央台上表面 y 4.98、面板厚 2 mm
const load = readGlbPoints('public/models/airbus_a350_1000.glb');
const pedestal = load.then((points) => points('SLX_A350_Cockpit_Pedestal'));
const PLATE_TOP = 4.982;

test('A350-1000 v47：兩塊無線電管理面板各有六顆音量旋鈕與鍵帽', async () => {
  const points = await pedestal;
  for (const left of [-0.275, 0.015]) {
    for (const x of [0.036, 0.08, 0.124]) {
      for (const y of [0.176, 0.228]) {
        const near = points.filter((p) => Math.hypot(p[0] - left - x, p[2] + 32.53 - y) < 0.0108);
        const top = Math.max(...near.map((p) => p[1]));
        assert.ok(top > PLATE_TOP + 0.012 && top < PLATE_TOP + 0.016, `旋鈕 ${x},${y} 頂面 ${top.toFixed(4)}`);
      }
    }
    // 數字鍵「5」：鍵帽高出面板 3 mm
    const key = points.filter((p) => Math.abs(p[0] - left - 0.1945) < 0.012 && Math.abs(p[2] + 32.53 - 0.182) < 0.0093);
    assert.ok(Math.abs(Math.max(...key.map((p) => p[1])) - PLATE_TOP - 0.003) < 0.0005);
  }
});

test('A350-1000 v47：引擎主開關撥桿停在滑槽前端（ON）', async () => {
  const points = await pedestal;
  for (const x of [-0.074, 0.074]) {
    const head = points.filter((p) => Math.abs(p[0] - x) < 0.009 && Math.abs(p[2] + 31.84) < 0.045 && p[1] > PLATE_TOP + 0.017);
    assert.ok(head.length > 50, `x ${x} 沒有撥桿`);
    const y = head.reduce((sum, p) => sum + p[2], 0) / head.length + 31.886;
    assert.ok(y > 0.03 && y < 0.045, `撥桿在滑槽 ${y.toFixed(3)}，應在前端 0.030 附近`);
  }
});
