import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Flag, Home, Plane, RotateCcw, Undo2 } from 'lucide-react';
import type { FlightEngine } from '../scene/FlightEngine';
import type { FlightFailure } from '../game/failure';
import { ShellButton } from './shell/ShellButton';

// 失敗畫面：墜毀與任務失敗共用一個視窗，說明原因與下次作法，並可由檢查點重試。

const POLL_MS = 100;
const FOCUS_DELAY_MS = 800;

interface FailureLayerProps {
  engineRef: { readonly current: FlightEngine | null };
  /** 有其他面板（暫停、任務選單等）開啟時先隱藏 */
  hidden: boolean;
  /** 自由飛行的起飛情境名稱 */
  startLabel: string;
  /** 任務失敗但沒有墜毀時為 true：由外殼暫停飛行，避免飛機在視窗後方繼續前進 */
  onHold: (hold: boolean) => void;
  onRestart: () => void;
  onMissions: () => void;
  onMainMenu: () => void;
}

export function FailureLayer({ engineRef, hidden, startLabel, onHold, onRestart, onMissions, onMainMenu }: FailureLayerProps) {
  const [failure, setFailure] = useState<FlightFailure | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      const engine = engineRef.current;
      if (!engine?.hasFailure()) setFailure(null);
      else setFailure((prev) => prev ?? engine.describeFailure());
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [engineRef]);

  const hold = failure !== null && !failure.crashed;
  useEffect(() => onHold(hold), [hold, onHold]);

  const retry = useCallback(() => {
    if (engineRef.current?.retryFromCheckpoint()) setFailure(null);
  }, [engineRef]);
  const restart = useCallback(() => {
    setFailure(null);
    onRestart();
  }, [onRestart]);

  // 暫停中的飛行不接收按鍵，R 由此處理；墜毀時由遊戲引擎處理
  const visible = failure !== null && !hidden;
  useEffect(() => {
    if (!visible || !hold) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyR' && !e.repeat) restart();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, hold, restart]);

  // 稍後才把焦點移到第一個按鈕：失敗當下玩家可能仍按著飛行按鍵，立刻移動焦點會誤觸
  const actionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!visible) return;
    const id = window.setTimeout(() => actionsRef.current?.querySelector('button')?.focus({ preventScroll: true }), FOCUS_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [visible]);

  if (!visible || !failure) return null;
  const { missionTitle, checkpointLabel } = failure;
  const restartLabel = missionTitle ? '從任務起點重新開始（R）' : `重新開始：${startLabel}（R）`;

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center overflow-y-auto bg-[#030d12]/55 p-3 pointer-events-auto"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="failure-title"
      data-testid="failure-panel"
      data-failure={failure.crashed ? 'crash' : 'mission'}
    >
      <div className="w-full max-w-[480px] border border-amber-400/60 bg-[#071920]/96 text-emerald-50 shadow-2xl">
        <header className="flex items-start gap-3 border-b border-amber-400/30 px-5 py-4">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="min-w-0">
            <h2 id="failure-title" className="text-xl font-bold leading-snug text-amber-100" data-testid="failure-title">
              {failure.title}
            </h2>
            {missionTitle && <p className="mt-0.5 text-xs text-emerald-200/85">任務：{missionTitle}</p>}
          </div>
        </header>

        <div className="space-y-3 px-5 py-4 text-sm leading-relaxed">
          <p data-testid="failure-cause">{failure.cause}</p>
          <section>
            <h3 className="mb-1 text-[13px] font-bold text-cyan-100">下次可以這樣做</h3>
            <ul className="list-disc space-y-1 pl-5 marker:text-cyan-300" data-testid="failure-advice">
              {failure.advice.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>
        </div>

        <div className="space-y-2 border-t border-amber-400/30 px-5 py-4" ref={actionsRef}>
          {checkpointLabel && (
            <ShellButton
              tone="primary"
              icon={<Undo2 className="h-4 w-4" />}
              label="從檢查點重試"
              detail={missionTitle ? `${checkpointLabel}，成績標示為重試，不列入最佳紀錄` : checkpointLabel}
              onClick={retry}
              data-testid="failure-retry"
            />
          )}
          <ShellButton tone={checkpointLabel ? 'normal' : 'primary'} icon={<RotateCcw className="h-4 w-4" />} label={restartLabel} onClick={restart} data-testid="failure-restart" />
          <div className="grid grid-cols-2 gap-2">
            {hold ? (
              <ShellButton icon={<Plane className="h-4 w-4" />} label="改為自由飛行" onClick={() => engineRef.current?.clearMission()} data-testid="failure-free-flight" />
            ) : (
              <ShellButton icon={<Home className="h-4 w-4" />} label="回主選單" onClick={onMainMenu} data-testid="failure-menu" />
            )}
            <ShellButton icon={<Flag className="h-4 w-4" />} label="選擇任務（J）" onClick={onMissions} data-testid="failure-missions" />
          </div>
        </div>
      </div>
    </div>
  );
}
