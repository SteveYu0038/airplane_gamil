import assert from 'node:assert/strict';
import test from 'node:test';
import { AIRCRAFT_CATALOG } from '../sim/aircraftCatalog';
import { computeFlightTelemetry, stepFlightPhysics } from '../sim/flightPhysics';
import { scenarioSpawnSpec } from '../sim/scenarioSpawn';
import { createSpawnState } from '../sim/spawn';
import { getAirports, setWorldDataForTesting } from '../sim/terrainData';
import { CALM_WEATHER } from '../sim/wind';
import { loadWorldFixture } from '../sim/worldFixture';
import { runwayEnds } from '../guidance/navMath';
import { DEFAULT_SETTINGS, parseSettings } from './settings';
import {
  departureWind,
  describeRunwayWind,
  parseLaunchPlan,
  routeEstimate,
  runwayMargin,
  runwayOptions,
  scenarioStart,
} from './launchPlan';

setWorldDataForTesting(loadWorldFixture());
const airport = (id: string) => getAirports().find((a) => a.id === id)!;

test('起飛計畫：依風向建議逆風的跑道方向', () => {
  // 主機場 36／18：北風 12 節
  const north = runwayOptions(airport('main'), { windFromDeg: 0, windSpeedKt: 12 });
  assert.equal(north[0].end.runway, '36');
  assert.deepEqual([north[0].headwindKt, north[1].headwindKt], [12, -12]);
  assert.deepEqual(north.map((o) => o.recommended), [true, false]);
  assert.equal(describeRunwayWind(north[1]), '順風 12 節');
  // 東南風：18 跑道逆風，側風來自左側（東方）
  const se = runwayOptions(airport('main'), { windFromDeg: 135, windSpeedKt: 10 });
  assert.deepEqual(se.map((o) => o.recommended), [false, true]);
  assert.equal(se[1].crosswindFrom, 'left');
  assert.equal(describeRunwayWind(se[1]), '逆風 7 節、左側風 7 節');
});

test('起飛計畫：無風時不建議特定方向；天候型態會附加風速', () => {
  const calm = runwayOptions(airport('hualien'), { windFromDeg: 90, windSpeedKt: 0 });
  assert.ok(calm.every((o) => !o.recommended));
  assert.equal(describeRunwayWind(calm[0]), '無風');
  assert.equal(departureWind({ ...CALM_WEATHER, windSpeedKt: 4 }, 'clear').windSpeedKt, 4);
  assert.ok(departureWind({ ...CALM_WEATHER, windSpeedKt: 4 }, 'rain').windSpeedKt > 4);
});

test('起飛計畫：三種情境的起點都在跑道延長線上', () => {
  for (const a of getAirports()) {
    for (const end of runwayEnds(a)) {
      const h = (end.headingDeg * Math.PI) / 180;
      const guide = AIRCRAFT_CATALOG[0].guideSpeeds;
      for (const scenario of ['runway', 'approach', 'cruise'] as const) {
        const p = scenarioStart(end, scenario, guide);
        const cross = (p.x - end.thresholdX) * Math.cos(h) + (p.z - end.thresholdZ) * Math.sin(h);
        assert.ok(Math.abs(cross) < 1, `${a.id} ${end.runway} ${scenario}`);
        assert.equal(p.altitudeFt === null, scenario === 'runway');
      }
    }
  }
});

test('起飛計畫：機型目錄的起飛距離與物理相符，且所有機場都足夠', () => {
  const end = runwayEnds(airport('main'))[0];
  for (const { shortName, config, guideSpeeds } of AIRCRAFT_CATALOG) {
    const s = createSpawnState(scenarioSpawnSpec('runway', guideSpeeds, end), config);
    const start = { x: s.position.x, z: s.position.z };
    const input = { throttleDelta: 1, pitch: 0, roll: 0, yaw: 0, brake: false };
    let t = computeFlightTelemetry(s);
    for (let sec = 0; sec < 90 && t.aglFeet < 35; sec += 1 / 120) {
      input.pitch = t.airspeedKnots >= guideSpeeds.vr && t.pitchDeg < 12 ? 0.6 : 0;
      stepFlightPhysics(s, input, 1 / 120);
      t = computeFlightTelemetry(s);
    }
    const need = Math.hypot(s.position.x - start.x, s.position.z - start.z);
    assert.ok(need <= guideSpeeds.takeoffDistanceM && need > guideSpeeds.takeoffDistanceM * 0.9, `${shortName} 實測 ${need.toFixed(0)} m`);
    for (const a of getAirports()) assert.notEqual(runwayMargin(a.length_m, guideSpeeds), 'short', `${shortName} ${a.id}`);
  }
  assert.equal(runwayMargin(2000, AIRCRAFT_CATALOG[1].guideSpeeds), 'adequate');
});

test('起飛計畫：航程距離與時間估算', () => {
  const r = routeEstimate(airport('main'), airport('kinmen'), 260);
  assert.ok(Math.abs(r.distanceM - 38_250) < 300);
  assert.equal(r.minutes, 5);
});

test('起飛計畫：存檔驗證，不合法的內容退回預設', () => {
  assert.deepEqual(parseLaunchPlan(null, 'light_trainer'), {
    aircraftId: 'light_trainer',
    departure: { airportId: 'main', endIndex: 0 },
    scenario: 'runway',
    destinationId: null,
  });
  const ok = parseLaunchPlan({ departure: { airportId: 'kinmen', endIndex: 1 }, scenario: 'approach', destinationId: 'penghu' }, 'a320neo');
  assert.deepEqual(ok.departure, { airportId: 'kinmen', endIndex: 1 });
  assert.equal(ok.destinationId, 'penghu');
  const bad = parseLaunchPlan({ departure: { airportId: 'nowhere' }, scenario: 'x', destinationId: 'main' }, 'a320neo');
  assert.deepEqual([bad.departure.airportId, bad.scenario, bad.destinationId], ['main', 'runway', null]);
  // 設定檔：舊存檔沒有新欄位時照常讀取
  const old = parseSettings({ aircraftId: 'a350_1000' });
  assert.equal(old.onboarded, false);
  assert.equal(old.launch.aircraftId, 'a350_1000');
  assert.equal(DEFAULT_SETTINGS.launch.scenario, 'runway');
});
