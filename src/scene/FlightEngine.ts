import * as THREE from 'three';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  cycleAutobrake,
  cycleFlaps,
  FIXED_TIME_STEP,
  getAircraftProfile,
  setControlLaw,
  stepFlaps,
  stepFlightPhysics,
  toggleLandingGear,
  type AircraftPhysicsState,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import {
  DEFAULT_AIRCRAFT_ID,
  getAircraftEntry,
  type AircraftCatalogEntry,
  type BuiltInAircraftId,
} from '../sim/aircraftCatalog';
import type { AutopilotController, AutopilotStatus, PilotMode } from '../sim/autopilot';
import type { FlightAssistCue } from '../guidance/flightAssist';
import { FlightAssistVisuals } from './flightAssistVisuals';
import { FlightInputController, type FlightAction, type GamepadSnapshot } from './flightInput';
import { sampleTerrainHeight, WORLD_CONFIG, getAirports, getWorldLayout } from '../sim/terrainData';
import { defaultDepartureEnd, scenarioSpawnSpec, type StartScenario } from '../sim/scenarioSpawn';
import { WeatherController } from './engine/WeatherController';
import { PilotController, type NavTarget } from './engine/PilotController';
import { InputBindings } from './engine/InputBindings';
import { createAircraftRig, type AircraftRig, type CustomGlbOptions } from './aircraftBuilder';
import { VIEW_CONFIG, createEnvironmentRig, type EnvironmentRig, type TimeOfDay } from './environmentRig';
import { createProceduralTextures, type ProceduralTexturePack } from './proceduralTextures';
import { buildIslandWorld, type IslandWorldBundle } from './terrainMesh';
import { GameAudio } from '../audio/GameAudio';
import type { AudioStatus } from '../audio/AudioMixer';
import { DEFAULT_AUDIO_VOLUMES, type AudioVolumes, type SoundZone } from '../audio/audioMath';
import { CAMERA_MODES, CameraRig, type CameraMode, type CameraTargetPose } from './cameraRig';
import { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import type { NavPose } from '../game/navMath';
import { PerfMonitor, type FullPerfStats } from '../game/perfMonitor';
import { detectFlightEvents } from '../sim/flightEvents';
import { FixedStepAccumulator } from '../sim/fixedStep';
import { FlightFeedback } from './flightFeedback';
import type { WeatherSettings } from '../sim/wind';
import { MissionRunner, type MissionFrame } from '../game/missions/missionRunner';
import { buildMissionCatalog, missionSpawnSpec } from '../game/missions/missionCatalog';
import type { MissionDefinition } from '../game/missions/missionTypes';
import { createSpawnState } from '../sim/spawn';
import { MissionMarker } from './missionMarker';
import { GuidanceSystem } from '../guidance/GuidanceSystem';
import type { GuidanceSettings } from '../guidance/guidanceTypes';
import type { WeatherMode, WeatherStatus } from '../sim/weather';

export type { CameraMode } from './cameraRig';
export type QualityPreset = 'high' | 'medium' | 'low';
export type { StartScenario } from '../sim/scenarioSpawn';

export interface EngineInitialOptions {
  aircraftId?: BuiltInAircraftId;
  pilotMode?: PilotMode;
  flightAssist?: boolean;
}

export interface EngineCallbacks {
  onTelemetry: (telemetry: FlightTelemetry) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onWebglContextLost?: () => void;
  /** 音訊狀態改變（idle 尚未啟用、running 播放中、suspended 暫停、unavailable 不支援） */
  onAudioStatusChange?: (status: AudioStatus) => void;
  /** 天候狀態（約每 0.5 秒或型態改變時通知） */
  onWeatherStatus?: (status: WeatherStatus) => void;
  /** 自動駕駛狀態更新 */
  onAutopilotStatus?: (status: AutopilotStatus) => void;
  /** 手動飛行輔助提示更新 */
  onFlightAssistCue?: (cue: FlightAssistCue) => void;
  /** 機型切換通知 */
  onAircraftChange?: (entry: AircraftCatalogEntry) => void;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class FlightEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly isSoftwareGl: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly textures: ProceduralTexturePack;
  private readonly world: IslandWorldBundle;
  private readonly aircraft: AircraftRig;
  private readonly envRig: EnvironmentRig;
  /** 鏡頭震動與粒子特效（訂閱遊戲事件） */
  private readonly feedback: FlightFeedback;
  private readonly _drawSize = new THREE.Vector2();

  private physics: AircraftPhysicsState;
  /** 天候、燈光模式與物理風場 */
  private readonly weather: WeatherController;
  private mouseFlightEnabled = false;

  /** 遊戲事件匯流排：聲音、回饋、教學、塔台由此訂閱 */
  public readonly events = new EventBus<GameEvent>();
  /** 遊戲音訊（訂閱上方事件；引擎聲定位在機型設定的引擎位置） */
  private readonly audio: GameAudio;
  /** 飛行任務（訂閱上方事件判定進度，並發送任務事件） */
  public readonly missions = new MissionRunner(this.events, getAirports);
  /** 任務目標的 3D 標記 */
  private readonly missionMarker = new MissionMarker();
  /** 3D 手動飛行輔助走廊與導入點浮標 */
  private readonly flightAssistVisuals = new FlightAssistVisuals();
  /** 自動駕駛與手動飛行輔助 */
  private readonly pilot: PilotController;
  private currentAircraft: AircraftCatalogEntry;
  private lastAssistEmitMs = 0;
  private missionCatalog: MissionDefinition[] | null = null;
  /** 上一幀遙測（事件比對用；重置後為 null） */
  private prevTelemetry: FlightTelemetry | null = null;

  // Input state
  /** 鍵盤、滑鼠、手把與搖桿的整合輸入 */
  public readonly input = new FlightInputController();
  /**
   * 飛行指引與語音互動（下一步提示、自動報高、塔台對話、語音輸入輸出）。
   * 任務、天候、地圖系統可呼叫 guidance.post()、setDestination()、setWeatherReporter()，見 docs/guidance.md。
   */
  public readonly guidance = new GuidanceSystem(this.events, {
    toggleGear: () => this.toggleGearSetting(),
    stepFlaps: (direction) => this.stepFlapsSetting(direction),
    cycleAutobrake: () => this.cycleAutobrakeSetting(),
    toggleSpeedbrake: () => this.input.toggleSpeedbrake(),
    setPilotMode: (mode) => this.setPilotMode(mode),
    engageAutoland: () => this.engageAutoland(),
    setFlightAssist: (enabled) => this.setFlightAssistEnabled(enabled),
  });
  /** 語音朗讀音量換算用（總音量 × 無線電音軌） */
  private speechMuted = false;
  private speechVolumes: AudioVolumes = { ...DEFAULT_AUDIO_VOLUMES };
  /** 固定步長累加器（120 Hz） */
  private readonly stepper = new FixedStepAccumulator(FIXED_TIME_STEP, 40);
  /** 上一個與目前物理步的重心位置與姿態，用於畫面內插 */
  private readonly prevPos = new THREE.Vector3();
  private readonly prevQuat = new THREE.Quaternion();
  /** 內插後的渲染姿態（重心位置） */
  private readonly renderPos = new THREE.Vector3();
  private readonly renderQuat = new THREE.Quaternion();
  /** 內插後的根節點位置 */
  private readonly renderRootPos = new THREE.Vector3();
  /** 提供給相機的姿態（參照上方三個向量） */
  private readonly pose: CameraTargetPose = {
    position: this.renderPos,
    quaternion: this.renderQuat,
    rootPosition: this.renderRootPos,
  };

  /** 三種視角的相機控制 */
  private readonly cameraRig: CameraRig;
  /** 效能統計（F3 效能面板） */
  private readonly perf = new PerfMonitor();

  // Loop & timing state
  private frameId = 0;
  private disposed = false;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private lastHudEmitMs = 0;

  /** 鍵盤、指標與視窗事件 */
  private readonly bindings: InputBindings;

  constructor(container: HTMLElement, callbacks: EngineCallbacks, initialOptions: EngineInitialOptions = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.currentAircraft = getAircraftEntry(initialOptions.aircraftId ?? DEFAULT_AIRCRAFT_ID);
    this.pilot = new PilotController(
      {
        guidance: this.guidance,
        missions: this.missions,
        getPhysics: () => this.physics,
        getTelemetry: () => this.prevTelemetry,
        getAircraft: () => this.currentAircraft,
        onAutopilotStatus: (st) => this.callbacks.onAutopilotStatus?.(st),
        onFlightAssistCue: (cue) => this.callbacks.onFlightAssistCue?.(cue),
      },
      initialOptions.flightAssist ?? true,
    );
    this.audio = new GameAudio(
      this.events,
      this.currentAircraft.config.engines.map((e) => e.position)
    );
    this.audio.onStatusChange = (status) => this.callbacks.onAudioStatusChange?.(status);
    this.isSoftwareGl = detectSoftwareWebGL();

    // Renderer configured with modern THREE.PCFShadowMap (0 deprecation warnings)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      // 北台灣大世界：對數深度緩衝避免 90 km 視距下遠處地形閃爍（與遊戲優化工作串協調後加入）
      logarithmicDepthBuffer: VIEW_CONFIG.logarithmicDepth,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.dataset.testid = 'flight-canvas';
    container.appendChild(this.renderer.domElement);

    // Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.35, VIEW_CONFIG.far);
    this.cameraRig = new CameraRig(this.camera);

    // Build textures, environment, coastal metropolis + airport, and Airbus commercial airliner
    this.textures = createProceduralTextures(
      this.renderer.capabilities.getMaxAnisotropy()
    );
    this.envRig = createEnvironmentRig(this.scene, this.renderer, this.isSoftwareGl);
    this.world = buildIslandWorld(this.textures, this.isSoftwareGl);
    this.scene.add(this.world.group);

    this.aircraft = createAircraftRig(this.textures);
    this.scene.add(this.aircraft.root);
    this.scene.add(this.aircraft.contactShadow);
    this.feedback = new FlightFeedback(this.events, this.scene);
    this.scene.add(this.missionMarker.group);
    this.scene.add(this.flightAssistVisuals.group);
    this.weather = new WeatherController({
      scene: this.scene,
      events: this.events,
      envRig: this.envRig,
      world: this.world,
      getPhysics: () => this.physics,
      onStatus: (st) => this.callbacks.onWeatherStatus?.(st),
    });
    // 塔台通話附上目前天候（PR #17／#18 約定：後合併者補接）
    this.guidance.setWeatherReporter(() => this.getWeatherReport());
    this.guidance.setGuideSpeeds(this.currentAircraft.guideSpeeds);
    this.guidance.setFlightAssist(this.pilot.flightAssistEnabled);

    // Initialize selected aircraft parked cleanly on Runway 36 threshold
    this.physics = createInitialAircraftState(this.currentAircraft.config);
    this.cameraRig.setAircraftView(this.currentAircraft.config.pilotEye, this.currentAircraft.camera);
    if (this.currentAircraft.id !== DEFAULT_AIRCRAFT_ID) {
      void this.aircraft.selectAircraft(this.currentAircraft);
    }
    this.resetInterpolation();
    this.syncAircraftTransform();
    this.cameraRig.snapChase(this.pose);

    document.body.dataset.aircraft = this.currentAircraft.id;

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindings = new InputBindings({
      canvas: this.renderer.domElement,
      input: this.input,
      cameraRig: this.cameraRig,
      guidance: this.guidance,
      audio: this.audio,
      getCameraMode: () => this.cameraMode,
      isMouseFlight: () => this.mouseFlightEnabled,
      onAction: (action) => this.performAction(action),
      onResize: () => this.handleResize(),
      onContextLost: () => this.callbacks.onWebglContextLost?.(),
    });

    this.emitTelemetryNow();

    this.lastTimeMs = performance.now();
    this.tick();
  }

  public setTimeOfDay(mode: TimeOfDay): void {
    this.weather.setTimeOfDay(mode);
  }

  /**
   * 設定天候模式（dynamic 自動演變，或固定型態）。
   * @param immediate true 時立即套用（遊戲啟動時），否則約 6 秒過渡
   */
  public setWeatherMode(mode: WeatherMode, immediate = false): void {
    this.weather.setMode(mode, immediate);
  }

  /** 目前天候狀態（HUD、塔台用） */
  public getWeatherStatus(): WeatherStatus {
    return this.weather.getStatus();
  }

  /** 一句繁中天候描述（供塔台天氣報告；晴朗無特殊時為 null） */
  public getWeatherReport(): string | null {
    return this.weather.getReport();
  }

  public setQuality(quality: QualityPreset): void {
    this.envRig.setShadowQuality(quality, this.isSoftwareGl);
  }

  private get cameraMode(): CameraMode {
    return this.cameraRig.mode;
  }

  public setCameraMode(mode: CameraMode): void {
    const changed = this.cameraRig.mode !== mode;
    this.cameraRig.mode = mode;
    if (changed) this.cameraRig.resetCockpitView();
    this.input.setMouseEnabled(this.mouseFlightEnabled && mode !== 'orbit');
    if (mode === 'chase') {
      this.cameraRig.snapChase(this.pose);
    }
    this.callbacks.onCameraModeChange(mode);
    if (changed) this.events.emit({ type: 'cameraChanged', mode });
  }

  public cycleCameraMode(): void {
    const idx = CAMERA_MODES.indexOf(this.cameraMode);
    const next = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length];
    this.setCameraMode(next);
  }

  public cycleFlapsSetting(): void {
    cycleFlaps(this.physics);
    this.emitTelemetryNow();
  }

  public stepFlapsSetting(direction: 1 | -1): void {
    stepFlaps(this.physics, direction);
    this.emitTelemetryNow();
  }

  public cycleAutobrakeSetting(): void {
    cycleAutobrake(this.physics);
    this.emitTelemetryNow();
  }

  /** 套用玩家的風設定（風向、風速、陣風、亂流）；天候型態的附加風疊加其上，重置飛機後仍保留 */
  public setWeather(weather: WeatherSettings): void {
    this.weather.setPlayerWind(weather);
  }

  public toggleControlLaw(): void {
    setControlLaw(this.physics, this.physics.controlLaw === 'normal' ? 'direct' : 'normal');
    this.emitTelemetryNow();
  }

  public toggleGearSetting(): void {
    toggleLandingGear(this.physics);
    this.emitTelemetryNow();
  }

  public setMouseFlightEnabled(enabled: boolean): void {
    this.mouseFlightEnabled = enabled;
    this.input.setMouseEnabled(enabled && this.cameraMode !== 'orbit');
  }

  public setAudioMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.speechMuted = muted;
    this.applySpeechVolume();
  }

  /** 指引設定（提示、語音朗讀、報高、語音輸入、語速） */
  public setGuidanceSettings(settings: GuidanceSettings): void {
    this.guidance.setSettings(settings);
  }

  private applySpeechVolume(): void {
    const v = this.speechMuted ? 0 : this.speechVolumes.master * this.speechVolumes.radio;
    this.guidance.setSpeechVolume(v);
  }

  /** 鏡頭震動開關（設定面板） */
  public setCameraShakeEnabled(enabled: boolean): void {
    this.feedback.setShakeEnabled(enabled);
  }

  public setAudioVolumes(volumes: AudioVolumes): void {
    this.audio.setVolumes(volumes);
    this.speechVolumes = { ...volumes };
    this.applySpeechVolume();
  }

  /** 環境音區域（世界資料 world_layout 的 sound_zones） */
  public setSoundZones(zones: readonly SoundZone[]): void {
    this.audio.setSoundZones(zones);
  }

  public getAudioStatus(): AudioStatus {
    return this.audio.getStatus();
  }

  public getCurrentAircraft(): AircraftCatalogEntry {
    return this.currentAircraft;
  }

  public getAutopilotStatus(): AutopilotStatus {
    return this.pilot.getStatus();
  }

  private applyAircraftProfile(entry: AircraftCatalogEntry): void {
    this.currentAircraft = entry;
    this.audio.setEnginePositions(entry.config.engines.map((e) => e.position));
    this.cameraRig.setAircraftView(entry.config.pilotEye, entry.camera);
    this.guidance.setGuideSpeeds(entry.guideSpeeds);
    document.body.dataset.aircraft = entry.id;
    this.callbacks.onAircraftChange?.(entry);
  }

  /** 依情境建立起點（目前固定主機場 36 跑道；出發機場選擇於 W1 加入） */
  private createScenarioState(preset: StartScenario, entry: AircraftCatalogEntry): AircraftPhysicsState {
    return createSpawnState(scenarioSpawnSpec(preset, entry.guideSpeeds, defaultDepartureEnd()), entry.config);
  }

  public async selectAircraft(
    id: BuiltInAircraftId,
    scenario: StartScenario = 'runway'
  ): Promise<AircraftCatalogEntry> {
    const entry = getAircraftEntry(id);
    if (this.missions.getStatus() === 'active') {
      this.missions.abort();
    }
    this.applyAircraftProfile(entry);
    this.respawn(this.createScenarioState(scenario, entry));
    await this.aircraft.selectAircraft(entry);
    return entry;
  }

  public startScenario(scenario: StartScenario): void {
    if (this.missions.getStatus() === 'active') {
      this.missions.abort();
    }
    this.respawn(this.createScenarioState(scenario, this.currentAircraft));
  }

  public setPilotMode(mode: PilotMode): void {
    this.pilot.setPilotMode(mode);
  }

  public togglePilotMode(): void {
    this.pilot.togglePilotMode();
  }

  public engageAutoTakeoff(): void {
    this.pilot.engageAutoTakeoff();
  }

  public setAutopilotHold(): void {
    this.pilot.setHold();
  }

  public engageAutoland(): boolean {
    return this.pilot.engageAutoland();
  }

  public adjustAutopilotTargets(patch: Parameters<AutopilotController['adjustTargets']>[0]): void {
    this.pilot.adjustTargets(patch);
  }

  public setFlightAssistEnabled(enabled: boolean): void {
    this.pilot.setFlightAssistEnabled(enabled);
  }

  public toggleFlightAssist(): void {
    this.pilot.toggleFlightAssist();
  }

  public setNavTarget(target: NavTarget): void {
    this.pilot.setNavTarget(target);
  }

  /** 重置飛機；任務進行中或剛結算時改為回到任務起點並重新開始任務 */
  public resetAircraft(): void {
    const def = this.missions.definition;
    if (def && this.startMission(def.id)) return;
    this.respawn(createInitialAircraftState(this.currentAircraft.config));
  }

  /** 任務清單（依目前載入的世界資料產生） */
  public getMissionCatalog(): MissionDefinition[] {
    if (!this.missionCatalog) {
      this.missionCatalog = buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()?.landmarks ?? [] });
    }
    return this.missionCatalog;
  }

  /** 把飛機放到任務起點並開始任務；找不到任務或起點時回傳 false */
  public startMission(id: string): boolean {
    const def = this.getMissionCatalog().find((m) => m.id === id);
    const spec = def ? missionSpawnSpec(def, getAirports()) : null;
    if (!def || !spec) return false;
    this.respawn(createSpawnState(spec, this.currentAircraft.config));
    this.missions.start(def);
    return true;
  }

  /** 放棄進行中的任務，回到自由飛行（飛機留在原地） */
  public abortMission(): void {
    this.missions.abort();
  }

  /** 關閉任務結算，回到自由飛行 */
  public clearMission(): void {
    this.missions.clear();
  }

  private respawn(state: AircraftPhysicsState): void {
    this.physics = state;
    this.pilot.reset();
    this.weather.applyToPhysics(true);
    this.resetInterpolation();
    this.syncAircraftTransform();
    this.cameraRig.snapChase(this.pose);
    this.cameraRig.resetCockpitView();
    this.prevTelemetry = null;
    this.perf.reset();
    this.events.emit({ type: 'reset' });
    this.emitTelemetryNow();
    this.pilot.emit(computeFlightTelemetry(this.physics));
  }

  /** 目前效能統計（F3 效能面板與效能基準量測用） */
  public getPerfStats(): FullPerfStats {
    const info = this.renderer.info;
    return {
      ...this.perf.stats(),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      softwareGl: this.isSoftwareGl,
    };
  }

  /** 全景地圖與小地圖用：飛機目前位置、航向、航跡方向與地速（畫面內插後的位置） */
  public getNavPose(): NavPose {
    const v = this.physics.velocity;
    const gsMs = Math.hypot(v.x, v.z);
    const t = this.prevTelemetry;
    const headingDeg = t ? t.headingDeg : 0;
    let trackDeg = headingDeg;
    if (gsMs > 2) {
      trackDeg = THREE.MathUtils.radToDeg(Math.atan2(v.x, -v.z));
      if (trackDeg < 0) trackDeg += 360;
    }
    return {
      x: this.renderPos.x,
      z: this.renderPos.z,
      headingDeg,
      trackDeg,
      groundSpeedKt: gsMs / (1852 / 3600),
      altitudeFt: this.renderPos.y * 3.28084,
    };
  }

  public async loadCustomGlb(
    file: File,
    options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId }
  ): Promise<{ name: string; triangleCount: number }> {
    if (options?.physicsAircraftId && options.physicsAircraftId !== this.currentAircraft.id) {
      const entry = getAircraftEntry(options.physicsAircraftId);
      if (this.missions.getStatus() === 'active') this.missions.abort();
      this.applyAircraftProfile(entry);
      this.respawn(createInitialAircraftState(entry.config));
    }
    return this.aircraft.loadCustomGlb(file, options);
  }

  public restoreDefaultAircraft(): void {
    void this.aircraft.selectAircraft(this.currentAircraft);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private performAction(action: FlightAction): void {
    switch (action) {
      case 'cycleCamera':
        this.cycleCameraMode();
        break;
      case 'reset':
        this.resetAircraft();
        break;
      case 'flapsDown':
        this.stepFlapsSetting(1);
        break;
      case 'flapsUp':
        this.stepFlapsSetting(-1);
        break;
      case 'toggleGear':
        this.toggleGearSetting();
        break;
      case 'toggleSpeedbrake':
        this.input.toggleSpeedbrake();
        break;
      case 'toggleControlLaw':
        this.toggleControlLaw();
        break;
      case 'cycleAutobrake':
        this.cycleAutobrakeSetting();
        break;
      case 'togglePilotMode':
        this.togglePilotMode();
        break;
      case 'toggleAutoland':
        if (!this.engageAutoland()) {
          this.guidance.announce('找不到可用進場跑道，無法啟動自動降落');
        }
        break;
      case 'toggleFlightAssist':
        this.toggleFlightAssist();
        break;
    }
  }

  /** 讀取瀏覽器的遊戲手把狀態（不支援時回傳空陣列） */
  private readGamepads(): ReadonlyArray<GamepadSnapshot | null> {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
    try {
      return navigator.getGamepads();
    } catch {
      return [];
    }
  }

  private resetInterpolation(): void {
    this.stepper.reset();
    this.prevPos.copy(this.physics.position);
    this.prevQuat.copy(this.physics.quaternion);
    this.renderPos.copy(this.physics.position);
    this.renderQuat.copy(this.physics.quaternion);
    this.renderRootPos
      .copy(getAircraftProfile(this.physics.config).rootOffsetFromCg)
      .applyQuaternion(this.renderQuat)
      .add(this.renderPos);
  }

  /** 以內插後的姿態更新飛機根節點（物理位置為重心，需加回根節點偏移） */
  private syncAircraftTransform(): void {
    this.aircraft.root.position.copy(this.renderRootPos);
    this.aircraft.root.quaternion.copy(this.renderQuat);
  }

  private emitTelemetryNow(): void {
    const telemetry = computeFlightTelemetry(this.physics);
    this.callbacks.onTelemetry(telemetry);
  }

  private afterDraw(cb: () => void): void {
    if (this.disposed) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 80);
    }
  }

  private readonly tick = (): void => {
    if (this.disposed) return;

    const nowMs = performance.now();
    const rawDt = Math.max(0.001, (nowMs - this.lastTimeMs) / 1000);
    this.lastTimeMs = nowMs;

    const simSpan = Math.min(rawDt, 0.25);
    this.elapsedSec += simSpan;

    // 1. 輸入取樣（含遊戲手把）與單次動作
    const { input, actions } = this.input.sample(simSpan, this.readGamepads());
    for (const action of actions) this.performAction(action);

    // 2. 固定步長物理（120 Hz）＋ 畫面內插（Gaffer on Games「Fix Your Timestep!」做法）
    const physicsStartMs = performance.now();
    // 飛行事件逐步偵測：同一畫面幀內可能跑多個物理步，機尾觸地等短暫狀態
    // 可能在中間某一步出現、下一步就清除，只比對幀尾會漏掉。
    const pendingEvents: GameEvent[] = [];
    let telemetry: FlightTelemetry | null = null;
    /** 本幀接地那一步的位置與遙測（任務落地評分用） */
    let touchdown: MissionFrame['touchdown'];
    let lastStepInput = input;
    let overridden = false;
    let pilotEvent: 'autolandComplete' | 'takeoffComplete' | null = null;
    this.pilot.beginFrame();

    const steps = this.stepper.run(simSpan, () => {
      this.prevPos.copy(this.physics.position);
      this.prevQuat.copy(this.physics.quaternion);

      const r = this.pilot.step(input);
      if (r.overridden) overridden = true;
      if (r.event) pilotEvent = r.event;
      const stepInput = r.input;
      lastStepInput = stepInput;
      stepFlightPhysics(this.physics, stepInput, FIXED_TIME_STEP);
      const next = computeFlightTelemetry(this.physics);
      const stepEvents = detectFlightEvents(this.prevTelemetry, next);
      if (stepEvents.some((e) => e.type === 'touchdown')) {
        touchdown = { x: this.physics.position.x, z: this.physics.position.z, telemetry: next };
      }
      pendingEvents.push(...stepEvents);
      this.prevTelemetry = next;
      telemetry = next;
    });
    const physicsMs = performance.now() - physicsStartMs;

    // 本幀沒有物理步時沿用目前狀態；事件在物理全部跑完後才依序發送
    if (!telemetry) telemetry = computeFlightTelemetry(this.physics);
    if (!this.prevTelemetry) this.prevTelemetry = telemetry;
    for (const event of pendingEvents) this.events.emit(event);
    this.pilot.endFrame(telemetry, overridden, pilotEvent);

    this.missions.update({ dt: simSpan, x: this.physics.position.x, z: this.physics.position.z, telemetry, touchdown });
    const alpha = this.stepper.alpha;
    this.renderPos.lerpVectors(this.prevPos, this.physics.position, alpha);
    this.renderQuat.slerpQuaternions(this.prevQuat, this.physics.quaternion, alpha);
    this.renderRootPos
      .copy(getAircraftProfile(this.physics.config).rootOffsetFromCg)
      .applyQuaternion(this.renderQuat)
      .add(this.renderPos);

    // 3. 同步機體、可動件、城市、光照與相機
    this.syncAircraftTransform();

    const terrainY = Math.max(
      sampleTerrainHeight(this.renderRootPos.x, this.renderRootPos.z),
      WORLD_CONFIG.waterLevel
    );
    const activeGearHeight = THREE.MathUtils.lerp(
      this.physics.config.bellyHeight,
      this.physics.config.gearHeight,
      this.physics.gearProgress
    );
    const aglMeters = Math.max(0, this.renderRootPos.y - activeGearHeight - terrainY);

    this.aircraft.updateVisuals({
      elapsedTime: this.elapsedSec,
      dt: simSpan,
      n1Ratio: this.physics.actualThrust,
      flaps: this.physics.flaps,
      gearProgress: this.physics.gearProgress,
      gearCompression: this.physics.gearCompression,
      timeOfDay: this.weather.lightingMode,
      aglMeters,
      groundY: terrainY,
      aircraftPos: this.renderRootPos,
      isCockpitView: this.cameraMode === 'cockpit',
      physics: this.physics,
      pilotInput: lastStepInput,
      telemetry: this.cameraMode === 'cockpit' ? telemetry : null,
    });

    this.world.update(this.elapsedSec, simSpan);
    this.envRig.update(simSpan, this.renderRootPos);
    this.renderer.getDrawingBufferSize(this._drawSize);
    const shake = this.feedback.update(
      {
        dt: simSpan,
        physics: this.physics,
        onRunway: telemetry.onRunway,
        rootPosition: this.renderRootPos,
        rootQuaternion: this.renderQuat,
        pixelScale: this._drawSize.y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)),
      },
      this.physics.windWorld
    );
    this.cameraRig.setShake(shake);
    this.cameraRig.update(Math.min(simSpan, 0.08), this.pose, this.physics.velocity.length());
    this.missionMarker.update(this.missions.getGuidance(), this.camera.position, this.elapsedSec);
    this.weather.update({
      dt: simSpan,
      elapsedSec: this.elapsedSec,
      camera: this.camera,
      cockpit: this.cameraMode === 'cockpit',
      aircraftY: this.renderRootPos.y,
    });
    this.audio.update({
      dt: simSpan,
      n1Ratio: this.physics.actualThrust,
      telemetry,
      groundSpeedMs: Math.hypot(this.physics.velocity.x, this.physics.velocity.z),
      rootPosition: this.renderRootPos,
      rootQuaternion: this.renderQuat,
      listenerPosition: this.camera.position,
      listenerQuaternion: this.camera.quaternion,
      cameraMode: this.cameraMode,
      rain: this.weather.rain,
    });
    this.guidance.update({ dt: simSpan, telemetry, x: this.physics.position.x, z: this.physics.position.z });

    const assistCue = this.pilot.buildAssistCue(telemetry);
    this.flightAssistVisuals.update(assistCue, telemetry, this.renderPos, this.elapsedSec);

    // 3. Render 3D scene
    this.renderer.render(this.scene, this.camera);

    // 4. Emit throttled HUD telemetry (~16 Hz) and mode/assist state (~10 Hz)
    if (nowMs - this.lastHudEmitMs >= 62) {
      this.lastHudEmitMs = nowMs;
      this.callbacks.onTelemetry(telemetry);
    }
    if (nowMs - this.lastAssistEmitMs >= 100) {
      this.lastAssistEmitMs = nowMs;
      this.pilot.emit(telemetry, assistCue);
    }
    this.perf.record(rawDt * 1000, physicsMs, steps);

    // 5. Schedule next frame
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    this.bindings.dispose();

    this.feedback.dispose();
    this.missions.dispose();
    this.missionMarker.dispose();
    this.flightAssistVisuals.dispose();
    this.guidance.dispose();
    this.weather.dispose();
    this.events.clear();
    this.audio.dispose();
    this.aircraft.dispose();
    this.world.dispose();
    this.envRig.dispose();
    this.textures.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
