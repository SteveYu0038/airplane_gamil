/**
 * Blender 客機模型（Airbus A320neo 方案 B v09）載入與綁定。
 *
 * 模型來源：Mac mini「飛機遊戲開發/工作檔/B/Airbus_A320neo_B_v09.blend」（方案 B，4096 烘焙貼圖，WebP 內嵌），以 Blender glTF 匯出器
 * 轉為 public/models/airbus_a320neo.glb（Y 軸朝上、保留自訂屬性 extras、移除 Collider_* 碰撞凸包）。
 *
 * 座標：Blender (x, y, z) → 遊戲 (x, z, −y)。Airbus_Airliner_Root 原點在地面（主輪接地點高度），
 * 與 aircraftConfig.ts 的「根物件座標」一致，因此模型不需縮放或位移。
 *
 * 可動件一律以名稱綁定（命名規格見專案記憶 blender-model-binding）：
 *   操縱面：<名稱>_Hinge 為鉸鏈座標系（本地 X 沿鉸鏈線），子物件繞本地 X 旋轉。
 *   依 Blender 實測（2026-11-24，v08 已與 extras 註記一致）：繞本地 X 正轉 = 後緣向下
 *   （副翼、升降舵、襟翼、擾流板）；方向舵正轉 = 後緣朝 +X；座艙桿件正轉 = 桿頭往後。
 *   油門桿 0 = 慢車、−45° ≈ 起飛推力；起落架桿 0 = 放下、−60° = 收起；側桿俯仰正 = 拉桿、滾轉正 = 右壓。
 */
import * as THREE from 'three';
import { createGltfLoader } from './loaders/gltf';
import type { AutopilotStatus } from '../sim/autopilot';
import { A320_CONFIG, type AircraftConfig } from '../sim/aircraftConfig';
import { type AircraftPhysicsState, type FlightControlInput, type FlightTelemetry } from '../sim/flightPhysics';
import { A350_DISPLAY_LAYOUT, CockpitDisplays } from './cockpitDisplays';
import { beaconFlash, ExteriorLights, strobeFlash, type ExteriorLightState } from './exteriorLights';
import { isOnRunway } from '../sim/terrainData';
import type { TimeOfDay } from './environmentRig';
import { AXIS_X, AXIS_Y, AXIS_Z, DEG, HingePart, blenderLocalToGltf, extraNumber, findNode, moveToward } from './hingeParts';
import { createCockpitControls } from './cockpitControls';
import { nightFactorFor } from './night/nightLights';
import { useCockpitSkyLight } from './atmosphere/skyLight';
import { applyCockpitFlood, applyGrazingEmissiveFade, type CockpitLamp } from './night/aircraftNightShading';
import { createControlSurfaceRig, type ControlSurfaceNames } from './controlSurfaceRig';
import { createWheelSet, gearSequence, strutDoorOpen } from './gearRig';
import { A350_WING_FLEX, createWingFlexRig, wingLoadRatio } from './wingFlex';
import { applyCabinReflection } from './cabinReflection';
import { applyCockpitDetail } from './cockpitDetail';
import { applyLetteringSwitch, applySeamFade } from './seamFade';
import { createShadowHull } from './shadowHull';

const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
export const AIRBUS_MODEL_URL = `${BASE_URL}models/airbus_a320neo.glb`;
export const STARLUX_A350_MODEL_URL = `${BASE_URL}models/airbus_a350_1000.glb`;

/** A320neo 操縱面節點（v09 起） */
export const A320_CONTROL_SURFACES: ControlSurfaceNames = {
  aileronsL: ['Airbus_Aileron_L'],
  aileronsR: ['Airbus_Aileron_R'],
  elevators: ['Airbus_Elevator_L', 'Airbus_Elevator_R'],
  rudders: ['Airbus_Rudder'],
  spoilersL: ['1', '2', '3'].map((i) => `Airbus_Spoiler_${i}_L`),
  spoilersR: ['1', '2', '3'].map((i) => `Airbus_Spoiler_${i}_R`),
  flaps: ['1', '2'].flatMap((i) => [`Airbus_Flap_${i}_L`, `Airbus_Flap_${i}_R`]),
  slats: ['Airbus_Slat_1_L', 'Airbus_Slat_1_R'],
};

const a350Pair = (base: string) => [`SLX_A350_${base}_L`, `SLX_A350_${base}_R`];

/** A350-1000 操縱面節點（v02 起） */
export const A350_CONTROL_SURFACES: ControlSurfaceNames = {
  aileronsL: ['SLX_A350_Aileron_L'],
  aileronsR: ['SLX_A350_Aileron_R'],
  elevators: a350Pair('Elevator'),
  rudders: ['SLX_A350_Rudder'],
  // DroopPanel：翼根沒有擾流板的一段，只隨襟翼下垂（v26）
  spoilersL: ['SLX_A350_DroopPanel_L', ...[1, 2, 3, 4, 5, 6, 7].map((i) => `SLX_A350_Spoiler_${i}_L`)],
  spoilersR: ['SLX_A350_DroopPanel_R', ...[1, 2, 3, 4, 5, 6, 7].map((i) => `SLX_A350_Spoiler_${i}_R`)],
  flaps: [...a350Pair('Flap_In'), ...a350Pair('Flap_Out')],
  slats: [...a350Pair('DroopNose'), ...[1, 2, 3, 4, 5, 6].flatMap((i) => a350Pair(`Slat_${i}`))],
  // 外側 5 片（3～7）協助滾轉；增益與上限為推估（需驗證）
  rollSpoilers: { names: [3, 4, 5, 6, 7].flatMap((i) => a350Pair(`Spoiler_${i}`)), gainDegPerDeg: 1.2, maxDeg: 35 },
};

export interface AirbusVisualFrame {
  dt: number;
  elapsedTime: number;
  physics: AircraftPhysicsState;
  /** 本幀駕駛輸入（側桿、減速板手柄連動用） */
  pilotInput: FlightControlInput | null;
  telemetry: FlightTelemetry | null;
  /** 自動駕駛狀態（遮光罩顯示窗用） */
  autopilot?: AutopilotStatus | null;
  timeOfDay: TimeOfDay;
  isCockpitView: boolean;
}

export interface AirbusModel {
  /** glTF 場景根節點（內含 Airbus_Airliner_Root） */
  scene: THREE.Group;
  triangleCount: number;
  /** 依物理狀態更新可動件、燈光與座艙 */
  update: (frame: AirbusVisualFrame) => void;
  /** 目前機外燈光開關狀態（HUD 與測試用） */
  lights: () => ExteriorLightState;
  dispose: () => void;
}

/** 機腹面板縫的最大不透明度【視覺調校值】 */
const BELLY_SEAM_STRENGTH = 0.55;

/**
 * 陰影圖只畫背光面。模型材質都是雙面，預設會連受光面一起畫進陰影圖；太陽斜射時，
 * 陰影像素（約 19 cm）內的深度差超過固定偏移，受光的機身頂與翼面就會出現鱗片狀或弧形的自身陰影。
 * 機身與翼面都有厚度，改畫背光面後，落在地面與其他零件上的影子不變。
 */
export function useBackFaceShadow(mesh: THREE.Mesh): void {
  for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.shadowSide = THREE.BackSide;
}

/** 背光面陰影會在翼根漏光，機身內再放一個只畫進陰影圖的內殼（見 shadowHull.ts） */
function addShadowHull(scene: THREE.Object3D, bodyName: string): void {
  const body = scene.getObjectByName(bodyName) as THREE.Mesh | undefined;
  if (body?.isMesh) createShadowHull(body);
}

/** 以 GLTFLoader 下載並綁定預設 Airbus 模型 */
export async function loadAirbusModel(
  url: string = AIRBUS_MODEL_URL,
  config: AircraftConfig = A320_CONFIG
): Promise<AirbusModel> {
  const loader = createGltfLoader();
  const gltf = await loader.loadAsync(url);
  return bindAirbusModel(gltf.scene, config);
}

/** 綁定已載入的 glTF 場景（依物件名稱） */
export function bindAirbusModel(scene: THREE.Group, config: AircraftConfig = A320_CONFIG): AirbusModel {
  if (scene.getObjectByName('STARLUX_A350_1000_Root')) {
    return bindStarluxA350Model(scene, config);
  }
  const missing: string[] = [];
  const airlinerRoot = findNode(scene, 'Airbus_Airliner_Root', missing) ?? scene;
  const cockpitRoot = findNode(scene, 'Airbus_Cockpit_Root', missing);

  // ---- 材質、陰影、三角形數 ----
  let triangleCount = 0;
  const ownedMaterials: THREE.Material[] = [];
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry;
    triangleCount += Math.round((geo.index ? geo.index.count : geo.attributes.position.count) / 3);
    let insideCockpit = false;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) {
      if (p === cockpitRoot) insideCockpit = true;
    }
    mesh.castShadow = !insideCockpit;
    mesh.receiveShadow = true;
    if (!insideCockpit) useBackFaceShadow(mesh);
  });
  addShadowHull(scene, 'Airbus_Fuselage');

  /** 複製材質，避免共用材質的燈光閃爍影響其他物件 */
  const cloneMaterialOf = (name: string): THREE.MeshStandardMaterial[] => {
    const node = scene.getObjectByName(name);
    const out: THREE.MeshStandardMaterial[] = [];
    node?.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
      mesh.material = mat;
      ownedMaterials.push(mat);
      out.push(mat);
    });
    return out;
  };

  // ---- 操縱面（共用綁定，見 controlSurfaceRig.ts） ----
  const surfaces = createControlSurfaceRig(scene, A320_CONTROL_SURFACES, missing);

  // ---- 起落架 ----
  const pivot = (name: string, axis: THREE.Vector3) => {
    const node = findNode(scene, name, missing);
    return node ? new HingePart(node, axis, -180, 180) : null;
  };
  const noseGearPivot = pivot('Airbus_Gear_Nose_Pivot', AXIS_X);
  const mainGearPivotL = pivot('Airbus_Gear_Main_L_Pivot', AXIS_Z);
  const mainGearPivotR = pivot('Airbus_Gear_Main_R_Pivot', AXIS_Z);
  // Blender 本地 Z（轉向軸）→ glTF 本地 Y
  const noseSteer = pivot('Airbus_NoseGear_Steer_Pivot', AXIS_Y);
  const noseSteerMax = extraNumber(noseSteer?.node ?? null, 'steer_max_deg', 70);

  const wheels = createWheelSet(
    scene,
    [
      ['Airbus_NoseWheel_L', 'gear_nose'],
      ['Airbus_NoseWheel_R', 'gear_nose'],
      ['Airbus_MainWheel_In_L', 'gear_main_L'],
      ['Airbus_MainWheel_Out_L', 'gear_main_L'],
      ['Airbus_MainWheel_In_R', 'gear_main_R'],
      ['Airbus_MainWheel_Out_R', 'gear_main_R'],
    ],
    config.contacts,
    missing
  );

  // ---- 引擎風扇（繞引擎軸＝本地 Z） ----
  const fans = ['Airbus_EngineFan_L', 'Airbus_EngineFan_R']
    .map((n) => findNode(scene, n, missing))
    .filter((n): n is THREE.Object3D => n !== null)
    .map((n) => ({ part: new HingePart(n, AXIS_Z, -1e9, 1e9), angleDeg: 0 }));

  // ---- 燈光 ----
  const beaconMats = cloneMaterialOf('Airbus_Beacons_Red');
  const landingMats = cloneMaterialOf('Airbus_LandingLight_Nose');
  const beaconBase = beaconMats.map((m) => m.emissiveIntensity || 1);
  const landingBase = landingMats.map((m) => m.emissiveIntensity || 1);
  const exteriorLights = new ExteriorLights(scene);
  // 座艙主警告（紅）／主注意（黃）按鈕燈（v11 起，模型內預設發光；遊戲端依狀態點亮）
  const warnMats = ['Airbus_Cockpit_MasterWarning_L', 'Airbus_Cockpit_MasterWarning_R'].flatMap((n) => cloneMaterialOf(n));
  const cautMats = ['Airbus_Cockpit_MasterCaution_L', 'Airbus_Cockpit_MasterCaution_R'].flatMap((n) => cloneMaterialOf(n));
  const setAnnunciator = (mats: THREE.MeshStandardMaterial[], on: boolean) => {
    for (const m of mats) m.emissiveIntensity = on ? 1.6 : 0.04;
  };
  setAnnunciator(warnMats, false);
  setAnnunciator(cautMats, false);

  // ---- 座艙 ----
  const cockpitControls = createCockpitControls(scene, 'Airbus_Cockpit_', missing);
  const displays = cockpitRoot ? new CockpitDisplays(scene) : null;

  // 外觀物件（座艙視角時隱藏，避免機身外殼遮住視線）
  const exteriorNodes = airlinerRoot.children.filter((c) => c !== cockpitRoot);

  if (missing.length > 0) {
    console.warn(`[Airbus 模型] 找不到 ${missing.length} 個綁定物件：`, missing.join(', '));
  }

  // ---- 動畫狀態 ----
  let wasCockpit: boolean | null = null;

  const MAIN_GEAR_RETRACT_DEG = 88; // 向機身內側收起【需驗證】
  const NOSE_GEAR_RETRACT_DEG = 95; // 向前收起【需驗證】

  const update = (frame: AirbusVisualFrame) => {
    const { dt, physics, pilotInput } = frame;
    const c = physics.controls;

    // 座艙／外觀顯示切換
    if (wasCockpit !== frame.isCockpitView) {
      wasCockpit = frame.isCockpitView;
      for (const node of exteriorNodes) node.visible = !frame.isCockpitView;
      if (cockpitRoot) cockpitRoot.visible = frame.isCockpitView;
    }

    // 主警告：失速或超速時以 2 Hz 閃爍；主注意：失速預警時恆亮
    if (frame.isCockpitView) {
      const warn = physics.isStalling || !!frame.telemetry?.overspeed;
      setAnnunciator(warnMats, warn && Math.floor(frame.elapsedTime * 4) % 2 === 0);
      setAnnunciator(cautMats, physics.stallWarning && !physics.isStalling);
    }

    // 1–2. 操縱面、襟翼與縫翼
    surfaces.update(c, physics.flaps, dt);

    // 3. 起落架收放
    const retract = 1 - physics.gearProgress;
    noseGearPivot?.setAngle(NOSE_GEAR_RETRACT_DEG * retract);
    mainGearPivotL?.setAngle(MAIN_GEAR_RETRACT_DEG * retract);
    mainGearPivotR?.setAngle(-MAIN_GEAR_RETRACT_DEG * retract);
    const gearVisible = physics.gearProgress > 0.02;
    for (const p of [noseGearPivot, mainGearPivotL, mainGearPivotR]) {
      if (p) p.node.visible = gearVisible;
    }
    noseSteer?.setAngle(THREE.MathUtils.clamp(-c.noseSteerDeg, -noseSteerMax, noseSteerMax));

    // 4. 機輪：避震壓縮與轉動
    wheels.update(physics, dt);

    // 5. 引擎風扇（風格化轉速，避免取樣頻閃）
    const fanRadPerSec = 8 + physics.actualThrust * 48;
    for (const f of fans) {
      f.angleDeg = (f.angleDeg + (fanRadPerSec / DEG) * dt) % 360;
      f.part.setAngle(f.angleDeg);
    }

    // 6. 機外燈光：依飛行階段自動開關（導航、防撞、頻閃、著陸、滑行）
    const lightState = exteriorLights.update(
      frame.elapsedTime,
      {
        onGround: physics.onGround,
        onRunway: physics.onGround && isOnRunway(physics.position.x, physics.position.z),
        groundSpeedKnots: Math.hypot(physics.velocity.x, physics.velocity.z) * 1.943844,
        throttle: physics.throttle,
        gearProgress: physics.gearProgress,
        altitudeFeet: physics.position.y * 3.28084,
      },
      frame.timeOfDay !== 'day'
    );
    const beaconOn = lightState.beacon && beaconFlash(frame.elapsedTime);
    beaconMats.forEach((m, i) => (m.emissiveIntensity = beaconOn ? beaconBase[i] : beaconBase[i] * 0.05));
    const landingOn = lightState.landing || lightState.taxi;
    landingMats.forEach((m, i) => (m.emissiveIntensity = landingOn ? landingBase[i] : 0));

    // 7. 座艙桿件連動（僅座艙視角需要逐幀更新）
    if (!frame.isCockpitView) return;
    cockpitControls.update(physics, pilotInput, dt);
    if (displays && frame.telemetry) displays.update(frame.dt, frame.telemetry, physics);
  };

  const dispose = () => {
    displays?.dispose();
    exteriorLights.dispose();
    ownedMaterials.forEach((m) => m.dispose());
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        const std = m as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        m.dispose();
      });
    });
  };

  return { scene, triangleCount, update, dispose, lights: () => exteriorLights.state };
}

/** A350-1000（晨星航空塗裝）資產綁定（起落架、風扇、FX_SLX_* 機外燈與座艙遮蔽切換）。節點前綴 SLX_／STARLUX_ 為 v01 起固定的資產代碼，不隨塗裝更名 */
/** 夜間座艙泛光強度（乘在材質底色上；F7 0.35，F10 擴及全座艙並限制底色範圍後為 0.3，需 Mac 確認） */
const A350_COCKPIT_FLOOD = 0.3;
/**
 * 夜間座艙燈（F61，模型座標）：遮光罩下緣照儀表板、頂板照中央台、兩側窗台下照側台。
 * 配置依一般客機座艙的燈種，位置與亮度為遊戲用推估，需驗證。
 */
const A350_COCKPIT_LAMPS: readonly CockpitLamp[] = [
  { a: [-1.05, 5.27, -32.78], b: [1.05, 5.27, -32.78], power: 2.6, range: 0.28, aim: { dir: [0, -1, -0.4], inner: 45, outer: 80 } },
  { a: [0, 6.2, -31.95], b: [0, 6.2, -31.95], power: 2.2, range: 1.4, aim: { dir: [0, -1, -0.04], inner: 8, outer: 24 } },
  { a: [-1.92, 5.3, -32.25], b: [-1.92, 5.3, -31.6], power: 3.2, range: 0.4, aim: { dir: [0, -1, 0], inner: 35, outer: 75 } },
  { a: [1.92, 5.3, -32.25], b: [1.92, 5.3, -31.6], power: 3.2, range: 0.4, aim: { dir: [0, -1, 0], inner: 35, outer: 75 } },
];

/** A350 機翼網格（含操縱面、翼尖小翼與翼尖燈罩），機翼彎曲用 */
const A350_WING_MESH =
  /^SLX_A350_(Wing|Winglet|Winglet_Star|Aileron|DroopNose|DroopPanel|FlapFairings|Flap_(In|Out)|Slat_\d+|Spoiler_\d+|NavLens|NavLight|StrobeLight)_[LR](_Edge)?$/;

function bindStarluxA350Model(scene: THREE.Group, config: AircraftConfig): AirbusModel {
  const missing: string[] = [];
  // v03 起座艙在 SLX_A350_Cockpit_Root 下；v01／v02 只有 36 面的 SLX_A350_Cockpit_Interior
  const cockpitRoot = scene.getObjectByName('SLX_A350_Cockpit_Root') ?? null;
  const cockpitInterior = cockpitRoot ?? scene.getObjectByName('SLX_A350_Cockpit_Interior') ?? null;

  let triangleCount = 0;
  const ownedMaterials: THREE.Material[] = [];
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry;
    if (geo.index) {
      triangleCount += Math.round(geo.index.count / 3);
    } else if (geo.attributes.position) {
      triangleCount += Math.round(geo.attributes.position.count / 3);
    }
    let insideCockpit = false;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) {
      if (p === cockpitInterior) {
        insideCockpit = true;
        break;
      }
    }
    mesh.castShadow = !insideCockpit;
    mesh.receiveShadow = true;
    if (!insideCockpit) useBackFaceShadow(mesh);
  });
  addShadowHull(scene, 'SLX_A350_Fuselage');

  const cloneMaterialOf = (name: string): THREE.MeshStandardMaterial[] => {
    const node = scene.getObjectByName(name);
    const out: THREE.MeshStandardMaterial[] = [];
    node?.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
      mesh.material = mat;
      ownedMaterials.push(mat);
      out.push(mat);
    });
    return out;
  };

  const pivot = (name: string, axis: THREE.Vector3) => {
    const node = findNode(scene, name, missing);
    return node ? new HingePart(node, axis, -180, 180) : null;
  };

  const noseGearPivot = pivot('SLX_Gear_Nose_Pivot', AXIS_X);
  const mainGearPivotL = pivot('SLX_Gear_Main_L_Pivot', AXIS_Z);
  const mainGearPivotR = pivot('SLX_Gear_Main_R_Pivot', AXIS_Z);

  // ---- 起落架 v04（F6）：前輪轉向、六輪轉向架傾角、機輪轉動、機腹艙門；v03 以前沒有這些節點，找不到時只略過 ----
  const gearMissing: string[] = [];
  const hasGearV04 = scene.getObjectByName('SLX_A350_NoseGear_Steer_Pivot') !== undefined;
  const optional = (name: string, axis: THREE.Vector3, min = -180, max = 180) => {
    const node = findNode(scene, name, gearMissing);
    return node ? new HingePart(node, axis, min, max) : null;
  };
  // Blender 本地 Z（轉向軸）→ glTF 本地 Y
  const noseSteer = optional('SLX_A350_NoseGear_Steer_Pivot', AXIS_Y);
  const noseSteerMax = extraNumber(noseSteer?.node ?? null, 'steer_max_deg', 70);
  const wheelSpecs: [string, string][] = [
    ['SLX_A350_NoseWheel_L', 'gear_nose'],
    ['SLX_A350_NoseWheel_R', 'gear_nose'],
  ];
  for (const side of ['L', 'R'] as const) {
    for (const axle of ['F', 'M', 'A']) {
      for (const pos of ['In', 'Out']) wheelSpecs.push([`SLX_A350_MainWheel_${axle}_${pos}_${side}`, `gear_main_${side}`]);
    }
  }
  const wheels = createWheelSet(scene, wheelSpecs, config.contacts, gearMissing);
  const contactIdx = (id: string) => config.contacts.findIndex((c) => c.id === id);
  const bogies = (['L', 'R'] as const)
    .map((side) => {
      const part = optional(`SLX_A350_MainGear_Bogie_${side}_Hinge`, AXIS_X);
      return part
        ? { part, airDeg: extraNumber(part.node, 'tilt_air_deg', 10), contact: contactIdx(`gear_main_${side}`), deg: 0 }
        : null;
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);
  const bayDoors = (names: string[]) =>
    names
      .map((n) => optional(`${n}_Hinge`, AXIS_X))
      .filter((d): d is HingePart => d !== null)
      .map((part) => ({ part, openDeg: extraNumber(part.node, 'open_deg', 80) }));
  const doors = bayDoors(['SLX_A350_NoseDoor_L', 'SLX_A350_NoseDoor_R', 'SLX_A350_MainDoor_L', 'SLX_A350_MainDoor_R']);
  const legDoors = ['SLX_A350_MainGear_Door_L', 'SLX_A350_MainGear_Door_R']
    .map((n) => scene.getObjectByName(n))
    .filter((n): n is THREE.Object3D => n !== undefined);
  // 前輪支柱旁的艙門：v64 起掛在機身，舊版掛在支柱上跟著轉動，找不到時不算缺件
  const strutDoors = bayDoors(
    ['SLX_A350_NoseAftDoor_L', 'SLX_A350_NoseAftDoor_R'].filter((n) => scene.getObjectByName(`${n}_Hinge`))
  );
  const wells = ['SLX_A350_NoseWell', 'SLX_A350_MainWell_L', 'SLX_A350_MainWell_R']
    .map((n) => scene.getObjectByName(n))
    .filter((n): n is THREE.Object3D => n !== undefined);
  for (const w of wells) w.castShadow = false;
  // 開口處的蒙皮（v63 起）：與輪艙互斥顯示。舊版模型的蒙皮沒有開口，找不到時略過
  const hatches = ['SLX_A350_NoseHatch', 'SLX_A350_MainHatch_L', 'SLX_A350_MainHatch_R']
    .map((n) => scene.getObjectByName(n))
    .filter((n): n is THREE.Object3D => n !== undefined);
  if (hasGearV04) missing.push(...gearMissing);

  // 操縱面（v02 起；v01 模型沒有這些節點，找不到時只略過不警告）
  const surfaceMissing: string[] = [];
  const surfaces = createControlSurfaceRig(scene, A350_CONTROL_SURFACES, surfaceMissing);
  const hasSurfaces = scene.getObjectByName('SLX_A350_Aileron_L_Hinge') !== undefined;
  if (hasSurfaces) missing.push(...surfaceMissing);

  const fans = ['SLX_EngineFan_L_Pivot', 'SLX_EngineFan_R_Pivot']
    .map((n) => findNode(scene, n, missing))
    .filter((n): n is THREE.Object3D => n !== null)
    .map((n) => ({ part: new HingePart(n, AXIS_Z, -1e9, 1e9), angleDeg: 0 }));

  // 反推（v06 起）：套筒沿 slide_axis 後移 travel_m，露出葉柵；v05 以前沒有這些節點，找不到時只略過不警告
  const reverserMissing: string[] = [];
  const reversers = (['L', 'R'] as const)
    .map((side) => {
      const slide = findNode(scene, `SLX_A350_Engine6_Reverser_${side}_Slide`, reverserMissing);
      const cascade = findNode(scene, `SLX_A350_Engine6_Cascade_${side}`, reverserMissing);
      if (!slide) return null;
      const part = new HingePart(slide, AXIS_Y, 0, 0);
      // slide_axis 是 Blender 本地方向 → glTF 本地 → 父節點座標（setOffset 以父節點座標平移）
      const dir = blenderLocalToGltf(slide.userData?.slide_axis, [0, -1, 0]).normalize().applyQuaternion(slide.quaternion);
      const travel = extraNumber(slide, 'travel_m', 0.55);
      if (cascade) cascade.visible = false;
      return { part, cascade, dir, travel };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  if (reversers.length > 0) missing.push(...reverserMissing);

  const beaconMats = cloneMaterialOf('SLX_A350_Beacons_Red');
  const landingMats = cloneMaterialOf('SLX_A350_NoseGear_Lights');
  const strobeMats = [...cloneMaterialOf('SLX_A350_StrobeLight_L'), ...cloneMaterialOf('SLX_A350_StrobeLight_R')];
  const beaconBase = beaconMats.map((m) => m.emissiveIntensity || 1);
  const landingBase = landingMats.map((m) => m.emissiveIntensity || 1);
  const strobeBase = strobeMats.map((m) => m.emissiveIntensity || 1);

  const exteriorLights = new ExteriorLights(scene);

  // ---- 夜間（v03 起，F5）：尾翼標誌燈照明、客艙窗光、座艙面板背光 ----
  const logoMats = [...cloneMaterialOf('SLX_A350_TailLogo_L'), ...cloneMaterialOf('SLX_A350_TailLogo_R')];
  for (const m of logoMats) {
    m.emissive.copy(m.color);
    m.emissiveIntensity = 0;
  }
  // 從正後方看尾翼時標誌貼花接近側視，發光只剩鋸齒細線 → 斜視淡出（F7）
  applyGrazingEmissiveFade(logoMats);
  const finMats = cloneMaterialOf('SLX_A350_Vertical_Tail');
  for (const m of finMats) {
    m.emissive.setRGB(0.9, 0.86, 0.78);
    m.emissiveIntensity = 0;
  }
  const cabinMats = cloneMaterialOf('SLX_A350_Cabin_Windows');
  for (const m of cabinMats) {
    m.emissive.setRGB(1.0, 0.78, 0.5);
    m.emissiveIntensity = 0;
  }
  const panelMats = new Set<THREE.MeshStandardMaterial>();
  cockpitRoot?.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const mat = mesh.isMesh ? (mesh.material as THREE.MeshStandardMaterial) : null;
    if (mat && !Array.isArray(mat) && mat.emissiveMap) panelMats.add(mat);
  });
  for (const m of panelMats) m.emissiveIntensity = 0;
  // 座艙泛光燈（F7；F10 擴及座艙內所有材質）：夜間面板、中央台、座椅與桿件依底色微亮，保留輪廓。
  // 與座艙外共用的材質先複製，避免機身外觀在夜間跟著變亮
  const outsideMats = new Set<THREE.Material>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    let inCockpit = false;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (p === cockpitRoot) inCockpit = true;
    if (!inCockpit) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) outsideMats.add(m);
  });
  const floodMats = new Set<THREE.MeshStandardMaterial>();
  const floodClones = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const cockpitMeshes: THREE.Mesh[] = [];
  cockpitRoot?.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat.isMeshStandardMaterial) return;
    cockpitMeshes.push(mesh);
    if (outsideMats.has(mat)) {
      let c = floodClones.get(mat);
      if (!c) {
        c = mat.clone();
        floodClones.set(mat, c);
        ownedMaterials.push(c);
      }
      mesh.material = c;
      floodMats.add(c);
    } else {
      floodMats.add(mat);
    }
  });
  const cockpitFlood = applyCockpitFlood(floodMats, A350_COCKPIT_LAMPS, cockpitRoot ?? undefined, cockpitMeshes);
  useCockpitSkyLight(floodMats);
  applyCabinReflection(floodMats);
  const cockpitDetail = applyCockpitDetail(floodMats, 'M_SLX_Cockpit_v05');
  // 門縫、短艙接縫（v20 起）與機腹面板縫（v27 起）拉遠後不到一個像素，依像素大小淡出，避免斷續黑點
  ownedMaterials.push(
    ...applySeamFade(scene, [
      'SLX_A350_Door_Seams',
      'SLX_A350_Engine6_CowlSeams_L',
      'SLX_A350_Engine6_CowlSeams_R',
    ]),
    // 機腹面板縫是密封填平的，不是開縫，近看也只比蒙皮略深
    ...applySeamFade(scene, ['SLX_A350_Belly_Seams'], BELLY_SEAM_STRENGTH),
    ...applyLetteringSwitch(scene, 'SLX_A350_Fuselage_Lettering', 'SLX_A350_Fuselage_LetteringFar')
  );
  let lastNight = -1;
  let lastCabin = -1;

  // 機翼彎曲（F9，僅視覺；v02 起的機翼分件才套用）：升力越大翼尖越往上彎，發動機與翼尖燈隨之移動
  const wingFlex = hasSurfaces
    ? (() => {
        const fxNames: string[] = [];
        scene.traverse((o) => {
          if (o.name.startsWith('FX_SLX_')) fxNames.push(o.name);
        });
        const engines = ['SLX_Engine_L_Pivot', 'SLX_Engine_R_Pivot'];
        const rig = createWingFlexRig(
          scene,
          (name) => A350_WING_MESH.test(name),
          [...engines, ...fxNames],
          engines,
          A350_WING_FLEX
        );
        ownedMaterials.push(...rig.clonedMaterials);
        return rig;
      })()
    : null;

  // 座艙桿件（v03 起）
  const cockpitControls = cockpitRoot ? createCockpitControls(scene, 'SLX_A350_Cockpit_', missing) : null;
  // 6 面 15 吋螢幕（4:3 寬版畫面）
  const displays = cockpitRoot ? new CockpitDisplays(scene, A350_DISPLAY_LAYOUT) : null;

  // 座艙視角隱藏機身群組（機身／面罩／暗色風擋玻璃），保留座艙與機翼／引擎；外觀視角隱藏 v03 座艙以省繪製呼叫
  const fuselageGroup = scene.getObjectByName('SLX_Fuselage_Group');
  const cockpitObstructors: THREE.Object3D[] = fuselageGroup
    ? fuselageGroup.children.filter((c) => c !== cockpitInterior)
    : ['SLX_A350_Fuselage', 'SLX_A350_Cockpit_Mask', 'SLX_A350_Cockpit_Windshield']
        .map((n) => scene.getObjectByName(n))
        .filter((n): n is THREE.Object3D => n !== null);

  if (missing.length > 0) {
    console.warn(`[A350-1000 模型] 找不到 ${missing.length} 個綁定物件：`, missing.join(', '));
  }

  let wasCockpit: boolean | null = null;
  const MAIN_GEAR_RETRACT_DEG = 88;
  // v64 起收輪過程看得到艙內，前輪要整個收進蒙皮內（95° 時還凸出 0.2 m）；角度為遊戲用推估【需驗證】
  const NOSE_GEAR_RETRACT_DEG = strutDoors.length > 0 ? 101 : 95;

  const update = (frame: AirbusVisualFrame) => {
    const { dt, physics } = frame;

    if (wasCockpit !== frame.isCockpitView) {
      wasCockpit = frame.isCockpitView;
      for (const node of cockpitObstructors) {
        node.visible = !frame.isCockpitView;
      }
      if (cockpitRoot) {
        cockpitRoot.visible = frame.isCockpitView;
      } else if (cockpitInterior) {
        cockpitInterior.visible = true;
      }
    }
    if (frame.isCockpitView) {
      cockpitControls?.update(physics, frame.pilotInput, dt);
      if (displays && frame.telemetry) displays.update(dt, frame.telemetry, physics, frame.autopilot);
    }

    surfaces.update(physics.controls, physics.flaps, dt);

    // 收放順序：v04 有艙門時先開門再動起落架；v03 以前起落架直接隨 gearProgress 動
    const seq = hasGearV04 ? gearSequence(physics.gearProgress) : { gear: physics.gearProgress, door: 0 };
    const retract = 1 - seq.gear;
    noseGearPivot?.setAngle(NOSE_GEAR_RETRACT_DEG * retract);
    mainGearPivotL?.setAngle(MAIN_GEAR_RETRACT_DEG * retract);
    mainGearPivotR?.setAngle(-MAIN_GEAR_RETRACT_DEG * retract);
    // 艙門與輪艙：完全收起時隱藏，改顯示開口處的蒙皮（機身外表完整，避免接縫與多餘繪製）
    const bayOpen = physics.gearProgress > 0.001;
    // 輪艙有深度時（v63 起），起落架收到底後仍留在艙內，直到艙門關上
    const gearVisible = hatches.length > 0 ? bayOpen : seq.gear > 0.02;
    for (const p of [noseGearPivot, mainGearPivotL, mainGearPivotR]) {
      if (p) p.node.visible = gearVisible;
    }
    // 支柱門收到底時貼著機翼下表面，只會露出一條細邊，改由機翼蒙皮表現
    for (const d of legDoors) d.visible = seq.gear > 0.02;
    for (const d of doors) {
      d.part.setAngle(d.openDeg * seq.door);
      d.part.node.visible = bayOpen;
    }
    for (const d of strutDoors) {
      d.part.setAngle(d.openDeg * strutDoorOpen(physics.gearProgress));
      d.part.node.visible = bayOpen;
    }
    // 座艙視角看不到機腹，兩者都不畫
    for (const w of wells) w.visible = bayOpen && !frame.isCockpitView;
    for (const h of hatches) h.visible = !bayOpen && !frame.isCockpitView;
    noseSteer?.setAngle(THREE.MathUtils.clamp(-physics.controls.noseSteerDeg, -noseSteerMax, noseSteerMax));
    wheels.update(physics, dt);
    // 轉向架：離地時傾斜（tilt_air_deg），主輪接地後隨避震壓縮回平（需驗證）
    for (const b of bogies) {
      const loaded = b.contact >= 0 && (physics.contactCompression[b.contact] ?? 0) > 0.001;
      b.deg = moveToward(b.deg, loaded ? 0 : b.airDeg, 25 * dt);
      b.part.setAngle(b.deg);
    }

    wingFlex?.update(
      wingLoadRatio(physics.indicatedAirspeed, physics.wingLiftCoefficient, config.reference.wingArea, config.mass),
      dt
    );

    const rev = THREE.MathUtils.clamp(physics.reverserPosition, 0, 1);
    for (const r of reversers) {
      const d = r.travel * rev;
      r.part.setOffset(r.dir.x * d, r.dir.y * d, r.dir.z * d);
      if (r.cascade) r.cascade.visible = rev > 0.01;
    }

    const fanRadPerSec = 8 + physics.actualThrust * 48;
    for (const f of fans) {
      f.angleDeg = (f.angleDeg + (fanRadPerSec / DEG) * dt) % 360;
      f.part.setAngle(f.angleDeg);
    }

    const lightState = exteriorLights.update(
      frame.elapsedTime,
      {
        onGround: physics.onGround,
        onRunway: physics.onGround && isOnRunway(physics.position.x, physics.position.z),
        groundSpeedKnots: Math.hypot(physics.velocity.x, physics.velocity.z) * 1.943844,
        throttle: physics.throttle,
        gearProgress: physics.gearProgress,
        altitudeFeet: physics.position.y * 3.28084,
      },
      frame.timeOfDay !== 'day'
    );
    const beaconOn = lightState.beacon && beaconFlash(frame.elapsedTime);
    beaconMats.forEach((m, i) => (m.emissiveIntensity = beaconOn ? beaconBase[i] : beaconBase[i] * 0.05));
    const landingOn = lightState.landing || lightState.taxi;
    landingMats.forEach((m, i) => (m.emissiveIntensity = landingOn ? landingBase[i] : 0));
    const strobeOn = lightState.strobe && strobeFlash(frame.elapsedTime);
    strobeMats.forEach((m, i) => (m.emissiveIntensity = strobeOn ? strobeBase[i] : 0));

    // 夜間效果：時段變化或客艙亮度改變時才更新材質
    const night = nightFactorFor(frame.timeOfDay);
    const cabin = night * cabinLightLevel(physics.onGround, physics.position.y * 3.28084, physics.gearProgress, physics.throttle);
    if (night !== lastNight || cabin !== lastCabin) {
      for (const m of logoMats) m.emissiveIntensity = lightState.logo ? 0.55 * night : 0;
      for (const m of finMats) m.emissiveIntensity = lightState.logo ? 0.05 * night : 0;
      for (const m of cabinMats) m.emissiveIntensity = 1.2 * cabin;
      for (const m of panelMats) m.emissiveIntensity = 0.5 * night;
      cockpitFlood.value = A350_COCKPIT_FLOOD * night;
      displays?.setBrightness(1 - 0.3 * night);
      lastNight = night;
      lastCabin = cabin;
    }
  };

  const dispose = () => {
    displays?.dispose();
    exteriorLights.dispose();
    cockpitDetail?.dispose();
    ownedMaterials.forEach((m) => m.dispose());
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        const std = m as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.emissiveMap?.dispose();
        m.dispose();
      });
    });
  };

  return { scene, triangleCount, update, dispose, lights: () => exteriorLights.state };
}

/**
 * 客艙燈光亮度（0..1）：夜間起降階段調暗（起飛滾行、起落架放下且 10,000 ft 以下），其餘全亮。
 * 依一般客機夜間起降調暗客艙燈的做法（需驗證）。
 */
export function cabinLightLevel(onGround: boolean, altitudeFeet: number, gearProgress: number, throttle: number): number {
  const takeoffRoll = onGround && throttle > 0.6;
  const approach = !onGround && gearProgress > 0.5 && altitudeFeet < 10000;
  return takeoffRoll || approach ? 0.35 : 1;
}
