import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BridgeSystem } from './bridgeSystem';
import { BenchPlanner } from './roadBench';
import { JunctionPlanner } from './roadJunctions';
import { RoadKind, type RoadLine, type RoadTile } from './roadTiles';

const RECT = { minX: 0, maxX: 10000, minZ: 0, maxZ: 10000 };
const road = (kind: number, pts: number[], extra: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts), ...extra });

function setup(lines: RoadLine[], surface: (x: number, z: number) => number) {
  const p = new JunctionPlanner(lines);
  p.step(() => false);
  const sys = new BridgeSystem(surface);
  sys.setDistance(5000);
  const bench = new BenchPlanner(RECT, surface);
  sys.addTile('t', RECT, { lines, areas: [], piers: [] } as unknown as RoadTile, p.plan!.approaches.map((i) => lines[i]), bench);
  const run = (x: number, z: number, n = 40) => {
    for (let i = 0; i < n; i++) sys.update(new THREE.Vector3(x, 200, z), 0.6, 50);
  };
  const names = () => sys.group.children.map((c) => c.name).sort();
  return { sys, bench, run, names };
}

test('擋土牆的顯示距離比橋梁近；平地道路不產生網格', () => {
  const s = (x: number, z: number) => 300 - (z < 5000 ? z * 0.05 : 250 + (z - 5000) * 0.5);
  const lines = [
    road(RoadKind.primary, [1000, 6000, 1300, 6000]),
    road(RoadKind.primary, [1300, 6000, 1400, 6000], { bridge: true, y: new Float32Array([-200, -200]), ends: 1 }),
    road(RoadKind.primary, [1000, 1000, 1300, 1000]),
  ];
  const { run, names, sys } = setup(lines, s);
  run(1200, 5900);
  assert.deepEqual(names(), ['BridgeCell', 'RoadBankCell']);
  // 橋梁 5 km 內仍在，擋土牆只到 3 km；多留 900 m 才釋放
  run(1200 + 2500 + 3950, 6000);
  assert.deepEqual(names(), ['BridgeCell']);
  run(1200, 5900);
  assert.deepEqual(names(), ['BridgeCell', 'RoadBankCell'], '回到附近會重新建立');
  assert.equal(sys.getStats().pending, 0);
  sys.dispose();
});

test('附近的分塊先索引並建立橋梁，不必等遠處的分塊', () => {
  const near = { minX: 0, maxX: 10000, minZ: 0, maxZ: 10000 };
  const far = { ...near, minX: 10000, maxX: 20000 };
  // 遠處分塊的地面高度取樣很慢（每次 1 毫秒）
  const sys = new BridgeSystem((x) => {
    for (const t0 = performance.now(); x > 10000 && performance.now() - t0 < 1; );
    return 0;
  });
  sys.setDistance(5000);
  const add = (key: string, rect: typeof near, lines: RoadLine[], approaches: RoadLine[] = []) =>
    sys.addTile(key, rect, { lines, areas: [], piers: [] } as unknown as RoadTile, approaches, new BenchPlanner(rect, () => 0));
  const ramps = Array.from({ length: 50 }, (_, i) => road(RoadKind.primary, [18000, 5000 + i * 40, 18100, 5000 + i * 40]));
  add('far', far, ramps, ramps);
  add('near', near, [road(RoadKind.primary, [9000, 5000, 9100, 5000], { bridge: true, y: new Float32Array([12, 12]), ends: 3 })]);
  for (let i = 0; i < 3; i++) sys.update(new THREE.Vector3(8800, 50, 5000), 0.05, 4);
  assert.ok(sys.isIndexed('near') && !sys.isIndexed('far'));
  assert.equal(sys.group.children.length, 1);
  sys.dispose();
});

test('地形換細節層級後，擋土牆依新的地面重建', () => {
  let lift = 0;
  const { run, sys, bench } = setup([road(RoadKind.primary, [1000, 6000, 1300, 6000])], (_, z) => 800 - z * 0.1 - Math.max(0, z - 5000) * 0.4 + lift);
  const top = () => {
    const a = (sys.group.children[0] as THREE.Mesh).geometry.getAttribute('position').array as Float32Array;
    return a.reduce((m, v, i) => (i % 3 === 1 ? Math.max(m, v) : m), -Infinity);
  };
  run(1200, 5900);
  const before = top();
  lift = 25;
  const r = { minX: 0, maxX: 5000, minZ: 5000, maxZ: 7000 };
  bench.reset(r);
  sys.markDirty(r);
  run(1200, 5900);
  assert.ok(Math.abs(top() - before - 25) < 0.01);
  sys.dispose();
});

test('跨越多格的長路：擋土牆依各段的位置串流，遠端附近也看得到，且不重複', () => {
  // 沿 x 方向 7.6 km，跨 4 格（每格 2.5 km）
  const { run, sys } = setup([road(RoadKind.secondary, [600, 6000, 4000, 6000, 6100, 6000, 8200, 6000])], (x, z) => 900 - (z - 6000) * (0.45 + 0.1 * Math.sin(x / 90)));
  const spans = () =>
    sys.group.children
      .map((c) => {
        const g = (c as THREE.Mesh).geometry;
        g.computeBoundingBox();
        return [g.boundingBox!.min.x, g.boundingBox!.max.x] as const;
      })
      .sort((p, q) => p[0] - q[0]);
  // 相機在東端以外：全路中點在 5.5 km 外，仍要建立東側兩格
  run(9900, 6000);
  const near = spans();
  assert.equal(near.length, 2);
  assert.ok(near[1][1] > 8199 && near[0][0] > 4700, JSON.stringify(near));
  // 走近後整條路都在，各格首尾相接
  run(4400, 6000);
  const all = spans();
  assert.equal(all.length, 4);
  assert.ok(all[0][0] < 601 && all[3][1] > 8199);
  for (let i = 1; i < all.length; i++) assert.ok(Math.abs(all[i][0] - all[i - 1][1]) < 0.01, JSON.stringify(all));
  sys.dispose();
});

test('分塊內的隧道口只建立一次，位在洞口所在的格子', () => {
  // x = 3000 處開始為陡坡，路在此進洞；路的中點在另一格
  const s = (x: number, z: number) => 100 + Math.max(0, x - 3000) * 0.7 - z * 0.001;
  const { run, sys } = setup([road(RoadKind.primary, [300, 1000, 3000, 1000], { open: 2 })], s);
  run(3000, 1000);
  const boxes = sys.group.children.map((c) => {
    const g = (c as THREE.Mesh).geometry;
    g.computeBoundingBox();
    return g.boundingBox!;
  });
  assert.equal(boxes.length, 1);
  assert.ok(boxes[0].min.x > 2900 && boxes[0].max.y > 105, JSON.stringify(boxes[0]));
  sys.dispose();
});
