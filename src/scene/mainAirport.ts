import * as THREE from 'three';
import { RUNWAY_CONFIG } from '../sim/terrainData';
import { mergeByMaterial } from './secondaryAirports';

/**
 * 主機場場站（機場套件 v06 的 APT_Site_main）：桃園國際機場 05L/23R 側的實際配置
 * （OpenStreetMap，資料與取捨見 docs/airport-main-v06.md）。跑道、跑道燈、風向袋仍由 terrainMesh.ts／airportLights.ts 建立。
 *
 * 遠近分層：建物與鋪面在 AIRPORT_FAR_M 內顯示；空橋、地勤車、車輛、標線、燈具與立面細部（節點名稱含 _Near_）
 * 與停放客機依畫質只在近距離顯示（qualityProfiles.airportDetailM）。
 */
export const AIRPORT_FAR_M = 40000;

/** 停放位置：[機鼻 cross, 機鼻 along, 機鼻方位（相對跑道航向，度）, 機型]（跑道座標，公尺） */
export type ParkedStand = [number, number, number, 'N' | 'W'];

/** 虛構塗裝的尾翼與發動機罩顏色（不對應任何真實航空公司） */
export const PARKED_TINTS: readonly number[] = [0x1f4e8c, 0x9c2f3a, 0x2e7d5b, 0xd9822b, 0x5a4a8a, 0x2a9db5, 0x3a4048, 0xb58a2a];

/** 停放客機配置：以固定雜湊決定哪些機位有飛機（約七成五）與塗裝，每次載入結果相同 */
export function planParkedAircraft(stands: readonly ParkedStand[], occupancy = 0.75): Array<{ stand: ParkedStand; tint: number }> {
  const out: Array<{ stand: ParkedStand; tint: number }> = [];
  stands.forEach((stand, i) => {
    const h = Math.imul(i + 17, 2654435761) >>> 0;
    if ((h % 1000) / 1000 >= occupancy) return;
    out.push({ stand, tint: PARKED_TINTS[(h >>> 12) % PARKED_TINTS.length] });
  });
  return out;
}

/** 機位的本地矩陣（機場群組座標：+X＝航向右側、−Z＝航向；模型機鼻朝 −Z） */
export function parkedMatrix(stand: ParkedStand, target = new THREE.Matrix4()): THREE.Matrix4 {
  const [cross, along, bearing] = stand;
  return target.makeRotationY((-bearing * Math.PI) / 180).setPosition(cross, 0.1, -along);
}

export interface MainAirportBundle {
  group: THREE.Group;
  /** 機場套件載入後呼叫：取出主機場場站與停放客機並依材質合併 */
  mount: (kit: THREE.Object3D) => boolean;
  /** 近景細部顯示距離（公尺，依畫質） */
  setDetailDistance: (m: number) => void;
  update: (camera: THREE.Vector3, elapsedTime: number, dt: number) => void;
  getStats: () => { mounted: boolean; parked: number; nearVisible: boolean };
  dispose: () => void;
}

export function buildMainAirport(): MainAirportBundle {
  const group = new THREE.Group();
  group.name = 'Airport_main';
  group.position.set(RUNWAY_CONFIG.centerX, RUNWAY_CONFIG.elevation + 0.06, RUNWAY_CONFIG.centerZ);
  const disposables: Array<{ dispose: () => void }> = [];
  let far: THREE.Group | null = null;
  let near: THREE.Group | null = null;
  const parkedGroup = new THREE.Group();
  parkedGroup.name = 'APT_main_Parked';
  let parked = 0;
  let detailM = 6500;
  // 塔頂場面監視雷達（旋轉）與航空障礙燈
  let radar: THREE.Group | null = null;
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.2, roughness: 0.25 });
  disposables.push(beaconMat);

  const mount = (kit: THREE.Object3D): boolean => {
    const site = kit.getObjectByName('APT_Site_main');
    if (!site || far) return false;
    const split = (wantNear: boolean, name: string) => {
      const g = new THREE.Group();
      g.name = name;
      for (const c of site.children) if (c.name.includes('_Near_') === wantNear) g.add(c.clone(true));
      return mergeByMaterial(g, disposables);
    };
    far = split(false, 'APT_main_Far');
    near = split(true, 'APT_main_Near');
    group.add(far, near, parkedGroup);

    const stands = JSON.parse((site.userData.stands as string | undefined) ?? '[]') as ParkedStand[];
    const plan = planParkedAircraft(stands);
    const m4 = new THREE.Matrix4();
    const color = new THREE.Color();
    for (const kind of ['N', 'W'] as const) {
      const src = kit.getObjectByName(`APT_acft_${kind}`);
      const list = plan.filter((p) => p.stand[3] === kind);
      if (!src || !list.length) continue;
      src.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, list.length);
        inst.name = `APT_main_Parked_${kind}`;
        const tinted = (mesh.material as THREE.Material).name === 'M_APT_AircraftTint';
        list.forEach((p, i) => {
          inst.setMatrixAt(i, parkedMatrix(p.stand, m4));
          if (tinted) inst.setColorAt(i, color.setHex(p.tint));
        });
        inst.castShadow = true;
        inst.receiveShadow = true;
        inst.computeBoundingSphere();
        parkedGroup.add(inst);
        disposables.push(inst);
      });
      parked += list.length;
    }

    const tower = site.children.find((c) => c.name === 'Collider_APT_main_Tower');
    if (tower) {
      const top = new THREE.Box3().setFromObject(tower).max.y;
      const steel = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.6, metalness: 0.2 });
      const bar = new THREE.BoxGeometry(5.6, 1.0, 0.4);
      const lamp = new THREE.SphereGeometry(0.45, 10, 8);
      disposables.push(steel, bar, lamp);
      radar = new THREE.Group();
      radar.name = 'APT_main_Radar';
      const barMesh = new THREE.Mesh(bar, steel);
      barMesh.castShadow = true;
      radar.add(barMesh);
      radar.position.set(tower.position.x, top - 5.2, tower.position.z);
      const lampMesh = new THREE.Mesh(lamp, beaconMat);
      lampMesh.name = 'APT_main_ObstructionLamp';
      lampMesh.position.set(tower.position.x, top + 0.4, tower.position.z);
      group.add(radar, lampMesh);
    }
    return true;
  };

  /** 相機到場站矩形（含停機坪與航廈）的水平距離 */
  const distanceTo = (cam: THREE.Vector3): number => {
    const dx = Math.max(-30 - (cam.x - group.position.x), 0, cam.x - group.position.x - 1280);
    const dz = Math.max(Math.abs(cam.z - group.position.z) - 1500, 0);
    return Math.hypot(dx, dz, cam.y - group.position.y);
  };

  return {
    group,
    mount,
    setDetailDistance: (m) => (detailM = m),
    update: (cam, t, dt) => {
      if (!far || !near) return;
      const d = distanceTo(cam);
      group.visible = d < AIRPORT_FAR_M;
      near.visible = d < detailM;
      parkedGroup.visible = d < detailM * 1.6;
      if (radar) {
        radar.visible = near.visible;
        radar.rotation.y += dt * 1.15;
      }
      beaconMat.emissiveIntensity = 1.2 + Math.max(0, Math.sin(t * 3.2)) * 2.2;
    },
    getStats: () => ({ mounted: far !== null, parked, nearVisible: near?.visible ?? false }),
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}
