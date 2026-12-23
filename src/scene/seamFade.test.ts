import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applySeamFade, seamFadeChunk, seamOpacity, SEAM_WIDTH_M } from './seamFade';

test('細線淡出：線寬達一個像素時不透明，拉遠後依比例遞減', () => {
  assert.equal(seamOpacity(SEAM_WIDTH_M / 2), 1);
  assert.equal(seamOpacity(SEAM_WIDTH_M), 1);
  assert.ok(Math.abs(seamOpacity(SEAM_WIDTH_M * 4) - 0.25) < 1e-9);
});

test('著色器插入點存在於 three 的標準材質', () => {
  const src = THREE.ShaderLib.standard.fragmentShader;
  assert.ok(src.includes('#include <alphatest_fragment>'));
  assert.ok(src.includes('varying vec3 vViewPosition'));
  assert.ok(seamFadeChunk().includes('dFdx(vViewPosition)'));
  assert.ok(seamFadeChunk(SEAM_WIDTH_M, 0.55).includes('0.550 * min('), '可限制近看時的最大不透明度');
});

test('只替換指定零件的材質，共用同一份複本，缺少的節點略過', () => {
  const shared = new THREE.MeshStandardMaterial();
  const root = new THREE.Group();
  const make = (name: string) => {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), shared);
    m.name = name;
    root.add(m);
    return m;
  };
  const [a, b, other] = [make('Seam_A'), make('Seam_B'), make('Other')];
  const mats = applySeamFade(root, ['Seam_A', 'Seam_B', 'Missing']);
  assert.equal(mats.length, 1);
  assert.equal(a.material, mats[0]);
  assert.equal(b.material, mats[0]);
  assert.equal(other.material, shared);
  assert.equal(shared.transparent, false);
  assert.equal(mats[0].transparent, true);
});
