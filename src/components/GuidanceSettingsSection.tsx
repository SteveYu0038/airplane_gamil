import React, { useEffect, useState } from 'react';
import type { GuidanceSettings, SpeechLang, VoicePreviewChannel } from '../guidance/guidanceTypes';
import { getRecognitionCtor } from '../guidance/SpeechInput';
import { isRoboticVoice } from '../guidance/SpeechOutput';
import { VOICE_COMMAND_EXAMPLES } from '../guidance/voiceCommands';

// 設定面板：飛行指引與語音互動（提示、語音朗讀、自動報高、語音輸入、語速）。

export interface VoiceOption {
  name: string;
  lang: string;
  localService: boolean;
  voiceURI?: string;
}

interface Props {
  settings: GuidanceSettings;
  onChange: (patch: Partial<GuidanceSettings>) => void;
  /** 取得可選用的中文或英文聲音（已排序） */
  getVoiceOptions?: (lang?: SpeechLang) => VoiceOption[];
  onPreviewVoice?: (channel: VoicePreviewChannel) => void;
}

const ENGLISH_REGION: Readonly<Record<string, string>> = { US: '美國', GB: '英國', AU: '澳洲', IE: '愛爾蘭', ZA: '南非', IN: '印度', CA: '加拿大' };

/** 聲音選單的顯示文字：名稱＋語系＋本機／線上＋機械音提醒 */
export function voiceOptionLabel(v: VoiceOption): string {
  const lang = v.lang.replace('_', '-');
  const region = /^en/i.test(lang)
    ? (ENGLISH_REGION[lang.slice(3, 5).toUpperCase()] ?? lang)
    : /tw|hant/i.test(lang)
      ? '台灣'
      : /hk|yue/i.test(lang)
        ? '香港'
        : /cn|hans/i.test(lang)
          ? '中國'
          : lang;
  return `${v.name}（${region}${v.localService ? '' : '・線上'}${isRoboticVoice(v) ? '・機械音' : ''}）`;
}

const TOGGLES: ReadonlyArray<{ key: 'hints' | 'voice' | 'pilotVoice' | 'radioChatter' | 'captainPa' | 'callouts' | 'voiceInput'; label: string }> = [
  { key: 'hints', label: '飛行指引提示' },
  { key: 'voice', label: '語音朗讀（指引、塔台、機長）' },
  { key: 'pilotVoice', label: '朗讀本機無線電發話' },
  { key: 'radioChatter', label: '其他航機無線電對話' },
  { key: 'captainPa', label: '機長機上廣播（中文、英文）' },
  { key: 'callouts', label: '自動報高' },
  { key: 'voiceInput', label: '語音指令（按住 T 說話）' },
];

export const GuidanceSettingsSection: React.FC<Props> = ({ settings, onChange, getVoiceOptions, onPreviewVoice }) => {
  const speechOutSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [voices, setVoices] = useState<VoiceOption[]>(() => getVoiceOptions?.('zh') ?? []);
  const [englishVoices, setEnglishVoices] = useState<VoiceOption[]>(() => getVoiceOptions?.('en') ?? []);
  // 聲音清單在部分瀏覽器（Chrome）非同步載入，收到 voiceschanged 後重新讀取
  useEffect(() => {
    if (!speechOutSupported || !getVoiceOptions) return;
    const refresh = () => {
      setVoices(getVoiceOptions('zh'));
      setEnglishVoices(getVoiceOptions('en'));
    };
    refresh();
    window.speechSynthesis.addEventListener?.('voiceschanged', refresh);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', refresh);
  }, [speechOutSupported, getVoiceOptions]);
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
      {speechOutSupported && getVoiceOptions && (
        <div className="space-y-1" data-testid="voice-select">
          {voices.length === 0 ? (
            <p className="text-[10px] text-amber-300/80">
              找不到中文聲音，只顯示字幕。macOS 可在「系統設定 &gt; 輔助使用 &gt; 朗讀內容」加入中文（台灣）聲音；Windows 需安裝中文（台灣）語音套件。
            </p>
          ) : (
            (
              [
                { key: 'voiceName', channel: 'guide', label: '指引聲音', auto: '自動（優先本機台灣聲音）', options: voices },
                { key: 'towerVoiceName', channel: 'tower', label: '塔台聲音', auto: '自動（優先本機台灣聲音）', options: voices },
                ...(settings.captainPa
                  ? ([
                      { key: 'captainVoiceName', channel: 'cabin', label: '機長中文', auto: '自動', options: voices },
                      { key: 'captainEnglishVoiceName', channel: 'cabinEnglish', label: '機長英文', auto: '自動（與中文同性別優先）', options: englishVoices },
                    ] as const)
                  : []),
              ] as const
            ).map((row) => (
              <div key={row.key} className="grid grid-cols-[56px_1fr_40px] items-center gap-1.5 text-[11px] text-emerald-200/90">
                <span className="truncate">{row.label}</span>
                <select
                  tabIndex={-1}
                  aria-label={row.label}
                  data-voice-select={row.key}
                  value={settings[row.key] ?? ''}
                  onChange={(e) => {
                    onChange({ [row.key]: e.currentTarget.value || null });
                    e.currentTarget.blur();
                  }}
                  className="min-w-0 bg-[#082028] border border-emerald-500/30 text-emerald-100 text-[11px] py-0.5 px-1 cursor-pointer"
                >
                  <option value="">{row.auto}</option>
                  {row.options.map((v) => (
                    <option key={v.name} value={v.name}>
                      {voiceOptionLabel(v)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  tabIndex={-1}
                  data-voice-preview={row.key}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onPreviewVoice?.(row.channel);
                  }}
                  className="py-0.5 border border-emerald-500/30 text-[10px] text-emerald-200 hover:border-cyan-400 cursor-pointer"
                >
                  試聽
                </button>
              </div>
            ))
          )}
          {settings.captainPa && voices.length > 0 && englishVoices.length === 0 && (
            <p className="text-[10px] text-amber-300/80">找不到英文聲音，機長英文廣播只顯示字幕。</p>
          )}
          {settings.voiceName && !voices.some((v) => v.name === settings.voiceName) && voices.length > 0 && (
            <p className="text-[10px] text-amber-300/80">已選的指引聲音在這台電腦上找不到，暫用自動選擇。</p>
          )}
        </div>
      )}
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
