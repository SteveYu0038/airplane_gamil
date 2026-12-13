// 固定步長物理的畫面內插（Gaffer on Games「Fix Your Timestep!」做法；第二輪 B1 由 FlightEngine 抽出）。
// 物理位置為重心；渲染時另外換算機體根節點位置（加回根節點相對重心的偏移）。

import * as THREE from 'three';
import { getAircraftProfile, type AircraftPhysicsState } from '../../sim/flightPhysics';
import type { CameraTargetPose } from '../cameraRig';

export class PoseInterpolator {
  private readonly prevPos = new THREE.Vector3();
  private readonly prevQuat = new THREE.Quaternion();
  /** 內插後的重心位置 */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  /** 內插後的機體根節點位置 */
  readonly rootPosition = new THREE.Vector3();
  /** 提供給相機的姿態（參照上方三個向量） */
  readonly pose: CameraTargetPose = {
    position: this.position,
    quaternion: this.quaternion,
    rootPosition: this.rootPosition,
  };

  /** 重置：上一步與渲染姿態都對齊目前物理狀態 */
  reset(physics: AircraftPhysicsState): void {
    this.capture(physics);
    this.position.copy(physics.position);
    this.quaternion.copy(physics.quaternion);
    this.updateRoot(physics);
  }

  /** 每個物理步開始前記下上一步姿態 */
  capture(physics: AircraftPhysicsState): void {
    this.prevPos.copy(physics.position);
    this.prevQuat.copy(physics.quaternion);
  }

  /** 依累加器剩餘比例 alpha（0..1）在上一步與目前狀態之間內插 */
  interpolate(physics: AircraftPhysicsState, alpha: number): void {
    this.position.lerpVectors(this.prevPos, physics.position, alpha);
    this.quaternion.slerpQuaternions(this.prevQuat, physics.quaternion, alpha);
    this.updateRoot(physics);
  }

  /** 套用到機體根節點 */
  applyTo(root: THREE.Object3D): void {
    root.position.copy(this.rootPosition);
    root.quaternion.copy(this.quaternion);
  }

  private updateRoot(physics: AircraftPhysicsState): void {
    this.rootPosition.copy(getAircraftProfile(physics.config).rootOffsetFromCg).applyQuaternion(this.quaternion).add(this.position);
  }
}
