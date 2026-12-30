import type { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import type { MissionFlightGoal, MissionGuidance } from '../game/missions/missionTypes';
import type { AircraftGuideSpeeds } from '../sim/aircraftCatalog';
import type { AircraftConfig } from '../sim/aircraftConfig';
import type { PilotMode } from '../sim/autopilot';
import type { FlightTelemetry } from '../sim/flightPhysics';
import { getAirports, type WorldAirport } from '../sim/terrainData';
import { CalloutTracker, calloutHudText } from './callouts';
import { adviseFlight, GUIDE_SPEEDS } from './flightAdvisor';
import { FLIGHT_PHASE_LABELS, nextFlightPhase, type FlightPhase } from './flightPhase';
import { GuidanceCenter, type SpeechSink } from './GuidanceCenter';
import type { LandingGrade, LandingReport } from './guidanceEvents';
import {
  DEFAULT_GUIDANCE_SETTINGS,
  type ApproachIndicator,
  type GuidanceMessage,
  type GuidanceMessageInput,
  type GuidanceSettings,
  type GuidanceSnapshot,
  type SpeechLang,
  type VoicePreviewChannel,
} from './guidanceTypes';
import {
  airportName,
  approachGeometry,
  detectApproachEnd,
  headingDiff,
  runwayEnds,
  type ApproachGeometry,
  type RunwayEnd,
} from './navMath';
import { SpeechInput } from './SpeechInput';
import { SpeechOutput, type VoiceInfo } from './SpeechOutput';
import { AtcDirector, radioDurationSec, type RadioMessage } from './atcDirector';
import type { CabinDirector, CabinInfo } from './cabin/cabinDirector';
import { CALLSIGN, CALLSIGN_SPEECH, handleTowerRequest, setCallsign, towerMenuFor, towerName, type AtcEffect, type TowerMenuItem, type TowerRequest } from './towerController';
import { parseVoiceCommand, type VoiceIntent } from './voiceCommands';

// 指引與語音互動總管：飛行階段判定、下一步提示、自動報高、塔台對話、語音輸入輸出。
// FlightEngine 每幀呼叫 update()；其他系統（任務、天候、地圖）透過下列公開方法使用：
//   post(msg)                  發出字幕（可朗讀）
//   subscribe(fn)              監聽所有訊息
//   requestTower(request)      以程式觸發塔台通話
//   setDestination(id)         地圖選定的目的地機場
//   setWeatherReporter(fn)     天候系統提供天氣描述
//   setCabinInfoSource(fn)     機長廣播需要的航班、天候與景點資料
// 詳見 docs/guidance.md。

/** 飛機控制動作（語音指令用，由 FlightEngine 提供） */
export interface GuidanceActions {
  toggleGear(): void;
  stepFlaps(direction: 1 | -1): void;
  cycleAutobrake(): void;
  toggleSpeedbrake(): void;
  setPilotMode?: (mode: PilotMode) => void;
  engageAutoland?: () => boolean;
  setFlightAssist?: (enabled: boolean) => void;
}

/** 計算飛行目標所需、由引擎提供的資料 */
export interface FlightGoalSource {
  config: AircraftConfig;
  missionGuidance: MissionGuidance | null;
  missionGoal: MissionFlightGoal | null;
}

export interface GuidanceFrame {
  dt: number;
  /** 實際經過秒數（無線電通話節奏用）；省略時同 dt */
  realDt?: number;
  telemetry: FlightTelemetry;
  /** 重心世界座標 */
  x: number;
  z: number;
}

export interface GuidanceSystemOptions {
  /** 朗讀端；省略時使用瀏覽器 Web Speech（測試可傳 null 或假物件） */
  speech?: SpeechSink | null;
  /** 是否建立語音輸入（測試傳 false） */
  speechInput?: boolean;
  /** 機場清單來源（測試注入） */
  airports?: () => readonly WorldAirport[];
  /** 無線電氣氛對話用的亂數（測試注入） */
  random?: () => number;
}

/** 指引規則評估間隔（秒） */
const ADVISE_INTERVAL = 0.25;
/** 畫面快照最短通知間隔（秒） */
const SNAPSHOT_INTERVAL = 0.12;
/** 機長廣播評估間隔（秒） */
const CABIN_INTERVAL = 0.1;
/** 無線電選單無動作自動關閉（秒） */
const MENU_TIMEOUT = 12;

export class GuidanceSystem {
  public readonly center = new GuidanceCenter();
  private readonly speechOut: SpeechOutput | null;
  private readonly speechIn: SpeechInput | null;
  private readonly callouts = new CalloutTracker();
  private readonly atc: AtcDirector;
  /** 最近一次報高（HUD 語音同步用，H3） */
  private readonly hudCallout = { text: '', ageSec: Infinity };
  private readonly unsubscribe: () => void;
  private readonly getAirportList: () => readonly WorldAirport[];

  private settings: GuidanceSettings = { ...DEFAULT_GUIDANCE_SETTINGS };
  private phase: FlightPhase = 'parked';
  private hasFlown = false;
  private takeoffCleared = false;
  private landingEnd: RunwayEnd | null = null;
  private approach: ApproachGeometry | null = null;
  private destinationId: string | null = null;
  private weatherReporter: (() => string | null) | null = null;
  private missionActive = false;
  private guideSpeeds: AircraftGuideSpeeds = { ...GUIDE_SPEEDS, cruiseKt: 260 };
  private pilotMode: PilotMode = 'manual';
  private flightAssist = true;
  private goalSource: (() => FlightGoalSource) | null = null;
  private navTarget: { label: string; x: number; z: number } | null = null;
  /** 機長廣播：第一次需要時才下載（不佔啟動必載程式） */
  private cabin: CabinDirector | null = null;
  private cabinRequested = false;
  private cabinTimer = 0;
  private cabinInfo: (() => CabinInfo | null) | null = null;
  /** 重飛後、爬升到 1,500 ft AGL 前不判定進場 */
  private goAroundHold = false;
  private unlocked = false;

  private menuOpen = false;
  private menuTimer = 0;
  private listening = false;
  private wasPrompting = false;
  private interim: string | null = null;

  private adviseTimer = 0;
  private snapshotTimer = 0;
  private snapshotDirty = true;
  private lastTelemetry: FlightTelemetry | null = null;
  private lastX = 0;
  private lastZ = 0;
  private lastNextStepText: string | null = null;
  private snapshotListener: ((s: GuidanceSnapshot) => void) | null = null;
  /** 開始／結束朗讀時呼叫（FlightEngine 接到混音器，壓低其他聲音） */
  public onSpeakingChange: ((speaking: boolean) => void) | null = null;

  constructor(
    private readonly events: EventBus<GameEvent>,
    private readonly actions: GuidanceActions,
    options: GuidanceSystemOptions = {},
  ) {
    this.getAirportList = options.airports ?? getAirports;
    this.atc = new AtcDirector(options.random);
    if (options.speech === undefined) {
      this.speechOut = new SpeechOutput();
      this.speechOut.onTowerSpeak = () => this.events.emit({ type: 'radioTransmission' });
      this.speechOut.onSpeakingChange = (speaking) => this.onSpeakingChange?.(speaking);
      this.center.setSpeechSink(this.speechOut);
    } else {
      this.speechOut = null;
      this.center.setSpeechSink(options.speech);
    }
    this.speechIn = options.speechInput === false ? null : new SpeechInput();
    if (this.speechIn) {
      this.speechIn.onInterim = (text) => {
        this.interim = text;
        this.snapshotDirty = true;
      };
      this.speechIn.onResult = (alts) => this.handleVoiceResult(alts);
      this.speechIn.onStateChange = (state, detail) => {
        this.listening = state === 'listening';
        if (state === 'error') {
          const denied = detail === 'not-allowed' || detail === 'service-not-allowed';
          this.post({
            text: denied ? '無法使用麥克風（權限被拒），請改用數字鍵選擇。' : '語音辨識暫時無法使用，請改用數字鍵選擇。',
            channel: 'guide',
            priority: 'advice',
            speech: '',
            key: 'micError',
            cooldownSec: 20,
          });
        }
        if (!this.listening) this.interim = null;
        this.snapshotDirty = true;
      };
    }
    this.center.subscribe((m) => {
      this.snapshotDirty = true;
      // 沒有語音朗讀時，塔台字幕出現當下播放無線電雜訊音
      const onRadio = m.channel === 'tower' || m.channel === 'traffic';
      if (onRadio && (!this.speechOut || !this.settings.voice)) this.events.emit({ type: 'radioTransmission' });
      if (!onRadio && m.channel !== 'pilot' && m.speech) this.atc.noteOtherSpeech();
      if (m.channel !== 'cabin' && m.speech) {
        const sec = radioDurationSec(m.speech);
        // 報高與注意以上的提示會中斷朗讀：機長那一句稍後重念
        if (m.channel === 'callout' || m.priority === 'caution' || m.priority === 'warning') this.cabin?.noteInterrupted(sec);
        else this.cabin?.noteOtherSpeech(sec);
      }
    });
    this.unsubscribe = events.onAny((e) => this.handleEvent(e));
  }

  // ---------------------------------------------------------------------------
  // 公開介面
  // ---------------------------------------------------------------------------

  /** 發出提示（任務、天候等系統使用） */
  public post(input: GuidanceMessageInput): GuidanceMessage | null {
    return this.center.post(input);
  }

  /** 監聽所有已發出的訊息 */
  public subscribe(listener: (m: GuidanceMessage) => void): () => void {
    return this.center.subscribe(listener);
  }

  /** 畫面快照監聽（App 用；同時只有一個） */
  public setSnapshotListener(listener: ((s: GuidanceSnapshot) => void) | null): void {
    this.snapshotListener = listener;
    this.snapshotDirty = true;
  }

  public setSettings(settings: GuidanceSettings): void {
    this.settings = { ...settings };
    this.center.setHintsEnabled(settings.hints);
    this.speechOut?.setEnabled(settings.voice);
    this.atc.pilotVoice = settings.voice && settings.pilotVoice;
    this.speechOut?.setRate(settings.speechRate);
    this.speechOut?.setPreferredVoices(settings.voiceName, settings.towerVoiceName, settings.captainVoiceName, settings.captainEnglishVoiceName);
    if (!settings.voiceInput && this.listening) this.speechIn?.stop();
    this.snapshotDirty = true;
  }

  /** 可選用的中文或英文聲音（設定面板用；瀏覽器不支援時為空） */
  public getVoiceOptions(lang: SpeechLang = 'zh'): VoiceInfo[] {
    return this.speechOut?.getVoiceOptions(lang) ?? [];
  }

  /** 試聽指引、塔台或機長廣播（中文、英文）的聲音 */
  public previewVoice(channel: VoicePreviewChannel): void {
    if (channel === 'cabin') {
      this.speechOut?.preview('cabin', '各位貴賓您好，這是機長廣播，歡迎登機。');
      return;
    }
    if (channel === 'cabinEnglish') {
      this.speechOut?.preview('cabin', 'Good day, ladies and gentlemen, this is your captain speaking.', 'en');
      return;
    }
    const text =
      channel === 'tower'
        ? `${CALLSIGN_SPEECH}，主機場塔台，跑道三六，可以起飛。`
        : '這是飛行指引的聲音，一千呎，五百呎。';
    this.speechOut?.preview(channel, text);
  }

  /** 語音音量 0..1（由 audioMath.speechSynthesisVolume 換算；靜音傳 0） */
  public setSpeechVolume(volume: number): void {
    this.speechOut?.setVolume(volume);
  }

  /** 遊戲暫停：停止塔台與指引語音；恢復後不補念暫停前排隊的句子 */
  public setSpeechPaused(paused: boolean): void {
    this.speechOut?.setPaused(paused);
    // 機長廣播念到一半時，恢復後重念被切斷的那一句
    if (paused) this.cabin?.noteInterrupted(0);
  }

  /** 機長廣播的航班、天候與景點資料；回傳 null 時不廣播（例如沒有客艙的機型、教學任務） */
  public setCabinInfoSource(source: (() => CabinInfo | null) | null): void {
    this.cabinInfo = source;
  }

  /** 更換機型時的無線電呼號 */
  public setCallsign(callsign: { text: string; speech: string }): void {
    setCallsign(callsign);
  }

  /** 地圖選定的目的地（null = 清除） */
  public setDestination(airportId: string | null): void {
    this.destinationId = airportId;
  }

  public getDestination(): string | null {
    return this.destinationId;
  }

  /** 天候系統的天氣描述（塔台天氣報告使用） */
  public setWeatherReporter(reporter: (() => string | null) | null): void {
    this.weatherReporter = reporter;
  }

  /** 最近一次報高的 HUD 文字與經過秒數（尚未報過時 ageSec 為 Infinity） */
  public getHudCallout(): { readonly text: string; readonly ageSec: number } {
    return this.hudCallout;
  }

  public getPhase(): FlightPhase {
    return this.phase;
  }

  /** 本次飛行（重置後）是否曾經離地 */
  public getHasFlown(): boolean {
    return this.hasFlown;
  }

  /** 提供機型設定與任務目標；「下一步」與教練依同一組飛行目標給提示 */
  public setFlightGoalSource(source: (() => FlightGoalSource) | null): void {
    this.goalSource = source;
  }

  public setGuideSpeeds(speeds: AircraftGuideSpeeds): void {
    this.guideSpeeds = speeds;
  }

  public setPilotMode(mode: PilotMode): void {
    this.pilotMode = mode;
    this.snapshotDirty = true;
  }

  public setFlightAssist(enabled: boolean): void {
    this.flightAssist = enabled;
    this.snapshotDirty = true;
  }

  public setNavTarget(target: { label: string; x: number; z: number } | null): void {
    this.navTarget = target;
  }

  public getLandingEnd(): RunwayEnd | null {
    return this.landingEnd;
  }

  public getApproach(): ApproachGeometry | null {
    return this.approach;
  }

  public announce(text: string, speech = text, priority: 'info' | 'advice' = 'advice'): void {
    this.center.post({ text, speech, channel: 'guide', priority, durationSec: 4 });
  }

  /** 使用者第一次操作時呼叫（瀏覽器規定語音須由使用者操作啟動）；首次會播放歡迎提示 */
  public unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    this.post({
      text: '歡迎登機！依畫面下方「下一步」提示操作；按 T 與塔台通話，按 H 重複提示。',
      speech: '歡迎登機。請依照畫面下方的下一步提示操作，按 T 與塔台通話，按 H 重複提示',
      channel: 'guide',
      priority: 'advice',
      durationSec: 8,
    });
  }

  /** 以程式觸發塔台通話（無線電選單、語音、任務系統共用） */
  public requestTower(request: TowerRequest): void {
    const t = this.lastTelemetry;
    if (!t) return;
    let extra: string | null = null;
    try {
      extra = this.weatherReporter?.() ?? null;
    } catch {
      extra = null;
    }
    const reply = handleTowerRequest(request, {
      airports: this.getAirportList(),
      x: this.lastX,
      z: this.lastZ,
      altitudeM: t.altitudeFeet * 0.3048,
      headingDeg: t.headingDeg,
      onGround: t.onGround,
      onRunway: t.onRunway,
      groundSpeedKt: t.groundSpeedKnots,
      aglFeet: t.aglFeet,
      windFromDeg: t.windFromDeg,
      windSpeedKt: t.windSpeedKt,
      weatherExtra: extra,
      destinationId: this.destinationId,
    });
    this.atc.exchange(reply);
    if (request === 'takeoff' && reply.granted) this.takeoffCleared = true;
    if (reply.landingEnd) this.landingEnd = reply.landingEnd;
    if (request === 'goAround' && reply.granted) this.beginGoAround();
    if (request === 'emergency' && reply.granted && reply.landingEnd) this.cabin?.notifyEmergency(reply.landingEnd.airportId);
    const end = reply.landingEnd;
    this.events.emit({
      type: 'towerExchange',
      request,
      granted: reply.granted,
      airportId: end?.airportId ?? null,
      runway: end?.runway ?? null,
    });
    this.snapshotDirty = true;
  }

  /** 重飛：取消原落地跑道，爬升離開進場錐形區前不再判定為進場，改給爬升指引 */
  private beginGoAround(): void {
    this.landingEnd = null;
    this.approach = null;
    this.goAroundHold = true;
    this.cabin?.notifyGoAround();
    if (this.phase === 'approach' || this.phase === 'final' || this.phase === 'descent') {
      this.events.emit({ type: 'flightPhaseChanged', from: this.phase, to: 'climb' });
      this.phase = 'climb';
    }
    this.callouts.reset();
    this.center.clearCooldown('unstable');
    this.center.post({
      text: '重飛：推油門到起飛推力、抬頭約 15 度，正爬升後收起落架。',
      speech: '重飛，推油門，抬頭十五度',
      channel: 'guide',
      priority: 'advice',
      key: 'goAroundHowTo',
      cooldownSec: 20,
    });
  }

  /** 目前可用的無線電選單項目 */
  private towerMenu(): readonly TowerMenuItem[] {
    return towerMenuFor({
      onGround: this.lastTelemetry?.onGround ?? true,
      hasFlown: this.hasFlown,
      approachAssigned: this.landingEnd !== null,
      emergency: this.atc.inEmergency,
    });
  }

  /** 送出一段無線電通話 */
  private transmit(m: RadioMessage): void {
    const channel = m.station === 'pilot' || m.station === 'copilot' ? 'pilot' : m.station === 'traffic' ? 'traffic' : 'tower';
    this.center.post({
      text: m.text,
      speech: m.speech,
      channel,
      priority: m.priority,
      speaker: m.speaker,
      durationSec: m.station === 'tower' || m.station === 'approach' || m.station === 'ground' ? 9 : undefined,
    });
    if (m.effect) this.applyAtcEffect(m.effect);
  }

  private applyAtcEffect(effect: AtcEffect): void {
    if (effect === 'takeoffCleared') this.takeoffCleared = true;
    else if (effect === 'takeoffCancelled') this.takeoffCleared = false;
    else if (effect === 'approachCancelled') this.landingEnd = null;
    else this.beginGoAround();
  }

  /** 回應航管指示：0 複誦、1 請再說一次、2 無法遵守 */
  public respondReadback(choice: number): boolean {
    const handled = this.atc.respond(choice);
    if (handled) this.snapshotDirty = true;
    return handled;
  }

  /**
   * 鍵盤：T 無線電選單／按住說話、H 重複提示、選單開啟時數字鍵選擇、Esc 關閉；
   * 航管等待複誦時（選單未開）1～3 回應。
   * @returns 是否已處理（已處理的按鍵不再傳給飛行控制）
   */
  public handleKeyDown(code: string, repeat: boolean): boolean {
    if (code === 'KeyT') {
      if (repeat) return true;
      this.unlock();
      if (this.settings.voiceInput && this.speechIn?.supported) {
        this.openMenu();
        this.speechIn.start();
      } else if (this.menuOpen) {
        this.closeMenu();
      } else {
        this.openMenu();
      }
      return true;
    }
    if (code === 'KeyH') {
      if (!repeat) this.repeatNextStep();
      return true;
    }
    if (this.menuOpen) {
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(code);
      if (m) {
        const item = this.towerMenu()[Number(m[1]) - 1];
        if (item && !repeat) {
          this.closeMenu();
          this.requestTower(item.request);
        }
        return true;
      }
      if (code === 'Escape') {
        this.closeMenu();
        return true;
      }
    } else {
      const m = /^(?:Digit|Numpad)([1-3])$/.exec(code);
      if (m && !repeat) return this.respondReadback(Number(m[1]) - 1);
    }
    return false;
  }

  public handleKeyUp(code: string): boolean {
    if (code === 'KeyT') {
      if (this.listening) this.speechIn?.stop();
      return true;
    }
    return false;
  }

  public getSnapshot(): GuidanceSnapshot {
    return {
      phase: this.phase,
      phaseLabel: FLIGHT_PHASE_LABELS[this.phase],
      nextStep: this.center.getNextStep(),
      approach: this.approachIndicator(),
      subtitles: this.center.getSubtitles(),
      radio: {
        menuOpen: this.menuOpen,
        menu: this.menuOpen ? this.towerMenu().map((i) => i.label) : [],
        readback: this.atc.getPrompt(),
        listening: this.listening,
        interim: this.interim,
        voiceInputSupported: !!this.speechIn?.supported,
        voiceInputEnabled: this.settings.voiceInput,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 每幀更新
  // ---------------------------------------------------------------------------

  public update(f: GuidanceFrame): void {
    const t = f.telemetry;
    this.lastTelemetry = t;
    this.lastX = f.x;
    this.lastZ = f.z;
    if (this.center.update(f.dt)) this.snapshotDirty = true;

    if (this.menuOpen && !this.listening) {
      this.menuTimer += f.dt;
      if (this.menuTimer > MENU_TIMEOUT) this.closeMenu();
    }

    // 自動報高（每幀檢查，避免漏掉門檻）
    this.hudCallout.ageSec += f.dt;
    if (this.settings.callouts) {
      for (const text of this.callouts.update(t.aglFeet, t.verticalSpeedFpm, t.gearDeployed, t.onGround, t.throttlePct)) {
        this.center.post({ text, channel: 'callout', priority: 'caution', durationSec: 2.5 });
        this.hudCallout.text = calloutHudText(text);
        this.hudCallout.ageSec = 0;
      }
    }

    this.adviseTimer += f.dt;
    if (this.adviseTimer >= ADVISE_INTERVAL) {
      this.adviseTimer = 0;
      this.evaluate(f);
    }

    this.updateRadio(f);
    this.updateCabin(f);

    this.snapshotTimer += f.dt;
    if (this.snapshotListener && this.snapshotDirty && this.snapshotTimer >= SNAPSHOT_INTERVAL) {
      this.snapshotTimer = 0;
      this.snapshotDirty = false;
      this.snapshotListener(this.getSnapshot());
    }
  }

  /** 無線電通話：節奏用實際時間，時間加速時不會連珠炮 */
  private updateRadio(f: GuidanceFrame): void {
    const messages = this.atc.update({
      dt: f.realDt ?? f.dt,
      telemetry: f.telemetry,
      x: f.x,
      z: f.z,
      phase: this.phase,
      hasFlown: this.hasFlown,
      takeoffCleared: this.takeoffCleared,
      landingEnd: this.landingEnd,
      approach: this.approach,
      missionActive: this.missionActive,
      destinationId: this.destinationId,
      airports: this.getAirportList(),
      chatter: this.settings.radioChatter && this.unlocked,
      cabinSpeaking: this.cabin?.midLine ?? false,
    });
    for (const m of messages) this.transmit(m);
    // 複誦倒數條每 0.12 秒更新一次；結束時也要通知畫面收起
    const prompting = this.atc.getPrompt() !== null;
    if (prompting || prompting !== this.wasPrompting) this.snapshotDirty = true;
    this.wasPrompting = prompting;
  }

  /** 機長對乘客的廣播：在無線電與指引都安靜時逐句播放 */
  private updateCabin(f: GuidanceFrame): void {
    this.cabinTimer += f.realDt ?? f.dt;
    if (this.cabinTimer < CABIN_INTERVAL) return;
    const dt = this.cabinTimer;
    this.cabinTimer = 0;
    const info = this.settings.captainPa ? (this.cabinInfo?.() ?? null) : null;
    if (!info) {
      this.cabin?.reset();
      return;
    }
    if (!this.cabin) {
      if (!this.cabinRequested) {
        this.cabinRequested = true;
        import('./cabin/cabinDirector')
          .then((m) => (this.cabin = new m.CabinDirector()))
          .catch((err) => console.warn('[廣播] 機長廣播模組載入失敗，略過機上廣播', err));
      }
      return;
    }
    const out = this.speechOut;
    const actions = this.cabin.update({
      dt,
      telemetry: f.telemetry,
      x: f.x,
      z: f.z,
      phase: this.phase,
      takeoffCleared: this.takeoffCleared && !this.hasFlown,
      landingEnd: this.landingEnd,
      approach: this.approach,
      missionActive: this.missionActive,
      destinationId: this.destinationId,
      airports: this.getAirportList(),
      radioBusy: this.atc.busy,
      speaking: (lang) => (out?.canSpeak(lang) ? out.isSpeaking : null),
      info,
    });
    for (const a of actions) {
      if (a.kind === 'chime') {
        this.events.emit({ type: 'cabinChime', chime: a.chime });
        continue;
      }
      this.center.post({
        text: a.line.text,
        speech: a.line.speech,
        lang: a.line.lang,
        channel: 'cabin',
        priority: 'info',
        speaker: a.line.lang === 'en' ? 'Captain' : undefined,
        // 同一則廣播逐句更新同一行字幕
        key: 'cabinPa',
        cooldownSec: 0,
        durationSec: a.sec + 1.5,
      });
    }
  }

  public dispose(): void {
    this.unsubscribe();
    this.speechIn?.dispose();
    this.speechOut?.dispose();
    this.center.dispose();
    this.snapshotListener = null;
  }

  // ---------------------------------------------------------------------------
  // 內部
  // ---------------------------------------------------------------------------

  private evaluate(f: GuidanceFrame): void {
    const t = f.telemetry;
    const altM = t.altitudeFeet * 0.3048;
    // 進場幾何：塔台指定的跑道優先，否則自動偵測
    let g: ApproachGeometry | null = null;
    if (this.goAroundHold && (t.onGround || t.aglFeet >= 1500)) this.goAroundHold = false;
    if (this.goAroundHold) {
      // 重飛爬升中：略過進場偵測
    } else if (this.landingEnd) {
      const lg = approachGeometry(this.landingEnd, f.x, f.z, altM);
      if (lg.along < 0 && -lg.along < 25_000 && Math.abs(lg.locDevDeg) < 25 && Math.abs(headingDiff(t.headingDeg, this.landingEnd.headingDeg)) < 60) {
        g = lg;
      }
    }
    if (!g && !t.onGround && !this.goAroundHold) g = detectApproachEnd(this.getAirportList(), f.x, f.z, altM, t.headingDeg);
    if (g?.end.airportId !== this.approach?.end.airportId || g?.end.runway !== this.approach?.end.runway) this.snapshotDirty = true;
    else if (g) this.snapshotDirty = true;
    this.approach = g;

    const prevPhase = this.phase;
    this.phase = nextFlightPhase(prevPhase, { telemetry: t, hasFlown: this.hasFlown, approachDistanceM: g ? g.distanceM : null });
    if (!t.onGround && !t.crashed) this.hasFlown = true;
    if (this.phase !== prevPhase) {
      this.events.emit({ type: 'flightPhaseChanged', from: prevPhase, to: this.phase });
      this.snapshotDirty = true;
      // 落地減速完成：清除本次落地許可
      if (prevPhase === 'rollout' && (this.phase === 'taxi' || this.phase === 'parked')) this.landingEnd = null;
    }

    const advice = adviseFlight({
      phase: this.phase,
      telemetry: t,
      hasFlown: this.hasFlown,
      takeoffCleared: this.takeoffCleared,
      landingEnd: this.landingEnd,
      approach: g,
      x: f.x,
      z: f.z,
      missionActive: this.missionActive,
      guideSpeeds: this.guideSpeeds,
      pilotMode: this.pilotMode,
      flightAssist: this.flightAssist,
      navTarget: this.navTarget,
      airports: this.getAirportList(),
      ...this.goalSource?.(),
    });
    this.center.setNextStep(advice.nextStep);
    if (advice.nextStep?.text !== this.lastNextStepText) {
      this.lastNextStepText = advice.nextStep?.text ?? null;
      this.snapshotDirty = true;
    }
    for (const m of advice.messages) this.center.post(m);
  }

  private approachIndicator(): ApproachIndicator | null {
    const g = this.approach;
    if (!g || (this.phase !== 'approach' && this.phase !== 'final' && this.phase !== 'descent')) return null;
    return {
      airportName: g.end.airportName,
      runway: g.end.runway,
      distanceKm: g.distanceM / 1000,
      glideDevDeg: g.glideDevDeg,
      locDevDeg: g.locDevDeg,
      targetHeightFt: g.targetHeightM / 0.3048,
    };
  }

  private repeatNextStep(): void {
    this.unlock();
    const step = this.center.getNextStep();
    const text = step ? `下一步：${step.text}${step.keyHint ? `（${step.keyHint}）` : ''}` : '目前沒有建議操作，自由飛行中。';
    this.center.post({ text, speech: step ? `下一步，${step.text.replace(/[（(].*?[)）]/g, '')}` : text, channel: 'guide', priority: 'advice' });
  }

  private openMenu(): void {
    this.menuOpen = true;
    this.menuTimer = 0;
    this.snapshotDirty = true;
  }

  private closeMenu(): void {
    this.menuOpen = false;
    this.snapshotDirty = true;
  }

  private handleVoiceResult(alternatives: string[]): void {
    let intent: VoiceIntent | null = null;
    let heard = alternatives[0] ?? '';
    for (const alt of alternatives) {
      intent = parseVoiceCommand(alt);
      if (intent) {
        heard = alt;
        break;
      }
    }
    this.closeMenu();
    if (!intent) {
      this.center.post({ text: `「${heard || '……'}」`, channel: 'pilot', speech: '' });
      this.center.post({
        text: '沒聽懂，請再說一次（例如「請求起飛」），或按 T 後用數字鍵選擇。',
        speech: '沒聽懂，請再說一次',
        channel: 'guide',
        priority: 'advice',
        key: 'voiceUnknown',
        cooldownSec: 3,
      });
      return;
    }
    if (intent.kind !== 'tower') this.center.post({ text: `「${heard}」`, channel: 'pilot', speech: '' });
    this.performIntent(intent);
  }

  /** 執行語音意圖（也供測試呼叫） */
  public performIntent(intent: VoiceIntent): void {
    const t = this.lastTelemetry;
    const ack = (text: string) => this.center.post({ text, channel: 'guide', priority: 'info', durationSec: 3 });
    switch (intent.kind) {
      case 'tower':
        this.requestTower(intent.request);
        break;
      case 'readback':
        if (!this.respondReadback(intent.choice)) ack('目前沒有需要複誦的指示。');
        break;
      case 'gear':
        if (t && t.gearDeployed !== intent.down) {
          if (!intent.down && t.onGround) {
            ack('地面上無法收起落架。');
          } else {
            this.actions.toggleGear();
            ack(intent.down ? '起落架放下。' : '起落架收上。');
          }
        } else {
          ack(intent.down ? '起落架已在放下位置。' : '起落架已收上。');
        }
        break;
      case 'flaps':
        this.actions.stepFlaps(intent.direction);
        ack(intent.direction > 0 ? '襟翼放下一段。' : '襟翼收上一段。');
        break;
      case 'autobrake':
        this.actions.cycleAutobrake();
        ack('切換自動煞車檔位。');
        break;
      case 'speedbrake':
        this.actions.toggleSpeedbrake();
        ack('切換減速板。');
        break;
      case 'autopilot':
        this.actions.setPilotMode?.(intent.enabled ? 'autopilot' : 'manual');
        ack(intent.enabled ? '切換為自動駕駛模式。' : '切換為手動駕駛模式。');
        break;
      case 'autoland': {
        const ok = this.actions.engageAutoland?.() ?? false;
        ack(ok ? '已啟動自動進場降落程序。' : '目前無法啟動自動降落。');
        break;
      }
      case 'flightAssist':
        this.actions.setFlightAssist?.(intent.enabled);
        ack(intent.enabled ? '已開啟手動飛行輔助指引。' : '已關閉手動飛行輔助指引。');
        break;
      case 'nextStep':
        this.repeatNextStep();
        break;
      case 'status':
        if (t) {
          const alt = Math.round(t.altitudeFeet / 10) * 10;
          const spd = Math.round(t.airspeedKnots);
          const hdg = Math.round(t.headingDeg) || 360;
          this.center.post({
            text: `高度 ${alt.toLocaleString('en-US')} 呎，空速 ${spd} 節，航向 ${String(hdg).padStart(3, '0')}，${FLIGHT_PHASE_LABELS[this.phase]}階段。`,
            speech: `高度 ${alt} 呎，空速 ${spd} 節，航向 ${hdg} 度`,
            channel: 'guide',
            priority: 'advice',
          });
        }
        break;
    }
  }

  private handleEvent(e: GameEvent): void {
    switch (e.type) {
      case 'reset':
        this.center.reset();
        this.callouts.reset();
        this.atc.reset();
        this.cabin?.reset();
        this.phase = 'parked';
        this.hasFlown = false;
        this.takeoffCleared = false;
        this.landingEnd = null;
        this.approach = null;
        this.goAroundHold = false;
        this.lastNextStepText = null;
        this.closeMenu();
        return;
      case 'liftoff':
        this.atc.notifyLiftoff(this.takeoffCleared, this.missionActive);
        return;
      case 'touchdown':
        this.reportLanding(e.sinkRateFpm, e.airspeedKnots, e.onRunway, e.hard);
        return;
      case 'stall':
        if (e.active) {
          this.center.post({ text: '失速！推桿降低機頭、推油門加速。', speech: '失速，推桿，加油門', channel: 'guide', priority: 'warning', key: 'stall', cooldownSec: 5 });
        }
        return;
      case 'tailStrike':
        this.center.post({ text: '機尾觸地！抬頭角請保持在 10 度以內。', speech: '機尾觸地', channel: 'guide', priority: 'caution', key: 'tailStrike', cooldownSec: 10 });
        return;
      case 'crash':
        this.center.post({ text: `飛機損毀：${e.reason}。按 R 重置。`, speech: '飛機損毀，按 R 重置', channel: 'guide', priority: 'warning' });
        return;
      default:
        this.handleExternalEvent(e as unknown as { type: string } & Record<string, unknown>);
    }
  }

  /**
   * 其他工作串的事件（任務、天候）：不引入對方型別，避免合併順序相依。
   * 欄位不存在時略過。
   */
  private handleExternalEvent(e: { type: string } & Record<string, unknown>): void {
    const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
    switch (e.type) {
      case 'missionStarted':
        this.missionActive = true;
        return;
      case 'missionCompleted':
      case 'missionFailed':
      case 'missionAborted':
        this.missionActive = false;
        return;
      case 'missionObjective':
        // 目標文字只供狀態判斷；字幕與朗讀統一用 missionPrompt，避免每個目標念兩次（與任務串約定）
        this.missionActive = true;
        return;
      case 'missionPrompt': {
        const text = str(e.text);
        if (text) {
          this.center.post({
            text,
            channel: 'mission',
            priority: e.priority === 'warning' ? 'warning' : 'advice',
            key: `mission:${text}`,
            cooldownSec: 8,
          });
        }
        return;
      }
      case 'weatherChanged': {
        const label = str(e.toLabel) ?? str(e.label) ?? (typeof e.to === 'object' && e.to ? str((e.to as Record<string, unknown>).label) : null);
        if (label) {
          const ap = this.nearestAirportId();
          this.center.post({
            text: `${CALLSIGN}，${ap ? towerName(ap) : '塔台'}，天氣轉為${label}，請注意。`,
            speech: `${CALLSIGN_SPEECH}，天氣轉為${label}，請注意`,
            channel: 'tower',
            priority: 'advice',
            key: 'weatherChanged',
            cooldownSec: 20,
          });
        }
        return;
      }
      default:
        return;
    }
  }

  private nearestAirportId(): string | null {
    let best: WorldAirport | null = null;
    let bestD = Infinity;
    for (const a of this.getAirportList()) {
      const d = Math.hypot(a.x - this.lastX, a.z - this.lastZ);
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best?.id ?? null;
  }

  private reportLanding(sinkRateFpm: number, airspeedKnots: number, onRunway: boolean, hard: boolean): void {
    const report = computeLandingReport(this.getAirportList(), this.lastX, this.lastZ, sinkRateFpm, airspeedKnots, onRunway, hard);
    this.events.emit({ type: 'landingReport', ...report });
    const parts = [`下沉率 ${Math.round(report.sinkRateFpm)} 呎／分`];
    if (report.centerlineOffsetM !== null) parts.push(`偏離中心線 ${report.centerlineOffsetM.toFixed(1)} 公尺`);
    if (report.touchdownDistanceM !== null) parts.push(`距跑道頭 ${Math.round(report.touchdownDistanceM)} 公尺`);
    this.center.post({
      text: `落地評分：${report.grade}（${report.score} 分）。${parts.join('、')}。`,
      speech: `落地評分，${report.grade}，${report.score} 分`,
      channel: 'guide',
      priority: 'advice',
      durationSec: 9,
    });
    if (report.onRunway) {
      this.atc.notifyTouchdown(report.airportId, this.landingEnd !== null);
      this.cabin?.notifyTouchdown(report.airportId, hard || report.grade === '重落地');
    }
  }
}

/**
 * 落地評分（純函式）。
 * 標準為遊戲設計值：下沉率 ≤ 240 fpm 柔和、≤ 400 良好、≤ 600 普通；
 * 接地區以跑道頭後 150～750 m 為佳（跑道接地區標線範圍約 900 m，需驗證）。
 */
export function computeLandingReport(
  airports: readonly WorldAirport[],
  x: number,
  z: number,
  sinkRateFpm: number,
  airspeedKnots: number,
  onRunway: boolean,
  hard: boolean,
): LandingReport {
  let airportId: string | null = null;
  let runway: string | null = null;
  let centerlineOffsetM: number | null = null;
  let touchdownDistanceM: number | null = null;
  for (const a of airports) {
    for (const end of runwayEnds(a)) {
      const g = approachGeometry(end, x, z, end.elevationM);
      if (g.along >= -60 && g.along <= end.lengthM && Math.abs(g.cross) <= a.width_m * 0.5 + 40) {
        // 同一跑道兩端都會命中：取接地點離跑道頭較近的一端（即落地方向）
        if (touchdownDistanceM === null || g.along < touchdownDistanceM) {
          airportId = a.id;
          runway = end.runway;
          centerlineOffsetM = Math.abs(g.cross);
          touchdownDistanceM = Math.max(0, g.along);
        }
      }
    }
  }

  let score = 100;
  // 下沉率：240 fpm 以內不扣分，之後每 10 fpm 扣 1 分
  score -= Math.max(0, (sinkRateFpm - 240) / 10);
  if (centerlineOffsetM !== null) score -= Math.max(0, centerlineOffsetM - 3) * 2;
  if (touchdownDistanceM !== null) {
    if (touchdownDistanceM < 150) score -= (150 - touchdownDistanceM) / 10;
    else if (touchdownDistanceM > 750) score -= (touchdownDistanceM - 750) / 25;
  }
  if (!onRunway) score -= 50;
  if (hard) score -= 20;
  score = Math.round(Math.max(0, Math.min(100, score)));

  let grade: LandingGrade;
  if (!onRunway) grade = '跑道外';
  else if (hard || sinkRateFpm > 600) grade = '重落地';
  else if (sinkRateFpm <= 240 && score >= 85) grade = '優秀';
  else if (sinkRateFpm <= 400 && score >= 65) grade = '良好';
  else grade = '普通';

  return { sinkRateFpm, airspeedKnots, onRunway, airportId, runway, centerlineOffsetM, touchdownDistanceM, grade, score };
}
