import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadWorldFixture } from '../../sim/worldFixture';
import { getLakes, sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { RoadKind, parseRoadTile, subdivideArea, type WaterArea } from './roadTiles';

setWorldDataForTesting(loadWorldFixture());
const root = new URL('../../../public/world/roads/v07/', import.meta.url);
const m = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8')) as { origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
const areas: WaterArea[] = readdirSync(root)
  .filter((f) => f.startsWith('r_'))
  .flatMap((f) => {
    const [ix, iz] = f.slice(2, -4).split('_').map(Number);
    const buf = readFileSync(new URL(f, root));
    return parseRoadTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m, m.unit_m).areas;
  });
/** 逐一走訪細分後的三角形：頂點與面積 */
function triangles(a: WaterArea, cell: number, each: (x: number[], z: number[], area: number) => void): void {
  const { verts: v, index } = subdivideArea(a.verts, a.index, cell);
  for (let i = 0; i < index.length; i += 3) {
    const [p, q, r] = [index[i] * 2, index[i + 1] * 2, index[i + 2] * 2];
    const area = Math.abs((v[q] - v[p]) * (v[r + 1] - v[p + 1]) - (v[r] - v[p]) * (v[q + 1] - v[p + 1])) / 2;
    if (area > 0.01) each([v[p], v[q], v[r]], [v[p + 1], v[q + 1], v[r + 1]], area);
  }
}

test('河面位在谷底：坡度超過 20% 的河面不到 3%，超過 40% 的不到 0.5%', () => {
  let [all, steep, wall] = [0, 0, 0];
  for (const a of areas) {
    if (a.kind !== RoadKind.waterArea) continue;
    triangles(a, 50, (x, z, area) => {
      const [h0, h1, h2] = x.map((v, i) => sampleTerrainHeight(v, z[i]));
      const [x1, z1, x2, z2] = [x[1] - x[0], z[1] - z[0], x[2] - x[0], z[2] - z[0]];
      const det = x1 * z2 - x2 * z1;
      const slope = Math.hypot(((h1 - h0) * z2 - (h2 - h0) * z1) / det, (x1 * (h2 - h0) - x2 * (h1 - h0)) / det);
      all += area;
      if (slope > 0.2) steep += area;
      if (slope > 0.4) wall += area;
    });
  }
  assert.ok(all > 1.3e8);
  assert.ok(steep / all < 0.03, `${((steep / all) * 100).toFixed(2)}%`);
  assert.ok(wall / all < 0.005, `${((wall / all) * 100).toFixed(2)}%`);
});

test('內陸河谷不低於海平面：羅東溪三處', () => {
  const at = (lat: number, lon: number) => sampleTerrainHeight((lon - 121.2328) * 50608, 1380 + (25.0777 - lat) * 55287);
  assert.ok(at(24.6749, 121.7394) > 5);
  assert.ok(at(24.64, 121.7108) > 30);
  assert.ok(at(24.6101, 121.6869) > 100);
});

test('水庫：跨分塊的水面等高，水面下的地形低於水位', () => {
  const lakes = areas.filter((a) => a.level !== undefined);
  assert.ok(lakes.length > 180, `${lakes.length}`);
  assert.ok(lakes.every((a) => a.kind === RoadKind.lake && a.level! >= 1 && a.level! < 3500));
  // 曾文水庫、石門水庫、德基水庫、翡翠水庫：水位取自來源高程的水面，為遊戲高度（本島垂直比例 0.8）
  const near = (lat: number, lon: number) => {
    const [x, z] = [(lon - 121.2328) * 50608, 1380 + (25.0777 - lat) * 55287];
    return new Set(lakes.filter((a) => a.verts.some((_, i) => i % 2 === 0 && Math.hypot(a.verts[i] - x, a.verts[i + 1] - z) < 1500)).map((a) => Math.round(a.level! * 10) / 10));
  };
  assert.deepEqual([...near(23.2926, 120.567)], [180]);
  assert.ok(near(24.8167, 121.312).has(194.4));
  assert.ok(near(24.2704, 121.2301).has(1127.2));
  assert.ok(near(24.9086, 121.6066).has(134));
  // 水面面積大多看得到：露出水面的地形（岸坡）占比有限
  const own = getLakes();
  let [all, dry, high] = [0, 0, 0];
  for (const a of lakes) {
    if (own.some((l) => Math.hypot(a.verts[0] - l.x, a.verts[1] - l.z) < (l.water_radius_m ?? 0))) continue;
    triangles(a, 25, (x, z, area) => {
      all += area;
      const over = sampleTerrainHeight((x[0] + x[1] + x[2]) / 3, (z[0] + z[1] + z[2]) / 3) - a.level!;
      if (over > 0) dry += area;
      if (over > 3) high += area;
    });
  }
  assert.ok(dry / all < 0.18, `${((dry / all) * 100).toFixed(1)}%`);
  assert.ok(high / all < 0.06, `${((high / all) * 100).toFixed(1)}%`);
});
