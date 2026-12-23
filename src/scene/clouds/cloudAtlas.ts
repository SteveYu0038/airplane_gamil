import * as THREE from 'three';
import { loadKtx2Texture } from '../loaders/gltf';

/**
 * 積雲雲體貼圖集（第五輪第三批）。
 *
 * 由 tools/clouds/bake_cloud_heaps.py 產生：每朵雲體是一個程序化的 3D 密度場，沿視線積分成 2D 圖。
 * 兩張貼圖各存三個受光方向的亮度（平方根）與相同的不透明度：
 *   A：R＝光從右、G＝光從上、B＝光從相機側（前）；B：R＝左、G＝下、B＝雲的背面（後）。
 * 著色器依太陽在公告板座標中的方向混合六個方向，雲的明暗因此是體積自我遮蔽的結果，不是球面法線。
 *
 * 版面：欄＝雲體、列＝相機仰角 −40°（由下往上看）、0°、40°、90°（正上方往下看）。
 */
export const HEAP_ATLAS_URLS = ['/textures/cloud_heaps_a.ktx2', '/textures/cloud_heaps_b.ktx2'] as const;
export const CIRRUS_URL = '/textures/cirrus.webp';

export interface HeapTile {
  /** 雲體寬、高占單格邊長的比例 */
  width: number;
  height: number;
}

/** 順序與 bake_cloud_heaps.py 的 HEAPS 相同（單元測試核對） */
export const HEAP_TILES: readonly HeapTile[] = [
  { width: 0.86, height: 0.34 },
  { width: 0.84, height: 0.42 },
  { width: 0.84, height: 0.58 },
  { width: 0.8, height: 0.66 },
  { width: 0.76, height: 0.78 },
  { width: 0.7, height: 0.82 },
];
export const HEAP_COLS = HEAP_TILES.length;
/** 各列的相機仰角（度），與 bake_cloud_heaps.py 的 VIEWS 相同 */
export const HEAP_VIEWS = [-40, 0, 40, 90] as const;
/** 雲底在單格內的高度（比例），與 bake_cloud_heaps.py 的 BASE 相同 */
export const HEAP_BASE = 0.09;

export interface CloudTextures {
  a: THREE.Texture;
  b: THREE.Texture;
  cirrus: THREE.Texture;
}

/** 載入三張貼圖；失敗時丟出錯誤，由呼叫端決定是否重試 */
export async function loadCloudTextures(): Promise<CloudTextures> {
  const [a, b, cirrus] = await Promise.all([
    loadKtx2Texture(HEAP_ATLAS_URLS[0]),
    loadKtx2Texture(HEAP_ATLAS_URLS[1]),
    new THREE.TextureLoader().loadAsync(CIRRUS_URL),
  ]);
  for (const t of [a, b]) {
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = 1;
  }
  cirrus.colorSpace = THREE.NoColorSpace;
  cirrus.wrapS = cirrus.wrapT = THREE.RepeatWrapping;
  cirrus.anisotropy = 8;
  cirrus.needsUpdate = true;
  return { a, b, cirrus };
}
