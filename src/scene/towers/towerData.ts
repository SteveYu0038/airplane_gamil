import { getWorldBaseUrl } from '../../sim/terrainData';
import type { YardItem } from '../harbor/yardData';

/**
 * 高塔、纜車、雲霄飛車與摩天輪的資料（第六輪補修三十一），由 tools/world/build_towers_v01.py 產生。
 * 位置與路線為 OpenStreetMap 的衍生；高度、塔柱位置與軌道起伏為推估，摩天輪尺寸依公開資料。
 */
export const TOWER_FILE = 'towers_v01.json';

/** 種類：110–117 與建置腳本一致，其後由路線資料展開 */
export const TowerKind = {
  lattice: 110, guyed: 111, mono: 112, radar: 113, water: 114, silo: 115, lookout: 116, stack: 117,
  /** 纜車塔柱、車站、兩塔之間的淨空、雲霄飛車、摩天輪支架 */
  pylon: 118, halt: 119, span: 120, coaster: 121, wheel: 122,
} as const;

/** 旗標：設在屋頂上；纜車路線的端點 */
export const TowerFlag = { roof: 1, end: 2 } as const;

export interface TowerItem extends YardItem {
  flags: number;
  low: number;
  /** 拉索塔三處錨座的地面高度 */
  anchors: readonly number[] | null;
  /** 雲霄飛車：所屬的軌道 */
  coaster: CoasterPath | null;
  /** 摩天輪 */
  wheel: Wheel | null;
}

export interface RopeNode {
  x: number;
  z: number;
  /** 地面高度 */
  y: number;
  /** 鋼索離地高度 */
  h: number;
  halt: boolean;
}

export interface Rope {
  /** 兩車連動的大型纜車；否則為循環式 */
  jig: boolean;
  nodes: RopeNode[];
}

/** 封閉軌道：每點 x、軌道高度、z、地面高度 */
export type CoasterPath = ReadonlyArray<readonly [number, number, number, number]>;

export interface Wheel {
  x: number;
  z: number;
  /** 支架底部、輪心的高度與半徑 */
  y: number;
  hub: number;
  r: number;
  /** 車廂數 */
  n: number;
  a: number;
  style: number;
}

export interface TowerSet {
  /** 建物與構造物 */
  items: TowerItem[];
  /** 房屋與樹木要避讓、但不繪製的範圍 */
  pads: TowerItem[];
  ropes: Rope[];
  coasters: CoasterPath[];
  wheels: Wheel[];
}

/** 拉索塔錨座離塔的距離（塔高的倍數） */
export const GUY_REACH = 0.34;
/** 纜車兩條鋼索的間距（m）與走廊兩側的淨空 */
export const ROPE_GAUGE_M = 5.2;
const CORRIDOR_M = ROPE_GAUGE_M + 5;
/** 摩天輪支架的跨距：腳座離輪心正下方的距離（輪心高度的倍數） */
export const LEG_SPREAD = 0.36;
/** 塔腳四周空地的寬度（兩側合計，m） */
const CLEARING_M: Record<number, number> = { [TowerKind.radar]: 26, [TowerKind.lookout]: 14, [TowerKind.lattice]: 9, [TowerKind.guyed]: 14, [TowerKind.mono]: 6 };
/** 摩天輪正下方淨空的長度（半徑的倍數）：此範圍外的輪圈已高於 25 公尺 */
const WHEEL_CLEAR = 1.7;
/** 車站的長與寬（m） */
export const HALT_M = { l: 21, w: 11.5 } as const;

/** 拉索塔的三處錨座（世界座標） */
export function guyAnchors(it: TowerItem): Array<readonly [number, number, number]> {
  return (it.anchors ?? []).map((y, k) => {
    const t = it.angle + (k * Math.PI * 2) / 3;
    return [it.x + Math.cos(t) * GUY_REACH * it.h, y, it.z + Math.sin(t) * GUY_REACH * it.h];
  });
}

interface RawTowers {
  items: Array<[number, number, number, number, number, number, number, number, number, number, number, number[]?]>;
  ropes: Array<{ jig: number; p: Array<[number, number, number, number, number]> }>;
  coasters: Array<Array<[number, number, number, number]>>;
  wheels: Wheel[];
}

export function parseTowers(raw: RawTowers): TowerSet {
  const make = (kind: number, x: number, z: number, y: number, w: number, d: number, h: number, angle: number, seed: number, rest: Partial<TowerItem> = {}): TowerItem => ({
    kind, x, z, y, w, d, h, angle, seed, low: 0, flags: 0, ring: null, anchors: null, coaster: null, wheel: null, ...rest,
  });
  const items = raw.items.map(([kind, x, z, y, w, d, h, angle, seed, low, flags, anchors]) => make(kind, x, z, y, w, d, h, angle, seed, { low, flags, anchors: anchors ?? null }));
  const pads: TowerItem[] = [];
  // 山頂的雷達站、觀景塔與鐵塔四周有一圈空地，不會被樹冠遮住
  for (const it of items) {
    const free = CLEARING_M[it.kind];
    if (free && !(it.flags & TowerFlag.roof)) pads.push(make(TowerKind.span, it.x, it.z, it.y, it.w + free, it.d + free, 0, it.angle, it.seed));
  }
  const ropes = raw.ropes.map(({ jig, p }): Rope => ({ jig: jig > 0, nodes: p.map(([x, z, y, h, halt]) => ({ x, z, y, h, halt: halt > 0 })) }));
  for (const [n, { nodes }] of ropes.entries()) {
    const seed = ((n * 0.381966 + 0.17) % 1) * 0.99;
    const last = nodes.length - 1;
    nodes.forEach((p, i) => {
      const [a, b] = [nodes[Math.max(0, i - 1)], nodes[Math.min(last, i + 1)]];
      // 端點車站的 +a 朝向路線
      const angle = i === last ? Math.atan2(a.z - p.z, a.x - p.x) : Math.atan2(b.z - a.z, b.x - a.x);
      if (p.halt) items.push(make(TowerKind.halt, p.x, p.z, p.y, HALT_M.l, HALT_M.w, p.h, angle, seed, { flags: i === 0 || i === last ? TowerFlag.end : 0 }));
      else items.push(make(TowerKind.pylon, p.x, p.z, p.y, 2.4, 2.4, p.h, angle, seed));
      if (i === last) return;
      const q = nodes[i + 1];
      pads.push(make(TowerKind.span, (p.x + q.x) / 2, (p.z + q.z) / 2, Math.min(p.y, q.y), Math.hypot(q.x - p.x, q.z - p.z), CORRIDOR_M, 0, Math.atan2(q.z - p.z, q.x - p.x), seed));
    });
  }
  raw.coasters.forEach((path, n) => {
    const at = (k: number) => path.reduce((s, q) => s + q[k], 0) / path.length;
    const [x, z] = [at(0), at(2)];
    const [w, d] = [0, 2].map((k) => (Math.max(...path.map((q) => Math.abs(q[k] - (k ? z : x)))) + 3) * 2);
    items.push(make(TowerKind.coaster, x, z, Math.min(...path.map((q) => q[3])), w, d, Math.max(...path.map((q) => q[1] - q[3])), 0, ((n * 0.27 + 0.1) % 1) * 0.99, { coaster: path }));
  });
  for (const w of raw.wheels) {
    items.push(make(TowerKind.wheel, w.x, w.z, w.y, (w.hub - w.y) * LEG_SPREAD * 2 + 3, 20, w.hub - w.y + w.r, w.a, w.style / 4, { wheel: w }));
    // 輪圈下緣只比支架底部高十餘公尺：正下方不留樓房與大樹
    pads.push(make(TowerKind.span, w.x, w.z, w.y, w.r * WHEEL_CLEAR, 18, 0, w.a, w.style / 4));
  }
  return { items, pads, ropes, coasters: raw.coasters, wheels: raw.wheels };
}

export async function loadTowers(): Promise<TowerSet> {
  const base = getWorldBaseUrl();
  if (base === null) throw new Error('世界資料尚未載入');
  const r = await fetch(`${base}${TOWER_FILE}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return parseTowers((await r.json()) as RawTowers);
}
