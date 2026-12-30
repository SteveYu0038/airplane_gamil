import {
  A320_CONFIG,
  A350_1000_CONFIG,
  LIGHT_TRAINER_CONFIG,
  REGIONAL_JET_CONFIG,
  type AircraftConfig,
} from './aircraftConfig';

/** Node 測試環境與 Vite 環境皆可安全讀取 BASE_URL */
const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

export type BuiltInAircraftId = 'a320neo' | 'a350_1000' | 'regional_jet' | 'light_trainer';

export interface AircraftGuideSpeeds {
  /** 起飛滾行報速（kt） */
  v100: number;
  /** 抬輪速度（kt） */
  vr: number;
  /** 最後進場目標速度（kt） */
  vapp: number;
  /** 建議巡航速度（kt） */
  cruiseKt: number;
  /** 放襟翼 1 前減速目標（kt） */
  flaps1: number;
  /** 放襟翼 2 前減速目標（kt） */
  flaps2: number;
  /** 放全襟翼前減速目標（kt） */
  flapsFull: number;
  /**
   * 開始拉平的主輪離地高度（呎）。Airbus《Safety First》建議 A320 約 30 呎、A330／A350 約 40 呎；
   * 支線噴射機與輕型雙發為依進場速度推估的遊戲值，需驗證。
   */
  flareStartFt: number;
  /** 起飛所需距離（公尺）：靜止全推力、襟翼 1、無風，至離地 35 呎。遊戲物理實測後進位，非實機性能 */
  takeoffDistanceM: number;
}

export interface AircraftCameraProfile {
  chaseDist: number;
  chaseHeight: number;
  chaseLookAhead: number;
  orbitRadius: number;
  orbitMin: number;
  orbitMax: number;
}

export type AircraftModelSpec =
  | { kind: 'airbusGlb'; url: string }
  | { kind: 'glb'; url: string; binding: 'airbus' | 'generic'; targetSizeM?: number; yawOffsetDeg?: number }
  | { kind: 'proceduralJet'; scale: number }
  | { kind: 'proceduralProp' };

export interface AircraftCatalogEntry {
  id: BuiltInAircraftId;
  name: string;
  shortName: string;
  subtitle: string;
  category: string;
  difficulty: '進階' | '適中' | '入門推薦';
  summary: string;
  specs: {
    massLabel: string;
    spanLabel: string;
    vappLabel: string;
    cruiseLabel: string;
  };
  config: AircraftConfig;
  guideSpeeds: AircraftGuideSpeeds;
  camera: AircraftCameraProfile;
  model: AircraftModelSpec;
  callsign: {
    text: string;
    speech: string;
  };
  /** 機長廣播使用的航空公司名稱與班機號碼（皆虛構）；沒有客艙服務的機型為 null，不播機上廣播 */
  airline: { zh: string; en: string; flightNumber: string } | null;
}

export const DEFAULT_AIRCRAFT_ID: BuiltInAircraftId = 'a320neo';

export const AIRCRAFT_CATALOG: readonly AircraftCatalogEntry[] = [
  {
    id: 'a320neo',
    name: 'Airbus A320neo 商用客機',
    shortName: 'A320neo',
    subtitle: '中短程雙發噴射客機 · 完整座艙內裝',
    category: '大型噴射客機',
    difficulty: '進階',
    summary: '配備完整 3D 駕駛艙與雙發高旁通比渦扇引擎，慣性較大、降落進場速度約 140 節，適合體驗標準民航客機進場與自動降落流程。',
    specs: {
      massLabel: '64 t',
      spanLabel: '35.8 m',
      vappLabel: '140 kt',
      cruiseLabel: '260 kt',
    },
    config: A320_CONFIG,
    guideSpeeds: {
      v100: 100,
      vr: 140,
      vapp: 140,
      cruiseKt: 260,
      flaps1: 220,
      flaps2: 195,
      flapsFull: 170,
      flareStartFt: 30,
      takeoffDistanceM: 1300,
    },
    camera: {
      chaseDist: 47,
      chaseHeight: 13.2,
      chaseLookAhead: 38,
      orbitRadius: 52,
      orbitMin: 22,
      orbitMax: 115,
    },
    model: {
      kind: 'airbusGlb',
      url: `${BASE_URL}models/airbus_a320neo.glb`,
    },
    callsign: {
      text: '藍天 320',
      speech: '藍天三二零',
    },
    airline: { zh: '藍天航空', en: 'Blue Sky Airways', flightNumber: '320' },
  },
  {
    id: 'a350_1000',
    name: '晨星航空 Airbus A350-1000',
    shortName: 'A350-1000',
    subtitle: '長程雙發廣體客機 · B-35010 高精度塗裝模型（虛構航空公司）',
    category: '廣體長程客機',
    difficulty: '進階',
    summary: '搭載 Trent XWB-97 雙發大推力渦扇與 64.8 公尺寬展機翼，長程廣體慣性更沉穩、進場速度約 142 節，適合體驗旗艦重型客機起降與巡航。',
    specs: {
      massLabel: '240 t',
      spanLabel: '64.8 m',
      vappLabel: '142 kt',
      cruiseLabel: '270 kt',
    },
    config: A350_1000_CONFIG,
    guideSpeeds: {
      v100: 100,
      vr: 145,
      vapp: 142,
      cruiseKt: 270,
      flaps1: 230,
      flaps2: 205,
      flapsFull: 180,
      flareStartFt: 40,
      takeoffDistanceM: 1500,
    },
    camera: {
      chaseDist: 78,
      chaseHeight: 21,
      chaseLookAhead: 58,
      orbitRadius: 88,
      orbitMin: 38,
      orbitMax: 180,
    },
    model: {
      kind: 'airbusGlb',
      url: `${BASE_URL}models/airbus_a350_1000.glb`,
    },
    callsign: {
      text: '晨星 350',
      speech: '晨星三五零',
    },
    airline: { zh: '晨星航空', en: 'Morningstar Airlines', flightNumber: '350' },
  },
  {
    id: 'regional_jet',
    name: '區域支線噴射機 RJ-90',
    shortName: 'RJ-90',
    subtitle: '輕量高速雙發噴射機 · 敏捷操控反應',
    category: '支線噴射機',
    difficulty: '適中',
    summary: '機體比 A320 小一號、引擎油門響應更迅速，進場速度約 122 節，在側風進場與五邊修正時更容易快速對正中心線。',
    specs: {
      massLabel: '38 t',
      spanLabel: '28.7 m',
      vappLabel: '122 kt',
      cruiseLabel: '235 kt',
    },
    config: REGIONAL_JET_CONFIG,
    guideSpeeds: {
      v100: 90,
      vr: 120,
      vapp: 122,
      cruiseKt: 235,
      flaps1: 205,
      flaps2: 180,
      flapsFull: 155,
      flareStartFt: 28,
      takeoffDistanceM: 950,
    },
    camera: {
      chaseDist: 38,
      chaseHeight: 10.8,
      chaseLookAhead: 30,
      orbitRadius: 42,
      orbitMin: 18,
      orbitMax: 95,
    },
    model: {
      kind: 'proceduralJet',
      scale: 0.8,
    },
    callsign: {
      text: '藍天 90',
      speech: '藍天九零',
    },
    airline: { zh: '藍天航空', en: 'Blue Sky Airways', flightNumber: '90' },
  },
  {
    id: 'light_trainer',
    name: '雙發螺旋槳教練機 DA-62',
    shortName: 'DA-62',
    subtitle: '低速起降雙發螺旋槳 · 新手降落首選',
    category: '輕型雙發螺旋槳',
    difficulty: '入門推薦',
    summary: '擁有平直機翼與靈敏動力反應，75 節即可離地、進場僅需 90 節，留給玩家充裕的觀察與拉平時間，最適合練習降落與航向控制。',
    specs: {
      massLabel: '5.2 t',
      spanLabel: '16.2 m',
      vappLabel: '90 kt',
      cruiseLabel: '150 kt',
    },
    config: LIGHT_TRAINER_CONFIG,
    guideSpeeds: {
      v100: 60,
      vr: 75,
      vapp: 90,
      cruiseKt: 150,
      flaps1: 140,
      flaps2: 120,
      flapsFull: 105,
      flareStartFt: 20,
      takeoffDistanceM: 550,
    },
    camera: {
      chaseDist: 24,
      chaseHeight: 6.8,
      chaseLookAhead: 20,
      orbitRadius: 26,
      orbitMin: 11,
      orbitMax: 65,
    },
    model: {
      kind: 'proceduralProp',
    },
    callsign: {
      text: '藍天 62',
      speech: '藍天六二',
    },
    airline: null,
  },
];

const BUILT_IN_IDS = new Set<string>(AIRCRAFT_CATALOG.map((a) => a.id));

export function parseAircraftId(raw: unknown): BuiltInAircraftId {
  return typeof raw === 'string' && BUILT_IN_IDS.has(raw) ? (raw as BuiltInAircraftId) : DEFAULT_AIRCRAFT_ID;
}

export function getAircraftEntry(id: string): AircraftCatalogEntry {
  return AIRCRAFT_CATALOG.find((a) => a.id === id) ?? AIRCRAFT_CATALOG[0];
}
