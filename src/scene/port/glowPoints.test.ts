import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlowPoints, GLOW_MAX_RAD, GLOW_MAX_RAD_PER_M, glowPixels } from './glowPoints';
import * as THREE from 'three';

const SCALE = 900;

test('光點大小：遠處至少 3 像素，中距離與實際大小成比例', () => {
  assert.equal(glowPixels(5, 20000, SCALE), 3);
  assert.ok(Math.abs(glowPixels(5, 500, SCALE) - 9) < 1e-9);
});

test('光點大小：靠近時張角有上限，高桿燈不會變成巨大光球', () => {
  for (const d of [60, 20, 5, 1]) assert.ok(glowPixels(5, d, SCALE) <= 34, `${d} m：${glowPixels(5, d, SCALE)}`);
  assert.ok(glowPixels(60, 10, SCALE) <= 80, '燈塔與集魚燈');
  assert.ok(glowPixels(60, 10, SCALE) > glowPixels(5, 10, SCALE), '較大的光源仍較大');
});

test('光點大小：噴氣是實際體積，不受上限限制', () => {
  assert.ok(Math.abs(glowPixels(2.2, 10, SCALE, 3) - 198) < 1e-9);
});

test('著色器與 glowPixels 使用同一組上限', () => {
  const g = createGlowPoints('t', [{ x: 0, y: 0, z: 0, color: 0xffffff, size: 5, mode: 0, phase: 0, nightOnly: 0 }]);
  const src = (g.points.material as THREE.ShaderMaterial).vertexShader;
  assert.ok(src.includes(`min(rad, ${GLOW_MAX_RAD.toFixed(4)} + ${GLOW_MAX_RAD_PER_M.toFixed(4)} * aSize)`));
  g.dispose();
});
