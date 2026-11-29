import { useCallback, useEffect, useRef, useState } from 'react';
import { AvionicsHUD } from './components/AvionicsHUD';
import { ControlsHelpPanel } from './components/ControlsHelpPanel';
import { SettingsPanel } from './components/SettingsPanel';
import {
  FlightEngine,
  type CameraMode,
  type QualityPreset,
} from './scene/FlightEngine';
import type { TimeOfDay } from './scene/environmentRig';
import { FLAP_LABELS, type FlightTelemetry } from './sim/flightPhysics';

const INITIAL_TELEMETRY: FlightTelemetry = {
  airspeedKnots: 0,
  altitudeFeet: 26,
  aglFeet: 0,
  throttlePct: 0,
  n1Pct: 22,
  headingDeg: 0,
  pitchDeg: 0,
  rollDeg: 0,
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
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<FlightEngine | null>(null);

  const [telemetry, setTelemetry] = useState<FlightTelemetry>(INITIAL_TELEMETRY);
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('day');
  const [quality, setQuality] = useState<QualityPreset>('high');
  const [mouseFlightEnabled, setMouseFlightEnabled] = useState(false);
  const [audioMuted, setAudioMuted] = useState(false);
  const [customModelInfo, setCustomModelInfo] = useState<{
    name: string;
    triangleCount: number;
  } | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  // Mount Three.js FlightEngine strictly once in an isolated ref container
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    document.body.dataset.state = 'playing';
    document.body.dataset.camera = 'chase';
    document.body.dataset.timeofday = 'day';

    const engine = new FlightEngine(mountEl, {
      onTelemetry: (next) => {
        setTelemetry(next);
        document.body.dataset.airspeed = String(Math.round(next.airspeedKnots));
        document.body.dataset.altitude = String(Math.round(next.altitudeFeet));
        document.body.dataset.throttle = String(next.throttlePct);
        document.body.dataset.n1 = String(next.n1Pct);
        document.body.dataset.flaps = FLAP_LABELS[next.flaps];
        document.body.dataset.gear = next.gearDeployed ? 'down' : 'up';
        document.body.dataset.onground = String(next.onGround);
      },
      onCameraModeChange: (mode) => {
        setCameraMode(mode);
        document.body.dataset.camera = mode;
      },
      onWebglContextLost: () => {
        setWebglLost(true);
      },
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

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

  const handleAudioMuteToggle = useCallback((muted: boolean) => {
    setAudioMuted(muted);
    engineRef.current?.setAudioMuted(muted);
  }, []);

  const handleResetAircraft = useCallback(() => {
    engineRef.current?.resetAircraft();
  }, []);

  const handleImportGlb = useCallback(async (file: File) => {
    if (!engineRef.current) return;
    const info = await engineRef.current.loadCustomGlb(file);
    setCustomModelInfo(info);
  }, []);

  const handleRestoreDefaultModel = useCallback(() => {
    engineRef.current?.restoreDefaultAircraft();
    setCustomModelInfo(null);
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#061016]">
      {/* Isolated WebGL Canvas Container */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 w-full h-full"
        aria-label="3D 飛行模擬視窗"
      />

      {/* Responsive Commercial Airliner Avionics HUD */}
      <AvionicsHUD
        telemetry={telemetry}
        cameraMode={cameraMode}
        onReset={handleResetAircraft}
      />

      {/* Bottom-Left Collapsible Keyboard Controls Help (Collapsed by default) */}
      <ControlsHelpPanel />

      {/* Top-Right Environment, Quality & Blender (.glb) Importer */}
      <SettingsPanel
        timeOfDay={timeOfDay}
        quality={quality}
        cameraMode={cameraMode}
        flaps={telemetry.flaps}
        gearDeployed={telemetry.gearDeployed}
        onGround={telemetry.onGround}
        mouseFlightEnabled={mouseFlightEnabled}
        audioMuted={audioMuted}
        customModelInfo={customModelInfo}
        onTimeOfDayChange={handleTimeOfDayChange}
        onQualityChange={handleQualityChange}
        onCameraModeChange={handleCameraModeChange}
        onCycleFlaps={handleCycleFlaps}
        onToggleGear={handleToggleGear}
        onMouseFlightToggle={handleMouseFlightToggle}
        onAudioMuteToggle={handleAudioMuteToggle}
        onResetAircraft={handleResetAircraft}
        onImportGlb={handleImportGlb}
        onRestoreDefaultModel={handleRestoreDefaultModel}
      />

      {/* Graceful WebGL Context Loss Fallback */}
      {webglLost && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#061016]/95 p-6 text-center">
          <div className="max-w-md p-6 bg-[#081c24] border border-emerald-400/50">
            <h1 className="text-lg font-bold text-emerald-200 mb-2">
              3D 繪圖環境暫時中斷
            </h1>
            <p className="text-sm text-emerald-100/80 mb-4">
              瀏覽器 WebGL 繪圖上下文已遺失，請重新整理頁面以恢復 3D 飛行模擬器。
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
