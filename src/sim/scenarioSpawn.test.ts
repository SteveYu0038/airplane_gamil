import test from 'node:test';
import assert from 'node:assert/strict';
import { getAircraftEntry } from './aircraftCatalog';
import { defaultDepartureEnd, scenarioSpawnSpec } from './scenarioSpawn';
import { createSpawnState } from './spawn';
import { createInitialAircraftState } from './flightPhysics';
import { getAirports, setWorldDataForTesting } from './terrainData';
import { loadWorldFixture } from './worldFixture';
import { runwayEnds } from '../guidance/navMath';

const guide = getAircraftEntry('a320neo').guideSpeeds;

test('起飛情境（預設主機場 36）：與原本 FlightEngine 寫死的起點相同', () => {
  const end = defaultDepartureEnd();
  assert.equal(end.runway, '36');
  const rwy = scenarioSpawnSpec('runway', guide, end);
  assert.deepEqual(rwy, { kind: 'runway', x: 0, z: 2820, headingDeg: 0 });
  const a = createSpawnState(rwy);
  const b = createInitialAircraftState();
  assert.ok(a.position.distanceTo(b.position) < 1e-6, '跑道起點應與初始狀態相同');
  assert.ok(Math.abs(a.quaternion.angleTo(b.quaternion)) < 1e-6);

  const app = scenarioSpawnSpec('approach', guide, end);
  assert.equal(app.kind, 'air');
  if (app.kind === 'air') {
    assert.ok(Math.abs(app.x) < 1e-6 && Math.abs(app.z - 10380) < 1e-6);
    assert.equal(app.altitudeFt, 1450);
    assert.equal(app.speedKt, guide.flaps2);
  }
  const cru = scenarioSpawnSpec('cruise', guide, end);
  if (cru.kind === 'air') {
    assert.ok(Math.abs(cru.z - 14880) < 1e-6);
    assert.equal(cru.altitudeFt, 3500);
    assert.equal(cru.speedKt, guide.cruiseKt);
  }
});

test('起飛情境（世界資料每座機場每個跑道端）：跑道起點在跑道內、空中起點在延長中心線上', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    for (const a of getAirports()) {
      for (const end of runwayEnds(a)) {
        const rwy = scenarioSpawnSpec('runway', guide, end);
        const s = createSpawnState(rwy);
        const along = (s.position.x - a.x) * Math.sin((a.heading_deg * Math.PI) / 180) - (s.position.z - a.z) * Math.cos((a.heading_deg * Math.PI) / 180);
        assert.ok(Math.abs(along) < a.length_m / 2, `${a.id} ${end.runway} 跑道起點不在跑道內`);
        const app = scenarioSpawnSpec('approach', guide, end);
        if (app.kind !== 'air') throw new Error('approach 應為空中起點');
        const d = Math.hypot(app.x - end.thresholdX, app.z - end.thresholdZ);
        assert.ok(Math.abs(d - 7500) < 1e-6, `${a.id} ${end.runway} 進場距離 ${d}`);
        assert.ok(app.altitudeFt > end.elevationM * 3.28084 + 1000, `${a.id} ${end.runway} 進場高度過低`);
      }
    }
  } finally {
    setWorldDataForTesting(null);
  }
});
