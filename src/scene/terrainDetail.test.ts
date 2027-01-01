import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_TERRAIN_DETAIL, TERRAIN_SEA_FILL, setTerrainDetail, terrainDetailUniforms } from './terrainDetail';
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
  for (const marker of ['uniform float uTDStrength', 'float tdH = 0.0;', 'tdBumpNormal(tdPx, tdPy, normal, tdDH', 'roughnessFactor + tdRough']) {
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

test('地形法線擾動：不使用會對零向量正規化的 three.js 原版，遠處不計算凹凸貼圖（Mac 海平面黑線）', () => {
  const mat = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
  patchTerrainMaterial(mat);
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  const fs = shader.fragmentShader;
  assert.ok(!fs.includes('perturbNormalArb('), '不可呼叫原版');
  // three.js 原本的法線片段只留在沒有凹凸貼圖的分支
  const at = fs.indexOf('#include <normal_fragment_maps>');
  assert.equal(fs.split('#include <normal_fragment_maps>').length, 2);
  assert.ok(fs.lastIndexOf('#else', at) > fs.indexOf('vec2 tdBase = dHdxy_fwd();'));
  assert.ok(fs.includes('return l2 > 1e-10 ? v * inversesqrt(l2) : n;'));
  // three.js 仍提供高度差函式（套件升級把關）
  assert.ok(THREE.ShaderChunk.bumpmap_pars_fragment.includes('vec2 dHdxy_fwd()'));
});

test('影像為海、地形為陸地處改為草地：在分類與程序化配色之前換色，且離島旱地權重傳入片段著色器', () => {
  const mat = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
  patchTerrainMaterial(mat);
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  const fs = shader.fragmentShader;
  const at = fs.indexOf(TERRAIN_SEA_FILL);
  assert.ok(at > fs.indexOf('satTexel'), '要在衛星影像混色之後');
  assert.ok(at > 0 && at < fs.indexOf('tdSat0 ='), '要在依底色判斷地表類別之前');
  assert.ok(shader.vertexShader.includes('vTDLand = aLand;'));
  assert.ok(fs.includes('tdDryland('), '離島旱地配色');
});
