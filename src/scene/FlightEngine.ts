import * as THREE from 'three';
import {
  computeFlightTelemetry,
  crashFromCollision,
  createInitialAircraftState,
  cycleAutobrake,
  cloneAircraftState,
  cycleFlaps,
  FIXED_TIME_STEP,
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
import { sampleTerrainHeight, WORLD_CONFIG, getAirports, getIslands, getWorldLayout, tilesReadyAround } from '../sim/terrainData';
import { SKY_ISLES_MISSION_ID } from '../sim/skyIslesLayout';
import {
  TIME_WARP_BLOCK_TEXT,
  TIME_WARP_LIMITS,
  TimeWarpController,
  timeWarpBlock,
  warpedFrameSeconds,
  type TimeWarpContext,
  type TimeWarpLevel,
} from '../sim/timeWarp';
import type { DepartureChoice, StartScenario } from '../sim/scenarioSpawn';
import type { SpawnSpec } from '../sim/spawn';
import { textureBytes, type GpuMemoryInputs } from '../game/benchmark/benchmarkMath';
import type { BenchOverride } from '../game/benchmark/benchmarkRunner';
import { WeatherController } from './engine/WeatherController';
import { PilotController, type NavTarget } from './engine/PilotController';
import { InputBindings } from './engine/InputBindings';
import { chooseDepthMode, createRenderer, type DepthMode, detectWebGL, FrameScheduler } from './engine/renderSetup';
import { disposeGltfLoaders, setTextureAnisotropy, trackTexture } from './loaders/gltf';
import { QUALITY_PROFILES, resolvePixelRatio, type QualityPreset } from './engine/qualityProfiles';
import { DynamicResolution, type DynamicResolutionConfig } from './engine/dynamicResolution';
import { setTerrainDetail } from './terrainDetail';
import { FarShadow, FAR_SHADOW_OFF } from './engine/farShadow';
import { AO_RADIUS_COCKPIT_M, AO_RADIUS_EXTERIOR_M, PostFx, POSTFX_OFF, type PostFxSettings } from './engine/postFx';
import { PoseInterpolator } from './engine/PoseInterpolator';
import { FlightSession } from './engine/FlightSession';
import { createAircraftRig, type AircraftRig, type CustomGlbOptions } from './aircraftBuilder';
import { VIEW_CONFIG, createEnvironmentRig, type EnvironmentRig, type TimeOfDay } from './environmentRig';
import { createProceduralTextures, type ProceduralTexturePack } from './proceduralTextures';
import { buildIslandWorld, type IslandWorldBundle } from './terrainMesh';
import { setShadeUnion } from './atmosphere/shadeUnion';
import { SUBURBS_SOFTWARE_GL } from './suburb/suburbSystem';
import { VEGETATION_SOFTWARE_GL, type VegetationSettings } from './vegetation/vegetationSystem';
import { ROADS_SOFTWARE_GL } from './roads/roadSystem';
import { HARBORS_SOFTWARE_GL } from './harbor/harborSystem';
import { DAMS_SOFTWARE_GL } from './dams/damSystem';
import { ENERGY_SOFTWARE_GL } from './energy/energySystem';
import { SITE_SOFTWARE_GL } from './power/siteSystem';
import { FACILITIES_SOFTWARE_GL } from './facility/facilitySystem';
import { ZONES_OFF } from './zones/zoneSystem';
import { POWER_SOFTWARE_GL } from './power/powerSystem';
import { GREAT_BRIDGES_SOFTWARE_GL } from './bridges/greatBridgeSystem';
import { CLIFFS_SOFTWARE_GL } from './cliffs/cliffSystem';
import { STREET_SOFTWARE_GL } from './street/streetSystem';
import { CLOUDS_SOFTWARE_GL } from './clouds/cloudField';
import { GameAudio } from '../audio/GameAudio';
import type { AudioStatus } from '../audio/AudioMixer';
import { HudSystem } from './hud/HudSystem';
import { hudWeatherLook, nextHudMode, type HudColor, type HudMode, type HudWaypointInput } from './hud/hudMath';
import { DEFAULT_AUDIO_VOLUMES, speechSynthesisVolume, type AudioVolumes, type SoundZone } from '../audio/audioMath';
import { buildSoundZones } from '../audio/soundZones';
import { CAMERA_MODES, CameraRig, type CameraMode, type CameraTargetPose } from './cameraRig';
import { CheckpointRecorder } from '../game/checkpoint';
import { EventBus } from '../game/eventBus';
import { explainFailure, type FlightFailure } from '../game/failure';
import type { GameEvent } from '../game/gameEvents';
import type { NavPose } from '../game/navMath';
import { PerfMonitor, type FullPerfStats } from '../game/perfMonitor';
import { detectFlightEvents } from '../sim/flightEvents';
import { FixedStepAccumulator } from '../sim/fixedStep';
import { FlightFeedback } from './flightFeedback';
import type { WeatherSettings } from '../sim/wind';
import { MissionRunner, type MissionFrame } from '../game/missions/missionRunner';
import type { MissionDefinition } from '../game/missions/missionTypes';
import { MissionMarker } from './missionMarker';
import { GuidanceSystem } from '../guidance/GuidanceSystem';
import type { GuidanceSettings, SpeechLang, VoicePreviewChannel } from '../guidance/guidanceTypes';
import type { CabinInfo } from '../guidance/cabin/cabinDirector';
import type { WeatherMode, WeatherStatus } from '../sim/weather';

export type { CameraMode } from './cameraRig';
export type { QualityPreset } from './engine/qualityProfiles';
export type { DepartureChoice, StartScenario } from '../sim/scenarioSpawn';
export type { HudColor, HudMode } from './hud/hudMath';

export interface EngineInitialOptions {
  aircraftId?: BuiltInAircraftId;
  pilotMode?: PilotMode;
  flightAssist?: boolean;
  hudMode?: HudMode;
  hudColor?: HudColor;
}

/** 畫布無多重取樣時，「低」畫質改用只有 SMAA＋色調映射的輕量合成器，避免鋸齒 */
const POSTFX_LOW_NO_CANVAS_AA: PostFxSettings = { enabled: true, multisampling: 0, ao: 'off', bloom: 0 };

export interface EngineCallbacks {
  onTelemetry: (telemetry: FlightTelemetry) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onWebglContextLost?: () => void;
  onWebglContextRestored?: () => void;
  /** HUD 模式改變（Y 鍵循環切換時，供設定保存） */
  onHudModeChange?: (mode: HudMode) => void;
  /** 時間加速實際倍率改變（1／2／4） */
  onTimeWarpChange?: (level: TimeWarpLevel) => void;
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

/** 畫質對應的動態解析度範圍與目標 */
function dynResConfig(quality: QualityPreset): DynamicResolutionConfig {
  const p = QUALITY_PROFILES[quality];
  return { minScale: p.dynamicScaleMin, maxScale: p.pixelRatioScale, targetP95Ms: p.dynamicTargetP95Ms };
}

/** 暫停時的鏡頭震動 */
const NO_SHAKE = Object.freeze({ pitch: 0, yaw: 0, roll: 0, dy: 0 });

export class FlightEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly isSoftwareGl: boolean;
  /** 畫布是否開多重取樣（建立後不可改） */
  private readonly canvasAntialias: boolean;
  /** V7 後處理；軟體繪製預設關閉（網址加 ?postfx=1 可強制開啟，供截圖比對） */
  private readonly postFx: PostFx;
  private readonly postFxOnSoftwareGl: boolean;
  /** 目前畫質（效能基準的顯示記憶體估算用） */
  private quality: QualityPreset = 'high';
  /** S3 動態解析度 */
  private readonly dynRes = new DynamicResolution(dynResConfig('high'));
  /** V7b 遠距陰影（地形上的山與建築陰影） */
  private readonly farShadow: FarShadow;
  private readonly _sunDir = new THREE.Vector3();
  private readonly renderer: THREE.WebGLRenderer;
  private vegStatAge = 0;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly textures: ProceduralTexturePack;
  private readonly world: IslandWorldBundle;
  private readonly aircraft: AircraftRig;
  private readonly envRig: EnvironmentRig;
  /** 鏡頭震動與粒子特效（訂閱遊戲事件） */
  private readonly feedback: FlightFeedback;
  private readonly _drawSize = new THREE.Vector2();
  private fantasyEnabled = true;
  private readonly _hitFrom = new THREE.Vector3();
  private readonly _hitA = new THREE.Vector3();
  private readonly _hitB = new THREE.Vector3();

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
  /** 失敗後重試用的檢查點 */
  private readonly checkpoints = new CheckpointRecorder();
  /** 任務目標的 3D 標記 */
  private readonly missionMarker = new MissionMarker();
  /** 3D 手動飛行輔助走廊與導入點浮標 */
  private readonly flightAssistVisuals = new FlightAssistVisuals();
  private readonly hud: HudSystem;
  private readonly hudVelocity = new THREE.Vector3();
  private readonly hudLanding = { x: 0, z: 0, elevationM: 0 };
  private readonly hudLook = { brightness: 1, halo: 0.85 };
  private readonly hudAlerts = { stallWarning: false, overspeed: false };
  private readonly hudCockpit = { boresight: new THREE.Vector3() };
  private readonly hudWaypoint: HudWaypointInput = { label: '', x: 0, y: 0, z: 0, minFt: null, maxFt: null };
  /** 自動駕駛與手動飛行輔助 */
  private readonly pilot: PilotController;
  private currentAircraft: AircraftCatalogEntry;
  private lastAssistEmitMs = 0;
  /** 機型切換、起飛情境、重置與任務起點 */
  private readonly session: FlightSession;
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
  private readonly timeWarp = new TimeWarpController();
  private lastTimeWarpLevel: TimeWarpLevel = 1;
  /** 物理步之間的畫面內插姿態 */
  private readonly interp = new PoseInterpolator();
  private readonly renderPos = this.interp.position;
  private readonly renderQuat = this.interp.quaternion;
  private readonly renderRootPos = this.interp.rootPosition;
  private readonly pose = this.interp.pose;

  /** 三種視角的相機控制 */
  private readonly cameraRig: CameraRig;
  /** 效能統計（F3 效能面板） */
  private readonly perf = new PerfMonitor();

  // Loop & timing state
  private readonly frames: FrameScheduler;
  private disposed = false;
  /** 暫停：物理、任務計時、指引與輸入停止，畫面照常繪製 */
  private paused = false;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  /** 未暫停時才前進的時間（機上燈號、風扇等可動件用） */
  private flightElapsedSec = 0;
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
    // D1：環境音區由世界資料產生（缺音區的機場自動補上）
    this.audio.setSoundZones(buildSoundZones(getWorldLayout(), getAirports()));
    const glSupport = detectWebGL();
    this.isSoftwareGl = glSupport.software;

    // 畫布一律不開多重取樣（建立後無法切換；省一份 4× 繪製緩衝與每幀解析）。抗鋸齒由合成器負責，
    // 「低」畫質改用只有 SMAA＋色調映射的輕量合成器（Codex #56：啟動於低畫質再切高時畫布 MSAA 會殘留）
    this.canvasAntialias = false;
    this.renderer = createRenderer(container, this.isSoftwareGl, this.canvasAntialias, chooseDepthMode(glSupport, window.location.search));
    document.body.dataset.depth = this.getDepthMode();
    // 後處理合成器每個 pass 都會呼叫 renderer.render；自動歸零會讓統計只剩最後一個 pass，
    // 改為每幀開頭手動歸零（見 tick），繪製呼叫與三角面才包含陰影、遠距陰影與主場景
    this.renderer.info.autoReset = false;
    // HUD 駕駛艙投影鏡裁切（只有設定 clippingPlanes 的 HUD 線條材質受影響）
    this.renderer.localClippingEnabled = true;
    this.frames = new FrameScheduler(this.renderer, this.isSoftwareGl);
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    // Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.35, VIEW_CONFIG.far);
    this.cameraRig = new CameraRig(this.camera);
    this.postFx = new PostFx(this.renderer, this.scene, this.camera, (active) => {
      document.body.dataset.postfx = active ? 'on' : 'off';
      // 合成器的離屏緩衝有 alpha 頻道，地面影子可以合併
      setShadeUnion(active);
    });
    this.postFxOnSoftwareGl = new URLSearchParams(window.location.search).get('postfx') === '1';

    // Build textures, environment, coastal metropolis + airport, and Airbus commercial airliner
    this.textures = createProceduralTextures(
      this.renderer.capabilities.getMaxAnisotropy()
    );
    // 程序貼圖也隨畫質調整各向異性過濾（預算 v2）
    for (const t of Object.values(this.textures)) if (t instanceof THREE.Texture) trackTexture(t);
    this.envRig = createEnvironmentRig(this.scene, this.renderer, this.isSoftwareGl);
    this.world = buildIslandWorld(this.textures, this.isSoftwareGl);
    this.world.prepareVegetation(this.renderer);
    this.world.prepareBuildings(this.renderer);
    this.farShadow = new FarShadow(this.renderer, this.scene, this.world.group);
    this.scene.add(this.world.group);

    this.aircraft = createAircraftRig(this.textures);
    this.scene.add(this.aircraft.root);
    this.scene.add(this.aircraft.contactShadow);
    this.feedback = new FlightFeedback(this.events, this.scene);
    this.scene.add(this.missionMarker.group);
    this.scene.add(this.flightAssistVisuals.group);
    // H1：AR 飛行指引 HUD（3D 跑道外框＋螢幕層 canvas）
    this.hud = new HudSystem(container, getAirports(), () => this.renderer.getPixelRatio());
    this.hud.setMode(initialOptions.hudMode ?? 'compact');
    this.hud.setColor(initialOptions.hudColor ?? 'cyan');
    this.scene.add(this.hud.group);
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
    this.guidance.onSpeakingChange = (speaking) => this.audio.setSpeechActive(speaking);
    this.guidance.setGuideSpeeds(this.currentAircraft.guideSpeeds);
    this.guidance.setCallsign(this.currentAircraft.callsign);
    this.guidance.setCabinInfoSource(() => this.cabinInfo());
    this.guidance.setFlightAssist(this.pilot.flightAssistEnabled);
    this.guidance.setFlightGoalSource(() => ({
      config: this.currentAircraft.config,
      missionGuidance: this.missions.getGuidance(),
      missionGoal: this.missions.getFlightGoal(),
    }));
    this.session = new FlightSession({
      missions: this.missions,
      aircraft: this.aircraft,
      getAircraft: () => this.currentAircraft,
      applyAircraftProfile: (entry) => this.applyAircraftProfile(entry),
      respawn: (state) => this.respawn(state),
    });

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
      isPaused: () => this.paused,
      onAction: (action) => this.performAction(action),
      onResize: () => this.handleResize(),
      onContextLost: () => this.callbacks.onWebglContextLost?.(),
      onContextRestored: () => {
        // GPU 繪製的資源需重建：環境反射（PMREM）與陰影貼圖；其餘幾何與貼圖由 three 於下一幀自動重新上傳
        this.envRig.rebuildEnvironmentMap();
        this.renderer.shadowMap.needsUpdate = true;
        this.postFx.rebuild();
        this.farShadow.invalidate();
        this.world.invalidateZones();
        this.world.prepareVegetation(this.renderer);
        this.world.prepareBuildings(this.renderer);
        this.callbacks.onWebglContextRestored?.();
      },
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

  /** 效能基準拆解量測的覆寫（一般遊玩為 null） */
  private benchOverride: BenchOverride | null = null;

  public setBenchOverride(o: BenchOverride | null): void {
    this.benchOverride = o;
  }

  /** 目前實際使用的後處理設定（含效能基準覆寫） */
  private effectivePostFx(): PostFxSettings {
    const p = QUALITY_PROFILES[this.quality];
    const base = !p.postFx.enabled && !this.canvasAntialias && !this.isSoftwareGl ? POSTFX_LOW_NO_CANVAS_AA : p.postFx;
    return this.benchOverride?.postFx ? { ...base, ...this.benchOverride.postFx } : base;
  }

  public setQuality(quality: QualityPreset): void {
    this.quality = quality;
    this.dynRes.configure(dynResConfig(quality));
    document.body.dataset.renderScale = String(this.dynRes.currentScale);
    this.envRig.setShadowQuality(quality, this.isSoftwareGl);
    const p = QUALITY_PROFILES[quality];
    setTextureAnisotropy(p.anisotropy);
    setTerrainDetail({ strength: p.terrainDetail, farM: p.terrainDetailFarM });
    this.postFx.apply(this.isSoftwareGl && !this.postFxOnSoftwareGl ? POSTFX_OFF : this.effectivePostFx());
    this.postFx.refreshSize();
    this.farShadow.apply(this.isSoftwareGl && !this.postFxOnSoftwareGl ? FAR_SHADOW_OFF : p.farShadow);
    // V4 植被：軟體繪製（CI）縮小範圍與密度，?postfx=1 時同樣用完整設定
    const veg = this.isSoftwareGl && !this.postFxOnSoftwareGl ? VEGETATION_SOFTWARE_GL : p.vegetation;
    this.world.setVegetation(veg);
    // 煙霧測試用：後處理合成器、植被是否啟用
    document.body.dataset.postfx ??= 'off';
    document.body.dataset.vegetation = veg.enabled ? 'on' : 'off';
    // R6 衛星分塊距離依畫質；軟體繪製（CI）維持預設（高）
    if (!this.isSoftwareGl || this.postFxOnSoftwareGl) this.world.setSatelliteRange(p.satellite);
    const roads = this.isSoftwareGl && !this.postFxOnSoftwareGl ? ROADS_SOFTWARE_GL : p.roads;
    this.world.setRoads(roads);
    this.world.setHarbors(this.isSoftwareGl && !this.postFxOnSoftwareGl ? HARBORS_SOFTWARE_GL : p.harbors);
    this.world.setDams(this.isSoftwareGl && !this.postFxOnSoftwareGl ? DAMS_SOFTWARE_GL : p.dams);
    this.world.setPower(this.isSoftwareGl && !this.postFxOnSoftwareGl ? POWER_SOFTWARE_GL : p.power);
    this.world.setEnergy(this.isSoftwareGl && !this.postFxOnSoftwareGl ? ENERGY_SOFTWARE_GL : p.energy);
    this.world.setIsles(p.isles);
    this.world.setPowerSites(this.isSoftwareGl && !this.postFxOnSoftwareGl ? SITE_SOFTWARE_GL : p.powerSites);
    this.world.setFacilities(this.isSoftwareGl && !this.postFxOnSoftwareGl ? FACILITIES_SOFTWARE_GL : p.facilities);
    this.world.setZones(this.isSoftwareGl && !this.postFxOnSoftwareGl ? ZONES_OFF : p.zones);
    this.world.setCliffs(this.isSoftwareGl && !this.postFxOnSoftwareGl ? CLIFFS_SOFTWARE_GL : p.cliffs);
    this.world.setGreatBridges(this.isSoftwareGl && !this.postFxOnSoftwareGl ? GREAT_BRIDGES_SOFTWARE_GL : p.greatBridges);
    this.world.setStreets(this.isSoftwareGl && !this.postFxOnSoftwareGl ? STREET_SOFTWARE_GL : p.streets);
    this.world.setSuburbs(this.isSoftwareGl && !this.postFxOnSoftwareGl ? SUBURBS_SOFTWARE_GL : p.suburbs);
    this.world.setAirportDetail(p.airportDetailM);
    this.world.setLandmarkRange(p.landmarks);
    this.world.fantasy.setQuality(quality, this.isSoftwareGl && !this.postFxOnSoftwareGl);
    this.envRig.setCloudSettings(this.isSoftwareGl && !this.postFxOnSoftwareGl ? CLOUDS_SOFTWARE_GL : p.clouds);
    document.body.dataset.roads = roads.enabled ? 'on' : 'off';
    this.applyBenchOverride(veg);
  }

  /** 拆解量測：在畫質設定之上逐項關閉（只在 ?bench=ablate、ablate-runway 使用），最後重設像素比 */
  private applyBenchOverride(veg: VegetationSettings): void {
    const o = this.benchOverride;
    this.aircraft.root.visible = o?.aircraft !== false;
    if (!o || (this.isSoftwareGl && !this.postFxOnSoftwareGl)) return;
    const p = QUALITY_PROFILES[this.quality];
    // 低畫質的陰影設定＝關閉太陽陰影並釋放陰影圖（會重設像素比，下方再套）
    if (o.sunShadows === false) this.envRig.setShadowQuality('low', this.isSoftwareGl);
    if (o.postFx) this.postFx.apply(this.effectivePostFx());
    if (o.farShadow === false) this.farShadow.apply(FAR_SHADOW_OFF);
    if (o.clouds === false) this.envRig.setCloudSettings({ ...p.clouds, enabled: false });
    if (o.vegetation === false) this.world.setVegetation({ ...veg, enabled: false });
    else if (o.vegetationNear === false) this.world.setVegetation({ ...veg, nearM: 0 });
    if (o.terrainDetail === false) setTerrainDetail({ strength: 0, farM: p.terrainDetailFarM });
    if (o.airportDetail === false) this.world.setAirportDetail(0);
    if (o.suburbs === false) this.world.setSuburbs({ ...p.suburbs, enabled: false });
    this.renderer.setPixelRatio(resolvePixelRatio(this.quality, window.devicePixelRatio, this.isSoftwareGl, (o.renderScale ?? 1) * p.pixelRatioScale));
    this.postFx.refreshSize();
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

  /** 可選用的中文或英文聲音（名稱、語系、是否本機） */
  public getVoiceOptions(lang: SpeechLang = 'zh'): { name: string; lang: string; localService: boolean }[] {
    return this.guidance.getVoiceOptions(lang);
  }

  public previewVoice(channel: VoicePreviewChannel): void {
    this.guidance.previewVoice(channel);
  }

  /** 機長廣播的航班與環境資料；沒有客艙的機型與教學任務（提示已經很密集）不廣播 */
  private cabinInfo(): CabinInfo | null {
    const { airline, guideSpeeds } = this.currentAircraft;
    if (!airline || (this.missions.active && this.missions.definition?.tutorialStep !== undefined)) return null;
    const w = this.weather.getStatus();
    return {
      flight: { airline, number: airline.flightNumber },
      timeOfDay: this.weather.selectedTimeOfDay,
      weather: w,
      turbulence: this.weather.turbulence,
      cruiseKt: guideSpeeds.cruiseKt,
      timeWarp: this.timeWarp.level,
      places: (this.cabinPlaces ??= [...(getWorldLayout()?.landmarks ?? []), ...getIslands()]),
    };
  }
  private cabinPlaces: CabinInfo['places'] | null = null;

  private applySpeechVolume(): void {
    this.guidance.setSpeechVolume(speechSynthesisVolume(this.speechVolumes, this.speechMuted));
  }

  /** 鏡頭震動開關（設定面板） */
  public setCameraShakeEnabled(enabled: boolean): void {
    this.feedback.setShakeEnabled(enabled);
  }

  /** 奇幻元素（浮光群島）；相關任務進行中一律顯示 */
  public setFantasyEnabled(enabled: boolean): void {
    this.fantasyEnabled = enabled;
  }

  /** 浮空島不屬於地形高度場：以重心移動路徑、機身軸線與翼展三條線段檢查是否撞上 */
  private checkFantasyCollision(): void {
    const { fantasy } = this.world;
    const p = this.physics;
    if (p.crashed || fantasy.getState() !== 'ready') return;
    const half = p.config.reference.span / 2;
    let hit = fantasy.hit(this._hitFrom, p.position);
    for (const [x, z] of [[half, 0], [0, half]]) {
      if (hit) break;
      this._hitA.set(x, 0, z).applyQuaternion(p.quaternion).add(p.position);
      this._hitB.set(-x, 0, -z).applyQuaternion(p.quaternion).add(p.position);
      hit = fantasy.hit(this._hitA, this._hitB);
    }
    if (hit) crashFromCollision(p, '浮光群島');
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
    this.guidance.setCallsign(entry.callsign);
    document.body.dataset.aircraft = entry.id;
    this.callbacks.onAircraftChange?.(entry);
  }

  public selectAircraft(id: BuiltInAircraftId, scenario: StartScenario = 'runway'): Promise<AircraftCatalogEntry> {
    return this.session.selectAircraft(id, scenario);
  }

  public startScenario(scenario: StartScenario): Promise<void> {
    return this.session.startScenario(scenario);
  }

  /** 出發機場與跑道端（世界地圖計畫 D15）；設定後下一次情境或重置生效 */
  public setDeparture(choice: DepartureChoice): void {
    this.session.setDeparture(choice);
  }

  public getDeparture(): DepartureChoice {
    return this.session.getDeparture();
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
    this.session.resetAircraft();
  }

  /** 任務清單（依目前載入的世界資料產生） */
  public getMissionCatalog(aircraftId?: BuiltInAircraftId): MissionDefinition[] {
    return this.session.getMissionCatalog(aircraftId);
  }

  /** 把飛機放到任務起點並開始任務；找不到任務或起點時回傳 false */
  public startMission(id: string): boolean {
    return this.session.startMission(id);
  }

  /** 放棄進行中的任務，回到自由飛行（飛機留在原地） */
  public abortMission(): void {
    this.missions.abort();
  }

  /** 關閉任務結算，回到自由飛行 */
  public clearMission(): void {
    this.missions.clear();
  }

  /** 墜毀或任務失敗，等待玩家選擇重試方式 */
  public hasFailure(): boolean {
    return this.physics.crashed || this.missions.getStatus() === 'failed';
  }

  /** 失敗畫面的內容；沒有失敗時為 null */
  public describeFailure(): FlightFailure | null {
    if (!this.hasFailure()) return null;
    const failed = this.missions.getStatus() === 'failed';
    const result = failed ? this.missions.getResult() : null;
    return {
      ...explainFailure({
        crash: this.physics.crashInfo,
        failCode: result?.failCode ?? null,
        failReason: result?.failReason ?? null,
        config: this.physics.config,
        guide: this.currentAircraft.guideSpeeds,
      }),
      crashed: this.physics.crashed,
      missionTitle: failed ? (this.missions.definition?.title ?? null) : null,
      checkpointLabel: this.checkpoints.best(this.physics.simTime)?.label ?? null,
    };
  }

  /** 由最近的檢查點繼續；沒有檢查點時回傳 false */
  public retryFromCheckpoint(): boolean {
    const point = this.checkpoints.best(this.physics.simTime);
    if (!point) return false;
    this.respawn(cloneAircraftState(point.state));
    this.checkpoints.keep(point);
    if (point.mission) this.missions.resume(point.mission);
    return true;
  }

  private respawn(state: AircraftPhysicsState): void {
    this.physics = state;
    this.checkpoints.reset();
    this.pilot.reset();
    this.timeWarp.reset();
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

  /**
   * 暫停或繼續飛行（暫停選單、主選單與各面板開啟時）。
   * 暫停時清除按住的按鍵，避免繼續後仍作用；環境（雲、海面、時段、天候）照常更新，設定變更可立即看到。
   * @param options.audio 引擎與環境聲是否一併靜音；調整音量時保留聲音
   */
  public setPaused(paused: boolean, options: { audio?: boolean } = {}): void {
    this.audio.setPaused(options.audio ?? paused);
    if (this.paused === paused) return;
    this.paused = paused;
    this.guidance.setSpeechPaused(paused);
    this.bindings.clear();
    document.body.dataset.paused = String(paused);
  }

  public isPaused(): boolean {
    return this.paused;
  }

  /** 主選單背景：隱藏 AR 指引，只留場景 */
  public setMenuBackdrop(on: boolean): void {
    this.hud.setSuppressed(on);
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
      vegetation: this.vegetationPerf(),
      suburbs: this.suburbPerf(),
      pixelRatio: this.renderer.getPixelRatio(),
      renderScale: this.dynRes.currentScale,
    };
  }

  /** 效能基準：本幀繪製呼叫與三角面（每幀讀取，不做排序等額外運算） */
  public getRenderCounters(): { calls: number; triangles: number } {
    const r = this.renderer.info.render;
    return { calls: r.calls, triangles: r.triangles };
  }

  /** S3 動態解析度開關（設定面板）；關閉時回到畫質上限 */
  public setDynamicResolutionEnabled(enabled: boolean): void {
    if (this.dynRes.setEnabled(enabled)) this.applyRenderScale(this.dynRes.currentScale);
  }

  private applyRenderScale(scale: number): void {
    this.renderer.setPixelRatio(resolvePixelRatio(this.quality, window.devicePixelRatio, this.isSoftwareGl, scale));
    this.postFx.refreshSize();
    document.body.dataset.renderScale = String(scale);
  }

  /** 效能基準：實際使用的深度緩衝存法 */
  public getDepthMode(): DepthMode {
    return this.renderer.capabilities.reversedDepthBuffer ? 'reversed' : 'log';
  }

  /** 效能基準：GPU 名稱（瀏覽器未提供時為「未提供」） */
  public getGpuName(): string {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return typeof name === 'string' && name ? name : '未提供';
  }

  /** 效能基準：地形與衛星分塊是否已在目前位置載入完成 */
  public isStreamingSettled(): boolean {
    const t = this.world.getTerrainStats();
    const isles = this.world.getIsleStats();
    return t.pending === 0 && !isles.loading && isles.pending === 0 && this.world.fantasy.getState() !== 'loading' && tilesReadyAround(this.camera.position.x, this.camera.position.z, 4000);
  }

  /** 效能基準：放到指定起點（空中起點啟用自動駕駛保持），相機切到指定視角 */
  public async benchmarkSpawn(spec: SpawnSpec, camera: CameraMode, opts: { clearanceM?: number } = {}): Promise<void> {
    this.setCameraMode(camera);
    await this.session.spawnAt(spec, opts);
    if (spec.kind === 'air') this.pilot.setHold();
  }

  /** 效能基準：顯示記憶體估算所需的設定與統計（依程式設定推算，非驅動程式回報） */
  public getGpuMemoryInputs(): GpuMemoryInputs & { pixelRatio: number } {
    const p = QUALITY_PROFILES[this.quality];
    const reduced = this.isSoftwareGl && !this.postFxOnSoftwareGl;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const fx = reduced ? null : this.effectivePostFx();
    return {
      pixelRatio: this.renderer.getPixelRatio(),
      bufferWidth: size.x,
      bufferHeight: size.y,
      postFx: this.postFx.active,
      multisampling: fx?.multisampling ?? 0,
      ao: fx?.ao ?? 'off',
      bloom: (fx?.bloom ?? 0) > 0,
      canvasAntialias: this.canvasAntialias,
      shadowMapSize: this.renderer.shadowMap.enabled && p.shadows && this.benchOverride?.sunShadows !== false ? p.shadowMapSize : 0,
      farShadowMapSize: !reduced && p.farShadow.enabled && this.benchOverride?.farShadow !== false ? p.farShadow.mapSize : 0,
      zoneMapSize: reduced ? 0 : p.zones.sizePx,
      satelliteTiles: this.world.getTerrainStats().satelliteTiles,
      satelliteTilePx: 1024,
      textureBytes: this.estimateSceneTextureBytes(),
    };
  }

  /** 走訪場景材質與 uniform 中的貼圖（不重複），估算顯示記憶體；衛星分塊另計 */
  private estimateSceneTextureBytes(): number {
    const seen = new Set<THREE.Texture>();
    const visit = (v: unknown) => {
      if (v instanceof THREE.Texture && !seen.has(v) && !v.userData.satelliteTile) seen.add(v);
    };
    this.scene.traverse((obj) => {
      const m = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        for (const value of Object.values(mat)) visit(value);
        const uniforms = (mat as THREE.ShaderMaterial).uniforms;
        if (uniforms) for (const u of Object.values(uniforms)) visit(u?.value);
      }
    });
    if (this.scene.environment) visit(this.scene.environment);
    let total = 0;
    for (const tex of seen) {
      const img = tex.image as { width?: number; height?: number } | undefined;
      if (!img?.width || !img?.height) continue;
      const compressed = (tex as THREE.CompressedTexture).isCompressedTexture === true;
      const mips = tex.generateMipmaps || (tex.mipmaps?.length ?? 0) > 1;
      total += textureBytes(img.width, img.height, compressed, mips);
    }
    return total;
  }

  private vegetationPerf(): { nearTrees: number; farTrees: number } {
    const v = this.world.getVegetationStats();
    return { nearTrees: v.nearInstances, farTrees: v.midInstances };
  }

  private suburbPerf(): { near: number; total: number } {
    const s = this.world.getBuildingStats();
    return { near: s.nearBuildings, total: s.buildings };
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

  public loadCustomGlb(
    file: File,
    options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId }
  ): Promise<{ name: string; triangleCount: number }> {
    return this.session.loadCustomGlb(file, options);
  }

  public restoreDefaultAircraft(): void {
    this.session.restoreDefaultAircraft();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.postFx.setSize(width, height);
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
      case 'cycleHudMode':
        this.setHudMode(nextHudMode(this.hud.getMode()));
        this.callbacks.onHudModeChange?.(this.hud.getMode());
        break;
      case 'timeWarpUp':
      case 'timeWarpDown':
        this.stepTimeWarp(action === 'timeWarpUp' ? 1 : -1);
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

  /** 時間加速調一級；目前條件不允許加速時說明原因 */
  public stepTimeWarp(direction: 1 | -1): TimeWarpLevel {
    const level = this.timeWarp.step(direction);
    if (level > 1) {
      const block = timeWarpBlock(this.timeWarpContext(computeFlightTelemetry(this.physics)));
      if (block && block !== 'terrain') {
        document.body.dataset.timeWarpBlock = block;
        this.timeWarp.reset();
        this.guidance.announce(TIME_WARP_BLOCK_TEXT[block]);
        return 1;
      }
    }
    this.guidance.announce(`時間加速 ${level}×`, level === 1 ? '時間加速關閉' : `時間加速 ${level} 倍`, 'info');
    return level;
  }

  public getTimeWarpLevel(): TimeWarpLevel {
    return this.timeWarp.level;
  }

  /** 時間加速判斷所需的狀態：目的地取地圖／面板選定機場，其次為導航目標 */
  private timeWarpContext(telemetry: FlightTelemetry): TimeWarpContext {
    const { x, z } = this.physics.position;
    let destinationDistM: number | null = null;
    const destId = this.guidance.getDestination();
    const dest = destId ? getAirports().find((a) => a.id === destId) : undefined;
    const target = dest ?? this.pilot.target;
    if (target) destinationDistM = Math.hypot(target.x - x, target.z - z);
    return {
      onGround: telemetry.onGround,
      aglFt: telemetry.aglFeet,
      destinationDistM,
      stallWarning: telemetry.stallWarning,
      terrainReady: tilesReadyAround(x, z, TIME_WARP_LIMITS.terrainCheckRadiusM),
      autoland: (() => {
        const st = this.pilot.getStatus();
        return st.enabled && st.mode === 'autoland';
      })(),
    };
  }

  private resetInterpolation(): void {
    this.stepper.reset();
    this.interp.reset(this.physics);
  }

  /** 以內插後的姿態更新飛機根節點（物理位置為重心，需加回根節點偏移） */
  private syncAircraftTransform(): void {
    this.interp.applyTo(this.aircraft.root);
  }

  private emitTelemetryNow(): void {
    const telemetry = computeFlightTelemetry(this.physics);
    this.callbacks.onTelemetry(telemetry);
  }

  private readonly tick = (): void => {
    if (this.disposed) return;

    const nowMs = performance.now();
    const rawDt = Math.max(0.001, (nowMs - this.lastTimeMs) / 1000);
    this.lastTimeMs = nowMs;

    const simSpan = Math.min(rawDt, 0.25);
    this.elapsedSec += simSpan;
    const paused = this.paused;
    /** 飛機本身（可動件、特效、鏡頭震動）的時間；暫停時停止 */
    const flightDt = paused ? 0 : simSpan;
    this.flightElapsedSec += flightDt;

    // 時間加速：以上一幀遙測判斷倍率；物理與任務計時用模擬時間，畫面效果與相機仍用實際時間
    const warp = this.timeWarp.update(this.timeWarpContext(this.prevTelemetry ?? computeFlightTelemetry(this.physics)));
    if (warp.newBlock) {
      document.body.dataset.timeWarpBlock = warp.newBlock;
      this.guidance.announce(TIME_WARP_BLOCK_TEXT[warp.newBlock]);
    }
    if (warp.level !== this.lastTimeWarpLevel) {
      this.lastTimeWarpLevel = warp.level;
      document.body.dataset.timeWarp = String(warp.level);
      this.callbacks.onTimeWarpChange?.(warp.level);
    }
    const simDt = paused ? 0 : warpedFrameSeconds(simSpan, warp.level);

    // 1. 輸入取樣（含遊戲手把）與單次動作
    const { input, actions } = this.input.sample(simSpan, paused ? [] : this.readGamepads());
    if (!paused) for (const action of actions) this.performAction(action);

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

    const steps = this.stepper.run(simDt, () => {
      this.interp.capture(this.physics);
      const r = this.pilot.step(input);
      if (r.overridden) overridden = true;
      if (r.event) pilotEvent = r.event;
      const stepInput = r.input;
      lastStepInput = stepInput;
      this._hitFrom.copy(this.physics.position);
      stepFlightPhysics(this.physics, stepInput, FIXED_TIME_STEP);
      this.checkFantasyCollision();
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

    if (!paused) {
      this.missions.update({ dt: simDt, x: this.physics.position.x, z: this.physics.position.z, telemetry, touchdown });
      this.checkpoints.update(this.physics, telemetry, this.missions);
    }
    this.interp.interpolate(this.physics, this.stepper.alpha);

    // S3 動態解析度：軟體繪製（CI）像素比固定 1，不調整。
    // 必須在本幀繪製之前套用：改像素比會重設畫布並清空內容，若在繪製後才改，該幀會以空白畫布送出（Mac 檢核 7 的畫面閃爍）
    if (!this.isSoftwareGl) {
      const scale = this.dynRes.record(rawDt * 1000);
      if (scale !== null) this.applyRenderScale(scale);
    }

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
      elapsedTime: this.flightElapsedSec,
      dt: flightDt,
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
      autopilot: this.cameraMode === 'cockpit' ? this.pilot.getStatus() : null,
    });

    const sw = this.weather.surfaceWind;
    this.world.fantasy.setCraft(this.renderRootPos);
    this.world.fantasy.setEnabled(this.fantasyEnabled || (this.missions.active && this.missions.definition?.id === SKY_ISLES_MISSION_ID));
    this.world.setSeaWind(sw.windSpeedKt, sw.windFromDeg);
    // V2 雲：雲層高度的風約為地面風 1.5 倍（一般理解，需驗證），最少 3 m/s；風向角為風的來向
    {
      const ms = Math.max(3, sw.windSpeedKt * 0.5144 * 1.5);
      const to = THREE.MathUtils.degToRad(sw.windFromDeg + 180);
      this.envRig.setCloudWind(Math.sin(to) * ms, -Math.cos(to) * ms);
    }
    this.world.update(this.elapsedSec, simSpan);
    this.envRig.update(simSpan, this.renderRootPos);
    this.renderer.getDrawingBufferSize(this._drawSize);
    const shake = this.feedback.update(
      {
        dt: flightDt,
        physics: this.physics,
        onRunway: telemetry.onRunway,
        rootPosition: this.renderRootPos,
        rootQuaternion: this.renderQuat,
        pixelScale: this._drawSize.y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)),
      },
      this.physics.windWorld
    );
    this.cameraRig.setShake(paused ? NO_SHAKE : shake);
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
      night: this.weather.lightingMode === 'dusk',
    });
    if (!paused) this.guidance.update({ dt: simSpan, realDt: Math.min(rawDt, 5), telemetry, x: this.physics.position.x, z: this.physics.position.z });

    const assistCue = this.pilot.buildAssistCue(telemetry);
    this.flightAssistVisuals.update(assistCue, telemetry, this.renderPos, this.elapsedSec);

    // 3. Render 3D scene，之後在螢幕層繪製 HUD（相機矩陣以本幀為準）
    const sun = this.envRig.sunLight;
    this._sunDir.subVectors(sun.position, sun.target.position).normalize();
    this.renderer.info.reset();
    this.farShadow.update(rawDt, this.camera.position, this._sunDir);
    this.world.renderZones(this.renderer, rawDt);
    // 煙霧測試用：每秒更新一次植被實例數
    this.vegStatAge += rawDt;
    if (this.vegStatAge > 1) {
      this.vegStatAge = 0;
      const v = this.vegetationPerf();
      document.body.dataset.vegtrees = String(v.nearTrees + v.farTrees);
      document.body.dataset.music = this.audio.getNowPlaying() ?? '';
      // V6 海岸場：建好後為 ready
      const ws = this.world.getWaterStats();
      document.body.dataset.coastfield = ws.coastReady ? 'ready' : 'pending';
      // V5 道路網格數、橋梁結構格數
      const roadStats = this.world.getRoadStats();
      document.body.dataset.roadmeshes = String(roadStats.meshes);
      document.body.dataset.bridges = String(roadStats.bridgeCells);
      // 市郊房屋棟數
      document.body.dataset.suburbs = String(this.world.getSuburbStats().buildings);
      // 已載入並顯示的地標數
      document.body.dataset.landmarks = String(this.world.getLandmarkStats().visible);
      // V2 雲團數
      document.body.dataset.cloudpuffs = String(this.envRig.getCloudStats().puffs);
    }
    this.postFx.setAoRadius(this.cameraMode === 'cockpit' ? AO_RADIUS_COCKPIT_M : AO_RADIUS_EXTERIOR_M);
    this.postFx.render(rawDt);
    this.updateHud(telemetry);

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
    this.frames.next(this.tick);
  };

  public setHudMode(mode: HudMode): void {
    this.hud.setMode(mode);
  }

  public getHudMode(): HudMode {
    return this.hud.getMode();
  }

  public setHudColor(color: HudColor): void {
    this.hud.setColor(color);
  }

  /** HUD 航點：任務目標優先，其次為地圖／面板選定的目的地 */
  private hudWaypointNow(): HudWaypointInput | null {
    const wp = this.hudWaypoint;
    const g = this.missions.getGuidance();
    if (g) {
      wp.label = g.label;
      wp.x = g.x;
      wp.z = g.z;
      wp.y = g.markerFt / 3.28084;
      wp.minFt = g.minFt;
      wp.maxFt = g.maxFt;
      return wp;
    }
    const t = this.pilot.target;
    if (!t) return null;
    wp.label = t.label;
    wp.x = t.x;
    wp.z = t.z;
    wp.y = Math.max(sampleTerrainHeight(t.x, t.z), WORLD_CONFIG.waterLevel) + 20;
    wp.minFt = null;
    wp.maxFt = null;
    return wp;
  }

  private updateHud(telemetry: FlightTelemetry): void {
    const tod = this.weather.selectedTimeOfDay;
    const v = this.physics.velocity;
    this.hudVelocity.copy(v);
    const waypoint = this.hudWaypointNow();
    // 航點就是落地跑道所在機場時，才套用下降剖面與下降點
    const end = this.guidance.getLandingEnd();
    let landing: { x: number; z: number; elevationM: number } | null = null;
    if (end && waypoint && Math.hypot(waypoint.x - end.thresholdX, waypoint.z - end.thresholdZ) < 4000) {
      landing = this.hudLanding;
      landing.x = end.thresholdX;
      landing.z = end.thresholdZ;
      landing.elevationM = end.elevationM;
    }
    const cond = this.weather.condition;
    hudWeatherLook(tod, cond.visibilityM, cond.precipitation, this.hudLook);
    this.hudAlerts.stallWarning = telemetry.stallWarning;
    this.hudAlerts.overspeed = telemetry.overspeed;
    const cockpit = this.cameraMode === 'cockpit';
    if (cockpit) this.hudCockpit.boresight.set(0, 0, -1).applyQuaternion(this.renderQuat);
    this.hud.update({
      phase: this.guidance.getPhase(),
      altitudeM: this.renderPos.y,
      aglFt: telemetry.aglFeet,
      verticalSpeedFpm: telemetry.verticalSpeedFpm,
      elapsedSec: this.elapsedSec,
      approach: this.guidance.getApproach(),
      landing,
      camera: this.camera,
      velocity: this.hudVelocity,
      aircraftX: this.renderPos.x,
      aircraftZ: this.renderPos.z,
      groundSpeedKt: Math.hypot(v.x, v.z) / (1852 / 3600),
      onGround: telemetry.onGround,
      waypoint,
      // 時段與天候：白天 100%、黃昏 80%、夜間 55%（夜間低能見度 45%）；霧雨加深描邊（需試玩調整）
      brightness: this.hudLook.brightness,
      halo: this.hudLook.halo,
      cockpit: cockpit ? this.hudCockpit : null,
      alerts: this.hudAlerts,
      callout: this.guidance.getHudCallout(),
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.hud.dispose();
    this.frames.dispose();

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
    this.postFx.dispose();
    this.farShadow.dispose();
    this.envRig.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    disposeGltfLoaders();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
