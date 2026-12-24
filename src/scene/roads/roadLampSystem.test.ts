import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LANDCOVER } from '../../sim/terrainData';
import { QUALITY_PROFILES } from '../engine/qualityProfiles';
import { setNightFactor } from '../night/nightLights';
import { DarkGrid } from './roadLight';
import { RoadLampSystem, createPoleGeometry } from './roadLampSystem';
import { TRIMS } from './roadJunctions';
import { RoadKind, type RoadLine } from './roadTiles';

const RECT = { minX: 30000, maxX: 40000, minZ: 30000, maxZ: 40000 };
/** 每 200 m 一條東西向道路 */
const lines = Array.from({ length: 49 }, (_, i) => ({ kind: i % 2 ? RoadKind.residential : RoadKind.secondary, bridge: false, pts: new Float32Array([30000, 30100 + i * 200, 40000, 30100 + i * 200]) }) as RoadLine);

function system(distance = 6000) {
  const s = new RoadLampSystem(() => 0);
  s.setDistance(distance);
  s.addTile('a', RECT, lines, new Uint8Array(lines.length * TRIMS), new DarkGrid(RECT, () => LANDCOVER.urban));
  return s;
}
const settle = (s: RoadLampSystem, cam: THREE.Vector3) => {
  for (let i = 0; i < 400; i++) s.update(cam, 0.6, 50);
  assert.equal(s.getStats().pending, 0);
};
const glows = (s: RoadLampSystem) => s.group.children.filter((o): o is THREE.Points => (o as THREE.Points).isPoints);

test('燈桿模型：單位高度、沿 +Z 伸出燈臂，面數精簡且沒有退化三角形', () => {
  const g = createPoleGeometry();
  g.computeBoundingBox();
  const b = g.boundingBox!;
  assert.ok(b.min.y === 0 && Math.abs(b.max.y - 1) < 0.02);
  assert.ok(b.max.z > 1 && b.min.z > -0.3);
  assert.ok(g.index!.count / 3 < 80, String(g.index!.count / 3));
  const p = g.getAttribute('position');
  const [a, c, d] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < g.index!.count; i += 3) {
    a.fromBufferAttribute(p, g.index!.getX(i));
    c.fromBufferAttribute(p, g.index!.getX(i + 1)).sub(a);
    d.fromBufferAttribute(p, g.index!.getX(i + 2)).sub(a);
    assert.ok(c.cross(d).length() > 1e-7);
  }
});

test('白天只計算近處的燈桿，夜間才有光點；離開後釋放', () => {
  setNightFactor(0);
  const s = system();
  const cam = new THREE.Vector3(35000, 50, 35000);
  settle(s, cam);
  const day = s.getStats();
  assert.ok(day.poles > 100 && glows(s).length === 0);
  setNightFactor(1);
  settle(s, cam);
  assert.ok(s.getStats().lamps > day.lamps);
  assert.equal(glows(s).filter((p) => p.visible).length, 16);
  settle(s, new THREE.Vector3(80000, 50, 80000));
  assert.deepEqual(s.getStats(), { lamps: 0, poles: 0, pending: 0 });
  assert.equal(glows(s).length, 0);
  setNightFactor(0);
});

test('高空不顯示燈桿；相機移動後燈桿仍在正確的世界位置', () => {
  setNightFactor(1);
  const s = system();
  settle(s, new THREE.Vector3(35000, 3000, 35000));
  assert.equal(s.getStats().poles, 0);
  settle(s, new THREE.Vector3(35333, 40, 35111));
  const poles = s.group.children.find((o): o is THREE.InstancedMesh => (o as THREE.InstancedMesh).isInstancedMesh)!;
  const [m, v] = [new THREE.Matrix4(), new THREE.Vector3()];
  for (let i = 0; i < poles.count; i++) {
    poles.getMatrixAt(i, m);
    v.setFromMatrixPosition(m.premultiply(poles.matrixWorld));
    const off = Math.abs(((v.z - 30100 + 100) % 200) - 100);
    assert.ok(off > 2 && off < 6, `燈桿離道路中心線 ${off}`);
    assert.ok(m.determinant() > 0, '矩陣不可鏡射');
  }
  setNightFactor(0);
});

test('分影格建置：沒有預算時只排隊，不計算', () => {
  setNightFactor(1);
  const s = system();
  const cam = new THREE.Vector3(35000, 50, 35000);
  s.update(cam, 1, 0);
  assert.deepEqual([s.getStats().pending, s.getStats().lamps], [16, 0]);
  setNightFactor(0);
});

test('地形換細節層級的重建：同一次更新就換上新的光點', () => {
  setNightFactor(1);
  const s = system();
  const cam = new THREE.Vector3(35000, 50, 35000);
  settle(s, cam);
  s.markDirty(RECT);
  for (let i = 0; i < 60; i++) {
    s.update(cam, 0.3, 50);
    assert.equal(glows(s).filter((p) => p.visible).length, 16);
  }
  s.dispose();
  assert.equal(glows(s).length, 0);
  setNightFactor(0);
});

test('畫質設定：路燈距離隨畫質遞減，不超過道路的顯示距離；關閉時不建置', () => {
  const p = (['ultra', 'high', 'medium', 'low'] as const).map((k) => QUALITY_PROFILES[k].roads);
  for (let i = 1; i < 4; i++) assert.ok(p[i].lampsM < p[i - 1].lampsM);
  for (const r of p) assert.ok(r.lampsM <= r.farM);
  const s = system(0);
  s.update(new THREE.Vector3(35000, 50, 35000), 1, 10);
  assert.ok(!s.group.visible && s.getStats().pending === 0);
});
