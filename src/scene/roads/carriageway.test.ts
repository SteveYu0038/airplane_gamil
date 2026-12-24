import test from 'node:test';
import assert from 'node:assert/strict';
import { CarriagewayFinder, EDGE_LEFT_M, EDGE_U, drivable, isOneWay, laneCount, leftHalf } from './carriageway';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

const road = (kind: number, ...pts: number[]): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts) });
const find = (...lines: RoadLine[]): RoadLine[] => {
  const f = new CarriagewayFinder(lines);
  // 每次都中斷，確認可以分幀接續
  let n = 0;
  while (!f.step(() => true)) assert.ok(++n < 500);
  return lines;
};

test('中央分隔道路：兩個方向各一條線，左緣在中間切齊並留出分隔帶', () => {
  // 往東（+x）在南側、往西在北側：靠右行駛時對向在左邊
  const [a, b] = find(road(RoadKind.primary, 0, 6, 400, 6), road(RoadKind.primary, 400, 0, 0, 0));
  const half = KIND_STYLE[RoadKind.primary].widthM / 2;
  for (const l of [a, b]) {
    assert.ok(l.oneway && isOneWay(l));
    assert.equal(laneCount(l), 2);
    for (const s of [0, 130, 400]) assert.ok(Math.abs(leftHalf(l, s, half) - 2.65) < 0.02, `${leftHalf(l, s, half)}`);
  }
  // 行車範圍的中央往右移，兩側邊線之間寬度相符
  const [shift, wide] = drivable(a, 200, half);
  assert.ok(Math.abs(shift + wide - half * EDGE_U) < 1e-6 && Math.abs(wide - shift - (2.65 - EDGE_LEFT_M)) < 0.02);
});

test('不是分隔道路：單獨一條、同向並行、對向在右側、等級不同或距離太遠', () => {
  const two = (...l: RoadLine[]) => assert.ok(find(...l).every((x) => !x.oneway && !x.left && laneCount(x) === 0));
  two(road(RoadKind.primary, 0, 0, 400, 0));
  two(road(RoadKind.primary, 0, 6, 400, 6), road(RoadKind.primary, 0, 0, 400, 0));
  two(road(RoadKind.primary, 0, 0, 400, 0), road(RoadKind.primary, 400, 6, 0, 6));
  two(road(RoadKind.primary, 0, 6, 400, 6), road(RoadKind.secondary, 400, 0, 0, 0));
  two(road(RoadKind.primary, 0, 60, 400, 60), road(RoadKind.primary, 400, 0, 0, 0));
  // 只有一小段靠近：長的那條仍是雙向
  assert.ok(!find(road(RoadKind.secondary, 0, 6, 400, 6), road(RoadKind.secondary, 60, 0, 0, 0))[0].oneway);
  const [plain] = find(road(RoadKind.primary, 0, 0, 400, 0));
  assert.deepEqual(drivable(plain, 10, 5), [0, 5 * EDGE_U]);
});

test('國道與快速道路一律單向；車道數依中央切齊後的寬度', () => {
  const [solo] = find(road(RoadKind.motorway, 0, 0, 400, 0));
  assert.ok(isOneWay(solo) && laneCount(solo) === 3 && !solo.left);
  const lanes = (kind: number, gap: number) => laneCount(find(road(kind, 0, gap, 400, gap), road(kind, 400, 0, 0, 0))[0]);
  assert.equal(lanes(RoadKind.motorway, 10), 3);
  assert.equal(lanes(RoadKind.trunk, 5.5), 2);
  assert.equal(lanes(RoadKind.primary, 14), 3);
  assert.equal(lanes(RoadKind.tertiary, 3.5), 1);
});

test('前後相接的兩條線在節點上左緣位置相同，車道線接得起來；分隔帶寬度漸變', () => {
  // 對向路面由相距 5 m 漸寬到 9 m
  const [a, b] = find(road(RoadKind.primary, 0, 5, 200, 7), road(RoadKind.primary, 200, 7, 400, 9), road(RoadKind.primary, 400, 0, 0, 0));
  const end = leftHalf(a, 1e9, 5);
  assert.ok(Math.abs(end - leftHalf(b, 0, 5)) < 1e-4);
  assert.ok(leftHalf(a, 0, 5) < end && end < leftHalf(b, 1e9, 5));
});
