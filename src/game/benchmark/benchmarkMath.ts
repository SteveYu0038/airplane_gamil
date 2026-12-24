// 一鍵效能基準（S1，資源策略評估 2026-12-19）：統計與顯示記憶體估算。
// 本檔不依賴瀏覽器，可單元測試；場景、出生點與量測流程見 benchmarkRunner.ts，說明見 docs/perf-benchmark.md。

import type { QualityPreset } from '../../scene/engine/qualityProfiles';
import { percentile } from '../perfMonitor';

/** 量測順序：由重到輕，避免前一段的串流資源讓較輕畫質佔便宜 */
export const BENCH_QUALITY_ORDER: readonly QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

export interface BenchTiming {
  /** 出生後等待地形與串流資源的上限（ms） */
  settleMaxMs: number;
  /** 切換畫質後、開始記錄前的暖機時間（ms），含著色器編譯 */
  warmupMs: number;
  /** 記錄時間（ms） */
  measureMs: number;
}

/** 正式量測：3 場景 × 4 畫質 × 約 22 秒 ≈ 5 分鐘 */
export const BENCH_TIMING_FULL: Readonly<BenchTiming> = Object.freeze({ settleMaxMs: 8000, warmupMs: 3000, measureMs: 15000 });
/** 煙霧測試用（?bench=fast）：只驗證流程可跑完 */
export const BENCH_TIMING_FAST: Readonly<BenchTiming> = Object.freeze({ settleMaxMs: 1500, warmupMs: 300, measureMs: 800 });

/** 超過此幀時間（ms）算一次明顯卡頓（低於 30 fps） */
export const JANK_FRAME_MS = 1000 / 30;

export interface FrameSummary {
  frames: number;
  fps: number;
  frameMsAvg: number;
  frameMsP95: number;
  frameMsP99: number;
  frameMsMax: number;
  /** 超過 JANK_FRAME_MS 的幀數 */
  jankFrames: number;
}

/** 由逐幀間隔（ms）計算幀率與百分位數；空陣列回傳全 0 */
export function summarizeFrames(frameMs: readonly number[]): FrameSummary {
  const n = frameMs.length;
  if (n === 0) return { frames: 0, fps: 0, frameMsAvg: 0, frameMsP95: 0, frameMsP99: 0, frameMsMax: 0, jankFrames: 0 };
  let sum = 0;
  let max = 0;
  let jank = 0;
  for (const v of frameMs) {
    sum += v;
    if (v > max) max = v;
    if (v > JANK_FRAME_MS) jank++;
  }
  const avg = sum / n;
  return {
    frames: n,
    fps: avg > 0 ? 1000 / avg : 0,
    frameMsAvg: avg,
    frameMsP95: percentile(frameMs, 95),
    frameMsP99: percentile(frameMs, 99),
    frameMsMax: max,
    jankFrames: jank,
  };
}

export interface CounterSummary {
  avg: number;
  max: number;
}

export function summarizeCounter(values: readonly number[]): CounterSummary {
  if (values.length === 0) return { avg: 0, max: 0 };
  let sum = 0;
  let max = 0;
  for (const v of values) {
    sum += v;
    if (v > max) max = v;
  }
  return { avg: sum / values.length, max };
}

/** 顯示記憶體估算的輸入（由 FlightEngine.getGpuMemoryInputs 提供） */
export interface GpuMemoryInputs {
  /** 繪製緩衝區實際像素（已乘像素比） */
  bufferWidth: number;
  bufferHeight: number;
  /** 後處理合成器是否啟用；未啟用時直接繪製到畫布 */
  postFx: boolean;
  /** 合成器多重取樣數（0＝SMAA） */
  multisampling: number;
  ao: 'full' | 'half' | 'off';
  bloom: boolean;
  /** 未啟用合成器時，畫布本身是否多重取樣（WebGL antialias） */
  canvasAntialias: boolean;
  /** 太陽陰影圖邊長（0＝關閉） */
  shadowMapSize: number;
  /** 遠距陰影圖邊長（0＝關閉） */
  farShadowMapSize: number;
  /** 用地地面圖每層的邊長（0＝關閉） */
  zoneMapSize: number;
  /** 已載入的衛星分塊數與邊長 */
  satelliteTiles: number;
  satelliteTilePx: number;
  /** 場景中其他貼圖（模型、圖集、程序貼圖）的估算位元組 */
  textureBytes: number;
}

export interface GpuMemoryEstimate {
  renderTargets: number;
  shadows: number;
  satellite: number;
  textures: number;
  total: number;
}

const MIPMAP_FACTOR = 4 / 3;

/**
 * 估算執行期顯示記憶體（位元組）。依程式設定推算，不是驅動程式回報值：
 * - 合成器：場景影像半浮點色彩 8 B＋深度 4 B／像素，多重取樣時另加同規格 × 取樣數（第六輪起只有一張多重取樣緩衝）；
 *   N8AO 為 1 張全解析度輸出加 3 張半浮點緩衝（半解析度為 1/4 像素），泛光 mip 鏈約 1/3 張，SMAA 2 張 RGBA8。
 * - 未啟用合成器：畫布 RGBA8＋深度，antialias 時 × 4。
 * - 用地地面圖：八層 RGBA8，加一張四倍取樣的暫存圖（色彩、深度與解析）。
 * - 陰影圖：深度 4 B＋色彩 4 B／像素（保守）。
 * - 衛星分塊：RGBA8 含 mipmap。
 */
export function estimateGpuMemory(i: GpuMemoryInputs): GpuMemoryEstimate {
  const px = Math.max(0, i.bufferWidth) * Math.max(0, i.bufferHeight);
  let rt: number;
  if (i.postFx) {
    rt = px * (8 + 4) * (1 + (i.multisampling > 0 ? i.multisampling : 0));
    if (i.ao !== 'off') rt += px * 8 + px * 3 * 8 * (i.ao === 'half' ? 0.25 : 1);
    if (i.bloom) rt += (px * 8) / 3;
    if (i.multisampling === 0) rt += px * 2 * 4;
  } else {
    rt = px * 8 * (i.canvasAntialias ? 4 : 1);
  }
  rt += i.zoneMapSize ** 2 * (8 * 4 + 4 * (4 + 4) + 4);
  const shadows = (i.shadowMapSize ** 2 + i.farShadowMapSize ** 2) * 8;
  const satellite = i.satelliteTiles * i.satelliteTilePx ** 2 * 4 * MIPMAP_FACTOR;
  const textures = Math.max(0, i.textureBytes);
  return { renderTargets: rt, shadows, satellite, textures, total: rt + shadows + satellite + textures };
}

/** 單張貼圖的顯示記憶體估算：壓縮貼圖（KTX2 轉碼後）以 1 B／像素，其餘 4 B，含 mipmap */
export function textureBytes(width: number, height: number, compressed: boolean, mipmaps: boolean): number {
  const base = Math.max(0, width) * Math.max(0, height) * (compressed ? 1 : 4);
  return mipmaps ? base * MIPMAP_FACTOR : base;
}

export interface BenchSegmentResult {
  scene: string;
  sceneLabel: string;
  quality: QualityPreset;
  frame: FrameSummary;
  /** 拆解量測（?bench=ablate）：關掉某項效果的變體代號與名稱；一般量測省略 */
  variant?: string;
  variantLabel?: string;
  drawCalls: CounterSummary;
  triangles: CounterSummary;
  /** 段落結束時的 renderer.info.memory */
  geometries: number;
  textures: number;
  /** 繪製像素比與緩衝區大小 */
  pixelRatio: number;
  bufferWidth: number;
  bufferHeight: number;
  gpuMemory: GpuMemoryEstimate;
  /** 等待地形與串流就緒花了多久（ms）；達上限表示仍在載入 */
  settleMs: number;
  settled: boolean;
}

export interface BenchEnvironment {
  userAgent: string;
  gpu: string;
  devicePixelRatio: number;
  screen: string;
  viewport: string;
  softwareGl: boolean;
  build: string;
  startedAt: string;
  timing: BenchTiming;
  /** 量測模式（舊報告沒有此欄＝standard） */
  mode?: 'standard' | 'ablate' | 'ablate-runway';
  /** 深度緩衝存法（舊報告沒有此欄＝對數深度） */
  depth?: 'log' | 'reversed';
}

export interface BenchReport {
  version: 1;
  env: BenchEnvironment;
  results: BenchSegmentResult[];
}

const MIB = 1024 * 1024;
const f1 = (n: number) => n.toFixed(1);
const int = (n: number) => Math.round(n).toLocaleString('en-US');

/** 依畫質判斷是否達標（docs/perf-budget.md §4 目標）；中、低以 60 fps 為準 */
export function meetsTarget(r: BenchSegmentResult): boolean {
  switch (r.quality) {
    case 'ultra':
      return r.frame.fps >= 45;
    case 'high':
      return r.frame.fps >= 55 && r.frame.frameMsP95 <= 20;
    default:
      return r.frame.fps >= 58;
  }
}

/**
 * 偵測畫面更新是否被瀏覽器或系統限制在 30 Hz（例如 Chrome 節能模式、電池供電；需驗證）：
 * 至少兩段的平均幀時間落在 33.3 ms ±0.6 且 P95 與平均相差 <1.5 ms（幀時間被鎖死而非負載波動）。
 */
export function detectRefreshCap(results: readonly BenchSegmentResult[]): number | null {
  const capMs = 1000 / 30;
  const locked = results.filter((r) => Math.abs(r.frame.frameMsAvg - capMs) < 0.6 && r.frame.frameMsP95 - r.frame.frameMsAvg < 1.5);
  return locked.length >= 2 ? 30 : null;
}

/** 表格「畫質」欄：拆解量測加上變體名稱 */
export function segmentQualityLabel(r: BenchSegmentResult): string {
  return r.variantLabel ? `${r.quality}｜${r.variantLabel}` : r.quality;
}

/** 產生 Markdown 表格（貼回對話或文件用） */
export function formatReportMarkdown(report: BenchReport): string {
  const e = report.env;
  const lines = [
    `效能基準${e.mode && e.mode !== 'standard' ? '（拆解）' : ''} ${e.startedAt}｜${e.build}`,
    `GPU：${e.gpu}｜螢幕像素比 ${e.devicePixelRatio}｜螢幕 ${e.screen}｜視窗 ${e.viewport}${e.softwareGl ? '｜軟體繪製' : ''}${e.depth ? `｜深度 ${e.depth === 'reversed' ? '反向浮點' : '對數'}` : ''}`,
    '',
    '| 場景 | 畫質 | fps | 平均 ms | P95 ms | P99 ms | 卡頓幀 | 繪製呼叫（平均／最高） | 三角面（最高） | 顯示記憶體估算 MiB | 達標 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const r of report.results) {
    lines.push(
      `| ${r.sceneLabel} | ${segmentQualityLabel(r)} | ${f1(r.frame.fps)} | ${f1(r.frame.frameMsAvg)} | ${f1(r.frame.frameMsP95)} | ${f1(r.frame.frameMsP99)} | ${r.frame.jankFrames} | ${int(r.drawCalls.avg)}／${int(r.drawCalls.max)} | ${int(r.triangles.max)} | ${int(r.gpuMemory.total / MIB)} | ${meetsTarget(r) ? '是' : '否'}${r.settled ? '' : '（串流未完成）'} |`,
    );
  }
  if (detectRefreshCap(report.results)) {
    lines.push('', '⚠ 多段幀時間鎖在 33.3 ms：畫面更新疑似被限制在 30 Hz（Chrome 節能模式、電池供電或系統低耗電模式，需驗證），未達 30 fps 的段落仍有效，其餘段落的實際上限未知。');
  }
  return lines.join('\n');
}
