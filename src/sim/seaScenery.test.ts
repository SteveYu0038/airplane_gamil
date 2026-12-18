// 海面景物（W3）：離岸風場在海上、燈塔在陸地、投影與世界資料一致
import test from 'node:test';
import assert from 'node:assert/strict';
import { getAirports, sampleTerrainHeight, setWorldDataForTesting } from './terrainData';
import { loadWorldFixture } from './worldFixture';
import { LIGHTHOUSES, WIND_FARMS, isOpenWater, taiwanLonLatToGame } from '../scene/seaScenery';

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

test('燈塔 1.5 km 內有陸地可放置', () =>
  withWorld(() => {
    for (const lh of LIGHTHOUSES) {
      const p = taiwanLonLatToGame(lh.lon, lh.lat);
      let found = false;
      for (let r = 0; r <= 1500 && !found; r += 100) {
        for (let a = 0; a < 16 && !found; a++) {
          const h = sampleTerrainHeight(p.x + Math.cos((a / 16) * Math.PI * 2) * r, p.z + Math.sin((a / 16) * Math.PI * 2) * r);
          if (h > 3) found = true;
        }
      }
      assert.ok(found, `${lh.id} 附近找不到陸地`);
    }
  }));
