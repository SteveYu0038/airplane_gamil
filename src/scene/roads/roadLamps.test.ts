import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDCOVER } from '../../sim/terrainData';
import { DarkGrid, JUNCTION_LAMP_M, SPARSE_EVERY, lampPeriod } from './roadLight';
import { LAMP_AT_GLSL, LAMP_STRIDE, RoadMask, createLampSink, lampArm, lampOffset, placeLamps, type LampContext } from './roadLamps';
import { KIND_STYLE, RoadKind, buildRibbon, type RibbonSink, type RoadLine } from './roadTiles';

const RECT = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
const road = (kind: number, pts: number[], extra: Partial<RoadLine> = {}): RoadLine => ({ kind, bridge: false, pts: new Float32Array(pts), ...extra }) as RoadLine;

function place(lines: RoadLine[], id = 0, opt: { cover?: number; trims?: [number, number]; ctx?: Partial<LampContext>; deck?: (s: number) => number | null } = {}) {
  const mask = new RoadMask().reset(RECT);
  lines.forEach((l, i) => mask.paint(l, i));
  const sink = createLampSink();
  const ctx: LampContext = { rect: RECT, dark: new DarkGrid(RECT, () => opt.cover ?? LANDCOVER.urban), mask, surface: () => 5, skip: () => false, ...opt.ctx };
  placeLamps(sink, lines[id], id, ctx, ...(opt.trims ?? [0, 0]), opt.deck);
  const all = [...sink.main, ...sink.lane];
  const rows = Array.from({ length: all.length / LAMP_STRIDE }, (_, i) => all.slice(i * LAMP_STRIDE, (i + 1) * LAMP_STRIDE));
  return { sink, rows };
}

test('市區道路：等距、左右交錯，燈桿在路緣外、燈臂朝向路面', () => {
  const { rows, sink } = place([road(RoadKind.secondary, [-150, 0, 150, 0])]);
  assert.equal(rows.length, 300 / lampPeriod(RoadKind.secondary));
  assert.equal(sink.lane.length, 0);
  const half = KIND_STYLE[RoadKind.secondary].widthM / 2;
  rows.forEach(([x, y, z, fx, fz], i) => {
    assert.ok(Math.abs(x - (-150 + (i + 0.5) * 30)) < 1e-6);
    assert.equal(y, 5);
    // 向東行進，右側為南（z 為正）
    assert.equal(Math.sign(z), i % 2 ? -1 : 1);
    assert.ok(Math.abs(z) > half);
    assert.ok(Math.abs(fx) < 1e-9 && fz === -Math.sign(z));
    assert.ok(Math.abs(Math.abs(z) - lampArm(RoadKind.secondary) - lampOffset(RoadKind.secondary)) < 1e-6);
  });
});

test('國道與中央分隔道路的燈都在行進方向右側；巷道的燈分開存放', () => {
  assert.ok(place([road(RoadKind.motorway, [-150, 0, 150, 0])]).rows.every((r) => r[2] > 0));
  // 中央分隔道路的每個方向各一條線：燈桿都在外側，不立在分隔帶
  assert.ok(place([road(RoadKind.primary, [-150, 0, 150, 0], { oneway: true })]).rows.every((r) => r[2] > 0));
  const { sink } = place([road(RoadKind.residential, [-150, 0, 150, 0])]);
  assert.ok(sink.main.length === 0 && sink.lane.length > 0);
});

test('路面著色器的左右與燈桿一致：右側的頂點 u 為負', () => {
  const sink: RibbonSink = { pos: [], uv: [], kindW: [], index: [] };
  buildRibbon(sink, [-150, 0, 150, 0], 8, RoadKind.secondary, 25, () => 0);
  for (let i = 0; i < sink.uv.length / 2; i++) assert.equal(Math.sign(sink.uv[i * 2]), -Math.sign(sink.pos[i * 3 + 2]));
  for (let k: number = RoadKind.motorway; k <= RoadKind.minor; k++) {
    assert.ok(LAMP_AT_GLSL.includes(`vec2(${(KIND_STYLE[k].widthM / 2).toFixed(2)}, ${lampOffset(k).toFixed(2)})`));
  }
});

test('農地每四盞亮一盞，山區只有路口設燈', () => {
  const line = road(RoadKind.secondary, [-480, 0, 480, 0]);
  const city = place([line]).rows.length;
  const farm = place([line], 0, { cover: LANDCOVER.farmland }).rows;
  assert.equal(farm.length, city / SPARSE_EVERY);
  assert.deepEqual(farm.slice(0, 2).map((r) => Math.sign(r[2])), [1, -1], '仍左右交錯');
  assert.equal(place([line], 0, { cover: LANDCOVER.forest }).rows.length, 0);
  const cross = place([line], 0, { cover: LANDCOVER.forest, trims: [12, 9] }).rows;
  assert.deepEqual(cross.map((r) => Math.round(r[0])), [-480 + 12 + JUNCTION_LAMP_M, 480 - 9 - JUNCTION_LAMP_M]);
  assert.equal(place([line], 0, { trims: [12, 9] }).rows.length, city, '全線設燈時不另外加路口燈');
});

test('燈桿不立在別條道路上：改到對側，兩側都是道路則不設', () => {
  const main = road(RoadKind.secondary, [-150, 0, 150, 0]);
  const off = KIND_STYLE[RoadKind.secondary].widthM / 2 + 1.5;
  const south = road(RoadKind.secondary, [-150, off, 150, off]);
  const north = road(RoadKind.secondary, [-150, -off, 150, -off]);
  assert.ok(place([main, south]).rows.every((r) => r[2] < 0));
  assert.equal(place([main, south, north]).rows.length, 0);
  // 上方的高架不受地面道路影響，燈桿立在橋面高度
  const deck = place([{ ...main, bridge: true } as RoadLine, south, north], 0, { deck: () => 20 }).rows;
  assert.equal(deck.length, 10);
  assert.ok(deck.every((r) => r[1] === 20));
});

test('跑道淨空與場地範圍內不設燈；鄰格的燈不重複', () => {
  const line = road(RoadKind.secondary, [-150, 0, 150, 0]);
  assert.ok(place([line], 0, { ctx: { skip: (x) => x < 0 } }).rows.every((r) => r[0] >= 0));
  const left = place([line], 0, { ctx: { rect: { ...RECT, maxX: 0 } } }).rows.length;
  const right = place([line], 0, { ctx: { rect: { ...RECT, minX: 0 } } }).rows.length;
  assert.equal(left + right, 10);
});

test('坡地道路的燈桿立在路面高度；隧道內不設燈', () => {
  const ln = road(RoadKind.primary, [-150, 0, 150, 0]);
  const { rows } = place([ln], 0, { deck: (s) => (s > 100 && s < 200 ? null : 9) });
  assert.ok(rows.length > 0 && rows.every((r) => r[1] === 9 && Math.abs(r[0]) >= 50));
});
