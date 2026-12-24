import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { DeckIndex, createSolidSink, deckProfile, emitCulvert, emitDeck, emitPier, lineDistances, splitLine, type SolidSink } from './bridgeMesh';
import { walk, type BenchPlanner, type BenchProfile, type Grade } from './roadBench';
import { KIND_STYLE, RoadKind, type BridgePier, type CulvertWall, type RoadLine, type RoadTile } from './roadTiles';
import { emitPortal, emitWalls, mergePortals, openPortals, portalAt, type Portal } from './roadWalls';

/**
 * 橋梁、高架，以及坡地道路擋土牆與隧道口的串流：每個 10 km 道路分塊再分成 4×4 格，只建立相機附近 distanceM 內的格子，
 * 每格一個網格（鏡頭外整格剔除）。索引與網格建置都分幀執行。
 */

const CELLS = 4;
/** 長橋先切段，每段歸到中點所在的格子 */
const MAX_LINE_M = 900;
/** 擋土牆與隧道口的顯示距離相對於橋梁的比例：高度多在 10 m 內，更遠時只剩約 2 像素 */
const BANK_REACH = 0.6;
const RELEASE_MARGIN_M = 900;
const REBUILD_MIN_INTERVAL_S = 4;

interface Cell {
  rect: WorldRect;
  /** true＝坡地道路的擋土牆與隧道口，顯示距離比橋梁近 */
  bank: boolean;
  lines: RoadLine[];
  piers: BridgePier[];
  walls: CulvertWall[];
  /** 經過這一格的平面道路與鐵路（source 的編號，在坡地上的才有擋土牆），以及一端進隧道的橋梁；各格只建立自己範圍內的部分 */
  roads: number[];
  mesh: THREE.Mesh | null;
  dirty: boolean;
  builtAt: number;
}
interface Tile {
  /** 橋梁、橋梁兩端的平面道路（只用來判斷護欄位置），以及其餘的平面道路與鐵路 */
  source: RoadLine[];
  approaches: ReadonlySet<RoadLine>;
  bench: BenchPlanner;
  /** 已索引的線數 */
  indexed: number;
  decks: DeckIndex;
  cells: Cell[];
  rect: WorldRect;
  skip?: (x: number, z: number) => boolean;
}
interface Job {
  tile: Tile;
  cell: Cell;
  next: number;
  road: number;
  portals: Portal[];
  sink: SolidSink;
}

/** 擋土牆外緣落在其他路面上、高差在此範圍內時不砌牆（m） */
const FLUSH_M = 0.4;

/** 坡地道路的路面折線（每 12 m 一點，附海拔），供橋面索引使用 */
function leveled(line: RoadLine, bench: BenchProfile): RoadLine {
  const n = Math.max(1, Math.ceil(bench.total / 12));
  const pts = new Float32Array((n + 1) * 2);
  const y = new Float32Array(n + 1);
  walk(line.pts, bench.total / n, n, (k, x, z) => {
    pts.set([x, z], k * 2);
    y[k] = bench.level((k * bench.total) / n);
  });
  return { kind: line.kind, bridge: false, pts, y };
}

function deckGrade(line: RoadLine, surface: (x: number, z: number) => number): Grade {
  const d = lineDistances(line.pts);
  return { total: d[d.length - 1], level: deckProfile(line, surface, d), width: () => KIND_STYLE[line.kind]?.widthM ?? 4, inTunnel: () => false };
}

/** v 落在 a～b 之間的第幾格 */
const cellIndex = (v: number, a: number, b: number): number => Math.max(0, Math.min(CELLS - 1, Math.floor(((v - a) / (b - a)) * CELLS)));

const rectDistance = (r: WorldRect, x: number, z: number): number =>
  Math.hypot(Math.max(0, r.minX - x, x - r.maxX), Math.max(0, r.minZ - z, z - r.maxZ));

/** 混凝土：明暗由頂點屬性指定，再加上大面積色差與沿立面往下的水痕 */
function createConcreteMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0, envMapIntensity: 0.5, flatShading: true });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aShade;\nvarying float vShade;\nvarying vec3 vSolidPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShade = aShade;\nvSolidPos = (modelMatrix * vec4(position, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vShade;\nvarying vec3 vSolidPos;\n${DETAIL_NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 p = vSolidPos.xz;
          float fw = max(length(fwidth(vSolidPos)), 1e-3);
          float broad = tdNoise(p / 37.0 + 2.0);
          // 水痕：橫向約 0.7 m 一道，沿高度拉長
          float streak = mix(0.5, tdNoise(vec2((p.x + p.y) / 0.7, vSolidPos.y / 3.5)), tdLod(0.7, fw));
          diffuseColor.rgb = mix(vec3(0.300, 0.292, 0.270), vec3(0.375, 0.366, 0.340), broad) * vShade * (0.86 + 0.24 * streak);
        }`
      );
  };
  mat.customProgramCacheKey = () => 'bridge-concrete-r6';
  return mat;
}

export class BridgeSystem {
  readonly group = new THREE.Group();
  private readonly material = createConcreteMaterial();
  private readonly tiles = new Map<string, Tile>();
  private distanceM = 0;
  private job: Job | null = null;
  private time = 0;
  private scanTimer = 0;
  private queue: Array<{ tile: Tile; cell: Cell }> = [];

  constructor(private readonly surface: (x: number, z: number) => number) {
    this.group.name = 'Bridges';
  }

  setDistance(m: number): void {
    this.distanceM = m;
    this.scanTimer = 0;
  }

  addTile(key: string, rect: WorldRect, data: RoadTile, approaches: readonly RoadLine[], bench: BenchPlanner, skip?: (x: number, z: number) => boolean): void {
    const sx = (rect.maxX - rect.minX) / CELLS;
    const sz = (rect.maxZ - rect.minZ) / CELLS;
    const cells: Cell[] = [];
    const banks: Cell[] = [];
    for (let iz = 0; iz < CELLS; iz++) {
      for (let ix = 0; ix < CELLS; ix++) {
        const minX = rect.minX + ix * sx;
        const minZ = rect.minZ + iz * sz;
        const cell = (bank: boolean): Cell => ({ rect: { minX, maxX: minX + sx, minZ, maxZ: minZ + sz }, bank, lines: [], piers: [], walls: [], roads: [], mesh: null, dirty: false, builtAt: -1e9 });
        cells.push(cell(false));
        banks.push(cell(true));
      }
    }
    cells.push(...banks);
    const near = new Set(approaches);
    const plain = data.lines.filter((l) => !l.bridge && !l.airfield && l.kind < RoadKind.river && !near.has(l));
    const tile: Tile = { source: [...data.lines.filter((l) => l.bridge), ...approaches, ...plain], approaches: near, bench, indexed: 0, decks: new DeckIndex(), cells, rect, skip };
    for (const p of data.piers) this.cellOf(tile, p.x, p.z).piers.push(p);
    for (const w of data.walls ?? []) this.cellOf(tile, w[0], w[1]).walls.push(w);
    this.tiles.set(key, tile);
  }

  removeTile(key: string): void {
    const t = this.tiles.get(key);
    if (!t) return;
    for (const c of t.cells) this.release(c);
    if (this.job?.tile === t) this.job = null;
    this.queue = this.queue.filter((q) => q.tile !== t);
    this.tiles.delete(key);
  }

  /** 地形換細節層級：接地處的高度要重算 */
  markDirty(r: WorldRect): void {
    for (const t of this.tiles.values()) {
      for (const c of t.cells) {
        if (r.maxX < c.rect.minX || r.minX > c.rect.maxX || r.maxZ < c.rect.minZ || r.minZ > c.rect.maxZ) continue;
        if (c.builtAt >= 0) c.dirty = true;
      }
    }
  }

  /** 分塊的橋面索引是否已完成（樹木要避開橋面） */
  isIndexed(key: string): boolean {
    const t = this.tiles.get(key);
    return !t || t.indexed >= t.source.length;
  }

  /** (x, z) 是否在橋面下方或旁邊 4 m 內（樹冠半徑） */
  covers(key: string, x: number, z: number): boolean {
    return this.tiles.get(key)?.decks.hit(x, z, 4) ?? false;
  }

  getStats(): { cells: number; pending: number; triangles: number } {
    let cells = 0;
    let triangles = 0;
    let pending = this.queue.length + (this.job ? 1 : 0);
    for (const t of this.tiles.values()) {
      if (t.indexed < t.source.length && this.distanceM > 0) pending++;
      for (const c of t.cells) {
        if (!c.mesh) continue;
        cells++;
        triangles += c.mesh.geometry.index!.count / 3;
      }
    }
    return { cells, pending, triangles };
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    this.scanTimer -= dt;
    const t0 = performance.now();
    const late = () => performance.now() - t0 > budgetMs;
    // 由近而遠逐塊索引，每完成一塊就先建立它的網格：附近的橋梁不必等遠處的分塊
    const waiting = this.unindexed(cam);
    for (;;) {
      if (this.scanTimer <= 0) {
        this.scanTimer = 0.5;
        this.scan(cam);
      }
      if (!this.buildCells(t0, budgetMs) || late()) return;
      const t = waiting.shift();
      if (!t || !this.indexTile(t, late)) return;
      this.scanTimer = 0;
    }
  }

  /** 建立排隊中的網格；全部完成回傳 true */
  private buildCells(t0: number, budgetMs: number): boolean {
    while (this.job || this.queue.length) {
      if (performance.now() - t0 > budgetMs) return false;
      this.job ??= { ...this.queue.shift()!, next: 0, road: 0, portals: [], sink: createSolidSink() };
      if (!this.step(this.job, t0, budgetMs)) return false;
      this.finish(this.job);
      this.job = null;
    }
    return true;
  }

  /** 索引一個分塊；引道與橋面都沿線取樣地面高度，長短差很多，因此每條線都檢查時間預算。全部完成回傳 true */
  private indexTile(t: Tile, late: () => boolean): boolean {
    while (t.indexed < t.source.length) {
      const id = t.indexed++;
      const line = t.source[id];
      const bench = t.bench.of(line);
      if (bench) t.decks.add(leveled(line, bench), id);
      else if (line.bridge || t.approaches.has(line)) t.decks.add(line, id, this.surface);
      if (!line.airfield && !line.great && (!line.bridge || line.open)) {
        for (const c of this.cellsAlong(t, line)) c.roads.push(id);
      }
      for (const part of line.bridge && !line.great ? splitLine(line, MAX_LINE_M) : []) {
        const n = part.y!.length;
        const m = Math.floor(n / 2);
        const x = n > 2 ? part.pts[m * 2] : (part.pts[0] + part.pts[2]) / 2;
        const z = n > 2 ? part.pts[m * 2 + 1] : (part.pts[1] + part.pts[3]) / 2;
        this.cellOf(t, x, z).lines.push(part);
      }
      if (late() && t.indexed < t.source.length) return false;
    }
    return true;
  }

  private unindexed(cam: THREE.Vector3): Tile[] {
    const list = [...this.tiles.values()].filter((t) => t.indexed < t.source.length);
    return list.length > 1 ? list.sort((a, b) => rectDistance(a.rect, cam.x, cam.z) - rectDistance(b.rect, cam.x, cam.z)) : list;
  }

  private cellOf(t: Tile, x: number, z: number, bank = false): Cell {
    return t.cells[(bank ? CELLS * CELLS : 0) + cellIndex(z, t.rect.minZ, t.rect.maxZ) * CELLS + cellIndex(x, t.rect.minX, t.rect.maxX)];
  }

  /** 道路可能經過的擋土牆格（依每一段的外框，寧可多不可少） */
  private cellsAlong(t: Tile, { pts }: RoadLine): Set<Cell> {
    const out = new Set<Cell>();
    const { minX, maxX, minZ, maxZ } = t.rect;
    for (let i = 2; i < pts.length; i += 2) {
      const [x0, x1] = [Math.min(pts[i - 2], pts[i]), Math.max(pts[i - 2], pts[i])];
      const [z0, z1] = [Math.min(pts[i - 1], pts[i + 1]), Math.max(pts[i - 1], pts[i + 1])];
      for (let iz = cellIndex(z0, minZ, maxZ); iz <= cellIndex(z1, minZ, maxZ); iz++) {
        for (let ix = cellIndex(x0, minX, maxX); ix <= cellIndex(x1, minX, maxX); ix++) out.add(t.cells[(CELLS + iz) * CELLS + ix]);
      }
    }
    return out;
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ tile: Tile; cell: Cell; d: number }> = [];
    for (const tile of this.tiles.values()) {
      if (tile.indexed < tile.source.length) continue;
      for (const cell of tile.cells) {
        if (!cell.lines.length && !cell.piers.length && !cell.walls.length && !cell.roads.length) continue;
        const d = Math.hypot(rectDistance(cell.rect, cam.x, cam.z), Math.max(0, cam.y - 1500));
        const reach = this.distanceM * (cell.bank ? BANK_REACH : 1);
        if (d > reach + (cell.builtAt >= 0 ? RELEASE_MARGIN_M : 0) || reach <= 0) {
          this.release(cell);
          continue;
        }
        if (this.job?.cell === cell) continue;
        if (cell.builtAt < 0 || (cell.dirty && this.time - cell.builtAt > REBUILD_MIN_INTERVAL_S)) want.push({ tile, cell, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want;
  }

  private step(job: Job, t0: number, budgetMs: number): boolean {
    const { cell, tile, sink } = job;
    while (job.next < cell.lines.length) {
      const line = cell.lines[job.next++];
      const d = lineDistances(line.pts);
      emitDeck(sink, line, -1, deckProfile(line, this.surface, d), tile.decks, line.airfield ? undefined : tile.skip, d);
      if ((job.next & 7) === 0 && performance.now() - t0 > budgetMs) return false;
    }
    const mine = (x: number, z: number) => this.cellOf(tile, x, z, true) === cell;
    while (job.road < cell.roads.length) {
      const id = cell.roads[job.road++];
      const line = tile.source[id];
      const bench = tile.bench.of(line);
      if (bench) emitWalls(sink, line, bench, this.surface, (x, z, y) => tile.decks.hit(x, z, 0.5, id, y, 5), tile.skip, mine, (x, z, y) => tile.decks.hit(x, z, -0.1, id, y, FLUSH_M));
      if (bench) this.portals(job.portals, tile, line, bench, bench.tunnels, mine);
      else if (line.bridge) this.portals(job.portals, tile, line, deckGrade(line, this.surface), [], mine);
      if ((bench || (job.road & 31) === 0) && performance.now() - t0 > budgetMs) return false;
    }
    for (const p of cell.piers) if (p.airfield || !tile.skip?.(p.x, p.z)) emitPier(sink, p, this.surface(p.x, p.z));
    for (const p of mergePortals(job.portals)) emitPortal(sink, p, this.surface);
    for (const w of cell.walls) emitCulvert(sink, w, this.surface);
    return true;
  }

  /** 隧道口：過陡而改走隧道的路段兩端，以及資料切除隧道後留下的斷頭 */
  private portals(out: Portal[], tile: Tile, line: RoadLine, grade: Grade, tunnels: ReadonlyArray<readonly [number, number]>, mine: (x: number, z: number) => boolean): void {
    const last = line.pts.length - 2;
    const at: Array<[number, boolean]> = [];
    for (const [a, b] of tunnels) {
      if (a > 0) at.push([a, true]);
      if (b < grade.total) at.push([b, false]);
    }
    // 分塊邊界上的端點接到隔壁分塊，不是洞口
    const { minX, maxX, minZ, maxZ } = tile.rect;
    const onEdge = (i: number) => Math.min(line.pts[i] - minX, maxX - line.pts[i], line.pts[i + 1] - minZ, maxZ - line.pts[i + 1]) < 1;
    for (const [s, entering] of openPortals(line, grade, this.surface)) if (!onEdge(entering ? last : 0)) at.push([s, entering]);
    if (!at.length || tile.skip?.(line.pts[0], line.pts[1]) || tile.skip?.(line.pts[last], line.pts[last + 1])) return;
    for (const [s, entering] of at) {
      const p = portalAt(line, grade, s, entering);
      if (p && mine(p.x, p.z)) out.push(p);
    }
  }

  private finish({ cell, sink }: Job): void {
    this.release(cell);
    cell.dirty = false;
    cell.builtAt = this.time;
    if (!sink.index.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(sink.pos, 3));
    g.setAttribute('aShade', new THREE.Uint8BufferAttribute(sink.shade.map((v) => Math.round(v * 255)), 1, true));
    g.setIndex(sink.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(sink.index, 1) : new THREE.Uint16BufferAttribute(sink.index, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.name = cell.bank ? 'RoadBankCell' : 'BridgeCell';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.noFarShadow = true;
    cell.mesh = mesh;
    this.group.add(mesh);
  }

  private release(cell: Cell): void {
    cell.builtAt = -1e9;
    if (!cell.mesh) return;
    this.group.remove(cell.mesh);
    cell.mesh.geometry.dispose();
    cell.mesh = null;
  }

  dispose(): void {
    for (const k of [...this.tiles.keys()]) this.removeTile(k);
    this.material.dispose();
  }
}
