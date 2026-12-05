import type { CameraMode } from '../scene/cameraRig';
import type { FlightEvent } from '../sim/flightEvents';
import type { MissionEvent } from './missions/missionTypes';
import type { GuidanceEvent } from '../guidance/guidanceEvents';
import type { WeatherPreset } from '../sim/weather';

// 全遊戲共用的事件種類。新增事件時只改這裡，訂閱端即有型別檢查。

export type GameEvent =
  | FlightEvent
  /** 飛機重置到起始位置 */
  | { type: 'reset' }
  /** 視角切換 */
  | { type: 'cameraChanged'; mode: CameraMode }
  /** 天候型態開始轉變（label 為繁中名稱，例如「降雨」） */
  | { type: 'weatherChanged'; from: WeatherPreset; to: WeatherPreset; label: string; dynamic: boolean }
  /** 閃電（distanceM：與飛機距離，雷聲依此延遲） */
  | { type: 'lightning'; distanceM: number; intensity: number }
  /** 指引與塔台：飛行階段、塔台通話、落地評分、無線電發話（src/guidance） */
  | GuidanceEvent
  /** 飛行任務（開始、目標、提示、結算） */
  | MissionEvent;

export type GameEventType = GameEvent['type'];
