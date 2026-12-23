/**
 * 共用 glTF 載入器（P3 / A1）
 *
 * 遊戲資產經 tools/assets/optimize 處理後使用：
 * - EXT_meshopt_compression（幾何壓縮）→ MeshoptDecoder
 * - KHR_texture_basisu（KTX2 / Basis Universal 貼圖）→ KTX2Loader；轉碼器由 three 內附、建置時自動打包成含雜湊的檔案
 * 未壓縮的 GLB（例如使用者自行匯入的 Blender 模型）照常可讀。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

let ktx2Loader: KTX2Loader | null = null;
let supportRenderer: THREE.WebGLRenderer | null = null;

// ---------------------------------------------------------------------------
// 貼圖各向異性過濾（預算 v2：依畫質分級；斜視角下的機身塗裝、跑道標線與地表才清楚）
// glTF 預設 anisotropy = 1，斜看會糊；所有經 createGltfLoader 載入的貼圖與程序貼圖都登記在這裡，
// 畫質切換時一次更新。
// ---------------------------------------------------------------------------
const MAP_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'bumpMap',
  'alphaMap',
  'specularIntensityMap',
  'clearcoatNormalMap',
] as const;
const trackedTextures = new Set<THREE.Texture>();
let textureAnisotropy = 8;

function maxAnisotropy(): number {
  return supportRenderer ? supportRenderer.capabilities.getMaxAnisotropy() : 1;
}

function applyAnisotropy(tex: THREE.Texture): void {
  const n = Math.max(1, Math.min(textureAnisotropy, maxAnisotropy()));
  if (tex.anisotropy !== n) {
    tex.anisotropy = n;
    tex.needsUpdate = true;
  }
}

/** 登記貼圖，之後隨畫質更新各向異性過濾；貼圖 dispose 時自動移除 */
export function trackTexture(tex: THREE.Texture): void {
  if (trackedTextures.has(tex)) return;
  trackedTextures.add(tex);
  tex.addEventListener('dispose', () => trackedTextures.delete(tex));
  applyAnisotropy(tex);
}

/** 登記物件樹內所有材質貼圖 */
export function trackObjectTextures(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    if (!mats) return;
    for (const m of Array.isArray(mats) ? mats : [mats]) {
      const rec = m as unknown as Record<string, unknown>;
      for (const k of MAP_KEYS) {
        const t = rec[k];
        if (t instanceof THREE.Texture) trackTexture(t);
      }
    }
  });
}

/** 設定各向異性過濾倍數（會受 GPU 上限夾住），並套用到所有已登記貼圖 */
export function setTextureAnisotropy(n: number): void {
  textureAnisotropy = n;
  for (const t of trackedTextures) applyAnisotropy(t);
}

/** 目前登記的貼圖數（測試與效能面板用） */
export function trackedTextureCount(): number {
  return trackedTextures.size;
}

/** 由繪製器建立後呼叫一次，讓 KTX2 依 GPU 支援格式轉碼（ASTC／ETC2／BC7／S3TC 等） */
export function registerTextureRenderer(renderer: THREE.WebGLRenderer): void {
  supportRenderer = renderer;
  if (ktx2Loader) ktx2Loader.detectSupport(renderer);
}

function getKtx2Loader(): KTX2Loader {
  if (!ktx2Loader) {
    ktx2Loader = new KTX2Loader();
    if (supportRenderer) ktx2Loader.detectSupport(supportRenderer);
  }
  return ktx2Loader;
}

/** 建立已掛好 Meshopt 與 KTX2 解碼的 GLTFLoader */
export function createGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  if (supportRenderer) loader.setKTX2Loader(getKtx2Loader());
  // 載入完成後登記全部貼圖，套用目前畫質的各向異性過濾
  loader.register(() => ({
    name: 'airplane_gamil_texture_quality',
    afterRoot: async (result: { scene: THREE.Object3D }) => {
      trackObjectTextures(result.scene);
    },
  }));
  return loader;
}

/** 載入單獨的 KTX2 貼圖（不屬於任何 GLB，例如雲體貼圖集）；須在 registerTextureRenderer 之後呼叫 */
export async function loadKtx2Texture(url: string): Promise<THREE.Texture> {
  if (!supportRenderer) throw new Error('KTX2 載入器尚未登記繪製器');
  return getKtx2Loader().loadAsync(url);
}

/** 釋放轉碼工作執行緒（引擎銷毀時呼叫） */
export function disposeGltfLoaders(): void {
  ktx2Loader?.dispose();
  ktx2Loader = null;
  supportRenderer = null;
  trackedTextures.clear();
}
