import type { TowerRequest } from './towerController';

// 語音指令解析（純函式）：把語音辨識得到的中文句子轉成遊戲意圖。
// 以關鍵詞比對，不需要網路模型；同時接受簡體字與常見同音誤辨（例如「起落價」）。

export type VoiceIntent =
  | { kind: 'tower'; request: TowerRequest }
  /** 回應航管指示：0 複誦、1 請再說一次、2 無法遵守 */
  | { kind: 'readback'; choice: 0 | 1 | 2 }
  | { kind: 'gear'; down: boolean }
  | { kind: 'flaps'; direction: 1 | -1 }
  | { kind: 'autobrake' }
  | { kind: 'speedbrake' }
  | { kind: 'autopilot'; enabled: boolean }
  | { kind: 'autoland' }
  | { kind: 'flightAssist'; enabled: boolean }
  | { kind: 'nextStep' }
  | { kind: 'status' };

interface Rule {
  intent: VoiceIntent;
  /** 任一組關鍵詞全部出現即命中 */
  any: readonly (readonly string[])[];
}

// 規則順序即優先順序：較具體的放前面
const RULES: readonly Rule[] = [
  { intent: { kind: 'tower', request: 'emergency' }, any: [['緊急'], ['紧急'], ['mayday']] },
  { intent: { kind: 'readback', choice: 1 }, any: [['再說一次'], ['再说一次'], ['重複'], ['重复'], ['say', 'again']] },
  { intent: { kind: 'readback', choice: 2 }, any: [['無法遵守'], ['无法遵守'], ['無法執行'], ['无法执行'], ['unable']] },
  { intent: { kind: 'readback', choice: 0 }, any: [['收到'], ['複誦'], ['复诵'], ['明白'], ['roger']] },
  { intent: { kind: 'tower', request: 'radioCheck' }, any: [['無線電'], ['无线电'], ['測試'], ['测试']] },
  { intent: { kind: 'tower', request: 'vacated' }, any: [['脫離'], ['脱离']] },
  { intent: { kind: 'autoland' }, any: [['自動降落'], ['自动降落'], ['自動進場'], ['自动进场'], ['auto', 'land']] },
  { intent: { kind: 'autopilot', enabled: true }, any: [['自動駕駛'], ['自动驾驶'], ['開啟自動'], ['开启自动'], ['自駕'], ['autopilot']] },
  { intent: { kind: 'autopilot', enabled: false }, any: [['手動駕駛'], ['手动驾驶'], ['關閉自動'], ['关闭自动'], ['解除自動'], ['接管'], ['manual']] },
  { intent: { kind: 'flightAssist', enabled: true }, any: [['開啟', '輔助'], ['开启', '辅助'], ['開啟輔助'], ['飛行輔助'], ['飞行辅助']] },
  { intent: { kind: 'flightAssist', enabled: false }, any: [['關閉', '輔助'], ['关闭', '辅助'], ['關閉輔助']] },
  { intent: { kind: 'tower', request: 'goAround' }, any: [['重飛'], ['復飛'], ['go', 'around']] },
  { intent: { kind: 'tower', request: 'takeoff' }, any: [['起飛'], ['take', 'off'], ['takeoff']] },
  { intent: { kind: 'tower', request: 'landing' }, any: [['降落'], ['落地'], ['進場'], ['进场'], ['landing']] },
  { intent: { kind: 'tower', request: 'weather' }, any: [['天氣'], ['天气'], ['風向'], ['风向'], ['風速'], ['weather']] },
  { intent: { kind: 'tower', request: 'nearest' }, any: [['最近'], ['機場', '哪'], ['机场', '哪'], ['方位'], ['在哪']] },
  { intent: { kind: 'gear', down: false }, any: [['收', '起落'], ['起落', '收'], ['gear', 'up']] },
  { intent: { kind: 'gear', down: true }, any: [['放', '起落'], ['起落', '放'], ['gear', 'down']] },
  { intent: { kind: 'flaps', direction: -1 }, any: [['收', '襟翼'], ['襟翼', '收'], ['flaps', 'up']] },
  { intent: { kind: 'flaps', direction: 1 }, any: [['放', '襟翼'], ['襟翼', '放'], ['襟翼'], ['flaps']] },
  { intent: { kind: 'autobrake' }, any: [['自動煞車'], ['自动刹车'], ['autobrake']] },
  { intent: { kind: 'speedbrake' }, any: [['減速板'], ['减速板'], ['擾流板'], ['speed', 'brake']] },
  { intent: { kind: 'nextStep' }, any: [['下一步'], ['怎麼做'], ['怎么做'], ['提示'], ['幫助'], ['帮助'], ['help']] },
  { intent: { kind: 'status' }, any: [['狀態'], ['状态'], ['高度'], ['速度']] },
];

/** 常見誤辨字與簡體字正規化 */
const NORMALIZE: readonly [RegExp, string][] = [
  [/起落[價价架加]/g, '起落'],
  [/[襟今金][翼易一]/g, '襟翼'],
  [/[塔他][台臺太]/g, '塔台'],
  [/降[落洛]/g, '降落'],
  [/\s+/g, ' '],
];

export function normalizeTranscript(text: string): string {
  let s = text.toLowerCase().trim();
  for (const [re, rep] of NORMALIZE) s = s.replace(re, rep);
  return s;
}

/** 解析語音句子；無法辨識回傳 null */
export function parseVoiceCommand(transcript: string): VoiceIntent | null {
  const s = normalizeTranscript(transcript);
  if (!s) return null;
  for (const rule of RULES) {
    if (rule.any.some((words) => words.every((w) => s.includes(w)))) return rule.intent;
  }
  return null;
}

/** 語音指令說明（設定面板與無線電選單顯示用） */
export const VOICE_COMMAND_EXAMPLES: readonly string[] = [
  '「請求起飛」「請求降落」「天氣」「最近機場」「重飛」「緊急狀況」',
  '回應航管：「收到」「請再說一次」「無法遵守」',
  '「自動駕駛」「自動降落」「手動駕駛」「開啟飛行輔助」',
  '「放下起落架」「放襟翼」「自動煞車」「下一步」「狀態」',
];
