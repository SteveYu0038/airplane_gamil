import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isInAirfield, sampleLandcover, sampleTerrainHeight, regionIdAt, setWorldDataForTesting, LANDCOVER } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { mergeManifests, type RoadManifest } from './roadData';
import { RoadKind, parseRoadTile, type RoadTile } from './roadTiles';

const root = new URL('../../../public/world/roads/', import.meta.url);
const manifest = (dir: string) => JSON.parse(readFileSync(new URL(`${dir}/manifest.json`, root), 'utf8')) as RoadManifest;
const main = manifest('v07');
const islands = manifest('islands_v02');
const load = (key: string): RoadTile => {
  const [ix, iz] = key.split('_').map(Number);
  const buf = readFileSync(new URL(`islands_v02/r_${key}.bin`, root));
  return parseRoadTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, islands.origin_x + (ix + 0.5) * islands.tile_size_m, islands.origin_z + (iz + 0.5) * islands.tile_size_m, islands.unit_m);
};
const roadsM = (t: RoadTile, use: (x: number, z: number) => boolean) => {
  let m = 0;
  for (const l of t.lines) {
    if (l.kind >= 20 || l.bridge) continue;
    for (let i = 2; i < l.pts.length; i += 2) if (use((l.pts[i] + l.pts[i - 2]) / 2, (l.pts[i + 1] + l.pts[i - 1]) / 2)) m += Math.hypot(l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]);
  }
  return m;
};

test('分塊清單合併：離島分塊指向自己的資料夾，鍵值不與本島重複；分塊方式不同或缺少時只用本島', () => {
  const all = mergeManifests(main, islands, 'roads/islands_v02')!;
  assert.equal(all.tiles.length, main.tiles.length + islands.tiles.length);
  assert.equal(new Set(all.tiles).size, all.tiles.length);
  for (const k of islands.tiles) assert.equal(all.folders![k], 'roads/islands_v02');
  for (const k of main.tiles) assert.equal(all.folders![k], undefined);
  assert.equal(mergeManifests(main, null, 'x'), main);
  assert.equal(mergeManifests(main, { ...islands, origin_x: 0 }, 'x'), main);
  assert.equal(mergeManifests(null, islands, 'x'), null);
});

test('離島道路：都在金門縣與澎湖縣範圍內，沒有平面道路落在海上，跨海橋兩端接地', () => {
  const fx = loadWorldFixture();
  setWorldDataForTesting(fx);
  // 金門大橋、澎湖跨海大橋的模型端點：引道由此接起，不接地
  const ends = fx.layout.bridges!.filter((b) => b.region).flatMap((b) => [b.a, b.b]);
  let ramps = 0;
  const total: Record<string, number> = { kinmen: 0, penghu: 0 };
  let bridges = 0;
  for (const key of islands.tiles) {
    const t = load(key);
    for (const id of ['kinmen', 'penghu']) total[id] += roadsM(t, (x, z) => regionIdAt(x, z) === id);
    assert.equal(roadsM(t, (x, z) => regionIdAt(x, z) === null), 0, `${key} 有道路在區域外`);
    const sea = roadsM(t, (x, z) => sampleTerrainHeight(x, z) < -0.5);
    assert.ok(sea < 60, `${key} 海面上的平面道路 ${sea.toFixed(0)} m`);
    for (const l of t.lines.filter((q) => q.bridge)) {
      bridges++;
      for (const y of l.y!) assert.ok(y > 0 && y < 14, `橋面高度 ${y}`);
      const ramp = ends.find((e) => Math.hypot(e.x - l.pts[0], e.z - l.pts[1]) < 2);
      if (ramp) {
        ramps++;
        assert.ok(Math.abs(l.y![0] - ramp.ground_m - 6) < 0.2, `引道起點 ${l.y![0]} 應與橋面同高`);
      }
      for (const i of ramp ? [l.pts.length - 2] : [0, l.pts.length - 2]) assert.ok(sampleTerrainHeight(l.pts[i], l.pts[i + 1]) > -0.8, `${key} 橋梁在海上斷頭 (${l.pts[i]}, ${l.pts[i + 1]})`);
    }
  }
  assert.ok(total.kinmen > 700_000 && total.penghu > 500_000, JSON.stringify(total));
  assert.equal(ramps, 4);
  // 4 段大橋引道，加上岸線之間實際隔著水道的跨海橋（中正橋、永安橋等；相接的短橋會合併成一座）
  assert.ok(bridges >= 7 && bridges < 60, `跨海橋 ${bridges}`);
  setWorldDataForTesting(null);
});

test('離島聚落：市街格落在實際市區且有街道，農村不是市街，機場與海面不變', () => {
  const fx = loadWorldFixture();
  setWorldDataForTesting(fx);
  for (const name of ['金城', '山外', '馬公']) {
    const c = fx.layout.sound_zones.find((z) => z.name === name)!;
    let town = 0;
    for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) if (sampleLandcover(c.x + a * 100, c.z + b * 100) === LANDCOVER.urban) town++;
    assert.ok(town > 20, `${name} 市街格 ${town}／81`);
    const key = `${Math.floor((c.x - islands.origin_x) / islands.tile_size_m)}_${Math.floor((c.z - islands.origin_z) / islands.tile_size_m)}`;
    const m = roadsM(load(key), (x, z) => Math.hypot(x - c.x, z - c.z) < 500);
    assert.ok(m > 8000, `${name} 半徑 500 m 內道路 ${m.toFixed(0)} m`);
  }
  // 太武山與機場不是市街
  const taiwu = fx.layout.landmarks.find((l) => /taiwu/.test(l.id));
  if (taiwu) assert.notEqual(sampleLandcover(taiwu.x, taiwu.z), LANDCOVER.urban);
  for (const a of fx.layout.airports.filter((q) => q.id === 'kinmen' || q.id === 'penghu')) {
    assert.equal(sampleLandcover(a.x, a.z), LANDCOVER.airport);
    assert.ok(isInAirfield(a.x, a.z));
    // 主要道路接到機場圍界附近，外環道路才有銜接對象
    const key = `${Math.floor((a.x - islands.origin_x) / islands.tile_size_m)}_${Math.floor((a.z - islands.origin_z) / islands.tile_size_m)}`;
    const near = load(key).lines.some((l) => l.kind <= RoadKind.tertiary && Array.from({ length: l.pts.length / 2 }, (_, i) => i).some((i) => isInAirfield(l.pts[i * 2], l.pts[i * 2 + 1], 60)));
    assert.ok(near, `${a.id} 圍界旁沒有主要道路`);
  }
  setWorldDataForTesting(null);
});
