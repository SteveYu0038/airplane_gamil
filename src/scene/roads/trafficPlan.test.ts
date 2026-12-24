import test from 'node:test';
import assert from 'node:assert/strict';
import { JunctionPlanner } from './roadJunctions';
import { RoadKind, type RoadLine } from './roadTiles';
import { FLOW_PER_CYCLE, FLOW_WRAP, flowAt } from './signalFlow';
import { SignalPlanner, stopOffset } from './signalPlan';
import {
  CAR_STRIDE,
  CYCLE_S,
  FLOW_CODE,
  PATH_STRIDE,
  RouteChainer,
  VEHICLE,
  VEHICLE_SIZE,
  carAt,
  carPose,
  packPath,
  placeCars,
  routeLanes,
  routeStops,
  routeTotal,
  sampleRoute,
  timeFactor,
  trafficRatio,
  unpackDensity,
  unpackHalf,
  type CarPose,
  type LineSurface,
  type Route,
} from './trafficPlan';

const road = (kind: number, pts: number[], extra: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts), ...extra });
const chain = (lines: RoadLine[]) => {
  const j = new JunctionPlanner(lines);
  j.step(() => false);
  const c = new RouteChainer(lines, (l, e) => j.onward(l, e));
  while (!c.step(() => true));
  return c.routes;
};
const flat = (over: Partial<LineSurface> = {}): LineSurface => ({ height: () => 10, width: () => 10, hidden: () => false, ...over });
const newPose = (): CarPose => ({ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, scale: 0 });

function build(lines: RoadLine[], surface = (_: number) => flat(), dark = 0) {
  const legs = chain(lines)[0];
  const total = routeTotal(legs, lines);
  const n = Math.ceil(total / 8);
  const route: Route = { offset: 3, n, total, kind: lines[legs[0].line].kind, lanes: routeLanes(legs, lines) };
  const path = new Float32Array((n + 4) * PATH_STRIDE);
  sampleRoute(legs, lines, surface, () => dark, path, route, 0, 0);
  return { legs, route, path };
}

test('路線：雙向道路可以反向串接，路口沿主線前進，支線自成一條', () => {
  const lines = [road(RoadKind.secondary, [0, 0, 300, 0]), road(RoadKind.secondary, [600, 0, 300, 0]), road(RoadKind.tertiary, [300, 0, 300, 400])];
  const routes = chain(lines);
  assert.equal(routes.length, 2);
  assert.deepEqual(routes[0], [{ line: 0, back: false }, { line: 1, back: true }]);
  assert.deepEqual(routes[1], [{ line: 2, back: false }]);
});

test('路線：單向道路只能首尾相接，不與雙向道路混接，總長有上限', () => {
  const one = { oneway: true };
  const joined = chain([road(RoadKind.primary, [0, 0, 300, 0], one), road(RoadKind.primary, [300, 0, 600, 0], one)]);
  assert.deepEqual(joined, [[{ line: 0, back: false }, { line: 1, back: false }]]);
  assert.equal(chain([road(RoadKind.primary, [0, 0, 300, 0], one), road(RoadKind.primary, [600, 0, 300, 0], one)]).length, 2);
  assert.equal(chain([road(RoadKind.primary, [0, 0, 300, 0], one), road(RoadKind.primary, [300, 0, 600, 0])]).length, 2);
  assert.equal(chain([road(RoadKind.trunk, [0, 0, 300, 0]), road(RoadKind.primary, [300, 0, 600, 0], one)]).length, 2);
  const long = chain(Array.from({ length: 12 }, (_, i) => road(RoadKind.motorway, [i * 1000, 0, i * 1000 + 1000, 0])));
  assert.ok(long.length >= 3 && long.every((r) => r.length <= 5));
  // 巷道沒有車流
  assert.equal(chain([road(RoadKind.residential, [0, 0, 300, 0])]).length, 0);
});

test('取樣：等距、端點在兩端、反向的線由終點讀起，隱藏的位置密度為 0', () => {
  const lines = [road(RoadKind.secondary, [0, 0, 100, 0]), road(RoadKind.secondary, [200, 0, 100, 0])];
  // 第二條線的高度依該線自己的沿線距離
  const { route, path } = build(lines, (id) => flat({ height: (s) => (id ? 100 + s : s), hidden: (_, x) => x > 150 }));
  const at = (k: number) => Array.from(path.slice((route.offset + k) * PATH_STRIDE, (route.offset + k + 1) * PATH_STRIDE));
  assert.equal(route.total, 200);
  assert.deepEqual(at(0).slice(0, 3), [0, 0, 0]);
  assert.ok(Math.abs(at(route.n)[0] - 200) < 1e-3 && Math.abs(at(route.n)[1] - 100) < 1e-3, '終點是第二條線的起點');
  for (let k = 1; k <= route.n; k++) assert.ok(Math.abs(at(k)[0] - at(k - 1)[0] - 8) < 1e-3);
  assert.equal(unpackDensity(at(2)[3]), 1);
  assert.equal(unpackDensity(at(route.n)[3]), 0);
  assert.ok(Math.abs(unpackHalf(packPath(0.37, 4.4)) - 4.4) < 1e-6 && unpackDensity(packPath(0.37, 4.4)) === 0.37);
});

test('車流密度：市區最多，農地次之，山區最少；黃昏為尖峰，夜間較少', () => {
  for (const k of [1, 2, 3, 4, 5]) assert.ok(trafficRatio(k, 0) === 1 && trafficRatio(k, 0.5) > trafficRatio(k, 1) && trafficRatio(k, 1) > 0);
  assert.ok(Math.abs(timeFactor(0) - 0.85) < 1e-9 && Math.abs(timeFactor(0.6) - 1) < 1e-9 && Math.abs(timeFactor(1) - 0.65) < 1e-9);
});

test('車輛：同車道前後不重疊，單向道路全部順向，雙向道路兩個方向都有，循環時不跳動', () => {
  for (const lanes of [0, 1, 2, 3]) {
    const route: Route = { offset: 0, n: 400, total: 3200, kind: lanes === 3 ? RoadKind.motorway : RoadKind.primary, lanes };
    const out: number[] = [];
    placeCars(out, route, 1, 0, 7);
    const cars = Array.from({ length: out.length / CAR_STRIDE }, (_, i) => out.slice(i * CAR_STRIDE, (i + 1) * CAR_STRIDE));
    assert.ok(cars.length > 60 && cars.length < 480, `${lanes}: ${cars.length}`);
    assert.equal(cars.some((c) => c[1] < 0), lanes === 0);
    const byLane = new Map<string, number[][]>();
    for (const c of cars) {
      const key = `${Math.sign(c[1])}/${c[2] > 0.8 ? '機車' : c[2] > 0.25 ? '右' : c[2] < -0.25 ? '左' : '中'}`;
      byLane.set(key, [...(byLane.get(key) ?? []), c]);
    }
    assert.equal(byLane.size, lanes === 3 ? 3 : lanes === 0 ? 4 : lanes + 1, '各車道加機車');
    for (const list of byLane.values()) {
      assert.equal(new Set(list.map((c) => c[1])).size, 1, '同車道車速相同');
      list.sort((a, b) => a[0] - b[0]);
      list.forEach((c, i) => {
        const next = list[(i + 1) % list.length];
        const gap = (next[0] - c[0] + 3200) % 3200;
        const need = (VEHICLE_SIZE[c[4]][0] + VEHICLE_SIZE[next[4]][0]) / 2;
        assert.ok(list.length === 1 || gap > need, `間距 ${gap} 小於 ${need}`);
      });
    }
    const [p, v] = cars[0];
    assert.ok(Math.abs(carAt(p, v, 3200, 0) - carAt(p, v, 3200, CYCLE_S)) < 1e-3 || Math.abs(Math.abs(carAt(p, v, 3200, 0) - carAt(p, v, 3200, CYCLE_S)) - 3200) < 1e-3);
  }
  // 太短的路線不放車
  const none: number[] = [];
  placeCars(none, { offset: 0, n: 5, total: 40, kind: RoadKind.primary, lanes: 0 }, 1, 0, 7);
  assert.equal(none.length, 0);
});

test('國道的重型車（大貨車、聯結車）約占一成，且多在外側車道', () => {
  const out: number[] = [];
  for (let s = 0; s < 40; s++) placeCars(out, { offset: 0, n: 500, total: 4000, kind: RoadKind.motorway, lanes: 3 }, 1, 0.3, s);
  let [all, heavy, inner] = [0, 0, 0];
  for (let i = 0; i < out.length; i += CAR_STRIDE) {
    all++;
    if (out[i + 4] !== VEHICLE.truck && out[i + 4] !== VEHICLE.trailer) continue;
    heavy++;
    if (out[i + 2] < -0.3) inner++;
  }
  assert.ok(heavy / all > 0.08 && heavy / all < 0.13, `${heavy / all}`);
  assert.ok(inner / heavy < 0.1);
});

test('位置：靠右行駛，車頭朝行進方向，上坡時車身仰起；路線兩端與隧道內縮小到消失', () => {
  const { route, path } = build([road(RoadKind.secondary, [0, 0, 400, 0])], () => flat({ height: (s) => s * 0.1, hidden: (_, x) => x > 300 && x < 340 }));
  const at = (s: number, dir: number, gate = 0.5) => ({ ...carPose(path, route, s, dir, 0.5, 2.5, gate, 1, newPose()) });
  const east = at(200, 1);
  assert.ok(Math.abs(east.x - 200) < 1e-3 && Math.abs(east.z - 2.2) < 0.02 && Math.abs(east.y - 20) < 1e-3);
  assert.ok(east.dx > 0.99 && Math.abs(east.dy / east.dx - 0.1) < 1e-3 && east.scale === 1);
  const west = at(200, -1);
  assert.ok(west.z < -2.1 && west.dx < -0.99 && west.dy < 0);
  assert.ok(at(7, 1).scale > 0.4 && at(7, 1).scale < 0.6);
  assert.equal(at(320, 1).scale, 0);
  assert.equal(at(200, 1, 1.01).scale, 0, '門檻高於當地車流');
});

test('單向路面：車道落在中央切齊後的行車範圍內', () => {
  const left = new Float32Array(26).fill(2);
  const { route, path } = build([road(RoadKind.primary, [0, 0, 400, 0], { oneway: true, lanes: 2, left, leftStep: 16 })]);
  assert.equal(route.lanes, 2);
  const at = (lateral: number) => carPose(path, route, 200, 1, lateral, 2.5, 0.5, 1, newPose()).z;
  // 右側（+z）邊線 4.4 m、左側邊線 1.7 m
  assert.ok(Math.abs(at(1) - 4.4) < 0.02 && Math.abs(at(-1) + 1.7) < 0.02, `${at(1)} ${at(-1)}`);
});

/** 省道上有兩個號誌路口，支線為鄉道 */
const signalized = () => {
  const lines = [
    road(RoadKind.primary, [0, 0, 400, 0]),
    road(RoadKind.primary, [900, 0, 400, 0]), // 資料方向相反
    road(RoadKind.primary, [900, 0, 1500, 0]),
    road(RoadKind.tertiary, [400, -300, 400, 0]),
    road(RoadKind.tertiary, [400, 0, 400, 300]),
    road(RoadKind.tertiary, [900, -300, 900, 0]),
    road(RoadKind.tertiary, [900, 0, 900, 300]),
  ];
  new SignalPlanner(lines, [400, 0, 900, 0]).step(() => false);
  const legs = chain(lines).find((r) => r.some((l) => l.line === 0))!;
  return { lines, legs, total: routeTotal(legs, lines) };
};

test('停止線：兩個行車方向各自排列，位置在路口之前；汽車停在機慢車停等區之後', () => {
  const { lines, legs, total } = signalized();
  assert.equal(total, 1500);
  const stops = routeStops(legs, lines);
  // 路線可能由任一端開始
  const flip = legs[0].line !== 0;
  for (const [d, side] of stops.entries()) {
    assert.equal(side.cars.length, 2);
    const nodes = (d === 0) !== flip ? [400, 900] : [600, 1100];
    side.cars.forEach((g, i) => {
      const arm = lines.flatMap((l) => l.signals ?? []).find((a) => a && a.greenAt === g.greenAt && a.marks)!;
      const back = nodes[i] - g.s;
      assert.ok(back > stopOffset(arm.marks, false) && back < 25, `距路口中心 ${back} m`);
      assert.ok(side.scooters[i].s > g.s + 2, '機車停在前面');
    });
  }
});

test('有號誌的車道改用時間表格：每輛車的位置連續、在路線範圍內，兩個方向都有', () => {
  const { lines, legs, total } = signalized();
  const route: Route = { offset: 0, n: Math.ceil(total / 8), total, kind: RoadKind.primary, lanes: 0 };
  const out: number[] = [];
  const tables: Float32Array[] = [];
  placeCars(out, route, 1, 0, 5, routeStops(legs, lines), tables);
  const all = new Float32Array(tables.reduce((n, t) => n + t.length, 0));
  tables.reduce((o, t) => (all.set(t, o), o + t.length), 0);
  const cars = Array.from({ length: out.length / CAR_STRIDE }, (_, i) => out.slice(i * CAR_STRIDE, (i + 1) * CAR_STRIDE));
  assert.ok(cars.length > 20 && cars.every((c) => Math.abs(c[1]) >= FLOW_CODE));
  assert.ok(cars.some((c) => c[1] > 0) && cars.some((c) => c[1] < 0));
  let moving = 0;
  for (const [from, v] of cars) {
    const code = Math.abs(v) - FLOW_CODE;
    const [span, lap] = [code % 16, Math.floor(code / 16)];
    assert.ok(FLOW_WRAP % span === 0 && lap < span && from + span * FLOW_PER_CYCLE <= all.length);
    const at = (t: number) => flowAt(all, from, span, lap, Math.floor(t / 90) % FLOW_WRAP, t % 90, { s: 0, brake: false }).s;
    for (let t = 0; t < 90; t += 3) {
      const [a, b] = [at(t), at(t + 0.1)];
      if (a <= 0 || b >= total) continue;
      assert.ok(b - a >= -1e-3 && b - a < 3, `0.1 秒移動 ${b - a} m`);
      moving++;
    }
  }
  assert.ok(moving > 200);
  // 沒有號誌時不使用表格
  const plain: number[] = [];
  const none: Float32Array[] = [];
  placeCars(plain, route, 1, 0, 5, routeStops(legs, lines.map((l) => ({ ...l, signals: undefined }))), none);
  assert.ok(none.length === 0 && plain.length > 0 && Math.abs(plain[1]) < 100);
});
