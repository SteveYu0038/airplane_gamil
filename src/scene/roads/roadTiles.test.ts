import test from 'node:test';
import assert from 'node:assert/strict';
import { BRIDGE_FLAG, KIND_STYLE, RoadKind, buildRibbon, createSink, cutArea, parseRoadTile } from './roadTiles';

/** 依 tools/world/build_roads_v01.py 的格式組一個分塊 */
function makeTile(): ArrayBuffer {
  const parts: number[] = [];
  const u8 = (v: number) => parts.push(v & 255);
  const u16 = (v: number) => (u8(v), u8(v >> 8));
  const u32 = (v: number) => (u16(v & 0xffff), u16(v >>> 16));
  const i16 = (v: number) => u16(v < 0 ? v + 65536 : v);
  'RD01'.split('').forEach((c) => u8(c.charCodeAt(0)));
  u32(2);
  u32(1);
  // 國道（橋梁）：(−10, 0) → (10, 0) m
  u8(RoadKind.motorway | BRIDGE_FLAG); u8(0); u16(2); i16(-20); i16(0); i16(20); i16(0);
  // 鐵路 3 點
  u8(RoadKind.rail); u8(0); u16(3); i16(0); i16(0); i16(0); i16(100); i16(100); i16(100);
  // 湖面 3 頂點 1 三角形（3 個索引 → 補 2 位元組）
  u8(RoadKind.lake); u8(0); u16(3); u32(3); i16(0); i16(0); i16(40); i16(0); i16(0); i16(40); u16(0); u16(1); u16(2); u16(0);
  return new Uint8Array(parts).buffer;
}

test('道路分塊：解析線、橋梁旗標與水面三角形（座標相對分塊中心）', () => {
  const t = parseRoadTile(makeTile(), 1000, 2000, 0.5);
  assert.equal(t.lines.length, 2);
  assert.equal(t.lines[0].kind, RoadKind.motorway);
  assert.equal(t.lines[0].bridge, true);
  assert.deepEqual(Array.from(t.lines[0].pts), [990, 2000, 1010, 2000]);
  assert.equal(t.lines[1].bridge, false);
  assert.deepEqual(Array.from(t.lines[1].pts.slice(4)), [1050, 2050]);
  assert.equal(t.areas.length, 1);
  assert.deepEqual(Array.from(t.areas[0].index), [0, 1, 2]);
  assert.deepEqual(Array.from(t.areas[0].verts), [1000, 2000, 1020, 2000, 1000, 2020]);
  assert.throws(() => parseRoadTile(new Uint8Array(12).buffer, 0, 0, 0.5));
});

test('帶狀網格：依間距細分、寬度正確、高度取自地形', () => {
  const sink = createSink();
  buildRibbon(sink, new Float64Array([0, 0, 100, 0]), 10, RoadKind.primary, 25, (x) => x * 0.1);
  // 100 m ÷ 25 m = 4 段 → 5 對頂點
  assert.equal(sink.pos.length / 3, 10);
  assert.equal(sink.index.length, 4 * 6);
  // 第一對頂點：沿 +X 前進，左右各 5 m
  assert.deepEqual([Math.abs(sink.pos[2]), Math.abs(sink.pos[5])], [5, 5]);
  assert.equal(sink.pos[3 * 9 + 1], 10, '終點高度 = 100 × 0.1');
  assert.equal(sink.uv[sink.uv.length - 1], 100, 'v 為沿線距離');
});

test('帶狀網格：skip 區域切斷折線（機場場站內不鋪路），直角轉彎斜接不爆開', () => {
  const sink = createSink();
  buildRibbon(sink, new Float64Array([0, 0, 100, 0]), 4, RoadKind.minor, 10, () => 0, (x) => x > 40 && x < 60);
  // 0..40（5 點）與 60..100（5 點）兩段
  assert.equal(sink.pos.length / 3, 20);
  assert.equal(sink.index.length, (4 + 4) * 6);
  const corner = createSink();
  buildRibbon(corner, new Float64Array([0, 0, 50, 0, 50, 50]), 10, RoadKind.minor, 100, () => 0);
  for (let i = 0; i < corner.pos.length; i += 3) {
    assert.ok(Math.abs(corner.pos[i]) < 70 && Math.abs(corner.pos[i + 2]) < 70, '斜接頂點不應遠離');
  }
});

test('水面多邊形：場站範圍內挖除，範圍外原樣保留', () => {
  // 100 × 1000 m 的水道，場站佔 x 任意、z 300～600
  const verts = [0, 0, 100, 0, 100, 1000, 0, 1000];
  const index = [0, 1, 2, 0, 2, 3];
  const inSite = (_x: number, z: number) => z >= 300 && z <= 600;
  const cut = cutArea(verts, index, inSite);
  let area = 0;
  for (let i = 0; i < cut.index.length; i += 3) {
    const p = [0, 1, 2].map((k) => [cut.verts[cut.index[i + k] * 2], cut.verts[cut.index[i + k] * 2 + 1]]);
    for (const [x, z] of p) assert.ok(!inSite(x, z), `頂點 (${x}, ${z}) 仍在場站內`);
    area += Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
  }
  // 場站外共 70,000 m²；沿邊界裁切，誤差在 0.5% 內
  assert.ok(area > 69650 && area <= 70000, `保留面積 ${area}`);
  const same = cutArea(verts, index, () => false);
  assert.equal(same.index, index);
});

test('道路類別：巷道與小溪為近景層，縣道鄉道為中景層，主要道路、鐵路、河川為遠景層', () => {
  assert.equal(KIND_STYLE[RoadKind.residential].tier, 'c');
  assert.equal(KIND_STYLE[RoadKind.stream].tier, 'c');
  assert.equal(KIND_STYLE[RoadKind.tertiary].tier, 'b');
  for (const k of [RoadKind.motorway, RoadKind.primary, RoadKind.rail, RoadKind.river]) assert.equal(KIND_STYLE[k].tier, 'a');
  assert.ok(KIND_STYLE[RoadKind.motorway].widthM > KIND_STYLE[RoadKind.residential].widthM);
});
