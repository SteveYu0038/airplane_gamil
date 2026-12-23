import test from 'node:test';
import assert from 'node:assert/strict';
import { windbreakRows } from './windbreaks';
import { Species } from './vegetationRules';

const AREA = { minX: -4000, maxX: 4000, minZ: -3000, maxZ: 3000 };

test('防風林：成排、與東北季風垂直，只種在農田上，結果固定', () => {
  const rows = windbreakRows(AREA, (x) => x > 0);
  assert.ok(rows.length > 300, `${rows.length} 棵`);
  assert.deepEqual(rows, windbreakRows(AREA, (x) => x > 0));
  for (const t of rows) {
    assert.ok(t.x > 0 && t.x <= AREA.maxX && t.z >= AREA.minZ && t.z <= AREA.maxZ);
    assert.equal(t.species, Species.Casuarina);
    assert.ok(t.onGround && t.h >= 8.5 && t.h <= 13, `樹高 ${t.h}`);
  }
  // 最近的鄰樹應在西北—東南方向上（X、Z 同號），距離約為株距
  let along = 0;
  const sample = rows.slice(0, 200);
  for (const t of sample) {
    let best = Infinity;
    let dx = 0;
    let dz = 0;
    for (const o of rows) {
      const d = Math.hypot(o.x - t.x, o.z - t.z);
      if (o !== t && d < best) [best, dx, dz] = [d, o.x - t.x, o.z - t.z];
    }
    if (best < 12 && dx * dz > 0) along++;
  }
  assert.ok(along > sample.length * 0.9, `沿林帶方向 ${along}／${sample.length}`);
});

test('防風林：沒有農田時不產生', () => {
  assert.equal(windbreakRows(AREA, () => false).length, 0);
});
