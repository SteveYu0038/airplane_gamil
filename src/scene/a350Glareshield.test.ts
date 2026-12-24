import test from 'node:test';
import assert from 'node:assert/strict';
import { BARO_TEXT } from './cockpitDisplaysWide';
import { readGlbPoints } from './glbTestPoints';

// 遮光罩控制面板（v46）。模型座標：機頭朝 −Z、上為 +Y，機長在 −X
const load = readGlbPoints('public/models/airbus_a350_1000.glb');
const part = async (name: string) => (await load)(`SLX_A350_Cockpit_${name}`);
const FACE_Z = -32.91;

test('A350-1000 v46：FCU 四個旋鈕與左右 EFIS 的氣壓旋鈕、兩個旋轉開關', async () => {
  const xs = (await part('FCU_Knobs')).map((p) => p[0]);
  // FCU 旋鈕中心，加上左右 EFIS 面板左緣（−1.02、+0.60）起算、左右鏡射的位置
  const efis = [0.04, 0.176, 0.288];
  const want = [-0.42, -0.14, 0.14, 0.42, ...efis.map((x) => -1.02 + x), ...efis.map((x) => 1.02 - x)];
  for (const c of want) assert.ok(xs.filter((x) => Math.abs(x - c) < 0.019).length > 100, `x ${c.toFixed(3)} 沒有旋鈕`);
  assert.ok(xs.every((x) => want.some((c) => Math.abs(x - c) < 0.0195)), '旋鈕都在標示位置上');
});

test('A350-1000 v46：顯示窗與指示條在面板與鍵帽前方，不會被蓋住', async () => {
  const depth = (list: number[][]) => list.map((p) => p[2] - FACE_Z);
  // 面板厚 2.0 mm、鍵帽再高 3.2 mm
  assert.ok(depth(await part('FCU_Display')).every((d) => d > 0.002 && d < 0.003));
  const bars = (await part('Annunciators')).filter((p) => Math.abs(p[0]) < 0.56);
  assert.equal(bars.length, 16);
  assert.ok(depth(bars).every((d) => d > 0.0052 && d < 0.006));
});

test('氣壓窗顯示遊戲大氣的海平面氣壓', () => {
  assert.equal(BARO_TEXT, '1013');
});
