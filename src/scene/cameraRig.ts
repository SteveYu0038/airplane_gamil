import * as THREE from 'three';
import type { Vec3Tuple } from '../sim/aircraftConfig';
import type { AircraftCameraProfile } from '../sim/aircraftCatalog';
import { PHYSICS_CONSTANTS } from '../sim/flightPhysics';
import { sampleTerrainHeight, WORLD_CONFIG } from '../sim/terrainData';

// 三種視角（追蹤、駕駛艙、繞機）的相機控制（自 FlightEngine.ts 拆出，行為不變）。

export type CameraMode = 'chase' | 'cockpit' | 'orbit';

export const CAMERA_MODES: readonly CameraMode[] = ['chase', 'cockpit', 'orbit'];

export const COCKPIT_NEAR = 0.12;
export const EXTERIOR_NEAR = 0.35;

/**
 * 駕駛艙視角參數（第一人稱，左座機長）。
 *
 * 依據：
 * - 眼位以 Blender 參考點 Ref_Pilot_Eye (−0.55, 4.68, −13.83) 為基準（根物件座標，m）。
 *   座艙 v11（tools/blender/build_a320_cockpit_v11.py）已把前窗開口回寫模型，並把儀表板前移升高：
 *   眼睛到 PFD 約 0.89 m、PFD 中心在水平線下約 34°、遮光罩前緣在水平線下約 13.9°、前窗下緣約 13.2°
 *   （皆為模型量測的視覺設計值，非 Airbus 官方尺寸，需驗證）。v10 以前需要的「前傾坐姿」偏移已移除。
 * - 視野以「水平視角」設定，再依畫面寬高比換算垂直視角（Three.js 的 fov 為垂直角），
 *   避免寬螢幕時水平視角過大（原 66° 垂直 ≈ 16:9 下 98° 水平）造成魚眼拉伸。
 */
export const COCKPIT_VIEW = {
  /** 相對 Ref_Pilot_Eye 的眼位偏移（根物件座標，m；−Z 朝機頭、+Y 朝上） */
  eyeOffset: [0.0, 0.06, 0.0] as const,
  /** 預設水平視角（度） */
  hFovDeg: 78,
  /** 滾輪縮放範圍（水平視角，度） */
  hFovMinDeg: 40,
  hFovMaxDeg: 100,
  /** 垂直視角上下限（度），避免直立螢幕或超寬螢幕時失真 */
  vFovMinDeg: 34,
  vFovMaxDeg: 75,
  /** 預設視線下俯角（度）：前窗在畫面上半、下緣可見 PFD／ND 上半部 */
  lookDownDeg: 14,
  /** 自由視角範圍（度）。往上可越過頭頂（視線仰角最大 150° − 14° = 136°，相當於頭後仰加眼球上轉），
   *  看得到在眼位正上方偏後的頂板（A350 頂板面中心約在仰角 139°）；越過頭頂後畫面上方朝機尾，
   *  與抬頭看頂板時相同（頂板字頂朝機尾，見 A350 v08）。角度為遊戲設計值，非人體量測（需驗證） */
  yawLimitDeg: 135,
  pitchUpLimitDeg: 150,
  pitchDownLimitDeg: 55,
} as const;

const DEG2RAD = THREE.MathUtils.DEG2RAD;

/** 依水平視角與寬高比換算 Three.js 垂直視角（度） */
export function cockpitVerticalFov(hFovDeg: number, aspect: number): number {
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 16 / 9;
  const v = 2 * Math.atan(Math.tan((hFovDeg * DEG2RAD) / 2) / a) / DEG2RAD;
  return THREE.MathUtils.clamp(v, COCKPIT_VIEW.vFovMinDeg, COCKPIT_VIEW.vFovMaxDeg);
}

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

  // 依機型調整的視角參數（預設為 A320）
  private pilotEye: Vec3Tuple = [...PHYSICS_CONSTANTS.pilotEye];
  private chaseDist = 47;
  private chaseHeight = 13.2;
  private chaseLookAhead = 38;
  private orbitMin = 22;
  private orbitMax = 115;

  // 繞機視角狀態
  private orbitYaw = 0.62;
  private orbitPitch = 0.24;
  private orbitRadius = 52;
  private orbitDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // 駕駛艙自由視角（頭部轉動）：拖曳時設定目標，放開後平滑回正
  private cockpitHFov: number = COCKPIT_VIEW.hFovDeg;
  private headYawTarget = 0;
  private headPitchTarget = 0;
  private headYaw = 0;
  private headPitch = 0;
  private lookDragging = false;
  private readonly _headEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _headQuat = new THREE.Quaternion();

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

  /** 依所選機型調整駕駛眼位、追蹤距離與繞機半徑 */
  public setAircraftView(pilotEye: Vec3Tuple, profile: AircraftCameraProfile): void {
    this.pilotEye = pilotEye;
    this.chaseDist = profile.chaseDist;
    this.chaseHeight = profile.chaseHeight;
    this.chaseLookAhead = profile.chaseLookAhead;
    this.orbitMin = profile.orbitMin;
    this.orbitMax = profile.orbitMax;
    this.orbitRadius = THREE.MathUtils.clamp(profile.orbitRadius, this.orbitMin, this.orbitMax);
  }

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
    this.endCockpitLook();
  }

  /** 繞機視角：滾輪縮放距離；駕駛艙視角：滾輪調整視野（水平視角） */
  public zoomOrbit(deltaY: number): void {
    if (this.mode === 'cockpit') {
      this.cockpitHFov = THREE.MathUtils.clamp(this.cockpitHFov + deltaY * 0.02, COCKPIT_VIEW.hFovMinDeg, COCKPIT_VIEW.hFovMaxDeg);
      return;
    }
    if (this.mode !== 'orbit') return;
    this.orbitRadius = THREE.MathUtils.clamp(this.orbitRadius + deltaY * 0.025, this.orbitMin, this.orbitMax);
  }

  public get isCockpitLooking(): boolean {
    return this.lookDragging;
  }

  /** 駕駛艙視角：開始拖曳環視（右鍵，或未啟用滑鼠飛行時左鍵） */
  public beginCockpitLook(x: number, y: number): void {
    if (this.mode !== 'cockpit') return;
    this.lookDragging = true;
    this.lastPointerX = x;
    this.lastPointerY = y;
  }

  /** 駕駛艙視角：拖曳中；回傳是否已處理 */
  public dragCockpitLook(x: number, y: number): boolean {
    if (this.mode !== 'cockpit' || !this.lookDragging) return false;
    const dx = x - this.lastPointerX;
    const dy = y - this.lastPointerY;
    this.lastPointerX = x;
    this.lastPointerY = y;
    // 靈敏度隨視野縮放，放大時轉動較慢
    const k = 0.0042 * (this.cockpitHFov / COCKPIT_VIEW.hFovDeg);
    // 視線越過頭頂（仰角 > 90°，面向機尾）時，同樣的偏航會讓畫面往反方向轉；左右拖曳反向，維持「往右拖＝往右看」
    const pastVertical = Math.cos(this.headPitchTarget - COCKPIT_VIEW.lookDownDeg * DEG2RAD) < 0;
    this.headYawTarget = THREE.MathUtils.clamp(
      this.headYawTarget - (pastVertical ? -dx : dx) * k,
      -COCKPIT_VIEW.yawLimitDeg * DEG2RAD,
      COCKPIT_VIEW.yawLimitDeg * DEG2RAD,
    );
    this.headPitchTarget = THREE.MathUtils.clamp(
      this.headPitchTarget - dy * k,
      -COCKPIT_VIEW.pitchDownLimitDeg * DEG2RAD,
      COCKPIT_VIEW.pitchUpLimitDeg * DEG2RAD,
    );
    return true;
  }

  /** 駕駛艙視角：放開滑鼠後視線平滑回到正前方 */
  public endCockpitLook(): void {
    this.lookDragging = false;
    this.headYawTarget = 0;
    this.headPitchTarget = 0;
  }

  /** 駕駛艙視角：立即回正並恢復預設視野（切換視角或重置時使用） */
  public resetCockpitView(): void {
    this.lookDragging = false;
    this.headYawTarget = this.headPitchTarget = this.headYaw = this.headPitch = 0;
    this.cockpitHFov = COCKPIT_VIEW.hFovDeg;
  }

  /** 目前駕駛艙水平視角（度，測試與 HUD 用） */
  public get cockpitFovDeg(): number {
    return this.cockpitHFov;
  }

  /** 追蹤相機直接就位（重置或切換視角時使用） */
  public snapChase(pose: CameraTargetPose): void {
    this._vForward.set(0, 0, -1).applyQuaternion(pose.quaternion).normalize();
    this._vUp.set(0, 1, 0).applyQuaternion(pose.quaternion).normalize();

    // 位於垂直尾翼後上方，可同時看到跑道、航廈與城市天際線
    this.chaseCamPos
      .copy(pose.position)
      .addScaledVector(this._vForward, -this.chaseDist)
      .addScaledVector(this._vUp, this.chaseHeight + 0.3);
    this.chaseCamVel.set(0, 0, 0);
    this.chaseLookTarget
      .copy(pose.position)
      .addScaledVector(this._vForward, this.chaseLookAhead - 2)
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

      const followDist = this.chaseDist + THREE.MathUtils.clamp(speed / 28, 0, 7.5);
      this._vDesiredCam
        .copy(pose.position)
        .addScaledVector(this._vForward, -followDist)
        .addScaledVector(this._vUp, this.chaseHeight);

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
        .addScaledVector(this._vForward, this.chaseLookAhead)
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
      const targetFov = cockpitVerticalFov(this.cockpitHFov, this.camera.aspect);
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-8 * dt));
        this.camera.updateProjectionMatrix();
      }
      // 頭部轉動平滑（拖曳時較快跟手，放開回正較柔和）
      const headRate = this.lookDragging ? 18 : 5;
      const headLerp = 1 - Math.exp(-headRate * dt);
      this.headYaw += (this.headYawTarget - this.headYaw) * headLerp;
      this.headPitch += (this.headPitchTarget - this.headPitch) * headLerp;

      // 機長眼位（Ref_Pilot_Eye + 前傾坐姿偏移），轉頭時眼睛略往側後移（頸部轉軸在眼睛後方約 0.1 m）
      const eye = this.pilotEye;
      const off = COCKPIT_VIEW.eyeOffset;
      const neck = 0.1;
      const neckBack = 0.03; // 往後看時上身會略為前傾，後移量遠小於側移，眼睛才不會碰到頭枕
      this._vDesiredCam
        .set(
          eye[0] + off[0] - Math.sin(this.headYaw) * neck,
          eye[1] + off[1],
          eye[2] + off[2] + (1 - Math.cos(this.headYaw)) * neckBack,
        )
        .applyQuaternion(pose.quaternion)
        .add(pose.rootPosition);
      this.camera.position.copy(this._vDesiredCam);
      this._headEuler.set(this.headPitch - COCKPIT_VIEW.lookDownDeg * DEG2RAD, this.headYaw, 0);
      this.camera.quaternion.copy(pose.quaternion).multiply(this._headQuat.setFromEuler(this._headEuler));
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
