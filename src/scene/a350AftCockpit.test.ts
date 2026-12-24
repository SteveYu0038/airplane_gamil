import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 座艙後段（v48）。模型座標：機頭朝 −Z、上為 +Y；地板 y 4.45、後艙壁表面 z −30.055
const load = readGlbPoints('public/models/airbus_a350_1000.glb');
const FLOOR = 4.45;
const BULK = -30.055;

test('A350-1000 v48：後艙壁底緣有踢腳板接到地板，不會透出外景', async () => {
  const points = (await load)('SLX_A350_Cockpit_Floor_Walls');
  const strip = points.filter((p) => p[2] < BULK && p[2] > BULK - 0.02);
  for (const x of [-2.6, -0.47, 0.47, 2.6]) {
    const near = strip.filter((p) => Math.abs(p[0] - x) < 0.09).map((p) => p[1]);
    assert.ok(Math.min(...near) <= FLOOR, `x ${x} 底緣 ${Math.min(...near).toFixed(3)} 高於地板`);
    assert.ok(near.some((y) => y > 4.53 && y < 4.57), `x ${x} 踢腳板沒有蓋過後艙壁底緣 4.52`);
  }
});

test('A350-1000 v48：側桿護套圍繞側桿，內徑大於桿身', async () => {
  const points = (await load)('SLX_A350_Cockpit_SideConsoles');
  for (const x of [-1, 1]) {
    const boot = points.filter((p) => Math.hypot(p[0] - x, p[2] + 32.3) < 0.0635 && p[1] > 4.965);
    assert.ok(boot.length > 150, `護套頂點 ${boot.length}`);
    assert.ok(Math.min(...boot.map((p) => Math.hypot(p[0] - x, p[2] + 32.3))) > 0.044);
    assert.ok(Math.max(...boot.map((p) => p[1])) < 4.995);
  }
});

test('A350-1000 v48：肩帶連續貼著椅背，沒有陷入縫線的鋸齒', async () => {
  const points = (await load)('SLX_A350_Cockpit_Seat_L');
  // 椅背後傾 12 度：換算成沿椅背向上 t、離椅背 n 的座標
  const c = Math.cos((12 * Math.PI) / 180);
  const s = Math.sin((12 * Math.PI) / 180);
  const lane = points
    .map((p) => ({ x: p[0] + 0.52, t: -(-p[2] - 31.745) * s + (p[1] - 5.32) * c, n: (-p[2] - 31.745) * c + (p[1] - 5.32) * s }))
    .filter((q) => Math.abs(q.x - 0.06) < 0.03 && q.t > -0.12 && q.t < 0.28 && q.n > 0.04);
  const bins = Array.from({ length: 20 }, (_, i) => {
    const here = lane.filter((q) => Math.abs(q.t - (-0.11 + 0.02 * i)) < 0.011).map((q) => q.n);
    return Math.max(...here);
  });
  for (let i = 1; i < bins.length; i++) {
    assert.ok(Number.isFinite(bins[i]) && Math.abs(bins[i] - bins[i - 1]) < 0.009, `第 ${i} 段高度差 ${(bins[i] - bins[i - 1]).toFixed(4)}`);
  }
});
