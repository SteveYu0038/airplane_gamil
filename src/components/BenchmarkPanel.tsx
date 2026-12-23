import React, { useEffect, useRef, useState } from 'react';
import type { FlightEngine } from '../scene/FlightEngine';
import { BENCH_TIMING_FAST, BENCH_TIMING_FULL, detectRefreshCap, formatReportMarkdown, meetsTarget, type BenchReport } from '../game/benchmark/benchmarkMath';
import { runBenchmark, type BenchMode, type BenchProgress } from '../game/benchmark/benchmarkRunner';

interface BenchmarkPanelProps {
  getEngine: () => FlightEngine | null;
  /** ?bench=fast：煙霧測試用短版 */
  fast: boolean;
  /** ?bench=ablate、ablate-runway：拆解量測（高畫質逐項關閉） */
  mode?: BenchMode;
  /** 量測結束或取消後還原使用者設定 */
  onRestore: () => void;
}

const QUALITY_LABEL: Record<string, string> = { ultra: '極致', high: '高', medium: '中', low: '低' };
const PHASE_LABEL: Record<BenchProgress['phase'], string> = { settle: '載入場景', warmup: '暖機', measure: '量測中' };
const MIB = 1024 * 1024;

declare global {
  interface Window {
    __benchReport?: BenchReport;
  }
}

/** 一鍵效能基準面板（網址加 ?bench=1）：自動跑 3 場景 × 4 畫質，結束後可複製或下載結果 */
export const BenchmarkPanel: React.FC<BenchmarkPanelProps> = ({ getEngine, fast, mode = 'standard', onRestore }) => {
  const [progress, setProgress] = useState<BenchProgress | null>(null);
  const [report, setReport] = useState<BenchReport | null>(null);
  const [state, setState] = useState<'waiting' | 'running' | 'done' | 'cancelled' | 'error'>('waiting');
  const [copied, setCopied] = useState(false);
  const cancelRef = useRef(false);

  useEffect(() => {
    let alive = true;
    document.body.dataset.bench = 'waiting';
    (async () => {
      // 等載入畫面結束（模型與世界資料就緒）
      while (alive && document.body.dataset.boot !== 'done') await new Promise((r) => setTimeout(r, 200));
      const engine = getEngine();
      if (!alive || !engine) return;
      setState('running');
      document.body.dataset.bench = 'running';
      try {
        const result = await runBenchmark(engine, fast ? BENCH_TIMING_FAST : BENCH_TIMING_FULL, (p) => alive && setProgress(p), () => cancelRef.current || !alive, mode);
        if (!alive) return;
        if (result) {
          window.__benchReport = result;
          setReport(result);
          setState('done');
          document.body.dataset.bench = 'done';
        } else {
          setState('cancelled');
          document.body.dataset.bench = 'cancelled';
        }
      } catch (err) {
        console.error('[效能基準] 失敗', err);
        if (alive) setState('error');
        document.body.dataset.bench = 'error';
      }
      onRestore();
    })();
    return () => {
      alive = false;
    };
    // 只在掛載時執行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fullText = report ? `${formatReportMarkdown(report)}\n\n\`\`\`json\n${JSON.stringify(report)}\n\`\`\`\n` : '';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fullText);
    } catch {
      // 剪貼簿不可用（非安全來源等）：退回選取文字框
      const ta = document.createElement('textarea');
      ta.value = fullText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
  };

  const download = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bench-${report.env.build}-${report.env.startedAt.slice(0, 19).replace(/[:T]/g, '')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <aside
      className="fixed bottom-3 right-3 z-50 max-w-[720px] max-h-[70vh] overflow-auto bg-black/85 border border-cyan-400/60 px-4 py-3 text-[12px] font-telemetry text-cyan-100"
      aria-label="效能基準"
      data-testid="bench-panel"
    >
      <p className="text-cyan-300 font-semibold mb-1">效能基準{mode !== 'standard' ? '（拆解）' : ''}{fast ? '（快速）' : ''}</p>
      {state === 'waiting' && <p>等待載入完成…</p>}
      {state === 'running' && progress && (
        <div className="space-y-1">
          <p>
            {progress.index}／{progress.total}　{progress.sceneLabel}　{QUALITY_LABEL[progress.quality]}　{PHASE_LABEL[progress.phase]}
          </p>
          <p className="text-cyan-200/70">量測期間請勿操作鍵盤滑鼠，也不要切換視窗或分頁（約 4～5 分鐘）。</p>
          <button
            type="button"
            className="mt-1 border border-cyan-400/60 px-2 py-0.5 pointer-events-auto"
            onClick={() => {
              cancelRef.current = true;
            }}
          >
            取消
          </button>
        </div>
      )}
      {state === 'cancelled' && <p>已取消，設定已還原。</p>}
      {state === 'error' && <p>量測失敗，請把主控台錯誤訊息回報。</p>}
      {state === 'done' && report && (
        <div>
          <p className="mb-1 text-cyan-200/80">
            GPU：{report.env.gpu}｜像素比 {report.env.devicePixelRatio}｜版本 {report.env.build}
          </p>
          <table className="w-full text-right border-collapse" data-testid="bench-table">
            <thead>
              <tr className="text-cyan-300">
                <th className="text-left pr-2">場景</th>
                <th className="pr-2">畫質</th>
                <th className="pr-2">fps</th>
                <th className="pr-2">P95 ms</th>
                <th className="pr-2">繪製呼叫</th>
                <th className="pr-2">顯示記憶體 MiB</th>
                <th>達標</th>
              </tr>
            </thead>
            <tbody>
              {report.results.map((r) => (
                <tr key={`${r.scene}-${r.quality}-${r.variant ?? ''}`}>
                  <td className="text-left pr-2">{r.sceneLabel}</td>
                  <td className="pr-2">{QUALITY_LABEL[r.quality]}{r.variantLabel ? `｜${r.variantLabel}` : ''}</td>
                  <td className="pr-2">{r.frame.fps.toFixed(1)}</td>
                  <td className="pr-2">{r.frame.frameMsP95.toFixed(1)}</td>
                  <td className="pr-2">{Math.round(r.drawCalls.avg)}</td>
                  <td className="pr-2">{Math.round(r.gpuMemory.total / MIB)}</td>
                  <td className={meetsTarget(r) ? 'text-emerald-300' : 'text-amber-300'}>{meetsTarget(r) ? '是' : '否'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {detectRefreshCap(report.results) && (
            <p className="mt-2 text-amber-300" data-testid="bench-refresh-cap">
              多段幀時間鎖在 33.3 ms，畫面更新疑似被限制在 30 Hz（Chrome 節能模式、電池供電或低耗電模式）。請接上電源、關閉 Chrome 節能模式後重跑。
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <button type="button" className="border border-cyan-400/60 px-2 py-0.5" onClick={copy} data-testid="bench-copy">
              {copied ? '已複製' : '複製結果'}
            </button>
            <button type="button" className="border border-cyan-400/60 px-2 py-0.5" onClick={download}>
              下載 JSON
            </button>
          </div>
          <p className="mt-1 text-cyan-200/70">請按「複製結果」後貼回對話。</p>
        </div>
      )}
    </aside>
  );
};
