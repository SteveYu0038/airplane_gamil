// 平交道（第六輪補修二十七）：位置推算、鋪面、警報時序與車輛停等
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSolidSink } from '../roads/bridgeMesh';
import { CarriagewayFinder } from '../roads/carriageway';
import { HoldFlow, type HoldLane, type HoldSource } from '../roads/crossingFlow';
import { BenchPlanner } from '../roads/roadBench';
import { RoadKind, isRailway, parseRoadTile, type RoadLine } from '../roads/roadTiles';
import { emitWalls } from '../roads/roadWalls';
import { SignalPlanner } from '../roads/signalPlan';
import { CAR_STRIDE, routeStops } from '../roads/trafficPlan';
import { crossingLanes } from '../roads/trafficSystem';
import { crossingLevels, crossingRaise } from './crossingLevels';
import { DeckPart, buildDeck, createBarGeometry, createMachineGeometry, createPostGeometry, type DeckSink } from './crossingMesh';
import { CrossingPlanner, GATE_M, POST_M, STOP_M, clearSignals, type Crossing } from './crossingPlan';
import { portalSpots } from './crossingSystem';
import { CLEAR_S, FLASH_S, WARN_S, crossingState } from './crossingTiming';
import { TRAIN_SPECS, Timetable, parseTrains } from './trainSchedule';

const DIR = 'public/world/roads/v07';
const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8')) as { origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
const line = (kind: number, pts: number[], more: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: Float32Array.from(pts), ...more });
const plan = (lines: RoadLine[]): Crossing[] => {
  const p = new CrossingPlanner(lines);
  assert.ok(p.step(() => false));
  return p.crossings;
};
const load = (key: string): RoadLine[] => {
  const [ix, iz] = key.split('_').map(Number);
  const m = manifest;
  const { lines } = parseRoadTile(new Uint8Array(readFileSync(`${DIR}/r_${key}.bin`)).buffer, m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m, m.unit_m);
  new CarriagewayFinder(lines).step(() => false);
  return lines;
};

test('平面道路與地面鐵路相交處成為平交道；橋梁、高鐵、並行與斷頭路不算', () => {
  const rail = line(RoadKind.railDouble, [-100, 0, 100, 0]);
  const road = line(RoadKind.secondary, [0, -80, 0, 80]);
  const [c, ...rest] = plan([rail, road]);
  assert.equal(rest.length, 0);
  assert.equal(c.tracks.length, 2);
  assert.deepEqual(c.tracks.map((t) => Math.round(t.u * 10) / 10), [-2, 2]);
  assert.ok(c.guarded && c.wired && !c.oneWay);
  assert.equal(c.half, 4);
  assert.equal(plan([line(RoadKind.highSpeed, [-100, 0, 100, 0]), road]).length, 0);
  assert.equal(plan([{ ...rail, bridge: true }, road]).length, 0);
  assert.equal(plan([rail, { ...road, bridge: true }]).length, 0);
  assert.equal(plan([rail, line(RoadKind.secondary, [-80, -10, 80, 10])]).length, 0);
  assert.equal(plan([rail, line(RoadKind.minor, [0, 0, 0, 80])]).length, 0);
  // 路在鐵路處斷成兩條線仍是一處
  const [split, ...more] = plan([rail, line(RoadKind.secondary, [0, -80, 0, 0]), line(RoadKind.secondary, [0, 0, 0, 80])]);
  assert.equal(more.length, 0);
  assert.equal(split.roads.length, 2);
  assert.equal(split.tracks.length, 2);
  // 相鄰的單線併成一處；分隔道路的兩個方向各自一處
  assert.equal(plan([line(RoadKind.railWired, [-100, 0, 100, 0]), line(RoadKind.railWired, [-100, 5, 100, 5]), road])[0].tracks.length, 2);
  assert.equal(plan([rail, line(RoadKind.primary, [0, -80, 0, 80]), line(RoadKind.primary, [-9, 80, -9, -80])]).length, 2);
});

test('停止線、遮斷桿與警報機由外而內依序排列，斜交時也不侵入軌道', () => {
  for (const x of [0, 40, 80]) {
    const [c] = plan([line(RoadKind.railDouble, [-100, 0, 100, 0]), line(RoadKind.secondary, [-x, -80, x, 80])]);
    for (const { stop, line: at, gate, post } of c.approaches) {
      const off = (p: { x: number; z: number }) => Math.hypot(p.x - c.x, p.z - c.z);
      assert.ok(Math.abs(off(at) - Math.abs(stop)) < 1e-3 && off(post) < off(at) && off(gate) < off(post));
      // 路緣處的停止線離鋼軌至少 3 m
      for (const v of [-c.half, c.half]) {
        const [px, pz] = [c.x + c.dx * stop - c.dz * v, c.z + c.dz * stop + c.dx * v];
        assert.ok(Math.abs(pz) - 2 - 0.5335 >= 3 - 1e-6, `${px},${pz}`);
      }
    }
  }
  assert.ok(GATE_M < POST_M && POST_M < STOP_M);
});

test('路在鐵路旁轉折時，停止線與遮斷桿仍以路面為中心', () => {
  const [c] = plan([line(RoadKind.railDouble, [-100, 0, 100, 0]), line(RoadKind.secondary, [-60, -60, 0, 0, 0, 80])]);
  const [a, b] = c.approaches;
  assert.ok(Math.abs(a.line.x - a.line.z) < 1e-3 && a.line.x < -4, `${a.line.x},${a.line.z}`);
  assert.ok(Math.abs(b.line.x) < 1e-3 && b.line.z > 5);
  assert.ok(Math.abs(a.gate.dx - Math.SQRT1_2) < 1e-3 && Math.abs(b.gate.dz - 1) < 1e-3);
  // 平交道本身取前後的平均方向
  assert.ok(c.dx > 0.3 && c.dx < 0.45);
});

test('真實資料：平交道的數量合理，每處都有道路與軌道', () => {
  const lines = load('2_11');
  const list = plan(lines);
  assert.ok(list.length > 20 && list.length < 80, `${list.length}`);
  for (const c of list) {
    assert.ok(c.tracks.length >= 1 && c.tracks.length <= 8 && c.roads.length >= 1);
    for (const t of c.tracks) assert.ok(isRailway(lines[t.line].kind));
    for (const r of c.roads) assert.ok(lines[r.line].kind <= RoadKind.minor);
    assert.ok(Math.abs(Math.hypot(c.dx, c.dz) - 1) < 1e-4 && c.half > 1 && c.half <= 5);
  }
});

test('鋪面朝上、蓋滿軌道並接回路面', () => {
  const [c] = plan([line(RoadKind.railDouble, [-100, 0, 100, 0]), line(RoadKind.secondary, [-30, -80, 30, 80])]);
  const s: DeckSink = { pos: [], deck: [], index: [] };
  buildDeck(c, { rail: () => 5, road: () => 4.6 }, 0, 0, s);
  let area = 0;
  for (let i = 0; i < s.index.length; i += 3) {
    const [a, b, d] = [0, 1, 2].map((k) => s.pos.slice(s.index[i + k] * 3, s.index[i + k] * 3 + 3));
    const y = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]);
    assert.ok(y > 0, '三角面朝上');
    area += y / 2;
  }
  assert.ok(area > 80 && area < 220, `${area}`);
  // 兩股軌道的鋪面版與兩側的停止線（雙股各兩條）
  const parts = Array.from({ length: s.deck.length / 4 }, (_, i) => s.deck[i * 4]);
  assert.equal(parts.filter((p) => p === DeckPart.panel).length, 12);
  assert.equal(parts.filter((p) => p === DeckPart.line).length, 16);
  for (let i = 0; i < parts.length; i++) assert.ok(s.pos[i * 3 + 1] >= 4.6 && s.pos[i * 3 + 1] <= 5.1);
});

test('設備的外形：警報機高約 4 m、燈箱底部離地 2.4 m 以上', () => {
  const post = createPostGeometry();
  post.computeBoundingBox();
  assert.ok(post.boundingBox!.max.y > 3.9 && post.boundingBox!.max.y < 4.3 && post.boundingBox!.min.y === 0);
  const gear = post.getAttribute('aGear');
  let low = Infinity;
  for (let i = 0; i < gear.count; i++) if (gear.getX(i) >= 3 && gear.getX(i) <= 4) low = Math.min(low, post.getAttribute('position').getY(i));
  assert.ok(low > 2.4);
  for (const g of [post, createMachineGeometry(), createBarGeometry()]) assert.ok(g.index!.count / 3 < 400);
});

test('限高門設在大路兩側的路段上，跨過整個路面', () => {
  const lines = [line(RoadKind.railDouble, [-100, 0, 100, 0]), line(RoadKind.secondary, [0, -80, 0, 80])];
  const spots = portalSpots(plan(lines)[0], lines);
  assert.equal(spots.length, 2);
  for (const p of spots) {
    const [a, b] = [p.x, p.x + p.ax * p.length];
    assert.ok(Math.min(a, b) < -4 && Math.max(a, b) > 4 && Math.abs(Math.abs(p.z) - 17) < 0.1);
  }
  // 路太短或沒有電車線時不設
  assert.equal(portalSpots(plan([lines[0], line(RoadKind.secondary, [0, -15, 0, 15])])[0], [lines[0], line(RoadKind.secondary, [0, -15, 0, 15])]).length, 0);
});

test('到達時間與位置互為反函數；警報在列車到達前開始、車尾離開後解除', () => {
  const spec = TRAIN_SPECS.commuter;
  const length = spec.cars * spec.pitch;
  const table = new Timetable(9000, [2000, 2600, 6000], spec, length);
  for (let s = 5; s < 9000; s += 37) assert.ok(Math.abs(table.at(table.reach(s)) - s) < 0.01, `${s}`);
  const from = table.reach(4000) - WARN_S;
  const w = { from, headway: 170, hold: table.reach(4000 + length) + CLEAR_S - from };
  assert.ok(!crossingState([w], from - 1).closed && crossingState([w], from + 1).closed);
  // 列車到達時遮斷桿已放下，離開後升起
  assert.equal(crossingState([w], from + WARN_S - 3).gate, 1);
  assert.equal(crossingState([w], from + w.hold + 8).gate, 0);
  // 每個班距重複
  assert.ok(Math.abs(crossingState([w], from + 9).gate - crossingState([w], from + 9 + 170 * 5).gate) < 1e-6);
  // 前一班離開時後一班已在警報：不升起
  const next = { ...w, from: from + w.hold - 15 };
  assert.deepEqual(crossingState([w, next], from + w.hold + 1), { closed: true, gate: 1 });
  assert.ok(60 / FLASH_S >= 40 && 60 / FLASH_S <= 50);
});

test('真實路線：有列車經過的平交道關閉時間不超過六成', () => {
  const routes = parseTrains(JSON.parse(readFileSync(`${DIR}/trains.json`, 'utf8')));
  assert.ok(routes.length > 30);
  const spec = TRAIN_SPECS.commuter;
  const hold = WARN_S + CLEAR_S + (spec.cars * spec.pitch) / spec.speed;
  assert.ok((hold * 2) / spec.headway < 0.6);
});

test('車輛在關閉的平交道前停成一列，開放後追回原本的位置', () => {
  const total = 2000;
  const v = 12;
  const cars = Array.from({ length: 12 }, (_, i) => ({ index: i, length: 4.6 }));
  const lane: HoldLane = { stops: [{ s: 900, crossing: 0 }], cars, gapM: 1.9 };
  const flow = new HoldFlow(cars.length);
  let t = 0;
  let shut = false;
  const free = (i: number) => (((840 - i * 40 + v * t) % total) + total) % total;
  const at = (i: number) => (free(i) - flow.lag[i] + total) % total;
  const source: HoldSource = { at: free, free: () => v, shown: (i) => i !== 5, loops: () => true, closed: () => shut };
  const run = (s: number, check?: () => void) => {
    for (let k = 0; k < s * 30; k++) {
      t += 1 / 30;
      flow.active = false;
      flow.step(lane, total, 1 / 30, source);
      check?.();
    }
  };
  run(2);
  assert.ok(flow.lag.every((l) => l === 0));
  shut = true;
  const order = () => {
    for (let i = 1; i < cars.length; i++) {
      if (i === 5 || at(i) > 1500) continue;
      const lead = i === 6 ? 4 : i - 1;
      const gap = (at(lead) - at(i) + total) % total;
      assert.ok(gap > 4.6 + 1, `${i}：車距 ${gap}`);
    }
  };
  run(30, order);
  const stopped = cars.map((c) => at(c.index)).filter((s, i) => i !== 5 && s < 900 && s > 800);
  assert.ok(stopped.length >= 5, `停等 ${stopped.length}`);
  assert.ok(Math.max(...stopped) < 900 - 2.3 && Math.max(...stopped) > 895);
  assert.ok(flow.active && flow.braking.some((b) => b === 1));
  shut = false;
  run(130, order);
  assert.ok(flow.lag.every((l) => l === 0), '全部追回');
  assert.ok(!flow.active);
});

test('路線上的停止線依行車方向換算', () => {
  const lines = [line(RoadKind.railDouble, [-100, 0, 100, 0]), line(RoadKind.tertiary, [0, -200, 0, 0]), line(RoadKind.tertiary, [0, 300, 0, 0])];
  const crossings = plan(lines);
  const cars = [0, 10, 0.5, 0.1, 0, 0, 0, -10, 0.5, 0.1, 0, 0];
  assert.equal(cars.length / CAR_STRIDE, 2);
  // 路線：由 z = −200 走到 z = 300
  const lanes = crossingLanes([{ line: 1, back: false }, { line: 2, back: true }], lines, crossings, cars);
  assert.equal(lanes.length, 2);
  const [ahead, against] = lanes;
  assert.ok(Math.abs(ahead.stops[0].s - (200 - 2 - STOP_M)) < 0.05, `${ahead.stops[0].s}`);
  assert.ok(Math.abs(against.stops[0].s - (300 - 2 - STOP_M)) < 0.05, `${against.stops[0].s}`);
});

test('路口緊鄰平交道：號誌桿不立在軌道旁，紅燈時車輛停在平交道之前', () => {
  const lines = [line(RoadKind.railDouble, [-100, 0, 100, 0]), line(RoadKind.secondary, [0, 10, 0, -150]), line(RoadKind.secondary, [0, 10, 0, 150]), line(RoadKind.secondary, [-90, 10, 0, 10]), line(RoadKind.secondary, [0, 10, 90, 10])];
  const signals = new SignalPlanner(lines, [0, 10]);
  assert.ok(signals.step(() => false));
  const crossings = plan(lines);
  assert.equal(crossings.length, 1);
  clearSignals(crossings, signals.junctions, lines);
  const [j] = signals.junctions;
  assert.ok(j.posts.length >= 3);
  for (const p of j.posts) assert.ok(Math.abs(p.z) > 4.7, `${p.x},${p.z}`);
  const stops = routeStops([{ line: 1, back: true }], lines)[0].cars;
  // 沿 +z 行駛，停止線在 z = −(2 + 4.3) 之前
  assert.equal(stops.length, 1);
  assert.ok(Math.abs(stops[0].s - (150 - 2 - STOP_M)) < 0.1, `${stops[0].s}`);
  // 其他路臂不變
  assert.ok(j.arms.filter((a) => a.marks > 0).length === 3);
});

test('坡地平交道：路面漸升到軌面，擋土牆在平交道處斷開', () => {
  // 往 +x 上升的山坡：沿 z 的鐵路取靠山側的高度，比橫越的道路高
  const ground = (x: number) => 100 + x * 0.3;
  const lines = [line(RoadKind.railDouble, [0, -150, 0, 150]), line(RoadKind.residential, [-120, 0, 120, 0])];
  const rect = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
  const crossings = plan(lines);
  const bench = new BenchPlanner(rect, ground);
  const before = new BenchPlanner(rect, ground);
  bench.adjuster = crossingLevels(crossings, lines, ground);
  const [rail, road, old] = [bench.of(lines[0])!, bench.of(lines[1])!, before.of(lines[1])!];
  const top = rail.edge(150, ground(0));
  assert.ok(top - old.edge(120, ground(0)) > 0.5, '調整前軌面較高');
  // 鋪面範圍內都與軌面同高，不隨山坡傾斜
  for (const x of [-3.4, -2, 0, 2, 3.4]) assert.ok(Math.abs(road.edge(120 + x, ground(x)) - top) < 0.12, `${x}: ${road.edge(120 + x, ground(x))}、${top}`);
  // 遠處不變；山坡本身的坡度 0.3，引道另外增加的坡度有限
  for (const s of [20, 60, 180, 220]) assert.equal(road.raised(s), 0);
  for (let s = 60; s < 180; s++) assert.ok(Math.abs(road.level(s + 1) - road.level(s)) < 0.46, `${s}`);
  assert.ok(road.stops().length >= 8);
  // 鐵路的擋土牆不橫在路上，離開路面後照常
  const sink = createSolidSink();
  emitWalls(sink, lines[0], rail, ground, () => false);
  const zs = Array.from({ length: sink.pos.length / 3 }, (_, i) => Math.abs(sink.pos[i * 3 + 2]));
  assert.ok(zs.length > 0 && Math.min(...zs) > crossings[0].half && Math.min(...zs) < crossings[0].half + 1.5, `${Math.min(...zs)}`);
});

test('平地道路升到軌面時也有路基；高差太大或太小都不調整', () => {
  const lines = [line(RoadKind.railDouble, [0, -150, 0, 150]), line(RoadKind.residential, [-120, 0, 120, 0])];
  const [c] = plan(lines);
  const at = (rail: number) => crossingRaise(c, lines, () => 10, (ln) => (ln === lines[0] ? { edge: () => rail } : null))?.points ?? null;
  assert.equal(at(10.05), null);
  assert.equal(at(13), null);
  const up = at(11)!;
  assert.ok(up.every(([u], i) => i === 0 || u >= up[i - 1][0]) && up[0][1] === 0 && up[up.length - 1][1] === 0);
  // 路面略低於軌面，鋪面才不會被蓋住
  assert.ok(Math.abs(Math.max(...up.map(([, e]) => e)) - 0.95) < 1e-6);
  // 節點就在旁邊：引道不超過路的端點
  const short = [lines[0], line(RoadKind.residential, [-120, 0, 8, 0])];
  const near = crossingRaise(plan(short)[0], short, () => 10, (ln) => (ln === short[0] ? { edge: () => 11 } : null))!.points;
  assert.ok(near[near.length - 1][0] <= 8 + 1e-6 && near[near.length - 1][1] === 0);
});

test('平交道緊鄰路口：節點與相接的各條路一起升降，引道延續到路口之後', () => {
  // 鐵路比地面高 1 m；路口離軌道 6 m，另一端的節點接橋梁
  const rail = line(RoadKind.railDouble, [0, -150, 0, 150]);
  const roads = [line(RoadKind.residential, [-120, 0, 6, 0]), line(RoadKind.residential, [6, 0, 100, 0]), line(RoadKind.residential, [6, 0, 6, 8]), line(RoadKind.residential, [6, 8, 6, 90]), line(RoadKind.residential, [6, 8, 100, 0])];
  const lines = [rail, ...roads];
  const high = { edge: () => 11 };
  const [c] = plan(lines);
  const adjust = crossingLevels([c], lines, () => 10);
  const raises = roads.map((l) => adjust(l, (o) => (o === rail ? high : null))?.raises ?? []);
  /** 沿線距離 s 處的升降量 */
  const at = (i: number, s: number): number => {
    let out = 0;
    for (const p of raises[i]) for (let k = 1; k < p.length; k++) if (s >= p[k - 1][0] - 1e-6 && s <= p[k][0] + 1e-6) out = Math.max(out, p[k - 1][1] + ((p[k][1] - p[k - 1][1]) * (s - p[k - 1][0])) / (p[k][0] - p[k - 1][0] || 1));
    return out;
  };
  const node = at(0, 126);
  assert.ok(node > 0.5 && node < 1, `${node}`);
  assert.ok(Math.abs(at(1, 0) - node) < 1e-6 && Math.abs(at(2, 0) - node) < 1e-6);
  // 第二個節點：由兩條路到達，取最短距離，三條路同高
  const next = at(2, 8);
  assert.ok(next > 0.05 && next < node, `${next}`);
  assert.ok(Math.abs(at(3, 0) - next) < 1e-6 && Math.abs(at(4, 0) - next) < 1e-6);
  assert.ok(at(1, 40) === 0 && at(3, 40) === 0);
  // 相接的是橋梁時，節點不動，引道在節點前結束
  const fixed = [rail, roads[0], { ...roads[1], bridge: true }];
  const [end] = crossingLevels(plan(fixed), fixed, () => 10)(fixed[1], (o) => (o === rail ? high : null))!.raises;
  assert.equal(end[end.length - 1][1], 0);
  // 死巷維持軌面的高度；在分塊邊界上切斷時則要降回原高度
  const stub = [rail, line(RoadKind.residential, [-120, 0, 6, 0])];
  const last = (rect?: { minX: number; maxX: number; minZ: number; maxZ: number }) => crossingLevels(plan(stub), stub, () => 10, rect)(stub[1], (o) => (o === rail ? high : null))!.raises[0].at(-1)!;
  assert.ok(last()[1] > 0.5);
  assert.equal(last({ minX: -500, maxX: 6, minZ: -500, maxZ: 500 })[1], 0);
});

test('輕軌穿過號誌路口：車輛停在路口的停止線，路口中央不畫停止線', () => {
  const lines = [line(RoadKind.lightRailDouble, [-100, 3, 100, 3]), line(RoadKind.secondary, [0, 0, 0, -150]), line(RoadKind.secondary, [0, 0, 0, 150]), line(RoadKind.secondary, [-90, 0, 0, 0]), line(RoadKind.secondary, [0, 0, 90, 0])];
  const signals = new SignalPlanner(lines, [0, 0]);
  assert.ok(signals.step(() => false));
  const crossings = plan(lines);
  assert.equal(crossings.length, 1);
  clearSignals(crossings, signals.junctions, lines);
  assert.ok(crossings[0].approaches.every((a) => !a.painted));
  const legs = [{ line: 1, back: true }, { line: 2, back: false }];
  const cars = [0, 10, 0.5, 0.1, 0, 0];
  const [lane] = crossingLanes(legs, lines, crossings, cars);
  const [red] = routeStops(legs, lines)[0].cars;
  assert.ok(Math.abs(lane.stops[0].s - red.s) < 1e-3, `${lane.stops[0].s}、${red.s}`);
});
