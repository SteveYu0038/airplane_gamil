import * as THREE from 'three';
import { RUNWAY_CONFIG } from '../sim/terrainData';
import { createAirportSite, type AirportSite } from './airportSite';

/**
 * 主機場場站（機場套件 v08 的 APT_Site_main）：桃園國際機場 05L/23R 側的實際配置
 * （OpenStreetMap，資料與取捨見 docs/airport-main-v06.md）。跑道、跑道燈、風向袋仍由 terrainMesh.ts／airportLights.ts 建立；
 * 遠近分層與停放客機的規則見 airportSite.ts。場站在共用套件 airport_kit.glb 內，遊戲開始就載入。
 */
export interface MainAirportBundle extends Omit<AirportSite, 'mount' | 'distanceTo'> {
  group: THREE.Group;
  /** 機場套件載入後呼叫：取出主機場場站與停放客機並依材質合併 */
  mount: (kit: THREE.Object3D) => boolean;
}

export function buildMainAirport(): MainAirportBundle {
  const group = new THREE.Group();
  group.name = 'Airport_main';
  group.position.set(RUNWAY_CONFIG.centerX, RUNWAY_CONFIG.elevation + 0.06, RUNWAY_CONFIG.centerZ);
  const site = createAirportSite({ id: 'main', parent: group, radarDropM: 5.2 });
  return { ...site, group, mount: (kit) => site.mount(kit, kit) };
}
