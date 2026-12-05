import type { TowerRequest } from './towerController';

// 語音指令解析（純函式）：把語音辨識得到的中文句子轉成遊戲意圖。
// 以關鍵詞比對，不需要網路模型；同時接受簡體字與常見同音誤辨（例如「起落價」）。

export type VoiceIntent =
  | { kind: 'tower'; request: TowerRequest }
  | { kind: 'gear'; down: boolean }
  | { kind: 'flaps'; direction: 1 | -1 }
  | { kind: 'autobrake' }
  | { kind: 'speedbrake' }
  | { kind: 'nextStep' }
  | { kind: 'status' };

interface Rule {
  intent: VoiceIntent;
  /** 任一組關鍵詞全部出現即命中 */
  any: readonly (readonly string[])[];
}

// 規則順序即優先順序：較具體的放前面
const RULES: readonly Rule[] = [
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
  '「請求起飛」「請求降落」「天氣」「最近機場」「重飛」',
  '「放下起落架」「收起落架」「放襟翼」「收襟翼」',
  '「自動煞車」「減速板」「下一步」「狀態」',
];
