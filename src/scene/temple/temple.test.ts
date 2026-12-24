// 廟宇與教堂（第六輪補修二十九）：資料位置與避讓、各類建物的網格、部位與材質對應、樹木
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getAirportBlendFactor, isAirfieldGround, isInLandmarkSite, sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { FACILITY_DIR, parseFacilities } from '../facility/facilityData';
import { FacilityIndex } from '../facility/facilityIndex';
import type { YardItem } from '../harbor/yardData';
import { createYardSink, type YardSink } from '../harbor/yardMesh';
import type { RoadManifest } from '../roads/roadData';
import { KIND_STYLE, parseRoadTile } from '../roads/roadTiles';
import type { TileManifest } from '../tiles/tileFeed';
import { TEMPLE_DIR, TempleKind, parseTemples } from './templeData';
import { createTempleMaterial } from './templeMaterial';
import { baysOf, emitTemple } from './templeMesh';
import { TemplePart } from './templeParts';
import { isBigTemple, templeTrees } from './templeSystem';

const DIR = `public/world/${TEMPLE_DIR}`;
const manifest = JSON.parse(readFileSync(`${DIR}manifest.json`, 'utf8')) as TileManifest;
const bytes = (path: string): ArrayBuffer => {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const tiles = manifest.tiles.map(([ix, iz]) => ({ ix, iz, items: parseTemples(bytes(`${DIR}t_${ix}_${iz}.bin`)) }));
const items = tiles.flatMap((t) => t.items);
const isYard = (it: YardItem) => it.kind >= TempleKind.plaza;
const halls = items.filter((it) => !isYard(it));
const base: YardItem = { kind: TempleKind.great, x: 0, z: 0, y: 5, w: 26, d: 34, h: 16, angle: 0.4, seed: 0.3, low: 0.4, ring: null };

/** 逐一檢查三角形是否朝外、座標是否有效 */
function check(s: YardSink, name: string): void {
  const index = [...s.index, ...s.fine];
  assert.ok(index.length > 0 && s.pos.every(Number.isFinite) && s.normal.every(Number.isFinite), name);
  assert.equal(s.info.length / 4, s.pos.length / 3);
  assert.equal(s.dim.length / 2, s.pos.length / 3);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index[t + k] * 3);
    const u = [0, 1, 2].map((k) => s.pos[b + k] - s.pos[a + k]);
    const v = [0, 1, 2].map((k) => s.pos[c + k] - s.pos[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const d = n[0] * s.normal[a] + n[1] * s.normal[a + 1] + n[2] * s.normal[a + 2];
    assert.ok(d > -1e-3 * Math.max(1, Math.hypot(...n)), `${name} 部位 ${s.info[(a / 3) * 4]} 的三角形朝內（${d.toFixed(3)}）`);
  }
}

test('廟宇資料：各類齊全、尺寸合理，每筆都在所屬分塊內', () => {
  const count = (k: number) => items.filter((it) => it.kind === k).length;
  for (const [name, min] of [['shrine', 1400], ['small', 1600], ['medium', 1300], ['great', 500], ['tiered', 350], ['zen', 330], ['zenBlock', 100], ['clan', 100], ['pagoda', 20], ['annex', 80], ['church', 480], ['chapelBlock', 70], ['mosque', 5], ['plaza', 3300], ['furnace', 2600], ['gate', 180], ['stage', 180], ['tree', 1000]] as const) {
    assert.ok(count(TempleKind[name]) >= min, `${name} ${count(TempleKind[name])}`);
  }
  const known = new Set<number>(Object.values(TempleKind));
  for (const t of tiles) {
    for (const it of t.items) {
      assert.ok(known.has(it.kind), `種類 ${it.kind}`);
      assert.equal(Math.floor(it.x / manifest.tileM), t.ix);
      assert.equal(Math.floor(it.z / manifest.tileM), t.iz);
    }
  }
  for (const it of halls) {
    const at = `種類 ${it.kind}（${it.x.toFixed(0)}, ${it.z.toFixed(0)}）${it.w}×${it.d}×${it.h}`;
    assert.ok(it.w >= 1.4 && it.d >= 1.4 && it.w < 100 && it.d < 100, at);
    assert.ok(it.h >= 2.5 && it.h < 56, at);
    assert.ok((it.low ?? 0) <= 12.1, `${at} 占地高差 ${it.low}`);
    // 住宅大樓曾因建案名稱被當成樓閣式廟宇
    if (it.kind === TempleKind.tiered) assert.ok(it.h < 39, at);
    if (it.kind === TempleKind.church) assert.ok(it.w <= it.d * 1.2 + 0.1, `${at} 教堂的門應在山牆面`);
  }
});

test('廟宇不在機場、地標場地與海上，也不壓在大型建物上', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    let sea = 0;
    for (const it of items) {
      const at = `種類 ${it.kind}（${it.x.toFixed(0)}, ${it.z.toFixed(0)}）`;
      assert.ok(!isAirfieldGround(it.x, it.z) && getAirportBlendFactor(it.x, it.z) > 0.99, `${at} 在機場內`);
      assert.ok(!isInLandmarkSite(it.x, it.z), `${at} 在地標場地內`);
      if (sampleTerrainHeight(it.x, it.z) < 0.2) sea++;
    }
    assert.ok(sea / items.length < 0.01, `落在水面 ${sea}／${items.length}`);
  } finally {
    setWorldDataForTesting(null);
  }
  const index = new FacilityIndex();
  for (const [ix, iz] of (JSON.parse(readFileSync(`public/world/${FACILITY_DIR}manifest.json`, 'utf8')) as TileManifest).tiles) index.add(parseFacilities(bytes(`public/world/${FACILITY_DIR}f_${ix}_${iz}.bin`)).items);
  const hit = halls.filter((it) => index.covers(it.x, it.z, 0));
  assert.equal(hit.length, 0, `與大型建物重疊 ${hit.length}`);
});

test('廟宇與廟埕不壓在道路上', () => {
  const dir = 'public/world/roads/v07';
  const m = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8')) as RoadManifest;
  const index = new FacilityIndex();
  const t = tiles.reduce((a, b) => (b.items.length > a.items.length ? b : a));
  index.add(t.items.filter((it) => it.kind !== TempleKind.tree));
  let [hit, n] = [0, 0];
  for (const key of m.tiles) {
    const [ix, iz] = key.split('_').map(Number);
    const [cx, cz] = [m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m];
    if (Math.floor(cx / manifest.tileM) !== t.ix || Math.floor(cz / manifest.tileM) !== t.iz) continue;
    for (const l of parseRoadTile(bytes(`${dir}/r_${key}.bin`), cx, cz, m.unit_m).lines) {
      if (l.kind >= 20 || l.bridge || !KIND_STYLE[l.kind]) continue;
      for (let i = 2; i < l.pts.length; i += 2) {
        const len = Math.hypot(l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]);
        for (let q = 0; q < len; q += 4, n++) {
          if (index.covers(l.pts[i - 2] + ((l.pts[i] - l.pts[i - 2]) * q) / len, l.pts[i - 1] + ((l.pts[i + 1] - l.pts[i - 1]) * q) / len, 0)) hit++;
        }
      }
    }
  }
  assert.ok(n > 10000, `比對 ${n}`);
  assert.ok(hit / n < 0.0005, `道路中線穿過廟宇 ${hit}／${n}`);
});

test('各類廟宇與教堂：面朝外、頂端與占地符合資料、遠看仍有主要量體', () => {
  const kinds = Object.values(TempleKind).filter((k) => k !== TempleKind.tree);
  const sample = [
    ...items.filter((it, i) => i % 12 === 0 && it.kind !== TempleKind.tree),
    ...kinds.flatMap((kind) => [0.05, 0.35, 0.62, 0.95].flatMap((seed) => [{ ...base, kind, seed }, { ...base, kind, seed, w: 7, d: 8, h: 7 }, { ...base, kind, seed, w: 40, d: 30, h: 24, low: 8 }])),
  ];
  for (const it of sample) {
    const name = `種類 ${it.kind} ${it.w.toFixed(0)}×${it.d.toFixed(0)}×${it.h.toFixed(0)}（${it.seed.toFixed(2)}）`;
    const s = createYardSink();
    emitTemple(s, it, it.x, it.z);
    check(s, name);
    assert.ok(s.index.length > 0, `${name} 遠看時消失`);
    let [top, low, reach] = [-Infinity, Infinity, 0];
    for (let i = 0; i < s.pos.length; i += 3) {
      top = Math.max(top, s.pos[i + 1]);
      low = Math.min(low, s.pos[i + 1]);
      reach = Math.max(reach, Math.hypot(s.pos[i], s.pos[i + 2]));
    }
    assert.ok(reach < Math.hypot(it.w, it.d) / 2 + 7, `${name} 超出占地 ${reach.toFixed(1)}`);
    if (it.kind === TempleKind.plaza) continue;
    assert.ok(top > it.y + it.h * 0.7 && top < it.y + it.h * 1.75 + 6, `${name} 頂端高出地面 ${(top - it.y).toFixed(1)}`);
    assert.ok(low <= it.y - (it.low ?? 0), `${name} 低側懸空`);
  }
});

test('面數：單座廟宇與最密的範圍都在上限內', () => {
  const cells = new Map<string, number>();
  let most = 0;
  for (const it of items) {
    if (it.kind === TempleKind.tree) continue;
    const s = createYardSink();
    emitTemple(s, it, it.x, it.z);
    most = Math.max(most, (s.index.length + s.fine.length) / 3);
    const k = `${Math.floor(it.x / 2000)}_${Math.floor(it.z / 2000)}`;
    cells.set(k, (cells.get(k) ?? 0) + (isBigTemple(it) ? s.index.length / 3 : 0));
  }
  assert.ok(most < 4500, `單座 ${most} 面`);
  let worst = 0;
  for (const k of cells.keys()) {
    const [ix, iz] = k.split('_').map(Number);
    let n = 0;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) n += cells.get(`${ix + a}_${iz + b}`) ?? 0;
    worst = Math.max(worst, n);
  }
  assert.ok(worst < 200_000, `14 km 見方內大型廟宇 ${worst} 面`);
});

test('部位代碼不重複，著色器都有對應的外觀', () => {
  const src = readFileSync('src/scene/temple/templeMaterial.ts', 'utf8');
  assert.equal(new Set(Object.values(TemplePart)).size, Object.values(TemplePart).length);
  // canopy 為最後的其他分支
  for (const k of Object.keys(TemplePart)) if (k !== 'canopy') assert.ok(new RegExp(`is\\([^)]*P\\.${k}\\b`).test(src), k);
  const mat = createTempleMaterial();
  assert.ok(!mat.polygonOffset);
  assert.ok(!src.includes('float street = '), '道路夜景測試以此字串找片段');
  mat.dispose();
});

test('開間為奇數；廟旁大樹交給植被系統', () => {
  for (let w = 4; w < 50; w += 0.7) assert.equal(baysOf(w) % 2, 1);
  const trees = templeTrees(items);
  assert.equal(trees.length, items.filter((it) => it.kind === TempleKind.tree).length);
  assert.ok(trees.every((t) => t.h >= 6 && t.h <= 16));
});
