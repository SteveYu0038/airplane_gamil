import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAirports,
  getIslands,
  getWorldRegions,
  sampleTerrainHeight,
  setWorldDataForTesting,
} from './terrainData';
import { loadWorldFixture } from './worldFixture';

// 虛構主題島（風車島、藍灣島有跑道，其餘 6 座無跑道）：島嶼與機場位置；聚落配置見 isles/plan/plan.test.ts

const fx = loadWorldFixture();
const withWorld = (fn: () => void) => {
  setWorldDataForTesting(fx);
  try {
    fn();
  } finally {
    setWorldDataForTesting(null);
  }
};

test('主題島：8 座虛構島都有地形區域並標示為虛構；風車島、藍灣島有機場', () => {
  withWorld(() => {
    const islands = getIslands();
    assert.deepEqual(
      islands.map((i) => i.id).sort(),
      ['isl_atoll', 'isl_bluebay', 'isl_castle', 'isl_dune', 'isl_fjord', 'isl_sakura', 'isl_spire', 'isl_windmill'],
    );
    assert.deepEqual(islands.filter((i) => i.airport).map((i) => i.airport).sort(), ['bluebay', 'windmill']);
    assert.equal(new Set(islands.map((i) => i.theme)).size, 8, '每座島一種主題');
    const regions = getWorldRegions();
    for (const isl of islands) {
      assert.equal(isl.fictional, true, `${isl.id} 須標示 fictional`);
      const region = regions.find((r) => r.id === isl.region);
      assert.ok(region, `${isl.id} 的地形區域 ${isl.region} 不存在`);
      if (!isl.airport) continue;
      const apt = getAirports().find((a) => a.id === isl.airport);
      assert.ok(apt, `${isl.id} 的機場 ${isl.airport} 不存在`);
      assert.equal(apt!.fictional, true);
      assert.ok(Math.hypot(apt!.x - isl.x, apt!.z - isl.z) < isl.radius_m, '機場須在島上');
      assert.ok(sampleTerrainHeight(apt!.x, apt!.z) > 0, '跑道中心須在陸地上');
    }
  });
});

test('主題島：與其他機場保持 20 km 以上，島與島之間有 5 km 以上海面，區域不與其他區域重疊', () => {
  withWorld(() => {
    const islands = getIslands();
    for (const isl of islands) {
      for (const a of getAirports()) {
        if (a.id === isl.airport) continue;
        const d = Math.hypot(a.x - isl.x, a.z - isl.z);
        assert.ok(d > 20000, `${isl.id} 距 ${a.id} 只有 ${Math.round(d)} m`);
      }
    }
    for (let i = 0; i < islands.length; i++) {
      for (let j = i + 1; j < islands.length; j++) {
        const a = islands[i];
        const b = islands[j];
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > a.radius_m + b.radius_m + 5000, `${a.id} 與 ${b.id} 之間須有海面`);
      }
    }
    const rects = getWorldRegions().map((r) => ({
      id: r.id,
      minX: r.originX,
      minZ: r.originZ,
      maxX: r.originX + (r.cols - 1) * r.spacing,
      maxZ: r.originZ + (r.rows - 1) * r.spacing,
    }));
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
        assert.equal(overlap, false, `${a.id} 與 ${b.id} 的區域重疊`);
      }
    }
  });
});
