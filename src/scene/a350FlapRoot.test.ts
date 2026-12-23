import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 襟翼內側端（v39）。機翼與整流罩座標：機頭朝 −Z、上為 +Y，左側在 −X；襟翼為鉸鏈本地座標
const model = readGlbPoints('public/models/airbus_a350_1000.glb');

test('機身旁的固定機翼不含襟翼後緣，放襟翼後不會留下懸空的尖片', async () => {
  const read = await model;
  for (const side of ['L', 'R']) {
    const root = read(`SLX_A350_Wing_${side}`).filter((p) => Math.abs(p[0]) < 3.2);
    assert.ok(root.length > 0);
    const aft = Math.max(...root.map((p) => p[2]));
    assert.ok(aft < 2.1, `${side} 側翼根後端在 z=${aft.toFixed(2)} m（v38 為 5.7 m）`);
  }
});

test('內側襟翼與下垂面板延伸到機身，左右相同', async () => {
  const read = await model;
  for (const [name, min] of [['Flap_In', 9.2], ['DroopPanel', 4.2]] as const) {
    const [l, r] = ['L', 'R'].map((side) => {
      const x = read(`SLX_A350_${name}_${side}`).map((p) => p[0]);
      return Math.max(...x) - Math.min(...x);
    });
    assert.ok(l > min, `${name} 展向 ${l.toFixed(2)} m`);
    assert.ok(Math.abs(l - r) < 0.01, `${name} 左 ${l.toFixed(3)}、右 ${r.toFixed(3)} m`);
  }
});
