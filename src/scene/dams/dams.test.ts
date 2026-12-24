import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { RoadKind, parseRoadTile, type WaterArea } from '../roads/roadTiles';
import { DamIndex, projectToAxis, type DamSet, type DamSpec } from './damData';
import { createDamSink, earthOffset, emitDam, emitWeir, type DamSink } from './damMesh';

setWorldDataForTesting(loadWorldFixture());
const set = JSON.parse(readFileSync('public/world/dams_v01.json', 'utf8')) as DamSet;
const root = 'public/world/roads/v07/';
const m = JSON.parse(readFileSync(`${root}manifest.json`, 'utf8')) as { origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
const lakes: WaterArea[] = readdirSync(root)
  .filter((f) => f.startsWith('r_'))
  .flatMap((f) => {
    const [ix, iz] = f.slice(2, -4).split('_').map(Number);
    const buf = readFileSync(`${root}${f}`);
    return parseRoadTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m, m.unit_m).areas;
  })
  .filter((a) => a.kind === RoadKind.lake && a.level !== undefined);

const byId = (id: string): DamSpec => set.dams.find((d) => d.id === id)!;
/** 壩軸上的一點往旁邊移動（下游為正） */
function beside(d: DamSpec, share: number, off: number): [number, number] {
  const axis = d.axis!;
  const len = axis.slice(1).map((p, i) => Math.hypot(p[0] - axis[i][0], p[1] - axis[i][1]));
  let s = len.reduce((a, b) => a + b, 0) * share;
  let i = 0;
  while (i < len.length - 1 && s > len[i]) s -= len[i++];
  const [ux, uz] = [(axis[i + 1][0] - axis[i][0]) / len[i], (axis[i + 1][1] - axis[i][1]) / len[i]];
  return [axis[i][0] + ux * s - uz * off, axis[i][1] + uz * s + ux * off];
}
const inTriangles = (a: WaterArea, x: number, z: number): boolean => {
  for (let i = 0; i < a.index.length; i += 3) {
    const [p, q, r] = [a.index[i] * 2, a.index[i + 1] * 2, a.index[i + 2] * 2];
    const s = (u: number, v: number) => (a.verts[v] - a.verts[u]) * (z - a.verts[u + 1]) - (a.verts[v + 1] - a.verts[u + 1]) * (x - a.verts[u]);
    const [d0, d1, d2] = [s(p, q), s(q, r), s(r, p)];
    if ((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0)) return true;
  }
  return false;
};

test('水壩資料：編號不重複、型式齊全、壩頂高於水位、壩底低於水位', () => {
  assert.equal(new Set(set.dams.map((d) => d.id)).size, set.dams.length);
  assert.ok(set.dams.length >= 39 && set.weirs.length > 200, `${set.dams.length}／${set.weirs.length}`);
  for (const kind of ['earth', 'arch', 'gravity', 'barrage', 'rubber', 'chute']) assert.ok(set.dams.some((d) => d.kind === kind), kind);
  for (const d of set.dams) {
    if (d.kind === 'chute') continue;
    assert.ok(d.axis!.length >= 2 && d.topW > 0, d.id);
    if (d.kind !== 'rubber') assert.ok(d.crest! > d.level && d.crest! - d.level < 25, `${d.id} 壩頂 ${d.crest} 水位 ${d.level}`);
    if (d.foot) {
      assert.equal(d.foot.length, d.axis!.length, d.id);
      assert.ok(Math.min(...d.foot) < d.level, d.id);
    }
  }
  // 翡翠水庫：壩高 122.5 m（水利署統計），遊戲垂直比例 0.8
  const f = byId('feicui');
  assert.ok(Math.abs(f.crest! - Math.min(...f.foot!) - 122.5 * 0.8) < 12, `${f.crest! - Math.min(...f.foot!)}`);
});

test('上游在壩軸左側：左側有水庫的水平水面，右側的地形低於水位', () => {
  let [wet, all] = [0, 0];
  for (const d of set.dams) {
    if (!['arch', 'gravity', 'earth'].includes(d.kind)) continue;
    const up = d.kind === 'earth' ? d.topW / 2 + earthOffset(d, d.crest! - d.level) * 1.6 + 12 : 40;
    const near = lakes.filter((a) => Math.abs(a.level! - d.level) < 0.3);
    const shares = [0.35, 0.5, 0.65];
    all++;
    if (shares.some((s) => near.some((a) => inTriangles(a, ...beside(d, s, -up))))) wet++;
    const drop = d.crest! - Math.min(...d.foot!);
    const down = d.topW / 2 + earthOffset(d, drop) + 20;
    assert.ok(Math.min(...shares.map((s) => sampleTerrainHeight(...beside(d, s, d.kind === 'earth' ? down : 60)))) < d.level, `${d.id} 下游沒有低於水位`);
  }
  assert.ok(wet / all > 0.85, `上游找得到水面 ${wet}／${all}`);
});

function assertMesh(s: DamSink, label: string): void {
  assert.ok(s.pos.every(Number.isFinite) && s.normal.every(Number.isFinite) && s.flow.pos.every(Number.isFinite), `${label} 有非有限值`);
  const n = s.pos.length / 3;
  assert.equal(s.normal.length, s.pos.length);
  assert.ok(s.index.every((i) => i < n) && s.fine.every((i) => i < n), label);
  assert.ok(s.flow.index.every((i) => i < s.flow.pos.length / 3), label);
  // 三角形的環繞方向要與法線一致，否則單面材質看不到（壩軸轉折內側的坡腳會有極小的重疊面）
  let [wrong, all] = [0, 0];
  for (const list of [s.index, s.fine]) {
    for (let i = 0; i < list.length; i += 3) {
      const [a, b, c] = [list[i] * 3, list[i + 1] * 3, list[i + 2] * 3];
      const p = s.pos;
      const [ux, uy, uz, vx, vy, vz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
      const cross = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const len = Math.hypot(...cross);
      all += len;
      if (len > 1e-3 && cross[0] * s.normal[a] + cross[1] * s.normal[a + 1] + cross[2] * s.normal[a + 2] < -len * 0.05) wrong += len;
    }
  }
  assert.ok(wrong / all < 0.001, `${label} 朝內的面積占 ${((wrong / all) * 100).toFixed(2)}%`);
}

test('造型：每座水壩的網格有效、朝外，主要量體不超過 4,000 個三角面', () => {
  for (const d of set.dams) {
    const s = createDamSink();
    emitDam(s, d, d.axis?.[0][0] ?? 0, d.axis?.[0][1] ?? 0);
    assertMesh(s, d.id);
    assert.ok(s.index.length > 0 && s.index.length / 3 <= 4000, `${d.id} ${s.index.length / 3}`);
    assert.ok(s.fine.length / 3 <= 6000, `${d.id} 細件 ${s.fine.length / 3}`);
  }
  const w = createDamSink();
  for (const x of set.weirs) emitWeir(w, x, x[2], x[3]);
  assertMesh(w, '低堰');
  assert.ok(w.index.length / 3 / set.weirs.length < 60);
});

test('地形不會穿出混凝土壩面與土石壩的坡面', () => {
  for (const d of set.dams) {
    if (!['arch', 'gravity', 'earth'].includes(d.kind)) continue;
    let worst = -Infinity;
    for (let s = 0.3; s <= 0.7; s += 0.05) {
      const top = d.topW / 2 + (d.kind === 'earth' ? 3 : 0);
      // 壩頂正下方：地形要低於壩頂；混凝土壩的下游面外側要低於壩頂 40% 壩高以上
      worst = Math.max(worst, sampleTerrainHeight(...beside(d, s, top)) - d.crest!);
    }
    assert.ok(worst < (d.kind === 'earth' ? 0 : -3), `${d.id} 地形高出壩頂 ${worst.toFixed(1)}`);
  }
});

test('壩頂範圍：路面取壩頂高度，坡面與溢洪道內不長樹', () => {
  const index = new DamIndex(set);
  for (const d of set.dams) {
    if (!d.axis || d.kind === 'rubber') continue;
    for (const s of [0.1, 0.5, 0.9]) {
      assert.equal(index.topAt(...beside(d, s, 0)), d.crest, d.id);
      assert.equal(index.topAt(...beside(d, s, d.topW / 2 + 12)), -Infinity, d.id);
      assert.ok(index.covers(...beside(d, s, d.topW / 2 + 5)), d.id);
    }
    assert.ok(!index.covers(...beside(d, 0.5, -400)) && index.topAt(...beside(d, 0.5, 900)) === -Infinity, d.id);
  }
  const chute = byId('shimen').chute!;
  const [x, z] = chute.path[Math.floor(chute.path.length / 2)];
  assert.ok(index.covers(x, z));
  assert.equal(index.topAt(1e6, 1e6), -Infinity);
});

test('壩軸投影：下游為正，超出兩端時回報距離', () => {
  const axis = [[0, 0], [100, 0]] as const;
  assert.deepEqual(projectToAxis(axis, 40, 10), { along: 40, off: 10, outside: 0 });
  assert.equal(projectToAxis(axis, 40, -10).off, -10);
  assert.equal(projectToAxis(axis, 130, 0).outside, 30);
});
