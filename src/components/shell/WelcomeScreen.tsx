import { useState } from 'react';
import { Check, Play } from 'lucide-react';
import { DIFFICULTY_OPTIONS, type DifficultyLevel } from '../../game/difficulty';
import { ShellButton } from './ShellButton';

// 首次遊玩：先選難度，再邀請進入教學第 1 課。只出現一次。

interface WelcomeScreenProps {
  initialLevel: DifficultyLevel;
  busy: boolean;
  /** 選定難度並進入教學第 1 課 */
  onStartTutorial: (level: DifficultyLevel) => void;
  /** 選定難度並前往主選單 */
  onSkip: (level: DifficultyLevel) => void;
}

export function WelcomeScreen({ initialLevel, busy, onStartTutorial, onSkip }: WelcomeScreenProps) {
  const [level, setLevel] = useState<DifficultyLevel>(initialLevel);
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center overflow-y-auto bg-[#030d12]/70 p-4 pointer-events-auto"
      data-testid="welcome-screen"
      role="dialog"
      aria-modal="true"
      aria-label="第一次飛行"
    >
      <div className="w-full max-w-[640px] border border-emerald-400/50 bg-[#051419]/95 p-6 shadow-2xl">
        <h1 className="text-2xl font-bold text-emerald-50">歡迎登機</h1>
        <p className="mt-1 text-sm text-emerald-200/90">先選擇畫面要提供多少協助，之後可在設定中更改。</p>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="難度">
          {DIFFICULTY_OPTIONS.map((o) => {
            const on = o.id === level;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={on}
                data-welcome-difficulty={o.id}
                onClick={() => setLevel(o.id)}
                className={`border p-3 text-left cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                  on ? 'border-emerald-300 bg-emerald-500/20' : 'border-emerald-500/35 bg-[#081f28]/85 hover:border-cyan-400/60'
                }`}
              >
                <span className="flex items-center gap-1.5 text-[15px] font-bold text-emerald-50">
                  {on && <Check className="h-4 w-4 text-emerald-300" />}
                  {o.label}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-emerald-200/90">{o.description}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <ShellButton
            tone="primary"
            autoFocus
            icon={<Play className="h-5 w-5 fill-current" />}
            label={busy ? '準備中…' : '進入教學第 1 課'}
            detail="起飛與爬升，約 3 分鐘"
            disabled={busy}
            onClick={() => onStartTutorial(level)}
            data-testid="welcome-tutorial"
          />
          <ShellButton label="先看主選單" detail="自行選擇機型與起飛地點" disabled={busy} onClick={() => onSkip(level)} data-testid="welcome-skip" />
        </div>
      </div>
    </div>
  );
}
