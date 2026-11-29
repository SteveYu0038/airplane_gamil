import type { CameraMode } from '../scene/cameraRig';
import type { FlightEvent } from '../sim/flightEvents';

// 全遊戲共用的事件種類。新增事件時只改這裡，訂閱端即有型別檢查。

export type GameEvent =
  | FlightEvent
  /** 飛機重置到起始位置 */
  | { type: 'reset' }
  /** 視角切換 */
  | { type: 'cameraChanged'; mode: CameraMode };

export type GameEventType = GameEvent['type'];
