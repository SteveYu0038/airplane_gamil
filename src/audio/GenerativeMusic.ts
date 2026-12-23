import { midiToHz, MUSIC_CHORDS } from './audioMath';
import { rampTo, type AudioMixer } from './AudioMixer';

// 備援背景音樂：曲目檔無法載入時（例如離線）改用程式即時生成的環境音樂。
// 四個和弦循環，每個和弦 9 秒，柔和襯底音色加回音；音量由「背景音樂」音軌控制，引擎大聲時自動壓低。

const CHORD_SECONDS = 9;
const FADE_SECONDS = 3;

export class GenerativeMusic {
  private readonly out: GainNode | null = null;
  private readonly duck: GainNode | null = null;
  private readonly tone: BiquadFilterNode | null = null;
  private nextChordTime = 0;
  private chordIndex = 0;
  private enabled = false;

  constructor(private readonly mixer: AudioMixer, output?: AudioNode) {
    const ctx = mixer.ctx;
    const dest = output ?? mixer.bus('music');
    if (!ctx || !dest) return;

    this.duck = ctx.createGain();
    this.duck.gain.value = 1;
    this.duck.connect(dest);

    // 簡單回音：延遲 0.42 秒、回授 0.35，營造空間感
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.42;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.35;
    const wet = ctx.createGain();
    wet.gain.value = 0.3;
    delay.connect(feedback).connect(delay);
    delay.connect(wet).connect(this.duck);

    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 1400;
    this.tone.connect(this.duck);
    this.tone.connect(delay);

    this.out = ctx.createGain();
    this.out.gain.value = 0.22;
    this.out.connect(this.tone);
  }

  /** 音樂音量為 0 時不排程新和弦，省下運算 */
  public setEnabled(enabled: boolean): void {
    const ctx = this.mixer.ctx;
    if (enabled && !this.enabled && ctx) this.nextChordTime = ctx.currentTime + 0.5;
    this.enabled = enabled;
  }

  /** @param duckFactor 1 = 不壓低，越小越安靜 */
  public update(duckFactor: number): void {
    const ctx = this.mixer.ctx;
    if (!ctx || !this.out || !this.duck) return;
    rampTo(this.duck.gain, duckFactor, ctx, 0.8);
    if (!this.enabled) return;
    if (this.nextChordTime < ctx.currentTime) this.nextChordTime = ctx.currentTime + 0.05;
    if (this.nextChordTime - ctx.currentTime < 1) {
      this.playChord(ctx, this.out, MUSIC_CHORDS[this.chordIndex], this.nextChordTime);
      this.chordIndex = (this.chordIndex + 1) % MUSIC_CHORDS.length;
      this.nextChordTime += CHORD_SECONDS;
    }
  }

  private playChord(ctx: AudioContext, dest: AudioNode, notes: readonly number[], start: number): void {
    // 和弦長度略長於間隔，前後交疊淡入淡出
    const end = start + CHORD_SECONDS + FADE_SECONDS;
    notes.forEach((midi, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.value = midiToHz(midi);
      osc.detune.value = (i % 2 === 0 ? 1 : -1) * 3;
      const env = ctx.createGain();
      const peak = i === 0 ? 0.32 : 0.16;
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(peak, start + FADE_SECONDS);
      env.gain.setValueAtTime(peak, end - FADE_SECONDS);
      env.gain.linearRampToValueAtTime(0, end);
      osc.connect(env).connect(dest);
      osc.start(start);
      osc.stop(end + 0.05);
      osc.onended = () => {
        osc.disconnect();
        env.disconnect();
      };
    });
  }

  public dispose(): void {
    this.enabled = false;
    this.out?.disconnect();
    this.tone?.disconnect();
    this.duck?.disconnect();
  }
}
