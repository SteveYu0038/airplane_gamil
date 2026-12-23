import { sampleTerrainHeight } from '../../sim/terrainData';
import { isNearHarborWork } from '../harbor/harborData';

/**
 * 海上船隻的航行判斷：水深足夠，且不碰到人工岸線（防波堤、突堤、碼頭岸壁）。
 * 人工岸線資料在進入遊戲後才下載，未載入時只看水深；載入後由 seaScenery 逐船重新檢查。
 */

/** 水深夠的海面（地形低於海面 depth 公尺以下） */
export function isOpenWater(x: number, z: number, depth = 4): boolean {
  return sampleTerrainHeight(x, z) < -depth;
}

export interface CourseLimits {
  /** 最小水深（m） */
  depth: number;
  /** 與人工岸線的最小距離（m） */
  clearM: number;
}

/** (x, z) 可否停船 */
export function isShipWater(x: number, z: number, c: CourseLimits): boolean {
  return isOpenWater(x, z, c.depth) && !isNearHarborWork(x, z, c.clearM);
}

/**
 * 沿航向（弧度，0＝朝 −Z）往前 lookM 公尺是否都能航行。
 * 防波堤只有十餘公尺寬，只看終點會越過去；取樣間距不超過 clearM，相鄰兩點的檢查範圍重疊，不會漏掉。
 */
export function isCourseClear(x: number, z: number, heading: number, lookM: number, c: CourseLimits): boolean {
  const n = Math.max(1, Math.ceil(lookM / c.clearM));
  const dx = (Math.sin(heading) * lookM) / n;
  const dz = (-Math.cos(heading) * lookM) / n;
  for (let i = 1; i <= n; i++) if (!isShipWater(x + dx * i, z + dz * i, c)) return false;
  return true;
}

export interface ShipMotion {
  x: number;
  z: number;
  /** 目前船艏方向；弧度，0＝朝 −Z（北），順時針為正 */
  heading: number;
  /** 要轉往的航向 */
  course: number;
  /** m/s */
  speed: number;
  /** 四面都不通時原地等待 */
  hold: boolean;
  /** 距下次檢查航線的秒數 */
  probeT: number;
}

export interface ShipHandling extends CourseLimits {
  /** 往前檢查的距離（m）；需大於迴轉半徑（speed／turnRate）加 clearM */
  lookM: number;
  /** 轉向速率（弧度／秒）；遊戲設定，非實船操縱數據 */
  turnRate: number;
}

/** 由目前航向起，依偏轉角由小到大左右各試一次，取第一個暢通的航向；都不通回傳 null */
export function pickCourse(x: number, z: number, heading: number, h: ShipHandling): number | null {
  for (let k = 1; k <= 6; k++)
    for (const side of [1, -1]) {
      const c = heading + (side * k * Math.PI) / 6;
      if (isCourseClear(x, z, c, h.lookM, h)) return c;
    }
  return null;
}

/** 前進 step 秒：每隔約 2 秒檢查航線，受阻時改向，船艏以固定速率轉過去 */
export function advanceShip(s: ShipMotion, h: ShipHandling, step: number, probeEvery = 2): void {
  s.probeT -= step;
  if (s.probeT <= 0) {
    s.probeT = probeEvery;
    if (!isCourseClear(s.x, s.z, s.course, h.lookM, h)) {
      const c = pickCourse(s.x, s.z, s.heading, h);
      s.hold = c === null;
      if (c !== null) s.course = c;
    } else s.hold = false;
  }
  if (s.hold) return;
  const off = Math.atan2(Math.sin(s.course - s.heading), Math.cos(s.course - s.heading));
  s.heading += Math.max(-h.turnRate * step, Math.min(h.turnRate * step, off));
  s.x += Math.sin(s.heading) * s.speed * step;
  s.z -= Math.cos(s.heading) * s.speed * step;
}
