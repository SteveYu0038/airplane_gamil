// 一鍵效能基準（S1）：固定場景 × 四種畫質，逐幀記錄幀時間與繪製統計。
// 網址加 ?bench=1 進入（?bench=fast 為煙霧測試用的短版）。每段都重新出生，讓各畫質走同一段路徑；
// 天候固定白天晴朗，結束後由呼叫端還原使用者設定。說明見 docs/perf-benchmark.md。

import type { QualityPreset } from '../../scene/engine/qualityProfiles';
import type { PostFxSettings } from '../../scene/engine/postFx';
import type { CameraMode } from '../../scene/cameraRig';
import type { SpawnSpec } from '../../sim/spawn';
import type { AircraftGuideSpeeds } from '../../sim/aircraftCatalog';
import { defaultDepartureEnd, scenarioSpawnSpec } from '../../sim/scenarioSpawn';
import { runwayEnds } from '../../guidance/navMath';
import { getAirports } from '../../sim/terrainData';
import {
  BENCH_QUALITY_ORDER,
  estimateGpuMemory,
  summarizeCounter,
  summarizeFrames,
  type BenchReport,
  type BenchSegmentResult,
  type BenchTiming,
  type GpuMemoryInputs,
} from './benchmarkMath';

/** 拆解量測用的畫質覆寫：在畫質設定之上關掉或降低單一項目，找出每幀時間花在哪裡 */
export interface BenchOverride {
  /** 相對於畫質原生像素比的倍率（0.75＝像素比 2 降為 1.5） */
  renderScale?: number;
  postFx?: Partial<PostFxSettings>;
  sunShadows?: boolean;
  farShadow?: boolean;
  clouds?: boolean;
  vegetation?: boolean;
  /** false＝只保留遠景面片樹，不畫 3D 近景樹 */
  vegetationNear?: boolean;
  /** false＝地表不計算近景細節（只剩衛星影像） */
  terrainDetail?: boolean;
  /** false＝不畫機場近景細部、停放客機與地勤車 */
  airportDetail?: boolean;
  suburbs?: boolean;
  /** false＝隱藏自己的飛機（駕駛艙視角時即為座艙） */
  aircraft?: boolean;
}

export interface BenchVariant {
  id: string;
  label: string;
  override: BenchOverride | null;
}

/** ?bench=ablate：台北低空進場（實測最重）在「高」畫質逐項關閉，每項與基準的差即該項成本 */
export const ABLATION_QUALITY: QualityPreset = 'high';
export const ABLATION_SCENE_ID = 'taipei-approach';
export const ABLATION_VARIANTS: readonly BenchVariant[] = [
  { id: 'base', label: '基準', override: null },
  { id: 'no-ao', label: '關環境光遮蔽', override: { postFx: { ao: 'off' } } },
  { id: 'smaa', label: 'MSAA 改 SMAA', override: { postFx: { multisampling: 0 } } },
  { id: 'no-bloom', label: '關泛光', override: { postFx: { bloom: 0 } } },
  { id: 'no-postfx', label: '關後處理', override: { postFx: { enabled: false } } },
  { id: 'scale-075', label: '解析度 0.75', override: { renderScale: 0.75 } },
  { id: 'no-sun-shadow', label: '關太陽陰影', override: { sunShadows: false } },
  { id: 'no-far-shadow', label: '關遠距陰影', override: { farShadow: false } },
  { id: 'no-clouds', label: '關雲', override: { clouds: false } },
  { id: 'no-near-trees', label: '關近景樹', override: { vegetationNear: false } },
  { id: 'no-vegetation', label: '關植被', override: { vegetation: false } },
  { id: 'no-suburbs', label: '關市郊房屋', override: { suburbs: false } },
  { id: 'no-terrain-detail', label: '關地表細節', override: { terrainDetail: false } },
  { id: 'minimal', label: '全部最低', override: { renderScale: 0.5, postFx: { enabled: false }, sunShadows: false, farShadow: false, clouds: false, vegetation: false } },
];

/** ?bench=ablate-runway：座艙跑道靜止，找出機場與座艙各項的成本（第 5 次 Mac 檢核較第 3 次慢 11～21%，原因待查） */
export const RUNWAY_SCENE_ID = 'cockpit-runway';
export const RUNWAY_VARIANTS: readonly BenchVariant[] = [
  { id: 'base', label: '基準', override: null },
  { id: 'no-aircraft', label: '隱藏座艙', override: { aircraft: false } },
  { id: 'no-terrain-detail', label: '關地表細節', override: { terrainDetail: false } },
  { id: 'no-airport-detail', label: '關機場近景細部與停放客機', override: { airportDetail: false } },
  { id: 'no-suburbs', label: '關市郊房屋', override: { suburbs: false } },
  { id: 'no-vegetation', label: '關植被', override: { vegetation: false } },
  { id: 'no-sun-shadow', label: '關太陽陰影', override: { sunShadows: false } },
  { id: 'no-ao', label: '關環境光遮蔽', override: { postFx: { ao: 'off' } } },
  { id: 'smaa', label: 'MSAA 改 SMAA', override: { postFx: { multisampling: 0 } } },
  { id: 'no-postfx', label: '關後處理', override: { postFx: { enabled: false } } },
  { id: 'scale-075', label: '解析度 0.75', override: { renderScale: 0.75 } },
];

/** FlightEngine 提供給效能基準的介面（方便測試替身） */
export interface BenchHost {
  /** 拆解量測：下一次 setQuality 起套用的覆寫（null＝取消） */
  setBenchOverride(o: BenchOverride | null): void;
  benchmarkSpawn(spec: SpawnSpec, camera: CameraMode, opts?: { clearanceM?: number }): Promise<void>;
  setQuality(q: QualityPreset): void;
  setTimeOfDay(mode: 'day'): void;
  setWeatherMode(mode: 'clear', immediate?: boolean): void;
  getRenderCounters(): { calls: number; triangles: number };
  isStreamingSettled(): boolean;
  getGpuMemoryInputs(): GpuMemoryInputs & { pixelRatio: number };
  getPerfStats(): { geometries: number; textures: number; softwareGl: boolean };
  getGpuName(): string;
  getDepthMode(): 'log' | 'reversed';
  getCurrentAircraft(): { guideSpeeds: AircraftGuideSpeeds };
}

export interface BenchScene {
  id: string;
  label: string;
  camera: CameraMode;
  spawn: (guide: AircraftGuideSpeeds) => SpawnSpec;
  clearanceM?: number;
}

/** 中部山區（合歡山一帶）在世界座標的位置；投影見 tools/world/build_world_v03.py */
const MOUNTAIN_X = 1900;
const MOUNTAIN_Z = 53200;

export const BENCH_SCENES: readonly BenchScene[] = [
  {
    // 與 G2 實機基準同條件：主機場 36 跑道、駕駛艙視角、靜止
    id: 'cockpit-runway',
    label: '座艙跑道靜止',
    camera: 'cockpit',
    spawn: (g) => scenarioSpawnSpec('runway', g, defaultDepartureEnd()),
  },
  {
    // 松山 10 跑道五邊：由萬華、板橋上空向東，近景城市建築、道路、台北 101
    id: 'taipei-approach',
    label: '台北低空進場',
    camera: 'cockpit',
    spawn: (g) => {
      const songshan = getAirports().find((a) => a.id === 'songshan');
      return scenarioSpawnSpec('approach', g, songshan ? runwayEnds(songshan)[0] : defaultDepartureEnd());
    },
  },
  {
    // 合歡山上空往西南，追蹤視角：近景地形區塊最多（W2 實測繪製呼叫 600–700）
    id: 'mountain-cruise',
    label: '中部山區巡航',
    camera: 'chase',
    clearanceM: 900,
    spawn: (g) => ({
      kind: 'air',
      x: MOUNTAIN_X,
      z: MOUNTAIN_Z,
      altitudeFt: 0,
      headingDeg: 200,
      speedKt: g.cruiseKt,
      flaps: 0,
      gearDown: false,
      throttle: 0.65,
      pitchDeg: 1.5,
    }),
  },
];

export interface BenchProgress {
  index: number;
  total: number;
  sceneLabel: string;
  quality: QualityPreset;
  phase: 'settle' | 'warmup' | 'measure';
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 分段等待，取消時提早結束 */
async function wait(ms: number, isCancelled: () => boolean): Promise<void> {
  const end = performance.now() + ms;
  while (!isCancelled() && performance.now() < end) await sleep(Math.min(100, end - performance.now()));
}

/** 以 requestAnimationFrame 記錄 durationMs 內的逐幀間隔與繪製統計 */
function recordFrames(host: BenchHost, durationMs: number, isCancelled: () => boolean): Promise<{ frames: number[]; calls: number[]; tris: number[] }> {
  return new Promise((resolve) => {
    const frames: number[] = [];
    const calls: number[] = [];
    const tris: number[] = [];
    let start = -1;
    let last = -1;
    const step = (t: number) => {
      if (start < 0) {
        start = t;
        last = t;
      } else {
        frames.push(t - last);
        last = t;
        const c = host.getRenderCounters();
        calls.push(c.calls);
        tris.push(c.triangles);
      }
      // 取消時立即結束（Codex #53 P2），不必等滿整段
      if (t - start >= durationMs || isCancelled()) resolve({ frames, calls, tris });
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

export type BenchMode = 'standard' | 'ablate' | 'ablate-runway';

interface PlannedSegment {
  scene: BenchScene;
  quality: QualityPreset;
  variant?: BenchVariant;
}

/** 標準：3 場景 × 4 畫質；拆解：單一場景（台北低空進場或座艙跑道）「高」畫質 × 各覆寫變體 */
export function buildPlan(mode: BenchMode): PlannedSegment[] {
  if (mode !== 'standard') {
    const [id, variants] = mode === 'ablate' ? [ABLATION_SCENE_ID, ABLATION_VARIANTS] : [RUNWAY_SCENE_ID, RUNWAY_VARIANTS];
    const scene = BENCH_SCENES.find((s) => s.id === id) ?? BENCH_SCENES[0];
    return variants.map((variant) => ({ scene, quality: ABLATION_QUALITY, variant }));
  }
  return BENCH_SCENES.flatMap((scene) => BENCH_QUALITY_ORDER.map((quality) => ({ scene, quality })));
}

export async function runBenchmark(
  host: BenchHost,
  timing: BenchTiming,
  onProgress: (p: BenchProgress) => void,
  isCancelled: () => boolean = () => false,
  mode: BenchMode = 'standard',
): Promise<BenchReport | null> {
  const env = {
    userAgent: navigator.userAgent,
    gpu: host.getGpuName(),
    devicePixelRatio: window.devicePixelRatio,
    screen: `${screen.width}x${screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    softwareGl: host.getPerfStats().softwareGl,
    build: String(import.meta.env.VITE_BUILD_ID ?? 'dev'),
    startedAt: new Date().toISOString(),
    timing: { ...timing },
    mode,
    depth: host.getDepthMode(),
  };
  host.setTimeOfDay('day');
  host.setWeatherMode('clear', true);

  const plan = buildPlan(mode);
  const results: BenchSegmentResult[] = [];
  let index = 0;
  try {
    for (const seg of plan) {
      if (isCancelled()) return null;
      index++;
      const { scene, quality, variant } = seg;
      const progress = (phase: BenchProgress['phase']) =>
        onProgress({ index, total: plan.length, sceneLabel: variant ? `${scene.label}｜${variant.label}` : scene.label, quality, phase });
      progress('settle');
      host.setBenchOverride(variant?.override ?? null);
      host.setQuality(quality);
      await host.benchmarkSpawn(scene.spawn(host.getCurrentAircraft().guideSpeeds), scene.camera, { clearanceM: scene.clearanceM });
      const t0 = performance.now();
      let settled = host.isStreamingSettled();
      while (!settled && !isCancelled() && performance.now() - t0 < timing.settleMaxMs) {
        await sleep(100);
        settled = host.isStreamingSettled();
      }
      const settleMs = performance.now() - t0;
      progress('warmup');
      await wait(timing.warmupMs, isCancelled);
      if (isCancelled()) return null;
      progress('measure');
      const rec = await recordFrames(host, timing.measureMs, isCancelled);
      if (isCancelled()) return null;
      const mem = host.getGpuMemoryInputs();
      const stats = host.getPerfStats();
      results.push({
        scene: scene.id,
        sceneLabel: scene.label,
        quality,
        ...(variant ? { variant: variant.id, variantLabel: variant.label } : {}),
        frame: summarizeFrames(rec.frames),
        drawCalls: summarizeCounter(rec.calls),
        triangles: summarizeCounter(rec.tris),
        geometries: stats.geometries,
        textures: stats.textures,
        pixelRatio: mem.pixelRatio,
        bufferWidth: mem.bufferWidth,
        bufferHeight: mem.bufferHeight,
        gpuMemory: estimateGpuMemory(mem),
        settleMs: Math.round(settleMs),
        settled,
      });
    }
  } finally {
    host.setBenchOverride(null);
  }
  return { version: 1, env, results };
}
