// 相疊道路的高度（第六輪補修二十八）：同級取較高者、窄路配合寬路、節點一致、同高處不砌牆
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSolidSink } from './bridgeMesh';
import { BenchPlanner, type BenchProfile, type Surface } from './roadBench';
import { JunctionPlanner } from './roadJunctions';
import { RoadIndex } from './roadMerge';
import { RoadKind, type RoadLine } from './roadTiles';
import { emitWalls } from './roadWalls';

const RECT = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };
const road = (kind: number, pts: number[], more: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: Float32Array.from(pts), ...more });
/** 往南（+z）下降的山坡 */
const hill = (g: number): Surface => (_, z) => 500 - z * g;
const plan = (lines: RoadLine[], surface: Surface, merge = true) => {
  assert.ok(new JunctionPlanner(lines).step(() => false));
  const p = new BenchPlanner(RECT, surface);
  if (merge) p.mergeBy(new RoadIndex(lines));
  return lines.map((l) => p.of(l)!);
};
/** 路面中心的高度 */
const at = (b: BenchProfile, s: number, ground: number): number => b.edge(s, ground);

test('查詢附近的道路：每條只取最近的一點，分出左右側', () => {
  const index = new RoadIndex([road(RoadKind.primary, [-700, 0, 0, 0, 700, 0]), road(RoadKind.minor, [0, 9, 0, 80]), road(RoadKind.primary, [-50, 4, 50, 4], { bridge: true })]);
  const list = index.near(100, 5, 12);
  assert.equal(list.length, 1);
  assert.ok(list[0].line === 0 && Math.abs(list[0].d - 5) < 1e-6 && Math.abs(list[0].s - 800) < 1e-3 && !list[0].left);
  assert.equal(index.near(100, -5, 12)[0].left, true);
  assert.deepEqual(index.near(1, 6, 12).map((q) => q.line).sort(), [0, 1]);
  assert.ok(index.near(1, 6, 12).find((q) => q.line === 1)!.over > 2.9);
  assert.equal(index.near(100, 20, 12).length, 0);
});

test('並行相疊的兩條幹道同高，分開後各自回到原本的高度', () => {
  const s = hill(0.4);
  // 兩條寬 10 m 的路相距 6 m；後半段逐漸分開到 60 m
  const lines = [road(RoadKind.primary, [-400, 0, 400, 0]), road(RoadKind.primary, [-400, 6, 0, 6, 400, 66])];
  const [a, b] = plan(lines, s);
  const [, old] = plan(lines, s, false);
  for (const d of [100, 200, 300]) {
    assert.ok(at(a, d, s(0, 0)) - at(old, d, s(0, 6)) > 1.5, '原本差一段擋土牆');
    assert.ok(Math.abs(at(a, d, s(0, 0)) - at(b, d, s(0, 6))) < 0.02, `${d}: ${at(a, d, s(0, 0))}、${at(b, d, s(0, 6))}`);
  }
  assert.ok(Math.abs(b.edge(790, s(0, 64)) - old.edge(790, s(0, 64))) < 0.02, '遠處不變');
  // 升降量漸變
  for (let d = 8; d < 780; d += 8) assert.ok(Math.abs(b.level(d + 8) - b.level(d) - (old.level(d + 8) - old.level(d))) < 1.1, `${d}`);
});

test('三條並行的路整組同高；較窄的路配合較寬的路', () => {
  const s = hill(0.3);
  const three = plan([0, 9, 18].map((z) => road(RoadKind.primary, [-200, z, 200, z])), s);
  const ys = three.map((b, i) => at(b, 200, s(0, i * 9)));
  assert.ok(Math.max(...ys) - Math.min(...ys) < 0.02, ys.join('、'));
  const lines = [road(RoadKind.primary, [-200, 0, 200, 0]), road(RoadKind.residential, [-200, -6, 200, -6])];
  const [wide, narrow] = plan(lines, s);
  const [old] = plan(lines, s, false);
  assert.equal(at(wide, 200, s(0, 0)), at(old, 200, s(0, 0)), '寬的路不受影響');
  assert.ok(at(narrow, 200, s(0, -6)) < at(plan(lines, s, false)[1], 200, s(0, -6)));
  assert.ok(at(narrow, 200, s(0, -6)) >= s(0, -6), '不低於地面');
});

test('相接的線在節點同高：分段的雙向道路不會在分段處凹陷', () => {
  const s = hill(0.4);
  const lines = [road(RoadKind.primary, [-300, 0, 300, 0]), road(RoadKind.primary, [-300, 6, 0, 6]), road(RoadKind.primary, [0, 6, 300, 6])];
  const [a, b, c] = plan(lines, s);
  assert.ok(Math.abs(b.level(300) - c.level(0)) < 1e-3, `${b.level(300)}、${c.level(0)}`);
  for (const d of [250, 280, 292, 300]) assert.ok(Math.abs(b.level(d) - a.level(d)) < 0.05, `${d}`);
});

test('路口範圍內與節點同高；兩條路的延續處不受影響', () => {
  const s: Surface = (x, z) => 500 - z * 0.12 + x * 0.05;
  const lines = [road(RoadKind.primary, [-200, 0, 0, 0]), road(RoadKind.primary, [0, 0, 200, 0]), road(RoadKind.residential, [0, 0, 0, 200])];
  const [a, , side] = plan(lines, s);
  assert.ok(Math.abs(side.level(4.9) - side.level(0)) < 1e-3, '支線在幹道的路面內維持水平');
  assert.ok(Math.abs(side.level(0) - a.level(200)) < 1e-3);
  assert.ok(side.stops().some((d) => Math.abs(d - 5) < 1e-3));
  const [through] = plan([road(RoadKind.primary, [-200, 0, 0, 0]), road(RoadKind.primary, [0, 0, 200, 0])], s);
  assert.equal(through.stops().length, 0);
});

test('同高的路面相疊處不砌牆', () => {
  const s = hill(0.5);
  const lines = [road(RoadKind.primary, [-160, 0, 160, 0])];
  const [b] = plan(lines, s);
  /** 牆面三角形的 x 範圍 */
  const spans = (flush: (x: number, z: number, y: number) => boolean) => {
    const sink = createSolidSink();
    emitWalls(sink, lines[0], b, s, () => false, undefined, () => true, flush);
    const x = (i: number) => sink.pos[sink.index[i] * 3];
    return Array.from({ length: sink.index.length / 3 }, (_, i) => [Math.min(x(i * 3), x(i * 3 + 1), x(i * 3 + 2)), Math.max(x(i * 3), x(i * 3 + 1), x(i * 3 + 2))]);
  };
  const covers = (list: number[][], x: number) => list.some(([p, q]) => p < x && q > x);
  const all = spans(() => false);
  const cut = spans((x) => Math.abs(x) < 40);
  assert.ok(covers(all, 1) && covers(all, 100));
  assert.ok(!covers(cut, 1) && !covers(cut, -20) && covers(cut, 100) && covers(cut, -100));
});

test('兩條同高的路只隔窄縫：鋪平到對面；隔得遠時照常砌牆', () => {
  const s = hill(0.5);
  const lines = [road(RoadKind.primary, [-160, 0, 160, 0])];
  const [b] = plan(lines, s);
  /** 臨谷側（+z）的最低點，以及伸出的距離 */
  const low = (gap: number): [number, number] => {
    const sink = createSolidSink();
    // 對面的路面由 z = 5.8 + gap 開始（路寬 10 m、路肩 0.8 m）
    emitWalls(sink, lines[0], b, s, () => false, undefined, () => true, (_x, z) => z > 5.8 + gap);
    const list = Array.from({ length: sink.pos.length / 3 }, (_, i) => i).filter((i) => sink.pos[i * 3 + 2] > 0);
    return [Math.min(...list.map((i) => sink.pos[i * 3 + 1])) - b.level(160), Math.max(...list.map((i) => sink.pos[i * 3 + 2]))];
  };
  const [near, far] = [low(1), low(4)];
  assert.ok(near[0] > -0.3 && near[1] > 6.8 && near[1] < 8.6, near.join('、'));
  assert.ok(far[0] < -3, far.join('、'));
  // 路肩外緣就在對面的路面上：只藏到路面之下
  assert.ok(low(-0.3)[0] > -0.3);
});

test('牆接到同高的路面時維持全高，不會在最後一站斜收成缺口', () => {
  const s = hill(0.5);
  const lines = [road(RoadKind.primary, [-160, 0, 160, 0])];
  const [b] = plan(lines, s);
  const sink = createSolidSink();
  emitWalls(sink, lines[0], b, s, () => false, undefined, () => true, (x) => x > 40);
  const foot = (from: number, to: number): number => {
    let y = Infinity;
    for (let i = 0; i < sink.pos.length; i += 3) if (sink.pos[i + 2] > 0 && sink.pos[i] > from && sink.pos[i] <= to) y = Math.min(y, sink.pos[i + 1]);
    return y;
  };
  // 牆延伸到同高路面內的第一站，底部仍在地面以下
  assert.ok(foot(40, 60) < s(0, 6), `${foot(40, 60)}`);
  assert.equal(foot(60, 170), Infinity);
});

test('旁邊沒有坡地道路時，平地道路不需要路基', () => {
  const flat: Surface = (_, z) => (z > 200 ? 100 : 100 + z * 0.01);
  const lines = [road(RoadKind.primary, [-200, 0, 200, 0]), road(RoadKind.primary, [-200, 6, 200, 6])];
  assert.ok(new JunctionPlanner(lines).step(() => false));
  const p = new BenchPlanner(RECT, flat);
  p.mergeBy(new RoadIndex(lines));
  assert.equal(p.of(lines[0]), null);
  assert.equal(p.of(lines[1]), null);
});

test('相疊的路中途增加：升降量漸變，不會跳階', () => {
  const s = hill(0.35);
  // 第三條路由 x = 0 開始，在山坡上方並行；另兩條要多升約 3.1 m
  const lines = [road(RoadKind.primary, [-300, 0, 300, 0]), road(RoadKind.primary, [-300, 9, 300, 9]), road(RoadKind.primary, [0, -9, 300, -9])];
  const [a, b, c] = plan(lines, s);
  for (const d of [420, 500, 580]) assert.ok(Math.abs(a.level(d) - c.level(d - 300)) < 0.05 && Math.abs(b.level(d) - c.level(d - 300)) < 0.05, `${d}`);
  assert.ok(a.level(500) - a.level(200) > 2.8);
  for (const bench of [a, b]) for (let d = 4; d <= 596; d += 4) assert.ok(Math.abs(bench.level(d) - bench.level(d - 4)) < 0.2 * 4 + 0.02, `${d}: ${bench.level(d - 4)}、${bench.level(d)}`);
  // 漸變的路段上兩條路仍然同高
  for (let d = 200; d < 300; d += 10) assert.ok(Math.abs(a.level(d) - b.level(d)) < 0.05, `${d}: ${a.level(d)}、${b.level(d)}`);
});
