import { getWorldBaseUrl } from '../../sim/terrainData';
import { FacilityIndex } from '../facility/facilityIndex';
import type { YardItem } from '../harbor/yardData';
import type { Rect } from '../suburb/rectPlacer';

/**
 * 車站資料（第六輪補修二十六）：月台、高架大廳、站房與天橋的位置，由 tools/world/build_stations_v01.py 產生
 * （月台與站房輪廓為 OpenStreetMap 的衍生，寬度與高度為推估）。
 */

export const STATION_FILE = 'stations_v01.json';

/** h 高鐵、s 台鐵、d 柴油車支線、m 捷運、l 中運量、t 輕軌 */
export type StationType = 'h' | 's' | 'd' | 'm' | 'l' | 't';

export interface Platform {
  /** 兩側都停靠列車（島式） */
  island: boolean;
  /** 每點：軌道側 x, z、另一側 x, z（相對車站原點，m） */
  pts: Float32Array;
}
export interface House {
  height: number;
  /** 輪廓（相對車站原點） */
  ring: Float32Array;
}
export interface Station {
  id: number;
  type: StationType;
  x: number;
  z: number;
  elevated: boolean;
  platforms: Platform[];
  /** 高架大廳：每點左側 x, z、右側 x, z */
  hall: Float32Array | null;
  /** 大廳各點：1 左側可立柱、2 右側可立柱、4 下方有道路 */
  bays: Uint8Array;
  houses: House[];
  /** 天橋經過的月台：x, z, 月台寬 */
  bridge: Float32Array | null;
  /** 天橋處的軌道方向 */
  dir: readonly [number, number];
  /** 外接圓半徑（m） */
  radius: number;
  seed: number;
}

interface RawStation {
  t: StationType;
  x: number;
  z: number;
  e: number;
  p: number[][];
  h?: number[];
  c?: number[];
  b?: number[][];
  f?: number[];
  d?: number[];
}
export interface StationFile {
  version: number;
  stations: RawStation[];
}

const metres = (v: readonly number[]): Float32Array => Float32Array.from(v, (n) => n / 10);

export function parseStations(raw: StationFile): Station[] {
  if (raw.version !== 1) throw new Error(`車站資料版本不符：${raw.version}`);
  return raw.stations.map((r, id) => {
    const platforms = r.p.map(([island, ...v]) => ({ island: island === 1, pts: metres(v) }));
    const hall = r.h ? metres(r.h) : null;
    const houses = (r.b ?? []).map(([h, ...v]) => ({ height: h / 10, ring: metres(v) }));
    let radius = 0;
    for (const list of [...platforms.map((p) => p.pts), ...houses.map((h) => h.ring), ...(hall ? [hall] : [])]) for (let i = 0; i + 1 < list.length; i += 2) radius = Math.max(radius, Math.hypot(list[i], list[i + 1]));
    return {
      id,
      type: r.t,
      x: r.x,
      z: r.z,
      elevated: r.e === 1,
      platforms,
      hall,
      bays: Uint8Array.from(r.c ?? []),
      houses,
      bridge: r.f ? metres(r.f) : null,
      dir: r.d ? [r.d[0] / 1000, r.d[1] / 1000] : [1, 0],
      radius: radius + 6,
      seed: ((id * 0.618034) % 1 + 1) % 1,
    };
  });
}

/** 占地範圍：月台與大廳每段一個矩形，站房為輪廓；供房屋與樹木避讓 */
export function stationFootprints(st: Station): YardItem[] {
  const base = { kind: -1, y: 0, h: 0, seed: 0 };
  const out: YardItem[] = [];
  for (const p of st.hall ? [st.hall] : st.platforms.map((q) => q.pts)) {
    for (let i = 0; i + 7 < p.length; i += 4) {
      const [ax, az, bx, bz] = [(p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2, (p[i + 4] + p[i + 6]) / 2, (p[i + 5] + p[i + 7]) / 2];
      const d = Math.max(Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]), Math.hypot(p[i + 6] - p[i + 4], p[i + 7] - p[i + 5]));
      out.push({ ...base, x: st.x + (ax + bx) / 2, z: st.z + (az + bz) / 2, w: Math.hypot(bx - ax, bz - az), d, angle: Math.atan2(bz - az, bx - ax), ring: null });
    }
  }
  for (const h of st.houses) {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < h.ring.length; i += 2) {
      [x0, x1] = [Math.min(x0, h.ring[i]), Math.max(x1, h.ring[i])];
      [z0, z1] = [Math.min(z0, h.ring[i + 1]), Math.max(z1, h.ring[i + 1])];
    }
    const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
    out.push({ ...base, x: st.x + cx, z: st.z + cz, w: x1 - x0, d: z1 - z0, angle: 0, ring: h.ring.map((v, i) => v - (i % 2 ? cz : cx)) });
  }
  return out;
}

/** 車站位置：下載一次；房屋、樹木與電車線桿配置前查詢 */
export class StationSites {
  list: Station[] = [];
  state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private readonly index = new FacilityIndex();
  private readonly platforms = new FacilityIndex();
  private job: Promise<void> | null = null;

  setStations(list: Station[]): void {
    this.list = list;
    for (const s of list) {
      const items = stationFootprints(s);
      this.index.add(items);
      this.platforms.add(items.filter((i) => !i.ring));
    }
    this.state = 'ready';
  }

  ensure(): Promise<void> {
    return (this.job ??= (async () => {
      this.state = 'loading';
      try {
        const base = getWorldBaseUrl();
        if (!base) throw new Error('沒有世界資料');
        const res = await fetch(base + STATION_FILE);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        this.setStations(parseStations((await res.json()) as StationFile));
      } catch (e) {
        this.state = 'error';
        console.warn('車站資料下載失敗，車站不顯示', e);
      }
    })());
  }

  /** 資料尚未到 */
  get waiting(): boolean {
    return this.state === 'idle' || this.state === 'loading';
  }

  /** null＝資料尚未載入 */
  occupancy(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] | null {
    if (this.state === 'idle') void this.ensure();
    return this.waiting ? null : this.index.rects(minX, minZ, maxX, maxZ);
  }

  covers(x: number, z: number): boolean {
    return this.index.covers(x, z, 3);
  }

  /** 是否在月台或高架大廳內（電車線桿不立在這裡，由雨棚或屋頂懸吊） */
  onPlatform(x: number, z: number): boolean {
    return this.platforms.covers(x, z, 0.3);
  }
}
