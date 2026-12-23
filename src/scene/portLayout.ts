import { LANDCOVER, getWorldLayout, isInLandmarkSite, loadTilesAround, sampleLandcover, sampleTerrainHeight, tilesReadyAround, type WorldLandmark } from '../sim/terrainData';

/**
 * 高雄港貨櫃碼頭的船席配置（純函式，可單元測試）：依地形現場找出岸線，供碼頭模型（southLandmarks.ts）
 * 與周邊的房屋、樹木、道路避讓共用，民房才不會蓋在貨櫃場上。
 */
export interface PortBerth {
  /** 起重機軌道中央（世界座標） */
  x: number;
  z: number;
  /** 本地 −Z 指向海 */
  yaw: number;
  /** 碼頭面高度 */
  top: number;
}

/** 船席混凝土場地的範圍（本地座標，公尺）：寬 96、由岸邊外 24 到後線 60 */
export const YARD = { halfW: 48, seaward: 24, landward: 60 } as const;
/** 碼頭面最低標高（公尺，推估） */
const QUAY_TOP_M = 2.2;
const SEARCH_M = 3600;
const MAX_BERTHS = 14;
const PORT_ID = 'kaohsiung_port';

let cache: { layout: unknown; port: WorldLandmark | null; berths: PortBerth[] | null } | null = null;

function state() {
  const layout = getWorldLayout();
  if (!cache || cache.layout !== layout) cache = { layout, port: layout?.landmarks.find((l) => l.id === PORT_ID) ?? null, berths: null };
  return cache;
}

/**
 * 找船席：岸線陸地點，朝某方向 50～90 m 為海、背後 60 m 為平緩陸地。
 * 只取港區南側（北側岸邊是展覽館與流行音樂中心），並避開跑道延伸線兩側 650 m 的障礙物限制範圍（起重機高 74 m）。
 */
export function planBerths(l: { x: number; z: number }): PortBerth[] {
  const airports = getWorldLayout()?.airports ?? [];
  const berths: PortBerth[] = [];
  const dirs = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4);
  const sea = (x: number, z: number) => sampleLandcover(x, z) === LANDCOVER.sea;
  const nearRunway = (x: number, z: number) =>
    airports.some((a) => {
      const h = (a.heading_deg * Math.PI) / 180;
      const along = (x - a.x) * Math.sin(h) - (z - a.z) * Math.cos(h);
      const across = (x - a.x) * Math.cos(h) + (z - a.z) * Math.sin(h);
      return Math.abs(along) < a.length_m / 2 + 3000 && Math.abs(across) < 650;
    });
  for (let r = 0; r <= SEARCH_M && berths.length < MAX_BERTHS; r += 40) {
    const steps = Math.max(1, Math.round((2 * Math.PI * r) / 40));
    for (let s = 0; s < steps && berths.length < MAX_BERTHS; s++) {
      const a = (s / steps) * Math.PI * 2;
      const x = l.x + Math.cos(a) * r;
      const z = l.z + Math.sin(a) * r;
      if (z < l.z - 200 || sea(x, z) || nearRunway(x, z) || isInLandmarkSite(x, z, 120)) continue;
      if (berths.some((p) => Math.hypot(p.x - x, p.z - z) < 96)) continue;
      const h = sampleTerrainHeight(x, z);
      if (h < 0 || h > 6) continue;
      for (const d of dirs) {
        const at = (q: number): [number, number] => [x + Math.sin(d) * q, z - Math.cos(d) * q];
        if (![50, 90].every((q) => sea(...at(q)))) continue;
        const back = [-25, -60].map((q) => (sea(...at(q)) ? Infinity : sampleTerrainHeight(...at(q))));
        if (Math.max(...back) > 7) continue;
        berths.push({ x, z, yaw: -d, top: Math.max(QUAY_TOP_M, h, ...back) + 0.2 });
        break;
      }
    }
  }
  return berths;
}

const touches = (port: WorldLandmark, x: number, z: number, reachM: number) => Math.hypot(x - port.x, z - port.z) <= SEARCH_M + reachM;

/** 港區分塊是否已載入（載入前無法得知船席位置）；(x, z) 周圍 reachM 碰不到港區時一律為 true */
export function portReadyFor(x: number, z: number, reachM = 600): boolean {
  const { port, berths } = state();
  if (!port || berths || !touches(port, x, z, reachM)) return true;
  return tilesReadyAround(port.x, port.z, SEARCH_M + 200);
}

/** 載入港區分塊（建立附近的城市前先等待）；碰不到港區時立即完成 */
export async function loadPortFor(x: number, z: number, reachM: number): Promise<void> {
  const { port } = state();
  if (port && !portReadyFor(x, z, reachM)) await loadTilesAround(port.x, port.z, SEARCH_M + 200);
}

/** 高雄港的船席；分塊尚未載入時為空陣列 */
export function portBerths(): readonly PortBerth[] {
  const s = state();
  if (!s.port) return [];
  if (!s.berths) {
    if (!tilesReadyAround(s.port.x, s.port.z, SEARCH_M + 200)) return [];
    s.berths = planBerths(s.port);
  }
  return s.berths;
}

/** 是否在碼頭場地內（含 margin 外擴）：房屋、樹木、道路不放置 */
export function isInPortYard(x: number, z: number, margin = 0): boolean {
  const { port } = state();
  if (!port || Math.hypot(x - port.x, z - port.z) > SEARCH_M + 150) return false;
  return portBerths().some((b) => {
    const dx = x - b.x;
    const dz = z - b.z;
    // 與 three 的 Y 軸旋轉一致：本地 = 反向旋轉 yaw
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    const lx = c * dx - s * dz;
    const lz = s * dx + c * dz;
    return Math.abs(lx) <= YARD.halfW + margin && lz >= -YARD.seaward - margin && lz <= YARD.landward + margin;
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
