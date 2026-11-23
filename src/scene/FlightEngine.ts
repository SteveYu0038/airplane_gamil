import * as THREE from 'three';
import {
  computeFlightTelemetry,
  createInitialAircraftState,
  cycleFlaps,
  PHYSICS_CONSTANTS,
  stepFlightPhysics,
  toggleLandingGear,
  type AircraftPhysicsState,
  type FlightControlInput,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import { sampleTerrainHeight, WORLD_CONFIG } from '../sim/terrainData';
import { createAircraftRig, type AircraftRig } from './aircraftBuilder';
import { createEnvironmentRig, type EnvironmentRig, type TimeOfDay } from './environmentRig';
import { createProceduralTextures, type ProceduralTexturePack } from './proceduralTextures';
import { buildIslandWorld, type IslandWorldBundle } from './terrainMesh';

export type CameraMode = 'chase' | 'cockpit' | 'orbit';
export type QualityPreset = 'high' | 'medium' | 'low';

export interface EngineCallbacks {
  onTelemetry: (telemetry: FlightTelemetry) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onWebglContextLost?: () => void;
}

const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'orbit'];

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

/**
 * Procedural Web Audio synthesizer for twin high-bypass turbofan spooling & stall warning.
 */
class TurbofanAudioEngine {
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
  private readonly audio = new TurbofanAudioEngine();

  private physics: AircraftPhysicsState;
  private cameraMode: CameraMode = 'chase';
  private timeOfDay: TimeOfDay = 'day';
  private mouseFlightEnabled = false;

  // Input state
  private readonly keysPressed = new Set<string>();
  private mouseNormX = 0;
  private mouseNormY = 0;

  // Spring-damped Chase Camera state
  private readonly chaseCamPos = new THREE.Vector3();
  private readonly chaseCamVel = new THREE.Vector3();
  private readonly chaseLookTarget = new THREE.Vector3();

  // Orbit Camera state (scaled for 35m commercial airliner)
  private orbitYaw = 0.62;
  private orbitPitch = 0.24;
  private orbitRadius = 52;
  private isOrbitDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Scratch vectors (zero GC allocation per frame)
  private readonly _vForward = new THREE.Vector3();
  private readonly _vUp = new THREE.Vector3();
  private readonly _vRight = new THREE.Vector3();
  private readonly _vDesiredCam = new THREE.Vector3();
  private readonly _vDesiredLook = new THREE.Vector3();
  private readonly _vSpringAcc = new THREE.Vector3();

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
    this.isSoftwareGl = detectSoftwareWebGL();

    // Renderer configured with modern THREE.PCFShadowMap (0 deprecation warnings)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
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
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.35, 18000);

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

    // Initialize airliner parked cleanly on Runway 36 threshold
    this.physics = createInitialAircraftState();
    this.syncAircraftTransform();
    this.snapChaseCamera();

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

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    if (mode === 'chase') {
      this.snapChaseCamera();
    }
    this.callbacks.onCameraModeChange(mode);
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

  public toggleGearSetting(): void {
    toggleLandingGear(this.physics);
    this.emitTelemetryNow();
  }

  public setMouseFlightEnabled(enabled: boolean): void {
    this.mouseFlightEnabled = enabled;
    if (!enabled) {
      this.mouseNormX = 0;
      this.mouseNormY = 0;
    }
  }

  public setAudioMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public resetAircraft(): void {
    this.physics = createInitialAircraftState();
    this.syncAircraftTransform();
    this.snapChaseCamera();
    this.emitTelemetryNow();
  }

  public async loadCustomGlb(file: File): Promise<{ name: string; triangleCount: number }> {
    return this.aircraft.loadCustomGlb(file);
  }

  public restoreDefaultAircraft(): void {
    this.aircraft.restoreDefaultModel();
  }

  private clearInputs(): void {
    this.keysPressed.clear();
    this.isOrbitDragging = false;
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

    // Edge-triggered one-shot controls (C = camera, R = reset, F = flaps, G = landing gear)
    if (!e.repeat) {
      if (code === 'KeyC') {
        this.cycleCameraMode();
        return;
      }
      if (code === 'KeyR') {
        this.resetAircraft();
        return;
      }
      if (code === 'KeyF') {
        this.cycleFlapsSetting();
        return;
      }
      if (code === 'KeyG') {
        this.toggleGearSetting();
        return;
      }
    }

    this.keysPressed.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysPressed.delete(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    this.audio.unlock();
    if (this.cameraMode === 'orbit') {
      this.isOrbitDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.cameraMode === 'orbit' && this.isOrbitDragging) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.orbitYaw -= dx * 0.0065;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.0055, -0.35, 1.28);
      return;
    }

    if (this.mouseFlightEnabled && this.cameraMode !== 'orbit') {
      const rect = this.renderer.domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        this.mouseNormX = Math.abs(nx) < 0.08 ? 0 : THREE.MathUtils.clamp(nx, -1, 1);
        this.mouseNormY = Math.abs(ny) < 0.08 ? 0 : THREE.MathUtils.clamp(ny, -1, 1);
      }
    }
  }

  private handlePointerUp(): void {
    this.isOrbitDragging = false;
  }

  private handleWheel(e: WheelEvent): void {
    if (this.cameraMode === 'orbit') {
      this.orbitRadius = THREE.MathUtils.clamp(this.orbitRadius + e.deltaY * 0.025, 22, 115);
    }
  }

  private readControlInput(): FlightControlInput {
    let throttleDelta = 0;
    if (this.keysPressed.has('KeyW')) throttleDelta += 1;
    if (this.keysPressed.has('KeyS')) throttleDelta -= 1;

    let pitch = 0;
    if (this.keysPressed.has('ArrowDown')) pitch += 1;
    if (this.keysPressed.has('ArrowUp')) pitch -= 1;

    let roll = 0;
    if (this.keysPressed.has('ArrowRight')) roll += 1;
    if (this.keysPressed.has('ArrowLeft')) roll -= 1;

    let yaw = 0;
    if (this.keysPressed.has('KeyD')) yaw += 1;
    if (this.keysPressed.has('KeyA')) yaw -= 1;

    if (this.mouseFlightEnabled && this.cameraMode !== 'orbit') {
      if (pitch === 0) pitch = this.mouseNormY * 0.85;
      if (roll === 0) roll = this.mouseNormX * 0.9;
    }

    const brake = this.keysPressed.has('KeyB');
    return { throttleDelta, pitch, roll, yaw, brake };
  }

  private syncAircraftTransform(): void {
    this.aircraft.root.position.copy(this.physics.position);
    this.aircraft.root.quaternion.copy(this.physics.quaternion);
  }

  private snapChaseCamera(): void {
    this._vForward.set(0, 0, -1).applyQuaternion(this.physics.quaternion).normalize();
    this._vUp.set(0, 1, 0).applyQuaternion(this.physics.quaternion).normalize();

    // Framed behind and slightly above the Airbus vertical tail, showing runway, terminal & urban skyline
    this.chaseCamPos
      .copy(this.physics.position)
      .addScaledVector(this._vForward, -47)
      .addScaledVector(this._vUp, 13.5);
    this.chaseCamVel.set(0, 0, 0);
    this.chaseLookTarget
      .copy(this.physics.position)
      .addScaledVector(this._vForward, 36)
      .addScaledVector(this._vUp, 2.5);

    this.camera.position.copy(this.chaseCamPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.chaseLookTarget);
  }

  private updateCamera(dt: number): void {
    this._vForward.set(0, 0, -1).applyQuaternion(this.physics.quaternion).normalize();
    this._vUp.set(0, 1, 0).applyQuaternion(this.physics.quaternion).normalize();
    this._vRight.set(1, 0, 0).applyQuaternion(this.physics.quaternion).normalize();

    const speed = this.physics.velocity.length();

    if (this.cameraMode === 'chase') {
      // Smooth dynamic FOV widening (58° -> 68°)
      const targetFov = 58 + THREE.MathUtils.clamp((speed - 35) / 110, 0, 1) * 10;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(
          this.camera.fov,
          targetFov,
          1 - Math.exp(-3.5 * dt)
        );
        this.camera.updateProjectionMatrix();
      }

      const followDist = 47 + THREE.MathUtils.clamp(speed / 28, 0, 7.5);
      this._vDesiredCam
        .copy(this.physics.position)
        .addScaledVector(this._vForward, -followDist)
        .addScaledVector(this._vUp, 13.2);

      const camGroundY = Math.max(
        sampleTerrainHeight(this._vDesiredCam.x, this._vDesiredCam.z),
        WORLD_CONFIG.waterLevel
      );
      if (this._vDesiredCam.y < camGroundY + 3.5) {
        this._vDesiredCam.y = camGroundY + 3.5;
      }

      // Weighty, cinematic spring-damper camera suitable for commercial airliners
      const stiffness = 32;
      const damping = 11.2;
      this._vSpringAcc
        .copy(this._vDesiredCam)
        .sub(this.chaseCamPos)
        .multiplyScalar(stiffness)
        .addScaledVector(this.chaseCamVel, -damping);

      this.chaseCamVel.addScaledVector(this._vSpringAcc, dt);
      this.chaseCamPos.addScaledVector(this.chaseCamVel, dt);

      this._vDesiredLook
        .copy(this.physics.position)
        .addScaledVector(this._vForward, 38)
        .addScaledVector(this._vUp, 2.4);
      const lookLerp = 1 - Math.exp(-9 * dt);
      this.chaseLookTarget.lerp(this._vDesiredLook, lookLerp);

      this.camera.position.copy(this.chaseCamPos);
      this.camera.up
        .set(0, 1, 0)
        .lerp(this._vUp, 0.16)
        .normalize();
      this.camera.lookAt(this.chaseLookTarget);
    } else if (this.cameraMode === 'cockpit') {
      // First-person Airbus flight deck perspective looking forward from nose cockpit
      if (Math.abs(this.camera.fov - 66) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 66, 1 - Math.exp(-8 * dt));
        this.camera.updateProjectionMatrix();
      }
      this._vDesiredCam
        .copy(this.physics.position)
        .addScaledVector(this._vForward, 14.8)
        .addScaledVector(this._vUp, 1.35);

      this.camera.position.copy(this._vDesiredCam);
      this.camera.quaternion.copy(this.physics.quaternion);
    } else {
      // 360° Orbit Inspection Camera
      if (Math.abs(this.camera.fov - 52) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 52, 1 - Math.exp(-6 * dt));
        this.camera.updateProjectionMatrix();
      }
      if (!this.isOrbitDragging) {
        this.orbitYaw += dt * 0.13;
      }
      const horiz = Math.cos(this.orbitPitch) * this.orbitRadius;
      const offsetX = Math.sin(this.orbitYaw) * horiz;
      const offsetZ = Math.cos(this.orbitYaw) * horiz;
      const offsetY = Math.sin(this.orbitPitch) * this.orbitRadius;

      this._vDesiredCam.set(
        this.physics.position.x + offsetX,
        this.physics.position.y + offsetY,
        this.physics.position.z + offsetZ
      );
      const camGroundY = Math.max(
        sampleTerrainHeight(this._vDesiredCam.x, this._vDesiredCam.z),
        WORLD_CONFIG.waterLevel
      );
      if (this._vDesiredCam.y < camGroundY + 2.5) {
        this._vDesiredCam.y = camGroundY + 2.5;
      }

      this.camera.position.lerp(this._vDesiredCam, 1 - Math.exp(-10 * dt));
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.physics.position);
    }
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

    // 1. Sub-stepped commercial airliner flight physics (<= 0.025s per step)
    const input = this.readControlInput();
    const subSteps = Math.max(1, Math.ceil(simSpan / 0.025));
    const stepDt = simSpan / subSteps;
    for (let s = 0; s < subSteps; s++) {
      stepFlightPhysics(this.physics, input, stepDt);
    }

    // 2. Sync airliner transform, animated parts, metropolis world, lighting, and camera
    this.syncAircraftTransform();

    const terrainY = Math.max(
      sampleTerrainHeight(this.physics.position.x, this.physics.position.z),
      WORLD_CONFIG.waterLevel
    );
    const activeGearHeight = THREE.MathUtils.lerp(
      PHYSICS_CONSTANTS.bellyHeight,
      PHYSICS_CONSTANTS.gearHeight,
      this.physics.gearProgress
    );
    const aglMeters = Math.max(0, this.physics.position.y - activeGearHeight - terrainY);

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
      aircraftPos: this.physics.position,
      isCockpitView: this.cameraMode === 'cockpit',
    });

    this.world.update(this.elapsedSec, simSpan);
    this.envRig.update(simSpan, this.physics.position);
    this.updateCamera(Math.min(simSpan, 0.08));
    this.audio.update(this.physics.actualThrust, this.physics.isStalling, this.elapsedSec);

    // 3. Render 3D scene
    this.renderer.render(this.scene, this.camera);

    // 4. Emit throttled HUD telemetry (~16 Hz)
    if (nowMs - this.lastHudEmitMs >= 62) {
      this.lastHudEmitMs = nowMs;
      this.emitTelemetryNow();
    }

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
