import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { chooseDepthMode, installShadowRange } from './renderSetup';
import { FAR_SHADOW_FRAGMENT_PARS, applyFarShadow, setNaturalShade } from './farShadow';
import { pavementPlane } from '../pavementDetail';

const GPU = { software: false, clipControl: true };

test('深度緩衝：支援時用反向浮點深度，不支援或軟體繪製用對數深度，網址參數可指定', () => {
  assert.equal(chooseDepthMode(GPU, ''), 'reversed');
  assert.equal(chooseDepthMode(GPU, '?bench=1&depth=log'), 'log');
  assert.equal(chooseDepthMode({ ...GPU, clipControl: false }, ''), 'log');
  assert.equal(chooseDepthMode({ ...GPU, clipControl: false }, '?depth=reversed'), 'log', '不支援時不可強制開啟');
  assert.equal(chooseDepthMode({ software: true, clipControl: true }, ''), 'log');
  assert.equal(chooseDepthMode({ software: true, clipControl: true }, '?depth=reversed'), 'reversed');
});

test('陰影圖範圍：三種陰影取樣都補上 z 下限，重複呼叫不會重複插入', () => {
  installShadowRange();
  installShadowRange();
  const src = (THREE.ShaderChunk as unknown as Record<string, string>).shadowmap_pars_fragment;
  const lines = src.split('\n').filter((l) => l.includes('bool frustumTest ='));
  assert.ok(lines.length >= 3);
  for (const l of lines) assert.equal(l.trim(), 'bool frustumTest = inFrustum && shadowCoord.z <= 1.0 && shadowCoord.z >= 0.0;');
});

test('遠距陰影：反向深度繪製的陰影圖在取樣時換算回一般深度', () => {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: '',
    fragmentShader: 'varying vec3 vTDNormal;\nvoid main() {\n#include <lights_fragment_begin>\n#include <lights_fragment_end>\n}',
  };
  applyFarShadow(shader as unknown as THREE.WebGLProgramParametersWithUniforms);
  assert.ok(shader.uniforms.uFSReversed);
  assert.ok(shader.fragmentShader.includes('d = uFSReversed > 0.5 ? 1.0 - d : d;'));
});

test('遠距陰影：3×3 取樣的權重跨格連續，影子邊緣不會出現硬邊格線', () => {
  assert.match(FAR_SHADOW_FRAGMENT_PARS, /y < 0 \? 1\.0 - f\.y : y > 0 \? f\.y : 1\.0/);
  assert.match(FAR_SHADOW_FRAGMENT_PARS, /lit \/= 4\.0/);
  // 與著色器相同的算法：一維階梯狀的影子（第 10 格起在影子裡），沿線每 0.01 格取一點
  const lit = (u: number): number => {
    const f = u - Math.floor(u);
    let sum = 0;
    for (const [k, w] of [[-1, 1 - f], [0, 1], [1, f]]) sum += Math.floor(u) + k >= 10 ? 0 : w;
    return sum / 2;
  };
  let jump = 0;
  for (let u = 6; u < 14; u += 0.01) jump = Math.max(jump, Math.abs(lit(u + 0.01) - lit(u)));
  assert.ok(jump < 0.006, `最大跳動 ${jump}`);
  assert.equal(lit(7), 1);
  assert.equal(lit(12), 0);
});

test('遠距陰影：地面與樹林的天空光倍率隨時段改變，建物固定不變', () => {
  const make = () => ({ uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '', fragmentShader: 'varying vec3 vTDNormal;\nvoid main() {\n#include <lights_fragment_begin>\n#include <lights_fragment_end>\n}' });
  const [land, wall] = [make(), make()];
  applyFarShadow(land as unknown as THREE.WebGLProgramParametersWithUniforms, true);
  applyFarShadow(wall as unknown as THREE.WebGLProgramParametersWithUniforms);
  assert.match(land.fragmentShader, /indirectDiffuse \*= mix\(mix\(uFSShade, vec3\(0\.72\), smoothstep\([^;]*diffuseColor\.rgb[^;]*\), vec3\(1\.0\), tdFarShadow\)/);
  assert.ok(!wall.fragmentShader.includes('uFSShade') && !wall.uniforms.uFSShade);
  const shade = land.uniforms.uFSShade.value as THREE.Color;
  setNaturalShade(0, 0);
  const day = shade.toArray();
  assert.ok(day.every((v) => v === day[0] && v < 1), '白天只遮去一部分天空光');
  setNaturalShade(1, 0);
  assert.ok(shade.toArray().every((v) => v > day[0] * 1.5), '黃昏的影子裡以天空光為主');
  setNaturalShade(1, 1);
  assert.deepEqual(shade.toArray(), day, '陰天沒有明顯影子');
  setNaturalShade(0, 0);
});

test('鋪面平面：長寬不變、朝上，沿長邊每段不超過 100 公尺', () => {
  const g = pavementPlane(59, 3120);
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.x - 59) < 1e-3 && Math.abs(size.z - 3120) < 1e-2 && size.y < 1e-6);
  assert.ok(g.getAttribute('normal').getY(0) > 0.99);
  const zs = [...new Set(Array.from({ length: g.getAttribute('position').count }, (_, i) => Math.round(g.getAttribute('position').getZ(i))))].sort((a, b) => a - b);
  for (let i = 1; i < zs.length; i++) assert.ok(zs[i] - zs[i - 1] <= 101);
});
