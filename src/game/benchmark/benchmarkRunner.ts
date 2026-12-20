// 一鍵效能基準（S1）：固定場景 × 四種畫質，逐幀記錄幀時間與繪製統計。
// 網址加 ?bench=1 進入（?bench=fast 為煙霧測試用的短版）。每段都重新出生，讓各畫質走同一段路徑；
// 天候固定白天晴朗，結束後由呼叫端還原使用者設定。說明見 docs/perf-benchmark.md。

import type { QualityPreset } from '../../scene/engine/qualityProfiles';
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

/** FlightEngine 提供給效能基準的介面（方便測試替身） */
export interface BenchHost {
  benchmarkSpawn(spec: SpawnSpec, camera: CameraMode, opts?: { clearanceM?: number }): Promise<void>;
  setQuality(q: QualityPreset): void;
  setTimeOfDay(mode: 'day'): void;
  setWeatherMode(mode: 'clear', immediate?: boolean): void;
  getRenderCounters(): { calls: number; triangles: number };
  isStreamingSettled(): boolean;
  getGpuMemoryInputs(): GpuMemoryInputs & { pixelRatio: number };
  getPerfStats(): { geometries: number; textures: number; softwareGl: boolean };
  getGpuName(): string;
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

export async function runBenchmark(
  host: BenchHost,
  timing: BenchTiming,
  onProgress: (p: BenchProgress) => void,
  isCancelled: () => boolean = () => false,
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
  };
  host.setTimeOfDay('day');
  host.setWeatherMode('clear', true);

  const results: BenchSegmentResult[] = [];
  const total = BENCH_SCENES.length * BENCH_QUALITY_ORDER.length;
  let index = 0;
  for (const scene of BENCH_SCENES) {
    for (const quality of BENCH_QUALITY_ORDER) {
      if (isCancelled()) return null;
      index++;
      const progress = (phase: BenchProgress['phase']) => onProgress({ index, total, sceneLabel: scene.label, quality, phase });
      progress('settle');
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
  }
  return { version: 1, env, results };
}
