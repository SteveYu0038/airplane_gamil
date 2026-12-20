import * as THREE from 'three';
import { applyWindowLights } from './night/windowLights';
import { createGltfLoader } from './loaders/gltf';

/**
 * 城市近景細模（台灣城市建築套件 v01）：
 * - 城市切成 1 km 方格；相機 1.6 km 內的方格把該格所有建築合併成一個網格（套件細模，1 次繪製呼叫），
 *   同時把該格的遠景方塊縮成 0（隱藏）；離開 2.1 km 後恢復方塊，4 km 外釋放細模記憶體。
 * - 每幀最多建 1 格，避免卡頓。
 * - 廟宇、校園數量少，直接用 InstancedMesh 常駐。
 */
export type CityStyle = 'north' | 'south' | 'island';

export interface CityBuildingRef {
  kind: 'low' | 'tower';
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
  floors: number;
  rot: number;
  /** 地區風格（近景套件選型用）：north＝北部與中部、south＝嘉義以南、island＝金門、澎湖等離島；未給時視為 north */
  style?: CityStyle;
  /** 遠景方塊所在的實例化網格與索引（隱藏用） */
  boxes: Array<{ mesh: THREE.InstancedMesh; index: number; matrix: THREE.Matrix4 }>;
}

export interface CitySpecialSite {
  type: 'temple' | 'school';
  x: number;
  y: number;
  z: number;
  rot: number;
}

interface KitGeo {
  pos: Float32Array;
  nor: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  size: THREE.Vector3;
}

const CELL = 1000;
const NEAR = 1600;
const FAR = 2100;
const DROP = 4000;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export interface CityDetailManager {
  group: THREE.Group;
  update: (cam: THREE.Vector3) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  getStats: () => { detailedCells: number; detailTriangles: number };
  /** 追加建築與特殊建物（中南部城市在分塊載入後才建立） */
  addBuildings: (buildings: CityBuildingRef[], specials: CitySpecialSite[]) => void;
  dispose: () => void;
}

export function createCityDetail(buildings: CityBuildingRef[], specials: CitySpecialSite[]): CityDetailManager {
  const group = new THREE.Group();
  group.name = 'CityDetail';
  const cells = new Map<string, { list: CityBuildingRef[]; cx: number; cz: number; mesh: THREE.Mesh | null; on: boolean }>();
  const addToCells = (list: CityBuildingRef[]) => {
    for (const b of list) {
      const ix = Math.floor(b.x / CELL);
      const iz = Math.floor(b.z / CELL);
      const key = `${ix}_${iz}`;
      let c = cells.get(key);
      if (!c) {
        c = { list: [], cx: (ix + 0.5) * CELL, cz: (iz + 0.5) * CELL, mesh: null, on: false };
        cells.set(key, c);
      }
      // 已細模化的格子追加建築時重建
      if (c.mesh) {
        if (c.on) {
          group.remove(c.mesh);
          setBoxes(c.list, true);
          c.on = false;
        }
        c.mesh.geometry.dispose();
        c.mesh = null;
      }
      c.list.push(b);
    }
  };

  let kit: Record<string, KitGeo> | null = null;
  let material: THREE.MeshStandardMaterial | null = null;
  let timeOfDay: 'day' | 'dusk' = 'day';
  const disposables: Array<{ dispose: () => void }> = [];
  const applyEmissive = () => {
    if (material) material.emissiveIntensity = timeOfDay === 'day' ? 0 : 1.0;
  };

  createGltfLoader()
    .loadAsync('/models/city_kit.glb')
    .then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      const out: Record<string, KitGeo> = {};
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.name.startsWith('TW_')) return;
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        g.computeBoundingBox();
        const size = new THREE.Vector3();
        g.boundingBox!.getSize(size);
        const idx = g.index ? Uint32Array.from(g.index.array as ArrayLike<number>) : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
        out[m.name] = {
          pos: attrToFloat(g.attributes.position),
          nor: attrToFloat(g.attributes.normal),
          uv: attrToFloat(g.attributes.uv),
          index: idx,
          size,
        };
        if (!material) material = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        g.dispose();
      });
      kit = out;
      if (material) {
        disposables.push(material);
        // V9 窗光：套件立面已有窗戶發光貼圖，只加上逐窗亮暗與色溫變化
        applyWindowLights(material, { frame: false, litRatio: 0.58 });
      }
      applyEmissive();
      buildSpecials(specials);
    })
    .catch((err) => console.warn('[cityDetail] 城市套件載入失敗，維持方塊建築：', err));

  // 依建築規格與地區風格選套件（city_kit v02；缺少的元件退回 v01 既有元件）
  const choose = (b: CityBuildingRef, k: Record<string, KitGeo>): KitGeo => k[pickKitName(b, (n) => !!k[n])] ?? k.TW_Apartment_4F_C;

  const _m = new THREE.Matrix4();
  const _n = new THREE.Matrix3();
  const _v = new THREE.Vector3();
  const buildCell = (list: CityBuildingRef[]): THREE.BufferGeometry => {
    const k = kit!;
    let vCount = 0;
    let iCount = 0;
    const picks = list.map((b) => {
      const g = choose(b, k);
      vCount += g.pos.length / 3;
      iCount += g.index.length;
      return g;
    });
    const pos = new Float32Array(vCount * 3);
    const nor = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    const index = new Uint32Array(iCount);
    let vo = 0;
    let io = 0;
    list.forEach((b, i) => {
      const g = picks[i];
      const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
      const sx = clamp(b.w / g.size.x, 0.75, 1.3);
      const sz = clamp(b.d / g.size.z, 0.75, 1.3);
      const sy = b.kind === 'tower' ? clamp(b.h / g.size.y, 0.6, 1.6) : 1;
      _m.compose(new THREE.Vector3(b.x, b.y, b.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rot), new THREE.Vector3(sx, sy, sz));
      _n.getNormalMatrix(_m);
      const n = g.pos.length / 3;
      for (let j = 0; j < n; j++) {
        _v.fromArray(g.pos, j * 3).applyMatrix4(_m).toArray(pos, (vo + j) * 3);
        _v.fromArray(g.nor, j * 3).applyMatrix3(_n).normalize().toArray(nor, (vo + j) * 3);
        uv[(vo + j) * 2] = g.uv[j * 2];
        uv[(vo + j) * 2 + 1] = g.uv[j * 2 + 1];
      }
      for (let j = 0; j < g.index.length; j++) index[io + j] = g.index[j] + vo;
      vo += n;
      io += g.index.length;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();
    return geo;
  };

  const setBoxes = (list: CityBuildingRef[], visible: boolean) => {
    const touched = new Set<THREE.InstancedMesh>();
    for (const b of list) {
      for (const r of b.boxes) {
        r.mesh.setMatrixAt(r.index, visible ? r.matrix : ZERO);
        touched.add(r.mesh);
      }
    }
    touched.forEach((m) => (m.instanceMatrix.needsUpdate = true));
  };

  // 廟宇與校園：常駐的實例化網格
  const buildSpecials = (specials: CitySpecialSite[]) => {
    const k = kit!;
    const dummy = new THREE.Object3D();
    for (const type of ['temple', 'school'] as const) {
      const sites = specials.filter((s) => s.type === type);
      const src = type === 'temple' ? k.TW_Temple : k.TW_School;
      if (!sites.length || !src || !material) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(src.pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(src.nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(src.uv, 2));
      geo.setIndex(new THREE.BufferAttribute(src.index, 1));
      disposables.push(geo);
      const inst = new THREE.InstancedMesh(geo, material, sites.length);
      inst.name = type === 'temple' ? 'City_Temples' : 'City_Schools';
      sites.forEach((s, i) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.rot, 0);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.receiveShadow = true;
      group.add(inst);
    }
  };

  const update = (cam: THREE.Vector3) => {
    if (!kit || !material) return;
    let built = 0;
    for (const c of cells.values()) {
      const d = Math.max(0, Math.hypot(cam.x - c.cx, cam.z - c.cz) - CELL * 0.5);
      const height = Math.max(0, cam.y - 400);
      const dist = Math.hypot(d, height);
      if (!c.on && dist < NEAR && built < 1) {
        if (!c.mesh) {
          c.mesh = new THREE.Mesh(buildCell(c.list), material);
          c.mesh.castShadow = true;
          c.mesh.receiveShadow = true;
          c.mesh.matrixAutoUpdate = false;
          built++;
        }
        group.add(c.mesh);
        setBoxes(c.list, false);
        c.on = true;
      } else if (c.on && dist > FAR) {
        if (c.mesh) group.remove(c.mesh);
        setBoxes(c.list, true);
        c.on = false;
      }
      if (!c.on && c.mesh && dist > DROP) {
        c.mesh.geometry.dispose();
        c.mesh = null;
      }
    }
  };

  addToCells(buildings);
  const pendingSpecials = [...specials];
  specials = pendingSpecials;

  return {
    group,
    update,
    addBuildings: (list, sp) => {
      addToCells(list);
      if (!sp.length) return;
      if (kit) buildSpecials(sp);
      else pendingSpecials.push(...sp);
    },
    setTimeOfDay: (mode) => {
      timeOfDay = mode;
      applyEmissive();
    },
    getStats: () => {
      let detailedCells = 0;
      let detailTriangles = 0;
      for (const c of cells.values()) {
        if (c.on && c.mesh?.geometry.index) {
          detailedCells++;
          detailTriangles += c.mesh.geometry.index.count / 3;
        }
      }
      return { detailedCells, detailTriangles };
    },
    dispose: () => {
      for (const c of cells.values()) c.mesh?.geometry.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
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

const hash01 = (x: number, z: number, salt: number) => {
  // 以位置產生 0..1 的穩定雜湊（同一棟建築每次選到同一個元件）
  let h = Math.imul(Math.floor(x * 7.31) | 0, 73856093) ^ Math.imul(Math.floor(z * 3.17) | 0, 19349663) ^ Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

/**
 * 近景套件選型（純函式，供測試）。回傳元件名稱；has 用於判斷套件是否含某元件，
 * 套件缺少 v02 新元件時退回 v01 既有元件。
 */
export function pickKitName(b: Pick<CityBuildingRef, 'kind' | 'x' | 'z' | 'w' | 'd' | 'h' | 'floors' | 'style'>, has: (name: string) => boolean): string {
  const style = b.style ?? 'north';
  const r = hash01(b.x, b.z, 1);
  const first = (...names: string[]) => names.find(has) ?? names[names.length - 1];
  if (b.kind === 'tower') {
    if (b.h >= 95) return 'TW_Office_28F';
    if (b.h < 55) return first('TW_Huasha_12F', 'TW_Residential_20F');
    return 'TW_Residential_20F';
  }
  // 大基地的低矮建築：城郊鐵皮工廠、南部與離島的三合院
  const big = b.w >= 22 && b.d >= 20;
  if (big && b.floors <= 3 && r < 0.18) {
    if (style === 'north') return first('TW_Factory_Metal', 'TW_Apartment_4F_C');
    return r < 0.09 ? first('TW_Sanheyuan', 'TW_Apartment_4F_C') : first('TW_Factory_Metal', 'TW_Apartment_4F_C');
  }
  if (b.floors >= 7) return first('TW_Apartment_8F_D', 'TW_Apartment_6F_B');
  if (b.floors === 6) return 'TW_Apartment_6F_B';
  if (b.floors === 5) return style === 'north' || r < 0.5 ? 'TW_Apartment_5F_A' : first('TW_South_Townhouse_Row', 'TW_Apartment_5F_A');
  const r2 = hash01(b.x, b.z, 2);
  const lists: Record<CityStyle, string[]> = {
    north: ['TW_Apartment_4F_C', 'TW_Townhouse_Row', 'TW_Arcade_Row', 'TW_Townhouse_Row', 'TW_Apartment_4F_C', 'TW_Arcade_Row', 'TW_Baroque_Row'],
    south: ['TW_South_Townhouse_Row', 'TW_South_Arcade_Row', 'TW_South_Townhouse_Row', 'TW_Baroque_Row', 'TW_Apartment_4F_C', 'TW_South_Arcade_Row', 'TW_Townhouse_Row'],
    island: ['TW_South_Townhouse_Row', 'TW_Baroque_Row', 'TW_South_Arcade_Row', 'TW_South_Townhouse_Row', 'TW_Apartment_4F_C', 'TW_Baroque_Row', 'TW_Arcade_Row'],
  };
  const list = lists[style];
  const name = list[Math.min(list.length - 1, Math.floor(r2 * list.length))];
  return first(name, ['TW_Apartment_4F_C', 'TW_Townhouse_Row', 'TW_Arcade_Row'][Math.floor(r2 * 3) % 3]);
}
