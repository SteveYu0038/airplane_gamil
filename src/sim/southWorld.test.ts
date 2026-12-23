// 世界資料 v04（W2）：高雄小港、澎湖區域、中南部城市與地標
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LANDCOVER,
  approachCeiling,
  getAirports,
  getLakes,
  getWorldRegions,
  isAtLakeLevel,
  isInAirportSite,
  isInAnyRunwayCorridor,
  sampleDryland,
  sampleGroundCover,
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
const airport = (id: string) => getAirports().find((a) => a.id === id)!;

test('高雄小港：跑道 09/27、3,150 m，場站內壓平且地表為機場，場站外恢復原地形', () => {
  withWorld(() => {
    const k = airport('kaohsiung');
    assert.deepEqual(k.designators, ['09', '27']);
    assert.equal(k.length_m, 3150);
    assert.ok(Math.abs(k.heading_deg - 92) < 1.5, `航向 ${k.heading_deg}`);
    assert.ok(k.site?.flatten);
    const t = (k.heading_deg * Math.PI) / 180;
    // V8（world_layout_v08）：依 OSM，航廈區在跑道南側（航向右側）；右側 600 m 在場站內，高度等於機場標高、地表為機場
    assert.equal(k.taxiway_side, 1);
    const nx = k.x + Math.cos(t) * 600;
    const nz = k.z + Math.sin(t) * 600;
    assert.ok(isInAirportSite(nx, nz, 0));
    assert.ok(Math.abs(sampleTerrainHeight(nx, nz) - k.elevation_m) < 0.01);
    assert.equal(sampleLandcover(nx, nz), LANDCOVER.airport);
    // 場站外（跑道北側 400 m，舊推估的航廈區，現為市區）不受影響
    const fx2 = k.x + Math.cos(t) * -400;
    const fz2 = k.z + Math.sin(t) * -400;
    assert.ok(!isInAirportSite(fx2, fz2, 0));
    assert.notEqual(sampleLandcover(fx2, fz2), LANDCOVER.airport);
  });
});

test('澎湖區域：位於高雄西北方約 55～75 km，跑道 02/20 全段平坦、為鋪面', () => {
  withWorld(() => {
    assert.ok(getWorldRegions().some((r) => r.id === 'penghu'));
    const p = airport('penghu');
    const k = airport('kaohsiung');
    const d = Math.hypot(p.x - k.x, p.z - k.z);
    assert.ok(d > 55000 && d < 75000, `高雄—澎湖 ${(d / 1000).toFixed(1)} km`);
    assert.ok(p.x < k.x && p.z < k.z, '澎湖在高雄西北方');
    assert.deepEqual(p.designators, ['02', '20']);
    const t = (p.heading_deg * Math.PI) / 180;
    for (const f of [-0.48, -0.25, 0, 0.25, 0.48]) {
      const x = p.x + Math.sin(t) * p.length_m * f;
      const z = p.z - Math.cos(t) * p.length_m * f;
      assert.ok(Math.abs(sampleTerrainHeight(x, z) - p.elevation_m) < 0.6, `澎湖跑道 ${f}`);
      assert.equal(sampleLandcover(x, z), LANDCOVER.airport);
    }
    // V8：航廈與停機坪在跑道東側（航向右側），場站壓平到機場標高（region_penghu_v01 只壓平舊推估的左側）
    assert.equal(p.taxiway_side, 1);
    assert.ok(p.site?.flatten);
    const ex = p.x + Math.cos(t) * 500 - Math.sin(t) * 400;
    const ez = p.z + Math.sin(t) * 500 + Math.cos(t) * 400;
    assert.ok(isInAirportSite(ex, ez, 0));
    assert.ok(Math.abs(sampleTerrainHeight(ex, ez) - p.elevation_m) < 0.01);
    // 澎湖與台灣之間為海
    const mid = { x: (p.x + k.x) / 2, z: (p.z + k.z) / 2 };
    assert.equal(sampleLandcover(mid.x, mid.z), LANDCOVER.sea);
  });
});

test('澎湖跨海大橋：兩端在陸地、中段為海，跨海段約 1.5～3 km', () => {
  withWorld(() => {
    const b = fx.layout.bridges!.find((x) => x.id === 'penghu_bridge')!;
    assert.equal(b.style, 'girder');
    for (const end of [b.a, b.b]) assert.notEqual(sampleLandcover(end.x, end.z), LANDCOVER.sea);
    const span = Math.hypot(b.b.x - b.a.x, b.b.z - b.a.z);
    assert.ok(span > 1500 && span < 3000, `跨海段 ${span.toFixed(0)} m`);
    assert.equal(sampleLandcover((b.a.x + b.b.x) / 2, (b.a.z + b.b.z) / 2), LANDCOVER.sea);
  });
});

test('中南部城市：12 座城市音區位於陸地城市格，澎湖 4 個鄉鎮在澎湖區域', () => {
  withWorld(() => {
    const south = fx.layout.sound_zones.filter((z) => z.id.startsWith('city_s_'));
    assert.equal(south.length, 12);
    const urbanHits = south.filter((z) => sampleLandcover(z.x, z.z) === LANDCOVER.urban).length;
    assert.ok(urbanHits >= 10, `城市中心在城市格：${urbanHits}/12`);
    const ph = fx.layout.sound_zones.filter((z) => z.id.startsWith('city_penghu_'));
    assert.equal(ph.length, 4);
    for (const z of ph) assert.equal(z.region, 'penghu');
  });
});

test('日月潭：湖面平坦（不加地形細部起伏）', () => {
  withWorld(() => {
    const lake = getLakes().find((l) => l.id === 'sun_moon_lake')!;
    assert.ok(lake.water_level_m! > 500 && lake.water_level_m! < 700, `湖面 ${lake.water_level_m}`);
    let flat = 0;
    for (let i = -5; i <= 5; i++) {
      const h = sampleTerrainHeight(lake.x + i * 60, lake.z);
      if (Math.abs(h - lake.water_level_m!) < 0.8) flat++;
    }
    assert.ok(flat >= 5, `湖心東西向 11 點中有 ${flat} 點在湖面`);
  });
});

test('畫面用地表分類：沙灘只留在海面附近，往內是防風林與農地；其他分類與主題島不變', () => {
  withWorld(() => {
    const n: Record<number, number> = {};
    // 雲林沿海低地：資料整片標為沙灘
    for (let x = -60000; x <= -50000; x += 100) {
      for (let z = 76000; z <= 86000; z += 100) {
        const raw = sampleLandcover(x, z);
        const c = sampleGroundCover(x, z);
        if (raw !== LANDCOVER.beach) {
          assert.equal(c, raw);
          continue;
        }
        n[c] = (n[c] ?? 0) + 1;
      }
    }
    assert.ok(n[LANDCOVER.beach] > 0 && n[LANDCOVER.coastal] > 0 && n[LANDCOVER.farmland] > 0, JSON.stringify(n));
    assert.ok(n[LANDCOVER.farmland] > n[LANDCOVER.beach], '寬闊低地大多不再是沙灘');
    for (const r of getWorldRegions().filter((q) => q.id.startsWith('isl_'))) {
      const g = r;
      for (let i = 0; i < 400; i++) {
        const x = g.originX + ((i * 37) % (g.cols - 1)) * g.spacing;
        const z = g.originZ + ((i * 61) % (g.rows - 1)) * g.spacing;
        assert.equal(sampleGroundCover(x, z), sampleLandcover(x, z), r.id);
      }
    }
  });
});

test('進場面：跑道兩側與跑道頭外淨空；往外 2% 升高，低矮房屋可以、高樓不行；離跑道遠處不受限', () => {
  withWorld(() => {
    const a = airport('songshan');
    const t = (a.heading_deg * Math.PI) / 180;
    // 跑道頭外 d 公尺、側向 across 公尺
    const at = (d: number, across: number): [number, number] => {
      const along = a.length_m / 2 + d;
      return [a.x + Math.sin(t) * along + Math.cos(t) * across, a.z - Math.cos(t) * along + Math.sin(t) * across];
    };
    assert.equal(approachCeiling(...at(-500, 200)), -Infinity, '跑道旁');
    assert.equal(approachCeiling(...at(300, 0)), -Infinity, '跑道頭外 300 m');
    const near = approachCeiling(...at(600, 0));
    const far = approachCeiling(...at(2600, 0));
    assert.ok(Math.abs(far - near - 40) < 0.5, `2 km 升高 40 m：${near} → ${far}`);
    assert.equal(approachCeiling(...at(3200, 0)), Infinity);
    assert.equal(approachCeiling(...at(1000, 600)), Infinity, '進場面外側');
    // 跑道頭外 2 km：上限約 39 m，透天厝可以、15 層大樓不行
    const p = at(2000, 0);
    const room = approachCeiling(...p) - sampleTerrainHeight(...p);
    assert.equal(isInAnyRunwayCorridor(...p, room - 1), false);
    assert.equal(isInAnyRunwayCorridor(...p, room + 1), true);
    assert.equal(isInAnyRunwayCorridor(...at(6000, 0), 400), false);
  });
});

test('旱作程度：澎湖 1、金門 0.5，本島為 0', () => {
  withWorld(() => {
    const at = (id: string) => sampleDryland(airport(id).x, airport(id).z);
    assert.equal(at('penghu'), 1);
    assert.equal(at('kinmen'), 0.5);
    assert.equal(at('kaohsiung'), 0);
    assert.equal(at('songshan'), 0);
  });
});

test('湖面附近：岸邊 0.8 m 以下不種樹，較高的岸坡與湖外可以', () => {
  withWorld(() => {
    const l = getLakes()[0];
    const y = l.water_level_m!;
    assert.equal(isAtLakeLevel(l.x, l.z, y - 0.5), true);
    assert.equal(isAtLakeLevel(l.x, l.z, y + 0.5), true);
    assert.equal(isAtLakeLevel(l.x, l.z, y + 3), false);
    assert.equal(isAtLakeLevel(l.x + 20000, l.z, y - 5), false);
  });
});

test('高雄港碼頭：岸線朝海、後線在陸地、碼頭面高於地形；場地內外判定與方向一致', async () => {
  const { planTerminals, portTerminals, terminalToWorld, isInPortYard, touchesPort, nearRunwayPath } = await import('../scene/portLayout');
  const { planTerminal, CRANE_Z, CRANE_MIN_PITCH_M, BERTH_OFFSET_M, SHIP } = await import('../scene/port/terminalPlan');
  withWorld(() => {
    const port = fx.layout.landmarks.find((l) => l.id === 'kaohsiung_port')!;
    const terminals = planTerminals(port);
    assert.equal(terminals.length, 3);
    assert.deepEqual(portTerminals(), terminals);
    for (const t of terminals) {
      const at = (lx: number, lz: number) => terminalToWorld(t, lx, lz);
      const half = t.length / 2;
      for (let lx = -half; lx <= half; lx += 20) {
        for (let lz = 0; lz <= t.depth; lz += 20) assert.ok(sampleTerrainHeight(...at(lx, lz)) < t.top, `${t.id} (${lx.toFixed(0)}, ${lz}) 地形穿出碼頭面`);
      }
      assert.ok(t.top >= 3 && t.top < 8, `${t.id} 碼頭面 ${t.top}`);
      assert.ok(sampleTerrainHeight(...at(0, t.depth)) > 0, `${t.id} 後線應為陸地`);
      assert.equal(isInPortYard(...at(0, t.depth - 2)), true);
      assert.equal(isInPortYard(...at(half - 2, 2)), true);
      assert.equal(isInPortYard(...at(0, -5)), false);
      assert.equal(isInPortYard(...at(0, -5), 10), true);
      assert.ok(touchesPort(t.x, t.z, t.x, t.z));

      const plan = planTerminal(t);
      assert.ok(plan.ships.length >= 1 && plan.cranes.length >= 3, `${t.id} 船 ${plan.ships.length}、起重機 ${plan.cranes.length}`);
      for (const [i, c] of plan.cranes.entries()) {
        assert.equal(nearRunwayPath(...at(c.x, CRANE_Z)), false, `${t.id} 起重機 ${i} 太靠近跑道延伸線`);
        if (i) assert.ok(c.x - plan.cranes[i - 1].x >= CRANE_MIN_PITCH_M, `${t.id} 起重機 ${i - 1}、${i} 相撞`);
      }
      for (const [i, s] of plan.ships.entries()) {
        // 船身兩端與外舷都在水上，且相鄰兩船不重疊
        for (const lx of [-1, 0, 1]) assert.ok(sampleTerrainHeight(...at(s.x + (lx * SHIP.length) / 2, -BERTH_OFFSET_M - SHIP.halfBeam)) < 0, `${t.id} 船 ${i} 靠到陸地`);
        if (i) assert.ok(s.x - plan.ships[i - 1].x > SHIP.length + 20);
      }
      for (const b of plan.blocks) assert.ok(Math.abs(b.x) + (b.bays * 12.62) / 2 < half && b.z + 15 < t.depth, `${t.id} 堆場超出場地`);
    }
    assert.equal(isInPortYard(port.x + 9000, port.z), false);
    assert.equal(touchesPort(port.x + 9000, port.z, port.x + 9600, port.z + 600), false);
  });
});
