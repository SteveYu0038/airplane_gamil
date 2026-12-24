// 用地範圍（第六輪補修二十四）：資料、查詢、三角網與地面圖的分層
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAirfieldGround, isInLandmarkSite, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import type { YardItem } from '../harbor/yardData';
import { TileFeed, type TileManifest } from '../tiles/tileFeed';
import { ZONE_DIR, ZoneKind, isOpenZone, parseZones, type Zone } from './zoneData';
import { createFlatMesh, emitApron, emitZone, orderOf, ringArea } from './zoneGeometry';
import { ZoneIndex, blocksHouses, golfHole, insideZone, zoneBox, zoneRects } from './zoneIndex';
import { ZONE_FRAGMENT } from './zonePaint';
import { BAY, yardOf, zoneBays } from './zoneYards';

const DIR = `public/world/${ZONE_DIR}`;
const manifest = JSON.parse(readFileSync(`${DIR}manifest.json`, 'utf8')) as TileManifest;
const tiles = manifest.tiles.map(([ix, iz]) => {
  const b = readFileSync(`${DIR}z_${ix}_${iz}.bin`);
  return { ix, iz, zones: parseZones(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) };
});
const zones = tiles.flatMap((t) => t.zones);
const areaOf = (z: Zone) => z.rings.reduce((a, r, i) => a + (i ? -1 : 1) * ringArea(r), 0);
const meshArea = (m: { pos: number[]; index: number[] }) => {
  let a = 0;
  for (let i = 0; i < m.index.length; i += 3) {
    const [p, q, r] = [0, 1, 2].map((k) => m.index[i + k] * 2);
    a += Math.abs((m.pos[q] - m.pos[p]) * (m.pos[r + 1] - m.pos[p + 1]) - (m.pos[r] - m.pos[p]) * (m.pos[q + 1] - m.pos[p + 1])) / 2;
  }
  return a;
};
const square = (kind: number, half: number, more: Partial<Zone> = {}): Zone => ({
  kind, param: 0.3, seed: 0.5, x: 0, z: 0, fx: 0, fz: 0, angle: 0, w: half * 2, d: half * 2, rings: [Float32Array.from([-half, -half, half, -half, half, half, -half, half])], ...more,
});

test('用地資料：各類齊全、外框合理，每筆都在所屬分塊內', () => {
  for (const [name, min] of [['campus', 4500], ['hospital', 250], ['industrial', 5000], ['park', 7000], ['cemetery', 3000], ['golf', 60], ['track', 2000], ['court', 6000], ['baseball', 300], ['fairway', 200]] as const) {
    const n = zones.filter((z) => z.kind === ZoneKind[name]).length;
    assert.ok(n >= min, `${name} ${n}`);
  }
  for (const t of tiles) {
    for (const z of t.zones) {
      assert.equal(Math.floor(z.x / manifest.tileM), t.ix);
      assert.equal(Math.floor(z.z / manifest.tileM), t.iz);
      assert.ok(z.kind >= 1 && z.kind < ZoneKind.apron && z.w > 0 && z.d > 0 && z.rings[0].length >= 6, `種類 ${z.kind}`);
      assert.ok(areaOf(z) > 0);
    }
  }
});

test('用地範圍的中心不在機場與地標場地內', async () => {
  setWorldDataForTesting(await loadWorldFixture());
  const bad = zones.filter((z) => insideZone(z, z.x, z.z) && (isAirfieldGround(z.x, z.z) || isInLandmarkSite(z.x, z.z, 0)));
  assert.ok(bad.length <= zones.length * 0.001, `${bad.length} 處：${bad.slice(0, 5).map((z) => [z.kind, Math.round(z.x), Math.round(z.z)].join('/'))}`);
});

test('拆成矩形後的面積與原範圍相近，而且不會太多塊', () => {
  let [sum, real, most] = [0, 0, 0];
  for (const z of zones.filter((q) => q.kind === ZoneKind.campus || q.kind === ZoneKind.golf)) {
    const list = zoneRects(z);
    const b = zoneBox(z);
    most = Math.max(most, list.length);
    sum += list.reduce((a, r) => a + r.hw * r.hd * 4, 0);
    real += areaOf(z);
    for (const r of list) assert.ok(r.x - r.hw >= b.x0 - 0.1 && r.x + r.hw <= b.x1 + 0.1 && r.z - r.hd >= b.z0 - 0.1 && r.z + r.hd <= b.z1 + 0.1);
  }
  assert.ok(Math.abs(sum / real - 1) < 0.04, `面積比 ${sum / real}`);
  assert.ok(most <= 200, `最多 ${most} 塊`);
});

test('查詢：上層優先、挖空處不算、樹木依用地疏密', () => {
  const campus = square(ZoneKind.campus, 100, { rings: [Float32Array.from([-100, -100, 100, -100, 100, 100, -100, 100]), Float32Array.from([40, 40, 80, 40, 80, 80, 40, 80])] });
  const track = square(ZoneKind.track, 20);
  const index = new ZoneIndex();
  index.add([track, campus]);
  assert.equal(index.at(0, 0), track);
  assert.equal(index.at(60, -60), campus);
  assert.equal(index.at(60, 60), null);
  assert.equal(index.trees(0, 0), 0);
  assert.equal(index.trees(300, 0), null);
  assert.ok(index.trees(60, -60)! > 0);
  assert.ok(isOpenZone(ZoneKind.court) && !isOpenZone(ZoneKind.park));
  assert.ok(index.rects(-200, -200, 200, 200).some((r) => Math.abs(60 - r.x) < r.hw && Math.abs(-60 - r.z) < r.hd));
  assert.ok(!index.rects(-200, -200, 200, 200).some((r) => Math.abs(60 - r.x) < r.hw - 3 && Math.abs(60 - r.z) < r.hd - 3));
});

test('草地與沒有建物資料的工業區不排除房屋', () => {
  assert.ok(!blocksHouses(square(ZoneKind.grass, 50)) && !blocksHouses(square(ZoneKind.industrial, 50, { param: 0 })));
  assert.ok(blocksHouses(square(ZoneKind.industrial, 50, { param: 0.2 })) && blocksHouses(square(ZoneKind.cemetery, 50)));
});

test('示意球洞約占球場的四到八成，其餘可種樹', () => {
  for (const g of zones.filter((z) => z.kind === ZoneKind.golf && z.param > 0.5).slice(0, 12)) {
    const b = zoneBox(g);
    let [n, on] = [0, 0];
    for (let x = b.x0; x < b.x1; x += 12) for (let z = b.z0; z < b.z1; z += 12) if (insideZone(g, x, z)) [n, on] = [n + 1, on + Number(golfHole(g, x, z))];
    assert.ok(on / n > 0.4 && on / n < 0.85, `球洞比例 ${on / n}`);
  }
});

test('三角網：面積與範圍相同，次序由種類與大小決定', () => {
  for (const z of zones.filter((_, i) => i % 97 === 0)) {
    const m = createFlatMesh();
    emitZone(m, z, z.x - 500, z.z + 300);
    assert.ok(m.pos.every(Number.isFinite) && m.frame.every(Number.isFinite));
    assert.equal(m.frame.length / 4, m.pos.length / 2);
    assert.equal(m.zone.length / 4, m.pos.length / 2);
    assert.ok(Math.abs(meshArea(m) / areaOf(z) - 1) < 0.02, `種類 ${z.kind} 面積比 ${meshArea(m) / areaOf(z)}`);
  }
  assert.ok(orderOf(ZoneKind.track, 5000) > orderOf(ZoneKind.campus, 100));
  assert.ok(orderOf(ZoneKind.apron, 100) > orderOf(ZoneKind.plaza, 1) && orderOf(ZoneKind.apron, 1) < orderOf(ZoneKind.fairway, 1e6));
  assert.ok(orderOf(ZoneKind.park, 100) > orderOf(ZoneKind.park, 1e5));
  assert.ok(orderOf(ZoneKind.apron, 1) < 1 && orderOf(ZoneKind.play, 1) < 1);
});

test('建物鋪面圍繞外牆', () => {
  const it: YardItem = { kind: 0, x: 100, z: 50, y: 0, w: 40, d: 20, h: 10, angle: 0.5, seed: 0.2, ring: null };
  const m = createFlatMesh();
  emitApron(m, it, 0, 0);
  assert.equal(m.index.length, 24);
  const far = Math.max(...Array.from({ length: m.pos.length / 2 }, (_, i) => Math.hypot(m.pos[i * 2] - 100, m.pos[i * 2 + 1] - 50)));
  assert.ok(far > 22.4 && far < 28, `最遠 ${far}`);
});

test('每一種用地都有地面圖樣', () => {
  for (const [name, k] of Object.entries(ZoneKind)) if (name !== 'apron') assert.ok(ZONE_FRAGMENT.includes(`kind > ${(k - 0.5).toFixed(1)}`), name);
});

test('分塊下載：同一塊只下載一次，失敗時照常完成', async () => {
  const asked: string[] = [];
  const got: number[] = [];
  const feed = new TileFeed<number>({
    label: '測試',
    manifest: async () => ({ tileM: 100, tiles: [[0, 0], [1, 0]] }),
    tile: async (ix, iz) => {
      asked.push(`${ix}_${iz}`);
      if (ix === 1) throw new Error('下載失敗');
      return ix;
    },
    onTile: (v) => got.push(v),
  });
  assert.equal(feed.ready(0, 0, 150, 50), false);
  const warn = console.warn;
  console.warn = () => {};
  await feed.ensure(0, 0, 350, 50);
  await feed.ensure(0, 0, 150, 50);
  console.warn = warn;
  assert.deepEqual([asked, got], [['0_0', '1_0'], [0]]);
  assert.ok(feed.ready(0, 0, 350, 50));
  feed.active = false;
  assert.ok(!feed.enabled && feed.ready(900, 900, 950, 950));
});

test('院落的停車格在用地內、互不重疊，且與地面圖樣使用相同的尺寸', () => {
  const list = zones.filter((z) => z.kind === ZoneKind.hospital || z.kind === ZoneKind.campus).slice(0, 400);
  let n = 0;
  for (const z of list) {
    const b = zoneBox(z);
    const bays = zoneBays(z, { minX: b.x0, minZ: b.z0, maxX: b.x1, maxZ: b.z1 }, () => z);
    n += bays.length;
    for (const [i, p] of bays.entries()) {
      assert.ok(insideZone(z, p.x, p.z));
      for (const q of bays.slice(i + 1, i + 40)) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > BAY.w - 0.01, '車格重疊');
    }
  }
  assert.ok(n > 2000, `車格 ${n}`);
  const yard = yardOf(ZoneKind.hospital, 0)!;
  assert.ok(ZONE_FRAGMENT.includes(`vec2(${yard.cell[0].toFixed(3)}, ${yard.cell[1].toFixed(3)}), seed, vec3(${yard.share.map((v) => v.toFixed(3)).join(', ')}), ${yard.way.toFixed(2)}`));
  assert.ok(ZONE_FRAGMENT.includes('tdHash(k + id * 3.0)') && ZONE_FRAGMENT.includes('tdHash(vec2(k.y, id))'));
});

test('跑道中間的大片球場畫成草地；田徑場與棒球場旁不停車', () => {
  const tracks = zones.filter((z) => z.kind === ZoneKind.track);
  const mid = zones.filter((z) => z.kind === ZoneKind.court && z.w > 30 && tracks.some((q) => Math.hypot(q.fx - z.fx, q.fz - z.fz) < Math.min(q.w, q.d) * 0.2));
  assert.equal(mid.length, 0, `跑道中間的硬地球場 ${mid.length}`);
  const index = new ZoneIndex();
  index.add(zones);
  const at = (x: number, z: number) => index.at(x, z);
  let n = 0;
  for (const z of zones.filter((q) => q.kind === ZoneKind.campus).slice(0, 500)) {
    const b = zoneBox(z);
    for (const p of zoneBays(z, { minX: b.x0, minZ: b.z0, maxX: b.x1, maxZ: b.z1 }, at)) {
      n++;
      for (const d of [-5.4, 5.4]) assert.ok(at(p.x + d, p.z)?.kind !== ZoneKind.track && at(p.x, p.z + d)?.kind !== ZoneKind.track, '車停在跑道旁');
    }
  }
  assert.ok(n > 1000, `車格 ${n}`);
});
