import test from 'node:test';
import assert from 'node:assert/strict';
import { FrontagePlacer } from './frontage';
import { RoadKind, type RoadLine } from './roadTiles';

const line = (kind: number, pts: number[], bridge = false): RoadLine => ({ kind, bridge, pts: new Float32Array(pts) });
const bounds = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };

test('錨點沿臨街道路兩側產生，國道與橋上不產生', () => {
  const p = new FrontagePlacer(
    [line(RoadKind.residential, [-100, 0, 100, 0]), line(RoadKind.motorway, [-100, 200, 100, 200]), line(RoadKind.tertiary, [-100, -200, 100, -200], true)],
    bounds,
    { x: 0, z: 0 }
  );
  assert.ok(p.anchors.length > 20);
  assert.ok(p.anchors.every((a) => Math.abs(a.z) < 5), '只有住宅道路產生錨點');
  assert.ok(p.anchors.some((a) => a.nz > 0.9) && p.anchors.some((a) => a.nz < -0.9), '兩側都有');
  // 依距離排序
  for (let i = 1; i < p.anchors.length; i++) assert.ok(p.anchors[i].dist >= p.anchors[i - 1].dist);
});

test('建築沿路退縮、朝向道路且彼此不重疊、不壓到其他道路', () => {
  const p = new FrontagePlacer(
    [line(RoadKind.residential, [-200, 0, 200, 0]), line(RoadKind.secondary, [0, -200, 0, 200])],
    bounds,
    { x: 0, z: 0 }
  );
  const placed: Array<{ x: number; z: number; rot: number }> = [];
  for (const a of p.anchors) {
    const r = p.tryPlace(a, 12, 14);
    if (r) placed.push(r);
  }
  assert.ok(placed.length > 10);
  for (const b of placed) {
    assert.equal(p.hitsRoad(b.x, b.z, 5.5), false, `(${b.x}, ${b.z}) 壓到道路`);
    // rot 為 0 或 ±π/2（本地 X 沿道路）
    const q = Math.abs(Math.sin(2 * b.rot));
    assert.ok(q < 1e-6);
  }
  for (let i = 0; i < placed.length; i++)
    for (let j = i + 1; j < placed.length; j++) assert.ok(Math.hypot(placed[i].x - placed[j].x, placed[i].z - placed[j].z) > 10);
});

test('保留地（廟宇、101 周邊）內不放建築', () => {
  const p = new FrontagePlacer([line(RoadKind.residential, [-200, 0, 200, 0])], bounds, { x: 0, z: 0 });
  p.reserve(0, 40, 120);
  for (const a of p.anchors) {
    const r = p.tryPlace(a, 10, 12);
    if (r) assert.ok(Math.hypot(r.x, r.z - 40) > 120);
  }
});
