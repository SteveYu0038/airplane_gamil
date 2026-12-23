import * as THREE from 'three';
import { getWorldLayout, loadTilesAround, sampleTerrainHeight, type WorldLandmark } from '../sim/terrainData';
import { buildPortTerminals, type PortTerminalBundle } from './port/portTerminal';
import type { PortKits } from './port/portKits';
import { PORT_REACH_M, portTerminals } from './portLayout';

/**
 * 需要依地形現場產生的中南部地標（世界地圖計畫 W2）：高雄港貨櫃碼頭、日月潭湖面、鵝鑾鼻燈塔光束。
 * 建築本體（高雄 85 大樓、鵝鑾鼻燈塔等）自世界資料 v10 起改用精細模型，見 landmarks/landmarkSystem.ts。
 * - 地標在台灣本島分塊範圍內，啟動時分塊尚未載入；相機接近（45 km 內）時先載入周邊分塊，再依精確地形建立。
 * - 港口的起重機、貨櫃與船隻取自模型套件（port/portKits.ts），靠近才下載。
 */
export interface SouthLandmarksBundle {
  group: THREE.Group;
  update: (cam: THREE.Vector3, elapsed: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

/** 相機水平距離小於此值時才載入分塊並建立地標 */
const BUILD_DISTANCE_M = 45000;

export function buildSouthLandmarks(kits: PortKits): SouthLandmarksBundle {
  const group = new THREE.Group();
  group.name = 'SouthLandmarks';
  const disposables: Array<{ dispose: () => void }> = [];
  const layout = getWorldLayout();
  let disposed = false;
  let night = false;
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
  // 高雄港貨櫃碼頭：配置見 portLayout.ts，模型與場地見 port/portTerminal.ts
  // ---------------------------------------------------------------------------
  let port: PortTerminalBundle | null = null;
  const buildPort = () => {
    port = buildPortTerminals(portTerminals(), kits);
    port.setTimeOfDay(night ? 'dusk' : 'day');
    disposables.push(port);
    return port.group;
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
    for (const o of nightOnly) o.visible = night;
    port?.setTimeOfDay(night ? 'dusk' : 'day');
  };

  return {
    group,
    update: (cam, elapsed) => {
      for (const l of pending) {
        if (started.has(l.id)) continue;
        if (Math.hypot(cam.x - l.x, cam.z - l.z) > BUILD_DISTANCE_M) continue;
        started.add(l.id);
        const radius = l.water_radius_m ?? PORT_REACH_M;
        void loadTilesAround(l.x, l.z, radius).then(() => {
          if (disposed) return;
          group.add(builders[l.id](l));
          applyNight();
        });
      }
      port?.update(cam, elapsed);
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
