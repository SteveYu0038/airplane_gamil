import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DeckIndex, createSolidSink, deckProfile, emitDeck, emitPier, lineDistances, splitLine, type SolidSink } from './bridgeMesh';
import { RoadKind, parseRoadTile, type RoadLine } from './roadTiles';
import { sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';

const bridge = (pts: number[], y: number[], ends = 0, kind: number = RoadKind.motorway): RoadLine => ({ kind, bridge: true, pts: new Float32Array(pts), y: new Float32Array(y), ends });
const indexOf = (...lines: RoadLine[]) => {
  const d = new DeckIndex();
  lines.forEach((l, i) => d.add(l, i));
  return d;
};
/** 每個三角形的中心與法線 */
function faces(s: SolidSink): Array<{ c: number[]; n: number[] }> {
  const v = (i: number) => [s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]];
  const out = [];
  for (let i = 0; i < s.index.length; i += 3) {
    const [a, b, c] = [v(s.index[i]), v(s.index[i + 1]), v(s.index[i + 2])];
    const p = [0, 1, 2].map((k) => b[k] - a[k]);
    const q = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const l = Math.hypot(...n) || 1;
    out.push({ c: [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3), n: n.map((x) => x / l) });
  }
  return out;
}

test('橋面高度：資料點之間為直線，接地的一端對齊畫面上的地面', () => {
  const ln = bridge([0, 0, 200, 0, 400, 0], [10, 18, 18], 1);
  const h = deckProfile(ln, () => 12);
  assert.equal(h(0), 12, '起點接地，修正為地面 12 m');
  assert.ok(Math.abs(h(100) - 14) < 1e-6, '60 m 以外不修正');
  assert.equal(h(300), 18);
  assert.equal(h(400), 18, '終點沒有接地，維持資料高度');
  assert.ok(Math.abs(h(30) - (10 + 8 * 0.15 + 1)) < 1e-6, '可倒回查詢');
});

test('梁側與護欄：外側面朝外、梁底朝下，三角面方向一致', () => {
  const ln = bridge([0, 0, 100, 0], [20, 20]);
  const s = createSolidSink();
  emitDeck(s, ln, 0, () => 20, indexOf(ln));
  for (const { c, n } of faces(s)) {
    if (c[1] < 18.6) assert.ok(n[1] < -0.9, '梁底朝下');
    if (Math.abs(c[2]) > 5.8 && c[1] < 20.9) assert.ok(n[2] * Math.sign(c[2]) > 0.9, '外側面朝外');
    if (Math.abs(c[2]) < 2 && c[1] > 19) assert.ok(n[1] > 0.9, '橋面朝上');
  }
  assert.ok(Math.max(...s.pos.filter((_, i) => i % 3 === 1)) === 21, '護欄高 1 m');
  assert.equal(s.pos.length / 3, 20, '直線段沒有多餘的測站');
});

test('匝道匯入主線：主線橋面上不出現護欄，橋外照常', () => {
  const main = bridge([0, 0, 400, 0], [20, 20]);
  const ramp = bridge([200, 0, 260, 60, 320, 160], [20, 20, 20]);
  const s = createSolidSink();
  emitDeck(s, ramp, 1, () => 20, indexOf(main, ramp));
  let inside = 0;
  let outside = 0;
  for (let i = 0; i < s.pos.length; i += 3) {
    if (s.pos[i + 1] < 20.9) continue;
    if (Math.abs(s.pos[i + 2]) < 4.5) inside++;
    else outside++;
  }
  assert.equal(inside, 0);
  assert.ok(outside > 0);
  // 上下交錯（高度差 6 m）不影響護欄
  const over = createSolidSink();
  const cross = bridge([200, -100, 200, 100], [26, 26]);
  emitDeck(over, cross, 1, () => 26, indexOf(main, cross));
  assert.equal(over.pos.filter((v, i) => i % 3 === 1 && v > 26.9).length, 8);
});

test('相接的兩段橋：接縫處護欄不中斷；不鋪路的範圍會切斷', () => {
  const a = bridge([0, 0, 100, 0], [20, 20]);
  const b = bridge([100, 0, 200, 10], [20, 20]);
  const s = createSolidSink();
  emitDeck(s, a, 0, () => 20, indexOf(a, b));
  assert.equal(s.pos.filter((v, i) => i % 3 === 1 && v > 20.9).length, 8, '兩端測站各 4 個護欄頂點');
  const cut = createSolidSink();
  emitDeck(cut, a, 0, () => 20, indexOf(a), (x) => x > 35 && x < 65);
  assert.ok(faces(cut).every(({ c }) => c[0] < 40 || c[0] > 60));
});

test('長橋切段：總長與高度不變，切點落在線段中央', () => {
  const ln = bridge([0, 0, 1000, 0, 2500, 0, 2520, 5], [5, 15, 15, 15], 3);
  const parts = splitLine(ln, 900);
  assert.ok(parts.length >= 3);
  const total = (l: RoadLine) => lineDistances(l.pts).at(-1)!;
  assert.ok(Math.abs(parts.reduce((s, p) => s + total(p), 0) - total(ln)) < 0.01);
  assert.equal(parts[0].ends, 1);
  assert.equal(parts.at(-1)!.ends, 2);
  for (let i = 1; i < parts.length; i++) {
    assert.deepEqual([...parts[i].pts.slice(0, 2)], [...parts[i - 1].pts.slice(-2)]);
    assert.equal(parts[i].y![0], parts[i - 1].y!.at(-1));
  }
});

test('橋墩：由地面下方到梁底，離地太低時不放；帽梁比墩柱寬', () => {
  const s = createSolidSink();
  emitPier(s, { x: 0, z: 0, dx: 1, dz: 0, y: 20, kind: RoadKind.motorway }, 5);
  const ys = s.pos.filter((_, i) => i % 3 === 1);
  assert.equal(Math.min(...ys), 2);
  assert.ok(Math.abs(Math.max(...ys) - 18.35) < 1e-6);
  for (const { c, n } of faces(s)) if (c[1] < 15) assert.ok(n[0] * c[0] + n[2] * c[2] > 0.5, '側面朝外');
  const low = createSolidSink();
  emitPier(low, { x: 0, z: 0, dx: 1, dz: 0, y: 7, kind: RoadKind.motorway }, 5);
  assert.equal(low.index.length, 0);
});

test('道路資料 v04：臺北分塊的橋面高度合理，橋墩都在橋面下方', () => {
  const root = new URL('../../../public/world/roads/v04/', import.meta.url);
  const m = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8')) as { tiles: string[]; origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
  assert.ok(m.tiles.includes('8_2'));
  const buf = readFileSync(new URL('r_8_2.bin', root));
  const t = parseRoadTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, m.origin_x + 8.5 * m.tile_size_m, m.origin_z + 2.5 * m.tile_size_m, m.unit_m);
  const decks = new DeckIndex();
  const bridges = t.lines.filter((l) => l.bridge);
  assert.ok(bridges.length > 1000);
  bridges.forEach((l, i) => decks.add(l, i));
  assert.ok(bridges.some((l) => l.kind === RoadKind.rail), '鐵路橋有標記');
  for (const l of bridges) for (const y of l.y!) assert.ok(y > -5 && y < 1200);
  assert.ok(t.piers.length > 1000);
  for (const p of t.piers) assert.ok(decks.hit(p.x, p.z, 0.5, -1, p.y, 1), `橋墩 (${p.x}, ${p.z}) 不在橋下`);
});

test('道路資料 v04：海面上沒有平面道路，橋梁不會往海上伸出後斷頭', () => {
  setWorldDataForTesting(loadWorldFixture());
  const root = new URL('../../../public/world/roads/v04/', import.meta.url);
  const m = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8')) as { origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
  // 高雄港南側、雲林麥寮（填海造地多，v02 有數十公里道路落在海面）
  for (const [x, z] of [[-46705, 140429], [-54500, 90000]]) {
    const ix = Math.floor((x - m.origin_x) / m.tile_size_m);
    const iz = Math.floor((z - m.origin_z) / m.tile_size_m);
    const buf = readFileSync(new URL(`r_${ix}_${iz}.bin`, root));
    const t = parseRoadTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m, m.unit_m);
    const users = new Map<string, number>();
    const key = (px: number, pz: number) => `${px},${pz}`;
    for (const l of t.lines) if (l.kind < 20) for (let i = 0; i < l.pts.length; i += 2) users.set(key(l.pts[i], l.pts[i + 1]), (users.get(key(l.pts[i], l.pts[i + 1])) ?? 0) + 1);
    let sea = 0;
    let total = 0;
    for (const l of t.lines) {
      if (l.kind >= 20) continue;
      if (l.bridge) {
        for (const i of [0, l.pts.length - 2]) {
          const [px, pz] = [l.pts[i], l.pts[i + 1]];
          const onEdge = Math.abs(px - m.origin_x - Math.round((px - m.origin_x) / m.tile_size_m) * m.tile_size_m) < 1 || Math.abs(pz - m.origin_z - Math.round((pz - m.origin_z) / m.tile_size_m) * m.tile_size_m) < 1;
          if (!onEdge && users.get(key(px, pz)) === 1) assert.ok(sampleTerrainHeight(px, pz) > -0.6, `橋梁在海上斷頭 (${px}, ${pz})`);
        }
        continue;
      }
      for (let i = 2; i < l.pts.length; i += 2) {
        const len = Math.hypot(l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]);
        total += len;
        if (sampleTerrainHeight((l.pts[i] + l.pts[i - 2]) / 2, (l.pts[i + 1] + l.pts[i - 1]) / 2) < -0.5) sea += len;
      }
    }
    assert.ok(total > 1000 && sea / total < 0.002, `海面上的平面道路 ${sea.toFixed(0)}／${total.toFixed(0)} m`);
  }
  setWorldDataForTesting(null);
});

test('短橋：兩端各自對齊節點高度，不受另一端的修正量影響', () => {
  const g = (x: number) => (x < 20 ? 104 : 97);
  const at = deckProfile(bridge([0, 0, 40, 0], [100, 100], 3), (x) => g(x));
  assert.equal(at(0), 104);
  assert.equal(at(40), 97);
});

test('坡地上的橋頭與引道同高：取節點周圍靠山側的地面', () => {
  const hill = (_: number, z: number) => 100 - z * 0.5;
  const ln: RoadLine = { ...bridge([0, 0, 200, 0], [100, 100], 1), nodeHalf: [5, 0] };
  const y = deckProfile(ln, hill)(0);
  assert.ok(Math.abs(y - (100 + 5.4 * 0.5)) < 1e-6, `${y}`);
});
