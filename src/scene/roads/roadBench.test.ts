import test from 'node:test';
import assert from 'node:assert/strict';
import { STREAM_MAX, BenchPlanner, nodeLevel, steepWater, walk, type BenchProfile, type Surface } from './roadBench';
import { JunctionPlanner } from './roadJunctions';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

const RECT = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };
const road = (kind: number, pts: number[], extra: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts), ...extra });
/** 往南（+z）下降的山坡，坡度 g */
const hill = (g: number): Surface => (_, z) => 500 - z * g;
const bench = (ln: RoadLine, s: Surface): BenchProfile => {
  const b = new BenchPlanner(RECT, s).of(ln);
  assert.ok(b, '坡地道路應有路基');
  return b;
};

test('沿等高線的道路：路面水平，高度取靠山側的地面', () => {
  const s = hill(0.4);
  const ln = road(RoadKind.residential, [-200, 0, 200, 0]);
  const b = bench(ln, s);
  const half = KIND_STYLE[RoadKind.residential].widthM / 2;
  for (const d of [0, 7, 120, 393, 400]) {
    const [up, down] = [b.edge(d, s(0, -half)), b.edge(d, s(0, half))];
    assert.ok(Math.abs(up - down) < 1e-3, `${d} m 處兩側不同高：${up}、${down}`);
    assert.ok(up >= s(0, -half) - 1e-3 && up < s(0, -half) + 0.5, '不被山坡蓋住，也不會架高');
  }
});

test('平地道路不計算路基；橋梁、水面與機場道路也不計算', () => {
  const p = new BenchPlanner(RECT, hill(0.02));
  assert.equal(p.of(road(RoadKind.primary, [-200, 0, 200, 0])), null);
  const q = new BenchPlanner(RECT, hill(0.4));
  assert.equal(q.of(road(RoadKind.primary, [-200, 0, 200, 0], { bridge: true })), null);
  assert.equal(q.of(road(RoadKind.stream, [-200, 0, 200, 0])), null);
  assert.equal(q.of(road(RoadKind.minor, [-200, 0, 200, 0], { airfield: true })), null);
});

test('路面在任何一處都不低於地面', () => {
  // 沿線有山稜與山谷
  const s: Surface = (x, z) => 200 + 18 * Math.sin(x / 40) - z * 0.35;
  const ln = road(RoadKind.tertiary, [-300, 0, 0, 40, 300, 0]);
  const b = bench(ln, s);
  walk(ln.pts, b.total / 200, 200, (k, x, z, dx, dz) => {
    const d = (k * b.total) / 200;
    const h = b.width(d) / 2;
    for (const o of [-h, 0, h]) assert.ok(b.edge(d, s(x - dz * o, z + dx * o)) >= s(x - dz * o, z + dx * o) - 1e-6);
  });
});

test('相接的道路在節點同高、同寬：不同等級、長短不同的線都一致', () => {
  const s: Surface = (x, z) => 300 + x * 0.12 - z * 0.45 + 6 * Math.sin(x / 30);
  const lines = [
    road(RoadKind.primary, [-150, 10, 0, 0]),
    road(RoadKind.primary, [0, 0, 9, 1]),
    road(RoadKind.primary, [9, 1, 160, 20]),
    road(RoadKind.residential, [0, 0, 5, 90]),
  ];
  assert.ok(new JunctionPlanner(lines).step(() => false));
  const p = new BenchPlanner(RECT, s);
  const [a, b, c, d] = lines.map((l) => p.of(l)!);
  const y = nodeLevel(s, 0, 0, 5, false).y;
  for (const [v, at] of [[a, a.total], [b, 0], [d, 0]] as const) assert.ok(Math.abs(v.edge(at, s(0, 0)) - y) < 1e-3, '節點高度不同');
  assert.ok(Math.abs(b.edge(b.total, s(9, 1)) - c.edge(0, s(9, 1))) < 1e-3);
  assert.ok(Math.abs(a.width(a.total) - b.width(0)) < 1e-4 && Math.abs(b.width(b.total) - c.width(0)) < 1e-4);
});

test('山區的省道收窄；接橋梁的一端與快速道路維持原寬', () => {
  const full = KIND_STYLE[RoadKind.primary].widthM;
  const b = bench(road(RoadKind.primary, [-300, 0, 300, 0], { nodeWide: 2 }), hill(0.8));
  assert.ok(Math.abs(b.width(300) - full * 0.7) < 0.05);
  assert.ok(Math.abs(b.width(0) - full * 0.7) < 0.05);
  assert.equal(b.width(600), full);
  assert.equal(bench(road(RoadKind.trunk, [-300, 0, 300, 0]), hill(0.8)).width(300), KIND_STYLE[RoadKind.trunk].widthM);
  assert.ok(Math.abs(bench(road(RoadKind.primary, [-300, 0, 300, 0]), hill(0.15)).width(300) - full) < 1e-4, '緩坡不收窄');
});

test('過陡的路段改為隧道：短的陡坡與節點附近除外，隧道之間太短的露出路段併入', () => {
  // x 在 ±60 之間為峭壁
  const cliff: Surface = (x, z) => 400 - z * (Math.abs(x) < 60 ? 2.4 : 0.3);
  const b = bench(road(RoadKind.tertiary, [-300, 0, 300, 0]), cliff);
  assert.equal(b.tunnels.length, 1);
  const [p, q] = b.tunnels[0];
  assert.ok(p > 200 && p < 250 && q > 350 && q < 400, `隧道 ${p}～${q}`);
  assert.ok(b.inTunnel(300) && !b.inTunnel(100));
  const two: Surface = (x, z) => 400 - z * (Math.abs(Math.abs(x) - 50) < 35 ? 2.4 : 0.3);
  assert.equal(bench(road(RoadKind.tertiary, [-300, 0, 300, 0]), two).tunnels.length, 1);
  const brief: Surface = (x, z) => 400 - z * (Math.abs(x) < 8 ? 2.4 : 0.3);
  assert.equal(bench(road(RoadKind.tertiary, [-300, 0, 300, 0]), brief).tunnels.length, 0);
});

test('夾在兩座隧道之間、兩端都是斷頭的短路段不露出地面', () => {
  assert.ok(bench(road(RoadKind.primary, [0, 0, 20, 0], { open: 3 }), hill(0.8)).inTunnel(10));
  assert.ok(!bench(road(RoadKind.primary, [0, 0, 120, 0], { open: 3 }), hill(0.8)).inTunnel(60));
  assert.ok(!bench(road(RoadKind.minor, [0, 0, 20, 0], { open: 3 }), hill(0.8)).inTunnel(10), '巷道不算');
});

test('地形換細節層級：只重算範圍內的道路', () => {
  let lift = 0;
  const p = new BenchPlanner(RECT, (_, z) => 500 - z * 0.4 + lift);
  const [near, far] = [road(RoadKind.residential, [0, 0, 100, 0]), road(RoadKind.residential, [0, 800, 100, 800])];
  const [a, b] = [p.of(near)!, p.of(far)!];
  lift = 10;
  p.reset({ minX: -50, maxX: 150, minZ: -50, maxZ: 50 });
  assert.ok(Math.abs(p.of(near)!.level(50) - a.level(50) - 10) < 1e-3);
  assert.equal(p.of(far), b);
});

test('溪流：縱坡超過上限的路段不畫，緩坡照畫', () => {
  // x 在 100～160 之間急降
  const s: Surface = (x) => (x < 100 ? 300 - x * 0.1 : x < 160 ? 290 - (x - 100) * (STREAM_MAX + 1) : 170 - (x - 160) * 0.1);
  const got = steepWater([0, 0, 400, 0], s);
  assert.equal(got.length, 1);
  // 取樣間距約 12 m，兩端誤差不超過一站
  assert.ok(Math.abs(got[0][0] - 100) < 13 && Math.abs(got[0][1] - 160) < 13, `${got}`);
  assert.deepEqual(steepWater([0, 0, 90, 0], s), []);
});
