import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIXED_TIME_STEP,
  computeFlightTelemetry,
  createInitialAircraftState,
  stepFlightPhysics,
  type FlightControlInput,
  type FlightTelemetry,
} from '../../sim/flightPhysics';
import {
  getAirports,
  getWorldLayout,
  sampleTerrainHeight,
  setWorldDataForTesting,
  type WorldAirport,
} from '../../sim/terrainData';
import { createSpawnState } from '../../sim/spawn';
import { EventBus } from '../eventBus';
import type { GameEvent } from '../gameEvents';
import { bearingDeg, glideAltitudeFt, pointOnCenterline, runwayDesignator, runwayEnd, wrap180, FEET_PER_METER } from './geo';
import { gradeFor, scoreLanding } from './landingScore';
import { buildMissionCatalog, missionSpawnSpec, nextTutorialMission, orderMissionsForMenu } from './missionCatalog';
import { loadWorldFixture } from '../../sim/worldFixture';
import { mergeMissionResult, recordWithBest, sanitizeRecords } from './missionRecords';
import { MissionRunner, type MissionFrame } from './missionRunner';
import type { MissionDefinition, MissionResult } from './missionTypes';

// ---------------------------------------------------------------------------
// 世界資料（與 worldData.test.ts 相同的載入方式）
// ---------------------------------------------------------------------------

const world = loadWorldFixture();
const { layout } = world;

function withWorld<T>(fn: () => T): T {
  setWorldDataForTesting(world);
  try {
    return fn();
  } finally {
    setWorldDataForTesting(null);
  }
}

function catalog(): MissionDefinition[] {
  return withWorld(() => buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()?.landmarks ?? [] }));
}

const BASE_TELEMETRY: FlightTelemetry = computeFlightTelemetry(createInitialAircraftState());

function tel(patch: Partial<FlightTelemetry>): FlightTelemetry {
  return { ...BASE_TELEMETRY, ...patch };
}

const AIRPORTS: WorldAirport[] = layout.airports;

function setup() {
  const bus = new EventBus<GameEvent>();
  const events: GameEvent[] = [];
  bus.onAny((e) => events.push(e));
  const runner = new MissionRunner(bus, () => AIRPORTS);
  const frame = (x: number, z: number, t: Partial<FlightTelemetry>, dt = 0.1): MissionFrame => ({ dt, x, z, telemetry: tel(t) });
  return { bus, events, runner, frame };
}

const prompts = (events: GameEvent[]) =>
  events.filter((e): e is Extract<GameEvent, { type: 'missionPrompt' }> => e.type === 'missionPrompt').map((e) => e.text);

// ---------------------------------------------------------------------------
// 幾何
// ---------------------------------------------------------------------------

test('任務幾何：方位、角度差與跑道編號', () => {
  assert.equal(bearingDeg(0, 0, 0, -100), 0);
  assert.equal(bearingDeg(0, 0, 100, 0), 90);
  assert.equal(bearingDeg(0, 0, 0, 100), 180);
  assert.equal(bearingDeg(0, 0, -100, 0), 270);
  assert.equal(wrap180(350 - 10), -20);
  assert.equal(wrap180(10 - 350), 20);
  assert.equal(runwayDesignator(360), '36');
  assert.equal(runwayDesignator(96), '10');
  assert.equal(runwayDesignator(276), '28');
  assert.equal(runwayDesignator(28), '03');
  assert.equal(runwayDesignator(208), '21');
});

test('任務幾何：主機場 36 跑道頭在南端 z = 2,880，松山 28 跑道頭在東端', () => {
  const main = AIRPORTS.find((a) => a.id === 'main')!;
  const rwy36 = runwayEnd(main, false);
  assert.equal(rwy36.designator, '36');
  assert.ok(Math.abs(rwy36.thresholdX) < 1e-6 && Math.abs(rwy36.thresholdZ - 2880) < 1e-6);
  const songshan = AIRPORTS.find((a) => a.id === 'songshan')!;
  const rwy28 = runwayEnd(songshan, true);
  assert.equal(rwy28.designator, '28');
  assert.ok(rwy28.thresholdX > songshan.x, '28 跑道頭應在東端');
  const fix = pointOnCenterline(rwy28, 5000);
  assert.ok(fix.x > rwy28.thresholdX + 4900, '五邊延長線應在跑道頭東側');
});

// ---------------------------------------------------------------------------
// 任務清單
// ---------------------------------------------------------------------------

test('任務清單：載入世界資料時提供 15 個任務（含金門 3 個、教學 4 個、浮光群島 1 個），編號唯一且都有目標', () => {
  const list = catalog();
  assert.equal(list.length, 15);
  for (const id of ['approach-kinmen', 'tour-kinmen', 'route-songshan-kinmen']) assert.ok(list.some((m) => m.id === id), id);
  assert.equal(new Set(list.map((m) => m.id)).size, list.length);
  for (const m of list) {
    assert.ok(m.objectives.length > 0, m.id);
    assert.ok(m.briefing.length > 0, m.id);
    const spec = withWorld(() => missionSpawnSpec(m, getAirports()));
    assert.ok(spec, `${m.id} 應能找到起點`);
  }
  assert.ok(list.some((m) => m.objectives.some((o) => o.kind === 'orbit')), '應有環繞台北 101 的任務');
});

test('任務清單：沒有世界資料時只保留主機場的任務', () => {
  const list = buildMissionCatalog({ airports: getAirports(), landmarks: [] });
  assert.deepEqual(list.map((m) => m.id), ['takeoff-climb', 'basic-handling', 'circuit-main']);
});

test('任務清單：每個航段的地形最高點比航點最低高度至少低 300 呎', () => {
  withWorld(() => {
    for (const m of buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()!.landmarks })) {
      const spec = missionSpawnSpec(m, getAirports())!;
      let prev = { x: spec.x, z: spec.z };
      for (const o of m.objectives) {
        if (o.kind !== 'waypoint' && o.kind !== 'orbit') continue;
        let maxFt = -Infinity;
        for (let i = 0; i <= 300; i++) {
          const t = i / 300;
          maxFt = Math.max(maxFt, sampleTerrainHeight(prev.x + (o.x - prev.x) * t, prev.z + (o.z - prev.z) * t) * FEET_PER_METER);
        }
        if (o.minFt !== undefined) {
          assert.ok(maxFt + 300 <= o.minFt, `${m.id} →「${o.name}」航段地形 ${Math.round(maxFt)} 呎，最低高度 ${o.minFt} 呎`);
        }
        prev = { x: o.x, z: o.z };
      }
    }
  });
});

test('任務清單：進場任務的 3° 下滑道全程高於地形，起點在跑道延長線上', () => {
  withWorld(() => {
    for (const m of buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()!.landmarks })) {
      if (m.start.kind !== 'air') continue;
      const land = m.objectives.find((o) => o.kind === 'land');
      // 空中起點但不以落地為目標的任務（基本操控教學）不是進場任務
      if (!land) continue;
      assert.ok(land.kind === 'land');
      const airport = getAirports().find((a) => a.id === land.airportId)!;
      const start = m.start;
      const end = [runwayEnd(airport, false), runwayEnd(airport, true)].find((e) => Math.abs(wrap180(e.headingDeg - start.headingDeg)) < 1)!;
      assert.ok(end, `${m.id} 起點航向應對準跑道`);
      const dist = Math.hypot(start.x - end.thresholdX, start.z - end.thresholdZ);
      for (let d = dist; d >= 300; d -= 100) {
        const p = pointOnCenterline(end, d);
        const clearance = glideAltitudeFt(end, d) - Math.max(0, sampleTerrainHeight(p.x, p.z)) * FEET_PER_METER;
        assert.ok(clearance > 100, `${m.id} 距跑道頭 ${Math.round(d)} m 的下滑道淨空只有 ${Math.round(clearance)} 呎`);
      }
      assert.ok(Math.abs(start.altitudeFt - glideAltitudeFt(end, dist)) < 250, `${m.id} 起點高度應接近下滑道`);
    }
  });
});

// ---------------------------------------------------------------------------
// 起點
// ---------------------------------------------------------------------------

function neutral(): FlightControlInput {
  return { throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, brake: false };
}

test('起點：松山 10 跑道起點停在跑道上、航向 096°', () => {
  withWorld(() => {
    const m = buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()!.landmarks }).find((d) => d.id === 'route-songshan-hualien')!;
    const s = createSpawnState(missionSpawnSpec(m, getAirports())!);
    for (let i = 0; i < 120; i++) stepFlightPhysics(s, neutral(), FIXED_TIME_STEP);
    const t = computeFlightTelemetry(s);
    assert.ok(t.onGround && t.onRunway, '應停在跑道上');
    assert.ok(!t.crashed);
    assert.ok(Math.abs(wrap180(t.headingDeg - 96)) < 0.5, `航向 ${t.headingDeg}`);
    assert.ok(t.groundSpeedKnots < 1, '停留煞車應讓飛機維持靜止');
  });
});

test('起點：空中進場起點在中立操縱下 10 秒內保持穩定', () => {
  withWorld(() => {
    for (const m of buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()!.landmarks })) {
      if (m.start.kind !== 'air') continue;
      const s = createSpawnState(missionSpawnSpec(m, getAirports())!);
      const t0 = computeFlightTelemetry(s);
      assert.ok(Math.abs(t0.altitudeFeet - m.start.altitudeFt) < 30, `${m.id} 起點高度 ${t0.altitudeFeet}`);
      for (let i = 0; i < 10 / FIXED_TIME_STEP; i++) stepFlightPhysics(s, neutral(), FIXED_TIME_STEP);
      const t = computeFlightTelemetry(s);
      assert.ok(!t.crashed && !t.onGround, `${m.id} 不應墜毀或觸地`);
      assert.ok(!t.isStalling, `${m.id} 不應失速`);
      assert.ok(Math.abs(t.altitudeFeet - m.start.altitudeFt) < 500, `${m.id} 10 秒後高度 ${Math.round(t.altitudeFeet)} 呎`);
      assert.ok(Math.abs(wrap180(t.headingDeg - m.start.headingDeg)) < 5, `${m.id} 航向偏差過大`);
      // 進場任務 120～190 kt；巡航高度的教學任務 200～300 kt；襟翼 1 的低速觀光（浮光群島）170～220 kt
      const approach = m.objectives.some((o) => o.kind === 'land');
      const [lo, hi] = approach ? [120, 190] : m.start.flaps > 0 ? [170, 220] : [200, 300];
      assert.ok(t.airspeedKnots > lo && t.airspeedKnots < hi, `${m.id} 空速 ${Math.round(t.airspeedKnots)} kt`);
    }
  });
});

// ---------------------------------------------------------------------------
// 落地評分
// ---------------------------------------------------------------------------

const GOOD_LANDING = {
  sinkRateFpm: 180,
  touchdownDistanceM: 400,
  centerlineOffsetM: 1.5,
  halfWidthM: 22.5,
  pitchDeg: 4,
  rollDeg: 0.5,
  headingErrorDeg: 1,
  tailStrike: false,
  bounces: 0,
};

test('落地評分：平順落地得滿分 S，重落地、彈跳、機尾觸地扣分', () => {
  const good = scoreLanding(GOOD_LANDING);
  assert.equal(good.total, 100);
  assert.equal(good.grade, 'S');

  const hard = scoreLanding({ ...GOOD_LANDING, sinkRateFpm: 700 });
  assert.equal(hard.total, 60);
  assert.match(hard.remark, /重落地/);

  const bounced = scoreLanding({ ...GOOD_LANDING, bounces: 2 });
  assert.equal(bounced.total, 84);

  const strike = scoreLanding({ ...GOOD_LANDING, tailStrike: true });
  assert.equal(strike.total, 85);
  assert.match(strike.remark, /機尾觸地/);

  const long = scoreLanding({ ...GOOD_LANDING, touchdownDistanceM: 1600, centerlineOffsetM: 15 });
  assert.ok(long.total <= 60, `長落地加偏離中心線應不超過 60 分（${long.total}）`);
  assert.equal(gradeFor(90), 'S');
  assert.equal(gradeFor(79), 'B');
  assert.equal(gradeFor(10), 'D');
});

// ---------------------------------------------------------------------------
// 任務進度
// ---------------------------------------------------------------------------

test('任務進度：起飛與爬升任務依序完成並結算', () => {
  const { runner, events, frame } = setup();
  const def = catalog().find((m) => m.id === 'takeoff-climb')!;
  runner.start(def);
  assert.equal(runner.getHudState().objectives[0].state, 'active');

  runner.update(frame(0, 2800, { onGround: true, aglFeet: 0 }));
  assert.equal(runner.getHudState().activeIndex, 0);
  runner.update(frame(0, 1000, { onGround: false, aglFeet: 80, altitudeFeet: 110, gearDeployed: true, gearProgress: 1, flaps: 1 }));
  assert.equal(runner.getHudState().activeIndex, 1);
  runner.update(frame(0, 0, { onGround: false, aglFeet: 900, altitudeFeet: 950, gearDeployed: false, gearProgress: 0, flaps: 0 }));
  assert.equal(runner.getHudState().activeIndex, 2);
  runner.update(frame(0, -3000, { onGround: false, aglFeet: 3000, altitudeFeet: 3050, gearDeployed: false, gearProgress: 0, flaps: 0 }));

  assert.equal(runner.getStatus(), 'completed');
  const result = runner.getResult()!;
  assert.equal(result.success, true);
  assert.equal(result.score, 100);
  assert.equal(result.grade, 'S');
  const types = events.map((e) => e.type);
  assert.ok(types.includes('missionStarted'));
  assert.equal(types.filter((t) => t === 'missionObjectiveComplete').length, 3);
  assert.ok(types.includes('missionCompleted'));
});

test('任務進度：航點高度不足時不算通過並提示爬升', () => {
  const { runner, events, frame } = setup();
  const def: MissionDefinition = {
    id: 'wp-test',
    title: '航點測試',
    summary: '',
    briefing: ['x'],
    difficulty: 'intro',
    estMinutes: 1,
    start: { kind: 'air', x: 0, z: 0, altitudeFt: 3000, headingDeg: 0, speedKt: 200, flaps: 0, gearDown: false, throttle: 0.5, label: '' },
    objectives: [{ kind: 'waypoint', text: '通過 A', name: 'A', x: 0, z: -5000, radiusM: 1000, minFt: 2000 }],
  };
  runner.start(def);
  runner.update(frame(0, -4800, { onGround: false, altitudeFeet: 1500, headingDeg: 0, groundSpeedKnots: 200 }));
  assert.equal(runner.getStatus(), 'active');
  assert.ok(prompts(events).some((t) => t.includes('高度過低')));
  const g = runner.getGuidance()!;
  assert.equal(g.altitudeStatus, 'low');
  assert.ok(Math.abs(g.distanceM - 200) < 1e-6);
  assert.ok(Math.abs(g.relativeBearingDeg) < 1e-6);
  runner.update(frame(0, -4800, { onGround: false, altitudeFeet: 2200, headingDeg: 0 }));
  assert.equal(runner.getStatus(), 'completed');
});

test('任務進度：環繞地標需在環帶內累積 360°，離開環帶暫停計算', () => {
  const { runner, events, frame } = setup();
  const def: MissionDefinition = {
    id: 'orbit-test',
    title: '環繞測試',
    summary: '',
    briefing: ['x'],
    difficulty: 'intro',
    estMinutes: 1,
    start: { kind: 'air', x: 0, z: 0, altitudeFt: 3000, headingDeg: 0, speedKt: 200, flaps: 0, gearDown: false, throttle: 0.5, label: '' },
    objectives: [
      { kind: 'orbit', text: '環繞', name: '塔', x: 1000, z: 1000, minRadiusM: 500, maxRadiusM: 2000, minFt: 2000, maxFt: 4000, degrees: 360 },
    ],
  };
  runner.start(def);
  const at = (deg: number, r: number, alt: number) => {
    const rad = (deg * Math.PI) / 180;
    runner.update(frame(1000 + Math.sin(rad) * r, 1000 - Math.cos(rad) * r, { onGround: false, altitudeFeet: alt }));
  };
  for (let d = 0; d <= 180; d += 10) at(d, 1200, 3000);
  assert.ok(Math.abs((runner.getHudState().progress ?? 0) - 0.5) < 0.01);
  // 高度過低的區段不計
  for (let d = 190; d <= 270; d += 10) at(d, 1200, 1500);
  assert.ok(Math.abs((runner.getHudState().progress ?? 0) - 0.5) < 0.01);
  assert.ok(prompts(events).some((t) => t.includes('離開環繞範圍')));
  for (let d = 270; d <= 400; d += 10) at(d, 1200, 3000);
  assert.ok(runner.getStatus() === 'active', '只繞了 310°');
  for (let d = 410; d <= 460; d += 10) at(d, 1200, 3000);
  assert.equal(runner.getStatus(), 'completed');
});

function landingMission(): MissionDefinition {
  return catalog().find((m) => m.id === 'approach-songshan')!;
}

test('任務進度：在指定跑道接地並減速後依落地品質評分', () => {
  const { runner, bus, frame } = setup();
  const def = landingMission();
  runner.start(def);
  const songshan = AIRPORTS.find((a) => a.id === 'songshan')!;
  const rwy28 = runwayEnd(songshan, true);
  const td = pointOnCenterline(rwy28, -400);
  runner.update(frame(td.x, td.z + 0, { onGround: false, altitudeFeet: 40, headingDeg: 276, groundSpeedKnots: 135 }));
  bus.emit({ type: 'touchdown', sinkRateFpm: 180, hard: false, onRunway: true, airspeedKnots: 135 });
  runner.update(frame(td.x, td.z, { onGround: true, headingDeg: 276.5, pitchDeg: 4, rollDeg: 0.5, groundSpeedKnots: 132, gearProgress: 1 }));
  assert.equal(runner.getStatus(), 'active', '尚未減速');
  const stop = pointOnCenterline(rwy28, -1500);
  runner.update(frame(stop.x, stop.z, { onGround: true, headingDeg: 276, groundSpeedKnots: 25 }));
  assert.equal(runner.getStatus(), 'completed');
  const r = runner.getResult()!;
  assert.ok(r.landing, '應有落地評分');
  assert.ok(Math.abs(r.landing.items[1].points - 25) < 1e-6, '接地點 400 m 應得滿分');
  assert.equal(r.landing.total, 100);
  assert.equal(r.score, 100);
});

test('任務進度：落地評分使用接地那一個物理步的位置，而非幀尾位置', () => {
  const { runner, bus, frame } = setup();
  runner.start(landingMission());
  const songshan = AIRPORTS.find((a) => a.id === 'songshan')!;
  const rwy28 = runwayEnd(songshan, true);
  const td = pointOnCenterline(rwy28, -400);
  const later = pointOnCenterline(rwy28, -460);
  bus.emit({ type: 'touchdown', sinkRateFpm: 150, hard: false, onRunway: true, airspeedKnots: 135 });
  runner.update({
    ...frame(later.x, later.z, { onGround: true, headingDeg: 276, groundSpeedKnots: 130, gearProgress: 1 }),
    touchdown: { x: td.x, z: td.z, telemetry: tel({ onGround: true, headingDeg: 276, pitchDeg: 4, gearProgress: 1 }) },
  });
  runner.update(frame(later.x, later.z, { onGround: true, headingDeg: 276, groundSpeedKnots: 20 }));
  const item = runner.getResult()!.landing!.items[1];
  assert.equal(item.value, '400 m');
});

test('任務進度：降落在錯誤機場、跑道外接地、提前落地或墜毀都判定失敗', () => {
  const main = AIRPORTS.find((a) => a.id === 'main')!;
  {
    const { runner, bus, frame } = setup();
    runner.start(landingMission());
    bus.emit({ type: 'touchdown', sinkRateFpm: 200, hard: false, onRunway: true, airspeedKnots: 130 });
    runner.update(frame(main.x, main.z, { onGround: true, gearProgress: 1 }));
    assert.equal(runner.getStatus(), 'failed');
    assert.match(runner.getResult()!.failReason!, /錯誤的機場/);
  }
  {
    const { runner, bus, frame } = setup();
    runner.start(landingMission());
    bus.emit({ type: 'touchdown', sinkRateFpm: 200, hard: false, onRunway: false, airspeedKnots: 130 });
    runner.update(frame(20000, 20000, { onGround: true, gearProgress: 1 }));
    assert.match(runner.getResult()!.failReason!, /未在跑道上接地/);
  }
  {
    const { runner, bus, frame } = setup();
    runner.start(catalog().find((m) => m.id === 'circuit-main')!);
    runner.update(frame(0, 1000, { onGround: false, aglFeet: 100 }));
    bus.emit({ type: 'touchdown', sinkRateFpm: 200, hard: false, onRunway: true, airspeedKnots: 130 });
    runner.update(frame(0, 900, { onGround: true }));
    assert.match(runner.getResult()!.failReason!, /尚未完成航線/);
  }
  {
    const { runner, bus, events } = setup();
    runner.start(landingMission());
    bus.emit({ type: 'crash', reason: '撞擊地形' });
    assert.equal(runner.getStatus(), 'failed');
    assert.ok(events.some((e) => e.type === 'missionFailed'));
  }
});

test('任務進度：超速與失速扣飛行品質分，同類違規有冷卻時間', () => {
  const { runner, bus, frame } = setup();
  runner.start(catalog().find((m) => m.id === 'takeoff-climb')!);
  bus.emit({ type: 'overspeed', active: true });
  bus.emit({ type: 'overspeed', active: true }); // 冷卻中不重複扣
  bus.emit({ type: 'stall', active: true });
  runner.update(frame(0, 1000, { onGround: false, aglFeet: 80, gearDeployed: false, gearProgress: 0, flaps: 0, altitudeFeet: 3100 }));
  runner.update(frame(0, 900, { onGround: false, aglFeet: 3000, gearDeployed: false, gearProgress: 0, flaps: 0, altitudeFeet: 3100 }));
  runner.update(frame(0, 800, { onGround: false, aglFeet: 3000, gearDeployed: false, gearProgress: 0, flaps: 0, altitudeFeet: 3100 }));
  const r = runner.getResult()!;
  assert.equal(r.success, true);
  assert.equal(r.qualityScore, 85);
  assert.equal(r.penalties.length, 2);
});

test('任務進度：放棄任務發送事件並回到閒置；未進行任務時不處理事件', () => {
  const { runner, events, bus } = setup();
  bus.emit({ type: 'overspeed', active: true });
  runner.start(catalog()[0]);
  runner.abort();
  assert.equal(runner.getStatus(), 'idle');
  assert.ok(events.some((e) => e.type === 'missionAborted'));
  assert.equal(runner.getMapOverlay(), null);
});

test('任務進度：地圖航線標示已完成與目前航點', () => {
  const { runner, frame } = setup();
  runner.start(catalog().find((m) => m.id === 'tour-taipei-101')!);
  runner.update(frame(0, 1000, { onGround: false, aglFeet: 100 }));
  const overlay = runner.getMapOverlay()!;
  assert.deepEqual(overlay.route.map((p) => p.kind), ['waypoint', 'orbit', 'waypoint', 'airport']);
  assert.equal(overlay.route[0].active, true);
  assert.equal(overlay.route.filter((p) => p.done).length, 0);
});

// ---------------------------------------------------------------------------
// 紀錄
// ---------------------------------------------------------------------------

test('任務紀錄：保留最佳成績、累計次數，並略過格式錯誤的資料', () => {
  const ok: MissionResult = {
    missionId: 'm',
    success: true,
    score: 70,
    grade: 'B',
    elapsedSec: 100.4,
    qualityScore: 100,
    penalties: [],
    landing: null,
    failReason: null,
    failCode: null,
    retries: 0,
  };
  let { records, isNewBest } = mergeMissionResult({}, ok);
  assert.equal(isNewBest, true);
  ({ records, isNewBest } = mergeMissionResult(records, { ...ok, score: 60, grade: 'C' }));
  assert.equal(isNewBest, false);
  ({ records, isNewBest } = mergeMissionResult(records, { ...ok, success: false, score: 0, grade: 'D' }));
  assert.equal(records.m.bestScore, 70);
  assert.equal(records.m.completions, 2);
  assert.equal(records.m.attempts, 3);
  assert.equal(records.m.bestTimeSec, 100);
  assert.deepEqual(sanitizeRecords({ a: { bestScore: 'x' }, b: records.m, c: null }), { b: records.m });
  // 舊版紀錄沒有 retryCompletions：視為全部是正式成績
  const { retryCompletions: _, ...legacy } = records.m;
  assert.deepEqual(sanitizeRecords({ b: legacy }), { b: records.m });
});

test('任務紀錄：由檢查點重試完成的成績計入完成次數，不列入最佳紀錄', () => {
  const retried: MissionResult = {
    missionId: 'm',
    success: true,
    score: 95,
    grade: 'S',
    elapsedSec: 80,
    qualityScore: 100,
    penalties: [],
    landing: null,
    failReason: null,
    failCode: null,
    retries: 1,
  };
  let { records, isNewBest } = mergeMissionResult({}, retried);
  assert.equal(isNewBest, false);
  assert.equal(records.m.completions, 1);
  assert.equal(recordWithBest(records.m), null);
  // 之後正式完成一次，即使分數較低也是第一筆正式成績
  ({ records, isNewBest } = mergeMissionResult(records, { ...retried, score: 60, grade: 'C', retries: 0 }));
  assert.equal(isNewBest, true);
  assert.equal(recordWithBest(records.m)?.bestScore, 60);
  ({ records, isNewBest } = mergeMissionResult(records, retried));
  assert.equal(isNewBest, false);
  assert.equal(records.m.bestScore, 60);
});

test('新手教學路徑：依序 1～4 為起飛、基本操控、起落航線、進場', () => {
  const list = catalog();
  const path = list.filter((m) => m.tutorialStep !== undefined).sort((a, b) => a.tutorialStep! - b.tutorialStep!);
  assert.deepEqual(path.map((m) => m.id), ['takeoff-climb', 'basic-handling', 'circuit-main', 'approach-hualien']);
  assert.deepEqual(path.map((m) => m.tutorialStep), [1, 2, 3, 4]);
});

test('保持目標：條件連續維持才完成，中斷時重新計時；轉彎中不檢查坡度', () => {
  const def: MissionDefinition = {
    id: 'hold-test',
    title: 't',
    summary: 't',
    briefing: ['t'],
    difficulty: 'intro',
    estMinutes: 1,
    start: { kind: 'air', x: 0, z: 0, altitudeFt: 4000, headingDeg: 0, speedKt: 250, flaps: 0, gearDown: false, throttle: 0.6, label: 't' },
    objectives: [{ kind: 'hold', text: '左轉到 270', holdSec: 2, headingDeg: 270, minFt: 3500, maxFt: 4500, maxBankDeg: 8 }],
  };
  const { runner } = setup();
  runner.start(def);
  const hold = (patch: Partial<FlightTelemetry>) => tel({ altitudeFeet: 4000, aglFeet: 4000, onGround: false, airspeedKnots: 250, ...patch });
  // 轉彎中：航向未到、坡度 25° 不算違規，但也不計時
  for (let i = 0; i < 30; i++) runner.update({ dt: 0.1, x: 0, z: 0, telemetry: hold({ headingDeg: 320, rollDeg: -25 }) });
  assert.equal(runner.getStatus(), 'active');
  // 到達航向但未改平：不計時
  for (let i = 0; i < 30; i++) runner.update({ dt: 0.1, x: 0, z: 0, telemetry: hold({ headingDeg: 272, rollDeg: -20 }) });
  assert.equal(runner.getStatus(), 'active');
  // 改平維持 1.5 秒後高度跑掉：重新計時
  for (let i = 0; i < 15; i++) runner.update({ dt: 0.1, x: 0, z: 0, telemetry: hold({ headingDeg: 271, rollDeg: 2 }) });
  runner.update({ dt: 0.1, x: 0, z: 0, telemetry: hold({ headingDeg: 271, rollDeg: 2, altitudeFeet: 4700 }) });
  for (let i = 0; i < 15; i++) runner.update({ dt: 0.1, x: 0, z: 0, telemetry: hold({ headingDeg: 271, rollDeg: 2 }) });
  assert.equal(runner.getStatus(), 'active');
  for (let i = 0; i < 8; i++) runner.update({ dt: 0.1, x: 0, z: 0, telemetry: hold({ headingDeg: 271, rollDeg: 2 }) });
  assert.equal(runner.getStatus(), 'completed');
});

test('任務選單：教學排最前，下一課為第一個未完成的教學', () => {
  const list = catalog();
  const ordered = orderMissionsForMenu(list);
  assert.equal(ordered.length, list.length);
  assert.deepEqual(ordered.slice(0, 4).map((m) => m.tutorialStep), [1, 2, 3, 4]);
  assert.equal(nextTutorialMission(list, () => 0)?.id, 'takeoff-climb');
  const done = new Set(['takeoff-climb', 'basic-handling']);
  assert.equal(nextTutorialMission(list, (id) => (done.has(id) ? 1 : 0))?.id, 'circuit-main');
  assert.equal(nextTutorialMission(list, () => 1), null);
});
