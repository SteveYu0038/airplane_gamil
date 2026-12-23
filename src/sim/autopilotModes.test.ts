// 自動駕駛補強測試（第二輪 C2）：模式切換與狀態、各機型速度表夾限、側向截獲、
// 以及「世界資料中每一座機場、每一個跑道端」的自動降落（資料驅動，日後新增或移動機場自動涵蓋）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { AIRCRAFT_CATALOG, getAircraftEntry } from './aircraftCatalog';
import { AutopilotController, type AutolandPhase } from './autopilot';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  FIXED_TIME_STEP,
  stepFlightPhysics,
  type AircraftPhysicsState,
  type AutobrakeMode,
  type FlapSetting,
} from './flightPhysics';
import { createSpawnState } from './spawn';
import { getAirports, setWorldDataForTesting, type WorldAirport } from './terrainData';
import { loadWorldFixture } from './worldFixture';
import { headingDiff, runwayEnds } from '../guidance/navMath';

const DT = FIXED_TIME_STEP;
const MAIN: WorldAirport[] = [
  { id: 'main', x: 0, z: 1380, heading_deg: 360, length_m: 3000, width_m: 45, elevation_m: 8 },
];

function applyApDiscrete(
  state: AircraftPhysicsState,
  desiredFlaps?: FlapSetting,
  desiredGear?: boolean,
  desiredAutobrake?: AutobrakeMode,
): void {
  if (desiredFlaps !== undefined) state.flaps = desiredFlaps;
  if (desiredGear !== undefined && !(state.onGround && state.gearDeployed)) state.gearDeployed = desiredGear;
  if (desiredAutobrake !== undefined) state.autobrake = desiredAutobrake;
}

function airSpawn(id: string, x: number, z: number, altitudeFt: number, headingDeg: number) {
  const entry = getAircraftEntry(id);
  const s = createSpawnState(
    {
      kind: 'air',
      x,
      z,
      altitudeFt,
      headingDeg,
      speedKt: entry.guideSpeeds.flaps2,
      flaps: 1,
      gearDown: false,
      throttle: 0.48,
      pitchDeg: 1,
    },
    entry.config,
  );
  return { entry, s };
}

test('自動駕駛狀態：hold → autoland → 解除 → 重設，各模式狀態欄位正確', () => {
  const { entry, s } = airSpawn('a320neo', 0, 12000, 2500, 360);
  const ap = new AutopilotController();
  const tel = computeFlightTelemetry(s);

  assert.equal(ap.isEnabled(), false);
  assert.equal(ap.getStatus().pilotMode, 'manual');

  ap.engageHold(s, tel, entry.guideSpeeds);
  let st = ap.getStatus();
  assert.equal(st.enabled, true);
  assert.equal(st.pilotMode, 'autopilot');
  assert.equal(st.mode, 'hold');
  assert.equal(st.autolandPhase, null, 'hold 模式不應有自動降落階段');
  assert.equal(st.runwayLabel, null);

  assert.equal(ap.engageAutoland(s, tel, entry.guideSpeeds, MAIN, null, 'main'), true);
  st = ap.getStatus();
  assert.equal(st.mode, 'autoland');
  assert.equal(st.autolandPhase, 'intercept', '空中啟用應從截獲階段開始');
  assert.equal(st.targetSpeedKt, entry.guideSpeeds.vapp);
  assert.match(st.runwayLabel ?? '', /跑道 36/);

  ap.disengage();
  st = ap.getStatus();
  assert.equal(st.enabled, false);
  assert.equal(st.statusText, '手動駕駛');
  const out = ap.step({ state: s, telemetry: tel, dt: DT, guideSpeeds: entry.guideSpeeds, airports: MAIN });
  assert.deepEqual(out.input, { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false }, '解除後不得輸出操縱量');

  ap.reset();
  assert.equal(ap.getMode(), 'hold');
  assert.equal(ap.engageAutoland(s, tel, entry.guideSpeeds, [], null, null), false, '沒有機場時不得啟用自動降落');
  assert.equal(ap.isEnabled(), false);
});

for (const entry of AIRCRAFT_CATALOG) {
  test(`自動駕駛速度表：${entry.id} 的目標速度、高度、航向夾限符合機型速度表`, () => {
    const g = entry.guideSpeeds;
    assert.ok(g.vr < g.flaps2 && g.vapp < g.flaps1 && g.flaps1 < g.cruiseKt, `${entry.id} 速度表順序異常`);
    const ap = new AutopilotController();
    const s = createInitialAircraftState(entry.config);
    const tel = computeFlightTelemetry(s);
    ap.engageHold(s, tel, g);
    const engaged = ap.getStatus().targetSpeedKt;
    assert.ok(engaged >= g.vapp && engaged <= g.cruiseKt + 30, `${entry.id} 啟用 hold 的目標速度 ${engaged} 超出範圍`);

    ap.adjustTargets({ speedKt: 0, altitudeFt: 100, headingDeg: -10 }, g);
    let st = ap.getStatus();
    assert.equal(st.targetSpeedKt, g.vapp - 5);
    assert.equal(st.targetAltitudeFt, 500);
    assert.ok(Math.abs(headingDiff(st.targetHeadingDeg, 350)) < 1e-6);

    ap.adjustTargets({ speedKt: 9999, altitudeFt: 99999 }, g);
    st = ap.getStatus();
    assert.equal(st.targetSpeedKt, g.cruiseKt + 60);
    assert.equal(st.targetAltitudeFt, 35000);

    ap.adjustTargets({ speedDeltaKt: -20, altitudeDeltaFt: -1000, headingDeltaDeg: 30 }, g);
    st = ap.getStatus();
    assert.equal(st.targetSpeedKt, g.cruiseKt + 40);
    assert.equal(st.targetAltitudeFt, 34000);
    assert.ok(Math.abs(headingDiff(st.targetHeadingDeg, 20)) < 1e-6);
  });
}

test('自動降落側向截獲：偏離中心線 1.5 km、航向差 40° 起始，依序經過截獲 → 下滑道 → 平飄 → 滾行並完成', () => {
  // 跑道 36 跑道頭 z = 2880；起點在跑道頭前 10 km、偏東 1.5 km
  const { entry, s } = airSpawn('a320neo', 1500, 2880 + 10000, 2200, 320);
  const ap = new AutopilotController();
  let tel = computeFlightTelemetry(s);
  assert.equal(ap.engageAutoland(s, tel, entry.guideSpeeds, MAIN, null, 'main'), true);

  // 啟用當下即為截獲階段；之後每步記錄階段變化
  const phases: AutolandPhase[] = [ap.getStatus().autolandPhase!];
  let completed = false;
  for (let t = 0; t < 260; t += DT) {
    tel = computeFlightTelemetry(s);
    const out = ap.step({ state: s, telemetry: tel, dt: DT, guideSpeeds: entry.guideSpeeds, airports: MAIN });
    const ph = out.status.autolandPhase;
    if (ph && phases[phases.length - 1] !== ph) phases.push(ph);
    applyApDiscrete(s, out.desiredFlaps, out.desiredGear, out.desiredAutobrake);
    stepFlightPhysics(s, out.input, DT);
    assert.equal(s.crashed, false, `截獲測試墜毀：${s.crashReason}（t=${t.toFixed(1)} s）`);
    if (out.event === 'autolandComplete') {
      completed = true;
      break;
    }
  }
  const order: AutolandPhase[] = ['intercept', 'glideslope', 'flare', 'rollout'];
  let idx = -1;
  for (const p of phases) {
    const i = order.indexOf(p);
    if (i < 0) continue;
    assert.ok(i >= idx, `自動降落階段倒退：${phases.join(' → ')}`);
    idx = i;
  }
  for (const p of order) assert.ok(phases.includes(p), `缺少階段 ${p}：${phases.join(' → ')}`);
  assert.equal(completed, true, `應完成自動降落（階段：${phases.join(' → ')}）`);
  assert.ok(Math.abs(s.position.x) < 22.5, `煞停時偏離中心線 ${s.position.x.toFixed(1)} m`);
});

// 世界資料中每一座機場的兩個跑道端：從五邊 7 km 自動降落（資料驅動）。
// 機場位置調整（例如金門移位）或新增機場時，本測試會自動涵蓋。
const fx = loadWorldFixture();
setWorldDataForTesting(fx);
const WORLD_AIRPORTS = getAirports().slice();
setWorldDataForTesting(null);

for (const airport of WORLD_AIRPORTS) {
  for (const end of runwayEnds(airport)) {
    test(`自動降落（世界資料）：${end.airportName} 跑道 ${end.runway} 從五邊 7 km 安全接地並煞停於跑道`, () => {
      setWorldDataForTesting(fx);
      try {
        const DIST = 7000;
        const fxDir = Math.sin((end.headingDeg * Math.PI) / 180);
        const fzDir = -Math.cos((end.headingDeg * Math.PI) / 180);
        const x0 = end.thresholdX - fxDir * DIST;
        const z0 = end.thresholdZ - fzDir * DIST;
        const altFt = end.elevationM * 3.28084 + DIST * Math.tan((end.glideDeg * Math.PI) / 180) * 3.28084;
        const { entry, s } = airSpawn('a320neo', x0, z0, altFt, end.headingDeg);
        const ap = new AutopilotController();
        let tel = computeFlightTelemetry(s);
        assert.equal(ap.engageAutoland(s, tel, entry.guideSpeeds, WORLD_AIRPORTS, end, airport.id), true);

        let touchdownOnRunway: boolean | null = null;
        let touchdownFpm = 0;
        let completed = false;
        for (let t = 0; t < 200; t += DT) {
          const prevOnGround = s.onGround;
          tel = computeFlightTelemetry(s);
          const out = ap.step({ state: s, telemetry: tel, dt: DT, guideSpeeds: entry.guideSpeeds, airports: WORLD_AIRPORTS, landingEnd: end });
          applyApDiscrete(s, out.desiredFlaps, out.desiredGear, out.desiredAutobrake);
          stepFlightPhysics(s, out.input, DT);
          assert.equal(s.crashed, false, `${end.airportName} ${end.runway} 墜毀：${s.crashReason}（t=${t.toFixed(1)} s）`);
          const next = computeFlightTelemetry(s);
          if (!prevOnGround && next.onGround && touchdownOnRunway === null) {
            touchdownOnRunway = next.onRunway;
            touchdownFpm = Math.abs(next.lastTouchdownFpm ?? next.verticalSpeedFpm);
          }
          if (out.event === 'autolandComplete') {
            completed = true;
            break;
          }
        }
        assert.equal(touchdownOnRunway, true, `${end.airportName} ${end.runway} 應接地於跑道鋪面內`);
        assert.ok(touchdownFpm < 500, `${end.airportName} ${end.runway} 接地下沉率過重：${touchdownFpm.toFixed(0)} fpm`);
        assert.equal(completed, true, `${end.airportName} ${end.runway} 應煞停完成`);
        assert.equal(computeFlightTelemetry(s).onRunway, true, '煞停後應仍在跑道內');
      } finally {
        setWorldDataForTesting(null);
      }
    });
  }
}

for (const id of ['a320neo', 'a350_1000'] as const) {
  test(`自動起飛：${id} 自主滑行、離地、收輪收襟翼並完成爬升`, () => {
    const entry = getAircraftEntry(id);
    const ap = new AutopilotController();
    const s = createInitialAircraftState(entry.config);
    let tel = computeFlightTelemetry(s);
    ap.engageTakeoff(s, tel, entry.guideSpeeds);
    let completed = false;
    for (let t = 0; t < 200; t += DT) {
      tel = computeFlightTelemetry(s);
      const out = ap.step({ state: s, telemetry: tel, dt: DT, guideSpeeds: entry.guideSpeeds, airports: MAIN });
      applyApDiscrete(s, out.desiredFlaps, out.desiredGear, out.desiredAutobrake);
      stepFlightPhysics(s, out.input, DT);
      assert.equal(s.crashed, false, `${id} 自動起飛墜毀：${s.crashReason}`);
      if (out.event === 'takeoffComplete') {
        completed = true;
        break;
      }
    }
    assert.equal(completed, true, `${id} 應完成自動起飛程序`);
    assert.equal(s.gearDeployed, false);
    assert.equal(s.flaps, 0);
    assert.equal(ap.getMode(), 'hold', '起飛完成後應轉為 hold');
  });
}

test('自動降落選場：沒有指定目的地時，優先降落在正在進場的跑道', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    const airports = getAirports();
    const songshan = airports.find((a) => a.id === 'songshan')!;
    const [end] = runwayEnds(songshan).filter((e) => Math.abs(headingDiff(e.headingDeg, songshan.heading_deg)) < 1);
    const rad = (end.headingDeg * Math.PI) / 180;
    // 松山 10 五邊：離跑道頭 7.2 km；此處離主機場的直線距離比松山更近
    const x = end.thresholdX - Math.sin(rad) * 7200;
    const z = end.thresholdZ + Math.cos(rad) * 7200;
    const main = airports.find((a) => a.id === 'main')!;
    assert.ok(Math.hypot(main.x - x, main.z - z) < Math.hypot(songshan.x - x, songshan.z - z), '前提：主機場較近');

    const engage = (px: number, pz: number, heading: number, windFrom: number, windKt: number, dest?: string) => {
      const { entry, s } = airSpawn('a320neo', px, pz, 1400, heading);
      const tel = { ...computeFlightTelemetry(s), windFromDeg: windFrom, windSpeedKt: windKt };
      const ap = new AutopilotController();
      assert.ok(ap.engageAutoland(s, tel, entry.guideSpeeds, airports, null, dest));
      return ap.getStatus().statusText;
    };
    assert.match(engage(x, z, end.headingDeg, 0, 0), new RegExp(`${end.airportName} 跑道 ${end.runway}`));
    // 已指定目的地：以目的地為準
    assert.doesNotMatch(engage(x, z, end.headingDeg, 0, 0, 'main'), new RegExp(end.airportName));
    // 順風 20 kt：仍降落松山，但改由另一端
    const tail = engage(x, z, end.headingDeg, end.headingDeg + 180, 20);
    assert.match(tail, new RegExp(end.airportName));
    assert.doesNotMatch(tail, new RegExp(`跑道 ${end.runway}`));
    // 背對松山飛行：不算進場，取最近的機場
    assert.doesNotMatch(engage(x, z, end.headingDeg + 180, 0, 0), new RegExp(end.airportName));
  } finally {
    setWorldDataForTesting(null);
  }
});
