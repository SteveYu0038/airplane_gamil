import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LANDCOVER,
  getAirports,
  getTerrainRects,
  getWorldBounds,
  getWorldRegions,
  isInAirportSite,
  isOnRunway,
  sampleLandcover,
  sampleTerrainHeight,
  setWorldDataForTesting,

} from './terrainData';
import { loadWorldFixture } from './worldFixture';

const fx = loadWorldFixture();
const withWorld = (fn: () => void) => {
  setWorldDataForTesting(fx);
  try {
    fn();
  } finally {
    setWorldDataForTesting(null);
  }
};

test('金門區域：已載入並位於主機場正西方約 38 km（world_v03 重排）', () => {
  withWorld(() => {
    const regions = getWorldRegions();
    // v04 起另有澎湖區域、v05 起另有兩座、v06 再加六座虛構主題島；金門維持第一個
    assert.deepEqual(regions.map((r) => r.id), ['kinmen', 'penghu', 'isl_windmill', 'isl_bluebay', 'isl_castle', 'isl_sakura', 'isl_fjord', 'isl_atoll', 'isl_spire', 'isl_dune']);
    const k = getAirports().find((a) => a.id === 'kinmen')!;
    assert.ok(k.x < -36000 && k.x > -40000, `金門機場 x = ${k.x}`);
    assert.ok(k.z > -5000 && k.z < -1000, `金門機場 z = ${k.z}`);
    assert.equal(k.length_m, 3000);
    assert.ok(Math.abs(k.heading_deg - 63) < 1.5, '跑道真航向約 063°');
  });
});

test('金門區域：可飛行範圍涵蓋台灣全島與金門，中間為海', () => {
  withWorld(() => {
    const b = getWorldBounds();
    const rects = getTerrainRects();
    assert.equal(rects.length, 11); // 台灣總覽＋金門、澎湖＋8 座主題島
    assert.equal(b.maxX, rects[0].maxX);
    assert.ok(b.minX <= rects[1].minX && b.minX < -60000);
    assert.ok(b.maxZ > 170000, '涵蓋到屏東南端');
    // 金門與台灣之間、台灣海峽中段（彰化外海）→ 海
    assert.equal(sampleLandcover(-20000, -3000), LANDCOVER.sea);
    assert.equal(sampleLandcover(-50000, 60000), LANDCOVER.sea);
    assert.ok(sampleTerrainHeight(-50000, 60000) < 0);
  });
});

test('金門區域：太武山高約 200～260 m、烈嶼與大金門為陸地、跑道全段平坦且為鋪面', () => {
  withWorld(() => {
    const lm = (id: string) => fx.layout.landmarks.find((l) => l.id === id)!;
    const taiwu = sampleTerrainHeight(lm('taiwu_mountain').x, lm('taiwu_mountain').z);
    assert.ok(taiwu > 180 && taiwu < 280, `太武山 ${taiwu.toFixed(0)} m`);
    assert.notEqual(sampleLandcover(lm('lieyu_island').x, lm('lieyu_island').z), LANDCOVER.sea);
    const k = getAirports().find((a) => a.id === 'kinmen')!;
    const t = (k.heading_deg * Math.PI) / 180;
    for (let f = -0.49; f <= 0.49; f += 0.07) {
      const x = k.x + Math.sin(t) * k.length_m * f;
      const z = k.z - Math.cos(t) * k.length_m * f;
      assert.ok(Math.abs(sampleTerrainHeight(x, z) - k.elevation_m) < 0.05, `跑道 ${f.toFixed(2)} 處應平坦`);
      assert.ok(isOnRunway(x, z));
      assert.equal(sampleLandcover(x, z), LANDCOVER.airport);
    }
    // 航廈區在跑道北側（左側），屬機場場站
    const lx = k.x - Math.cos(t) * 400;
    const lz = k.z - Math.sin(t) * 400;
    assert.ok(isInAirportSite(lx, lz, 0), '跑道北側 400 m 應在金門機場場站內');
  });
});

test('金門大橋：兩端落在陸地，跨海段約 4 km', () => {
  withWorld(() => {
    const b = fx.layout.bridges!.find((x) => x.id === 'kinmen_bridge')!;
    for (const end of [b.a, b.b]) assert.notEqual(sampleLandcover(end.x, end.z), LANDCOVER.sea);
    const span = Math.hypot(b.b.x - b.a.x, b.b.z - b.a.z);
    assert.ok(span > 3500 && span < 5500, `跨海段 ${span.toFixed(0)} m`);
    const mid = { x: (b.a.x + b.b.x) / 2, z: (b.a.z + b.b.z) / 2 };
    assert.equal(sampleLandcover(mid.x, mid.z), LANDCOVER.sea);
  });
});
