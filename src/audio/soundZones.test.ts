import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSoundZones, AIRPORT_ZONE_MIN_RADIUS_M } from './soundZones';
import { ambientZoneWeights } from './audioMath';
import { getAirports, getWorldLayout, setWorldDataForTesting } from '../sim/terrainData';
import { loadWorldFixture } from '../sim/worldFixture';

test('環境音區（D1）：世界資料每座機場都有機場音區，城市音區保留', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    const zones = buildSoundZones(getWorldLayout(), getAirports());
    for (const a of getAirports()) {
      const w = ambientZoneWeights(zones, a.x, a.z, 0);
      assert.ok((w.airport ?? 0) > 0.99, `${a.id} 跑道中點應聽到機場環境音`);
    }
    assert.ok(zones.some((z) => z.type === 'city'), '應保留城市音區');
    // 不重複：資料已有的機場音區不再補
    const ids = zones.map((z) => z.id);
    assert.equal(new Set(ids).size, ids.length);
  } finally {
    setWorldDataForTesting(null);
  }
});

test('環境音區（D1）：缺音區的新機場自動補上，半徑依跑道長度', () => {
  const zones = buildSoundZones({ sound_zones: [] }, [
    { id: 'new_short', x: 1000, z: 2000, length_m: 1500 },
    { id: 'new_long', x: -5000, z: 0, length_m: 3600 },
  ]);
  assert.equal(zones.length, 2);
  assert.equal(zones[0].radius_m, AIRPORT_ZONE_MIN_RADIUS_M);
  assert.equal(zones[1].radius_m, 2160);
  assert.deepEqual(buildSoundZones(null, []), []);
});
