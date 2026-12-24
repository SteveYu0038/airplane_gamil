import test from 'node:test';
import assert from 'node:assert/strict';
import { BRIDGE_FLAG, KIND_STYLE, RoadKind, areaMask, buildRibbon, createSink, cutArea, parseRoadTile, shoreLines, subdivideArea } from './roadTiles';

/** 依 tools/world/build_roads_v05.py 的格式組一個分塊 */
function makeTile(): ArrayBuffer {
  const parts: number[] = [];
  const u8 = (v: number) => parts.push(v & 255);
  const u16 = (v: number) => (u8(v), u8(v >> 8));
  const u32 = (v: number) => (u16(v & 0xffff), u16(v >>> 16));
  const i16 = (v: number) => u16(v < 0 ? v + 65536 : v);
  'RD02'.split('').forEach((c) => u8(c.charCodeAt(0)));
  u32(2);
  u32(2);
  u32(1);
  // 國道（橋梁，起點接地）：(−10, 0) → (10, 0) → (20, 0) m，橋面 3 → 8 → 8.5 m（3 點 → 補 2 位元組）
  u8(RoadKind.motorway | BRIDGE_FLAG); u8(1); u16(3); i16(-20); i16(0); i16(20); i16(0); i16(40); i16(0); i16(30); i16(80); i16(85); u16(0);
  // 鐵路 3 點
  u8(RoadKind.rail); u8(0); u16(3); i16(0); i16(0); i16(0); i16(100); i16(100); i16(100);
  // 橋墩：(5, 0) m，走向 +X
  i16(10); i16(0); u8(127); u8(0); i16(70); u8(RoadKind.motorway); u8(0); u16(0);
  // 湖面 3 頂點 1 三角形（3 個索引 → 補 2 位元組）
  u8(RoadKind.lake); u8(0); u16(3); u32(3); i16(0); i16(0); i16(40); i16(0); i16(0); i16(40); u16(0); u16(1); u16(2); u16(0);
  // 附水位 1127.2 m 的水庫
  u8(RoadKind.lake); u8(1); u16(3); u32(3); u16(11272); u16(0); i16(0); i16(0); i16(-40); i16(0); i16(0); i16(-40); u16(0); u16(1); u16(2); u16(0);
  return new Uint8Array(parts).buffer;
}

test('道路分塊：解析線、橋梁旗標與水面三角形（座標相對分塊中心）', () => {
  const t = parseRoadTile(makeTile(), 1000, 2000, 0.5);
  assert.equal(t.lines.length, 2);
  assert.equal(t.lines[0].kind, RoadKind.motorway);
  assert.equal(t.lines[0].bridge, true);
  assert.deepEqual(Array.from(t.lines[0].pts), [990, 2000, 1010, 2000, 1020, 2000]);
  assert.deepEqual(Array.from(t.lines[0].y!, (v) => Math.round(v * 10) / 10), [3, 8, 8.5]);
  assert.equal(t.lines[0].ends, 1);
  assert.equal(t.piers.length, 1);
  assert.deepEqual([t.piers[0].x, t.piers[0].z, t.piers[0].dx, t.piers[0].y], [1005, 2000, 1, 7]);
  assert.equal(t.lines[1].bridge, false);
  assert.deepEqual(Array.from(t.lines[1].pts.slice(4)), [1050, 2050]);
  assert.equal(t.areas.length, 2);
  assert.equal(t.areas[0].level, undefined);
  assert.equal(Math.round(t.areas[1].level! * 10), 11272);
  assert.deepEqual(Array.from(t.areas[1].verts), [1000, 2000, 980, 2000, 1000, 1980]);
  assert.deepEqual(Array.from(t.areas[0].index), [0, 1, 2]);
  assert.deepEqual(Array.from(t.areas[0].verts), [1000, 2000, 1020, 2000, 1000, 2020]);
  assert.throws(() => parseRoadTile(new Uint8Array(16).buffer, 0, 0, 0.5));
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
  buildRibbon(sink, new Float64Array([0, 0, 100, 0]), 4, RoadKind.minor, 10, () => 0, { skip: (x) => x > 40 && x < 60 });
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

/** 兩個三角形組成的 200 × 100 m 矩形水面 */
const RECT_AREA = { verts: [0, 0, 200, 0, 200, 100, 0, 100], index: [0, 1, 2, 0, 2, 3] };
const areaOf = (a: { verts: ArrayLike<number>; index: ArrayLike<number> }) => {
  let sum = 0;
  for (let i = 0; i < a.index.length; i += 3) {
    const [p, q, r] = [a.index[i] * 2, a.index[i + 1] * 2, a.index[i + 2] * 2];
    sum += Math.abs((a.verts[q] - a.verts[p]) * (a.verts[r + 1] - a.verts[p + 1]) - (a.verts[q + 1] - a.verts[p + 1]) * (a.verts[r] - a.verts[p])) / 2;
  }
  return sum;
};

test('水面細分：邊長不超過上限、總面積不變、相鄰三角形共用切點（沒有裂縫）', () => {
  const s = subdivideArea(RECT_AREA.verts, RECT_AREA.index, 42);
  assert.ok(Math.abs(areaOf(s) - 20000) < 1e-6);
  const edges = new Map<string, number>();
  for (let i = 0; i < s.index.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const [p, q] = [s.index[i + e], s.index[i + ((e + 1) % 3)]];
      const [ax, az, bx, bz] = [s.verts[p * 2], s.verts[p * 2 + 1], s.verts[q * 2], s.verts[q * 2 + 1]];
      assert.ok(Math.hypot(ax - bx, az - bz) <= 42 + 1e-6);
      const k = p < q ? `${p}_${q}` : `${q}_${p}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
      // 只出現一次的邊必須在矩形外框上，否則就是裂縫
      if (edges.get(k) === 2) edges.delete(k);
    }
  }
  for (const k of edges.keys()) {
    const [p, q] = k.split('_').map(Number);
    const onSide = (c: number, v: number) => s.verts[p * 2 + c] === v && s.verts[q * 2 + c] === v;
    assert.ok(onSide(0, 0) || onSide(0, 200) || onSide(1, 0) || onSide(1, 100), `內部邊 ${k} 只屬於一個三角形`);
  }
  const same = subdivideArea(RECT_AREA.verts, RECT_AREA.index, 1000);
  assert.equal(same.index, RECT_AREA.index, '不需細分時原樣回傳');
});

test('岸線：共用邊與分塊邊界不算岸，水面固定在折線左側，不受三角形繞向影響', () => {
  const ring = shoreLines([RECT_AREA], () => false);
  assert.equal(ring.length, 1);
  assert.equal(ring[0].length, 10, '四邊的封閉環（首尾重複）');
  for (const area of [RECT_AREA, { verts: RECT_AREA.verts, index: [0, 2, 1, 0, 3, 2] }]) {
    const open = shoreLines([area], (x) => x === 0);
    assert.equal(open.length, 1);
    assert.equal(open[0].length, 8, '分塊邊界上的一邊略過');
    for (let i = 3; i < open[0].length; i += 2) {
      const [ax, az, bx, bz] = open[0].slice(i - 3, i + 1);
      // 左側（法線側）1 m 處必須在矩形內
      const l = Math.hypot(bx - ax, bz - az);
      const [x, z] = [(ax + bx) / 2 - (bz - az) / l, (az + bz) / 2 + (bx - ax) / l];
      assert.ok(x > 0 && x < 200 && z > 0 && z < 100, `(${x}, ${z})`);
    }
  }
  // 並排的兩個多邊形（各自的頂點）中間那條邊不是岸
  const right = { verts: [200, 0, 300, 0, 300, 100, 200, 100], index: [0, 1, 2, 0, 2, 3] };
  const joined = shoreLines([RECT_AREA, right], () => false);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].length, 14, '外圍 6 段');
});

test('岸線：取自挖除機場範圍前的多邊形，不會把細分後對不起來的內部邊當成岸', () => {
  const skip = (x: number) => x > 150;
  const cut = cutArea(RECT_AREA.verts, RECT_AREA.index, skip);
  const inner = (l: number[]) => l.some((_, i) => i % 2 === 0 && l[i] > 2 && l[i] < 140 && l[i + 1] > 2 && l[i + 1] < 98);
  assert.ok(shoreLines([cut], () => false).some(inner), '挖除後的三角網會多出內部邊（說明為何不能用它）');
  assert.ok(!shoreLines([RECT_AREA], () => false).some(inner));
});

test('水面涵蓋格：多邊形內為 true、外為 false，沒有水面時一律 false', () => {
  const m = areaMask([RECT_AREA, { verts: [500, 500, 700, 500, 500, 700], index: [0, 1, 2] }]);
  assert.ok(m(100, 50) && m(5, 5) && m(195, 95));
  assert.ok(!m(-5, 50) && !m(205, 50) && !m(100, 105) && !m(400, 300));
  assert.ok(m(520, 520) && !m(690, 690));
  assert.equal(areaMask([])(0, 0), false);
});

test('帶狀網格：drape 時左右兩側各自貼地，道路維持橫向水平', () => {
  const slope = (_x: number, z: number) => z * 0.5;
  const stream = createSink();
  buildRibbon(stream, new Float64Array([0, 0, 30, 0]), 4, RoadKind.stream, 10, slope, { drape: true });
  const road = createSink();
  buildRibbon(road, new Float64Array([0, 0, 30, 0]), 4, RoadKind.minor, 10, slope);
  for (let i = 0; i < stream.pos.length; i += 3) assert.equal(stream.pos[i + 1], stream.pos[i + 2] * 0.5);
  for (let i = 0; i < road.pos.length; i += 3) assert.equal(road.pos[i + 1], 0);
});

test('帶狀網格：路寬可沿線改變，skip 取得沿線距離', () => {
  const sink = createSink();
  buildRibbon(sink, [0, 0, 100, 0], (s) => 10 - s * 0.03, RoadKind.primary, 25, () => 0, { skip: (_x, _z, s) => s > 40 && s < 60 });
  for (let i = 0; i < sink.pos.length; i += 6) {
    const x = sink.pos[i];
    assert.ok(Math.abs(Math.abs(sink.pos[i + 2] - sink.pos[i + 5]) - (10 - x * 0.03)) < 1e-6);
    assert.ok(x <= 40.5 || x >= 59.5, `${x} 在切除範圍內`);
  }
});
