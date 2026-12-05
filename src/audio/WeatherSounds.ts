import { rampTo, type AudioMixer } from './AudioMixer';

// 天候音效（程式合成，送往「機體與環境」音軌，經座艙隔音濾波）：
// - 雨聲：白噪音經帶通濾波的沙沙聲，音量隨降雨強度與空速（雨打機身）增加。
// - 雷聲：依閃電距離延遲（聲速約 343 m/s）播放；近雷有清脆的爆裂聲，遠雷只剩低頻隆隆聲。
// 全部即時合成，不需下載音檔。

/** 聲速（m/s，約 20 °C 乾空氣） */
export const SPEED_OF_SOUND_MS = 343;

/** 雷聲延遲（s） */
export function thunderDelaySeconds(distanceM: number): number {
  return Math.max(0, distanceM) / SPEED_OF_SOUND_MS;
}

/** 雷聲音量（0..1）：距離越遠越小（遊戲調校的平滑衰減） */
export function thunderGain(distanceM: number): number {
  return Math.min(1, 1800 / Math.max(600, distanceM)) * 0.55;
}

/** 雷聲低通截止頻率（Hz）：遠雷高頻被吸收，只剩低頻 */
export function thunderCutoffHz(distanceM: number): number {
  return Math.max(110, Math.min(1400, 2400 * Math.exp(-distanceM / 2500)));
}

/** 雨聲音量：降雨強度為主，空速越快雨打機身越響（0..1 輸入） */
export function rainGain(rain: number, airspeedKt: number): number {
  const r = Math.min(1, Math.max(0, rain));
  return r * (0.08 + 0.06 * Math.min(1, Math.max(0, airspeedKt) / 250));
}

export class WeatherSounds {
  private rainGainNode: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private readonly sources: AudioScheduledSourceNode[] = [];

  constructor(private readonly mixer: AudioMixer) {
    const ctx = mixer.ctx;
    const dest = mixer.bus('environment');
    if (!ctx || !dest) return;
    const src = mixer.loopNoise();
    if (!src) return;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700;
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.value = 5200;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(hp).connect(bp).connect(g).connect(dest);
    this.sources.push(src);
    this.rainGainNode = g;
    this.rainFilter = bp;
  }

  /** 每幀更新雨聲 */
  public update(rain: number, airspeedKt: number): void {
    const ctx = this.mixer.ctx;
    if (!ctx || !this.rainGainNode || !this.rainFilter) return;
    rampTo(this.rainGainNode.gain, rainGain(rain, airspeedKt), ctx, 0.6);
    rampTo(this.rainFilter.frequency, 3800 + 2600 * Math.min(1, airspeedKt / 250), ctx, 0.6);
  }

  /** 排程一次雷聲（閃電發生當下呼叫，內部依距離延遲） */
  public thunder(distanceM: number): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('environment');
    const buffer = this.mixer.noiseBuffer();
    if (!ctx || !dest || !buffer) return;
    const t0 = ctx.currentTime + thunderDelaySeconds(distanceM);
    const peak = thunderGain(distanceM);
    const duration = 2.5 + Math.min(4, distanceM / 2500);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = thunderCutoffHz(distanceM);
    lp.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    // 近雷：先有一聲清脆爆裂，再接隆隆聲
    const crack = distanceM < 3000 ? 1 : 0.35;
    g.gain.linearRampToValueAtTime(peak * crack, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(Math.max(1e-4, peak * 0.45), t0 + 0.4);
    // 隆隆聲的起伏
    let t = t0 + 0.4;
    while (t < t0 + duration - 0.5) {
      const step = 0.25 + Math.random() * 0.45;
      t += step;
      g.gain.linearRampToValueAtTime(peak * (0.2 + Math.random() * 0.4), t);
    }
    g.gain.exponentialRampToValueAtTime(1e-4, t0 + duration);
    src.connect(lp).connect(g).connect(dest);
    src.start(t0, Math.random() * buffer.duration);
    src.stop(t0 + duration + 0.1);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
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
    this.rainGainNode = null;
    this.rainFilter = null;
  }
}
