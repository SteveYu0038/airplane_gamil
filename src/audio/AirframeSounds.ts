import { rollingGain, runwaySeamHz, smoothstep, touchdownIntensity, windCenterHz, windGain } from './audioMath';
import { rampTo, type AudioMixer } from './AudioMixer';
import { playNoiseBurst, playTone } from './synth';

// 機體與地面音效（程式合成，送往「機體與環境」音軌）：
// 持續音：風切、跑道滾行（含接縫咚咚聲）、煞車、起落架與襟翼馬達、失速抖振。
// 單次音：接地、起落架收放到位、機尾觸地、撞擊、墜海。

export interface AirframeFrame {
  airspeedKnots: number;
  groundSpeedMs: number;
  onGround: boolean;
  isBraking: boolean;
  gearProgress: number;
  isStalling: boolean;
  dt: number;
}

/** 每段襟翼收放的馬達聲長度（秒）：遊戲設定值，非實機數據 */
const FLAP_MOTOR_SECONDS = 3.5;

export class AirframeSounds {
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private rollGain: GainNode | null = null;
  private seamLfo: OscillatorNode | null = null;
  private seamDepth: GainNode | null = null;
  private brakeGain: GainNode | null = null;
  private motorOsc: OscillatorNode | null = null;
  private motorGain: GainNode | null = null;
  private buffetGain: GainNode | null = null;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private prevGearProgress: number | null = null;
  private flapMotorRemaining = 0;

  constructor(private readonly mixer: AudioMixer) {
    const ctx = mixer.ctx;
    const dest = mixer.bus('environment');
    if (!ctx || !dest) return;

    // 風切：帶通噪音，中心頻率隨空速升高
    const windSrc = mixer.loopNoise('pink');
    if (windSrc) {
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.Q.value = 0.6;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      windSrc.connect(this.windFilter).connect(this.windGain).connect(dest);
      this.sources.push(windSrc);
    }

    // 跑道滾行：低通噪音，再由低頻振盪器調變出接縫咚咚聲
    const rollSrc = mixer.loopNoise();
    if (rollSrc) {
      const rollFilter = ctx.createBiquadFilter();
      rollFilter.type = 'lowpass';
      rollFilter.frequency.value = 180;
      rollFilter.Q.value = 1.2;
      const seamVca = ctx.createGain();
      seamVca.gain.value = 1;
      this.seamLfo = ctx.createOscillator();
      this.seamLfo.type = 'square';
      this.seamLfo.frequency.value = 1;
      this.seamDepth = ctx.createGain();
      this.seamDepth.gain.value = 0;
      this.seamLfo.connect(this.seamDepth).connect(seamVca.gain);
      this.seamLfo.start();
      this.rollGain = ctx.createGain();
      this.rollGain.gain.value = 0;
      rollSrc.connect(rollFilter).connect(seamVca).connect(this.rollGain).connect(dest);
      this.sources.push(rollSrc, this.seamLfo);
    }

    // 煞車：高通噪音（輪胎與煞車片摩擦）
    const brakeSrc = mixer.loopNoise();
    if (brakeSrc) {
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'bandpass';
      brakeFilter.frequency.value = 2600;
      brakeFilter.Q.value = 1.5;
      this.brakeGain = ctx.createGain();
      this.brakeGain.gain.value = 0;
      brakeSrc.connect(brakeFilter).connect(this.brakeGain).connect(dest);
      this.sources.push(brakeSrc);
    }

    // 液壓馬達（起落架、襟翼共用）：鋸齒波經低通
    this.motorOsc = ctx.createOscillator();
    this.motorOsc.type = 'sawtooth';
    this.motorOsc.frequency.value = 118;
    const motorFilter = ctx.createBiquadFilter();
    motorFilter.type = 'lowpass';
    motorFilter.frequency.value = 520;
    this.motorGain = ctx.createGain();
    this.motorGain.gain.value = 0;
    this.motorOsc.connect(motorFilter).connect(this.motorGain).connect(dest);
    this.motorOsc.start();
    this.sources.push(this.motorOsc);

    // 失速抖振：極低頻噪音
    const buffetSrc = mixer.loopNoise();
    if (buffetSrc) {
      const buffetFilter = ctx.createBiquadFilter();
      buffetFilter.type = 'lowpass';
      buffetFilter.frequency.value = 70;
      buffetFilter.Q.value = 4;
      this.buffetGain = ctx.createGain();
      this.buffetGain.gain.value = 0;
      buffetSrc.connect(buffetFilter).connect(this.buffetGain).connect(dest);
      this.sources.push(buffetSrc);
    }
  }

  public update(f: AirframeFrame): void {
    const ctx = this.mixer.ctx;
    if (!ctx) return;

    if (this.windGain && this.windFilter) {
      rampTo(this.windGain.gain, 0.1 * windGain(f.airspeedKnots), ctx, 0.15);
      rampTo(this.windFilter.frequency, windCenterHz(f.airspeedKnots), ctx, 0.15);
    }

    const roll = rollingGain(f.groundSpeedMs, f.onGround);
    if (this.rollGain && this.seamLfo && this.seamDepth) {
      rampTo(this.rollGain.gain, 0.32 * roll, ctx, 0.05);
      rampTo(this.seamLfo.frequency, runwaySeamHz(f.groundSpeedMs), ctx, 0.1);
      // 低速時接縫聲明顯，高速時連成一片
      rampTo(this.seamDepth.gain, 0.45 * (1 - smoothstep(25, 60, f.groundSpeedMs)), ctx, 0.1);
    }

    if (this.brakeGain) {
      const braking = f.isBraking && f.onGround ? smoothstep(2, 20, f.groundSpeedMs) : 0;
      rampTo(this.brakeGain.gain, 0.07 * braking, ctx, 0.08);
    }

    // 起落架移動中或襟翼收放中，馬達運轉
    const gearMoving =
      this.prevGearProgress !== null && Math.abs(f.gearProgress - this.prevGearProgress) > 1e-5;
    this.prevGearProgress = f.gearProgress;
    this.flapMotorRemaining = Math.max(0, this.flapMotorRemaining - f.dt);
    if (this.motorGain && this.motorOsc) {
      const level = (gearMoving ? 0.07 : 0) + (this.flapMotorRemaining > 0 ? 0.05 : 0);
      rampTo(this.motorGain.gain, level, ctx, 0.12);
      rampTo(this.motorOsc.frequency, gearMoving ? 118 : 96, ctx, 0.2);
    }

    if (this.buffetGain) {
      rampTo(this.buffetGain.gain, f.isStalling && !f.onGround ? 0.6 : 0, ctx, 0.2);
    }
  }

  /** 襟翼手柄改變：啟動襟翼馬達聲（每段固定長度） */
  public flapsMoved(steps: number): void {
    this.flapMotorRemaining = Math.max(this.flapMotorRemaining, FLAP_MOTOR_SECONDS * Math.max(1, steps));
  }

  /** 接地：低頻撞擊加輪胎摩擦，強度依下沉率 */
  public touchdown(sinkRateFpm: number, onRunway: boolean): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('environment');
    const noise = this.mixer.noiseBuffer();
    if (!ctx || !dest || !noise) return;
    const k = touchdownIntensity(sinkRateFpm);
    playTone(ctx, dest, { type: 'sine', freq: 95, freqEnd: 38, duration: 0.25 + 0.35 * k, gain: 0.5 * k + 0.1 });
    playNoiseBurst(ctx, noise, dest, { duration: 0.18 + 0.3 * k, gain: 0.35 * k + 0.05, filter: 'lowpass', freq: 400, freqEnd: 90 });
    if (onRunway) {
      // 輪胎接觸鋪面的短促摩擦聲
      playNoiseBurst(ctx, noise, dest, { duration: 0.22, gain: 0.12 + 0.12 * k, filter: 'bandpass', freq: 1900, freqEnd: 1300, q: 2.5 });
    }
  }

  /** 起落架收放到位的機械鎖定聲 */
  public gearLocked(down: boolean): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('environment');
    const noise = this.mixer.noiseBuffer();
    if (!ctx || !dest || !noise) return;
    playNoiseBurst(ctx, noise, dest, { duration: 0.16, gain: 0.3, filter: 'lowpass', freq: down ? 260 : 340, freqEnd: 80 });
    playTone(ctx, dest, { type: 'square', freq: down ? 70 : 85, freqEnd: 50, duration: 0.12, gain: 0.08 });
  }

  /** 反推門展開或收回到位的液壓作動聲 */
  public reverserMoved(deployed: boolean): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('environment');
    const noise = this.mixer.noiseBuffer();
    if (!ctx || !dest || !noise) return;
    playNoiseBurst(ctx, noise, dest, { duration: 0.35, gain: 0.22, filter: 'lowpass', freq: deployed ? 520 : 420, freqEnd: 110, attack: 0.02 });
    playTone(ctx, dest, { type: 'square', freq: 62, freqEnd: 45, duration: 0.1, gain: 0.06, delay: 0.25 });
  }

  /** 機尾觸地刮擦聲 */
  public tailScrape(): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('environment');
    const noise = this.mixer.noiseBuffer();
    if (!ctx || !dest || !noise) return;
    playNoiseBurst(ctx, noise, dest, { duration: 0.8, gain: 0.35, filter: 'bandpass', freq: 1400, freqEnd: 600, q: 1.8, attack: 0.02 });
  }

  /** 撞擊或墜海；water 為 true 時改為水花聲 */
  public crash(water: boolean): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('environment');
    const noise = this.mixer.noiseBuffer();
    if (!ctx || !dest || !noise) return;
    if (water) {
      playNoiseBurst(ctx, noise, dest, { duration: 2.4, gain: 0.7, filter: 'bandpass', freq: 900, freqEnd: 250, q: 0.6, attack: 0.01 });
      playNoiseBurst(ctx, noise, dest, { duration: 3.2, gain: 0.35, filter: 'highpass', freq: 2500, freqEnd: 900, delay: 0.15, attack: 0.2 });
      playTone(ctx, dest, { type: 'sine', freq: 70, freqEnd: 30, duration: 1.2, gain: 0.5 });
      return;
    }
    playNoiseBurst(ctx, noise, dest, { duration: 3, gain: 0.9, filter: 'lowpass', freq: 2400, freqEnd: 120, attack: 0.005 });
    playTone(ctx, dest, { type: 'sine', freq: 60, freqEnd: 24, duration: 2.5, gain: 0.8 });
    playNoiseBurst(ctx, noise, dest, { duration: 1.6, gain: 0.3, filter: 'bandpass', freq: 3200, freqEnd: 800, q: 1.2, delay: 0.1 });
  }

  /** 重置時清掉延續狀態（馬達、起落架進度） */
  public reset(): void {
    this.prevGearProgress = null;
    this.flapMotorRemaining = 0;
  }

  public dispose(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // 已停止
      }
      s.disconnect();
    }
    this.sources.length = 0;
  }
}
