// 起飛計畫：起飛前設定畫面的資料與計算（純邏輯，可單元測試）。
// 包含跑道方向建議（逆風／側風）、三種起飛情境的位置、目的地距離與時間、跑道長度餘裕。

import { AIRPORT_INFO } from '../nav/core';
import { runwayEnds, type RunwayEnd } from '../guidance/navMath';
import { DEFAULT_AIRCRAFT_ID, parseAircraftId, type AircraftGuideSpeeds, type BuiltInAircraftId } from '../sim/aircraftCatalog';
import { DEFAULT_DEPARTURE, scenarioSpawnSpec, type DepartureChoice, type StartScenario } from '../sim/scenarioSpawn';
import type { WorldAirport } from '../sim/terrainData';
import { effectiveWind, PRESET_CONDITIONS, type WeatherMode } from '../sim/weather';
import type { WeatherSettings } from '../sim/wind';
import { distanceM, MS_PER_KT } from '../nav/core';

export const SCENARIO_LABELS: Record<StartScenario, string> = { runway: '跑道頭起飛', approach: '五邊進場', cruise: '空中巡航' };
export const START_SCENARIOS: readonly StartScenario[] = ['runway', 'approach', 'cruise'];

/** 一次飛行的設定；保存於玩家設定，主選單「繼續飛行」沿用 */
export interface LaunchPlan {
  aircraftId: BuiltInAircraftId;
  departure: DepartureChoice;
  scenario: StartScenario;
  /** 目的地機場代碼；null = 不指定 */
  destinationId: string | null;
}

export const DEFAULT_LAUNCH_PLAN: Readonly<LaunchPlan> = Object.freeze({
  aircraftId: DEFAULT_AIRCRAFT_ID,
  departure: DEFAULT_DEPARTURE,
  scenario: 'runway',
  destinationId: null,
});

/** 驗證存檔內容；未知的機場或情境使用預設值 */
export function parseLaunchPlan(raw: unknown, aircraftId: BuiltInAircraftId): LaunchPlan {
  const src = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const dep = src.departure !== null && typeof src.departure === 'object' ? (src.departure as Record<string, unknown>) : {};
  const known = (id: unknown): id is string => typeof id === 'string' && id in AIRPORT_INFO;
  const departure: DepartureChoice = known(dep.airportId)
    ? { airportId: dep.airportId, endIndex: dep.endIndex === 1 ? 1 : 0 }
    : DEFAULT_DEPARTURE;
  return {
    aircraftId: src.aircraftId === undefined ? aircraftId : parseAircraftId(src.aircraftId),
    departure,
    scenario: START_SCENARIOS.includes(src.scenario as StartScenario) ? (src.scenario as StartScenario) : 'runway',
    destinationId: known(src.destinationId) && src.destinationId !== departure.airportId ? src.destinationId : null,
  };
}

/** 起飛時的地面風：玩家設定加上天候型態的附加風（自動演變由晴天開始，風向偏轉不計） */
export function departureWind(user: WeatherSettings, mode: WeatherMode): { windFromDeg: number; windSpeedKt: number } {
  const w = effectiveWind(user, PRESET_CONDITIONS[mode === 'dynamic' ? 'clear' : mode], 0, 0);
  return { windFromDeg: w.windFromDeg, windSpeedKt: w.windSpeedKt };
}

export interface RunwayOption {
  end: RunwayEnd;
  endIndex: 0 | 1;
  /** 正值 = 逆風、負值 = 順風（節） */
  headwindKt: number;
  /** 側風大小（節）與來向 */
  crosswindKt: number;
  crosswindFrom: 'left' | 'right' | null;
  /** 建議使用（逆風較大）；風速過小時兩端都不標示 */
  recommended: boolean;
}

/** 低於此風速視為無風，兩個方向沒有差別（節） */
const CALM_KT = 3;

/** 機場兩個跑道方向的風況；起飛以逆風為佳，可縮短滑跑距離 */
export function runwayOptions(airport: WorldAirport, wind: { windFromDeg: number; windSpeedKt: number }): RunwayOption[] {
  const options = runwayEnds(airport).map((end, i): RunwayOption => {
    const rel = ((wind.windFromDeg - end.headingDeg) * Math.PI) / 180;
    const cross = Math.sin(rel) * wind.windSpeedKt;
    const crosswindKt = Math.round(Math.abs(cross));
    return {
      end,
      endIndex: i === 1 ? 1 : 0,
      headwindKt: Math.round(Math.cos(rel) * wind.windSpeedKt),
      crosswindKt,
      crosswindFrom: crosswindKt === 0 ? null : cross > 0 ? 'right' : 'left',
      recommended: false,
    };
  });
  if (wind.windSpeedKt >= CALM_KT && options[0].headwindKt !== options[1].headwindKt) {
    options[options[0].headwindKt > options[1].headwindKt ? 0 : 1].recommended = true;
  }
  return options;
}

/** 風況文字：「逆風 8 節、右側風 3 節」 */
export function describeRunwayWind(o: RunwayOption): string {
  const parts: string[] = [];
  if (o.headwindKt !== 0) parts.push(`${o.headwindKt > 0 ? '逆風' : '順風'} ${Math.abs(o.headwindKt)} 節`);
  if (o.crosswindFrom) parts.push(`${o.crosswindFrom === 'left' ? '左' : '右'}側風 ${o.crosswindKt} 節`);
  return parts.length > 0 ? parts.join('、') : '無風';
}

/** 情境起點在地圖上的位置 */
export function scenarioStart(end: RunwayEnd, scenario: StartScenario, guide: AircraftGuideSpeeds): { x: number; z: number; altitudeFt: number | null } {
  const s = scenarioSpawnSpec(scenario, guide, end);
  return { x: s.x, z: s.z, altitudeFt: s.kind === 'air' ? s.altitudeFt : null };
}

/** 直飛距離與以巡航速度估算的時間（未計爬升、減速與風） */
export function routeEstimate(from: { x: number; z: number }, to: { x: number; z: number }, cruiseKt: number): { distanceM: number; minutes: number } {
  const d = distanceM(from.x, from.z, to.x, to.z);
  return { distanceM: d, minutes: Math.max(1, Math.round(d / (cruiseKt * MS_PER_KT) / 60)) };
}

export type RunwayMargin = 'ample' | 'adequate' | 'short';

/** 跑道長度是否足夠：餘裕 50% 以上為充裕，不足 15% 為偏短（遊戲設計值） */
export function runwayMargin(lengthM: number, guide: AircraftGuideSpeeds): RunwayMargin {
  const ratio = lengthM / guide.takeoffDistanceM;
  return ratio >= 1.5 ? 'ample' : ratio >= 1.15 ? 'adequate' : 'short';
}
