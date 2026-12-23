import { speakNumbers, zhDigits } from './radioPhrases';

// 其他航機的無線電對話（背景氣氛用）。
// 航空公司呼號皆為虛構。內容避免提到「哪個方位有航機」「跑道上有航機」等玩家會去找、卻看不到的情況。

export interface TrafficLine {
  from: 'traffic' | 'control';
  text: string;
  speech: string;
}

export interface TrafficScript {
  /** 由塔台（玩家在地面）或近場台（玩家在空中）回應 */
  station: 'tower' | 'approach';
  /** 字幕前綴 */
  callsign: string;
  lines: readonly TrafficLine[];
}

/** 呼號「晨星 851」→ 朗讀「晨星八五一」；其餘數字用一般念法 */
function script(station: TrafficScript['station'], callsign: string, ...lines: readonly [TrafficLine['from'], string][]): TrafficScript {
  const spoken = zhDigits(callsign).replace(/\s+/g, '');
  return {
    station,
    callsign,
    lines: lines.map(([from, body]) => ({
      from,
      text: `${body.replace(/@/g, callsign)}。`,
      speech: speakNumbers(body.replace(/@/g, spoken)).replace(/\s+/g, ''),
    })),
  };
}

export const TRAFFIC_SCRIPTS: readonly TrafficScript[] = [
  script('tower', '晨星 851', ['traffic', '塔台，@，請求後推開車'], ['control', '@，同意後推開車']),
  script('tower', '海風 623', ['traffic', '塔台，@，請求滑行'], ['control', '@，滑行到跑道外等待']),
  script('tower', '山嵐 207', ['traffic', '塔台，@，無線電測試'], ['control', '@，聽到，信號清晰']),
  script('tower', '晨星 712', ['traffic', '塔台，@，準備好離場'], ['control', '@，在跑道外等待，稍後呼叫你']),
  script('tower', '遠帆 336', ['traffic', '塔台，@，已停妥，謝謝協助'], ['control', '@，不客氣，祝有美好的一天']),
  script('tower', '海風 158', ['traffic', '塔台，@，請求天氣報告'], ['control', '@，跑道風穩定，能見度良好']),

  script('approach', '晨星 851', ['traffic', '近場台，@，請求爬升至 9,000 呎'], ['control', '@，同意，爬升至 9,000 呎'], ['traffic', '爬升至 9,000 呎，@']),
  script('approach', '海風 623', ['traffic', '近場台，@，遭遇輕度亂流'], ['control', '@，收到，已通知其他航機']),
  script('approach', '山嵐 207', ['traffic', '近場台，@，請求下降'], ['control', '@，下降至 7,000 呎'], ['traffic', '下降至 7,000 呎，@']),
  script('approach', '遠帆 336', ['traffic', '近場台，@，保持 8,000 呎'], ['control', '@，雷達已識別，照計畫飛行']),
  script('approach', '晨星 712', ['control', '@，減速至 220 節'], ['traffic', '減速至 220 節，@']),
  script('approach', '海風 158', ['control', '@，左轉航向 180 度，間隔調整'], ['traffic', '左轉航向 180 度，@']),
  script('approach', '山嵐 419', ['traffic', '近場台，@，請求繞過前方雲系'], ['control', '@，同意偏航，完成後報告'], ['traffic', '完成後報告，@']),
  script('approach', '遠帆 502', ['control', '@，聯絡下一個管制單位，再見'], ['traffic', '再見，謝謝，@']),
];
