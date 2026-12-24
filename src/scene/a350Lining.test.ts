import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 座艙內壁飾板（v49）。模型座標：機頭朝 −Z、上為 +Y；側牆後段 |x| 約 2.6
const shell = readGlbPoints('public/models/airbus_a350_1000.glb').then((points) => points('SLX_A350_Cockpit_Shell'));

test('A350-1000 v49：側窗之間的接縫從側牆下段連到天花板，左右都有', async () => {
  const points = await shell;
  for (const side of [-1, 1]) {
    const seam = points.filter((p) => p[0] * side > 0.6 && Math.abs(p[2] + 31.32) < 0.0125);
    // 上段內壁傾斜，接縫的縱向座標會偏離約 1 cm。每 25 cm 高度都有接縫頂點，中間不斷開
    for (let y = 4.55; y < 6.5; y += 0.25) {
      assert.ok(seam.some((p) => p[1] >= y && p[1] < y + 0.25), `${side < 0 ? '左' : '右'}側高度 ${y.toFixed(2)} 沒有接縫`);
    }
  }
});

test('A350-1000 v49：兩側後段側牆有文件袋，突出牆面不超過 6 cm', async () => {
  const points = await shell;
  for (const side of [-1, 1]) {
    const near = points.filter((p) => p[0] * side > 2.4 && Math.abs(p[2] + 30.8) < 0.19 && p[1] > 4.72 && p[1] < 4.84);
    const xs = near.map((p) => p[0] * side);
    assert.ok(near.length > 20, `文件袋頂點 ${near.length}`);
    const depth = Math.max(...xs) - Math.min(...xs);
    assert.ok(depth > 0.025 && depth < 0.08, `突出 ${depth.toFixed(3)}`);
  }
});
