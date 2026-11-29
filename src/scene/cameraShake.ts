// 鏡頭震動：跑道滾行震動、接地衝擊、失速抖振、撞擊。
// 只是視覺回饋，不影響物理。以多個不同頻率的正弦波疊加產生「看起來隨機」的震動，
// 不用亂數，因此同樣的輸入每次結果相同，也方便單元測試。
// 幅度為遊戲調校值，目標是有感但不讓人頭暈；設定可整個關閉。

export interface ShakeFrame {
  dt: number;
  onGround: boolean;
  onRunway: boolean;
  /** 地速（m/s） */
  groundSpeedMs: number;
  /** 失速抖振中 */
  buffeting: boolean;
  /** 引擎輸出（0..1） */
  n1Ratio: number;
}

export interface ShakeOffset {
  /** 俯仰、偏航、滾轉的小角度（rad） */
  pitch: number;
  yaw: number;
  roll: number;
  /** 垂直位移（m） */
  dy: number;
}

const DEG = Math.PI / 180;
/** 鋪面滾行在 80 m/s 時的最大角度（度）【調校】 */
const RUNWAY_RUMBLE_DEG = 0.12;
/** 草地滾行相對鋪面的倍率【調校】 */
const GRASS_FACTOR = 2.5;
const BUFFET_DEG = 0.35;
/** 接地衝擊：600 fpm 時的垂直位移（m）與衰減時間常數（s）【調校】 */
const TOUCHDOWN_DY_AT_600 = 0.06;
const IMPULSE_DECAY = 0.35;

/** 滾行震動強度（0..1）：隨地速增加，離地為 0 */
export function rumbleIntensity(onGround: boolean, groundSpeedMs: number, onRunway: boolean): number {
  if (!onGround || groundSpeedMs < 0.5) return 0;
  const base = Math.min(1, groundSpeedMs / 80);
  return Math.min(1, base * (onRunway ? 1 : GRASS_FACTOR));
}

/** 接地衝擊強度（0..1）：下沉率越大越強，上限 1 */
export function touchdownImpulse(sinkRateFpm: number): number {
  return Math.min(1, Math.max(0, sinkRateFpm) / 600) ** 1.2;
}

/** 疊加三個不相干頻率的正弦波，輸出約 −1..1 */
function wobble(t: number, f: number, phase: number): number {
  return (
    0.55 * Math.sin(2 * Math.PI * f * t + phase) +
    0.3 * Math.sin(2 * Math.PI * f * 1.73 * t + phase * 2.1) +
    0.15 * Math.sin(2 * Math.PI * f * 2.91 * t + phase * 0.7)
  );
}

export class CameraShake {
  public enabled = true;
  private t = 0;
  /** 衝擊（接地、撞擊）剩餘強度與經過時間 */
  private impulse = 0;
  private impulseT = 0;
  private readonly out: ShakeOffset = { pitch: 0, yaw: 0, roll: 0, dy: 0 };

  /** 接地或撞擊時呼叫；強度 0..1，同時發生取較大者 */
  public trigger(strength: number): void {
    if (strength > this.impulse * Math.exp(-this.impulseT / IMPULSE_DECAY)) {
      this.impulse = Math.min(1.5, strength);
      this.impulseT = 0;
    }
  }

  public reset(): void {
    this.impulse = 0;
    this.impulseT = 0;
  }

  public update(f: ShakeFrame): ShakeOffset {
    this.t += f.dt;
    this.impulseT += f.dt;
    const o = this.out;
    o.pitch = o.yaw = o.roll = o.dy = 0;
    if (!this.enabled) return o;

    // 1. 滾行：頻率隨速度提高（接縫、輪胎），起飛推力時再加一點引擎震動
    const rumble = rumbleIntensity(f.onGround, f.groundSpeedMs, f.onRunway);
    const engine = f.onGround ? 0.15 * Math.max(0, f.n1Ratio - 0.6) : 0;
    const ra = (rumble + engine) * RUNWAY_RUMBLE_DEG * DEG;
    const rf = 6 + 8 * Math.min(1, f.groundSpeedMs / 80);
    o.pitch += ra * wobble(this.t, rf, 0.3);
    o.roll += ra * 0.6 * wobble(this.t, rf * 0.9, 1.7);
    o.dy += ra * 6 * wobble(this.t, rf * 1.1, 2.9);

    // 2. 失速抖振
    if (f.buffeting) {
      o.pitch += BUFFET_DEG * DEG * wobble(this.t, 7.5, 0.9);
      o.roll += BUFFET_DEG * 0.5 * DEG * wobble(this.t, 8.3, 2.2);
    }

    // 3. 衝擊：約 5 Hz 衰減振盪，先往下壓
    const k = this.impulse * Math.exp(-this.impulseT / IMPULSE_DECAY);
    if (k > 0.001) {
      const osc = Math.cos(2 * Math.PI * 5 * this.impulseT);
      o.dy += -TOUCHDOWN_DY_AT_600 * k * osc;
      o.pitch += -0.4 * DEG * k * osc;
      o.roll += 0.25 * DEG * k * wobble(this.t, 6, 0.4);
    } else {
      this.impulse = 0;
    }
    return o;
  }
}
