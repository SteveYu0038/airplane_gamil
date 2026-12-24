import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { nightFactorFor, nightUniforms, setNightFactor } from './nightLights';
import { applyWindowLights } from './windowLights';
import { patchTerrainMaterial } from '../terrainSatellite';

const compile = (mat: THREE.Material) => {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  return shader;
};

test('夜景強度：白天 0、黃昏 0.6、夜間 1，設定值夾在 0–1', () => {
  assert.equal(nightFactorFor('day'), 0);
  assert.equal(nightFactorFor('dusk'), 0.6);
  assert.equal(nightFactorFor('night'), 1);
  setNightFactor(3);
  assert.equal(nightUniforms.uNight.value, 1);
  setNightFactor(-1);
  assert.equal(nightUniforms.uNight.value, 0);
});

test('窗光：注入點都有命中，共用夜景 uniform，並支援 InstancedMesh', () => {
  const mat = new THREE.MeshStandardMaterial();
  applyWindowLights(mat, { frame: true, litRatio: 0.5 });
  const s = compile(mat);
  assert.equal(s.uniforms.uWinNight, nightUniforms.uNight);
  assert.ok(s.vertexShader.includes('vWinWorld = wwp.xyz;'));
  assert.ok(s.vertexShader.includes('wwp = instanceMatrix * wwp;'));
  assert.ok(/totalEmissiveRadiance \*= mix\(vec3\(1\.0\), winK \* 1\.6 \* .*, smoothstep\(0\.0, 0\.3, uWinNight\)\);/.test(s.fragmentShader));
  assert.ok(s.fragmentShader.includes('shape = inWin.x * inWin.y;'), '方塊建築要畫窗框');
  // 窗光要在發光貼圖之後才乘上
  assert.ok(s.fragmentShader.indexOf('#include <emissivemap_fragment>') < s.fragmentShader.indexOf('winK * 1.6'));
});

test('窗光：套件建築不畫窗框，且不同設定的程式快取鍵不同', () => {
  const a = new THREE.MeshStandardMaterial();
  const b = new THREE.MeshStandardMaterial();
  applyWindowLights(a, { frame: false });
  applyWindowLights(b, { frame: true });
  assert.ok(!compile(a).fragmentShader.includes('inWin'));
  assert.notEqual(a.customProgramCacheKey(), b.customProgramCacheKey());
});

test('地表夜間城市燈光：接在發光貼圖之後並綁定夜景 uniform', () => {
  const mat = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
  patchTerrainMaterial(mat);
  const s = compile(mat);
  assert.equal(s.uniforms.uNight, nightUniforms.uNight);
  assert.ok(s.fragmentShader.includes('uniform float uNight'));
  assert.ok(s.fragmentShader.indexOf('#include <emissivemap_fragment>') < s.fragmentShader.indexOf('* uNight;'));
});

test('地表夜間城市燈光：機場草皮、沙灘不發光，農地只留零星燈光', () => {
  const mat = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
  patchTerrainMaterial(mat);
  const fs = compile(mat).fragmentShader;
  const mask = fs.indexOf('urb *= (1.0 - tdAir)');
  assert.ok(mask > 0 && mask < fs.indexOf('* uNight;'));
});

test('市街近處的散射光只看地表分類，不由衛星色猜測；遠處淡出，與光點光毯銜接', () => {
  const mat = new THREE.MeshStandardMaterial();
  patchTerrainMaterial(mat);
  const f = compile(mat).fragmentShader;
  const at = f.indexOf('float street = ');
  assert.ok(at > 0);
  const block = f.slice(at, f.indexOf('* uNight;', at));
  assert.ok(block.includes('vTDLand.y') && !block.includes('urb'));
  assert.ok(block.includes('1.0 - smoothstep(reach * 0.45, reach * 0.95, tdDist)'));
  assert.ok(f.includes('lights *= smoothstep(town * 0.45, town * 0.95, tdDist);'));
});
