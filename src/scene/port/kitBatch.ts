import * as THREE from 'three';
import { nightUniforms } from '../night/nightLights';

/**
 * 港口與海上模型的批次繪製（第七輪第一批）。
 *
 * 每張貼圖圖集一個 BatchedMesh：同一圖集的所有零件、所有距離層級合計一次繪製，
 * 依相機距離以 setGeometryIdAt 切換 LOD，並逐實例做視錐剔除。
 * 物件可在模型下載完成前先登記；下載完成（mount）後才配置到批次裡，之前 item.shown 為 false，
 * 呼叫端可據此先顯示簡化模型。
 */

/** 一種零件：各層級的切換距離（公尺，high 畫質）與最遠顯示距離 */
export interface KitPart {
  /** 第 i 個值＝第 i 級換到第 i＋1 級的距離；長度為層級數－1 */
  lods: readonly number[];
  farM: number;
  /** 沿用另一個零件的模型（只有顯示距離不同） */
  model?: string;
}

export interface KitItem {
  readonly key: string;
  /** 世界座標矩陣 */
  readonly matrix: THREE.Matrix4;
  /** 塗裝色（線性）；null＝維持貼圖原色 */
  paint: THREE.Color | null;
  /** 呼叫端要求隱藏（例如船隻尚未擺放） */
  hidden: boolean;
  /** 目前是否由套件模型顯示 */
  shown: boolean;
  level: number;
  id: number;
}

/** 目前應使用的層級；−1＝超出最遠距離。prev 用於 6% 遲滯，避免在邊界來回切換 */
export function pickKitLevel(distance: number, part: KitPart, lodScale: number, farScale: number, prev = -1): number {
  if (distance > part.farM * farScale * (prev >= 0 ? 1.06 : 1)) return -1;
  for (let i = 0; i < part.lods.length; i++) if (distance < part.lods[i] * lodScale * (prev >= 0 && prev <= i ? 1.06 : 1)) return i;
  return part.lods.length;
}

/** 批次原點與相機的水平距離超過此值時，原點移到相機附近（避免世界座標超過 100 km 時單精度抖動） */
const REBASE_M = 6000;
const CHECK_S = 0.2;

function sizeOf(list: readonly THREE.BufferGeometry[]): [number, number] {
  return list.reduce<[number, number]>((a, g) => [a[0] + g.getAttribute('position').count, a[1] + g.getIndex()!.count], [0, 0]);
}

const _m = new THREE.Matrix4();

export class KitBatch {
  readonly group = new THREE.Group();
  readonly items: KitItem[] = [];
  mesh: THREE.BatchedMesh | null = null;
  private readonly geometryIds = new Map<string, number[]>();
  private readonly origin = new THREE.Vector3();
  private scale = 1;
  private farScale = 1;
  private nextCheck = 0;
  private count = 0;

  private readonly parts: Record<string, KitPart>;

  constructor(
    readonly name: string,
    parts: Readonly<Record<string, KitPart>>
  ) {
    this.group.name = name;
    this.parts = { ...parts };
  }

  /** 登記由程式產生的零件（貨櫃堆）；幾何在 mount 之後以 addGeometry 補上 */
  define(key: string, part: KitPart): void {
    this.parts[key] = part;
  }

  add(key: string, matrix: THREE.Matrix4, paint: THREE.Color | null = null): KitItem {
    if (!this.parts[key]) throw new Error(`${this.name}：沒有登記零件 ${key}`);
    const item: KitItem = { key, matrix: matrix.clone(), paint, hidden: false, shown: false, level: -1, id: -1 };
    this.items.push(item);
    if (this.mesh) this.place(item);
    this.nextCheck = 0;
    return item;
  }

  /** 更新移動中物件的位置（尚未下載完成時只記住位置） */
  move(item: KitItem, matrix: THREE.Matrix4): void {
    item.matrix.copy(matrix);
    if (item.shown) this.write(item);
  }

  /** 是否有未隱藏的物件進入顯示範圍（乘上 margin 提早下載） */
  wanted(cam: THREE.Vector3, margin = 1.15): boolean {
    return this.items.some((it) => {
      const e = it.matrix.elements;
      return !it.hidden && Math.hypot(cam.x - e[12], cam.y - e[13], cam.z - e[14]) < this.parts[it.key].farM * this.farScale * margin;
    });
  }

  /** 模型下載完成：geometries 依零件名稱提供各層級幾何（屬性型別須一致） */
  mount(geometries: ReadonlyMap<string, THREE.BufferGeometry[]>, material: THREE.MeshStandardMaterial): void {
    const [verts, indices] = sizeOf([...geometries.values()].flat());
    const mesh = new THREE.BatchedMesh(Math.max(8, Math.ceil(this.items.length * 1.1)), verts, indices, material);
    mesh.name = `${this.name}_Batch`;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.mesh = mesh;
    this.group.add(mesh);
    for (const [key, list] of geometries) this.store(key, list);
    for (const it of this.items) if (this.idsOf(it.key)) this.place(it);
    this.nextCheck = 0;
  }

  /** mount 之後補上零件幾何（例如碼頭比模型晚就緒時的貨櫃堆） */
  addGeometry(geometries: ReadonlyMap<string, THREE.BufferGeometry[]>): void {
    const mesh = this.mesh;
    if (!mesh) throw new Error(`${this.name}：尚未 mount`);
    const [verts, indices] = sizeOf([...geometries.values()].flat());
    const needV = Math.max(0, verts - mesh.unusedVertexCount);
    const needI = Math.max(0, indices - mesh.unusedIndexCount);
    if (needV || needI) {
      const pos = mesh.geometry.getAttribute('position').count;
      const idx = mesh.geometry.getIndex()!.count;
      mesh.setGeometrySize(pos + needV, idx + needI);
    }
    for (const [key, list] of geometries) this.store(key, list);
    for (const it of this.items) if (it.id < 0 && geometries.has(it.key)) this.place(it);
    this.nextCheck = 0;
  }

  /** lod：切換距離倍率；far：最遠顯示距離倍率（依畫質） */
  setScale(lod: number, far: number): void {
    this.scale = lod;
    this.farScale = far;
    this.nextCheck = 0;
  }

  update(cam: THREE.Vector3, t: number): void {
    const mesh = this.mesh;
    if (!mesh) return;
    if (Math.hypot(cam.x - this.origin.x, cam.z - this.origin.z) > REBASE_M) {
      this.origin.set(Math.round(cam.x), 0, Math.round(cam.z));
      mesh.position.copy(this.origin);
      mesh.updateMatrixWorld(true);
      for (const it of this.items) if (it.shown) this.write(it);
    }
    if (t < this.nextCheck && t > this.nextCheck - 1) return;
    this.nextCheck = t + CHECK_S;
    for (const it of this.items) {
      const ids = this.idsOf(it.key);
      if (it.id < 0 || !ids) continue;
      const e = it.matrix.elements;
      const level = it.hidden ? -1 : pickKitLevel(Math.hypot(cam.x - e[12], cam.y - e[13], cam.z - e[14]), this.parts[it.key], this.scale, this.farScale, it.level);
      if (level === it.level) continue;
      it.level = level;
      if (level < 0) {
        it.shown = false;
        mesh.setVisibleAt(it.id, false);
        continue;
      }
      mesh.setGeometryIdAt(it.id, ids[Math.min(level, ids.length - 1)]);
      if (!it.shown) {
        it.shown = true;
        this.write(it);
        mesh.setVisibleAt(it.id, true);
      }
    }
  }

  /** 顯示中的實例數與三角面數（效能面板與測試用） */
  stats(): { shown: number; near: number } {
    let shown = 0;
    let near = 0;
    for (const it of this.items) {
      if (it.shown) shown++;
      if (it.shown && it.level === 0) near++;
    }
    return { shown, near };
  }

  dispose(): void {
    this.mesh?.dispose();
  }

  private idsOf(key: string): number[] | undefined {
    return this.geometryIds.get(this.parts[key].model ?? key);
  }

  private store(key: string, list: THREE.BufferGeometry[]): void {
    this.geometryIds.set(key, list.map((g) => this.mesh!.addGeometry(g)));
    list.forEach((g) => g.dispose());
  }

  private place(item: KitItem): void {
    const mesh = this.mesh!;
    const ids = this.idsOf(item.key);
    // 貨櫃堆的幾何可能晚一步才產生，屆時由 addGeometry 補上
    if (!ids) return;
    if (this.count >= mesh.maxInstanceCount) mesh.setInstanceCount(mesh.maxInstanceCount + 32);
    this.count++;
    item.id = mesh.addInstance(ids[0]);
    mesh.setVisibleAt(item.id, false);
    // 沒有指定塗裝的實例預設為白色（＝維持貼圖原色）
    if (item.paint) mesh.setColorAt(item.id, item.paint);
  }

  private write(item: KitItem): void {
    _m.copy(item.matrix);
    _m.elements[12] -= this.origin.x;
    _m.elements[13] -= this.origin.y;
    _m.elements[14] -= this.origin.z;
    this.mesh!.setMatrixAt(item.id, _m);
  }
}

/** 圖集中要換色的原漆：判斷條件以線性底色 tdKit 計算，ref 為原漆的平均亮度 */
const PAINT_MASK = {
  /** 起重機紅漆（線性約 .44, .04, .026） */
  red: { mask: 'smoothstep(0.42, 0.6, (tdKit.r - max(tdKit.g, tdKit.b)) / max(tdKit.r, 1e-3)) * smoothstep(0.05, 0.12, tdKit.r)', ref: 0.124 },
  /** 船殼深藍（線性約 .02, .07, .13） */
  blue: { mask: 'smoothstep(0.26, 0.42, (tdKit.b - tdKit.r) / max(tdKit.b, 1e-3)) * smoothstep(0.03, 0.045, tdKit.b)', ref: 0.06 },
} as const;

export interface KitSurface {
  /** 可換色的原漆；instance 顏色為白色時維持原色 */
  paint?: keyof typeof PAINT_MASK;
  /** 夜間工作燈照亮表面的強度（遊戲設定，非實測照度） */
  flood: number;
}

/**
 * 套件材質的共用著色：塗裝換色、夜間窗光與燈面發光、工作燈泛光。
 * 窗戶與燈面沒有獨立材質（併入圖集以維持單次繪製），由底色與粗糙度辨識：
 * 玻璃＝極暗且光滑，燈面與集魚燈泡＝比白漆更亮。
 */
export function applyKitSurface(mat: THREE.MeshStandardMaterial, surface: KitSurface): void {
  const paint = surface.paint ? PAINT_MASK[surface.paint] : null;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uKitNight = nightUniforms.uNight;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uKitNight;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
vec3 tdKit = diffuseColor.rgb;
float tdKitLum = dot(tdKit, vec3(0.2126, 0.7152, 0.0722));
${
  paint
    ? `#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
if (vColor.r + vColor.g + vColor.b < 2.99) {
  float tdPaint = ${paint.mask};
  diffuseColor.rgb = mix(tdKit, vColor.rgb * clamp(tdKitLum / ${paint.ref.toFixed(3)}, 0.35, 1.6), tdPaint);
}
#endif`
    : '#include <color_fragment>'
}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
{
  float tdLamp = smoothstep(0.78, 0.83, tdKitLum);
  float tdGlass = (1.0 - smoothstep(0.02, 0.032, tdKitLum)) * (1.0 - smoothstep(0.16, 0.26, roughnessFactor));
  totalEmissiveRadiance += (diffuseColor.rgb * vec3(1.0, 0.9, 0.74) * ${surface.flood.toFixed(3)} + vec3(1.0, 0.92, 0.76) * tdLamp * 3.2 + vec3(1.0, 0.78, 0.5) * tdGlass * 0.75) * uKitNight;
}`
      );
  };
  mat.customProgramCacheKey = () => `port-kit-${surface.paint ?? 'none'}-${surface.flood}`;
  mat.needsUpdate = true;
}
