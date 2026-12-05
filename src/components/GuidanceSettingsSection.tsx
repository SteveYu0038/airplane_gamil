import React from 'react';
import type { GuidanceSettings } from '../guidance/guidanceTypes';
import { getRecognitionCtor } from '../guidance/SpeechInput';
import { VOICE_COMMAND_EXAMPLES } from '../guidance/voiceCommands';

// 設定面板：飛行指引與語音互動（提示、語音朗讀、自動報高、語音輸入、語速）。

interface Props {
  settings: GuidanceSettings;
  onChange: (patch: Partial<GuidanceSettings>) => void;
}

const TOGGLES: ReadonlyArray<{ key: 'hints' | 'voice' | 'callouts' | 'voiceInput'; label: string }> = [
  { key: 'hints', label: '飛行指引提示' },
  { key: 'voice', label: '語音朗讀（指引、塔台）' },
  { key: 'callouts', label: '自動報高' },
  { key: 'voiceInput', label: '語音指令（按住 T 說話）' },
];

export const GuidanceSettingsSection: React.FC<Props> = ({ settings, onChange }) => {
  const speechOutSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const speechInSupported = getRecognitionCtor() !== null;
  return (
    <div className="pt-2.5 border-t border-emerald-500/25 space-y-1.5" data-testid="guidance-settings">
      <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300/90">
        <span>指引與語音</span>
        <span className="text-[10px] text-emerald-300/60">T 塔台、H 重複提示</span>
      </div>
      {TOGGLES.map((t) => {
        const unsupported = (t.key === 'voice' && !speechOutSupported) || (t.key === 'voiceInput' && !speechInSupported);
        const on = settings[t.key] && !unsupported;
        return (
          <div key={t.key} className="flex items-center justify-between">
            <span className="text-[11px] text-emerald-200/90">{t.label}</span>
            <button
              type="button"
              tabIndex={-1}
              aria-pressed={on}
              disabled={unsupported}
              data-guidance={t.key}
              onClick={(e) => {
                e.currentTarget.blur();
                onChange({ [t.key]: !settings[t.key] });
              }}
              className={`px-2.5 py-1 border text-[11px] font-medium transition-colors whitespace-nowrap ${
                unsupported
                  ? 'bg-[#082028]/40 border-emerald-500/15 text-emerald-300/40 cursor-not-allowed'
                  : on
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100 cursor-pointer'
                    : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50 cursor-pointer'
              }`}
            >
              {unsupported ? '瀏覽器不支援' : on ? '已開啟' : '已關閉'}
            </button>
          </div>
        );
      })}
      <label className="grid grid-cols-[88px_1fr_42px] items-center gap-2 text-[11px] text-emerald-200/90">
        <span className="truncate">語速</span>
        <input
          type="range"
          min={0.7}
          max={1.5}
          step={0.05}
          tabIndex={-1}
          value={settings.speechRate}
          aria-label="語速"
          onChange={(e) => onChange({ speechRate: Number(e.currentTarget.value) })}
          onPointerUp={(e) => e.currentTarget.blur()}
          className="w-full accent-cyan-400 cursor-pointer"
        />
        <span className="font-telemetry text-right text-emerald-300/80">{settings.speechRate.toFixed(2)}×</span>
      </label>
      {settings.voiceInput && speechInSupported && (
        <div className="text-[10px] leading-relaxed text-emerald-300/70">
          <p>可說：</p>
          {VOICE_COMMAND_EXAMPLES.map((ex) => (
            <p key={ex}>{ex}</p>
          ))}
          <p className="text-amber-300/80">部分瀏覽器（如 Chrome）會將錄音送至雲端辨識。</p>
        </div>
      )}
    </div>
  );
};
