import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints, type Point } from './glbTestPoints';

const load = readGlbPoints('public/models/airbus_a350_1000.glb');
const part = async (name: string) => (await load)(`SLX_A350_Cockpit_${name}`);

// 頂板平面（GLB 座標）：左後角、往機鼻方向、朝駕駛艙的法線；與 build_a350_v43.py 的 at() 相同
const ORIGIN = [-0.42, 6.58, -30.55];
const DOWN = [0, -0.249041, -0.968493];
const OUT = [0, -0.968493, 0.249041];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 換成頂板座標：x 向右、y 往機鼻、h 凸出高度（公尺）。 */
function onPanel(p: Point) {
  const d = [p[0] - ORIGIN[0], p[1] - ORIGIN[1], p[2] - ORIGIN[2]];
  return { x: d[0], y: dot(d, DOWN), h: dot(d, OUT) };
}

/** 把相距 12 mm 內的點併成一群，回傳各群的第一點。 */
function groups(points: { x: number; y: number }[]) {
  const out: { x: number; y: number }[] = [];
  for (const p of points) if (!out.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.012)) out.push(p);
  return out;
}

test('A350-1000 v43：頂板有 15 個旋鈕與 16 個撥動開關，且都在面板範圍內', async () => {
  const points = (await part('Overhead_Knobs')).map(onPanel);
  // 撥桿頂端高 17 mm 以上；旋鈕的白色指標頂面高 13.4 mm，是唯一落在這個高度的零件
  assert.equal(groups(points.filter((p) => p.h > 0.017)).length, 16, '撥動開關數量');
  const toggles = groups(points.filter((p) => p.h > 0.017));
  const pointers = points.filter((p) => Math.abs(p.h - 0.0134) < 0.00008 && !toggles.some((t) => Math.hypot(p.x - t.x, p.y - t.y) < 0.012));
  assert.equal(groups(pointers).length, 15, '旋鈕數量');
  for (const p of points) {
    assert.ok(p.x > 0 && p.x < 0.84 && p.y > 0 && p.y < 1.4455, `操作件超出頂板：${p.x.toFixed(3)}, ${p.y.toFixed(3)}`);
    assert.ok(p.h > -0.0005 && p.h < 0.02, `操作件高度 ${p.h.toFixed(4)}`);
  }
});

test('A350-1000 v43：頂板按鍵凸出面板，三欄都有', async () => {
  const points = (await part('Overhead_Buttons')).map(onPanel);
  for (const [name, x0, x1] of [['左', 0.006, 0.228], ['中', 0.234, 0.606], ['右', 0.612, 0.834]] as const) {
    const column = points.filter((p) => p.x > x0 && p.x < x1);
    assert.ok(column.filter((p) => p.h > 0.002).length > 100, `${name}欄按鍵沒有凸出`);
  }
  assert.ok(points.every((p) => [[0.006, 0.228], [0.234, 0.606], [0.612, 0.834]].some(([a, b]) => p.x > a && p.x < b)), '按鍵跨到分欄間隙');
});

test('A350-1000 v43：左右遮陽板對稱，前緣有滑軌', async () => {
  const visor = (await part('Shell')).filter((p) => p[2] < -32.02 && p[2] > -32.215 && Math.abs(p[0]) > 0.27 && Math.abs(p[0]) < 0.87 && p[1] > 6.1 && p[1] < 6.36);
  const left = visor.filter((p) => p[0] < 0);
  const right = visor.filter((p) => p[0] > 0);
  assert.ok(left.length > 1000, `左側遮陽板頂點 ${left.length}`);
  for (const axis of [1, 2]) {
    for (const pick of [Math.min, Math.max]) {
      assert.ok(Math.abs(pick(...left.map((p) => p[axis])) - pick(...right.map((p) => p[axis]))) < 0.01, `左右範圍不一致（軸 ${axis}）`);
    }
  }
  for (const side of [left, right]) {
    const rail = side.filter((p) => p[2] < -32.19).map((p) => Math.abs(p[0]));
    assert.ok(Math.max(...rail) - Math.min(...rail) > 0.5, '滑軌長度');
  }
});
