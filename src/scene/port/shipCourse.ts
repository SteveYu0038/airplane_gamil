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
  /** 停船（原地轉向，或四面都不通時等待） */
  hold: boolean;
  /** 距下次檢查航線的秒數 */
  probeT: number;
}

export interface ShipHandling extends CourseLimits {
  /** 轉到定向後再往前檢查的距離（m） */
  lookM: number;
  /** 轉向速率（弧度／秒）；遊戲設定，非實船操縱數據 */
  turnRate: number;
}

/** 由 heading 轉到 course 的最短轉角（弧度，順時針為正） */
const turnTo = (heading: number, course: number): number => Math.atan2(Math.sin(course - heading), Math.cos(course - heading));

/**
 * 由目前船艏方向漸進轉到 course、再直行 lookM 公尺，整段是否都能航行。
 * 轉向時船走圓弧（半徑＝speed／turnRate，貨櫃輪約 570 m），只檢查轉完後的直線會切過防波堤端部。
 */
export function isRouteClear(x: number, z: number, heading: number, course: number, speed: number, h: ShipHandling): boolean {
  const off = turnTo(heading, course);
  const radius = speed / h.turnRate;
  const n = Math.ceil((Math.abs(off) * radius) / h.clearM);
  let a = heading;
  for (let i = 0; i < n; i++) {
    // 圓弧上的一段以弦前進：方向為該段中點的船艏方向
    const d = off / n;
    const chord = 2 * radius * Math.sin(Math.abs(d) / 2);
    x += Math.sin(a + d / 2) * chord;
    z -= Math.cos(a + d / 2) * chord;
    a += d;
    if (!isShipWater(x, z, h)) return false;
  }
  return isCourseClear(x, z, course, h.lookM, h);
}

/** 由目前航向起，依偏轉角由小到大左右各試一次，取第一個暢通的航向；都不通回傳 null */
export function pickCourse(heading: number, clear: (course: number) => boolean): number | null {
  for (let k = 0; k <= 6; k++)
    for (const side of [1, -1]) {
      const c = heading + (side * k * Math.PI) / 6;
      if (clear(c)) return c;
    }
  return null;
}

/**
 * 前進 step 秒：每隔約 2 秒檢查航線，受阻時改向，船艏以固定速率轉過去。
 * 邊走邊轉的路線都不通時停船，原地轉向可直行的方向；四面都不通則停在原地。
 */
export function advanceShip(s: ShipMotion, h: ShipHandling, step: number, probeEvery = 2): void {
  s.probeT -= step;
  if (s.probeT <= 0) {
    s.probeT = probeEvery;
    s.hold = !isRouteClear(s.x, s.z, s.heading, s.course, s.speed, h);
    if (s.hold) {
      const route = pickCourse(s.heading, (c) => isRouteClear(s.x, s.z, s.heading, c, s.speed, h));
      s.hold = route === null;
      s.course = route ?? pickCourse(s.heading, (c) => isCourseClear(s.x, s.z, c, h.lookM, h)) ?? s.heading;
    }
  }
  s.heading += Math.max(-h.turnRate * step, Math.min(h.turnRate * step, turnTo(s.heading, s.course)));
  if (s.hold) return;
  s.x += Math.sin(s.heading) * s.speed * step;
  s.z -= Math.cos(s.heading) * s.speed * step;
}
