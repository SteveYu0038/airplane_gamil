import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LANDCOVER } from '../../sim/terrainData';
import { nightUniforms } from '../night/nightLights';
import { JunctionPlanner } from './roadJunctions';
import { DarkGrid } from './roadLight';
import { RoadKind, type RoadLine } from './roadTiles';
import { SignalPlanner } from './signalPlan';
import { TABLE_ROW } from './trafficMaterials';
import { TrafficSystem, createBodyGeometry } from './trafficSystem';

const RECT = { minX: 0, maxX: 10000, minZ: 0, maxZ: 10000 };

function setup(surface: (x: number, z: number) => number = () => 20) {
  const lines: RoadLine[] = [
    { kind: RoadKind.motorway, bridge: false, pts: new Float32Array([500, 1000, 4000, 1000]) },
    { kind: RoadKind.primary, bridge: false, pts: new Float32Array([1000, 9000, 4000, 9000]) },
  ];
  const j = new JunctionPlanner(lines);
  j.step(() => false);
  const sys = new TrafficSystem(surface);
  sys.setDistance(3000, 5000);
  sys.addTile('t', RECT, lines, (l, e) => j.onward(l, e), new DarkGrid(RECT, () => LANDCOVER.urban));
  const run = (x: number, y: number, z: number, n = 6) => {
    for (let i = 0; i < n; i++) sys.update(new THREE.Vector3(x, y, z), 0.6, 50);
  };
  const shown = () => sys.group.children.filter((c) => c.visible).map((c) => c.name);
  const far = () => sys.group.children.find((c) => c.name === 'TrafficFar') as THREE.Mesh;
  return { sys, run, shown, far };
}

test('車流：只計算附近的路線，近處改用實體模型，離開後釋放', () => {
  const { sys, run, shown, far } = setup();
  run(2000, 60, 1100);
  const { cars, near, pending } = sys.getStats();
  assert.ok(cars > 100 && cars < 250, `${cars} 輛（只有國道）`);
  assert.ok(near > 20 && pending === 0);
  assert.equal((far().geometry as THREE.InstancedBufferGeometry).instanceCount, cars);
  assert.ok(shown().some((n) => n.startsWith('TrafficModel_')));
  assert.ok(far().castShadow);
  // 高空只剩遠景車身，不投影
  run(2000, 1400, 1100);
  assert.equal(sys.getStats().near, 0);
  assert.ok(!far().castShadow && shown().includes('TrafficFar'));
  run(60000, 200, 60000);
  assert.equal(sys.getStats().cars, 0);
  assert.equal(far(), undefined);
  sys.dispose();
});

test('車燈只在夜間顯示，距離比車身遠', () => {
  const { sys, run, shown } = setup();
  try {
    run(2000, 60, 1100);
    assert.ok(!shown().includes('TrafficLights') && !shown().includes('TrafficBeams'));
    nightUniforms.uNight.value = 1;
    run(2000, 60, 1100);
    assert.ok(shown().includes('TrafficLights') && shown().includes('TrafficBeams'));
    // 省道在 7.9 km 外：車身 3 km、車燈 5 km 內才需要
    const before = sys.getStats().cars;
    run(2000, 60, 4900);
    assert.ok(sys.getStats().cars > before, '車燈範圍內的省道也要計算');
    // 國道與省道都在 3.9 km 外：只有車燈，不畫車身
    const count = (name: string) => ((sys.group.children.find((c) => c.name === name) as THREE.Mesh).geometry as THREE.InstancedBufferGeometry).instanceCount;
    assert.deepEqual([count('TrafficFar'), count('TrafficContact'), count('TrafficLights')], [0, 0, sys.getStats().cars]);
  } finally {
    nightUniforms.uNight.value = 0;
  }
  sys.dispose();
});

test('車輛隨時間前進；近處模型的位置在路面上', () => {
  const { sys, run } = setup((x) => 20 + x * 0.01);
  run(2000, 60, 1000);
  const model = () => sys.group.children.filter((c): c is THREE.InstancedMesh => (c as THREE.InstancedMesh).isInstancedMesh && c.visible);
  const m = new THREE.Matrix4();
  const at = () => {
    const mesh = model()[0];
    mesh.getMatrixAt(0, m);
    return new THREE.Vector3().setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld);
  };
  const a = at();
  assert.ok(Math.abs(a.y - (20 + a.x * 0.01)) < 1.2 && Math.abs(a.z - 1000) < 5, `${a.toArray()}`);
  sys.update(new THREE.Vector3(2000, 60, 1000), 0.1, 50);
  const b = at();
  assert.ok(b.x - a.x > 1.5 && b.x - a.x < 4, `0.1 秒前進 ${b.x - a.x} m`);
  sys.dispose();
});

test('地形換細節層級後，路線高度重新計算，車輛安排不變', () => {
  let lift = 0;
  const { sys, run } = setup(() => 20 + lift);
  run(2000, 60, 1000);
  const { cars } = sys.getStats();
  const path = () => ((sys.group.children.find((c) => c.name === 'TrafficFar') as THREE.Mesh).customDepthMaterial, (sys as unknown as { tiles: Map<string, { path: Float32Array }> }).tiles.get('t')!.path);
  assert.equal(path()[1], 20);
  lift = 7;
  sys.markDirty({ minX: 0, maxX: 5000, minZ: 0, maxZ: 2000 });
  run(2000, 60, 1000, 12);
  assert.equal(path()[1], 27);
  assert.equal(sys.getStats().cars, cars);
  sys.dispose();
});

test('關閉車流時不計算；遠景車身的面朝外', () => {
  const { sys, run } = setup();
  sys.setDistance(0, 5000);
  run(2000, 60, 1000);
  assert.ok(!sys.group.visible && sys.getStats().cars === 0 && sys.getStats().pending === 0);
  sys.dispose();
  const g = createBodyGeometry();
  const p = g.getAttribute('position');
  const v = (i: number) => new THREE.Vector3().fromBufferAttribute(p, g.index!.getX(i));
  for (let i = 0; i < g.index!.count; i += 3) {
    const [a, b, c] = [v(i), v(i + 1), v(i + 2)];
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const mid = a.add(b).add(c).divideScalar(3).sub(new THREE.Vector3(0, 0.5, 0));
    assert.ok(n.dot(mid) > 0, `第 ${i / 3} 個三角形朝內`);
  }
});

test('號誌車道的時間表格：整列分配、離開後回收，局部更新的範圍在同一列之內', () => {
  const lines: RoadLine[] = [];
  const signals: number[] = [];
  for (let k = 0; k < 12; k++) {
    const z = 600 + k * 800;
    signals.push(2000, z);
    lines.push({ kind: RoadKind.primary, bridge: false, pts: new Float32Array([1000, z, 2000, z]) }, { kind: RoadKind.primary, bridge: false, pts: new Float32Array([2000, z, 3000, z]) });
    lines.push({ kind: RoadKind.tertiary, bridge: false, pts: new Float32Array([2000, z - 200, 2000, z]) }, { kind: RoadKind.tertiary, bridge: false, pts: new Float32Array([2000, z, 2000, z + 200]) });
  }
  new SignalPlanner(lines, signals).step(() => false);
  const j = new JunctionPlanner(lines);
  j.step(() => false);
  const sys = new TrafficSystem(() => 20);
  sys.setDistance(1500, 1500);
  sys.addTile('t', RECT, lines, (l, e) => j.onward(l, e), new DarkGrid(RECT, () => LANDCOVER.urban));
  type Tile = { table: Float32Array; tableUsed: number; tableFree: Array<{ row: number; rows: number }>; view: { table: { value: THREE.DataTexture } } | null; routes: Array<{ tableRow: number; tableRows: number }> };
  const tile = () => (sys as unknown as { tiles: Map<string, Tile> }).tiles.get('t')!;
  const go = (z: number) => {
    for (let i = 0; i < 8; i++) sys.update(new THREE.Vector3(2000, 60, z), 0.6, 50);
    const { table, tableUsed, view, routes } = tile();
    assert.ok(tableUsed * TABLE_ROW <= table.length);
    const own = new Uint8Array(tableUsed);
    for (const r of routes) for (let i = 0; i < r.tableRows; i++) assert.equal(own[r.tableRow + i]++, 0, '兩條路線佔用同一列');
    // three.js 的局部更新只支援 RGBA：每段範圍都要是完整的一列
    const tex = view!.table.value;
    assert.equal(tex.format, THREE.RGBAFormat);
    assert.equal(tex.image.width * tex.image.height * 4, table.length);
    for (const u of tex.updateRanges) assert.ok(u.start % TABLE_ROW === 0 && u.count === TABLE_ROW);
    return tableUsed;
  };
  const first = go(600);
  assert.ok(first > 0);
  go(4600);
  go(9000);
  const again = go(600);
  assert.ok(again <= first * 3, `回收後重複使用：${first} → ${again} 列`);
  // 停等中的車輛亮煞車燈
  const lit = sys.group.children.filter((c): c is THREE.InstancedMesh => (c as THREE.InstancedMesh).isInstancedMesh && c.visible).flatMap((m) => Array.from({ length: m.count }, (_, i) => m.geometry.getAttribute('aTint').array[i * 4 + 3]));
  assert.ok(lit.some((v) => v >= 2) && lit.some((v) => v < 2));
  sys.dispose();
});
