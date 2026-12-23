import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HEAP_BASE, HEAP_TILES, HEAP_VIEWS } from './cloudAtlas';
import { cellCloud, cloudHeaps, hash01, heapSunVisibility, tileFor, type Heap } from './cloudLayout';

const W = { cover: 0.75, baseM: 1500, towering: 0 };

test('雜湊為 0..1 且可重現', () => {
  for (let i = -50; i < 50; i++) {
    const h = hash01(i, i * 7, 3);
    assert.ok(h >= 0 && h < 1);
    assert.equal(h, hash01(i, i * 7, 3));
  }
});

test('雲量越大雲越多，雲量 0 沒有雲', () => {
  const count = (cover: number) => {
    let n = 0;
    for (let x = 0; x < 40; x++) for (let z = 0; z < 40; z++) if (cellCloud(x, z, { ...W, cover })) n++;
    return n;
  };
  assert.equal(count(0), 0);
  const a = count(0.15);
  const b = count(0.75);
  assert.ok(a > 0 && b > a * 3, `${a} / ${b}`);
  // 雲量增加時，原本有雲的格子仍然有雲（不會換位置）
  for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) if (cellCloud(x, z, { ...W, cover: 0.3 })) assert.ok(cellCloud(x, z, { ...W, cover: 0.6 }));
});

test('雲體的雲底對齊、不超出雲寬，雷雨時有高聳雲', () => {
  let tall = 0;
  let flat = 0;
  for (let x = 0; x < 30; x++)
    for (let z = 0; z < 30; z++) {
      const c = cellCloud(x, z, { cover: 0.85, baseM: 600, towering: 1 });
      if (!c) continue;
      if (c.heightM > 3500) tall++;
      else if (c.heightM < c.widthM * 0.6) flat++;
      const heaps = cloudHeaps(c);
      assert.ok(heaps.length >= 3 && heaps.length <= 12);
      for (const p of heaps) {
        const w = (p.size * HEAP_TILES[p.tile].width) / 2;
        const base = p.y - (0.5 - HEAP_BASE) * p.size;
        assert.ok(Math.abs(base - c.baseM) <= 21, `雲底高低差 ${base - c.baseM}`);
        assert.ok(Math.hypot(p.x - c.x, p.z - c.z) + w <= c.widthM * 0.75 + 1, '雲體超出雲的範圍');
        assert.ok(p.density > 0 && p.density <= 1);
      }
    }
  assert.ok(tall > 0, '雷雨時應有積雨雲');
  assert.ok(flat > tall, '多數是較扁的積雲');
});

test('雲成群出現：雲區內外的雲量差異明顯大於均勻分布', () => {
  // 12 km 見方的區塊內有雲格數的離散程度；均勻隨機時變異數約為 n·p·(1−p)
  const n = 6;
  const counts: number[] = [];
  for (let bx = 0; bx < 24; bx++)
    for (let bz = 0; bz < 24; bz++) {
      let k = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (cellCloud(bx * n + i, bz * n + j, { ...W, cover: 0.45 })) k++;
      counts.push(k);
    }
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  const variance = counts.reduce((a, b) => a + (b - mean) ** 2, 0) / counts.length;
  const p = mean / (n * n);
  assert.ok(variance > 2 * n * n * p * (1 - p), `變異數 ${variance.toFixed(1)}，均勻時 ${(n * n * p * (1 - p)).toFixed(1)}`);
});

test('雲體遮蔽：背向太陽的雲體較暗，單獨一塊不受影響', () => {
  const heap = (x: number): Heap => ({ x, y: 1500, z: 0, size: 800, tile: 2, mirror: false, density: 1, seed: 0 });
  const out: number[] = [];
  heapSunVisibility([heap(0), heap(600)], 0, 2, [0.95, 0.31, 0], out);
  assert.ok(out[0] < 0.85, `被遮住的一塊 ${out[0]}`);
  assert.equal(out[1], 1);
  const one: number[] = [];
  heapSunVisibility([heap(0)], 0, 1, [0, 1, 0], one);
  assert.equal(one[0], 1);
});

test('雲體貼圖版面與烘焙腳本一致', () => {
  const py = readFileSync(new URL('../../../tools/clouds/bake_cloud_heaps.py', import.meta.url), 'utf8');
  const rows = [...py.matchAll(/\('\w+', ([\d.]+), ([\d.]+), \d+, \d+\)/g)].map((m) => ({ width: Number(m[1]), height: Number(m[2]) }));
  assert.deepEqual(rows, HEAP_TILES);
  assert.equal(Number(py.match(/^BASE = ([\d.]+)/m)?.[1]), HEAP_BASE);
  assert.deepEqual(JSON.parse(py.match(/^VIEWS = (\[.*\])/m)![1]), [...HEAP_VIEWS]);
  assert.equal(tileFor(0.4, 0.2), 0);
  assert.ok(tileFor(1.2, 0.2) >= 4);
});
