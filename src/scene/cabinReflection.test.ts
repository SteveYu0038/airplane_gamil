import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyCabinReflection, windowVisibility } from './cabinReflection';

test('座艙反射：朝前窗看得到天空，朝地板、頂板與後艙壁看不到', () => {
  assert.equal(windowVisibility(0.3, 0.9), 1);
  assert.equal(windowVisibility(-0.8, 0.5), 0);
  assert.equal(windowVisibility(0.95, 0.2), 0);
  assert.equal(windowVisibility(0.2, -0.9), 0);
  const side = windowVisibility(0.2, 0);
  assert.equal(side, 1, '側窗方向也看得到天空');
});

test('座艙反射：接在 three.js 實際的著色器上，並保留既有修改', () => {
  const mat = new THREE.MeshStandardMaterial();
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = `// flood\n${shader.fragmentShader}`;
  };
  mat.customProgramCacheKey = () => 'flood';
  applyCabinReflection([mat]);
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  assert.match(shader.fragmentShader, /^\/\/ flood/);
  assert.match(shader.vertexShader, /vCabinUp = normalMatrix/);
  assert.match(shader.fragmentShader, /radiance = mix\(cabinWall, radiance, cabinWindow\)/);
  // 反射混合要在環境光取樣之後、計入光照之前
  const f = shader.fragmentShader;
  assert.ok(f.indexOf('cabinWall') > f.indexOf('#include <lights_fragment_maps>'));
  assert.ok(f.indexOf('cabinWall') < f.indexOf('#include <lights_fragment_end>'));
  assert.equal(mat.customProgramCacheKey(), 'flood|cabinrefl');
});

test('座艙反射：片段中的範圍與 windowVisibility 一致', () => {
  const mat = new THREE.MeshStandardMaterial();
  applyCabinReflection([mat]);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  const line = shader.fragmentShader.split('\n').find((l) => l.includes('float cabinWindow')) ?? '';
  const expr = line.replace(/.*float cabinWindow = /, '').replace(/;.*/, '');
  const smoothstep = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const glsl = new Function('smoothstep', 'cabinRayUp', 'cabinRayForward', `return ${expr}`) as (
    s: typeof smoothstep, up: number, fwd: number
  ) => number;
  for (let up = -1; up <= 1; up += 0.13) {
    for (let fwd = -1; fwd <= 1; fwd += 0.17) assert.ok(Math.abs(glsl(smoothstep, up, fwd) - windowVisibility(up, fwd)) < 1e-9);
  }
});
