// 起飛情境的出生點（第二輪 B1：由 FlightEngine 抽出並一般化）。
// 以「機場＋跑道端」為參數，任何機場都能套用三種情境；為世界地圖計畫 D15「出發機場選擇」預留。
// 未指定跑道端時使用主機場 36 跑道（與既有行為相同）。

import type { AircraftGuideSpeeds } from './aircraftCatalog';
import type { SpawnSpec } from './spawn';
import { getAirports, type WorldAirport } from './terrainData';
import { FT_PER_M } from '../nav/core';
import { runwayEnds, type RunwayEnd } from '../guidance/navMath';

export type StartScenario = 'runway' | 'approach' | 'cruise';

/** 跑道頭內側的停妥距離（公尺），與任務起點一致 */
export const RUNWAY_SPAWN_INSET_M = 60;
/** 五邊進場起點：距跑道頭 7.5 km、離場面約 1,424 呎（主機場即 1,450 呎） */
export const APPROACH_DISTANCE_M = 7500;
export const APPROACH_HEIGHT_FT = 1424;
/** 空中巡航起點：距跑道頭 12 km、離場面約 3,474 呎（主機場即 3,500 呎） */
export const CRUISE_DISTANCE_M = 12000;
export const CRUISE_HEIGHT_FT = 3474;

/** 預設出發跑道端：主機場 36 跑道（找不到世界資料時以主跑道常數推得） */
export function defaultDepartureEnd(airports: readonly WorldAirport[] = getAirports()): RunwayEnd {
  const main = airports.find((a) => a.id === 'main') ?? airports[0];
  return runwayEnds(main)[0];
}

/** 依情境與跑道端產生出生規格 */
export function scenarioSpawnSpec(preset: StartScenario, guide: AircraftGuideSpeeds, end: RunwayEnd): SpawnSpec {
  const rad = (end.headingDeg * Math.PI) / 180;
  const fx = Math.sin(rad);
  const fz = -Math.cos(rad);
  const elevFt = end.elevationM * FT_PER_M;
  if (preset === 'runway') {
    return {
      kind: 'runway',
      x: end.thresholdX + fx * RUNWAY_SPAWN_INSET_M,
      z: end.thresholdZ + fz * RUNWAY_SPAWN_INSET_M,
      headingDeg: end.headingDeg,
    };
  }
  const approach = preset === 'approach';
  const dist = approach ? APPROACH_DISTANCE_M : CRUISE_DISTANCE_M;
  return {
    kind: 'air',
    x: end.thresholdX - fx * dist,
    z: end.thresholdZ - fz * dist,
    altitudeFt: Math.round(elevFt + (approach ? APPROACH_HEIGHT_FT : CRUISE_HEIGHT_FT)),
    headingDeg: end.headingDeg,
    speedKt: approach ? guide.flaps2 : guide.cruiseKt,
    flaps: approach ? 1 : 0,
    gearDown: false,
    throttle: approach ? 0.48 : 0.65,
    pitchDeg: approach ? 1 : 1.5,
  };
}
