import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TOWER_FLAG, parsePower } from './powerData';
import { PowerCorridors, WIRE_STRIDE, spanOf, spanOverhang, wiresOf } from './powerLines';
import { PART, createTowerRibbon, createTowerSolid } from './towerMesh';
import { TOWER, TOWER_SPECS, TOWER_TYPES, bodyHalf, sagOf, wireAt } from './towerSpec';

const file = readFileSync(new URL('../../../public/world/power_v01.bin', import.meta.url));
const set = parsePower(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const spans = set.spans.length / 4;

/** 兩座塔、一檔的測試資料：沿 +z 方向 */
function pair(type: number, circuits: number, flags = 0, heading: readonly [number, number] = [0, 0]) {
  return { count: 2, at: Float32Array.from([0, 0, 0, 200]), type: Uint8Array.from([type, type]), extra: Float32Array.from([0, 5]), heading: Float32Array.from(heading), flags: Uint8Array.from([flags, flags]), spans: Uint16Array.from([0, 1, circuits, 1]) };
}

test('電力線資料：塔數、線路編號與數值範圍', () => {
  assert.ok(set.count > 25000 && spans > 25000, `${set.count} 座、${spans} 檔`);
  for (let n = 0; n < spans; n++) {
    const s = spanOf(set, n);
    assert.ok(s.a < set.count && s.b < set.count && s.a !== s.b);
    assert.ok(s.length < 2500, `第 ${n} 檔長 ${s.length}`);
    assert.ok(s.circuits >= 1 && s.circuits <= 2);
  }
  const kinds = new Set(set.type);
  assert.equal(kinds.size, TOWER_TYPES);
  assert.ok(Math.max(...set.extra) <= 26);
});

test('電力線資料：檔距過短的塔已抽掉', () => {
  const short = Array.from({ length: spans }, (_, n) => spanOf(set, n)).filter((s) => set.type[s.a] === TOWER.lattice345 && s.length < 60).length;
  const all = Array.from({ length: spans }, (_, n) => spanOf(set, n)).filter((s) => set.type[s.a] === TOWER.lattice345).length;
  assert.ok(short / all < 0.05, `${short}／${all}`);
});

test('跨方格的檔：以方格距離加上伸出長度篩選，不會漏掉靠近相機的電線', () => {
  const HALF = 2500;
  let crossing = 0;
  for (let n = 0; n < spans; n++) {
    const { a, b } = spanOf(set, n);
    const [ax, az, bx, bz] = [set.at[a * 2], set.at[a * 2 + 1], set.at[b * 2], set.at[b * 2 + 1]];
    const cell = (v: number) => (Math.floor(v / (HALF * 2)) + 0.5) * HALF * 2;
    const [cx, cz] = [cell(ax), cell(az)];
    const over = spanOverhang(set, n, cx, cz, HALF);
    if (cell(bx) === cx && cell(bz) === cz) {
      assert.equal(over, 0);
      continue;
    }
    crossing++;
    // 相機在檔的終點外側：到方格的距離不可超過「到電線的距離＋伸出長度」
    const l = Math.hypot(bx - ax, bz - az);
    const [px, pz] = [bx + ((bx - ax) / l) * 1000, bz + ((bz - az) / l) * 1000];
    const d = Math.hypot(Math.max(0, Math.abs(px - cx) - HALF), Math.max(0, Math.abs(pz - cz) - HALF));
    assert.ok(d <= 1000 + over + 1e-3, `第 ${n} 檔 ${d}`);
  }
  assert.ok(crossing > 100, `跨格 ${crossing} 檔`);
});

test('塔型規格：導線高於地面、橫擔在塔身範圍內', () => {
  const p = { x: 0, y: 0, z: 0 };
  TOWER_SPECS.forEach((s, type) => {
    assert.ok(s.arms.every((a) => a.y > s.waistY - 1 && a.y < s.height && a.half > bodyHalf(s, a.y)));
    for (const tension of [false, true]) assert.ok(wireAt(type, 0, 1, tension, p).y > 9.5, `塔型 ${type}`);
  });
});

test('雙回線：兩側各三條導線、一條地線，掛點在橫擔端、弧垂正確', () => {
  const w = wiresOf(pair(TOWER.lattice161, 2), 0, 10, 20);
  assert.equal(w.length / WIRE_STRIDE, 7);
  const s = TOWER_SPECS[TOWER.lattice161];
  const xs = [0, 1, 2, 3, 4, 5].map((k) => w[k * WIRE_STRIDE]);
  assert.deepEqual(xs.map(Math.sign), [-1, -1, -1, 1, 1, 1]);
  assert.ok(Math.abs(Math.abs(xs[0]) - s.arms[0].half) < 1e-4);
  assert.ok(Math.abs(w[1] - (10 + s.arms[0].y - s.string)) < 1e-4);
  // 另一端加高 5 m
  assert.ok(Math.abs(w[4] - (25 + s.arms[0].y - s.string)) < 1e-4);
  assert.ok(Math.abs(w[6] - sagOf(200, 0.5)) < 1e-4);
});

test('橫擔方向相反的兩座塔：同一回線仍接在同一側', () => {
  const w = wiresOf(pair(TOWER.lattice345, 2, 0, [0, Math.PI]), 0, 0, 0);
  for (let k = 0; k < w.length; k += WIRE_STRIDE) assert.ok(Math.abs(w[k] - w[k + 3]) < 1e-3, `第 ${k / WIRE_STRIDE} 條交叉`);
});

test('耐張塔：導線由水平礙子連的外端接出，朝向另一座塔', () => {
  const w = wiresOf(pair(TOWER.lattice69, 1, TOWER_FLAG.tension), 0, 0, 0);
  const { string } = TOWER_SPECS[TOWER.lattice69];
  assert.equal(w.length / WIRE_STRIDE, 4);
  assert.ok(Math.abs(w[2] - string) < 1e-4 && Math.abs(w[5] - (200 - string)) < 1e-4);
});

test('線下避讓：塔腳與低垂的導線下方不種樹，高空跨越處不受影響', () => {
  const low = new PowerCorridors(pair(TOWER.lattice161, 2), () => 0);
  assert.ok(low.covers(0, 0) && low.covers(2, 201));
  assert.ok(!low.covers(30, 100));
  assert.ok(low.rects(-50, 50, 50, 150).length > 0);
  // 山谷：兩端在山上、中間低 80 m
  const high = new PowerCorridors(pair(TOWER.lattice161, 2), (_x, z) => (z > 30 && z < 170 ? -80 : 0));
  assert.ok(!high.covers(0, 100));
  assert.ok(high.rects(-5, 90, 5, 110).every((r) => Math.abs(r.z - 100) > 20));
});

test('鐵塔幾何：高度、塔腳與零件', () => {
  for (let type = 0; type < TOWER_TYPES; type++) {
    const s = TOWER_SPECS[type];
    const solid = createTowerSolid(type);
    solid.computeBoundingBox();
    const box = solid.boundingBox!;
    assert.ok(Math.abs(box.max.y - s.height) < 0.7, `塔型 ${type} 高 ${box.max.y}`);
    assert.ok(box.min.y < -1);
    assert.ok(!Array.from(solid.getAttribute('position').array).some(Number.isNaN));
    assert.ok(solid.index!.count / 3 < 4000);
    // 加高量在塔腳為 0、腰部以上為 1
    const [lift, core] = [solid.getAttribute('aLift'), solid.getAttribute('aCore')];
    for (let i = 0; i < core.count; i++) {
      if (core.getY(i) >= s.waistY) assert.equal(lift.getX(i), 1);
      else assert.ok(lift.getX(i) < 1);
    }
    const parts = new Set(Array.from(createTowerRibbon(type, 0).getAttribute('aPart').array));
    if (type !== TOWER.pole) assert.ok(parts.has(PART.hang) && parts.has(PART.pull));
  }
});

test('遠景鐵塔：桿件減少時加寬，遮蔽面積與完整桿件相同', () => {
  const area = (detail: 0 | 1 | 2) => {
    const g = createTowerRibbon(TOWER.lattice345, detail);
    const [p, side, part] = [g.getAttribute('position'), g.getAttribute('aSide'), g.getAttribute('aPart')];
    let sum = 0;
    for (let i = 0; i < p.count; i += 4) if (part.getX(i) === PART.steel) sum += Math.hypot(p.getX(i + 2) - p.getX(i), p.getY(i + 2) - p.getY(i), p.getZ(i + 2) - p.getZ(i)) * Math.abs(side.getX(i)) * 2;
    return sum;
  };
  for (const d of [1, 2] as const) assert.ok(Math.abs(area(d) / area(0) - 1) < 0.01);
  assert.ok(createTowerRibbon(TOWER.lattice345, 2).index!.count < createTowerRibbon(TOWER.lattice345, 0).index!.count / 4);
});
