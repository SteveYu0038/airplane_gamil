import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { AvionicsHUD } from './components/AvionicsHUD';
import { ControlsHelpPanel } from './components/ControlsHelpPanel';
import { FlightAssistCoach } from './components/FlightAssistCoach';
import { FlightModeBar } from './components/FlightModeBar';
import { GuidanceOverlay } from './components/GuidanceOverlay';
import { LaunchSetupPanel } from './components/LaunchSetupPanel';
import { MissionLayer } from './components/MissionLayer';
import { PerfOverlay } from './components/PerfOverlay';
import { SettingsPanel } from './components/SettingsPanel';
import { WeatherBadge } from './components/WeatherBadge';
import type { TimeWarpLevel } from './sim/timeWarp';
import { MiniMap } from './components/map/MiniMap';
import type { MapDataSource } from './components/map/mapDraw';
import type { GuidanceSettings, GuidanceSnapshot } from './guidance/guidanceTypes';
import { difficultyPreset, type DifficultyLevel } from './game/difficulty';
import type { FlightAssistCue } from './guidance/flightAssist';
import { buildPois, TrackRecorder, type NavPoi } from './game/navMath';
import type { FullPerfStats } from './game/perfMonitor';
import { LiveValue, useLive } from './game/liveStore';
import { trackModelLoading } from './boot/trackModels';
import { loadSettings, saveSettings, type GameSettings } from './game/settings';
import type { AudioBus, AudioVolumes } from './audio/audioMath';
import {
  getAircraftEntry,
  type AircraftCatalogEntry,
  type BuiltInAircraftId,
} from './sim/aircraftCatalog';
import type { AutopilotStatus, PilotMode } from './sim/autopilot';
import { FLAP_LABELS, PHYSICS_CONSTANTS, type FlightTelemetry } from './sim/flightPhysics';
import { getAirports, getWorldLayout } from './sim/terrainData';
import type { WeatherMode, WeatherStatus } from './sim/weather';
import type { WeatherSettings } from './sim/wind';
import type { CustomGlbOptions } from './scene/aircraftBuilder';
import type { TimeOfDay } from './scene/environmentRig';
import {
  FlightEngine,
  type CameraMode,
  type DepartureChoice,
  type HudColor,
  type HudMode,
  type QualityPreset,
  type StartScenario,
} from './scene/FlightEngine';
import { DEFAULT_DEPARTURE } from './sim/scenarioSpawn';

// 開啟時才需要的面板以動態載入分包，縮小首次載入的程式
const WorldMapPanel = lazy(() => import('./components/map/WorldMapPanel').then((m) => ({ default: m.WorldMapPanel })));
const CreditsPanel = lazy(() => import('./components/CreditsPanel').then((m) => ({ default: m.CreditsPanel })));
const BenchmarkPanel = lazy(() => import('./components/BenchmarkPanel').then((m) => ({ default: m.BenchmarkPanel })));

/** 一鍵效能基準（S1）：網址加 ?bench=1；?bench=ablate（台北進場）、ablate-runway（座艙跑道）為拆解量測；-fast／fast 為煙霧測試短版 */
const BENCH_MODE = (() => {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('bench');
  return v === '1' ? 'full' : v === 'fast' || v === 'ablate' || v === 'ablate-fast' || v === 'ablate-runway' ? v : null;
})();

/** 小地圖方向偏好（北方朝上／航向朝上）只存在本機瀏覽器 */
const MINIMAP_NORTH_UP_KEY = 'airplane.minimap.northUp';
function loadNorthUp(): boolean {
  try {
    return window.localStorage.getItem(MINIMAP_NORTH_UP_KEY) === '1';
  } catch {
    return false;
  }
}

const INITIAL_TELEMETRY: FlightTelemetry = {
  airspeedKnots: 0,
  altitudeFeet: 26,
  aglFeet: 0,
  throttlePct: 0,
  n1Pct: 22,
  headingDeg: 0,
  pitchDeg: 0,
  rollDeg: 0,
  rollRateDps: 0,
  spoilerPosition: 0,
  aoaDeg: 0,
  verticalSpeedFpm: 0,
  flaps: 1,
  gearDeployed: true,
  gearProgress: 1,
  gearCompression: 0,
  lastTouchdownFpm: null,
  inGroundEffect: true,
  onGround: true,
  onRunway: true,
  isStalling: false,
  isBraking: false,
  crashed: false,
  overspeed: false,
  crashReason: null,
  gLoad: 1,
  stallWarning: false,
  controlLaw: 'normal',
  tailStrike: false,
  hardLanding: false,
  groundSpeedKnots: 0,
  windFromDeg: 0,
  windSpeedKt: 0,
  reverserPosition: 0,
  reverserDeployed: false,
  autobrake: 'off',
  autobrakeActive: false,
  brakeFraction: 1,
};

const INITIAL_AUTOPILOT_STATUS: AutopilotStatus = {
  enabled: false,
  pilotMode: 'manual',
  mode: 'hold',
  autolandPhase: null,
  targetHeadingDeg: 360,
  targetAltitudeFt: 3000,
  targetSpeedKt: 240,
  runwayLabel: null,
  distanceKm: null,
  statusText: '手動駕駛',
};

/** 高頻狀態（遙測、自動駕駛、飛行輔助、指引、天候）：引擎寫入，顯示元件各自訂閱（第二輪 B3） */
interface LiveState {
  telemetry: LiveValue<FlightTelemetry>;
  autopilot: LiveValue<AutopilotStatus>;
  assistCue: LiveValue<FlightAssistCue | null>;
  guidance: LiveValue<GuidanceSnapshot | null>;
  weather: LiveValue<WeatherStatus | null>;
}

function createLiveState(): LiveState {
  return {
    telemetry: new LiveValue(INITIAL_TELEMETRY),
    autopilot: new LiveValue(INITIAL_AUTOPILOT_STATUS),
    assistCue: new LiveValue<FlightAssistCue | null>(null),
    guidance: new LiveValue<GuidanceSnapshot | null>(null),
    weather: new LiveValue<WeatherStatus | null>(null),
  };
}

type HudStaticProps = Omit<ComponentProps<typeof AvionicsHUD>, 'telemetry' | 'targetHeadingDeg' | 'flightDirector' | 'phaseLabel'>;

/** 抬頭顯示器：訂閱遙測、自動駕駛目標航向與飛行指引桿 */
const LiveAvionicsHUD = memo(function LiveAvionicsHUD({ live, ...rest }: HudStaticProps & { live: LiveState }) {
  const telemetry = useLive(live.telemetry);
  const autopilot = useLive(live.autopilot);
  const cue = useLive(live.assistCue);
  const targetHeadingDeg = useMemo(() => {
    if (autopilot.pilotMode === 'autopilot') return autopilot.targetHeadingDeg;
    if (cue?.enabled && cue.heading) return cue.heading.targetHeadingDeg;
    return null;
  }, [autopilot.pilotMode, autopilot.targetHeadingDeg, cue]);
  const flightDirector = useMemo(() => {
    if (!cue?.enabled || !cue.director) return null;
    return { pitchDeltaDeg: cue.director.pitchDeltaDeg, bankDeltaDeg: cue.director.bankDeltaDeg };
  }, [cue]);
  return (
    <AvionicsHUD
      {...rest}
      telemetry={telemetry}
      targetHeadingDeg={targetHeadingDeg}
      flightDirector={flightDirector}
      phaseLabel={cue?.phaseLabel ?? '停機'}
    />
  );
});

type ModeBarStaticProps = Omit<ComponentProps<typeof FlightModeBar>, 'pilotMode' | 'autopilotStatus' | 'assistCue' | 'onGround' | 'crashed'>;

/** 駕駛模式列：訂閱自動駕駛狀態、飛行輔助提示與地面／墜毀狀態 */
const LiveFlightModeBar = memo(function LiveFlightModeBar({ live, ...rest }: ModeBarStaticProps & { live: LiveState }) {
  const autopilot = useLive(live.autopilot);
  const cue = useLive(live.assistCue);
  const onGround = useLive(live.telemetry, (t) => t.onGround);
  const crashed = useLive(live.telemetry, (t) => t.crashed);
  return (
    <FlightModeBar {...rest} pilotMode={autopilot.pilotMode} autopilotStatus={autopilot} assistCue={cue} onGround={onGround} crashed={crashed} />
  );
});

const LiveGuidanceOverlay = memo(function LiveGuidanceOverlay({ live }: { live: LiveState }) {
  return <GuidanceOverlay snapshot={useLive(live.guidance)} />;
});

const LiveWeatherBadge = memo(function LiveWeatherBadge({ live, timeWarp }: { live: LiveState; timeWarp: TimeWarpLevel }) {
  return <WeatherBadge status={useLive(live.weather)} timeWarp={timeWarp} />;
});

const LiveFlightAssistCoach = memo(function LiveFlightAssistCoach({ live, hidden }: { live: LiveState; hidden: boolean }) {
  const cue = useLive(live.assistCue);
  const crashed = useLive(live.telemetry, (t) => t.crashed);
  return <FlightAssistCoach cue={cue} crashed={crashed} hidden={hidden} />;
});

type SettingsStaticProps = Omit<ComponentProps<typeof SettingsPanel>, 'flaps' | 'gearDeployed' | 'onGround' | 'pilotMode'>;

/** 設定面板：只訂閱襟翼、起落架、地面與駕駛模式（變動時才重繪） */
const LiveSettingsPanel = memo(function LiveSettingsPanel({ live, ...rest }: SettingsStaticProps & { live: LiveState }) {
  const flaps = useLive(live.telemetry, (t) => t.flaps);
  const gearDeployed = useLive(live.telemetry, (t) => t.gearDeployed);
  const onGround = useLive(live.telemetry, (t) => t.onGround);
  const pilotMode = useLive(live.autopilot, (a) => a.pilotMode);
  return <SettingsPanel {...rest} flaps={flaps} gearDeployed={gearDeployed} onGround={onGround} pilotMode={pilotMode} />;
});

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<FlightEngine | null>(null);
  const prevEnginePilotModeRef = useRef<PilotMode>('manual');

  // 啟動時讀取上次保存的設定（讀取失敗則使用預設值）
  const [initialSettings] = useState<GameSettings>(() => loadSettings());

  const [live] = useState(createLiveState);
  const [aircraftId, setAircraftId] = useState<BuiltInAircraftId>(initialSettings.aircraftId);
  const [currentAircraft, setCurrentAircraft] = useState<AircraftCatalogEntry>(() =>
    getAircraftEntry(initialSettings.aircraftId)
  );
  const [pilotMode, setPilotMode] = useState<PilotMode>(initialSettings.pilotMode);
  const [flightAssist, setFlightAssist] = useState<boolean>(initialSettings.flightAssist);
  const [startScenario, setStartScenario] = useState<StartScenario>('runway');
  const [departure, setDeparture] = useState<DepartureChoice>(DEFAULT_DEPARTURE);
  const [launchSetupOpen, setLaunchSetupOpen] = useState(true);

  const [cameraMode, setCameraMode] = useState<CameraMode>(initialSettings.cameraMode);
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(initialSettings.timeOfDay);
  const [quality, setQuality] = useState<QualityPreset>(initialSettings.quality);
  const [mouseFlightEnabled, setMouseFlightEnabled] = useState(initialSettings.mouseFlight);
  const [audioMuted, setAudioMuted] = useState(initialSettings.audioMuted);
  const [showPerf, setShowPerf] = useState(initialSettings.showPerf);
  const [volumes, setVolumes] = useState<AudioVolumes>(initialSettings.volumes);
  const [weather, setWeather] = useState<WeatherSettings>(initialSettings.weather);
  const [weatherMode, setWeatherMode] = useState<WeatherMode>(initialSettings.weatherMode);
  const [cameraShake, setCameraShake] = useState(initialSettings.cameraShake);
  const [dynamicResolution, setDynamicResolution] = useState(initialSettings.dynamicResolution);
  const [hudMode, setHudMode] = useState<HudMode>(initialSettings.hudMode);
  const [timeWarp, setTimeWarp] = useState<TimeWarpLevel>(1);
  const [hudColor, setHudColor] = useState<HudColor>(initialSettings.hudColor);
  const [guidanceSettings, setGuidanceSettings] = useState<GuidanceSettings>(initialSettings.guidance);
  const [showCredits, setShowCredits] = useState(false);
  const [perfStats, setPerfStats] = useState<FullPerfStats | null>(null);
  const [customModelInfo, setCustomModelInfo] = useState<{
    name: string;
    triangleCount: number;
  } | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  // 全景地圖與小地圖
  const [showWorldMap, setShowWorldMap] = useState(false);
  const [miniMapNorthUp, setMiniMapNorthUp] = useState(loadNorthUp);
  const [navTarget, setNavTarget] = useState<NavPoi | null>(null);
  const [mapSource] = useState<MapDataSource>(() => ({
    getPose: () => engineRef.current?.getNavPose() ?? null,
    getMissionOverlay: () => engineRef.current?.missions.getMapOverlay() ?? null,
    track: new TrackRecorder(),
    pois: buildPois(getWorldLayout(), getAirports()),
    // 圓形可飛行範圍（若物理改為北台灣矩形範圍、此常數不存在時，地圖不畫邊界）
    boundaryRadiusM: Number((PHYSICS_CONSTANTS as Record<string, unknown>).worldBoundary) || 0,
  }));

  const currentFlapLabels = useMemo(
    () => currentAircraft.config.flapSettings.map((f) => f.label),
    [currentAircraft]
  );

  // Mount Three.js FlightEngine strictly once in an isolated ref container
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    document.body.dataset.state = 'playing';
    document.body.dataset.audio = 'idle';
    document.body.dataset.camera = initialSettings.cameraMode;
    document.body.dataset.timeofday = initialSettings.timeOfDay;

    const stopTrackingModels = trackModelLoading();
    const engine = new FlightEngine(
      mountEl,
      {
        onTelemetry: (next) => {
          live.telemetry.set(next);
          document.body.dataset.airspeed = String(Math.round(next.airspeedKnots));
          document.body.dataset.altitude = String(Math.round(next.altitudeFeet));
          document.body.dataset.throttle = String(next.throttlePct);
          document.body.dataset.n1 = String(next.n1Pct);
          document.body.dataset.flaps =
            engineRef.current?.getCurrentAircraft().config.flapSettings[next.flaps]?.label ??
            FLAP_LABELS[next.flaps];
          document.body.dataset.gear = next.gearDeployed ? 'down' : 'up';
          document.body.dataset.onground = String(next.onGround);
        },
        onCameraModeChange: (mode) => {
          setCameraMode(mode);
          document.body.dataset.camera = mode;
        },
        onWebglContextLost: () => {
          setWebglLost(true);
          document.body.dataset.webgl = 'lost';
        },
        onHudModeChange: (mode) => setHudMode(mode),
        onTimeWarpChange: (level) => setTimeWarp(level),
        onWebglContextRestored: () => {
          setWebglLost(false);
          document.body.dataset.webgl = 'restored';
        },
        onAudioStatusChange: (status) => {
          document.body.dataset.audio = status;
        },
        onWeatherStatus: (status) => {
          live.weather.set(status);
          document.body.dataset.weather = status.preset;
        },
        onAutopilotStatus: (status) => {
          live.autopilot.set(status);
          if (status.pilotMode !== prevEnginePilotModeRef.current) {
            prevEnginePilotModeRef.current = status.pilotMode;
            setPilotMode(status.pilotMode);
          }
        },
        onFlightAssistCue: (cue) => {
          live.assistCue.set(cue);
        },
        onAircraftChange: (entry) => {
          setCurrentAircraft(entry);
          setAircraftId(entry.id);
        },
      },
      {
        aircraftId: initialSettings.aircraftId,
        pilotMode: initialSettings.pilotMode,
        flightAssist: initialSettings.flightAssist,
        hudMode: initialSettings.hudMode,
        hudColor: initialSettings.hudColor,
      }
    );
    engineRef.current = engine;

    // 套用保存的設定
    engine.setWeatherMode(initialSettings.weatherMode, true);
    engine.setTimeOfDay(initialSettings.timeOfDay);
    engine.setQuality(initialSettings.quality);
    engine.setCameraMode(initialSettings.cameraMode);
    engine.setMouseFlightEnabled(initialSettings.mouseFlight);
    engine.setAudioMuted(initialSettings.audioMuted);
    engine.setGuidanceSettings(initialSettings.guidance);
    engine.guidance.setSnapshotListener((snap) => {
      live.guidance.set(snap);
      document.body.dataset.flightPhase = snap.phase;
    });

    // 飛行航跡：每 0.25 秒取樣一次；重置飛機時清除
    const offTrackReset = engine.events.on('reset', () => mapSource.track.clear());
    const trackTimer = window.setInterval(() => {
      const pose = engine.getNavPose();
      mapSource.track.push(pose.x, pose.z);
    }, 250);

    // 開發模式下把遊戲事件印在主控台，方便除錯
    const offDebug = import.meta.env.DEV
      ? engine.events.onAny((event) => console.debug('[事件]', event))
      : () => {};

    return () => {
      stopTrackingModels();
      offDebug();
      offTrackReset();
      window.clearInterval(trackTimer);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // 設定變更時保存
  useEffect(() => {
    saveSettings({
      cameraMode,
      timeOfDay,
      quality,
      mouseFlight: mouseFlightEnabled,
      audioMuted,
      showPerf,
      volumes,
      weather,
      weatherMode,
      cameraShake,
      guidance: guidanceSettings,
      aircraftId,
      pilotMode,
      flightAssist,
      hudMode,
      hudColor,
      dynamicResolution,
    });
  }, [
    cameraMode,
    timeOfDay,
    quality,
    mouseFlightEnabled,
    audioMuted,
    showPerf,
    volumes,
    weather,
    weatherMode,
    cameraShake,
    guidanceSettings,
    aircraftId,
    pilotMode,
    flightAssist,
    hudMode,
    hudColor,
    dynamicResolution,
  ]);

  // F3 切換效能面板
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'F3' && !e.repeat) {
        e.preventDefault();
        setShowPerf((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // M 開關全景地圖、N 切換小地圖方向、U 開關機庫設定、推油門 W 或 Esc 關閉設定面板
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.repeat) return;
      if (e.code === 'KeyM') setShowWorldMap((v) => !v);
      else if (e.code === 'KeyN') setMiniMapNorthUp((v) => !v);
      else if (e.code === 'KeyU') setLaunchSetupOpen((v) => !v);
      else if (e.code === 'KeyW') setLaunchSetupOpen(false);
      else if (e.code === 'Escape') {
        setShowWorldMap(false);
        setLaunchSetupOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(MINIMAP_NORTH_UP_KEY, miniMapNorthUp ? '1' : '0');
    } catch {
      // 無法寫入（私密模式等）時忽略
    }
  }, [miniMapNorthUp]);

  /** 選定目的地；同步給塔台進場與手動航向／自動導引 */
  const handleSelectNavTarget = useCallback((poi: NavPoi | null) => {
    setNavTarget(poi);
    try {
      engineRef.current?.guidance.setDestination(poi?.kind === 'airport' ? poi.id.replace(/^apt_/, '') : null);
      engineRef.current?.setNavTarget(poi ? { x: poi.x, z: poi.z, label: poi.name } : null);
    } catch (err) {
      console.warn('[地圖] 無法設定指引目的地', err);
    }
  }, []);

  // 效能面板開啟時每 0.5 秒更新統計；同時寫入 body 資料屬性供自動化量測讀取
  useEffect(() => {
    if (!showPerf) {
      setPerfStats(null);
      delete document.body.dataset.perf;
      return;
    }
    const id = window.setInterval(() => {
      const stats = engineRef.current?.getPerfStats() ?? null;
      setPerfStats(stats);
      if (stats) document.body.dataset.perf = JSON.stringify(stats);
    }, 500);
    return () => window.clearInterval(id);
  }, [showPerf]);

  // 效能基準結束後還原進入頁面時的設定（量測期間的視角切換會經回呼寫回設定）
  const restoreAfterBenchmark = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setQuality(initialSettings.quality);
    engine.setTimeOfDay(initialSettings.timeOfDay);
    engine.setWeatherMode(initialSettings.weatherMode, true);
    engine.setCameraMode(initialSettings.cameraMode);
    engine.resetAircraft();
  }, [initialSettings]);

  const handleTimeOfDayChange = useCallback((mode: TimeOfDay) => {
    setTimeOfDay(mode);
    document.body.dataset.timeofday = mode;
    engineRef.current?.setTimeOfDay(mode);
  }, []);

  const handleQualityChange = useCallback((nextQuality: QualityPreset) => {
    setQuality(nextQuality);
    engineRef.current?.setQuality(nextQuality);
  }, []);

  const handleCameraModeChange = useCallback((mode: CameraMode) => {
    engineRef.current?.setCameraMode(mode);
  }, []);

  const handleCycleFlaps = useCallback(() => {
    engineRef.current?.cycleFlapsSetting();
  }, []);

  const handleToggleGear = useCallback(() => {
    engineRef.current?.toggleGearSetting();
  }, []);

  const handleMouseFlightToggle = useCallback((enabled: boolean) => {
    setMouseFlightEnabled(enabled);
    engineRef.current?.setMouseFlightEnabled(enabled);
  }, []);

  const handleVolumeChange = useCallback((bus: AudioBus, value: number) => {
    setVolumes((prev) => ({ ...prev, [bus]: value }));
  }, []);

  // 音量變更時套用到音訊系統
  useEffect(() => {
    engineRef.current?.setAudioVolumes(volumes);
  }, [volumes]);

  const handleWeatherChange = useCallback((patch: Partial<WeatherSettings>) => {
    setWeather((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleWeatherModeChange = useCallback((mode: WeatherMode) => {
    setWeatherMode(mode);
    engineRef.current?.setWeatherMode(mode);
  }, []);

  // 天氣變更時套用到物理（重置飛機後仍保留）
  useEffect(() => {
    engineRef.current?.setWeather(weather);
  }, [weather]);

  useEffect(() => {
    engineRef.current?.setCameraShakeEnabled(cameraShake);
  }, [cameraShake]);

  useEffect(() => {
    // 效能基準量測固定解析度，期間不套用
    engineRef.current?.setDynamicResolutionEnabled(dynamicResolution && !BENCH_MODE);
  }, [dynamicResolution]);

  useEffect(() => {
    engineRef.current?.setHudMode(hudMode);
  }, [hudMode]);

  useEffect(() => {
    engineRef.current?.setHudColor(hudColor);
  }, [hudColor]);

  // 指引設定變更時套用（提示、語音朗讀、報高、語音輸入、語速）
  useEffect(() => {
    engineRef.current?.setGuidanceSettings(guidanceSettings);
  }, [guidanceSettings]);

  const handleGuidanceChange = useCallback((patch: Partial<GuidanceSettings>) => {
    setGuidanceSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // 聲音選單與試聽（引擎尚未建立時回傳空清單）
  const getVoiceOptions = useCallback(() => engineRef.current?.getVoiceOptions() ?? [], []);
  const handlePreviewVoice = useCallback((channel: 'guide' | 'tower') => engineRef.current?.previewVoice(channel), []);

  // 難度預設：一次套用飛行輔助、HUD 模式與指引提示（各項仍可個別調整）
  const handleDifficultyChange = useCallback((level: DifficultyLevel) => {
    const p = difficultyPreset(level);
    setFlightAssist(p.flightAssist);
    engineRef.current?.setFlightAssistEnabled(p.flightAssist);
    setHudMode(p.hudMode);
    setGuidanceSettings((prev) => ({ ...prev, hints: p.hints }));
  }, []);

  // Esc 關閉素材致謝頁
  useEffect(() => {
    if (!showCredits) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') setShowCredits(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCredits]);

  const handleAudioMuteToggle = useCallback((muted: boolean) => {
    setAudioMuted(muted);
    engineRef.current?.setAudioMuted(muted);
  }, []);

  const handleResetAircraft = useCallback(() => {
    engineRef.current?.resetAircraft();
  }, []);

  const handleImportGlb = useCallback(
    async (
      file: File,
      options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId }
    ) => {
      if (!engineRef.current) return;
      const info = await engineRef.current.loadCustomGlb(file, options);
      setCustomModelInfo(info);
    },
    []
  );

  const handleRestoreDefaultModel = useCallback(() => {
    engineRef.current?.restoreDefaultAircraft();
    setCustomModelInfo(null);
  }, []);

  const handleSelectAircraft = useCallback(
    async (id: BuiltInAircraftId, scenario: StartScenario) => {
      if (!engineRef.current) return;
      await engineRef.current.selectAircraft(id, scenario);
      setCustomModelInfo(null);
    },
    []
  );

  const handleScenarioChange = useCallback((scenario: StartScenario) => {
    setStartScenario(scenario);
    void engineRef.current?.startScenario(scenario);
  }, []);

  /** 出發機場／跑道端（D15）：設定後立即把飛機移到該跑道的目前情境起點 */
  const handleDepartureChange = useCallback(
    (choice: DepartureChoice) => {
      setDeparture(choice);
      const engine = engineRef.current;
      if (!engine) return;
      engine.setDeparture(choice);
      void engine.startScenario(startScenario);
    },
    [startScenario]
  );

  const airportPois = useMemo(() => mapSource.pois.filter((p) => p.kind === 'airport'), [mapSource]);

  const handleDestinationChange = useCallback(
    (poiId: string | null) => {
      handleSelectNavTarget(poiId ? mapSource.pois.find((p) => p.id === poiId) ?? null : null);
    },
    [handleSelectNavTarget, mapSource]
  );

  const handlePilotModeChange = useCallback((mode: PilotMode) => {
    setPilotMode(mode);
    engineRef.current?.setPilotMode(mode);
  }, []);

  const handleFlightAssistChange = useCallback((enabled: boolean) => {
    setFlightAssist(enabled);
    engineRef.current?.setFlightAssistEnabled(enabled);
  }, []);

  const handleStartFlight = useCallback(() => {
    setLaunchSetupOpen(false);
    const engine = engineRef.current;
    if (!engine) return;
    if (pilotMode === 'autopilot') {
      if (startScenario === 'approach') {
        engine.engageAutoland();
      } else {
        engine.setPilotMode('autopilot');
      }
    }
  }, [pilotMode, startScenario]);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#061016]">
      {/* Isolated WebGL Canvas Container */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 w-full h-full"
        aria-label="3D 飛行模擬視窗"
      />

      {/* Responsive Commercial Airliner Avionics HUD */}
      <LiveAvionicsHUD
        live={live}
        cameraMode={cameraMode}
        onReset={handleResetAircraft}
        aircraftName={customModelInfo ? customModelInfo.name : currentAircraft.shortName}
        flapLabels={currentFlapLabels}
      />

      {/* 頂部中央駕駛模式與航向引導條 */}
      <LiveFlightModeBar
        live={live}
        flightAssist={flightAssist}
        onPilotModeChange={handlePilotModeChange}
        onFlightAssistToggle={() => engineRef.current?.toggleFlightAssist()}
        onEngageHold={() => engineRef.current?.setAutopilotHold()}
        onEngageTakeoff={() => engineRef.current?.engageAutoTakeoff()}
        onEngageAutoland={() => engineRef.current?.engageAutoland()}
        onAdjustTargets={(patch) => engineRef.current?.adjustAutopilotTargets(patch)}
      />

      {/* 右下角小地圖（羅盤＋最近機場／目的地方位） */}
      <MiniMap
        source={mapSource}
        target={navTarget}
        northUp={miniMapNorthUp}
        onToggleNorthUp={() => setMiniMapNorthUp((v) => !v)}
        onOpenMap={() => setShowWorldMap(true)}
      />

      {/* 飛行指引：字幕、下一步、進場偏差、塔台無線電選單 */}
      <LiveGuidanceOverlay live={live} />
      {/* 天候狀態小標（左上角） */}
      <LiveWeatherBadge live={live} timeWarp={timeWarp} />

      {/* 手動飛行輔助操作指引與檢查表 */}
      <LiveFlightAssistCoach live={live} hidden={launchSetupOpen} />

      {/* 開局機庫與起飛配置面板 */}
      <LaunchSetupPanel
        open={launchSetupOpen}
        selectedAircraftId={aircraftId}
        customModelInfo={customModelInfo}
        pilotMode={pilotMode}
        flightAssist={flightAssist}
        scenario={startScenario}
        airports={airportPois}
        departure={departure}
        onDepartureChange={handleDepartureChange}
        destinationId={navTarget?.kind === 'airport' ? navTarget.id : null}
        onDestinationChange={handleDestinationChange}
        onScenarioChange={handleScenarioChange}
        onSelectAircraft={handleSelectAircraft}
        onPilotModeChange={setPilotMode}
        onFlightAssistChange={handleFlightAssistChange}
        onImportGlb={handleImportGlb}
        onRestoreDefaultModel={handleRestoreDefaultModel}
        onStartFlight={handleStartFlight}
        onClose={() => setLaunchSetupOpen(false)}
      />

      {/* Bottom-Left Collapsible Keyboard Controls Help (Collapsed by default) */}
      <ControlsHelpPanel />

      {/* 飛行任務：選單（J）、任務面板、結算畫面 */}
      <MissionLayer engineRef={engineRef} />

      {/* Top-Right Environment, Quality & Blender (.glb) Importer */}
      <LiveSettingsPanel
        live={live}
        timeOfDay={timeOfDay}
        quality={quality}
        cameraMode={cameraMode}
        mouseFlightEnabled={mouseFlightEnabled}
        audioMuted={audioMuted}
        customModelInfo={customModelInfo}
        aircraftId={aircraftId}
        aircraftName={customModelInfo ? customModelInfo.name : currentAircraft.shortName}
        flightAssist={flightAssist}
        onTimeOfDayChange={handleTimeOfDayChange}
        onQualityChange={handleQualityChange}
        onCameraModeChange={handleCameraModeChange}
        onCycleFlaps={handleCycleFlaps}
        onToggleGear={handleToggleGear}
        onMouseFlightToggle={handleMouseFlightToggle}
        onAudioMuteToggle={handleAudioMuteToggle}
        volumes={volumes}
        onVolumeChange={handleVolumeChange}
        onOpenCredits={() => setShowCredits(true)}
        weather={weather}
        onWeatherChange={handleWeatherChange}
        weatherMode={weatherMode}
        onWeatherModeChange={handleWeatherModeChange}
        cameraShake={cameraShake}
        onCameraShakeToggle={setCameraShake}
        dynamicResolution={dynamicResolution}
        onDynamicResolutionToggle={setDynamicResolution}
        hudMode={hudMode}
        onHudModeChange={setHudMode}
        hudColor={hudColor}
        onHudColorChange={setHudColor}
        onResetAircraft={handleResetAircraft}
        onOpenLaunchSetup={() => setLaunchSetupOpen(true)}
        onPilotModeChange={handlePilotModeChange}
        onFlightAssistChange={handleFlightAssistChange}
        onDifficultyChange={handleDifficultyChange}
        onImportGlb={handleImportGlb}
        onRestoreDefaultModel={handleRestoreDefaultModel}
        guidance={guidanceSettings}
        onGuidanceChange={handleGuidanceChange}
        getVoiceOptions={getVoiceOptions}
        onPreviewVoice={handlePreviewVoice}
      />

      {showWorldMap && (
        <Suspense fallback={null}>
          <WorldMapPanel
            source={mapSource}
            target={navTarget}
            onSelectTarget={handleSelectNavTarget}
            onClose={() => setShowWorldMap(false)}
          />
        </Suspense>
      )}

      {showPerf && <PerfOverlay stats={perfStats} />}

      {BENCH_MODE && (
        <Suspense fallback={null}>
          <BenchmarkPanel getEngine={() => engineRef.current} fast={BENCH_MODE === 'fast' || BENCH_MODE === 'ablate-fast'}
            mode={BENCH_MODE === 'ablate-fast' ? 'ablate' : BENCH_MODE === 'ablate' || BENCH_MODE === 'ablate-runway' ? BENCH_MODE : 'standard'} onRestore={restoreAfterBenchmark} />
        </Suspense>
      )}

      {showCredits && (
        <Suspense fallback={null}>
          <CreditsPanel onClose={() => setShowCredits(false)} />
        </Suspense>
      )}

      {/* Graceful WebGL Context Loss Fallback */}
      {webglLost && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#061016]/95 p-6 text-center"
          data-testid="webgl-lost"
        >
          <div className="max-w-md p-6 bg-[#081c24] border border-emerald-400/50">
            <h1 className="text-lg font-bold text-emerald-200 mb-2">
              3D 繪圖環境暫時中斷
            </h1>
            <p className="text-sm text-emerald-100/80 mb-4">
              瀏覽器 WebGL 繪圖環境已遺失（常見於顯示卡驅動重設或系統休眠），正在等待自動恢復；若數秒後仍未恢復，請重新載入。
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-emerald-500 text-slate-950 text-sm font-semibold cursor-pointer"
            >
              重新載入模擬器
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
