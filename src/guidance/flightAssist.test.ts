import test from 'node:test';
import assert from 'node:assert/strict';
import { getAircraftEntry } from '../sim/aircraftCatalog';
import { computeFlightTelemetry, createInitialAircraftState } from '../sim/flightPhysics';
import { createSpawnState } from '../sim/spawn';
import type { WorldAirport } from '../sim/terrainData';
import { computeFlightAssistCue } from './flightAssist';
import { approachGeometry, runwayEnds } from './navMath';
import { parseVoiceCommand } from './voiceCommands';

const AIRPORTS: WorldAirport[] = [
  { id: 'main', x: 0, z: 1380, heading_deg: 360, length_m: 3000, width_m: 45, elevation_m: 8 },
];

test('飛行輔助（autopilot）：切換至自動駕駛時輔助教練停用', () => {
  const entry = getAircraftEntry('a320neo');
  const s = createSpawnState(
    {
      kind: 'air',
      x: 0,
      z: 6000,
      altitudeFt: 2000,
      headingDeg: 360,
      speedKt: 160,
      flaps: 1,
      gearDown: false,
      throttle: 0.6,
    },
    entry.config
  );
  const tel = computeFlightTelemetry(s);
  const cue = computeFlightAssistCue({
    enabled: true,
    pilotMode: 'autopilot',
    phase: 'cruise',
    telemetry: tel,
    guideSpeeds: entry.guideSpeeds,
    config: entry.config,
    x: s.position.x,
    z: s.position.z,
    airports: AIRPORTS,
    landingEnd: null,
    approach: null,
    navTarget: null,
    missionGuidance: null,
    missionGoal: null,
    hasFlown: true,
  });
  assert.equal(cue.enabled, false);
  assert.equal(cue.heading, null);
  assert.equal(cue.director, null);
});

test('飛行輔助（ground takeoff）：依機型 Vr 門檻（DA-62 75 kt vs A320neo 140 kt）給出抬輪操作提示', () => {
  const trainer = getAircraftEntry('light_trainer');
  const a320 = getAircraftEntry('a320neo');

  const sTrainer = createInitialAircraftState(trainer.config);
  sTrainer.velocity.set(0, 0, -42); // ~81.6 kt >= DA-62 Vr 75 kt
  sTrainer.trueAirspeed = 42;
  sTrainer.indicatedAirspeed = 42;
  const telTrainer = computeFlightTelemetry(sTrainer);

  const cueTrainer = computeFlightAssistCue({
    enabled: true,
    pilotMode: 'manual',
    phase: 'takeoffRoll',
    telemetry: telTrainer,
    guideSpeeds: trainer.guideSpeeds,
    config: trainer.config,
    x: sTrainer.position.x,
    z: sTrainer.position.z,
    airports: AIRPORTS,
    landingEnd: null,
    approach: null,
    navTarget: null,
    missionGuidance: null,
    missionGoal: null,
    hasFlown: true,
  });
  assert.equal(cueTrainer.enabled, true);
  assert.equal(cueTrainer.controls.pitch?.key, '↓');

  const sA320 = createInitialAircraftState(a320.config);
  sA320.velocity.set(0, 0, -42); // ~81.6 kt < A320neo Vr 140 kt
  sA320.trueAirspeed = 42;
  sA320.indicatedAirspeed = 42;
  const telA320 = computeFlightTelemetry(sA320);

  const cueA320 = computeFlightAssistCue({
    enabled: true,
    pilotMode: 'manual',
    phase: 'takeoffRoll',
    telemetry: telA320,
    guideSpeeds: a320.guideSpeeds,
    config: a320.config,
    x: sA320.position.x,
    z: sA320.position.z,
    airports: AIRPORTS,
    landingEnd: null,
    approach: null,
    navTarget: null,
    missionGuidance: null,
    missionGoal: null,
    hasFlown: true,
  });
  assert.equal(cueA320.controls.pitch, null);
  assert.match(cueA320.controls.throttle?.label ?? '', /140/);
});

test('飛行輔助（cruise turn）：飛向偏右目的地時給出向右轉航向與 → 滾轉按鍵指引', () => {
  const entry = getAircraftEntry('regional_jet');
  const s = createSpawnState(
    {
      kind: 'air',
      x: 0,
      z: 0,
      altitudeFt: 3000,
      headingDeg: 360,
      speedKt: 230,
      flaps: 0,
      gearDown: false,
      throttle: 0.65,
    },
    entry.config
  );
  const tel = computeFlightTelemetry(s);
  const cue = computeFlightAssistCue({
    enabled: true,
    pilotMode: 'manual',
    phase: 'cruise',
    telemetry: tel,
    guideSpeeds: entry.guideSpeeds,
    config: entry.config,
    x: s.position.x,
    z: s.position.z,
    airports: AIRPORTS,
    landingEnd: null,
    approach: null,
    navTarget: { x: 10_000, z: -5_000, label: '東方小鎮' },
    missionGuidance: null,
    missionGoal: null,
    hasFlown: true,
  });
  assert.ok(cue.heading);
  assert.equal(cue.heading.turnDirection, 'right');
  assert.ok(cue.heading.headingErrorDeg > 40);
  assert.equal(cue.controls.roll?.key, '→');
  assert.ok(cue.director);
  assert.ok(cue.director.targetBankDeg > 15);
});

test('飛行輔助（final approach & flare）：對正五邊走廊、更新降落檢查表並在低空提示收油門平飄', () => {
  const entry = getAircraftEntry('a320neo');
  const rw36 = runwayEnds(AIRPORTS[0])[0];
  const s = createSpawnState(
    {
      kind: 'air',
      x: 0,
      z: 2880 + 5000,
      altitudeFt: 950,
      headingDeg: 360,
      speedKt: 155,
      flaps: 1,
      gearDown: false,
      throttle: 0.45,
    },
    entry.config
  );
  const tel = computeFlightTelemetry(s);
  const app = approachGeometry(rw36, s.position.x, s.position.z, tel.altitudeFeet * 0.3048);

  const cue = computeFlightAssistCue({
    enabled: true,
    pilotMode: 'manual',
    phase: 'final',
    telemetry: tel,
    guideSpeeds: entry.guideSpeeds,
    config: entry.config,
    x: s.position.x,
    z: s.position.z,
    airports: AIRPORTS,
    landingEnd: rw36,
    approach: app,
    navTarget: null,
    missionGuidance: null,
    missionGoal: null,
    hasFlown: true,
  });

  assert.equal(cue.heading?.isApproachCorridor, true);
  assert.equal(cue.controls.configAction?.key, 'G');
  assert.ok(cue.checklist.length >= 4);
  assert.equal(cue.checklist.find((i) => i.id === 'flaps1')?.done, true);
  assert.equal(cue.checklist.find((i) => i.id === 'gear')?.current, true);

  // 全備妥進場至 20 呎 AGL（A320 拉平起始高度 30 呎），應提示收油門到慢車
  const sFlare = createSpawnState(
    {
      kind: 'air',
      x: 0,
      z: 2880 + 120,
      altitudeFt: 20,
      headingDeg: 360,
      speedKt: 140,
      flaps: 3,
      gearDown: true,
      throttle: 0.45,
    },
    entry.config
  );
  sFlare.autobrake = 'med';
  const telFlare = computeFlightTelemetry(sFlare);
  const appFlare = approachGeometry(rw36, sFlare.position.x, sFlare.position.z, telFlare.altitudeFeet * 0.3048);
  const cueFlare = computeFlightAssistCue({
    enabled: true,
    pilotMode: 'manual',
    phase: 'final',
    telemetry: telFlare,
    guideSpeeds: entry.guideSpeeds,
    config: entry.config,
    x: sFlare.position.x,
    z: sFlare.position.z,
    airports: AIRPORTS,
    landingEnd: rw36,
    approach: appFlare,
    navTarget: null,
    missionGuidance: null,
    missionGoal: null,
    hasFlown: true,
  });
  assert.equal(cueFlare.controls.throttle?.key, 'S');
  assert.equal(cueFlare.controls.throttle?.urgent, true);
  assert.equal(cueFlare.checklist.find((i) => i.id === 'gear')?.done, true);
  assert.equal(cueFlare.checklist.find((i) => i.id === 'autobrake')?.done, true);
});

test('語音指令：支援自動駕駛、手動接管、自動降落與飛行輔助', () => {
  assert.deepEqual(parseVoiceCommand('啟動自動降落'), { kind: 'autoland' });
  assert.deepEqual(parseVoiceCommand('開啟自動駕駛'), { kind: 'autopilot', enabled: true });
  assert.deepEqual(parseVoiceCommand('切回手動駕駛'), { kind: 'autopilot', enabled: false });
  assert.deepEqual(parseVoiceCommand('開啟飛行輔助'), { kind: 'flightAssist', enabled: true });
  assert.deepEqual(parseVoiceCommand('關閉輔助'), { kind: 'flightAssist', enabled: false });
});
