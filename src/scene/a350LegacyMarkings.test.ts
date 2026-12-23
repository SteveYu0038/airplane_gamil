import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

const FILE = 'public/models/airbus_a350_1000.glb';

test('A350-1000 風扇螺旋標記貼在整流罩表面，沒有埋進去（v30）', async () => {
  const points = await readGlbPoints(FILE);
  for (const side of ['L', 'R']) {
    // 兩個節點同掛風扇樞軸，本地座標原點即轉軸；機鼻方向為 −Z
    const profile = points(`SLX_A350_Engine6_Spinner_${side}`)
      .filter((p) => p[2] < 0.05)
      .map((p) => ({ r: Math.hypot(p[0], p[1]), front: -p[2] }))
      .sort((a, b) => a.r - b.r);
    const frontAt = (r: number) => {
      const k = Math.max(1, profile.findIndex((q) => q.r >= r));
      const [a, b] = [profile[k - 1], profile[k]];
      return b.r - a.r < 1e-6 ? b.front : a.front + ((b.front - a.front) * (r - a.r)) / (b.r - a.r);
    };
    for (const p of points(`SLX_A350_SpinnerSpiral_${side}`)) {
      const lift = -p[2] - frontAt(Math.hypot(p[0], p[1]));
      assert.ok(lift > 0 && lift < 0.02, `${side} 螺旋標記離整流罩 ${(lift * 1000).toFixed(1)} mm`);
    }
  }
});

test('A350-1000 翼尖星標貼在小翼上，沒有懸空（v30）', async () => {
  const points = await readGlbPoints(FILE);
  for (const side of ['L', 'R']) {
    const winglet = points(`SLX_A350_Winglet_${side}`);
    for (const p of points(`SLX_A350_Winglet_Star_${side}`)) {
      const gap = Math.min(...winglet.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])));
      // 小翼沿翼展每圈相距約 0.25 m，貼在表面時離最近頂點不超過 0.14 m
      assert.ok(gap < 0.14, `${side} 星標離小翼 ${gap.toFixed(2)} m`);
    }
  }
});
