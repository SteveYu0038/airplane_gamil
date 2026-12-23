import React from 'react';
import { CheckCircle2, Circle, Compass, Sliders } from 'lucide-react';
import type { FlightAssistActionTip, FlightAssistCue } from '../guidance/flightAssist';

interface FlightAssistCoachProps {
  cue: FlightAssistCue | null;
  crashed: boolean;
  hidden?: boolean;
}

const ActionRow: React.FC<{ axis: string; tip: FlightAssistActionTip | null }> = ({ axis, tip }) => {
  if (!tip) return null;
  return (
    <div
      className={`flex items-center justify-between gap-2 px-1.5 py-0.5 border text-[10.5px] ${
        tip.urgent
          ? 'bg-amber-500/18 border-amber-400/70 text-amber-100 font-semibold'
          : tip.prepare
            ? 'bg-[#081f28]/60 border-dashed border-emerald-500/30 text-emerald-100/75'
            : 'bg-[#081f28]/85 border-emerald-500/30 text-emerald-100'
      }`}
    >
      <span className="text-[10px] text-cyan-300/90 shrink-0">{axis}</span>
      <span className="truncate flex-1">{tip.label}</span>
      {(tip.tap !== undefined || tip.prepare) && (
        <span className="text-[10px] text-cyan-200/80 shrink-0">{tip.prepare ? '稍後' : tip.tap ? '輕點' : '按住'}</span>
      )}
      <kbd className="px-1 py-0 bg-[#051419] border border-cyan-400/50 text-[10px] font-telemetry font-bold text-cyan-200 shrink-0">
        {tip.key}
      </kbd>
    </div>
  );
};

export const FlightAssistCoach: React.FC<FlightAssistCoachProps> = ({
  cue,
  crashed,
  hidden = false,
}) => {
  if (!cue?.enabled || crashed || hidden) return null;

  const { heading, controls, checklist, phaseLabel } = cue;
  const hasControls = Boolean(
    controls.throttle || controls.pitch || controls.roll || controls.configAction
  );

  return (
    <aside
      className="fixed bottom-12 left-3 z-20 w-[252px] pointer-events-none bg-[#051419]/88 border border-emerald-400/45 text-emerald-100 shadow-lg p-2 space-y-1.5 text-[11px]"
      data-testid="flight-assist-coach"
      aria-label="飛行輔助操作與航向指引"
    >
      {/* 標題與階段 */}
      <div className="flex items-center justify-between border-b border-emerald-500/25 pb-1">
        <span className="flex items-center gap-1 font-semibold text-cyan-200 text-[11px]">
          <Sliders className="w-3 h-3" />
          <span>飛行輔助教練</span>
        </span>
        <span className="px-1.5 py-0 bg-emerald-500/15 border border-emerald-400/40 text-[10px] font-telemetry text-emerald-200">
          {phaseLabel}
        </span>
      </div>

      {/* 航向與高度建議 */}
      {heading && (
        <div className="p-1.5 bg-[#071c24]/90 border border-cyan-500/35 space-y-0.5 text-[10.5px]">
          <div className="flex items-center justify-between gap-1 text-cyan-200 font-semibold">
            <span className="flex items-center gap-1 truncate">
              <Compass className="w-3 h-3 shrink-0" />
              <span className="truncate">{heading.targetLabel}</span>
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] font-telemetry text-emerald-200/90">
            <span>
              建議高度 {heading.recommendedAltFt !== null ? `${heading.recommendedAltFt} FT` : '—'}
            </span>
            <span>目標空速 {heading.recommendedSpeedKt} KT</span>
          </div>
        </div>
      )}

      {/* 3 軸即時按鍵操作建議 */}
      {hasControls ? (
        <div className="space-y-1">
          <ActionRow axis="構型" tip={controls.configAction} />
          <ActionRow axis="油門" tip={controls.throttle} />
          <ActionRow axis="俯仰" tip={controls.pitch} />
          <ActionRow axis="滾轉" tip={controls.roll} />
        </div>
      ) : (
        <div className="px-1.5 py-1 bg-emerald-500/10 border border-emerald-500/30 text-[10.5px] text-emerald-200">
          姿態穩定，沿引導線飛行即可
        </div>
      )}

      {/* 進場／降落檢查表 */}
      {checklist.length > 0 && (
        <div className="pt-1 border-t border-emerald-500/25 space-y-0.5">
          <div className="text-[10px] font-semibold text-cyan-200/90">降落準備檢查表</div>
          {checklist.map((item) => (
            <div
              key={item.id}
              className={`flex items-center gap-1.5 text-[10px] leading-snug ${
                item.done
                  ? 'text-emerald-300/75 line-through'
                  : item.current
                    ? 'text-amber-200 font-semibold'
                    : 'text-emerald-200/65'
              }`}
            >
              {item.done ? (
                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
              ) : (
                <Circle
                  className={`w-3 h-3 shrink-0 ${item.current ? 'text-amber-300' : 'text-emerald-500/45'}`}
                />
              )}
              <span className="truncate">{item.label}</span>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
};
