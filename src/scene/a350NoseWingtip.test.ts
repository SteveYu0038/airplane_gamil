import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints, type Point } from './glbTestPoints';

const FILE = 'public/models/airbus_a350_1000.glb';

test('A350-1000 機鼻為圓鈍外形，不是尖錐（v28）', async () => {
  const fuselage = (await readGlbPoints(FILE))('SLX_A350_Fuselage');
  const tip = Math.min(...fuselage.map((p) => p[2]));
  const height = (from: number, to: number) => {
    const ys = fuselage.filter((p) => p[2] >= tip + from && p[2] <= tip + to).map((p) => p[1]);
    assert.ok(ys.length > 0, `距鼻尖 ${from}～${to} m 有頂點`);
    return Math.max(...ys) - Math.min(...ys);
  };
  // v27 在離鼻尖 0.5 m 處只有約 1.0 m 高
  assert.ok(height(0, 0.5) > 1.2, `前端 0.5 m 內高度 ${height(0, 0.5).toFixed(2)} m`);
  const tipY = fuselage.filter((p) => p[2] < tip + 0.005).map((p) => p[1]);
  assert.ok(Math.max(...tipY) < 3.75, `鼻尖高度 ${Math.max(...tipY).toFixed(2)} m`);
});

test('A350-1000 小翼根部與機翼翼尖同高同厚，航行燈貼著前緣（v28）', async () => {
  const points = await readGlbPoints(FILE);
  for (const side of ['L', 'R']) {
    const wing = points(`SLX_A350_Wing_${side}`);
    const winglet = points(`SLX_A350_Winglet_${side}`);
    const span = Math.max(...wing.map((p) => Math.abs(p[0])));
    const range = (pts: Point[]) => {
      const ys = pts.filter((p) => Math.abs(Math.abs(p[0]) - span) < 0.003).map((p) => p[1]);
      return [Math.min(...ys), Math.max(...ys)];
    };
    const [a, b] = [range(wing), range(winglet)];
    assert.ok(Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01, `${side} 接合處上下緣 ${a} ／ ${b}`);

    for (const light of ['NavLens', 'StrobeLight']) {
      const lens = points(`SLX_A350_${light}_${side}`);
      const center = [0, 1, 2].map((k) => lens.reduce((sum, p) => sum + p[k], 0) / lens.length);
      const gap = Math.min(...winglet.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])));
      assert.ok(gap < 0.12, `${light}_${side} 離小翼 ${gap.toFixed(2)} m`);
    }
  }
});
