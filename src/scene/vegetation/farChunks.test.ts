import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FarTreeChunks, type FarCell } from './farChunks';

function base(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Array(12).fill(0), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** 一格 n 棵，rank 平均分布在 0～1 */
function cell(cx: number, cz: number, n: number, dist = 100): FarCell {
  const f = (fn: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => fn(i));
  return { cx, cz, dist, n, px: f((i) => cx * 192 + i), py: f(() => 10), pz: f((i) => cz * 192 + i), scale: f(() => 1), aux: new Float32Array(n * 4).fill(2), rank: f((i) => i / n) };
}
const meshes = (f: FarTreeChunks) => f.group.children as THREE.Mesh<THREE.InstancedBufferGeometry>[];

test('遠景樹分塊：同一塊共用網格，依保留比例放入，邊界球涵蓋所有樹', () => {
  const f = new FarTreeChunks(base(), new THREE.MeshBasicMaterial(), 1);
  const a = cell(0, 0, 100);
  f.set(a, 1);
  f.set(cell(3, 3, 100), 0.5);
  f.set(cell(4, 0, 100), 1);
  assert.equal(f.pending, 2);
  f.flush(Infinity);
  assert.equal(f.pending, 0);
  assert.equal(meshes(f).length, 2, '(0,0) 與 (3,3) 同一塊，(4,0) 另一塊');
  assert.equal(f.count, 250);
  const geo = meshes(f)[0].geometry;
  const pos = geo.getAttribute('iPos');
  const v = new THREE.Vector3();
  for (let i = 0; i < geo.instanceCount; i++) assert.ok(geo.boundingSphere!.containsPoint(v.fromBufferAttribute(pos, i)));
  // 改變保留比例後重寫；移除全部格子後網格也移除
  f.set(a, 0.25);
  f.flush(Infinity);
  assert.equal(f.count, 175);
  f.clear();
  assert.equal(meshes(f).length, 0);
  assert.equal(f.count, 0);
});

test('遠景樹分塊：每幀只重建有限的分塊，近的優先；其餘留到下一幀', () => {
  const f = new FarTreeChunks(base(), new THREE.MeshBasicMaterial(), 1);
  const far = cell(40, 0, 50, 3000);
  const near = cell(0, 0, 50, 200);
  f.set(far, 1);
  f.set(near, 1);
  f.flush(-1);
  assert.equal(f.pending, 1);
  assert.equal(meshes(f)[0].geometry.getAttribute('iPos').getX(0), 0, '先建近的分塊');
  f.flush(-1);
  assert.equal(f.count, 100);
});

test('遠景樹分塊：容量足夠時沿用緩衝，不足時換新的幾何；空的分塊不留網格', () => {
  const f = new FarTreeChunks(base(), new THREE.MeshBasicMaterial(), 1);
  const a = cell(0, 0, 200);
  f.set(a, 1);
  f.flush(Infinity);
  const first = meshes(f)[0].geometry;
  f.set(cell(1, 0, 40), 1);
  f.flush(Infinity);
  assert.equal(meshes(f)[0].geometry, first);
  f.set(cell(2, 0, 400), 1);
  f.flush(Infinity);
  assert.notEqual(meshes(f)[0].geometry, first);
  assert.equal(f.count, 640);
  const g = new FarTreeChunks(base(), new THREE.MeshBasicMaterial(), 1);
  g.set(a, 1);
  g.flush(Infinity);
  g.remove(a);
  g.flush(Infinity);
  assert.equal(meshes(g).length, 0);
});
