/**
 * 座艙桿件連動（A320／A350 共用）
 *
 * 依名稱前綴找出推力桿、襟翼桿、減速板桿、起落架桿、左右側桿，以及 A350 才有的方向舵踏板與轉向手輪，
 * 並依飛行狀態逐幀設定角度。命名與角度慣例（docs/a350-v03.md 第 3 節）：
 * - `<前綴>ThrustLever_L/R`、`FlapLever`、`SpeedbrakeLever`、`GearLever`：網格掛在同名 `_Hinge` 下，繞本地 X 旋轉，
 *   行程讀鉸鏈 extras `travel_min_deg`／`travel_max_deg`。推力桿 0＝慢車、−45°≈起飛推力；起落架桿 0＝放下、−60°＝收起；
 *   襟翼桿與減速板桿正角＝桿頭往後。
 * - `<前綴>Sidestick_L/R_Hinge_Pitch`（X 朝右，正角＝拉桿）與其子節點 `_Hinge_Roll`（X 朝前，正角＝右壓）。
 * - `<前綴>RudderPedal_L/R`（可省略）：左踏板與右踏板，兩位駕駛連動；繞本地 X，負角＝往前踩。
 * - `<前綴>Tiller_L/R`（可省略）：前輪轉向手輪，繞本地 Y，負角＝順時針＝右轉。
 * - `<前綴>ParkBrake`（可省略）：停留煞車手柄，繞本地 Y，0＝OFF、負角＝順時針＝ON。
 *
 * 推力桿在反推展開時由慢車往後移到反推檔位。
 */
import type { AircraftPhysicsState, FlightControlInput } from '../sim/flightPhysics';
import { AXIS_X, AXIS_Y, HingePart, extraNumber, findNode, moveToward } from './hingeParts';
import type * as THREE from 'three';

/** 襟翼桿各檔角度（0 / 1 / 2 / FULL） */
export const FLAP_LEVER_DETENTS = [0, 10, 20, 40];
/** 推力桿：油門 1 對應角度（負＝往前） */
export const THRUST_LEVER_FULL_DEG = -45;
/** 推力桿：反推全展開對應角度（正＝往後，對應面板的 REV 刻度） */
export const THRUST_LEVER_REVERSE_DEG = 20;
/** 停留煞車手柄設定（ON）角度 */
export const PARK_BRAKE_ON_DEG = -90;
/** 起落架桿收起角度 */
export const GEAR_LEVER_UP_DEG = -60;
/** 減速板桿全開角度 */
export const SPEEDBRAKE_LEVER_FULL_DEG = 40;
/** 側桿滿行程角度 */
export const SIDESTICK_PITCH_DEG = 16;
export const SIDESTICK_ROLL_DEG = 20;
/** 方向舵踏板滿行程角度（視覺推估） */
export const RUDDER_PEDAL_DEG = 13;

export interface CockpitControls {
  update(physics: AircraftPhysicsState, pilotInput: FlightControlInput | null, dt: number): void;
}

/**
 * @param prefix 物件名稱前綴，例如 `Airbus_Cockpit_`、`SLX_A350_Cockpit_`
 * @param missing 找不到的節點名稱會加入此陣列
 */
export function createCockpitControls(scene: THREE.Object3D, prefix: string, missing: string[]): CockpitControls {
  const lever = (name: string) => {
    const node = findNode(scene, prefix + name, missing);
    const hinge = findNode(scene, `${prefix}${name}_Hinge`, missing);
    return node
      ? new HingePart(node, AXIS_X, extraNumber(hinge, 'travel_min_deg', -60), extraNumber(hinge, 'travel_max_deg', 60))
      : null;
  };
  const thrustLevers = [lever('ThrustLever_L'), lever('ThrustLever_R')];
  const flapLever = lever('FlapLever');
  const speedbrakeLever = lever('SpeedbrakeLever');
  const gearLever = lever('GearLever');
  const sticks = (['L', 'R'] as const).map((side) => {
    const pitchNode = findNode(scene, `${prefix}Sidestick_${side}_Hinge_Pitch`, missing);
    const rollNode = findNode(scene, `${prefix}Sidestick_${side}_Hinge_Roll`, missing);
    if (!pitchNode || !rollNode) return null;
    return {
      pitch: new HingePart(pitchNode, AXIS_X, extraNumber(pitchNode, 'travel_min_deg', -16), extraNumber(pitchNode, 'travel_max_deg', 16)),
      roll: new HingePart(rollNode, AXIS_X, extraNumber(rollNode, 'travel_min_deg', -20), extraNumber(rollNode, 'travel_max_deg', 20)),
    };
  });

  // A320 座艙沒有獨立的踏板與手輪節點，找不到時略過、不算缺件
  const optional = (name: string, axis: THREE.Vector3, travel: number) => {
    const node = scene.getObjectByName(prefix + name);
    const hinge = scene.getObjectByName(`${prefix}${name}_Hinge`) ?? null;
    return node ? new HingePart(node, axis, extraNumber(hinge, 'travel_min_deg', -travel), extraNumber(hinge, 'travel_max_deg', travel)) : null;
  };
  const pedalL = optional('RudderPedal_L', AXIS_X, RUDDER_PEDAL_DEG);
  const pedalR = optional('RudderPedal_R', AXIS_X, RUDDER_PEDAL_DEG);
  const tillers = [optional('Tiller_L', AXIS_Y, 75), optional('Tiller_R', AXIS_Y, 75)];

  const parkBrake = optional('ParkBrake', AXIS_Y, 90);

  let gearLeverDeg = 0;
  let flapLeverDeg = FLAP_LEVER_DETENTS[1];
  let tillerDeg = 0;
  let parkBrakeDeg = 0;

  return {
    update(physics, pilotInput, dt) {
      const c = physics.controls;
      const thrustDeg = THRUST_LEVER_FULL_DEG * physics.throttle + THRUST_LEVER_REVERSE_DEG * (physics.reverserPosition ?? 0);
      for (const tl of thrustLevers) tl?.setAngle(thrustDeg);
      flapLeverDeg = moveToward(flapLeverDeg, FLAP_LEVER_DETENTS[physics.flaps] ?? 0, 120 * dt);
      flapLever?.setAngle(flapLeverDeg);
      const sbHandle = Math.max(pilotInput?.speedbrake ?? 0, c.spoiler);
      speedbrakeLever?.setAngle(SPEEDBRAKE_LEVER_FULL_DEG * sbHandle);
      gearLeverDeg = moveToward(gearLeverDeg, physics.gearDeployed ? 0 : GEAR_LEVER_UP_DEG, 200 * dt);
      gearLever?.setAngle(gearLeverDeg);
      const pitchIn = pilotInput?.pitch ?? 0;
      const rollIn = pilotInput?.roll ?? 0;
      for (const st of sticks) {
        st?.pitch.setAngle(SIDESTICK_PITCH_DEG * pitchIn); // 拉桿 = 桿頭往後 = 正角
        st?.roll.setAngle(SIDESTICK_ROLL_DEG * rollIn); // 右壓 = 正角
      }
      const yawIn = pilotInput?.yaw ?? 0;
      pedalL?.setAngle(RUDDER_PEDAL_DEG * yawIn); // 右舵：右踏板往前（負角）、左踏板往後
      pedalR?.setAngle(-RUDDER_PEDAL_DEG * yawIn);
      // 手輪跟著前輪轉向角；離地後前輪回中，手輪也回中
      tillerDeg = moveToward(tillerDeg, physics.onGround ? -c.noseSteerDeg : 0, 120 * dt);
      for (const t of tillers) t?.setAngle(tillerDeg);
      parkBrakeDeg = moveToward(parkBrakeDeg, physics.parkingBrake ? PARK_BRAKE_ON_DEG : 0, 240 * dt);
      parkBrake?.setAngle(parkBrakeDeg);
    },
  };
}
