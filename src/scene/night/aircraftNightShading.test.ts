import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyCockpitFlood, applyGrazingEmissiveFade } from './aircraftNightShading';

const compile = (mat: THREE.Material) => {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  return shader;
};

test('座艙泛光：所有材質共用同一強度 uniform，注入在發光貼圖之後', () => {
  const a = new THREE.MeshStandardMaterial();
  const b = new THREE.MeshStandardMaterial();
  const flood = applyCockpitFlood([a, b]);
  const sa = compile(a);
  const sb = compile(b);
  assert.equal(sa.uniforms.uCockpitFlood, flood);
  assert.equal(sb.uniforms.uCockpitFlood, flood);
  assert.match(sa.fragmentShader, /uniform float uCockpitFlood;/);
  const at = sa.fragmentShader.indexOf('uCockpitFlood * floodFacing');
  assert.ok(at > sa.fragmentShader.indexOf('#include <emissivemap_fragment>'), '泛光須在發光貼圖之後');
  assert.match(sa.fragmentShader, /clamp\(diffuseColor\.rgb, vec3\(0\.10\), vec3\(0\.30\)\)/, '底色有上下限');
  assert.equal(flood.value, 0, '預設關閉');
  assert.match(a.customProgramCacheKey(), /flood/);
});

test('斜視淡出：保留既有 onBeforeCompile，並乘在發光項上', () => {
  const mat = new THREE.MeshStandardMaterial();
  let prevCalled = false;
  mat.onBeforeCompile = () => {
    prevCalled = true;
  };
  applyGrazingEmissiveFade([mat], 0.1, 0.5);
  const s = compile(mat);
  assert.ok(prevCalled);
  assert.match(s.fragmentShader, /totalEmissiveRadiance \*= smoothstep\(0\.10, 0\.50, grazeCos\)/);
  assert.match(mat.customProgramCacheKey(), /graze0\.1-0\.5/);
});
