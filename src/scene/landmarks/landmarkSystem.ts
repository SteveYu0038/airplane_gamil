import * as THREE from 'three';
import { getWorldLayout, type WorldLandmark } from '../../sim/terrainData';
import { createGltfLoader } from '../loaders/gltf';
import { applyFloodLight, applyWindowLights } from '../night/windowLights';
import type { PlantedTree } from '../vegetation/vegetationSystem';
import { applyLandmarkDetail, LANDMARK_FINISH, LANDMARK_SURFACES, landmarkTime } from './landmarkDetail';

/**
 * 各地特色建築（第四輪）：依世界資料 landmarks[].model 放置 landmarks_<套件>.glb 的精細模型。
 *
 * - 貼圖集中在 landmarks_base.glb（每個材質一個小三角形），各套件依材質名稱共用，只下載一次；
 *   第一次進入任一地標 KIT_LOAD_M 內時下載，下載失敗則改用無貼圖的材質（只有頂點色）。
 * - 每個套件分兩檔延後下載：landmarks_<套件>.glb（LOD1）在相機進入該套件任一地標 KIT_LOAD_M 內時下載；
 *   landmarks_<套件>_near.glb（LOD0）在接近到 LOD0 切換距離的 NEAR_AHEAD 倍時才下載，尚未就緒時先顯示 LOD1。
 * - 每個地標有 LOD0／LOD1，切換距離與隱藏距離依畫質（qualityProfiles.landmarks），並隨建物高度放大。
 * - 套件內同材質的所有地標放進同一個 BatchedMesh（逐實例視錐剔除），支援 WEBGL_multi_draw 時
 *   每檔的繪製呼叫不超過材質數（16），不隨地標數增加。
 * - 夜間：窗光沿用 windowLights 的逐窗亮暗，外牆與屋頂加上建物泛光照明；航空障礙燈閃爍。
 * - 名稱以 _Wheel 結尾的節點（美麗華摩天輪）繞本地 Z 軸轉動。
 */
export interface LandmarkRange {
  lod0M: number;
  farM: number;
}

export interface LandmarkStats {
  /** 已就緒的遠景檔、近景檔數 */
  kits: number;
  nearKits: number;
  /** 顯示中的地標數，與其中在 LOD0 距離內的數量 */
  visible: number;
  near: number;
}

export interface LandmarkSystemBundle {
  group: THREE.Group;
  setRange: (range: LandmarkRange) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  update: (camera: THREE.Vector3, elapsed: number) => void;
  getStats: () => LandmarkStats;
  dispose: () => void;
}

/** 相機水平距離小於此值時才下載地標所屬套件的遠景檔 */
export const KIT_LOAD_M = 42000;
/** 近景檔的下載距離＝該地標 LOD0 切換距離 × 此倍率（以 250 節接近時約提早 10 秒以上） */
export const NEAR_AHEAD = 1.35;
/** 摩天輪轉速（rad/s）：一圈約 17 分鐘（見 docs/landmarks-north-v01.md） */
export const WHEEL_SPEED = (2 * Math.PI) / (17 * 60);
/** 下載失敗後再試的間隔（秒）與次數上限 */
const RETRY_S = 20;
const MAX_TRIES = 3;

/** 建物高度對顯示距離的倍率：80 m 為 1，低矮建築較早隱藏、超高層較晚 */
export function heightFactor(heightM: number): number {
  return Math.max(0.6, Math.min(2.2, heightM / 80));
}

/** LOD0 切換距離（公尺）：隨建物高度在 0.8～1.5 倍之間調整 */
export function nearDistance(heightM: number, range: LandmarkRange): number {
  return range.lod0M * Math.max(0.8, Math.min(1.5, heightFactor(heightM)));
}

/** 目前應顯示的層級：0＝LOD0、1＝LOD1、−1＝隱藏（prev 用於 6% 遲滯，避免邊界來回切換） */
export function pickLevel(distance: number, heightM: number, range: LandmarkRange, prev = -1): -1 | 0 | 1 {
  const f = heightFactor(heightM);
  const near = nearDistance(heightM, range) * (prev === 0 ? 1.06 : 1);
  const far = range.farM * f * (prev >= 0 ? 1.06 : 1);
  return distance < near ? 0 : distance < far ? 1 : -1;
}

interface Part {
  batch: THREE.BatchedMesh;
  id: number;
}
interface Placed {
  landmark: WorldLandmark;
  pos: THREE.Vector3;
  height: number;
  lod: [Part[], Part[]];
  /** 轉動零件（只跟著 LOD0 顯示） */
  wheel: Part[];
  wheelBase: THREE.Matrix4;
  level: -1 | 0 | 1;
}
/** 一個檔案（共用材質、套件遠景或近景）的下載狀態 */
interface KitFile {
  url: string;
  state: 'idle' | 'loading' | 'ready' | 'failed';
  tries: number;
  retryAt: number;
}
interface Kit {
  id: string;
  far: KitFile;
  near: KitFile;
  placed: Placed[];
  origin: THREE.Vector3;
}
/** 共用材質檔：全部地標材質與貼圖 */
export const BASE_URL = '/models/landmarks_base.glb';
const kitFile = (url: string): KitFile => ({ url, state: 'idle', tries: 0, retryAt: 0 });

/** 統一屬性型別（套件為 Meshopt 量化、交錯屬性），同材質的網格才能放進同一個 BatchedMesh；withColor＝保留頂點色 */
export function toUniform(src: THREE.BufferGeometry, withColor = true): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const n = src.getAttribute('position').count;
  const read = <T extends Float32Array | Int16Array | Uint8Array>(name: string, size: number, arr: T, scale: number, fallback: number): T => {
    const a = src.getAttribute(name) as THREE.BufferAttribute | undefined;
    for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) arr[i * size + c] = (a ? a.getComponent(i, c) : fallback) * scale;
    return arr;
  };
  out.setAttribute('position', new THREE.BufferAttribute(read('position', 3, new Float32Array(n * 3), 1, 0), 3));
  out.setAttribute('normal', new THREE.BufferAttribute(read('normal', 3, new Int16Array(n * 3), 32767, 0), 3, true));
  out.setAttribute('uv', new THREE.BufferAttribute(read('uv', 2, new Float32Array(n * 2), 1, 0), 2));
  if (withColor) out.setAttribute('color', new THREE.BufferAttribute(read('color', 3, new Uint8Array(n * 3), 255, 1), 3, true));
  const idx = src.getIndex();
  out.setIndex(idx ? Array.from(idx.array) : Array.from({ length: n }, (_, i) => i));
  return out;
}

/** 泛光照明強度：夜間照亮外牆與屋頂（遊戲設定，非實測照度） */
const FLOOD: Record<string, number> = {
  M_LMK_Plain: 0.2,
  M_LMK_Stone: 0.2,
  M_LMK_RedBrick: 0.26,
  M_LMK_Tile: 0.3,
  M_LMK_Gloss: 0.3,
  M_LMK_Frieze: 0.34,
  M_LMK_Lattice: 0.24,
  M_LMK_Window: 0.12,
  M_LMK_Panel: 0.12,
  M_LMK_Metal: 0.16,
  M_LMK_Paving: 0.07,
  M_LMK_Grass: 0.05,
};

/** 只當作地面的材質：不投射陰影 */
const GROUND_MATERIALS = new Set(['M_LMK_Paving', 'M_LMK_Grass', 'M_LMK_Water']);

/**
 * 場地樹木：模型檔根節點的 extras.trees 為 [東, 北, 離原點高度, 樹高, 樹種] × 棵數（公尺）。
 * 換算成世界座標後交給植被系統，與周邊樹林使用同一套模型、遠景圖集與樹影。
 */
export function siteTrees(extras: unknown, origin: { x: number; y: number; z: number }, rotDeg = 0): PlantedTree[] {
  const flat = (extras as { trees?: unknown } | undefined)?.trees;
  if (!Array.isArray(flat) || flat.length % 5 !== 0) return [];
  const a = (-rotDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const out: PlantedTree[] = [];
  for (let i = 0; i < flat.length; i += 5) {
    const [e, n, y, h, species] = flat.slice(i, i + 5) as number[];
    out.push({ x: origin.x + c * e - s * n, y: origin.y + y, z: origin.z - s * e - c * n, h, species });
  }
  return out;
}

export function buildLandmarkSystem(plant: (trees: PlantedTree[]) => void = () => {}): LandmarkSystemBundle {
  const group = new THREE.Group();
  group.name = 'Landmarks';
  const disposables = new Set<{ dispose: () => void }>();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  let range: LandmarkRange = { lod0M: 3600, farM: 26000 };
  let mode: 'day' | 'dusk' = 'day';
  let disposed = false;
  let nextCheck = 0;

  const base = kitFile(BASE_URL);
  const kits = new Map<string, Kit>();
  for (const l of getWorldLayout()?.landmarks ?? []) {
    const md = l.model;
    if (!md) continue;
    let k = kits.get(md.kit);
    if (!k) {
      k = { id: md.kit, far: kitFile(`/models/landmarks_${md.kit}.glb`), near: kitFile(`/models/landmarks_${md.kit}_near.glb`), placed: [], origin: new THREE.Vector3() };
      kits.set(md.kit, k);
    }
    k.placed.push({ landmark: l, pos: new THREE.Vector3(l.x, md.pad_m ?? md.base_m ?? 0, l.z), height: md.height_m, lod: [[], []], wheel: [], wheelBase: new THREE.Matrix4(), level: -1 });
  }
  // 批次原點取套件中心，讓實例矩陣的數值小，避免單精度在離原點 100 km 以上時抖動
  for (const k of kits.values()) {
    for (const p of k.placed) k.origin.add(p.pos);
    k.origin.multiplyScalar(1 / k.placed.length).setY(0).round();
  }

  const applyNight = (): void => {
    for (const [name, m] of materials) {
      if (name === 'M_LMK_Beacon') continue;
      if (name === 'M_LMK_Light') m.emissiveIntensity = mode === 'day' ? 0.05 : 1.6;
      else if (m.emissiveMap) m.emissiveIntensity = mode === 'day' ? 0 : 1.15;
    }
  };

  /** 各套件的同名材質共用一份（貼圖也只留一份在顯示記憶體） */
  const sharedMaterial = (src: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    const found = materials.get(src.name);
    if (found) {
      if (found !== src) {
        for (const t of [src.map, src.normalMap, src.roughnessMap, src.metalnessMap, src.emissiveMap]) t?.dispose();
        src.dispose();
      }
      return found;
    }
    src.vertexColors = true;
    for (const t of [src.map, src.normalMap]) if (t) t.anisotropy = 8;
    const surface = LANDMARK_SURFACES[src.name];
    Object.assign(src, LANDMARK_FINISH[src.name]);
    if (surface) applyLandmarkDetail(src, surface);
    if (src.emissiveMap) applyWindowLights(src, { frame: false, litRatio: 0.62 });
    const flood = FLOOD[src.name];
    if (flood) applyFloodLight(src, flood);
    materials.set(src.name, src);
    disposables.add(src);
    for (const t of [src.map, src.normalMap, src.roughnessMap, src.metalnessMap, src.emissiveMap]) if (t) disposables.add(t);
    return src;
  };

  /** 把檔案內的網格依材質放進 BatchedMesh；far＝LOD1，否則為 LOD0 與轉動零件 */
  const mount = (kit: Kit, scene: THREE.Object3D, far: boolean): void => {
    type Item = { geo: THREE.BufferGeometry; list: Part[]; matrix: THREE.Matrix4 };
    const byMaterial = new Map<THREE.MeshStandardMaterial, Item[]>();
    const collect = (node: THREE.Object3D, list: Part[], base: THREE.Matrix4) => {
      node.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = sharedMaterial(mesh.material as THREE.MeshStandardMaterial);
        const items = byMaterial.get(mat) ?? [];
        byMaterial.set(mat, items);
        items.push({ geo: toUniform(mesh.geometry), list, matrix: base });
        mesh.geometry.dispose();
      });
    };
    for (const p of kit.placed) {
      const md = p.landmark.model!;
      const node = scene.getObjectByName(`${md.node}_LOD${far ? 1 : 0}`);
      if (!node) {
        console.warn(`[landmarks] 套件 ${kit.id} 缺少 ${md.node}_LOD${far ? 1 : 0}`);
        continue;
      }
      const base = new THREE.Matrix4().makeRotationY((-(md.rot_deg ?? 0) * Math.PI) / 180).setPosition(p.pos.x - kit.origin.x, p.pos.y, p.pos.z - kit.origin.z);
      collect(node, p.lod[far ? 1 : 0], base);
      if (far) plant(siteTrees(scene.getObjectByName(md.node)?.userData, p.pos, md.rot_deg));
      const wheel = far ? undefined : scene.getObjectByName(`${md.node}_Wheel`);
      if (wheel) {
        p.wheelBase.copy(base).multiply(new THREE.Matrix4().makeTranslation(wheel.position));
        collect(wheel, p.wheel, p.wheelBase);
      }
    }
    for (const [mat, items] of byMaterial) {
      const verts = items.reduce((n, i) => n + i.geo.getAttribute('position').count, 0);
      const indices = items.reduce((n, i) => n + i.geo.getIndex()!.count, 0);
      const batch = new THREE.BatchedMesh(items.length, verts, indices, mat);
      batch.name = `Landmarks_${kit.id}_${far ? 'Far' : 'Near'}_${mat.name}`;
      batch.position.copy(kit.origin);
      // 整批涵蓋數十公里，剔除交給逐實例判斷
      batch.frustumCulled = false;
      batch.castShadow = !GROUND_MATERIALS.has(mat.name);
      batch.receiveShadow = true;
      for (const it of items) {
        const id = batch.addInstance(batch.addGeometry(it.geo));
        batch.setMatrixAt(id, it.matrix);
        batch.setVisibleAt(id, false);
        it.list.push({ batch, id });
        it.geo.dispose();
      }
      group.add(batch);
      disposables.add(batch);
    }
    // 重新套用目前層級（近景檔就緒後由 LOD1 換成 LOD0）
    for (const p of kit.placed) p.level = -1;
    applyNight();
  };

  const load = (file: KitFile, now: number, onReady: (scene: THREE.Object3D) => void): void => {
    file.state = 'loading';
    file.tries++;
    createGltfLoader()
      .loadAsync(file.url)
      .then((gltf) => {
        if (disposed) return;
        onReady(gltf.scene);
        file.state = 'ready';
        nextCheck = 0;
      })
      .catch((err) => {
        if (disposed) return;
        console.warn(`[landmarks] ${file.url} 載入失敗：`, err);
        file.state = file.tries < MAX_TRIES ? 'idle' : 'failed';
        file.retryAt = now + RETRY_S;
      });
  };
  /** 登記共用材質（小三角形本身不顯示） */
  const mountBase = (scene: THREE.Object3D): void =>
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      sharedMaterial(mesh.material as THREE.MeshStandardMaterial);
      mesh.geometry.dispose();
    });

  const show = (parts: Part[], v: boolean): void => {
    for (const p of parts) p.batch.setVisibleAt(p.id, v);
  };
  const spin = new THREE.Matrix4();
  const tmp = new THREE.Matrix4();

  return {
    group,
    setRange: (r) => {
      range = r;
      nextCheck = 0;
    },
    setTimeOfDay: (m) => {
      mode = m;
      applyNight();
    },
    update: (cam, t) => {
      landmarkTime.value = t % 3600;
      const beacon = materials.get('M_LMK_Beacon');
      if (beacon) beacon.emissiveIntensity = (t % 1.5 < 0.55 ? 1 : 0.12) * (mode === 'day' ? 1.2 : 4);
      for (const kit of kits.values()) {
        for (const p of kit.placed) {
          if (p.level !== 0 || !p.wheel.length) continue;
          tmp.multiplyMatrices(p.wheelBase, spin.makeRotationZ(t * WHEEL_SPEED));
          for (const w of p.wheel) w.batch.setMatrixAt(w.id, tmp);
        }
      }
      if (t < nextCheck && t > nextCheck - 1) return;
      nextCheck = t + 0.25;
      for (const kit of kits.values()) {
        if (kit.far.state === 'idle' && t >= kit.far.retryAt && kit.placed.some((p) => cam.distanceTo(p.pos) < KIT_LOAD_M)) {
          // 先備妥共用材質；重試用盡仍失敗時照樣載入模型（無貼圖），不讓地標整個消失
          if (base.state === 'idle' && t >= base.retryAt) load(base, t, mountBase);
          if (base.state === 'ready' || base.state === 'failed') load(kit.far, t, (scene) => mount(kit, scene, true));
        }
        if (kit.far.state !== 'ready') continue;
        if (kit.near.state === 'idle' && t >= kit.near.retryAt && kit.placed.some((p) => cam.distanceTo(p.pos) < nearDistance(p.height, range) * NEAR_AHEAD)) load(kit.near, t, (scene) => mount(kit, scene, false));
        for (const p of kit.placed) {
          const level = pickLevel(cam.distanceTo(p.pos), p.height, range, p.level);
          if (level === p.level) continue;
          p.level = level;
          const near = level === 0 && p.lod[0].length > 0;
          show(p.lod[0], near);
          show(p.wheel, near);
          show(p.lod[1], level >= 0 && !near);
        }
      }
    },
    getStats: () => {
      const s = { kits: 0, nearKits: 0, visible: 0, near: 0 };
      for (const k of kits.values()) {
        if (k.far.state !== 'ready') continue;
        s.kits++;
        if (k.near.state === 'ready') s.nearKits++;
        for (const p of k.placed) {
          if (p.level >= 0) s.visible++;
          if (p.level === 0) s.near++;
        }
      }
      return s;
    },
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
      disposables.clear();
    },
  };
}
