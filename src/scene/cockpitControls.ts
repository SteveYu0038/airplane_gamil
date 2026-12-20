/**
 * 座艙桿件連動（A320／A350 共用）
 *
 * 依名稱前綴找出推力桿、襟翼桿、減速板桿、起落架桿與左右側桿，
 * 並依飛行狀態逐幀設定角度。命名與角度慣例（docs/a350-v03.md 第 3 節）：
 * - `<前綴>ThrustLever_L/R`、`FlapLever`、`SpeedbrakeLever`、`GearLever`：網格掛在同名 `_Hinge` 下，繞本地 X 旋轉，
 *   行程讀鉸鏈 extras `travel_min_deg`／`travel_max_deg`。推力桿 0＝慢車、−45°≈起飛推力；起落架桿 0＝放下、−60°＝收起；
 *   襟翼桿與減速板桿正角＝桿頭往後。
 * - `<前綴>Sidestick_L/R_Hinge_Pitch`（X 朝右，正角＝拉桿）與其子節點 `_Hinge_Roll`（X 朝前，正角＝右壓）。
 */
import type { AircraftPhysicsState, FlightControlInput } from '../sim/flightPhysics';
import { AXIS_X, HingePart, extraNumber, findNode, moveToward } from './hingeParts';
import type * as THREE from 'three';

/** 襟翼桿各檔角度（0 / 1 / 2 / FULL） */
export const FLAP_LEVER_DETENTS = [0, 10, 20, 40];
/** 推力桿：油門 1 對應角度（負＝往前） */
export const THRUST_LEVER_FULL_DEG = -45;
/** 起落架桿收起角度 */
export const GEAR_LEVER_UP_DEG = -60;
/** 減速板桿全開角度 */
export const SPEEDBRAKE_LEVER_FULL_DEG = 40;
/** 側桿滿行程角度 */
export const SIDESTICK_PITCH_DEG = 16;
export const SIDESTICK_ROLL_DEG = 20;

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

  let gearLeverDeg = 0;
  let flapLeverDeg = FLAP_LEVER_DETENTS[1];

  return {
    update(physics, pilotInput, dt) {
      const c = physics.controls;
      for (const tl of thrustLevers) tl?.setAngle(THRUST_LEVER_FULL_DEG * physics.throttle);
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
    },
  };
}
