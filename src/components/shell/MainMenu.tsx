import { BookOpen, Flag, Info, Play, Plane, SlidersHorizontal, Keyboard } from 'lucide-react';
import { ShellButton } from './ShellButton';

// 主選單：四個入口固定在左側，右側保留目前場景。遊戲在主選單期間暫停。

interface MainMenuProps {
  /** 有進行中的飛行時為 true（由暫停選單回到主選單） */
  hasFlight: boolean;
  /** 曾經飛過：沿用上次設定；否則以預設設定起飛 */
  hasFlown: boolean;
  /** 進行中的飛行或上次設定的摘要 */
  planSummary: string;
  /** 教學進度，例如「第 2 課：基本操控練習」；全部完成時為 null */
  nextLesson: string | null;
  busy: boolean;
  onContinue: () => void;
  onTutorial: () => void;
  onMissions: () => void;
  onFreeFlight: () => void;
  onSettings: () => void;
  onControls: () => void;
  onCredits: () => void;
}

export function MainMenu(p: MainMenuProps) {
  const continueLabel = p.hasFlight || p.hasFlown ? '繼續飛行' : '立即起飛';
  return (
    <div
      className="fixed inset-0 z-30 overflow-y-auto bg-gradient-to-r from-[#04121a]/92 via-[#04121a]/60 to-transparent pointer-events-auto"
      data-testid="main-menu"
      role="dialog"
      aria-label="主選單"
    >
      <div className="flex min-h-full w-[min(400px,100vw)] flex-col justify-center gap-6 px-8 py-6">
        <header>
          <h1 className="text-3xl font-bold tracking-wide text-emerald-50">蒼穹模擬器</h1>
          <p className="mt-1 text-sm text-emerald-200/85">台灣全島、金門、澎湖與虛構主題島</p>
        </header>

        <nav className="space-y-2" aria-label="開始遊戲">
          <ShellButton
            tone="primary"
            autoFocus
            icon={<Play className="h-5 w-5 fill-current" />}
            label={p.busy ? '準備中…' : continueLabel}
            detail={p.planSummary}
            disabled={p.busy}
            onClick={p.onContinue}
            data-testid="menu-continue"
          />
          <ShellButton
            icon={<BookOpen className="h-5 w-5 text-cyan-300" />}
            label="教學"
            detail={p.nextLesson ? `下一課：${p.nextLesson}` : '四課都已完成，可重複練習'}
            onClick={p.onTutorial}
            data-testid="menu-tutorial"
          />
          <ShellButton
            icon={<Flag className="h-5 w-5 text-fuchsia-300" />}
            label="任務"
            detail="進場挑戰、觀光環繞與跨島航線"
            onClick={p.onMissions}
            data-testid="menu-missions"
          />
          <ShellButton
            icon={<Plane className="h-5 w-5 text-emerald-300" />}
            label="自由飛行"
            detail="選擇機型、起飛地點、天候與時段"
            onClick={p.onFreeFlight}
            data-testid="menu-free-flight"
          />
        </nav>

        <nav className="grid grid-cols-3 gap-1" aria-label="其他">
          <ShellButton tone="quiet" className="!px-2" icon={<SlidersHorizontal className="h-4 w-4" />} label="設定" onClick={p.onSettings} data-testid="menu-settings" />
          <ShellButton tone="quiet" className="!px-2" icon={<Keyboard className="h-4 w-4" />} label="操作說明" onClick={p.onControls} data-testid="menu-controls" />
          <ShellButton tone="quiet" className="!px-2" icon={<Info className="h-4 w-4" />} label="素材致謝" onClick={p.onCredits} data-testid="menu-credits" />
        </nav>
      </div>
    </div>
  );
}
