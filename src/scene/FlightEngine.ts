import * as THREE from 'three';
import {
  ACTIVE_AIRCRAFT_CONFIG,
  computeFlightTelemetry,
  createInitialAircraftState,
  cycleAutobrake,
  cycleFlaps,
  FIXED_TIME_STEP,
  PHYSICS_CONSTANTS,
  ROOT_OFFSET_FROM_CG,
  setControlLaw,
  setWeather,
  stepFlaps,
  stepFlightPhysics,
  toggleLandingGear,
  type AircraftPhysicsState,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import { FlightInputController, KEYBOARD_ACTIONS, type FlightAction, type GamepadSnapshot } from './flightInput';
import { sampleTerrainHeight, WORLD_CONFIG } from '../sim/terrainData';
import { createAircraftRig, type AircraftRig } from './aircraftBuilder';
import { VIEW_CONFIG, createEnvironmentRig, type EnvironmentRig, type TimeOfDay } from './environmentRig';
import { createProceduralTextures, type ProceduralTexturePack } from './proceduralTextures';
import { buildIslandWorld, type IslandWorldBundle } from './terrainMesh';
import { GameAudio } from '../audio/GameAudio';
import type { AudioStatus } from '../audio/AudioMixer';
import type { AudioVolumes, SoundZone } from '../audio/audioMath';
import { CAMERA_MODES, CameraRig, type CameraMode, type CameraTargetPose } from './cameraRig';
import { EventBus } from '../game/eventBus';
import type { GameEvent } from '../game/gameEvents';
import { PerfMonitor, type FullPerfStats } from '../game/perfMonitor';
import { detectFlightEvents } from '../sim/flightEvents';
import { FixedStepAccumulator } from '../sim/fixedStep';
import { FlightFeedback } from './flightFeedback';
import { CALM_WEATHER, type WeatherSettings } from '../sim/wind';
import { MissionRunner, type MissionFrame } from '../game/missions/missionRunner';
import { buildMissionCatalog, missionSpawnSpec } from '../game/missions/missionCatalog';
import type { MissionDefinition } from '../game/missions/missionTypes';
import { getAirports, getWorldLayout } from '../sim/terrainData';
import { createSpawnState } from '../sim/spawn';
import { MissionMarker } from './missionMarker';

export type { CameraMode } from './cameraRig';
export type QualityPreset = 'high' | 'medium' | 'low';

export interface EngineCallbacks {
  onTelemetry: (telemetry: FlightTelemetry) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onWebglContextLost?: () => void;
  /** 音訊狀態改變（idle 尚未啟用、running 播放中、suspended 暫停、unavailable 不支援） */
  onAudioStatusChange?: (status: AudioStatus) => void;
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
  private timeOfDay: TimeOfDay = 'day';
  private mouseFlightEnabled = false;

  /** 遊戲事件匯流排：聲音、回饋、教學、塔台由此訂閱 */
  public readonly events = new EventBus<GameEvent>();
  /** 遊戲音訊（訂閱上方事件；引擎聲定位在機型設定的引擎位置） */
  private readonly audio = new GameAudio(
    this.events,
    ACTIVE_AIRCRAFT_CONFIG.engines.map((e) => e.position),
  );
  /** 飛行任務（訂閱上方事件判定進度，並發送任務事件） */
  public readonly missions = new MissionRunner(this.events, getAirports);
  /** 任務目標的 3D 標記 */
  private readonly missionMarker = new MissionMarker();
  private missionCatalog: MissionDefinition[] | null = null;
  /** 上一幀遙測（事件比對用；重置後為 null） */
  private prevTelemetry: FlightTelemetry | null = null;

  // Input state
  /** 鍵盤、滑鼠、手把與搖桿的整合輸入 */
  public readonly input = new FlightInputController();
  /** 固定步長累加器（120 Hz） */
  private readonly stepper = new FixedStepAccumulator(FIXED_TIME_STEP, 40);
  /** 目前天氣設定（重置飛機時保留） */
  private weather: WeatherSettings = { ...CALM_WEATHER };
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

  // Bound event listeners for clean teardown
  private readonly onResizeBound: () => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onVisibilityBound: () => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: () => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextLostBound: (e: Event) => void;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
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

    // Initialize airliner parked cleanly on Runway 36 threshold
    this.physics = createInitialAircraftState();
    this.resetInterpolation();
    this.syncAircraftTransform();
    this.cameraRig.snapChase(this.pose);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind listeners
    this.onResizeBound = this.handleResize.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onBlurBound = this.clearInputs.bind(this);
    this.onVisibilityBound = () => {
      if (document.hidden) this.clearInputs();
    };
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.callbacks.onWebglContextLost?.();
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onVisibilityBound);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    this.renderer.domElement.addEventListener('wheel', this.onWheelBound, { passive: true });
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);

    this.emitTelemetryNow();

    this.lastTimeMs = performance.now();
    this.tick();
  }

  public setTimeOfDay(mode: TimeOfDay): void {
    this.timeOfDay = mode;
    this.envRig.setTimeOfDay(mode);
    this.world.setTimeOfDay(mode);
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

  /** 套用天氣（風向、風速、陣風、亂流）；重置飛機後仍保留 */
  public setWeather(weather: WeatherSettings): void {
    this.weather = { ...weather };
    setWeather(this.physics, this.weather);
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
  }

  /** 鏡頭震動開關（設定面板） */
  public setCameraShakeEnabled(enabled: boolean): void {
    this.feedback.setShakeEnabled(enabled);
  }

  public setAudioVolumes(volumes: AudioVolumes): void {
    this.audio.setVolumes(volumes);
  }

  /** 環境音區域（世界資料 world_layout 的 sound_zones） */
  public setSoundZones(zones: readonly SoundZone[]): void {
    this.audio.setSoundZones(zones);
  }

  public getAudioStatus(): AudioStatus {
    return this.audio.getStatus();
  }

  /** 重置飛機；任務進行中或剛結算時改為回到任務起點並重新開始任務 */
  public resetAircraft(): void {
    const def = this.missions.definition;
    if (def && this.startMission(def.id)) return;
    this.respawn(createInitialAircraftState());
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
    this.respawn(createSpawnState(spec));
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
    setWeather(this.physics, this.weather, true);
    this.resetInterpolation();
    this.syncAircraftTransform();
    this.cameraRig.snapChase(this.pose);
    this.prevTelemetry = null;
    this.perf.reset();
    this.events.emit({ type: 'reset' });
    this.emitTelemetryNow();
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

  public async loadCustomGlb(file: File): Promise<{ name: string; triangleCount: number }> {
    return this.aircraft.loadCustomGlb(file);
  }

  public restoreDefaultAircraft(): void {
    this.aircraft.restoreDefaultModel();
  }

  private clearInputs(): void {
    this.input.clear();
    this.cameraRig.endOrbitDrag();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    this.audio.unlock();
    const code = e.code;

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    // 單次觸發動作（C 視角、R 重置、F/V 襟翼放下/收上、G 起落架、/ 減速板、L 飛控律）
    if (!e.repeat) {
      const action = KEYBOARD_ACTIONS[code];
      if (action) {
        this.performAction(action);
        return;
      }
    }

    this.input.keyDown(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.input.keyUp(e.code);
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
    this.renderRootPos.copy(ROOT_OFFSET_FROM_CG).applyQuaternion(this.renderQuat).add(this.renderPos);
  }

  private handlePointerDown(e: PointerEvent): void {
    this.audio.unlock();
    this.cameraRig.beginOrbitDrag(e.clientX, e.clientY);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.cameraRig.dragOrbit(e.clientX, e.clientY)) return;

    if (this.mouseFlightEnabled && this.cameraMode !== 'orbit') {
      const rect = this.renderer.domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        this.input.setMouse(THREE.MathUtils.clamp(nx, -1, 1), THREE.MathUtils.clamp(ny, -1, 1));
      }
    }
  }

  private handlePointerUp(): void {
    this.cameraRig.endOrbitDrag();
  }

  private handleWheel(e: WheelEvent): void {
    this.cameraRig.zoomOrbit(e.deltaY);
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
    const steps = this.stepper.run(simSpan, () => {
      this.prevPos.copy(this.physics.position);
      this.prevQuat.copy(this.physics.quaternion);
      stepFlightPhysics(this.physics, input, FIXED_TIME_STEP);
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
    this.missions.update({ dt: simSpan, x: this.physics.position.x, z: this.physics.position.z, telemetry, touchdown });
    const alpha = this.stepper.alpha;
    this.renderPos.lerpVectors(this.prevPos, this.physics.position, alpha);
    this.renderQuat.slerpQuaternions(this.prevQuat, this.physics.quaternion, alpha);
    this.renderRootPos.copy(ROOT_OFFSET_FROM_CG).applyQuaternion(this.renderQuat).add(this.renderPos);

    // 3. 同步機體、可動件、城市、光照與相機
    this.syncAircraftTransform();

    const terrainY = Math.max(
      sampleTerrainHeight(this.renderRootPos.x, this.renderRootPos.z),
      WORLD_CONFIG.waterLevel
    );
    const activeGearHeight = THREE.MathUtils.lerp(
      PHYSICS_CONSTANTS.bellyHeight,
      PHYSICS_CONSTANTS.gearHeight,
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
      timeOfDay: this.timeOfDay,
      aglMeters,
      groundY: terrainY,
      aircraftPos: this.renderRootPos,
      isCockpitView: this.cameraMode === 'cockpit',
      physics: this.physics,
      pilotInput: input,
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
    });

    // 3. Render 3D scene
    this.renderer.render(this.scene, this.camera);

    // 4. Emit throttled HUD telemetry (~16 Hz)
    if (nowMs - this.lastHudEmitMs >= 62) {
      this.lastHudEmitMs = nowMs;
      this.callbacks.onTelemetry(telemetry);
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

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onVisibilityBound);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    this.renderer.domElement.removeEventListener('wheel', this.onWheelBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);

    this.feedback.dispose();
    this.missions.dispose();
    this.missionMarker.dispose();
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
