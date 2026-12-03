import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RUNWAY_CONFIG,
  getAirports,
  isOnRunway,
  sampleLandcover,
  sampleTerrainHeight,
  setWorldDataForTesting,
  LANDCOVER,
  type WorldLayout,
} from './terrainData';

const base = new URL('../../public/world/', import.meta.url);
const layout = JSON.parse(readFileSync(new URL('world_layout_v01.json', base), 'utf8')) as WorldLayout;
const raw = readFileSync(new URL('world_height_v01.bin', base));
const u16 = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
const heights = new Float32Array(u16.length);
for (let i = 0; i < u16.length; i++) heights[i] = u16[i] / 10 - 100;
const coverBuf = readFileSync(new URL('world_landcover_v01.bin', base));
const cover = new Uint8Array(coverBuf.buffer, coverBuf.byteOffset, coverBuf.byteLength);

test('北台灣地形：主跑道全段平坦且維持原標高', () => {
  setWorldDataForTesting({ layout, heights, cover });
  for (let z = RUNWAY_CONFIG.centerZ - 1490; z <= RUNWAY_CONFIG.centerZ + 1490; z += 50) {
    for (const dx of [-20, 0, 20]) {
      assert.ok(Math.abs(sampleTerrainHeight(RUNWAY_CONFIG.centerX + dx, z) - RUNWAY_CONFIG.elevation) < 0.01);
    }
  }
  setWorldDataForTesting(null);
});

test('北台灣地形：松山、花蓮跑道平坦、可判定為鋪面', () => {
  setWorldDataForTesting({ layout, heights, cover });
  const others = getAirports().filter((a) => a.id !== 'main');
  assert.deepEqual(others.map((a) => a.id).sort(), ['hualien', 'songshan']);
  for (const a of others) {
    const t = (a.heading_deg * Math.PI) / 180;
    for (const f of [-0.45, -0.2, 0, 0.2, 0.45]) {
      const x = a.x + Math.sin(t) * a.length_m * f;
      const z = a.z - Math.cos(t) * a.length_m * f;
      assert.ok(Math.abs(sampleTerrainHeight(x, z) - a.elevation_m) < 0.6, `${a.id} 跑道高度`);
      assert.ok(isOnRunway(x, z), `${a.id} 鋪面判定`);
    }
  }
  setWorldDataForTesting(null);
});

test('北台灣地形：地標與分類合理（101 在城市、南湖大山約 3,000 m、世界外為海）', () => {
  setWorldDataForTesting({ layout, heights, cover });
  const lm = (id: string) => layout.landmarks.find((l) => l.id === id)!;
  assert.equal(sampleLandcover(lm('taipei_101').x, lm('taipei_101').z), LANDCOVER.urban);
  assert.ok(sampleTerrainHeight(lm('nanhu_dashan').x, lm('nanhu_dashan').z) > 2500);
  assert.ok(sampleTerrainHeight(-30000, 0) < 0);
  assert.equal(sampleLandcover(-30000, 0), LANDCOVER.sea);
  setWorldDataForTesting(null);
});
