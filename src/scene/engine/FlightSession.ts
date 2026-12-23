// 飛行場次管理（第二輪 B1：由 FlightEngine 抽出）。
// 負責機型切換、起飛情境、重置、任務開始與結束、自訂模型匯入時的物理機型切換。
// 世界地圖計畫 D15「出發機場選擇」：出發跑道端由 setDeparture 設定，情境與重置都以它為準。

import { createInitialAircraftState, type AircraftPhysicsState } from '../../sim/flightPhysics';
import { getAircraftEntry, type AircraftCatalogEntry, type BuiltInAircraftId } from '../../sim/aircraftCatalog';
import { createSpawnState } from '../../sim/spawn';
import {
  DEFAULT_DEPARTURE,
  SPAWN_TERRAIN_RADIUS_M,
  resolveDepartureEnd,
  scenarioSpawnSpec,
  type DepartureChoice,
  type StartScenario,
} from '../../sim/scenarioSpawn';
import type { SpawnSpec } from '../../sim/spawn';
import { getAirports, getWorldLayout, loadTilesAround, sampleTerrainHeight } from '../../sim/terrainData';
import { FT_PER_M } from '../../nav/core';
import { buildMissionCatalog, missionSpawnSpec } from '../../game/missions/missionCatalog';
import type { MissionDefinition } from '../../game/missions/missionTypes';
import type { MissionRunner } from '../../game/missions/missionRunner';
import type { AircraftRig, CustomGlbOptions } from '../aircraftBuilder';

export interface FlightSessionDeps {
  missions: MissionRunner;
  aircraft: AircraftRig;
  getAircraft: () => AircraftCatalogEntry;
  /** 切換機型設定（音效引擎位置、駕駛艙眼位、指引速度表、HUD 通知） */
  applyAircraftProfile: (entry: AircraftCatalogEntry) => void;
  /** 把飛機放到新狀態並重置自動駕駛、內插、相機與遙測 */
  respawn: (state: AircraftPhysicsState) => void;
}

export class FlightSession {
  /** 依機型快取的任務清單 */
  private readonly missionCatalogs = new Map<string, MissionDefinition[]>();
  private departure: DepartureChoice = DEFAULT_DEPARTURE;
  /** 出生請求序號：等待地形分塊期間若有新請求，舊請求放棄 */
  private spawnSeq = 0;

  constructor(private readonly deps: FlightSessionDeps) {}

  getDeparture(): DepartureChoice {
    return this.departure;
  }

  /** 設定出發機場與跑道端（不移動飛機；下一次情境或重置生效） */
  setDeparture(choice: DepartureChoice): void {
    this.departure = { airportId: choice.airportId, endIndex: choice.endIndex === 1 ? 1 : 0 };
  }

  scenarioSpec(preset: StartScenario, entry: AircraftCatalogEntry): SpawnSpec {
    return scenarioSpawnSpec(preset, entry.guideSpeeds, resolveDepartureEnd(this.departure));
  }

  /** 依情境與出發跑道端建立起點（呼叫前地形分塊須已載入，見 spawnScenario） */
  createScenarioState(preset: StartScenario, entry: AircraftCatalogEntry): AircraftPhysicsState {
    return createSpawnState(this.scenarioSpec(preset, entry), entry.config);
  }

  async selectAircraft(id: BuiltInAircraftId, scenario: StartScenario = 'runway'): Promise<AircraftCatalogEntry> {
    const entry = getAircraftEntry(id);
    this.abortActiveMission();
    this.deps.applyAircraftProfile(entry);
    await Promise.all([this.spawnScenario(scenario, entry), this.deps.aircraft.selectAircraft(entry)]);
    return entry;
  }

  startScenario(scenario: StartScenario): Promise<void> {
    this.abortActiveMission();
    return this.spawnScenario(scenario, this.deps.getAircraft());
  }

  /** 重置飛機；任務進行中或剛結算時改為回到任務起點並重新開始任務，否則回到出發跑道頭 */
  resetAircraft(): void {
    const def = this.deps.missions.definition;
    if (def && this.startMission(def.id)) return;
    const entry = this.deps.getAircraft();
    if (this.isDefaultDeparture()) {
      this.deps.respawn(createInitialAircraftState(entry.config));
      return;
    }
    void this.spawnScenario('runway', entry);
  }

  /** 先載入起點周邊地形分塊（跑道標高取樣需要），再放置飛機 */
  private async spawnScenario(preset: StartScenario, entry: AircraftCatalogEntry): Promise<void> {
    const seq = ++this.spawnSeq;
    const end = resolveDepartureEnd(this.departure);
    const spec = scenarioSpawnSpec(preset, entry.guideSpeeds, end);
    await loadTilesAround(spec.x, spec.z, SPAWN_TERRAIN_RADIUS_M);
    if (seq !== this.spawnSeq) return;
    this.deps.respawn(createSpawnState(spec, entry.config));
    // 供自動化測試讀取目前出發跑道端
    if (typeof document !== 'undefined') document.body.dataset.departure = `${end.airportId}-${end.runway}`;
  }

  private isDefaultDeparture(): boolean {
    return this.departure.airportId === DEFAULT_DEPARTURE.airportId && this.departure.endIndex === DEFAULT_DEPARTURE.endIndex;
  }

  /**
   * 效能基準用：把飛機放到任意出生點（不改變出發機場設定）。
   * clearanceM 指定時，空中起點的高度至少為周圍 4 km 內最高地形加此值（山區場景用）。
   */
  async spawnAt(spec: SpawnSpec, opts: { clearanceM?: number } = {}): Promise<void> {
    const seq = ++this.spawnSeq;
    this.abortActiveMission();
    await loadTilesAround(spec.x, spec.z, SPAWN_TERRAIN_RADIUS_M);
    if (seq !== this.spawnSeq) return;
    let s = spec;
    if (spec.kind === 'air' && opts.clearanceM !== undefined) {
      let top = 0;
      for (let dx = -4000; dx <= 4000; dx += 500) {
        for (let dz = -4000; dz <= 4000; dz += 500) top = Math.max(top, sampleTerrainHeight(spec.x + dx, spec.z + dz));
      }
      s = { ...spec, altitudeFt: Math.max(spec.altitudeFt, Math.round((top + opts.clearanceM) * FT_PER_M)) };
    }
    this.deps.respawn(createSpawnState(s, this.deps.getAircraft().config));
  }

  /** 任務清單（依目前載入的世界資料與機型產生；速度、航線尺寸與簡報數字隨機型調整）；未指定時用目前機型 */
  getMissionCatalog(aircraftId?: BuiltInAircraftId): MissionDefinition[] {
    const aircraft = aircraftId ? getAircraftEntry(aircraftId) : this.deps.getAircraft();
    let list = this.missionCatalogs.get(aircraft.id);
    if (!list) {
      list = buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()?.landmarks ?? [], aircraft });
      this.missionCatalogs.set(aircraft.id, list);
    }
    return list;
  }

  /** 把飛機放到任務起點並開始任務；找不到任務或起點時回傳 false */
  startMission(id: string): boolean {
    const def = this.getMissionCatalog().find((m) => m.id === id);
    const spec = def ? missionSpawnSpec(def, getAirports()) : null;
    if (!def || !spec) return false;
    this.spawnSeq++; // 取消等待中的情境出生
    // 中南部任務起點的分塊可能尚未載入：立即請求（跑道起點在機場場站內已壓平，不需等待）
    void loadTilesAround(spec.x, spec.z, SPAWN_TERRAIN_RADIUS_M);
    this.deps.respawn(createSpawnState(spec, this.deps.getAircraft().config));
    this.deps.missions.start(def);
    return true;
  }

  async loadCustomGlb(
    file: File,
    options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId },
  ): Promise<{ name: string; triangleCount: number }> {
    if (options?.physicsAircraftId && options.physicsAircraftId !== this.deps.getAircraft().id) {
      const entry = getAircraftEntry(options.physicsAircraftId);
      this.abortActiveMission();
      this.deps.applyAircraftProfile(entry);
      this.deps.respawn(createInitialAircraftState(entry.config));
    }
    return this.deps.aircraft.loadCustomGlb(file, options);
  }

  restoreDefaultAircraft(): void {
    void this.deps.aircraft.selectAircraft(this.deps.getAircraft());
  }

  private abortActiveMission(): void {
    if (this.deps.missions.getStatus() === 'active') this.deps.missions.abort();
  }
}
