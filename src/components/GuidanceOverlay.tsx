import React from 'react';
import { Mic, Radio } from 'lucide-react';
import { CHANNEL_LABELS, type GuidanceChannel, type GuidanceSnapshot } from '../guidance/guidanceTypes';

// 指引畫面（下方中央，由上到下）：無線電選單 → 字幕 → 下一步提示與進場偏差指示。
// 位置與其他工作串協調：左上（任務）、右下（小地圖）、右上（設定）不佔用。

const CHANNEL_STYLE: Readonly<Record<GuidanceChannel, string>> = {
  guide: 'border-emerald-400/60 text-emerald-50',
  tower: 'border-sky-400/70 text-sky-50',
  pilot: 'border-slate-400/50 text-slate-200',
  traffic: 'border-slate-500/40 text-slate-300/90',
  callout: 'border-amber-300/70 text-amber-100',
  mission: 'border-fuchsia-400/60 text-fuchsia-50',
  cabin: 'border-teal-200/70 text-teal-50',
};

const PRIORITY_STYLE: Record<string, string> = {
  info: '',
  advice: '',
  caution: 'bg-[#3b2a0a]/90',
  warning: 'bg-[#3b0d0c]/92',
};

interface Props {
  snapshot: GuidanceSnapshot | null;
}

/** 偏差條：value 為度，滿刻度 ±range；點在中央 = 正確 */
const DeviationBar: React.FC<{ label: string; value: number; range: number; vertical?: boolean; hint: string }> = ({
  label,
  value,
  range,
  vertical,
  hint,
}) => {
  const clamped = Math.max(-1, Math.min(1, value / range));
  const ok = Math.abs(value) <= range * 0.35;
  const pos = 50 + clamped * 45;
  return (
    <div className="flex items-center gap-1.5" title={hint}>
      <span className="text-[10px] text-emerald-300/80">{label}</span>
      <div className={`relative bg-[#03100f]/80 border border-emerald-500/40 ${vertical ? 'w-2.5 h-10' : 'w-16 h-2.5'}`}>
        <div className={`absolute bg-emerald-400/40 ${vertical ? 'left-0 right-0 top-1/2 h-px' : 'top-0 bottom-0 left-1/2 w-px'}`} />
        <div
          className={`absolute w-2 h-2 rotate-45 ${ok ? 'bg-emerald-300' : 'bg-amber-300'}`}
          style={vertical ? { left: '50%', top: `${pos}%`, transform: 'translate(-50%,-50%) rotate(45deg)' } : { top: '50%', left: `${pos}%`, transform: 'translate(-50%,-50%) rotate(45deg)' }}
        />
      </div>
    </div>
  );
};

export const GuidanceOverlay: React.FC<Props> = ({ snapshot }) => {
  if (!snapshot) return null;
  const { nextStep, subtitles, approach, radio } = snapshot;

  return (
    <div
      className="pointer-events-none fixed bottom-12 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 w-[min(480px,calc(100vw-24px))]"
      data-testid="guidance-overlay"
      data-phase={snapshot.phase}
    >
      {/* 無線電選單（T） */}
      {radio.menuOpen && (
        <div className="w-full bg-[#04141c]/92 border border-sky-400/70 px-3 py-2 text-xs text-sky-50" data-testid="radio-menu">
          <div className="flex items-center justify-between mb-1 text-[11px] font-semibold text-sky-200">
            <span className="flex items-center gap-1.5">
              {radio.listening ? <Mic className="w-3.5 h-3.5 text-rose-300 animate-pulse" /> : <Radio className="w-3.5 h-3.5" />}
              {radio.listening ? '聆聽中… 請說出指令，放開 T 結束' : '塔台無線電：按數字鍵選擇（Esc 關閉）'}
            </span>
          </div>
          {radio.listening && radio.interim && <p className="mb-1 text-sky-100/90">「{radio.interim}」</p>}
          <ol className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5">
            {radio.menu.map((label, i) => (
              <li key={label} className="flex items-center gap-1.5">
                <kbd className="px-1 bg-[#0a2630] border border-sky-400/50 font-telemetry text-[10px] text-sky-200">{i + 1}</kbd>
                <span>{label}</span>
              </li>
            ))}
          </ol>
          {!radio.voiceInputEnabled && radio.voiceInputSupported && (
            <p className="mt-1 text-[10px] text-sky-200/60">可在設定開啟「語音指令」，改用說話與塔台通話。</p>
          )}
        </div>
      )}

      {/* 複誦選項：不回應時由副駕駛代答 */}
      {radio.readback && !radio.menuOpen && (
        <div className="w-full bg-[#04141c]/92 border border-sky-400/70 px-3 py-1.5 text-xs text-sky-50" data-testid="radio-readback">
          <ol className="flex flex-wrap gap-x-4 gap-y-0.5">
            {radio.readback.options.map((label, i) => (
              <li key={label} className="flex items-center gap-1.5">
                <kbd className="px-1 bg-[#0a2630] border border-sky-400/50 font-telemetry text-[10px] text-sky-200">{i + 1}</kbd>
                <span>{label}</span>
              </li>
            ))}
          </ol>
          <p className="mt-0.5 text-[10px] text-sky-200/60">不回應時，{Math.ceil(radio.readback.secondsLeft)} 秒後由副駕駛代答</p>
        </div>
      )}

      {/* 字幕（新的在下方） */}
      <div className="w-full flex flex-col-reverse items-center gap-1" aria-live="polite" data-testid="guidance-subtitles">
        {subtitles.map((m) => (
          <div
            key={m.id}
            data-channel={m.channel}
            className={`max-w-full px-2.5 py-1 border bg-[#051419]/86 text-xs leading-snug ${CHANNEL_STYLE[m.channel]} ${PRIORITY_STYLE[m.priority]}`}
          >
            <span className="mr-1.5 text-[10px] font-semibold opacity-75">{m.speaker ?? CHANNEL_LABELS[m.channel]}</span>
            <span lang={m.lang === 'en' ? 'en' : undefined}>{m.text}</span>
          </div>
        ))}
      </div>

      {/* 下一步與進場偏差 */}
      {(nextStep || approach) && (
        <div className="flex items-center gap-3 px-2.5 py-1 bg-[#051419]/86 border border-cyan-400/50 text-xs text-cyan-50" data-testid="guidance-next-step">
          <span className="text-[10px] text-cyan-300/80 whitespace-nowrap">{snapshot.phaseLabel}</span>
          {nextStep && (
            <span className="flex items-center gap-1.5">
              {nextStep.keyHint && (
                <kbd className="px-1.5 bg-[#0a2630] border border-cyan-400/50 font-telemetry text-[10px] text-cyan-200 whitespace-nowrap">
                  {nextStep.keyHint}
                </kbd>
              )}
              <span>{nextStep.text}</span>
            </span>
          )}
          {approach && (
            <span className="flex items-center gap-2 pl-2 border-l border-cyan-500/30 whitespace-nowrap" data-testid="approach-indicator">
              <span className="font-telemetry text-[10px] text-cyan-200">
                {approach.airportName} {approach.runway} · {approach.distanceKm.toFixed(1)} km
              </span>
              <DeviationBar label="下滑" value={approach.glideDevDeg} range={1.4} vertical hint="菱形代表 3° 下滑道：在下方 = 飛機偏高，應增加下降率" />
              <DeviationBar label="中心" value={-approach.locDevDeg} range={5} hint="菱形代表跑道中心線：在左側 = 向左修正" />
            </span>
          )}
        </div>
      )}
    </div>
  );
};
