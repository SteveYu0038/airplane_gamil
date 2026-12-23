import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Play, X } from 'lucide-react';
import { DIFFICULTY_OPTIONS, type DifficultyLevel } from '../../game/difficulty';
import {
  departureWind,
  describeRunwayWind,
  routeEstimate,
  runwayMargin,
  runwayOptions,
  START_SCENARIOS,
  SCENARIO_LABELS,
  type LaunchPlan,
} from '../../game/launchPlan';
import { formatDistance, type NavPoi } from '../../game/navMath';
import type { TimeOfDay } from '../../scene/environmentRig';
import { AIRCRAFT_CATALOG, getAircraftEntry } from '../../sim/aircraftCatalog';
import type { PilotMode } from '../../sim/autopilot';
import type { StartScenario } from '../../sim/scenarioSpawn';
import type { WorldAirport } from '../../sim/terrainData';
import { WEATHER_LABELS, WEATHER_MODES, type WeatherMode } from '../../sim/weather';
import type { WeatherSettings } from '../../sim/wind';
import { ModelImportSection, type ImportGlbHandler } from '../ModelImportSection';
import { DepartureMap } from './DepartureMap';
import { RunwayMap } from './RunwayMap';

// 起飛前設定：機型、起飛地點、天候、時段、難度集中在同一個畫面，「開始飛行」固定在底部。
// 選項先存在草稿，按下「開始飛行」才套用；中途關閉不影響進行中的飛行。

export interface FlightSetupDraft extends LaunchPlan {
  weatherMode: WeatherMode;
  wind: Pick<WeatherSettings, 'windFromDeg' | 'windSpeedKt'>;
  timeOfDay: TimeOfDay;
  difficulty: DifficultyLevel | 'custom';
  pilotMode: PilotMode;
}

interface FlightSetupProps {
  initial: FlightSetupDraft;
  /** 目前的其他天候設定（陣風、亂流），計算附加風時沿用 */
  weather: WeatherSettings;
  airports: readonly WorldAirport[];
  airportPois: readonly NavPoi[];
  /** 正在飛行時為 true：提示開始後會離開目前的飛行 */
  hasFlight: boolean;
  busy: boolean;
  customModelInfo: { name: string; triangleCount: number } | null;
  onImportGlb: ImportGlbHandler;
  onRestoreDefaultModel: () => void;
  onLaunch: (draft: FlightSetupDraft) => void;
  onClose: () => void;
}

const SCENARIO_DETAIL: Record<StartScenario, string> = {
  runway: '停妥在跑道頭，由起飛開始',
  approach: '距跑道 7.5 公里，直接練降落',
  cruise: '距跑道 12 公里、高度約 3,500 呎',
};
const TIME_LABELS: Record<TimeOfDay, string> = { day: '白天', dusk: '黃昏', night: '夜間' };
const TIMES: readonly TimeOfDay[] = ['day', 'dusk', 'night'];
const MARGIN_TEXT = { ample: '長度充裕', adequate: '餘裕較少，請用全推力起飛', short: '長度不足，不建議使用' } as const;

/** 摘要文字，主選單與設定畫面共用 */
export function describePlan(plan: LaunchPlan, airports: readonly WorldAirport[], pois: readonly NavPoi[]): string {
  const poi = pois.find((p) => p.id === `apt_${plan.departure.airportId}`);
  const airport = airports.find((a) => a.id === plan.departure.airportId);
  const runway = airport ? runwayOptions(airport, { windFromDeg: 0, windSpeedKt: 0 })[plan.departure.endIndex].end.runway : '';
  return `${getAircraftEntry(plan.aircraftId).shortName}，${poi?.shortName ?? ''} ${runway} 跑道，${SCENARIO_LABELS[plan.scenario]}`;
}

function Chips<T extends string>(p: { label: string; value: T | null; options: readonly { id: T; label: string }[]; onChange: (v: T) => void; cols: string; attr: string }) {
  return (
    <div className={`grid gap-1 ${p.cols}`} role="group" aria-label={p.label}>
      {p.options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={p.value === o.id}
          onClick={() => p.onChange(o.id)}
          {...{ [p.attr]: o.id }}
          className={`border px-1.5 py-1.5 text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-300 ${
            p.value === o.id ? 'border-emerald-300 bg-emerald-500/25 text-emerald-50' : 'border-emerald-500/35 bg-[#081f28]/85 text-emerald-100/90 hover:border-cyan-400/60'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="text-[13px] font-bold text-cyan-100">{children}</h3>;

export function FlightSetup(p: FlightSetupProps) {
  const [d, setD] = useState<FlightSetupDraft>(p.initial);
  const [picking, setPicking] = useState<'departure' | 'destination'>('departure');
  const [advanced, setAdvanced] = useState(p.customModelInfo !== null);
  const patch = (next: Partial<FlightSetupDraft>) => setD((prev) => ({ ...prev, ...next }));

  const aircraft = getAircraftEntry(d.aircraftId);
  const airport = p.airports.find((a) => a.id === d.departure.airportId) ?? p.airports[0];
  const poi = p.airportPois.find((x) => x.id === `apt_${airport.id}`);
  const destination = p.airports.find((a) => a.id === d.destinationId) ?? null;
  const wind = useMemo(() => departureWind({ ...p.weather, ...d.wind }, d.weatherMode), [p.weather, d.wind, d.weatherMode]);
  const runways = useMemo(() => runwayOptions(airport, wind), [airport, wind]);
  const runway = runways[d.departure.endIndex];
  const route = destination ? routeEstimate(airport, destination, aircraft.guideSpeeds.cruiseKt) : null;

  const pickAirport = (id: string) => {
    if (picking === 'destination') {
      patch({ destinationId: id === d.destinationId ? null : id });
      return;
    }
    // 換機場時自動選逆風的方向
    const next = p.airports.find((a) => a.id === id);
    if (!next) return;
    const best = runwayOptions(next, wind).find((o) => o.recommended)?.endIndex ?? 0;
    patch({ departure: { airportId: id, endIndex: best }, destinationId: d.destinationId === id ? null : d.destinationId });
  };

  // Enter 直接開始（焦點不在其他按鈕或輸入欄時）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter' && e.target === document.body && !p.busy) p.onLaunch(d);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#030d12]/70 p-3 pointer-events-auto"
      data-testid="launch-setup-panel"
      role="dialog"
      aria-modal="true"
      aria-label="起飛前設定"
    >
      <div className="flex max-h-full w-full max-w-[1240px] flex-col border border-emerald-400/50 bg-[#051419]/96 text-emerald-100 shadow-2xl lg:h-[min(760px,100%)]">
        <header className="flex shrink-0 items-center justify-between border-b border-emerald-400/30 px-4 py-2.5">
          <h2 className="text-lg font-bold text-emerald-50">起飛前設定</h2>
          <button type="button" onClick={p.onClose} aria-label="關閉起飛前設定" className="p-1.5 text-emerald-200 hover:text-white cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-300">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-2 lg:grid-cols-[232px_minmax(300px,1fr)_minmax(340px,1.15fr)_216px] lg:overflow-hidden">
          {/* 機型 */}
          <section className="min-h-0 space-y-1.5 lg:overflow-y-auto">
            <Heading>機型</Heading>
            {AIRCRAFT_CATALOG.map((a) => {
              const on = a.id === d.aircraftId;
              return (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={on}
                  data-aircraft-option={a.id}
                  onClick={() => patch({ aircraftId: a.id })}
                  className={`w-full border p-2 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                    on ? 'border-emerald-300 bg-emerald-500/20' : 'border-emerald-500/35 bg-[#081f28]/85 hover:border-cyan-400/60'
                  }`}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold text-emerald-50">{a.shortName}</span>
                    <span className="text-[11px] text-emerald-200/90">{a.difficulty}</span>
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-emerald-200/85">
                    {a.category}，進場 {a.specs.vappLabel}，巡航 {a.specs.cruiseLabel}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              aria-expanded={advanced}
              onClick={() => setAdvanced((v) => !v)}
              data-testid="setup-advanced"
              className="flex w-full items-center gap-1 py-1.5 text-xs text-emerald-200 hover:text-white cursor-pointer"
            >
              {advanced ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              進階：匯入自訂飛機模型
            </button>
            {advanced && (
              <ModelImportSection
                aircraftId={d.aircraftId}
                customModelInfo={p.customModelInfo}
                onImportGlb={p.onImportGlb}
                onRestoreDefaultModel={p.onRestoreDefaultModel}
              />
            )}
          </section>

          {/* 起飛地點 */}
          <section className="flex min-h-0 flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Heading>起飛地點</Heading>
              <div className="flex" role="group" aria-label="地圖點選模式">
                {(['departure', 'destination'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={picking === m}
                    data-map-picking={m}
                    onClick={() => setPicking(m)}
                    className={`border px-2 py-0.5 text-xs cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                      picking === m
                        ? m === 'departure'
                          ? 'border-emerald-300 bg-emerald-300 font-bold text-[#04161b]'
                          : 'border-fuchsia-300 bg-fuchsia-300 font-bold text-[#04161b]'
                        : 'border-emerald-500/40 text-emerald-100 hover:border-cyan-400/60'
                    }`}
                  >
                    {m === 'departure' ? '選出發地' : '選目的地'}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1">
              <DepartureMap airports={p.airportPois} departureId={airport.id} destinationId={d.destinationId} picking={picking} onPick={pickAirport} />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <span className="shrink-0">目的地</span>
              <select
                data-testid="destination-select"
                value={d.destinationId ?? ''}
                onChange={(e) => patch({ destinationId: e.currentTarget.value || null })}
                className="min-w-0 flex-1 border border-emerald-500/40 bg-[#051419] px-1.5 py-1 text-emerald-50 cursor-pointer"
              >
                <option value="">不指定（自由飛行）</option>
                {p.airportPois
                  .filter((x) => x.id !== `apt_${airport.id}`)
                  .map((x) => (
                    <option key={x.id} value={x.id.replace(/^apt_/, '')}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </label>
            <p className="min-h-4 text-xs text-emerald-200/90" data-testid="route-estimate">
              {route ? `直飛 ${formatDistance(route.distanceM)}，以巡航速度約 ${route.minutes} 分鐘` : '不指定目的地時，教練只協助保持穩定，不會引導航向。'}
            </p>
          </section>

          {/* 跑道方向與起飛情境 */}
          <section className="flex min-h-0 flex-col gap-1.5">
            <Heading>{poi?.name ?? airport.id}{airport.fictional ? '（虛構）' : ''}</Heading>
            <div className="min-h-0 flex-1">
              <RunwayMap
                end={runway.end}
                oppositeRunway={runways[runway.endIndex === 0 ? 1 : 0].end.runway}
                scenario={d.scenario}
                onScenarioChange={(scenario) => patch({ scenario })}
                guide={aircraft.guideSpeeds}
                wind={wind}
                labels={SCENARIO_LABELS}
                satellite={!airport.fictional}
              />
            </div>
            <div className="grid grid-cols-2 gap-1" role="group" aria-label="跑道方向">
              {runways.map((o) => {
                const on = o.endIndex === d.departure.endIndex;
                return (
                  <button
                    key={o.end.runway}
                    type="button"
                    aria-pressed={on}
                    data-runway-end={o.endIndex}
                    data-runway={o.end.runway}
                    onClick={() => patch({ departure: { airportId: airport.id, endIndex: o.endIndex } })}
                    className={`border px-2 py-1.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                      on ? 'border-emerald-300 bg-emerald-500/20' : 'border-emerald-500/35 bg-[#081f28]/85 hover:border-cyan-400/60'
                    }`}
                  >
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-sm font-bold text-emerald-50">跑道 {o.end.runway}</span>
                      {o.recommended && <span className="bg-emerald-300 px-1 text-[11px] font-bold text-[#04161b]">建議</span>}
                    </span>
                    <span className="block text-[11px] text-emerald-200/90">{describeRunwayWind(o)}</span>
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-3 gap-1" role="group" aria-label="起飛情境">
              {START_SCENARIOS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={s === d.scenario}
                  data-scenario={s}
                  onClick={() => patch({ scenario: s })}
                  className={`border px-2 py-1.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                    s === d.scenario ? 'border-emerald-300 bg-emerald-500/20' : 'border-emerald-500/35 bg-[#081f28]/85 hover:border-cyan-400/60'
                  }`}
                >
                  <span className="block text-xs font-bold text-emerald-50">{SCENARIO_LABELS[s]}</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-emerald-200/85">{SCENARIO_DETAIL[s]}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-emerald-200/90" data-testid="runway-margin">
              跑道長 {airport.length_m.toLocaleString()} 公尺，{aircraft.shortName} 起飛約需 {aircraft.guideSpeeds.takeoffDistanceM.toLocaleString()} 公尺，
              {MARGIN_TEXT[runwayMargin(airport.length_m, aircraft.guideSpeeds)]}
            </p>
          </section>

          {/* 環境與難度 */}
          <section className="min-h-0 space-y-3 lg:overflow-y-auto">
            <div className="space-y-1.5">
              <Heading>天候</Heading>
              <Chips
                label="天候"
                attr="data-setup-weather"
                cols="grid-cols-2"
                value={d.weatherMode}
                options={WEATHER_MODES.map((id) => ({ id, label: WEATHER_LABELS[id] }))}
                onChange={(weatherMode) => patch({ weatherMode })}
              />
              <label className="grid grid-cols-[30px_1fr_38px] items-center gap-1.5 text-xs">
                <span>風向</span>
                <input
                  type="range"
                  min={0}
                  max={350}
                  step={10}
                  value={d.wind.windFromDeg}
                  data-setup-wind="from"
                  onChange={(e) => patch({ wind: { ...d.wind, windFromDeg: Number(e.currentTarget.value) } })}
                  className="min-w-0 accent-emerald-400"
                />
                <span className="text-right font-telemetry">{d.wind.windFromDeg}°</span>
              </label>
              <label className="grid grid-cols-[30px_1fr_38px] items-center gap-1.5 text-xs">
                <span>風速</span>
                <input
                  type="range"
                  min={0}
                  max={40}
                  value={d.wind.windSpeedKt}
                  data-setup-wind="speed"
                  onChange={(e) => patch({ wind: { ...d.wind, windSpeedKt: Number(e.currentTarget.value) } })}
                  className="min-w-0 accent-emerald-400"
                />
                <span className="text-right font-telemetry">{d.wind.windSpeedKt} kt</span>
              </label>
            </div>
            <div className="space-y-1.5">
              <Heading>時段</Heading>
              <Chips label="時段" attr="data-setup-time" cols="grid-cols-3" value={d.timeOfDay} options={TIMES.map((id) => ({ id, label: TIME_LABELS[id] }))} onChange={(timeOfDay) => patch({ timeOfDay })} />
            </div>
            <div className="space-y-1.5">
              <Heading>難度</Heading>
              <Chips
                label="難度"
                attr="data-setup-difficulty"
                cols="grid-cols-3"
                value={d.difficulty === 'custom' ? null : d.difficulty}
                options={DIFFICULTY_OPTIONS}
                onChange={(difficulty) => patch({ difficulty })}
              />
              <p className="text-[11px] leading-snug text-emerald-200/85">
                {d.difficulty === 'custom' ? '自訂：沿用設定中的個別調整' : DIFFICULTY_OPTIONS.find((o) => o.id === d.difficulty)?.description}
              </p>
            </div>
            <div className="space-y-1.5">
              <Heading>駕駛方式</Heading>
              <Chips
                label="駕駛方式"
                attr="data-setup-pilot"
                cols="grid-cols-2"
                value={d.pilotMode}
                options={[
                  { id: 'manual', label: '手動駕駛' },
                  { id: 'autopilot', label: '自動駕駛' },
                ]}
                onChange={(pilotMode) => patch({ pilotMode })}
              />
            </div>
          </section>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-emerald-400/30 px-4 py-3">
          <p className="min-w-0 text-sm text-emerald-50" data-testid="setup-summary">
            {describePlan(d, p.airports, p.airportPois)}
            <span className="text-emerald-200/85">
              ，{WEATHER_LABELS[d.weatherMode]}，{TIME_LABELS[d.timeOfDay]}
              {p.hasFlight ? '。開始後會離開目前的飛行。' : ''}
            </span>
          </p>
          <button
            type="button"
            disabled={p.busy}
            onClick={() => p.onLaunch(d)}
            data-testid="launch-start-btn"
            className="flex items-center gap-2 bg-emerald-400 px-6 py-2.5 text-[15px] font-bold text-[#04161b] hover:bg-emerald-300 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
          >
            <Play className="h-4 w-4 fill-current" />
            {p.busy ? '準備中…' : '開始飛行'}
          </button>
        </footer>
      </div>
    </div>
  );
}
