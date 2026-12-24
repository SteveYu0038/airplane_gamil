import test from 'node:test';
import assert from 'node:assert/strict';
import { createSolidSink, type SolidSink } from './bridgeMesh';
import { SHOULDER_M, BenchPlanner, type Surface } from './roadBench';
import { emitPortal, emitWalls, mergePortals, openPortals, portalAt, type Portal } from './roadWalls';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

const RECT = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };
const road = (kind: number, pts: number[], extra: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts), ...extra });
const hill = (g: number): Surface => (_, z) => 500 - z * g;
const never = () => false;

/** 每個三角形的中心、法線與面積 */
function faces(s: SolidSink) {
  const v = (i: number) => [s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]];
  const out: Array<{ c: number[]; n: number[]; area: number }> = [];
  for (let i = 0; i < s.index.length; i += 3) {
    const [a, b, c] = [v(s.index[i]), v(s.index[i + 1]), v(s.index[i + 2])];
    const [p, q] = [[0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => c[k] - a[k])];
    const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const l = Math.hypot(...n);
    if (l > 1e-6) out.push({ c: [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3), n: n.map((x) => x / l), area: l / 2 });
  }
  return out;
}
const walls = (ln: RoadLine, s: Surface, open: (x: number, z: number, y: number) => boolean = never, cut?: (x: number, z: number) => boolean) => {
  const sink = createSolidSink();
  emitWalls(sink, ln, new BenchPlanner(RECT, s).of(ln)!, s, open, cut);
  return sink;
};

test('擋土牆：只砌在臨谷側，牆面朝外，牆腳埋入地面', () => {
  const s = hill(0.5);
  const sink = walls(road(RoadKind.residential, [-100, 0, 100, 0]), s);
  const half = KIND_STYLE[RoadKind.residential].widthM / 2;
  assert.ok(sink.index.length > 0);
  for (let i = 0; i < sink.pos.length; i += 3) assert.ok(sink.pos[i + 2] > half - 0.4, '靠山側沒有牆');
  const outer = faces(sink).filter((f) => f.c[2] > half + SHOULDER_M && Math.abs(f.n[1]) < 0.5);
  assert.ok(outer.length > 0 && outer.every((f) => f.n[2] > 0.8), '牆面朝向山谷');
  // 每個測站最低的一點在地面下
  for (let i = 0; i < sink.pos.length; i += 15) {
    let k = i;
    for (let j = i; j < Math.min(i + 15, sink.pos.length); j += 3) if (sink.pos[j + 1] < sink.pos[k + 1]) k = j;
    assert.ok(sink.pos[k + 1] < s(sink.pos[k], sink.pos[k + 2]), '牆腳懸空');
  }
});

test('高牆分階：落差越大，每站的頂點越多；長直路段不重複設站', () => {
  const ln = road(RoadKind.primary, [-200, 0, 200, 0]);
  const count = (g: number) => walls(ln, hill(g)).pos.length;
  assert.ok(count(0.45) < count(1.4));
  assert.ok(walls(ln, hill(0.45)).pos.length / 3 < 40, '400 m 直線只需要少數幾站');
});

test('護欄：路口（別條道路的路面）處中斷，不砌牆的範圍留空', () => {
  const ln = road(RoadKind.primary, [-160, 0, 160, 0]);
  const s = hill(0.5);
  const b = new BenchPlanner(RECT, s).of(ln)!;
  const railAt = (sink: SolidSink, x0: number, x1: number) => {
    for (let i = 0; i < sink.pos.length; i += 3) if (sink.pos[i] >= x0 && sink.pos[i] <= x1 && sink.pos[i + 1] > b.level(sink.pos[i] + 160) + 0.5) return true;
    return false;
  };
  const sink = walls(ln, s, (x) => Math.abs(x) < 20);
  assert.ok(railAt(sink, -160, -40) && railAt(sink, 40, 160));
  assert.ok(!railAt(sink, -15, 15));
  const cut = walls(ln, s, never, (x) => Math.abs(x) < 40);
  for (let i = 0; i < cut.pos.length; i += 3) assert.ok(Math.abs(cut.pos[i]) >= 40);
});

test('斷頭成為隧道口：前方是山才算，平地、巷道與接到別條道路的一端不算', () => {
  // 往東 0 以後為陡坡
  const s: Surface = (x, z) => 100 + Math.max(0, x) * 0.6 - z * 0.12;
  const at = (kind: number, open: number, extra: Partial<RoadLine> = {}) => {
    const ln = road(kind, [-200, 0, 0, 0], { open, ...extra });
    return openPortals(ln, new BenchPlanner(RECT, s).of(ln)!, s);
  };
  assert.deepEqual(at(RoadKind.primary, 2), [[200, true]]);
  assert.deepEqual(at(RoadKind.primary, 1), [], '西側是平地');
  assert.deepEqual(at(RoadKind.primary, 0), []);
  assert.deepEqual(at(RoadKind.minor, 2), []);
  // 橋梁直接接隧道
  const deck = road(RoadKind.minor, [-200, 0, 0, 0], { open: 2, bridge: true });
  assert.deepEqual(openPortals(deck, { total: 200, level: () => 100, width: () => 4, inTunnel: never }, s), [[200, true]]);
});

test('隧道口：門牆朝外、洞口淨空沒有被牆面擋住，頂部高於路面', () => {
  const s: Surface = (x) => 100 + Math.max(0, x) * 0.9;
  const ln = road(RoadKind.primary, [-200, 0, 0, 0], { open: 2 });
  const grade = { total: 200, level: () => 100, width: () => 10, inTunnel: never };
  const p = portalAt(ln, grade, 200, true)!;
  assert.ok(Math.abs(p.x) < 0.6 && Math.abs(p.dx - 1) < 1e-6 && Math.abs(p.dz) < 1e-6 && p.half === 5);
  const sink = createSolidSink();
  emitPortal(sink, p, s);
  const front = faces(sink).filter((f) => Math.abs(f.c[0] - p.x) < 0.01);
  assert.ok(front.length >= 6 && front.every((f) => f.n[0] < -0.99), '門牆朝向路面');
  const mouth = front.filter((f) => Math.abs(f.c[2]) < 4 && f.c[1] > 100.5 && f.c[1] < 105);
  assert.equal(mouth.length, 0, '洞口被擋住');
  assert.ok(Math.max(...sink.pos.filter((_, i) => i % 3 === 1)) > 106);
  // 反向（由此離開隧道）
  const q = portalAt(road(RoadKind.primary, [0, 0, -200, 0], { open: 1 }), grade, 0, false)!;
  assert.ok(Math.abs(q.dx - 1) < 1e-6);
});

test('雙線鐵路共用一座洞口；相對的兩座隧道口不合併', () => {
  const p = (x: number, z: number, dx: number, y = 50): Portal => ({ x, z, dx, dz: 0, y, half: 2.5 });
  const one = mergePortals([p(0, 0, 1), p(3, 4, 1)]);
  assert.equal(one.length, 1);
  assert.ok(Math.abs(one[0].half - 4.5) < 1e-9 && Math.abs(one[0].z - 2) < 1e-9 && one[0].x === 0, JSON.stringify(one[0]));
  assert.equal(mergePortals([p(0, 0, 1), p(3, 4, -1)]).length, 2);
  assert.equal(mergePortals([p(0, 0, 1), p(0, 4, 1, 60)]).length, 2, '上下重疊的兩線');
  assert.equal(mergePortals([p(0, 0, 1), p(0, 20, 1)]).length, 2);
});
