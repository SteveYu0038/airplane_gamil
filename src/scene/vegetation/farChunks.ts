import * as THREE from 'three';

/**
 * 遠景樹的實例緩衝，依位置分塊（每塊 4×4 格、768 m 見方），各自成為一個網格：
 * - 鏡頭外的分塊由 three 的視錐剔除整塊略過，不再把周圍一整圈的樹都送進頂點著色器。
 * - 內容改變時只重寫該分塊，且整個緩衝一次上傳；每幀有時間上限，其餘排到之後的幀。
 *   先前全部的樹共用一個大緩衝，相機每移動一段距離就在同一幀內局部改寫數百處，
 *   繪圖晶片正在使用該緩衝時驅動程式必須等待或複製整份（Mac 檢核 5：約每 0.5 秒卡頓一次，關植被即消失）。
 */

/** 分塊邊長（以植被格子計） */
export const CHUNK_CELLS = 4;
/** 每幀重建分塊的時間上限（毫秒）；至少處理一塊 */
const BUILD_BUDGET_MS = 1;
/** 樹冠超出樹根位置的範圍（公尺），用於邊界球 */
const TREE_PAD_M = 45;
const CAPACITY_STEP = 256;

/** 植被格子中，遠景分塊需要的部分 */
export interface FarCell {
  cx: number;
  cz: number;
  /** 與相機的距離（公尺），決定重建順序 */
  dist: number;
  n: number;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  scale: Float32Array;
  /** 每棵 4 個 */
  aux: Float32Array;
  rank: Float32Array;
}

interface Chunk {
  key: string;
  /** 格子與其保留比例（rank 小於此值的樹才放進緩衝） */
  cells: Map<FarCell, number>;
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry> | null;
  capacity: number;
  count: number;
  dirty: boolean;
}

export class FarTreeChunks {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<string, Chunk>();
  private readonly dirty = new Set<Chunk>();

  constructor(
    private readonly base: THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly renderOrder: number,
  ) {
    this.group.name = 'Vegetation_Far';
    this.group.userData.noFarShadow = true;
  }

  /** 目前緩衝內的樹木總數 */
  get count(): number {
    let n = 0;
    for (const c of this.chunks.values()) n += c.count;
    return n;
  }

  /** 尚未重建的分塊數 */
  get pending(): number {
    return this.dirty.size;
  }

  /** 加入格子，或改變保留比例、內容後要求重寫 */
  set(cell: FarCell, keep: number): void {
    const key = chunkKey(cell);
    let c = this.chunks.get(key);
    if (!c) {
      c = { key, cells: new Map(), mesh: null, capacity: 0, count: 0, dirty: false };
      this.chunks.set(key, c);
    }
    c.cells.set(cell, keep);
    this.mark(c);
  }

  remove(cell: FarCell): void {
    const c = this.chunks.get(chunkKey(cell));
    if (c?.cells.delete(cell)) this.mark(c);
  }

  clear(): void {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    this.dirty.clear();
  }

  /** 重建內容有變的分塊：近的優先，超過時間上限的留到下一幀 */
  flush(budgetMs = BUILD_BUDGET_MS): void {
    if (!this.dirty.size) return;
    const t0 = performance.now();
    const order = [...this.dirty].map((c) => ({ c, d: nearest(c) })).sort((a, b) => a.d - b.d);
    for (const { c } of order) {
      this.dirty.delete(c);
      c.dirty = false;
      if (c.cells.size) this.build(c);
      else {
        this.disposeChunk(c);
        this.chunks.delete(c.key);
      }
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  private mark(c: Chunk): void {
    c.dirty = true;
    this.dirty.add(c);
  }

  private build(c: Chunk): void {
    let n = 0;
    for (const [cell, keep] of c.cells) for (let i = 0; i < cell.n; i++) if (cell.rank[i] < keep) n++;
    c.count = n;
    if (!n) {
      if (c.mesh) c.mesh.visible = false;
      return;
    }
    // 容量不足或遠大於需求時換新的幾何（three 會記住第一次的實例上限，不能直接換大陣列）
    if (!c.mesh || n > c.capacity || n < c.capacity * 0.25) {
      this.disposeChunk(c);
      c.capacity = Math.ceil((n * 1.15) / CAPACITY_STEP) * CAPACITY_STEP;
      c.mesh = this.createMesh(c.capacity);
      this.group.add(c.mesh);
    }
    const geo = c.mesh.geometry;
    const aPos = geo.getAttribute('iPos') as THREE.InstancedBufferAttribute;
    const aAux = geo.getAttribute('iAux') as THREE.InstancedBufferAttribute;
    const p = aPos.array as Float32Array;
    const a = aAux.array as Float32Array;
    let k = 0;
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const [cell, keep] of c.cells) {
      for (let i = 0; i < cell.n; i++) {
        if (cell.rank[i] >= keep) continue;
        const x = cell.px[i];
        const y = cell.py[i];
        const z = cell.pz[i];
        p[k] = x;
        p[k + 1] = y;
        p[k + 2] = z;
        p[k + 3] = cell.scale[i];
        a[k] = cell.aux[i * 4];
        a[k + 1] = cell.aux[i * 4 + 1];
        a[k + 2] = cell.aux[i * 4 + 2];
        a[k + 3] = cell.aux[i * 4 + 3];
        k += 4;
        if (x < min.x) min.x = x;
        if (y < min.y) min.y = y;
        if (z < min.z) min.z = z;
        if (x > max.x) max.x = x;
        if (y > max.y) max.y = y;
        if (z > max.z) max.z = z;
      }
    }
    // 不指定更新範圍：整個緩衝一次換掉，驅動程式可以直接改用新的記憶體，不必等繪圖晶片用完舊的
    aPos.needsUpdate = true;
    aAux.needsUpdate = true;
    geo.instanceCount = n;
    geo.boundingSphere!.center.addVectors(min, max).multiplyScalar(0.5);
    geo.boundingSphere!.radius = min.distanceTo(max) * 0.5 + TREE_PAD_M;
    c.mesh.visible = true;
  }

  private createMesh(capacity: number): THREE.Mesh<THREE.InstancedBufferGeometry> {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = this.base.index;
    for (const [name, attr] of Object.entries(this.base.attributes)) geo.setAttribute(name, attr);
    for (const name of ['iPos', 'iAux']) {
      geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage));
    }
    geo.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.name = 'Vegetation_Far_Chunk';
    mesh.renderOrder = this.renderOrder;
    mesh.userData.noFarShadow = true;
    return mesh;
  }

  private disposeChunk(c: Chunk): void {
    if (!c.mesh) return;
    this.group.remove(c.mesh);
    // 索引與四角座標為各分塊共用，只釋放本分塊的實例資料
    const geo = c.mesh.geometry;
    geo.index = null;
    for (const name of Object.keys(this.base.attributes)) geo.deleteAttribute(name);
    geo.dispose();
    c.mesh = null;
    c.capacity = 0;
  }
}

function chunkKey(c: FarCell): string {
  return `${Math.floor(c.cx / CHUNK_CELLS)}_${Math.floor(c.cz / CHUNK_CELLS)}`;
}

function nearest(c: Chunk): number {
  let d = Infinity;
  for (const cell of c.cells.keys()) d = Math.min(d, cell.dist);
  return d;
}
