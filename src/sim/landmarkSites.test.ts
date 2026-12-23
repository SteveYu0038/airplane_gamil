import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { LandmarkSiteIndex, PAD_BLEND_M, PAD_MARGIN_M } from './landmarkSites';
import { LANDCOVER, getAirports, getWorldLayout, isInAirportSite, isInLandmarkSite, isLandmarkFill, sampleGroundCover, sampleLandcover, sampleTerrainHeight, setWorldDataForTesting } from './terrainData';
import { loadWorldFixture } from './worldFixture';

describe('LandmarkSiteIndex', () => {
  const index = new LandmarkSiteIndex([
    { x: 1000, z: 2000, model: { kit: 't', node: 'LM_t', height_m: 50, clear: [[100, 50, 80]], pad_m: 20 } },
    { x: 9000, z: 2000, model: { kit: 't', node: 'LM_b', height_m: 50, clear: [[0, 0, 60]] } },
    { x: 5000, z: 5000 },
  ]);
  test('場地圓以東、北偏移（北＝−Z）', () => {
    assert.ok(index.contains(1100, 1950));
    assert.ok(!index.contains(1100, 2050));
    assert.ok(index.contains(1100, 2050, 25));
    assert.ok(!index.contains(5000, 5000));
  });
  test('場地內壓平、外緣平滑過渡、範圍外不變', () => {
    assert.equal(index.flatten(1100, 1950, 60), 20);
    assert.ok(Math.abs(index.flatten(1100 + 80 + PAD_MARGIN_M, 1950, 60) - 20) < 1e-4);
    assert.ok(Math.abs(index.flatten(1100 + 80 + PAD_MARGIN_M + PAD_BLEND_M / 2, 1950, 60) - 40) < 1e-4);
    assert.equal(index.flatten(1100 + 80 + PAD_MARGIN_M + PAD_BLEND_M + 1, 1950, 60), 60);
  });
  test('沒有 pad_m（橋梁）不壓平，但仍屬場地', () => {
    assert.equal(index.flatten(9000, 2000, -12), -12);
    assert.ok(index.contains(9000, 2000));
  });
  test('分塊查詢', () => {
    assert.ok(index.touchesRect(0, 0, 2000, 3000));
    assert.ok(!index.touchesRect(-90000, -90000, -80000, -80000));
  });
});

describe('世界資料的地標場地', () => {
  before(() => setWorldDataForTesting(loadWorldFixture()));
  after(() => setWorldDataForTesting(null));

  test('有模型的地標：場地內地形等於 pad_m，且不在機場場站內', () => {
    const list = getWorldLayout()!.landmarks.filter((l) => l.model);
    assert.ok(list.length >= 12);
    for (const l of list) {
      for (const [e, n, r] of l.model!.clear) {
        assert.ok(isInLandmarkSite(l.x + e, l.z - n));
        assert.ok(!isInAirportSite(l.x + e, l.z - n, r));
        if (l.model!.pad_m !== undefined) assert.ok(Math.abs(sampleTerrainHeight(l.x + e, l.z - n) - l.model!.pad_m) < 0.2);
      }
    }
  });
  test('水邊地標墊高的海面視為港區鋪面，場地外維持海面', () => {
    const l = getWorldLayout()!.landmarks.find((q) => q.id === 'kaohsiung_music')!;
    let fill = 0;
    let sea = 0;
    for (let x = l.x - 500; x <= l.x + 500; x += 25) {
      for (let z = l.z - 500; z <= l.z + 500; z += 25) {
        if (sampleLandcover(x, z) !== LANDCOVER.sea) continue;
        if (!isLandmarkFill(x, z)) sea++;
        else {
          fill++;
          assert.equal(sampleGroundCover(x, z), LANDCOVER.port);
          assert.ok(isInLandmarkSite(x, z, 40));
        }
      }
    }
    assert.ok(fill > 20 && sea > 100, `墊高 ${fill}、海面 ${sea}`);
  });
  test('橋梁場地不壓平：橋下的海面與河道維持水面', () => {
    const l = getWorldLayout()!.landmarks.find((q) => q.id === 'danjiang_bridge')!;
    assert.equal(l.model!.pad_m, undefined);
    let sea = 0;
    for (const [e, n] of l.model!.clear) {
      assert.equal(isLandmarkFill(l.x + e, l.z - n), false);
      if (sampleLandcover(l.x + e, l.z - n) !== LANDCOVER.sea) continue;
      sea++;
      assert.equal(sampleGroundCover(l.x + e, l.z - n), LANDCOVER.sea);
    }
    assert.ok(sea > 0, '橋下應有海面格');
  });
  test('地標離機場跑道中心線 450 m 以上（跑道兩端外 1 km 內）', () => {
    for (const l of getWorldLayout()!.landmarks.filter((q) => q.model)) {
      for (const a of getAirports()) {
        const h = (a.heading_deg * Math.PI) / 180;
        const dx = l.x - a.x;
        const dz = l.z - a.z;
        const along = dx * Math.sin(h) - dz * Math.cos(h);
        const cross = dx * Math.cos(h) + dz * Math.sin(h);
        if (Math.abs(along) < a.length_m / 2 + 1000) assert.ok(Math.abs(cross) > 450);
      }
    }
  });
});
