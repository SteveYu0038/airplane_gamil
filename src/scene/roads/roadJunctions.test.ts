import test from 'node:test';
import assert from 'node:assert/strict';
import { JunctionPlanner, TRIMS } from './roadJunctions';
import { RoadKind, buildRibbon, createSink, type RoadLine } from './roadTiles';

const line = (kind: number, ...pts: number[]): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts) });
const plan = (lines: RoadLine[]) => {
  const p = new JunctionPlanner(lines);
  assert.ok(p.step(() => false));
  const t = p.plan!.trims;
  return { order: [...p.plan!.order], trims: lines.map((_, i) => [...t.slice(i * TRIMS, (i + 1) * TRIMS)]), approaches: p.plan!.approaches };
};

test('十字路口：支線標線到主線邊緣為止，主線的車道線連續', () => {
  const { trims, order } = plan([
    line(RoadKind.primary, -100, 0, 0, 0),
    line(RoadKind.primary, 0, 0, 100, 0),
    line(RoadKind.secondary, 0, -100, 0, 0),
    line(RoadKind.secondary, 0, 0, 0, 100),
  ]);
  // 主線半寬 5 m：兩條支線的邊線與中線都退到 5 m 以外、8 m 以內
  for (const v of trims[2].slice(3)) assert.ok(v >= 5 && v <= 8, `支線終點 ${v}`);
  for (const v of trims[3].slice(0, 3)) assert.ok(v >= 5 && v <= 8, `支線起點 ${v}`);
  assert.deepEqual(trims[2].slice(0, 3), [0, 0, 0], '另一端沒有路口');
  // 主線：中線不中斷，兩側在路口開口
  assert.equal(trims[0][4], 0);
  assert.equal(trims[1][1], 0);
  assert.ok(trims[0][3] >= 4 && trims[0][5] >= 4);
  // 支線先畫，主線蓋在上面
  assert.deepEqual(order, [2, 3, 0, 1]);
});

test('匝道小角度匯入：內側標線在離開主線路面後才開始，外側較早', () => {
  // 匝道由 (0, 0) 往 +x 以約 5.7 度岔出，資料在 60 m 處切成兩段
  const { trims } = plan([
    line(RoadKind.motorway, -300, 0, 0, 0),
    line(RoadKind.motorway, 0, 0, 300, 0),
    line(RoadKind.motorway, 0, 0, 60, 6),
    line(RoadKind.motorway, 60, 6, 300, 30),
  ]);
  const [left, , right] = trims[2];
  // 帶狀網格的左側在前進方向的 (−dz, dx)，往 +x 時為 +z：這裡是遠離主線的外側
  assert.ok(left < 16, `外側 ${left}`);
  assert.ok(right >= 60, '內側整段都在主線路面內');
  // 內側邊線離匝道中心 4.84 m，匝道中心離主線 10.3 m 時離開：約 103 m，扣掉第一段 60 m
  assert.ok(trims[3][2] > 36 && trims[3][2] < 50, `跨越資料切點後 ${trims[3][2]}`);
  // 主線面向匝道的一側開口，另一側連續
  assert.ok(trims[1][0] > 90 && trims[1][2] < 8, `主線 ${trims[1]}`);
});

test('間距很近的雙向分隔道路：分開到固定間距後恢復標線，不會整條沒有標線', () => {
  const { trims } = plan([
    line(RoadKind.primary, -100, 0, 0, 0),
    line(RoadKind.primary, 0, 0, 40, 3, 600, 3),
    line(RoadKind.primary, 0, 0, 40, -3, 600, -3),
  ]);
  for (const t of trims) for (const v of t) assert.ok(v < 80, `${t}`);
});

test('轉折處兩條線共用端面，路面沒有缺口', () => {
  const lines = [line(RoadKind.primary, 0, 0, 100, 0), line(RoadKind.primary, 200, 50, 100, 0)];
  plan(lines);
  const ends = lines.map((l) => {
    const s = createSink();
    buildRibbon(s, l.pts, 10, l.kind, 500, () => 0, { joint: l.joint });
    return s.pos.slice(-6);
  });
  // 兩條都在終點相接，走向相反，左右互換
  for (const [i, j] of [[0, 3], [2, 5]]) {
    assert.ok(Math.abs(ends[0][i] - ends[1][j]) < 1e-3 && Math.abs(ends[0][j] - ends[1][i]) < 1e-3, JSON.stringify(ends));
  }
  // 急彎維持各自的端面
  const sharp = [line(RoadKind.minor, 0, 0, 100, 0), line(RoadKind.minor, 100, 0, 20, 20)];
  plan(sharp);
  assert.equal(sharp[0].joint, undefined);
});

test('巷道不影響主要道路的標線；橋梁兩端的平面道路會記下', () => {
  const bridge: RoadLine = { ...line(RoadKind.primary, 100, 0, 160, 0), bridge: true, y: new Float32Array([0, 0]), ends: 3 };
  const { trims, approaches } = plan([line(RoadKind.primary, 0, 0, 100, 0), bridge, line(RoadKind.residential, 100, 0, 100, 50)]);
  assert.deepEqual(trims[0], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(approaches.sort(), [0, 2]);
});

test('相隔數公尺的斷頭接起來：橋的端點不動，走向不相接的不接', () => {
  const bridge: RoadLine = { ...line(RoadKind.primary, 102, 0.5, 160, 0), bridge: true, y: new Float32Array([5, 5]), ends: 1 };
  const flat = line(RoadKind.primary, 0, 0, 100, 0);
  const { approaches } = plan([flat, bridge]);
  assert.deepEqual([...flat.pts], [0, 0, 102, 0.5]);
  assert.deepEqual([...bridge.pts].slice(0, 2), [102, 0.5]);
  assert.deepEqual(approaches, [0]);
  // 並排的兩個斷頭（死巷）維持原狀
  const alleys = [line(RoadKind.residential, 0, 0, 50, 0), line(RoadKind.residential, 0, 4, 50, 4)];
  plan(alleys);
  assert.deepEqual([...alleys[1].pts], [0, 4, 50, 4]);
});

test('可分幀執行，結果相同', () => {
  const lines = Array.from({ length: 400 }, (_, i) => line(RoadKind.primary, (i % 20) * 50, Math.floor(i / 20) * 50, (i % 20) * 50 + 50, Math.floor(i / 20) * 50));
  const p = new JunctionPlanner(lines);
  let calls = 0;
  while (!p.step(() => true)) calls++;
  assert.ok(calls > 3);
  assert.deepEqual([...p.plan!.order], plan(lines).order);
});

test('節點資料：兩側共用最寬道路的半寬，沒有相接的一端與接橋梁的一端另外標記', () => {
  const lines = [
    line(RoadKind.primary, -100, 0, 0, 0),
    line(RoadKind.residential, 0, 0, 0, 80),
    { ...line(RoadKind.primary, 0, 0, 100, 0), bridge: true, y: new Float32Array([10, 10]) },
  ];
  plan(lines);
  assert.deepEqual(lines[0].nodeHalf, [5, 5]);
  assert.deepEqual(lines[1].nodeHalf, [5, 2.25]);
  assert.deepEqual(lines.map((l) => l.open), [1, 2, 2]);
  // 橋梁不收窄，相接的一端也不收窄；巷道自己的一端沒有可收窄的道路
  assert.deepEqual(lines.map((l) => l.nodeWide), [2, 3, 3]);
});
