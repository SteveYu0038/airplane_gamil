// 各地大型建物（第六輪補修二十三）：資料位置、避讓查詢、各類建物的網格與分批載入
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { getAirportBlendFactor, isAirfieldGround, isInLandmarkSite, sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import type { YardItem } from '../harbor/yardData';
import { YardPart, createYardSink, type YardSink } from '../harbor/yardMesh';
import { PortYardSystem } from '../harbor/yardSystem';
import { isInPortYard } from '../portLayout';
import { PlantKind } from '../power/plantData';
import type { RoadManifest } from '../roads/roadData';
import { KIND_STYLE, parseRoadTile } from '../roads/roadTiles';
import { FACILITY_DIR, FacilityKind, parseFacilities, type FacilityManifest } from './facilityData';
import { FacilityIndex, insideRing, ringRects } from './facilityIndex';
import { emitFacility } from './facilityMesh';
import { isBig } from './facilitySystem';

const DIR = `public/world/${FACILITY_DIR}`;
const manifest = JSON.parse(readFileSync(`${DIR}manifest.json`, 'utf8')) as FacilityManifest;
const bytes = (path: string): ArrayBuffer => {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const tiles = manifest.tiles.map(([ix, iz]) => ({ ix, iz, ...parseFacilities(bytes(`${DIR}f_${ix}_${iz}.bin`)) }));
const items = tiles.flatMap((t) => t.items);
const pads = tiles.flatMap((t) => t.pads);
const base: YardItem = { kind: FacilityKind.office, x: 0, z: 0, y: 5, w: 48, d: 26, h: 15, angle: 0.4, seed: 0.3, ring: null };
const ell = Float32Array.from([-20, -15, 20, -15, 20, -3, -6, -3, -6, 15, -20, 15]);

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
    const d = (u[1] * v[2] - u[2] * v[1]) * s.normal[a] + (u[2] * v[0] - u[0] * v[2]) * s.normal[a + 1] + (u[0] * v[1] - u[1] * v[0]) * s.normal[a + 2];
    assert.ok(d > -1e-6, `${name} 三角形朝內`);
  }
}

test('大型建物資料：各類齊全、尺寸合理，每筆都在所屬分塊內', () => {
  for (const [name, min] of [['shed', 40000], ['fab', 150], ['school', 7000], ['office', 3500], ['retail', 800], ['hall', 3000], ['greenhouse', 150]] as const) {
    const n = items.filter((i) => i.kind === FacilityKind[name]).length;
    assert.ok(n >= min, `${name} ${n}`);
  }
  const known = new Set<number>(Object.values(FacilityKind));
  for (const t of tiles) {
    for (const it of [...t.items, ...t.pads]) {
      assert.equal(Math.floor(it.x / manifest.tileM), t.ix);
      assert.equal(Math.floor(it.z / manifest.tileM), t.iz);
    }
  }
  for (const it of items) {
    assert.ok(known.has(it.kind), `種類 ${it.kind}`);
    assert.ok(it.w > 2 && it.d > 2 && it.w < 700 && it.d < 700, `平面 ${it.w}×${it.d}`);
    assert.ok(it.h >= 2.4 && it.h < (it.kind === FacilityKind.office ? 140 : 70), `種類 ${it.kind} 高度 ${it.h}`);
  }
  assert.ok(pads.length > 8000 && pads.every((p) => p.kind === PlantKind.pad && p.ring && p.walls));
});

test('坡地上的大型建物：分階設在平台上，底部延伸到下坡側的地面以下', () => {
  const hill = items.filter((i) => (i.low ?? 0) > 0.3);
  assert.ok(hill.length > 9000, `坡地 ${hill.length}`);
  const cell = (x: number, z: number) => `${Math.floor(x / 200)}_${Math.floor(z / 200)}`;
  const near = new Map<string, YardItem[]>();
  for (const p of pads) {
    for (const k of new Set([-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => cell(p.x + (i * p.w) / 2, p.z + (j * p.d) / 2))))) near.set(k, [...(near.get(k) ?? []), p]);
  }
  let bare = 0;
  for (const it of hill) {
    assert.ok(it.low! <= 10.2 && it.h > it.low! * 0.4 + 1.5, `高 ${it.h} 擋土牆 ${it.low}`);
    // 平台與樓地板同高，並往下延伸到下坡側的地面
    const pad = near.get(cell(it.x, it.z))?.find((p) => Math.abs(p.y - it.y - 0.12) < 0.02 && p.h > it.low! * 0.6 && Math.abs(p.x - it.x) < p.w / 2 && Math.abs(p.z - it.z) < p.d / 2);
    if (!pad) bare++;
  }
  assert.ok(bare / hill.length < 0.01, `沒有平台 ${bare}／${hill.length}`);
  // 義大世界的商場：依坡度分為數階
  const mall = hill.filter((i) => i.kind === FacilityKind.retail && Math.hypot(i.x + 41936, i.z - 131181) < 130);
  assert.ok(mall.length >= 5 && new Set(mall.map((i) => Math.round(i.y))).size >= 4, `義大世界 ${mall.length}`);
  for (const kind of Object.values(FacilityKind)) {
    const s = createYardSink();
    emitFacility(s, { ...base, kind, low: 6 }, 0, 0);
    assert.ok(Math.min(...s.pos.filter((_, i) => i % 3 === 1)) < base.y - 7, `種類 ${kind} 的基座`);
    const r = createYardSink();
    emitFacility(r, { ...base, kind, low: 6, w: 40, d: 30, ring: ell }, 0, 0);
    assert.ok(Math.min(...r.pos.filter((_, i) => i % 3 === 1)) < base.y - 7, `種類 ${kind} 多邊形的基座`);
  }
});

test('大型建物不在機場、地標場地、高雄港貨櫃碼頭與海上', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    let sea = 0;
    for (const it of items) {
      const at = `種類 ${it.kind}（${it.x.toFixed(0)}, ${it.z.toFixed(0)}）`;
      assert.ok(!isAirfieldGround(it.x, it.z) && getAirportBlendFactor(it.x, it.z) > 0.99, `${at} 在機場內`);
      assert.ok(!isInLandmarkSite(it.x, it.z), `${at} 在地標場地內`);
      assert.ok(!isInPortYard(it.x, it.z), `${at} 在高雄港貨櫃碼頭內`);
      if (sampleTerrainHeight(it.x, it.z) < 0.2) sea++;
    }
    // 總覽地形較粗，海岸邊少數建物的格點會落在水面
    assert.ok(sea / items.length < 0.01, `落在水面 ${sea}／${items.length}`);
  } finally {
    setWorldDataForTesting(null);
  }
});

test('大型建物不壓在主要道路上', () => {
  const dir = 'public/world/roads/v07';
  const m = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8')) as RoadManifest;
  const index = new FacilityIndex();
  // 取建物最密的一塊，其餘由同一程式產生
  const t = tiles.reduce((a, b) => (b.items.length > a.items.length ? b : a));
  index.add(t.items.filter((i) => !i.ring));
  let [hit, n] = [0, 0];
  for (const key of m.tiles) {
    const [ix, iz] = key.split('_').map(Number);
    const [cx, cz] = [m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m];
    if (Math.floor(cx / manifest.tileM) !== t.ix || Math.floor(cz / manifest.tileM) !== t.iz) continue;
    for (const l of parseRoadTile(bytes(`${dir}/r_${key}.bin`), cx, cz, m.unit_m).lines) {
      if (l.kind >= 20 || l.bridge || !KIND_STYLE[l.kind]) continue;
      for (let i = 2; i < l.pts.length; i += 2) {
        const len = Math.hypot(l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]);
        for (let q = 0; q < len; q += 6, n++) {
          if (index.covers(l.pts[i - 2] + ((l.pts[i] - l.pts[i - 2]) * q) / len, l.pts[i - 1] + ((l.pts[i + 1] - l.pts[i - 1]) * q) / len, 0)) hit++;
        }
      }
    }
  }
  assert.ok(n > 10000, `比對 ${n}`);
  assert.ok(hit / n < 0.0005, `道路中線穿過建物 ${hit}／${n}`);
});

test('避讓查詢：矩形依方位判斷，多邊形的缺角不算在內', () => {
  const index = new FacilityIndex();
  index.add([{ ...base, x: 1000, z: 500, w: 60, d: 10, angle: Math.PI / 2 }, { ...base, x: -700, z: 300, w: 40, d: 30, angle: 0, ring: ell }]);
  assert.ok(index.covers(1000, 525) && !index.covers(1025, 500));
  assert.ok(index.covers(-713, 310) && index.covers(-690, 290) && !index.covers(-690, 308));
  assert.ok(index.covers(-690, 298) && !index.covers(-690, 298, 0.5), '外側留出走道');
  assert.equal(index.rects(900, 400, 1100, 600).length, 1);
  assert.equal(index.rects(0, 0, 200, 200).length, 0);
  // 拆成的矩形涵蓋多邊形，面積相近
  const rects = ringRects({ ...base, x: 0, z: 0, w: 40, d: 30, angle: 0, ring: ell });
  const holds = (x: number, z: number, m: number) => rects.some((r) => Math.abs(x - r.x) < r.hw - m && Math.abs(z - r.z) < r.hd - m);
  for (let x = -19; x < 20; x += 2) for (let z = -14; z < 15; z += 2) if (insideRing(ell, x, z)) assert.ok(holds(x, z, 0), `(${x}, ${z}) 未涵蓋`);
  assert.ok(!holds(10, 8, 0));
});

test('各類建物：面朝外、頂端與占地符合資料、遠看仍有主要量體', () => {
  const sample = [
    ...items.filter((_, i) => i % 40 === 0),
    ...pads.filter((_, i) => i % 40 === 0),
    ...Object.values(FacilityKind).flatMap((kind) => [0.05, 0.35, 0.62, 0.95].flatMap((seed) => [{ ...base, kind, seed }, { ...base, kind, seed, h: 40 }, { ...base, kind, seed, w: 12, d: 9, h: 5 }, { ...base, kind, seed, w: 40, d: 30, angle: 0, ring: ell }])),
  ];
  for (const it of sample) {
    const name = `種類 ${it.kind}${it.ring ? '（多邊形）' : ''} ${it.w.toFixed(0)}×${it.d.toFixed(0)}×${it.h.toFixed(0)}`;
    const s = createYardSink();
    emitFacility(s, it, it.x, it.z);
    check(s, name);
    assert.ok(s.index.length > 0, `${name} 遠看時消失`);
    let [top, reach] = [-Infinity, 0];
    for (let i = 0; i < s.pos.length; i += 3) {
      top = Math.max(top, s.pos[i + 1]);
      reach = Math.max(reach, Math.hypot(s.pos[i], s.pos[i + 2]));
    }
    if (it.kind !== PlantKind.pad) assert.ok(top > it.y + it.h * 0.9 && top < it.y + it.h + 6, `${name} 頂端高出地面 ${(top - it.y).toFixed(1)}`);
    // 科技廠一端另有 8 m 深的辦公棟
    assert.ok(reach < Math.hypot(it.w, it.d) / (it.ring ? 1 : 2) + 9, `${name} 超出占地`);
  }
});

test('面數：全台最密的 6 km 範圍仍在上限內', () => {
  const cell = 2000;
  const cells = new Map<string, number>();
  for (const it of [...items, ...pads]) {
    const s = createYardSink();
    emitFacility(s, it, it.x, it.z);
    const k = `${Math.floor(it.x / cell)}_${Math.floor(it.z / cell)}`;
    cells.set(k, (cells.get(k) ?? 0) + (isBig(it) ? s.index.length / 3 : 0));
  }
  let worst = 0;
  for (const k of cells.keys()) {
    const [ix, iz] = k.split('_').map(Number);
    let n = 0;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) n += cells.get(`${ix + a}_${iz + b}`) ?? 0;
    worst = Math.max(worst, n);
  }
  assert.ok(worst < 900_000, `14 km 見方內大型量體 ${worst} 面`);
});

test('各部位在著色器都有對應的外觀', () => {
  const src = readFileSync('src/scene/harbor/yardMaterial.ts', 'utf8');
  for (const k of ['schoolFront', 'schoolWall', 'schoolEnd', 'officeWall', 'fabWall', 'retailWall', 'hallPanel', 'greenhouse', 'deckRoof', 'helipad'] as const) {
    assert.ok(YardPart[k] > 0);
    assert.ok(src.includes(`is(P.${k})`), k);
  }
  assert.equal(new Set(Object.values(YardPart)).size, Object.values(YardPart).length, '部位代碼重複');
});

test('分批加入：先後加入的資料都會建置，遠離後釋放、回來再建', (t) => {
  let clock = 0;
  t.mock.method(performance, 'now', () => (clock += 0.1));
  const sys = new PortYardSystem({ name: 'T', emit: emitFacility, poolM: 1 });
  sys.apply(3000);
  sys.append([{ ...base, x: 100, z: 100 }]);
  sys.append([{ ...base, x: 2100, z: 100 }, { ...base, x: 20100, z: 100 }]);
  const run = (x: number) => {
    for (let i = 0; i < 12; i++) sys.update(new THREE.Vector3(x, 50, 100));
    return sys.group.children.filter((c) => (c as THREE.Mesh).isMesh).length;
  };
  assert.equal(run(1000), 2);
  assert.equal(run(20000), 1, '離開範圍後釋放');
  assert.equal(run(1000), 2);
  sys.dispose();
  assert.equal(sys.group.children.length, 0);
});
