import * as THREE from 'three';
import { createGltfLoader } from '../loaders/gltf';

/**
 * 城市建築套件（city_kit.glb）的共用載入：城市近景細模、市郊房屋與遠景立面圖集都由此取用，只下載與解碼一次。
 */

export interface KitGeo {
  pos: Float32Array;
  nor: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  size: THREE.Vector3;
  min: THREE.Vector3;
  max: THREE.Vector3;
}

export interface CityKit {
  geos: Record<string, KitGeo>;
  /** 套件原始材質（底色與夜間窗光共用一張圖集）；使用者自行 clone，不可直接修改 */
  material: THREE.MeshStandardMaterial;
}

let shared: Promise<CityKit> | null = null;

/** 載入套件；失敗時清除快取，下次呼叫會重試 */
export function loadCityKit(): Promise<CityKit> {
  shared ??= createGltfLoader()
    .loadAsync('/models/city_kit.glb')
    .then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      const geos: Record<string, KitGeo> = {};
      let material: THREE.MeshStandardMaterial | null = null;
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.name.startsWith('TW_')) return;
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        geos[m.name] = {
          pos: attrToFloat(g.attributes.position),
          nor: attrToFloat(g.attributes.normal),
          uv: attrToFloat(g.attributes.uv),
          index: g.index ? Uint32Array.from(g.index.array as ArrayLike<number>) : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i),
          size: new THREE.Vector3().subVectors(max, min),
          min: min.clone(),
          max: max.clone(),
        };
        material ??= (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        g.dispose();
      });
      if (!material) throw new Error('城市套件沒有 TW_ 元件');
      return { geos, material };
    })
    .catch((err) => {
      shared = null;
      throw err;
    });
  return shared;
}

/**
 * 把（可能經 KHR_mesh_quantization 量化的）頂點屬性轉成浮點陣列。
 * 壓縮管線會把法線存成 int8、UV 存成 uint16 正規化整數，直接複製 .array 會拿到未還原的整數
 * （UV 變成 0～65535，近景建築貼圖錯亂成黑白三角格），因此一律經 getComponent 還原。
 */
export function attrToFloat(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const n = a.count;
  const size = a.itemSize;
  const out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c);
  return out;
}
