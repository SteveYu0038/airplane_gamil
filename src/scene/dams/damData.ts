import { getWorldBaseUrl } from '../../sim/terrainData';

/**
 * 水庫大壩與攔河堰的資料（public/world/dams_v01.json，由 tools/world/build_dams_v01.py 產生）。
 * 壩址取自 OpenStreetMap，型式與壩高取自水利署統計；壩頂高、坡比與閘門配置為推估值，不是實測。
 * 約定：沿壩軸前進時，上游在左側。
 */
export const DAM_FILE = 'dams_v01.json';

/** 溢洪道陡槽：[x, z, 槽底高度] 由上游往下游 */
export interface DamChute {
  path: ReadonlyArray<readonly [number, number, number]>;
  width: number;
  gates: number;
  /** 堰頂高度（m） */
  sill: number;
  /** 迷宮堰（折線形堰頂） */
  labyrinth?: boolean;
}

export interface DamSpec {
  id: string;
  name: string;
  /** earth 土石壩、arch 拱壩、gravity 重力壩、barrage 攔河堰、rubber 橡皮壩、chute 只有溢洪道 */
  kind: 'earth' | 'arch' | 'gravity' | 'barrage' | 'rubber' | 'chute';
  /** 上游水位（m） */
  level: number;
  topW: number;
  /** 壩軸 [x, z]；沿前進方向時上游在左側 */
  axis?: ReadonlyArray<readonly [number, number]>;
  /** 壩頂或橋面高度（m） */
  crest?: number;
  /** 上、下游坡（水平：垂直） */
  up?: number;
  down?: number;
  /** 各軸點的壩底高度（m） */
  foot?: readonly number[];
  /** 攔河堰下游水位附近的河床高度（m） */
  tail?: number;
  gates?: number;
  thick?: number;
  chute?: DamChute;
}

/** 低堰：[堰頂高度, 堰腳高度, x0, z0, x1, z1, …]；上游同樣在前進方向的左側 */
export type WeirSpec = readonly number[];

export interface DamSet {
  dams: DamSpec[];
  weirs: WeirSpec[];
}

/** 壩頂可通行範圍：土石壩的下游側多一條草肩（與 damMesh.ts 一致） */
export const EARTH_SHOULDER_M = 3;
/** 判斷是否在壩頂時，兩側多算的寬度（m）：路面比壩頂稍寬時邊緣仍落在壩頂高度 */
const EDGE_M = 1;

/** 點到壩軸的位置：沿軸距離、離軸距離（下游為正）與是否超出兩端 */
export function projectToAxis(axis: ReadonlyArray<readonly number[]>, x: number, z: number): { along: number; off: number; outside: number } {
  let best = { along: 0, off: 0, outside: 0 };
  let min = Infinity;
  let start = 0;
  for (let i = 1; i < axis.length; i++) {
    const [ax, az] = axis[i - 1];
    const [dx, dz] = [axis[i][0] - ax, axis[i][1] - az];
    const len = Math.hypot(dx, dz) || 1;
    const t = ((x - ax) * dx + (z - az) * dz) / len;
    const k = Math.max(0, Math.min(len, t));
    const side = (-(x - ax) * dz + (z - az) * dx) / len;
    const dist = Math.hypot(side, t - k);
    if (dist < min) {
      min = dist;
      const over = (i === 1 && t < 0) || (i === axis.length - 1 && t > len);
      best = { along: start + k, off: over ? side : Math.sign(side || 1) * dist, outside: over ? Math.abs(t - k) : 0 };
    }
    start += len;
  }
  return best;
}

const CELL_M = 64;
/** 混凝土壩壩趾以外不長樹的範圍（m）：消能池 */
const APRON_M = 30;
interface Entry {
  dam: DamSpec;
  /** 壩軸，或溢洪道的槽中線 */
  axis: ReadonlyArray<readonly number[]>;
  /** 壩體（含坡面）離軸的範圍（m） */
  up: number;
  down: number;
  /** 是否有可通行的壩頂 */
  top: boolean;
}

/** 壩體的平面範圍索引：道路取壩頂高度、樹木與房屋避讓 */
export class DamIndex {
  private readonly cells = new Map<number, Entry[]>();

  constructor(set: DamSet) {
    for (const dam of set.dams) {
      if (dam.chute) this.add({ dam, axis: dam.chute.path, up: dam.chute.width / 2 + 3, down: dam.chute.width / 2 + 3, top: false });
      if (!dam.axis) continue;
      const deep = Math.max(...(dam.foot ?? [dam.tail ?? dam.level]).map((f) => (dam.crest ?? dam.level) - f));
      const down = dam.kind === 'earth' ? dam.topW / 2 + EARTH_SHOULDER_M + (dam.down ?? 1.3) * deep : dam.kind === 'barrage' || dam.kind === 'rubber' ? 18 : dam.topW / 2 + (dam.down ?? 0.2) * deep + APRON_M;
      this.add({ dam, axis: dam.axis, up: dam.topW / 2 + (dam.kind === 'earth' ? 20 : 4), down, top: true });
    }
  }

  private add(e: Entry): void {
    const keys = new Set<number>();
    const r = Math.max(e.up, e.down) + CELL_M;
    for (let i = 1; i < e.axis.length; i++) {
      const [[ax, az], [bx, bz]] = [e.axis[i - 1], e.axis[i]];
      for (let gx = Math.floor((Math.min(ax, bx) - r) / CELL_M); gx <= Math.floor((Math.max(ax, bx) + r) / CELL_M); gx++) {
        for (let gz = Math.floor((Math.min(az, bz) - r) / CELL_M); gz <= Math.floor((Math.max(az, bz) + r) / CELL_M); gz++) keys.add(gx * 8192 + gz);
      }
    }
    for (const k of keys) {
      const list = this.cells.get(k);
      if (list) list.push(e);
      else this.cells.set(k, [e]);
    }
  }

  private at(x: number, z: number): Entry[] | undefined {
    return this.cells.get(Math.floor(x / CELL_M) * 8192 + Math.floor(z / CELL_M));
  }

  /** 壩頂高度；不在壩頂上時為 -Infinity */
  topAt(x: number, z: number): number {
    const near = this.at(x, z);
    if (!near) return -Infinity;
    for (const { dam, top } of near) {
      if (!top || dam.kind === 'rubber' || dam.crest === undefined) continue;
      const p = projectToAxis(dam.axis!, x, z);
      const h = dam.topW / 2 + EDGE_M;
      if (p.outside === 0 && p.off > -h && p.off < h + (dam.kind === 'earth' ? EARTH_SHOULDER_M : 0)) return dam.crest;
    }
    return -Infinity;
  }

  /** 是否在壩體（含上下游坡面）範圍內 */
  covers(x: number, z: number): boolean {
    return (
      this.at(x, z)?.some((e) => {
        const p = projectToAxis(e.axis, x, z);
        return p.outside < 3 && p.off > -e.up && p.off < e.down;
      }) ?? false
    );
  }
}

let index: DamIndex | null = null;
let promise: Promise<DamSet | null> | null = null;
let promiseBase: string | null = null;

/** 登記壩體資料；測試也可直接注入 */
export function setDamData(set: DamSet | null): void {
  index = set ? new DamIndex(set) : null;
}

/** 壩頂高度；不在壩頂上或資料尚未載入時為 -Infinity */
export const damTopAt = (x: number, z: number): number => (index ? index.topAt(x, z) : -Infinity);

/** 是否在壩體範圍內（資料尚未載入時為 false） */
export const isOnDam = (x: number, z: number): boolean => index?.covers(x, z) ?? false;

/** 下載壩體資料（道路系統與水壩系統共用一次下載）；失敗時為 null */
export function loadDams(): Promise<DamSet | null> {
  const base = getWorldBaseUrl();
  if (base === null) return Promise.resolve(null);
  if (!promise || promiseBase !== base) {
    promiseBase = base;
    promise = fetch(`${base}${DAM_FILE}`)
      .then((r) => (r.ok ? (r.json() as Promise<DamSet>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((set) => {
        setDamData(set);
        return set;
      })
      .catch((e) => {
        promise = null;
        console.warn('水壩資料下載失敗，不顯示水壩', e);
        return null;
      });
  }
  return promise;
}
