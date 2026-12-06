import * as THREE from 'three';
import { A320_CONFIG, type AircraftConfig } from './aircraftConfig';
import {
  PHYSICS_CONSTANTS,
  createInitialAircraftState,
  getAircraftProfile,
  type AircraftPhysicsState,
  type FlapSetting,
} from './flightPhysics';
import { RUNWAY_CONFIG, sampleTerrainHeight } from './terrainData';

// 把飛機放到指定起點（跑道頭或空中），供任務與重置使用。
// 航向慣例：0° = 北（−Z）、90° = 東（+X）；機體以 Y 軸旋轉 −航向 對齊。

export type SpawnSpec =
  | {
      kind: 'runway';
      /** 重心水平位置（公尺） */
      x: number;
      z: number;
      headingDeg: number;
    }
  | {
      kind: 'air';
      x: number;
      z: number;
      /** 主輪底部的平均海平面高度（呎），與 HUD ALT 相同 */
      altitudeFt: number;
      headingDeg: number;
      /** 真空速（kt），起點以無風近似為指示空速 */
      speedKt: number;
      flaps: FlapSetting;
      gearDown: boolean;
      /** 油門 0..1 */
      throttle: number;
      /** 初始俯仰（度），預設 2° */
      pitchDeg?: number;
    };

/** 主輪底部到重心的高度差（公尺）：由該機型的停放高度推得 */
function parkedCgAboveGround(config: AircraftConfig): number {
  return getAircraftProfile(config).parkedCgHeight;
}

export function createSpawnState(spec: SpawnSpec, config: AircraftConfig = A320_CONFIG): AircraftPhysicsState {
  const s = createInitialAircraftState(config);
  const yaw = -THREE.MathUtils.degToRad(spec.headingDeg);
  if (spec.kind === 'runway') {
    s.position.set(spec.x, sampleTerrainHeight(spec.x, spec.z) + parkedCgAboveGround(config), spec.z);
    s.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
    return s;
  }

  const pitch = THREE.MathUtils.degToRad(spec.pitchDeg ?? 2);
  const speed = spec.speedKt / PHYSICS_CONSTANTS.msToKnots;
  const fwdX = Math.sin(THREE.MathUtils.degToRad(spec.headingDeg));
  const fwdZ = -Math.cos(THREE.MathUtils.degToRad(spec.headingDeg));
  // 主輪底部約在重心下方 parkedCgAboveGround()（起落架收起時略高，差異不影響起點高度判讀）
  const cgY = spec.altitudeFt / PHYSICS_CONSTANTS.metersToFeet + parkedCgAboveGround(config);
  s.position.set(spec.x, cgY, spec.z);
  s.velocity.set(fwdX * speed, 0, fwdZ * speed);
  s.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  s.flaps = spec.flaps;
  s.controls.flapDeg = config.flapSettings[spec.flaps].flapDeg;
  s.gearDeployed = spec.gearDown;
  s.gearProgress = spec.gearDown ? 1 : 0;
  s.onGround = false;
  s.inGroundEffect = false;
  s.parkingBrake = false;
  s.throttle = spec.throttle;
  s.actualThrust = spec.throttle;
  s.trueAirspeed = speed;
  s.indicatedAirspeed = speed;
  return s;
}
