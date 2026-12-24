import * as THREE from 'three';
import { prepareAirportGlass } from './airportGlass';
import { registerAirportLamps } from './airportLights';
import { createLandside, setLandsideNight, type Landside } from './airportLandside';
import { createApronFleet, type ApronFleet } from './apronFleet';
import { PARKED_LIVERIES } from './apronLivery';
import { createLampField, type Lamp } from './lampField';
import { mergeByMaterial } from './mergeByMaterial';
import { nightUniforms } from './night/nightLights';

/**
 * 機場場站（機場套件 v10 的 APT_Site_<代碼>）：主機場與松山、花蓮、金門、高雄、澎湖共用。
 * 配置取自 OpenStreetMap（資料與取捨見 docs/airport-main-v06.md、docs/airports-regional-v07.md）。
 *
 * 遠近分層：建物與鋪面在 AIRPORT_FAR_M 內顯示；空橋、車輛、標線、燈具與立面細部（節點名稱含 _Near_）
 * 依畫質只在近距離顯示（qualityProfiles.airportDetailM）；停放客機與地勤設備另有自己的分層（apronFleet.ts）。
 * 滑行道燈的位置取自場站 extras（taxi_edge、taxi_centre），以 lampField 繪製，黃昏與夜間點亮（白天關閉）。
 */
export const AIRPORT_FAR_M = 40000;
/** 相機距場站小於此值才下載該機場的場站檔；更遠時顯示簡化模型 */
export const SITE_LOAD_M = 30000;

/**
 * 有實際配置場站檔（/models/airport_<代碼>.glb）的機場：
 * side＝場站在跑道航向哪一側（1＝右）；exits＝連接道在跑道中心線旁 75 m 處的 along 座標（公尺），
 * 與 GLB 的 extras.exits 相同（單元測試核對），供滑行道標誌牌定位。
 */
export const REGIONAL_AIRPORTS: Readonly<Record<string, { side: 1 | -1; exits: readonly number[] }>> = {
  songshan: { side: 1, exits: [-1281.5, -590.9, -68.5, 379.8, 810.8, 1287.8] },
  hualien: { side: -1, exits: [-1332, -1170.4, -701.1, 30.9, 704] },
  kinmen: { side: -1, exits: [-97, 362.7, 1073.5, 1485.1] },
  kaohsiung: { side: 1, exits: [-1558.6, -1471.3, -912.2, -466.9, -107.8, 733.6, 925.2, 1435.1, 1555.3] },
  penghu: { side: 1, exits: [-1493.3, -601.6, 489.5, 1496.2] },
};

/** 停放位置：[機鼻 cross, 機鼻 along, 機鼻方位（相對跑道航向，度）, 機型]（跑道座標，公尺） */
export type ParkedStand = [number, number, number, 'N' | 'W'];

export interface ParkedAircraft {
  stand: ParkedStand;
  /** 機位序號（extras.stands 的順序） */
  index: number;
  /** 塗裝序號（apronLivery.ts 的 PARKED_LIVERIES） */
  livery: number;
}

/** 停放客機配置：以固定雜湊決定哪些機位有飛機（約七成五）與塗裝，每次載入結果相同 */
export function planParkedAircraft(stands: readonly ParkedStand[], occupancy = 0.75): ParkedAircraft[] {
  const out: ParkedAircraft[] = [];
  stands.forEach((stand, index) => {
    const h = Math.imul(index + 17, 2654435761) >>> 0;
    if ((h % 1000) / 1000 >= occupancy) return;
    // 塗裝另外打散，避免相鄰機位連續出現同一家
    const mix = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
    out.push({ stand, index, livery: (mix >>> 9) % PARKED_LIVERIES.length });
  });
  return out;
}

/** 機位的本地矩陣（機場群組座標：+X＝航向右側、−Z＝航向；模型機鼻朝 −Z） */
export function parkedMatrix(stand: ParkedStand, target = new THREE.Matrix4()): THREE.Matrix4 {
  const [cross, along, bearing] = stand;
  return target.makeRotationY((-bearing * Math.PI) / 180).setPosition(cross, 0.1, -along);
}

const TAXI_BLUE = new THREE.Color(0x2f62ff);
const TAXI_GREEN = new THREE.Color(0x25e487);

/** 場站 extras 的燈位（0.1 m 整數，cross、along 交錯）轉為燈具清單（機場群組座標） */
export function taxiLamps(edge: readonly number[], centre: readonly number[]): Lamp[] {
  const out: Lamp[] = [];
  const add = (v: readonly number[], y: number, radius: number, flat: number, color: THREE.Color) => {
    for (let i = 0; i + 1 < v.length; i += 2) out.push({ x: v[i] / 10, y, z: -v[i + 1] / 10, radius, flat, forward: color, backward: color });
  };
  add(edge, 0.4, 0.09, 1.2, TAXI_BLUE);
  add(centre, 0.12, 0.09, 0.2, TAXI_GREEN);
  return out;
}

export interface AirportSite {
  /** 取出場站（src 內的 APT_Site_<代碼>）與停放客機（kit 內的 APT_acft_N／W），依材質合併後掛到機場群組 */
  mount: (src: THREE.Object3D, kit: THREE.Object3D) => boolean;
  /** 近景細部顯示距離（公尺，依畫質） */
  setDetailDistance: (m: number) => void;
  /** 相機到場站矩形（含停機坪與航廈）的距離（公尺） */
  distanceTo: (camera: THREE.Vector3) => number;
  update: (camera: THREE.Vector3, elapsedTime: number, dt: number) => void;
  getStats: () => { mounted: boolean; parked: number; nearVisible: boolean; fleet: ReturnType<ApronFleet['getStats']> | null };
  dispose: () => void;
}

export interface AirportSiteOptions {
  id: string;
  /** 機場群組：原點＝跑道中點、+X＝航向右側、−Z＝航向（建立後不移動） */
  parent: THREE.Object3D;
  /** 塔頂場面監視雷達：雷達中心低於塔頂的高度（公尺）；未提供則不建立 */
  radarDropM?: number;
  /** 掛上場站時呼叫：停車場的車輛與陸側樹木交給街道與植被系統 */
  onLandside?: LandsideSink;
}

export type LandsideSink = (l: Pick<Landside, 'cars' | 'trees'>) => void;

export function createAirportSite({ id, parent, radarDropM, onLandside }: AirportSiteOptions): AirportSite {
  const disposables: Array<{ dispose: () => void }> = [];
  const group = new THREE.Group();
  group.name = `APT_${id}_Site`;
  let far: THREE.Group | null = null;
  let near: THREE.Group | null = null;
  const parkedGroup = new THREE.Group();
  parkedGroup.name = `APT_${id}_Parked`;
  let parked = 0;
  let fleet: ApronFleet | null = null;
  let detailM = 6500;
  let taxiLights: THREE.InstancedMesh | null = null;
  /** 場站矩形 [cross0, along0, cross1, along1]；場站掛上後改用 GLB 的 extras.rect */
  let rect: readonly [number, number, number, number] = [-600, -1500, 600, 1500];
  let radar: THREE.Group | null = null;
  let landside: Landside | null = null;
  // 塔頂航空障礙燈
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.2, roughness: 0.25 });
  disposables.push(beaconMat);
  const local = new THREE.Vector3();

  const mount = (src: THREE.Object3D, kit: THREE.Object3D): boolean => {
    const site = src.getObjectByName(`APT_Site_${id}`);
    if (!site || far) return false;
    if (typeof site.userData.rect === 'string') rect = JSON.parse(site.userData.rect);
    const split = (wantNear: boolean, name: string) => {
      const g = new THREE.Group();
      g.name = name;
      for (const c of site.children) if (c.name.includes('_Near_') === wantNear) g.add(c.clone(true));
      const merged = mergeByMaterial(g, disposables);
      prepareAirportGlass(merged);
      return merged;
    };
    far = split(false, `APT_${id}_Far`);
    near = split(true, `APT_${id}_Near`);
    near.visible = false;
    parkedGroup.visible = false;
    group.add(far, near, parkedGroup);

    const ints = (key: string) => JSON.parse((site.userData[key] as string | undefined) ?? '[]') as number[];
    const edge = ints('taxi_edge');
    const lamps = taxiLamps(edge, ints('taxi_centre'));
    if (lamps.length) {
      const bulb = new THREE.IcosahedronGeometry(1, 0);
      const field = createLampField(`APT_${id}_TaxiLights`, lamps, 0, bulb);
      registerAirportLamps(id, field.material, true);
      taxiLights = field.mesh;
      taxiLights.visible = false;
      group.add(taxiLights);
      // 邊燈燈座（中心線燈為嵌入式，不需燈座）
      const post = new THREE.CylinderGeometry(0.035, 0.06, 0.34, 5).translate(0, 0.17, 0);
      const postMat = new THREE.MeshStandardMaterial({ color: 0x8d8f8c, roughness: 0.6, metalness: 0.4 });
      const posts = new THREE.InstancedMesh(post, postMat, edge.length / 2);
      const at = new THREE.Matrix4();
      for (let i = 0; i < edge.length / 2; i++) posts.setMatrixAt(i, at.makeTranslation(edge[i * 2] / 10, 0.05, -edge[i * 2 + 1] / 10));
      posts.name = `APT_${id}_TaxiLight_Fixtures`;
      posts.computeBoundingSphere();
      near.add(posts);
      disposables.push(bulb, field.mesh.geometry, field.mesh, field.material, post, postMat, posts);
    }

    const stands = JSON.parse((site.userData.stands as string | undefined) ?? '[]') as ParkedStand[];
    const plan = planParkedAircraft(stands);
    parked = plan.length;
    fleet = createApronFleet({
      id,
      group: parkedGroup,
      parked: plan,
      service: (site.userData.service as string | undefined) ?? '',
      matrixOf: (p, target) => parkedMatrix(p.stand, target),
      farModel: (kind) => kit.getObjectByName(`APT_acft_${kind}`),
    });

    const tower = site.children.find((c) => c.name === `Collider_APT_${id}_Tower`);
    if (tower) {
      const top = new THREE.Box3().setFromObject(tower).max.y;
      if (radarDropM !== undefined) {
        const steel = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.6, metalness: 0.2 });
        const bar = new THREE.BoxGeometry(5.6, 1.0, 0.4);
        disposables.push(steel, bar);
        radar = new THREE.Group();
        radar.name = `APT_${id}_Radar`;
        const barMesh = new THREE.Mesh(bar, steel);
        barMesh.castShadow = true;
        radar.add(barMesh);
        radar.position.set(tower.position.x, top - radarDropM, tower.position.z);
        group.add(radar);
      }
      const lamp = new THREE.SphereGeometry(0.45, 10, 8);
      disposables.push(lamp);
      const lampMesh = new THREE.Mesh(lamp, beaconMat);
      lampMesh.name = `APT_${id}_ObstructionLamp`;
      lampMesh.position.set(tower.position.x, top + 0.4, tower.position.z);
      group.add(lampMesh);
    }
    parent.add(group);
    landside = createLandside(id, site.userData, parent, disposables);
    near.add(landside.group);
    onLandside?.(landside);
    return true;
  };

  const distanceTo = (cam: THREE.Vector3): number => {
    parent.updateWorldMatrix(true, false);
    parent.worldToLocal(local.copy(cam));
    const dx = Math.max(rect[0] - local.x, 0, local.x - rect[2]);
    const dz = Math.max(rect[1] + local.z, 0, -local.z - rect[3]);
    return Math.hypot(dx, dz, local.y);
  };

  return {
    mount,
    setDetailDistance: (m) => (detailM = m),
    distanceTo,
    update: (cam, t, dt) => {
      if (!far || !near) return;
      const d = distanceTo(cam);
      group.visible = d < AIRPORT_FAR_M;
      near.visible = d < detailM;
      if (landside && near.visible) setLandsideNight(landside.group, nightUniforms.uNight.value > 0.001);
      parkedGroup.visible = d < detailM * 1.6;
      // distanceTo 已把相機換算到機場群組座標（local）
      if (parkedGroup.visible) fleet?.update(local, detailM, t);
      if (taxiLights) taxiLights.visible = parkedGroup.visible;
      if (radar) {
        radar.visible = near.visible;
        radar.rotation.y += dt * 1.15;
      }
      beaconMat.emissiveIntensity = 1.2 + Math.max(0, Math.sin(t * 3.2)) * 2.2;
    },
    getStats: () => ({ mounted: far !== null, parked, nearVisible: near?.visible ?? false, fleet: fleet?.getStats() ?? null }),
    dispose: () => {
      fleet?.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
