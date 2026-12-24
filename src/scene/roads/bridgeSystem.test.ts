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
