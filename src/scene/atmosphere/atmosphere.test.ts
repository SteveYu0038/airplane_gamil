import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { aerialFogFactor } from './aerialFog';
import { DAY_SKY, DUSK_SKY, SKY_LMAX, computeSkyCoefficients, horizonColors, skyRadiance, sunIntensity } from './skyModel';

const DAY_SUN = new THREE.Vector3(0.62, 0.52, -0.58).normalize();
const DUSK_SUN = new THREE.Vector3(-0.66, 0.16, -0.73).normalize();
const lum = (c: { r: number; g: number; b: number }) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

test('太陽輻照：天頂最大、低於地平線約 2° 後為 0', () => {
  assert.ok(sunIntensity(1) > sunIntensity(0.3));
  assert.ok(sunIntensity(0.3) > sunIntensity(0.05));
  assert.equal(sunIntensity(-0.2), 0);
});

test('白天天頂偏藍、亮度有限（壓縮後不超過上限）', () => {
  const k = computeSkyCoefficients(DAY_SUN, DAY_SKY);
  const z = skyRadiance(new THREE.Vector3(0, 1, 0), DAY_SUN, k, DAY_SKY.mieDirectionalG);
  assert.ok(z.z > z.y && z.y > z.x, `天頂應為藍色：${z.toArray()}`);
  for (const v of z.toArray()) assert.ok(Number.isFinite(v) && v >= 0);
  const L = z.x * 0.2126 + z.y * 0.7152 + z.z * 0.0722;
  assert.ok(L < SKY_LMAX);
});

test('地平線霧色比天頂亮、黃昏霧色偏暖且向陽光暈明顯', () => {
  const kDay = computeSkyCoefficients(DAY_SUN, DAY_SKY);
  const fog = new THREE.Color();
  const glow = new THREE.Color();
  horizonColors(DAY_SUN, kDay, DAY_SKY.mieDirectionalG, fog, glow);
  const zenith = skyRadiance(new THREE.Vector3(0, 1, 0), DAY_SUN, kDay, DAY_SKY.mieDirectionalG);
  assert.ok(lum(fog) > zenith.x * 0.2126 + zenith.y * 0.7152 + zenith.z * 0.0722);
  assert.ok(fog.b >= fog.r, '白天地平線偏藍白');

  const kDusk = computeSkyCoefficients(DUSK_SUN, DUSK_SKY);
  const fogDusk = new THREE.Color();
  const glowDusk = new THREE.Color();
  horizonColors(DUSK_SUN, kDusk, DUSK_SKY.mieDirectionalG, fogDusk, glowDusk);
  assert.ok(fogDusk.r > fogDusk.b, `黃昏地平線偏暖：${fogDusk.toArray()}`);
  assert.ok(glowDusk.r > glowDusk.b && lum(glowDusk) > lum(glow), '黃昏向陽光暈較白天明顯且偏橘');
});

test('高度霾：同距離下高空比海平面清澈、往下看比水平看濃', () => {
  const base = 0.000016;
  const haze = 0.000022;
  const H = 1600;
  const seaLevel = aerialFogFactor(10, 25000, 0, 0, base, haze, H);
  const high = aerialFogFactor(3000, 25000, 0, 0, base, haze, H);
  assert.ok(high < seaLevel, `高空 ${high} 應小於海平面 ${seaLevel}`);
  // 海平面水平 25 km 約 50%（與 V1 前的 FogExp2 相同，誤差 ±0.1）
  assert.ok(Math.abs(seaLevel - 0.5) < 0.1, `海平面 25 km：${seaLevel}`);
  const lookDown = aerialFogFactor(3000, 10000, -2900, 0, base, haze, H);
  const level = aerialFogFactor(3000, Math.hypot(10000, 2900), 0, 0, base, haze, H);
  assert.ok(lookDown > level, '往下看穿過較濃的低層霾');
});

test('高度霾關閉時退回原本的 FogExp2 公式', () => {
  const d = 0.00003;
  const L = 20000;
  assert.equal(aerialFogFactor(500, L, 0, 0, d, 0, 1500), 1 - Math.exp(-d * d * L * L));
});
