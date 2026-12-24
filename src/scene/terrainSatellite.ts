import * as THREE from 'three';
import { applyTerrainDetail } from './terrainDetail';
import { applyFarShadow } from './engine/farShadow';
import { getSatelliteInfo, getTerrainTilesInfo, type SatelliteDomain } from '../sim/terrainData';
import { trackTexture } from './loaders/gltf';

/**
 * Q4 地表寫實色彩：ESA WorldCover 2021 Sentinel-2 合成影像（見 docs/terrain-satellite.md）。
 *
 * - 地形網格的頂點顏色第 4 個分量（alpha）是「程序化權重」：0 = 用衛星影像、1 = 用原本依地表分類的程序化配色。
 *   海面、沙灘、機場場站與跑道周邊為 1（遊戲跑道為 1:1，影像中的機場為 0.5 倍，不能直接疊用）。
 * - 貼圖走第二組 UV（uv1，map.channel = 1）：值為網格在「涵蓋範圍」內的相對位置；第一組 UV 仍給凹凸貼圖。
 * - 台灣本島：遠景與尚未載入分塊影像的近景共用總覽影像（約 100 m／像素）；相機附近的分塊改用
 *   1024² 分塊影像（約 9.8 m／像素），以 offset／repeat 把總覽座標換成分塊座標，網格不必重建。
 * - 金門、澎湖：各一張區域影像（25 m／像素）。其他附加區域（虛構主題島）沿用程序化配色。
 * - 影像載入失敗或資料版本沒有衛星影像時，材質沒有貼圖，畫面與 Q4 之前相同。
 */

export type SatelliteImage = ImageBitmap | HTMLImageElement | HTMLCanvasElement;
export type SatelliteImageListener = (id: string, image: SatelliteImage, frame: NonNullable<SatelliteFrame>) => void;

/**
 * 分塊影像的載入／釋放距離（相機與分塊外框，公尺）與是否載入分塊影像。
 * 預設對應「高」畫質；畫質分級可用 TerrainStreamer.setSatelliteRange() 調整
 * （資源預算串暫定：極致 16／20 km、高 12／16、中 8／11、低只用總覽）。
 */
export interface SatelliteRange {
  loadM: number;
  releaseM: number;
  /** false = 只用總覽影像，不載入分塊影像 */
  tiles: boolean;
}
export const DEFAULT_SATELLITE_RANGE: Readonly<SatelliteRange> = { loadM: 12000, releaseM: 16000, tiles: true };

/** 地形網格要寫入 uv1 的涵蓋範圍；null 表示此網格不用衛星影像 */
export type SatelliteFrame = Pick<SatelliteDomain, 'min_x' | 'min_z' | 'max_x' | 'max_z'> | null;

/**
 * 地形材質共用的著色器修改：有貼圖時以頂點 alpha 在衛星色與程序化色之間混合，
 * 沒有貼圖時直接用頂點顏色（與原本 vertexColors 相同）。
 */
export function patchTerrainMaterial(mat: THREE.MeshStandardMaterial): void {
  mat.vertexColors = true;
  mat.onBeforeCompile = (shader) => {
    // V3 近景細節須先接（它保留 color_fragment 的 include 文字，下面才換掉）
    applyTerrainDetail(shader);
    // V7b 遠距陰影（用到細節模組的 vTDWorld／vTDNormal）
    applyFarShadow(shader, true);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 satTexel = texture2D( map, vMapUv );
          #if defined( USE_COLOR_ALPHA )
            diffuseColor.rgb *= mix( satTexel.rgb, vColor.rgb, clamp( vColor.a, 0.0, 1.0 ) );
          #else
            diffuseColor.rgb *= satTexel.rgb;
          #endif
        #elif defined( USE_COLOR_ALPHA )
          diffuseColor.rgb *= vColor.rgb;
        #endif`
      )
      .replace(
        '#include <color_fragment>',
        `#if !defined( USE_COLOR_ALPHA ) && defined( USE_COLOR )
          diffuseColor.rgb *= vColor;
        #endif`
      );
  };
  mat.customProgramCacheKey = () => 'terrain-sat-v7-mountain';
}

function prepTexture(tex: THREE.Texture): THREE.Texture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.channel = 1;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  // 各向異性過濾由畫質設定統一套用（trackTexture）；mipmap 保留，遠處才不會閃爍
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  // 效能基準的顯示記憶體估算另計衛星分塊（見 src/game/benchmark/benchmarkMath.ts）
  tex.userData.satelliteTile = true;
  trackTexture(tex);
  return tex;
}

/** 以 ImageBitmap 在背景執行緒解碼（不支援時退回 TextureLoader） */
function loadTexture(url: string): Promise<THREE.Texture> {
  if (typeof createImageBitmap === 'function') {
    const loader = new THREE.ImageBitmapLoader();
    loader.setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    return loader.loadAsync(url).then((bmp) => prepTexture(new THREE.Texture(bmp)));
  }
  return new THREE.TextureLoader().loadAsync(url).then(prepTexture);
}

function disposeTexture(tex: THREE.Texture): void {
  const img = tex.image as { close?: () => void } | null;
  tex.dispose();
  img?.close?.();
}

export interface TerrainSatellite {
  /** 是否有衛星影像資料（決定網格是否寫入 uv1 與程序化權重） */
  readonly enabled: boolean;
  /** 台灣本島分塊網格的涵蓋範圍（uv1 以此換算） */
  readonly mainFrame: SatelliteFrame;
  /** 附加區域的涵蓋範圍；沒有影像的區域為 null */
  regionFrame: (regionId: string) => SatelliteFrame;
  /** 台灣本島遠景（及近景尚無分塊影像時）的材質 */
  readonly mainMaterial: THREE.Material;
  regionMaterial: (regionId: string) => THREE.Material;
  /** 分塊影像材質；尚未載入時回傳 null（呼叫端改用 mainMaterial） */
  tileMaterial: (key: string) => THREE.Material | null;
  /** 依相機距離載入／釋放分塊影像；onReady 在某分塊影像可用時呼叫 */
  wantTile: (key: string, want: boolean) => void;
  onTileReady: (cb: (key: string) => void) => void;
  /**
   * 影像解碼完成時通知（V4 植被依影像判斷林地）：id 為 'overview'、分塊鍵或 'region:<區域 id>'，
   * frame 為影像涵蓋範圍。回呼內須立即讀取像素：分塊釋放時影像會被關閉。
   */
  onImage: (cb: SatelliteImageListener) => void;
  getStats: () => { tileTextures: number };
  dispose: () => void;
}

export function createTerrainSatellite(base: THREE.MeshStandardMaterial): TerrainSatellite {
  patchTerrainMaterial(base);
  const info = getSatelliteInfo();
  if (!info) {
    return {
      enabled: false,
      mainFrame: null,
      regionFrame: () => null,
      mainMaterial: base,
      regionMaterial: () => base,
      tileMaterial: () => null,
      wantTile: () => {},
      onTileReady: () => {},
      onImage: () => {},
      getStats: () => ({ tileTextures: 0 }),
      dispose: () => {},
    };
  }

  let disposed = false;
  const owned: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const imageCbs: SatelliteImageListener[] = [];
  const persistent: Array<{ id: string; img: SatelliteImage; frame: NonNullable<SatelliteFrame> }> = [];
  const emitImage = (id: string, tex: THREE.Texture, frame: NonNullable<SatelliteFrame>) => {
    const img = tex.image as SatelliteImage | null;
    if (!img) return;
    // 總覽與區域影像常駐：記下來，之後才註冊的監聽器也收得到（分塊影像會釋放，不保留）
    if (id === 'overview' || id.startsWith('region:')) persistent.push({ id, img, frame });
    for (const cb of imageCbs) {
      try {
        cb(id, img, frame);
      } catch (err) {
        console.warn('[terrainSatellite] 影像監聽器錯誤', err);
      }
    }
  };
  const cloneWithMap = (url: string, setup?: (tex: THREE.Texture) => void): THREE.MeshStandardMaterial => {
    const mat = base.clone();
    patchTerrainMaterial(mat);
    owned.push(mat);
    loadTexture(url)
      .then((tex) => {
        if (disposed) return disposeTexture(tex);
        setup?.(tex);
        textures.push(tex);
        mat.map = tex;
        mat.needsUpdate = true;
      })
      .catch((err) => console.warn(`[terrainSatellite] 影像載入失敗，沿用程序化配色：${url}`, err));
    return mat;
  };

  const ov = info.overview;
  const mainMaterial = cloneWithMap(info.baseUrl + ov.file, (tex) => emitImage('overview', tex, ov));
  const regionMats = new Map<string, { frame: SatelliteFrame; mat: THREE.Material }>();
  for (const r of info.regions) {
    regionMats.set(r.id, { frame: r, mat: cloneWithMap(info.baseUrl + r.file, (tex) => emitImage(`region:${r.id}`, tex, r)) });
  }

  // 分塊影像：offset／repeat 把總覽範圍的 uv1 換成分塊範圍
  const tileKeys = new Set(info.tiles);
  const tiles = new Map<string, { mat: THREE.MeshStandardMaterial | null; tex: THREE.Texture | null; wanted: boolean; loading: boolean }>();
  const readyCbs: Array<(key: string) => void> = [];
  const W = ov.max_x - ov.min_x;
  const H = ov.max_z - ov.min_z;
  // 總覽範圍＝分塊網格外框（origin + 欄列數 × 分塊大小），分塊 (ix, iz) 的 offset 即 (−ix, −iz)
  const tileSize = getTerrainTilesInfo()?.tile_size_m ?? 10000;

  const loadTile = (key: string) => {
    const entry = tiles.get(key)!;
    entry.loading = true;
    const [ix, iz] = key.split('_').map(Number);
    loadTexture(`${info.baseUrl}t_${key}.webp`)
      .then((tex) => {
        entry.loading = false;
        if (disposed || !entry.wanted) return disposeTexture(tex);
        tex.repeat.set(W / tileSize, H / tileSize);
        tex.offset.set(-ix, -iz);
        const mat = base.clone();
        patchTerrainMaterial(mat);
        mat.map = tex;
        entry.mat = mat;
        entry.tex = tex;
        const mx = ov.min_x + ix * tileSize;
        const mz = ov.min_z + iz * tileSize;
        emitImage(key, tex, { min_x: mx, min_z: mz, max_x: mx + tileSize, max_z: mz + tileSize });
        for (const cb of readyCbs) cb(key);
      })
      .catch((err) => {
        entry.loading = false;
        console.warn(`[terrainSatellite] 分塊影像 ${key} 載入失敗，沿用總覽影像`, err);
      });
  };

  return {
    enabled: true,
    mainFrame: ov,
    regionFrame: (id) => regionMats.get(id)?.frame ?? null,
    mainMaterial,
    regionMaterial: (id) => regionMats.get(id)?.mat ?? base,
    tileMaterial: (key) => tiles.get(key)?.mat ?? null,
    wantTile: (key, want) => {
      if (!tileKeys.has(key)) return;
      let entry = tiles.get(key);
      if (!entry) {
        if (!want) return;
        entry = { mat: null, tex: null, wanted: true, loading: false };
        tiles.set(key, entry);
      }
      entry.wanted = want;
      if (want && !entry.mat && !entry.loading) loadTile(key);
      if (!want && entry.mat) {
        entry.mat.dispose();
        if (entry.tex) disposeTexture(entry.tex);
        tiles.delete(key);
      }
    },
    onTileReady: (cb) => {
      readyCbs.push(cb);
    },
    onImage: (cb) => {
      imageCbs.push(cb);
      for (const p of persistent) cb(p.id, p.img, p.frame);
    },
    getStats: () => ({ tileTextures: [...tiles.values()].filter((t) => t.mat).length }),
    dispose: () => {
      disposed = true;
      for (const m of owned) m.dispose();
      for (const t of textures) disposeTexture(t);
      for (const t of tiles.values()) {
        t.mat?.dispose();
        if (t.tex) disposeTexture(t.tex);
      }
      tiles.clear();
    },
  };
}
