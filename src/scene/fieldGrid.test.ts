import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD, FIELD_EDGE, fieldCoord, fieldTrees } from './fieldGrid';
import { LAND_PARS_GLSL } from './terrainLand';
import { TROPIC_Z, Species } from './vegetation/vegetationRules';

const all = () => true;
/** 到最近交界線的距離（公尺，依梯度換算；正值在座標較大的一側） */
function edges(x: number, z: number): [number, number] {
  const e = 0.5;
  return [0, 1].map((a) => {
    const w = fieldCoord(x, z)[a];
    const gx = (fieldCoord(x + e, z)[a] - fieldCoord(x - e, z)[a]) / (2 * e);
    const gz = (fieldCoord(x, z + e)[a] - fieldCoord(x, z - e)[a]) / (2 * e);
    return (w - Math.round(w / FIELD.size) * FIELD.size) / Math.hypot(gx, gz);
  }) as [number, number];
}

test('田區樹列：沿交界種在農路旁，不在路面與渠道上，路口淨空', () => {
  const trees = fieldTrees(-52000, 84000, 4000, all);
  assert.ok(trees.length > 800 && trees.length < 6000, `${trees.length} 棵`);
  let near = 0;
  for (const t of trees) {
    const [a, b] = edges(t.x, t.z);
    const s = Math.abs(a) < Math.abs(b) ? a : b;
    if (Math.abs(s - FIELD_EDGE.trees) < 0.9) near++;
    assert.ok(Math.abs(a) > FIELD_EDGE.road && Math.abs(b) > FIELD_EDGE.road, `(${t.x}, ${t.z}) 在路面上`);
    assert.ok(t.h > 4 && t.h < 13);
  }
  assert.ok(near / trees.length > 0.95, `${near}/${trees.length} 在樹列位置`);
});

test('田區樹列：與格子的切法無關，相鄰格子不重複也不遺漏', () => {
  const key = (t: { x: number; z: number }) => `${t.x.toFixed(3)}_${t.z.toFixed(3)}`;
  const whole = new Set(fieldTrees(-46080, 94080, 192 * 6, all).map(key));
  const parts: string[] = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) parts.push(...fieldTrees(-46080 + i * 192, 94080 + j * 192, 192, all).map(key));
  assert.equal(new Set(parts).size, parts.length);
  assert.deepEqual([...parts].sort(), [...whole].sort());
});

test('田區樹列：只種在農地；棕櫚只在南部', () => {
  assert.ok(fieldTrees(-46080, 94080, 1200, (x) => x < -45500).every((t) => t.x < -45500));
  const north = fieldTrees(-20000, 10000, 6000, all);
  assert.ok(north.length > 0 && north.every((t) => t.species !== Species.Palm));
  assert.ok(fieldTrees(-46000, TROPIC_Z + 2000, 8000, all).some((t) => t.species === Species.Palm));
});

test('田區交界的位置與著色器一致：大小、彎曲幅度、波長與種子取自同一組常數', () => {
  const at = LAND_PARS_GLSL.indexOf('vec2 tdFieldZone');
  const body = LAND_PARS_GLSL.slice(at, LAND_PARS_GLSL.indexOf('}', at));
  for (const v of [FIELD.size, FIELD.warp, FIELD.wave, FIELD.seedX, FIELD.seedY]) assert.ok(body.includes(v.toFixed(3)), String(v));
  // 彎曲幅度小於波長的 2/3（平滑雜訊的最大斜率 1.5），交界不會折回，樹列的二分搜尋才找得到唯一位置
  assert.ok((FIELD.warp / FIELD.wave) * 1.5 < 1.05);
});
