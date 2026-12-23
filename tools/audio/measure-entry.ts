// 混音量測用的瀏覽器端程式（由 measure-mix.mjs 以 esbuild 打包）：
// 以 OfflineAudioContext 離線算出 GameAudio 在指定飛行狀態下的輸出，不需喇叭或音效卡。
import * as THREE from 'three';
import type { AudioVolumes } from '../../src/audio/audioMath';
import type { AudioMixer } from '../../src/audio/AudioMixer';
import { GameAudio, type AudioFrame } from '../../src/audio/GameAudio';
import type { EventBus } from '../../src/game/eventBus';
import type { GameEvent } from '../../src/game/gameEvents';

export interface MixScenario {
  volumes: AudioVolumes;
  n1: number;
  knots: number;
  onGround: boolean;
  aglFeet: number;
  cockpit: boolean;
  stall: boolean;
  overspeed: boolean;
  speech: boolean;
  paused: boolean;
  seconds: number;
}

const SAMPLE_RATE = 48_000;
/** 從曲子的這個位置開始取樣（秒），避開前奏 */
const MUSIC_OFFSET_SEC = 40;
let musicFile: ArrayBuffer | null = null;

/** 播放器改由本工具直接送入曲目：離線運算時計時器與下載都不適用 */
window.fetch = () => new Promise(() => {});
function setMusic(base64: string): void {
  musicFile = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
}
/** 外部視角的相機距離（公尺，取自 cameraRig 預設值）與座艙眼位 */
const CHASE_CAMERA = new THREE.Vector3(0, 13, 47);
const COCKPIT_CAMERA = new THREE.Vector3(0, 3, -15);

async function renderMix(s: MixScenario): Promise<string> {
  let offline: OfflineAudioContext | null = null;
  const holder = window as unknown as { AudioContext: unknown };
  const original = holder.AudioContext;
  holder.AudioContext = function OfflineFactory() {
    offline = new OfflineAudioContext(2, SAMPLE_RATE * s.seconds, SAMPLE_RATE);
    return offline;
  };
  const events = { onAny: () => () => {} } as unknown as EventBus<GameEvent>;
  const audio = new GameAudio(events, [
    [-6.011, 1.662, 2.442],
    [6.011, 1.662, 2.442],
  ]);
  audio.setVolumes(s.volumes);
  audio.unlock();
  holder.AudioContext = original;
  const ctx = offline as OfflineAudioContext | null;
  if (!ctx) throw new Error('無法建立離線音訊');
  const musicBus = (audio as unknown as { mixer: AudioMixer }).mixer.bus('music');
  if (musicFile && musicBus) {
    const music = ctx.createBufferSource();
    music.buffer = await ctx.decodeAudioData(musicFile.slice(0));
    music.connect(musicBus);
    music.start(0, MUSIC_OFFSET_SEC);
  }

  const frame = {
    dt: 0.1,
    n1Ratio: s.n1,
    telemetry: {
      airspeedKnots: s.knots,
      onGround: s.onGround,
      isBraking: false,
      gearProgress: 1,
      isStalling: false,
      stallWarning: s.stall,
      overspeed: s.overspeed,
      crashed: false,
      aglFeet: s.aglFeet,
    },
    groundSpeedMs: s.onGround ? s.knots * 0.5144 : 0,
    rootPosition: new THREE.Vector3(),
    rootQuaternion: new THREE.Quaternion(),
    listenerPosition: s.cockpit ? COCKPIT_CAMERA : CHASE_CAMERA,
    listenerQuaternion: new THREE.Quaternion(),
    cameraMode: s.cockpit ? 'cockpit' : 'chase',
    rain: 0,
  } as unknown as AudioFrame;

  audio.update(frame);
  audio.setSpeechActive(s.speech);
  audio.setPaused(s.paused);
  for (let t = 0.1; t < s.seconds - 0.05; t += 0.1) {
    void ctx.suspend(t).then(() => {
      audio.update(frame);
      void ctx.resume();
    });
  }
  const buffer = await ctx.startRendering();
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const pcm = new Int16Array(left.length * 2);
  for (let i = 0; i < left.length; i++) {
    pcm[i * 2] = Math.max(-1, Math.min(1, left[i])) * 32767;
    pcm[i * 2 + 1] = Math.max(-1, Math.min(1, right[i])) * 32767;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32_768) binary += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(binary);
}

Object.assign(window, { renderMix, setMusic });
