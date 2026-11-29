// 單次音效的合成工具：噪音爆發、音調、鐘聲。播完自動斷開節點，不需呼叫端管理。

export interface NoiseBurstOptions {
  duration: number;
  gain: number;
  filter: BiquadFilterType;
  freq: number;
  /** 結束時的濾波頻率（掃頻），省略則固定 */
  freqEnd?: number;
  q?: number;
  attack?: number;
  /** 延遲秒數 */
  delay?: number;
}

export function playNoiseBurst(ctx: AudioContext, noise: AudioBuffer, dest: AudioNode, o: NoiseBurstOptions): void {
  const t0 = ctx.currentTime + (o.delay ?? 0);
  const attack = o.attack ?? 0.004;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = o.filter;
  filter.Q.value = o.q ?? 0.8;
  filter.frequency.setValueAtTime(o.freq, t0);
  if (o.freqEnd !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + o.duration);
  }
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(o.gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + o.duration);
  src.connect(filter).connect(env).connect(dest);
  src.start(t0, Math.random() * Math.max(0, noise.duration - o.duration - 0.05));
  src.stop(t0 + o.duration + 0.05);
  src.onended = () => {
    src.disconnect();
    filter.disconnect();
    env.disconnect();
  };
}

export interface ToneOptions {
  type: OscillatorType;
  freq: number;
  freqEnd?: number;
  duration: number;
  gain: number;
  attack?: number;
  delay?: number;
}

export function playTone(ctx: AudioContext, dest: AudioNode, o: ToneOptions): void {
  const t0 = ctx.currentTime + (o.delay ?? 0);
  const attack = o.attack ?? 0.005;
  const osc = ctx.createOscillator();
  osc.type = o.type;
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(10, o.freqEnd), t0 + o.duration);
  }
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(o.gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + o.duration);
  osc.connect(env).connect(dest);
  osc.start(t0);
  osc.stop(t0 + o.duration + 0.05);
  osc.onended = () => {
    osc.disconnect();
    env.disconnect();
  };
}

/** 鐘聲：基頻加兩個非整數倍泛音，指數衰減（座艙提示音用） */
export function playChime(ctx: AudioContext, dest: AudioNode, freq: number, gain: number, delay = 0, duration = 0.9): void {
  const partials: readonly [number, number][] = [
    [1, 1],
    [2.76, 0.35],
    [5.4, 0.12],
  ];
  for (const [ratio, weight] of partials) {
    playTone(ctx, dest, {
      type: 'sine',
      freq: freq * ratio,
      duration: duration / Math.sqrt(ratio),
      gain: gain * weight,
      attack: 0.003,
      delay,
    });
  }
}
