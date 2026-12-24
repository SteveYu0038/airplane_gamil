import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { greatBridge, locate, type GreatBridgeId } from '../../sim/greatBridges';
import { lineDistances } from './bridgeMesh';
import { CarriagewayFinder } from './carriageway';
import { addGreatBridges, bridgeEnds } from './greatBridgeRoads';
import type { RoadManifest } from './roadData';
import { RoadKind, parseRoadTile, type RoadLine, type RoadTile } from './roadTiles';

const root = new URL('../../../public/world/roads/', import.meta.url);
function load(dir: string, key: string): { tile: RoadTile; rect: { minX: number; maxX: number; minZ: number; maxZ: number } } {
  const m = JSON.parse(readFileSync(new URL(`${dir}/manifest.json`, root), 'utf8')) as RoadManifest;
  const [ix, iz] = key.split('_').map(Number);
  const [x, z, w] = [m.origin_x + ix * m.tile_size_m, m.origin_z + iz * m.tile_size_m, m.tile_size_m];
  const buf = readFileSync(new URL(`${dir}/r_${key}.bin`, root));
  return { tile: parseRoadTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, x + w / 2, z + w / 2, m.unit_m), rect: { minX: x, maxX: x + w, minZ: z, maxZ: z + w } };
}
const lengthOf = (l: RoadLine): number => lineDistances(l.pts).at(-1)!;
const tips = (l: RoadLine): Array<[number, number]> => [[l.pts[0], l.pts[1]], [l.pts[l.pts.length - 2], l.pts[l.pts.length - 1]]];
/** 節點上另有一條不屬於大橋的道路 */
const joined = (t: RoadTile, x: number, z: number): boolean => t.lines.some((l) => !l.great && l.kind <= RoadKind.minor && tips(l).some(([a, b]) => Math.hypot(a - x, b - z) < 0.26));

function build(id: GreatBridgeId, dir: string, keys: string[]) {
  const tiles = keys.map((k) => {
    const { tile, rect } = load(dir, k);
    const before = { lines: tile.lines.length, piers: tile.piers.length };
    addGreatBridges(tile, rect);
    return { tile, rect, before };
  });
  return { b: greatBridge(id), tiles, great: tiles.flatMap((t) => t.tile.lines.filter((l) => l.great)) };
}

test('金門大橋：兩個方向各一車道，兩端接到既有路網，原本重疊的平面道路已移除', () => {
  const { b, tiles: [{ tile }], great } = build('kinmen_bridge', 'islands_v02', ['2_1']);
  assert.equal(great.length, 2);
  for (const l of great) {
    assert.ok(Math.abs(lengthOf(l) - b.length) < 5);
    assert.deepEqual([l.oneway, l.lanes, l.ends], [true, 1, 3]);
  }
  assert.equal(bridgeEnds('kinmen_bridge').length, 4);
  for (const e of bridgeEnds('kinmen_bridge')) assert.ok(joined(tile, e.x, e.z), `橋端 (${e.x}, ${e.z}) 沒有接到道路`);
  // 橋面下與橋軸重疊的舊線不再存在
  for (const l of tile.lines) {
    if (l.great || l.kind > RoadKind.minor) continue;
    let run = 0;
    for (let i = 2; i < l.pts.length; i += 2) {
      const at = locate(b, (l.pts[i] + l.pts[i - 2]) / 2, (l.pts[i + 1] + l.pts[i - 1]) / 2, 6);
      if (at && at.s > 200 && at.s < b.length - 200) run += Math.hypot(l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]);
    }
    assert.ok(run < 30, `重疊的道路 ${run.toFixed(0)} m`);
  }
});

test('澎湖跨海大橋：跨兩個分塊的車道線在邊界相接，兩端接到路網', () => {
  const { b, tiles, great } = build('penghu_bridge', 'islands_v02', ['-2_9', '-3_9']);
  assert.equal(great.length, 2);
  const [p, q] = great;
  assert.ok(Math.abs(lengthOf(p) + lengthOf(q) - b.length) < 5);
  const seam = tips(p).find(([x, z]) => tips(q).some(([a, c]) => a === x && c === z));
  assert.ok(seam, '分塊邊界的端點不一致');
  assert.equal(seam[0], tiles[0].rect.minX);
  const [ip, iq] = [p, q].map((l) => (l.pts[0] === seam[0] && l.pts[1] === seam[1] ? 0 : l.y!.length - 1));
  assert.ok(Math.abs(p.y![ip] - q.y![iq]) < 1e-3);
  for (const e of bridgeEnds('penghu_bridge')) assert.ok(tiles.some((t) => joined(t.tile, e.x, e.z)), `橋端 (${e.x}, ${e.z}) 沒有接到道路`);
});

test('高屏溪斜張橋：換掉國道的一般高架橋，端點、方向與車道數不變，主跨下方沒有橋墩', () => {
  const raw = load('v06', '3_14').tile;
  const { b, tiles: [{ tile, before }], great } = build('kaoping_bridge', 'v06', ['3_14']);
  assert.equal(great.length, 2);
  assert.equal(tile.lines.length, before.lines);
  assert.ok(tile.piers.length < before.piers);
  for (const l of great) {
    assert.equal(l.lanes, 3);
    // 與資料中的原線起訖點完全相同，方向也相同
    assert.ok(raw.lines.some((r) => r.bridge && r.kind === l.kind && tips(r).every(([x, z], i) => x === tips(l)[i][0] && z === tips(l)[i][1])));
    assert.equal(l.shoulder!.length, l.left!.length);
  }
  for (const p of tile.piers) {
    if (p.kind !== RoadKind.motorway) continue;
    const at = locate(b, p.x, p.z, 12);
    assert.ok(!at || at.s < 1 || at.s > b.length - 1, `主橋下殘留一般橋墩 ${at?.s}`);
  }
  // 大橋的左緣由橋梁設定決定，不受分向配對影響
  const left = great.map((l) => Array.from(l.left!));
  new CarriagewayFinder(tile.lines).step(() => false);
  assert.deepEqual(great.map((l) => Array.from(l.left!)), left);
});

test('橋端節點的里程與設計高程：在橋內沿橋面，在橋外依坡度延伸', () => {
  for (const id of ['kinmen_bridge', 'penghu_bridge', 'kaoping_bridge'] as const) {
    const b = greatBridge(id);
    for (const e of bridgeEnds(id)) {
      const end = e.atEnd ? b.length : 0;
      assert.ok(Math.abs(e.s - end) < 6, `${id} 里程 ${e.s}`);
      assert.ok(Math.abs(e.level - b.level(end)) < 0.6);
      assert.ok([e.x, e.z].every((v) => Number.isInteger(v * 2)), '節點座標應為 0.5 m 的整數倍');
    }
  }
});
