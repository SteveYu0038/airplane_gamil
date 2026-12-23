import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LANDCOVER, getWorldLayout, isInLandmarkSite, loadTilesAround, sampleLandcover, sampleTerrainHeight, type WorldLandmark } from '../sim/terrainData';

/**
 * 需要依地形現場產生的中南部地標（世界地圖計畫 W2）：高雄港貨櫃碼頭、日月潭湖面、鵝鑾鼻燈塔光束。
 * 建築本體（高雄 85 大樓、鵝鑾鼻燈塔等）自世界資料 v10 起改用精細模型，見 landmarks/landmarkSystem.ts。
 * - 地標在台灣本島分塊範圍內，啟動時分塊尚未載入；相機接近（45 km 內）時先載入周邊分塊，再依精確地形建立。
 * - 每個地標 1～4 次繪製呼叫；同類零件以 InstancedMesh 合併。
 */
export interface SouthLandmarksBundle {
  group: THREE.Group;
  update: (cam: THREE.Vector3, elapsed: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

/** 相機水平距離小於此值時才載入分塊並建立地標 */
const BUILD_DISTANCE_M = 45000;

export function buildSouthLandmarks(): SouthLandmarksBundle {
  const group = new THREE.Group();
  group.name = 'SouthLandmarks';
  const disposables: Array<{ dispose: () => void }> = [];
  const layout = getWorldLayout();
  let disposed = false;
  let night = false;
  const nightMats: Array<{ mat: THREE.MeshStandardMaterial; day: number; dusk: number }> = [];
  const nightOnly: THREE.Object3D[] = [];
  let beam: THREE.Object3D | null = null;

  const std = (p: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial(p);
    disposables.push(m);
    return m;
  };
  const geo = <T extends THREE.BufferGeometry>(g: T) => {
    disposables.push(g);
    return g;
  };
  const unitBox = geo(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0));
  const dummy = new THREE.Object3D();
  const boxMatrix = (x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  };
  const instanced = (name: string, g: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[]) => {
    const m = new THREE.InstancedMesh(g, mat, mats.length);
    m.name = name;
    mats.forEach((mm, i) => m.setMatrixAt(i, mm));
    colors?.forEach((c, i) => m.setColorAt(i, c));
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  // ---------------------------------------------------------------------------
  // 鵝鑾鼻燈塔的旋轉光束：兩支細長圓錐，只在黃昏、夜間顯示（塔身模型在 landmarks_south.glb）
  // ---------------------------------------------------------------------------
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff1c4,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  disposables.push(beamMat);
  const buildLighthouseBeam = (l: WorldLandmark) => {
    const b = new THREE.Group();
    b.name = 'LM_Lighthouse_Beam';
    // 燈籠室中心離地 19.4 m（build_landmarks_south.py 的 eluanbi）
    b.position.set(l.x, (l.model?.pad_m ?? sampleTerrainHeight(l.x, l.z)) + 19.4, l.z);
    for (const dir of [1, -1]) {
      const cone = new THREE.Mesh(geo(new THREE.ConeGeometry(28, 900, 12, 1, true).translate(0, -450, 0).rotateZ((dir * Math.PI) / 2)), beamMat);
      cone.frustumCulled = false;
      b.add(cone);
    }
    b.visible = night;
    nightOnly.push(b);
    beam = b;
    return b;
  };

  // ---------------------------------------------------------------------------
  // 高雄港貨櫃碼頭：沿岸邊（陸地緊鄰海面）排列岸肩起重機，碼頭後方堆放貨櫃
  // ---------------------------------------------------------------------------
  const craneMat = std({ color: 0xffffff, roughness: 0.55, metalness: 0.4 });
  const boxMat = std({ color: 0xffffff, roughness: 0.75, metalness: 0.2 });
  const craneLightMat = std({ color: 0xfff3d6, roughness: 0.4, emissive: 0xffe2ad, emissiveIntensity: 0.05 });
  nightMats.push({ mat: craneLightMat, day: 0.05, dusk: 3 });
  /** 由方塊與斜桿合併成一座岸肩起重機（本地 −Z 朝海、Y 向上、原點在軌道中央地面） */
  const beams = (list: Array<{ a: [number, number, number]; b: [number, number, number]; w: number; h?: number }>) => {
    const up = new THREE.Vector3(0, 1, 0);
    const gs = list.map(({ a, b, w, h = w }) => {
      const p = new THREE.Vector3(...a);
      const q = new THREE.Vector3(...b);
      const d = q.clone().sub(p);
      const g = new THREE.BoxGeometry(w, h, d.length());
      const m = new THREE.Matrix4().lookAt(q, p, Math.abs(d.y) > 0.99 * d.length() ? new THREE.Vector3(0, 0, 1) : up);
      return g.applyMatrix4(m).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    });
    const out = geo(mergeGeometries(gs));
    gs.forEach((g) => g.dispose());
    return out;
  };
  // 尺寸取大型貨櫃起重機的一般規格（需驗證）：軌距 30 m、腳架寬 18 m、大梁離地 44 m、外伸 58 m、後伸 20 m、塔頂 74 m
  const RAIL = 15;
  const LEG = 9;
  const GIRDER = 44;
  const OUT = -RAIL - 58;
  const BACK = RAIL + 20;
  const APEX = 74;
  const craneFrame = () => {
    const l: Parameters<typeof beams>[0] = [];
    for (const x of [-LEG, LEG]) {
      l.push({ a: [x, 1.6, -RAIL], b: [x, GIRDER, -RAIL], w: 1.6, h: 2 }, { a: [x, 1.6, RAIL], b: [x, GIRDER, RAIL], w: 1.6, h: 2 });
      l.push({ a: [x, 15, -RAIL], b: [x, 15, RAIL], w: 1.3, h: 1.8 }, { a: [x, GIRDER, -RAIL], b: [x, GIRDER, RAIL], w: 1.3, h: 1.8 });
      l.push({ a: [x, 15, RAIL], b: [x, GIRDER, -RAIL], w: 0.9 });
      // 海側塔架：由海側腳頂收到塔頂
      l.push({ a: [x, GIRDER, -RAIL], b: [x * 0.35, APEX, -RAIL + 3], w: 1.2 }, { a: [x * 0.35, APEX, -RAIL + 3], b: [x, GIRDER, RAIL], w: 0.8 });
    }
    for (const z of [-RAIL, RAIL]) {
      l.push({ a: [-LEG - 4, 1.6, z], b: [LEG + 4, 1.6, z], w: 1.6, h: 1.8 }, { a: [-LEG, 15, z], b: [LEG, 15, z], w: 1.3, h: 1.6 }, { a: [-LEG, GIRDER, z], b: [LEG, GIRDER, z], w: 1.5, h: 2 });
      for (const x of [-LEG - 2.5, LEG + 2.5]) l.push({ a: [x - 2.5, 0.5, z], b: [x + 2.5, 0.5, z], w: 1, h: 1 });
    }
    l.push({ a: [-3.6, APEX, -RAIL + 3], b: [3.6, APEX, -RAIL + 3], w: 1.3 });
    // 雙箱梁大梁與橫隔、前後拉桿
    for (const x of [-3, 3]) {
      l.push({ a: [x, GIRDER + 2, BACK], b: [x, GIRDER + 2, OUT], w: 1.1, h: 2.2 });
      for (const z of [OUT + 4, OUT + 30]) l.push({ a: [x, APEX, -RAIL + 3], b: [x, GIRDER + 3, z], w: 0.45 });
      l.push({ a: [x, APEX, -RAIL + 3], b: [x, GIRDER + 3, BACK - 2], w: 0.45 });
    }
    for (let z = OUT; z <= BACK + 0.1; z += 13.3) l.push({ a: [-3, GIRDER + 2, z], b: [3, GIRDER + 2, z], w: 0.7, h: 1.4 });
    return beams(l);
  };
  /** 白色附件：機房、駕駛室、小車、吊具與鋼索 */
  const craneExtras = () =>
    beams([
      { a: [0, GIRDER + 6.2, RAIL - 6], b: [0, GIRDER + 6.2, BACK - 4], w: 8, h: 6 },
      { a: [0, GIRDER + 0.2, OUT + 24], b: [0, GIRDER + 0.2, OUT + 30], w: 5, h: 1.4 },
      { a: [2.6, GIRDER - 2.4, OUT + 31], b: [2.6, GIRDER - 2.4, OUT + 34], w: 2.4, h: 2.8 },
      { a: [0, 21, OUT + 21], b: [0, 21, OUT + 33.2], w: 2.4, h: 0.7 },
      ...[-1, 1].flatMap((x) => [OUT + 25, OUT + 29].map((z) => ({ a: [x, 21, z] as [number, number, number], b: [x, GIRDER, z] as [number, number, number], w: 0.12 }))),
      ...[-RAIL + 6, 0, RAIL - 6].map((z) => ({ a: [LEG + 1.2, 15 + ((z + RAIL) / (2 * RAIL)) * 4, z - 3] as [number, number, number], b: [LEG + 1.2, 17 + ((z + RAIL) / (2 * RAIL)) * 4, z + 3] as [number, number, number], w: 1, h: 0.2 })),
    ]);
  /** 投光燈：大梁下緣與橫梁，夜間發亮 */
  const craneLamps = () => beams([-1, 1].flatMap((x) => [OUT + 8, OUT + 26, OUT + 44, -RAIL, 0, RAIL].map((z) => ({ a: [x * 3, GIRDER + 0.7, z - 0.7] as [number, number, number], b: [x * 3, GIRDER + 0.7, z + 0.7] as [number, number, number], w: 0.9, h: 0.35 }))));
  const quayMat = std({ color: 0x9b9a94, roughness: 0.9 });
  /** 碼頭面最低標高（公尺，推估） */
  const QUAY_TOP_M = 2.2;
  const buildPort = (l: WorldLandmark) => {
    const g = new THREE.Group();
    g.name = 'Landmark_kaohsiung_port';
    // 找船席：岸線陸地點，朝某方向 50～90 m 為海、背後 60 m 為平緩陸地。
    // 只取港區南側（北側岸邊是展覽館與流行音樂中心），並避開跑道延伸線兩側 650 m 的障礙物限制範圍（起重機高 74 m）。
    const sites: Array<{ x: number; z: number; yaw: number; top: number }> = [];
    const dirs = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4);
    const sea = (x: number, z: number) => sampleLandcover(x, z) === LANDCOVER.sea;
    const nearRunway = (x: number, z: number) =>
      (layout?.airports ?? []).some((a) => {
        const h = (a.heading_deg * Math.PI) / 180;
        const along = (x - a.x) * Math.sin(h) - (z - a.z) * Math.cos(h);
        const across = (x - a.x) * Math.cos(h) + (z - a.z) * Math.sin(h);
        return Math.abs(along) < a.length_m / 2 + 3000 && Math.abs(across) < 650;
      });
    for (let r = 0; r <= 3600 && sites.length < 14; r += 40) {
      const steps = Math.max(1, Math.round((2 * Math.PI * r) / 40));
      for (let s = 0; s < steps && sites.length < 14; s++) {
        const a = (s / steps) * Math.PI * 2;
        const x = l.x + Math.cos(a) * r;
        const z = l.z + Math.sin(a) * r;
        if (z < l.z - 200 || sea(x, z) || nearRunway(x, z) || isInLandmarkSite(x, z, 120)) continue;
        if (sites.some((p) => Math.hypot(p.x - x, p.z - z) < 96)) continue;
        const h = sampleTerrainHeight(x, z);
        if (h < 0 || h > 6) continue;
        for (const d of dirs) {
          const at = (q: number): [number, number] => [x + Math.sin(d) * q, z - Math.cos(d) * q];
          if (![50, 90].every((q) => sea(...at(q)))) continue;
          const back = [-25, -60].map((q) => (sea(...at(q)) ? Infinity : sampleTerrainHeight(...at(q))));
          if (Math.max(...back) > 7) continue;
          sites.push({ x, z, yaw: -d, top: Math.max(QUAY_TOP_M, h, ...back) + 0.2 }); // 本地 −Z 指向海
          break;
        }
      }
    }
    const cranes: THREE.Matrix4[] = [];
    const craneColors: THREE.Color[] = [];
    const quays: THREE.Matrix4[] = [];
    // 塗裝色分兩組，依碼頭位置交替
    const paint = [new THREE.Color(0xb8392d), new THREE.Color(0x2f5f8f)];
    const containers: THREE.Matrix4[] = [];
    const containerColors: THREE.Color[] = [];
    const palette = [0xb03a2e, 0x1f618d, 0x117a65, 0xd4ac0d, 0x7b7d7d, 0xca6f1e, 0x5b2c6f].map((c) => new THREE.Color(c));
    let seed = 85;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (const p of sites) {
      const base = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.top, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw), new THREE.Vector3(1, 1, 1));
      cranes.push(base);
      // 船席：混凝土岸壁與後線場地，向下伸到海床附近，蓋住岸坡
      quays.push(new THREE.Matrix4().multiplyMatrices(base, boxMatrix(0, -9, 18, 96, 9, 84)));
      craneColors.push(paint[Math.floor(cranes.length / 4) % 2]);
      // 後方貨櫃堆（12.2 × 2.6 m，1～4 層）
      for (let row = 0; row < 3; row++) {
        for (let col = -3; col <= 3; col++) {
          const tiers = 1 + Math.floor(rand() * 4);
          for (let t = 0; t < tiers; t++) {
            const local = boxMatrix(col * 13.5, t * 2.6, 45 + row * 3.2, 12.2, 2.6, 2.5);
            containers.push(new THREE.Matrix4().multiplyMatrices(base, local));
            containerColors.push(palette[Math.floor(rand() * palette.length)]);
          }
        }
      }
    }
    if (cranes.length) {
      g.add(instanced('LM_Port_Cranes', craneFrame(), craneMat, cranes, craneColors));
      g.add(instanced('LM_Port_CraneExtras', craneExtras(), boxMat, cranes));
      g.add(instanced('LM_Port_Quays', unitBox, quayMat, quays));
      g.add(instanced('LM_Port_CraneLights', craneLamps(), craneLightMat, cranes));
    }
    if (containers.length) g.add(instanced('LM_Port_Containers', unitBox, boxMat, containers, containerColors));
    return g;
  };

  // ---------------------------------------------------------------------------
  // 日月潭：在湖泊半徑內，以 50 m 格把接近水面高度的範圍鋪成水面
  // ---------------------------------------------------------------------------
  const lakeMat = std({ color: 0x2d6e78, roughness: 0.12, metalness: 0.25, emissive: 0x000000 });
  const buildLake = (l: WorldLandmark) => {
    const level = l.water_level_m ?? l.ground_m;
    const R = l.water_radius_m ?? 3000;
    const SP = 50;
    const n = Math.ceil((2 * R) / SP);
    const x0 = l.x - R;
    const z0 = l.z - R;
    const wet = new Uint8Array((n + 1) * (n + 1));
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const x = x0 + j * SP;
        const z = z0 + i * SP;
        if (Math.hypot(x - l.x, z - l.z) > R) continue;
        if (Math.abs(sampleTerrainHeight(x, z) - level) < 0.8) wet[i * (n + 1) + j] = 1;
      }
    }
    const pos: number[] = [];
    const y = level + 0.35;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const k = i * (n + 1) + j;
        const c = wet[k] + wet[k + 1] + wet[k + n + 1] + wet[k + n + 2];
        if (c < 3) continue;
        // 一格 2 個三角形（向上）；岸邊 3 角濕的格子也鋪滿，避免鋸齒缺口
        const ax = x0 + j * SP - l.x;
        const az = z0 + i * SP - l.z;
        pos.push(ax, 0, az, ax, 0, az + SP, ax + SP, 0, az, ax + SP, 0, az, ax, 0, az + SP, ax + SP, 0, az + SP);
      }
    }
    const g = new THREE.Group();
    g.name = 'Landmark_sun_moon_lake';
    if (!pos.length) return g;
    const bg = geo(new THREE.BufferGeometry());
    bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    bg.computeVertexNormals();
    bg.computeBoundingSphere();
    const mesh = new THREE.Mesh(bg, lakeMat);
    mesh.name = 'LM_SunMoonLake_Water';
    mesh.receiveShadow = true;
    mesh.position.set(l.x, y, l.z);
    g.add(mesh);
    return g;
  };

  const builders: Record<string, (l: WorldLandmark) => THREE.Object3D> = {
    eluanbi_lighthouse: buildLighthouseBeam,
    kaohsiung_port: buildPort,
    sun_moon_lake: buildLake,
  };
  const pending = (layout?.landmarks ?? []).filter((l) => builders[l.id]);
  const started = new Set<string>();

  const applyNight = () => {
    for (const n of nightMats) n.mat.emissiveIntensity = night ? n.dusk : n.day;
    for (const o of nightOnly) o.visible = night;
  };

  return {
    group,
    update: (cam, elapsed) => {
      for (const l of pending) {
        if (started.has(l.id)) continue;
        if (Math.hypot(cam.x - l.x, cam.z - l.z) > BUILD_DISTANCE_M) continue;
        started.add(l.id);
        const radius = l.water_radius_m ?? 3200;
        void loadTilesAround(l.x, l.z, radius).then(() => {
          if (disposed) return;
          group.add(builders[l.id](l));
          applyNight();
        });
      }
      // 燈塔光束約每 10 秒一圈（實際閃光週期需驗證）
      if (beam && night) beam.rotation.y = elapsed * ((Math.PI * 2) / 10);
    },
    setTimeOfDay: (mode) => {
      night = mode !== 'day';
      applyNight();
    },
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
    },
  };
}
