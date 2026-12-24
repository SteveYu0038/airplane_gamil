import test from 'node:test';
import assert from 'node:assert/strict';
import { KAOPING, KINMEN, KINMEN_LANE, PENGHU, greatBridge, greatBridges, kinmenOffset, locate, nearBridge, onGreatFooting, penghuSteel } from './greatBridges';

const near = (got: number, want: number, tol: number, what: string) => assert.ok(Math.abs(got - want) <= tol, `${what}：${got.toFixed(2)}，應為 ${want}±${tol}`);
const [kinmen, penghu, kaoping] = [greatBridge('kinmen_bridge'), greatBridge('penghu_bridge'), greatBridge('kaoping_bridge')];
const steepest = (b: typeof kinmen, from = 0, to = b.length): number => {
  let g = 0;
  for (let s = from; s + 5 <= to; s += 5) g = Math.max(g, Math.abs(b.level(s + 5) - b.level(s)) / 5);
  return g;
};
/** 相鄰支承的間距 */
const gaps = (b: typeof kinmen, from: number, to: number): number[] => {
  const s = b.piers.map((p) => p.s).filter((v) => v >= from - 0.01 && v <= to + 0.01);
  return s.slice(1).map((v, i) => v - s[i]);
};

test('金門大橋：公開資料的跨徑、塔高、橋寬、梁深與縱坡', () => {
  const { mid, mainHalfM: h, abutments: [a, b] } = KINMEN;
  near(b - a, 4770, 80, '橋梁段長度');
  assert.deepEqual(gaps(kinmen, mid - h, mid + h).map(Math.round), [125, 200, 200, 200, 200, 125]);
  for (const sg of [1, -1]) {
    const side = gaps(kinmen, ...(sg > 0 ? [mid + h, mid + h + 360] : [mid - h - 360, mid - h]) as [number, number]).map(Math.round);
    assert.deepEqual(sg > 0 ? side : side.reverse(), [110, 150, 100]);
  }
  for (const g of [...gaps(kinmen, a, mid - h - 360), ...gaps(kinmen, mid + h + 360, b)]) assert.ok(g >= 35 && g <= 51, `引橋跨徑 ${g}`);
  assert.equal(kinmen.piers.filter((p) => p.kind === 'main').length, 5);
  near(kinmen.level(mid) + KINMEN.towerM, 78.5, 0.3, '塔頂海拔');
  near(kinmen.half(mid) * 2, 18.8, 0.1, '主橋寬');
  near(kinmen.half(600) * 2, 15, 0.1, '引橋寬');
  near(kinmen.depth(mid), 7, 0.1, '塔位梁深');
  near(kinmen.depth(mid + 100), 3.3, 0.1, '跨中梁深');
  assert.ok(steepest(kinmen) <= 0.0271, `最大縱坡 ${steepest(kinmen)}`);
  // 主橋墩高（橋面高減梁深減樁帽頂面）約 34～39 m
  for (const s of KINMEN.towers) {
    const pier = kinmen.level(s) - 7 - 1.2;
    assert.ok(pier > 30 && pier < 41, `墩高 ${pier}`);
  }
});

test('澎湖跨海大橋：海堤與橋梁長度、跨徑、橋寬與坡度', () => {
  near(penghu.length, 2494, 15, '全長');
  const deck = penghu.spans.filter((s) => s.kind === 'girder').reduce((m, s) => m + s.to - s.from, 0);
  near(deck, 975, 55, '橋梁段');
  near(penghu.length - deck, 1519, 60, '海堤段');
  near(PENGHU.half * 2, 13, 0.01, '橋寬');
  near(PENGHU.lane * 2, 9.5, 0.01, '車道寬');
  const [sa, sb] = penghuSteel();
  assert.deepEqual(gaps(penghu, sa, sb).map(Math.round), [50, 50]);
  const beams = [...gaps(penghu, PENGHU.main[0], sa), ...gaps(penghu, sb, PENGHU.main[1])];
  assert.ok(beams.length >= 22 && beams.every((g) => g > 28 && g < 31), beams.join());
  assert.ok(steepest(penghu) < 0.04);
});

test('高屏溪斜張橋：主跨、側跨、塔高與橋寬', () => {
  assert.deepEqual([KAOPING.tower, KAOPING.mainEnd - KAOPING.tower, KAOPING.towerM, KAOPING.stays], [180, 330, 183.5, 15]);
  assert.deepEqual(gaps(kaoping, KAOPING.mainEnd, KAOPING.mainEnd + 400).map(Math.round), [80, 120, 120, 80]);
  near(kaoping.half(KAOPING.tower) * 2, 34.4, 0.2, '橋寬');
  near(kaoping.half(0) * 2, 21.8, 0.3, '橋端與相接的高架橋同寬');
  near(kaoping.depth(300), 3.2, 0.01, '梁深');
  assert.ok(steepest(kaoping) < 0.052);
});

test('橋軸：里程連續、方向向量為單位長度，locate 可還原里程與橫向位置', () => {
  for (const b of greatBridges()) {
    let prev = b.at(0);
    for (let s = 5; s <= b.length; s += 5) {
      const p = b.at(s);
      near(Math.hypot(p.x - prev.x, p.z - prev.z), 5, 0.05, `${b.id} 里程 ${s}`);
      near(Math.hypot(p.dx, p.dz), 1, 1e-6, '方向');
      assert.ok(p.dx * prev.dx + p.dz * prev.dz > 0.998, `${b.id} ${s} 有折角`);
      prev = p;
    }
    for (const [s, u] of [[30, 3], [b.length / 2, -6], [b.length - 40, 5]]) {
      const p = b.at(s);
      const at = locate(b, p.x - p.dz * u, p.z + p.dx * u, 40)!;
      near(at.s, s, 0.6, '里程');
      near(at.u, u, 0.05, '橫向');
    }
    const far = b.at(b.length / 2);
    assert.equal(locate(b, far.x + 3000, far.z + 3000, 40), null);
    assert.ok(nearBridge(b, { minX: far.x, maxX: far.x, minZ: far.z, maxZ: far.z }, 0));
  }
});

test('金門大橋：車道不壓到中央分隔帶、右側留有慢車道與欄杆的寬度', () => {
  for (let s = 0; s <= kinmen.length; s += 25) {
    const rest = kinmen.half(s) - (kinmenOffset(s) + KINMEN_LANE.half);
    assert.ok(rest > 2.2, `里程 ${s} 只剩 ${rest.toFixed(2)} m`);
  }
});

test('樹木避讓：橋面與高屏溪橋塔基礎不長樹，離橋 60 m 外不受影響', () => {
  const p = kaoping.at(KAOPING.tower);
  assert.ok(onGreatFooting(p.x - p.dz * 27, p.z + p.dx * 27));
  assert.ok(!onGreatFooting(p.x - p.dz * 60, p.z + p.dx * 60));
  const q = kaoping.at(400);
  assert.ok(!onGreatFooting(q.x - q.dz * 27, q.z + q.dx * 27));
});
