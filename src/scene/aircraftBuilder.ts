import * as THREE from 'three';
import { createGltfLoader } from './loaders/gltf';
import {
  DEFAULT_AIRCRAFT_ID,
  getAircraftEntry,
  type AircraftCatalogEntry,
} from '../sim/aircraftCatalog';
import {
  type AircraftPhysicsState,
  type FlapSetting,
  type FlightControlInput,
  type FlightTelemetry,
} from '../sim/flightPhysics';
import type { AutopilotStatus } from '../sim/autopilot';
import { loadAirbusModel, type AirbusModel } from './airbusModel';
import type { ProceduralTexturePack } from './proceduralTextures';
import type { TimeOfDay } from './environmentRig';
import { disposeObjectTree, PROCEDURAL_MODEL_OFFSET, type ProceduralVisualBundle } from './aircraft/procedural';
import { buildAirbusAirlinerModel, buildRegionalJetModel } from './aircraft/proceduralAirliner';
import { buildTwinPropTrainerModel } from './aircraft/proceduralTrainer';

export interface CustomGlbOptions {
  /** 自動縮放目標最大軸長（公尺）；useOriginalScale 為 true 時忽略 */
  targetSizeM?: number;
  /** 繞垂直 Y 軸旋轉角度修正（度，例如 180 翻轉機頭朝向） */
  yawOffsetDeg?: number;
  /** 若模型已依 1 公尺 = 1 單位建模，直接採用原始 1:1 比例 */
  useOriginalScale?: boolean;
}

export interface AircraftRig {
  /** Root transform synced directly to flight physics position & quaternion */
  root: THREE.Group;
  /** Container holding either the default airliner/trainer or an imported GLB model */
  modelContainer: THREE.Group;
  /** Soft ground contact shadow mesh placed in world space below the aircraft */
  contactShadow: THREE.Mesh;
  /** Updates turbofan/propeller rotation, animated flaps, retractable landing gear, lights, and contact shadow */
  updateVisuals: (params: {
    elapsedTime: number;
    dt: number;
    n1Ratio: number; // 0..1 normalized N1%
    flaps: FlapSetting;
    gearProgress: number; // 0 = retracted, 1 = deployed
    gearCompression: number; // 0..1 touchdown shock compression
    timeOfDay: TimeOfDay;
    aglMeters: number;
    groundY: number;
    aircraftPos: THREE.Vector3;
    isCockpitView: boolean;
    /** Blender 模型可動件綁定所需的完整物理狀態與駕駛輸入 */
    physics: AircraftPhysicsState;
    pilotInput: FlightControlInput | null;
    telemetry: FlightTelemetry | null;
    autopilot?: AutopilotStatus | null;
  }) => void;
  /** 切換機型（會釋放前一個外部 GLB 並套用新外觀、陰影與機體可動件） */
  selectAircraft: (entry: AircraftCatalogEntry) => Promise<void>;
  /** 目前顯示的機體模型：Blender 模型、程序化模型或使用者匯入檔 */
  getModelSource: () => 'blender' | 'procedural' | 'custom';
  /** Loads a user-uploaded Blender .glb/.gltf file, auto-scales & aligns it */
  loadCustomGlb: (
    file: File,
    options?: CustomGlbOptions
  ) => Promise<{ name: string; triangleCount: number }>;
  /** Restores the currently selected catalog aircraft model */
  restoreDefaultModel: () => void;
  dispose: () => void;
}

/**
 * Creates the full AircraftRig supporting multiple catalog aircraft models,
 * procedural models, and runtime Blender `.glb` replacement via GLTFLoader.
 */
export function createAircraftRig(
  textures: ProceduralTexturePack,
  initialEntry: AircraftCatalogEntry = getAircraftEntry(DEFAULT_AIRCRAFT_ID)
): AircraftRig {
  const root = new THREE.Group();
  const modelContainer = new THREE.Group();
  root.add(modelContainer);

  let activeEntry = initialEntry;
  let airbusProcedural: ProceduralVisualBundle | null = null;
  let regionalProcedural: ProceduralVisualBundle | null = null;
  let propProcedural: ProceduralVisualBundle | null = null;
  let activeProcedural: ProceduralVisualBundle | null = null;

  let activeCustomModel: THREE.Group | null = null;
  let blenderModel: AirbusModel | null = null;
  let activeLoadToken = 0;
  let disposed = false;

  const ensureProceduralFor = (kind: AircraftCatalogEntry['model']['kind']): ProceduralVisualBundle => {
    if (kind === 'proceduralJet') {
      if (!regionalProcedural) {
        regionalProcedural = buildRegionalJetModel(textures);
        modelContainer.add(regionalProcedural.airlinerGroup);
      }
      return regionalProcedural;
    }
    if (kind === 'proceduralProp') {
      if (!propProcedural) {
        propProcedural = buildTwinPropTrainerModel(textures);
        modelContainer.add(propProcedural.airlinerGroup);
      }
      return propProcedural;
    }
    if (!airbusProcedural) {
      airbusProcedural = buildAirbusAirlinerModel(textures);
      airbusProcedural.airlinerGroup.position.copy(PROCEDURAL_MODEL_OFFSET);
      modelContainer.add(airbusProcedural.airlinerGroup);
    }
    return airbusProcedural;
  };

  const hideAllProcedurals = () => {
    if (airbusProcedural) airbusProcedural.airlinerGroup.visible = false;
    if (regionalProcedural) regionalProcedural.airlinerGroup.visible = false;
    if (propProcedural) propProcedural.airlinerGroup.visible = false;
  };

  let currentFlapAngleRad = THREE.MathUtils.degToRad(initialEntry.config.flapSettings[1].flapDeg);
  let shadowBaseScale = initialEntry.config.reference.span / 35.8;

  const shadowGeo = new THREE.PlaneGeometry(36, 38);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  const gltfLoader = createGltfLoader();

  const clearExternalModels = () => {
    if (blenderModel) {
      modelContainer.remove(blenderModel.scene);
      blenderModel.dispose();
      blenderModel = null;
    }
    if (activeCustomModel) {
      modelContainer.remove(activeCustomModel);
      disposeObjectTree(activeCustomModel);
      activeCustomModel = null;
    }
  };

  const selectAircraft: AircraftRig['selectAircraft'] = async (entry) => {
    const token = ++activeLoadToken;
    activeEntry = entry;
    shadowBaseScale = entry.config.reference.span / 35.8;
    clearExternalModels();
    hideAllProcedurals();

    const spec = entry.model;
    if (spec.kind === 'proceduralJet' || spec.kind === 'proceduralProp') {
      activeProcedural = ensureProceduralFor(spec.kind);
      activeProcedural.airlinerGroup.visible = true;
      return;
    }

    // GLB 機型先顯示程序化模型以免載入期間畫面空白
    activeProcedural = ensureProceduralFor('airbusGlb');
    activeProcedural.airlinerGroup.visible = true;

    try {
      if (spec.kind === 'airbusGlb' || (spec.kind === 'glb' && spec.binding === 'airbus')) {
        const model = await loadAirbusModel(spec.url, entry.config);
        if (disposed || token !== activeLoadToken) {
          model.dispose();
          return;
        }
        blenderModel = model;
        modelContainer.add(model.scene);
        model.scene.visible = !activeCustomModel;
        if (!activeCustomModel) hideAllProcedurals();
        console.info(`[機型模型] 已載入 ${entry.name}（${model.triangleCount.toLocaleString()} 個三角形）`);
      } else if (spec.kind === 'glb') {
        const gltf = await gltfLoader.loadAsync(spec.url);
        if (disposed || token !== activeLoadToken) {
          disposeObjectTree(gltf.scene);
          return;
        }
        const wrapper = alignImportedScene(gltf.scene, {
          targetSizeM: spec.targetSizeM ?? entry.config.reference.span,
          yawOffsetDeg: spec.yawOffsetDeg ?? 0,
          useOriginalScale: spec.targetSizeM === undefined,
        }).wrapper;
        activeCustomModel = wrapper;
        modelContainer.add(wrapper);
        hideAllProcedurals();
      }
    } catch (err) {
      if (token === activeLoadToken) {
        console.warn(`[機型模型] 無法載入 ${entry.name}，改用程序化模型。`, err);
      }
    }
  };

  // 啟動時立即同步或非同步載入初始機型
  void selectAircraft(initialEntry);

  const updateVisuals: AircraftRig['updateVisuals'] = ({
    elapsedTime,
    dt,
    n1Ratio,
    flaps,
    gearProgress,
    gearCompression,
    timeOfDay,
    aglMeters,
    groundY,
    aircraftPos,
    isCockpitView,
    physics,
    pilotInput,
    telemetry,
    autopilot,
  }) => {
    // Ground Contact Shadow 永遠依機型尺度與高度更新
    contactShadow.position.set(aircraftPos.x, groundY + 0.16, aircraftPos.z);
    const heightFade = THREE.MathUtils.clamp(1 - aglMeters / 65, 0, 1);
    shadowMat.opacity = 0.54 * heightFade * heightFade;
    const shadowSpread = shadowBaseScale * (1 + aglMeters * 0.025);
    contactShadow.scale.set(shadowSpread, 1, shadowSpread);
    contactShadow.visible = heightFade > 0.02;

    if (activeCustomModel) {
      activeCustomModel.visible = !isCockpitView;
      if (blenderModel) blenderModel.scene.visible = false;
      hideAllProcedurals();
      return;
    }

    if (blenderModel) {
      blenderModel.scene.visible = true;
      hideAllProcedurals();
      blenderModel.update({ dt, elapsedTime, physics, pilotInput, telemetry, autopilot, timeOfDay, isCockpitView });
      return;
    }

    const vis = activeProcedural;
    if (!vis) return;
    vis.airlinerGroup.visible = !isCockpitView;
    if (isCockpitView) return;

    // 1. 渦扇風扇／螺旋槳旋轉
    const spinMul = vis.propSpinMultiplier ?? 1;
    const fanSpinRadPerSec = (8 + n1Ratio * 48) * spinMul;
    for (let i = 0; i < vis.fanDiscs.length; i++) {
      vis.fanDiscs[i].rotation.z += fanSpinRadPerSec * dt;
    }

    // 2. 襟翼偏轉動畫
    const targetFlapDeg = physics.config.flapSettings[flaps]?.flapDeg ?? 0;
    const targetFlapRad = THREE.MathUtils.degToRad(targetFlapDeg);
    currentFlapAngleRad = THREE.MathUtils.lerp(
      currentFlapAngleRad,
      targetFlapRad,
      1 - Math.exp(-3.5 * dt)
    );
    for (let i = 0; i < vis.flapPivots.length; i++) {
      vis.flapPivots[i].rotation.x = -currentFlapAngleRad;
    }

    // 3. 起落架收放與避震壓縮
    const retractFrac = 1 - gearProgress;
    vis.noseGearPivot.rotation.x = retractFrac * 1.48;
    vis.leftMainGearPivot.rotation.z = retractFrac * 1.52;
    vis.rightMainGearPivot.rotation.z = -retractFrac * 1.52;

    const gearVisible = gearProgress > 0.04;
    vis.noseGearPivot.visible = gearVisible;
    vis.leftMainGearPivot.visible = gearVisible;
    vis.rightMainGearPivot.visible = gearVisible;

    const compressOffset = gearCompression * 0.35;
    vis.noseOleoGroup.position.y = compressOffset * 0.72;
    vis.leftMainOleoGroup.position.y = compressOffset;
    vis.rightMainOleoGroup.position.y = compressOffset;

    // 4. 機外燈光
    const beaconPulse = Math.sin(elapsedTime * 5.2);
    vis.beaconMat.emissiveIntensity = beaconPulse > 0.78 ? 5.2 : 0.25;

    const strobeDouble = Math.sin(elapsedTime * 7.8) > 0.88;
    vis.strobeMat.emissiveIntensity = strobeDouble ? 5.4 : 0.2;

    const isDusk = timeOfDay === 'dusk';
    const landingLightOn = gearProgress > 0.75;
    vis.landingLampMat.emissiveIntensity = landingLightOn ? (isDusk ? 6.8 : 2.6) : 0.0;
    vis.landingBeamMesh.visible = landingLightOn;
    vis.landingBeamMat.opacity = isDusk ? 0.34 : 0.06;
  };

  function alignImportedScene(
    loadedScene: THREE.Group,
    options?: CustomGlbOptions
  ): { wrapper: THREE.Group; triangleCount: number } {
    const wrapper = new THREE.Group();
    let triangleCount = 0;
    loadedScene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const geo = mesh.geometry;
        if (geo.index) {
          triangleCount += Math.round(geo.index.count / 3);
        } else if (geo.attributes.position) {
          triangleCount += Math.round(geo.attributes.position.count / 3);
        }
      }
    });

    if (options?.yawOffsetDeg) {
      loadedScene.rotation.y += THREE.MathUtils.degToRad(options.yawOffsetDeg);
    }

    loadedScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(loadedScene);
    const size = new THREE.Vector3();
    box.getSize(size);

    if (!options?.useOriginalScale) {
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const targetSize = options?.targetSizeM ?? activeEntry.config.reference.span;
      const scaleFactor = targetSize / maxDim;
      loadedScene.scale.setScalar(scaleFactor);
      loadedScene.updateMatrixWorld(true);
    }

    const scaledBox = new THREE.Box3().setFromObject(loadedScene);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);

    loadedScene.position.x -= scaledCenter.x;
    loadedScene.position.z -= scaledCenter.z;
    loadedScene.position.y -= scaledBox.min.y + activeEntry.config.gearHeight;

    wrapper.add(loadedScene);
    return { wrapper, triangleCount };
  }

  const loadCustomGlb: AircraftRig['loadCustomGlb'] = async (file: File, options?: CustomGlbOptions) => {
    const buffer = await file.arrayBuffer();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      gltfLoader.parse(
        buffer,
        '',
        (result) => resolve(result),
        (err) => reject(err instanceof Error ? err : new Error('無法解析 GLB 模型檔案'))
      );
    });

    // 中止任何進行中的預設 GLB 非同步載入，避免競態蓋掉使用者剛匯入的模型
    activeLoadToken++;
    const { wrapper, triangleCount } = alignImportedScene(gltf.scene, options);

    if (activeCustomModel) {
      modelContainer.remove(activeCustomModel);
      disposeObjectTree(activeCustomModel);
    }
    activeCustomModel = wrapper;
    modelContainer.add(activeCustomModel);
    hideAllProcedurals();
    if (blenderModel) blenderModel.scene.visible = false;

    return {
      name: file.name,
      triangleCount,
    };
  };

  const restoreDefaultModel = () => {
    if (activeCustomModel) {
      modelContainer.remove(activeCustomModel);
      disposeObjectTree(activeCustomModel);
      activeCustomModel = null;
    }
    void selectAircraft(activeEntry);
  };

  const getModelSource: AircraftRig['getModelSource'] = () =>
    activeCustomModel ? 'custom' : blenderModel ? 'blender' : 'procedural';

  return {
    root,
    modelContainer,
    contactShadow,
    updateVisuals,
    selectAircraft,
    loadCustomGlb,
    restoreDefaultModel,
    getModelSource,
    dispose: () => {
      disposed = true;
      activeLoadToken++;
      airbusProcedural?.dispose();
      regionalProcedural?.dispose();
      propProcedural?.dispose();
      blenderModel?.dispose();
      if (activeCustomModel) {
        disposeObjectTree(activeCustomModel);
      }
      shadowGeo.dispose();
      shadowMat.dispose();
    },
  };
}
