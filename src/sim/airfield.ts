import { AIRFIELD_PLANS, type AirfieldPlan } from './airfieldPlan';

/**
 * 機場圍界的幾何查詢（純函式）。資料由 tools/world/build_airfield_plan.py 產生，座標為跑道座標：
 * across＝航向右側為正、along＝航向為正，原點為跑道中點。
 */

/** 外環道路中心線離圍界的距離（m），與產生工具一致 */
export const RING_OFFSET_M = 14;
/** 超出圍界外框這個距離，就不再套用該機場的圍界（m） */
const NEAR_M = 600;

interface Bounds {
  minA: number;
  maxA: number;
  minL: number;
  maxL: number;
}
const boxes = new Map<AirfieldPlan, Bounds>();
function boxOf(p: AirfieldPlan): Bounds {
  let b = boxes.get(p);
  if (!b) {
    b = { minA: Infinity, maxA: -Infinity, minL: Infinity, maxL: -Infinity };
    for (let i = 0; i < p.bound.length; i += 2) {
      b.minA = Math.min(b.minA, p.bound[i]);
      b.maxA = Math.max(b.maxA, p.bound[i]);
      b.minL = Math.min(b.minL, p.bound[i + 1]);
      b.maxL = Math.max(b.maxL, p.bound[i + 1]);
    }
    boxes.set(p, b);
  }
  return b;
}

export const airfieldPlan = (id: string): AirfieldPlan | null => AIRFIELD_PLANS[id] ?? null;

const outside = (b: Bounds, across: number, along: number, m: number) => across < b.minA - m || across > b.maxA + m || along < b.minL - m || along > b.maxL + m;

/** 是否在這座機場的圍界附近（以圍界規劃為準，不用場站矩形） */
export const isNearPlan = (p: AirfieldPlan, across: number, along: number): boolean => !outside(boxOf(p), across, along, NEAR_M);

/** 是否在圍界內，或離圍界 margin 公尺以內 */
export function insidePlan(p: AirfieldPlan, across: number, along: number, margin = 0): boolean {
  if (outside(boxOf(p), across, along, margin)) return false;
  const q = p.bound;
  let inside = false;
  let near = Infinity;
  for (let i = 0; i + 3 < q.length; i += 2) {
    const [ax, ay, bx, by] = [q[i], q[i + 1], q[i + 2], q[i + 3]];
    if (ay > along !== by > along && across < ((bx - ax) * (along - ay)) / (by - ay) + ax) inside = !inside;
    if (margin > 0) {
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((across - ax) * dx + (along - ay) * dy) / (dx * dx + dy * dy || 1)));
      near = Math.min(near, (across - ax - dx * t) ** 2 + (along - ay - dy * t) ** 2);
    }
  }
  return inside || near <= margin * margin;
}
