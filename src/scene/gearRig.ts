/**
 * 起落架共用綁定：機輪避震壓縮與轉動、收放順序（艙門先開、起落架動作、艙門關閉）。
 * A320neo 與 A350-1000 共用機輪邏輯；艙門順序目前只有 A350-1000 v04 使用。
 *
 * 機輪節點規格（Blender 匯出，名稱以 <機輪> 表示）：
 *   <機輪>_Axle：避震座，extras radius_m＝輪胎半徑；遊戲端沿本地 Y（Blender 本地 Z）位移表現壓縮，
 *   <機輪>：輪胎＋輪框，繞本地 X 轉動。
 */
import * as THREE from 'three';
import type { AircraftConfig } from '../sim/aircraftConfig';
import type { AircraftPhysicsState } from '../sim/flightPhysics';
import { AXIS_X, DEG, HingePart, extraNumber, findNode, moveToward } from './hingeParts';

type WheelPhysics = Pick<AircraftPhysicsState, 'velocity' | 'quaternion' | 'contactCompression' | 'gearProgress'>;

export interface WheelSet {
  /** 綁定到的機輪數 */
  readonly count: number;
  update(physics: WheelPhysics, dt: number): void;
}

/** 依 [機輪名稱, 接地點 id] 建立機輪組；找不到的節點記入 missing */
export function createWheelSet(
  scene: THREE.Object3D,
  specs: ReadonlyArray<readonly [string, string]>,
  contacts: AircraftConfig['contacts'],
  missing: string[]
): WheelSet {
  const contactIndex = (id: string) => contacts.findIndex((c) => c.id === id);
  const wheels = specs
    .map(([name, contactId]) => {
      const axle = findNode(scene, `${name}_Axle`, missing);
      const mesh = findNode(scene, name, missing);
      if (!axle || !mesh) return null;
      return {
        axle: new HingePart(axle, AXIS_X, -180, 180),
        spin: new HingePart(mesh, AXIS_X, -1e9, 1e9),
        radius: extraNumber(axle, 'radius_m', 0.5),
        contact: contactIndex(contactId),
        angleDeg: 0,
        omegaDeg: 0,
      };
    })
    .filter((w): w is NonNullable<typeof w> => w !== null);

  const fwd = new THREE.Vector3();
  return {
    count: wheels.length,
    update(physics, dt) {
      fwd.set(0, 0, -1).applyQuaternion(physics.quaternion);
      const groundSpeed = physics.velocity.dot(fwd);
      for (const w of wheels) {
        const compression = w.contact >= 0 ? physics.contactCompression[w.contact] ?? 0 : 0;
        w.axle.setOffset(0, compression, 0);
        if (compression > 0.001) {
          w.omegaDeg = -groundSpeed / w.radius / DEG; // 向前滾動 = 繞本地 X 負轉
        } else if (physics.gearProgress < 0.98) {
          w.omegaDeg = moveToward(w.omegaDeg, 0, 2000 * dt); // 收輪時煞停機輪
        } else {
          w.omegaDeg *= Math.exp(-0.35 * dt);
        }
        w.angleDeg = (w.angleDeg + w.omegaDeg * dt) % 360;
        w.spin.setAngle(w.angleDeg);
      }
    },
  };
}

/** 收放過程中艙門動作所占的比例（頭尾各一段；中段為起落架本身動作） */
export const GEAR_DOOR_PHASE = 0.18;

export interface GearSequence {
  /** 起落架放下程度 0（收起）..1（放下） */
  gear: number;
  /** 機腹艙門打開程度 0..1（收放途中打開，放下或收起後關閉） */
  door: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * 由物理的 gearProgress（0 收起 → 1 放下，隨時間線性變化）換算收放順序：
 * 放輪：艙門打開 → 起落架放下 → 艙門關閉；收輪反之。依一般客機起落架艙門順序（需驗證）。
 */
export function gearSequence(progress: number): GearSequence {
  const p = THREE.MathUtils.clamp(progress, 0, 1);
  const ph = GEAR_DOOR_PHASE;
  const gear = smooth(THREE.MathUtils.clamp((p - ph) / (1 - 2 * ph), 0, 1));
  let door: number;
  if (p <= 0 || p >= 1) door = 0;
  else if (p < ph) door = smooth(p / ph);
  else if (p > 1 - ph) door = smooth((1 - p) / ph);
  else door = 1;
  return { gear, door };
}

/** 支柱旁的艙門：放輪時與其他艙門一起打開，放下後維持打開；收輪時最後才關上。 */
export function strutDoorOpen(progress: number): number {
  return smooth(THREE.MathUtils.clamp(progress / GEAR_DOOR_PHASE, 0, 1));
}
