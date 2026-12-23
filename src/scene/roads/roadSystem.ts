import { nightUniforms } from '../night/nightLights';
import * as THREE from 'three';
import {
  getAirportBlendFactor,
  RUNWAY_CONFIG,
  getAirports,
  getLakes,
  isInAirportSite,
  hasLandmarkSiteNear,
  isInLandmarkSite,
  isWorldDataLoaded,
  sampleTerrainHeight,
} from '../../sim/terrainData';
import type { TerrainStreamer } from '../terrainStreamer';
import { loadRoadManifest, loadRoadTile, type RoadManifest } from './roadData';
import type { WorldRect } from '../../sim/terrainData';
import {
  KIND_STYLE,
  RoadKind,
  buildRibbon,
  createSink,
  cutArea,
  type RibbonSink,
  type RoadTier,
  type RoadTile,
} from './roadTiles';

/**
 * V5 道路、鐵路與河川：依相機距離載入向量分塊（world/roads/v01/），沿地形鋪帶狀網格。
 * - 主要道路（國道～縣道）、鐵路、河川與水面在 farM 內顯示；巷道與小溪在 nearM 內顯示。
 * - 網格建置分幀執行（每幀限時），地形換細節層級時重建該分塊。
 * - 對數深度緩衝下 polygonOffset 無效，改在頂點著色器依距離略微抬高避免與地面互相穿插。
 * 資料：© OpenStreetMap contributors（ODbL-1.0），經 Overture Maps Foundation 取得。
 */

export interface RoadSettings {
  enabled: boolean;
  /** 巷道與小溪的顯示距離（m）；0 = 不顯示 */
  nearM: number;
  /** 國道、省道、主要道路、鐵路、河川的顯示距離（m）；縣道、鄉道為其一半（不小於 nearM） */
  farM: number;
}

export const ROADS_OFF: Readonly<RoadSettings> = { enabled: false, nearM: 0, farM: 0 };
/** 軟體繪製（煙霧測試）：縮小範圍 */
export const ROADS_SOFTWARE_GL: Readonly<RoadSettings> = { enabled: true, nearM: 1500, farM: 4000 };

export interface RoadStats {
  tilesLoaded: number;
  meshes: number;
  pendingBuilds: number;
  /** 累計建置耗時（ms） */
  buildMs: number;
}

type Tier = RoadTier;
const TIERS: readonly Tier[] = ['a', 'b', 'c'];

interface TileMeshes {
  road: THREE.Mesh | null;
  water: THREE.Mesh | null;
}

interface TileState {
  key: string;
  rect: WorldRect;
  cx: number;
  cz: number;
  status: 'idle' | 'loading' | 'ready' | 'error';
  data: RoadTile | null;
  meshes: Record<Tier, TileMeshes | null>;
  dirty: Record<Tier, boolean>;
  builtAt: Record<Tier, number>;
  /** 分塊附近有機場場站（需逐點檢查是否在場站內） */
  nearAirport: boolean;
  /** 分塊內有地標場地（道路不穿過 1:1 的建物；河川照常鋪） */
  nearLandmark: boolean;
  /** 下載失敗後可再試的時間（this.time，秒） */
  retryAt: number;
}

interface BuildJob {
  tile: TileState;
  tier: Tier;
  /** 排序用：層級優先，其次距離 */
  rank: number;
  line: number;
  area: number;
  road: RibbonSink;
  water: RibbonSink;
}

/** 分塊下載失敗後再試的間隔（秒） */
const RETRY_DELAY_S = 10;
const ROAD_STEP_M = 24;
const LOAD_MARGIN_M = 1500;
const RELEASE_MARGIN_M = 4000;
const MAX_CONCURRENT_LOADS = 2;
const BUILD_BUDGET_MS = 2;
const REBUILD_MIN_INTERVAL_S = 4;

const _cam = new THREE.Vector3();

function rectDistance(r: WorldRect, x: number, z: number): number {
  const dx = x < r.minX ? r.minX - x : x > r.maxX ? x - r.maxX : 0;
  const dz = z < r.minZ ? r.minZ - z : z > r.maxZ ? z - r.maxZ : 0;
  return Math.hypot(dx, dz);
}

const COMMON_VERTEX = (lift: string) => ({
  head: `
    attribute vec2 aKindW;
    attribute vec2 aRoadUv;
    varying vec2 vRoadUv;
    varying vec2 vKindW;
    varying float vCamDist;`,
  body: `
    vRoadUv = aRoadUv;
    vKindW = aKindW;
    {
      vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vCamDist = length(cameraPosition - wp);
      // 依距離抬高（對數深度下 polygonOffset 無效）
      transformed.y += ${lift};
    }`,
});

type RoadUniforms = { uNearM: { value: number }; uMidM: { value: number }; uFarM: { value: number }; uTime: { value: number } };

function createRoadMaterial(uniforms: RoadUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.45,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const v = COMMON_VERTEX('0.18 + vCamDist * 0.0007');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNearM = uniforms.uNearM;
    shader.uniforms.uMidM = uniforms.uMidM;
    shader.uniforms.uFarM = uniforms.uFarM;
    shader.uniforms.uNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${v.head}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${v.body}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNearM;
        uniform float uMidM;
        uniform float uFarM;
        uniform float uNight;
        varying vec2 vRoadUv;
        varying vec2 vKindW;
        varying float vCamDist;
        // 線條：解析不到時保持至少約一個像素寬、但依覆蓋比例降低強度（遠處標線變成淡淡的平均色，不會閃爍或消失）
        float rdLine(float x, float c, float w) {
          float fw = fwidth(x) + 1e-5;
          float we = max(w, fw * 0.7);
          float k = w / we;
          return k * smoothstep(c - we - fw * 0.5, c - we + fw * 0.5, x) * (1.0 - smoothstep(c + we - fw * 0.5, c + we + fw * 0.5, x));
        }
        // 虛線：解析不到時改為平均值
        float rdDash(float v, float period, float on) {
          return mix(step(fract(v / period), on), on, smoothstep(0.25, 0.8, fwidth(v / period)));
        }
        float rdHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float rdNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(rdHash(i), rdHash(i + vec2(1.0, 0.0)), f.x), mix(rdHash(i + vec2(0.0, 1.0)), rdHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float kind = floor(vKindW.x + 0.5);
          float width = vKindW.y;
          float u = vRoadUv.x;
          float au = abs(u);
          float v = vRoadUv.y;
          vec3 col;
          // 路面：快速道路與主要道路較深的瀝青，次要道路略淺，巷道偏水泥色
          if (kind < 2.5) col = vec3(0.034, 0.034, 0.036);
          else if (kind < 5.5) col = vec3(0.042, 0.042, 0.044);
          else if (kind < 7.5) col = vec3(0.075, 0.073, 0.068);
          else col = vec3(0.085, 0.074, 0.060); // 鐵道道碴
          // 路面不均勻（補綴、輪跡）
          col *= 0.88 + 0.24 * rdNoise(vec2(v * 0.08, u * 1.7 + kind));
          float markVis = 1.0;
          vec3 white = vec3(0.62);
          if (kind < 4.5) {
            col = mix(col, white, rdLine(au, 0.88, 0.025) * markVis);
          }
          if (kind < 2.5) {
            // 雙向分隔的快速道路：OSM 每個方向一條，畫車道虛線
            col = mix(col, white, rdLine(au, 0.31, 0.02) * rdDash(v, 12.0, 0.35) * markVis);
          } else if (kind < 3.5) {
            col = mix(col, vec3(0.62, 0.45, 0.05), rdLine(au, 0.025, 0.02) * markVis);
          } else if (kind < 5.5) {
            col = mix(col, white, rdLine(u, 0.0, 0.03) * rdDash(v, 10.0, 0.4) * markVis);
          } else if (kind > 9.5 && kind < 11.5) {
            // 兩條鋼軌與枕木
            float rails = max(rdLine(u, -0.28, 0.035), rdLine(u, 0.28, 0.035));
            float sleepers = rdDash(v, 0.65, 0.35) * step(au, 0.48);
            col = mix(col, vec3(0.09, 0.07, 0.05), sleepers * markVis * 0.6);
            col = mix(col, vec3(0.20), rails * markVis);
          }
          diffuseColor.rgb = col;
          // 邊緣反鋸齒、依層級淡出
          float aaU = fwidth(u) * 1.5 + 1e-4;
          float edge = 1.0 - smoothstep(1.0 - aaU, 1.0, au);
          float limit = (kind > 5.5 && kind < 7.5) ? uNearM : (kind > 3.5 && kind < 5.5) ? uMidM : uFarM;
          float fade = 1.0 - smoothstep(limit * 0.75, limit, vCamDist);
          diffuseColor.a = edge * fade * 0.95;
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // V9 路燈：沿路每 30 m（國道、快速道路 40 m）一盞，照亮路面成一團團光暈；
        // 解析不到單盞時改為平均亮度（遠看成為連續的光帶）。國道偏白光，其餘道路偏暖色（比例為遊戲設定）
        if (uNight > 0.001) {
          float kindN = floor(vKindW.x + 0.5);
          if (kindN < 7.5) {
            float period = kindN < 2.5 ? 40.0 : 30.0;
            float ph = vRoadUv.y / period;
            float dl = abs(fract(ph) - 0.5) * period;
            float pool = exp(-dl * dl / 130.0);
            float lod = smoothstep(0.08, 0.5, fwidth(ph));
            float lit = mix(pool, 0.42, lod);
            vec3 lampCol = kindN < 2.5 ? vec3(1.0, 0.86, 0.68) : vec3(1.0, 0.66, 0.36);
            float bright = kindN < 2.5 ? 0.55 : kindN < 5.5 ? 0.45 : 0.3;
            totalEmissiveRadiance += lampCol * bright * lit * uNight;
          }
        }`
      );
  };
  return mat;
}

function createWaterMaterial(uniforms: RoadUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.1,
    metalness: 0.1,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const v = COMMON_VERTEX('0.10 + vCamDist * 0.0005');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNearM = uniforms.uNearM;
    shader.uniforms.uMidM = uniforms.uMidM;
    shader.uniforms.uFarM = uniforms.uFarM;
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${v.head}\n varying vec2 vWaterXZ;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${v.body}\n vWaterXZ = (modelMatrix * vec4(position, 1.0)).xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNearM;
        uniform float uMidM;
        uniform float uFarM;
        uniform float uTime;
        varying vec2 vRoadUv;
        varying vec2 vKindW;
        varying float vCamDist;
        varying vec2 vWaterXZ;
        float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float kind = floor(vKindW.x + 0.5);
          float au = abs(vRoadUv.x);
          // 台灣河川多含泥沙：偏綠褐；水庫湖泊較清、偏藍綠
          vec3 col = kind > 30.5 ? vec3(0.050, 0.100, 0.110) : vec3(0.085, 0.105, 0.090);
          // 岸邊較淺
          col = mix(col, vec3(0.14, 0.13, 0.10), smoothstep(0.55, 1.0, au) * 0.6);
          diffuseColor.rgb = col;
          float aaU = fwidth(vRoadUv.x) * 1.5 + 1e-4;
          float edge = 1.0 - smoothstep(1.0 - aaU, 1.0, au);
          float limit = kind > 21.5 && kind < 22.5 ? uNearM : kind > 20.5 && kind < 21.5 ? uMidM : uFarM;
          float fade = 1.0 - smoothstep(limit * 0.75, limit, vCamDist);
          diffuseColor.a = edge * fade * 0.92;
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // 細小水波（近處）
          float d = 1.0 - smoothstep(200.0, 1500.0, vCamDist);
          vec2 p = vWaterXZ * 0.35;
          float e = 0.5;
          float n0 = wNoise(p + vec2(uTime * 0.4, uTime * 0.25));
          float nx = wNoise(p + vec2(e, 0.0) + vec2(uTime * 0.4, uTime * 0.25)) - n0;
          float nz = wNoise(p + vec2(0.0, e) + vec2(uTime * 0.4, uTime * 0.25)) - n0;
          vec3 nW = normalize(vec3(-nx * 0.6 * d, 1.0, -nz * 0.6 * d));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`
      );
  };
  return mat;
}

export class RoadSystem {
  readonly group = new THREE.Group();
  private settings: RoadSettings = { ...ROADS_OFF };
  private manifest: RoadManifest | null = null;
  private manifestState: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private readonly tiles = new Map<string, TileState>();
  private loading = 0;
  private scanTimer = 0;
  private time = 0;
  private readonly jobs: BuildJob[] = [];
  private buildMs = 0;
  private lastUpdateMs = 0;
  private readonly uniforms = { uNearM: { value: 0 }, uMidM: { value: 0 }, uFarM: { value: 0 }, uTime: { value: 0 } };
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly waterMat: THREE.MeshStandardMaterial;
  private disposed = false;

  constructor(private readonly terrain: TerrainStreamer) {
    this.group.name = 'Roads';
    this.roadMat = createRoadMaterial(this.uniforms);
    this.waterMat = createWaterMaterial(this.uniforms);
    terrain.onSurfaceChanged((r) => {
      for (const t of this.tiles.values()) {
        if (r.maxX < t.rect.minX || r.minX > t.rect.maxX || r.maxZ < t.rect.minZ || r.minZ > t.rect.maxZ) continue;
        for (const tier of TIERS) if (t.meshes[tier]) t.dirty[tier] = true;
      }
    });
  }

  /** B 層顯示距離；低畫質（近距 0）只顯示 A 層，B 層也關閉 */
  private get midM(): number {
    if (this.settings.nearM <= 0) return 0;
    return Math.max(this.settings.nearM, this.settings.farM * 0.5);
  }

  apply(settings: RoadSettings): void {
    this.settings = { ...settings };
    this.uniforms.uNearM.value = settings.nearM;
    this.uniforms.uFarM.value = settings.farM;
    this.uniforms.uMidM.value = this.midM;
    this.group.visible = settings.enabled;
    this.scanTimer = 0;
  }

  getStats(): RoadStats {
    let meshes = 0;
    let loaded = 0;
    for (const t of this.tiles.values()) {
      if (t.status === 'ready') loaded++;
      for (const tier of TIERS) {
        const m = t.meshes[tier];
        if (m?.road) meshes++;
        if (m?.water) meshes++;
      }
    }
    return { tilesLoaded: loaded, meshes, pendingBuilds: this.jobs.length, buildMs: Math.round(this.buildMs) };
  }

  update(cam: THREE.Vector3, dt: number): void {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    if (!this.settings.enabled) return;
    if (this.manifestState === 'idle' && isWorldDataLoaded()) this.loadManifest();
    if (!this.manifest) return;
    _cam.copy(cam);
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = 0.5;
      this.scan();
    }
    // 幀很慢時（軟體繪製）改用實際幀間隔的 5%（傳入的 dt 可能是模擬步長），否則每秒只有幾幀時要很久才建好
    const now = performance.now();
    const frameMs = this.lastUpdateMs > 0 ? Math.min(now - this.lastUpdateMs, 500) : 16;
    this.lastUpdateMs = now;
    this.runJobs(Math.max(BUILD_BUDGET_MS, frameMs * 0.05));
  }

  private loadManifest(): void {
    this.manifestState = 'loading';
    void loadRoadManifest().then((m) => {
      if (this.disposed) return;
      if (!m) {
        // 沒有道路資料（舊版世界資料）不算錯誤，只是不顯示
        this.manifestState = 'error';
        return;
      }
      this.manifest = m;
      this.manifestState = 'ready';
      for (const key of m.tiles) {
        const [ix, iz] = key.split('_').map(Number);
        const minX = m.origin_x + ix * m.tile_size_m;
        const minZ = m.origin_z + iz * m.tile_size_m;
        this.tiles.set(key, {
          key,
          rect: { minX, maxX: minX + m.tile_size_m, minZ, maxZ: minZ + m.tile_size_m },
          cx: minX + m.tile_size_m / 2,
          cz: minZ + m.tile_size_m / 2,
          status: 'idle',
          data: null,
          meshes: { a: null, b: null, c: null },
          dirty: { a: false, b: false, c: false },
          builtAt: { a: -1e9, b: -1e9, c: -1e9 },
          nearAirport: false,
          nearLandmark: false,
          retryAt: 0,
        });
      }
    });
  }

  private loadTile(t: TileState): void {
    const m = this.manifest;
    if (!m) return;
    t.status = 'loading';
    this.loading++;
    void loadRoadTile(m, t.key)
      .then((data) => {
        if (this.disposed) return;
        if (!data) {
          // 暫時性的網路失敗：10 秒後再試（scan 會把到期的 error 改回 idle）
          t.status = 'error';
          t.retryAt = this.time + RETRY_DELAY_S;
          return;
        }
        t.data = data;
        t.status = 'ready';
        // 機場場站與主機場平台不鋪路：分塊 6 km 內有機場才逐點檢查（省下大部分呼叫）
        t.nearAirport = rectDistance(t.rect, 0, RUNWAY_CONFIG.centerZ) < 6000 || getAirports().some((a) => rectDistance(t.rect, a.x, a.z) < 6000);
        t.nearLandmark = hasLandmarkSiteNear(t.rect.minX, t.rect.minZ, t.rect.maxX, t.rect.maxZ);
      })
      .finally(() => {
        this.loading--;
      });
  }

  private scan(): void {
    const { nearM, farM } = this.settings;
    const order: Array<{ t: TileState; d: number }> = [];
    for (const t of this.tiles.values()) order.push({ t, d: rectDistance(t.rect, _cam.x, _cam.z) });
    order.sort((a, b) => a.d - b.d);
    for (const { t, d } of order) {
      if (d > farM + RELEASE_MARGIN_M) {
        for (const tier of TIERS) this.release(t, tier);
        if (t.status === 'ready') {
          t.data = null;
          t.status = 'idle';
        }
        continue;
      }
      if (t.status === 'error' && this.time >= t.retryAt) t.status = 'idle';
      if (t.status === 'idle' && d < farM + LOAD_MARGIN_M && this.loading < MAX_CONCURRENT_LOADS) this.loadTile(t);
      if (t.status !== 'ready') continue;
      const mid = this.midM;
      this.want(t, 'a', d, d < farM, d > farM + LOAD_MARGIN_M);
      this.want(t, 'b', d, mid > 0 && d < mid, d > mid + LOAD_MARGIN_M || mid <= 0);
      this.want(t, 'c', d, nearM > 0 && d < nearM, d > nearM + LOAD_MARGIN_M || nearM <= 0);
    }
    // 遠景層優先（從高處先看到主要道路與河川），同層由近到遠
    this.jobs.sort((p, q) => p.rank - q.rank);
  }

  private want(t: TileState, tier: Tier, dist: number, show: boolean, drop: boolean): void {
    const queued = this.jobs.some((j) => j.tile === t && j.tier === tier);
    if (drop) {
      this.release(t, tier);
      return;
    }
    if (queued) {
      const job = this.jobs.find((j) => j.tile === t && j.tier === tier)!;
      job.rank = TIERS.indexOf(tier) * 1e6 + dist;
      return;
    }
    if (!show) return;
    const stale = t.dirty[tier] && this.time - t.builtAt[tier] > REBUILD_MIN_INTERVAL_S;
    if (!t.meshes[tier] || stale) {
      t.dirty[tier] = false;
      this.jobs.push({ tile: t, tier, rank: TIERS.indexOf(tier) * 1e6 + dist, line: 0, area: 0, road: createSink(), water: createSink() });
    }
  }

  private release(t: TileState, tier: Tier): void {
    const m = t.meshes[tier];
    for (let i = this.jobs.length - 1; i >= 0; i--) if (this.jobs[i].tile === t && this.jobs[i].tier === tier) this.jobs.splice(i, 1);
    if (!m) return;
    for (const mesh of [m.road, m.water]) {
      if (!mesh) continue;
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    t.meshes[tier] = null;
  }

  private runJobs(budgetMs: number): void {
    const t0 = performance.now();
    while (this.jobs.length && performance.now() - t0 < budgetMs) {
      const job = this.jobs[0];
      if (!job.tile.data) {
        this.jobs.shift();
        continue;
      }
      if (this.stepJob(job, t0, budgetMs)) {
        this.jobs.shift();
        this.finishJob(job);
      }
    }
    this.buildMs += performance.now() - t0;
  }

  /** 處理一部分；全部完成回傳 true */
  private stepJob(job: BuildJob, t0: number, budgetMs: number): boolean {
    const data = job.tile.data!;
    const height = (x: number, z: number) => this.terrain.surfaceHeight(x, z) ?? sampleTerrainHeight(x, z);
    const skip = job.tile.nearAirport ? (x: number, z: number) => getAirportBlendFactor(x, z) < 0.999 || isInAirportSite(x, z, 0) : undefined;
    const skipRoad = job.tile.nearLandmark ? (x: number, z: number) => isInLandmarkSite(x, z) || (skip?.(x, z) ?? false) : skip;
    while (job.line < data.lines.length) {
      const ln = data.lines[job.line++];
      const style = KIND_STYLE[ln.kind];
      if (!style || style.tier !== job.tier) continue;
      const sink = style.group === 'water' ? job.water : job.road;
      const skipAt = style.group === 'water' ? skip : skipRoad;
      if (ln.bridge) {
        // 橋面：兩端地面高度直線內插，不低於地面 0.8 m
        const n = ln.pts.length / 2;
        const h0 = height(ln.pts[0], ln.pts[1]);
        const h1 = height(ln.pts[(n - 1) * 2], ln.pts[(n - 1) * 2 + 1]);
        buildRibbon(sink, ln.pts, style.widthM, ln.kind, ROAD_STEP_M, (x, z, t) => Math.max(h0 + (h1 - h0) * t, height(x, z) + 0.8), skipAt);
      } else {
        buildRibbon(sink, ln.pts, style.widthM, ln.kind, ROAD_STEP_M, (x, z) => height(x, z), skipAt);
      }
      if ((job.line & 15) === 0 && performance.now() - t0 > budgetMs) return false;
    }
    if (job.tier === 'a') {
      const lakes = getLakes();
      while (job.area < data.areas.length) {
        const a = data.areas[job.area++];
        const x0 = a.verts[0];
        const z0 = a.verts[1];
        // W2 已鋪日月潭等湖面的範圍不重複
        if (lakes.some((l) => Math.hypot(x0 - l.x, z0 - l.z) < (l.water_radius_m ?? 0))) continue;
        // 機場場站內不鋪水面（與河道線一致；例如高雄場站東側的水道多邊形會蓋在停車場與道路上）
        const cut = skip ? cutArea(a.verts, a.index, skip) : a;
        this.emitArea(job.water, cut.verts, cut.index, a.kind, height);
        if ((job.area & 7) === 0 && performance.now() - t0 > budgetMs) return false;
      }
    }
    return true;
  }

  private emitArea(sink: RibbonSink, verts: ArrayLike<number>, index: ArrayLike<number>, kind: number, height: (x: number, z: number) => number): void {
    const n = verts.length / 2;
    const base = sink.pos.length / 3;
    const hs = new Float64Array(n);
    for (let i = 0; i < n; i++) hs[i] = height(verts[i * 2], verts[i * 2 + 1]);
    // 湖泊、水庫：水面水平（取各頂點地面高度的中位數）；河道等其餘水面貼地
    let flat = Number.NaN;
    if (kind === RoadKind.lake) {
      const sorted = Array.from(hs).sort((a, b) => a - b);
      flat = sorted[Math.floor(sorted.length / 2)];
    }
    for (let i = 0; i < n; i++) {
      sink.pos.push(verts[i * 2], Number.isNaN(flat) ? hs[i] : flat, verts[i * 2 + 1]);
      sink.uv.push(0, 0);
      sink.kindW.push(kind, 0);
    }
    for (let i = 0; i < index.length; i++) sink.index.push(base + index[i]);
  }

  private finishJob(job: BuildJob): void {
    const t = job.tile;
    this.release(t, job.tier);
    const mk = (sink: RibbonSink, mat: THREE.Material, name: string): THREE.Mesh | null => {
      if (!sink.index.length) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(sink.pos, 3));
      g.setAttribute('aRoadUv', new THREE.Float32BufferAttribute(sink.uv, 2));
      g.setAttribute('aKindW', new THREE.Float32BufferAttribute(sink.kindW, 2));
      g.setIndex(sink.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(sink.index, 1) : new THREE.Uint16BufferAttribute(sink.index, 1));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = name;
      // 水面在道路之前畫，橋面蓋在河面上
      mesh.renderOrder = mat === this.waterMat ? 1 : 2;
      mesh.receiveShadow = true;
      mesh.userData.noFarShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    t.meshes[job.tier] = {
      water: mk(job.water, this.waterMat, `RoadWater_${t.key}_${job.tier}`),
      road: mk(job.road, this.roadMat, `Road_${t.key}_${job.tier}`),
    };
    t.builtAt[job.tier] = this.time;
  }

  dispose(): void {
    this.disposed = true;
    for (const t of this.tiles.values()) for (const tier of TIERS) this.release(t, tier);
    this.roadMat.dispose();
    this.waterMat.dispose();
  }
}
