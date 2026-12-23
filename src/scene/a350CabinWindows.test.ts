import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints, type Point } from './glbTestPoints';

// 客艙窗（v36）。模型座標：機頭朝 −Z、上為 +Y，左側在 −X
const model = readGlbPoints('public/models/airbus_a350_1000.glb');

/** 等截面段落（機身座標 1～13.8 m）左側、窗高附近的頂點，依高度排序。 */
const midLeft = (points: Point[]) =>
  points.filter((p) => p[0] < 0 && -p[2] > 1 && -p[2] < 13.8 && p[1] > 5.2 && p[1] < 6.4).sort((a, b) => a[1] - b[1]);

test('客艙窗與窗框貼合機身弧面，離面不超過 12 mm', async () => {
  const read = await model;
  const skin = midLeft(read('SLX_A350_Fuselage'));
  const skinX = (h: number) => {
    const i = Math.max(1, skin.findIndex((p) => p[1] >= h));
    const [a, b] = [skin[i - 1], skin[i]];
    return b[1] === a[1] ? a[0] : a[0] + ((b[0] - a[0]) * (h - a[1])) / (b[1] - a[1]);
  };
  for (const [name, limit] of [['SLX_A350_Cabin_Windows', 0.006], ['SLX_A350_Window_Bezels', 0.012]] as const) {
    const lift = midLeft(read(name)).map((p) => skinX(p[1]) - p[0]);
    assert.ok(lift.length > 200, `${name} 取樣 ${lift.length} 點`);
    assert.ok(Math.min(...lift) > 0.0005 && Math.max(...lift) < limit, `${name} 離面 ${Math.min(...lift)}～${Math.max(...lift)}`);
  }
});

test('每片客艙窗有 24 個邊點', async () => {
  const glass = midLeft((await model)('SLX_A350_Cabin_Windows')).sort((a, b) => a[2] - b[2]);
  const panes: Point[][] = [];
  for (const p of glass) {
    const last = panes.at(-1);
    if (last && p[2] - last.at(-1)![2] < 0.1) last.push(p);
    else panes.push([p]);
  }
  assert.ok(panes.length > 10, `窗數 ${panes.length}`);
  for (const pane of panes) assert.ok(new Set(pane.map((p) => `${p[1].toFixed(3)},${p[2].toFixed(3)}`)).size >= 24);
});
