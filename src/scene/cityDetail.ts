import * as THREE from 'three';
import { createGltfLoader } from './loaders/gltf';

/**
 * 城市近景細模（台灣城市建築套件 v01）：
 * - 城市切成 1 km 方格；相機 1.6 km 內的方格把該格所有建築合併成一個網格（套件細模，1 次繪製呼叫），
 *   同時把該格的遠景方塊縮成 0（隱藏）；離開 2.1 km 後恢復方塊，4 km 外釋放細模記憶體。
 * - 每幀最多建 1 格，避免卡頓。
 * - 廟宇、校園數量少，直接用 InstancedMesh 常駐。
 */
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
          pos: Float32Array.from(g.attributes.position.array as ArrayLike<number>),
          nor: Float32Array.from(g.attributes.normal.array as ArrayLike<number>),
          uv: Float32Array.from(g.attributes.uv.array as ArrayLike<number>),
          index: idx,
          size,
        };
        if (!material) material = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        g.dispose();
      });
      kit = out;
      if (material) disposables.push(material);
      applyEmissive();
      buildSpecials(specials);
    })
    .catch((err) => console.warn('[cityDetail] 城市套件載入失敗，維持方塊建築：', err));

  // 依建築規格選套件
  const choose = (b: CityBuildingRef, k: Record<string, KitGeo>): KitGeo => {
    const hash = Math.abs(Math.floor(b.x * 7.31 + b.z * 3.17)) % 3;
    if (b.kind === 'tower') return b.h >= 95 ? k.TW_Office_28F : k.TW_Residential_20F;
    if (b.floors <= 4) return [k.TW_Apartment_4F_C, k.TW_Townhouse_Row, k.TW_Arcade_Row][hash];
    if (b.floors === 5) return k.TW_Apartment_5F_A;
    return k.TW_Apartment_6F_B;
  };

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
