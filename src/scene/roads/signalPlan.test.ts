import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KIND_STYLE, RoadKind, parseRoadTile, parseSignals, type RoadLine } from './roadTiles';
import {
  ALL_RED_S,
  HEAD,
  MARKS,
  SIGNAL_CYCLE_S,
  STOP_FROM_M,
  SignalPlanner,
  YELLOW_S,
  ZEBRA_FROM_M,
  marksLength,
  signalState,
  stopOffset,
  type SignalJunction,
} from './signalPlan';

const road = (kind: number, pts: number[], extra: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts), ...extra });
const plan = (lines: RoadLine[], signals: number[]): SignalJunction[] => {
  const p = new SignalPlanner(lines, signals);
  // 每次呼叫都要求暫停：分幀執行的結果要與一次做完相同
  while (!p.step(() => true));
  return p.junctions;
};
/** 兩條雙向道路相交於原點 */
const cross = (ns: number, ew: number): RoadLine[] => [road(ew, [-200, 0, 0, 0]), road(ew, [0, 0, 200, 0]), road(ns, [0, -200, 0, 0]), road(ns, [0, 0, 0, 200])];

test('十字路口：四個路臂都有標線，離開橫向道路的路面後才開始', () => {
  const lines = cross(RoadKind.primary, RoadKind.residential);
  const [j, ...rest] = plan(lines, [0, 0]);
  assert.equal(rest.length, 0);
  assert.equal(j.arms.length, 4);
  for (const a of j.arms) {
    const other = KIND_STYLE[lines[a.line].kind === RoadKind.primary ? RoadKind.residential : RoadKind.primary].widthM / 2;
    assert.ok(a.base >= other - 0.01 && a.base < other + 1.1, `${a.base} 與路面半寬 ${other}`);
    assert.equal(a.marks, lines[a.line].kind === RoadKind.primary ? MARKS.box : MARKS.stop, '主要道路才設機慢車停等區');
    assert.ok(a.inbound && a.outbound);
    assert.equal(lines[a.line].signals![a.atEnd ? 1 : 0], a, '標線寫回道路，供路面與車流使用');
  }
});

test('時相：同一走向同時放行，兩組不重疊，轉換時有黃燈與全紅；主要道路的綠燈較長', () => {
  const lines = cross(RoadKind.primary, RoadKind.residential);
  const [j] = plan(lines, [0, 0]);
  const main = j.arms.filter((a) => lines[a.line].kind === RoadKind.primary);
  const side = j.arms.filter((a) => lines[a.line].kind === RoadKind.residential);
  for (const g of [main, side]) assert.deepEqual([g[0].greenAt, g[0].greenS], [g[1].greenAt, g[1].greenS]);
  assert.ok(main[0].greenS > side[0].greenS && side[0].greenS >= 20, `${main[0].greenS}／${side[0].greenS}`);
  assert.equal(main[0].greenS + side[0].greenS + (YELLOW_S + ALL_RED_S) * 2, SIGNAL_CYCLE_S);
  let allRed = 0;
  for (let t = 0; t < SIGNAL_CYCLE_S; t += 0.25) {
    const [a, b] = [main[0], side[0]].map((g) => signalState(g.greenAt, g.greenS, t));
    assert.ok(a === 2 || b === 2, `${t} 秒時兩個方向同時放行`);
    if (a === 2 && b === 2) allRed += 0.25;
  }
  assert.ok(Math.abs(allRed - ALL_RED_S * 2) < 0.6, `全紅 ${allRed} 秒`);
});

test('分隔道路相交：四個號誌節點併成一個路口，內部的短線不設標線', () => {
  // 兩條各有兩個單向路面的道路，相距 12 m
  const one = (pts: number[]) => road(RoadKind.primary, pts, { lanes: 2, oneway: true });
  const lines = [
    one([200, 0, 12, 0]), one([12, 0, 0, 0]), one([0, 0, -200, 0]),
    one([-200, 12, 0, 12]), one([0, 12, 12, 12]), one([12, 12, 200, 12]),
    one([0, -200, 0, 0]), one([0, 0, 0, 12]), one([0, 12, 0, 200]),
    one([12, 200, 12, 12]), one([12, 12, 12, 0]), one([12, 0, 12, -200]),
  ];
  const js = plan(lines, [0, 0, 12, 0, 0, 12, 12, 12]);
  assert.equal(js.length, 1);
  assert.equal(js[0].arms.length, 8);
  assert.deepEqual(js[0].arms.map((a) => a.inbound).sort(), [false, false, false, false, true, true, true, true]);
  for (const i of [1, 4, 7, 10]) assert.equal(lines[i].signals, undefined, '路口內的短線');
  // 單向出口只有行人穿越道
  for (const a of js[0].arms) assert.equal(a.marks, a.inbound ? MARKS.box : MARKS.zebra);
  // 同一側的進、出口，穿越道在同一條線上
  const west = js[0].arms.filter((a) => a.dx < -0.9);
  assert.equal(west.length, 2);
  assert.ok(Math.abs(west[0].base - west[1].base) < 0.6);
});

test('號誌桿：立在進入方向停止線旁的右側路緣，懸臂伸向車道，雙面燈箱兼作對向的遠端左側號誌', () => {
  const lines = cross(RoadKind.primary, RoadKind.primary);
  const [j] = plan(lines, [0, 0]);
  assert.equal(j.posts.length, 4);
  const half = KIND_STYLE[RoadKind.primary].widthM / 2;
  for (const p of j.posts) {
    assert.equal(p.heads, HEAD.front + HEAD.back);
    // 兩條路的路面之外
    assert.ok(Math.abs(p.x) > half && Math.abs(p.z) > half, `${p.x}, ${p.z}`);
    const arm = j.arms.find((a) => a.line === p.line)!;
    // 由路口往外看在左側，也就是進入方向的右側（台灣靠右行駛）
    assert.ok(p.x * arm.dz - p.z * arm.dx > 0, '桿在進入方向的右側');
    // 正面朝向來車：與路臂往外的方向相同
    assert.ok(p.armZ * arm.dx - p.armX * arm.dz > 0.99, '正面朝向來車');
    // 懸臂端在進入車道的上方
    const tip = Math.abs((p.x + p.armX * p.armM) * arm.dz - (p.z + p.armZ * p.armM) * arm.dx);
    assert.ok(tip > half * 0.15 && tip < half * 0.6, `懸臂端離中心線 ${tip} m`);
    assert.deepEqual([p.greenAt, p.greenS], [arm.greenAt, arm.greenS]);
  }
});

test('丁字路口：沒有對向來車的方向，另在正前方立一支', () => {
  const lines = [road(RoadKind.primary, [-200, 0, 0, 0]), road(RoadKind.primary, [0, 0, 200, 0]), road(RoadKind.secondary, [0, 200, 0, 0])];
  const [j] = plan(lines, [0, 0]);
  const stem = j.arms.find((a) => a.line === 2)!;
  const own = j.posts.filter((p) => p.greenAt === stem.greenAt);
  assert.deepEqual(own.map((p) => p.heads).sort(), [HEAD.front, HEAD.back]);
  const far = own.find((p) => p.heads === HEAD.back)!;
  assert.ok(far.z < -KIND_STYLE[RoadKind.primary].widthM / 2, '在橫向道路的對面');
  // 背面朝向來車（來車由 +z 側駛來）
  assert.ok(far.armX > 0.99);
});

test('路臂太短時改用較短的標線組合；國道與步道不設號誌', () => {
  const lines = cross(RoadKind.primary, RoadKind.primary);
  lines[1] = road(RoadKind.primary, [0, 0, 14, 0]);
  const [j] = plan(lines, [0, 0]);
  const short = j.arms.find((a) => a.line === 1)!;
  assert.ok(short.marks < MARKS.box && short.base + marksLength(short.marks) <= 14, `組合 ${short.marks}、起算處 ${short.base}`);
  assert.equal(plan([road(RoadKind.motorway, [-200, 0, 0, 0]), road(RoadKind.motorway, [0, 0, 200, 0])], [0, 0]).length, 0);
  assert.equal(plan(lines, []).length, 0);
});

test('停止線：機車停在行人穿越道旁，汽車停在機慢車停等區之後', () => {
  assert.ok(stopOffset(MARKS.box, true) < stopOffset(MARKS.box, false));
  assert.equal(stopOffset(MARKS.stop, true), stopOffset(MARKS.stop, false));
  assert.equal(stopOffset(MARKS.zebra, false), ZEBRA_FROM_M);
  assert.ok(stopOffset(MARKS.stop, false) > STOP_FROM_M);
});

const root = new URL('../../../public/world/', import.meta.url);
test('號誌資料：座標與道路的端點相同；全台約 4 萬個節點，離島也有', () => {
  const m = JSON.parse(readFileSync(new URL('roads/v06/manifest.json', root), 'utf8')) as { tiles: string[]; origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
  const buf = readFileSync(new URL('signals_v01.bin', root));
  assert.ok(buf.byteLength < 200 * 1024, `${buf.byteLength} bytes`);
  const all = parseSignals(new Uint8Array(buf).buffer);
  let n = 0;
  for (const v of all.values()) n += v.length / 2;
  assert.ok(n > 40000 && n < 46000, `${n} 個節點`);
  const islands = JSON.parse(readFileSync(new URL('roads/islands_v02/manifest.json', root), 'utf8')) as { tiles: string[] };
  assert.ok(islands.tiles.some((k) => all.has(k)), '離島');
  for (const k of all.keys()) assert.ok(m.tiles.includes(k) || islands.tiles.includes(k), `分塊 ${k} 沒有道路`);

  // 臺北市區的一個分塊：每個號誌都在道路節點上，大多數的路口有停止線與號誌桿
  const [ix, iz] = [8, 2];
  const [cx, cz] = [m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m];
  const tile = parseRoadTile(new Uint8Array(readFileSync(new URL(`roads/v06/r_${ix}_${iz}.bin`, root))).buffer, cx, cz, m.unit_m);
  const at = Float32Array.from(all.get(`${ix}_${iz}`)!, (v, i) => (i % 2 ? cz : cx) + v * m.unit_m);
  const ends = new Set(tile.lines.flatMap(({ pts }) => [`${pts[0]},${pts[1]}`, `${pts[pts.length - 2]},${pts[pts.length - 1]}`]));
  for (let i = 0; i < at.length; i += 2) assert.ok(ends.has(`${at[i]},${at[i + 1]}`), `號誌 ${at[i]}, ${at[i + 1]} 不在道路端點`);
  const p = new SignalPlanner(tile.lines, at);
  p.step(() => false);
  assert.ok(p.junctions.length > 2500 && p.junctions.length < at.length / 2);
  const inbound = p.junctions.flatMap((j) => j.arms).filter((a) => a.inbound);
  const stops = inbound.filter((a) => a.marks >= MARKS.stop).length / inbound.length;
  assert.ok(stops > 0.75, `${(stops * 100).toFixed(0)}% 的進入方向有停止線`);
  assert.ok(p.junctions.filter((j) => j.posts.length >= 2).length / p.junctions.length > 0.9);
});
