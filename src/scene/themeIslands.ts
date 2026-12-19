import * as THREE from 'three';
import { getIslands, sampleTerrainHeight, type WorldIsland, type WorldIslandPlacement } from '../sim/terrainData';
import { createGltfLoader } from './loaders/gltf';

/**
 * 虛構主題島景物（W4）：依 world_layout.islands 的配置放置 island_kit.glb 元件。
 * - 相機進入任一座島 LOAD_DISTANCE_M 內才下載套件（0.5 MiB），不影響首次載入。
 * - 每座島的靜態建物合併成 1 個網格（套件只有一個圖集材質）＋每種風車葉片 1 個 InstancedMesh，
 *   繪製呼叫約每島 2～3 次；離島超過 SHOW_DISTANCE_M 時整組隱藏。
 * - 風車葉片節點位置＝輪轂，繞本地 Z 軸（glTF −Z＝Blender +Y）旋轉。
 */
export interface ThemeIslandsBundle {
  group: THREE.Group;
  update: (camPos: THREE.Vector3, elapsed: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

export const LOAD_DISTANCE_M = 45000;
export const SHOW_DISTANCE_M = 30000;
/** 運河元件下沉量：讓水面與岸頂接近地面 */
const CANAL_SINK_M = 0.55;
/** 地面元件略為埋入地形，避免坡地上底部懸空 */
const GROUND_SINK_M = 0.35;
/** 葉片轉速（rad/s）：荷蘭風車約 10 rpm、地中海帆布風車略快（一般印象） */
const SAIL_SPEED: Record<string, number> = { ISL_NL_Windmill_Sails: 1.05, ISL_GR_Windmill_Sails: 1.6 };

interface KitPart {
  pos: Float32Array;
  nor: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  userData: Record<string, unknown>;
}

/** 讀出一般化的 Float32 頂點資料（相容 Meshopt 交錯屬性與量化／正規化屬性） */
function readAttr(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number): Float32Array {
  const out = new Float32Array(a.count * size);
  for (let i = 0; i < a.count; i++) {
    out[i * size] = a.getX(i);
    if (size > 1) out[i * size + 1] = a.getY(i);
    if (size > 2) out[i * size + 2] = a.getZ(i);
  }
  return out;
}

/** 放置高度：ground 依地形、sea 為海平面、canal 地面下沉 */
export function placementY(p: WorldIslandPlacement, groundAt: (x: number, z: number) => number = sampleTerrainHeight): number {
  if (p.on === 'sea') return 0;
  const g = groundAt(p.x, p.z);
  return p.on === 'canal' ? g - CANAL_SINK_M : g - GROUND_SINK_M;
}

export function buildThemeIslands(): ThemeIslandsBundle {
  const group = new THREE.Group();
  group.name = 'ThemeIslands';
  const islands = getIslands();
  const disposables: Array<{ dispose: () => void }> = [];
  const perIsland = new Map<string, { root: THREE.Group; island: WorldIsland; sails: Array<{ mesh: THREE.InstancedMesh; base: THREE.Matrix4[]; speed: number; phase: number[] }> }>();
  let material: THREE.MeshStandardMaterial | null = null;
  let timeOfDay: 'day' | 'dusk' = 'day';
  let loading = false;
  let disposed = false;

  const applyEmissive = () => {
    if (material) material.emissiveIntensity = timeOfDay === 'day' ? 0 : 1.0;
  };

  const build = (kit: Map<string, KitPart>) => {
    const _m = new THREE.Matrix4();
    const _n = new THREE.Matrix3();
    const _v = new THREE.Vector3();
    const _q = new THREE.Quaternion();
    const _s = new THREE.Vector3(1, 1, 1);
    const _y = new THREE.Vector3(0, 1, 0);
    for (const island of islands) {
      const root = new THREE.Group();
      root.name = `ThemeIsland_${island.id}`;
      root.userData.fictional = true;
      // 1. 靜態建物：全部合併成一個幾何
      const statics = island.placements.filter((p) => kit.has(p.part) && !p.part.endsWith('_Sails'));
      let vCount = 0;
      let iCount = 0;
      for (const p of statics) {
        const k = kit.get(p.part)!;
        vCount += k.pos.length / 3;
        iCount += k.index.length;
      }
      const pos = new Float32Array(vCount * 3);
      const nor = new Float32Array(vCount * 3);
      const uv = new Float32Array(vCount * 2);
      const index = new Uint32Array(iCount);
      let vo = 0;
      let io = 0;
      const sailGroups = new Map<string, THREE.Matrix4[]>();
      for (const p of statics) {
        const k = kit.get(p.part)!;
        const y = placementY(p);
        _q.setFromAxisAngle(_y, (p.rot_deg * Math.PI) / 180);
        _m.compose(_v.set(p.x, y, p.z), _q, _s);
        _n.getNormalMatrix(_m);
        const nv = k.pos.length / 3;
        for (let i = 0; i < nv; i++) {
          _v.fromArray(k.pos, i * 3).applyMatrix4(_m).toArray(pos, (vo + i) * 3);
          _v.fromArray(k.nor, i * 3).applyMatrix3(_n).normalize().toArray(nor, (vo + i) * 3);
          uv[(vo + i) * 2] = k.uv[i * 2];
          uv[(vo + i) * 2 + 1] = k.uv[i * 2 + 1];
        }
        for (let i = 0; i < k.index.length; i++) index[io + i] = k.index[i] + vo;
        vo += nv;
        io += k.index.length;
        // 風車：記錄葉片位置（extras.hub 為 Blender 座標 → glTF：(x, z, −y)）
        const sailsName = k.userData.sails as string | undefined;
        const hub = k.userData.hub as number[] | undefined;
        if (sailsName && hub && kit.has(sailsName)) {
          const hubLocal = new THREE.Vector3(hub[0], hub[2], -hub[1]).applyMatrix4(_m);
          const base = new THREE.Matrix4().compose(hubLocal, _q.clone(), new THREE.Vector3(1, 1, 1));
          if (!sailGroups.has(sailsName)) sailGroups.set(sailsName, []);
          sailGroups.get(sailsName)!.push(base);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(new THREE.BufferAttribute(index, 1));
      geo.computeBoundingSphere();
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, material!);
      mesh.name = `ThemeIsland_${island.id}_Static`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      // 2. 風車葉片：每種一個 InstancedMesh
      const sails: Array<{ mesh: THREE.InstancedMesh; base: THREE.Matrix4[]; speed: number; phase: number[] }> = [];
      for (const [name, bases] of sailGroups) {
        const k = kit.get(name)!;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(k.pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(k.nor, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(k.uv, 2));
        g.setIndex(new THREE.BufferAttribute(k.index, 1));
        disposables.push(g);
        const im = new THREE.InstancedMesh(g, material!, bases.length);
        im.name = `ThemeIsland_${island.id}_${name}`;
        im.castShadow = true;
        im.frustumCulled = false;
        bases.forEach((b, i) => im.setMatrixAt(i, b));
        root.add(im);
        sails.push({ mesh: im, base: bases, speed: SAIL_SPEED[name] ?? 1.2, phase: bases.map((_, i) => i * 0.83) });
      }
      root.visible = false;
      group.add(root);
      perIsland.set(island.id, { root, island, sails });
    }
  };

  const load = () => {
    loading = true;
    createGltfLoader()
      .loadAsync('/models/island_kit.glb')
      .then((gltf) => {
        if (disposed) return;
        gltf.scene.updateMatrixWorld(true);
        const kit = new Map<string, KitPart>();
        gltf.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || !m.name.startsWith('ISL_')) return;
          const g = m.geometry;
          const isSails = m.name.endsWith('_Sails');
          const pos = readAttr(g.attributes.position, 3);
          const nor = readAttr(g.attributes.normal, 3);
          if (!isSails) {
            // 一般元件的節點在原點；保險起見套用節點變換（葉片保留本地座標，樞軸＝輪轂）
            const mw = m.matrixWorld;
            const nm = new THREE.Matrix3().getNormalMatrix(mw);
            const v = new THREE.Vector3();
            for (let i = 0; i < pos.length; i += 3) {
              v.fromArray(pos, i).applyMatrix4(mw).toArray(pos, i);
              v.fromArray(nor, i).applyMatrix3(nm).normalize().toArray(nor, i);
            }
          }
          const index = g.index
            ? Uint32Array.from(g.index.array as ArrayLike<number>)
            : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
          kit.set(m.name, { pos, nor, uv: readAttr(g.attributes.uv, 2), index, userData: m.userData });
          if (!material) material = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        });
        gltf.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) m.geometry.dispose();
        });
        if (!material) return;
        disposables.push(material);
        applyEmissive();
        build(kit);
      })
      .catch((err) => console.warn('[themeIslands] 主題島套件載入失敗：', err));
  };

  const _rot = new THREE.Matrix4();
  const _mat = new THREE.Matrix4();
  return {
    group,
    update: (cam, elapsed) => {
      if (!islands.length) return;
      if (!loading) {
        if (islands.some((i) => Math.hypot(cam.x - i.x, cam.z - i.z) < LOAD_DISTANCE_M)) load();
        return;
      }
      for (const { root, island, sails } of perIsland.values()) {
        const show = Math.hypot(cam.x - island.x, cam.z - island.z) < SHOW_DISTANCE_M;
        root.visible = show;
        if (!show) continue;
        for (const s of sails) {
          for (let i = 0; i < s.base.length; i++) {
            _rot.makeRotationZ(elapsed * s.speed + s.phase[i]);
            s.mesh.setMatrixAt(i, _mat.multiplyMatrices(s.base[i], _rot));
          }
          s.mesh.instanceMatrix.needsUpdate = true;
        }
      }
    },
    setTimeOfDay: (mode) => {
      timeOfDay = mode;
      applyEmissive();
    },
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
    },
  };
}
