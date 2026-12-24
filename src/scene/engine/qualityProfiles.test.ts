import test from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_PRESETS, QUALITY_PROFILES, resolvePixelRatio } from './qualityProfiles';

test('畫質分級由高到低單調：陰影解析度、各向異性、像素比上限不會反轉', () => {
  for (let i = 1; i < QUALITY_PRESETS.length; i++) {
    const hi = QUALITY_PROFILES[QUALITY_PRESETS[i - 1]];
    const lo = QUALITY_PROFILES[QUALITY_PRESETS[i]];
    assert.ok(hi.shadowMapSize >= lo.shadowMapSize, `${QUALITY_PRESETS[i - 1]} 陰影`);
    assert.ok(hi.anisotropy >= lo.anisotropy, `${QUALITY_PRESETS[i - 1]} 各向異性`);
    assert.ok(hi.pixelRatioCap >= lo.pixelRatioCap, `${QUALITY_PRESETS[i - 1]} 像素比`);
    assert.ok(hi.terrainDetail >= lo.terrainDetail, `${QUALITY_PRESETS[i - 1]} 地表細節`);
    assert.ok(hi.terrainDetailFarM >= lo.terrainDetailFarM, `${QUALITY_PRESETS[i - 1]} 細節距離`);
    assert.ok(hi.vegetation.nearM >= lo.vegetation.nearM, `${QUALITY_PRESETS[i - 1]} 近景樹距離`);
    assert.ok(hi.vegetation.farM >= lo.vegetation.farM, `${QUALITY_PRESETS[i - 1]} 遠景樹距離`);
    assert.ok(hi.vegetation.density >= lo.vegetation.density, `${QUALITY_PRESETS[i - 1]} 樹木密度`);
    assert.ok(hi.suburbs.nearM >= lo.suburbs.nearM && hi.suburbs.farM >= lo.suburbs.farM && hi.suburbs.shadowM >= lo.suburbs.shadowM, `${QUALITY_PRESETS[i - 1]} 市郊房屋距離`);
    assert.ok(hi.roads.nearM >= lo.roads.nearM && hi.roads.farM >= lo.roads.farM, `${QUALITY_PRESETS[i - 1]} 道路距離`);
    assert.ok(hi.harbors.farM >= lo.harbors.farM && hi.harbors.armorM >= lo.harbors.armorM, `${QUALITY_PRESETS[i - 1]} 防波堤與消波塊距離`);
    assert.ok(hi.cliffs.scale >= lo.cliffs.scale, `${QUALITY_PRESETS[i - 1]} 岩石距離`);
    assert.ok(hi.greatBridges.scale >= lo.greatBridges.scale, `${QUALITY_PRESETS[i - 1]} 大橋距離`);
    assert.ok(hi.streets.scale >= lo.streets.scale, `${QUALITY_PRESETS[i - 1]} 街道物件距離`);
    assert.ok(hi.clouds.radiusM >= lo.clouds.radiusM && hi.clouds.maxPuffs >= lo.clouds.maxPuffs, `${QUALITY_PRESETS[i - 1]} 雲半徑與雲團數`);
  }
});

test('極致與高：Retina（dpr 2）原生 2（S5 取消極致 1.25 倍超取樣）', () => {
  assert.equal(resolvePixelRatio('ultra', 2, false), 2);
  assert.equal(resolvePixelRatio('high', 2, false), 2);
  assert.equal(resolvePixelRatio('high', 3, false), 2);
  assert.equal(resolvePixelRatio('ultra', 3, false), 2);
  assert.equal(resolvePixelRatio('medium', 2, false), 1.5);
  assert.equal(resolvePixelRatio('low', 2, false), 1);
});

test('軟體繪製與異常像素比一律安全處理', () => {
  assert.equal(resolvePixelRatio('ultra', 2, true), 1);
  assert.equal(resolvePixelRatio('high', Number.NaN, false), 1);
  assert.equal(resolvePixelRatio('ultra', 0, false), 1);
});
