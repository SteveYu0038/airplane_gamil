import React from 'react';
import type { FullPerfStats } from '../game/perfMonitor';

interface PerfOverlayProps {
  stats: FullPerfStats | null;
}

const fmt = (n: number, digits = 1) => (Number.isFinite(n) ? n.toFixed(digits) : '—');
const fmtInt = (n: number) => (Number.isFinite(n) ? Math.round(n).toLocaleString('zh-TW') : '—');

/** 開發用效能面板（F3 切換），用於記錄各批次的效能基準 */
export const PerfOverlay: React.FC<PerfOverlayProps> = ({ stats }) => {
  if (!stats) return null;
  const rows: Array<[string, string]> = [
    ['幀率', `${fmt(stats.fps)} fps`],
    ['平均幀時間', `${fmt(stats.frameMsAvg, 2)} ms`],
    ['P95 幀時間', `${fmt(stats.frameMsP95, 2)} ms`],
    ['物理耗時', `${fmt(stats.physicsMsAvg, 3)} ms／幀`],
    ['物理步數', `${fmt(stats.physicsStepsAvg, 2)} 步／幀`],
    ['繪製呼叫', fmtInt(stats.drawCalls)],
    ['三角面', fmtInt(stats.triangles)],
    ['幾何／貼圖', `${fmtInt(stats.geometries)}／${fmtInt(stats.textures)}`],
    ...(stats.vegetation
      ? ([['樹木 近景／遠景', `${fmtInt(stats.vegetation.nearTrees)}／${fmtInt(stats.vegetation.farTrees)}`]] as Array<[string, string]>)
      : []),
    ...(stats.suburbs ? ([['市郊房屋 細模／總數', `${fmtInt(stats.suburbs.near)}／${fmtInt(stats.suburbs.total)}`]] as Array<[string, string]>) : []),
    ...(stats.pixelRatio !== undefined
      ? ([['像素比（動態倍率）', `${fmt(stats.pixelRatio, 2)}（×${fmt(stats.renderScale ?? 1, 2)}）`]] as Array<[string, string]>)
      : []),
    ['WebGL', stats.softwareGl ? '軟體繪製' : '硬體加速'],
  ];
  return (
    <aside
      className="fixed top-20 left-3 z-30 pointer-events-none bg-black/75 border border-cyan-400/50 px-3 py-2 text-[11px] font-telemetry text-cyan-100 min-w-[190px]"
      aria-label="效能面板"
      data-testid="perf-overlay"
    >
      <p className="text-cyan-300 font-semibold mb-1">效能面板（F3 關閉）</p>
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 leading-snug">
          <span className="text-cyan-200/80">{label}</span>
          <span>{value}</span>
        </div>
      ))}
      <p className="mt-1 text-cyan-200/60">取樣 {stats.samples} 幀</p>
    </aside>
  );
};
