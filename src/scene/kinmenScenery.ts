import * as THREE from 'three';
import { getWorldLayout, sampleTerrainHeight, type WorldBridge } from '../sim/terrainData';

/**
 * 離島區域景物（world_layout bridges）：
 * - 跨海大橋（金門大橋；v04 起含澎湖跨海大橋，style = girder 時為無橋塔的連續梁）：引橋墩柱、橋面、護欄、5 座橋塔與斜拉索（矮塔斜張外形為推估，需驗證）。
 * 每類物件一個 InstancedMesh。金門的防風林見 vegetation/windbreaks.ts。
 */
export interface KinmenSceneryBundle {
  group: THREE.Group;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

/** 橋面高度剖面（公尺，海平面起算）：兩端接地，往中央升到通航淨高（推估值，需驗證） */
export function bridgeDeckHeight(b: WorldBridge, t: number): number {
  const L = Math.hypot(b.b.x - b.a.x, b.b.z - b.a.z);
  const ramp = Math.min(700, L * 0.2);
  const s = t * L;
  // 連續梁（澎湖跨海大橋）較低；矮塔斜張橋（金門大橋）需通航淨高（皆為推估值，需驗證）
  const crest = b.style === 'girder' ? 12 : 24;
  const ea = Math.max(b.a.ground_m, 0) + 6;
  const eb = Math.max(b.b.ground_m, 0) + 6;
  const ss = (x: number) => x * x * (3 - 2 * x);
  if (s < ramp) return ea + (crest - ea) * ss(s / ramp);
  if (s > L - ramp) return eb + (crest - eb) * ss((L - s) / ramp);
  return crest;
}

export function buildKinmenScenery(): KinmenSceneryBundle {
  const group = new THREE.Group();
  group.name = 'KinmenScenery';
  const disposables: Array<{ dispose: () => void }> = [];
  const layout = getWorldLayout();
  if (!layout) return { group, setTimeOfDay: () => {}, dispose: () => {} };

  const dummy = new THREE.Object3D();
  const _dir = new THREE.Vector3();
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  disposables.push(boxGeo);
  const concrete = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: 0.82 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x5d6168, roughness: 0.9 });
  const cableMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4, metalness: 0.6 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff1cf, emissive: 0xffd28a, emissiveIntensity: 0 });
  disposables.push(concrete, deckMat, cableMat, lampMat);

  const instanced = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => {
    if (!mats.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, mats.length);
    m.name = name;
    mats.forEach((mm, i) => m.setMatrixAt(i, mm));
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const boxAt = (x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, pitch = 0) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(pitch, yaw, 0, 'YXZ');
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  };

  // ---------------------------------------------------------------------------
  // 跨海大橋（離島區域的橋：金門大橋、澎湖跨海大橋；區域地形啟動時即整區載入）
  // ---------------------------------------------------------------------------
  const loadedRegions = new Set((layout.regions ?? []).map((r) => r.id));
  for (const b of layout.bridges ?? []) {
    if (!b.region || !loadedRegions.has(b.region)) continue;
    const dx = b.b.x - b.a.x;
    const dz = b.b.z - b.a.z;
    const L = Math.hypot(dx, dz);
    const ux = dx / L;
    const uz = dz / L;
    const yaw = Math.atan2(-ux, -uz); // 本地 −Z 對齊 a→b
    const W = b.deck_width_m;
    const decks: THREE.Matrix4[] = [];
    const rails: THREE.Matrix4[] = [];
    const piers: THREE.Matrix4[] = [];
    const towers: THREE.Matrix4[] = [];
    const cables: THREE.Matrix4[] = [];
    const lamps: THREE.Matrix4[] = [];
    // 橋面：每 40 m 一段（依剖面傾斜），兩側護欄
    const SEG = 40;
    const n = Math.ceil(L / SEG);
    for (let i = 0; i < n; i++) {
      const t0 = i / n;
      const t1 = (i + 1) / n;
      const y0 = bridgeDeckHeight(b, t0);
      const y1 = bridgeDeckHeight(b, t1);
      const seg = L / n;
      const cx = b.a.x + ux * (t0 + t1) * 0.5 * L;
      const cz = b.a.z + uz * (t0 + t1) * 0.5 * L;
      const pitch = Math.atan2(y1 - y0, seg);
      const yc = (y0 + y1) / 2;
      decks.push(boxAt(cx, yc - 1.1, cz, W, 2.2, Math.hypot(seg, y1 - y0) + 0.3, yaw, pitch));
      for (const sgn of [-1, 1]) {
        const ox = -uz * sgn * (W / 2 - 0.25);
        const oz = ux * sgn * (W / 2 - 0.25);
        rails.push(boxAt(cx + ox, yc + 0.55, cz + oz, 0.4, 1.1, seg + 0.3, yaw, pitch));
      }
    }
    // 墩柱：引橋每 70 m，主橋段（橋塔之間）每 200 m（跨距推估，需驗證）
    const towerSpan = b.tower_spacing_m;
    const mainLen = towerSpan * (b.towers + 1);
    const mainStart = (L - mainLen) / 2;
    const pierS: number[] = [];
    for (let s = 60; s < mainStart; s += 70) pierS.push(s);
    for (let k = 0; k <= b.towers + 1; k++) pierS.push(mainStart + k * towerSpan);
    for (let s = mainStart + mainLen + 70; s < L - 50; s += 70) pierS.push(s);
    const towerS = new Set<number>();
    for (let k = 1; k <= b.towers; k++) towerS.add(mainStart + k * towerSpan);
    for (const s of pierS) {
      const t = s / L;
      const x = b.a.x + ux * s;
      const z = b.a.z + uz * s;
      const top = bridgeDeckHeight(b, t) - 2.2;
      const base = Math.min(0, sampleTerrainHeight(x, z)) - 1;
      const h = top - base;
      if (h < 1) continue;
      const isTower = towerS.has(s);
      piers.push(boxAt(x, base + h / 2, z, isTower ? 9 : 5.5, h, isTower ? 6 : 3.2, yaw));
      piers.push(boxAt(x, top - 0.8, z, W + 1, 1.6, 3.6, yaw)); // 帽梁
      if (isTower) {
        // 矮塔：中央分隔帶上單柱，高出橋面 32 m；兩側各 6 束斜拉索沿橋軸展開
        const deck = top + 2.2;
        const TH = 32;
        towers.push(boxAt(x, deck + TH / 2, z, 2.6, TH, 4.2, yaw));
        for (const dir of [-1, 1]) {
          for (let c = 1; c <= 6; c++) {
            const anchor = dir * (14 + c * 12);
            const ax = x + ux * anchor;
            const az = z + uz * anchor;
            const ay = bridgeDeckHeight(b, (s + anchor) / L) + 0.3;
            const ty = deck + TH - 3 - c * 2.2;
            // 斜拉索：由橋面錨點指向塔頂的細長方塊
            _dir.set(x - ax, ty - ay, z - az);
            const len = _dir.length();
            _dir.normalize();
            dummy.position.set((x + ax) / 2, (ty + ay) / 2, (z + az) / 2);
            dummy.quaternion.setFromUnitVectors(_zAxis, _dir);
            dummy.scale.set(0.35, 0.35, len);
            dummy.updateMatrix();
            cables.push(dummy.matrix.clone());
          }
        }
      }
    }
    // 路燈：每 50 m 兩側交錯
    for (let s = 25; s < L; s += 50) {
      const t = s / L;
      const sgn = Math.round(s / 50) % 2 ? 1 : -1;
      const x = b.a.x + ux * s - uz * sgn * (W / 2 - 0.8);
      const z = b.a.z + uz * s + ux * sgn * (W / 2 - 0.8);
      const y = bridgeDeckHeight(b, t);
      lamps.push(boxAt(x, y + 5, z, 0.25, 10, 0.25, yaw));
      lamps.push(boxAt(x - uz * sgn * -1.2, y + 10, z + ux * sgn * -1.2, 0.5, 0.35, 2.6, yaw + Math.PI / 2));
    }
    instanced(`Bridge_${b.id}_Deck`, boxGeo, deckMat, decks);
    instanced(`Bridge_${b.id}_Rail`, boxGeo, concrete, rails);
    instanced(`Bridge_${b.id}_Piers`, boxGeo, concrete, piers);
    instanced(`Bridge_${b.id}_Towers`, boxGeo, concrete, towers);
    instanced(`Bridge_${b.id}_Cables`, boxGeo, cableMat, cables);
    instanced(`Bridge_${b.id}_Lamps`, boxGeo, lampMat, lamps);
  }

  return {
    group,
    setTimeOfDay: (mode) => {
      lampMat.emissiveIntensity = mode === 'day' ? 0 : 2.2;
    },
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}
