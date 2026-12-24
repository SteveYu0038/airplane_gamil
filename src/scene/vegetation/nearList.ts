import * as THREE from 'three';

/**
 * 近景樹的實例緩衝：只放相機附近的樹，每次依序重寫，沒有空位。
 *
 * 近景模型每棵數百個三角面，超出 nearM 的樹在著色器裡會縮成一點、畫面上看不到，但頂點照樣要算，
 * 因此逐棵判斷距離。附近只有數百到兩千多棵，整份重寫約 0.1–0.3 ms，且只在相機移動 NEAR_STEP_M 或樹有變動時進行。
 */

/** 相機移動超過此距離才重新挑選（公尺）；挑選時已預留這段距離，移動途中不會缺樹 */
export const NEAR_STEP_M = 24;

/** 一格植被的樹：座標相對於 anchor（x、z），高度為世界座標 */
export interface TreeCell {
  n: number;
  px: ArrayLike<number>;
  py: ArrayLike<number>;
  pz: ArrayLike<number>;
  scale: ArrayLike<number>;
  aux: ArrayLike<number>;
  model: ArrayLike<number>;
}

export class NearList {
  readonly geo: THREE.InstancedBufferGeometry;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aAux: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(base: THREE.BufferGeometry, readonly capacity: number) {
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    for (const [name, attr] of Object.entries(base.attributes)) this.geo.setAttribute(name, attr);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aAux = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aAux.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iAux', this.aAux);
    this.geo.instanceCount = 0;
  }

  get count(): number {
    return this.n;
  }

  clear(): void {
    this.n = 0;
  }

  /** 加入第 i 棵樹；緩衝已滿時略過（遠景仍會顯示） */
  push(c: TreeCell, i: number): void {
    if (this.n >= this.capacity) return;
    const k = this.n++ * 4;
    const p = this.aPos.array as Float32Array;
    p[k] = c.px[i];
    p[k + 1] = c.py[i];
    p[k + 2] = c.pz[i];
    p[k + 3] = c.scale[i];
    const a = this.aAux.array as Float32Array;
    for (let j = 0; j < 4; j++) a[k + j] = c.aux[i * 4 + j];
  }

  /** 使用中的整段一次上傳 */
  upload(): void {
    this.geo.instanceCount = this.n;
    if (!this.n) return;
    for (const a of [this.aPos, this.aAux]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * 4);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geo.dispose();
  }
}

/** 重新挑選：把各格子中與相機距離小於 reach 的樹放進對應樹種的清單（相機座標相對於 anchor） */
export function fillNear(lists: readonly NearList[], cells: Iterable<TreeCell>, cam: { x: number; y: number; z: number }, reach: number): void {
  for (const l of lists) l.clear();
  const r2 = reach * reach;
  for (const c of cells) {
    for (let i = 0; i < c.n; i++) {
      const dx = c.px[i] - cam.x;
      const dz = c.pz[i] - cam.z;
      const dy = c.py[i] - cam.y;
      if (dx * dx + dy * dy + dz * dz < r2) lists[c.model[i]].push(c, i);
    }
  }
  for (const l of lists) l.upload();
}
