import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readGlbPoints } from './glbTestPoints';
import { createShadowHull, SHADOW_HULL_INSET_M } from './shadowHull';

// 機身陰影內殼：兩種客機都要涵蓋翼根，且整個藏在機身內
const MODELS = [
  { file: 'public/models/airbus_a350_1000.glb', body: 'SLX_A350_Fuselage', wingRootZ: [-8, 5] },
  { file: 'public/models/airbus_a320neo.glb', body: 'Airbus_Fuselage', wingRootZ: [-3, 3.5] },
] as const;

for (const { file, body, wingRootZ } of MODELS) {
  test(`${body}：內殼涵蓋翼根並縮在機身內`, async () => {
    const points = (await readGlbPoints(file))(body);
    const mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3)));
    mesh.name = body;
    const hull = createShadowHull(mesh);
    assert.ok(hull && hull.parent === mesh);
    hull.geometry.computeBoundingBox();
    const box = hull.geometry.boundingBox!;
    assert.ok(box.min.z < wingRootZ[0] && box.max.z > wingRootZ[1], `前後範圍 ${box.min.z.toFixed(1)}～${box.max.z.toFixed(1)}`);
    const half = Math.max(...points.map((p) => Math.abs(p[0])));
    assert.ok(Math.abs(box.max.x - (half - SHADOW_HULL_INSET_M)) < 0.01);
    // 內殼前後端所在截面仍是等直徑段，兩端不會穿出收細的機鼻或機尾
    for (const z of [box.min.z, box.max.z]) {
      const ring = points.filter((p) => Math.abs(p[2] - z) < 0.8);
      assert.ok(Math.max(...ring.map((p) => p[1])) > box.max.y + 0.2);
      assert.ok(Math.min(...ring.map((p) => p[1])) < box.min.y - 0.2);
    }
  });
}

test('內殼只畫進陰影圖：不寫入顏色與深度，也不接收點選', () => {
  const body = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 20, 24).rotateX(Math.PI / 2));
  const hull = createShadowHull(body)!;
  const mat = hull.material as THREE.MeshBasicMaterial;
  assert.equal(mat.colorWrite, false);
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.shadowSide, THREE.FrontSide);
  assert.equal(hull.castShadow, true);
  assert.equal(new THREE.Raycaster(new THREE.Vector3(0, 0, 50), new THREE.Vector3(0, 0, -1)).intersectObject(hull).length, 0);
});

test('沒有等直徑段的網格不建立內殼', () => {
  assert.equal(createShadowHull(new THREE.Mesh(new THREE.BufferGeometry())), null);
  assert.equal(createShadowHull(new THREE.Mesh(new THREE.SphereGeometry(2, 24, 16))), null);
});
