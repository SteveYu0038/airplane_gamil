import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints, type Point } from './glbTestPoints';

// 曲面加密（v37）。模型座標：機頭朝 −Z、上為 +Y，左側在 −X
const model = readGlbPoints('public/models/airbus_a350_1000.glb');
const distinct = (list: Point[]) => new Set(list.map((p) => p.map((c) => c.toFixed(3)).join(','))).size;

test('垂直尾翼前緣半公尺內至少 9 點，近看不成折面', async () => {
  const points = (await model)('SLX_A350_Vertical_Tail');
  const foot = points.filter((p) => Math.abs(p[1] - 8.58) < 0.02);
  const nose = Math.min(...foot.map((p) => p[2]));
  const near = distinct(foot.filter((p) => p[2] < nose + 0.5));
  assert.ok(near >= 9, `前緣 ${near} 點`);
});

test('水平尾翼剖面每圈至少 45 點（v36 為 31 點），左右相同', async () => {
  const read = await model;
  // v61 起前緣金屬蒙皮是獨立零件，剖面要合併計算
  const count = (side: 'L' | 'R') =>
    distinct(
      ['', '_Edge']
        .flatMap((part) => read(`SLX_A350_Horizontal_Tail_${side}${part}`))
        .filter((p) => Math.abs(Math.abs(p[0]) - 3.06) < 0.01)
    );
  assert.ok(count('L') >= 45, `左 ${count('L')} 點`);
  assert.equal(count('L'), count('R'));
});

test('垂直尾翼左右對稱（v37 以前左厚右薄，中線偏 4 cm）', async () => {
  const x = (await model)('SLX_A350_Vertical_Tail').map((p) => p[0]);
  const [left, right] = [-Math.min(...x), Math.max(...x)];
  assert.ok(Math.abs(left - right) < 0.002, `左 ${left.toFixed(3)}、右 ${right.toFixed(3)} m`);
});
