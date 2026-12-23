import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTreeModels, FOLIAGE_MEAN, MODEL_COUNT, SPECIES_MODELS } from './treeModels';

test('樹木模型：數量與樹種對照一致，每個模型都有樹種使用', () => {
  const models = buildTreeModels();
  assert.equal(models.length, MODEL_COUNT);
  const used = Object.values(SPECIES_MODELS).flat().sort((a, b) => a - b);
  assert.deepEqual(used, Array.from({ length: MODEL_COUNT }, (_, i) => i));
  assert.ok(FOLIAGE_MEAN > 0 && FOLIAGE_MEAN < 1);
});

test('樹木模型：面數、尺寸與貼圖座標在合理範圍，樹根在地面', () => {
  for (const [i, m] of buildTreeModels().entries()) {
    const g = m.geometry;
    const tris = (g.index?.count ?? 0) / 3;
    assert.ok(tris >= 60 && tris <= 520, `模型 ${i}：${tris} 面`);
    const pos = g.getAttribute('position');
    let minY = Infinity;
    let maxY = -Infinity;
    for (let k = 0; k < pos.count; k++) {
      assert.ok(Number.isFinite(pos.getX(k)) && Number.isFinite(pos.getY(k)) && Number.isFinite(pos.getZ(k)));
      minY = Math.min(minY, pos.getY(k));
      maxY = Math.max(maxY, pos.getY(k));
    }
    assert.ok(minY > -1.5 && minY <= 0.3, `模型 ${i} 最低點 ${minY}`);
    assert.ok(maxY <= m.height * 1.05 && m.crownY > 0 && m.crownY < m.height, `模型 ${i} 高度`);
    const uv = g.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) assert.ok(uv.getX(k) >= 0 && uv.getX(k) <= 1 && uv.getY(k) >= 0 && uv.getY(k) <= 1);
    // 法線為單位向量
    const n = g.getAttribute('normal');
    for (let k = 0; k < n.count; k++) assert.ok(Math.abs(Math.hypot(n.getX(k), n.getY(k), n.getZ(k)) - 1) < 1e-3);
  }
});

test('樹木模型：每次產生的結果相同', () => {
  const a = buildTreeModels();
  const b = buildTreeModels();
  a.forEach((m, i) => assert.deepEqual(m.geometry.getAttribute('position').array, b[i].geometry.getAttribute('position').array));
});
