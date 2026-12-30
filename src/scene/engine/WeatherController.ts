// 天候接線（第二輪 B1：由 FlightEngine 抽出）。
// 負責天候型態演變、閃電、天空與霧、層雲與降雨、世界燈光模式，以及把風場套用到物理。

import { nightFactorFor, setNightFactor } from '../night/nightLights';

/** 白天低能見度時的夜景燈光強度【遊戲設定】：介於白天（0）與黃昏（0.6）之間 */
const LOW_VISIBILITY_NIGHT_FACTOR = 0.45;
import type * as THREE from 'three';
import { setWeather, type AircraftPhysicsState } from '../../sim/flightPhysics';
import { CALM_WEATHER, type TurbulenceLevel, type WeatherSettings } from '../../sim/wind';
import {
  ceilingFeet,
  describeWeather,
  effectiveWind,
  layerPosition,
  precipitationAt,
  skyOvercast,
  visibilityAt,
  WeatherDirector,
  WEATHER_LABELS,
  type WeatherMode,
  type WeatherStatus,
} from '../../sim/weather';
import type { EventBus } from '../../game/eventBus';
import type { GameEvent } from '../../game/gameEvents';
import type { EnvironmentRig, LightingMode, TimeOfDay } from '../environmentRig';
import { pavementWet } from '../pavementDetail';
import type { IslandWorldBundle } from '../terrainMesh';
import { WeatherEffects } from '../weatherEffects';

/** 地面能見度低於此值（m）時，即使白天也開啟跑道、城市與機外燈光（遊戲設定） */
const LOW_VISIBILITY_LIGHTS_M = 6000;

export interface WeatherControllerDeps {
  scene: THREE.Scene;
  events: EventBus<GameEvent>;
  envRig: EnvironmentRig;
  world: IslandWorldBundle;
  /** 目前物理狀態（重置飛機後會換成新物件，因此以函式取得） */
  getPhysics: () => AircraftPhysicsState;
  onStatus?: (status: WeatherStatus) => void;
}

export interface WeatherFrame {
  dt: number;
  elapsedSec: number;
  camera: THREE.PerspectiveCamera;
  cockpit: boolean;
  /** 飛機根節點高度（m，降雨音效用） */
  aircraftY: number;
}

export class WeatherController {
  private readonly director = new WeatherDirector();
  private readonly fx: WeatherEffects;
  private timeOfDay: TimeOfDay = 'day';
  /** 世界與機體燈光模式（夜間、黃昏或低能見度時為 dusk） */
  private lighting: LightingMode = 'day';
  /** 玩家風設定（重置飛機時保留） */
  private player: WeatherSettings = { ...CALM_WEATHER };
  /** 閃電閃光包絡（0..1） */
  private flash = 0;
  private applyTimer = 0;
  private statusTimer = 0;
  /** 飛機處降雨量（音效用） */
  private rainAtAircraft = 0;

  constructor(private readonly deps: WeatherControllerDeps) {
    this.fx = new WeatherEffects(deps.scene);
  }

  /** 使用者選的時段（白天／黃昏／夜間；HUD 亮度用） */
  get selectedTimeOfDay(): TimeOfDay {
    return this.timeOfDay;
  }

  get lightingMode(): LightingMode {
    return this.lighting;
  }

  /** 目前天候（能見度、降水量；HUD 亮度與描邊用） */
  get condition(): { readonly visibilityM: number; readonly precipitation: number } {
    return this.director.condition;
  }

  /** 地面平均風（玩家設定＋天候附加風；V6 海況用，不含陣風與亂流） */
  get surfaceWind(): { windSpeedKt: number; windFromDeg: number } {
    const d = this.director;
    return effectiveWind(this.player, d.condition, d.veerDeg, d.runwayWetness);
  }

  /** 目前亂流等級（玩家設定與天候取較強者；機長廣播用） */
  get turbulence(): TurbulenceLevel {
    const d = this.director;
    return effectiveWind(this.player, d.condition, d.veerDeg, d.runwayWetness).turbulence;
  }

  get rain(): number {
    return this.rainAtAircraft;
  }

  setTimeOfDay(mode: TimeOfDay): void {
    this.timeOfDay = mode;
    this.deps.envRig.setTimeOfDay(mode);
    this.refreshLighting(true);
  }

  /** 設定天候模式；immediate = true 時立即套用（遊戲啟動），否則約 6 秒過渡 */
  setMode(mode: WeatherMode, immediate = false): void {
    const d = this.director;
    const prev = d.preset;
    d.setMode(mode, immediate);
    const next = d.preset;
    if (!immediate && next !== prev) {
      this.deps.events.emit({ type: 'weatherChanged', from: prev, to: next, label: WEATHER_LABELS[next], dynamic: false });
    }
    this.applyToPhysics(immediate);
    this.refreshLighting(immediate);
    this.emitStatus();
  }

  /** 玩家的風設定（風向、風速、陣風、亂流）；天候型態的附加風疊加其上 */
  setPlayerWind(weather: WeatherSettings): void {
    this.player = { ...weather };
    this.applyToPhysics();
  }

  getStatus(): WeatherStatus {
    const d = this.director;
    const c = d.condition;
    return {
      mode: d.mode,
      preset: d.preset,
      previous: d.previousPreset,
      transition: d.transition,
      visibilityM: c.visibilityM,
      ceilingFt: ceilingFeet(c),
      runwayWetness: d.runwayWetness,
      precipitation: c.precipitation,
    };
  }

  /** 一句繁中天候描述（塔台天氣報告；晴朗無特殊時為 null） */
  getReport(): string | null {
    return describeWeather(this.getStatus());
  }

  /** 玩家風設定＋天候附加風、陣風、亂流與跑道濕度 → 物理 */
  applyToPhysics(immediate = false): void {
    const d = this.director;
    setWeather(this.deps.getPhysics(), effectiveWind(this.player, d.condition, d.veerDeg, d.runwayWetness), immediate);
  }

  /** 每幀推進天候並更新天空、霧、層雲、降雨、燈光與物理風場 */
  update(f: WeatherFrame): void {
    const { dt, camera } = f;
    const d = this.director;
    const physics = this.deps.getPhysics();
    const result = d.update(dt);
    if (result.changed) {
      const { from, to } = result.changed;
      this.deps.events.emit({ type: 'weatherChanged', from, to, label: WEATHER_LABELS[to], dynamic: true });
      this.emitStatus();
    }
    for (const strike of result.strikes) {
      this.flash = Math.max(this.flash, strike.intensity);
      this.deps.events.emit({ type: 'lightning', distanceM: strike.distanceM, intensity: strike.intensity });
    }
    // 閃光快速衰減並帶有閃爍
    this.flash *= Math.exp(-dt / 0.14);
    if (this.flash < 0.01) this.flash = 0;
    const flash = this.flash * (0.55 + 0.45 * Math.abs(Math.sin(f.elapsedSec * 47)));

    const c = d.condition;
    const camY = camera.position.y;
    const layer = layerPosition(c, camY);
    const fog = this.deps.scene.fog as THREE.FogExp2;
    const env = this.deps.envRig;
    env.setWeatherLook({
      overcast: skyOvercast(c, camY),
      visibilityM: visibilityAt(c, camY),
      inCloud: layer.inCloud,
      flash,
      // 有層雲（陰天、雨天）時積雲埋在雲層裡，不另外畫（與高層雲相同處理）
      cumulusCover: c.cumulusCover * (1 - Math.min(1, c.layerCover)),
      highCover: c.highCover * (1 - c.layerCover),
      cloudGrey: Math.max(c.precipitation, c.layerCover * 0.4),
      // V2：積雲雲底約 1,400 m（晴天積雲常見高度，一般理解，需驗證）；有層雲時降到層雲雲底；雷雨時長成積雨雲
      cumulusBaseM: 1400 + (Math.min(1400, c.layerBaseM) - 1400) * Math.min(1, c.layerCover),
      towering: c.lightning,
      deckCover: camY > c.layerTopM ? c.layerCover : 0,
      deckTopM: c.layerTopM,
    });
    this.fx.update({
      cameraPosition: camera.position,
      cameraVelocity: physics.velocity,
      wind: physics.windWorld,
      layerCover: c.layerCover,
      layerBaseM: c.layerBaseM,
      layerTopM: c.layerTopM,
      rain: precipitationAt(c, camY),
      cockpit: f.cockpit,
      sunLight: env.sunLight,
      hemiLight: env.hemiLight,
      fogColor: fog.color,
      flash,
      dt,
    });
    pavementWet.value = d.runwayWetness;
    this.rainAtAircraft = precipitationAt(c, f.aircraftY);

    this.applyTimer -= dt;
    if (this.applyTimer <= 0) {
      this.applyTimer = 0.5;
      this.applyToPhysics();
      this.refreshLighting();
    }
    this.statusTimer -= dt;
    if (this.statusTimer <= 0) {
      this.statusTimer = 0.5;
      this.emitStatus();
    }
  }

  dispose(): void {
    this.fx.dispose();
  }

  /** 世界燈光：夜間、黃昏或低能見度時開燈 */
  private refreshLighting(force = false): void {
    const lowVis = this.director.condition.visibilityM < LOW_VISIBILITY_LIGHTS_M;
    const next: LightingMode = this.timeOfDay !== 'day' || lowVis ? 'dusk' : 'day';
    // V9 夜景：地表城市燈光、路燈、窗光強度依時段；白天低能見度時也開燈（強度為遊戲設定）
    setNightFactor(Math.max(nightFactorFor(this.timeOfDay), lowVis ? LOW_VISIBILITY_NIGHT_FACTOR : 0));
    if (!force && next === this.lighting) return;
    this.lighting = next;
    this.deps.world.setTimeOfDay(next);
  }

  private emitStatus(): void {
    this.deps.onStatus?.(this.getStatus());
  }
}
