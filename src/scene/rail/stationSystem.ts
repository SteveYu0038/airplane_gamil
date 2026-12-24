import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { lineSurface } from '../roads/lineSurface';
import type { BenchPlanner } from '../roads/roadBench';
import { RAIL_BED, isRailway, type RoadLine } from '../roads/roadTiles';
import type { Station, StationSites } from './stationData';
import { createStationMaterial } from './stationMaterial';
import { buildStation, toGeometry, type RailNear, type StationHeights } from './stationMesh';

/**
 * 車站（第六輪補修二十六）：靠近時依畫面上的軌道高度建立月台、雨棚、高架大廳與站房；離開後釋放。
 * 每座車站一個量體網格，420 m 內另加設備與旅客。
 */

const DETAIL_M = 420;
const MARGIN_M = 300;
const RELEASE_M = 900;
const SCAN_S = 0.5;
const REBUILD_S = 4;
/** 月台邊線到軌道中心的最大搜尋距離（m） */
const RAIL_REACH_M = 9;

interface Tile {
  rect: WorldRect;
  lines: readonly RoadLine[];
  bench?: BenchPlanner;
}
interface Built {
  base: THREE.Mesh;
  detail: THREE.Mesh;
}
interface State {
  st: Station;
  built: Built | null;
  dirty: boolean;
  builtAt: number;
}

/** 線、外框與高度函式 */
export interface Track {
  ln: RoadLine;
  box: WorldRect;
  height: (s: number, x: number, z: number) => number;
}

const overlaps = (a: WorldRect, b: WorldRect): boolean => a.maxX >= b.minX && a.minX <= b.maxX && a.maxZ >= b.minZ && a.minZ <= b.maxZ;

export const boxOf = ({ x, z, radius }: Station, pad: number): WorldRect => ({ minX: x - radius - pad, maxX: x + radius + pad, minZ: z - radius - pad, maxZ: z + radius + pad });

/** 範圍內同為高架或同為地面的鐵路線 */
export function tracksIn(lines: readonly RoadLine[], box: WorldRect, elevated: boolean, heightOf: (ln: RoadLine) => Track['height']): Track[] {
  const out: Track[] = [];
  for (const ln of lines) {
    if (!isRailway(ln.kind) || !!ln.bridge !== elevated) continue;
    const b: WorldRect = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let i = 0; i < ln.pts.length; i += 2) {
      b.minX = Math.min(b.minX, ln.pts[i]);
      b.maxX = Math.max(b.maxX, ln.pts[i]);
      b.minZ = Math.min(b.minZ, ln.pts[i + 1]);
      b.maxZ = Math.max(b.maxZ, ln.pts[i + 1]);
    }
    if (overlaps(b, box)) out.push({ ln, box: b, height: heightOf(ln) });
  }
  return out;
}

/** 最近的一條平行軌道（交會的其他路線不算）：雙線取靠近的那一條軌道的中心 */
export function nearestRail(tracks: readonly Track[]): StationHeights['rail'] {
  return (x, z, tx, tz) => {
    let best = RAIL_REACH_M;
    let near: RailNear | null = null;
    for (const { ln, box, height } of tracks) {
      if (x < box.minX - best || x > box.maxX + best || z < box.minZ - best || z > box.maxZ + best) continue;
      const p = ln.pts;
      const off = RAIL_BED[ln.kind].offset;
      let s = 0;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const [dx, dz] = [p[i + 2] - p[i], p[i + 3] - p[i + 1]];
        const l = Math.hypot(dx, dz);
        const from = s;
        s += l;
        if (l < 0.01 || Math.abs(dx * tx + dz * tz) < 0.85 * l) continue;
        const f = Math.max(0, Math.min(1, ((x - p[i]) * dx + (z - p[i + 1]) * dz) / (l * l)));
        const [cx, cz] = [p[i] + dx * f, p[i + 1] + dz * f];
        const side = off ? off * (Math.sign((x - cx) * -dz + (z - cz) * dx) || 1) : 0;
        const [qx, qz] = [cx - (dz / l) * side, cz + (dx / l) * side];
        const d = Math.hypot(x - qx, z - qz);
        if (d < best) [best, near] = [d, { x: qx, y: height(from + l * f, cx, cz), z: qz }];
      }
    }
    return near;
  };
}

export class StationSystem {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  private readonly material = createStationMaterial();
  private states: State[] = [];
  private reach = 0;
  private time = 0;
  private scanTimer = 0;
  private queue: State[] = [];
  private shown = 0;
  private triangles = 0;

  constructor(
    private readonly sites: StationSites,
    private readonly surface: (x: number, z: number) => number
  ) {
    this.group.name = 'Stations';
  }

  setDistance(m: number): void {
    this.reach = m;
    this.group.visible = m > 0;
    this.scanTimer = 0;
    if (m <= 0) for (const s of this.states) this.release(s);
  }

  addTile(key: string, rect: WorldRect, lines: readonly RoadLine[], bench?: BenchPlanner): void {
    this.tiles.set(key, { rect, lines: lines.filter((l) => isRailway(l.kind)), bench });
    this.markDirty(rect);
    this.scanTimer = 0;
  }

  removeTile(key: string): void {
    this.tiles.delete(key);
  }

  /** 地形換細節層級或鄰近分塊載入：重算高度 */
  markDirty(r: WorldRect): void {
    for (const s of this.states) {
      if (s.built && overlaps(r, boxOf(s.st, 0))) s.dirty = true;
    }
  }

  getStats(): { stations: number; triangles: number; pending: number } {
    return { stations: this.shown, triangles: this.triangles, pending: this.reach > 0 && this.sites.waiting ? 1 : this.queue.length };
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    if (this.reach <= 0) return;
    if (this.sites.state === 'idle') void this.sites.ensure();
    if (this.sites.state === 'ready' && !this.states.length) {
      this.states = this.sites.list.map((st) => ({ st, built: null, dirty: false, builtAt: 0 }));
      this.scanTimer = 0;
    }
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = SCAN_S;
      this.scan(cam);
    }
    const t0 = performance.now();
    while (this.queue.length && budgetMs > 0 && performance.now() - t0 < budgetMs) this.build(this.queue.shift()!);
  }

  private tileOf(x: number, z: number): Tile | undefined {
    for (const t of this.tiles.values()) if (x >= t.rect.minX && x < t.rect.maxX && z >= t.rect.minZ && z < t.rect.maxZ) return t;
    return undefined;
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ s: State; d: number }> = [];
    this.shown = 0;
    this.triangles = 0;
    for (const s of this.states) {
      const d = Math.max(0, Math.hypot(s.st.x - cam.x, s.st.z - cam.z) - s.st.radius);
      if (d > this.reach + RELEASE_M) {
        this.release(s);
        continue;
      }
      if (d < this.reach + MARGIN_M && (!s.built || (s.dirty && this.time - s.builtAt > REBUILD_S)) && this.tileOf(s.st.x, s.st.z)) want.push({ s, d });
      if (!s.built) continue;
      const { base, detail } = s.built;
      base.visible = d < this.reach;
      detail.visible = d < Math.min(DETAIL_M, this.reach * 0.4);
      if (!base.visible) continue;
      this.shown++;
      for (const m of [base, detail]) if (m.visible) this.triangles += m.geometry.getAttribute('position').count / 3;
    }
    this.queue = want.sort((a, b) => a.d - b.d).map((w) => w.s);
  }

  private build(s: State): void {
    const { st } = s;
    const box = boxOf(st, RAIL_REACH_M);
    const tracks = [...this.tiles.values()].filter((t) => overlaps(box, t.rect)).flatMap((t) => tracksIn(t.lines, box, st.elevated, (ln) => lineSurface(ln, this.surface, t.bench).height));
    const heights: StationHeights = { rail: nearestRail(tracks), ground: this.surface };
    const data = buildStation(st, heights);
    s.dirty = false;
    s.builtAt = this.time;
    if (!data) return;
    const visible = [s.built?.base.visible ?? false, s.built?.detail.visible ?? false];
    this.release(s);
    const make = (part: 'base' | 'detail', on: boolean): THREE.Mesh => {
      const mesh = new THREE.Mesh(toGeometry(data[part]), this.material);
      mesh.name = `Station_${st.id}_${part}`;
      mesh.position.set(st.x, data.y, st.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = on;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.group.add(mesh);
      return mesh;
    };
    s.built = { base: make('base', visible[0]), detail: make('detail', visible[1]) };
    this.scanTimer = 0;
  }

  private release(s: State): void {
    if (!s.built) return;
    for (const m of [s.built.base, s.built.detail]) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    s.built = null;
  }

  dispose(): void {
    for (const s of this.states) this.release(s);
    this.material.dispose();
    this.group.clear();
  }
}
