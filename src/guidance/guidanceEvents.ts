import type { FlightPhase } from './flightPhase';
import type { TowerRequest } from './towerController';

// 指引系統發出的遊戲事件（經 engine.events），任務、聲音等系統可訂閱。

/** 落地評等 */
export type LandingGrade = '優秀' | '良好' | '普通' | '重落地' | '跑道外';

export interface LandingReport {
  /** 接地下沉率（fpm，正值） */
  sinkRateFpm: number;
  /** 接地空速（kt） */
  airspeedKnots: number;
  onRunway: boolean;
  /** 機場 id 與跑道編號（不在任何跑道上為 null） */
  airportId: string | null;
  runway: string | null;
  /** 偏離中心線（公尺，絕對值） */
  centerlineOffsetM: number | null;
  /** 接地點距跑道頭（公尺） */
  touchdownDistanceM: number | null;
  grade: LandingGrade;
  /** 0～100 分 */
  score: number;
}

export type GuidanceEvent =
  /** 飛行階段改變 */
  | { type: 'flightPhaseChanged'; from: FlightPhase; to: FlightPhase }
  /** 與塔台完成一次通話（granted = 許可是否核准） */
  | { type: 'towerExchange'; request: TowerRequest; granted: boolean; airportId: string | null; runway: string | null }
  /** 落地評分 */
  | ({ type: 'landingReport' } & LandingReport)
  /** 塔台開始發話（聲音系統播放無線電雜訊音、壓低音樂） */
  | { type: 'radioTransmission' }
  /** 客艙提示鐘聲：pa＝廣播開始（雙音）、seatbelt＝安全帶指示燈或客艙組員提示（單音） */
  | { type: 'cabinChime'; chime: 'pa' | 'seatbelt' };
