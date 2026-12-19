import type { FlapSetting } from '../../sim/flightPhysics';

// 飛行任務的資料型別與事件。任務定義是純資料（見 missionCatalog.ts），由 MissionRunner 逐幀判定進度。
// 座標沿用遊戲世界：+X = 東、−Z = 北、單位公尺；高度一律為平均海平面高度（呎），與 HUD 的 ALT 相同。

export type MissionDifficulty = 'intro' | 'easy' | 'medium' | 'hard';

export const DIFFICULTY_LABELS: Readonly<Record<MissionDifficulty, string>> = {
  intro: '入門',
  easy: '初級',
  medium: '中級',
  hard: '高級',
};

/** 任務起點：停在跑道頭，或在空中（進場挑戰） */
export type MissionStart =
  | {
      kind: 'runway';
      airportId: string;
      /** true = 從跑道另一端起飛（航向 +180°） */
      reverse: boolean;
      /** 顯示用名稱，例如「主機場 36 跑道」 */
      label: string;
    }
  | {
      kind: 'air';
      x: number;
      z: number;
      altitudeFt: number;
      headingDeg: number;
      speedKt: number;
      flaps: FlapSetting;
      gearDown: boolean;
      /** 油門 0..1 */
      throttle: number;
      label: string;
    };

/** 任務目標（依序完成） */
export type MissionObjective =
  /** 起飛離地（離地高度超過 50 呎） */
  | { kind: 'takeoff'; text: string }
  /** 組態：收起落架、收襟翼 */
  | { kind: 'configure'; text: string; gearUp?: boolean; flapsUp?: boolean }
  /** 爬升到指定高度以上 */
  | { kind: 'altitude'; text: string; minFt: number }
  /** 通過航點：水平距離在 radiusM 內，且高度在範圍內 */
  | {
      kind: 'waypoint';
      text: string;
      name: string;
      x: number;
      z: number;
      radiusM: number;
      minFt?: number;
      maxFt?: number;
    }
  /** 環繞地標：在環帶與高度範圍內累積繞行角度 */
  | {
      kind: 'orbit';
      text: string;
      name: string;
      x: number;
      z: number;
      minRadiusM: number;
      maxRadiusM: number;
      minFt?: number;
      maxFt?: number;
      /** 需累積的繞行角度（度），一圈 = 360 */
      degrees: number;
    }
  /**
   * 保持飛行狀態（教學用）：同時符合航向、高度、坡度條件並連續維持 holdSec 秒；
   * 條件中斷時計時歸零。未指定的條件不檢查。
   */
  | {
      kind: 'hold';
      text: string;
      holdSec: number;
      headingDeg?: number;
      /** 航向容許誤差（度），預設 8 */
      headingTolDeg?: number;
      minFt?: number;
      maxFt?: number;
      /** 最大坡度（度） */
      maxBankDeg?: number;
    }
  /** 在指定機場跑道落地並減速到 30 kt 以下（任一跑道方向皆可） */
  | { kind: 'land'; text: string; airportId: string; airportName: string };

export type MissionObjectiveKind = MissionObjective['kind'];

export interface MissionDefinition {
  id: string;
  title: string;
  /** 一句話摘要（任務選單） */
  summary: string;
  /** 任務簡報（逐條） */
  briefing: string[];
  difficulty: MissionDifficulty;
  /** 預估時間（分鐘） */
  estMinutes: number;
  /** 標準完成時間（秒）：超過時每 5 秒扣 1 分，最多扣 20 分 */
  parTimeSec?: number;
  start: MissionStart;
  objectives: MissionObjective[];
  /** 新手教學路徑的順序（1 起；未設定則不屬於教學路徑） */
  tutorialStep?: number;
}

export type MissionGrade = 'S' | 'A' | 'B' | 'C' | 'D';

/** 落地評分細項 */
export interface LandingScoreItem {
  label: string;
  /** 實際數值的顯示文字，例如「180 fpm」 */
  value: string;
  points: number;
  max: number;
}

export interface LandingScore {
  total: number;
  grade: MissionGrade;
  items: LandingScoreItem[];
  /** 一句話講評 */
  remark: string;
}

/** 飛行品質扣分紀錄 */
export interface MissionPenalty {
  label: string;
  points: number;
}

export interface MissionResult {
  missionId: string;
  success: boolean;
  /** 0..100 */
  score: number;
  grade: MissionGrade;
  elapsedSec: number;
  /** 飛行品質分（100 扣除違規與超時） */
  qualityScore: number;
  penalties: MissionPenalty[];
  landing: LandingScore | null;
  /** 失敗原因（success = false 時） */
  failReason: string | null;
}

export type MissionPromptPriority = 'info' | 'warning';

/** 任務事件（加入 GameEvent 聯集，由 engine.events 發送；指引／語音系統可訂閱 missionPrompt 朗讀） */
export type MissionEvent =
  | { type: 'missionStarted'; missionId: string; title: string }
  /** 新目標開始 */
  | { type: 'missionObjective'; missionId: string; index: number; total: number; text: string }
  | { type: 'missionObjectiveComplete'; missionId: string; index: number; total: number; text: string }
  /** 一句繁體中文提示（字幕、朗讀用） */
  | { type: 'missionPrompt'; missionId: string; text: string; priority: MissionPromptPriority }
  | { type: 'missionCompleted'; missionId: string; score: number; grade: MissionGrade }
  | { type: 'missionFailed'; missionId: string; reason: string }
  | { type: 'missionAborted'; missionId: string };

export type MissionStatus = 'idle' | 'active' | 'completed' | 'failed';

/** 目前目標的導引資訊（HUD、3D 標記、地圖用） */
export interface MissionGuidance {
  label: string;
  kind: MissionObjectiveKind;
  x: number;
  z: number;
  /** 水平距離（公尺） */
  distanceM: number;
  /** 目標方位（度，0 = 北，順時針） */
  bearingDeg: number;
  /** 相對機頭方位（−180..180，正值 = 目標在右側） */
  relativeBearingDeg: number;
  minFt: number | null;
  maxFt: number | null;
  altitudeStatus: 'ok' | 'low' | 'high' | null;
  /** 以目前地速估算的到達時間（秒）；地速過低時為 null */
  etaSec: number | null;
  /** 航點／環繞半徑（公尺），3D 標記與地圖用 */
  radiusM: number;
  /** 標記高度（呎 MSL），3D 光環放置高度 */
  markerFt: number;
}

export interface MissionObjectiveView {
  text: string;
  state: 'done' | 'active' | 'pending';
}

/** HUD 每幀讀取的任務狀態快照 */
export interface MissionHudState {
  status: MissionStatus;
  missionId: string | null;
  title: string;
  objectives: MissionObjectiveView[];
  activeIndex: number;
  guidance: MissionGuidance | null;
  elapsedSec: number;
  /** 目前目標進度 0..1（環繞用），其他目標為 null */
  progress: number | null;
  /** 最近一次提示 */
  prompt: { text: string; priority: MissionPromptPriority; ageSec: number } | null;
  result: MissionResult | null;
}

/** 全景地圖讀取的任務航線（遊戲座標） */
export interface MissionMapPoint {
  x: number;
  z: number;
  label: string;
  kind: 'waypoint' | 'orbit' | 'airport';
  radiusM: number;
  done: boolean;
  active: boolean;
}
