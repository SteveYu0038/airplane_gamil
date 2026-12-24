import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

type P = readonly number[];
const load = readGlbPoints('public/models/airbus_a350_1000.glb');
const part = async (name: string) => (await load)(`SLX_A350_Cockpit_${name}`) as P[];
const near = (points: P[], x: number, y: number, z: number, tol: number) =>
  points.some((p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) < tol);

test('A350-1000 v40：KCCU 與 RMP 的按鍵凸出面板', async () => {
  const points = await part('Pedestal');
  // KCCU 上表面 5.010 m、按鍵高 3 mm；字母鍵第一列左上角的截角頂點（版面見 cockpit_textures_v05 draw_keys）
  for (const left of [-0.28, 0.01]) {
    for (let i = 0; i < 10; i++) {
      const x = left + 0.012 + i * 0.0245 + 0.0007 + 0.0016;
      assert.ok(near(points, x, 5.013, -(31.76 - 0.16 - 0.0007), 0.0009), `KCCU ${left} 第 ${i + 1} 顆字母鍵沒有凸出`);
    }
  }
  // RMP 旋鈕內圈頂面高於中央台 2.8 cm 以上
  for (const x of [-0.215, -0.075, 0.075, 0.215]) {
    const top = Math.max(...points.filter((p) => Math.hypot(p[0] - x, p[2] + 32.355) < 0.02).map((p) => p[1]));
    assert.ok(top > 5.006 && top < 5.015, `RMP 旋鈕 x ${x} 頂面 ${top.toFixed(3)}`);
  }
});

test('A350-1000 v40：方向舵踏板立起，且不低於地板', async () => {
  const points = await part('RudderPedals');
  const ys = points.map((p) => p[1]);
  assert.ok(Math.max(...ys) > 4.7, `踏板最高 ${Math.max(...ys).toFixed(3)}`);
  assert.ok(Math.min(...ys) > 4.445, `踏板最低 ${Math.min(...ys).toFixed(3)}`);
  for (const x of [-0.62, -0.42, 0.42, 0.62]) {
    assert.ok(points.some((p) => Math.abs(p[0] - x) < 0.06 && p[1] > 4.7), `缺少 x ${x} 的踏板`);
  }
});

test('A350-1000 v40：左右側台都有文件盤、麥克風與耳機，且高於側台表面', async () => {
  const points = await part('SideConsoles');
  for (const side of [-1, 1]) {
    for (const [name, x, y, r, height] of [['文件盤', 1.17, 31.86, 0.2, 0.008], ['手持麥克風', 1.46, 32.12, 0.05, 0.03],
      ['耳機', 1.74, 32.2, 0.13, 0.06]] as const) {
      const top = Math.max(...points.filter((p) => Math.hypot(p[0] - side * x, p[2] + y) < r).map((p) => p[1]));
      assert.ok(top > 4.955 + height && top < 5.06, `${side < 0 ? '左' : '右'}側${name}頂面 ${top.toFixed(3)}`);
    }
  }
});
