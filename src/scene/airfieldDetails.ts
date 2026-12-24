import * as THREE from 'three';
import { getAirports, sampleTerrainHeight, type WorldAirport } from '../sim/terrainData';
import { REGIONAL_AIRPORTS } from './airportSite';
import { approachRows } from '../sim/approachLights';

/**
 * 機場地面細節（Q2 機場升級，全部機場共用、依世界資料自動產生）：
 * - 滑行道標誌牌：平行滑行道每個連接道入口一組（紅底白字的跑道等待位置標誌＋黃底黑字的位置標誌）。
 * - 進場燈架：進場燈中心線每排的橫桿（5 燈 barrette 的支架）與 300 m 處的橫排燈架。
 * - 儀降天線：兩端跑道各一組航向台天線陣列（跑道末端外 300 m）與下滑台天線桿（跑道頭內 300 m、跑道右側 120 m）。
 * 配置為 ICAO 一般規格的簡化（距離、尺寸、標誌文字均需驗證）；各類零件以 InstancedMesh 合併，
 * 全部機場合計 4 次繪製呼叫。
 */
/** 主機場連接道在跑道中心線旁 75 m 處的 along 座標（公尺）；與 airport_kit.glb 的 APT_Site_main extras.exits 相同（單元測試核對） */
export const MAIN_AIRPORT_EXITS: readonly number[] = [-1421.0, -1246.4, -443.7, -253.0, 204.3, 235.1, 661.2, 1061.7, 1440.0];

export interface AirfieldDetailsBundle {
  group: THREE.Group;
  dispose: () => void;
}

/** 標誌牌貼圖：左半紅底白字（跑道等待位置），右半黃底黑字（滑行道位置） */
function createSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c8102e';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#ffd200';
  ctx.fillRect(128, 0, 128, 64);
  ctx.fillStyle = '#111111';
  ctx.fillRect(132, 4, 120, 56);
  ctx.fillStyle = '#ffd200';
  ctx.font = 'bold 40px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('A', 192, 34);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('RWY', 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildAirfieldDetails(): AirfieldDetailsBundle {
  const group = new THREE.Group();
  group.name = 'AirfieldDetails';
  const disposables: Array<{ dispose: () => void }> = [];
  const signTex = createSignTexture();
  const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.15 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 0.55, metalness: 0.6 });
  const antennaMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.3 });
  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  // 標誌牌：正面（+Z、−Z）貼整張標誌，側面與頂面也用同一貼圖（尺寸小，遠看不明顯）
  const signGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  disposables.push(signTex, signMat, steelMat, antennaMat, unitBox, signGeo);

  const dummy = new THREE.Object3D();
  const signs: THREE.Matrix4[] = [];
  const frames: THREE.Matrix4[] = [];
  const antennas: THREE.Matrix4[] = [];
  const antennaColors: THREE.Color[] = [];
  const RED = new THREE.Color(0xd23a2a);
  const WHITE = new THREE.Color(0xf2f2f2);
  const GREY = new THREE.Color(0x9aa1a8);

  const place = (a: WorldAirport, along: number, across: number, w: number, h: number, d: number, yawOffset: number, lift = 0, groundAt?: number) => {
    const t = (a.heading_deg * Math.PI) / 180;
    const fx = Math.sin(t);
    const fz = -Math.cos(t);
    const x = a.x + fx * along - fz * across;
    const z = a.z + fz * along + fx * across;
    const y = groundAt ?? a.elevation_m;
    dummy.position.set(x, y + lift, z);
    dummy.rotation.set(0, -t + yawOffset, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  };

  for (const a of getAirports()) {
    const L = a.length_m;
    const W = a.width_m;
    const regional = REGIONAL_AIRPORTS[a.id];
    const side = regional?.side ?? a.taxiway_side ?? 1;
    // 滑行道連接道入口（與 secondaryAirports.ts 的連接道位置一致）：跑道邊外 40 m，牌面朝滑行道
    // 有實際配置場站的機場：位置取自場站 GLB 的 exits；其餘（主題島）每 520 m 一組
    const exits: number[] = [];
    if (a.id === 'main') exits.push(...MAIN_AIRPORT_EXITS);
    else if (regional) exits.push(...regional.exits);
    else for (let d = -L / 2 + 150; d <= L / 2 - 150; d += 520) exits.push(d);
    for (const d of exits) {
      for (const off of [-14, 14]) {
        signs.push(place(a, d + off, side * (W / 2 + 40), 3.4, 1.0, 0.35, Math.PI / 2, 0.5));
        // 兩支腳
        frames.push(place(a, d + off - 1.1, side * (W / 2 + 40), 0.12, 0.5, 0.12, 0));
        frames.push(place(a, d + off + 1.1, side * (W / 2 + 40), 0.12, 0.5, 0.12, 0));
      }
    }
    for (const s of [-1, 1] as const) {
      // 進場燈架：中心線每 60 m 一支 4.5 m 橫桿；300 m 處 30 m 橫排。燈架高度與 airportLights.ts 的燈座一致（燈泡在跑道標高 +0.75 m）
      for (let k = 1; k <= approachRows(a.id, s); k++) {
        const along = s * (L / 2 + k * 60);
        frames.push(place(a, along, 0, 4.5, 0.18, 0.18, 0, 0.5));
      }
      frames.push(place(a, s * (L / 2 + 300), 0, 31, 0.22, 0.22, 0, 0.5));
      // 航向台天線陣列：落地方向的跑道末端外 300 m（s = 1 表示落地方向沿航向，末端在 +L/2 外）
      const locAlong = s * (L / 2 + 300);
      const tt = (a.heading_deg * Math.PI) / 180;
      const lx = a.x + Math.sin(tt) * locAlong;
      const lz = a.z - Math.cos(tt) * locAlong;
      const locGround = Math.min(a.elevation_m, Math.max(0, sampleTerrainHeight(lx, lz)));
      for (let i = -6; i <= 6; i++) {
        antennas.push(place(a, locAlong, i * 3.2, 0.25, 3.2 + (a.elevation_m - locGround), 0.25, 0, 0, locGround));
        antennaColors.push(WHITE);
      }
      antennas.push(place(a, locAlong, 0, 40, 0.3, 0.6, 0, 2.6));
      antennaColors.push(RED);
      antennas.push(place(a, locAlong + s * 12, 0, 5, 2.6, 3.5, 0)); // 設備房
      antennaColors.push(GREY);
      // 下滑台：落地跑道頭（反向端）內 300 m、跑道右側 120 m；15 m 桅杆，紅白相間
      const thrAlong = -s * L / 2;
      const gsAlong = thrAlong + s * 300;
      const right = s * (W / 2 + 120);
      for (let seg = 0; seg < 5; seg++) {
        antennas.push(place(a, gsAlong, right, 0.6, 3, 0.6, 0, seg * 3));
        antennaColors.push(seg % 2 ? WHITE : RED);
      }
      antennas.push(place(a, gsAlong, right + s * 6, 3.5, 2.6, 3, 0));
      antennaColors.push(GREY);
    }
  }

  const add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[]) => {
    if (!mats.length) return;
    const m = new THREE.InstancedMesh(geo, mat, mats.length);
    m.name = name;
    mats.forEach((mm, i) => m.setMatrixAt(i, mm));
    colors?.forEach((c, i) => m.setColorAt(i, c));
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  };
  add('APT_TaxiSigns', signGeo, signMat, signs);
  add('APT_ApproachLightFrames', unitBox, steelMat, frames);
  add('APT_IlsAntennas', unitBox, antennaMat, antennas, antennaColors);

  return { group, dispose: () => disposables.forEach((d) => d.dispose()) };
}
