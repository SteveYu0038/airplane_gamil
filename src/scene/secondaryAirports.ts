import * as THREE from 'three';
import { createGltfLoader } from './loaders/gltf';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getAirports, type WorldAirport } from '../sim/terrainData';
import { createRunwayColorMap, type ProceduralTexturePack } from './proceduralTextures';
import { airportDesignators } from '../nav/core';

/**
 * 松山、花蓮、金門機場（階段 1 簡化版）：跑道、平行滑行道、停機坪、航廈、塔台與跑道邊燈。
 * 位置、航向、長寬取自 world_layout（getAirports），主機場由 terrainMesh.ts 既有程式建立。
 * 高精細機場模型於後續階段以 Blender 資產替換，物件名稱沿用 Collider_APT_<機場代碼>_<物件> 規則。
 */
export interface SecondaryAirportsBundle {
  group: THREE.Group;
  update: (elapsedTime: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

export function buildSecondaryAirports(
  textures: ProceduralTexturePack,
  /** 機場套件載入後的回呼（主機場場站與停放客機由 mainAirport.ts 取用） */
  onKitLoaded?: (kit: THREE.Object3D) => void
): SecondaryAirportsBundle {
  const group = new THREE.Group();
  group.name = 'SecondaryAirports';
  const disposables: Array<{ dispose: () => void }> = [];

  const runwayMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.runwayColorMap,
    bumpMap: textures.runwayBumpMap,
    bumpScale: 0.07,
    roughness: 0.84,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const taxiMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.taxiwayColorMap,
    roughness: 0.88,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x5c646d,
    roughness: 0.92,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const shoulderMat = new THREE.MeshStandardMaterial({
    color: 0x4a5058,
    roughness: 0.95,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xd7d3cc, roughness: 0.85 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x6f8fa8,
    roughness: 0.12,
    metalness: 0.3,
    emissive: 0xffc27a,
    emissiveIntensity: 0.06,
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xb9c0c8, roughness: 0.5, metalness: 0.5 });
  const lightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.5,
  });
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.6 });
  disposables.push(runwayMat, taxiMat, apronMat, shoulderMat, concreteMat, glassMat, roofMat, lightMat, beaconMat);

  const plane = (w: number, l: number) => {
    const g = new THREE.PlaneGeometry(w, l);
    g.rotateX(-Math.PI / 2);
    disposables.push(g);
    return g;
  };
  const box = (w: number, h: number, d: number) => {
    const g = new THREE.BoxGeometry(w, h, d);
    disposables.push(g);
    return g;
  };

  const lightGeo = new THREE.SphereGeometry(0.35, 6, 6);
  disposables.push(lightGeo);

  const build = (a: WorldAirport) => {
    const ap = new THREE.Group();
    ap.name = `Airport_${a.id}`;
    ap.position.set(a.x, a.elevation_m + 0.06, a.z);
    ap.rotation.y = -(a.heading_deg * Math.PI) / 180; // 本地 -Z = 跑道航向
    const L = a.length_m;
    const W = a.width_m;
    // 平行滑行道、停機坪、航廈所在側：1 = 航向右側（預設）、-1 = 左側（例如金門在跑道北側）
    const side = a.taxiway_side ?? 1;
    const taxiOff = a.taxiway_offset_m ?? W / 2 + 95;

    const shoulder = new THREE.Mesh(plane(W + 16, L + 60), shoulderMat);
    shoulder.position.y = -0.03;
    // D3：各機場依自身長寬與跑道編號產生標線貼圖（不再共用主機場 36／18）
    const rwMap = createRunwayColorMap(L, W, airportDesignators(a), textures.runwayColorMap.anisotropy);
    const rwMat = runwayMat.clone();
    rwMat.map = rwMap;
    disposables.push(rwMap, rwMat);
    const runway = new THREE.Mesh(plane(W, L), rwMat);
    const taxi = new THREE.Mesh(plane(23, L - 120), taxiMat);
    taxi.position.set(side * taxiOff, -0.01, 0);
    const apron = new THREE.Mesh(plane(180, Math.min(700, L * 0.3)), apronMat);
    apron.position.set(side * (W / 2 + 205), -0.02, L * 0.12);
    [shoulder, runway, taxi, apron].forEach((m) => {
      m.receiveShadow = true;
      ap.add(m);
    });
    // 滑行道連接道
    for (let d = -L / 2 + 150; d <= L / 2 - 150; d += 520) {
      const link = new THREE.Mesh(plane(taxiOff - W / 2, 22), apronMat);
      link.position.set(side * (W / 2 + (taxiOff - W / 2) / 2), -0.015, d);
      ap.add(link);
    }

    // 航廈與塔台
    const termLen = Math.min(420, L * 0.2);
    const terminal = new THREE.Group();
    terminal.name = `Collider_APT_${a.id}_Terminal`;
    const base = new THREE.Mesh(box(46, 14, termLen), concreteMat);
    base.position.y = 7;
    const glass = new THREE.Mesh(box(1.2, 10, termLen - 10), glassMat);
    glass.position.set(-23.4 * side, 7.5, 0);
    const roof = new THREE.Mesh(box(56, 2.2, termLen + 16), roofMat);
    roof.position.y = 15.2;
    terminal.add(base, glass, roof);
    terminal.position.set(side * (W / 2 + 325), 0, L * 0.12);
    terminal.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    ap.add(terminal);

    const tower = new THREE.Group();
    tower.name = `Collider_APT_${a.id}_Tower`;
    const shaftGeo = new THREE.CylinderGeometry(3.2, 4.2, 38, 12);
    const cabGeo = new THREE.CylinderGeometry(7.2, 6.0, 6, 12);
    const capGeo = new THREE.CylinderGeometry(7.6, 7.6, 1.2, 12);
    const beaconGeo = new THREE.SphereGeometry(0.8, 8, 8);
    disposables.push(shaftGeo, cabGeo, capGeo, beaconGeo);
    const shaft = new THREE.Mesh(shaftGeo, concreteMat);
    shaft.position.y = 19;
    const cab = new THREE.Mesh(cabGeo, glassMat);
    cab.position.y = 41;
    const cap = new THREE.Mesh(capGeo, roofMat);
    cap.position.y = 44.6;
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.y = 46;
    tower.add(shaft, cab, cap, beacon);
    tower.position.set(side * (W / 2 + 300), 0, -L * 0.08);
    ap.add(tower);

    // 跑道燈與 PAPI 由 airportLights.ts 統一建立
    group.add(ap);
    placeholders.push({ a, ap, terminal, tower, apron, side, termX: side * (W / 2 + 325), termZ: L * 0.12, termLen, towerX: side * (W / 2 + 300), towerZ: -L * 0.08 });
  };
  const placeholders: Array<{
    a: WorldAirport;
    ap: THREE.Group;
    terminal: THREE.Group;
    tower: THREE.Group;
    apron: THREE.Mesh;
    side: number;
    termX: number;
    termZ: number;
    termLen: number;
    towerX: number;
    towerZ: number;
  }> = [];

  getAirports()
    .filter((a) => a.id !== 'main')
    .forEach(build);

  // 高精細機場套件（物件/機場套件 v01）：載入後取代簡化的航廈與塔台，並加上空橋與棚廠
  const kitEmissive: THREE.MeshStandardMaterial[] = [];
  let timeOfDay: 'day' | 'dusk' = 'day';
  const applyKitEmissive = () => kitEmissive.forEach((m) => (m.emissiveIntensity = timeOfDay === 'day' ? 0 : 1.0));
  createGltfLoader()
    .loadAsync('/models/airport_kit.glb')
    .then((gltf) => {
      const get = (n: string) => gltf.scene.getObjectByName(n) as THREE.Object3D | undefined;
      const termL = get('APT_Terminal_L');
      const termS = get('APT_Terminal_S');
      const bridge = get('APT_JetBridge');
      const towerKit = get('APT_Tower');
      const hangar = get('APT_Hangar');
      if (!termL || !termS || !bridge || !towerKit || !hangar) return;
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = true;
        m.receiveShadow = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mm) => {
          const sm = mm as THREE.MeshStandardMaterial;
          if (sm.emissiveMap) kitEmissive.push(sm);
          disposables.push(sm);
        });
        disposables.push(m.geometry);
      });
      const place = (src: THREE.Object3D, parent: THREE.Group, name: string, x: number, z: number, rotY = 0) => {
        const o = src.clone(true);
        o.name = name;
        o.position.set(x, 0, z);
        o.rotation.set(0, rotY, 0);
        parent.add(o);
        return o;
      };
      for (const p of placeholders) {
        // 套件零件先放進暫存群組，最後依材質合併（Q2：松山場站 79 → 16 次繪製呼叫）
        const kitGroup = new THREE.Group();
        kitGroup.name = `APT_${p.a.id}_Kit`;
        // 依實際配置的場站（OSM，原點＝跑道中點、本地 −Z＝航向）：取代簡化航廈、塔台與停機坪
        const site = get(`APT_Site_${p.a.id}`);
        if (site) {
          p.ap.remove(p.terminal);
          p.ap.remove(p.tower);
          p.apron.visible = false;
          place(site, kitGroup, `APT_Site_${p.a.id}`, 0, 0);
          p.ap.add(mergeByMaterial(kitGroup, disposables));
          continue;
        }
        const big = p.a.id === 'songshan' || p.a.id === 'kaohsiung';
        const tLen = big ? 300 : 160;
        p.ap.remove(p.terminal);
        p.ap.remove(p.tower);
        // 套件空側朝本地 −X；航廈在左側（side = −1）時整組轉 180°
        const rot = p.side < 0 ? Math.PI : 0;
        const tx = p.termX + 10 * p.side;
        place(big ? termL : termS, kitGroup, `Collider_APT_${p.a.id}_Terminal`, tx, p.termZ, rot);
        // 空橋：沿航廈空側等距排列，伸向停機坪
        const gates = big ? 6 : 3;
        for (let g = 0; g < gates; g++) {
          const zz = p.termZ - tLen / 2 + (tLen / (gates + 1)) * (g + 1);
          place(bridge, kitGroup, `APT_${p.a.id}_JetBridge_${g + 1}`, tx - 31 * p.side, zz, rot);
        }
        place(towerKit, kitGroup, `Collider_APT_${p.a.id}_Tower`, p.towerX, p.towerZ, rot);
        place(hangar, kitGroup, `Collider_APT_${p.a.id}_Hangar`, tx, p.termZ + tLen / 2 + 120, rot);
        p.ap.add(mergeByMaterial(kitGroup, disposables));
      }
      onKitLoaded?.(gltf.scene);
      applyKitEmissive();
    })
    .catch((err) => console.warn('[secondaryAirports] 機場套件載入失敗，保留簡化模型：', err));

  return {
    group,
    update: (t: number) => {
      beaconMat.emissiveIntensity = 1.0 + Math.max(0, Math.sin(t * 3.0)) * 2.0;
    },
    setTimeOfDay: (mode) => {
      timeOfDay = mode;
      applyKitEmissive();
      lightMat.emissiveIntensity = mode === 'day' ? 1.5 : 3.6;
      glassMat.emissiveIntensity = mode === 'day' ? 0.06 : 1.1;
    },
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/**
 * 依材質合併靜態網格（Q2）：同一材質、同一組頂點屬性的網格合併成一個，降低繪製呼叫。
 * 座標以 root 為基準（root 本身不可有父物件變換）；回傳新群組，原網格不再使用。
 */
export function mergeByMaterial(root: THREE.Object3D, disposables: Array<{ dispose: () => void }>): THREE.Group {
  const out = new THREE.Group();
  out.name = root.name;
  root.updateMatrixWorld(true);
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  const keep: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (Array.isArray(m.material) || (m as THREE.Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh) {
      keep.push(m);
      return;
    }
    const g = m.geometry.clone();
    // Meshopt 壓縮後的法向量為交錯屬性：先拆成一般屬性才能合併
    for (const [name, at] of Object.entries(g.attributes)) {
      const il = at as THREE.InterleavedBufferAttribute;
      if (il.isInterleavedBufferAttribute) g.setAttribute(name, il.clone());
    }
    g.applyMatrix4(m.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    const attrs = Object.keys(g.attributes)
      .sort()
      .map((n) => {
        const at = g.attributes[n] as THREE.BufferAttribute;
        return `${n}:${at.array.constructor.name}:${at.normalized ? 1 : 0}:${at.itemSize}`;
      })
      .join(',');
    const key = `${m.material.uuid}|${g.index ? 'i' : 'n'}|${attrs}`;
    let b = buckets.get(key);
    if (!b) {
      b = { mat: m.material, geos: [] };
      buckets.set(key, b);
    }
    b.geos.push(g);
  });
  for (const { mat, geos } of buckets.values()) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    merged.computeBoundingSphere();
    disposables.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `${root.name}_${mat.name || 'mat'}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  for (const k of keep) {
    const c = k.clone();
    k.matrixWorld.decompose(c.position, c.quaternion, c.scale);
    out.add(c);
  }
  return out;
}
