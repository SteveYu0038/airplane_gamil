// 近景樹的細分剔除：該顯示的樹一棵都不能少
import test from 'node:test';
import assert from 'node:assert/strict';
import { NEAR_STEP_M, NEAR_TILES, nearTileHeights, nearTileMask, nearTileOf } from './nearTiles';

const CELL = 192;

test('近景細分：小塊編號涵蓋整個格子，邊界外的樹歸到最近的小塊', () => {
  assert.equal(nearTileOf(0, 0, CELL), 0);
  assert.equal(nearTileOf(CELL - 0.01, CELL - 0.01, CELL), NEAR_TILES * NEAR_TILES - 1);
  assert.equal(nearTileOf(-3, CELL + 3, CELL), (NEAR_TILES - 1) * NEAR_TILES);
});

test('近景細分：距離內的樹所在的小塊一定被選到，且載入面積明顯小於整格', () => {
  const rnd = (() => { let s = 7; return () => (s = (s * 48271) % 2147483647) / 2147483647; })();
  const reach = 200;
  let picked = 0;
  let whole = 0;
  for (let k = 0; k < 400; k++) {
    // 相機在格子附近、地面為陡坡
    const cam = [(rnd() - 0.5) * 900, rnd() * 300, (rnd() - 0.5) * 900];
    const n = 60;
    const x = Float32Array.from({ length: n }, () => rnd() * CELL);
    const z = Float32Array.from({ length: n }, () => rnd() * CELL);
    const y = x.map((v) => v * 1.4);
    const tile = (i: number) => nearTileOf(x[i], z[i], CELL);
    const mask = nearTileMask(cam[0], cam[1], cam[2], 0, 0, CELL, nearTileHeights(n, tile, y), reach + NEAR_STEP_M);
    let any = false;
    for (let i = 0; i < n; i++) {
      const inTile = ((mask >> tile(i)) & 1) === 1;
      // 相機再移動 NEAR_STEP_M 以內也不會缺樹
      if (Math.hypot(x[i] - cam[0], y[i] - cam[1], z[i] - cam[2]) < reach + NEAR_STEP_M) assert.ok(inTile, `第 ${i} 棵應顯示`);
      if (inTile) picked++;
      any ||= inTile;
    }
    if (any) whole += n;
  }
  assert.ok(picked < whole * 0.75, `細分後 ${picked} 棵、整格 ${whole} 棵`);
});

test('近景細分：沒有樹的格子與空的小塊不佔用緩衝', () => {
  const h = nearTileHeights(1, () => 4, Float32Array.of(10));
  assert.equal(nearTileMask(96, 10, 96, 0, 0, CELL, h, 500), 1 << 4);
  assert.equal(nearTileMask(96, 10, 96, 0, 0, CELL, nearTileHeights(0, () => 0, new Float32Array(0)), 500), 0);
});
