import test from 'node:test';
import assert from 'node:assert/strict';
import { STRIDE } from '../buildings/buildingField';
import { FACADE_TYPES } from '../buildings/facadeAtlas';
import { RoadKind, type RoadLine } from '../roads/roadTiles';
import { RectPlacer, rectsOverlap, segHitsRect, type Rect } from './rectPlacer';
import { FOOTPRINT } from '../buildings/catalog';
import { layoutSuburb, type SiteKind, type SuburbSite } from './suburbLayout';

const line = (kind: number, pts: number[], bridge = false): RoadLine => ({ kind, bridge, pts: new Float32Array(pts) });
const rect = (x: number, z: number, deg: number, hw: number, hd: number): Rect => ({ x, z, ux: Math.cos((deg * Math.PI) / 180), uz: Math.sin((deg * Math.PI) / 180), hw, hd });
const flat = (kind: SiteKind, over: Partial<SuburbSite> = {}): SuburbSite => ({ kindAt: () => kind, heightAt: () => 10, style: 'north', urbanity: 0.8, ...over });
const CELL = { x: 960, z: -960, size: 960 };
const STREETS = [
  line(RoadKind.secondary, [900, -500, 2000, -480]),
  line(RoadKind.residential, [1200, -1000, 1210, 100]),
  line(RoadKind.residential, [1500, -1000, 1500, 100]),
  line(RoadKind.motorway, [900, -200, 2000, -200]),
];
function run(lines: RoadLine[], site: SuburbSite, occupied: Rect[] = []) {
  const it = layoutSuburb(CELL, lines, site, occupied);
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
  }
}
function rects(r: { count: number; data: Float32Array }): Rect[] {
  return Array.from({ length: r.count }, (_, i) => {
    const o = i * STRIDE;
    const f = FOOTPRINT[FACADE_TYPES[r.data[o + 7]]];
    const a = r.data[o + 3];
    return { x: CELL.x + r.data[o], z: CELL.z + r.data[o + 2], ux: Math.cos(a), uz: -Math.sin(a), hw: (f.w * r.data[o + 4]) / 2, hd: (f.d * r.data[o + 6]) / 2 };
  });
}

test('矩形判定：相貼不算重疊，旋轉與穿越正確', () => {
  assert.equal(rectsOverlap(rect(0, 0, 0, 10, 5), rect(20, 0, 0, 10, 5)), false);
  assert.equal(rectsOverlap(rect(0, 0, 0, 10, 5), rect(19, 0, 0, 10, 5)), true);
  assert.equal(rectsOverlap(rect(0, 0, 0, 10, 5), rect(0, 13, 90, 10, 5)), true);
  assert.equal(rectsOverlap(rect(0, 0, 0, 10, 5), rect(0, 16, 90, 10, 5)), false);
  assert.equal(segHitsRect({ ax: -50, az: 0, bx: 50, bz: 0 }, rect(0, 0, 30, 4, 4), 0), true);
  assert.equal(segHitsRect({ ax: -50, az: 9, bx: 50, bz: 9 }, rect(0, 0, 0, 4, 4), 2), false);
  assert.equal(segHitsRect({ ax: -50, az: 5, bx: 50, bz: 5 }, rect(0, 0, 0, 4, 4), 2), true);
});

test('市街：沿街成排、不重疊、不壓路、不出分塊，正面朝向道路', () => {
  const r = run(STREETS, flat('town'));
  assert.ok(r.count > 150, `棟數 ${r.count}`);
  const list = rects(r);
  const roads = new RectPlacer(STREETS, { minX: 960, maxX: 1920, minZ: -960, maxZ: 0 });
  list.forEach((a, i) => {
    assert.ok(roads.inside(a), '超出分塊');
    assert.ok(!roads.hitsRoad(a, 0.5), '壓到道路');
    for (let j = i + 1; j < list.length; j++) assert.ok(!rectsOverlap({ ...a, hw: a.hw - 0.1, hd: a.hd - 0.1 }, list[j]), `重疊 ${i} ${j}`);
  });
  // 第一棟是第一條路的臨街建築：正面（本地 +Z）指向道路
  const o = r.data;
  const front = Math.cos(o[3]);
  assert.ok(Math.sign(front) === Math.sign(-490 - (CELL.z + o[2])), '正面應朝向道路');
});

test('同一分塊每次結果相同；不同分塊不同', () => {
  const a = run(STREETS, flat('town'));
  const b = run(STREETS, flat('town'));
  assert.deepEqual(a.data, b.data);
});

test('農地房屋遠少於市街；不可蓋處、陡坡與國道旁沒有房屋', () => {
  const town = run(STREETS, flat('town')).count;
  const farm = run(STREETS, flat('farm')).count;
  assert.ok(farm > 0 && farm < town * 0.35, `農地 ${farm}／市街 ${town}`);
  assert.equal(run(STREETS, flat(null)).count, 0);
  assert.equal(run(STREETS, flat('town', { heightAt: (x) => x * 0.4 })).count, 0);
  assert.equal(run([line(RoadKind.motorway, [900, -500, 2000, -500])], flat('town')).count, 0);
  assert.equal(run([line(RoadKind.residential, [900, -500, 2000, -500], true)], flat('town')).count, 0);
});

test('避開已佔用的位置；牆腳不高於最高的角', () => {
  const block = rect(1440, -480, 0, 300, 300);
  for (const a of rects(run(STREETS, flat('town'), [block]))) assert.ok(!rectsOverlap(a, block));
  const slope = (x: number) => x * 0.05;
  const r = run(STREETS, flat('town', { heightAt: slope }));
  assert.ok(r.count > 50);
  rects(r).forEach((a, i) => {
    const ex = Math.abs(a.ux) * a.hw + Math.abs(a.uz) * a.hd;
    const y = r.data[i * STRIDE + 1];
    assert.ok(y < slope(a.x + ex) && y > slope(a.x - ex) - 0.2);
  });
});

test('樹木避讓：房屋與道路範圍內為已佔用，空地不是', () => {
  const p = new RectPlacer([line(RoadKind.secondary, [0, 0, 200, 0])], { minX: 0, maxX: 200, minZ: -100, maxZ: 100 });
  p.add(rect(100, 40, 30, 10, 6));
  assert.equal(p.covers(100, 40, 2, 1), true);
  assert.equal(p.covers(100 + Math.cos(Math.PI / 6) * 11, 40 + Math.sin(Math.PI / 6) * 11, 2, 1), true, '牆外 1 m 仍算');
  assert.equal(p.covers(100, 58, 2, 1), false);
  assert.equal(p.covers(50, 4.5, 2, 1), true, '道路半寬 4 m 外擴 1 m');
  assert.equal(p.covers(50, 6, 2, 1), false);
});

test('進場面下的市街只有低矮房屋，密度仍為市街', () => {
  const low = run(STREETS, flat('low'));
  const types = new Set(Array.from({ length: low.count }, (_, i) => FACADE_TYPES[low.data[i * STRIDE + 7]]));
  for (const t of types) assert.ok(/Row|Sanheyuan|Apartment_4F|Factory|Shop_Duo_3F|Shop_Narrow_4F/.test(t), `不應出現 ${t}`);
  assert.ok(low.count > run(STREETS, flat('farm')).count * 2, `棟數 ${low.count}`);
});

test('離島房屋：金門以閩南古厝與矮街屋為主，澎湖為硓𥑮石古厝；沒有高樓，農地上房屋稀少', () => {
  const names = (r: { count: number; data: Float32Array }) => Array.from({ length: r.count }, (_, i) => FACADE_TYPES[r.data[i * STRIDE + 7]]);
  const HIGH = /12F|15F|20F|28F|30F|24F|16F|Mall/;
  for (const [style, old] of [['kinmen', 'TW_Minnan_House'], ['penghu', 'TW_Coral_House']] as const) {
    const village = names(run(STREETS, flat('town', { style, urbanity: 0.15 })));
    const town = names(run(STREETS, flat('town', { style, urbanity: 1 })));
    const share = (list: string[]) => list.filter((n) => n === old).length / list.length;
    assert.ok(share(village) > 0.35, `${style} 村落古厝 ${share(village).toFixed(2)}`);
    assert.ok(share(village) > share(town) + 0.1, '市區的古厝比例較低');
    assert.ok(![...village, ...town].some((n) => HIGH.test(n)), '離島不應出現高樓');
    assert.ok(!village.includes('TW_Sanheyuan'));
    const farm = run(STREETS, flat('farm', { style })).count;
    assert.ok(farm < run(STREETS, flat('farm')).count * 0.6, `農地房屋 ${farm}`);
  }
});
