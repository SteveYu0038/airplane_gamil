import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 模型座標：機頭朝 −Z，機尾在 +Z
test('A350-1000 APU 排氣口與機尾順接，排氣管沒有被機身封住（v33）', async () => {
  const points = await readGlbPoints('public/models/airbus_a350_1000.glb');
  const apu = points('SLX_A350_APU_Exhaust');
  const fuselage = points('SLX_A350_Fuselage');
  const tip = Math.max(...apu.map((p) => p[2]));
  assert.ok(Math.abs(tip - 37.18) < 0.005, `機尾端點 ${tip.toFixed(3)} m，機身總長不變`);

  // 機身尾端必須收在尾錐裡，不能伸進管口
  const fuselageEnd = Math.max(...fuselage.map((p) => p[2]));
  assert.ok(fuselageEnd < tip - 0.6, `機身尾端 ${fuselageEnd.toFixed(3)} m`);

  // 尾錐前緣貼著機身：半寬介於前後兩個機身截面之間
  const front = Math.min(...apu.map((p) => p[2]));
  assert.ok(front < fuselageEnd, '尾錐蓋住機身切口');
  const halfWidth = (list: number[][]) => Math.max(...list.map((p) => Math.abs(p[0])));
  const lip = halfWidth(apu.filter((p) => Math.abs(p[2] - front) < 0.002));
  const ahead = halfWidth(fuselage.filter((p) => p[2] > front - 0.15 && p[2] < front));
  const behind = halfWidth(fuselage.filter((p) => p[2] > front));
  assert.ok(lip < ahead && lip > behind, `前緣半寬 ${lip.toFixed(3)} m，機身 ${ahead.toFixed(3)}～${behind.toFixed(3)} m`);
});
