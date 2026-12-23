/**
 * 客機操縱面共用綁定：副翼、升降舵、方向舵、擾流板（含滾轉輔助）、襟翼（旋轉＋向後滑出）、前緣縫翼。
 *
 * 模型規格（A320neo、A350-1000 共用）：每個操縱面是 `<名稱>_Hinge` 空節點下的網格，
 * 網格相對鉸鏈為單位變換，繞本地 X 旋轉；正轉＝後緣向下（方向舵正轉＝後緣朝 +X）。
 * 行程與動作參數依序從網格本身、再從父節點 `_Hinge` 的 extras 讀取：
 *   deflect_min_deg／deflect_max_deg 或 travel_min_deg／travel_max_deg（行程）、
 *   slide_aft_m（襟翼全放時向後滑出）、slide_axis_m（下垂鉸鏈襟翼全放時沿鉸鏈軸的補償平移）、
 *   flap_droop_deg（襟翼全放時擾流板跟著下垂的角度，0＝不下垂）、deploy_rot_deg／deploy_translate_local_m（前緣裝置全放）。
 */
import * as THREE from 'three';
import type { ControlSurfaceState } from '../sim/flightPhysics';
import { AXIS_X, DEG, HingePart, blenderLocalToGltf, findNode, moveToward } from './hingeParts';

export interface ControlSurfaceNames {
  aileronsL: string[];
  aileronsR: string[];
  elevators: string[];
  rudders: string[];
  spoilersL: string[];
  spoilersR: string[];
  flaps: string[];
  slats: string[];
  /**
   * 滾轉輔助擾流板：副翼上偏那一側的擾流板跟著抬起。
   * gainDegPerDeg＝每度副翼指令的擾流板上偏度數；maxDeg＝滾轉輔助最大上偏（需驗證）。
   */
  rollSpoilers?: { names: string[]; gainDegPerDeg: number; maxDeg: number };
}

export interface ControlSurfaceRig {
  /** flapDetent：襟翼手柄檔位（0 = 收上），用來決定前緣縫翼放出 */
  update: (c: ControlSurfaceState, flapDetent: number, dt: number) => void;
  /** 前緣縫翼放出比例 0..1（測試用） */
  slatFraction: () => number;
}

const SPEEDBRAKE_MAX_DEG = 50;
const FLAP_FULL_DEG = 40;
const SLAT_TRAVEL_SECONDS = 6;
/** 擾流板上偏到這個角度時，隨襟翼下垂的量已降為 0 */
const SPOILER_DROOP_FADE_DEG = 10;

/** 依序讀網格本身、父節點 `_Hinge` 的 extras */
function extraOf(node: THREE.Object3D, key: string): unknown {
  const own = node.userData?.[key];
  if (own !== undefined) return own;
  const parent = node.parent;
  if (parent && parent.name.endsWith('_Hinge')) return parent.userData?.[key];
  return undefined;
}

function numberOf(node: THREE.Object3D, keys: string[], fallback: number): number {
  for (const k of keys) {
    const v = extraOf(node, k);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return fallback;
}

export function createControlSurfaceRig(
  scene: THREE.Object3D,
  names: ControlSurfaceNames,
  missing: string[]
): ControlSurfaceRig {
  const surface = (name: string, defMin = -30, defMax = 30): HingePart | null => {
    const node = findNode(scene, name, missing);
    if (!node) return null;
    return new HingePart(
      node,
      AXIS_X,
      numberOf(node, ['deflect_min_deg', 'travel_min_deg'], defMin),
      numberOf(node, ['deflect_max_deg', 'travel_max_deg'], defMax)
    );
  };
  const present = <T,>(arr: (T | null)[]): T[] => arr.filter((x): x is T => x !== null);

  const aileronsL = present(names.aileronsL.map((n) => surface(n)));
  const aileronsR = present(names.aileronsR.map((n) => surface(n)));
  const elevators = present(names.elevators.map((n) => surface(n)));
  const rudders = present(names.rudders.map((n) => surface(n)));
  const rollSet = new Set(names.rollSpoilers?.names ?? []);
  const spoiler = (n: string, side: -1 | 1) => {
    const part = surface(n, -60, 0);
    return part ? { part, side, roll: rollSet.has(n), droopDeg: numberOf(part.node, ['flap_droop_deg'], 0) } : null;
  };
  const spoilers = present([...names.spoilersL.map((n) => spoiler(n, -1)), ...names.spoilersR.map((n) => spoiler(n, 1))]);
  const flaps = present(
    names.flaps.map((n) => {
      const part = surface(n, -10, 45);
      if (!part) return null;
      return {
        part,
        slideAft: numberOf(part.node, ['slide_aft_m'], 0.4),
        slideAxis: numberOf(part.node, ['slide_axis_m'], 0),
      };
    })
  );
  const slats = present(
    names.slats.map((n) => {
      const part = surface(n, -40, 40);
      if (!part) return null;
      return {
        part,
        rotDeg: numberOf(part.node, ['deploy_rot_deg'], -22),
        offset: blenderLocalToGltf(extraOf(part.node, 'deploy_translate_local_m'), [0, 0.22, -0.1]),
      };
    })
  );

  let slatFrac = 0;
  const rollGain = names.rollSpoilers?.gainDegPerDeg ?? 0;
  const rollMax = names.rollSpoilers?.maxDeg ?? 0;

  const update = (c: ControlSurfaceState, flapDetent: number, dt: number) => {
    // 1. 主操縱面（正值 = 後緣向下）
    for (const a of aileronsL) a.setAngle(c.aileronDeg); // 右滾指令：左副翼下偏
    for (const a of aileronsR) a.setAngle(-c.aileronDeg); // 右副翼上偏
    for (const e of elevators) e.setAngle(c.elevatorDeg);
    for (const r of rudders) r.setAngle(-c.rudderDeg); // 物理正值 = 尾翼受力朝 +x，即後緣朝 −x

    // 2. 擾流板：減速板 + 滾轉輔助（副翼上偏那一側），負角 = 後緣抬起。
    //    未抬起時隨襟翼下垂，蓋住擾流板與襟翼之間的縫隙；開始抬起後下垂量遞減到 0
    const flapFrac = THREE.MathUtils.clamp(c.flapDeg / FLAP_FULL_DEG, 0, 1);
    const speedbrakeDeg = SPEEDBRAKE_MAX_DEG * c.spoiler;
    for (const s of spoilers) {
      let up = speedbrakeDeg;
      if (s.roll && rollGain > 0) {
        const rollUp = Math.min(rollMax, Math.max(0, s.side * c.aileronDeg) * rollGain);
        up = Math.max(up, rollUp);
      }
      up = Math.min(up, -s.part.minDeg); // 只能下垂的面板（最小角 0）不隨減速板收回
      const droop = s.droopDeg * flapFrac * (1 - Math.min(1, up / SPOILER_DROOP_FADE_DEG));
      s.part.setAngle(droop - up);
    }

    // 3. 襟翼：旋轉，加上向後滑出（近似 Fowler 襟翼）或沿鉸鏈軸補償（下垂鉸鏈襟翼，位移與 sin 角度成正比）
    const axisFrac = Math.sin(flapFrac * FLAP_FULL_DEG * DEG) / Math.sin(FLAP_FULL_DEG * DEG);
    for (const f of flaps) {
      f.part.setAngle(c.flapDeg);
      f.part.setOffset(f.slideAxis * axisFrac, 0, f.slideAft * flapFrac); // Blender 本地 −Y（向後）→ glTF 本地 +Z
    }

    // 4. 前緣縫翼：襟翼手柄離開 0 檔即放出
    slatFrac = moveToward(slatFrac, flapDetent > 0 ? 1 : 0, dt / SLAT_TRAVEL_SECONDS);
    for (const s of slats) {
      s.part.setAngle(s.rotDeg * slatFrac);
      s.part.setOffset(s.offset.x * slatFrac, s.offset.y * slatFrac, s.offset.z * slatFrac);
    }
  };

  return { update, slatFraction: () => slatFrac };
}
