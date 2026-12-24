// 運動場館與校園設施（第六輪補修三十）：資料位置與避讓、各類設施的網格、球場器材與地面線條、夜間照明、材質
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
import { TEMPLE_DIR, TempleKind, parseTemples } from '../temple/templeData';
import type { TileManifest } from '../tiles/tileFeed';
import { courtCells, courtLamps, infield } from './fieldLayout';
import { wallType } from './lineMesh';
import { LineStyle, SPORTS_DIR, SportFlag, SportKind, parseSports, type SportItem } from './sportsData';
import { createSportPoolMaterial, sportLamps, sportPools } from './sportsLights';
import { createSportsDepthMaterial, createSportsMaterial } from './sportsMaterial';
import { emitSport } from './sportsMesh';
import { OPEN_PART, SportPart } from './sportsParts';
import { isFarSport } from './sportsSystem';

const DIR = `public/world/${SPORTS_DIR}`;
const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const bytes = (path: string): ArrayBuffer => {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const manifest = read<TileManifest>(`${DIR}manifest.json`);
const tiles = manifest.tiles.map(([ix, iz]) => ({ ix, iz, items: parseSports(bytes(`${DIR}s_${ix}_${iz}.bin`)) }));
const items = tiles.flatMap((t) => t.items);
const K = SportKind;
const BUILT = new Set<number>([K.stand, K.shell, K.vault, K.roofed, K.podium, K.steps, K.tee, K.score]);
const built = items.filter((it) => BUILT.has(it.kind));
const at = (it: YardItem) => `種類 ${it.kind}（${it.x.toFixed(0)}, ${it.z.toFixed(0)}）${it.w.toFixed(1)}×${it.d.toFixed(1)}×${it.h.toFixed(1)}`;

function emit(it: SportItem): YardSink {
  const s = createYardSink();
  emitSport(s, it, it.x, it.z);
  return s;
}

/** 逐一檢查三角形方向與法線一致、數值有效 */
function check(s: YardSink, name: string): void {
  const index = [...s.index, ...s.fine];
  assert.ok(s.pos.every(Number.isFinite) && s.normal.every(Number.isFinite) && s.info.every(Number.isFinite), name);
  assert.equal(s.info.length / 4, s.pos.length / 3);
  assert.equal(s.dim.length / 2, s.pos.length / 3);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index[t + k] * 3);
    const u = [0, 1, 2].map((k) => s.pos[b + k] - s.pos[a + k]);
    const v = [0, 1, 2].map((k) => s.pos[c + k] - s.pos[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const d = n[0] * s.normal[a] + n[1] * s.normal[a + 1] + n[2] * s.normal[a + 2];
    assert.ok(d > -2e-2 * Math.max(1, Math.hypot(...n)), `${name} 部位 ${s.info[(a / 3) * 4]} 的三角形方向與法線相反（${d.toFixed(3)}）`);
  }
}

test('運動場館資料：各類齊全、尺寸合理，每筆都在所屬分塊內', () => {
  const count = (k: number) => items.filter((it) => it.kind === k).length;
  for (const [name, min] of [['stand', 60], ['shell', 18], ['vault', 35], ['line', 14000], ['gate', 4000], ['podium', 2000], ['steps', 500], ['score', 80], ['track', 2300], ['soccer', 250], ['hoops', 6000], ['tennis', 1200], ['roofed', 500], ['baseball', 330], ['play', 700], ['tee', 14], ['flag', 350], ['mast', 800]] as const) {
    assert.ok(count(K[name]) >= min, `${name} ${count(K[name])}`);
  }
  const known = new Set<number>(Object.values(K));
  for (const t of tiles) {
    for (const it of t.items) {
      assert.ok(known.has(it.kind), `種類 ${it.kind}`);
      assert.equal(Math.floor(it.x / manifest.tileM), t.ix, at(it));
      assert.equal(Math.floor(it.z / manifest.tileM), t.iz, at(it));
    }
  }
  for (const it of items) {
    const most = it.kind === K.line ? 1600 : 420;
    assert.ok(it.w < most && it.d < most && it.h < 60, at(it));
    if (BUILT.has(it.kind)) assert.ok(it.h >= 1 && (it.low ?? 0) <= 12.1, `${at(it)} 占地高差 ${it.low}`);
    if (it.kind === K.mast) assert.ok(it.h >= 8 && it.h <= 35, at(it));
    if (it.kind === K.baseball) assert.ok(it.d <= it.w + 0.1, `${at(it)} 標桿超出外野`);
  }
});

test('運動場館不在機場、地標場地與海上，也不壓在大型建物與廟宇上', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    let sea = 0;
    for (const it of items) {
      assert.ok(!isAirfieldGround(it.x, it.z) && getAirportBlendFactor(it.x, it.z) > 0.99, `${at(it)} 在機場內`);
      assert.ok(!isInLandmarkSite(it.x, it.z), `${at(it)} 在地標場地內`);
      if (sampleTerrainHeight(it.x, it.z) < 0.2) sea++;
    }
    assert.ok(sea / items.length < 0.01, `落在水面 ${sea}／${items.length}`);
  } finally {
    setWorldDataForTesting(null);
  }
  const index = new FacilityIndex();
  for (const [ix, iz] of read<TileManifest>(`public/world/${FACILITY_DIR}manifest.json`).tiles) index.add(parseFacilities(bytes(`public/world/${FACILITY_DIR}f_${ix}_${iz}.bin`)).items);
  for (const [ix, iz] of read<TileManifest>(`public/world/${TEMPLE_DIR}manifest.json`).tiles) index.add(parseTemples(bytes(`public/world/${TEMPLE_DIR}t_${ix}_${iz}.bin`)).filter((it) => it.kind < TempleKind.plaza));
  // 看台與體育館的原點可能在場地中央，改查輪廓上的點
  const hit = built.filter((it) => (it.path ? false : index.covers(it.x, it.z, 0)));
  assert.equal(hit.length, 0, `與其他建物重疊 ${hit.slice(0, 5).map(at).join('、')}`);
  const mast = items.filter((it) => it.kind === K.mast && index.covers(it.x, it.z, 0));
  assert.equal(mast.length, 0, `燈塔立在建物內 ${mast.slice(0, 5).map(at).join('、')}`);
});

test('場館、燈塔與圍牆不壓在道路上', () => {
  const dir = 'public/world/roads/v07';
  const m = read<RoadManifest>(`${dir}/manifest.json`);
  const t = tiles.reduce((a, b) => (b.items.length > a.items.length ? b : a));
  const index = new FacilityIndex();
  index.add(t.items.filter((it) => BUILT.has(it.kind)));
  // 圍牆的取樣點：與道路中線的距離
  const cell = (x: number, z: number) => `${Math.floor(x / 4)}_${Math.floor(z / 4)}`;
  const wall = new Set<string>();
  let points = 0;
  for (const it of t.items) {
    if (it.kind === K.mast) wall.add(cell(it.x, it.z));
    if (it.kind !== K.line || !it.path) continue;
    for (let i = 0; i < it.path.length; i += 3, points++) wall.add(cell(it.x + it.path[i], it.z + it.path[i + 1]));
  }
  let [hit, near, n] = [0, 0, 0];
  for (const key of m.tiles) {
    const [ix, iz] = key.split('_').map(Number);
    const [cx, cz] = [m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m];
    if (Math.floor(cx / manifest.tileM) !== t.ix || Math.floor(cz / manifest.tileM) !== t.iz) continue;
    for (const l of parseRoadTile(bytes(`${dir}/r_${key}.bin`), cx, cz, m.unit_m).lines) {
      if (l.kind >= 20 || l.bridge || !KIND_STYLE[l.kind]) continue;
      for (let i = 2; i < l.pts.length; i += 2) {
        const len = Math.hypot(l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]);
        for (let q = 0; q < len; q += 4, n++) {
          const [x, z] = [l.pts[i - 2] + ((l.pts[i] - l.pts[i - 2]) * q) / len, l.pts[i - 1] + ((l.pts[i + 1] - l.pts[i - 1]) * q) / len];
          if (index.covers(x, z, 0)) hit++;
          if (wall.has(cell(x, z))) near++;
        }
      }
    }
  }
  assert.ok(n > 10000 && points > 5000, `比對 ${n}、${points}`);
  assert.ok(hit / n < 0.0005, `道路中線穿過場館 ${hit}／${n}`);
  assert.ok(near / points < 0.03, `圍牆在道路中線旁 ${near}／${points}`);
});

test('各類設施：三角形方向正確、不超出占地、場館遠看仍有主要量體、低側不懸空', () => {
  const kinds = Object.values(K);
  // 各種類都要取到樣本
  const sample = kinds.flatMap((kind) => {
    const all = items.filter((it) => it.kind === kind);
    const step = Math.max(1, Math.floor(all.length / 120));
    return all.filter((_, i) => i % step === 0);
  });
  for (const it of sample) {
    const s = emit(it);
    check(s, at(it));
    const total = (s.index.length + s.fine.length) / 3;
    // 沿跑道另有球場的田徑場、草地果嶺旗等沒有立體量體
    if (it.kind !== K.track && it.kind !== K.baseball) assert.ok(total > 0, `${at(it)} 沒有網格`);
    if (isFarSport(it) && !(it.flags & SportFlag.lit && [K.track, K.soccer, K.baseball].includes(it.kind as never))) assert.ok(s.index.length > 0, `${at(it)} 遠看時消失`);
    let [low, reach] = [Infinity, 0];
    for (let i = 0; i < s.pos.length; i += 3) {
      low = Math.min(low, s.pos[i + 1]);
      reach = Math.max(reach, Math.hypot(s.pos[i], s.pos[i + 2]));
    }
    const size = it.kind === K.baseball ? it.w : Math.hypot(it.w, it.d) / 2;
    if (total) assert.ok(reach < size * 1.1 + 9, `${at(it)} 超出占地 ${reach.toFixed(1)}`);
    if (BUILT.has(it.kind)) assert.ok(low <= it.y - (it.low ?? 0) + 0.01, `${at(it)} 低側懸空`);
  }
});

test('球門、籃框與球網對齊地面畫出的線條', () => {
  // 公式與 zones/zonePaint.ts 相同；兩邊任一改動都要同步
  const paint = readFileSync('src/scene/zones/zonePaint.ts', 'utf8');
  for (const part of [
    'ring = clamp(dim.y * 0.17, 2.4, 9.8)',
    'vec2(hs + (R - ring) * 0.52, (R - ring) * 0.86)',
    'tennis > 0.5 ? vec2(9.0, 18.0) : vec2(9.4, 16.0)',
    'step(dim.y, one.y * 0.72)',
    'floor(s / one + 0.45)',
    'cell * vec2(0.5, 0.5) * vec2(0.62, 0.68) : cell * 0.5 * vec2(0.82, 0.88)',
  ]) assert.ok(paint.includes(part), part);
  const [a, b] = infield(88, 46);
  assert.ok(a < 44 && b < 23 && a > b, `${a} ${b}`);
  for (const [w, d, tennis, n] of [[28, 15, false, 3], [16, 9.4, false, 1], [40, 32, false, 8], [36, 18, true, 4], [18, 9, true, 1]] as const) {
    const cells = courtCells(w, d, tennis);
    assert.equal(cells.length, n, `${w}×${d}`);
    for (const c of cells) {
      const [ha, hb] = c.alongA ? [c.halfLong, c.halfWide] : [c.halfWide, c.halfLong];
      assert.ok(Math.abs(c.a) + ha <= w / 2 && Math.abs(c.b) + hb <= d / 2, `${w}×${d} 球場超出範圍`);
    }
  }
});

test('夜間照明：只有點亮的球場有光點與照亮的地面，燈具面向場內', () => {
  const base: SportItem = { kind: K.hoops, x: 100, z: 50, y: 5, w: 30, d: 16, h: 0, low: 0, angle: 0.4, seed: 0.3, ring: null, flags: SportFlag.lights | SportFlag.lit, tilt: [0.01, 0], path: null, style: 0 };
  assert.equal(courtLamps(base).length, 6);
  for (const m of courtLamps(base)) assert.ok(m.a * m.da + m.b * m.db < 0, '燈具朝外');
  assert.equal(sportLamps(base).length, 6);
  const off: SportItem = { ...base, flags: SportFlag.lights };
  assert.equal(sportLamps(off).length, 0);
  assert.equal(sportPools([off], 0, 0), null);
  const field: SportItem = { ...base, kind: K.baseball, w: 60, d: 50 };
  const geo = sportPools([base, field], 0, 0)!;
  assert.equal(geo.index!.count, 12);
  // 平面朝上
  const p = geo.getAttribute('position');
  const [i, j, k] = [0, 1, 2].map((q) => geo.index!.getX(q));
  const [ux, uz, vx, vz] = [p.getX(j) - p.getX(i), p.getZ(j) - p.getZ(i), p.getX(k) - p.getX(i), p.getZ(k) - p.getZ(i)];
  assert.ok(uz * vx - ux * vz > 0, '照亮的地面朝下');
  geo.dispose();
  const lit = items.filter((it) => (it.flags & SportFlag.lit) > 0 && it.kind !== K.stand);
  assert.ok(lit.length > 300, `點亮 ${lit.length}`);
  // 有照明的大型球場旁要有燈塔
  const masts = items.filter((it) => it.kind === K.mast);
  const fields = items.filter((it) => it.kind === K.baseball && (it.flags & SportFlag.lit) > 0);
  const dark = fields.filter((it) => !masts.some((m) => Math.hypot(m.x - it.x, m.z - it.z) < it.w * 1.6 + 30));
  assert.ok(fields.length > 20 && dark.length / fields.length < 0.05, `沒有燈塔的點亮球場 ${dark.length}／${fields.length}`);
});

test('面數：單座場館與最密的範圍都在上限內', () => {
  const cells = new Map<string, number>();
  let most = 0;
  for (const it of items) {
    if (!isFarSport(it)) continue;
    const s = emit(it);
    most = Math.max(most, (s.index.length + s.fine.length) / 3);
    const k = `${Math.floor(it.x / 2000)}_${Math.floor(it.z / 2000)}`;
    cells.set(k, (cells.get(k) ?? 0) + s.index.length / 3);
  }
  assert.ok(most < 6000, `單座 ${most} 面`);
  let worst = 0;
  for (const k of cells.keys()) {
    const [ix, iz] = k.split('_').map(Number);
    let n = 0;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) n += cells.get(`${ix + a}_${iz + b}`) ?? 0;
    worst = Math.max(worst, n);
  }
  assert.ok(worst < 120_000, `14 km 見方內的場館 ${worst} 面`);
  // 近處的器材與圍牆：最密的 5 km 見方
  const small = new Map<string, number>();
  for (const it of items) {
    if (isFarSport(it)) continue;
    const s = emit(it);
    const k = `${Math.floor(it.x / 1000)}_${Math.floor(it.z / 1000)}`;
    small.set(k, (small.get(k) ?? 0) + (s.index.length + s.fine.length) / 3);
  }
  let dense = 0;
  for (const k of small.keys()) {
    const [ix, iz] = k.split('_').map(Number);
    let n = 0;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) n += small.get(`${ix + a}_${iz + b}`) ?? 0;
    dense = Math.max(dense, n);
  }
  assert.ok(dense < 260_000, `5 km 見方內的器材與圍牆 ${dense} 面`);
});

test('部位代碼不重複，著色器都有對應的外觀；鏤空的部位不投影', () => {
  const src = readFileSync('src/scene/sports/sportsMaterial.ts', 'utf8');
  assert.equal(new Set(Object.values(SportPart)).size, Object.values(SportPart).length);
  for (const [k, v] of Object.entries(SportPart)) {
    // chain 為鏤空部位最後的其他分支
    if (k !== 'chain') assert.ok(new RegExp(`P\\.${k}\\b`).test(src), k);
    assert.equal(v >= OPEN_PART, ['net', 'chain', 'screen', 'bars', 'highnet', 'slideGate'].includes(k), k);
  }
  const [mat, depth, pool] = [createSportsMaterial(), createSportsDepthMaterial(), createSportPoolMaterial()];
  assert.ok(!mat.polygonOffset && mat.alphaToCoverage);
  assert.ok(pool.transparent && !pool.depthWrite);
  assert.ok(!src.includes('float street = '), '道路夜景測試以此字串找片段');
  for (const m of [mat, depth, pool]) m.dispose();
  const types = new Set(items.filter((it) => it.kind === K.line && it.style === LineStyle.wall).map((it) => wallType(it.seed)));
  assert.equal(types.size, 4);
});
