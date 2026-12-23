// 效能監控：記錄每幀耗時與物理耗時，計算平均幀率與第 95 百分位幀時間。
// 統計邏輯不依賴瀏覽器，可單元測試；繪製統計（draw calls、三角面）由 FlightEngine 補上。

export interface PerfStats {
  /** 平均幀率（fps） */
  fps: number;
  /** 平均幀時間（ms） */
  frameMsAvg: number;
  /** 第 95 百分位幀時間（ms），反映卡頓 */
  frameMsP95: number;
  /** 每幀物理運算平均耗時（ms） */
  physicsMsAvg: number;
  /** 每幀平均物理步數 */
  physicsStepsAvg: number;
  /** 取樣幀數 */
  samples: number;
}

export interface RenderStats {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
}

/** V4 植被：近景 3D 樹與遠景面片的實例數（含配置區塊中的空位） */
export interface VegetationPerf {
  nearTrees: number;
  farTrees: number;
}

export type FullPerfStats = PerfStats &
  RenderStats & {
    softwareGl: boolean;
    vegetation?: VegetationPerf;
    /** 房屋（主要城市與市郊）：細模棟數與已產生的總棟數 */
    suburbs?: { near: number; total: number };
    /** 目前繪製像素比與 S3 動態解析度倍率 */
    pixelRatio?: number;
    renderScale?: number;
  };

/** 第 p 百分位數（最近排名法）；空陣列回傳 0 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

export class PerfMonitor {
  private readonly frameMs: number[];
  private readonly physicsMs: number[];
  private readonly physicsSteps: number[];
  private index = 0;
  private count = 0;

  /** @param capacity 保留最近幾幀（預設 240 幀，約 4 秒 @60 fps） */
  constructor(private readonly capacity = 240) {
    this.frameMs = new Array<number>(capacity).fill(0);
    this.physicsMs = new Array<number>(capacity).fill(0);
    this.physicsSteps = new Array<number>(capacity).fill(0);
  }

  public record(frameMs: number, physicsMs: number, physicsSteps: number): void {
    this.frameMs[this.index] = frameMs;
    this.physicsMs[this.index] = physicsMs;
    this.physicsSteps[this.index] = physicsSteps;
    this.index = (this.index + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
  }

  public reset(): void {
    this.index = 0;
    this.count = 0;
  }

  public stats(): PerfStats {
    const n = this.count;
    if (n === 0) {
      return { fps: 0, frameMsAvg: 0, frameMsP95: 0, physicsMsAvg: 0, physicsStepsAvg: 0, samples: 0 };
    }
    const frames = this.frameMs.slice(0, n);
    const sum = (arr: readonly number[]) => arr.slice(0, n).reduce((a, b) => a + b, 0);
    const frameMsAvg = sum(this.frameMs) / n;
    return {
      fps: frameMsAvg > 0 ? 1000 / frameMsAvg : 0,
      frameMsAvg,
      frameMsP95: percentile(frames, 95),
      physicsMsAvg: sum(this.physicsMs) / n,
      physicsStepsAvg: sum(this.physicsSteps) / n,
      samples: n,
    };
  }
}
