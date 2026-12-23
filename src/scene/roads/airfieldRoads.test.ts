import test from 'node:test';
import assert from 'node:assert/strict';
import { AIRFIELD_PLANS } from '../../sim/airfieldPlan';
import { airfieldPlan, insidePlan } from '../../sim/airfield';
import { airfieldLines, clearPonds, clipLine, sliceLine } from './airfieldRoads';
import { createSolidSink, emitCulvert } from './bridgeMesh';
import { RoadKind, buildRibbon, createSink } from './roadTiles';
import { buildFence } from '../airfieldFence';

const lengthOf = (p: ArrayLike<number>) => {
  let s = 0;
  for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return s;
};

test('折線取段：保留中間轉角，長度正確', () => {
  const p = [0, 0, 100, 0, 100, 100];
  assert.deepEqual(sliceLine(p, 50, 150), [50, 0, 100, 0, 100, 50]);
  assert.deepEqual(sliceLine(p, 0, Infinity), p);
  assert.deepEqual(sliceLine(p, 100, 120), [100, 0, 100, 20]);
});

test('矩形裁切：穿出再穿入分成兩段，完全在外為空', () => {
  const r = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 };
  assert.deepEqual(clipLine([-5, 5, 15, 5], r), [[0, 5, 10, 5]]);
  assert.deepEqual(clipLine([5, 5, 15, 5, 15, 8, 5, 8], r), [[5, 5, 10, 5], [10, 8, 5, 8]]);
  assert.deepEqual(clipLine([20, 0, 20, 10], r), []);
});

test('機場道路：分塊邊界切開後總長不變，過河橋只由一個分塊鋪設', () => {
  const airport = { id: 'songshan', x: 0, z: 0, heading_deg: 100 };
  const plan = airfieldPlan('songshan')!;
  const ground = (x: number) => 5 + x * 0.001;
  const whole = airfieldLines([airport], { minX: -9000, maxX: 9000, minZ: -9000, maxZ: 9000 }, ground);
  const halves = [
    airfieldLines([airport], { minX: -9000, maxX: 137, minZ: -9000, maxZ: 9000 }, ground),
    airfieldLines([airport], { minX: 137, maxX: 9000, minZ: -9000, maxZ: 9000 }, ground),
  ];
  const sum = (ls: typeof whole.lines) => ls.reduce((s, l) => s + lengthOf(l.pts), 0);
  assert.ok(Math.abs(sum(whole.lines) - halves.reduce((s, h) => s + sum(h.lines), 0)) < 1);
  const ring = whole.lines.filter((l) => l.kind === RoadKind.primary && !plan.access.some(([k]) => k === RoadKind.primary && !l.bridge));
  assert.ok(ring.length > 0);
  const bridges = whole.lines.filter((l) => l.bridge);
  assert.equal(bridges.length, plan.bridges.length);
  assert.equal(halves.reduce((s, h) => s + h.lines.filter((l) => l.bridge).length, 0), plan.bridges.length);
  for (const b of bridges) {
    const n = b.pts.length;
    assert.equal(b.y!.length, n / 2);
    assert.ok(b.y![0] > Math.max(ground(b.pts[0]), ground(b.pts[n - 2])) + 2, '橋面高於兩岸');
  }
  assert.ok(whole.lines.every((l) => l.airfield));
});

test('機場道路：遠處的分塊與沒有規劃的機場不產生', () => {
  const far = { minX: 50000, maxX: 60000, minZ: 0, maxZ: 10000 };
  assert.equal(airfieldLines([{ id: 'main', x: 0, z: 0, heading_deg: 53 }], far, () => 0).lines.length, 0);
  assert.equal(airfieldLines([{ id: 'isl_x', x: 0, z: 0, heading_deg: 0 }], { minX: -9e3, maxX: 9e3, minZ: -9e3, maxZ: 9e3 }, () => 0).lines.length, 0);
});

test('離島只鋪巡場道路，不產生沒有銜接對象的外環與聯外道路', () => {
  const r = { minX: -9e3, maxX: 9e3, minZ: -9e3, maxZ: 9e3 };
  const { lines, piers } = airfieldLines([{ id: 'kinmen', x: 0, z: 0, heading_deg: 63 }], r, () => 0, false);
  assert.equal(lines.length, airfieldPlan('kinmen')!.patrol.length);
  assert.ok(lines.every((l) => l.kind === RoadKind.minor));
  assert.equal(piers.length, 0);
});

test('箱涵端牆：水道一律在行進方向右側；牆頂高於地面，涵洞口朝水道', () => {
  for (const [id, p] of Object.entries(AIRFIELD_PLANS)) {
    for (const w of p.culverts) {
      const n = Math.hypot(w[2] - w[0], w[3] - w[1]);
      const [m, k] = [(w[0] + w[2]) / 2, (w[1] + w[3]) / 2];
      assert.ok(!insidePlan(p, m + ((w[3] - w[1]) / n) * 2, k - ((w[2] - w[0]) / n) * 2), `${id} 端牆 ${w.slice(0, 4)} 方向相反`);
    }
  }
  const sink = createSolidSink();
  emitCulvert(sink, new Float32Array([0, 0, 20, 0]), () => 3);
  const ys = sink.pos.filter((_, i) => i % 3 === 1);
  assert.equal(Math.max(...ys), 4);
  // 往 +x 走，右側為 +z；涵洞口（暗色）在牆的外側
  const holes = sink.shade.flatMap((s, i) => (s < 0.2 ? [sink.pos[i * 3 + 2]] : []));
  assert.equal(holes.length, 16);
  assert.ok(holes.every((z) => z > 0.6));
});

test('道路沿地形格線切分：格線起點可以偏移', () => {
  const at = (gridAt?: [number, number]) => {
    const sink = createSink();
    buildRibbon(sink, [0, 5, 100, 5], 4, RoadKind.minor, 1000, () => 0, { gridM: 50, gridAt });
    return [...new Set(sink.pos.filter((_, i) => i % 3 === 0).map((x) => Math.round(x)))].sort((a, b) => a - b);
  };
  assert.deepEqual(at(), [0, 45, 50, 95, 100]);
  assert.deepEqual(at([20, 0]), [0, 15, 20, 65, 70, 100]);
});

test('圍籬網格：立柱間距不超過 12 m，底部埋入地面、頂部離地 2.7 m', () => {
  const sink = { pos: [] as number[], uv: [] as number[], index: [] as number[] };
  buildFence(sink, [0, 0, 100, 0, 100, 30], (x) => x * 0.1);
  const n = sink.pos.length / 6;
  assert.equal(sink.index.length, (n - 1) * 6);
  for (let i = 0; i < n; i++) {
    const [x, y0, , , y1] = sink.pos.slice(i * 6, i * 6 + 6);
    assert.ok(y0 < x * 0.1 && Math.abs(y1 - x * 0.1 - 2.7) < 1e-6);
    if (i) assert.ok(sink.uv[i * 4] - sink.uv[(i - 1) * 4] <= 12.001);
  }
  assert.ok(Math.abs(sink.uv[(n - 1) * 4] - 130) < 1e-6);
});

test('機場範圍的埤塘：碰到圍界或外環道路就去掉，遠處的埤塘、範圍內的河川與湖泊保留', () => {
  const airport = { id: 'main', x: 1000, z: 2000, heading_deg: 0 };
  const pond = (x: number, z: number, w: number, d: number, kind: number = RoadKind.pond) => ({ kind, verts: new Float32Array([x, z, x + w, z, x + w, z + d, x, z + d]), index: new Uint16Array([0, 1, 2, 0, 2, 3]) });
  const inside = pond(1000, 2000, 60, 40);
  const far = pond(1000, 9000, 60, 40);
  // 兩端都在圍界外、中段橫跨機場的長條水塘
  const across = pond(-3000, 2000, 8000, 30);
  const river = pond(1000, 2000, 60, 40, RoadKind.waterArea);
  const lake = pond(1000, 2000, 60, 40, RoadKind.lake);
  assert.deepEqual(clearPonds([inside, far, across, river, lake], [airport]), [far, river, lake]);
  assert.deepEqual(clearPonds([inside, far], []), [inside, far], '附近沒有機場時不變');
});
