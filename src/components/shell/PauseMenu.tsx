import { Flag, Home, Keyboard, Map as MapIcon, Play, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { ShellButton } from './ShellButton';

// 暫停選單（Esc）：物理、任務計時、指引與聲音停止，畫面保留在目前位置。

interface PauseMenuProps {
  /** 進行中的任務名稱；自由飛行時為 null */
  missionTitle: string | null;
  /** 自由飛行的起飛情境名稱，重新開始時回到這裡 */
  startLabel: string;
  onResume: () => void;
  onRestart: () => void;
  onMissions: () => void;
  onMap: () => void;
  onSettings: () => void;
  onControls: () => void;
  onMainMenu: () => void;
}

export function PauseMenu(p: PauseMenuProps) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center overflow-y-auto bg-[#030d12]/60 p-4 pointer-events-auto"
      data-testid="pause-menu"
      role="dialog"
      aria-modal="true"
      aria-label="暫停選單"
    >
      <div className="w-full max-w-[340px] border border-emerald-400/50 bg-[#051419]/95 p-5 shadow-2xl">
        <h2 className="text-xl font-bold text-emerald-50">已暫停</h2>
        <p className="mt-0.5 mb-4 text-xs text-emerald-200/85">{p.missionTitle ? `任務：${p.missionTitle}` : '自由飛行'}</p>
        <div className="space-y-1.5">
          <ShellButton tone="primary" autoFocus icon={<Play className="h-4 w-4 fill-current" />} label="繼續（Esc）" onClick={p.onResume} data-testid="pause-resume" />
          <ShellButton icon={<RotateCcw className="h-4 w-4 text-cyan-300" />} label={p.missionTitle ? '重新開始任務' : `重新開始（${p.startLabel}）`} onClick={p.onRestart} data-testid="pause-restart" />
          <ShellButton icon={<Flag className="h-4 w-4 text-fuchsia-300" />} label="飛行任務" onClick={p.onMissions} data-testid="pause-missions" />
          <ShellButton icon={<MapIcon className="h-4 w-4 text-emerald-300" />} label="全景地圖" onClick={p.onMap} data-testid="pause-map" />
          <ShellButton icon={<SlidersHorizontal className="h-4 w-4 text-emerald-300" />} label="設定" onClick={p.onSettings} data-testid="pause-settings" />
          <ShellButton icon={<Keyboard className="h-4 w-4 text-emerald-300" />} label="操作說明" onClick={p.onControls} data-testid="pause-controls" />
          <ShellButton icon={<Home className="h-4 w-4 text-emerald-300" />} label="回主選單" onClick={p.onMainMenu} data-testid="pause-main-menu" />
        </div>
      </div>
    </div>
  );
}
