import * as THREE from 'three';
import { RUNWAY_CONFIG, WORLD_CONFIG, isOnRunway, sampleTerrainHeight } from './terrainData';

export type FlapSetting = 0 | 1 | 2 | 3; // 0 = UP, 1 = CONF 1, 2 = CONF 2, 3 = FULL

export const FLAP_LABELS: Record<FlapSetting, string> = {
  0: '0',
  1: '1',
  2: '2',
  3: 'FULL',
};

export interface FlapAeroProfile {
  /** Additional baseline camber lift coefficient */
  clBonus: number;
  /** Additional parasitic drag coefficient */
  cdPenalty: number;
  /** Stall airspeed threshold in m/s */
  stallSpeedMs: number;
  /** Visual flap deflection angle in degrees */
  deflectionDeg: number;
}

export const FLAP_PROFILES: Record<FlapSetting, FlapAeroProfile> = {
  0: { clBonus: 0.0, cdPenalty: 0.0, stallSpeedMs: 53.0, deflectionDeg: 0 }, // Clean ~103 KTS stall
  1: { clBonus: 0.24, cdPenalty: 0.016, stallSpeedMs: 46.0, deflectionDeg: 12 }, // CONF 1 ~89 KTS stall
  2: { clBonus: 0.44, cdPenalty: 0.036, stallSpeedMs: 41.0, deflectionDeg: 24 }, // CONF 2 ~80 KTS stall
  3: { clBonus: 0.64, cdPenalty: 0.068, stallSpeedMs: 36.5, deflectionDeg: 38 }, // FULL ~71 KTS stall
};

export interface FlightControlInput {
  /** +1 increases target throttle (W), -1 decreases target throttle (S) */
  throttleDelta: number;
  /** +1 nose up (ArrowDown), -1 nose down (ArrowUp) */
  pitch: number;
  /** +1 roll right (ArrowRight), -1 roll left (ArrowLeft) */
  roll: number;
  /** +1 yaw right (D), -1 yaw left (A) */
  yaw: number;
  /** True while holding wheel brakes (B) */
  brake: boolean;
}

export interface FlightTelemetry {
  airspeedKnots: number;
  altitudeFeet: number;
  aglFeet: number;
  /** Pilot's target thrust lever setting (0..100%) */
  throttlePct: number;
  /** Actual spooled turbofan N1% (idle 22% .. TOGA 100%) */
  n1Pct: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  aoaDeg: number;
  verticalSpeedFpm: number;
  flaps: FlapSetting;
  gearDeployed: boolean;
  /** 0 = fully retracted, 1 = fully deployed */
  gearProgress: number;
  /** Landing gear shock-absorber compression (0..1) */
  gearCompression: number;
  /** Last touchdown vertical speed in FPM (negative), null if not recently landed */
  lastTouchdownFpm: number | null;
  inGroundEffect: boolean;
  onGround: boolean;
  onRunway: boolean;
  isStalling: boolean;
  isBraking: boolean;
  crashed: boolean;
}

export interface AircraftPhysicsState {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  angularVelocity: THREE.Vector3; // local pitch (x), yaw (y), roll (z) rad/s
  /** Pilot thrust lever command (0..1) */
  throttle: number;
  /** Actual spooled turbofan thrust output (0..1), lags behind throttle (~2.0s) */
  actualThrust: number;
  flaps: FlapSetting;
  gearDeployed: boolean;
  /** Smooth animated gear deployment state (0 = up, 1 = down) */
  gearProgress: number;
  /** Shock strut compression on touchdown (0..1) */
  gearCompression: number;
  gearCompressionVel: number;
  lastTouchdownFpm: number | null;
  touchdownTimer: number;
  inGroundEffect: boolean;
  onGround: boolean;
  isStalling: boolean;
  isBraking: boolean;
  crashed: boolean;
  aoaDeg: number;
}

export const PHYSICS_CONSTANTS = {
  /** Max physics timestep clamp (seconds) to prevent tab-switch numerical explosion */
  maxDeltaTime: 0.05,
  /** Gravity acceleration (m/s²) */
  gravity: 9.81,
  /** Airbus A320/A350-class commercial airliner mass (kg) */
  mass: 58000,
  /** Twin high-bypass turbofan max combined thrust (Newtons, TOGA) */
  maxThrust: 375000,
  /** Turbofan spool-up time constant (seconds): ~1.95s smooth lag */
  spoolUpTau: 1.95,
  /** Turbofan spool-down time constant (seconds) */
  spoolDownTau: 2.25,
  /** Height of fuselage centerline above ground when resting on deployed landing gear */
  gearHeight: 3.15,
  /** Belly height above ground if gear retracted */
  bellyHeight: 1.55,
  /** Air density at sea level (kg/m³) */
  airDensity: 1.225,
  /** Commercial airliner effective wing area (m²) */
  wingArea: 188.0,
  /** Clean stall speed baseline (m/s) */
  stallSpeedMs: FLAP_PROFILES[0].stallSpeedMs,
  /** Additional parasitic drag coefficient when landing gear is deployed */
  gearDragCd: 0.024,
  /** Ground effect ceiling in meters (~30 feet = 9.14m) */
  groundEffectHeightMeters: 9.144,
  /** Conversion constants */
  msToKnots: 1.943844,
  metersToFeet: 3.28084,
  /** Cruise / overspeed soft ceiling (m/s) (~315 knots) */
  maxSpeedMs: 162,
  /** World horizontal boundary radius (m) */
  worldBoundary: 3400,
} as const;

// Pre-allocated scratch math objects (zero per-frame GC allocations)
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _velDir = new THREE.Vector3();
const _force = new THREE.Vector3();
const _dqPitch = new THREE.Quaternion();
const _dqYaw = new THREE.Quaternion();
const _dqRoll = new THREE.Quaternion();
const _localX = new THREE.Vector3(1, 0, 0);
const _localY = new THREE.Vector3(0, 1, 0);
const _localZ = new THREE.Vector3(0, 0, 1);
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * Computes effective lift and drag coefficients for given AoA, flap setting, gear state,
 * stall flag, and altitude AGL (ground effect). Exported for deterministic unit testing.
 */
export function computeAirlinerAeroCoeffs(params: {
  aoaRad: number;
  flaps: FlapSetting;
  gearProgress: number;
  aglMeters: number;
  isStalling: boolean;
}): { cl: number; cd: number; groundEffectFactor: number } {
  const profile = FLAP_PROFILES[params.flaps];

  // Ground Effect: below 30 FT (~9.14m), wingtip vortices are compressed by the runway,
  // boosting lift by up to +18% and lowering induced drag by up to 24%
  const geRatio = THREE.MathUtils.clamp(
    1 - params.aglMeters / PHYSICS_CONSTANTS.groundEffectHeightMeters,
    0,
    1
  );
  const groundEffectFactor = 1 + 0.18 * geRatio * geRatio;
  const inducedDragReduction = 1 - 0.24 * geRatio * geRatio;

  // Base wing camber + flap camber + linear AoA lift slope
  const baseCl = 0.24 + profile.clBonus;
  let cl = (baseCl + 4.35 * params.aoaRad) * groundEffectFactor;

  if (params.isStalling) {
    cl *= 0.44;
  } else {
    cl = THREE.MathUtils.clamp(cl, -0.75, 1.95);
  }

  // Parasitic drag (clean airframe + flaps + landing gear) + induced drag
  const cd0 = 0.021 + profile.cdPenalty + PHYSICS_CONSTANTS.gearDragCd * params.gearProgress;
  const inducedCd = 0.044 * cl * cl * inducedDragReduction;

  return {
    cl,
    cd: cd0 + inducedCd,
    groundEffectFactor,
  };
}

/**
 * Creates a fresh Airbus commercial airliner parked cleanly at Runway 36 threshold,
 * configured in standard takeoff CONF 1 flaps and Gear DOWN, facing North (360°).
 */
export function createInitialAircraftState(): AircraftPhysicsState {
  const groundY = sampleTerrainHeight(RUNWAY_CONFIG.centerX, RUNWAY_CONFIG.spawnZ);
  return {
    position: new THREE.Vector3(
      RUNWAY_CONFIG.centerX,
      groundY + PHYSICS_CONSTANTS.gearHeight,
      RUNWAY_CONFIG.spawnZ
    ),
    velocity: new THREE.Vector3(0, 0, 0),
    quaternion: new THREE.Quaternion(), // Identity: forward -Z (North), up +Y, right +X
    angularVelocity: new THREE.Vector3(0, 0, 0),
    throttle: 0,
    actualThrust: 0,
    flaps: 1, // Standard Airbus CONF 1 takeoff flaps
    gearDeployed: true,
    gearProgress: 1,
    gearCompression: 0,
    gearCompressionVel: 0,
    lastTouchdownFpm: null,
    touchdownTimer: 0,
    inGroundEffect: true,
    onGround: true,
    isStalling: false,
    isBraking: false,
    crashed: false,
    aoaDeg: 0,
  };
}

/**
 * Cycles Airbus flap settings: 0 -> 1 -> 2 -> FULL (3) -> 0.
 */
export function cycleFlaps(state: AircraftPhysicsState): FlapSetting {
  state.flaps = ((state.flaps + 1) % 4) as FlapSetting;
  return state.flaps;
}

/**
 * Toggles landing gear command (preventing retraction while weight is on wheels on the ground).
 */
export function toggleLandingGear(state: AircraftPhysicsState): boolean {
  if (state.onGround && state.gearDeployed) {
    // Safety squat-switch interlock: cannot retract landing gear while resting on runway
    return state.gearDeployed;
  }
  state.gearDeployed = !state.gearDeployed;
  return state.gearDeployed;
}

/**
 * Advances commercial airliner flight physics by `rawDt` seconds using strict Quaternion
 * rotations, heavy mass/inertia damping, turbofan spool-up lag, flaps, landing gear drag,
 * ground effect, and landing suspension compression.
 */
export function stepFlightPhysics(
  state: AircraftPhysicsState,
  input: FlightControlInput,
  rawDt: number,
  heightSampler: (x: number, z: number) => number = sampleTerrainHeight
): void {
  const dt = Math.min(Math.max(rawDt, 0), PHYSICS_CONSTANTS.maxDeltaTime);
  if (dt <= 0 || state.crashed) {
    return;
  }

  // 1. Update pilot thrust lever (target throttle 0..1)
  if (input.throttleDelta !== 0) {
    state.throttle = THREE.MathUtils.clamp(
      state.throttle + input.throttleDelta * 0.55 * dt,
      0,
      1
    );
  }

  // 2. Turbofan Engine Spool-up / Spool-down lag (~2.0s realistic response)
  const spoolTau =
    state.throttle >= state.actualThrust
      ? PHYSICS_CONSTANTS.spoolUpTau
      : PHYSICS_CONSTANTS.spoolDownTau;
  const spoolAlpha = 1 - Math.exp(-dt / spoolTau);
  state.actualThrust += (state.throttle - state.actualThrust) * spoolAlpha;
  if (Math.abs(state.throttle - state.actualThrust) < 0.0005) {
    state.actualThrust = state.throttle;
  }

  // 3. Smooth Landing Gear retraction/extension actuator (~3.2 seconds full cycle)
  const targetGear = state.gearDeployed ? 1 : 0;
  const gearStep = dt / 3.2;
  if (state.gearProgress < targetGear) {
    state.gearProgress = Math.min(targetGear, state.gearProgress + gearStep);
  } else if (state.gearProgress > targetGear) {
    state.gearProgress = Math.max(targetGear, state.gearProgress - gearStep);
  }

  // Decay touchdown callout timer
  if (state.touchdownTimer > 0) {
    state.touchdownTimer = Math.max(0, state.touchdownTimer - dt);
    if (state.touchdownTimer === 0) {
      state.lastTouchdownFpm = null;
    }
  }

  // Spring-damper shock absorber recovery for landing gear struts
  if (state.gearCompression > 0 || Math.abs(state.gearCompressionVel) > 0.001) {
    const kSpring = 26;
    const cDamp = 9.5;
    const acc = -kSpring * state.gearCompression - cDamp * state.gearCompressionVel;
    state.gearCompressionVel += acc * dt;
    state.gearCompression = THREE.MathUtils.clamp(
      state.gearCompression + state.gearCompressionVel * dt,
      0,
      1
    );
    if (state.gearCompression < 0.002 && Math.abs(state.gearCompressionVel) < 0.01) {
      state.gearCompression = 0;
      state.gearCompressionVel = 0;
    }
  }

  // Extract local aircraft basis vectors from quaternion
  _forward.set(0, 0, -1).applyQuaternion(state.quaternion).normalize();
  _up.set(0, 1, 0).applyQuaternion(state.quaternion).normalize();
  _right.set(1, 0, 0).applyQuaternion(state.quaternion).normalize();

  const speed = state.velocity.length();
  const forwardSpeed = Math.max(0, state.velocity.dot(_forward));

  // Height above terrain for ground effect & landing detection
  const terrainY = heightSampler(state.position.x, state.position.z);
  const surfaceY = Math.max(terrainY, WORLD_CONFIG.waterLevel);
  const activeGearHeight = THREE.MathUtils.lerp(
    PHYSICS_CONSTANTS.bellyHeight,
    PHYSICS_CONSTANTS.gearHeight,
    state.gearProgress
  );
  const aglMeters = Math.max(0, state.position.y - activeGearHeight - surfaceY);
  state.inGroundEffect = aglMeters <= PHYSICS_CONSTANTS.groundEffectHeightMeters;

  // 4. Angle of Attack (AoA)
  let aoaRad = 0;
  if (speed > 3.0) {
    _velDir.copy(state.velocity).divideScalar(speed);
    const velUp = _velDir.dot(_up);
    const velFwd = Math.max(0.08, _velDir.dot(_forward));
    aoaRad = Math.atan2(-velUp, velFwd);
  }
  state.aoaDeg = THREE.MathUtils.radToDeg(aoaRad);

  // 5. Dynamic Stall Detection (depends on current Flap configuration & AoA)
  const flapProfile = FLAP_PROFILES[state.flaps];
  const stallSpeed = flapProfile.stallSpeedMs;
  const stalling =
    !state.onGround &&
    (forwardSpeed < stallSpeed ||
      (forwardSpeed < stallSpeed * 1.4 && state.aoaDeg > 17.5));
  state.isStalling = stalling;

  // 6. Heavy Airliner Rotational Inertia & Smooth Fly-by-Wire Control Damping
  const aeroAuthority = THREE.MathUtils.clamp(forwardSpeed / 56, 0.08, 1.0);

  // Weighty commercial airliner max rates: calm, steady, linear (not twitchy fighter rates)
  const targetPitchRate = state.onGround
    ? // Allow smooth takeoff rotation above ~46 m/s (~90 KTS)
      input.pitch > 0
      ? input.pitch * 0.36 * THREE.MathUtils.clamp((forwardSpeed - 42) / 18, 0, 1)
      : 0
    : input.pitch * 0.56 * aeroAuthority;

  const targetRollRate = state.onGround
    ? 0
    : -input.roll * 0.72 * aeroAuthority;

  // Ground nosewheel tiller steering vs airborne rudder yaw
  const groundSteerAuthority = THREE.MathUtils.clamp(speed / 15, 0, 1) * (1 - THREE.MathUtils.clamp((speed - 35) / 50, 0, 0.65));
  const targetYawRate = state.onGround
    ? -input.yaw * 0.52 * groundSteerAuthority
    : -input.yaw * 0.34 * aeroAuthority;

  // Heavy airframe rotational inertia (slower, smoother damping constants than agile fighters)
  const pitchLerp = 1 - Math.exp(-3.4 * dt);
  const rollLerp = 1 - Math.exp(-3.8 * dt);
  const yawLerp = 1 - Math.exp(-3.2 * dt);

  state.angularVelocity.x = THREE.MathUtils.lerp(
    state.angularVelocity.x,
    targetPitchRate,
    pitchLerp
  );
  state.angularVelocity.y = THREE.MathUtils.lerp(
    state.angularVelocity.y,
    targetYawRate,
    yawLerp
  );
  state.angularVelocity.z = THREE.MathUtils.lerp(
    state.angularVelocity.z,
    targetRollRate,
    rollLerp
  );

  // Authentic nose-down stall recovery pitching moment
  if (stalling) {
    const stallSeverity = THREE.MathUtils.clamp(
      (stallSpeed - forwardSpeed) / stallSpeed + 0.32,
      0.22,
      1.0
    );
    const noseDownPitch = -0.44 * stallSeverity;
    state.angularVelocity.x = THREE.MathUtils.lerp(
      state.angularVelocity.x,
      noseDownPitch,
      1 - Math.exp(-2.2 * dt)
    );
  } else if (!state.onGround) {
    // Gentle coordinated-turn yaw assistance when banked (Airbus turn coordination)
    const bankSin = THREE.MathUtils.clamp(-_right.y, -1, 1);
    if (Math.abs(input.pitch) < 0.05) {
      state.angularVelocity.y += bankSin * 0.16 * dt;
    }
  }

  // Apply incremental local rotations via strict Quaternion multiplication (zero gimbal lock)
  _dqPitch.setFromAxisAngle(_localX, state.angularVelocity.x * dt);
  _dqYaw.setFromAxisAngle(_localY, state.angularVelocity.y * dt);
  _dqRoll.setFromAxisAngle(_localZ, state.angularVelocity.z * dt);

  state.quaternion.multiply(_dqYaw);
  state.quaternion.multiply(_dqPitch);
  state.quaternion.multiply(_dqRoll);
  state.quaternion.normalize();

  // Refresh basis vectors
  _forward.set(0, 0, -1).applyQuaternion(state.quaternion).normalize();
  _up.set(0, 1, 0).applyQuaternion(state.quaternion).normalize();
  _right.set(1, 0, 0).applyQuaternion(state.quaternion).normalize();

  // 7. Aerodynamic & Propulsive Forces
  _force.set(0, 0, 0);

  // 7a. Gravity
  _force.y -= PHYSICS_CONSTANTS.mass * PHYSICS_CONSTANTS.gravity;

  // 7b. Spooled Turbofan Thrust along forward axis
  const thrustMag = state.actualThrust * PHYSICS_CONSTANTS.maxThrust;
  _force.addScaledVector(_forward, thrustMag);

  // 7c. Dynamic Lift & Drag (airspeed², AoA, Flaps, Gear, Ground Effect)
  const dynamicPressure = 0.5 * PHYSICS_CONSTANTS.airDensity * forwardSpeed * forwardSpeed;
  const { cl, cd } = computeAirlinerAeroCoeffs({
    aoaRad,
    flaps: state.flaps,
    gearProgress: state.gearProgress,
    aglMeters,
    isStalling: stalling,
  });

  const liftMag = dynamicPressure * PHYSICS_CONSTANTS.wingArea * cl;
  _force.addScaledVector(_up, liftMag);

  if (speed > 0.05) {
    const dragMag =
      0.5 * PHYSICS_CONSTANTS.airDensity * speed * speed * PHYSICS_CONSTANTS.wingArea * cd;
    _velDir.copy(state.velocity).divideScalar(speed);
    _force.addScaledVector(_velDir, -dragMag);
  }

  // 7d. Weathervane lateral directional stability & heavy flight-path damping
  const sideSpeed = state.velocity.dot(_right);
  _force.addScaledVector(
    _right,
    -sideSpeed * PHYSICS_CONSTANTS.mass * (state.onGround ? 3.8 : 1.15)
  );

  if (!state.onGround) {
    const upSlip = state.velocity.dot(_up);
    _force.addScaledVector(_up, -upSlip * PHYSICS_CONSTANTS.mass * 0.72);
  }

  // 7e. Ground rolling resistance & carbon wheel brakes (B key)
  const brakeActive = state.onGround && input.brake;
  state.isBraking = brakeActive;
  if (state.onGround && speed > 0.02) {
    const onPaved = isOnRunway(state.position.x, state.position.z);
    const rollingCoeff = onPaved ? 0.015 : 0.085;
    // Realistic airliner deceleration (~4.5–5.2 m/s² max autobrake + spoilers)
    const brakeCoeff = brakeActive ? 0.52 : 0;
    const frictionForce =
      PHYSICS_CONSTANTS.mass * PHYSICS_CONSTANTS.gravity * (rollingCoeff + brakeCoeff);
    const maxStopForce = (speed * PHYSICS_CONSTANTS.mass) / Math.max(dt, 0.001);
    const appliedFriction = Math.min(frictionForce, maxStopForce);
    _velDir.copy(state.velocity).divideScalar(speed);
    _force.addScaledVector(_velDir, -appliedFriction);
  }

  // 8. Linear Velocity & Position Integration
  state.velocity.addScaledVector(_force, dt / PHYSICS_CONSTANTS.mass);

  if (state.onGround && state.actualThrust < 0.02 && state.velocity.lengthSq() < 0.08) {
    state.velocity.set(0, 0, 0);
  }

  const newSpeed = state.velocity.length();
  if (newSpeed > PHYSICS_CONSTANTS.maxSpeedMs) {
    state.velocity.multiplyScalar(PHYSICS_CONSTANTS.maxSpeedMs / newSpeed);
  }

  state.position.addScaledVector(state.velocity, dt);

  // Keep inside world ocean boundary
  const horizDist = Math.hypot(state.position.x, state.position.z);
  if (horizDist > PHYSICS_CONSTANTS.worldBoundary) {
    const clampScale = PHYSICS_CONSTANTS.worldBoundary / horizDist;
    state.position.x *= clampScale;
    state.position.z *= clampScale;
  }

  // 9. Ground / Runway / Water Touchdown & Suspension Physics
  const newTerrainY = heightSampler(state.position.x, state.position.z);
  const newSurfaceY = Math.max(newTerrainY, WORLD_CONFIG.waterLevel);
  const minCenterY = newSurfaceY + activeGearHeight;

  if (state.position.y <= minCenterY + 0.08) {
    const verticalImpactMs = -state.velocity.y;
    const impactFpm = verticalImpactMs * PHYSICS_CONSTANTS.metersToFeet * 60;
    const overWater = newTerrainY < WORLD_CONFIG.waterLevel + 0.1;

    // Crash if ditching into water, belly-slamming without gear, or severe impact > 1400 FPM (~7.1 m/s)
    if (
      overWater ||
      (!state.onGround && verticalImpactMs > 8.5) ||
      (!state.onGround && state.gearProgress < 0.65 && verticalImpactMs > 2.2)
    ) {
      state.position.y = minCenterY;
      state.velocity.set(0, 0, 0);
      state.angularVelocity.set(0, 0, 0);
      state.throttle = 0;
      state.actualThrust = 0;
      state.onGround = true;
      state.isStalling = false;
      state.crashed = true;
      return;
    }

    const liftExceedsWeight =
      _force.y > 0 || liftMag > PHYSICS_CONSTANTS.mass * PHYSICS_CONSTANTS.gravity * 1.005;

    if (liftExceedsWeight && state.velocity.y > 0.002) {
      // Smooth takeoff liftoff without snapping velocity back to zero
      state.onGround = false;
    } else {
      // Record touchdown vertical descent rate & trigger landing gear shock absorption!
      if (!state.onGround && verticalImpactMs > 0.15) {
        state.lastTouchdownFpm = -Math.round(impactFpm);
        state.touchdownTimer = 5.5;
        state.gearCompression = THREE.MathUtils.clamp(verticalImpactMs / 4.2, 0.14, 0.95);
        state.gearCompressionVel = verticalImpactMs * 0.45;
      }

      state.position.y = minCenterY;
      if (state.velocity.y < 0) {
        state.velocity.y = 0;
      }
      state.onGround = true;

      // Keep wings level on wheels while permitting smooth nose rotation up to 11.5° (prevents tailstrike!)
      _euler.setFromQuaternion(state.quaternion, 'YXZ');
      const targetGroundPitch =
        input.pitch > 0 && forwardSpeed > 44
          ? THREE.MathUtils.clamp(_euler.x, 0, THREE.MathUtils.degToRad(11.5))
          : THREE.MathUtils.lerp(_euler.x, 0, 1 - Math.exp(-5.5 * dt));
      const targetGroundRoll = THREE.MathUtils.lerp(_euler.z, 0, 1 - Math.exp(-8.5 * dt));
      _euler.x = targetGroundPitch;
      _euler.z = targetGroundRoll;
      state.quaternion.setFromEuler(_euler);
      state.quaternion.normalize();
    }
  } else {
    state.onGround = false;
  }
}

/**
 * Extracts crisp Airbus avionics HUD telemetry from the physics state.
 */
export function computeFlightTelemetry(
  state: AircraftPhysicsState,
  heightSampler: (x: number, z: number) => number = sampleTerrainHeight
): FlightTelemetry {
  _forward.set(0, 0, -1).applyQuaternion(state.quaternion).normalize();
  _right.set(1, 0, 0).applyQuaternion(state.quaternion).normalize();
  _up.set(0, 1, 0).applyQuaternion(state.quaternion).normalize();

  const pitchRad = Math.asin(THREE.MathUtils.clamp(_forward.y, -1, 1));
  const pitchDeg = THREE.MathUtils.radToDeg(pitchRad);

  const rollRad = Math.atan2(-_right.y, _up.y);
  const rollDeg = THREE.MathUtils.radToDeg(rollRad);

  let headingDeg = THREE.MathUtils.radToDeg(Math.atan2(_forward.x, -_forward.z));
  if (headingDeg < 0) headingDeg += 360;
  headingDeg = headingDeg % 360;

  const speedMs = state.velocity.length();
  const activeGearHeight = THREE.MathUtils.lerp(
    PHYSICS_CONSTANTS.bellyHeight,
    PHYSICS_CONSTANTS.gearHeight,
    state.gearProgress
  );
  const terrainY = Math.max(
    heightSampler(state.position.x, state.position.z),
    WORLD_CONFIG.waterLevel
  );
  const aglMeters = Math.max(0, state.position.y - activeGearHeight - terrainY);
  const mslMeters = Math.max(0, state.position.y - activeGearHeight);

  // Realistic turbofan N1% scale: Flight/Ground idle ~22%, TOGA full thrust 100%
  const n1Pct = Math.round(22 + state.actualThrust * 78);

  return {
    airspeedKnots: speedMs * PHYSICS_CONSTANTS.msToKnots,
    altitudeFeet: mslMeters * PHYSICS_CONSTANTS.metersToFeet,
    aglFeet: aglMeters * PHYSICS_CONSTANTS.metersToFeet,
    throttlePct: Math.round(state.throttle * 100),
    n1Pct,
    headingDeg,
    pitchDeg,
    rollDeg,
    aoaDeg: state.aoaDeg,
    verticalSpeedFpm: state.velocity.y * PHYSICS_CONSTANTS.metersToFeet * 60,
    flaps: state.flaps,
    gearDeployed: state.gearDeployed,
    gearProgress: state.gearProgress,
    gearCompression: state.gearCompression,
    lastTouchdownFpm: state.lastTouchdownFpm,
    inGroundEffect: state.inGroundEffect,
    onGround: state.onGround,
    onRunway: state.onGround && isOnRunway(state.position.x, state.position.z),
    isStalling: state.isStalling,
    isBraking: state.isBraking,
    crashed: state.crashed,
  };
}
