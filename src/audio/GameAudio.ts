import * as THREE from 'three';
import type { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import type { CameraMode } from '../scene/cameraRig';
import type { FlightTelemetry } from '../sim/flightPhysics';
import { AirframeSounds } from './AirframeSounds';
import { AmbientSounds } from './AmbientSounds';
import { AudioMixer, type AudioStatus } from './AudioMixer';
import { DEFAULT_AUDIO_VOLUMES, musicDuck, type AudioVolumes, type SoundZone } from './audioMath';
import { EngineSound, setListenerPose } from './EngineSound';
import { musicMood, type MusicMood } from './musicDirector';
import { MusicPlayer } from './MusicPlayer';
import { playTone } from './synth';
import { WarningSounds } from './WarningSounds';
import { WeatherSounds } from './WeatherSounds';

// 遊戲音訊總管：建立混音器與各音源，訂閱遊戲事件，並在每幀依飛行狀態更新聲音。
// 音效都是 Web Audio 即時合成；只有背景音樂是下載的曲目。瀏覽器不支援音訊時遊戲照常進行。

export interface AudioFrame {
  dt: number;
  /** 引擎輸出 0..1 */
  n1Ratio: number;
  telemetry: FlightTelemetry;
  groundSpeedMs: number;
  rootPosition: THREE.Vector3;
  rootQuaternion: THREE.Quaternion;
  listenerPosition: THREE.Vector3;
  listenerQuaternion: THREE.Quaternion;
  cameraMode: CameraMode;
  /** 相機（飛機）處的降雨強度（0..1），未提供時為 0 */
  rain?: number;
  /** 黃昏／夜間燈光時段：背景音樂改用「夜航」 */
  night?: boolean;
}

const FEET_TO_METERS = 0.3048;
/** 墜毀後音樂停頓的秒數 */
const CRASH_MUSIC_GAP_SEC = 12;

export class GameAudio {
  private readonly mixer = new AudioMixer();
  private engine: EngineSound | null = null;
  private airframe: AirframeSounds | null = null;
  private warnings: WarningSounds | null = null;
  private ambient: AmbientSounds | null = null;
  private music: MusicPlayer | null = null;
  private mood: MusicMood | null = null;
  private weather: WeatherSounds | null = null;
  private volumes: AudioVolumes = { ...DEFAULT_AUDIO_VOLUMES };
  private zones: readonly SoundZone[] = [];
  private cameraMode: CameraMode | null = null;
  private readonly unsubscribe: () => void;

  /**
   * @param enginePositions 各引擎在機體根節點座標系的位置（公尺）
   */
  constructor(
    events: EventBus<GameEvent>,
    private enginePositions: readonly (readonly [number, number, number])[],
  ) {
    this.unsubscribe = events.onAny((event) => this.handleEvent(event));
  }

  public setEnginePositions(positions: readonly (readonly [number, number, number])[]): void {
    this.enginePositions = positions;
    if (this.mixer.ctx) {
      this.engine?.dispose();
      this.engine = new EngineSound(this.mixer, this.enginePositions);
    }
  }

  public set onStatusChange(cb: ((status: AudioStatus) => void) | null) {
    this.mixer.onStatusChange = cb;
  }

  public getStatus(): AudioStatus {
    return this.mixer.getStatus();
  }

  /** 使用者第一次操作時呼叫（瀏覽器規定須由使用者操作啟動聲音） */
  public unlock(): void {
    if (!this.mixer.unlock()) return;
    this.mixer.setVolumes(this.volumes);
    this.engine = new EngineSound(this.mixer, this.enginePositions);
    this.airframe = new AirframeSounds(this.mixer);
    this.warnings = new WarningSounds(this.mixer);
    this.ambient = new AmbientSounds(this.mixer);
    this.ambient.setZones(this.zones);
    this.music = new MusicPlayer(this.mixer);
    this.music.setEnabled(this.volumes.music > 0);
    this.weather = new WeatherSounds(this.mixer);
  }

  public setVolumes(volumes: AudioVolumes): void {
    this.volumes = { ...volumes };
    this.mixer.setVolumes(this.volumes);
    this.music?.setEnabled(this.volumes.music > 0);
  }

  public setMuted(muted: boolean): void {
    this.mixer.setMuted(muted);
  }

  /** 目前播放的背景音樂（煙霧測試與介面用） */
  public getNowPlaying(): string | null {
    return this.music?.getNowPlaying() ?? null;
  }

  /** 有人聲（塔台、指引、報高）時壓低引擎、環境與音樂 */
  public setSpeechActive(active: boolean): void {
    this.mixer.setSpeechActive(active);
  }

  /**
   * 遊戲暫停：淡出引擎、環境與警示聲，保留音樂。
   * 不依賴 update()：暫停期間即使每幀更新停止也有效。
   */
  public setPaused(paused: boolean): void {
    this.mixer.setPaused(paused);
  }

  /** 環境音區域（來自世界資料 world_layout 的 sound_zones） */
  public setSoundZones(zones: readonly SoundZone[]): void {
    this.zones = zones;
    this.ambient?.setZones(zones);
  }

  public update(f: AudioFrame): void {
    const ctx = this.mixer.ctx;
    if (!ctx) return;
    const t = f.telemetry;

    if (f.cameraMode !== this.cameraMode) {
      this.cameraMode = f.cameraMode;
      this.mixer.setCabin(f.cameraMode === 'cockpit');
    }
    setListenerPose(ctx, f.listenerPosition, f.listenerQuaternion);

    this.engine?.update(f.n1Ratio, f.rootPosition, f.rootQuaternion, !t.crashed);
    if (!t.crashed) {
      this.airframe?.update({
        airspeedKnots: t.airspeedKnots,
        groundSpeedMs: f.groundSpeedMs,
        onGround: t.onGround,
        isBraking: t.isBraking,
        gearProgress: t.gearProgress,
        isStalling: t.isStalling,
        dt: f.dt,
      });
      this.warnings?.setStallWarning(t.stallWarning || t.isStalling);
      this.warnings?.setOverspeed(t.overspeed && !t.onGround);
    } else {
      this.airframe?.update({
        airspeedKnots: 0,
        groundSpeedMs: 0,
        onGround: false,
        isBraking: false,
        gearProgress: t.gearProgress,
        isStalling: false,
        dt: f.dt,
      });
      this.warnings?.silence();
    }
    this.warnings?.update();
    this.ambient?.update(f.rootPosition.x, f.rootPosition.z, t.aglFeet * FEET_TO_METERS);
    this.mood = musicMood(f.night ?? false, t.aglFeet, this.mood);
    this.music?.setMood(this.mood);
    this.music?.setDuck(musicDuck(f.n1Ratio));
    this.weather?.update(f.rain ?? 0, t.airspeedKnots);
  }

  private handleEvent(event: GameEvent): void {
    if (!this.mixer.ctx) return;
    switch (event.type) {
      case 'touchdown':
        this.airframe?.touchdown(event.sinkRateFpm, event.onRunway);
        if (event.hard) this.warnings?.singleChime();
        break;
      case 'gearTransitComplete':
        this.airframe?.gearLocked(event.down);
        break;
      case 'flapsChanged':
        this.airframe?.flapsMoved(Math.abs(event.to - event.from));
        break;
      case 'tailStrike':
        this.airframe?.tailScrape();
        this.warnings?.singleChime();
        break;
      case 'crash':
        this.warnings?.silence();
        this.airframe?.crash(event.reason.includes('海'));
        this.music?.interrupt(CRASH_MUSIC_GAP_SEC);
        break;
      case 'reset':
        this.warnings?.silence();
        this.airframe?.reset();
        this.uiClick(660);
        break;
      case 'cameraChanged':
        this.uiClick(1200);
        break;
      case 'reverserChanged':
        this.airframe?.reverserMoved(event.deployed);
        break;
      case 'radioTransmission':
        this.radioSquelch();
        break;
      case 'cabinChime':
        this.cabinChime(event.chime);
        break;
      case 'lightning':
        this.weather?.thunder(event.distanceM);
        break;
      case 'autobrakeChanged':
        // 切換檔位、開始作用、關閉各用不同音高的提示音（遊戲提示，非原廠警示音）
        this.uiClick(event.active ? 880 : event.mode === 'off' ? 520 : 1000);
        break;
      // 任務提示音（遊戲提示，非原廠音效）：目標完成雙音、任務完成上行琶音、失敗下行音
      case 'missionStarted':
        this.uiChime([660, 880]);
        break;
      case 'missionObjectiveComplete':
        this.uiChime([880, 1320]);
        break;
      case 'missionCompleted':
        if (!this.music?.playStinger('complete')) this.uiChime([660, 880, 1100, 1320]);
        break;
      case 'missionFailed':
        this.uiChime([520, 390]);
        break;
      // 平順落地播放短曲；任務完成的短曲優先，不會重疊
      case 'landingReport':
        if (event.grade === '優秀' || event.grade === '良好') this.music?.playStinger('landing');
        break;
      default:
        break;
    }
  }

  /** 依序播放的短提示音（任務用） */
  private uiChime(freqs: readonly number[]): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('ui');
    if (!ctx || !dest) return;
    freqs.forEach((freq, i) => {
      playTone(ctx, dest, { type: 'sine', freq, duration: 0.22, gain: 0.11, attack: 0.004, delay: i * 0.11 });
    });
  }

  /** 塔台發話前的無線電按鍵雜訊（短促雙音，遊戲提示音，非真實設備錄音） */
  private radioSquelch(): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('radio');
    if (!ctx || !dest) return;
    playTone(ctx, dest, { type: 'square', freq: 1400, freqEnd: 1100, duration: 0.05, gain: 0.05, attack: 0.002 });
    playTone(ctx, dest, { type: 'sine', freq: 950, duration: 0.06, gain: 0.06, attack: 0.002, delay: 0.06 });
  }

  /** 客艙廣播提示鐘聲：柔和的正弦音慢慢衰減（合成，參考客機「叮咚」與單音鐘的類型，非原廠錄音） */
  private cabinChime(kind: 'pa' | 'seatbelt'): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('radio');
    if (!ctx || !dest) return;
    const notes = kind === 'pa' ? [659.26, 523.25] : [523.25];
    notes.forEach((freq, i) => {
      const delay = i * 0.45;
      playTone(ctx, dest, { type: 'sine', freq, duration: 1.1, gain: 0.1, attack: 0.006, delay });
      playTone(ctx, dest, { type: 'sine', freq: freq * 2, duration: 0.5, gain: 0.018, attack: 0.004, delay });
    });
  }

  private uiClick(freq: number): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('ui');
    if (!ctx || !dest) return;
    playTone(ctx, dest, { type: 'sine', freq, freqEnd: freq * 0.8, duration: 0.07, gain: 0.12, attack: 0.002 });
  }

  public dispose(): void {
    this.unsubscribe();
    this.engine?.dispose();
    this.airframe?.dispose();
    this.ambient?.dispose();
    this.music?.dispose();
    this.weather?.dispose();
    this.warnings?.silence();
    this.mixer.dispose();
    this.engine = null;
    this.airframe = null;
    this.warnings = null;
    this.ambient = null;
    this.music = null;
    this.weather = null;
  }
}
