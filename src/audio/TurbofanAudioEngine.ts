// 雙發渦扇引擎程序合成音效（自 FlightEngine.ts 拆出，行為不變）。
// 批次 1 將以多音軌音訊系統取代。

/**
 * Procedural Web Audio synthesizer for twin high-bypass turbofan spooling & stall warning.
 */
export class TurbofanAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseGain: GainNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private stallOsc: OscillatorNode | null = null;
  private stallGain: GainNode | null = null;
  private muted = false;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.22;
      master.connect(ctx.destination);
      this.masterGain = master;

      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuffer;
      noiseSrc.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 260;
      filter.Q.value = 0.9;
      this.filterNode = filter;

      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.04;
      this.noiseGain = noiseGain;

      noiseSrc.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(master);
      noiseSrc.start();

      // Deep high-bypass turbofan fan-buzz hum
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 95;
      const oscGain = ctx.createGain();
      oscGain.gain.value = 0.025;
      osc.connect(oscGain);
      oscGain.connect(master);
      osc.start();
      this.turbineOsc = osc;
      this.turbineGain = oscGain;

      // Intermittent Airbus stall cricket warning
      const stallOsc = ctx.createOscillator();
      stallOsc.type = 'sawtooth';
      stallOsc.frequency.value = 640;
      const stallGain = ctx.createGain();
      stallGain.gain.value = 0;
      stallOsc.connect(stallGain);
      stallGain.connect(master);
      stallOsc.start();
      this.stallOsc = stallOsc;
      this.stallGain = stallGain;

      this.initialized = true;
    } catch {
      // Ignore audio errors on restricted environments
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.22, this.ctx.currentTime, 0.05);
    }
  }

  public update(spooledThrust: number, isStalling: boolean, elapsedTime: number): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.noiseGain ||
      !this.filterNode ||
      !this.turbineOsc ||
      !this.turbineGain ||
      !this.stallGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    this.filterNode.frequency.setTargetAtTime(190 + spooledThrust * 1250, now, 0.08);
    this.noiseGain.gain.setTargetAtTime(0.035 + spooledThrust * 0.34, now, 0.08);
    this.turbineOsc.frequency.setTargetAtTime(92 + spooledThrust * 215, now, 0.08);
    this.turbineGain.gain.setTargetAtTime(0.02 + spooledThrust * 0.06, now, 0.08);

    const beepOn = isStalling && Math.sin(elapsedTime * 16) > 0;
    this.stallGain.gain.setTargetAtTime(beepOn ? 0.075 : 0, now, 0.02);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
