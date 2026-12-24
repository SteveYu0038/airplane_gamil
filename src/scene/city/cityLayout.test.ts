import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FOOTPRINT, TOWER_HEIGHT_M } from '../buildings/catalog';
import { FACADE_TYPES } from '../buildings/facadeAtlas';
import { FINISHES_101, tuneTaipei101 } from '../landmarks/taipei101';
import { RoadKind, type RoadLine } from '../roads/roadTiles';
import { RectPlacer, rectsOverlap, type Rect } from '../suburb/rectPlacer';
import { townCoreAt, setTownCores } from '../terrainDetail';
import { layoutCity, type CityArea, type CityLayout } from './cityLayout';

const line = (kind: number, pts: number[], bridge = false): RoadLine => ({ kind, bridge, pts: new Float32Array(pts) });
/** 主要道路每 300 m、巷道每 75 m 的棋盤街廓 */
const GRID: RoadLine[] = [];
for (let v = -900; v <= 900; v += 75) {
  const kind = v % 300 === 0 ? RoadKind.secondary : RoadKind.residential;
  const s = [-900, -600, -300, 0, 300, 600, 900];
  GRID.push(line(kind, s.flatMap((u) => [u, v])), line(kind, s.flatMap((u) => [v, u])));
}
const lcg = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const AREA: CityArea = { x: 0, z: 0, r: 800, cap: 4000, style: 'north', island: false, urbanity: 1, towers: 0.05 };
const SITE = { kindAt: () => 'town' as const, heightAt: () => 4 };
const RESERVED: Rect = { x: 0, z: 0, ux: 1, uz: 0, hw: 100, hd: 100 };
function run(over: Partial<CityArea> = {}, seed = 7): CityLayout {
  const it = layoutCity({ ...AREA, ...over }, GRID, SITE, [RESERVED], lcg(seed));
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
  }
}
const shrink = (r: Rect): Rect => ({ ...r, hw: r.hw - 0.1, hd: r.hd - 0.1 });

test('街廓：房屋不重疊、不壓路、不進入保留範圍', () => {
  const { placed } = run();
  assert.ok(placed.length > 900, `棟數 ${placed.length}`);
  const roads = new RectPlacer(GRID, { minX: -900, maxX: 900, minZ: -900, maxZ: 900 });
  const cells = new Map<string, Rect[]>();
  for (const { rect } of placed) {
    assert.ok(!roads.hitsRoad(rect, 0.3), '壓到道路');
    assert.ok(!rectsOverlap(shrink(rect), RESERVED), '進入保留範圍');
    const [i, j] = [Math.floor(rect.x / 60), Math.floor(rect.z / 60)];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of cells.get(`${i + a},${j + b}`) ?? []) assert.ok(!rectsOverlap(shrink(rect), o), '房屋重疊');
    const k = `${i},${j}`;
    cells.set(k, [...(cells.get(k) ?? []), rect]);
  }
});

test('街屋款式多樣，且同一種子的結果相同', () => {
  const a = run();
  assert.ok(new Set(a.placed.map((p) => p.type)).size >= 16, `款式 ${new Set(a.placed.map((p) => p.type)).size}`);
  assert.deepEqual(run().placed.length, a.placed.length);
  let same = 0;
  for (let i = 2; i < a.placed.length; i++) if (a.placed[i].type === a.placed[i - 1].type && a.placed[i].type === a.placed[i - 2].type) same++;
  assert.ok(same / a.placed.length < 0.02, `連三棟同款 ${same}`);
});

test('商業區：高樓成群並附廣場；離島沒有高樓', () => {
  const tall = (l: CityLayout) => l.placed.filter((p) => (TOWER_HEIGHT_M[p.type] ?? 0) * p.sy >= 60).length;
  const city = run({ district: { x: 0, z: 0, rM: 600 } });
  assert.ok(tall(city) >= 30, `高樓 ${tall(city)}`);
  assert.ok(city.plazas.length >= 5, `廣場 ${city.plazas.length}`);
  for (const p of city.plazas) assert.ok(!city.placed.some((b) => rectsOverlap(shrink(b.rect), shrink(p.rect))), '廣場上有房屋');
  assert.equal(tall(run({ island: true, towers: 0 })), 0);
});

test('建築數上限：商業區、高樓、街屋與後排合計不超過上限', () => {
  for (const cap of [40, 300]) assert.equal(run({ cap, towers: 0.3, district: { x: 0, z: 0, rM: 600 } }).placed.length, cap);
});

test('建築規格表涵蓋所有款式', () => {
  for (const t of FACADE_TYPES) assert.ok(FOOTPRINT[t], t);
});

test('市中心鋪面範圍：中心為 1，範圍外為 0', () => {
  setTownCores([{ x: 1000, z: 0, r: 500 }, { x: 90000, z: 0, r: 500 }], 0, 0);
  assert.equal(townCoreAt(1000, 100), 1);
  assert.equal(townCoreAt(1000, 501), 0);
  assert.ok(townCoreAt(1400, 0) > 0 && townCoreAt(1400, 0) < 1);
  setTownCores([], 0, 0);
});

test('台北 101 外框與裝飾不再是高反射金屬', () => {
  for (const [name, f] of Object.entries(FINISHES_101)) {
    const m = new THREE.MeshStandardMaterial({ name, metalness: 0.9, roughness: 0.2 });
    tuneTaipei101(m);
    assert.equal(m.roughness, f.roughness);
    assert.ok(m.metalness <= 0.45 && m.roughness >= 0.5, name);
  }
});
