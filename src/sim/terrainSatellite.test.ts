import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { WorldLayout } from './terrainData';

// Q4 衛星地表色彩（world_layout_v07）：資料版面與檔案一致性
const base = new URL('../../public/world/', import.meta.url);
const layout = JSON.parse(readFileSync(new URL('world_layout_v10.json', base), 'utf8')) as WorldLayout;
const sat = layout.terrain!.satellite!;
const tiles = layout.terrain!.tiles;

/** 讀 WebP 檔頭的寬高（VP8 有損格式） */
function webpSize(file: string): [number, number] {
  const b = readFileSync(new URL(sat.path + file, base));
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.toString('ascii', 8, 12), 'WEBP');
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (chunk === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  throw new Error(`未預期的 WebP 格式 ${chunk}`);
}

test('衛星影像：總覽範圍等於分塊網格外框', () => {
  assert.equal(sat.overview.min_x, tiles.origin_x);
  assert.equal(sat.overview.min_z, tiles.origin_z);
  assert.equal(sat.overview.max_x, tiles.origin_x + tiles.tile_cols * tiles.tile_size_m);
  assert.equal(sat.overview.max_z, tiles.origin_z + tiles.tile_rows * tiles.tile_size_m);
  const [w, h] = webpSize(sat.overview.file);
  // 像素長寬比與範圍一致（誤差 1 像素內）
  assert.ok(Math.abs(w / h - (sat.overview.max_x - sat.overview.min_x) / (sat.overview.max_z - sat.overview.min_z)) < 2 / h);
});

test('衛星影像：每張分塊影像都對應有地形資料的分塊，尺寸為 tile_px²', () => {
  const available = new Set(tiles.available);
  assert.ok(sat.tiles.length >= 100, `分塊影像 ${sat.tiles.length} 張`);
  let bytes = 0;
  for (const key of sat.tiles) {
    assert.ok(available.has(key), `分塊 ${key} 不在 available`);
    assert.deepEqual(webpSize(`t_${key}.webp`), [sat.tile_px, sat.tile_px], key);
    bytes += statSync(new URL(`${sat.path}t_${key}.webp`, base)).size;
  }
  // 單張平均不超過 256 KiB（延後載入；近景同時約 6～9 張）
  assert.ok(bytes / sat.tiles.length < 256 * 1024, `平均 ${(bytes / sat.tiles.length / 1024).toFixed(0)} KiB`);
});

test('衛星影像：金門、澎湖區域影像範圍與區域網格一致，虛構主題島不使用影像', () => {
  const ids = sat.regions.map((r) => r.id).sort();
  assert.deepEqual(ids, ['kinmen', 'penghu']);
  for (const r of sat.regions) {
    const info = layout.regions!.find((g) => g.id === r.id)!;
    const g = info.grid;
    assert.equal(r.min_x, g.origin_x);
    assert.equal(r.min_z, g.origin_z);
    assert.equal(r.max_x, g.origin_x + (g.cols - 1) * g.spacing_m);
    assert.equal(r.max_z, g.origin_z + (g.rows - 1) * g.spacing_m);
    assert.ok(existsSync(new URL(sat.path + r.file, base)), r.file);
  }
  assert.match(sat.attribution, /Contains modified Copernicus Sentinel data \(2021\)/);
});
