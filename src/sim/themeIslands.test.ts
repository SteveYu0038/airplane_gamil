import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LANDCOVER,
  getAirports,
  getIslands,
  getWorldRegions,
  isInAirportSite,
  sampleLandcover,
  sampleTerrainHeight,
  setWorldDataForTesting,
} from './terrainData';
import { loadWorldFixture } from './worldFixture';

// W4 虛構主題島（v05：風車島、藍灣島有跑道；v06：其餘 6 座無跑道）：島嶼、機場與建物配置檢查

const fx = loadWorldFixture();
const withWorld = (fn: () => void) => {
  setWorldDataForTesting(fx);
  try {
    fn();
  } finally {
    setWorldDataForTesting(null);
  }
};

/** 原點放在岸線上、結構往海面延伸的元件 */
const SHORE_ANCHORED = new Set(['ISL_Common_Pier', 'ISL_GR_Harbor', 'ISL_NO_Boathouse', 'ISL_SEA_StiltHouse_Row']);

/** 讀取 island_kit.glb 的節點名稱（GLB JSON 區塊） */
function kitNodeNames(): Set<string> {
  const b = readFileSync(new URL('../../public/models/island_kit.glb', import.meta.url));
  const len = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + len).toString('utf8')) as { nodes: Array<{ name?: string }> };
  return new Set(json.nodes.map((n) => n.name ?? ''));
}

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
      assert.ok(isl.placements.some((p) => p.part.startsWith(`ISL_${isl.theme}_`)), `${isl.id} 沒有自己主題的建物`);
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

test('主題島：建物配置——元件存在於套件、陸上建物不在跑道場站內、海上元件在海面', () => {
  const names = kitNodeNames();
  withWorld(() => {
    for (const isl of getIslands()) {
      assert.ok(isl.placements.length > 0);
      for (const p of isl.placements) {
        assert.ok(names.has(p.part), `${isl.id}: 套件沒有 ${p.part}`);
        assert.ok(Math.hypot(p.x - isl.x, p.z - isl.z) <= isl.radius_m, `${isl.id}: ${p.part} 超出島嶼範圍`);
        const h = sampleTerrainHeight(p.x, p.z);
        if (p.on === 'sea') {
          // 棧橋與港口的原點在岸線上（結構往海面延伸），容許岸邊低地
          const shoreAnchored = SHORE_ANCHORED.has(p.part);
          assert.ok(h < (shoreAnchored ? 3 : 0.5), `${isl.id}: 海上元件 ${p.part} 位於陸地（${h.toFixed(1)} m）`);
        } else {
          assert.ok(h > 0.3, `${isl.id}: ${p.part} 位於海面（${h.toFixed(1)} m）`);
          assert.notEqual(sampleLandcover(p.x, p.z), LANDCOVER.sea);
          assert.equal(isInAirportSite(p.x, p.z, 20), false, `${isl.id}: ${p.part} 在機場場站內`);
        }
      }
    }
  });
});

test('主題島：跑道兩端延伸 3 km、左右 250 m 的進場走廊內沒有陸上建物', () => {
  withWorld(() => {
    for (const isl of getIslands()) {
      if (!isl.airport) continue;
      const apt = getAirports().find((a) => a.id === isl.airport)!;
      const t = (apt.heading_deg * Math.PI) / 180;
      const fx_ = Math.sin(t);
      const fz = -Math.cos(t);
      for (const p of isl.placements) {
        if (p.on === 'sea' || p.part === 'ISL_NL_TulipField' || p.part === 'ISL_Common_Canal') continue; // 平面元件不影響淨空
        const dx = p.x - apt.x;
        const dz = p.z - apt.z;
        const along = dx * fx_ + dz * fz;
        const cross = -dx * fz + dz * fx_;
        const inCorridor = Math.abs(along) <= apt.length_m / 2 + 3000 && Math.abs(cross) <= 250;
        assert.equal(inCorridor, false, `${isl.id}: ${p.part} 在進場走廊內（沿 ${Math.round(along)} m、側 ${Math.round(cross)} m）`);
      }
    }
  });
});
