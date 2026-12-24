import test from 'node:test';
import assert from 'node:assert/strict';
import { KIND_STYLE, RoadKind, type RoadLine } from '../roads/roadTiles';
import { VEHICLE, VEHICLE_SIZE } from '../roads/trafficPlan';
import { LAND_PARS_GLSL } from '../terrainLand';
import { SIGN_ARTS, SIGN_COLS, SIGN_ROWS } from './signAtlas';
import { parkingBays, townZone } from './parkingLots';
import { BIKE_LODS, CAR_LODS, PARKED_TYPES, createParkedGeometries } from './streetModels';
import { RoadGrid, planLots, planPlaza, planSigns, planStreets, type CellRect, type ParkedVehicle, type StreetSign, type StreetSite, type StreetTree } from './streetPlan';

const line = (kind: number, pts: number[], over: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts), ...over });
const LINES = [
  line(RoadKind.secondary, [-400, 0, 400, 0]),
  line(RoadKind.residential, [60, -400, 60, 400]),
  line(RoadKind.residential, [-100, -400, -100, 400]),
  line(RoadKind.primary, [-400, 160, 400, 160], { bridge: true }),
];
const CELL: CellRect = { minX: -240, minZ: -240, maxX: 240, maxZ: 240 };
const OPEN: StreetSite = { town: () => true, built: () => false };
const plan = (r: CellRect, site = OPEN, lines = LINES) => planStreets(r, lines, new RoadGrid(lines, r), site, false);
const bikes = (v: ParkedVehicle[]) => v.filter((p) => p.type === VEHICLE.scooter);
const cars = (v: ParkedVehicle[]) => v.filter((p) => p.type !== VEHICLE.scooter);

test('行道樹：在主要道路的人行道上、彼此不擠在一起，也不壓到其他道路', () => {
  const { trees } = plan(CELL);
  assert.ok(trees.length >= 12, `棵數 ${trees.length}`);
  const half = KIND_STYLE[RoadKind.secondary].widthM / 2;
  trees.forEach((t, i) => {
    assert.ok(Math.abs(Math.abs(t.z) - half - 1.1) < 0.01, `離路緣 ${Math.abs(t.z) - half}`);
    for (const x of [60, -100]) assert.ok(Math.abs(t.x - x) > KIND_STYLE[RoadKind.residential].widthM / 2 + 0.9, '長在巷道上');
    for (let j = i + 1; j < trees.length; j++) assert.ok(Math.hypot(t.x - trees[j].x, t.z - trees[j].z) >= 5, '間距過近');
  });
});

test('停放車輛：機車在主要道路的人行道、汽車在巷道路面內，橋上與路口不停車', () => {
  const { vehicles } = plan(CELL);
  assert.ok(bikes(vehicles).length > 40 && cars(vehicles).length > 15, `機車 ${bikes(vehicles).length}、汽車 ${cars(vehicles).length}`);
  const main = KIND_STYLE[RoadKind.secondary].widthM / 2;
  const lane = KIND_STYLE[RoadKind.residential].widthM / 2;
  const nearLane = (x: number) => Math.min(Math.abs(x - 60), Math.abs(x + 100));
  for (const c of cars(vehicles)) {
    assert.ok(nearLane(c.x) + VEHICLE_SIZE[c.type][1] / 2 <= lane + 0.01, `車身超出路面 ${nearLane(c.x)}`);
    assert.ok(nearLane(c.x) > 0.4, '停在巷道中央');
    assert.ok(Math.abs(c.z) > main + 2.5, '停在路口');
    assert.ok(Math.abs(c.dz) > 0.99, '車身應與巷道平行');
  }
  for (const b of bikes(vehicles)) assert.ok(Math.abs(b.z) > main || nearLane(b.x) < lane, '機車停在主要道路的車道上');
});

test('分格不重複、不遺漏：兩個相鄰格的結果等於一次規劃', () => {
  const key = (p: { x: number; z: number }) => `${p.x.toFixed(2)},${p.z.toFixed(2)}`;
  const all = plan(CELL).vehicles.map(key).sort();
  const half = [plan({ ...CELL, maxX: 0 }), plan({ ...CELL, minX: 0 })].flatMap((p) => p.vehicles.map(key)).sort();
  assert.deepEqual(half, all);
});

test('不在市街範圍或被房屋占用時不設置', () => {
  const none = plan(CELL, { town: () => false, built: () => false });
  assert.equal(none.trees.length + none.vehicles.length, 0);
  const walls = plan(CELL, { town: () => true, built: () => true });
  const main = KIND_STYLE[RoadKind.secondary].widthM / 2;
  assert.equal(walls.trees.length + bikes(walls.vehicles).filter((b) => Math.abs(b.x - 60) > 6 && Math.abs(b.x + 100) > 6 && Math.abs(b.z) > main).length, 0);
});

test('停車場車格與地面著色器用同一組公式', () => {
  for (const s of ['tdZone(pos, 420.0, id, dir)', 'q / vec2(17.0, 23.0)', 'r < 0.42', 'step(0.10, r)', 'abs(y - 4.0), abs(y - 17.0)', 'fract(q.x / 2.5 + 0.5)']) assert.ok(LAND_PARS_GLSL.includes(s), `著色器已改：${s}`);
  const r = { minX: 0, minZ: 0, maxX: 480, maxZ: 480 };
  const bays = parkingBays(r, () => 1, () => false);
  assert.ok(bays.length > 200, `車格 ${bays.length}`);
  for (const b of bays) {
    const t = townZone(b.x, b.z);
    const row = ((t.qz % 23) + 23) % 23;
    assert.ok(Math.min(Math.abs(row - 4), Math.abs(row - 17)) < 0.01, `不在車格列上 ${row}`);
    const across = ((t.qx % 2.5) + 2.5) % 2.5;
    assert.ok(Math.abs(across - 1.25) < 0.01, `沒有對齊格線 ${across}`);
  }
  assert.equal(new Set(bays.map((b) => `${b.x.toFixed(1)},${b.z.toFixed(1)}`)).size, bays.length, '車格重複');
  assert.equal(parkingBays(r, () => 0, () => false).length, 0, '市中心以外沒有車格線');
  assert.equal(parkingBays(r, () => 1, () => true).length, 0, '石板廣場不停車');
  const parked: ParkedVehicle[] = [];
  planLots(bays, new RoadGrid(LINES, r), OPEN, parked);
  assert.ok(parked.length > bays.length * 0.3 && parked.length < bays.length * 0.85, `停車 ${parked.length}／${bays.length}`);
});

test('號誌路口：行道樹不遮號誌，停車避開停止線與行人穿越道', () => {
  const grid = new RoadGrid(LINES, CELL, [60, 0]);
  const { trees, vehicles } = planStreets(CELL, LINES, grid, OPEN, false);
  const from = (p: { x: number; z: number }) => Math.hypot(p.x - 60, p.z);
  assert.ok(Math.min(...trees.map(from)) >= 20, `樹 ${Math.min(...trees.map(from))}`);
  assert.ok(Math.min(...vehicles.map(from)) > 12, `車 ${Math.min(...vehicles.map(from))}`);
  assert.ok(Math.min(...plan(CELL).vehicles.map(from)) < 12, '沒有號誌時路口附近可停車');
});

test('招牌：與牆面垂直、在行人頭頂以上、圖樣在貼圖範圍內', () => {
  const out: StreetSign[] = [];
  const grid = new RoadGrid(LINES, CELL);
  const wall = KIND_STYLE[RoadKind.secondary].widthM / 2 + 3.4;
  for (let i = 0; i < 20; i++) planSigns({ x: -230 + i * 23, z: wall, y: 5, nx: 0, nz: -1, w: 18 }, grid, SIGN_ARTS.length, out);
  assert.ok(out.length > 15, `招牌 ${out.length}`);
  for (const s of out) {
    assert.ok(Math.abs(s.nx * 0 + s.nz * -1) < 1e-6, '招牌應垂直於牆面');
    assert.ok(s.lift >= 3.7 && s.z < wall && wall - s.z < 1.2);
    assert.ok(s.art >= 0 && s.art < SIGN_COLS * SIGN_ROWS);
  }
  assert.equal(SIGN_ARTS.length, SIGN_COLS * SIGN_ROWS);
});

test('廣場樹在矩形內，且避開房屋', () => {
  const q = { x: 0, z: 60, ux: 1, uz: 0, hw: 40, hd: 12 };
  const trees: StreetTree[] = [];
  planPlaza(q, new RoadGrid([], CELL), () => true, trees);
  assert.ok(trees.length > 6, `棵數 ${trees.length}`);
  for (const t of trees) assert.ok(Math.abs(t.x) <= 40 && Math.abs(t.z - 60) <= 12);
  const blocked: StreetTree[] = [];
  planPlaza(q, new RoadGrid([], CELL), () => false, blocked);
  assert.equal(blocked.length, 0);
});

test('停放車輛模型：三級細節遞減，停放的機車沒有騎士', () => {
  const g = createParkedGeometries();
  const tris = g.map((l) => l.map((m) => (m.index ? m.index.count : m.getAttribute('position').count) / 3));
  tris.forEach((l, i) => {
    assert.equal(l.length, 3);
    assert.ok(l[1] < l[0] && l[2] < l[1] && l[2] <= 60, `${PARKED_TYPES[i]} ${l}`);
  });
  const bike = g[PARKED_TYPES.indexOf(VEHICLE.scooter)][0];
  bike.computeBoundingBox();
  assert.ok(bike.boundingBox!.max.y < 1.3, `機車高 ${bike.boundingBox!.max.y}`);
  assert.ok(CAR_LODS[0] < CAR_LODS[1] && BIKE_LODS[0] < BIKE_LODS[1]);
});
