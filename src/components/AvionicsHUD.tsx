import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { headingDiff } from '../guidance/navMath';
import { AUTOBRAKE_LABELS, FLAP_LABELS, type FlightTelemetry } from '../sim/flightPhysics';
import type { CameraMode } from '../scene/FlightEngine';

interface AvionicsHUDProps {
  telemetry: FlightTelemetry;
  cameraMode: CameraMode;
  onReset: () => void;
  aircraftName?: string;
  flapLabels?: readonly string[];
  targetHeadingDeg?: number | null;
  flightDirector?: { pitchDeltaDeg: number; bankDeltaDeg: number } | null;
}

const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: '第三人稱追蹤',
  cockpit: '第一人稱座艙',
  orbit: '繞機觀察',
};

function formatHeadingLabel(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  if (norm === 0) return 'N';
  if (norm === 90) return 'E';
  if (norm === 180) return 'S';
  if (norm === 270) return 'W';
  return String(Math.round(norm / 10)).padStart(2, '0');
}

export const AvionicsHUD: React.FC<AvionicsHUDProps> = ({
  telemetry,
  cameraMode,
  onReset,
  aircraftName,
  flapLabels,
  targetHeadingDeg = null,
  flightDirector = null,
}) => {
  const headingInt = Math.round(telemetry.headingDeg) % 360;
  const headingDisplay = String(headingInt === 0 ? 360 : headingInt).padStart(3, '0');
  const speedInt = Math.round(telemetry.airspeedKnots);
  const altInt = Math.round(telemetry.altitudeFeet);
  const aglInt = Math.round(telemetry.aglFeet);
  const vsiInt = Math.round(telemetry.verticalSpeedFpm / 10) * 10;
  const pitchClamped = Math.max(-60, Math.min(60, telemetry.pitchDeg));
  const rollClamped = Math.max(-180, Math.min(180, telemetry.rollDeg));

  // Build heading compass ticks around current heading (±45° window)
  const centerHeading = telemetry.headingDeg;
  const baseTick = Math.floor(centerHeading / 5) * 5;
  const headingTicks: Array<{ deg: number; offsetPx: number; major: boolean }> = [];
  for (let d = baseTick - 50; d <= baseTick + 50; d += 5) {
    const diff = d - centerHeading;
    headingTicks.push({
      deg: ((d % 360) + 360) % 360,
      offsetPx: diff * 3.2,
      major: ((d % 10) + 10) % 10 === 0,
    });
  }

  // Build airspeed vertical tape ticks (every 10 knots)
  const baseSpd = Math.floor(telemetry.airspeedKnots / 10) * 10;
  const speedTicks: Array<{ val: number; offsetPx: number; major: boolean }> = [];
  for (let v = baseSpd - 60; v <= baseSpd + 60; v += 10) {
    if (v < 0) continue;
    speedTicks.push({
      val: v,
      offsetPx: (telemetry.airspeedKnots - v) * 2.1,
      major: v % 20 === 0,
    });
  }

  // Build altitude vertical tape ticks (every 50 feet)
  const baseAlt = Math.floor(telemetry.altitudeFeet / 50) * 50;
  const altTicks: Array<{ val: number; offsetPx: number; major: boolean }> = [];
  for (let a = baseAlt - 300; a <= baseAlt + 300; a += 50) {
    if (a < 0) continue;
    altTicks.push({
      val: a,
      offsetPx: (telemetry.altitudeFeet - a) * 0.42,
      major: a % 100 === 0,
    });
  }

  const pitchAngles = [-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50];
  const pxPerPitchDeg = 3.1;

  const targetHdgDiff =
    targetHeadingDeg !== null && targetHeadingDeg !== undefined
      ? headingDiff(centerHeading, targetHeadingDeg)
      : null;
  const targetHdgBugX =
    targetHdgDiff !== null ? Math.max(8, Math.min(280, 144 + targetHdgDiff * 3.2)) : null;

  const flightPhaseLabel = telemetry.crashed
    ? '機體受損'
    : telemetry.isStalling
      ? '失速警告'
      : telemetry.onRunway
        ? speedInt < 3
          ? '跑道就緒'
          : '跑道滾行'
        : telemetry.onGround
          ? '地面滑行'
          : '空中巡航';

  const gearStatusLabel =
    telemetry.gearProgress > 0.96
      ? '放下'
      : telemetry.gearProgress < 0.04
        ? '收起'
        : '動作中';
  const gearStatusColor =
    telemetry.gearProgress > 0.96
      ? 'text-emerald-300'
      : telemetry.gearProgress < 0.04
        ? 'text-cyan-300'
        : 'text-amber-300';

  const n1FillPct = Math.max(0, Math.min(100, telemetry.n1Pct));
  const targetMarkerBottomPct = Math.max(0, Math.min(100, 22 + telemetry.throttlePct * 0.78));

  return (
    <div
      className="pointer-events-none fixed inset-0 z-10 overflow-hidden text-emerald-300"
      aria-label="航電抬頭顯示器"
    >
      {/* Top Safe-Margin Responsive Bar: Left Status + Center Compass (Right corner reserved for SettingsPanel) */}
      <div className="fixed top-3 left-3 right-3 flex items-start justify-between gap-2">
        {/* Top-Left Minimal App Identifier & Flight Status */}
        <div className="flex flex-col gap-0.5 px-2.5 py-1.5 bg-[#051419]/80 border border-emerald-400/45 shrink-0">
          <div className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold tracking-wider text-emerald-100 font-avionics whitespace-nowrap">
            <span>蒼穹模擬器</span>
            {aircraftName && (
              <>
                <span className="text-cyan-400/70 hidden sm:inline" aria-hidden="true">·</span>
                <span className="text-[11px] font-semibold text-emerald-200 hidden sm:inline">{aircraftName}</span>
              </>
            )}
            <span className="text-cyan-400/70 hidden sm:inline" aria-hidden="true">·</span>
            <span className="text-[11px] font-medium text-cyan-300 hidden sm:inline">
              {CAMERA_LABELS[cameraMode]}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-200/95 font-telemetry whitespace-nowrap">
            <span>{flightPhaseLabel}</span>
            <span className="text-emerald-500/70" aria-hidden="true">/</span>
            <span>距地 {aglInt} FT</span>
          </div>
        </div>

        {/* Top-Center Heading Compass Tape (Centered cleanly with safe responsive width) */}
        <div className="absolute left-1/2 -translate-x-1/2 top-0 flex flex-col items-center">
          <div className="mb-1 px-2 py-0.5 bg-[#051419]/86 border border-emerald-400/60 text-[11px] sm:text-xs font-semibold tracking-widest text-emerald-100 font-telemetry whitespace-nowrap flex items-center gap-2">
            <span>HDG {headingDisplay}°</span>
            {targetHeadingDeg !== null && targetHeadingDeg !== undefined && (
              <span className="text-[10.5px] text-amber-300">
                → {String(Math.round(((targetHeadingDeg % 360) + 360) % 360) || 360).padStart(3, '0')}°
              </span>
            )}
          </div>
          <div className="relative w-[176px] sm:w-[224px] lg:w-[288px] h-9 bg-[#051419]/78 border border-emerald-400/45 overflow-hidden">
            <svg
              className="w-full h-full"
              viewBox="0 0 288 36"
              preserveAspectRatio="xMidYMid slice"
              aria-hidden="true"
            >
              {headingTicks.map((t, i) => {
                const x = 144 + t.offsetPx;
                if (x < -12 || x > 300) return null;
                return (
                  <g key={i} transform={`translate(${x}, 0)`}>
                    <line
                      x1="0"
                      y1={t.major ? 20 : 26}
                      x2="0"
                      y2="35"
                      stroke={t.major ? '#34d399' : '#22d3ee'}
                      strokeOpacity={t.major ? 0.95 : 0.65}
                      strokeWidth={t.major ? 1.5 : 1}
                    />
                    {t.major && t.deg % 30 === 0 && (
                      <text
                        x="0"
                        y="14"
                        textAnchor="middle"
                        fill={t.deg % 90 === 0 ? '#67e8f9' : '#a7f3d0'}
                        fontSize="10.5"
                        fontFamily="JetBrains Mono, monospace"
                        fontWeight={t.deg % 90 === 0 ? '700' : '500'}
                      >
                        {formatHeadingLabel(t.deg)}
                      </text>
                    )}
                  </g>
                );
              })}
              {targetHdgBugX !== null && (
                <g transform={`translate(${targetHdgBugX}, 0)`}>
                  <polygon points="0,33 -5,24 5,24" fill="#fbbf24" fillOpacity="0.92" />
                  <line x1="0" y1="20" x2="0" y2="36" stroke="#fbbf24" strokeOpacity="0.75" strokeWidth="1.2" />
                </g>
              )}
              <polygon points="144,35 139,28 149,28" fill="#67e8f9" />
            </svg>
          </div>
        </div>

        {/* Right spacer intentionally left empty for SettingsPanel */}
        <div className="w-[140px] lg:w-[220px] shrink-0" aria-hidden="true" />
      </div>

      {/* Dynamic Flight Alerts (Positioned safely below FlightModeBar) */}
      <div className="fixed top-[136px] left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
        {telemetry.isStalling && !telemetry.crashed && (
          <div
            role="alert"
            className="flex items-center gap-2 px-3.5 py-1 bg-[#3b0d0c]/92 border border-amber-400 text-amber-100 text-xs sm:text-sm font-semibold tracking-wide whitespace-nowrap"
          >
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>失速警告 STALL · 請壓低機頭並推滿油門</span>
          </div>
        )}

        {telemetry.stallWarning && !telemetry.isStalling && !telemetry.crashed && (
          <div role="alert" className="px-3 py-0.5 bg-[#3b2a0a]/90 border border-amber-400 text-amber-100 text-xs font-semibold whitespace-nowrap">
            攻角過大 · 接近失速
          </div>
        )}

        {telemetry.overspeed && !telemetry.crashed && (
          <div role="alert" className="px-3 py-0.5 bg-[#3b0d0c]/92 border border-red-400 text-red-100 text-xs font-semibold whitespace-nowrap">
            超速 OVERSPEED · 收油門或收回襟翼前先減速
          </div>
        )}

        {telemetry.tailStrike && !telemetry.crashed && (
          <div role="alert" className="px-3 py-0.5 bg-[#3b0d0c]/92 border border-red-400 text-red-100 text-xs font-semibold whitespace-nowrap">
            機尾觸地 TAIL STRIKE · 減少抬頭角度
          </div>
        )}

        {!telemetry.onGround && !telemetry.isStalling && telemetry.inGroundEffect && (
          <div className="px-2.5 py-0.5 bg-[#051d24]/84 border border-cyan-400/65 text-[11px] font-telemetry font-semibold text-cyan-200 whitespace-nowrap">
            地面效應作用中 GROUND EFFECT
          </div>
        )}

        {telemetry.lastTouchdownFpm !== null && !telemetry.crashed && (
          <div
            className={`px-3 py-0.5 border text-xs font-telemetry font-semibold whitespace-nowrap ${
              Math.abs(telemetry.lastTouchdownFpm) > 360
                ? 'bg-[#3b1b0a]/90 border-amber-400 text-amber-100'
                : 'bg-[#06241d]/90 border-emerald-400 text-emerald-100'
            }`}
          >
            {telemetry.hardLanding ? '重落地' : Math.abs(telemetry.lastTouchdownFpm) > 360 ? '落地偏重' : '平順接地'}{' '}
            {telemetry.lastTouchdownFpm} FPM
          </div>
        )}
      </div>

      {/* 中央姿態儀與俯仰梯：只在追蹤視角顯示（駕駛艙已有 PFD，A320 無抬頭顯示器，非貼合外景的梯線會誤導水平線位置） */}
      {cameraMode === 'chase' && (
        <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[250px] sm:w-[290px] h-[220px] sm:h-[250px]">
          <svg
            className="w-full h-full overflow-visible"
            viewBox="-155 -135 310 270"
            aria-hidden="true"
          >
            <defs>
              <clipPath id="horizon-clip">
                <rect x="-126" y="-94" width="252" height="188" />
              </clipPath>
            </defs>

            {/* Top Bank Roll Scale Arc */}
            <g transform="translate(0, -106)">
              <path
                d="M -72 18 A 76 76 0 0 1 72 18"
                fill="none"
                stroke="#041218"
                strokeOpacity="0.65"
                strokeWidth="3.2"
              />
              <path
                d="M -72 18 A 76 76 0 0 1 72 18"
                fill="none"
                stroke="#67e8f9"
                strokeOpacity="0.82"
                strokeWidth="1.4"
              />
              {[-45, -30, -15, 0, 15, 30, 45].map((ang) => {
                const rad = (ang * Math.PI) / 180;
                const r1 = 76;
                const r2 = ang === 0 ? 84 : 82;
                return (
                  <line
                    key={ang}
                    x1={Math.sin(rad) * r1}
                    y1={76 - Math.cos(rad) * r1}
                    x2={Math.sin(rad) * r2}
                    y2={76 - Math.cos(rad) * r2}
                    stroke="#34d399"
                    strokeWidth={ang === 0 ? 2 : 1.4}
                  />
                );
              })}
              <g
                transform={`translate(0, 76) rotate(${Math.max(-50, Math.min(50, rollClamped))}) translate(0, -76)`}
              >
                <polygon
                  points="0,2 -4.5,10 4.5,10"
                  fill="#67e8f9"
                  stroke="#041218"
                  strokeWidth="1"
                />
              </g>
            </g>

            {/* Rotating & Pitching Horizon + Ladder */}
            <g clipPath="url(#horizon-clip)">
              <g transform={`rotate(${-rollClamped}) translate(0, ${pitchClamped * pxPerPitchDeg})`}>
                {pitchAngles.map((deg) => {
                  const y = -deg * pxPerPitchDeg;
                  const isZero = deg === 0;
                  const isNeg = deg < 0;
                  const halfSpan = isZero ? 112 : 52;
                  const gap = isZero ? 22 : 18;
                  const tickDir = isNeg ? -6 : 6;
                  return (
                    <g key={deg} transform={`translate(0, ${y})`}>
                      <line
                        x1={-halfSpan}
                        y1="0"
                        x2={-gap}
                        y2="0"
                        stroke="#041218"
                        strokeOpacity="0.65"
                        strokeWidth={isZero ? 3.8 : 2.8}
                        strokeDasharray={isNeg ? '5 4' : undefined}
                      />
                      <line
                        x1={gap}
                        y1="0"
                        x2={halfSpan}
                        y2="0"
                        stroke="#041218"
                        strokeOpacity="0.65"
                        strokeWidth={isZero ? 3.8 : 2.8}
                        strokeDasharray={isNeg ? '5 4' : undefined}
                      />
                      <line
                        x1={-halfSpan}
                        y1="0"
                        x2={-gap}
                        y2="0"
                        stroke={isZero ? '#67e8f9' : '#34d399'}
                        strokeOpacity={isZero ? 0.96 : 0.85}
                        strokeWidth={isZero ? 1.9 : 1.35}
                        strokeDasharray={isNeg ? '5 4' : undefined}
                      />
                      <line
                        x1={gap}
                        y1="0"
                        x2={halfSpan}
                        y2="0"
                        stroke={isZero ? '#67e8f9' : '#34d399'}
                        strokeOpacity={isZero ? 0.96 : 0.85}
                        strokeWidth={isZero ? 1.9 : 1.35}
                        strokeDasharray={isNeg ? '5 4' : undefined}
                      />
                      {!isZero && (
                        <>
                          <line
                            x1={-halfSpan}
                            y1="0"
                            x2={-halfSpan}
                            y2={tickDir}
                            stroke="#34d399"
                            strokeOpacity="0.88"
                            strokeWidth="1.4"
                          />
                          <line
                            x1={halfSpan}
                            y1="0"
                            x2={halfSpan}
                            y2={tickDir}
                            stroke="#34d399"
                            strokeOpacity="0.88"
                            strokeWidth="1.4"
                          />
                          <text
                            x={-halfSpan - 14}
                            y="3.5"
                            textAnchor="middle"
                            fill="#a7f3d0"
                            stroke="#041218"
                            strokeWidth="2.4"
                            paintOrder="stroke fill"
                            fontSize="9.5"
                            fontFamily="JetBrains Mono, monospace"
                            fontWeight="600"
                          >
                            {Math.abs(deg)}
                          </text>
                          <text
                            x={halfSpan + 14}
                            y="3.5"
                            textAnchor="middle"
                            fill="#a7f3d0"
                            stroke="#041218"
                            strokeWidth="2.4"
                            paintOrder="stroke fill"
                            fontSize="9.5"
                            fontFamily="JetBrains Mono, monospace"
                            fontWeight="600"
                          >
                            {Math.abs(deg)}
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            </g>

            {/* Fixed Center Aircraft Waterline / Boresight */}
            <g fill="none">
              <polyline
                points="-24,0 -8,0 -4,6 0,0 4,6 8,0 24,0"
                stroke="#041218"
                strokeOpacity="0.78"
                strokeWidth="4.2"
              />
              <polyline
                points="-24,0 -8,0 -4,6 0,0 4,6 8,0 24,0"
                stroke="#67e8f9"
                strokeWidth="2.1"
              />
              <circle cx="0" cy="0" r="1.8" fill="#67e8f9" />
            </g>

            {/* Flight Director Crosshairs (Manual Assist) */}
            {flightDirector && !telemetry.onGround && !telemetry.crashed && (
              <g pointerEvents="none" data-testid="hud-flight-director">
                <line
                  x1="-22"
                  y1={-Math.max(-15, Math.min(15, flightDirector.pitchDeltaDeg)) * pxPerPitchDeg}
                  x2="22"
                  y2={-Math.max(-15, Math.min(15, flightDirector.pitchDeltaDeg)) * pxPerPitchDeg}
                  stroke="#e879f9"
                  strokeOpacity="0.9"
                  strokeWidth="2"
                />
                <line
                  x1={Math.max(-25, Math.min(25, flightDirector.bankDeltaDeg)) * 2.2}
                  y1="-22"
                  x2={Math.max(-25, Math.min(25, flightDirector.bankDeltaDeg)) * 2.2}
                  y2="22"
                  stroke="#e879f9"
                  strokeOpacity="0.9"
                  strokeWidth="2"
                />
              </g>
            )}
          </svg>
        </div>
      )}

      {/* Left Instrument Cluster: Turbofan N1% / Target Thrust Gauge + Airspeed Tape */}
      <div className="fixed left-3 sm:left-5 top-1/2 -translate-y-1/2 flex items-center gap-2 sm:gap-2.5">
        {/* Vertical Turbofan N1% & Target Throttle Gauge */}
        <div className="flex flex-col items-center gap-1">
          <span className="px-1.5 py-0.5 bg-[#051419]/82 border border-emerald-400/40 text-[10px] font-semibold tracking-wider text-cyan-200 whitespace-nowrap">
            N1 推力
          </span>
          <div className="relative w-4 h-36 sm:h-40 bg-[#051419]/84 border border-emerald-400/55 overflow-hidden">
            {/* Actual spooled N1% bar */}
            <div
              className="absolute bottom-0 left-0 right-0 transition-[height] duration-75"
              style={{
                height: `${n1FillPct}%`,
                backgroundColor: telemetry.n1Pct >= 90 ? '#f59e0b' : '#10b981',
              }}
            />
            {/* Pilot target thrust command marker line */}
            <div
              className="absolute left-0 right-0 h-[2px] bg-cyan-300"
              style={{ bottom: `${targetMarkerBottomPct}%` }}
            />
          </div>
          <div
            className="flex flex-col items-center px-1.5 py-0.5 bg-[#051419]/84 border border-emerald-400/40 font-telemetry leading-tight"
            data-testid="hud-throttle"
          >
            <span
              className={`text-[11px] font-bold ${
                telemetry.n1Pct >= 90 ? 'text-amber-300' : 'text-emerald-100'
              }`}
            >
              {telemetry.n1Pct}%
            </span>
            <span className="text-[9px] text-cyan-300/85">目標 {telemetry.throttlePct}%</span>
          </div>
        </div>

        {/* Airspeed Tape (KTS) */}
        <div className="flex flex-col items-start">
          <span className="mb-1 px-1.5 py-0.5 bg-[#051419]/82 border border-emerald-400/40 text-[10px] font-semibold tracking-wider text-cyan-200 whitespace-nowrap">
            空速 KTS
          </span>
          <div className="relative w-[72px] sm:w-20 h-36 sm:h-44 bg-[#051419]/76 border border-emerald-400/50 overflow-hidden">
            <svg className="w-full h-full" viewBox="0 0 80 176" aria-hidden="true">
              {speedTicks.map((t) => {
                const y = 88 + t.offsetPx;
                if (y < -10 || y > 186) return null;
                return (
                  <g key={t.val} transform={`translate(0, ${y})`}>
                    <line
                      x1={t.major ? 64 : 70}
                      y1="0"
                      x2="79"
                      y2="0"
                      stroke="#34d399"
                      strokeWidth={t.major ? 1.5 : 1}
                    />
                    {t.major && (
                      <text
                        x="58"
                        y="3.5"
                        textAnchor="end"
                        fill="#a7f3d0"
                        fontSize="10.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {t.val}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            <div
              className="absolute top-1/2 left-0 right-0 -translate-y-1/2 flex items-center justify-between px-1.5 sm:px-2 py-1 bg-[#061c22]/96 border-y border-emerald-400 text-emerald-50 font-telemetry"
              data-testid="hud-airspeed"
            >
              <span className="text-base sm:text-lg font-bold leading-none">{speedInt}</span>
              <span className="text-[9.5px] text-cyan-300">KT</span>
            </div>
          </div>

          <div className="mt-1 px-2 py-0.5 bg-[#051419]/82 border border-emerald-400/35 text-[10.5px] font-telemetry text-emerald-100 whitespace-nowrap" data-testid="hud-wind">
            GS {Math.round(telemetry.groundSpeedKnots)}
            {telemetry.windSpeedKt >= 1 && (
              <span className="ml-1.5 text-cyan-200">
                風 {String(Math.round(telemetry.windFromDeg / 10) * 10 || 360).padStart(3, '0')}/{Math.round(telemetry.windSpeedKt)}
              </span>
            )}
          </div>
          {telemetry.isBraking && (
            <div className="mt-1 px-2 py-0.5 bg-[#3b1f08]/92 border border-amber-400/85 text-[10.5px] font-semibold text-amber-100 whitespace-nowrap">
              煞車啟動{telemetry.brakeFraction < 0.95 ? ` ${Math.round(telemetry.brakeFraction * 100)}%` : ''}
            </div>
          )}
          {telemetry.reverserPosition > 0.02 && (
            <div
              className={`mt-1 px-2 py-0.5 border text-[10.5px] font-semibold whitespace-nowrap ${
                telemetry.reverserDeployed ? 'bg-[#0b3a1d]/92 border-emerald-300 text-emerald-100' : 'bg-[#3b1f08]/92 border-amber-400/85 text-amber-100'
              }`}
              data-testid="hud-reverser"
            >
              REV {telemetry.reverserDeployed ? '反推展開' : '作動中'}
            </div>
          )}
        </div>
      </div>

      {/* Right Instrument Cluster: Altitude Tape + VSI + Airliner Configuration (Flaps / Gear / AoA) */}
      <div className="fixed right-3 sm:right-5 top-1/2 -translate-y-1/2 flex flex-col items-end gap-1.5">
        <div className="flex flex-col items-end">
          <span className="mb-1 px-1.5 py-0.5 bg-[#051419]/82 border border-emerald-400/40 text-[10px] font-semibold tracking-wider text-cyan-200 whitespace-nowrap">
            高度 FT
          </span>
          <div className="relative w-20 sm:w-24 h-36 sm:h-44 bg-[#051419]/76 border border-emerald-400/50 overflow-hidden">
            <svg className="w-full h-full" viewBox="0 0 96 176" aria-hidden="true">
              {altTicks.map((t) => {
                const y = 88 + t.offsetPx;
                if (y < -10 || y > 186) return null;
                return (
                  <g key={t.val} transform={`translate(0, ${y})`}>
                    <line
                      x1="1"
                      y1="0"
                      x2={t.major ? 16 : 10}
                      y2="0"
                      stroke="#34d399"
                      strokeWidth={t.major ? 1.5 : 1}
                    />
                    {t.major && (
                      <text
                        x="22"
                        y="3.5"
                        textAnchor="start"
                        fill="#a7f3d0"
                        fontSize="10.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {t.val}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            <div
              className="absolute top-1/2 left-0 right-0 -translate-y-1/2 flex items-center justify-between px-1.5 sm:px-2 py-1 bg-[#061c22]/96 border-y border-emerald-400 text-emerald-50 font-telemetry"
              data-testid="hud-altitude"
            >
              <span className="text-[9.5px] text-cyan-300">FT</span>
              <span className="text-base sm:text-lg font-bold leading-none">{altInt}</span>
            </div>
          </div>
          <div className="mt-1 px-2 py-0.5 bg-[#051419]/82 border border-emerald-400/35 text-[10.5px] font-telemetry text-emerald-100 whitespace-nowrap">
            爬升 {vsiInt >= 0 ? `+${vsiInt}` : vsiInt} FPM
          </div>
        </div>

        {/* Commercial Airliner Systems Strip (Flaps / Landing Gear / AoA) */}
        <div className="flex flex-col gap-1 px-2 py-1.5 bg-[#051419]/84 border border-emerald-400/45 text-[10.5px] font-telemetry min-w-[116px]">
          <div className="flex items-center justify-between gap-2" data-testid="hud-flaps">
            <span className="text-emerald-300/85">襟翼 (F)</span>
            <span className="font-bold text-cyan-200">{flapLabels?.[telemetry.flaps] ?? FLAP_LABELS[telemetry.flaps]}</span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="hud-gear">
            <span className="text-emerald-300/85">起落架 (G)</span>
            <span className={`font-bold ${gearStatusColor}`}>{gearStatusLabel}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-emerald-300/85">攻角 AoA</span>
            <span
              className={`font-bold ${
                telemetry.stallWarning || telemetry.isStalling ? 'text-amber-300' : 'text-emerald-100'
              }`}
            >
              {telemetry.aoaDeg >= 0 ? `+${telemetry.aoaDeg.toFixed(1)}` : telemetry.aoaDeg.toFixed(1)}°
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="hud-gload">
            <span className="text-emerald-300/85">負載 G</span>
            <span className={`font-bold ${telemetry.gLoad > 2.2 || telemetry.gLoad < 0 ? 'text-amber-300' : 'text-emerald-100'}`}>
              {telemetry.gLoad.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="hud-autobrake">
            <span className="text-emerald-300/85">自動煞車 (K)</span>
            <span
              className={`font-bold ${
                telemetry.autobrakeActive ? 'text-emerald-300' : telemetry.autobrake === 'off' ? 'text-emerald-100/60' : 'text-cyan-200'
              }`}
            >
              {AUTOBRAKE_LABELS[telemetry.autobrake]}
              {telemetry.autobrakeActive ? ' 作用中' : ''}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="hud-law">
            <span className="text-emerald-300/85">飛控 (L)</span>
            <span className={`font-bold ${telemetry.controlLaw === 'normal' ? 'text-cyan-200' : 'text-amber-300'}`}>
              {telemetry.controlLaw === 'normal' ? '正常律' : '直接律'}
            </span>
          </div>
        </div>
      </div>

      {/* Bottom-Center Compact Attitude & Contextual Flight Hint Strip (Zero overlap with bottom-left collapsed toggle) */}
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2.5 sm:gap-3.5 px-3 py-1.5 bg-[#051419]/84 border border-emerald-400/45 text-[11px] sm:text-xs font-telemetry text-emerald-100 whitespace-nowrap">
        <span>
          俯仰 {telemetry.pitchDeg >= 0 ? `+${telemetry.pitchDeg.toFixed(0)}` : telemetry.pitchDeg.toFixed(0)}°
        </span>
        <span className="text-emerald-500/60" aria-hidden="true">·</span>
        <span>
          滾轉 {telemetry.rollDeg >= 0 ? `+${telemetry.rollDeg.toFixed(0)}` : telemetry.rollDeg.toFixed(0)}°
        </span>
        <span className="text-emerald-500/60 hidden md:inline" aria-hidden="true">·</span>
        <span className="text-cyan-300 hidden md:inline">
          {telemetry.onGround
            ? '按住 W 推滿油門 · 約 140 KT 時按住 ↓ 抬輪（約 3–4°/s）'
            : telemetry.gearDeployed && telemetry.aglFeet > 50
              ? '已離地 · 可按 G 收起起落架以減少阻力'
              : '放手即保持航跡與坡度 · F/V 襟翼 · C 切換視角'}
        </span>
      </div>

      {/* Crash Recovery Modal Overlay */}
      {telemetry.crashed && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#040c10]/65">
          <div className="w-full max-w-sm p-6 bg-[#071920]/95 border border-amber-400/70 text-center shadow-2xl">
            <div className="flex justify-center mb-3">
              <AlertTriangle className="w-10 h-10 text-amber-400" />
            </div>
            <h2 className="text-xl font-bold text-amber-200 font-avionics mb-1.5">
              機體觸地受損
            </h2>
            <p className="text-sm text-amber-100 mb-1.5">{telemetry.crashReason ?? '機體受損'}</p>
            <p className="text-sm text-emerald-100/80 mb-5">
              可立即重置客機返回跑道 36 起點重新起飛。
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onReset();
              }}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>重置至跑道起點 (R)</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
