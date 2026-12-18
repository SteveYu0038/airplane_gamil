import * as THREE from 'three';
import { LANDCOVER, getWorldLayout, loadTilesAround, sampleLandcover, sampleTerrainHeight, type WorldLandmark } from '../sim/terrainData';

/**
 * 中南部地標（世界地圖計畫 W2）：高雄 85 大樓、鵝鑾鼻燈塔、高雄港貨櫃碼頭、日月潭湖面。
 * - 地標在台灣本島分塊範圍內，啟動時分塊尚未載入；相機接近（45 km 內）時先載入周邊分塊，再依精確地形建立。
 * - 外形為依公開照片印象的程序化簡化模型，尺寸取公開資料概略值（需驗證）；不使用受保護的設計細節。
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
  // 高雄 85 大樓：兩支塔腳在約 35 樓處合併，向上收成中央塔身與尖塔，總高約 347.5 m（公開資料概略值，需驗證）
  // ---------------------------------------------------------------------------
  const glassBlue = std({ color: 0x3b5568, roughness: 0.22, metalness: 0.6, emissive: 0xffd9a0, emissiveIntensity: 0 });
  nightMats.push({ mat: glassBlue, day: 0, dusk: 0.28 });
  const podiumMat = std({ color: 0xb8b2a8, roughness: 0.7, metalness: 0.1 });
  const spireMat = std({ color: 0xdfe4e8, roughness: 0.3, metalness: 0.8 });
  const build85 = (l: WorldLandmark) => {
    const g = new THREE.Group();
    g.name = 'Landmark_kaohsiung_85';
    g.position.set(l.x, sampleTerrainHeight(l.x, l.z) - 0.3, l.z);
    g.rotation.y = 0.35; // 主立面朝西南（港區方向，推估）
    const tower: THREE.Matrix4[] = [
      boxMatrix(-27, 0, 0, 26, 150, 46), // 西側塔腳
      boxMatrix(27, 0, 0, 26, 150, 46), // 東側塔腳
      boxMatrix(0, 150, 0, 80, 40, 46), // 合併段
      boxMatrix(0, 190, 0, 58, 60, 42),
      boxMatrix(0, 250, 0, 38, 55, 36),
      boxMatrix(0, 305, 0, 24, 18, 24),
    ];
    g.add(instanced('LM_85_Tower', unitBox, glassBlue, tower));
    g.add(instanced('LM_85_Podium', unitBox, podiumMat, [boxMatrix(0, 0, 0, 120, 22, 85)]));
    const spire = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.6, 2.4, 25, 8).translate(0, 335.5, 0)), spireMat);
    spire.name = 'LM_85_Spire';
    g.add(spire);
    return g;
  };

  // ---------------------------------------------------------------------------
  // 鵝鑾鼻燈塔：白色圓柱塔身約 21 m、燈籠室、黑色頂蓋；夜間燈光與旋轉光束（尺寸需驗證）
  // ---------------------------------------------------------------------------
  const whiteMat = std({ color: 0xf4f4f0, roughness: 0.55 });
  const blackMat = std({ color: 0x23272b, roughness: 0.5, metalness: 0.4 });
  const lanternMat = std({ color: 0xfff6d8, roughness: 0.1, metalness: 0.2, emissive: 0xfff0c0, emissiveIntensity: 0.1 });
  nightMats.push({ mat: lanternMat, day: 0.1, dusk: 3.2 });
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
  const buildLighthouse = (l: WorldLandmark) => {
    const g = new THREE.Group();
    g.name = 'Landmark_eluanbi_lighthouse';
    g.position.set(l.x, sampleTerrainHeight(l.x, l.z) - 0.2, l.z);
    const add = (gg: THREE.BufferGeometry, m: THREE.Material, name: string) => {
      const mesh = new THREE.Mesh(geo(gg), m);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    add(new THREE.CylinderGeometry(2.7, 3.4, 21, 16).translate(0, 10.5, 0), whiteMat, 'LM_Lighthouse_Tower');
    add(new THREE.CylinderGeometry(3.6, 3.6, 0.6, 16).translate(0, 21.3, 0), blackMat, 'LM_Lighthouse_Gallery');
    add(new THREE.CylinderGeometry(2.1, 2.1, 3.0, 12).translate(0, 23.1, 0), lanternMat, 'LM_Lighthouse_Lantern');
    add(new THREE.ConeGeometry(2.4, 2.2, 12).translate(0, 25.7, 0), blackMat, 'LM_Lighthouse_Cap');
    add(new THREE.BoxGeometry(14, 4.5, 9).translate(9, 2.25, 4), whiteMat, 'LM_Lighthouse_House');
    // 旋轉光束：兩支細長圓錐（只在黃昏、夜間顯示）
    const b = new THREE.Group();
    b.name = 'LM_Lighthouse_Beam';
    b.position.y = 23.1;
    for (const dir of [1, -1]) {
      const cone = new THREE.Mesh(geo(new THREE.ConeGeometry(28, 900, 12, 1, true).translate(0, -450, 0).rotateZ((dir * Math.PI) / 2)), beamMat);
      cone.frustumCulled = false;
      b.add(cone);
    }
    b.visible = night;
    nightOnly.push(b);
    beam = b;
    g.add(b);
    return g;
  };

  // ---------------------------------------------------------------------------
  // 高雄港貨櫃碼頭：沿岸邊（陸地緊鄰海面）排列岸肩起重機，碼頭後方堆放貨櫃
  // ---------------------------------------------------------------------------
  const craneMat = std({ color: 0xffffff, roughness: 0.55, metalness: 0.4 });
  const boxMat = std({ color: 0xffffff, roughness: 0.75, metalness: 0.2 });
  const buildPort = (l: WorldLandmark) => {
    const g = new THREE.Group();
    g.name = 'Landmark_kaohsiung_port';
    // 找岸線：陸地點，且朝某方向 50 m 內為海
    const sites: Array<{ x: number; z: number; yaw: number }> = [];
    const dirs = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4);
    for (let r = 0; r <= 3000 && sites.length < 10; r += 60) {
      const steps = Math.max(1, Math.round((2 * Math.PI * r) / 60));
      for (let s = 0; s < steps && sites.length < 10; s++) {
        const a = (s / steps) * Math.PI * 2;
        const x = l.x + Math.cos(a) * r;
        const z = l.z + Math.sin(a) * r;
        if (sampleLandcover(x, z) === LANDCOVER.sea) continue;
        const h = sampleTerrainHeight(x, z);
        if (h < 0.8 || h > 12) continue;
        const sea = dirs.find((d) => sampleLandcover(x + Math.sin(d) * 50, z - Math.cos(d) * 50) === LANDCOVER.sea);
        if (sea === undefined) continue;
        if (sites.some((p) => Math.hypot(p.x - x, p.z - z) < 140)) continue;
        sites.push({ x, z, yaw: -sea }); // 本地 −Z 指向海
      }
    }
    const parts: THREE.Matrix4[] = [];
    const partColors: THREE.Color[] = [];
    const red = new THREE.Color(0xc0392b);
    const white = new THREE.Color(0xeeeeea);
    const tmp = new THREE.Matrix4();
    const containers: THREE.Matrix4[] = [];
    const containerColors: THREE.Color[] = [];
    const palette = [0xb03a2e, 0x1f618d, 0x117a65, 0xd4ac0d, 0x7b7d7d, 0xca6f1e, 0x5b2c6f].map((c) => new THREE.Color(c));
    let seed = 85;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (const p of sites) {
      const y = sampleTerrainHeight(p.x, p.z);
      const base = new THREE.Matrix4().compose(new THREE.Vector3(p.x, y, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw), new THREE.Vector3(1, 1, 1));
      const push = (m: THREE.Matrix4, c: THREE.Color) => {
        parts.push(tmp.multiplyMatrices(base, m).clone());
        partColors.push(c);
      };
      // 四支腳（跨距 30 m、軌距 16 m）、門架橫梁、向海伸出的吊臂與後伸臂、機房（尺寸推估，需驗證）
      for (const sx of [-15, 15]) for (const sz of [-8, 8]) push(boxMatrix(sx, 0, sz, 2.2, 44, 2.2), red);
      push(boxMatrix(0, 44, 0, 34, 3, 18), white);
      push(boxMatrix(0, 50, -40, 4, 3, 64), red);
      push(boxMatrix(0, 50, 26, 4, 3, 36), red);
      push(boxMatrix(0, 47, 6, 10, 6, 10), white);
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
    if (parts.length) g.add(instanced('LM_Port_Cranes', unitBox, craneMat, parts, partColors));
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
    kaohsiung_85: build85,
    eluanbi_lighthouse: buildLighthouse,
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
