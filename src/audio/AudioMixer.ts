import { AUDIO_BUSES, busGain, cabinCutoffHz, DEFAULT_AUDIO_VOLUMES, type AudioBus, type AudioVolumes } from './audioMath';

// 混音器：建立 AudioContext 與 7 個音軌。
// 訊號路徑：引擎、機體與環境 → 座艙隔音濾波 → 總音軌；警示、介面、音樂、無線電 → 總音軌；總音軌 → 限幅器 → 喇叭。
// 瀏覽器不支援或被封鎖時狀態為 unavailable，所有呼叫安全略過，遊戲照常進行。

export type AudioStatus = 'idle' | 'running' | 'suspended' | 'unavailable';

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext ??
    null
  );
}

/** 參數平滑過渡時間常數（秒） */
const RAMP = 0.06;

export class AudioMixer {
  private context: AudioContext | null = null;
  private readonly buses = new Map<AudioBus, GainNode>();
  private cabinFilter: BiquadFilterNode | null = null;
  private noise: AudioBuffer | null = null;
  private volumes: AudioVolumes = { ...DEFAULT_AUDIO_VOLUMES };
  private muted = false;
  private status: AudioStatus = 'idle';

  /** 狀態變更通知（供介面與測試讀取） */
  public onStatusChange: ((status: AudioStatus) => void) | null = null;

  public get ctx(): AudioContext | null {
    return this.context;
  }

  public getStatus(): AudioStatus {
    return this.status;
  }

  /**
   * 第一次使用者操作（按鍵、點擊）時呼叫：建立或恢復 AudioContext。
   * 回傳 true 表示本次新建立了音訊圖，呼叫端應建立各音源。
   */
  public unlock(): boolean {
    if (this.status === 'unavailable') return false;
    if (this.context) {
      if (this.context.state === 'suspended') {
        void this.context.resume().then(() => this.refreshStatus(), () => this.refreshStatus());
      }
      return false;
    }
    const Ctor = getAudioContextCtor();
    if (!Ctor) {
      this.setStatus('unavailable');
      return false;
    }
    try {
      const ctx = new Ctor();
      this.context = ctx;
      this.buildGraph(ctx);
      ctx.onstatechange = () => this.refreshStatus();
      if (ctx.state === 'suspended') {
        void ctx.resume().then(() => this.refreshStatus(), () => this.refreshStatus());
      }
      this.refreshStatus();
      return true;
    } catch (err) {
      console.warn('[音訊] 無法建立 AudioContext，遊戲將以無聲模式進行', err);
      this.context = null;
      this.setStatus('unavailable');
      return false;
    }
  }

  private buildGraph(ctx: AudioContext): void {
    // 限幅器避免多個音效疊加時爆音
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    limiter.connect(ctx.destination);

    for (const bus of AUDIO_BUSES) {
      const gain = ctx.createGain();
      gain.gain.value = busGain(this.volumes, bus, this.muted);
      this.buses.set(bus, gain);
    }
    const master = this.buses.get('master')!;
    master.connect(limiter);

    const cabin = ctx.createBiquadFilter();
    cabin.type = 'lowpass';
    cabin.frequency.value = cabinCutoffHz(false);
    cabin.Q.value = 0.5;
    cabin.connect(master);
    this.cabinFilter = cabin;

    this.buses.get('engine')!.connect(cabin);
    this.buses.get('environment')!.connect(cabin);
    for (const bus of ['warning', 'ui', 'music', 'radio'] as const) {
      this.buses.get(bus)!.connect(master);
    }
  }

  /** 取得音軌輸入節點；尚未啟用時回傳 null */
  public bus(bus: Exclude<AudioBus, 'master'>): AudioNode | null {
    return this.context ? this.buses.get(bus) ?? null : null;
  }

  public setVolumes(volumes: AudioVolumes): void {
    this.volumes = { ...volumes };
    this.applyGains();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGains();
  }

  /** 座艙視角：引擎與機外聲音經低通濾波，模擬座艙隔音 */
  public setCabin(isCockpit: boolean): void {
    if (!this.context || !this.cabinFilter) return;
    this.cabinFilter.frequency.setTargetAtTime(cabinCutoffHz(isCockpit), this.context.currentTime, 0.12);
  }

  /** 共用的 2 秒白噪音緩衝（各音源以不同起點播放以避免相位重疊） */
  public noiseBuffer(): AudioBuffer | null {
    const ctx = this.context;
    if (!ctx) return null;
    if (!this.noise) {
      const length = Math.floor(ctx.sampleRate * 2);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buffer;
    }
    return this.noise;
  }

  /** 建立循環播放的噪音來源（已開始播放） */
  public loopNoise(): AudioBufferSourceNode | null {
    const ctx = this.context;
    const buffer = this.noiseBuffer();
    if (!ctx || !buffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.start(0, Math.random() * buffer.duration);
    return src;
  }

  private applyGains(): void {
    const ctx = this.context;
    if (!ctx) return;
    for (const bus of AUDIO_BUSES) {
      this.buses.get(bus)?.gain.setTargetAtTime(busGain(this.volumes, bus, this.muted), ctx.currentTime, RAMP);
    }
  }

  private refreshStatus(): void {
    const ctx = this.context;
    if (!ctx) return;
    this.setStatus(ctx.state === 'running' ? 'running' : 'suspended');
  }

  private setStatus(status: AudioStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.onStatusChange?.(status);
  }

  public dispose(): void {
    if (this.context) {
      this.context.onstatechange = null;
      void this.context.close().catch(() => {});
    }
    this.context = null;
    this.buses.clear();
    this.cabinFilter = null;
    this.noise = null;
  }
}

/** 平滑設定參數（避免爆音） */
export function rampTo(param: AudioParam, value: number, ctx: AudioContext, timeConstant = RAMP): void {
  param.setTargetAtTime(value, ctx.currentTime, timeConstant);
}
