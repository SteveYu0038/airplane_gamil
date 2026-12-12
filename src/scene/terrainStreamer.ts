import * as THREE from 'three';
import {
  WORLD_CONFIG,
  getTerrainRects,
  getWorldLayout,
  isWorldDataLoaded,
  sampleBiomeColor,
  sampleTerrainHeight,
} from '../sim/terrainData';

/**
 * 地形分塊串流（階段 1）：
 * - 世界切成 2 km × 2 km 的區塊，每塊 40 格（50 m 格距）。
 * - 依相機距離選擇細節層級（每格 1、2、4、8、20 個資料點），遠處自動降低面數。
 * - 區塊邊緣加「裙邊」往下延伸，遮住不同層級之間的接縫。
 * - 每幀最多重建數個區塊，避免卡頓；近的區塊優先。
 * - 北台灣主網格與附加區域（金門）各自切塊；區域之間是海，由跟隨相機的海面補滿。
 */
const CHUNK_SIZE = 2000;
const CELLS = 40;
const LOD_STEPS = [1, 2, 4, 8, 20];
/** 進入較細層級的距離門檻（公尺）；離開時乘上 1.15 的緩衝避免來回切換 */
const LOD_DIST = [2600, 6000, 12000, 24000];
const HYSTERESIS = 1.15;
const MAX_BUILDS_PER_FRAME = 4;

interface Chunk {
  prefix: string;
  cx: number;
  cz: number;
  x0: number;
  z0: number;
  lod: number;
  mesh: THREE.Mesh | null;
}

export interface TerrainStreamer {
  group: THREE.Group;
  /** 每幀呼叫，傳入相機世界座標 */
  update: (camPos: THREE.Vector3) => void;
  /** 立即把所有區塊建到目前位置應有的層級（初始化用） */
  primeAt: (pos: THREE.Vector3) => void;
  getStats: () => { chunks: number; triangles: number; pending: number };
  dispose: () => void;
}

/** 要切塊的範圍：主網格 + 各附加區域（名稱前綴用於物件命名） */
function boundsList(): Array<{ prefix: string; minX: number; maxX: number; minZ: number; maxZ: number }> {
  if (isWorldDataLoaded()) {
    const rects = getTerrainRects();
    const regions = getWorldLayout()?.regions ?? [];
    return [
      { prefix: '', minX: WORLD_CONFIG.minX, maxX: WORLD_CONFIG.maxX, minZ: WORLD_CONFIG.minZ, maxZ: WORLD_CONFIG.maxZ },
      ...rects.slice(1).map((r, i) => ({ prefix: `${regions[i]?.id ?? `region${i}`}_`, ...r })),
    ];
  }
  const h = WORLD_CONFIG.terrainSize / 2;
  return [{ prefix: '', minX: -h, maxX: h, minZ: -h, maxZ: h }];
}

const _color = new THREE.Color();

function buildChunkGeometry(x0: number, z0: number, step: number): THREE.BufferGeometry {
  const n = CELLS / step;
  const sp = (CHUNK_SIZE / CELLS) * step;
  const side = n + 1;
  const skirtCount = 4 * n;
  const vcount = side * side + skirtCount;
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const col = new Float32Array(vcount * 3);
  const uv = new Float32Array(vcount * 2);
  const eps = Math.max(25, sp * 0.5);

  for (let iz = 0; iz < side; iz++) {
    for (let ix = 0; ix < side; ix++) {
      const x = x0 + ix * sp;
      const z = z0 + iz * sp;
      const y = sampleTerrainHeight(x, z);
      const hL = sampleTerrainHeight(x - eps, z);
      const hR = sampleTerrainHeight(x + eps, z);
      const hU = sampleTerrainHeight(x, z - eps);
      const hD = sampleTerrainHeight(x, z + eps);
      const dx = (hR - hL) / (2 * eps);
      const dz = (hD - hU) / (2 * eps);
      const inv = 1 / Math.hypot(dx, 1, dz);
      const k = iz * side + ix;
      pos[k * 3] = x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = z;
      nor[k * 3] = -dx * inv;
      nor[k * 3 + 1] = inv;
      nor[k * 3 + 2] = -dz * inv;
      const c = sampleBiomeColor(y, Math.hypot(dx, dz), x, z);
      _color.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace);
      col[k * 3] = _color.r;
      col[k * 3 + 1] = _color.g;
      col[k * 3 + 2] = _color.b;
      uv[k * 2] = x / 200;
      uv[k * 2 + 1] = z / 200;
    }
  }

  const index: number[] = [];
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const a = iz * side + ix;
      const b = a + 1;
      const c = a + side;
      const d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }

  // 裙邊：沿四邊複製邊緣頂點並往下壓，與原邊緣組成垂直帶
  const skirtDepth = 15 + step * 12;
  const edge: number[] = [];
  for (let i = 0; i < n; i++) edge.push(i); // 北邊（iz = 0）由西往東
  for (let i = 0; i < n; i++) edge.push(n + i * side); // 東邊由北往南
  for (let i = 0; i < n; i++) edge.push(side * side - 1 - i); // 南邊由東往西
  for (let i = 0; i < n; i++) edge.push((n - i) * side); // 西邊由南往北
  const base = side * side;
  for (let e = 0; e < skirtCount; e++) {
    const src = edge[e];
    const dst = base + e;
    pos[dst * 3] = pos[src * 3];
    pos[dst * 3 + 1] = pos[src * 3 + 1] - skirtDepth;
    pos[dst * 3 + 2] = pos[src * 3 + 2];
    nor[dst * 3] = nor[src * 3];
    nor[dst * 3 + 1] = nor[src * 3 + 1];
    nor[dst * 3 + 2] = nor[src * 3 + 2];
    col[dst * 3] = col[src * 3];
    col[dst * 3 + 1] = col[src * 3 + 1];
    col[dst * 3 + 2] = col[src * 3 + 2];
    uv[dst * 2] = uv[src * 2];
    uv[dst * 2 + 1] = uv[src * 2 + 1];
  }
  for (let e = 0; e < skirtCount; e++) {
    const a = edge[e];
    const b = edge[(e + 1) % skirtCount];
    const sa = base + e;
    const sb = base + ((e + 1) % skirtCount);
    // 兩面都畫，避免視角在區塊外側時看到缺口
    index.push(a, sa, b, b, sa, sb, a, b, sa, b, sb, sa);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

export function createTerrainStreamer(material: THREE.Material): TerrainStreamer {
  const group = new THREE.Group();
  group.name = 'TerrainStreamer';
  const chunks: Chunk[] = [];
  for (const b of boundsList()) {
    const nx = Math.ceil((b.maxX - b.minX) / CHUNK_SIZE);
    const nz = Math.ceil((b.maxZ - b.minZ) / CHUNK_SIZE);
    for (let cz = 0; cz < nz; cz++) {
      for (let cx = 0; cx < nx; cx++) {
        chunks.push({ prefix: b.prefix, cx, cz, x0: b.minX + cx * CHUNK_SIZE, z0: b.minZ + cz * CHUNK_SIZE, lod: -1, mesh: null });
      }
    }
  }

  const desiredLod = (c: Chunk, cam: THREE.Vector3): number => {
    const cxm = c.x0 + CHUNK_SIZE / 2;
    const czm = c.z0 + CHUNK_SIZE / 2;
    // 與區塊外框的水平距離，加上相機高度的一半（高空時整體放寬）
    const dx = Math.max(0, Math.abs(cam.x - cxm) - CHUNK_SIZE / 2);
    const dz = Math.max(0, Math.abs(cam.z - czm) - CHUNK_SIZE / 2);
    const d = Math.hypot(dx, dz, Math.max(0, cam.y) * 0.5);
    let lod = LOD_DIST.length;
    for (let i = 0; i < LOD_DIST.length; i++) {
      const limit = LOD_DIST[i] * (c.lod >= 0 && c.lod <= i ? HYSTERESIS : 1);
      if (d < limit) {
        lod = i;
        break;
      }
    }
    return lod;
  };

  const setLod = (c: Chunk, lod: number) => {
    const geo = buildChunkGeometry(c.x0, c.z0, LOD_STEPS[lod]);
    if (c.mesh) {
      c.mesh.geometry.dispose();
      c.mesh.geometry = geo;
    } else {
      c.mesh = new THREE.Mesh(geo, material);
      c.mesh.name = `Terrain_${c.prefix}${c.cx}_${c.cz}`;
      c.mesh.receiveShadow = true;
      c.mesh.castShadow = false;
      c.mesh.matrixAutoUpdate = false;
      group.add(c.mesh);
    }
    c.lod = lod;
  };

  let pending = 0;
  const update = (cam: THREE.Vector3) => {
    const todo: Array<{ c: Chunk; lod: number; pri: number }> = [];
    for (const c of chunks) {
      const lod = desiredLod(c, cam);
      if (lod !== c.lod) todo.push({ c, lod, pri: lod < c.lod || c.lod < 0 ? lod : lod + 10 });
    }
    pending = todo.length;
    if (!todo.length) return;
    todo.sort((a, b2) => a.pri - b2.pri);
    for (let i = 0; i < Math.min(MAX_BUILDS_PER_FRAME, todo.length); i++) setLod(todo[i].c, todo[i].lod);
    pending -= Math.min(MAX_BUILDS_PER_FRAME, todo.length);
  };

  const primeAt = (p: THREE.Vector3) => {
    for (const c of chunks) {
      const lod = desiredLod(c, p);
      if (lod !== c.lod) setLod(c, lod);
    }
    pending = 0;
  };

  const getStats = () => {
    let triangles = 0;
    for (const c of chunks) if (c.mesh?.geometry.index) triangles += c.mesh.geometry.index.count / 3;
    return { chunks: chunks.length, triangles, pending };
  };

  return {
    group,
    update,
    primeAt,
    getStats,
    dispose: () => {
      for (const c of chunks) c.mesh?.geometry.dispose();
    },
  };
}
