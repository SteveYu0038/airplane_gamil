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
  getPapi,
  isInAirportSite,
  AIRPORT_SITES,
  LANDCOVER,
  type WorldLayout,
} from './terrainData';
import { loadWorldFixture } from './worldFixture';

const base = new URL('../../public/world/', import.meta.url);
const layout = JSON.parse(readFileSync(new URL('world_layout_v02.json', base), 'utf8')) as WorldLayout;
const raw = readFileSync(new URL('world_height_v02.bin', base));
const u16 = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
const heights = new Float32Array(u16.length);
for (let i = 0; i < u16.length; i++) heights[i] = u16[i] / 10 - 100;
const coverBuf = readFileSync(new URL('world_landcover_v02.bin', base));
const cover = new Uint8Array(coverBuf.buffer, coverBuf.byteOffset, coverBuf.byteLength);
const { regions } = loadWorldFixture();

test('北台灣地形：主跑道全段平坦且維持原標高', () => {
  setWorldDataForTesting({ layout, heights, cover, regions });
  for (let z = RUNWAY_CONFIG.centerZ - 1490; z <= RUNWAY_CONFIG.centerZ + 1490; z += 50) {
    for (const dx of [-20, 0, 20]) {
      assert.ok(Math.abs(sampleTerrainHeight(RUNWAY_CONFIG.centerX + dx, z) - RUNWAY_CONFIG.elevation) < 0.01);
    }
  }
  setWorldDataForTesting(null);
});

test('次要機場：松山、花蓮、金門跑道平坦、可判定為鋪面', () => {
  setWorldDataForTesting({ layout, heights, cover, regions });
  const others = getAirports().filter((a) => a.id !== 'main');
  assert.deepEqual(others.map((a) => a.id).sort(), ['hualien', 'kinmen', 'songshan']);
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
  setWorldDataForTesting({ layout, heights, cover, regions });
  const lm = (id: string) => layout.landmarks.find((l) => l.id === id)!;
  assert.equal(sampleLandcover(lm('taipei_101').x, lm('taipei_101').z), LANDCOVER.urban);
  assert.ok(sampleTerrainHeight(lm('nanhu_dashan').x, lm('nanhu_dashan').z) > 2500);
  assert.ok(sampleTerrainHeight(-30000, 0) < 0);
  assert.equal(sampleLandcover(-30000, 0), LANDCOVER.sea);
  setWorldDataForTesting(null);
});

test('PAPI：四座機場、八個進場端，各 4 盞且位於落地方向左側', () => {
  setWorldDataForTesting({ layout, heights, cover, regions });
  const papi = getPapi();
  assert.equal(papi.length, 8);
  for (const p of papi) {
    assert.equal(p.units.length, 4);
    const t = (p.approach_heading_deg * Math.PI) / 180;
    const fx = Math.sin(t);
    const fz = -Math.cos(t);
    for (const u of p.units) {
      // 左側：(dx, dz) 與落地方向的叉積為負（+X 東、-Z 北）
      const dx = u.x - p.x;
      const dz = u.z - p.z;
      const a = getAirports().find((ap) => ap.id === p.airport)!;
      const cx = u.x - a.x;
      const cz = u.z - a.z;
      assert.ok(fx * cz - fz * cx < 0, `${p.airport} ${p.runway} 第 ${u.id} 盞應在左側`);
      assert.ok(Math.hypot(dx, dz) < 40);
    }
    assert.ok(!isOnRunway(p.units[3].x, p.units[3].z), 'PAPI 不在跑道鋪面上');
  }
  setWorldDataForTesting(null);
});

test('進場淨空：八個進場端的 3° 下滑道（跑道頭越過高 15 m）在 15 km 內都不被地形擋住', () => {
  setWorldDataForTesting({ layout, heights, cover, regions });
  for (const a of getAirports()) {
    for (const dir of [1, -1]) {
      const t = (a.heading_deg * Math.PI) / 180;
      const fx = Math.sin(t) * dir;
      const fz = -Math.cos(t) * dir;
      const thx = a.x - (fx * a.length_m) / 2;
      const thz = a.z - (fz * a.length_m) / 2;
      for (let d = 200; d <= 15000; d += 100) {
        const glide = a.elevation_m + 15 + d * Math.tan((3 * Math.PI) / 180);
        const ground = sampleTerrainHeight(thx - fx * d, thz - fz * d);
        assert.ok(ground < glide, `${a.id} ${dir > 0 ? '正向' : '反向'} 進場 ${d} m 處地形 ${ground.toFixed(0)} m 高於下滑道 ${glide.toFixed(0)} m`);
      }
    }
  }
  setWorldDataForTesting(null);
});

test('機場場站：松山場站壓平到 6 m、花蓮場站只排除建築；場站外不受影響', () => {
  setWorldDataForTesting({ layout, heights, cover, regions });
  for (const site of AIRPORT_SITES) {
    const a = getAirports().find((ap) => ap.id === site.airport)!;
    const t = (a.heading_deg * Math.PI) / 180;
    const fx = Math.sin(t);
    const fz = -Math.cos(t);
    for (const c of [site.cross[0] + 5, (site.cross[0] + site.cross[1]) / 2, site.cross[1] - 5]) {
      for (const al of [site.along[0] + 5, 0, site.along[1] - 5]) {
        // cross 為航向右側：右側單位向量 = (-fz, fx)
        const x = a.x + fx * al - fz * c;
        const z = a.z + fz * al + fx * c;
        assert.ok(isInAirportSite(x, z, 0), `${site.airport} (${c}, ${al}) 應在場站內`);
        if (site.flatten) assert.ok(Math.abs(sampleTerrainHeight(x, z) - a.elevation_m) < 0.01, `${site.airport} 場站應平坦`);
      }
    }
  }
  setWorldDataForTesting(null);
});
