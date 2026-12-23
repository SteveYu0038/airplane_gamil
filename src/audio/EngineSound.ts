import * as THREE from 'three';
import { engineLayerMix, engineLoudness } from './audioMath';
import { rampTo, type AudioMixer } from './AudioMixer';

// 雙發渦扇引擎聲（程式合成）：每具引擎四層，依引擎輸出連續交叉淡化，並以 PannerNode 定位在左右發動機。
// 外部視角可聽出左右位置與距離；座艙視角由混音器的座艙濾波壓低高頻。
// 氣流與轟鳴用粉紅噪音，音量依「不蓋過人聲與音樂」調校（實測值見 docs/audio.md）。

interface EngineVoice {
  panner: PannerNode;
  idleOsc: OscillatorNode;
  idleGain: GainNode;
  midFilter: BiquadFilterNode;
  midGain: GainNode;
  roarFilter: BiquadFilterNode;
  roarGain: GainNode;
  fanOsc: OscillatorNode;
  fanFilter: BiquadFilterNode;
  whineGain: GainNode;
  sources: AudioScheduledSourceNode[];
  /** 左右引擎音調微差（避免兩具完全同相，聽起來更自然） */
  detune: number;
}

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();

function setPannerPosition(panner: PannerNode, p: THREE.Vector3, ctx: AudioContext): void {
  if (panner.positionX) {
    const t = ctx.currentTime;
    panner.positionX.setTargetAtTime(p.x, t, 0.02);
    panner.positionY.setTargetAtTime(p.y, t, 0.02);
    panner.positionZ.setTargetAtTime(p.z, t, 0.02);
  } else {
    (panner as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(p.x, p.y, p.z);
  }
}

/** 把收音位置設在相機，朝向相機前方 */
export function setListenerPose(ctx: AudioContext, position: THREE.Vector3, quaternion: THREE.Quaternion): void {
  const l = ctx.listener;
  _fwd.set(0, 0, -1).applyQuaternion(quaternion);
  _up.set(0, 1, 0).applyQuaternion(quaternion);
  if (l.positionX) {
    const t = ctx.currentTime;
    l.positionX.setTargetAtTime(position.x, t, 0.02);
    l.positionY.setTargetAtTime(position.y, t, 0.02);
    l.positionZ.setTargetAtTime(position.z, t, 0.02);
    l.forwardX.setTargetAtTime(_fwd.x, t, 0.02);
    l.forwardY.setTargetAtTime(_fwd.y, t, 0.02);
    l.forwardZ.setTargetAtTime(_fwd.z, t, 0.02);
    l.upX.setTargetAtTime(_up.x, t, 0.02);
    l.upY.setTargetAtTime(_up.y, t, 0.02);
    l.upZ.setTargetAtTime(_up.z, t, 0.02);
  } else {
    const legacy = l as unknown as {
      setPosition(x: number, y: number, z: number): void;
      setOrientation(x: number, y: number, z: number, ux: number, uy: number, uz: number): void;
    };
    legacy.setPosition(position.x, position.y, position.z);
    legacy.setOrientation(_fwd.x, _fwd.y, _fwd.z, _up.x, _up.y, _up.z);
  }
}

export class EngineSound {
  private readonly voices: EngineVoice[] = [];

  /**
   * @param localPositions 各引擎在機體根節點座標系的位置（公尺），取自機型設定
   */
  constructor(
    private readonly mixer: AudioMixer,
    private readonly localPositions: readonly (readonly [number, number, number])[],
  ) {
    const ctx = mixer.ctx;
    const dest = mixer.bus('engine');
    if (!ctx || !dest) return;
    localPositions.forEach((_, i) => {
      const voice = this.createVoice(ctx, dest, i === 0 ? -4 : 4);
      if (voice) this.voices.push(voice);
    });
  }

  private createVoice(ctx: AudioContext, dest: AudioNode, detune: number): EngineVoice | null {
    const noiseA = this.mixer.loopNoise('pink');
    const noiseB = this.mixer.loopNoise('pink');
    if (!noiseA || !noiseB) return null;

    const panner = ctx.createPanner();
    panner.panningModel = 'equalpower';
    panner.distanceModel = 'inverse';
    panner.refDistance = 18;
    panner.rolloffFactor = 0.6;
    panner.maxDistance = 6000;
    panner.connect(dest);

    // 1. 慢車嗡聲：低頻三角波
    const idleOsc = ctx.createOscillator();
    idleOsc.type = 'triangle';
    const idleGain = ctx.createGain();
    idleGain.gain.value = 0;
    idleOsc.connect(idleGain).connect(panner);
    idleOsc.start();

    // 2. 中推力氣流聲：帶通噪音
    const midFilter = ctx.createBiquadFilter();
    midFilter.type = 'bandpass';
    midFilter.Q.value = 0.7;
    const midGain = ctx.createGain();
    midGain.gain.value = 0;
    noiseA.connect(midFilter).connect(midGain).connect(panner);

    // 3. 起飛推力轟鳴：低通噪音
    const roarFilter = ctx.createBiquadFilter();
    roarFilter.type = 'lowpass';
    roarFilter.Q.value = 0.9;
    const roarGain = ctx.createGain();
    roarGain.gain.value = 0;
    noiseB.connect(roarFilter).connect(roarGain).connect(panner);

    // 4. 風扇嘶叫：鋸齒波經窄帶通
    const fanOsc = ctx.createOscillator();
    fanOsc.type = 'sawtooth';
    fanOsc.detune.value = detune;
    const fanFilter = ctx.createBiquadFilter();
    fanFilter.type = 'bandpass';
    fanFilter.Q.value = 6;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0;
    fanOsc.connect(fanFilter).connect(whineGain).connect(panner);
    fanOsc.start();

    return {
      panner,
      idleOsc,
      idleGain,
      midFilter,
      midGain,
      roarFilter,
      roarGain,
      fanOsc,
      fanFilter,
      whineGain,
      sources: [noiseA, noiseB, idleOsc, fanOsc],
      detune,
    };
  }

  /**
   * @param n1Ratio 引擎輸出 0..1
   * @param rootPosition 機體根節點世界座標
   * @param rootQuaternion 機體姿態
   * @param running 引擎是否運轉（墜毀後為 false，聲音淡出）
   */
  public update(n1Ratio: number, rootPosition: THREE.Vector3, rootQuaternion: THREE.Quaternion, running = true): void {
    const ctx = this.mixer.ctx;
    if (!ctx || this.voices.length === 0) return;
    const mix = engineLayerMix(n1Ratio);
    const loud = running ? engineLoudness(n1Ratio) : 0;
    this.voices.forEach((v, i) => {
      const local = this.localPositions[i];
      _v.set(local[0], local[1], local[2]).applyQuaternion(rootQuaternion).add(rootPosition);
      setPannerPosition(v.panner, _v, ctx);

      rampTo(v.idleOsc.frequency, mix.humHz * (1 + v.detune * 0.001), ctx, 0.1);
      rampTo(v.idleGain.gain, 0.12 * mix.idle * loud, ctx, 0.1);

      rampTo(v.midFilter.frequency, 520 + 520 * n1Ratio, ctx, 0.1);
      rampTo(v.midGain.gain, 0.2 * mix.mid * loud, ctx, 0.1);

      rampTo(v.roarFilter.frequency, mix.roarCutoffHz, ctx, 0.1);
      rampTo(v.roarGain.gain, (0.17 * mix.takeoff + 0.035) * loud, ctx, 0.1);

      rampTo(v.fanOsc.frequency, mix.fanHz, ctx, 0.1);
      rampTo(v.fanFilter.frequency, mix.fanHz * 2, ctx, 0.1);
      rampTo(v.whineGain.gain, running ? 0.02 * mix.whine : 0, ctx, 0.1);
    });
  }

  public dispose(): void {
    for (const v of this.voices) {
      for (const s of v.sources) {
        try {
          s.stop();
        } catch {
          // 已停止
        }
        s.disconnect();
      }
      v.panner.disconnect();
    }
    this.voices.length = 0;
  }
}
