import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

type P = readonly number[];
const load = readGlbPoints('public/models/airbus_a350_1000.glb');
const part = async (name: string) => (await load)(`SLX_A350_Cockpit_${name}`) as P[];
const near = (points: P[], x: number, y: number, z: number, tol: number) =>
  points.some((p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) < tol);

test('A350-1000 v51：KCCU 的按鍵凸出面板（RMP 見 a350PedestalPanels.test.ts）', async () => {
  const points = await part('Pedestal');
  // KCCU 上表面 5.010 m、按鍵高 3.2 mm；字母鍵第一列左上角的截角頂點（版面見 kccu_v51.py LETTER_KEY）
  for (const left of [-0.28, 0.01]) {
    for (let i = 0; i < 10; i++) {
      const x = left + 0.0239 + i * 0.0247 - 0.0106 + 0.0009 + 0.0014;
      assert.ok(near(points, x, 5.0132, -(31.76 - 0.086 + 0.0101 - 0.0009), 0.0009), `KCCU ${left} 第 ${i + 1} 顆字母鍵沒有凸出`);
    }
  }
});

test('A350-1000 v51：KCCU 有軌跡球與皮革腕墊，兩塊配置相同', async () => {
  const points = await part('Pedestal');
  for (const left of [-0.28, 0.01]) {
    const ball = points.filter((p) => Math.hypot(p[0] - left - 0.15, p[2] + 31.557) < 0.02);
    assert.ok(Math.max(...ball.map((p) => p[1])) > 5.022, `KCCU ${left} 軌跡球沒有凸出`);
    const rest = points.filter((p) => Math.abs(p[0] - left - 0.135) < 0.121 && Math.abs(p[2] + 31.415) < 0.053);
    const top = Math.max(...rest.map((p) => p[1]));
    assert.ok(top > 5.018 && top < 5.026, `KCCU ${left} 腕墊頂面 ${top.toFixed(3)}`);
  }
});

test('A350-1000 v41：方向舵踏板立起，全行程不低於地板', async () => {
  // 踏板節點的原點在轉軸（世界座標高 4.48 m）；地板 4.45 m
  for (const side of ['L', 'R']) {
    const points = await part(`RudderPedal_${side}`);
    for (const deg of [-13, 0, 13]) {
      const a = (deg * Math.PI) / 180;
      const ys = points.map((p) => 4.48 + p[1] * Math.cos(a) - p[2] * Math.sin(a));
      assert.ok(Math.max(...ys) > 4.65, `${side} 踏板 ${deg}° 最高 ${Math.max(...ys).toFixed(3)}`);
      assert.ok(Math.min(...ys) > 4.455, `${side} 踏板 ${deg}° 最低 ${Math.min(...ys).toFixed(3)}`);
    }
    for (const x of side === 'L' ? [-0.62, 0.42] : [-0.42, 0.62]) {
      assert.ok(points.some((p) => Math.abs(p[0] - x) < 0.06 && p[1] > 0.22), `缺少 x ${x} 的踏板`);
    }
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
