// 自動報高（無線電高度）：下降穿越門檻時報出高度，20 呎提醒收油門。
// 門檻參考空中巴士系列常見的自動報高設定（1000、500、400、300、200、100、50、40、30、20、10 ft，
// 實際項目可由航空公司選配，需以 FCOM 驗證）。依使用者決定以中文一般念法朗讀。

export interface CalloutDef {
  feet: number;
  text: string;
}

export const ALTITUDE_CALLOUTS: readonly CalloutDef[] = [
  { feet: 1000, text: '一千' },
  { feet: 500, text: '五百' },
  { feet: 400, text: '四百' },
  { feet: 300, text: '三百' },
  { feet: 200, text: '兩百' },
  { feet: 100, text: '一百' },
  { feet: 50, text: '五十' },
  { feet: 40, text: '四十' },
  { feet: 30, text: '三十' },
  { feet: 20, text: '二十' },
  { feet: 10, text: '十' },
];

/** 報高在 HUD 上的顯示文字（H3 語音同步）：高度報數字，收油門顯示 RETARD */
export function calloutHudText(text: string): string {
  if (text === '收油門') return 'RETARD';
  const c = ALTITUDE_CALLOUTS.find((d) => d.text === text);
  return c ? String(c.feet) : text;
}

/** 收油門提醒高度（呎） */
export const RETARD_FEET = 20;

/**
 * 報高狀態機：只在「起落架放下且下降中」時報；爬升回 1,100 ft 以上（重飛）後重新啟用。
 */
export class CalloutTracker {
  private armed = new Set<number>(ALTITUDE_CALLOUTS.map((c) => c.feet));
  private retardArmed = true;
  private prevAgl: number | null = null;

  public reset(): void {
    this.armed = new Set(ALTITUDE_CALLOUTS.map((c) => c.feet));
    this.retardArmed = true;
    this.prevAgl = null;
  }

  /**
   * @returns 本次要報出的文字（依高度由高到低）
   */
  public update(aglFeet: number, verticalSpeedFpm: number, gearDown: boolean, onGround: boolean, throttlePct: number): string[] {
    const out: string[] = [];
    const prev = this.prevAgl;
    this.prevAgl = aglFeet;
    if (onGround) return out;
    // 重飛或起飛後爬高：重新武裝
    if (aglFeet > 1100) {
      if (this.armed.size < ALTITUDE_CALLOUTS.length || !this.retardArmed) this.reset();
      this.prevAgl = aglFeet;
      return out;
    }
    if (prev === null || !gearDown || verticalSpeedFpm > -100) return out;
    for (const c of ALTITUDE_CALLOUTS) {
      if (this.armed.has(c.feet) && prev > c.feet && aglFeet <= c.feet) {
        this.armed.delete(c.feet);
        // 20 呎時若油門未收，改報「收油門」
        if (c.feet === RETARD_FEET && this.retardArmed && throttlePct > 5) {
          this.retardArmed = false;
          out.push('收油門');
        } else {
          out.push(c.text);
        }
      }
    }
    // 一幀跨越多個門檻（低幀率）時只報最低的，避免連珠炮
    return out.length > 1 ? [out[out.length - 1]] : out;
  }
}
