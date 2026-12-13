import * as THREE from 'three';
import { getAirports, getPapi, sampleTerrainHeight, type WorldAirport } from '../sim/terrainData';

/**
 * 跑道燈與 PAPI（與遊戲優化工作串 2026-11-29 定案的介面）：
 * - 每座機場一個群組 `APT_<機場>_RunwayLights`：邊燈、中心線燈、跑道頭燈、進場燈。
 *   燈泡與燈座各一個 InstancedMesh（每座機場 2 次繪製呼叫），不使用即時光源。
 *   群組 userData.lightMaterials 提供燈泡材質；亦可呼叫 setRunwayLightIntensity(airportId, 0..1)。
 * - PAPI：每盞一個網格 `APT_<機場>_PAPI_<跑道>_<1-4>`，各自獨立的 MeshBasicMaterial，
 *   遊戲端依眼高仰角改顏色（紅／白）；位置取自 world_layout v02 的 papi 陣列。
 * 燈色與間距為一般配置的簡化（需驗證）。
 */
const registry = new Map<string, THREE.MeshBasicMaterial[]>();

/** 依時段調整某機場跑道燈亮度（0 = 熄滅，1 = 最亮） */
export function setRunwayLightIntensity(airportId: string, level: number): void {
  const v = Math.max(0, Math.min(1, level));
  for (const m of registry.get(airportId) ?? []) m.color.setScalar(v);
}

export interface AirportLightsBundle {
  group: THREE.Group;
  /** 依時段的預設亮度：白天 0.45、黃昏 1 */
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

const WHITE = new THREE.Color(0xf4f6ff);
const GREEN = new THREE.Color(0x22e07a);
const RED = new THREE.Color(0xff3b30);
const AMBER = new THREE.Color(0xffc24a);

export function buildAirportLights(): AirportLightsBundle {
  const group = new THREE.Group();
  group.name = 'AirportLights';
  const disposables: Array<{ dispose: () => void }> = [];
  const bulbGeo = new THREE.SphereGeometry(0.45, 6, 5);
  const postGeo = new THREE.CylinderGeometry(0.12, 0.18, 0.6, 6);
  postGeo.translate(0, 0.3, 0);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: 0.7, metalness: 0.4 });
  const papiGeo = new THREE.BoxGeometry(1.6, 0.9, 1.0);
  const papiBaseMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.8 });
  const papiBaseGeo = new THREE.BoxGeometry(2.0, 0.5, 1.4);
  disposables.push(bulbGeo, postGeo, postMat, papiGeo, papiBaseMat, papiBaseGeo);

  const build = (a: WorldAirport) => {
    const lights: Array<{ a: number; c: number; color: THREE.Color }> = [];
    const L = a.length_m;
    const hw = a.width_m / 2 + 1.5;
    // 邊燈：每 60 m，兩端各 600 m 為黃燈（警示區）
    for (let d = -L / 2; d <= L / 2 + 0.1; d += 60) {
      const col = L / 2 - Math.abs(d) < 600 ? AMBER : WHITE;
      lights.push({ a: d, c: -hw, color: col }, { a: d, c: hw, color: col });
    }
    // 中心線：每 30 m，距兩端 300 m 內為紅
    for (let d = -L / 2 + 15; d < L / 2; d += 30) {
      lights.push({ a: d, c: 0, color: L / 2 - Math.abs(d) < 300 ? RED : WHITE });
    }
    // 跑道頭（綠）：兩端各一排
    for (let c = -hw + 1; c <= hw - 1; c += 3.2) {
      lights.push({ a: -L / 2 - 1.5, c, color: GREEN }, { a: L / 2 + 1.5, c, color: GREEN });
    }
    // 進場燈：兩端外 900 m 中心線每 60 m，距跑道頭 300 m 處有橫排
    for (const s of [-1, 1]) {
      for (let k = 1; k <= 15; k++) lights.push({ a: s * (L / 2 + k * 60), c: 0, color: WHITE });
      for (let c = -15; c <= 15; c += 3.75) lights.push({ a: s * (L / 2 + 300), c, color: WHITE });
    }

    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    disposables.push(bulbMat);
    registry.set(a.id, [bulbMat]);
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lights.length);
    const posts = new THREE.InstancedMesh(postGeo, postMat, lights.length);
    const t = (a.heading_deg * Math.PI) / 180;
    const fx = Math.sin(t);
    const fz = -Math.cos(t);
    const m = new THREE.Matrix4();
    const sc = new THREE.Matrix4();
    lights.forEach((l, i) => {
      const x = a.x + fx * l.a - fz * l.c;
      const z = a.z + fz * l.a + fx * l.c;
      // 跑道外的進場燈：地面（或海面）低於跑道時，燈座延伸成支架（海上進場燈架）
      const ground = Math.abs(l.a) > L / 2 + 2 ? Math.max(0, Math.min(a.elevation_m, sampleTerrainHeight(x, z))) : a.elevation_m;
      const postH = Math.max(0.6, a.elevation_m - ground + 0.6);
      m.makeTranslation(x, a.elevation_m + 0.6 - postH, z).multiply(sc.makeScale(postH > 0.6 ? 2.2 : 1, postH / 0.6, postH > 0.6 ? 2.2 : 1));
      posts.setMatrixAt(i, m);
      bulbs.setMatrixAt(i, m.makeTranslation(x, a.elevation_m + 0.75, z));
      bulbs.setColorAt(i, l.color);
    });
    bulbs.instanceMatrix.needsUpdate = true;
    posts.instanceMatrix.needsUpdate = true;
    if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
    bulbs.computeBoundingSphere();
    posts.computeBoundingSphere();
    const g = new THREE.Group();
    g.name = `APT_${a.id}_RunwayLights`;
    g.userData.lightMaterials = [bulbMat];
    bulbs.name = `APT_${a.id}_RunwayLights_Bulbs`;
    posts.name = `APT_${a.id}_RunwayLights_Fixtures`;
    g.add(bulbs, posts);
    group.add(g);
  };
  getAirports().forEach(build);

  // PAPI：每盞獨立網格與材質，燈面朝進場方向
  for (const p of getPapi()) {
    const yaw = -(p.approach_heading_deg * Math.PI) / 180; // 本地 -Z 指向落地方向，燈面（+Z）朝向進場的飛機
    for (const u of p.units) {
      const unit = new THREE.Group();
      unit.position.set(u.x, p.y - 0.5, u.z);
      unit.rotation.y = yaw;
      const base = new THREE.Mesh(papiBaseGeo, papiBaseMat);
      base.position.y = 0.25;
      const mat = new THREE.MeshBasicMaterial({ color: RED.clone(), toneMapped: false });
      disposables.push(mat);
      const lamp = new THREE.Mesh(papiGeo, mat);
      lamp.name = `APT_${p.airport}_PAPI_${p.runway}_${u.id}`;
      lamp.position.y = 0.95;
      lamp.userData.papi = { airport: p.airport, runway: p.runway, unit: u.id, glide_deg: p.glide_deg };
      unit.add(base, lamp);
      group.add(unit);
    }
  }

  const setTimeOfDay = (mode: 'day' | 'dusk') => {
    for (const id of registry.keys()) setRunwayLightIntensity(id, mode === 'day' ? 0.45 : 1);
  };
  setTimeOfDay('day');

  return {
    group,
    setTimeOfDay,
    dispose: () => {
      registry.clear();
      disposables.forEach((d) => d.dispose());
    },
  };
}
