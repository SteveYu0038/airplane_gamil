import test from 'node:test';
import assert from 'node:assert/strict';
import { cellCloud, cloudPuffs, hash01 } from './cloudLayout';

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

test('雲團不低於雲底、不超出雲寬，雷雨時有高聳雲', () => {
  let tall = 0;
  for (let x = 0; x < 30; x++)
    for (let z = 0; z < 30; z++) {
      const c = cellCloud(x, z, { cover: 0.85, baseM: 600, towering: 1 });
      if (!c) continue;
      if (c.heightM > 3500) tall++;
      for (const p of cloudPuffs(c)) {
        assert.ok(p.y >= c.baseM, '雲團中心不低於雲底');
        assert.ok(Math.hypot(p.x - c.x, p.z - c.z) <= c.widthM * 0.5 + 1);
        assert.ok(p.r >= 60);
      }
    }
  assert.ok(tall > 0, '雷雨時應有積雨雲');
});
