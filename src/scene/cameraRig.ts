import * as THREE from 'three';
import { PHYSICS_CONSTANTS } from '../sim/flightPhysics';
import { sampleTerrainHeight, WORLD_CONFIG } from '../sim/terrainData';

// 三種視角（追蹤、駕駛艙、繞機）的相機控制（自 FlightEngine.ts 拆出，行為不變）。

export type CameraMode = 'chase' | 'cockpit' | 'orbit';

export const CAMERA_MODES: readonly CameraMode[] = ['chase', 'cockpit', 'orbit'];

export const COCKPIT_NEAR = 0.12;
export const EXTERIOR_NEAR = 0.35;
const COCKPIT_LOOK_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -6 * THREE.MathUtils.DEG2RAD);

/** 相機跟隨的飛機姿態（內插後） */
export interface CameraTargetPose {
  /** 重心世界座標 */
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  /** 飛機根節點世界座標 */
  readonly rootPosition: THREE.Vector3;
}

export class CameraRig {
  public mode: CameraMode = 'chase';

  // 追蹤視角的彈簧阻尼狀態
  private readonly chaseCamPos = new THREE.Vector3();
  private readonly chaseCamVel = new THREE.Vector3();
  private readonly chaseLookTarget = new THREE.Vector3();

  // 繞機視角狀態（以 35 m 客機尺度設定）
  private orbitYaw = 0.62;
  private orbitPitch = 0.24;
  private orbitRadius = 52;
  private orbitDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // 暫存向量（每幀零配置）
  private readonly _vForward = new THREE.Vector3();
  private readonly _vUp = new THREE.Vector3();
  private readonly _vRight = new THREE.Vector3();
  private readonly _vDesiredCam = new THREE.Vector3();
  private readonly _vDesiredLook = new THREE.Vector3();
  private readonly _vSpringAcc = new THREE.Vector3();

  /** 鏡頭震動（由 CameraShake 計算，每幀設定） */
  private readonly shake = { pitch: 0, yaw: 0, roll: 0, dy: 0 };
  private readonly _shakeEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _shakeQuat = new THREE.Quaternion();

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  /** 設定本幀的鏡頭震動（小角度 rad、垂直位移 m）；繞機視角不套用 */
  public setShake(offset: { pitch: number; yaw: number; roll: number; dy: number }): void {
    this.shake.pitch = offset.pitch;
    this.shake.yaw = offset.yaw;
    this.shake.roll = offset.roll;
    this.shake.dy = offset.dy;
  }

  private applyShake(scale: number, dyScale: number): void {
    const sh = this.shake;
    if (sh.pitch === 0 && sh.yaw === 0 && sh.roll === 0 && sh.dy === 0) return;
    this.camera.position.addScaledVector(this._vUp, sh.dy * dyScale);
    this._shakeEuler.set(sh.pitch * scale, sh.yaw * scale, sh.roll * scale);
    this.camera.quaternion.multiply(this._shakeQuat.setFromEuler(this._shakeEuler));
  }

  public get isOrbitDragging(): boolean {
    return this.orbitDragging;
  }

  /** 繞機視角：開始拖曳 */
  public beginOrbitDrag(x: number, y: number): void {
    if (this.mode !== 'orbit') return;
    this.orbitDragging = true;
    this.lastPointerX = x;
    this.lastPointerY = y;
  }

  /** 繞機視角：拖曳中；回傳是否已處理 */
  public dragOrbit(x: number, y: number): boolean {
    if (this.mode !== 'orbit' || !this.orbitDragging) return false;
    const dx = x - this.lastPointerX;
    const dy = y - this.lastPointerY;
    this.lastPointerX = x;
    this.lastPointerY = y;
    this.orbitYaw -= dx * 0.0065;
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.0055, -0.35, 1.28);
    return true;
  }

  public endOrbitDrag(): void {
    this.orbitDragging = false;
  }

  /** 繞機視角：滾輪縮放距離 */
  public zoomOrbit(deltaY: number): void {
    if (this.mode !== 'orbit') return;
    this.orbitRadius = THREE.MathUtils.clamp(this.orbitRadius + deltaY * 0.025, 22, 115);
  }

  /** 追蹤相機直接就位（重置或切換視角時使用） */
  public snapChase(pose: CameraTargetPose): void {
    this._vForward.set(0, 0, -1).applyQuaternion(pose.quaternion).normalize();
    this._vUp.set(0, 1, 0).applyQuaternion(pose.quaternion).normalize();

    // 位於垂直尾翼後上方，可同時看到跑道、航廈與城市天際線
    this.chaseCamPos
      .copy(pose.position)
      .addScaledVector(this._vForward, -47)
      .addScaledVector(this._vUp, 13.5);
    this.chaseCamVel.set(0, 0, 0);
    this.chaseLookTarget
      .copy(pose.position)
      .addScaledVector(this._vForward, 36)
      .addScaledVector(this._vUp, 2.5);

    this.camera.position.copy(this.chaseCamPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.chaseLookTarget);
  }

  /**
   * 每幀更新相機。
   * @param dt 幀時間（s，已由呼叫端限制上限）
   * @param speed 飛機地速（m/s），用於追蹤視角的視野與距離
   */
  public update(dt: number, pose: CameraTargetPose, speed: number): void {
    this._vForward.set(0, 0, -1).applyQuaternion(pose.quaternion).normalize();
    this._vUp.set(0, 1, 0).applyQuaternion(pose.quaternion).normalize();
    this._vRight.set(1, 0, 0).applyQuaternion(pose.quaternion).normalize();

    if (this.mode !== 'cockpit' && this.camera.near !== EXTERIOR_NEAR) {
      this.camera.near = EXTERIOR_NEAR;
      this.camera.updateProjectionMatrix();
    }

    if (this.mode === 'chase') {
      // 速度越快視野越寬（58° → 68°）
      const targetFov = 58 + THREE.MathUtils.clamp((speed - 35) / 110, 0, 1) * 10;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-3.5 * dt));
        this.camera.updateProjectionMatrix();
      }

      const followDist = 47 + THREE.MathUtils.clamp(speed / 28, 0, 7.5);
      this._vDesiredCam
        .copy(pose.position)
        .addScaledVector(this._vForward, -followDist)
        .addScaledVector(this._vUp, 13.2);

      const camGroundY = Math.max(sampleTerrainHeight(this._vDesiredCam.x, this._vDesiredCam.z), WORLD_CONFIG.waterLevel);
      if (this._vDesiredCam.y < camGroundY + 3.5) {
        this._vDesiredCam.y = camGroundY + 3.5;
      }

      // 適合客機的沉穩彈簧阻尼相機
      const stiffness = 32;
      const damping = 11.2;
      this._vSpringAcc
        .copy(this._vDesiredCam)
        .sub(this.chaseCamPos)
        .multiplyScalar(stiffness)
        .addScaledVector(this.chaseCamVel, -damping);

      this.chaseCamVel.addScaledVector(this._vSpringAcc, dt);
      this.chaseCamPos.addScaledVector(this.chaseCamVel, dt);

      this._vDesiredLook
        .copy(pose.position)
        .addScaledVector(this._vForward, 38)
        .addScaledVector(this._vUp, 2.4);
      const lookLerp = 1 - Math.exp(-9 * dt);
      this.chaseLookTarget.lerp(this._vDesiredLook, lookLerp);

      this.camera.position.copy(this.chaseCamPos);
      // 相機上方向部分跟隨機體滾轉（與幀率無關的指數平滑）
      const upTarget = this._vDesiredLook.set(0, 1, 0).lerp(this._vUp, 0.16).normalize();
      this.camera.up.lerp(upTarget, 1 - Math.exp(-10 * dt)).normalize();
      this.camera.lookAt(this.chaseLookTarget);
      // 追蹤視角離機身較遠，只套用一半的角度震動
      this.applyShake(0.5, 1);
    } else if (this.mode === 'cockpit') {
      // 第一人稱座艙視角：近裁切面縮小以顯示側桿與中央操縱台
      if (this.camera.near !== COCKPIT_NEAR) {
        this.camera.near = COCKPIT_NEAR;
        this.camera.updateProjectionMatrix();
      }
      if (Math.abs(this.camera.fov - 66) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 66, 1 - Math.exp(-8 * dt));
        this.camera.updateProjectionMatrix();
      }
      // 機長設計眼位（Blender Ref_Pilot_Eye），視線略向下 6° 以同時看到外景與儀表板
      this._vDesiredCam.set(...PHYSICS_CONSTANTS.pilotEye).applyQuaternion(pose.quaternion).add(pose.rootPosition);
      this.camera.position.copy(this._vDesiredCam);
      this.camera.quaternion.copy(pose.quaternion).multiply(COCKPIT_LOOK_DOWN);
      this.applyShake(1, 1);
    } else {
      // 360° 繞機檢視
      if (Math.abs(this.camera.fov - 52) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 52, 1 - Math.exp(-6 * dt));
        this.camera.updateProjectionMatrix();
      }
      if (!this.orbitDragging) {
        this.orbitYaw += dt * 0.13;
      }
      const horiz = Math.cos(this.orbitPitch) * this.orbitRadius;
      const offsetX = Math.sin(this.orbitYaw) * horiz;
      const offsetZ = Math.cos(this.orbitYaw) * horiz;
      const offsetY = Math.sin(this.orbitPitch) * this.orbitRadius;

      this._vDesiredCam.set(pose.position.x + offsetX, pose.position.y + offsetY, pose.position.z + offsetZ);
      const camGroundY = Math.max(sampleTerrainHeight(this._vDesiredCam.x, this._vDesiredCam.z), WORLD_CONFIG.waterLevel);
      if (this._vDesiredCam.y < camGroundY + 2.5) {
        this._vDesiredCam.y = camGroundY + 2.5;
      }

      this.camera.position.lerp(this._vDesiredCam, 1 - Math.exp(-10 * dt));
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(pose.position);
    }
  }
}
