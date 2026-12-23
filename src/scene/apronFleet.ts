import * as THREE from 'three';
import { applyParkedLivery, createTitleAtlas, PARKED_LIVERIES, type AircraftDims } from './apronLivery';
import { GSE_KINDS, GSE_SMALL, planTurnaround, standRandom, type GseKind, type StandService } from './apronLayout';
import type { ParkedAircraft } from './airportSite';
import { toUniform } from './landmarks/landmarkSystem';
import { createGltfLoader } from './loaders/gltf';
import { applyFloodLight } from './night/windowLights';

/**
 * 停放客機與地勤設備（第五輪第二批）。
 *
 * - 客機三層：近景（窄體約 2.5 萬面、廣體約 4 萬面）、中景（約 5 千面）、遠景（機場套件的 APT_acft_N／W，約 900 面）。
 *   每型每層一個 InstancedMesh，相機移動 RELOD_M 以上才重新分配。
 * - 地勤設備兩層，全部放進一個 BatchedMesh（逐實例視錐剔除）。
 * - 兩個 GLB 於接近任一機場時才在背景下載，全部機場共用一份；下載前與下載失敗時沿用遠景模型。
 * - 距離以 qualityProfiles.airportDetailM 為基準，隨畫質縮放。
 */
export const FLEET_URLS = ['/models/parked_aircraft.glb', '/models/gse_kit.glb'] as const;

/** 各層最遠距離占 airportDetailM 的比例（高畫質 6,500 m → 客機近景 290 m、中景 2,275 m；地勤 195 m、1,820 m） */
export const FLEET_LOD = { aircraft: [0.045, 0.35], gse: [0.03, 0.28], small: 0.06 } as const;
const RELOD_M = 8;
/** 相機在此距離內的客機才畫進陰影圖（陰影圖只涵蓋玩家周邊，見 environmentRig.ts 的 SHADOW_BOUND_M） */
const SHADOW_M = 420;
const RETRY_S = 20;
const MAX_TRIES = 3;

/** 客機層級：0＝近景、1＝中景、2＝遠景 */
export function aircraftLevel(distance: number, detailM: number): 0 | 1 | 2 {
  return distance < detailM * FLEET_LOD.aircraft[0] ? 0 : distance < detailM * FLEET_LOD.aircraft[1] ? 1 : 2;
}

/** 地勤設備層級：0＝近景、1＝中景、−1＝不顯示 */
export function gseLevel(distance: number, detailM: number, small: boolean): 0 | 1 | -1 {
  if (distance < detailM * FLEET_LOD.gse[0]) return 0;
  return distance < detailM * (small ? FLEET_LOD.small : FLEET_LOD.gse[1]) ? 1 : -1;
}

type Kind = 'N' | 'W';

interface FleetAssets {
  aircraft: Record<Kind, { lods: [THREE.BufferGeometry, THREE.BufferGeometry]; material: THREE.MeshStandardMaterial }>;
  gse: Map<GseKind, [THREE.BufferGeometry, THREE.BufferGeometry]>;
  gseMaterial: THREE.MeshStandardMaterial;
}

// ---------------------------------------------------------------- 共用資產（全部機場一份，最後一個使用者釋放時清除）
const shared = {
  users: 0,
  generation: 0,
  state: 'idle' as 'idle' | 'loading' | 'ready' | 'failed',
  tries: 0,
  retryAt: 0,
  assets: null as FleetAssets | null,
  disposables: [] as Array<{ dispose: () => void }>,
};

function meshOf(root: THREE.Object3D, name: string): THREE.Mesh {
  const found: THREE.Mesh[] = [];
  root.getObjectByName(name)?.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh);
  });
  if (!found.length) throw new Error(`缺少節點 ${name}`);
  return found[0];
}

function buildAssets(acft: THREE.Object3D, gse: THREE.Object3D): FleetAssets {
  const keep = <T extends { dispose: () => void }>(x: T): T => (shared.disposables.push(x), x);
  const titles = keep(createTitleAtlas());
  const aircraft = {} as FleetAssets['aircraft'];
  for (const kind of ['N', 'W'] as const) {
    const lods = [0, 1].map((l) => meshOf(acft, `ACFT_${kind}_LOD${l}`));
    const material = keep(lods[0].material as THREE.MeshStandardMaterial);
    const dims = JSON.parse(String(acft.getObjectByName(`ACFT_${kind}_LOD0`)!.userData.dims)) as AircraftDims;
    material.side = THREE.FrontSide;
    material.shadowSide = THREE.DoubleSide;
    applyParkedLivery(material, dims, titles);
    for (const t of [material.map, material.normalMap, material.roughnessMap]) if (t) keep(t);
    aircraft[kind] = { lods: [keep(lods[0].geometry), keep(lods[1].geometry)], material };
  }
  const gseMap: FleetAssets['gse'] = new Map();
  for (const kind of GSE_KINDS) {
    const lods = [0, 1].map((l) => {
      const src = meshOf(gse, `GSE_${kind}_LOD${l}`).geometry;
      const geo = keep(toUniform(src, false));
      src.dispose();
      return geo;
    });
    gseMap.set(kind, [lods[0], lods[1]]);
  }
  const gseMaterial = keep(meshOf(gse, 'GSE_tug_LOD0').material as THREE.MeshStandardMaterial);
  for (const t of [gseMaterial.map, gseMaterial.roughnessMap]) if (t) keep(t);
  applyFloodLight(gseMaterial, 0.05);
  return { aircraft, gse: gseMap, gseMaterial };
}

function requestAssets(now: number): FleetAssets | null {
  if (shared.assets) return shared.assets;
  if (shared.state === 'loading' || shared.state === 'failed' || now < shared.retryAt) return null;
  shared.state = 'loading';
  shared.tries++;
  const generation = shared.generation;
  const loader = createGltfLoader();
  Promise.all(FLEET_URLS.map((u) => loader.loadAsync(u)))
    .then(([a, g]) => {
      if (generation !== shared.generation) return;
      shared.assets = buildAssets(a.scene, g.scene);
      shared.state = 'ready';
      document.body.dataset.apronfleet = 'ready'; // 供煙霧測試確認
    })
    .catch((err) => {
      if (generation !== shared.generation) return;
      console.warn('[apronFleet] 停放客機或地勤設備載入失敗，沿用遠景模型：', err);
      shared.state = shared.tries < MAX_TRIES ? 'idle' : 'failed';
      shared.retryAt = now + RETRY_S;
    });
  return null;
}

function releaseAssets(): void {
  if (--shared.users > 0) return;
  shared.disposables.forEach((d) => d.dispose());
  Object.assign(shared, { generation: shared.generation + 1, state: 'idle', tries: 0, retryAt: 0, assets: null, disposables: [] });
}

// ---------------------------------------------------------------- 單一機場
export interface ApronFleetOptions {
  id: string;
  /** 機場群組座標（+X＝航向右側、−Z＝航向）的容器 */
  group: THREE.Object3D;
  parked: readonly ParkedAircraft[];
  /** 每個機位的作業方式（場站 extras.service） */
  service: string;
  matrixOf: (p: ParkedAircraft, target: THREE.Matrix4) => THREE.Matrix4;
  /** 遠景模型（機場套件的 APT_acft_N／W）；依塗裝著色的材質名稱為 M_APT_AircraftTint */
  farModel: (kind: Kind) => THREE.Object3D | undefined;
}

export interface ApronFleet {
  /** camera＝機場群組座標；visible＝機場近景是否顯示 */
  update: (camera: THREE.Vector3, detailM: number, now: number) => void;
  getStats: () => { aircraft: [number, number, number]; gse: number; gseVisible: number; ready: boolean };
  dispose: () => void;
}

/** 地勤車輛車身色調：多數為白色，少數為淺藍、淺灰與米黃（虛構業者） */
const GSE_TINTS = [0xffffff, 0xffffff, 0xf4f1e6, 0xdfe6ea, 0xc3d6e6, 0xf2dfa6].map((h) => new THREE.Color(h));

export function createApronFleet(opts: ApronFleetOptions): ApronFleet {
  shared.users++;
  const disposables: Array<{ dispose: () => void }> = [];
  const matrices = opts.parked.map((p) => opts.matrixOf(p, new THREE.Matrix4()));
  const at = matrices.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
  // 以機身中段量距離，廣體機身長，避免站在機尾旁仍顯示中景
  opts.parked.forEach((p, i) => {
    const back = p.stand[3] === 'W' ? 33 : 18;
    at[i].add(new THREE.Vector3(0, 0, back).transformDirection(matrices[i]).multiplyScalar(back));
  });
  type Level = { mesh: THREE.InstancedMesh; livery?: THREE.InstancedBufferAttribute; tinted: boolean; shadows: number };
  const levels: Record<Kind, [Level[], Level[], Level[]]> = { N: [[], [], []], W: [[], [], []] };
  const counts: [number, number, number] = [0, 0, 0];
  const color = new THREE.Color();

  const addMesh = (kind: Kind, level: 0 | 1 | 2, geometry: THREE.BufferGeometry, material: THREE.Material, tinted: boolean, livery: boolean) => {
    const max = opts.parked.filter((p) => p.stand[3] === kind).length;
    if (!max) return;
    let geo = geometry;
    let attr: THREE.InstancedBufferAttribute | undefined;
    if (livery) {
      // 頂點資料共用，只有塗裝序號是各機場自己的
      geo = new THREE.BufferGeometry();
      geo.setIndex(geometry.getIndex());
      for (const n of ['position', 'normal', 'uv']) geo.setAttribute(n, geometry.getAttribute(n));
      attr = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
      geo.setAttribute('aLivery', attr);
    }
    const mesh = new THREE.InstancedMesh(geo, material, max);
    mesh.name = `APT_${opts.id}_Parked_${kind}_LOD${level}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.visible = false;
    if (tinted) mesh.setColorAt(0, color.setHex(0xffffff));
    opts.group.add(mesh);
    const entry: Level = { mesh, livery: attr, tinted, shadows: 0 };
    // 實例由近到遠排列：陰影只畫最近的幾架，省下遠處客機重複繪製的面數
    let drawn = 0;
    mesh.onBeforeShadow = () => {
      drawn = mesh.count;
      mesh.count = Math.min(drawn, entry.shadows);
    };
    mesh.onAfterShadow = () => {
      mesh.count = drawn;
    };
    levels[kind][level].push(entry);
    disposables.push(mesh);
  };
  for (const kind of ['N', 'W'] as const) {
    opts.farModel(kind)?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) addMesh(kind, 2, m.geometry, m.material as THREE.Material, (m.material as THREE.Material).name === 'M_APT_AircraftTint', false);
    });
  }

  // 地勤設備：資產就緒後才建立
  let batch: THREE.BatchedMesh | null = null;
  const gse: Array<{ kind: GseKind; pos: THREE.Vector3; level: number }> = [];
  const gseIds = new Map<GseKind, [number, number]>();
  let gseVisible = 0;
  const buildGse = (assets: FleetAssets) => {
    const items = opts.parked.flatMap((p) =>
      planTurnaround(p.stand, (opts.service[p.index] as StandService | undefined) ?? 'n', p.index).map((it) => ({ ...it, seed: p.index }))
    );
    if (!items.length) return;
    const kinds = [...new Set(items.map((i) => i.kind))];
    let verts = 0;
    let indices = 0;
    for (const k of kinds)
      for (const g of assets.gse.get(k)!) {
        verts += g.getAttribute('position').count;
        indices += g.getIndex()!.count;
      }
    batch = new THREE.BatchedMesh(items.length, verts, indices, assets.gseMaterial);
    batch.name = `APT_${opts.id}_GSE`;
    batch.sortObjects = false;
    batch.castShadow = true;
    batch.receiveShadow = true;
    for (const k of kinds) {
      const [a, b] = assets.gse.get(k)!;
      gseIds.set(k, [batch.addGeometry(a), batch.addGeometry(b)]);
    }
    const m4 = new THREE.Matrix4();
    items.forEach((it, i) => {
      const id = batch!.addInstance(gseIds.get(it.kind)![1]);
      batch!.setMatrixAt(id, m4.makeRotationY((-it.bearing * Math.PI) / 180).setPosition(it.cross, 0.1, -it.along));
      const pick = Math.floor(standRandom(it.seed * 61 + i * 7)() * GSE_TINTS.length);
      batch!.setColorAt(id, GSE_SMALL.has(it.kind) || it.kind === 'tug' || it.kind === 'van' ? GSE_TINTS[0] : GSE_TINTS[pick]);
      batch!.setVisibleAt(id, false);
      gse.push({ kind: it.kind, pos: new THREE.Vector3(it.cross, 0, -it.along), level: -1 });
    });
    batch.computeBoundingSphere();
    opts.group.add(batch);
    disposables.push(batch);
  };

  let ready = false;
  const last = new THREE.Vector3(Infinity, 0, 0);
  let lastDetail = 0;

  const assign = (camera: THREE.Vector3, detailM: number) => {
    counts.fill(0);
    const distances = at.map((p) => camera.distanceTo(p));
    const order = distances.map((_, i) => i).sort((a, b) => distances[a] - distances[b]);
    for (const kind of ['N', 'W'] as const) {
      const n = [0, 0, 0];
      const shadows = [0, 0, 0];
      for (const i of order) {
        const p = opts.parked[i];
        if (p.stand[3] !== kind) continue;
        const l = ready ? aircraftLevel(distances[i], detailM) : 2;
        for (const lv of levels[kind][l]) {
          lv.mesh.setMatrixAt(n[l], matrices[i]);
          if (lv.livery) lv.livery.setX(n[l], p.livery);
          if (lv.tinted) lv.mesh.setColorAt(n[l], color.setHex(PARKED_LIVERIES[p.livery].primary));
        }
        n[l]++;
        if (distances[i] < SHADOW_M) shadows[l]++;
        counts[l]++;
      }
      levels[kind].forEach((list, l) =>
        list.forEach((lv) => {
          lv.mesh.count = n[l];
          lv.mesh.visible = n[l] > 0;
          lv.shadows = shadows[l];
          lv.mesh.castShadow = shadows[l] > 0;
          if (!n[l]) return;
          lv.mesh.instanceMatrix.needsUpdate = true;
          if (lv.livery) lv.livery.needsUpdate = true;
          if (lv.mesh.instanceColor) lv.mesh.instanceColor.needsUpdate = true;
          lv.mesh.computeBoundingSphere();
        })
      );
    }
    if (!batch) return;
    gseVisible = 0;
    gse.forEach((g, id) => {
      const l = gseLevel(camera.distanceTo(g.pos), detailM, GSE_SMALL.has(g.kind));
      if (l >= 0) gseVisible++;
      if (l === g.level) return;
      if (l < 0) batch!.setVisibleAt(id, false);
      else {
        const [near, far] = gseIds.get(g.kind)!;
        batch!.setGeometryIdAt(id, l === 0 ? near : far);
        if (g.level < 0) batch!.setVisibleAt(id, true);
      }
      g.level = l;
    });
    batch.visible = gseVisible > 0;
  };

  return {
    update: (camera, detailM, now) => {
      if (!ready) {
        const assets = requestAssets(now);
        if (assets) {
          for (const kind of ['N', 'W'] as const) assets.aircraft[kind].lods.forEach((g, l) => addMesh(kind, l as 0 | 1, g, assets.aircraft[kind].material, false, true));
          buildGse(assets);
          ready = true;
          last.x = Infinity;
        }
      }
      if (detailM === lastDetail && camera.distanceToSquared(last) < RELOD_M * RELOD_M) return;
      last.copy(camera);
      lastDetail = detailM;
      assign(camera, detailM);
    },
    getStats: () => ({ aircraft: [...counts] as [number, number, number], gse: gse.length, gseVisible, ready }),
    dispose: () => {
      disposables.forEach((d) => d.dispose());
      releaseAssets();
    },
  };
}
