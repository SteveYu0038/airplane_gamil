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
import { A320_CONFIG, type AircraftConfig } from '../sim/aircraftConfig';
import { type AircraftPhysicsState, type FlightControlInput, type FlightTelemetry } from '../sim/flightPhysics';
import { CockpitDisplays } from './cockpitDisplays';
import { beaconFlash, ExteriorLights, strobeFlash, type ExteriorLightState } from './exteriorLights';
import { isOnRunway } from '../sim/terrainData';
import type { TimeOfDay } from './environmentRig';

const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
export const AIRBUS_MODEL_URL = `${BASE_URL}models/airbus_a320neo.glb`;
export const STARLUX_A350_MODEL_URL = `${BASE_URL}models/airbus_a350_1000.glb`;

const DEG = Math.PI / 180;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

export interface AirbusVisualFrame {
  dt: number;
  elapsedTime: number;
  physics: AircraftPhysicsState;
  /** 本幀駕駛輸入（側桿、減速板手柄連動用） */
  pilotInput: FlightControlInput | null;
  telemetry: FlightTelemetry | null;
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

/** 繞固定本地軸旋轉的可動件：quaternion = rest × R(axis, angle) */
class HingePart {
  readonly restQuat: THREE.Quaternion;
  readonly restPos: THREE.Vector3;
  private readonly q = new THREE.Quaternion();

  constructor(
    readonly node: THREE.Object3D,
    readonly axis: THREE.Vector3,
    readonly minDeg: number,
    readonly maxDeg: number
  ) {
    this.restQuat = node.quaternion.clone();
    this.restPos = node.position.clone();
  }

  setAngle(deg: number): void {
    const clamped = THREE.MathUtils.clamp(deg, this.minDeg, this.maxDeg);
    this.q.setFromAxisAngle(this.axis, clamped * DEG);
    this.node.quaternion.copy(this.restQuat).multiply(this.q);
  }

  /** 沿本地座標平移（相對靜止位置） */
  setOffset(x: number, y: number, z: number): void {
    this.node.position.set(this.restPos.x + x, this.restPos.y + y, this.restPos.z + z);
  }
}

/** 以名稱取得節點；找不到時回傳 null 並記錄一次警告 */
function findNode(root: THREE.Object3D, name: string, missing: string[]): THREE.Object3D | null {
  const node = root.getObjectByName(name) ?? null;
  if (!node) missing.push(name);
  return node;
}

function extraNumber(node: THREE.Object3D | null, key: string, fallback: number): number {
  const v = node?.userData?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Blender 本地向量 [x, y, z] → glTF 本地向量 (x, z, −y) */
function blenderLocalToGltf(v: unknown, fallback: [number, number, number]): THREE.Vector3 {
  const arr = Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number') ? (v as number[]) : fallback;
  return new THREE.Vector3(arr[0], arr[2], -arr[1]);
}

function moveToward(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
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
  });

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

  // ---- 操縱面 ----
  const surface = (name: string): HingePart | null => {
    const node = findNode(scene, name, missing);
    if (!node) return null;
    return new HingePart(node, AXIS_X, extraNumber(node, 'deflect_min_deg', -30), extraNumber(node, 'deflect_max_deg', 30));
  };
  const aileronL = surface('Airbus_Aileron_L');
  const aileronR = surface('Airbus_Aileron_R');
  const elevatorL = surface('Airbus_Elevator_L');
  const elevatorR = surface('Airbus_Elevator_R');
  const rudder = surface('Airbus_Rudder');
  const spoilers = ['1', '2', '3'].flatMap((i) => [surface(`Airbus_Spoiler_${i}_L`), surface(`Airbus_Spoiler_${i}_R`)]);
  const flaps = ['1', '2'].flatMap((i) =>
    (['L', 'R'] as const).map((side) => {
      const part = surface(`Airbus_Flap_${i}_${side}`);
      return part ? { part, slideAft: extraNumber(part.node, 'slide_aft_m', 0.4) } : null;
    })
  );
  const slats = (['L', 'R'] as const).map((side) => {
    const node = findNode(scene, `Airbus_Slat_1_${side}`, missing);
    if (!node) return null;
    return {
      part: new HingePart(node, AXIS_X, -40, 40),
      rotDeg: extraNumber(node, 'deploy_rot_deg', -22),
      offset: blenderLocalToGltf(node.userData?.deploy_translate_local_m, [0, 0.22, -0.1]),
    };
  });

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

  const contactIndex = (id: string) => config.contacts.findIndex((c) => c.id === id);
  const wheel = (wheelName: string, contactId: string) => {
    const axle = findNode(scene, `${wheelName}_Axle`, missing);
    const mesh = findNode(scene, wheelName, missing);
    if (!axle || !mesh) return null;
    return {
      axle: new HingePart(axle, AXIS_X, -180, 180),
      spin: new HingePart(mesh, AXIS_X, -1e9, 1e9),
      radius: extraNumber(axle, 'radius_m', 0.5),
      contact: contactIndex(contactId),
      angleDeg: 0,
      omegaDeg: 0,
    };
  };
  const wheels = [
    wheel('Airbus_NoseWheel_L', 'gear_nose'),
    wheel('Airbus_NoseWheel_R', 'gear_nose'),
    wheel('Airbus_MainWheel_In_L', 'gear_main_L'),
    wheel('Airbus_MainWheel_Out_L', 'gear_main_L'),
    wheel('Airbus_MainWheel_In_R', 'gear_main_R'),
    wheel('Airbus_MainWheel_Out_R', 'gear_main_R'),
  ].filter((w): w is NonNullable<typeof w> => w !== null);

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
  /** 座艙桿件：行程取自鉸鏈 extras（travel_min_deg／travel_max_deg） */
  const lever = (name: string) => {
    const node = findNode(scene, name, missing);
    const hinge = findNode(scene, `${name}_Hinge`, missing);
    return node ? new HingePart(node, AXIS_X, extraNumber(hinge, 'travel_min_deg', -60), extraNumber(hinge, 'travel_max_deg', 60)) : null;
  };
  const thrustLevers = [lever('Airbus_Cockpit_ThrustLever_L'), lever('Airbus_Cockpit_ThrustLever_R')];
  const flapLever = lever('Airbus_Cockpit_FlapLever');
  const speedbrakeLever = lever('Airbus_Cockpit_SpeedbrakeLever');
  const gearLever = lever('Airbus_Cockpit_GearLever');
  const sticks = (['L', 'R'] as const).map((side) => {
    const pitchNode = findNode(scene, `Airbus_Cockpit_Sidestick_${side}_Hinge_Pitch`, missing);
    const rollNode = findNode(scene, `Airbus_Cockpit_Sidestick_${side}_Hinge_Roll`, missing);
    if (!pitchNode || !rollNode) return null;
    return {
      pitch: new HingePart(pitchNode, AXIS_X, extraNumber(pitchNode, 'travel_min_deg', -16), extraNumber(pitchNode, 'travel_max_deg', 16)),
      roll: new HingePart(rollNode, AXIS_X, extraNumber(rollNode, 'travel_min_deg', -20), extraNumber(rollNode, 'travel_max_deg', 20)),
    };
  });

  const displays = cockpitRoot ? new CockpitDisplays(scene) : null;

  // 外觀物件（座艙視角時隱藏，避免機身外殼遮住視線）
  const exteriorNodes = airlinerRoot.children.filter((c) => c !== cockpitRoot);

  if (missing.length > 0) {
    console.warn(`[Airbus 模型] 找不到 ${missing.length} 個綁定物件：`, missing.join(', '));
  }

  // ---- 動畫狀態 ----
  let slatFrac = 0;
  let gearLeverDeg = 0;
  let flapLeverDeg = 10;
  let wasCockpit: boolean | null = null;
  const _fwd = new THREE.Vector3();

  const FLAP_LEVER_DETENTS = [0, 10, 20, 40]; // 0 / 1 / 2 / FULL（模型共 5 檔，對應 0/10/20/30/40°）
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

    // 1. 操縱面（正值 = 後緣向下）
    aileronL?.setAngle(c.aileronDeg); // 右滾指令：左副翼下偏
    aileronR?.setAngle(-c.aileronDeg); // 右副翼上偏
    elevatorL?.setAngle(c.elevatorDeg);
    elevatorR?.setAngle(c.elevatorDeg);
    rudder?.setAngle(-c.rudderDeg); // 物理正值 = 尾翼受力朝 +x，即後緣朝 −x
    for (const sp of spoilers) sp?.setAngle(-50 * c.spoiler); // 負角 = 後緣抬起

    // 2. 襟翼（旋轉 + 向後滑出近似 Fowler 襟翼）與縫翼
    const flapFrac = THREE.MathUtils.clamp(c.flapDeg / 40, 0, 1);
    for (const f of flaps) {
      if (!f) continue;
      f.part.setAngle(c.flapDeg);
      f.part.setOffset(0, 0, f.slideAft * flapFrac); // Blender 本地 −Y（向後）→ glTF 本地 +Z
    }
    slatFrac = moveToward(slatFrac, physics.flaps > 0 ? 1 : 0, dt / 6);
    for (const s of slats) {
      if (!s) continue;
      s.part.setAngle(s.rotDeg * slatFrac);
      s.part.setOffset(s.offset.x * slatFrac, s.offset.y * slatFrac, s.offset.z * slatFrac);
    }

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
    _fwd.set(0, 0, -1).applyQuaternion(physics.quaternion);
    const groundSpeed = physics.velocity.dot(_fwd);
    for (const w of wheels) {
      const compression = w.contact >= 0 ? physics.contactCompression[w.contact] ?? 0 : 0;
      w.axle.setOffset(0, compression, 0);
      if (compression > 0.001) {
        w.omegaDeg = (-groundSpeed / w.radius) / DEG; // 向前滾動 = 繞本地 X 負轉
      } else if (physics.gearProgress < 0.98) {
        w.omegaDeg = moveToward(w.omegaDeg, 0, 2000 * dt); // 收輪時煞停機輪
      } else {
        w.omegaDeg *= Math.exp(-0.35 * dt);
      }
      w.angleDeg = (w.angleDeg + w.omegaDeg * dt) % 360;
      w.spin.setAngle(w.angleDeg);
    }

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
      frame.timeOfDay === 'dusk'
    );
    const beaconOn = lightState.beacon && beaconFlash(frame.elapsedTime);
    beaconMats.forEach((m, i) => (m.emissiveIntensity = beaconOn ? beaconBase[i] : beaconBase[i] * 0.05));
    const landingOn = lightState.landing || lightState.taxi;
    landingMats.forEach((m, i) => (m.emissiveIntensity = landingOn ? landingBase[i] : 0));

    // 7. 座艙桿件連動（僅座艙視角需要逐幀更新）
    if (!frame.isCockpitView) return;
    for (const tl of thrustLevers) tl?.setAngle(-45 * physics.throttle); // 0 = 慢車、−45° ≈ 起飛推力
    flapLeverDeg = moveToward(flapLeverDeg, FLAP_LEVER_DETENTS[physics.flaps] ?? 0, 120 * dt);
    flapLever?.setAngle(flapLeverDeg);
    const sbHandle = Math.max(pilotInput?.speedbrake ?? 0, c.spoiler);
    speedbrakeLever?.setAngle(40 * sbHandle);
    gearLeverDeg = moveToward(gearLeverDeg, physics.gearDeployed ? 0 : -60, 200 * dt); // 0 = 放下、−60° = 收起
    gearLever?.setAngle(gearLeverDeg);
    const pitchIn = pilotInput?.pitch ?? 0;
    const rollIn = pilotInput?.roll ?? 0;
    for (const st of sticks) {
      st?.pitch.setAngle(16 * pitchIn); // 拉桿 = 桿頭往後 = 正角
      st?.roll.setAngle(20 * rollIn); // 右壓 = 正角
    }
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
function bindStarluxA350Model(scene: THREE.Group, _config: AircraftConfig): AirbusModel {
  const missing: string[] = [];
  const cockpitInterior = scene.getObjectByName('SLX_A350_Cockpit_Interior') ?? null;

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
  });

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

  const fans = ['SLX_EngineFan_L_Pivot', 'SLX_EngineFan_R_Pivot']
    .map((n) => findNode(scene, n, missing))
    .filter((n): n is THREE.Object3D => n !== null)
    .map((n) => ({ part: new HingePart(n, AXIS_Z, -1e9, 1e9), angleDeg: 0 }));

  const beaconMats = cloneMaterialOf('SLX_A350_Beacons_Red');
  const landingMats = cloneMaterialOf('SLX_A350_NoseGear_Lights');
  const strobeMats = [...cloneMaterialOf('SLX_A350_StrobeLight_L'), ...cloneMaterialOf('SLX_A350_StrobeLight_R')];
  const beaconBase = beaconMats.map((m) => m.emissiveIntensity || 1);
  const landingBase = landingMats.map((m) => m.emissiveIntensity || 1);
  const strobeBase = strobeMats.map((m) => m.emissiveIntensity || 1);

  const exteriorLights = new ExteriorLights(scene);

  // 座艙視角僅隱藏會遮擋前方視線的機身／面罩／暗色玻璃外殼，保留 SLX_A350_Cockpit_Interior 與機翼／引擎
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
  const NOSE_GEAR_RETRACT_DEG = 95;

  const update = (frame: AirbusVisualFrame) => {
    const { dt, physics } = frame;

    if (wasCockpit !== frame.isCockpitView) {
      wasCockpit = frame.isCockpitView;
      for (const node of cockpitObstructors) {
        node.visible = !frame.isCockpitView;
      }
      if (cockpitInterior) {
        cockpitInterior.visible = true;
      }
    }

    const retract = 1 - physics.gearProgress;
    noseGearPivot?.setAngle(NOSE_GEAR_RETRACT_DEG * retract);
    mainGearPivotL?.setAngle(MAIN_GEAR_RETRACT_DEG * retract);
    mainGearPivotR?.setAngle(-MAIN_GEAR_RETRACT_DEG * retract);
    const gearVisible = physics.gearProgress > 0.02;
    for (const p of [noseGearPivot, mainGearPivotL, mainGearPivotR]) {
      if (p) p.node.visible = gearVisible;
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
      frame.timeOfDay === 'dusk'
    );
    const beaconOn = lightState.beacon && beaconFlash(frame.elapsedTime);
    beaconMats.forEach((m, i) => (m.emissiveIntensity = beaconOn ? beaconBase[i] : beaconBase[i] * 0.05));
    const landingOn = lightState.landing || lightState.taxi;
    landingMats.forEach((m, i) => (m.emissiveIntensity = landingOn ? landingBase[i] : 0));
    const strobeOn = lightState.strobe && strobeFlash(frame.elapsedTime);
    strobeMats.forEach((m, i) => (m.emissiveIntensity = strobeOn ? strobeBase[i] : 0));
  };

  const dispose = () => {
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
        std.emissiveMap?.dispose();
        m.dispose();
      });
    });
  };

  return { scene, triangleCount, update, dispose, lights: () => exteriorLights.state };
}
