/**
 * 海面景物（世界地圖重排計畫 W3，2026-12-18）
 *
 * 內容：
 * - 船隻：貨櫃輪、渡輪／近海貨船、漁船。固定數量的船隻池分布在相機周邊 26 km 內的開放海面，
 *   離開 32 km 即移到相機周邊的新位置。大船沿航向移動、遇陸地轉向；漁船成群停泊，夜間點亮集魚燈。
 * - 離岸風場：彰化外海、苗栗外海兩處（位置依公開資料概略設定，需驗證）。
 * - 海豚與鯨魚：花蓮、龜山島外海的海豚群會週期性躍出水面；花蓮外海的鯨魚會定時浮出並噴氣。
 * - 燈塔：北海岸、東北角與高雄港口的燈塔，夜間閃光（鵝鑾鼻燈塔在 southLandmarks.ts）。
 *
 * 燈光 Points 為自訂著色器，已支援對數深度緩衝（renderSetup 啟用 logarithmicDepthBuffer）。
 * 繪製呼叫：所有實體以一個 BatchedMesh 繪製（支援 WEBGL_multi_draw 時為 1 次），
 * 燈光與噴氣以一個 Points 繪製，船尾浪以一個 InstancedMesh 繪製，合計約 3 次。
 *
 * 尺寸為一般船舶與風機的代表值（1:1），模型為泛用造型，不代表特定船公司或廠牌。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleTerrainHeight } from '../sim/terrainData';

export interface SeaSceneryBundle {
  group: THREE.Group;
  update: (camera: THREE.Vector3, elapsed: number, dt: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

/** 台灣本島投影（水平 0.5 倍）：經緯度 → 遊戲座標（與 tools/world 腳本一致） */
export function taiwanLonLatToGame(lon: number, lat: number): { x: number; z: number } {
  return {
    x: (lon - 121.2328) * 111320 * Math.cos((25.0777 * Math.PI) / 180) * 0.5,
    z: 1380 + (25.0777 - lat) * 110950 * 0.5,
  };
}

/** 水深夠的海面（地形低於海面 depth 公尺以下） */
export function isOpenWater(x: number, z: number, depth = 4): boolean {
  return sampleTerrainHeight(x, z) < -depth;
}

// ---------------------------------------------------------------------------
// 幾何（皆為非索引、含 position／normal／color，可放進同一個 BatchedMesh）
// ---------------------------------------------------------------------------
function colored(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  g.deleteAttribute('uv');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return colored(g, hex);
}

/** 船殼：俯視為尖艏外形（長 len、寬 beam），由吃水線下 draft 到乾舷 freeboard；船艏朝 −Z */
function hull(len: number, beam: number, draft: number, freeboard: number, hex: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const hl = len / 2;
  const hb = beam / 2;
  s.moveTo(-hb, hl);
  s.lineTo(hb, hl);
  s.lineTo(hb, -hl + len * 0.18);
  s.quadraticCurveTo(hb * 0.55, -hl + len * 0.02, 0, -hl);
  s.quadraticCurveTo(-hb * 0.55, -hl + len * 0.02, -hb, -hl + len * 0.18);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: draft + freeboard, bevelEnabled: false, curveSegments: 4 });
  // Shape 在 XY 平面、擠出沿 +Z → 轉成 XZ 平面、擠出沿 +Y
  g.rotateX(Math.PI / 2);
  g.translate(0, freeboard, 0);
  // rotateX(+90°) 讓擠出方向朝 −Y，平移後頂面在 freeboard、底面在 −draft
  return colored(g, hex);
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error('seaScenery：幾何合併失敗');
  return g;
}

function containerShipGeometry(): THREE.BufferGeometry {
  const parts = [hull(220, 32, 9, 12, 0x5a1f1c), box(31.6, 1.2, 205, 0, 12.6, 4, 0x2a2e33)];
  const colors = [0x8c2f24, 0x2d5f8a, 0x3f7d4a, 0xb58a2a, 0x7a7f86, 0x9a4b2a];
  // 貨櫃堆（艙蓋上 7 排，每排高度不一）
  for (let i = 0; i < 7; i++) {
    const zc = -72 + i * 22;
    const h = 8 + ((i * 5) % 4) * 2.6;
    parts.push(box(27, h, 18, 0, 13.2 + h / 2, zc, colors[i % colors.length]));
  }
  // 船橋與煙囪（船尾）
  parts.push(box(30, 22, 14, 0, 24, 88, 0xe8e8e4));
  parts.push(box(34, 2, 6, 0, 33.5, 84, 0xe8e8e4));
  parts.push(box(6, 10, 6, 0, 40, 96, 0x2b2b2b));
  return merge(parts);
}

function ferryGeometry(): THREE.BufferGeometry {
  return merge([
    hull(120, 21, 5, 8, 0xf2f2ee),
    box(20.4, 1.6, 100, 0, 7.4, 4, 0x2f5d9a),
    box(19, 7, 78, 0, 11.5, 10, 0xf2f2ee),
    box(17, 5, 46, 0, 17.5, 4, 0xf2f2ee),
    box(15, 2.2, 10, 0, 21.1, -14, 0x1c2430),
    box(4, 7, 5, 0, 23, 26, 0x2f5d9a),
  ]);
}

function fishingBoatGeometry(): THREE.BufferGeometry {
  const mast = new THREE.CylinderGeometry(0.18, 0.22, 9, 6);
  mast.translate(0, 8, -3);
  // 集魚燈支架
  const boom = new THREE.BoxGeometry(6.5, 0.25, 0.25);
  boom.translate(0, 9.5, -3);
  return merge([
    hull(24, 6.2, 1.8, 2.2, 0x2f6e8e),
    box(6, 0.6, 22, 0, 2.2, 0.6, 0xd8d4c8),
    box(4.6, 3.2, 5.5, 0, 4.1, 5, 0xf0eee8),
    colored(mast, 0xdadada),
    colored(boom, 0xdadada),
  ]);
}

function dolphinGeometry(): THREE.BufferGeometry {
  const body = new THREE.SphereGeometry(0.5, 10, 6);
  body.scale(0.7, 0.62, 2.6);
  const fin = new THREE.ConeGeometry(0.18, 0.5, 4);
  fin.translate(0, 0.52, 0.1);
  const tail = new THREE.BoxGeometry(0.9, 0.06, 0.3);
  tail.translate(0, 0, 1.4);
  return merge([colored(body, 0x6d7a86), colored(fin, 0x5d6a76), colored(tail, 0x5d6a76)]);
}

function whaleGeometry(): THREE.BufferGeometry {
  const body = new THREE.SphereGeometry(1, 12, 8);
  body.scale(2.0, 1.6, 7.5);
  const fin = new THREE.ConeGeometry(0.35, 0.9, 4);
  fin.translate(0, 1.6, 2.5);
  const fluke = new THREE.BoxGeometry(4, 0.2, 1.2);
  fluke.translate(0, 0, 7.6);
  return merge([colored(body, 0x39434c), colored(fin, 0x313a42), colored(fluke, 0x313a42)]);
}

/** 離岸風機塔架＋機艙（輪轂高約 110 m） */
function turbineTowerGeometry(): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(4.2, 4.6, 14, 10);
  base.translate(0, 5, 0);
  const tower = new THREE.CylinderGeometry(2.4, 3.6, 100, 10);
  tower.translate(0, 60, 0);
  return merge([colored(base, 0xe0b42a), colored(tower, 0xf1f1ef), box(4.2, 4.4, 12, 0, 111, 2.5, 0xf1f1ef)]);
}

/** 三葉轉子（直徑約 150 m），以實例矩陣繞本地 Z 旋轉 */
function rotorGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const hub = new THREE.SphereGeometry(2.4, 8, 6);
  hub.scale(1, 1, 1.5);
  parts.push(colored(hub, 0xf1f1ef));
  for (let k = 0; k < 3; k++) {
    const blade = new THREE.BoxGeometry(2.6, 74, 0.6);
    blade.translate(0, 39, 0);
    blade.rotateZ((k * 2 * Math.PI) / 3);
    parts.push(colored(blade, 0xf4f4f2));
  }
  return merge(parts);
}

function lighthouseGeometry(): THREE.BufferGeometry {
  const tower = new THREE.CylinderGeometry(2.6, 3.6, 18, 12);
  tower.translate(0, 9, 0);
  const band = new THREE.CylinderGeometry(2.75, 2.95, 3, 12);
  band.translate(0, 12, 0);
  const lantern = new THREE.CylinderGeometry(1.9, 1.9, 3, 10);
  lantern.translate(0, 19.5, 0);
  const cap = new THREE.ConeGeometry(2.3, 2.2, 10);
  cap.translate(0, 22.1, 0);
  return merge([colored(tower, 0xf4f2ec), colored(band, 0xb3322b), colored(lantern, 0x30363c), colored(cap, 0xb3322b), box(9, 4, 7, 4, 2, 4, 0xe8e4da)]);
}

// ---------------------------------------------------------------------------
// 擺放資料
// ---------------------------------------------------------------------------
/** 離岸風場（彰化外海、苗栗外海）：中心經緯度、排列與間距（遊戲公尺），需驗證 */
export const WIND_FARMS = [
  { id: 'changhua', lon: 120.24, lat: 24.12, rows: 6, cols: 8, spacing: 560, headingDeg: 20 },
  { id: 'miaoli', lon: 120.78, lat: 24.71, rows: 3, cols: 7, spacing: 520, headingDeg: 30 },
] as const;

/** 燈塔：北海岸、東北角、高雄港口（經緯度依公開資料概略設定，需驗證） */
export const LIGHTHOUSES = [
  { id: 'fugui_cape', lon: 121.5365, lat: 25.2975 },
  { id: 'bitou_cape', lon: 121.9225, lat: 25.1285 },
  { id: 'sandiao_cape', lon: 121.9962, lat: 25.0097 },
  { id: 'qihou', lon: 120.2695, lat: 22.6145 },
] as const;

/** 海豚群與鯨魚的活動中心（遊戲座標）：花蓮外海、龜山島外海 */
const DOLPHIN_PODS = [
  { x: 27500, z: 62000, n: 7 },
  { x: 40500, z: 13000, n: 6 },
];
const WHALES = [{ x: 34000, z: 72000 }];

/** 船隻池：數量固定，分布在相機周邊；離相機太遠的船移到相機周邊的新位置（世界很大，固定擺放會太稀疏） */
const SHIP_POOL: Record<'container' | 'ferry' | 'fishing', number> = { container: 14, ferry: 10, fishing: 64 };
/** 船隻分布半徑：重新擺放時距相機 SHIP_RESPAWN_MIN_M～SHIP_POOL_RADIUS_M；超過 SHIP_RECYCLE_M 就回收 */
const SHIP_POOL_RADIUS_M = 26000;
const SHIP_RESPAWN_MIN_M = 9000;
const SHIP_RECYCLE_M = 32000;

/** 以名稱決定的亂數（每次啟動景物位置相同） */
function rng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

type ShipKind = 'container' | 'ferry' | 'fishing';
interface Ship {
  kind: ShipKind;
  id: number;
  x: number;
  z: number;
  heading: number; // 弧度，0 = 朝 −Z（北）
  speed: number; // m/s
  probeT: number;
  bob: number;
  wake: number; // 船尾浪實例索引（-1 表示無）
  placed: boolean;
}

const SHIP_SPEC: Record<ShipKind, { speed: [number, number]; length: number; beam: number }> = {
  container: { speed: [7, 10], length: 220, beam: 32 },
  ferry: { speed: [8, 11], length: 120, beam: 21 },
  fishing: { speed: [0, 0.6], length: 24, beam: 6 },
};


export function buildSeaScenery(): SeaSceneryBundle {
  const group = new THREE.Group();
  group.name = 'SeaScenery';
  const rand = rng(20261218);

  const geos = {
    container: containerShipGeometry(),
    ferry: ferryGeometry(),
    fishing: fishingBoatGeometry(),
    dolphin: dolphinGeometry(),
    whale: whaleGeometry(),
    turbine: turbineTowerGeometry(),
    rotor: rotorGeometry(),
    lighthouse: lighthouseGeometry(),
  };

  // ---- 擺放：船隻先建立實例，第一次更新時才依相機位置擺放 ----
  const ships: Ship[] = [];
  for (const kind of ['container', 'ferry', 'fishing'] as const) {
    for (let i = 0; i < SHIP_POOL[kind]; i++) {
      const spec = SHIP_SPEC[kind];
      ships.push({ kind, id: -1, x: 0, z: 0, heading: 0, speed: spec.speed[0] + rand() * (spec.speed[1] - spec.speed[0]), probeT: rand() * 2, bob: rand() * Math.PI * 2, wake: -1, placed: false });
    }
  }
  /** 把船放到相機周邊的開放海面；漁船以 5～8 艘為一群聚集 */
  let fleetX = 0;
  let fleetZ = 0;
  let fleetLeft = 0;
  const place = (s: Ship, cam: THREE.Vector3, minR: number): void => {
    for (let tries = 0; tries < 24; tries++) {
      let x: number;
      let z: number;
      if (s.kind === 'fishing' && fleetLeft > 0) {
        x = fleetX + (rand() - 0.5) * 1600;
        z = fleetZ + (rand() - 0.5) * 1600;
      } else {
        const ang = rand() * Math.PI * 2;
        const r = minR + Math.sqrt(rand()) * (SHIP_POOL_RADIUS_M - minR);
        x = cam.x + Math.cos(ang) * r;
        z = cam.z + Math.sin(ang) * r;
      }
      if (!isOpenWater(x, z, s.kind === 'fishing' ? 3 : 12)) continue;
      if (s.kind === 'fishing') {
        if (fleetLeft <= 0) {
          fleetX = x;
          fleetZ = z;
          fleetLeft = 5 + Math.floor(rand() * 4);
        }
        fleetLeft--;
      }
      s.x = x;
      s.z = z;
      // 海峽（本島西側）大船以南北向航行為主
      s.heading = s.kind === 'container' && x < -20000 ? (rand() < 0.5 ? 0 : Math.PI) + (rand() - 0.5) * 0.35 : rand() * Math.PI * 2;
      s.placed = true;
      return;
    }
    s.placed = false;
  };
  const lastCam = new THREE.Vector3(Infinity, 0, Infinity);

  const turbines: Array<{ x: number; z: number; yaw: number; rotorId: number; phase: number; rpm: number }> = [];
  for (const farm of WIND_FARMS) {
    const c = taiwanLonLatToGame(farm.lon, farm.lat);
    const h = (farm.headingDeg * Math.PI) / 180;
    const ax = Math.cos(h);
    const az = Math.sin(h);
    for (let r = 0; r < farm.rows; r++) {
      for (let k = 0; k < farm.cols; k++) {
        const u = (k - (farm.cols - 1) / 2) * farm.spacing;
        const v = (r - (farm.rows - 1) / 2) * farm.spacing;
        const x = c.x + u * ax - v * az;
        const z = c.z + u * az + v * ax;
        if (!isOpenWater(x, z, 5)) continue;
        // 東北季風為主：轉子面朝東北（約 30°）
        turbines.push({ x, z, yaw: (30 * Math.PI) / 180, rotorId: -1, phase: rand() * Math.PI * 2, rpm: 9 + rand() * 2 });
      }
    }
  }

  const lighthouses: Array<{ x: number; z: number; y: number; period: number }> = [];
  for (const lh of LIGHTHOUSES) {
    const p = taiwanLonLatToGame(lh.lon, lh.lat);
    // 投影後若落在海上，往周邊找最近的陸地
    let best: { x: number; z: number; y: number } | null = null;
    for (let rr = 0; rr <= 1500 && !best; rr += 100) {
      for (let a = 0; a < 16; a++) {
        const x = p.x + Math.cos((a / 16) * Math.PI * 2) * rr;
        const z = p.z + Math.sin((a / 16) * Math.PI * 2) * rr;
        const y = sampleTerrainHeight(x, z);
        if (y > 3) {
          best = { x, z, y };
          break;
        }
        if (rr === 0) break;
      }
    }
    if (best) lighthouses.push({ ...best, period: 6 + lighthouses.length * 2.5 });
  }

  const dolphins: Array<{ cx: number; cz: number; heading: number; phase: number; period: number; id: number }> = [];
  for (const pod of DOLPHIN_PODS) {
    for (let i = 0; i < pod.n; i++) {
      dolphins.push({ cx: pod.x + (rand() - 0.5) * 120, cz: pod.z + (rand() - 0.5) * 120, heading: rand() * Math.PI * 2, phase: rand() * 10, period: 5 + rand() * 3, id: -1 });
    }
  }
  const whales = WHALES.map((w) => ({ ...w, heading: rand() * Math.PI * 2, id: -1 }));

  // ---- BatchedMesh：所有實體一次繪製 ----
  const counts = {
    container: ships.filter((s) => s.kind === 'container').length,
    ferry: ships.filter((s) => s.kind === 'ferry').length,
    fishing: ships.filter((s) => s.kind === 'fishing').length,
    dolphin: dolphins.length,
    whale: whales.length,
    turbine: turbines.length,
    rotor: turbines.length,
    lighthouse: lighthouses.length,
  };
  const keys = Object.keys(geos) as Array<keyof typeof geos>;
  const maxInstances = keys.reduce((a, k) => a + counts[k], 0);
  const maxVerts = keys.reduce((a, k) => a + geos[k].getAttribute('position').count, 0);
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0.08 });
  const batch = new THREE.BatchedMesh(Math.max(1, maxInstances), Math.max(3, maxVerts), 0, material);
  batch.name = 'SeaScenery_Batch';
  // 船隻池會跟著相機重新配置，setMatrixAt 不會更新整批邊界球；
  // 關閉整批剔除，改由 perObjectFrustumCulled 逐實例剔除，避免整批被誤剔除。
  batch.frustumCulled = false;
  batch.perObjectFrustumCulled = true;
  batch.castShadow = false;
  batch.receiveShadow = true;
  const geoId = {} as Record<keyof typeof geos, number>;
  for (const k of keys) geoId[k] = batch.addGeometry(geos[k]);
  group.add(batch);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const setTRS = (id: number, x: number, y: number, z: number, yaw: number, pitch = 0, roll = 0) => {
    e.set(pitch, yaw, roll, 'YXZ');
    q.setFromEuler(e);
    m4.compose(pos.set(x, y, z), q, one);
    batch.setMatrixAt(id, m4);
  };
  /** 船艏朝 −Z：航向 heading（0 = 北）對應繞 Y 軸 −heading */
  const shipYaw = (heading: number) => -heading;

  for (const s of ships) {
    s.id = batch.addInstance(geoId[s.kind]);
    batch.setVisibleAt(s.id, false);
    if (s.kind === 'fishing') batch.setColorAt(s.id, new THREE.Color().setHSL(0.55 + rand() * 0.1, 0.25, 0.75 + rand() * 0.2));
  }
  for (const t of turbines) {
    const tid = batch.addInstance(geoId.turbine);
    setTRS(tid, t.x, 0, t.z, t.yaw);
    t.rotorId = batch.addInstance(geoId.rotor);
  }
  for (const lh of lighthouses) setTRS(batch.addInstance(geoId.lighthouse), lh.x, lh.y - 0.5, lh.z, 0);
  for (const d of dolphins) d.id = batch.addInstance(geoId.dolphin);
  for (const w of whales) w.id = batch.addInstance(geoId.whale);

  // ---- 船尾浪：每艘移動中的大船一片拉長的白色漸層 ----
  const wakeCanvas = document.createElement('canvas');
  wakeCanvas.width = 64;
  wakeCanvas.height = 256;
  {
    const ctx = wakeCanvas.getContext('2d');
    if (ctx) {
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      // V 字形尾浪：中央較亮、向兩側擴散
      for (let y = 0; y < 256; y++) {
        const half = 6 + (y / 256) * 26;
        ctx.globalAlpha = 1;
        ctx.fillRect(32 - half, y, half * 2, 1);
      }
    }
  }
  const wakeTex = new THREE.CanvasTexture(wakeCanvas);
  wakeTex.colorSpace = THREE.SRGBColorSpace;
  const wakeGeo = new THREE.PlaneGeometry(1, 1);
  wakeGeo.rotateX(-Math.PI / 2);
  wakeGeo.translate(0, 0, 0.5); // 由船尾向後延伸
  const wakeMat = new THREE.MeshBasicMaterial({ map: wakeTex, transparent: true, depthWrite: false, opacity: 0.55 });
  const movers = ships.filter((s) => s.kind !== 'fishing');
  const wakes = new THREE.InstancedMesh(wakeGeo, wakeMat, Math.max(1, movers.length));
  wakes.name = 'SeaScenery_Wakes';
  wakes.frustumCulled = false;
  wakes.renderOrder = 1;
  movers.forEach((s, i) => (s.wake = i));
  wakes.count = movers.length;
  group.add(wakes);

  // ---- 燈光與噴氣：單一 Points ----
  // 每個點：位置、顏色、大小（公尺）、閃爍型態（0 恆亮、1 慢閃、2 燈塔閃光、3 噴氣）、相位、是否只在夜間
  interface LightPt {
    x: number;
    y: number;
    z: number;
    color: number;
    size: number;
    mode: number;
    phase: number;
    nightOnly: number;
  }
  const pts: LightPt[] = [];
  const fishingLightIdx: Array<{ ship: Ship; idx: number }> = [];
  for (const s of ships) {
    if (s.kind !== 'fishing') continue;
    fishingLightIdx.push({ ship: s, idx: pts.length });
    pts.push({ x: s.x, y: 9.5, z: s.z, color: 0xd8ffe8, size: 60, mode: 0, phase: 0, nightOnly: 1 });
  }
  for (const t of turbines) pts.push({ x: t.x, y: 116, z: t.z, color: 0xff2a1a, size: 22, mode: 1, phase: 0, nightOnly: 1 });
  lighthouses.forEach((lh, i) => pts.push({ x: lh.x, y: lh.y + 19.5, z: lh.z, color: 0xfff2c8, size: 60, mode: 2, phase: i * 1.3, nightOnly: 1 }));
  // 鯨魚噴氣：每頭 24 顆粒子（位置每幀更新）
  const spoutStart = pts.length;
  const SPOUT_N = 24;
  for (let w = 0; w < whales.length; w++) for (let i = 0; i < SPOUT_N; i++) pts.push({ x: 0, y: -100, z: 0, color: 0xffffff, size: 2.2, mode: 3, phase: i / SPOUT_N, nightOnly: 0 });

  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(pts.length * 3);
  const pCol = new Float32Array(pts.length * 3);
  const pSize = new Float32Array(pts.length);
  const pMode = new Float32Array(pts.length);
  const pPhase = new Float32Array(pts.length);
  const pNight = new Float32Array(pts.length);
  const tmpC = new THREE.Color();
  pts.forEach((p, i) => {
    pPos.set([p.x, p.y, p.z], i * 3);
    tmpC.setHex(p.color);
    pCol.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
    pSize[i] = p.size;
    pMode[i] = p.mode;
    pPhase[i] = p.phase;
    pNight[i] = p.nightOnly;
  });
  const posAttr = new THREE.BufferAttribute(pPos, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  pGeo.setAttribute('position', posAttr);
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
  pGeo.setAttribute('aMode', new THREE.BufferAttribute(pMode, 1));
  pGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhase, 1));
  pGeo.setAttribute('aNight', new THREE.BufferAttribute(pNight, 1));
  pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
  const pUniforms = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uScale: { value: 900 },
  };
  const pMat = new THREE.ShaderMaterial({
    uniforms: pUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aMode;
      attribute float aPhase;
      attribute float aNight;
      uniform float uTime;
      uniform float uNight;
      uniform float uScale;
      varying vec3 vColor;
      varying float vAlpha;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        float on = 1.0;
        if (aMode > 0.5 && aMode < 1.5) on = step(0.5, fract(uTime * 0.5 + aPhase)) ;           // 風機航空障礙燈：每 2 秒閃一次
        else if (aMode > 1.5 && aMode < 2.5) on = smoothstep(0.82, 1.0, sin(uTime * 6.2831 / 6.0 + aPhase)); // 燈塔：約 6 秒一閃
        float vis = mix(1.0, uNight, aNight);
        vAlpha = on * vis;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 依距離衰減，但遠處保留至少 2 像素可見
        gl_PointSize = max(3.0, aSize * uScale / max(1.0, -mv.z)) * step(0.001, vAlpha);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d) * 2.0;
        // 亮核心＋柔和光暈
        float a = ((1.0 - smoothstep(0.0, 1.0, r)) * 0.55 + (1.0 - smoothstep(0.0, 0.35, r)) * 0.9) * vAlpha;
        if (a < 0.01) discard;
        // 加法混合（SRC_ALPHA, ONE）：顏色只乘一次 alpha，核心再加亮
        gl_FragColor = vec4(vColor * 1.8, min(1.0, a));
      }
    `,
    vertexColors: true,
  });
  const points = new THREE.Points(pGeo, pMat);
  points.name = 'SeaScenery_Lights';
  points.frustumCulled = false;
  points.renderOrder = 2;
  group.add(points);

  // ---- 每幀更新 ----
  const fwd = new THREE.Vector3();
  const wakeScale = new THREE.Vector3();
  let wakeDirty = true;
  const update = (cam: THREE.Vector3, elapsed: number, dt: number) => {
    pUniforms.uTime.value = elapsed;
    const step = Math.min(dt, 0.1);
    // 相機瞬移（重生、任務開始）時，船隻全部重新擺放，並允許放在近處
    const jumped = Math.hypot(cam.x - lastCam.x, cam.z - lastCam.z) > 15000;
    lastCam.copy(cam);
    if (jumped) fleetLeft = 0;
    for (const s of ships) {
      if (jumped || !s.placed || Math.hypot(cam.x - s.x, cam.z - s.z) > SHIP_RECYCLE_M) place(s, cam, jumped ? 1500 : SHIP_RESPAWN_MIN_M);
      const near = s.placed;
      batch.setVisibleAt(s.id, near);
      if (s.wake >= 0 && !near) {
        m4.makeScale(0, 0, 0);
        wakes.setMatrixAt(s.wake, m4);
        wakeDirty = true;
      }
      if (!near) continue;
      if (s.speed > 0.05) {
        s.probeT -= step;
        if (s.probeT <= 0) {
          s.probeT = 2 + (s.id % 5) * 0.2;
          const look = SHIP_SPEC[s.kind].length * 4 + 600;
          const ax = s.x + Math.sin(s.heading) * look;
          const az = s.z - Math.cos(s.heading) * look;
          if (!isOpenWater(ax, az, s.kind === 'fishing' ? 2 : 8)) s.heading += Math.PI * (0.5 + ((s.id * 37) % 10) / 20);
        }
        s.x += Math.sin(s.heading) * s.speed * step;
        s.z -= Math.cos(s.heading) * s.speed * step;
      }
      const bob = Math.sin(elapsed * 0.7 + s.bob) * (s.kind === 'fishing' ? 0.25 : 0.12);
      const roll = Math.sin(elapsed * 0.55 + s.bob * 1.7) * (s.kind === 'fishing' ? 0.05 : 0.012);
      setTRS(s.id, s.x, bob, s.z, shipYaw(s.heading), 0, roll);
      if (s.wake >= 0) {
        const spec = SHIP_SPEC[s.kind];
        const len = spec.length * 3.2;
        fwd.set(Math.sin(s.heading), 0, -Math.cos(s.heading));
        e.set(0, shipYaw(s.heading), 0);
        q.setFromEuler(e);
        m4.compose(pos.set(s.x - fwd.x * spec.length * 0.48, 0.25, s.z - fwd.z * spec.length * 0.48), q, wakeScale.set(spec.beam * 2.4, 1, len));
        wakes.setMatrixAt(s.wake, m4);
        wakeDirty = true;
      }
    }
    if (wakeDirty) {
      wakes.instanceMatrix.needsUpdate = true;
      wakeDirty = false;
    }
    // 漁船燈跟隨漁船
    for (const f of fishingLightIdx) {
      pPos[f.idx * 3] = f.ship.x;
      pPos[f.idx * 3 + 1] = f.ship.placed ? 9.5 : -1000;
      pPos[f.idx * 3 + 2] = f.ship.z;
    }
    // 風機轉子
    for (const t of turbines) {
      const near = Math.hypot(cam.x - t.x, cam.z - t.z) < 60000;
      batch.setVisibleAt(t.rotorId, near);
      if (!near) continue;
      const ang = t.phase + elapsed * ((t.rpm * 2 * Math.PI) / 60);
      // 轉子位於機艙前方（朝東北）：沿偏航方向前移 8 m
      const hx = t.x - Math.sin(t.yaw) * 8;
      const hz = t.z - Math.cos(t.yaw) * 8;
      setTRS(t.rotorId, hx, 111, hz, t.yaw, 0, ang);
    }
    // 海豚：週期性躍出水面（拋物線），水下時下沉隱藏
    for (const d of dolphins) {
      const near = Math.hypot(cam.x - d.cx, cam.z - d.cz) < 8000;
      batch.setVisibleAt(d.id, near);
      if (!near) continue;
      const t = (elapsed + d.phase) % d.period;
      const jump = 1.4; // 躍出時間（秒）
      const swim = elapsed * 4.5;
      const x = d.cx + Math.sin(d.heading) * (swim % 400) - Math.sin(d.heading) * 200;
      const z = d.cz - Math.cos(d.heading) * (swim % 400) + Math.cos(d.heading) * 200;
      if (t < jump) {
        const u = t / jump;
        const y = 4 * 2.2 * u * (1 - u) - 0.6;
        const pitch = (0.5 - u) * 1.6;
        setTRS(d.id, x, y, z, -d.heading, pitch);
      } else {
        setTRS(d.id, x, -4, z, -d.heading);
      }
    }
    // 鯨魚：每 40 秒浮出約 10 秒，浮出初期噴氣
    whales.forEach((w, wi) => {
      const near = Math.hypot(cam.x - w.x, cam.z - w.z) < 12000;
      batch.setVisibleAt(w.id, near);
      const t = elapsed % 40;
      const up = t < 10 ? Math.sin((t / 10) * Math.PI) : 0;
      const x = w.x + Math.sin(w.heading) * ((elapsed * 1.5) % 600);
      const z = w.z - Math.cos(w.heading) * ((elapsed * 1.5) % 600);
      setTRS(w.id, x, -3.2 + up * 2.6, z, -w.heading);
      for (let i = 0; i < SPOUT_N; i++) {
        const k = (spoutStart + wi * SPOUT_N + i) * 3;
        const life = (t * 1.6 + i / SPOUT_N) % 1;
        const active = near && t > 1 && t < 4;
        const spread = life * 2.2;
        pPos[k] = x + Math.sin(w.heading) * -4 + Math.cos(i * 2.4) * spread;
        pPos[k + 1] = active ? 1.5 + life * 9 - life * life * 4 : -100;
        pPos[k + 2] = z - Math.cos(w.heading) * -4 + Math.sin(i * 2.4) * spread;
      }
    });
    posAttr.needsUpdate = true;
  };

  const setTimeOfDay = (mode: 'day' | 'dusk') => {
    pUniforms.uNight.value = mode === 'day' ? 0 : 1;
  };

  return {
    group,
    update,
    setTimeOfDay,
    dispose: () => {
      batch.dispose();
      Object.values(geos).forEach((g) => g.dispose());
      material.dispose();
      wakeGeo.dispose();
      wakeMat.dispose();
      wakeTex.dispose();
      wakes.dispose();
      pGeo.dispose();
      pMat.dispose();
    },
  };
}
