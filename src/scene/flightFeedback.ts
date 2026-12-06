import * as THREE from 'three';
import type { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import type { AircraftConfig } from '../sim/aircraftConfig';
import type { AircraftPhysicsState } from '../sim/flightPhysics';
import { CameraShake, touchdownImpulse, type ShakeOffset } from './cameraShake';
import { ParticleEffects } from './particleEffects';

// 操作回饋總管：訂閱遊戲事件，驅動鏡頭震動與粒子特效（接地輪胎煙、撞擊、墜海）。
// 與聲音系統相同，只依事件與每幀狀態運作，不改物理。

export interface FeedbackFrame {
  dt: number;
  physics: AircraftPhysicsState;
  onRunway: boolean;
  /** 內插後的根節點位置與姿態（粒子發射點用） */
  rootPosition: THREE.Vector3;
  rootQuaternion: THREE.Quaternion;
  /** 視窗高度（像素）／(2·tan(fov/2)) */
  pixelScale: number;
}

const GEAR_POINTS_CACHE = new WeakMap<AircraftConfig, THREE.Vector3[]>();

function getMainGearPoints(config: AircraftConfig): THREE.Vector3[] {
  const cached = GEAR_POINTS_CACHE.get(config);
  if (cached) return cached;
  const pts = config.contacts
    .filter((c) => c.kind === 'main')
    .map((c) => new THREE.Vector3(c.position[0], c.position[1], c.position[2]));
  GEAR_POINTS_CACHE.set(config, pts);
  return pts;
}

export class FlightFeedback {
  public readonly shake = new CameraShake();
  public readonly particles = new ParticleEffects(1024);
  private readonly unsubscribe: () => void;
  private lastFrame: FeedbackFrame | null = null;
  /** 墜毀後持續冒煙的位置；null = 未墜毀或墜海 */
  private crashSmokeAt: THREE.Vector3 | null = null;
  private crashSmokeTimer = 0;
  private readonly _p = new THREE.Vector3();
  private readonly _v = new THREE.Vector3();

  constructor(events: EventBus<GameEvent>, scene: THREE.Scene) {
    scene.add(this.particles.points);
    this.unsubscribe = events.onAny((e) => this.handle(e));
  }

  public setShakeEnabled(enabled: boolean): void {
    this.shake.enabled = enabled;
  }

  private handle(e: GameEvent): void {
    const f = this.lastFrame;
    switch (e.type) {
      case 'touchdown': {
        this.shake.trigger(touchdownImpulse(e.sinkRateFpm));
        if (!f) break;
        // 輪胎由靜止瞬間轉到接地速度，鋪面上冒白煙；草地揚起塵土
        const strength = THREE.MathUtils.clamp(e.airspeedKnots / 140, 0.3, 1.2);
        for (const local of getMainGearPoints(f.physics.config)) {
          this._p.copy(local).applyQuaternion(f.rootQuaternion).add(f.rootPosition);
          this._v.copy(f.physics.velocity).multiplyScalar(0.35).setY(0.6);
          this.particles.emit(e.onRunway ? 'tireSmoke' : 'dust', {
            count: Math.round(10 + 14 * strength),
            position: this._p,
            spread: 0.6,
            velocity: this._v,
            jitter: 1.2,
            scale: 0.8 + 0.4 * strength,
          });
        }
        break;
      }
      case 'crash': {
        this.shake.trigger(1.5);
        if (!f) break;
        const water = e.reason.includes('海');
        this._p.copy(f.physics.position);
        if (water) {
          this.particles.emit('splash', { count: 140, position: this._p, spread: 8, velocity: this._v.set(0, 11, 0), jitter: 6, scale: 1.4 });
          this.particles.emit('mist', { count: 50, position: this._p, spread: 12, velocity: this._v.set(0, 2, 0), jitter: 3, scale: 1.3 });
          this.crashSmokeAt = null;
        } else {
          this.particles.emit('fire', { count: 70, position: this._p, spread: 6, velocity: this._v.set(0, 4, 0), jitter: 5, scale: 1.5 });
          this.particles.emit('dust', { count: 60, position: this._p, spread: 10, velocity: this._v.set(0, 1, 0), jitter: 8, scale: 1.5 });
          this.particles.emit('smoke', { count: 30, position: this._p, spread: 5, velocity: this._v.set(0, 3, 0), jitter: 2 });
          this.crashSmokeAt = this._p.clone();
        }
        break;
      }
      case 'reset':
        this.shake.reset();
        this.particles.clear();
        this.crashSmokeAt = null;
        break;
      default:
        break;
    }
  }

  /** 每幀更新；回傳本幀鏡頭震動 */
  public update(f: FeedbackFrame, wind: THREE.Vector3): ShakeOffset {
    this.lastFrame = f;
    const p = f.physics;
    // 墜毀後持續冒黑煙（約每秒 12 團）
    if (this.crashSmokeAt && p.crashed) {
      this.crashSmokeTimer += f.dt;
      while (this.crashSmokeTimer > 1 / 12) {
        this.crashSmokeTimer -= 1 / 12;
        this.particles.emit('smoke', { count: 1, position: this.crashSmokeAt, spread: 4, velocity: this._v.set(0, 3.5, 0), jitter: 1 });
        if (Math.random() < 0.4) this.particles.emit('fire', { count: 1, position: this.crashSmokeAt, spread: 3, velocity: this._v.set(0, 3, 0), jitter: 1.5 });
      }
    }
    this.particles.update(f.dt, wind, f.pixelScale);
    return this.shake.update({
      dt: f.dt,
      onGround: p.onGround && !p.crashed,
      onRunway: f.onRunway,
      groundSpeedMs: Math.hypot(p.velocity.x, p.velocity.z),
      buffeting: p.isStalling,
      n1Ratio: p.actualThrust,
    });
  }

  public dispose(): void {
    this.unsubscribe();
    this.particles.points.removeFromParent();
    this.particles.dispose();
  }
}
