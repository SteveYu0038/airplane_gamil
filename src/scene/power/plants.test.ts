import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { EnergySites, insideField } from '../energy/energySite';
import { createYardSink, type YardSink } from '../harbor/yardMesh';
import type { YardItem } from '../harbor/yardData';
import { PLANT_FILE, PlantKind, isSkyline, isStack } from './plantData';
import { emitPlant, stackLights, stackRadius } from './plantMesh';
import { SITE_FILE, SiteKind, isEquipment, parseSites } from './siteData';

const read = (file: string) => {
  const raw = readFileSync(new URL(`../../../public/world/${file}`, import.meta.url));
  return parseSites(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
};
const { pads, roads, items } = read(PLANT_FILE);
const field = (r: YardItem) => ({ x: r.x, z: r.z, level: NaN, bearing: 0, floating: false, rings: [r.ring!] });
const inside = (r: YardItem, x: number, z: number) => Math.abs(r.x - x) <= r.w / 2 && Math.abs(r.z - z) <= r.d / 2 && insideField(field(r), x - r.x, z - r.z);
const at = (x: number, z: number, r: number) => items.filter((i) => Math.hypot(i.x - x, i.z - z) < r);

/** 網格的最高點與最低點、NaN 檢查 */
function extent(s: YardSink): { top: number; low: number; span: number } {
  assert.ok(s.pos.every(Number.isFinite) && s.normal.every(Number.isFinite) && s.info.every(Number.isFinite) && s.dim.every(Number.isFinite));
  const n = s.pos.length / 3;
  assert.ok([...s.index, ...s.fine].every((i) => i < n));
  assert.equal(s.normal.length, n * 3);
  assert.equal(s.info.length, n * 4);
  assert.equal(s.dim.length, n * 2);
  let [top, low, span] = [-Infinity, Infinity, 0];
  for (let i = 0; i < n; i++) {
    top = Math.max(top, s.pos[i * 3 + 1]);
    low = Math.min(low, s.pos[i * 3 + 1]);
    span = Math.max(span, Math.abs(s.pos[i * 3]), Math.abs(s.pos[i * 3 + 2]));
  }
  return { top, low, span };
}

test('發電廠資料：各種構造的數量與尺寸合理', () => {
  const count = (k: number) => items.filter((i) => i.kind === k).length;
  assert.ok(items.filter((i) => isStack(i.kind)).length > 80);
  assert.ok(count(PlantKind.boiler) > 35 && count(PlantKind.turbine) > 35 && count(PlantKind.dome) > 6);
  assert.equal(count(PlantKind.containment), 2);
  for (const i of items) {
    assert.ok(Number.isFinite(i.x + i.y + i.z) && i.h > 0 && i.h < 230, `種類 ${i.kind} 高 ${i.h}`);
    if (isStack(i.kind)) assert.ok(i.w >= i.d && i.h / i.w > 4, `煙囪 ${i.w}×${i.h}`);
    else if (!i.ring) assert.ok(i.w > 0.5 && i.d > 0.5 && i.w < 460, `種類 ${i.kind} 寬 ${i.w} 深 ${i.d}`);
  }
});

test('發電廠資料：有來源的煙囪高度與位置', () => {
  // [說明, 遊戲座標, 範圍, 支數, 實際高度]
  for (const [name, x, z, r, n, h] of [
    ['臺中', -37900, 49200, 1100, 5, 250],
    ['興達', -52470, 124210, 300, 2, 250],
    ['林口', 3400, -1080, 300, 1, 158],
    ['和平', 26960, 43960, 300, 1, 250],
    ['協和', 25600, -2990, 300, 3, 200],
    ['木柵', 17951, 5372, 200, 1, 147],
    ['八里', 6822, -1749, 200, 1, 150],
  ] as const) {
    const found = at(x, z, r).filter((i) => isStack(i.kind) && i.kind !== PlantKind.stackSteel);
    assert.equal(found.length, n, name);
    for (const s of found) assert.ok(Math.abs(s.h - h * 0.8) < 0.1, `${name} ${s.h}`);
  }
});

test('發電廠資料：建物不懸空、不埋入平台', () => {
  const solid = pads.filter((p) => p.h > 0);
  let checked = 0;
  for (const i of items) {
    const near = solid.filter((p) => inside(p, i.x, i.z));
    if (!near.length) continue;
    checked++;
    // 跨越兩階時以較低的一階為準，因此只會低於、不會高於所在平台
    const top = Math.max(...near.map((p) => p.y));
    assert.ok(i.y <= top + 0.05, `種類 ${i.kind} 懸空 ${i.y - top}`);
    assert.ok(i.y > top - 19, `種類 ${i.kind} 埋入 ${top - i.y}`);
  }
  assert.ok(checked > 1000, `平台上的設施 ${checked}`);
});

test('發電廠資料：變壓器與高桿燈不在廠內道路或建物內', () => {
  const body = items.filter((i) => !i.ring && !isEquipment(i.kind) && i.kind !== SiteKind.mast && i.kind !== PlantKind.belt);
  for (const e of items.filter((i) => isEquipment(i.kind) || i.kind === SiteKind.mast)) {
    const hit = body.find((b) => {
      const [dx, dz] = [e.x - b.x, e.z - b.z];
      const [c, s] = [Math.cos(b.angle), Math.sin(b.angle)];
      if (isStack(b.kind) || [2, 3, PlantKind.dome, PlantKind.containment].includes(b.kind)) return Math.hypot(dx, dz) < b.w / 2;
      return Math.abs(dx * c + dz * s) < b.w / 2 && Math.abs(dz * c - dx * s) < b.d / 2;
    });
    assert.ok(!hit, `種類 ${e.kind} 在種類 ${hit?.kind} 內`);
  }
  for (const r of roads) assert.ok(pads.some((p) => Math.abs(p.y - r.y) < 0.01 && Math.abs(p.x - r.x) < p.w && Math.abs(p.z - r.z) < p.d));
});

test('發電廠與變電所、港區設施不重疊', () => {
  const sites = read(SITE_FILE);
  const area = new EnergySites({ fields: pads.map(field), turbines: [] });
  const both = sites.items.filter((i) => area.covers(i.x, i.z) && pads.some((p) => inside(p, i.x, i.z)));
  assert.equal(both.length, 0);
});

test('各種構造的網格：高度正確、沒有無效值、三角形數在上限內', () => {
  const base = { x: 1000, z: -500, y: 12, angle: 0.7, seed: 0.37, ring: null };
  const cases: Array<[number, number, number, number, number]> = [
    [PlantKind.stackBand, 17.5, 11.9, 200, 5200],
    [PlantKind.stackColor, 17.5, 11.9, 200, 5200],
    [PlantKind.stackPlain, 5, 3, 90, 5200],
    [PlantKind.stackGiraffe, 7.4, 5.6, 118, 5200],
    [PlantKind.stackSteel, 4.4, 4.2, 48, 700],
    [PlantKind.boiler, 32, 28, 50, 9000],
    [PlantKind.turbine, 200, 22, 23, 3500],
    [PlantKind.dome, 65, 65, 38, 3200],
    [PlantKind.containment, 21, 21, 45, 2500],
    [PlantKind.precipitator, 22, 16, 20, 2500],
    [PlantKind.hrsg, 21, 9, 21, 2500],
    [PlantKind.belt, 120, 2.6, 40, 400],
    [PlantKind.gallery, 90, 3, 12, 400],
    [PlantKind.duct, 60, 8, 17, 400],
    [PlantKind.reactor, 26, 24, 36, 200],
  ];
  for (const [kind, w, d, h, max] of cases) {
    const s = createYardSink();
    emitPlant(s, { ...base, kind, w, d, h, low: 9 }, 900, -400);
    const e = extent(s);
    assert.ok(e.top - base.y >= h - 1 && e.top - base.y < h + 6.5, `種類 ${kind} 頂 ${e.top - base.y}`);
    assert.ok(e.low < base.y + 0.01 && e.low > base.y - 2, `種類 ${kind} 底 ${e.low - base.y}`);
    assert.ok(e.span < 150 + w / 2 + 12);
    const n = (s.index.length + s.fine.length) / 3;
    assert.ok(n <= max, `種類 ${kind} 三角形 ${n}`);
  }
});

test('旋轉體的法線朝外，煙囪往上收細', () => {
  const s = createYardSink();
  emitPlant(s, { kind: PlantKind.containment, x: 0, z: 0, y: 0, w: 20, d: 20, h: 40, angle: 0, seed: 0.2, ring: null }, 0, 0);
  const p = (i: number) => new THREE.Vector3(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
  for (let i = 0; i < 40 * 9 * 6; i += 3) {
    const [a, b, c] = [p(s.index[i]), p(s.index[i + 1]), p(s.index[i + 2])];
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    if (n.length() < 1e-6) continue;
    const mid = a.add(b).add(c).multiplyScalar(1 / 3).sub(new THREE.Vector3(0, 15, 0));
    assert.ok(n.dot(mid) > 0, `三角形 ${i / 3}`);
  }
  const stack = { w: 17.5, d: 11.9 };
  assert.equal(stackRadius(stack, 0), 8.75);
  assert.equal(stackRadius(stack, 1), 5.95);
  for (let k = 0; k < 10; k++) assert.ok(stackRadius(stack, k / 10) > stackRadius(stack, (k + 1) / 10));
  assert.deepEqual(stackLights(200).length, 3);
  assert.equal(stackLights(200).at(-1), 1);
});

test('大型構造與其他設施的分類', () => {
  assert.ok([30, 31, 32, 33, 34, 40, 41, 42, 43, 49].every(isSkyline));
  assert.ok([-1, 0, 1, 2, 5, 6, 22, 23, 44, 45, 46, 47, 48, 60].every((k) => !isSkyline(k)));
});
