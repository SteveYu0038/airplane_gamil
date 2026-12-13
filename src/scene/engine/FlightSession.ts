// 飛行場次管理（第二輪 B1：由 FlightEngine 抽出）。
// 負責機型切換、起飛情境、重置、任務開始與結束、自訂模型匯入時的物理機型切換。
// 世界地圖計畫 D15「出發機場選擇」會在這裡加入出發跑道端。

import { createInitialAircraftState, type AircraftPhysicsState } from '../../sim/flightPhysics';
import { getAircraftEntry, type AircraftCatalogEntry, type BuiltInAircraftId } from '../../sim/aircraftCatalog';
import { createSpawnState } from '../../sim/spawn';
import { defaultDepartureEnd, scenarioSpawnSpec, type StartScenario } from '../../sim/scenarioSpawn';
import { getAirports, getWorldLayout } from '../../sim/terrainData';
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
  private missionCatalog: MissionDefinition[] | null = null;

  constructor(private readonly deps: FlightSessionDeps) {}

  /** 依情境建立起點（目前固定主機場 36 跑道；出發機場選擇於 W1 加入） */
  createScenarioState(preset: StartScenario, entry: AircraftCatalogEntry): AircraftPhysicsState {
    return createSpawnState(scenarioSpawnSpec(preset, entry.guideSpeeds, defaultDepartureEnd()), entry.config);
  }

  async selectAircraft(id: BuiltInAircraftId, scenario: StartScenario = 'runway'): Promise<AircraftCatalogEntry> {
    const entry = getAircraftEntry(id);
    this.abortActiveMission();
    this.deps.applyAircraftProfile(entry);
    this.deps.respawn(this.createScenarioState(scenario, entry));
    await this.deps.aircraft.selectAircraft(entry);
    return entry;
  }

  startScenario(scenario: StartScenario): void {
    this.abortActiveMission();
    this.deps.respawn(this.createScenarioState(scenario, this.deps.getAircraft()));
  }

  /** 重置飛機；任務進行中或剛結算時改為回到任務起點並重新開始任務 */
  resetAircraft(): void {
    const def = this.deps.missions.definition;
    if (def && this.startMission(def.id)) return;
    this.deps.respawn(createInitialAircraftState(this.deps.getAircraft().config));
  }

  /** 任務清單（依目前載入的世界資料產生） */
  getMissionCatalog(): MissionDefinition[] {
    if (!this.missionCatalog) {
      this.missionCatalog = buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()?.landmarks ?? [] });
    }
    return this.missionCatalog;
  }

  /** 把飛機放到任務起點並開始任務；找不到任務或起點時回傳 false */
  startMission(id: string): boolean {
    const def = this.getMissionCatalog().find((m) => m.id === id);
    const spec = def ? missionSpawnSpec(def, getAirports()) : null;
    if (!def || !spec) return false;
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
