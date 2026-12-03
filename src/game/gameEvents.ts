import type { CameraMode } from '../scene/cameraRig';
import type { FlightEvent } from '../sim/flightEvents';
import type { MissionEvent } from './missions/missionTypes';

// 全遊戲共用的事件種類。新增事件時只改這裡，訂閱端即有型別檢查。

export type GameEvent =
  | FlightEvent
  /** 飛機重置到起始位置 */
  | { type: 'reset' }
  /** 視角切換 */
  | { type: 'cameraChanged'; mode: CameraMode }
  /** 飛行任務（開始、目標、提示、結算） */
  | MissionEvent;

export type GameEventType = GameEvent['type'];
