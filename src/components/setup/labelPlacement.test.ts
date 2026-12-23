import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeLabels } from './labelPlacement';

test('地圖標籤：周圍沒有其他機場時放右側，靠近右緣時改放左側', () => {
  assert.deepEqual(placeLabels([{ x: 50, y: 50, text: '花蓮' }], 300), ['right']);
  assert.deepEqual(placeLabels([{ x: 290, y: 50, text: '花蓮' }], 300), ['left']);
});

test('地圖標籤：金門、主機場、松山相鄰時互不重疊', () => {
  const sides = placeLabels(
    [
      { x: 234, y: 111, text: '主機場' },
      { x: 271, y: 112, text: '松山' },
      { x: 148, y: 101, text: '金門' },
    ],
    330
  );
  assert.equal(sides[1], 'right');
  // 主機場右側被松山圓點擋住，只能放左側；金門的右側便讓出來
  assert.equal(sides[0], 'left');
  assert.equal(sides[2], 'left');
});
