import { rampTo, type AudioMixer } from './AudioMixer';
import { GenerativeMusic } from './GenerativeMusic';
import {
  GAP_SECONDS,
  MUSIC_TRACKS,
  nextTrack,
  shouldSwitch,
  SWITCH_GAP_SECONDS,
  type MusicMood,
  type MusicTrackId,
  type StingerId,
} from './musicDirector';

// 背景音樂播放器：聲音啟用且音樂音量大於 0 時才下載，一次只保留一首解碼後的曲子（約 45 MB 記憶體）。
// 曲子載入失敗時退回 GenerativeMusic 即時合成；換曲判斷在 musicDirector.ts。
// 以自己的計時器推進，遊戲暫停或每幀更新停止時音樂照常播放。

const TICK_MS = 500;
const FADE_OUT_SECONDS = 4;
/** 播放短曲時背景音樂的壓低倍率（約 -14 dB） */
const STINGER_DUCK = 0.2;

export type MusicLoader = (file: string) => Promise<ArrayBuffer>;

const fetchFile: MusicLoader = async (file) => {
  const base = import.meta.env?.BASE_URL ?? '/';
  // 低優先序：不與場景資源搶頻寬
  const res = await fetch(`${base}${file}`, { priority: 'low' } as RequestInit);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
};

interface Playing {
  id: MusicTrackId;
  mood: MusicMood;
  source: AudioBufferSourceNode;
  gain: GainNode;
  startedAt: number;
  duration: number;
}

export class MusicPlayer {
  private readonly duck: GainNode | null = null;
  private readonly trackDuck: GainNode | null = null;
  private fallback: GenerativeMusic | null = null;
  private readonly failed = new Set<string>();
  private readonly stingers = new Map<StingerId, AudioBuffer>();
  private stingersRequested = false;
  private playing: Playing | null = null;
  private loading = false;
  private last: MusicTrackId | null = null;
  private mood: MusicMood = 'ground';
  private moodSince = 0;
  private nextStartAt = 0;
  private stinger: { id: StingerId; source: AudioBufferSourceNode; gain: GainNode; until: number } | null = null;
  private duckFactor = 1;
  private enabled = false;
  private disposed = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly mixer: AudioMixer,
    private readonly load: MusicLoader = fetchFile,
  ) {
    const ctx = mixer.ctx;
    const dest = mixer.bus('music');
    if (!ctx || !dest) return;
    this.duck = ctx.createGain();
    this.duck.connect(dest);
    this.trackDuck = ctx.createGain();
    this.trackDuck.connect(this.duck);
  }

  /** 音樂音量為 0 時停止播放，也不下載 */
  public setEnabled(enabled: boolean): void {
    const ctx = this.mixer.ctx;
    if (!ctx || !this.duck || enabled === this.enabled || this.disposed) return;
    this.enabled = enabled;
    this.fallback?.setEnabled(enabled);
    if (enabled) {
      this.nextStartAt = ctx.currentTime + 1;
      this.timer = setInterval(() => this.tick(), TICK_MS);
    } else {
      if (this.timer !== null) clearInterval(this.timer);
      this.timer = null;
      this.fadeOut(1);
    }
  }

  public setMood(mood: MusicMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    this.moodSince = this.mixer.ctx?.currentTime ?? 0;
  }

  /** @param factor 1 = 不壓低，越小越安靜（引擎大聲時） */
  public setDuck(factor: number): void {
    if (Math.abs(factor - this.duckFactor) < 0.005) return;
    this.duckFactor = factor;
    const ctx = this.mixer.ctx;
    if (ctx && this.duck) rampTo(this.duck.gain, factor, ctx, 0.8);
  }

  /** 播放短曲（任務完成、順利落地）；尚未載入或音樂關閉時回傳 false，由呼叫端改用提示音 */
  public playStinger(id: StingerId): boolean {
    const ctx = this.mixer.ctx;
    const buffer = this.stingers.get(id);
    if (!ctx || !this.duck || !this.trackDuck || !buffer || !this.enabled) return false;
    const now = ctx.currentTime;
    const current = this.stinger;
    if (current && now < current.until) {
      // 落地與任務完成常接連發生：短曲不疊加，任務完成可取代落地
      if (current.id === id || id === 'landing') return true;
      current.gain.gain.setTargetAtTime(0, now, 0.12);
      current.source.stop(now + 0.8);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    source.connect(gain).connect(this.duck);
    source.start();
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
    };
    const until = now + buffer.duration;
    this.stinger = { id, source, gain, until };
    this.trackDuck.gain.cancelScheduledValues(now);
    this.trackDuck.gain.setTargetAtTime(STINGER_DUCK, now, 0.15);
    this.trackDuck.gain.setTargetAtTime(1, until - 0.8, 0.8);
    this.nextStartAt = Math.max(this.nextStartAt, until + 1);
    return true;
  }

  /** 墜毀時淡出，停頓後再繼續 */
  public interrupt(gapSeconds: number): void {
    const ctx = this.mixer.ctx;
    if (!ctx) return;
    this.fadeOut(1.5);
    this.nextStartAt = Math.max(this.nextStartAt, ctx.currentTime + gapSeconds);
  }

  /** 目前播放的曲目（供介面與測試讀取） */
  public getNowPlaying(): MusicTrackId | 'generative' | null {
    return this.playing?.id ?? (this.fallback ? 'generative' : null);
  }

  private tick(): void {
    const ctx = this.mixer.ctx;
    if (!ctx || !this.enabled || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (this.fallback) {
      this.fallback.update(1);
      return;
    }
    const p = this.playing;
    if (p) {
      const elapsedSec = now - p.startedAt;
      if (
        shouldSwitch({
          playingFor: p.mood,
          mood: this.mood,
          moodAgeSec: now - this.moodSince,
          elapsedSec,
          remainingSec: p.duration - elapsedSec,
        })
      ) {
        this.fadeOut(FADE_OUT_SECONDS);
        this.nextStartAt = now + FADE_OUT_SECONDS + SWITCH_GAP_SECONDS;
      }
      return;
    }
    if (!this.loading && now >= this.nextStartAt) void this.startNext(ctx);
  }

  private async startNext(ctx: AudioContext): Promise<void> {
    const mood = this.mood;
    const id = nextTrack(mood, this.last, this.failed);
    if (!id) {
      this.useFallback();
      return;
    }
    this.loading = true;
    try {
      const buffer = await this.decode(ctx, MUSIC_TRACKS[id].file);
      // 下載期間可能已靜音或離開遊戲
      if (!this.enabled || this.disposed || !this.trackDuck) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      source.connect(gain).connect(this.trackDuck);
      // 下載期間若發生墜毀或播放短曲，等停頓結束再開始
      const startAt = Math.max(ctx.currentTime, this.nextStartAt);
      const playing: Playing = { id, mood, source, gain, startedAt: startAt, duration: buffer.duration };
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (this.playing !== playing) return;
        this.playing = null;
        this.nextStartAt = Math.max(this.nextStartAt, ctx.currentTime + GAP_SECONDS);
      };
      source.start(startAt);
      this.playing = playing;
      this.last = id;
      void this.loadStingers(ctx);
    } catch (err) {
      if (this.disposed) return;
      console.info(`[音訊] 背景音樂「${MUSIC_TRACKS[id].title}」無法載入，改用其他曲目或即時合成`, err);
      this.failed.add(id);
    } finally {
      this.loading = false;
    }
  }

  private async loadStingers(ctx: AudioContext): Promise<void> {
    if (this.stingersRequested) return;
    this.stingersRequested = true;
    for (const id of ['complete', 'landing'] as const) {
      try {
        this.stingers.set(id, await this.decode(ctx, MUSIC_TRACKS[id].file));
      } catch {
        // 沒有短曲時改用提示音，不影響遊戲
      }
    }
  }

  private async decode(ctx: AudioContext, file: string): Promise<AudioBuffer> {
    return ctx.decodeAudioData(await this.load(file));
  }

  private useFallback(): void {
    if (this.fallback) return;
    this.fallback = new GenerativeMusic(this.mixer, this.trackDuck ?? undefined);
    this.fallback.setEnabled(this.enabled);
  }

  private fadeOut(seconds: number): void {
    const ctx = this.mixer.ctx;
    const p = this.playing;
    if (!ctx || !p) return;
    this.playing = null;
    p.gain.gain.setValueAtTime(1, ctx.currentTime);
    p.gain.gain.linearRampToValueAtTime(0, ctx.currentTime + seconds);
    p.source.stop(ctx.currentTime + seconds + 0.05);
  }

  public dispose(): void {
    this.disposed = true;
    this.enabled = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.playing?.source.stop();
    this.playing = null;
    this.stinger?.source.stop();
    this.stinger = null;
    this.fallback?.dispose();
    this.fallback = null;
    this.stingers.clear();
    this.trackDuck?.disconnect();
    this.duck?.disconnect();
  }
}
