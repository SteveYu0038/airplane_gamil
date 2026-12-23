import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints, type Point } from './glbTestPoints';

// 機身文字網格（v35）。模型座標：機頭朝 −Z、上為 +Y，左側在 −X；下方 y 為離機身原點往機頭的距離
const model = readGlbPoints('public/models/airbus_a350_1000.glb');
const range = (list: number[]) => [Math.min(...list), Math.max(...list)];

/** 指定側、指定前後範圍內的文字頂點。 */
const pick = (points: Point[], side: -1 | 1, y0: number, y1: number, h0 = 0, h1 = 10) =>
  points.filter((p) => Math.sign(p[0]) === side && -p[2] > y0 && -p[2] < y1 && p[1] > h0 && p[1] < h1);

test('機身兩側都有完整的文字，前後與上下範圍和塗裝配置相同', async () => {
  const points = (await model)('SLX_A350_Fuselage_Lettering');
  // 末欄為高度容差：文字沿固定圓周角排列，機鼻收窄處會隨弧面降低
  const lines: [string, number, number, number, number, number][] = [
    ['MORNINGSTAR', 14.85, 21.5, 6.36, 7.2, 0.08],
    ['晨星航空', 26.55, 29.1, 6.3, 6.9, 0.3],
    ['1000', -21.6, -18.7, 4.45, 5.5, 0.08],
    ['B-35010', -25.75, -23.8, 6.2, 6.56, 0.08],
    ['A350-1000', 21.7, 23.95, 4.94, 5.13, 0.08],
  ];
  for (const side of [-1, 1] as const) {
    for (const [name, y0, y1, h0, h1, tol] of lines) {
      const part = pick(points, side, y0 - 0.02, y1 + 0.02, h0 - 0.4, h1 + 0.4);
      const [a, b] = range(part.map((p) => -p[2]));
      assert.ok(Math.abs(a - y0) < 0.03 && Math.abs(b - y1) < 0.03, `${name} 前後 ${a.toFixed(2)}～${b.toFixed(2)}`);
      const [lo, hi] = range(part.map((p) => p[1]));
      assert.ok(Math.abs(lo - h0) < tol && Math.abs(hi - h1) < tol, `${name} 上下 ${lo.toFixed(2)}～${hi.toFixed(2)}`);
    }
  }
});

test('兩側文字都由左往右讀：星標在字尾，左側偏機尾、右側偏機頭', async () => {
  const points = (await model)('SLX_A350_Fuselage_Lettering');
  assert.ok(pick(points, -1, 13.3, 14.2, 6.9, 7.7).length >= 9, '左側星標');
  assert.ok(pick(points, 1, 22.2, 23.05, 6.9, 7.7).length >= 9, '右側星標');
  assert.equal(pick(points, 1, 13.3, 14.2).length + pick(points, -1, 22.2, 23.05, 6.9, 7.7).length, 0);
});

test('遠距貼片涵蓋兩側全部文字，與文字網格的前後範圍一致', async () => {
  const read = await model;
  const [text, far] = [read('SLX_A350_Fuselage_Lettering'), read('SLX_A350_Fuselage_LetteringFar')];
  for (const side of [-1, 1] as const) {
    for (const [y0, y1] of [[14.8, 21.6], [26.4, 29.3], [-21.8, -18.6], [-25.9, -23.7]]) {
      const [a, b] = [text, far].map((list) => range(pick(list, side, y0, y1, 4.3, 7.3).map((p) => -p[2])));
      assert.ok(Math.abs(a[0] - b[0]) < 0.12 && Math.abs(a[1] - b[1]) < 0.12, `${side} ${a} ／ ${b}`);
    }
  }
});
