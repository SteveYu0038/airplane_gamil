// 海面景物（W3）：離岸風場在海上、燈塔在陸地、投影與世界資料一致
import test from 'node:test';
import assert from 'node:assert/strict';
import { getAirports, sampleTerrainHeight, setWorldDataForTesting } from './terrainData';
import { loadWorldFixture } from './worldFixture';
import { LIGHTHOUSES, isNearLighthouse, lighthouseSites, taiwanLonLatToGame } from '../scene/lighthouseSites';
import { WIND_FARMS, isOpenWater } from '../scene/seaScenery';

const fx = loadWorldFixture();
const withWorld = (fn: () => void) => {
  setWorldDataForTesting(fx);
  try {
    fn();
  } finally {
    setWorldDataForTesting(null);
  }
};

test('投影：與高雄小港機場位置一致（OurAirports 跑道中點，誤差 2 km 內）', () =>
  withWorld(() => {
    const k = getAirports().find((a) => a.id === 'kaohsiung')!;
    // 高雄小港跑道中點約 120.3500E、22.5717N（需驗證）
    const p = taiwanLonLatToGame(120.35, 22.5717);
    assert.ok(Math.hypot(p.x - k.x, p.z - k.z) < 2000, `偏差 ${Math.hypot(p.x - k.x, p.z - k.z).toFixed(0)} m`);
  }));

test('離岸風場中心在開放海面', () =>
  withWorld(() => {
    for (const f of WIND_FARMS) {
      const c = taiwanLonLatToGame(f.lon, f.lat);
      assert.ok(isOpenWater(c.x, c.z, 5), `${f.id} 中心高度 ${sampleTerrainHeight(c.x, c.z).toFixed(1)} m`);
    }
  }));

test('燈塔都放在陸地上、離原定位置 1.5 km 內，院落不蓋房屋', () =>
  withWorld(() => {
    const sites = lighthouseSites();
    assert.equal(sites.length, LIGHTHOUSES.length);
    LIGHTHOUSES.forEach((lh, i) => {
      const p = taiwanLonLatToGame(lh.lon, lh.lat);
      const s = sites[i];
      assert.equal(s.id, lh.id);
      assert.ok(sampleTerrainHeight(s.x, s.z) > 3, `${lh.id} 不在陸地上`);
      assert.ok(Math.hypot(s.x - p.x, s.z - p.z) <= 1500, `${lh.id} 離原定位置太遠`);
      assert.equal(isNearLighthouse(s.x + 10, s.z), true);
      assert.equal(isNearLighthouse(s.x + 30, s.z, 20), true);
      assert.equal(isNearLighthouse(s.x + 60, s.z, 20), false);
    });
  }));
