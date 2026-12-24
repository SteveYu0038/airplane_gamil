import { damTopAt, isOnDam, loadDams } from '../dams/damData';
import { nightUniforms } from '../night/nightLights';
import * as THREE from 'three';
import {
  RUNWAY_CONFIG,
  getAirports,
  isAtLakeLevel,
  isAirfieldGround,
  isInAirfield,
  hasLandmarkSiteNear,
  isInLandmarkSite,
  isLandmarkFill,
  isWorldDataLoaded,
  sampleTerrainHeight,
} from '../../sim/terrainData';
import type { TerrainStreamer } from '../terrainStreamer';
import { isInPortYard, touchesPort } from '../portLayout';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { useWaterSkyLight } from '../atmosphere/skyLight';
import type { TreeObstacles } from '../vegetation/vegetationSystem';
import { BridgeSystem } from './bridgeSystem';
import { CarriagewayFinder, EDGE_LEFT_M, EDGE_U, laneCount, leftHalf } from './carriageway';
import { LAMP_WARM_GLSL, LAMP_WHITE_GLSL, LANE_LAMPS_M, RoadLampSystem } from './roadLampSystem';
import { BenchPlanner, STREAM_MAX, steepWater } from './roadBench';
import { LAMP_AT_GLSL } from './roadLamps';
import { DARK_LIT, DARK_SPARSE, DarkGrid, JUNCTION_LAMP_M, SPARSE_EVERY, SPARSE_PHASE, hasLamps, lampWhite, roadDark } from './roadLight';
import { deckProfile, lineDistances } from './bridgeMesh';
import { JunctionPlanner, TRIMS } from './roadJunctions';
import { RoadIndex } from './roadMerge';
import { BOX_M, STOP_FROM_M, STOP_LINE_M, SignalPlanner, ZEBRA_FROM_M, ZEBRA_M } from './signalPlan';
import { SignalSystem } from './signalSystem';
import { crossingLevels } from '../rail/crossingLevels';
import { CrossingPlanner, clearSignals } from '../rail/crossingPlan';
import { CrossingSystem } from '../rail/crossingSystem';
import { OverheadSystem } from '../rail/overheadSystem';
import type { StationSites } from '../rail/stationData';
import { StationSystem } from '../rail/stationSystem';
import { RAIL_PARS_GLSL } from '../rail/railSurface';
import { TrainSystem } from '../rail/trainSystem';
import { TrafficSystem } from './trafficSystem';
import { RING_OFFSET_M } from '../../sim/airfield';
import { airfieldTiles, loadRoadManifest, loadRoadTile, tileWaterMask, type RoadManifest } from './roadData';
import type { WorldRect } from '../../sim/terrainData';
import { tileClearance } from './roadClearance';
import { onGreatFooting } from '../../sim/greatBridges';
import {
  DARK_PACK,
  KIND_STYLE,
  RoadKind,
  buildRibbon,
  createSink,
  cutArea,
  shoreLines,
  subdivideArea,
  type RibbonSink,
  type RoadTier,
  type RoadTile,
} from './roadTiles';

/**
 * V5 道路、鐵路與河川：依相機距離載入向量分塊（world/roads/v07/），沿地形鋪帶狀網格。
 * - 橋梁與高架依資料內的橋面高度抬高；梁側、護欄與橋墩見 bridgeSystem.ts。
 * - 主要道路（國道～縣道）、鐵路、河川與水面在 farM 內顯示；巷道與小溪在 nearM 內顯示。
 * - 網格建置分幀執行（每幀限時），地形換細節層級時重建該分塊。
 * - 路口與匝道匯入處的標線由 roadJunctions.ts 決定哪一段不畫。
 * - 不用 polygonOffset（對數深度下無效），在頂點著色器依距離略微抬高避免與地面互相穿插。
 * 資料：© OpenStreetMap contributors（ODbL-1.0），經 Overture Maps Foundation 取得。
 */

export interface RoadSettings {
  enabled: boolean;
  /** 巷道與小溪的顯示距離（m）；0 = 不顯示 */
  nearM: number;
  /** 國道、省道、主要道路、鐵路、河川的顯示距離（m）；縣道、鄉道為其一半（不小於 nearM） */
  farM: number;
  /** 橋梁與高架的梁側、護欄、橋墩顯示距離（m） */
  bridgesM: number;
  /** 夜間逐盞路燈的顯示距離（m）；更遠處由路面著色器畫成連續的光帶。0 = 只有光帶，也不畫燈桿 */
  lampsM: number;
  /** 行駛車輛的顯示距離（m）；夜間車燈最遠到 lampsM。0 = 沒有車流 */
  trafficM: number;
}

export const ROADS_OFF: Readonly<RoadSettings> = { enabled: false, nearM: 0, farM: 0, bridgesM: 0, lampsM: 0, trafficM: 0 };
/** 軟體繪製（煙霧測試）：縮小範圍 */
export const ROADS_SOFTWARE_GL: Readonly<RoadSettings> = { enabled: true, nearM: 1500, farM: 4000, bridgesM: 2000, lampsM: 2000, trafficM: 900 };

export interface RoadStats {
  tilesLoaded: number;
  meshes: number;
  pendingBuilds: number;
  /** 已建立的橋梁結構格數與三角面數 */
  bridgeCells: number;
  bridgeTriangles: number;
  /** 已建立的路燈盞數、目前顯示的燈桿數 */
  lamps: number;
  lampPoles: number;
  /** 已安排的車輛數、目前以實體模型顯示的數量 */
  cars: number;
  carModels: number;
  /** 已安排的號誌桿數、目前顯示的數量 */
  signals: number;
  signalPosts: number;
  /** 目前顯示的列車車廂、電車線桿與電線段數 */
  trainCars: number;
  masts: number;
  railWires: number;
  /** 目前顯示的車站與三角面 */
  stations: number;
  stationTriangles: number;
  /** 已配置的平交道與其中關閉中的數量 */
  crossings: number;
  crossingsClosed: number;
  /** 累計建置耗時（ms） */
  buildMs: number;
}

type Tier = RoadTier;
const TIERS: readonly Tier[] = ['a', 'b', 'c'];
/** 透明物件的繪製順序：巷道先畫、主要道路最後，主線的標線才不會被支線的路面蓋住 */
const ROAD_ORDER: Readonly<Record<Tier, number>> = { a: 2, b: 1.9, c: 1.8 };

interface TileMeshes {
  road: THREE.Mesh | null;
  water: THREE.Mesh | null;
}

interface TileState {
  key: string;
  rect: WorldRect;
  cx: number;
  cz: number;
  /** planning：已下載，正在分幀計算節點銜接 */
  status: 'idle' | 'loading' | 'planning' | 'ready' | 'error';
  data: RoadTile | null;
  junctions: JunctionPlanner | null;
  /** 中央分隔道路的判斷 */
  ways: CarriagewayFinder | null;
  /** 夜間道路的明暗分區 */
  dark: DarkGrid | null;
  /** 坡地道路的路基 */
  bench: BenchPlanner | null;
  /** 號誌路口 */
  signals: SignalPlanner | null;
  crossings: CrossingPlanner | null;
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
  /** 已鋪的水面多邊形（算岸線用）、待鋪的岸線 */
  shore: Array<{ verts: ArrayLike<number>; index: ArrayLike<number> }>;
  banks: number[][];
  road: RibbonSink;
  water: RibbonSink;
  /** 路面每個頂點 8 個位元組：起點側的標線範圍 3 個、單向車道數、終點側的標線範圍 3 個、左緣位置（255＝路面半寬）；另有全長 */
  trims: number[];
  totals: number[];
  /** 路面每個頂點 2 個數：起點側與終點側的號誌標線（packMarks） */
  marks: number[];
}

/** 分塊下載失敗後再試的間隔（秒） */
const RETRY_DELAY_S = 10;
/** 台灣本島地形的最細格點間距（m），較粗的層級都是它的整數倍；平面道路沿地形三角形的邊切分 */
const TERRAIN_GRID_M = 50;
/** 水道貼地用的細分間距：山坡上間距太大會被地形蓋住 */
const WATER_STEP_M = 9;
/** 橋面在兩個資料點之間是直線，不必貼地細分 */
const BRIDGE_STEP_M = 48;
/** 水面多邊形細分後的最大邊長（m） */
const WATER_EDGE_M = 42;
/** 岸邊帶寬度（m） */
const BANK_WIDTH_M = 12;
/** 塘堤寬度（m）：水平比例 0.5，相鄰魚塭之間的堤實際約 3～6 m */
const POND_BANK_M = 4;
const LOAD_MARGIN_M = 1500;
const RELEASE_MARGIN_M = 4000;
const MAX_CONCURRENT_LOADS = 2;
const BUILD_BUDGET_MS = 2;
const BRIDGE_BUDGET_MS = 1;
const LAMP_BUDGET_MS = 1;
const TRAFFIC_BUDGET_MS = 1;
const REBUILD_MIN_INTERVAL_S = 4;
const RAIL_BUDGET_MS = 1;
/** 列車的顯示距離為車流的兩倍（車身長得多），不超過主要道路的顯示距離；車站的比例；電車線桿的比例與上限（m） */
const TRAIN_SHARE = 2;
const STATION_SHARE = 1.6;
/** 平交道鋪面的顯示距離相對於車輛 */
const CROSSING_SHARE = 0.8;
const MAST_SHARE = 0.75;
const MAST_MAX_M = 2600;

const _cam = new THREE.Vector3();

/** 號誌標線的組合與位置合成一個數：組合 × MARK_PACK + 標線起算處的沿線距離（m） */
const MARK_PACK = 16384;
const f2 = (v: number): string => v.toFixed(2);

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
      // 依距離抬高，避免與地面互相穿插
      transformed.y += ${lift};
    }`,
});

type RoadUniforms = { uNearM: { value: number }; uMidM: { value: number }; uFarM: { value: number }; uLampM: { value: number }; uTime: { value: number } };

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
  const marks = {
    head: '\nattribute vec4 aTrimA;\nattribute vec4 aTrimB;\nattribute float aTotal;\nattribute vec2 aMarks;\nvarying vec4 vTrimA;\nvarying vec4 vTrimB;\nvarying float vLeft;\nvarying vec4 vMarks;',
    body: `\nvTrimA = vec4(aTrimA.xyz, aTotal);\nvTrimB = vec4(aTrimB.xyz, aTrimA.w);\nvLeft = aTotal > 0.0 ? aTrimB.w / 255.0 : 1.0;\n{\n  vec2 set = floor(aMarks / ${MARK_PACK}.0);\n  vec2 at = aMarks - set * ${MARK_PACK}.0;\n  vMarks = vec4(set.x > 0.5 ? aRoadUv.y - at.x : 1e4, set.y > 0.5 ? at.y - aRoadUv.y : 1e4, set);\n}`,
  };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNearM = uniforms.uNearM;
    shader.uniforms.uMidM = uniforms.uMidM;
    shader.uniforms.uFarM = uniforms.uFarM;
    shader.uniforms.uLampM = uniforms.uLampM;
    shader.uniforms.uNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${v.head}${marks.head}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${v.body}${marks.body}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNearM;
        uniform float uMidM;
        uniform float uFarM;
        uniform float uLampM;
        uniform float uNight;
        varying vec2 vRoadUv;
        varying vec2 vKindW;
        varying float vCamDist;
        varying vec4 vTrimA; // 起點側不畫標線的長度（左、中、右）與全長（公尺）
        varying vec4 vTrimB; // 終點側；w＝單向路面的車道數，0 為雙向
        varying float vLeft; // 左緣的位置（u），小於 1 時左側與對向路面切齊
        varying vec4 vMarks; // 號誌路口：離起點側、終點側標線起算處的距離（往路段中央為正），以及兩側的標線組合
        // 標線在路口與匯入處中斷
        float rdShow(float a, float b, float v, float fw) {
          float s = a > 0.5 ? smoothstep(a - fw, a + fw, v) : 1.0;
          return b > 0.5 ? s * smoothstep(b - fw, b + fw, vTrimA.w - v) : s;
        }
        // 線條：解析不到時保持至少約一個像素寬、但依覆蓋比例降低強度（遠處標線變成淡淡的平均色，不會閃爍或消失）
        float rdLine(float x, float c, float w) {
          float fw = fwidth(x) + 1e-5;
          float we = max(w, fw * 0.7);
          float k = w / we;
          return k * smoothstep(c - we - fw * 0.5, c - we + fw * 0.5, x) * (1.0 - smoothstep(c + we - fw * 0.5, c + we + fw * 0.5, x));
        }
        // 路燈光斑：燈具正下方為 1；d＝離燈具的沿路與橫向距離（公尺），big＝國道與快速道路的高燈
        float rdPool(vec2 d, bool big) { return exp(-(big ? d.x * d.x / 230.0 + d.y * d.y / 140.0 : d.x * d.x / 130.0 + d.y * d.y / 80.0)); }
        // 路面半寬與燈具離中心線的距離（公尺；燈在行進方向右側時 u 為負）
        vec2 rdLampAt(float kind) {
          ${LAMP_AT_GLSL}
        }
        // 虛線：解析不到時改為平均值
        float rdDash(float v, float period, float on) {
          return mix(step(fract(v / period), on), on, smoothstep(0.25, 0.8, fwidth(v / period)));
        }
        // 由 a 到 b 的色帶，邊緣依像素大小反鋸齒
        float rdBand(float x, float a, float b, float fw) { return smoothstep(a - fw * 0.5, a + fw * 0.5, x) * (1.0 - smoothstep(b - fw * 0.5, b + fw * 0.5, x)); }
        // 號誌路口的白色標線（尺寸見 signalPlan.ts）。w＝離標線起算處的距離、set＝標線組合、x＝離中心線的距離（進入方向右側為正），
        // inL、inR＝進入車道的左右邊線，count＝進入方向的車道數，all＝整個路面的左右邊線（公尺）
        float rdStop(float w, float set, float x, float inL, float inR, float count, vec2 all, float fwW, float fwX) {
          // 枕木紋行人穿越道：與行車方向平行的白色長條
          float bars = mix(rdBand(abs(fract(x / 0.76) - 0.5) * 0.76, 0.19, 1.0, fwX), 0.5, smoothstep(0.35, 0.9, fwX / 0.76));
          float m = bars * rdBand(w, ${f2(ZEBRA_FROM_M)}, ${f2(ZEBRA_FROM_M + ZEBRA_M)}, fwW) * rdBand(x, all.x, all.y, fwX);
          if (set > 1.5) {
            float lane = rdBand(x, inL, inR, fwX);
            m = max(m, rdLine(w, ${f2(STOP_FROM_M + STOP_LINE_M / 2)}, ${f2(STOP_LINE_M / 2)}) * lane);
            float back = ${f2(STOP_FROM_M + STOP_LINE_M)};
            if (set > 2.5) {
              // 機慢車停等區：兩條橫線之間的白框
              float sides = max(rdLine(x, inL + 0.08, 0.07), rdLine(x, inR - 0.08, 0.07));
              m = max(m, sides * rdBand(w, back, back + ${f2(BOX_M)}, fwW));
              back += ${f2(BOX_M + STOP_LINE_M)};
              m = max(m, rdLine(w, back - ${f2(STOP_LINE_M / 2)}, ${f2(STOP_LINE_M / 2)}) * lane);
            }
            // 直行指向線：每車道一個
            float y = w - back - 3.0;
            if (y > 0.0 && y < 4.4 && fwX < 0.5) {
              float px = abs(fract((x - inL) / (inR - inL) * count) - 0.5) * (inR - inL) / count;
              // 往路口（w 減少）的方向為箭頭
              float head = rdBand(px, -1.0, (y - 0.02) * 0.30, fwX) * step(y, 1.35);
              m = max(m, max(head, rdBand(px, -1.0, 0.075, fwX) * step(1.3, y)) * lane);
            }
          }
          return m;
        }
        float rdHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float rdNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(rdHash(i), rdHash(i + vec2(1.0, 0.0)), f.x), mix(rdHash(i + vec2(0.0, 1.0)), rdHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }${RAIL_PARS_GLSL}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float kind = floor(vKindW.x + 0.5);
          float u = vRoadUv.x;
          float au = abs(u);
          float v = vRoadUv.y;
          vec3 col;
          // 路面：快速道路與主要道路較深的瀝青，次要道路略淺，巷道偏水泥色
          if (kind < 2.5) col = vec3(0.034, 0.034, 0.036);
          else if (kind < 5.5) col = vec3(0.042, 0.042, 0.044);
          else if (kind < 7.5) col = vec3(0.075, 0.073, 0.068);
          else col = rdRailway(kind, u, v);
          // 路面不均勻（補綴、輪跡）
          if (kind < 9.5) col *= 0.88 + 0.24 * rdNoise(vec2(v * 0.08, u * 1.7 + kind));
          float fwV = max(fwidth(v), 0.02);
          float edgeVis = u < 0.0 ? rdShow(vTrimA.x, vTrimB.x, v, fwV) : rdShow(vTrimA.z, vTrimB.z, v, fwV);
          float markVis = rdShow(vTrimA.y, vTrimB.y, v, fwV);
          vec3 white = vec3(0.62);
          float lanes = floor(vTrimB.w + 0.5);
          // 左右路面邊線之間等分車道；左側邊線沿著中央分隔帶
          float edgeL = min(${EDGE_U.toFixed(2)}, vLeft - ${EDGE_LEFT_M.toFixed(2)} / rdLampAt(kind).x);
          // 號誌路口：車道線到停止線為止，停止線前 16 m 改為實線；路面邊線到行人穿越道為止
          float solid = 0.0;
          if (max(vMarks.z, vMarks.w) > 0.5) {
            vec2 stopAt = mix(vec2(${f2(ZEBRA_FROM_M + ZEBRA_M)}), mix(vec2(${f2(STOP_FROM_M + STOP_LINE_M)}), vec2(${f2(STOP_FROM_M + STOP_LINE_M * 2 + BOX_M)}), step(2.5, vMarks.zw)), step(1.5, vMarks.zw));
            vec2 past = step(stopAt, vMarks.xy);
            markVis *= past.x * past.y;
            edgeVis *= step(${f2(ZEBRA_FROM_M + ZEBRA_M)}, min(vMarks.x, vMarks.y));
            vec2 calm = step(1.5, vMarks.zw) * (1.0 - step(stopAt + 16.0, vMarks.xy));
            solid = max(calm.x, calm.y);
          }
          if (kind < 4.5) {
            col = mix(col, white, max(rdLine(u, -${EDGE_U.toFixed(2)}, 0.025), rdLine(u, edgeL, 0.025)) * edgeVis);
          }
          if (kind < 5.5 && lanes > 0.5) {
            // 單一行車方向：車道線為白虛線，線段 4 m、間距 6 m
            float lane = rdLine(u, mix(edgeL, -${EDGE_U.toFixed(2)}, 1.0 / lanes), 0.02) * step(1.5, lanes) + rdLine(u, mix(edgeL, -${EDGE_U.toFixed(2)}, 2.0 / lanes), 0.02) * step(2.5, lanes);
            col = mix(col, white, lane * max(rdDash(v, 10.0, 0.4), solid) * markVis);
          } else if (kind < 3.5) {
            // 分向限制線：雙黃實線
            col = mix(col, vec3(0.62, 0.45, 0.05), rdLine(au, 0.025, 0.02) * markVis);
          } else if (kind < 5.5) {
            // 行車分向線：黃虛線，線段 4 m、間距 6 m
            col = mix(col, vec3(0.62, 0.45, 0.05), rdLine(u, 0.0, 0.03) * max(rdDash(v, 10.0, 0.4), solid) * markVis);
          }
          if (min(vMarks.x, vMarks.y) < 24.0 && kind < 7.5) {
            float halfM = rdLampAt(kind).x;
            float x = -u * halfM; // 離中心線的距離，沿線前進時右側為正
            float r = ${EDGE_U.toFixed(2)} * halfM;
            float l = kind < 5.5 ? edgeL * halfM : r;
            float fwX = fwidth(x) + 1e-4;
            bool oneWay = lanes > 0.5 && kind < 5.5;
            // 起點側：進入方向與資料方向相反，左右對調
            float paint = 0.0;
            if (vMarks.x < 24.0) paint = rdStop(vMarks.x, vMarks.z, -x, 0.12, r, 1.0, vec2(-r, l), fwV, fwX);
            if (vMarks.y < 24.0) paint = max(paint, rdStop(vMarks.y, vMarks.w, x, oneWay ? -l : 0.12, r, oneWay ? lanes : 1.0, vec2(-l, r), fwV, fwX));
            // 磨損：輪胎經過處較淡
            col = mix(col, white, paint * (0.72 + 0.28 * rdNoise(vec2(v * 1.3, u * 5.0))));
          }
          diffuseColor.rgb = col;
          // 邊緣反鋸齒、依層級淡出
          float aaU = fwidth(u) * 1.5 + 1e-4;
          float edge = 1.0 - smoothstep(1.0 - aaU, 1.0, max(au, u + 1.0 - vLeft));
          float limit = (kind > 5.5 && kind < 7.5) ? uNearM : (kind > 3.5 && kind < 5.5) ? uMidM : uFarM;
          float fade = 1.0 - smoothstep(limit * 0.75, limit, vCamDist);
          diffuseColor.a = edge * fade * 0.95;
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // V9 路燈：沿路每 30 m（國道、快速道路 40 m）一盞，位置與 roadLamps.ts 的燈桿一致：單向路面在右側，其餘左右交錯。
        // 市區全線設燈，相鄰燈具的照明範圍重疊；最暗處約為平均的一半（設計規範的下限：快速道路 1：3、其他市區道路 1：4）。
        // 農地每四盞亮一盞，山區不設燈，路口與匯入處各有一盞（分區見 roadLight.ts）。
        // 亮度依路面反照率決定：瀝青暗、標線亮。解析不到單盞時改為平均亮度；比逐盞光點更遠的地方
        // 再補上燈具本身的光，遠看成為連續的光帶。比例為遊戲設定
        if (uNight > 0.001) {
          float kindN = floor(vKindW.x + 0.5);
          if (kindN < 7.5) {
            float dark = (vKindW.x - kindN) / ${DARK_PACK.toFixed(2)};
            float full = 1.0 - smoothstep(${(DARK_LIT - 0.06).toFixed(2)}, ${(DARK_LIT + 0.06).toFixed(2)}, dark);
            float sparse = (1.0 - full) * (1.0 - smoothstep(${(DARK_SPARSE - 0.06).toFixed(2)}, ${(DARK_SPARSE + 0.06).toFixed(2)}, dark));
            bool big = kindN < 2.5;
            bool rightOnly = big || vTrimB.w > 0.5; // 單向路面只在右側設燈
            float period = big ? 40.0 : 30.0;
            float along = vRoadUv.y;
            float ph = along / period;
            float fwPh = fwidth(ph);
            vec2 at = rdLampAt(kindN);
            float right = -vRoadUv.x * at.x; // 離中心線的距離，行進方向右側為正
            float da = (fract(ph) - 0.5) * period;
            float side = rightOnly || mod(floor(ph), 2.0) < 0.5 ? at.y : -at.y;
            float next = rightOnly ? side : -side;
            float pools = rdPool(vec2(da, right - side), big) + rdPool(vec2(period - abs(da), right - next), big);
            float lit = full * mix(0.14 + (big ? 0.95 : 1.15) * pools, 0.77, smoothstep(0.05, 0.30, fwPh));
            if (full < 0.999) {
              float span = period * ${SPARSE_EVERY.toFixed(1)};
              float phS = (along - period * ${(SPARSE_PHASE + 0.5).toFixed(1)}) / span + 0.5;
              float sideS = rightOnly || mod(floor(phS), 2.0) < 0.5 ? at.y : -at.y;
              lit += sparse * mix(rdPool(vec2((fract(phS) - 0.5) * span, right - sideS), big), (big ? 22.6 : 17.5) / span, smoothstep(0.05, 0.30, fwPh * 0.25));
              float ja = vTrimA.y > 0.5 ? along - vTrimA.y - ${JUNCTION_LAMP_M.toFixed(1)} : 1e3;
              float jb = vTrimB.y > 0.5 ? vTrimA.w - along - vTrimB.y - ${JUNCTION_LAMP_M.toFixed(1)} : 1e3;
              lit += (1.0 - full) * rdPool(vec2(min(abs(ja), abs(jb)), right - at.y), big);
            }
            // 路口內各條路面的燈位不同，改用平均亮度，重疊處才不會出現明暗接縫
            lit = mix(lit, full * 0.77 + (1.0 - full) * 0.45, 1.0 - smoothstep(-1.5, ${f2(ZEBRA_FROM_M)}, min(vMarks.x, vMarks.y)));
            vec3 lampCol = mix(${LAMP_WARM_GLSL}, ${LAMP_WHITE_GLSL}, vKindW.y);
            float bright = big ? 2.7 : kindN < 5.5 ? 2.2 : 1.1;
            float reach = kindN > 5.5 ? min(uLampM, ${LANE_LAMPS_M.toFixed(1)}) : uLampM;
            float band = reach > 1.0 ? smoothstep(reach * 0.7, reach, vCamDist) : smoothstep(250.0, 1800.0, vCamDist);
            float lamps = (big ? 0.085 : kindN < 5.5 ? 0.075 : 0.05) * band * (full + sparse * ${(1 / SPARSE_EVERY).toFixed(2)});
            totalEmissiveRadiance += lampCol * (min(diffuseColor.rgb, vec3(0.13)) * bright * lit + lamps) * uNight;
          }
        }`
      );
  };
  return mat;
}

/**
 * 河道、溪流、溝渠、湖面與岸邊帶（第五輪第六批重做）。依類別即時畫出，不使用貼圖：
 * - 山溪：石塊河床上的細流，陡坡處有白水；河道：中央水流與兩側礫石灘；溝渠：水泥護岸
 * - 湖泊、水庫、河面多邊形：水色深淺、風斑與細波；岸邊帶：泥灘、礫石與雜草，邊緣不規則
 * 顏色與寬度比例為遊戲設定，非實測。
 */
function createWaterMaterial(uniforms: RoadUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.1,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  useWaterSkyLight(mat);
  const v = COMMON_VERTEX('0.16 + vCamDist * 0.0006');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNearM = uniforms.uNearM;
    shader.uniforms.uMidM = uniforms.uMidM;
    shader.uniforms.uFarM = uniforms.uFarM;
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${v.head}\n varying vec2 vWaterXZ;\n varying float vWaterY;\n varying vec3 vWaterN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${v.body}\n vWaterXZ = (modelMatrix * vec4(position, 1.0)).xz;\n vWaterY = position.y;\n vWaterN = normal.y < 0.0 ? -normal : normal;`);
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
        varying float vWaterY;
        varying vec3 vWaterN;
        ${DETAIL_NOISE_GLSL}
        // 卵石與礫石：兩種尺寸的錯位格，每顆深淺不同；h 為高度（公尺）
        vec3 wStones(vec2 p, float fw, out float h) {
          float n = tdNoise(p / 3.1 + 5.0);
          vec2 q = p + (vec2(tdNoise(p / 0.9), tdNoise(p / 0.9 + 40.0)) - 0.5) * 0.7;
          vec2 g = q / 0.85; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
          float r = tdHash(id + 3.0);
          float d = length(f - (vec2(tdHash(id), tdHash(id + 17.0)) - 0.5) * 0.35);
          float big = (1.0 - smoothstep(0.20, 0.44, d)) * step(0.35, r);
          float l1 = tdLod(0.85, fw);
          float small = tdNoise(p / 0.16 + 9.0);
          float l2 = tdLod(0.16, fw);
          vec3 c = mix(vec3(0.115, 0.108, 0.092), vec3(0.205, 0.198, 0.180), 0.35 * n + 0.65 * mix(0.5, small, l2));
          c = mix(c, vec3(0.170, 0.166, 0.154) * (0.70 + 0.6 * r), big * l1 * 0.8);
          h = big * l1 * l1 * 0.09 + small * l2 * 0.02;
          return c;
        }
        float wH = 0.0;     // 細節高度（公尺）
        float wWater = 1.0; // 此處是水面的程度
        float wWhite = 0.0; // 白水
        vec3 wBump(vec3 N, float h, float face) {
          vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
          vec3 r1 = cross(dy, N), r2 = cross(N, dx);
          float det = dot(dx, r1) * face;
          vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
          return normalize(abs(det) * N - g);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wFw = max(length(fwidth(vWaterXZ)), 1e-3);
        float wSlope = 1.0 - clamp(vWaterN.y, 0.0, 1.0);
        {
          float kind = floor(vKindW.x + 0.5);
          float u = vRoadUv.x;
          float au = abs(u);
          float along = vRoadUv.y;
          vec2 p = vWaterXZ;
          float n1 = tdNoise(p / 13.0 + 3.0), n2 = tdNoise(p / 2.6 + 19.0), n3 = tdNoise(p / 0.55 + 7.0);
          float l2 = tdLod(2.6, wFw), l3 = tdLod(0.55, wFw);
          n2 = mix(0.5, n2, l2); n3 = mix(0.5, n3, l3);
          float aaU = fwidth(u) * 1.5 + 1e-4;
          float alpha = 1.0;
          // 水色：河川多含泥沙而偏灰綠，湖泊、水庫較深較綠；大尺度深淺變化
          vec3 river = mix(vec3(0.030, 0.064, 0.050), vec3(0.078, 0.098, 0.062), tdNoise(p / 64.0 + 11.0) * 0.7 + 0.3 * n1);
          vec3 lake = mix(vec3(0.020, 0.050, 0.046), vec3(0.034, 0.072, 0.058), tdNoise(p / 90.0 + 23.0));
          vec3 water = kind > 30.5 && kind < 31.5 ? lake : river;
          vec3 bed = vec3(0.0);
          // 岸坡：近水為濕泥與礫石，往外是雜草；平地河段草多，陡處石多
          float gravel = max(smoothstep(0.50, 0.66, n1 * 0.55 + tdNoise(p / 47.0 + 31.0) * 0.45), smoothstep(0.006, 0.05, wSlope));
          vec3 mud = vec3(0.098, 0.088, 0.062) * (0.8 + 0.4 * n2);
          vec3 weeds = mix(vec3(0.045, 0.082, 0.024), vec3(0.100, 0.118, 0.046), n1) * (0.70 + 0.35 * n2 + 0.35 * n3);
          float grassy = n2 * 0.5 + tdNoise(p / 5.0 + 60.0) * 0.5;
          if (kind > 33.5) {
            // 塘堤：u > 0 為堤頂、u < 0 為水面側；內坡為水泥或土，堤頂為壓實的土石，邊緣長草
            float lined = smoothstep(0.42, 0.58, tdNoise(p / 170.0 + 71.0));
            vec3 slope = mix(mud, vec3(0.225, 0.218, 0.200) * (0.75 + 0.5 * n2), lined);
            vec3 crown = mix(vec3(0.165, 0.146, 0.112), vec3(0.205, 0.196, 0.174), n1) * (0.82 + 0.36 * mix(0.5, n3, l3));
            bed = mix(slope, mix(crown, weeds, smoothstep(0.35, 0.75, au + (grassy - 0.5) * 0.9)), smoothstep(-0.10, 0.16, u + (n2 - 0.5) * 0.12));
            bed *= mix(0.55, 1.0, smoothstep(-0.75, -0.35, u));
            wWater = 0.0;
            alpha = smoothstep(-0.85, -0.70, u) * (1.0 - smoothstep(0.62, 1.0, u + (n2 - 0.5) * 0.4));
          } else if (kind > 32.5) {
            // 魚塭：每座水色不同（綠藻、褐藻、清水），約一成放乾露出塘底；u 為每座固定的亂數
            float algae = fract(u * 7.31);
            water = mix(vec3(0.026, 0.056, 0.040), vec3(0.074, 0.096, 0.040), algae);
            water = mix(water, vec3(0.094, 0.080, 0.046), smoothstep(0.62, 0.95, fract(u * 3.77)));
            water *= 0.9 + 0.2 * n1;
            float dry = step(0.90, u);
            bed = mix(vec3(0.135, 0.116, 0.084), vec3(0.205, 0.182, 0.140), smoothstep(0.35, 0.65, n1 * 0.6 + n2 * 0.4));
            wWater = 1.0 - dry * smoothstep(0.24, 0.30, tdNoise(p / 19.0 + 83.0));
            // 水車（增氧機）：部分魚塭運轉，每 40 m 至多一台；水花往一側拖出約 9 m 的碎泡沫
            vec2 cell = floor(p / 40.0);
            vec2 q = (fract(p / 40.0) - 0.5) * 40.0 - (vec2(tdHash(cell), tdHash(cell + 9.0)) - 0.5) * 20.0;
            float dir = tdHash(cell + 5.0) * 6.2831853;
            q = mat2(cos(dir), sin(dir), -sin(dir), cos(dir)) * q;
            float running = step(0.45, fract(u * 5.13)) * step(0.4, tdHash(cell + 21.0));
            float down = max(q.y, 0.0);
            float wide = 1.3 + down * 0.24 + (n3 - 0.5) * 1.2;
            float body = (1.0 - smoothstep(wide * 0.45, wide, abs(q.x))) * smoothstep(-0.9, 0.2, q.y) * (1.0 - smoothstep(2.0, 9.0, down));
            float bubbles = tdNoise(vec2(q.x / 0.55, q.y / 1.10 - uTime * 0.9)) * 0.6 + tdNoise(vec2(q.x / 0.20, q.y / 0.38 - uTime * 2.1)) * 0.4;
            wWhite = running * wWater * body * mix(0.35, smoothstep(0.34, 0.66, bubbles + 0.16 - down * 0.03), tdLod(0.8, wFw)) * tdLod(5.0, wFw);
            float rig = running * (1.0 - smoothstep(0.0, 0.12, max(abs(q.x) - 1.15, abs(q.y + 0.35) - 0.32)));
            water = mix(water, vec3(0.030, 0.045, 0.080), rig * tdLod(1.5, wFw));
          } else if (kind > 31.5) {
            // 岸邊帶：u > 0 為陸地側、u < 0 為水面側
            vec3 stones = wStones(p, wFw, wH);
            wH *= gravel;
            bed = mix(mix(mud, stones, gravel), weeds, smoothstep(0.10, 0.45, u + (grassy - 0.5) * 0.9) * (1.0 - 0.6 * gravel));
            wWater = 0.0;
            alpha = smoothstep(-0.16, -0.06, u + (n2 - 0.5) * 0.16) * (1.0 - smoothstep(0.35, 0.95, u + (n1 - 0.5) * 0.7 + (n2 - 0.5) * 0.45));
          } else if (kind > 29.5) {
            wWater = 1.0;
          } else if (kind > 21.5) {
            // 山溪：石塊河床，水流左右擺動
            bed = wStones(p, wFw, wH) * mix(vec3(1.0), vec3(0.72, 0.82, 0.60), smoothstep(0.45, 0.75, n1));
            wH *= gravel;
            bed = mix(mix(mud, bed, gravel), weeds, (1.0 - 0.75 * gravel) * smoothstep(0.45, 0.75, au + (grassy - 0.5) * 0.5));
            float c = (tdNoise(vec2(along / 8.0, 3.0)) - 0.5) * 0.8;
            float w = 0.26 + 0.22 * tdNoise(vec2(along / 5.0, 9.0));
            wWater = 1.0 - smoothstep(w, w + 0.22, abs(u - c) + (n3 - 0.5) * 0.3);
            alpha = 1.0 - smoothstep(0.62, 1.0, au + (n2 - 0.5) * 0.5);
          } else if (kind > 20.5) {
            // 溝渠：水泥護岸
            bed = vec3(0.225, 0.220, 0.205) * (0.8 + 0.4 * n2);
            wWater = 1.0 - smoothstep(0.80 - aaU, 0.80 + aaU, au);
            water *= 0.8;
            alpha = 1.0 - smoothstep(1.0 - aaU, 1.0, au);
          } else {
            // 河道：兩側礫石灘寬窄不一
            bed = wStones(p, wFw, wH);
            wH *= gravel;
            bed = mix(mix(mud, bed, gravel), weeds, (1.0 - 0.75 * gravel) * smoothstep(0.62, 0.86, au + (grassy - 0.5) * 0.4));
            float e = au + (tdNoise(vec2(along / 38.0, u > 0.0 ? 4.0 : 17.0)) - 0.35) * 0.62 + (n2 - 0.5) * 0.10;
            wWater = 1.0 - smoothstep(0.66, 0.74, e);
            alpha = 1.0 - smoothstep(0.72, 1.0, au + (n2 - 0.5) * 0.30 + (n1 - 0.5) * 0.2);
          }
          // 陡坡白水：沿流向拉長、往下游移動
          if (kind > 19.5 && kind < 22.5) {
            float s = tdNoise(vec2(u * 3.0, along / 1.6 - uTime * 1.4)) * 0.6 + tdNoise(vec2(u * 7.0, along / 0.5 - uTime * 2.6)) * 0.4;
            wWhite = wWater * smoothstep(0.03, 0.22, wSlope) * smoothstep(0.36, 0.72, mix(0.5, s, l3 * 0.5 + 0.5));
          }
          // 水邊的石塊與泥地較濕、較深
          bed *= mix(1.0, 0.62, smoothstep(0.0, 0.5, wWater));
          vec3 c = mix(bed, mix(water, vec3(0.62, 0.66, 0.66), wWhite * 0.8), wWater);
          diffuseColor.rgb = c;
          float limit = kind > 21.5 && kind < 22.5 ? uNearM : kind > 20.5 && kind < 21.5 ? uMidM : kind > 33.5 ? uMidM : kind > 32.5 ? uFarM : kind > 31.5 ? uFarM * 0.5 : uFarM;
          float fade = 1.0 - smoothstep(limit * 0.75, limit, vCamDist);
          // 低於海面的部分交給海面繪製，否則河口會透出一段河道的邊緣
          diffuseColor.a = alpha * fade * mix(0.96, 0.93, wWater) * smoothstep(-0.9, -0.15, vWaterY);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          // 風斑：水面有的地方被風吹皺、有的平靜，反射深淺不一
          float gust = smoothstep(0.35, 0.75, tdNoise(vWaterXZ / 85.0 + vec2(uTime * 0.02, 0.0)));
          // 水邊不取中間值：半粗糙的窄帶在逆光下會變成一串白點
          roughnessFactor = mix(0.93, 0.07 + 0.13 * gust + 0.7 * wWhite, step(0.5, wWater));
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vWaterXZ;
          float t = uTime;
          float w = (tdNoise(mat2(0.8, 0.6, -0.6, 0.8) * p / vec2(2.6, 1.3) + vec2(t * 0.30, t * 0.16)) - 0.5) * 0.050 * tdLod(1.8, wFw)
            + (tdNoise(p / vec2(0.55, 0.80) - vec2(t * 0.42, -t * 0.55)) - 0.5) * 0.016 * tdLod(0.6, wFw)
            + (tdNoise(p / 0.17 + vec2(t * 0.8, t * 0.9)) - 0.5) * 0.004 * tdLod(0.17, wFw);
          // 平緩水面朝上（水面本身是平的）；陡坡的溪流沿地形
          vec3 nG = normalize(vWaterN);
          vec3 nW = normalize(mix(vec3(0.0, 1.0, 0.0), nG, max(1.0 - wWater, smoothstep(0.02, 0.10, wSlope))));
          normal = wBump(normalize((viewMatrix * vec4(nW, 0.0)).xyz), mix(wH, w, wWater), faceDirection);
        }`
      );
  };
  return mat;
}

/** 點是否在分塊外框上（分塊之間的水面相連，邊界不算岸） */
function onRectEdge(r: WorldRect, x: number, z: number): boolean {
  return x - r.minX < 1 || r.maxX - x < 1 || z - r.minZ < 1 || r.maxZ - z < 1;
}

/** 建置預算參考的幀間隔上限（ms） */
const MAX_FRAME_MS = 5000;

/**
 * 建置預算參考的幀間隔（ms；傳入的 dt 可能是模擬步長，不能用）。軟體繪製一幀 3～7 秒，預算須隨幀間隔增加，
 * 否則道路完成時間只看幀數，要幾十幀才會出現。取連續兩次間隔的較小值：切換分頁等單次停頓不會提高預算。
 */
export function steadyFrameMs(gapMs: number, prevGapMs: number): number {
  return Math.min(gapMs, prevGapMs, MAX_FRAME_MS);
}

export class RoadSystem implements TreeObstacles {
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
  private lastGapMs = 16;
  private readonly uniforms = { uNearM: { value: 0 }, uMidM: { value: 0 }, uFarM: { value: 0 }, uLampM: { value: 0 }, uTime: { value: 0 } };
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly waterMat: THREE.MeshStandardMaterial;
  private readonly bridges: BridgeSystem;
  private readonly lamps: RoadLampSystem;
  private readonly traffic: TrafficSystem;
  private readonly signals: SignalSystem;
  private readonly trains: TrainSystem;
  private readonly overhead: OverheadSystem;
  private readonly stations: StationSystem | null;
  private readonly crossings: CrossingSystem;
  private disposed = false;

  constructor(
    private readonly terrain: TerrainStreamer,
    private readonly sites?: StationSites
  ) {
    this.group.name = 'Roads';
    this.roadMat = createRoadMaterial(this.uniforms);
    this.waterMat = createWaterMaterial(this.uniforms);
    this.bridges = new BridgeSystem((x, z) => this.groundAt(x, z));
    this.lamps = new RoadLampSystem((x, z) => this.groundAt(x, z));
    this.traffic = new TrafficSystem((x, z) => this.groundAt(x, z));
    this.signals = new SignalSystem((x, z) => this.groundAt(x, z), this.traffic.clock);
    this.trains = new TrainSystem((x, z) => this.groundAt(x, z));
    this.overhead = new OverheadSystem((x, z) => this.groundAt(x, z), sites && ((x, z) => sites.onPlatform(x, z)));
    this.stations = sites ? new StationSystem(sites, (x, z) => this.groundAt(x, z)) : null;
    this.group.add(this.bridges.group, this.lamps.group, this.traffic.group, this.signals.group, this.trains.group, this.overhead.group);
    if (this.stations) this.group.add(this.stations.group);
    this.crossings = new CrossingSystem((x, z) => this.groundAt(x, z), this.trains, sites ? (x, z) => sites.onPlatform(x, z) : undefined);
    this.group.add(this.crossings.group);
    this.traffic.gate = (key, i) => this.crossings.closed(key, i);
    terrain.onSurfaceChanged((r) => {
      this.bridges.markDirty(r);
      this.lamps.markDirty(r);
      this.traffic.markDirty(r);
      this.signals.markDirty(r);
      this.trains.markDirty(r);
      this.overhead.markDirty(r);
      this.stations?.markDirty(r);
      this.crossings.markDirty(r);
      for (const t of this.tiles.values()) {
        if (r.maxX < t.rect.minX || r.minX > t.rect.maxX || r.maxZ < t.rect.minZ || r.minZ > t.rect.maxZ) continue;
        t.bench?.reset(r);
        for (const tier of TIERS) if (t.meshes[tier]) t.dirty[tier] = true;
      }
    });
  }

  /** 畫面上的地形高度（未載入時用取樣高度） */
  private surfaceAt(x: number, z: number): number {
    return this.terrain.surfaceHeight(x, z) ?? sampleTerrainHeight(x, z);
  }

  /** 路面貼合的高度：壩頂道路在壩頂，不在壩體下的地形上 */
  private groundAt(x: number, z: number): number {
    return Math.max(this.surfaceAt(x, z), damTopAt(x, z));
  }

  /** 不鋪路的範圍：機場場站（nearAirport）與地標、港區場地（nearLandmark） */
  private skipOf(t: TileState): { water?: (x: number, z: number) => boolean; road?: (x: number, z: number) => boolean } {
    const { nearAirport, nearLandmark } = t;
    const water = nearAirport || nearLandmark ? (x: number, z: number) => (nearAirport && isAirfieldGround(x, z)) || (nearLandmark && isLandmarkFill(x, z)) : undefined;
    // 世界道路接到外環道路為止（剛過中心線，端面藏在外環道路下）
    const field = nearAirport ? (x: number, z: number) => isInAirfield(x, z, RING_OFFSET_M + 1.5) || isAirfieldGround(x, z) : undefined;
    const road = nearLandmark ? (x: number, z: number) => isInLandmarkSite(x, z) || isInPortYard(x, z) || (field?.(x, z) ?? false) : field;
    return { water, road };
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
    this.uniforms.uLampM.value = settings.lampsM;
    this.bridges.setDistance(settings.enabled ? settings.bridgesM : 0);
    this.lamps.setDistance(settings.enabled ? settings.lampsM : 0);
    this.traffic.setDistance(settings.enabled ? settings.trafficM : 0, settings.lampsM);
    this.signals.setDistance(settings.enabled ? settings.lampsM : 0);
    const { trafficM, farM } = settings;
    this.trains.setDistance(settings.enabled ? Math.min(farM, trafficM * TRAIN_SHARE) : 0, settings.lampsM);
    this.overhead.setDistance(settings.enabled ? Math.min(MAST_MAX_M, trafficM * MAST_SHARE) : 0);
    // 車站是固定的建築：沒有車流的低畫質也在橋梁的距離內顯示
    this.stations?.setDistance(settings.enabled ? Math.min(farM, Math.max(settings.bridgesM, trafficM * STATION_SHARE)) : 0);
    this.crossings.setDistance(settings.enabled ? Math.min(farM, trafficM * CROSSING_SHARE) : 0, settings.lampsM);
    this.scanTimer = 0;
  }

  getStats(): RoadStats {
    let meshes = 0;
    let loaded = 0;
    let planning = 0;
    for (const t of this.tiles.values()) {
      if (t.status === 'ready') loaded++;
      else if (t.status === 'planning') planning++;
      for (const tier of TIERS) {
        const m = t.meshes[tier];
        if (m?.road) meshes++;
        if (m?.water) meshes++;
      }
    }
    const b = this.bridges.getStats();
    const l = this.lamps.getStats();
    const c = this.traffic.getStats();
    const g = this.signals.getStats();
    const r = this.trains.getStats();
    const o = this.overhead.getStats();
    const h = this.stations?.getStats() ?? { stations: 0, triangles: 0, pending: 0 };
    const x = this.crossings.getStats();
    return { tilesLoaded: loaded, meshes, pendingBuilds: planning + this.jobs.length + b.pending + l.pending + c.pending + g.pending + r.pending + o.pending + h.pending + x.pending, bridgeCells: b.cells, bridgeTriangles: b.triangles, lamps: l.lamps, lampPoles: l.poles, cars: c.cars, carModels: c.near, signals: g.signals, signalPosts: g.posts, trainCars: r.cars, masts: o.masts, railWires: o.wires, stations: h.stations, stationTriangles: h.triangles, crossings: x.crossings, crossingsClosed: x.closed, buildMs: Math.round(this.buildMs) };
  }

  private tileAt(x: number, z: number): TileState | undefined {
    const m = this.manifest!;
    return this.tiles.get(`${Math.floor((x - m.origin_x) / m.tile_size_m)}_${Math.floor((z - m.origin_z) / m.tile_size_m)}`);
  }

  /** 樹木產生前詢問：範圍內的水面與橋梁資料是否已載入（樹不長在水面與路面上，也不穿過橋面） */
  state(x0: number, z0: number, x1: number, z1: number): 'none' | 'wait' | 'ok' {
    if (!this.settings.enabled || this.manifestState === 'error') return 'none';
    if (!this.manifest) return 'wait';
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
      const t = this.tileAt(x, z);
      if (!t || (t.status === 'ready' && this.bridges.isIndexed(t.key)) || t.status === 'error') continue;
      return rectDistance(t.rect, _cam.x, _cam.z) < this.settings.farM ? 'wait' : 'none';
    }
    return 'ok';
  }

  covers(x: number, z: number): boolean {
    const t = this.tileAt(x, z);
    return this.coversWater(x, z) || (t?.data ? tileClearance(t.data)(x, z) : false);
  }

  /** 水面、橋面、橋塔基礎與壩體（行道樹由街道系統自行避開平面道路） */
  coversWater(x: number, z: number): boolean {
    const t = this.tileAt(x, z);
    return (t?.data ? tileWaterMask(t.data)(x, z) || this.bridges.covers(t.key, x, z) : false) || isOnDam(x, z) || onGreatFooting(x, z);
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
    const now = performance.now();
    const gap = this.lastUpdateMs > 0 ? now - this.lastUpdateMs : 16;
    const frameMs = steadyFrameMs(gap, this.lastGapMs);
    this.lastUpdateMs = now;
    this.lastGapMs = gap;
    this.runJobs(Math.max(BUILD_BUDGET_MS, frameMs * 0.05));
    this.bridges.update(cam, dt, Math.max(BRIDGE_BUDGET_MS, frameMs * 0.03));
    // 路燈排在路面與橋梁之後，載入期間不增加每幀的工作量
    this.lamps.update(cam, dt, this.jobs.length ? 0 : Math.max(LAMP_BUDGET_MS, frameMs * 0.03));
    // 車流最後：路燈排好後才計算行車路線
    this.traffic.update(cam, dt, this.jobs.length || this.lamps.getStats().pending ? 0 : Math.max(TRAFFIC_BUDGET_MS, frameMs * 0.03));
    this.signals.update(cam, dt, this.jobs.length ? 0 : LAMP_BUDGET_MS);
    const rail = this.jobs.length ? 0 : Math.max(RAIL_BUDGET_MS, frameMs * 0.03);
    this.trains.update(cam, dt, rail);
    // 桿位要避開月台：車站資料到了才開始配置
    this.overhead.update(cam, dt, this.sites?.waiting ? 0 : rail);
    this.stations?.update(cam, dt, rail);
    this.crossings.update(cam, dt, this.sites?.waiting ? 0 : rail);
  }

  private loadManifest(): void {
    this.manifestState = 'loading';
    // 壩頂高度要在路面建置之前就知道；水壩資料讀不到時道路照常顯示
    void Promise.all([loadRoadManifest(), loadDams()]).then(([m]) => {
      if (this.disposed) return;
      if (!m) {
        // 沒有道路資料（舊版世界資料）不算錯誤，只是不顯示
        this.manifestState = 'error';
        return;
      }
      this.manifest = m;
      this.manifestState = 'ready';
      const rects = m.tiles.map((key) => {
        const [ix, iz] = key.split('_').map(Number);
        const minX = m.origin_x + ix * m.tile_size_m;
        const minZ = m.origin_z + iz * m.tile_size_m;
        return { key, rect: { minX, maxX: minX + m.tile_size_m, minZ, maxZ: minZ + m.tile_size_m } };
      });
      for (const { key, rect } of [...rects, ...airfieldTiles(m)]) {
        this.tiles.set(key, {
          key,
          rect,
          cx: (rect.minX + rect.maxX) / 2,
          cz: (rect.minZ + rect.maxZ) / 2,
          status: 'idle',
          data: null,
          junctions: null,
          ways: null,
          signals: null,
          crossings: null,
          dark: null,
          bench: null,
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
        t.dark = new DarkGrid(t.rect);
        t.bench = new BenchPlanner(t.rect, (x, z) => this.groundAt(x, z));
        t.junctions = new JunctionPlanner(data.lines);
        t.ways = new CarriagewayFinder(data.lines);
        t.signals = new SignalPlanner(data.lines, data.signals ?? []);
        t.crossings = new CrossingPlanner(data.lines);
        t.status = 'planning';
        // 機場場站與主機場平台不鋪路：分塊 6 km 內有機場才逐點檢查（省下大部分呼叫）
        t.nearAirport = rectDistance(t.rect, 0, RUNWAY_CONFIG.centerZ) < 6000 || getAirports().some((a) => rectDistance(t.rect, a.x, a.z) < 6000);
        t.nearLandmark = hasLandmarkSiteNear(t.rect.minX, t.rect.minZ, t.rect.maxX, t.rect.maxZ) || touchesPort(t.rect.minX, t.rect.minZ, t.rect.maxX, t.rect.maxZ);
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
        if (t.status === 'ready' || t.status === 'planning') {
          t.data = null;
          t.junctions = null;
          t.ways = null;
          t.signals = null;
          t.crossings = null;
          t.dark = null;
          t.bench = null;
          t.status = 'idle';
          this.bridges.removeTile(t.key);
          this.lamps.removeTile(t.key);
          this.traffic.removeTile(t.key);
          this.signals.removeTile(t.key);
          this.trains.removeTile(t.key);
          this.overhead.removeTile(t.key);
          this.stations?.removeTile(t.key);
          this.crossings.removeTile(t.key);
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
      this.jobs.push({ tile: t, tier, rank: TIERS.indexOf(tier) * 1e6 + dist, line: 0, area: 0, shore: [], banks: [], road: createSink(), water: createSink(), trims: [], totals: [], marks: [] });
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

  /** 剛下載的分塊：分幀算出節點銜接後才開始鋪路與建橋；全部完成回傳 true */
  private planTiles(late: () => boolean): boolean {
    const planning = [...this.tiles.values()].filter((t) => t.status === 'planning');
    if (planning.length > 1) planning.sort((a, b) => rectDistance(a.rect, _cam.x, _cam.z) - rectDistance(b.rect, _cam.x, _cam.z));
    for (const t of planning) {
      if (!t.ways!.step(late) || !t.junctions!.step(late) || !t.signals!.step(late) || !t.crossings!.step(late)) return false;
      const { lines } = t.data!;
      clearSignals(t.crossings!.crossings, t.signals!.junctions, lines);
      t.bench!.mergeBy(new RoadIndex(lines, t.rect));
      t.bench!.adjuster = crossingLevels(t.crossings!.crossings, lines, (x, z) => this.groundAt(x, z), t.rect);
      t.status = 'ready';
      this.scanTimer = 0;
      const { approaches, trims } = t.junctions!.plan!;
      const skip = this.skipOf(t).road;
      this.bridges.addTile(t.key, t.rect, t.data!, approaches.map((i) => lines[i]), t.bench!, skip);
      this.lamps.addTile(t.key, t.rect, lines, trims, t.dark!, skip, t.bench!);
      const planner = t.junctions!;
      this.traffic.addTile(t.key, t.rect, lines, (id, atEnd) => planner.onward(id, atEnd), t.dark!, skip, t.bench!, t.crossings!.crossings);
      this.signals.addTile(t.key, t.rect, lines, t.signals!.junctions, skip, t.bench!);
      this.trains.addTile(t.key, lines, skip, t.bench!);
      this.overhead.addTile(t.key, t.rect, lines, skip, t.bench!);
      this.stations?.addTile(t.key, t.rect, lines, t.bench!);
      this.crossings.addTile(t.key, t.rect, lines, t.crossings!.crossings, skip, t.bench!);
    }
    return true;
  }

  private runJobs(budgetMs: number): void {
    const t0 = performance.now();
    if (!this.planTiles(() => performance.now() - t0 > budgetMs)) {
      this.buildMs += performance.now() - t0;
      return;
    }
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
    const { order, trims } = job.tile.junctions!.plan!;
    const road = (x: number, z: number) => this.groundAt(x, z);
    // 河面從壩體底下通過，只貼地形
    const bed = (x: number, z: number) => this.surfaceAt(x, z);
    const { water: skip, road: skipRoad } = this.skipOf(job.tile);
    while (job.line < data.lines.length) {
      const id = order[job.line++];
      const ln = data.lines[id];
      const style = KIND_STYLE[ln.kind];
      if (!style || style.tier !== job.tier) continue;
      const sink = style.group === 'water' ? job.water : job.road;
      const height = style.group === 'water' ? bed : road;
      const skipAt = ln.airfield ? undefined : style.group === 'water' ? skip : skipRoad;
      const grid = job.tile.dark!;
      const light = hasLamps(ln.kind)
        ? { dark: (x: number, z: number) => (ln.great ? 0 : roadDark(ln.kind, ln.airfield ?? false, grid, x, z)), white: lampWhite(ln.kind, ln.pts[0], ln.pts[1]) }
        : undefined;
      if (ln.bridge) {
        // 橋面：資料內的高度；遠處地形較粗時不低於畫面上的地面
        const d = lineDistances(ln.pts);
        const deck = deckProfile(ln, height, d);
        const total = d[d.length - 1];
        buildRibbon(sink, ln.pts, style.widthM, ln.kind, BRIDGE_STEP_M, (x, z, t) => Math.max(deck(t * total), height(x, z)), { skip: skipAt, joint: ln.joint, ...light });
      } else {
        const water = style.group === 'water';
        // 河道中心線在水面多邊形內時不重複鋪
        const inArea = water && data.areas.length ? tileWaterMask(data) : null;
        const bench = job.tile.bench!;
        const falls = water && bench.steeper(ln.pts, STREAM_MAX) ? steepWater(ln.pts, height) : [];
        const level = water ? null : bench.of(ln);
        const gone = falls.length || level?.tunnels.length;
        const skipLine =
          inArea || gone
            ? (x: number, z: number, s: number) => (inArea?.(x, z) ?? false) || (skipAt?.(x, z) ?? false) || (level?.inTunnel(s) ?? false) || falls.some(([a, b]) => s > a && s < b)
            : skipAt;
        // 坡地上的道路取水平的路基高度，其餘貼地
        const at = level ? (x: number, z: number, t: number) => level.edge(t * level.total, height(x, z)) : height;
        buildRibbon(sink, ln.pts, level ? (s) => level.width(s) : style.widthM, ln.kind, WATER_STEP_M, at, { skip: skipLine, drape: true, joint: ln.joint, stops: level?.stops(), gridM: water ? 0 : TERRAIN_GRID_M, gridAt: this.terrain.gridOrigin(ln.pts[0], ln.pts[1]), ...light });
      }
      if (style.group === 'road') {
        const [a, b] = ln.signals ?? [];
        const total = b?.marks ? lineDistances(ln.pts)[ln.pts.length / 2 - 1] : 0;
        const at = [a?.marks ? a.marks * MARK_PACK + a.base : 0, b?.marks ? b.marks * MARK_PACK + total - b.base : 0];
        for (let i = job.marks.length / 2; i < job.road.pos.length / 3; i++) job.marks.push(at[0], at[1]);
      } else if (style.group === 'rail') {
        for (let i = job.marks.length / 2; i < job.road.pos.length / 3; i++) job.marks.push(0, 0);
      }
      if (style.group !== 'water' && job.tier !== 'c') {
        const d = lineDistances(ln.pts);
        const o = id * TRIMS;
        const lanes = laneCount(ln);
        const bench = ln.bridge ? null : job.tile.bench!.of(ln);
        for (let i = job.totals.length; i < job.road.pos.length / 3; i++) {
          const s = job.road.uv[i * 2 + 1];
          const half = (bench?.width(s) ?? style.widthM) * 0.5;
          job.totals.push(d[d.length - 1]);
          job.trims.push(trims[o], trims[o + 1], trims[o + 2], lanes, trims[o + 3], trims[o + 4], trims[o + 5], Math.round((leftHalf(ln, s, half) / half) * 255));
        }
      }
      if ((job.line & 15) === 0 && performance.now() - t0 > budgetMs) return false;
    }
    if (job.tier === 'a') {
      while (job.area < data.areas.length) {
        const a = data.areas[job.area++];
        const x0 = a.verts[0];
        const z0 = a.verts[1];
        // W2 已鋪日月潭等湖面的範圍不重複；同半徑內高度差很多的水庫（明湖、明潭）照常鋪
        if (isAtLakeLevel(x0, z0, a.level ?? bed(x0, z0))) continue;
        // 機場場站內不鋪水面（與河道線一致；例如高雄場站東側的水道多邊形會蓋在停車場與道路上）
        const cut = skip ? cutArea(a.verts, a.index, skip) : a;
        // 湖面是水平的，不必細分；河面貼地，細分到接近地形格的大小
        const flat = a.kind === RoadKind.lake || a.kind === RoadKind.pond;
        const fine = flat ? cut : subdivideArea(cut.verts, cut.index, WATER_EDGE_M);
        // 攔河堰上游的水平水面是河道的一段，顏色與河面相同
        this.emitArea(job.water, fine.verts, fine.index, a.open ? RoadKind.waterArea : a.kind, bed, a.level);
        // 岸線取自挖除前的多邊形：挖除時只細分跨越邊界的三角形，與相鄰三角形的共用邊對不起來，
        // 會被誤判成岸、在水面中間畫出斜紋；場站內的岸邊帶由下面的 skip 略過
        if (a.kind !== RoadKind.pond && !a.open) job.shore.push(a);
        if (performance.now() - t0 > budgetMs) return false;
      }
      if (job.shore.length) {
        job.banks = shoreLines(job.shore, (x, z) => onRectEdge(job.tile.rect, x, z));
        job.shore = [];
        if (performance.now() - t0 > budgetMs) return false;
      }
      while (job.banks.length) {
        buildRibbon(job.water, job.banks.pop()!, BANK_WIDTH_M, RoadKind.bank, WATER_EDGE_M * 0.5, bed, { skip, drape: true });
        if (performance.now() - t0 > budgetMs) return false;
      }
    }
    // 塘堤：只在中距離內建置；魚塭小而多，每座各自取邊界，沿折線頂點貼地
    while (job.tier === 'b' && job.area < data.areas.length) {
      const a = data.areas[job.area++];
      if (a.kind !== RoadKind.pond) continue;
      for (const line of shoreLines([a], (x, z) => onRectEdge(job.tile.rect, x, z))) buildRibbon(job.water, line, POND_BANK_M, RoadKind.pondBank, Infinity, bed, { skip, drape: true });
      if ((job.area & 7) === 0 && performance.now() - t0 > budgetMs) return false;
    }
    return true;
  }

  private emitArea(sink: RibbonSink, verts: ArrayLike<number>, index: ArrayLike<number>, kind: number, height: (x: number, z: number) => number, level?: number): void {
    const n = verts.length / 2;
    const base = sink.pos.length / 3;
    const hs = new Float64Array(n);
    for (let i = 0; i < n; i++) hs[i] = height(verts[i * 2], verts[i * 2 + 1]);
    // 湖泊、水庫、魚塭：水面水平（資料附的水位，沒有時取各頂點地面高度的中位數）；河道等其餘水面貼地
    let flat = level ?? Number.NaN;
    if (level === undefined && (kind === RoadKind.lake || kind === RoadKind.pond)) {
      const sorted = Array.from(hs).sort((a, b) => a - b);
      flat = sorted[Math.floor(sorted.length / 2)];
    }
    // 魚塭的水色：每座一個由位置算出的亂數
    const seed = kind === RoadKind.pond ? Math.abs(Math.sin(verts[0] * 12.9898 + verts[1] * 78.233) * 43758.5453) % 1 : 0;
    for (let i = 0; i < n; i++) {
      sink.pos.push(verts[i * 2], Number.isNaN(flat) ? hs[i] : flat, verts[i * 2 + 1]);
      sink.uv.push(seed, 0);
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
      if (mat === this.roadMat) g.setAttribute('aMarks', new THREE.Float32BufferAttribute(job.marks, 2));
      if (mat === this.roadMat && job.totals.length) {
        const trims = new THREE.InterleavedBuffer(new Uint8Array(job.trims), 8);
        g.setAttribute('aTrimA', new THREE.InterleavedBufferAttribute(trims, 4, 0));
        g.setAttribute('aTrimB', new THREE.InterleavedBufferAttribute(trims, 4, 4));
        g.setAttribute('aTotal', new THREE.Float32BufferAttribute(job.totals, 1));
      }
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = name;
      // 水面在道路之前畫，橋面蓋在河面上
      mesh.renderOrder = mat === this.waterMat ? 1 : ROAD_ORDER[job.tier];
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
    this.bridges.dispose();
    this.lamps.dispose();
    this.traffic.dispose();
    this.signals.dispose();
    this.trains.dispose();
    this.overhead.dispose();
    this.stations?.dispose();
    this.crossings.dispose();
    this.roadMat.dispose();
    this.waterMat.dispose();
  }
}
