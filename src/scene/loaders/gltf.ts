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
  return loader;
}

/** 釋放轉碼工作執行緒（引擎銷毀時呼叫） */
export function disposeGltfLoaders(): void {
  ktx2Loader?.dispose();
  ktx2Loader = null;
  supportRenderer = null;
}
