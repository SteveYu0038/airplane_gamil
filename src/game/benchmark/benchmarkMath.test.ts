import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BENCH_QUALITY_ORDER,
  BENCH_TIMING_FULL,
  detectRefreshCap,
  estimateGpuMemory,
  formatReportMarkdown,
  meetsTarget,
  segmentQualityLabel,
  summarizeCounter,
  summarizeFrames,
  textureBytes,
  type BenchReport,
  type BenchSegmentResult,
  type GpuMemoryInputs,
} from './benchmarkMath';

const MIB = 1024 * 1024;

test('效能基準：幀統計（平均、百分位、卡頓）', () => {
  const frames = [...Array(95).fill(16), ...Array(4).fill(20), 50];
  const s = summarizeFrames(frames);
  assert.equal(s.frames, 100);
  assert.ok(Math.abs(s.frameMsAvg - (95 * 16 + 80 + 50) / 100) < 1e-9);
  assert.equal(s.frameMsP95, 16);
  assert.equal(s.frameMsP99, 20);
  assert.equal(s.frameMsMax, 50);
  assert.equal(s.jankFrames, 1);
  assert.ok(Math.abs(s.fps - 1000 / s.frameMsAvg) < 1e-9);
});

test('效能基準：空資料回傳 0，不拋錯', () => {
  assert.equal(summarizeFrames([]).fps, 0);
  assert.deepEqual(summarizeCounter([]), { avg: 0, max: 0 });
  assert.deepEqual(summarizeCounter([100, 300]), { avg: 200, max: 300 });
});

test('效能基準：量測順序由重到輕、正式量測約 5 分鐘內', () => {
  assert.deepEqual(BENCH_QUALITY_ORDER, ['ultra', 'high', 'medium', 'low']);
  const perSegment = BENCH_TIMING_FULL.settleMaxMs + BENCH_TIMING_FULL.warmupMs + BENCH_TIMING_FULL.measureMs;
  assert.ok((3 * 4 * perSegment) / 60000 <= 6.5, '最壞情況不超過約 6.5 分鐘');
});

const ULTRA_RETINA: GpuMemoryInputs = {
  bufferWidth: 4800,
  bufferHeight: 2700,
  postFx: true,
  multisampling: 4,
  ao: 'full',
  bloom: true,
  canvasAntialias: true,
  shadowMapSize: 4096,
  farShadowMapSize: 4096,
  zoneMapSize: 1280,
  satelliteTiles: 10,
  satelliteTilePx: 1024,
  textureBytes: 128 * MIB,
};

test('效能基準：極致 Retina 顯示記憶體估算與評估文件同一量級（約 1.1–1.6 GiB）', () => {
  const e = estimateGpuMemory(ULTRA_RETINA);
  const gib = e.total / 1024 ** 3;
  assert.ok(gib > 1.1 && gib < 1.7, `實得 ${gib.toFixed(2)} GiB`);
  assert.equal(e.shadows, 2 * 4096 * 4096 * 8);
  assert.equal(e.total, e.renderTargets + e.shadows + e.satellite + e.textures);
});

test('效能基準：低畫質（無合成器、無陰影）顯示記憶體遠小於極致', () => {
  const low = estimateGpuMemory({
    ...ULTRA_RETINA,
    bufferWidth: 1920,
    bufferHeight: 1080,
    postFx: false,
    ao: 'off',
    bloom: false,
    shadowMapSize: 0,
    farShadowMapSize: 0,
    zoneMapSize: 0,
    satelliteTiles: 0,
  });
  assert.equal(low.shadows, 0);
  assert.equal(low.renderTargets, 1920 * 1080 * 8 * 4);
  assert.ok(low.total < estimateGpuMemory(ULTRA_RETINA).total / 3);
});

test('效能基準：貼圖估算（壓縮 1 B、未壓縮 4 B，mipmap × 4/3）', () => {
  assert.equal(textureBytes(1024, 1024, false, false), 4 * MIB);
  assert.equal(textureBytes(1024, 1024, true, true), (MIB * 4) / 3);
});

function seg(quality: BenchSegmentResult['quality'], fps: number, p95: number): BenchSegmentResult {
  const ms = 1000 / fps;
  return {
    scene: 'cockpit-runway',
    sceneLabel: '座艙跑道靜止',
    quality,
    frame: { frames: 900, fps, frameMsAvg: ms, frameMsP95: p95, frameMsP99: p95 + 2, frameMsMax: p95 + 10, jankFrames: 0 },
    drawCalls: { avg: 300, max: 320 },
    triangles: { avg: 900000, max: 1000000 },
    geometries: 1200,
    textures: 80,
    pixelRatio: 2,
    bufferWidth: 3840,
    bufferHeight: 2160,
    gpuMemory: estimateGpuMemory(ULTRA_RETINA),
    settleMs: 1200,
    settled: true,
  };
}

test('效能基準：達標判定沿用 docs/perf-budget.md §4', () => {
  assert.equal(meetsTarget(seg('ultra', 46, 30)), true);
  assert.equal(meetsTarget(seg('ultra', 40, 30)), false);
  assert.equal(meetsTarget(seg('high', 58, 19)), true);
  assert.equal(meetsTarget(seg('high', 58, 21)), false);
  assert.equal(meetsTarget(seg('low', 60, 17)), true);
});

test('效能基準：Markdown 報告每段一列', () => {
  const report: BenchReport = {
    version: 1,
    env: {
      userAgent: 'test',
      gpu: 'Apple M4',
      devicePixelRatio: 2,
      screen: '1920x1080',
      viewport: '1920x1080',
      softwareGl: false,
      build: 'abc1234',
      startedAt: '2026-12-20T00:00:00Z',
      timing: BENCH_TIMING_FULL,
      depth: 'reversed',
    },
    results: BENCH_QUALITY_ORDER.map((q) => seg(q, 60, 16.7)),
  };
  const md = formatReportMarkdown(report);
  assert.equal(md.split('\n').filter((l) => l.startsWith('| 座艙跑道靜止')).length, 4);
  assert.match(md, /Apple M4/);
  assert.match(md, /深度 反向浮點/);
});

test('效能基準：偵測 30 Hz 畫面更新限制（2026-12-20 Mac 實測：中低畫質全部 33.3 ms）', () => {
  // 鎖死：平均 33.33、P95 33.4
  const locked = [seg('medium', 30, 33.4), seg('low', 30, 34.0)];
  assert.equal(detectRefreshCap(locked), 30);
  // 只有一段不算；負載重的段落（P95 遠高於平均）不算
  assert.equal(detectRefreshCap([seg('medium', 30, 33.4)]), null);
  assert.equal(detectRefreshCap([seg('high', 28, 40.8), seg('ultra', 12, 84.2)]), null);
  assert.equal(detectRefreshCap([seg('low', 60, 17), seg('medium', 60, 17.2)]), null);
});

test('效能基準：拆解量測的畫質欄加上變體名稱', () => {
  assert.equal(segmentQualityLabel(seg('high', 30, 34)), 'high');
  assert.equal(segmentQualityLabel({ ...seg('high', 30, 34), variant: 'no-ao', variantLabel: '關環境光遮蔽' }), 'high｜關環境光遮蔽');
});
