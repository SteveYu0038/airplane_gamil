import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LANDCOVER, sampleLandcover, sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { HarborKind, forEachEdge, isNearHarborWork, nearSolid, parseHarbors, setHarborData, type HarborSolid } from './harborData';
import { armorGeometry, createHarborSink, emitHead, emitLamp, emitPool, emitSolid, headLight, LAMP_H_M, Part, placeArmor, quayLamps, sectionOf } from './harborMesh';

const raw = readFileSync('public/world/harbors_v03.bin');
const data = parseHarbors(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
const breakwaters = data.solids.filter((s) => s.kind === HarborKind.breakwater);

/** 一座 60×8 m、只有北側（−z）向海的防波堤 */
function sample(): HarborSolid {
  const verts = new Float64Array([0, 0, 60, 0, 60, 8, 0, 8]);
  return { kind: HarborKind.breakwater, big: false, crown: 3, verts, rings: new Uint16Array([4]), index: new Uint16Array([0, 1, 2, 0, 2, 3]), exposed: new Uint8Array([1, 0, 0, 0]), minX: 0, minZ: 0, maxX: 60, maxZ: 8 };
}

test('人工岸線資料：三類結構、環的方向與索引正確', () => {
  assert.ok(breakwaters.length > 400 && data.solids.length > 700, `結構 ${data.solids.length}`);
  for (const kind of Object.values(HarborKind)) assert.ok(data.solids.some((s) => s.kind === kind));
  for (const s of data.solids) {
    assert.equal(s.rings[s.rings.length - 1], s.verts.length / 2);
    assert.ok(s.index.every((i) => i < s.verts.length / 2));
    let area = 0;
    for (let i = 0; i < s.rings[0]; i++) {
      const j = (i + 1) % s.rings[0];
      area += s.verts[i * 2] * s.verts[j * 2 + 1] - s.verts[j * 2] * s.verts[i * 2 + 1];
    }
    assert.ok(area > 0, '外環方向不一致，朝外法線會反向');
    const marks = s.kind === HarborKind.breakwater ? [0, 1] : s.kind === HarborKind.quay ? [0, 2] : [0];
    assert.ok(s.exposed.every((e) => marks.includes(e)), '向海側只在防波堤、靠船側只在碼頭面');
  }
  assert.throws(() => parseHarbors(new ArrayBuffer(16)), /格式不符/);
});

test('堤頭燈塔都在防波堤上，紅綠都有', () => {
  assert.ok(data.heads.length > 60);
  for (const h of data.heads) assert.ok(breakwaters.some((s) => nearSolid(s, h.x, h.z, 1)), `${h.x},${h.z}`);
  assert.ok(data.heads.some((h) => h.color === 0) && data.heads.some((h) => h.color === 1));
});

test('防波堤的向海側在海面上，不落在沙岸上', () => {
  setWorldDataForTesting(loadWorldFixture());
  let sea = 0;
  let n = 0;
  for (const s of breakwaters)
    forEachEdge(s, (i, j) => {
      if (s.exposed[i] !== 1) return;
      n++;
      if (sampleTerrainHeight((s.verts[i * 2] + s.verts[j * 2]) / 2, (s.verts[i * 2 + 1] + s.verts[j * 2 + 1]) / 2) < 0.3) sea++;
    });
  setWorldDataForTesting(null);
  assert.ok(n > 2000 && sea / n > 0.85, `向海側 ${n} 段，${((sea / n) * 100).toFixed(0)}% 在海上`);
});

test('碼頭面：靠船側外是水面，後方是港區鋪面而不是沙灘', () => {
  setWorldDataForTesting(loadWorldFixture());
  let [n, wet, beach, port, low] = [0, 0, 0, 0, 0];
  for (const s of data.solids.filter((q) => q.kind === HarborKind.quay))
    forEachEdge(s, (i, j) => {
      const v = s.verts;
      const [dx, dz] = [v[j * 2] - v[i * 2], v[j * 2 + 1] - v[i * 2 + 1]];
      const len = Math.hypot(dx, dz);
      if (s.exposed[i] !== 2 || len < 40) return;
      const [mx, mz, nx, nz] = [v[i * 2] + dx / 2, v[i * 2 + 1] + dz / 2, dz / len, -dx / len];
      n++;
      if (sampleTerrainHeight(mx + nx * 6, mz + nz * 6) < 0.3) wet++;
      const back = sampleLandcover(mx - nx * 30, mz - nz * 30);
      if (back === LANDCOVER.beach) beach++;
      if (back === LANDCOVER.port) port++;
      if (sampleTerrainHeight(mx - nx * 12, mz - nz * 12) < s.crown + 0.4) low++;
    });
  setWorldDataForTesting(null);
  const pct = (a: number) => `${((a / n) * 100).toFixed(0)}%`;
  assert.ok(n > 1000, `靠船側 ${n} 段`);
  assert.ok(wet / n > 0.85, `外側是水面 ${pct(wet)}`);
  assert.ok(beach / n < 0.03 && port / n > 0.6, `後方沙灘 ${pct(beach)}、港區 ${pct(port)}`);
  assert.ok(low / n > 0.95, `地形沒有蓋過碼頭面 ${pct(low)}`);
});

test('碼頭靠船側：護舷牆面與車擋，路燈在碼頭面內並彼此隔開', () => {
  const s: HarborSolid = { ...sample(), kind: HarborKind.quay, crown: 2.2, verts: new Float64Array([0, 0, 200, 0, 200, 24, 0, 24]), exposed: new Uint8Array([2, 0, 0, 0]), maxX: 200, maxZ: 24 };
  const [body, foam] = [createHarborSink(), createHarborSink()];
  emitSolid(body, foam, s, 0, 0);
  const curb: number[] = [];
  const berth: number[] = [];
  for (let i = 0; i < body.info.length; i += 3) {
    if (body.info[i] === Part.curb) curb.push(body.pos[i + 2]);
    if (body.info[i] === Part.berth) berth.push(body.pos[i + 2]);
  }
  assert.ok(berth.length === 4 && berth.every((z) => z === 0), '護舷只在靠船側的牆面');
  assert.ok(curb.length === 12 && curb.every((z) => z > 0 && z < 1), '車擋在碼頭面邊緣內側');
  assert.equal(foam.index.length, 0);
  const lamps = quayLamps(s);
  assert.ok(lamps.length >= 4 && lamps.every((l) => nearSolid(s, l.x, l.z, 0) && l.nz === -1), '路燈在碼頭面上、朝向水面');
  const sink = createHarborSink();
  emitLamp(sink, lamps[0], s.crown, 0, 0);
  const y = sink.pos.filter((_, i) => i % 3 === 1);
  assert.ok(Math.min(...y) === s.crown && Math.abs(Math.max(...y) - s.crown - LAMP_H_M) < 0.2);
  // 光斑：平貼碼頭面，不伸到車擋外的水面，也不超出碼頭面兩端
  const pool = createHarborSink();
  for (const l of lamps) emitPool(pool, l, s, 0, 0);
  assert.equal(pool.index.length, lamps.length * 6);
  for (let i = 0; i < pool.pos.length; i += 3) {
    assert.ok(pool.normal[i + 1] > 0.99 && Math.abs(pool.pos[i + 1] - s.crown) < 0.1);
    assert.ok(pool.pos[i + 2] > 0 && pool.pos[i] >= s.minX - 3 && pool.pos[i] <= s.maxX + 3, `光斑超出碼頭面 ${pool.pos[i]}, ${pool.pos[i + 2]}`);
  }
  assert.equal(quayLamps(sample()).length, 0);
});

test('高雄港貨櫃碼頭的船席前沒有結構', () => {
  setHarborData(data);
  for (const [a, b] of [[[-47516, 138785], [-47929, 138054]], [[-45975, 141181], [-45525, 141721]], [[-45577, 141137], [-45817, 140767]]])
    for (let t = 0.02; t < 1; t += 0.04) assert.equal(isNearHarborWork(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 50), false);
  setHarborData(null);
});

test('查詢函式：結構內、外擴範圍內為真，尚未載入時為假', () => {
  const s = sample();
  assert.equal(nearSolid(s, 30, 4, 0), true);
  assert.equal(nearSolid(s, 30, -5, 0), false);
  assert.equal(nearSolid(s, 30, -5, 6), true);
  assert.equal(isNearHarborWork(30, 4), false);
  setHarborData({ solids: [s], heads: [] });
  assert.equal(isNearHarborWork(30, 4), true);
  setHarborData(null);
});

test('網格：頂面朝上、岸壁朝外，向海側有胸牆、護坡與碎浪帶', () => {
  const [body, foam] = [createHarborSink(), createHarborSink()];
  emitSolid(body, foam, sample(), 0, 0);
  const centre = [30, 0, 4];
  const seen = new Set<number>();
  for (let t = 0; t < body.index.length; t += 3) {
    const p = [0, 1, 2].map((k) => body.index[t + k]);
    const v = p.map((i) => body.pos.slice(i * 3, i * 3 + 3));
    const e = [0, 1, 2].map((k) => [v[1][k] - v[0][k], v[2][k] - v[0][k]]);
    const n = [e[1][0] * e[2][1] - e[2][0] * e[1][1], e[2][0] * e[0][1] - e[0][0] * e[2][1], e[0][0] * e[1][1] - e[1][0] * e[0][1]];
    const stored = body.normal.slice(p[0] * 3, p[0] * 3 + 3);
    if (Math.hypot(...n) > 1e-6) assert.ok(n[0] * stored[0] + n[1] * stored[1] + n[2] * stored[2] > 0, '三角形繞向與法線不一致');
    const part = body.info[p[0] * 3];
    seen.add(part);
    if (part === Part.deck) assert.ok(stored[1] > 0.99);
    if (part === Part.wall) assert.ok((v[0][0] - centre[0]) * stored[0] + (v[0][2] - centre[2]) * stored[2] > 0, '岸壁朝內');
  }
  assert.deepEqual([...seen].sort(), [Part.deck, Part.wall, Part.rubble, Part.parapet]);
  // 護坡與碎浪都在北側（−z）
  for (let i = 0; i < body.info.length; i += 3) if (body.info[i] === Part.rubble) assert.ok(body.pos[i + 2] <= 1e-6);
  assert.ok(foam.index.length > 0 && foam.normal.every((v, i) => (i % 3 === 1 ? v > 0.99 : Math.abs(v) < 1e-6)));
});

test('消波塊：排在向海側護坡上、由頂到水線，重複產生結果相同', () => {
  const s = sample();
  const chunks = placeArmor(s);
  assert.ok(chunks.length >= 1);
  const { rubble, unit } = sectionOf(s);
  let top = -Infinity;
  let bottom = Infinity;
  let n = 0;
  for (const c of chunks)
    for (let i = 0; i < c.matrices.length; i += 16, n++) {
      const [x, y, z] = [c.cx + c.matrices[i + 12], c.matrices[i + 13], c.cz + c.matrices[i + 14]];
      assert.ok(z < 0.4 && z > -rubble - unit && x > -unit && x < 60 + unit, `${x},${z}`);
      top = Math.max(top, y);
      bottom = Math.min(bottom, y);
      const scale = Math.hypot(c.matrices[i], c.matrices[i + 1], c.matrices[i + 2]);
      assert.ok(Math.abs(scale - unit) < unit * 0.1);
    }
  assert.ok(n > 80, `消波塊 ${n}`);
  assert.ok(top < s.crown && top > 1 && bottom < -0.3, `高度 ${bottom}～${top}`);
  assert.deepEqual(placeArmor(s)[0].matrices, chunks[0].matrices);
});

test('消波塊外形：三級精細度遞減，法線為單位長度', () => {
  const tris = [armorGeometry(8, true), armorGeometry(5, true), armorGeometry(3, false)].map((g) => {
    for (let i = 0; i < g.normal.length; i += 3) assert.ok(Math.abs(Math.hypot(g.normal[i], g.normal[i + 1], g.normal[i + 2]) - 1) < 1e-5);
    assert.equal(g.shade.length, g.pos.length / 3);
    return g.index.length / 3;
  });
  assert.deepEqual(tris, [88, 52, 12]);
});

test('堤頭燈塔：主要外堤的塔較高，燈籠在光源高度', () => {
  for (const big of [false, true]) {
    const sink = createHarborSink();
    emitHead(sink, { x: 10, z: 20, color: 1 }, 3, big, 0, 0);
    const lamp = sink.pos.filter((_, i) => i % 3 === 1 && sink.info[i - 1] === Part.lantern);
    const y = 3 + headLight(big);
    assert.ok(Math.min(...lamp) < y && Math.max(...lamp) > y, `光源 ${y} 不在燈籠內`);
    const parts = new Set(sink.info.filter((_, i) => i % 3 === 0));
    assert.ok(parts.has(Part.green) && !parts.has(Part.red));
  }
  assert.ok(headLight(true) > headLight(false));
});
