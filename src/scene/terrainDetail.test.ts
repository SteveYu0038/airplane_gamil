import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_TERRAIN_DETAIL, setTerrainDetail, terrainDetailUniforms } from './terrainDetail';
import { patchTerrainMaterial } from './terrainSatellite';

test('地表細節：設定值夾在合理範圍，所有材質共用同一組 uniform', () => {
  setTerrainDetail({ strength: 3, farM: 10 });
  assert.equal(terrainDetailUniforms.uTDStrength.value, 1);
  assert.equal(terrainDetailUniforms.uTDFar.value, 100);
  setTerrainDetail({ strength: -1 });
  assert.equal(terrainDetailUniforms.uTDStrength.value, 0);
  setTerrainDetail({ ...DEFAULT_TERRAIN_DETAIL });
  assert.equal(terrainDetailUniforms.uTDStrength.value, 1);
});

test('地形材質著色器：細節片段接在衛星混色之後，且每個注入點都有命中', () => {
  const mat = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
  patchTerrainMaterial(mat);
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  const fs = shader.fragmentShader;
  for (const marker of ['uniform float uTDStrength', 'float tdH = 0.0;', 'perturbNormalArb(-vViewPosition, normal, tdDH', 'roughnessFactor + tdRough']) {
    assert.ok(fs.includes(marker), `缺少 ${marker}`);
  }
  assert.ok(shader.vertexShader.includes('vTDWorld = (modelMatrix'), '頂點著色器缺少世界座標');
  // 衛星混色（map_fragment）要在細節之前，細節才能依最終底色判斷地表類別
  assert.ok(fs.indexOf('satTexel') < fs.indexOf('float tdH = 0.0;'));
  assert.ok(!fs.includes('#include <color_fragment>'), 'color_fragment 應已被替換');
  assert.equal(shader.uniforms.uTDStrength, terrainDetailUniforms.uTDStrength);
  // V7b 遠距陰影：只乘在方向光（太陽）迴圈內，點光源、聚光燈不受影響
  assert.ok(fs.includes('float tdFarShadow = farShadowFactor();'), '缺少遠距陰影取樣');
  assert.ok(!fs.includes('#include <lights_fragment_begin>'), 'lights_fragment_begin 應已展開');
  assert.equal(fs.split('directLight.color *= tdFarShadow;').length - 1, 1, '遠距陰影應只出現在方向光迴圈');
  const dirAt = fs.indexOf('NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  assert.ok(dirAt > 0 && fs.indexOf('directLight.color *= tdFarShadow;') > dirAt);
});
