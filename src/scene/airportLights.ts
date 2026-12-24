import * as THREE from 'three';
import { getAirports, getPapi, sampleTerrainHeight, type WorldAirport, type WorldPapi } from '../sim/terrainData';
import { createLampField, setLampLevel, type Lamp } from './lampField';
import { approachRows } from '../sim/approachLights';

/**
 * 跑道燈與 PAPI：
 * - 每座機場一個群組 `APT_<機場>_RunwayLights`：邊燈、中心線燈、接地區燈、跑道頭／末端燈、進場燈。
 *   燈泡、燈座各一個 InstancedMesh（每座機場 2 次繪製呼叫），不使用即時光源；燈泡尺寸與方向性見 lampField.ts。
 *   群組 userData.lightMaterials 提供燈泡材質；亦可呼叫 setRunwayLightIntensity(airportId, 0..1)。
 * - PAPI：每盞一個網格 `APT_<機場>_PAPI_<跑道>_<1-4>`，每幀依相機仰角顯示紅／白；
 *   位置取自 world_layout v02 的 papi 陣列（1＝最外側、4＝最靠跑道）。
 * 燈色與間距參考 ICAO Annex 14 Vol. I 第 5 章的一般配置（需驗證）。
 */
interface LampEntry {
  material: THREE.MeshBasicMaterial;
  /** 白天不點亮（滑行道燈）：亮度等級 DAY_LEVEL 以下視為關閉 */
  nightOnly: boolean;
}
const registry = new Map<string, LampEntry[]>();
/** 白天的跑道燈亮度等級 */
const DAY_LEVEL = 0.45;
const applyLevel = (e: LampEntry, level: number) => setLampLevel(e.material, e.nightOnly ? (level - DAY_LEVEL) / (1 - DAY_LEVEL) : level);
const levels = new Map<string, number>();

/** 依時段調整某機場跑道燈亮度（0 = 熄滅，1 = 最亮） */
export function setRunwayLightIntensity(airportId: string, level: number): void {
  const v = Math.max(0, Math.min(1, level));
  levels.set(airportId, v);
  for (const e of registry.get(airportId) ?? []) applyLevel(e, v);
}

/** 登記同一機場的其他燈具（滑行道燈）：跟隨跑道燈亮度；場站較晚載入時立即套用目前亮度 */
export function registerAirportLamps(airportId: string, material: THREE.MeshBasicMaterial, nightOnly = false): void {
  const list = registry.get(airportId) ?? [];
  if (!registry.has(airportId)) registry.set(airportId, list);
  const entry = { material, nightOnly };
  list.push(entry);
  applyLevel(entry, levels.get(airportId) ?? DAY_LEVEL);
}

export interface AirportLightsBundle {
  group: THREE.Group;
  /** 依時段的預設亮度：白天 0.45、黃昏 1 */
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  /** 每幀更新：PAPI 依相機仰角變色、燈座只在近距離顯示 */
  update: (camera: THREE.Vector3) => void;
  dispose: () => void;
}

const WHITE = new THREE.Color(0xf4f6ff);
const GREEN = new THREE.Color(0x22e07a);
const RED = new THREE.Color(0xff3b30);
const AMBER = new THREE.Color(0xffb02e);
/** 看不到光束的方向：燈罩本身的暗色 */
const UNLIT = new THREE.Color(0x15171a);

/** 燈座只在此距離內顯示（公尺） */
const FIXTURE_RANGE_M = 2500;
/** PAPI 四盞燈的設定角相對下滑角的差（度）：1＝最外側最低、4＝最靠跑道最高（間隔 20 分，需驗證） */
export const PAPI_OFFSETS_DEG: readonly [number, number, number, number] = [-0.5, -1 / 6, 1 / 6, 0.5];
/** 紅白交界的過渡寬度（度）：ICAO 規定不大於 3 分 */
const PAPI_TRANSITION_DEG = 0.05;

/** 某一盞 PAPI 燈在觀看仰角 elevationDeg 時的白光比例：0＝紅、1＝白 */
export function papiWhiteness(unit: number, glideDeg: number, elevationDeg: number): number {
  const setting = glideDeg + PAPI_OFFSETS_DEG[Math.max(1, Math.min(4, unit)) - 1];
  return Math.max(0, Math.min(1, (elevationDeg - setting) / PAPI_TRANSITION_DEG + 0.5));
}

/** 中心線燈沿行進方向看到的顏色：剩餘 900～300 m 紅白相間、300 m 內全紅 */
export function centrelineColor(remainingM: number, index: number): 'white' | 'red' {
  if (remainingM < 300) return 'red';
  if (remainingM < 900) return index % 2 ? 'red' : 'white';
  return 'white';
}

export function buildAirportLights(): AirportLightsBundle {
  const group = new THREE.Group();
  group.name = 'AirportLights';
  const disposables: Array<{ dispose: () => void }> = [];
  const bulbGeo = new THREE.SphereGeometry(1, 8, 5);
  // 燈座：底盤＋細桿（單位高 1 m，底部在原點）
  const postGeo = new THREE.CylinderGeometry(0.035, 0.055, 1, 6).translate(0, 0.5, 0);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x8d8f8c, roughness: 0.6, metalness: 0.4 });
  const papiGeo = new THREE.CircleGeometry(0.16, 16);
  const papiBoxGeo = new THREE.BoxGeometry(1.25, 0.42, 0.95);
  const papiLegGeo = new THREE.BoxGeometry(1.1, 0.35, 0.06);
  const papiMat = new THREE.MeshStandardMaterial({ color: 0xc8641e, roughness: 0.65 });
  disposables.push(bulbGeo, postGeo, postMat, papiGeo, papiBoxGeo, papiLegGeo, papiMat);
  const fixtures: Array<{ mesh: THREE.InstancedMesh; x: number; z: number; r: number }> = [];

  const build = (a: WorldAirport) => {
    type Spot = { a: number; c: number; fwd: THREE.Color; back: THREE.Color; kind: 'edge' | 'inset' | 'approach' };
    const spots: Spot[] = [];
    const L = a.length_m;
    const hl = L / 2;
    const hw = a.width_m / 2 + 1.5;
    const byName = { white: WHITE, red: RED };
    // 邊燈：每 60 m；沿行進方向的最後 600 m 為黃燈
    for (let d = -hl; d <= hl + 0.1; d += 60) {
      const fwd = hl - d < 600 ? AMBER : WHITE;
      const back = d + hl < 600 ? AMBER : WHITE;
      spots.push({ a: d, c: -hw, fwd, back, kind: 'edge' }, { a: d, c: hw, fwd, back, kind: 'edge' });
    }
    // 中心線燈：每 15 m，嵌入式
    for (let d = -hl + 15, i = 0; d < hl; d += 15, i++) {
      spots.push({ a: d, c: 0.45, fwd: byName[centrelineColor(hl - d, i)], back: byName[centrelineColor(d + hl, i)], kind: 'inset' });
    }
    // 接地區燈：跑道頭內 900 m，每 60 m 一排、中心線兩側各 3 盞，只朝進場方向發光
    for (const s of [-1, 1]) {
      for (let k = 1; k <= 15; k++) {
        for (const c of [-12, -10.5, -9, 9, 10.5, 12]) {
          spots.push({ a: s * (hl - k * 60), c, fwd: s < 0 ? WHITE : UNLIT, back: s < 0 ? UNLIT : WHITE, kind: 'inset' });
        }
      }
    }
    // 跑道頭（進場方向看為綠）與跑道末端（跑道上看為紅）
    for (let c = -hw + 1; c <= hw - 1; c += 3) {
      spots.push({ a: -hl - 1.5, c, fwd: GREEN, back: RED, kind: 'inset' }, { a: hl + 1.5, c, fwd: RED, back: GREEN, kind: 'inset' });
    }
    // 進場燈：兩端外 900 m（場外有鐵路時較短），每 60 m 一排 5 盞；距跑道頭 300 m 處有橫排
    for (const s of [-1, 1]) {
      const fwd = s < 0 ? WHITE : UNLIT;
      const back = s < 0 ? UNLIT : WHITE;
      for (let k = 1; k <= approachRows(a.id, s); k++) {
        for (let c = -2; c <= 2; c++) spots.push({ a: s * (hl + k * 60), c, fwd, back, kind: 'approach' });
      }
      for (let c = -15; c <= 15; c += 2.5) if (Math.abs(c) > 3) spots.push({ a: s * (hl + 300), c, fwd, back, kind: 'approach' });
    }

    const t = (a.heading_deg * Math.PI) / 180;
    const fx = Math.sin(t);
    const fz = -Math.cos(t);
    const lamps: Lamp[] = [];
    const posts: THREE.Matrix4[] = [];
    const paved = a.elevation_m + 0.06;
    for (const l of spots) {
      const x = a.x + fx * l.a - fz * l.c;
      const z = a.z + fz * l.a + fx * l.c;
      const y = l.kind === 'inset' ? paved + 0.01 : l.kind === 'edge' ? paved + 0.34 : a.elevation_m + 0.75;
      lamps.push({ x, y, z, radius: l.kind === 'inset' ? 0.1 : 0.09, flat: l.kind === 'inset' ? 0.18 : 1.15, forward: l.fwd, backward: l.back });
      if (l.kind === 'edge') posts.push(new THREE.Matrix4().makeScale(1, 0.3, 1).setPosition(x, paved, z));
      if (l.kind === 'approach') {
        // 進場燈：地面（或海面）低於跑道時，燈座延伸成支架（海上進場燈架）；每排只在中央與兩端立桿
        if (Math.abs(l.c) === 1 || (Math.abs(l.c) > 3 && l.c % 5 !== 0)) continue;
        const ground = Math.max(0, Math.min(a.elevation_m, sampleTerrainHeight(x, z)));
        const h = a.elevation_m + 0.7 - ground;
        const thick = h > 1.5 ? 3 : 1;
        posts.push(new THREE.Matrix4().makeScale(thick, h, thick).setPosition(x, ground, z));
      }
    }
    const bulbs = createLampField(`APT_${a.id}_RunwayLights_Bulbs`, lamps, a.heading_deg, bulbGeo, true);
    disposables.push(bulbs.material, bulbs.mesh.geometry, bulbs.mesh);
    registerAirportLamps(a.id, bulbs.material);
    const postMesh = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    posts.forEach((m, i) => postMesh.setMatrixAt(i, m));
    postMesh.instanceMatrix.needsUpdate = true;
    postMesh.computeBoundingSphere();
    postMesh.name = `APT_${a.id}_RunwayLights_Fixtures`;
    disposables.push(postMesh);
    fixtures.push({ mesh: postMesh, x: a.x, z: a.z, r: hl + 900 });
    const g = new THREE.Group();
    g.name = `APT_${a.id}_RunwayLights`;
    g.userData.lightMaterials = [bulbs.material];
    g.add(bulbs.mesh, postMesh);
    group.add(g);
  };
  getAirports().forEach(build);

  // PAPI：每盞一個燈箱（兩個透鏡），燈面朝進場方向
  const papiLamps: Array<{ mat: THREE.MeshBasicMaterial; lens: THREE.Mesh[]; p: WorldPapi; unit: number; pos: THREE.Vector3 }> = [];
  for (const p of getPapi()) {
    const yaw = -(p.approach_heading_deg * Math.PI) / 180; // 本地 -Z 指向落地方向，燈面（+Z）朝向進場的飛機
    for (const u of p.units) {
      const unit = new THREE.Group();
      unit.position.set(u.x, p.y - 0.5, u.z);
      unit.rotation.y = yaw;
      const box = new THREE.Mesh(papiBoxGeo, papiMat);
      box.position.y = 0.58;
      const leg = new THREE.Mesh(papiLegGeo, papiMat);
      leg.position.y = 0.2;
      box.castShadow = true;
      unit.add(box, leg);
      const mat = new THREE.MeshBasicMaterial({ color: RED.clone(), toneMapped: false });
      disposables.push(mat);
      const lens = [-0.32, 0.32].map((x, i) => {
        const lamp = new THREE.Mesh(papiGeo, mat);
        lamp.name = i === 0 ? `APT_${p.airport}_PAPI_${p.runway}_${u.id}` : `APT_${p.airport}_PAPI_${p.runway}_${u.id}b`;
        lamp.position.set(x, 0.6, 0.48);
        unit.add(lamp);
        return lamp;
      });
      papiLamps.push({ mat, lens, p, unit: u.id, pos: new THREE.Vector3(u.x, p.y + 0.1, u.z) });
      group.add(unit);
    }
  }

  let papiGain = 1;
  // 航空紅：不含綠色成分，否則經色調映射後偏橘；亮度也低於白光（實際燈具紅光段的光強較低）
  const papiRed = new THREE.Color().setRGB(0.80, 0.0, 0.012, THREE.LinearSRGBColorSpace);
  const papiWhite = new THREE.Color(0xfff6e4);
  const update = (cam: THREE.Vector3) => {
    for (const f of fixtures) f.mesh.visible = Math.hypot(cam.x - f.x, cam.z - f.z) < f.r + FIXTURE_RANGE_M;
    for (const l of papiLamps) {
      const dx = cam.x - l.pos.x;
      const dz = cam.z - l.pos.z;
      const dist = Math.hypot(dx, dz);
      const near = dist < 20000;
      for (const m of l.lens) m.visible = near;
      if (!near) continue;
      const elev = (Math.atan2(cam.y - l.pos.y, Math.max(1, dist)) * 180) / Math.PI;
      l.mat.color.lerpColors(papiRed, papiWhite, papiWhiteness(l.unit, l.p.glide_deg, elev)).multiplyScalar(papiGain);
      // 遠處維持約 1.3 像素半徑（以 50° 視角、900 像素高估算），PAPI 為高強度燈具，5 km 外仍須分辨紅白
      const s = Math.max(1, (dist * 0.0013) / 0.16);
      for (const m of l.lens) m.scale.setScalar(s);
    }
  };

  const setTimeOfDay = (mode: 'day' | 'dusk') => {
    for (const id of registry.keys()) setRunwayLightIntensity(id, mode === 'day' ? DAY_LEVEL : 1);
    papiGain = mode === 'day' ? 1.15 : 1.7;
  };
  setTimeOfDay('day');

  return {
    group,
    setTimeOfDay,
    update,
    dispose: () => {
      registry.clear();
      disposables.forEach((d) => d.dispose());
    },
  };
}
