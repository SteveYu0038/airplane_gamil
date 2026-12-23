// 海面景物（W3）：離岸風場在海上、燈塔在陸地、投影與世界資料一致
import test from 'node:test';
import assert from 'node:assert/strict';
import { getAirports, sampleTerrainHeight, setWorldDataForTesting } from './terrainData';
import { loadWorldFixture } from './worldFixture';
import { LIGHTHOUSES, LIGHTHOUSE_YARD_M, isNearLighthouse, taiwanLonLatToGame } from '../scene/lighthouseSites';
import { WIND_FARMS } from '../scene/seaScenery';
import { isOpenWater } from '../scene/port/shipCourse';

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

test('燈塔院落平緩且不泡水、臨海、離原定位置 1.5 km 內，周圍不蓋房屋', () =>
  withWorld(() => {
    for (const lh of LIGHTHOUSES) {
      const p = taiwanLonLatToGame(lh.lon, lh.lat);
      assert.ok(Math.hypot(lh.x - p.x, lh.z - p.z) <= 1500, `${lh.id} 離原定位置太遠`);
      const yard: number[] = [];
      let sea = 500;
      for (let a = 0; a < 16; a++) {
        const dx = Math.cos((a / 16) * Math.PI * 2);
        const dz = Math.sin((a / 16) * Math.PI * 2);
        for (const r of [0, LIGHTHOUSE_YARD_M / 2, LIGHTHOUSE_YARD_M]) yard.push(sampleTerrainHeight(lh.x + dx * r, lh.z + dz * r));
        for (let r = 20; r < sea; r += 20) if (sampleTerrainHeight(lh.x + dx * r, lh.z + dz * r) < 0) sea = r;
      }
      assert.ok(Math.min(...yard) > 3, `${lh.id} 院落最低 ${Math.min(...yard).toFixed(1)} m`);
      assert.ok(Math.max(...yard) - Math.min(...yard) < 6, `${lh.id} 院落高低差 ${(Math.max(...yard) - Math.min(...yard)).toFixed(1)} m`);
      assert.ok(sea < 500, `${lh.id} 離海超過 500 m`);
      assert.equal(isNearLighthouse(lh.x + 10, lh.z), true);
      assert.equal(isNearLighthouse(lh.x + 30, lh.z, 20), true);
      assert.equal(isNearLighthouse(lh.x + 60, lh.z, 20), false);
    }
  }));
