import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  AIRCRAFT_CATALOG,
  DEFAULT_AIRCRAFT_ID,
  getAircraftEntry,
  parseAircraftId,
} from './aircraftCatalog';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  FIXED_TIME_STEP,
  getAircraftProfile,
  stepFlightPhysics,
  type FlightControlInput,
} from './flightPhysics';
import { createSpawnState } from './spawn';
import { RUNWAY_CONFIG, sampleTerrainHeight } from './terrainData';

const DT = FIXED_TIME_STEP;

function neutral(): FlightControlInput {
  return { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false };
}

test('機型目錄：內建機型完整、parseAircraftId 正確驗證與退回預設', () => {
  assert.ok(AIRCRAFT_CATALOG.length >= 4);
  assert.equal(parseAircraftId('a320neo'), 'a320neo');
  assert.equal(parseAircraftId('a350_1000'), 'a350_1000');
  assert.equal(parseAircraftId('regional_jet'), 'regional_jet');
  assert.equal(parseAircraftId('light_trainer'), 'light_trainer');
  assert.equal(parseAircraftId('unknown_jet'), DEFAULT_AIRCRAFT_ID);
  assert.equal(parseAircraftId(null), DEFAULT_AIRCRAFT_ID);
  assert.equal(getAircraftEntry('unknown').id, DEFAULT_AIRCRAFT_ID);

  for (const entry of AIRCRAFT_CATALOG) {
    assert.ok(entry.guideSpeeds.vr > 40);
    assert.ok(entry.guideSpeeds.vapp > 40);
    assert.ok(entry.config.engines.length >= 1);
    assert.ok(entry.config.contacts.some((c) => c.kind === 'main'));
    assert.ok(entry.config.contacts.some((c) => c.kind === 'nose'));
  }
});

for (const entry of AIRCRAFT_CATALOG) {
  test(`多機型物理（${entry.shortName}）：跑道停放穩定、起飛離地與空中平穩巡航`, () => {
    const profile = getAircraftProfile(entry.config);

    // 1. 跑道靜止停放 3 秒：無彈跳、不墜毀、結構不觸地
    const parked = createInitialAircraftState(entry.config);
    const input = neutral();
    for (let t = 0; t < 3; t += DT) {
      stepFlightPhysics(parked, input, DT);
    }
    assert.equal(parked.crashed, false, parked.crashReason ?? '');
    assert.equal(parked.onGround, true);
    const rootPos = profile.rootOffsetFromCg.clone().applyQuaternion(parked.quaternion).add(parked.position);
    const sag = sampleTerrainHeight(rootPos.x, rootPos.z) - rootPos.y;
    assert.ok(sag > 0.04 && sag < 0.25, `${entry.shortName} 靜態壓縮 ${sag.toFixed(3)} m`);

    // 2. 跑道滿推力起飛：達到 Vr 後抬頭至 10° 應安全離地
    const takeoff = createInitialAircraftState(entry.config);
    takeoff.position.z = RUNWAY_CONFIG.spawnZ;
    let liftedOff = false;
    for (let t = 0; t < 40; t += DT) {
      const tel = computeFlightTelemetry(takeoff);
      const pitch = tel.airspeedKnots >= entry.guideSpeeds.vr && tel.pitchDeg < 10 ? 0.65 : 0;
      stepFlightPhysics(takeoff, { throttleDelta: 0, throttleSet: 1, pitch, roll: 0, yaw: 0, brake: false }, DT);
      assert.equal(takeoff.crashed, false, `${entry.shortName} 起飛墜毀：${takeoff.crashReason}`);
      if (!takeoff.onGround && tel.aglFeet > 30) {
        liftedOff = true;
        break;
      }
    }
    assert.equal(liftedOff, true, `${entry.shortName} 應可在跑道安全離地`);

    // 3. 空中放手巡航（正常律）：保持穩定飛行不墜毀、不失速
    const cruise = createSpawnState(
      {
        kind: 'air',
        x: 0,
        z: 1000,
        altitudeFt: 3000,
        headingDeg: 360,
        speedKt: entry.guideSpeeds.cruiseKt,
        flaps: 0,
        gearDown: false,
        throttle: 0.6,
        pitchDeg: 2,
      },
      entry.config
    );
    for (let t = 0; t < 10; t += DT) {
      stepFlightPhysics(cruise, neutral(), DT);
      assert.equal(cruise.crashed, false, `${entry.shortName} 巡航墜毀：${cruise.crashReason}`);
    }
    const cruiseTel = computeFlightTelemetry(cruise);
    assert.equal(cruiseTel.isStalling, false, `${entry.shortName} 巡航不應失速`);
    assert.ok(Math.abs(cruiseTel.rollDeg) < 3, `${entry.shortName} 放手滾轉角應接近 0`);
  });
}
