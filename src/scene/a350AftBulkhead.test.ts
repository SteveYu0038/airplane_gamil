import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 後艙壁與座艙門（v53）。模型座標：機頭朝 −Z、上為 +Y，機長在 −X；後艙壁朝機頭的一面在 z ≈ −30.05
const load = readGlbPoints(process.env.A350_GLB ?? 'public/models/airbus_a350_1000.glb');
const wall = load.then((part) => part('SLX_A350_Cockpit_Floor_Walls')).then((points) => points.filter((p) => p[2] < -30.03 && p[2] > -30.13));

test('A350-1000 v53：側牆飾條接續到後艙壁，遇到櫃子、艙門與檢修面板才中斷', async () => {
  const rail = (await wall).filter((p) => Math.abs(p[1] - 5.262) < 0.0075 && p[2] < -30.05);
  for (const [x0, x1] of [[-2.65, -1.74], [1.12, 1.29], [2.19, 2.64]]) {
    const xs = rail.map((p) => p[0]).filter((x) => x > x0 - 0.05 && x < x1 + 0.05).sort((a, b) => a - b);
    assert.ok(xs.length > 8, `x ${x0}～${x1} 飾條頂點 ${xs.length}`);
    for (let k = 1; k < xs.length; k += 1) assert.ok(xs[k] - xs[k - 1] < 0.14, `x ${xs[k - 1]}～${xs[k]} 飾條中斷`);
  }
});

test('A350-1000 v53：座艙門踢板與十張標示牌貼在表面外側', async () => {
  const points = await wall;
  const at = (x: number, y: number) => points.filter((p) => Math.abs(p[0] - x) < 0.0012 && Math.abs(p[1] - y) < 0.0012);
  for (const x of [-0.3, 0.3]) for (const y of [4.487, 4.603]) assert.ok(at(x, y).length >= 2, `踢板角 ${x}, ${y}`);
  const spots = [[-1.42, 6.045], [-0.9, 6.045], [-1.42, 5.605], [-0.9, 5.605], [-1.42, 5.165], [-0.9, 5.165], [1.36, 5.385], [1.36, 5.775], [1.86, 5.715], [0, 5.45]];
  for (const [x, y] of spots) {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      assert.ok(at(x + sx * 0.055, y + sy * 0.00875).length >= 1, `標示牌 ${x}, ${y} 缺角`);
    }
  }
});
