import * as THREE from 'three';

/**
 * V6 海岸場：跟隨相機的「水下地形」貼圖，供海面著色器判斷水深與離岸距離。
 *
 * 每個像素存（RGBA8）：
 * - R：地面高度 −6..+2 m（岸線附近的精細高度；R = 0.75 即海平面），岸邊沖刷帶用。
 * - G：水深 0..48 m（粗略），水色由淺到深用。
 * - B：到最近陸地的距離 0..600 m，碎浪帶用。
 * - A：255（有效）。
 *
 * 高度取自畫面上的地形網格（與繪製的岸線一致），沒有網格處退回地形資料。
 * 海床深度是世界資料依離岸距離推估的值（最深約 −45 m），不是實測水深。
 * 建置分散在多幀（每幀限時），完成後才與目前使用中的貼圖交換，畫面不會閃爍。
 */

export const HEIGHT_MIN = -6;
export const HEIGHT_RANGE = 8;
export const DEPTH_RANGE = 48;
export const SHORE_RANGE = 600;

const clampByte = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));

/** 單一像素的 RGBA8 編碼 */
export function encodeTexel(heightM: number, shoreDistM: number): [number, number, number, number] {
  return [
    clampByte((heightM - HEIGHT_MIN) / HEIGHT_RANGE),
    clampByte(-heightM / DEPTH_RANGE),
    clampByte(shoreDistM / SHORE_RANGE),
    255,
  ];
}

/** 距離場初值：陸地 0、水面 Infinity */
function initDistance(heights: Float32Array, d: Float32Array, i0: number, i1: number): void {
  for (let i = i0; i < i1; i++) d[i] = heights[i] > 0 ? 0 : Infinity;
}

/** 倒角距離正向（左上→右下）處理 y0..y1 列 */
function forwardRows(d: Float32Array, n: number, a: number, b: number, y0: number, y1: number): void {
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < n; x++) {
      const k = y * n + x;
      let v = d[k];
      if (v === 0) continue;
      if (x > 0) v = Math.min(v, d[k - 1] + a);
      if (y > 0) {
        v = Math.min(v, d[k - n] + a);
        if (x > 0) v = Math.min(v, d[k - n - 1] + b);
        if (x < n - 1) v = Math.min(v, d[k - n + 1] + b);
      }
      d[k] = v;
    }
  }
}

/** 倒角距離反向（右下→左上）處理 y1−1..y0 列（由大到小） */
function backwardRows(d: Float32Array, n: number, a: number, b: number, y0: number, y1: number): void {
  for (let y = y1 - 1; y >= y0; y--) {
    for (let x = n - 1; x >= 0; x--) {
      const k = y * n + x;
      let v = d[k];
      if (v === 0) continue;
      if (x < n - 1) v = Math.min(v, d[k + 1] + a);
      if (y < n - 1) {
        v = Math.min(v, d[k + n] + a);
        if (x < n - 1) v = Math.min(v, d[k + n + 1] + b);
        if (x > 0) v = Math.min(v, d[k + n - 1] + b);
      }
      d[k] = v;
    }
  }
}

/** 編碼 i0..i1 像素寫入 RGBA8；距離扣半格（像素中心到岸線約差半格） */
function encodeRange(heights: Float32Array, d: Float32Array, cellM: number, out: Uint8Array, i0: number, i1: number): void {
  const half = cellM * 0.5;
  for (let i = i0; i < i1; i++) {
    const h = heights[i];
    const dist = d[i] > 0 && Number.isFinite(d[i]) ? d[i] - half : d[i];
    const o = i * 4;
    out[o] = clampByte((h - HEIGHT_MIN) / HEIGHT_RANGE);
    out[o + 1] = clampByte(-h / DEPTH_RANGE);
    out[o + 2] = clampByte(dist / SHORE_RANGE);
    out[o + 3] = 255;
  }
}

/**
 * 每個水面像素到最近陸地像素的距離（公尺；陸地為 0）。
 * 兩趟 8 鄰域倒角距離（1 與 √2 權重），誤差約 8% 以內，對碎浪帶寬度足夠。
 * 整張圖沒有陸地時全部為 Infinity。（CoastField 內部分幀執行同樣的步驟）
 */
export function shoreDistance(heights: Float32Array, n: number, cellM: number): Float32Array {
  const d = new Float32Array(n * n);
  initDistance(heights, d, 0, n * n);
  forwardRows(d, n, cellM, cellM * Math.SQRT2, 0, n);
  backwardRows(d, n, cellM, cellM * Math.SQRT2, 0, n);
  for (let i = 0; i < n * n; i++) if (d[i] > 0 && Number.isFinite(d[i])) d[i] -= cellM * 0.5;
  return d;
}

export interface CoastFieldOptions {
  /** 每邊像素數 */
  size: number;
  /** 每像素公尺數 */
  cellM: number;
  /** 相機離目前中心超過此距離時重建 */
  recenterM: number;
  /** 地面高度取樣（m，海床為負） */
  sample: (x: number, z: number) => number;
}

/** 建置階段：取樣高度 → 距離正向 → 距離反向 → 編碼，皆以列為單位分幀 */
const enum Phase {
  Sample,
  Forward,
  Backward,
  Encode,
}

interface Build {
  ox: number;
  oz: number;
  phase: Phase;
  row: number;
  heights: Float32Array;
  dist: Float32Array;
}

export class CoastField {
  /** 著色器用：(originX, originZ, 1 / 覆蓋寬度, 是否就緒 0/1) */
  readonly info = new THREE.Vector4(0, 0, 0, 0);
  /** 著色器用：目前使用中的貼圖（交換時更換 value） */
  readonly uniform: { value: THREE.DataTexture };
  private readonly textures: [THREE.DataTexture, THREE.DataTexture];
  private front = 0;
  private build: Build | null = null;
  private cx = Number.NaN;
  private cz = Number.NaN;
  private dirty = false;
  private sinceBuild = 0;
  private builds = 0;
  /** 建置用暫存（重複使用，避免每次重建配置 2 MB） */
  private readonly scratchHeights: Float32Array;
  private readonly scratchDist: Float32Array;

  constructor(private readonly opts: CoastFieldOptions) {
    this.scratchHeights = new Float32Array(opts.size * opts.size);
    this.scratchDist = new Float32Array(opts.size * opts.size);
    const mk = () => {
      const t = new THREE.DataTexture(new Uint8Array(opts.size * opts.size * 4), opts.size, opts.size, THREE.RGBAFormat);
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.colorSpace = THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    this.textures = [mk(), mk()];
    this.uniform = { value: this.textures[0] };
  }

  get extentM(): number {
    return this.opts.size * this.opts.cellM;
  }

  /** 完成的建置次數（測試與統計用） */
  get buildCount(): number {
    return this.builds;
  }

  get ready(): boolean {
    return this.info.w > 0;
  }

  /** 地形網格在某範圍改變（細節層級切換等）：與目前覆蓋範圍重疊才需要重建 */
  markDirty(rect: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
    if (!this.ready && !this.build) return;
    const ox = this.info.x;
    const oz = this.info.y;
    const e = this.extentM;
    if (rect.maxX < ox || rect.minX > ox + e || rect.maxZ < oz || rect.minZ > oz + e) return;
    this.dirty = true;
  }

  /** 每幀呼叫；budgetMs 為本幀可用的建置時間 */
  update(camX: number, camZ: number, dt: number, budgetMs: number): void {
    this.sinceBuild += dt;
    if (!this.build) {
      const far = !Number.isFinite(this.cx) || Math.hypot(camX - this.cx, camZ - this.cz) > this.opts.recenterM;
      // 地形換細節層級很頻繁：至少間隔 3 秒才因此重建
      if (far || (this.dirty && this.sinceBuild > 3)) this.start(camX, camZ);
      else return;
    }
    this.step(budgetMs);
  }

  /** 立即完成建置（初始化與測試用） */
  buildNow(camX: number, camZ: number): void {
    this.start(camX, camZ);
    this.step(Infinity);
  }

  private start(camX: number, camZ: number): void {
    const { size, cellM } = this.opts;
    // 以 8 格對齊，避免每次重建時像素位置微移造成岸線閃動
    const snap = cellM * 8;
    const cx = Math.round(camX / snap) * snap;
    const cz = Math.round(camZ / snap) * snap;
    this.cx = cx;
    this.cz = cz;
    this.dirty = false;
    this.sinceBuild = 0;
    this.build = {
      ox: cx - (size * cellM) / 2,
      oz: cz - (size * cellM) / 2,
      phase: Phase.Sample,
      row: 0,
      heights: this.scratchHeights,
      dist: this.scratchDist,
    };
  }

  private step(budgetMs: number): void {
    const b = this.build;
    if (!b) return;
    const { size: n, cellM, sample } = this.opts;
    const a = cellM;
    const diag = cellM * Math.SQRT2;
    const back = this.textures[1 - this.front];
    const out = back.image.data as Uint8Array;
    const t0 = performance.now();
    // 每次處理 rows 列後檢查時間；距離與編碼每列成本遠低於取樣，一次處理 16 列
    for (;;) {
      if (b.phase === Phase.Sample) {
        const z = b.oz + (b.row + 0.5) * cellM;
        const base = b.row * n;
        for (let x = 0; x < n; x++) b.heights[base + x] = sample(b.ox + (x + 0.5) * cellM, z);
        initDistance(b.heights, b.dist, base, base + n);
        if (++b.row >= n) {
          b.phase = Phase.Forward;
          b.row = 0;
        }
      } else if (b.phase === Phase.Forward) {
        const y1 = Math.min(n, b.row + 16);
        forwardRows(b.dist, n, a, diag, b.row, y1);
        b.row = y1;
        if (b.row >= n) {
          b.phase = Phase.Backward;
          b.row = n;
        }
      } else if (b.phase === Phase.Backward) {
        const y0 = Math.max(0, b.row - 16);
        backwardRows(b.dist, n, a, diag, y0, b.row);
        b.row = y0;
        if (b.row <= 0) {
          b.phase = Phase.Encode;
          b.row = 0;
        }
      } else {
        const y1 = Math.min(n, b.row + 16);
        encodeRange(b.heights, b.dist, cellM, out, b.row * n, y1 * n);
        b.row = y1;
        if (b.row >= n) {
          this.finish(b, back);
          return;
        }
      }
      if (performance.now() - t0 > budgetMs) return;
    }
  }

  private finish(b: Build, back: THREE.DataTexture): void {
    const { size, cellM } = this.opts;
    back.needsUpdate = true;
    this.front = 1 - this.front;
    this.uniform.value = back;
    this.info.set(b.ox, b.oz, 1 / (size * cellM), 1);
    this.build = null;
    this.builds++;
  }

  dispose(): void {
    this.textures.forEach((t) => t.dispose());
  }
}
