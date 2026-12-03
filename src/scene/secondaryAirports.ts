import * as THREE from 'three';
import { getAirports, type WorldAirport } from '../sim/terrainData';
import type { ProceduralTexturePack } from './proceduralTextures';

/**
 * 松山、花蓮機場（階段 1 簡化版）：跑道、平行滑行道、停機坪、航廈、塔台與跑道邊燈。
 * 位置、航向、長寬取自 world_layout（getAirports），主機場由 terrainMesh.ts 既有程式建立。
 * 高精細機場模型於後續階段以 Blender 資產替換，物件名稱沿用 Collider_APT_<機場代碼>_<物件> 規則。
 */
export interface SecondaryAirportsBundle {
  group: THREE.Group;
  update: (elapsedTime: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

export function buildSecondaryAirports(textures: ProceduralTexturePack): SecondaryAirportsBundle {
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

    const shoulder = new THREE.Mesh(plane(W + 16, L + 60), shoulderMat);
    shoulder.position.y = -0.03;
    const runway = new THREE.Mesh(plane(W, L), runwayMat);
    const taxi = new THREE.Mesh(plane(23, L - 120), taxiMat);
    taxi.position.set(W / 2 + 95, -0.01, 0);
    const apron = new THREE.Mesh(plane(180, Math.min(700, L * 0.3)), apronMat);
    apron.position.set(W / 2 + 205, -0.02, L * 0.12);
    [shoulder, runway, taxi, apron].forEach((m) => {
      m.receiveShadow = true;
      ap.add(m);
    });
    // 滑行道連接道
    for (let d = -L / 2 + 150; d <= L / 2 - 150; d += 520) {
      const link = new THREE.Mesh(plane(95, 22), apronMat);
      link.position.set(W / 2 + 47, -0.015, d);
      ap.add(link);
    }

    // 航廈與塔台
    const termLen = Math.min(420, L * 0.2);
    const terminal = new THREE.Group();
    terminal.name = `Collider_APT_${a.id}_Terminal`;
    const base = new THREE.Mesh(box(46, 14, termLen), concreteMat);
    base.position.y = 7;
    const glass = new THREE.Mesh(box(1.2, 10, termLen - 10), glassMat);
    glass.position.set(-23.4, 7.5, 0);
    const roof = new THREE.Mesh(box(56, 2.2, termLen + 16), roofMat);
    roof.position.y = 15.2;
    terminal.add(base, glass, roof);
    terminal.position.set(W / 2 + 325, 0, L * 0.12);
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
    tower.position.set(W / 2 + 300, 0, -L * 0.08);
    ap.add(tower);

    // 跑道邊燈（每 60 m）
    const pts: THREE.Vector3[] = [];
    for (let d = -L / 2; d <= L / 2; d += 60) {
      pts.push(new THREE.Vector3(-W / 2 - 1.5, 0.5, d), new THREE.Vector3(W / 2 + 1.5, 0.5, d));
    }
    const inst = new THREE.InstancedMesh(lightGeo, lightMat, pts.length);
    const m = new THREE.Matrix4();
    pts.forEach((p, i) => inst.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    ap.add(inst);

    group.add(ap);
  };

  getAirports()
    .filter((a) => a.id !== 'main')
    .forEach(build);

  return {
    group,
    update: (t: number) => {
      beaconMat.emissiveIntensity = 1.0 + Math.max(0, Math.sin(t * 3.0)) * 2.0;
    },
    setTimeOfDay: (mode) => {
      lightMat.emissiveIntensity = mode === 'day' ? 1.5 : 3.6;
      glassMat.emissiveIntensity = mode === 'day' ? 0.06 : 1.1;
    },
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}
