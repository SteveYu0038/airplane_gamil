import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RUNWAY_CONFIG,
  getAirports,
  isOnRunway,
  sampleLandcover,
  sampleTerrainHeight,
  setWorldDataForTesting,
  getPapi,
  isAirfieldGround,
  isInAirportSite,
  AIRPORT_SITES,
  LANDCOVER,
} from './terrainData';
import { loadWorldFixture } from './worldFixture';
import { airfieldPlan, insidePlan } from './airfield';

const world = loadWorldFixture();
const { layout } = world;

test('北台灣地形：主跑道全段平坦且維持原標高', () => {
  setWorldDataForTesting(world);
  for (let z = RUNWAY_CONFIG.centerZ - 1490; z <= RUNWAY_CONFIG.centerZ + 1490; z += 50) {
    for (const dx of [-20, 0, 20]) {
      assert.ok(Math.abs(sampleTerrainHeight(RUNWAY_CONFIG.centerX + dx, z) - RUNWAY_CONFIG.elevation) < 0.01);
    }
  }
  setWorldDataForTesting(null);
});

test('次要機場：松山、花蓮、金門、高雄、澎湖與兩座主題島跑道平坦、可判定為鋪面', () => {
  setWorldDataForTesting(world);
  const others = getAirports().filter((a) => a.id !== 'main');
  assert.deepEqual(others.map((a) => a.id).sort(), ['bluebay', 'hualien', 'kaohsiung', 'kinmen', 'penghu', 'songshan', 'windmill']);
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
  setWorldDataForTesting(world);
  const lm = (id: string) => layout.landmarks.find((l) => l.id === id)!;
  assert.equal(sampleLandcover(lm('taipei_101').x, lm('taipei_101').z), LANDCOVER.urban);
  assert.ok(sampleTerrainHeight(lm('nanhu_dashan').x, lm('nanhu_dashan').z) > 2500);
  assert.ok(sampleTerrainHeight(-30000, 0) < 0);
  assert.equal(sampleLandcover(-30000, 0), LANDCOVER.sea);
  setWorldDataForTesting(null);
});

test('PAPI：八座機場、十六個進場端，各 4 盞且位於落地方向左側', () => {
  setWorldDataForTesting(world);
  const papi = getPapi();
  assert.equal(papi.length, 16);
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
  setWorldDataForTesting(world);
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

test('機場場站：主機場與松山場站壓平到機場標高、花蓮場站只排除建築；場站外不受影響', () => {
  setWorldDataForTesting(world);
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

test('機場用地：跑道兩側 140 m（松山緊鄰市區與基隆河，為 100 m）、跑道頭外 300 m 都算在內（道路與河道不進入），市區不算', () => {
  setWorldDataForTesting(world);
  for (const a of getAirports()) {
    const t = (a.heading_deg * Math.PI) / 180;
    const at = (along: number, cross: number) => [a.x + Math.sin(t) * along + Math.cos(t) * cross, a.z - Math.cos(t) * along + Math.sin(t) * cross] as const;
    for (const along of [-0.5 * a.length_m - 250, -900, 0, 900, 0.5 * a.length_m + 250]) {
      const half = a.id === 'songshan' ? 95 : 135;
      for (const cross of [-half, 0, half]) assert.ok(isAirfieldGround(...at(along, cross)), `${a.id} (${along}, ${cross})`);
    }
  }
  assert.equal(isAirfieldGround(16786.7, 3796), false, '台北 101 周邊不是機場用地');
  setWorldDataForTesting(null);
});

test('跑道延伸線：航向台天線與機房在圍界內，進場燈不立在外環道路上', () => {
  setWorldDataForTesting(world);
  for (const a of getAirports()) {
    const plan = airfieldPlan(a.id);
    if (!plan) continue;
    for (const s of [-1, 1]) {
      const end = s * a.length_m * 0.5;
      // 天線寬 40 m、機房在末端外 312 m（airfieldDetails.ts）；圍籬在圍界內 8 m，再留 10 m
      for (const across of [-20, 0, 20]) assert.ok(insidePlan(plan, across, end + s * (315 + 18)), `${a.id} 航向台`);
      for (let k = 1; k <= 15; k++) {
        for (let i = 2; i < plan.ring.length; i += 2) {
          const [ax, ay, bx, by] = plan.ring.slice(i - 2, i + 2);
          if (ax > 0 === bx > 0) continue;
          const y = ay + ((by - ay) * -ax) / (bx - ax);
          assert.ok(Math.abs(y - (end + s * k * 60)) > 7, `${a.id} 第 ${k} 排進場燈在外環道路上`);
        }
      }
    }
  }
  setWorldDataForTesting(null);
});
