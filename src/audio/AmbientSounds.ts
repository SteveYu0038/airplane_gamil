import { ambientZoneWeights, type SoundZone } from './audioMath';
import { rampTo, type AudioMixer } from './AudioMixer';

// 環境音（程式合成，送往「機體與環境」音軌）：依世界資料的環境音區域（sound_zones，遊戲端唯讀）淡入淡出。
// 目前區域類型：airport（機場地面的寬頻低鳴）、city（城市車流的低頻起伏）。

interface AmbientLayer {
  gain: GainNode;
  level: number;
}

export class AmbientSounds {
  private readonly layers = new Map<string, AmbientLayer>();
  private readonly sources: AudioScheduledSourceNode[] = [];
  private zones: readonly SoundZone[] = [];

  constructor(private readonly mixer: AudioMixer) {
    const ctx = mixer.ctx;
    const dest = mixer.bus('environment');
    if (!ctx || !dest) return;

    // 機場：寬頻低鳴
    const airportSrc = mixer.loopNoise();
    if (airportSrc) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 650;
      const g = ctx.createGain();
      g.gain.value = 0;
      airportSrc.connect(f).connect(g).connect(dest);
      this.sources.push(airportSrc);
      this.layers.set('airport', { gain: g, level: 0.07 });
    }

    // 城市：低頻車流聲，以慢速振盪器做起伏
    const citySrc = mixer.loopNoise();
    if (citySrc) {
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 280;
      f.Q.value = 0.5;
      const swell = ctx.createGain();
      swell.gain.value = 0.8;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const depth = ctx.createGain();
      depth.gain.value = 0.25;
      lfo.connect(depth).connect(swell.gain);
      lfo.start();
      const g = ctx.createGain();
      g.gain.value = 0;
      citySrc.connect(f).connect(swell).connect(g).connect(dest);
      this.sources.push(citySrc, lfo);
      this.layers.set('city', { gain: g, level: 0.08 });
    }
  }

  /** 設定環境音區域（來自 world_layout；未提供時沒有環境音） */
  public setZones(zones: readonly SoundZone[]): void {
    this.zones = zones;
  }

  public update(x: number, z: number, aglMeters: number): void {
    const ctx = this.mixer.ctx;
    if (!ctx || this.layers.size === 0) return;
    const weights = ambientZoneWeights(this.zones, x, z, aglMeters);
    for (const [type, layer] of this.layers) {
      rampTo(layer.gain.gain, layer.level * (weights[type] ?? 0), ctx, 0.8);
    }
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
    this.layers.clear();
  }
}
