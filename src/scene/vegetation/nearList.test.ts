import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { fillNear, NEAR_STEP_M, NearList, type TreeCell } from './nearList';

const CELL = 192;
const cell = (n: number, seed: number): TreeCell => {
  const r = (k: number) => {
    const v = Math.sin(k * 127.1 + seed * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const of = (f: (i: number) => number, k = 1) => Float32Array.from({ length: n * k }, (_, i) => f(i));
  return { n, px: of((i) => r(i) * CELL), py: of((i) => r(i + 0.3) * 90), pz: of((i) => r(i + 0.6) * CELL), scale: of(() => 1), aux: of((i) => i, 4), model: Uint8Array.from({ length: n }, (_, i) => i % 2) };
};
const lists = (cap = 4096) => [0, 1].map(() => new NearList(new THREE.BufferGeometry(), cap));
const total = (l: readonly NearList[]) => l.reduce((s, q) => s + q.count, 0);

test('只放入範圍內的樹，相機再移動一步以內也不會缺樹', () => {
  const c = cell(500, 1);
  const nearM = 120;
  for (const cam of [{ x: 20, y: 30, z: 40 }, { x: -60, y: 100, z: 90 }, { x: 96, y: 5, z: 96 }]) {
    const l = lists();
    fillNear(l, [c], cam, nearM + NEAR_STEP_M);
    const kept = new Set<number>();
    for (const q of l) for (let k = 0; k < q.count; k++) kept.add((q.geo.getAttribute('iAux').array[k * 4] as number) / 4);
    for (let i = 0; i < c.n; i++) {
      const at = (dx: number) => Math.hypot(c.px[i] - cam.x - dx, c.py[i] - cam.y, c.pz[i] - cam.z);
      if (at(NEAR_STEP_M) < nearM || at(-NEAR_STEP_M) < nearM) assert.ok(kept.has(i), `第 ${i} 棵應在近景清單`);
      if (at(0) > nearM + NEAR_STEP_M) assert.ok(!kept.has(i), `第 ${i} 棵不應在近景清單`);
    }
  }
});

test('實例數等於放入的棵數，沒有空位；重新挑選會取代先前內容', () => {
  const l = lists();
  const cells = [cell(300, 2), cell(200, 3)];
  fillNear(l, cells, { x: 0, y: 0, z: 0 }, 1e4);
  assert.equal(total(l), 500);
  assert.deepEqual(l.map((q) => q.geo.instanceCount), [250, 250]);
  fillNear(l, [], { x: 0, y: 0, z: 0 }, 1e4);
  assert.deepEqual(l.map((q) => q.geo.instanceCount), [0, 0]);
});

test('緩衝已滿時略過多出的樹', () => {
  const l = lists(64);
  fillNear(l, [cell(500, 4)], { x: 0, y: 0, z: 0 }, 1e4);
  assert.deepEqual(l.map((q) => q.count), [64, 64]);
});
