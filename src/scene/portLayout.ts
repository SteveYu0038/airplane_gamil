import { getWorldLayout, loadTilesAround, sampleTerrainHeight, tilesReadyAround, type WorldLandmark } from '../sim/terrainData';

/**
 * 高雄港貨櫃碼頭的配置（純函式，可單元測試），供碼頭模型（port/portTerminal.ts）
 * 與周邊的房屋、樹木、道路避讓共用，民房才不會蓋在貨櫃場上。
 *
 * 第七輪起由「沿岸逐點搜尋單座起重機」改為三段連續碼頭：實際的貨櫃中心是數百公尺長的直線岸壁，
 * 多座起重機共用同一組軌道，船隻平行靠泊。碼頭線依遊戲地形的岸線擬合（本島水平 0.5 倍，
 * 位置與長度為推估，非實際船席尺寸，需驗證）。
 */
export interface PortTerminal {
  id: string;
  /** 碼頭線中點（世界座標） */
  x: number;
  z: number;
  /** 本地 −Z 指向海、+X 沿碼頭線（與 three 的 Y 軸旋轉一致） */
  yaw: number;
  /** 碼頭線長度與場地縱深（公尺）；場地範圍為本地 x ±length/2、z 0～depth */
  length: number;
  depth: number;
  /** 碼頭面高度 */
  top: number;
}

/** 碼頭線端點（相對於港口地標的公尺數）；由 a 走到 b 時，海在左手邊 */
const TERMINAL_LINES = [
  // 主航道東岸：朝西南
  { id: 'east', a: [703, 420], b: [290, -311], depth: 158 },
  // 第二港口內側半島：朝東北
  { id: 'south', a: [2244, 2816], b: [2694, 3356], depth: 158 },
  // 第二港口對岸：朝西南
  { id: 'inner', a: [2642, 2772], b: [2402, 2402], depth: 127 },
] as const;

/** 碼頭面最低標高（公尺，推估） */
const QUAY_TOP_M = 3;
/** 港口地標到最遠場地角落的距離（公尺） */
const SEARCH_M = 4500;
/** 建立碼頭前須載入的分塊半徑 */
export const PORT_REACH_M = SEARCH_M + 200;
const PORT_ID = 'kaohsiung_port';
/**
 * 起重機避開跑道延伸線兩側的距離（公尺）。起重機高 88.6 m，較前一版 74 m 高 14.6 m；
 * 以障礙物限制面的轉接面坡度 14.3%（1:7）換算，淨距由 650 m 增為 750 m（需驗證）。
 */
export const CRANE_RUNWAY_CLEARANCE_M = 750;

let cache: { layout: unknown; port: WorldLandmark | null; terminals: PortTerminal[] | null } | null = null;

function state() {
  const layout = getWorldLayout();
  if (!cache || cache.layout !== layout) cache = { layout, port: layout?.landmarks.find((l) => l.id === PORT_ID) ?? null, terminals: null };
  return cache;
}

/** 本地座標 → 世界座標 */
export function terminalToWorld(t: Pick<PortTerminal, 'x' | 'z' | 'yaw'>, lx: number, lz: number): [number, number] {
  const c = Math.cos(t.yaw);
  const s = Math.sin(t.yaw);
  return [t.x + c * lx + s * lz, t.z - s * lx + c * lz];
}

/** 該點是否在任一跑道延伸線的淨空範圍內（不可放置起重機） */
export function nearRunwayPath(x: number, z: number): boolean {
  return (getWorldLayout()?.airports ?? []).some((a) => {
    const h = (a.heading_deg * Math.PI) / 180;
    const along = (x - a.x) * Math.sin(h) - (z - a.z) * Math.cos(h);
    const across = (x - a.x) * Math.cos(h) + (z - a.z) * Math.sin(h);
    return Math.abs(along) < a.length_m / 2 + 3000 && Math.abs(across) < CRANE_RUNWAY_CLEARANCE_M;
  });
}

/** 依碼頭線與地形高度算出各碼頭：碼頭面取場地內地形最高點，地面才不會穿出 */
export function planTerminals(port: { x: number; z: number }): PortTerminal[] {
  return TERMINAL_LINES.map(({ id, a, b, depth }) => {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    const t: PortTerminal = { id, x: port.x + (a[0] + b[0]) / 2, z: port.z + (a[1] + b[1]) / 2, yaw: Math.atan2(-dz, dx), length, depth, top: QUAY_TOP_M };
    for (let lz = 0; lz <= depth; lz += 10) {
      for (let lx = -length / 2; lx <= length / 2; lx += 10) t.top = Math.max(t.top, sampleTerrainHeight(...terminalToWorld(t, lx, lz)) + 0.25);
    }
    return t;
  });
}

const touches = (port: WorldLandmark, x: number, z: number, reachM: number) => Math.hypot(x - port.x, z - port.z) <= SEARCH_M + reachM;

/** 港區分塊是否已載入（載入前無法得知碼頭面高度）；(x, z) 周圍 reachM 碰不到港區時一律為 true */
export function portReadyFor(x: number, z: number, reachM = 600): boolean {
  const { port, terminals } = state();
  if (!port || terminals || !touches(port, x, z, reachM)) return true;
  return tilesReadyAround(port.x, port.z, PORT_REACH_M);
}

/** 載入港區分塊（建立附近的城市前先等待）；碰不到港區時立即完成 */
export async function loadPortFor(x: number, z: number, reachM: number): Promise<void> {
  const { port } = state();
  if (port && !portReadyFor(x, z, reachM)) await loadTilesAround(port.x, port.z, PORT_REACH_M);
}

/** 高雄港的貨櫃碼頭；分塊尚未載入時為空陣列 */
export function portTerminals(): readonly PortTerminal[] {
  const s = state();
  if (!s.port) return [];
  if (!s.terminals) {
    if (!tilesReadyAround(s.port.x, s.port.z, PORT_REACH_M)) return [];
    s.terminals = planTerminals(s.port);
  }
  return s.terminals;
}

/** 是否在碼頭場地內（含 margin 外擴）：房屋、樹木、道路不放置 */
export function isInPortYard(x: number, z: number, margin = 0): boolean {
  const { port } = state();
  if (!port || Math.hypot(x - port.x, z - port.z) > SEARCH_M + 150) return false;
  return portTerminals().some((t) => {
    const dx = x - t.x;
    const dz = z - t.z;
    const c = Math.cos(t.yaw);
    const s = Math.sin(t.yaw);
    const lx = c * dx - s * dz;
    const lz = s * dx + c * dz;
    return Math.abs(lx) <= t.length / 2 + margin && lz >= -margin && lz <= t.depth + margin;
  });
}

/** 矩形範圍是否碰到港區 */
export function touchesPort(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  const { port } = state();
  if (!port) return false;
  const dx = Math.max(minX - port.x, 0, port.x - maxX);
  const dz = Math.max(minZ - port.z, 0, port.z - maxZ);
  return Math.hypot(dx, dz) <= SEARCH_M + 150;
}
