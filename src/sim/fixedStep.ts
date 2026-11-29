// 固定步長累加器（Gaffer on Games「Fix Your Timestep!」做法）。
// 畫面幀長度不固定，物理一律以固定步長推進；剩餘不足一步的時間留到下一幀，並提供畫面內插比例。
// 抽成純邏輯是為了讓遊戲主迴圈與單元測試走同一套程式，驗證 30／60／120 fps 下軌跡一致。

/** 浮點容差：避免 1/30 − 4 × 1/120 這類誤差讓某幀少跑一步、下一幀多跑一步 */
const STEP_EPSILON = 1e-6;

export class FixedStepAccumulator {
  private accumulator = 0;

  constructor(
    public readonly step: number,
    /** 單幀最多步數；超過時丟棄剩餘時間，避免分頁切回後「死亡螺旋」 */
    public readonly maxSteps = 40,
  ) {}

  /**
   * 累加本幀時間並逐步呼叫 `stepFn`，回傳本幀實際執行的步數。
   * `stepFn` 回傳 false 時提前停止（例如墜毀後不必再算）。
   */
  public run(frameDt: number, stepFn: () => boolean | void): number {
    this.accumulator += Math.max(0, frameDt);
    let steps = 0;
    while (this.accumulator >= this.step * (1 - STEP_EPSILON) && steps < this.maxSteps) {
      this.accumulator -= this.step;
      steps++;
      if (stepFn() === false) break;
    }
    if (steps >= this.maxSteps) this.accumulator = 0;
    return steps;
  }

  /** 畫面內插比例（0..1）：剩餘時間占一步的比例 */
  public get alpha(): number {
    return Math.min(1, Math.max(0, this.accumulator / this.step));
  }

  public reset(): void {
    this.accumulator = 0;
  }
}
