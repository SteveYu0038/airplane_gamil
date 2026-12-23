import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTreeModels, FOLIAGE_COLS, FOLIAGE_MEAN, FOLIAGE_ROWS, FOLIAGE_TILE_PX, MODEL_COUNT, SPECIES_MODELS, TILE } from './treeModels';
import { SPECIES_COUNT, SPECIES_NAMES, Species } from './vegetationRules';

test('樹木模型：數量與樹種對照一致，每個模型都有樹種使用', () => {
  const models = buildTreeModels();
  assert.equal(models.length, MODEL_COUNT);
  assert.equal(Object.keys(SPECIES_MODELS).length, SPECIES_COUNT);
  assert.equal(SPECIES_NAMES.length, SPECIES_COUNT);
  // 松形造型由高海拔針葉樹與低海拔的松共用
  const used = [...new Set(Object.values(SPECIES_MODELS).flat())].sort((a, b) => a - b);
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

/** WebP（VP8X）標頭中的畫布尺寸 */
function webpSize(path: string): [number, number] {
  const b = readFileSync(path);
  assert.equal(b.toString('ascii', 12, 16), 'VP8X');
  return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
}

test('枝葉貼圖：尺寸與程式的格數一致', () => {
  assert.equal(Object.keys(TILE).length, FOLIAGE_COLS * FOLIAGE_ROWS);
  assert.deepEqual(webpSize('public/textures/foliage_v02.webp'), [FOLIAGE_COLS * FOLIAGE_TILE_PX, FOLIAGE_ROWS * FOLIAGE_TILE_PX]);
});

test('海岸樹種的造型：木麻黃 8.6～13 m、狹長；風剪樹的樹冠偏向 +X；林投低矮', () => {
  const models = buildTreeModels();
  const cas = models[SPECIES_MODELS[Species.Casuarina][0]];
  assert.ok(cas.height > 9 && cas.height < 13 && cas.width < cas.height * 0.62, `木麻黃 ${cas.height}×${cas.width}`);
  const wind = models[SPECIES_MODELS[Species.CasuarinaWind][0]];
  const pos = wind.geometry.getAttribute('position');
  let sx = 0;
  let sz = 0;
  for (let i = 0; i < pos.count; i++) {
    sx += pos.getX(i);
    sz += pos.getZ(i);
  }
  assert.ok(sx / pos.count > 1 && Math.abs(sz / pos.count) < 0.4, `樹冠重心 ${sx / pos.count}, ${sz / pos.count}`);
  const pan = models[SPECIES_MODELS[Species.Pandanus][0]];
  assert.ok(pan.height > 2 && pan.height < 3.6, `林投 ${pan.height}`);
});
