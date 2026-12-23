import {
  AUDIO_BUSES,
  busGain,
  cabinCutoffHz,
  cabinGain,
  dbToGain,
  DEFAULT_AUDIO_VOLUMES,
  SPEECH_DUCK_ATTACK,
  SPEECH_DUCK_DB,
  SPEECH_DUCK_RELEASE,
  type AudioBus,
  type AudioVolumes,
} from './audioMath';

// 混音器：建立 AudioContext 與 7 個音軌。
// 訊號路徑：
//   引擎、機體與環境 → 座艙隔音濾波 → 人聲壓低 ─┐
//   座艙警示 ─────────────────────┴→ 暫停閘門 → 總音軌
//   背景音樂 → 人聲壓低 → 總音軌；介面、語音與無線電 → 總音軌
//   總音軌 → 限幅器 → 喇叭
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
  private cabinLevel: GainNode | null = null;
  /** 人聲播放時壓低引擎與環境／音樂的增益節點 */
  private worldDuck: GainNode | null = null;
  private musicDuckNode: GainNode | null = null;
  /** 暫停時關閉飛行聲音與警示的閘門（音樂與介面不受影響） */
  private pauseGate: GainNode | null = null;
  private speechActive = false;
  private paused = false;
  private noise: AudioBuffer | null = null;
  private pinkNoise: AudioBuffer | null = null;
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

    this.pauseGate = ctx.createGain();
    this.pauseGate.gain.value = this.paused ? 0 : 1;
    this.pauseGate.connect(master);

    this.worldDuck = ctx.createGain();
    this.worldDuck.gain.value = this.speechActive ? dbToGain(SPEECH_DUCK_DB.world) : 1;
    this.worldDuck.connect(this.pauseGate);

    const cabin = ctx.createBiquadFilter();
    cabin.type = 'lowpass';
    cabin.frequency.value = cabinCutoffHz(false);
    cabin.Q.value = 0.5;
    this.cabinLevel = ctx.createGain();
    cabin.connect(this.cabinLevel).connect(this.worldDuck);
    this.cabinFilter = cabin;

    this.musicDuckNode = ctx.createGain();
    this.musicDuckNode.gain.value = this.speechActive ? dbToGain(SPEECH_DUCK_DB.music) : 1;
    this.musicDuckNode.connect(master);

    this.buses.get('engine')!.connect(cabin);
    this.buses.get('environment')!.connect(cabin);
    this.buses.get('warning')!.connect(this.pauseGate);
    this.buses.get('music')!.connect(this.musicDuckNode);
    this.buses.get('ui')!.connect(master);
    this.buses.get('radio')!.connect(master);
  }

  /** 有人聲（塔台、指引、報高）時壓低引擎、環境與音樂；警示聲不壓低 */
  public setSpeechActive(active: boolean): void {
    if (this.speechActive === active) return;
    this.speechActive = active;
    const ctx = this.context;
    if (!ctx) return;
    const tau = active ? SPEECH_DUCK_ATTACK : SPEECH_DUCK_RELEASE;
    this.worldDuck?.gain.setTargetAtTime(active ? dbToGain(SPEECH_DUCK_DB.world) : 1, ctx.currentTime, tau);
    this.musicDuckNode?.gain.setTargetAtTime(active ? dbToGain(SPEECH_DUCK_DB.music) : 1, ctx.currentTime, tau);
  }

  /** 遊戲暫停：淡出引擎、環境與警示聲，保留音樂與介面音 */
  public setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    const ctx = this.context;
    if (ctx) this.pauseGate?.gain.setTargetAtTime(paused ? 0 : 1, ctx.currentTime, 0.12);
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
    this.cabinLevel?.gain.setTargetAtTime(cabinGain(isCockpit), this.context.currentTime, 0.12);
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

  /**
   * 共用的 7 秒粉紅噪音（每八度約 -3 dB）：引擎氣流與風切用，比白噪音柔和、接近自然風聲。
   * 頭尾 0.5 秒交叉淡化，循環時聽不出接點。
   */
  public pinkNoiseBuffer(): AudioBuffer | null {
    const ctx = this.context;
    if (!ctx) return null;
    if (!this.pinkNoise) {
      const length = Math.floor(ctx.sampleRate * 7);
      const fade = Math.floor(ctx.sampleRate * 0.5);
      const raw = pinkNoise(length + fade);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        if (i >= fade) data[i] = raw[i];
        else {
          const a = (i / fade) * (Math.PI / 2);
          data[i] = raw[i] * Math.sin(a) + raw[length + i] * Math.cos(a);
        }
      }
      this.pinkNoise = buffer;
    }
    return this.pinkNoise;
  }

  /** 建立循環播放的噪音來源（已開始播放） */
  public loopNoise(color: 'white' | 'pink' = 'white'): AudioBufferSourceNode | null {
    const ctx = this.context;
    const buffer = color === 'pink' ? this.pinkNoiseBuffer() : this.noiseBuffer();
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
    this.cabinLevel = null;
    this.worldDuck = null;
    this.musicDuckNode = null;
    this.pauseGate = null;
    this.noise = null;
    this.pinkNoise = null;
  }
}

/** 粉紅噪音（Paul Kellet 濾波近似法），振幅約 ±1 */
function pinkNoise(length: number): Float32Array {
  const out = new Float32Array(length);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.25;
  }
  return out;
}

/** 平滑設定參數（避免爆音） */
export function rampTo(param: AudioParam, value: number, ctx: AudioContext, timeConstant = RAMP): void {
  param.setTargetAtTime(value, ctx.currentTime, timeConstant);
}
