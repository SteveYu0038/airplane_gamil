import { useMemo } from 'react';
import { worldToScreen, type MapView } from '../../game/navMath';
import { scenarioStart, START_SCENARIOS } from '../../game/launchPlan';
import type { RunwayEnd } from '../../guidance/navMath';
import type { AircraftGuideSpeeds } from '../../sim/aircraftCatalog';
import type { StartScenario } from '../../sim/scenarioSpawn';
import { useElementSize, useRasterCanvas } from './DepartureMap';

// 機場周邊圖：跑道、起飛方向、三種起飛情境的實際位置與地面風。

/** 跑道頭後方保留的長度（公尺）：12 km 巡航起點加上標籤 */
const BEHIND_M = 13_300;
/** 跑道末端前方保留的長度（公尺）：起飛方向箭頭 */
const AHEAD_M = 2_300;

interface RunwayMapProps {
  end: RunwayEnd;
  /** 反向端的跑道編號 */
  oppositeRunway: string;
  scenario: StartScenario;
  onScenarioChange: (s: StartScenario) => void;
  guide: AircraftGuideSpeeds;
  wind: { windFromDeg: number; windSpeedKt: number };
  labels: Record<StartScenario, string>;
  /** 該機場有衛星影像（虛構主題島沒有） */
  satellite: boolean;
}

export function RunwayMap({ end, oppositeRunway, scenario, onScenarioChange, guide, wind, labels, satellite }: RunwayMapProps) {
  const [boxRef, { w, h }] = useElementSize<HTMLDivElement>();
  const rad = (end.headingDeg * Math.PI) / 180;
  const fx = Math.sin(rad);
  const fz = -Math.cos(rad);

  const view = useMemo<MapView | null>(() => {
    if (w === 0 || h === 0) return null;
    const span = BEHIND_M + end.lengthM + AHEAD_M;
    const back = BEHIND_M - span / 2;
    return {
      centerX: end.thresholdX - fx * back,
      centerZ: end.thresholdZ - fz * back,
      // 依航向留白：沿航向的長度要放得下，直向與橫向的可用像素不同
      pxPerM: Math.min(w / Math.max(0.35, Math.abs(fx)), h / Math.max(0.35, Math.abs(fz))) / span,
      upDeg: 0,
      originPx: w / 2,
      originPy: h / 2,
    };
  }, [w, h, end, fx, fz]);
  const canvasRef = useRasterCanvas(view, w, h, satellite);

  const at = (x: number, z: number) => (view ? worldToScreen(view, x, z) : ([0, 0] as [number, number]));
  const [tx, ty] = at(end.thresholdX, end.thresholdZ);
  const [ex, ey] = at(end.thresholdX + fx * end.lengthM, end.thresholdZ + fz * end.lengthM);
  const starts = START_SCENARIOS.map((s) => {
    const p = scenarioStart(end, s, guide);
    const [x, y] = at(p.x, p.z);
    return { id: s, x, y };
  });
  const far = starts[starts.length - 1];
  // 標籤放在中心線旁：航向偏南北時放右側，偏東西時放下方
  const vertical = Math.abs(fz) >= Math.abs(fx);

  return (
    <div ref={boxRef} className="relative h-full min-h-[190px] w-full overflow-hidden border border-emerald-500/35 bg-[#0b2232]" data-testid="runway-map">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {view && (
        <>
          <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
            <defs>
              <marker id="takeoff-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0 8 4 0 8Z" fill="#6ee7b7" />
              </marker>
            </defs>
            <line x1={far.x} y1={far.y} x2={tx} y2={ty} stroke="#04141a" strokeOpacity={0.55} strokeWidth={5} />
            <line x1={far.x} y1={far.y} x2={tx} y2={ty} stroke="#a5f3fc" strokeWidth={1.5} strokeDasharray="6 5" />
            <line x1={tx} y1={ty} x2={ex} y2={ey} stroke="#04141a" strokeWidth={11} />
            <line x1={tx} y1={ty} x2={ex} y2={ey} stroke="#f8fafc" strokeWidth={7} />
            {/* 起飛方向 */}
            <line x1={ex + fx * 6} y1={ey + fz * 6} x2={ex + fx * 34} y2={ey + fz * 34} stroke="#6ee7b7" strokeWidth={3} markerEnd="url(#takeoff-arrow)" />
          </svg>
          {[
            { text: end.runway, x: tx, y: ty },
            { text: oppositeRunway, x: ex, y: ey },
          ].map((r, i) => (
            <span
              key={r.text}
              style={{ left: r.x + (vertical ? -24 : 0), top: r.y + (vertical ? 0 : -18) }}
              className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 px-1 font-telemetry text-[11px] font-bold ${i === 0 ? 'bg-emerald-300 text-[#04161b]' : 'bg-[#04141a]/80 text-emerald-100'}`}
            >
              {r.text}
            </span>
          ))}
          {starts.map((s) => {
            const on = s.id === scenario;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                aria-label={labels[s.id]}
                data-map-scenario={s.id}
                onClick={() => onScenarioChange(s.id)}
                style={{ left: s.x, top: s.y }}
                className="group absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-300"
              >
                {on ? (
                  <svg viewBox="-12 -12 24 24" className="h-7 w-7 drop-shadow" style={{ transform: `rotate(${end.headingDeg}deg)` }} aria-hidden="true">
                    <path d="M0-11 2-4 11 2v2L2 2 1.5 7 4 9v1.5L0 9.5l-4 1V9l2.5-2L-2 2l-9 2V2l9-6Z" fill="#fde047" stroke="#04141a" strokeWidth={1.2} />
                  </svg>
                ) : (
                  <span className="block h-3 w-3 rounded-full border-2 border-[#04161b] bg-cyan-200 group-hover:ring-2 group-hover:ring-cyan-100" />
                )}
                <span
                  className={`pointer-events-none absolute whitespace-nowrap px-1 text-[11px] font-bold ${vertical ? 'left-7 top-1/2 -translate-y-1/2' : 'left-1/2 top-6 -translate-x-1/2'} ${
                    on ? 'bg-yellow-300 text-[#04161b]' : 'bg-[#04141a]/75 text-cyan-50'
                  }`}
                >
                  {labels[s.id]}
                </span>
              </button>
            );
          })}
          <div className="pointer-events-none absolute right-1.5 top-1.5 flex items-center gap-1.5 bg-[#04141a]/80 px-1.5 py-1 text-[11px] text-emerald-50">
            {wind.windSpeedKt > 0 ? (
              <>
                {/* 箭頭指向風吹去的方向 */}
                <svg viewBox="-8 -8 16 16" className="h-4 w-4" style={{ transform: `rotate(${wind.windFromDeg + 180}deg)` }} aria-hidden="true">
                  <path d="M0 7V-5M-4-1 0-6 4-1" fill="none" stroke="#7dd3fc" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="font-telemetry">
                  {String(Math.round(wind.windFromDeg) % 360 || 360).padStart(3, '0')}° {Math.round(wind.windSpeedKt)} kt
                </span>
              </>
            ) : (
              <span>無風</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
