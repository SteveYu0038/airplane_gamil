/**
 * glTF 客機可動件的共用工具：鉸鏈旋轉、以名稱找節點、讀取 extras。
 * A320neo 與 A350-1000 的綁定（airbusModel.ts、controlSurfaceRig.ts）共用。
 */
import * as THREE from 'three';

export const DEG = Math.PI / 180;
export const AXIS_X = new THREE.Vector3(1, 0, 0);
export const AXIS_Y = new THREE.Vector3(0, 1, 0);
export const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** 繞固定本地軸旋轉的可動件：quaternion = rest × R(axis, angle) */
export class HingePart {
  readonly restQuat: THREE.Quaternion;
  readonly restPos: THREE.Vector3;
  private readonly q = new THREE.Quaternion();

  constructor(
    readonly node: THREE.Object3D,
    readonly axis: THREE.Vector3,
    readonly minDeg: number,
    readonly maxDeg: number
  ) {
    this.restQuat = node.quaternion.clone();
    this.restPos = node.position.clone();
  }

  setAngle(deg: number): void {
    const clamped = THREE.MathUtils.clamp(deg, this.minDeg, this.maxDeg);
    this.q.setFromAxisAngle(this.axis, clamped * DEG);
    this.node.quaternion.copy(this.restQuat).multiply(this.q);
  }

  /** 沿本地座標平移（相對靜止位置） */
  setOffset(x: number, y: number, z: number): void {
    this.node.position.set(this.restPos.x + x, this.restPos.y + y, this.restPos.z + z);
  }
}

/** 以名稱取得節點；找不到時回傳 null 並記入 missing */
export function findNode(root: THREE.Object3D, name: string, missing: string[]): THREE.Object3D | null {
  const node = root.getObjectByName(name) ?? null;
  if (!node) missing.push(name);
  return node;
}

export function extraNumber(node: THREE.Object3D | null, key: string, fallback: number): number {
  const v = node?.userData?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Blender 本地向量 [x, y, z] → glTF 本地向量 (x, z, −y) */
export function blenderLocalToGltf(v: unknown, fallback: [number, number, number]): THREE.Vector3 {
  const arr = Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number') ? (v as number[]) : fallback;
  return new THREE.Vector3(arr[0], arr[2], -arr[1]);
}

export function moveToward(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}
