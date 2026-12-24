import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyCockpitDetail, detailPixels, DETAIL_REGIONS, DETAIL_SIZE } from './cockpitDetail';

const stubShader = () => ({
  uniforms: {} as Record<string, { value: unknown }>,
  vertexShader: '',
  fragmentShader: '#include <common>\nvoid main() {\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n}',
});

test('座艙細部凹凸：貼圖兩層都有起伏、平均為平面，四邊可接續', () => {
  const px = detailPixels();
  assert.equal(px.length, DETAIL_SIZE * DETAIL_SIZE * 4);
  for (let c = 0; c < 4; c += 1) {
    let sum = 0;
    let sq = 0;
    let inner = 0;
    let seam = 0;
    for (let y = 0; y < DETAIL_SIZE; y += 1) {
      for (let x = 0; x < DETAIL_SIZE; x += 1) {
        const v = px[(y * DETAIL_SIZE + x) * 4 + c] / 127.5 - 1;
        sum += v;
        sq += v * v;
      }
      const row = y * DETAIL_SIZE;
      seam += Math.abs(px[(row + DETAIL_SIZE - 1) * 4 + c] - px[row * 4 + c]);
      // 雜訊格點上變化較快，與所有格點（每 32 像素剛好落在格點）比較才公平
      for (let x = 32; x < DETAIL_SIZE; x += 32) inner += Math.abs(px[(row + x - 1) * 4 + c] - px[(row + x) * 4 + c]) / 7;
    }
    const n = DETAIL_SIZE * DETAIL_SIZE;
    assert.ok(Math.abs(sum / n) < 0.01, `第 ${c} 色版平均 ${sum / n}`);
    assert.ok(Math.sqrt(sq / n) > 0.12, `第 ${c} 色版起伏 ${Math.sqrt(sq / n)}`);
    assert.ok(seam < inner * 1.4, `第 ${c} 色版接縫 ${seam}／${inner}`);
  }
});

test('座艙細部凹凸：圖集分區都在 2048² 內且互不重疊', () => {
  DETAIL_REGIONS.forEach(({ rect: [x, y, w, h] }, i) => {
    assert.ok(x >= 0 && y >= 0 && x + w <= 2048 && y + h <= 2048);
    for (const { rect: [a, b, c, d] } of DETAIL_REGIONS.slice(i + 1)) {
      assert.ok(x + w <= a || a + c <= x || y + h <= b || b + d <= y, `分區 ${i} 重疊`);
    }
  });
});

test('座艙細部凹凸：只套用指定材質，並保留既有的著色器修改', () => {
  const target = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
  target.name = 'M_SLX_Cockpit_v05';
  target.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n// flood');
  };
  target.customProgramCacheKey = () => 'flood';
  const other = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
  const tex = applyCockpitDetail([other, target], 'M_SLX_Cockpit_v05');
  assert.ok(tex);
  const shader = stubShader();
  target.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  assert.match(shader.fragmentShader, /\/\/ flood/);
  assert.match(shader.fragmentShader, /uniform sampler2D uCockpitDetail;/);
  assert.match(shader.fragmentShader, /textureGrad\(uCockpitDetail/);
  assert.equal(shader.uniforms.uCockpitDetail.value, tex);
  assert.equal(target.customProgramCacheKey(), 'flood|ckdetail');
  const plain = stubShader();
  other.onBeforeCompile(plain as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  assert.doesNotMatch(plain.fragmentShader, /uCockpitDetail/);
  assert.equal(applyCockpitDetail([other], 'M_SLX_Cockpit_v05'), null);
  tex.dispose();
});
