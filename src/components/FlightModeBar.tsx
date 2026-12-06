import React from 'react';
import { ArrowLeft, ArrowRight, Check, Compass, Cpu, Navigation, PlaneLanding, PlaneTakeoff } from 'lucide-react';
import type { FlightAssistCue } from '../guidance/flightAssist';
import type { AutopilotStatus, PilotMode } from '../sim/autopilot';

interface FlightModeBarProps {
  pilotMode: PilotMode;
  autopilotStatus: AutopilotStatus;
  flightAssist: boolean;
  assistCue: FlightAssistCue | null;
  onGround: boolean;
  crashed: boolean;
  onPilotModeChange: (mode: PilotMode) => void;
  onFlightAssistToggle: () => void;
  onEngageHold: () => void;
  onEngageTakeoff: () => void;
  onEngageAutoland: () => void;
  onAdjustTargets: (patch: { headingDeltaDeg?: number; altitudeDeltaFt?: number; speedDeltaKt?: number }) => void;
}

function fmtHdg(deg: number): string {
  const n = Math.round(((deg % 360) + 360) % 360) || 360;
  return String(n).padStart(3, '0');
}

export const FlightModeBar: React.FC<FlightModeBarProps> = ({
  pilotMode,
  autopilotStatus,
  flightAssist,
  assistCue,
  onGround,
  crashed,
  onPilotModeChange,
  onFlightAssistToggle,
  onEngageHold,
  onEngageTakeoff,
  onEngageAutoland,
  onAdjustTargets,
}) => {
  const heading = assistCue?.enabled ? assistCue.heading : null;
  const headingAbs = heading ? Math.round(Math.abs(heading.headingErrorDeg)) : 0;

  return (
    <div
      className="fixed top-[72px] left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1 pointer-events-auto max-w-[96vw]"
      data-testid="flight-mode-bar"
      aria-label="駕駛模式與航向引導列"
    >
      {/* 主切換列 */}
      <div className="flex items-center flex-wrap justify-center gap-1.5 px-2 py-1 bg-[#051419]/86 border border-emerald-400/45 text-[11px] font-telemetry shadow-lg">
        {/* 手動 vs 自動切換 */}
        <div className="flex items-center border border-emerald-500/40 bg-[#041015]">
          <button
            type="button"
            tabIndex={-1}
            data-testid="pilot-mode-manual"
            onClick={(e) => {
              e.currentTarget.blur();
              onPilotModeChange('manual');
            }}
            className={`flex items-center gap-1 px-2 py-0.5 transition-colors cursor-pointer whitespace-nowrap ${
              pilotMode === 'manual'
                ? 'bg-emerald-500/25 text-emerald-100 font-bold'
                : 'text-emerald-300/75 hover:text-emerald-100'
            }`}
          >
            <Compass className="w-3 h-3 text-cyan-300" />
            <span>手動 (P)</span>
          </button>
          <button
            type="button"
            tabIndex={-1}
            data-testid="pilot-mode-autopilot"
            onClick={(e) => {
              e.currentTarget.blur();
              onPilotModeChange('autopilot');
            }}
            className={`flex items-center gap-1 px-2 py-0.5 transition-colors cursor-pointer whitespace-nowrap ${
              pilotMode === 'autopilot'
                ? 'bg-cyan-500/28 text-cyan-50 font-bold'
                : 'text-emerald-300/75 hover:text-cyan-100'
            }`}
          >
            <Cpu className="w-3 h-3 text-cyan-300" />
            <span>自動 AP (P)</span>
          </button>
        </div>

        {/* 手動模式功能 */}
        {pilotMode === 'manual' && (
          <>
            <button
              type="button"
              tabIndex={-1}
              data-testid="flight-assist-toggle"
              onClick={(e) => {
                e.currentTarget.blur();
                onFlightAssistToggle();
              }}
              className={`flex items-center gap-1 px-2 py-0.5 border transition-colors cursor-pointer whitespace-nowrap ${
                flightAssist
                  ? 'bg-emerald-500/20 border-emerald-300/70 text-emerald-100 font-semibold'
                  : 'bg-[#081f28]/80 border-emerald-500/35 text-emerald-300/75 hover:text-emerald-100'
              }`}
            >
              <Navigation className="w-3 h-3 text-cyan-300" />
              <span>輔助 (I) {flightAssist ? '開' : '關'}</span>
            </button>

            {!onGround && !crashed && (
              <button
                type="button"
                tabIndex={-1}
                data-testid="quick-autoland-btn"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onEngageAutoland();
                }}
                className="flex items-center gap-1 px-2 py-0.5 bg-cyan-500/18 hover:bg-cyan-500/30 border border-cyan-400/60 text-cyan-100 font-semibold cursor-pointer whitespace-nowrap"
              >
                <PlaneLanding className="w-3 h-3" />
                <span>自動降落 (O)</span>
              </button>
            )}

            {heading && (
              <div className="flex items-center gap-1.5 px-2 py-0.5 bg-[#082028]/90 border border-cyan-400/45 text-cyan-100 whitespace-nowrap">
                <span className="text-emerald-300/80">目標 {fmtHdg(heading.targetHeadingDeg)}°</span>
                {heading.turnDirection === 'left' && (
                  <span className="flex items-center gap-0.5 text-amber-200 font-semibold">
                    <ArrowLeft className="w-3 h-3" />
                    左轉 {headingAbs}°
                  </span>
                )}
                {heading.turnDirection === 'right' && (
                  <span className="flex items-center gap-0.5 text-amber-200 font-semibold">
                    右轉 {headingAbs}°
                    <ArrowRight className="w-3 h-3" />
                  </span>
                )}
                {heading.turnDirection === 'center' && (
                  <span className="flex items-center gap-0.5 text-emerald-300 font-semibold">
                    <Check className="w-3 h-3" />
                    航向對正
                  </span>
                )}
                {heading.distanceKm !== null && (
                  <span className="text-emerald-200/80">· {heading.distanceKm.toFixed(1)} km</span>
                )}
              </div>
            )}
          </>
        )}

        {/* 自動駕駛模式子選項 */}
        {pilotMode === 'autopilot' && (
          <>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onEngageHold();
              }}
              className={`px-2 py-0.5 border cursor-pointer whitespace-nowrap ${
                autopilotStatus.mode === 'hold'
                  ? 'bg-cyan-500/25 border-cyan-300 text-cyan-50 font-semibold'
                  : 'bg-[#081f28]/80 border-emerald-500/35 text-emerald-200/85 hover:border-cyan-400/60'
              }`}
            >
              定航定高
            </button>
            {onGround && !crashed && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onEngageTakeoff();
                }}
                className={`flex items-center gap-1 px-2 py-0.5 border cursor-pointer whitespace-nowrap ${
                  autopilotStatus.mode === 'takeoff'
                    ? 'bg-cyan-500/25 border-cyan-300 text-cyan-50 font-semibold'
                    : 'bg-[#081f28]/80 border-emerald-500/35 text-emerald-200/85 hover:border-cyan-400/60'
                }`}
              >
                <PlaneTakeoff className="w-3 h-3" />
                自動起飛
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              data-testid="ap-autoland-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onEngageAutoland();
              }}
              className={`flex items-center gap-1 px-2 py-0.5 border cursor-pointer whitespace-nowrap ${
                autopilotStatus.mode === 'autoland'
                  ? 'bg-cyan-500/25 border-cyan-300 text-cyan-50 font-semibold'
                  : 'bg-[#081f28]/80 border-emerald-500/35 text-emerald-200/85 hover:border-cyan-400/60'
              }`}
            >
              <PlaneLanding className="w-3 h-3" />
              自動降落 (O)
            </button>
            <span className="px-2 py-0.5 bg-[#061c22]/90 border border-cyan-400/35 text-cyan-200 whitespace-nowrap max-w-[260px] truncate">
              {autopilotStatus.statusText}
            </span>
          </>
        )}
      </div>

      {/* Hold 模式即時調參微調條 */}
      {pilotMode === 'autopilot' && autopilotStatus.mode === 'hold' && (
        <div className="flex items-center gap-2 px-2.5 py-0.5 bg-[#051419]/84 border border-cyan-400/35 text-[10.5px] font-telemetry text-cyan-100">
          <div className="flex items-center gap-1">
            <span className="text-emerald-300/80">HDG</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onAdjustTargets({ headingDeltaDeg: -5 });
              }}
              className="px-1 bg-[#082028] hover:bg-cyan-900/60 border border-cyan-500/40 cursor-pointer"
            >
              -5
            </button>
            <span className="min-w-[34px] text-center font-bold">{fmtHdg(autopilotStatus.targetHeadingDeg)}°</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onAdjustTargets({ headingDeltaDeg: 5 });
              }}
              className="px-1 bg-[#082028] hover:bg-cyan-900/60 border border-cyan-500/40 cursor-pointer"
            >
              +5
            </button>
          </div>
          <span className="text-emerald-500/40">|</span>
          <div className="flex items-center gap-1">
            <span className="text-emerald-300/80">ALT</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onAdjustTargets({ altitudeDeltaFt: -500 });
              }}
              className="px-1 bg-[#082028] hover:bg-cyan-900/60 border border-cyan-500/40 cursor-pointer"
            >
              -500
            </button>
            <span className="min-w-[44px] text-center font-bold">{Math.round(autopilotStatus.targetAltitudeFt)}</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onAdjustTargets({ altitudeDeltaFt: 500 });
              }}
              className="px-1 bg-[#082028] hover:bg-cyan-900/60 border border-cyan-500/40 cursor-pointer"
            >
              +500
            </button>
          </div>
          <span className="text-emerald-500/40">|</span>
          <div className="flex items-center gap-1">
            <span className="text-emerald-300/80">SPD</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onAdjustTargets({ speedDeltaKt: -10 });
              }}
              className="px-1 bg-[#082028] hover:bg-cyan-900/60 border border-cyan-500/40 cursor-pointer"
            >
              -10
            </button>
            <span className="min-w-[34px] text-center font-bold">{Math.round(autopilotStatus.targetSpeedKt)}kt</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onAdjustTargets({ speedDeltaKt: 10 });
              }}
              className="px-1 bg-[#082028] hover:bg-cyan-900/60 border border-cyan-500/40 cursor-pointer"
            >
              +10
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
