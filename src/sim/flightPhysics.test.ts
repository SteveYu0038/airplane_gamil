import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SimplexNoise2D } from './noise';
import {
  RUNWAY_CONFIG,
  isInFlightCorridor,
  isOnRunway,
  sampleBiomeColor,
  sampleTerrainHeight,
} from './terrainData';
import {
  FLAP_PROFILES,
  PHYSICS_CONSTANTS,
  computeAirlinerAeroCoeffs,
  computeFlightTelemetry,
  createInitialAircraftState,
  cycleFlaps,
  stepFlightPhysics,
  toggleLandingGear,
  type FlightControlInput,
} from './flightPhysics';

const NEUTRAL_INPUT: FlightControlInput = {
  throttleDelta: 0,
  pitch: 0,
  roll: 0,
  yaw: 0,
  brake: false,
};

test('SimplexNoise2D is deterministic and bounded', () => {
  const n1 = new SimplexNoise2D(12345);
  const n2 = new SimplexNoise2D(12345);
  for (let i = -5; i <= 5; i++) {
    const a = n1.fbm(i * 0.37, i * -0.29, 4);
    const b = n2.fbm(i * 0.37, i * -0.29, 4);
    assert.equal(a, b);
    assert.ok(a >= -1.2 && a <= 1.2, `Expected bounded noise, got ${a}`);
  }
});

test('920m commercial runway plateau is completely flat and unobstructed', () => {
  const halfLen = RUNWAY_CONFIG.length * 0.5;
  for (let z = RUNWAY_CONFIG.centerZ - halfLen; z <= RUNWAY_CONFIG.centerZ + halfLen; z += 40) {
    const hCenter = sampleTerrainHeight(RUNWAY_CONFIG.centerX, z);
    const hLeft = sampleTerrainHeight(RUNWAY_CONFIG.centerX - RUNWAY_CONFIG.width * 0.45, z);
    const hRight = sampleTerrainHeight(RUNWAY_CONFIG.centerX + RUNWAY_CONFIG.width * 0.45, z);
    assert.ok(Math.abs(hCenter - RUNWAY_CONFIG.elevation) < 0.05);
    assert.ok(Math.abs(hLeft - RUNWAY_CONFIG.elevation) < 0.05);
    assert.ok(Math.abs(hRight - RUNWAY_CONFIG.elevation) < 0.05);
    assert.equal(isOnRunway(RUNWAY_CONFIG.centerX, z), true);
  }
  assert.equal(isInFlightCorridor(0, -100), true);
  assert.equal(isInFlightCorridor(500, 100), false);
});

test('Metropolis terrain includes distant snow mountains and coastal river bay', () => {
  const bayWater = sampleTerrainHeight(0, -390);
  assert.ok(bayWater < -2, `Expected bay channel below sea level, got ${bayWater}`);

  let maxH = -Infinity;
  for (let x = -1400; x <= 1400; x += 120) {
    for (let z = -1700; z <= -700; z += 120) {
      maxH = Math.max(maxH, sampleTerrainHeight(x, z));
    }
  }
  assert.ok(maxH > 130, `Expected distant mountains > 130m, got ${maxH}`);
  const snowCol = sampleBiomeColor(180, 0.1, 0, 0);
  assert.ok(snowCol.r > 0.85 && snowCol.b > 0.85);
});

test('Turbofan engine spool-up has realistic ~2s delay instead of instant thrust', () => {
  const state = createInitialAircraftState();
  state.throttle = 1.0; // Instant command to TOGA

  // After 0.25s, actualThrust must still be far below 1.0
  for (let i = 0; i < 15; i++) {
    stepFlightPhysics(state, NEUTRAL_INPUT, 1 / 60);
  }
  assert.ok(
    state.actualThrust > 0.05 && state.actualThrust < 0.35,
    `Expected gradual spool-up after 0.25s, got ${state.actualThrust.toFixed(3)}`
  );

  // After another 4.5s total (~4.75s), actualThrust should approach target (~90%+)
  for (let i = 0; i < 270; i++) {
    stepFlightPhysics(state, NEUTRAL_INPUT, 1 / 60);
  }
  assert.ok(
    state.actualThrust > 0.88,
    `Expected spooled thrust > 0.88 after 4.75s, got ${state.actualThrust.toFixed(3)}`
  );
});

test('Flaps (0/1/2/FULL) increase lift, increase drag, and lower stall speed', () => {
  const clean = computeAirlinerAeroCoeffs({
    aoaRad: 0.08,
    flaps: 0,
    gearProgress: 0,
    aglMeters: 300,
    isStalling: false,
  });
  const full = computeAirlinerAeroCoeffs({
    aoaRad: 0.08,
    flaps: 3,
    gearProgress: 0,
    aglMeters: 300,
    isStalling: false,
  });

  assert.ok(full.cl > clean.cl + 0.5, `FULL flaps CL (${full.cl}) should exceed clean CL (${clean.cl})`);
  assert.ok(full.cd > clean.cd + 0.05, `FULL flaps CD (${full.cd}) should exceed clean CD (${clean.cd})`);
  assert.ok(FLAP_PROFILES[3].stallSpeedMs < FLAP_PROFILES[0].stallSpeedMs);

  const state = createInitialAircraftState();
  assert.equal(state.flaps, 1);
  assert.equal(cycleFlaps(state), 2);
  assert.equal(cycleFlaps(state), 3);
  assert.equal(cycleFlaps(state), 0);
});

test('Landing gear retraction reduces drag and interlocks on ground', () => {
  const gearDown = computeAirlinerAeroCoeffs({
    aoaRad: 0.04,
    flaps: 0,
    gearProgress: 1,
    aglMeters: 300,
    isStalling: false,
  });
  const gearUp = computeAirlinerAeroCoeffs({
    aoaRad: 0.04,
    flaps: 0,
    gearProgress: 0,
    aglMeters: 300,
    isStalling: false,
  });
  assert.ok(gearDown.cd > gearUp.cd + 0.02, 'Deployed landing gear must add parasitic drag');

  const state = createInitialAircraftState();
  // On ground, squat switch prevents retracting gear
  assert.equal(toggleLandingGear(state), true);
  // Airborne, gear toggles cleanly
  state.onGround = false;
  assert.equal(toggleLandingGear(state), false);
});

test('Ground Effect boosts lift below 30 FT AGL compared to free air', () => {
  const lowAgl = computeAirlinerAeroCoeffs({
    aoaRad: 0.06,
    flaps: 2,
    gearProgress: 1,
    aglMeters: 2.0, // ~6.5 FT AGL
    isStalling: false,
  });
  const highAgl = computeAirlinerAeroCoeffs({
    aoaRad: 0.06,
    flaps: 2,
    gearProgress: 1,
    aglMeters: 150.0,
    isStalling: false,
  });
  assert.ok(
    lowAgl.cl > highAgl.cl * 1.08,
    `Ground effect CL (${lowAgl.cl.toFixed(3)}) should exceed free-air CL (${highAgl.cl.toFixed(3)})`
  );
});

test('Full throttle takeoff run accelerates and lifts off smoothly on 920m runway', () => {
  const state = createInitialAircraftState();
  const takeoffInput: FlightControlInput = {
    throttleDelta: 1,
    pitch: 0,
    roll: 0,
    yaw: 0,
    brake: false,
  };

  // Accelerate for 13s down runway, then gently rotate for 1.8s and climb out
  for (let i = 0; i < 780; i++) {
    stepFlightPhysics(state, takeoffInput, 1 / 60);
  }
  const rotateInput: FlightControlInput = {
    throttleDelta: 1,
    pitch: 0.48,
    roll: 0,
    yaw: 0,
    brake: false,
  };
  for (let i = 0; i < 110; i++) {
    stepFlightPhysics(state, rotateInput, 1 / 60);
  }
  for (let i = 0; i < 120; i++) {
    stepFlightPhysics(state, takeoffInput, 1 / 60);
  }

  const tel = computeFlightTelemetry(state);
  assert.equal(tel.onGround, false, 'Airliner should be cleanly airborne after rotation');
  assert.ok(tel.airspeedKnots > 105, `Expected takeoff airspeed > 105 KTS, got ${tel.airspeedKnots}`);
  assert.ok(tel.aglFeet > 25, `Expected climb above 25 FT AGL, got ${tel.aglFeet}`);
});

test('Quaternion orientation stays unit-length and gimbal-lock free through steep maneuvers', () => {
  const state = createInitialAircraftState();
  state.position.y = 600;
  state.velocity.set(0, 0, -110);
  state.onGround = false;
  state.throttle = 1;
  state.actualThrust = 1;
  state.flaps = 0;
  state.gearDeployed = false;
  state.gearProgress = 0;

  const pitchUp: FlightControlInput = {
    throttleDelta: 0,
    pitch: 1,
    roll: 0.3,
    yaw: 0,
    brake: false,
  };

  for (let i = 0; i < 360; i++) {
    stepFlightPhysics(state, pitchUp, 1 / 60);
    assert.ok(Number.isFinite(state.quaternion.w));
    assert.ok(Math.abs(state.quaternion.length() - 1) < 1e-4);
  }
});

test('Stall triggers at low airborne airspeed and produces natural nose-down recovery', () => {
  const state = createInitialAircraftState();
  state.position.set(0, 500, 0);
  state.velocity.set(0, 0, -28); // ~54 KTS, well below clean/CONF 1 stall speed
  state.onGround = false;
  state.throttle = 0;
  state.actualThrust = 0;

  for (let i = 0; i < 120; i++) {
    stepFlightPhysics(state, NEUTRAL_INPUT, 1 / 60);
  }

  const tel = computeFlightTelemetry(state);
  assert.equal(tel.isStalling, true, 'Stall warning must trigger at low airspeed');
  assert.ok(tel.pitchDeg < -4, `Nose should naturally pitch downward during stall, got ${tel.pitchDeg}°`);
});

test('Touchdown suspension compresses and wheel brakes decelerate smoothly on runway', () => {
  const state = createInitialAircraftState();
  state.position.set(RUNWAY_CONFIG.centerX, RUNWAY_CONFIG.elevation + PHYSICS_CONSTANTS.gearHeight + 0.6, RUNWAY_CONFIG.centerZ);
  state.velocity.set(0, -2.4, -55); // Gentle descent ~ -470 FPM onto runway
  state.onGround = false;

  for (let i = 0; i < 45; i++) {
    stepFlightPhysics(state, { ...NEUTRAL_INPUT, brake: true }, 1 / 60);
  }

  assert.equal(state.onGround, true);
  assert.ok(state.lastTouchdownFpm !== null && state.lastTouchdownFpm < 0, 'Touchdown FPM should be recorded');
  assert.ok(state.velocity.length() < 52, 'Wheel brakes should decelerate aircraft on touchdown');
});

test('deltaTime is clamped to maxDeltaTime to prevent tab-switch explosion', () => {
  const state = createInitialAircraftState();
  state.position.y = 400;
  state.velocity.set(0, 0, -90);
  state.onGround = false;
  state.throttle = 0.8;
  state.actualThrust = 0.8;

  const startZ = state.position.z;
  stepFlightPhysics(state, NEUTRAL_INPUT, 12.0);
  const traveled = Math.abs(state.position.z - startZ);
  assert.ok(
    traveled < PHYSICS_CONSTANTS.maxSpeedMs * PHYSICS_CONSTANTS.maxDeltaTime * 1.5,
    `Expected clamped displacement, got ${traveled}m`
  );
});
