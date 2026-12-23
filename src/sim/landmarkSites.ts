/**
 * 地標場地（世界資料 v09 起 landmarks[].model）：模型套件、場地範圍與壓平高度。
 *
 * 地理位置水平縮為 0.5 倍、建物維持 1:1，所以地標佔地比縮小後的街區大；
 * 場地圓內不放城市建築、樹木與道路，並把地形壓平到 pad_m，避免建物被坡地埋住或懸空。
 */
export interface WorldLandmarkModel {
  /** 模型套件（public/models/landmarks_<kit>.glb） */
  kit: string;
  /** 套件內根節點名稱（LM_<代號>，子節點 _LOD0／_LOD1） */
  node: string;
  /** 建物總高（公尺）：越高的地標越遠才隱藏 */
  height_m: number;
  /** 場地圓 [東, 北, 半徑]（公尺，以地標原點起算） */
  clear: ReadonlyArray<readonly [number, number, number]>;
  /** 場地壓平高度（公尺）；省略＝不壓平（橋梁等），模型以 base_m（預設海平面）為基準 */
  pad_m?: number;
  base_m?: number;
  /** 模型旋轉（度，俯視順時針；省略＝0，模型本身已含實際方位） */
  rot_deg?: number;
}

export interface LandmarkSiteSource {
  x: number;
  z: number;
  model?: WorldLandmarkModel;
}

interface Site {
  /** 場地圓：[x, z, 半徑]（世界座標） */
  circles: Array<[number, number, number]>;
  pad: number | undefined;
}

/** 壓平範圍比場地圓多出的寬度：近景地形網格 50 m，外圈頂點也要在平面上 */
export const PAD_MARGIN_M = 45;
/** 壓平範圍外緣到原始地形的過渡寬度 */
export const PAD_BLEND_M = 140;
/**
 * 原始地形是海面時的外擴距離（負值＝往場地圓內縮）與過渡寬度：在水邊快速降回海床，
 * 場地外圍才不會多出一圈淺灘，也不會伸到碼頭線外
 */
const PAD_MARGIN_SEA_M = -20;
const PAD_BLEND_SEA_M = 25;
/** 海面被場地墊高的範圍（離場地圓的距離，m；含一格地形的斜面） */
const PAD_FILL_M = PAD_MARGIN_SEA_M + PAD_BLEND_SEA_M + 30;
const CELL_M = 2048;
const REACH_M = PAD_MARGIN_M + PAD_BLEND_M;

function smooth(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
}

/** 場地空間索引：以 2 km 格查詢，沒有地標的地方只需一次 Map 查詢 */
export class LandmarkSiteIndex {
  private readonly cells = new Map<number, Site[]>();

  constructor(landmarks: readonly LandmarkSiteSource[]) {
    for (const l of landmarks) {
      if (!l.model) continue;
      const site: Site = { circles: l.model.clear.map(([e, n, r]) => [l.x + e, l.z - n, r]), pad: l.model.pad_m };
      const keys = new Set<number>();
      for (const [x, z, r] of site.circles) {
        const q = r + REACH_M;
        for (let i = Math.floor((x - q) / CELL_M); i <= Math.floor((x + q) / CELL_M); i++) {
          for (let j = Math.floor((z - q) / CELL_M); j <= Math.floor((z + q) / CELL_M); j++) keys.add(LandmarkSiteIndex.key(i, j));
        }
      }
      for (const k of keys) {
        const list = this.cells.get(k);
        if (list) list.push(site);
        else this.cells.set(k, [site]);
      }
    }
  }

  private static key(i: number, j: number): number {
    return (i + 4096) * 8192 + (j + 4096);
  }

  private at(x: number, z: number): Site[] | undefined {
    return this.cells.get(LandmarkSiteIndex.key(Math.floor(x / CELL_M), Math.floor(z / CELL_M)));
  }

  private static distance(site: Site, x: number, z: number): number {
    let d = Infinity;
    for (const [cx, cz, r] of site.circles) d = Math.min(d, Math.hypot(x - cx, z - cz) - r);
    return d;
  }

  /** 是否在任一地標場地內（margin 外擴，上限為壓平過渡範圍） */
  contains(x: number, z: number, margin = 0): boolean {
    const sites = this.at(x, z);
    if (!sites) return false;
    const m = Math.min(margin, REACH_M);
    return sites.some((s) => LandmarkSiteIndex.distance(s, x, z) <= m);
  }

  /** 是否在會壓平的場地內、海面被墊高的範圍（沒有 pad 的場地如橋梁不壓平，不算） */
  fillsSea(x: number, z: number): boolean {
    return this.at(x, z)?.some((s) => s.pad !== undefined && LandmarkSiteIndex.distance(s, x, z) <= PAD_FILL_M) ?? false;
  }

  /** 套用場地壓平後的高度 */
  flatten(x: number, z: number, h: number): number {
    const sites = this.at(x, z);
    if (!sites) return h;
    for (const s of sites) {
      if (s.pad === undefined) continue;
      const land = smooth((h + 1.5) / 1.5);
      const margin = PAD_MARGIN_SEA_M + (PAD_MARGIN_M - PAD_MARGIN_SEA_M) * land;
      const blend = PAD_BLEND_SEA_M + (PAD_BLEND_M - PAD_BLEND_SEA_M) * land;
      const f = smooth((LandmarkSiteIndex.distance(s, x, z) - margin) / blend);
      if (f < 1) h = s.pad * (1 - f) + h * f;
    }
    return h;
  }

  /** 矩形範圍附近是否有場地（分塊層級先行排除用） */
  touchesRect(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    for (let i = Math.floor(minX / CELL_M); i <= Math.floor(maxX / CELL_M); i++) {
      for (let j = Math.floor(minZ / CELL_M); j <= Math.floor(maxZ / CELL_M); j++) if (this.cells.has(LandmarkSiteIndex.key(i, j))) return true;
    }
    return false;
  }
}
