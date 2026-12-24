import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { createHarborSink } from '../harbor/harborMesh';
import { createYardSink, type YardSink } from '../harbor/yardMesh';
import { EnergySites, insideField } from '../energy/energySite';
import { SITE_FILE, SiteKind, isEquipment, parseSites } from './siteData';
import { emitEquipment, emitSite, emitSitePool, equipmentSize, strut } from './siteMesh';

const raw = readFileSync(new URL(`../../../public/world/${SITE_FILE}`, import.meta.url));
const { pads, roads, items } = parseSites(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
const equipment = items.filter((i) => isEquipment(i.kind));

/** 每個三角形的幾何法線要與頂點法線同向 */
function assertFacing(s: YardSink, name: string): void {
  const p = (i: number) => new THREE.Vector3(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
  const idx = [...s.index, ...s.fine];
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [p(idx[i]), p(idx[i + 1]), p(idx[i + 2])];
    const n = b.sub(a).cross(c.sub(a));
    if (n.length() < 1e-6) continue;
    const m = new THREE.Vector3(...([0, 1, 2].map((k) => s.normal[idx[i] * 3 + k]) as [number, number, number]));
    assert.ok(n.normalize().dot(m) > 0.5, `${name} 第 ${i / 3} 個三角形方向相反`);
  }
}

test('變電所資料：數量、範圍與設備尺寸合理', () => {
  assert.ok(pads.length > 300, `平台 ${pads.length}`);
  assert.ok(equipment.length > 800, `設備 ${equipment.length}`);
  for (const p of pads) {
    assert.ok(p.ring!.length >= 6 && p.walls!.length === p.ring!.length / 2);
    assert.ok(Number.isFinite(p.y) && p.y > -1 && p.y < 3200 && p.h > 0 && p.h < 60, `平台高 ${p.y}、深 ${p.h}`);
  }
  for (const e of equipment) {
    const size = equipmentSize(e.kind);
    [e.w / size[0], e.d / size[1], e.h / size[2]].forEach((k) => assert.ok(k > 0.5 && k < 1.5, `設備 ${e.kind} 縮放 ${k}`));
  }
});

test('變電所資料：設備與建物落在平台上，且高度與平台頂面一致', () => {
  const sites = new EnergySites({ fields: pads.map((p) => ({ x: p.x, z: p.z, level: NaN, bearing: 0, floating: false, rings: [p.ring!] })), turbines: [] });
  assert.equal(equipment.filter((e) => !sites.covers(e.x, e.z)).length, 0);
  for (const e of equipment) {
    const near = pads.filter((p) => Math.abs(p.x - e.x) <= p.w / 2 + 1 && Math.abs(p.z - e.z) <= p.d / 2 + 1);
    assert.ok(near.some((p) => Math.abs(p.y - e.y) < 0.2), `設備 ${e.x.toFixed(0)},${e.z.toFixed(0)} 懸空或埋入`);
  }
});

test('變電所資料：場內道路在平台上，不穿過設備', () => {
  assert.ok(roads.length > 200, `場內道路 ${roads.length}`);
  const field = (r: (typeof roads)[number]) => ({ x: r.x, z: r.z, level: NaN, bearing: 0, floating: false, rings: [r.ring!] });
  const hits = equipment.filter((e) => roads.some((r) => Math.hypot(r.x - e.x, r.z - e.z) < r.w + r.d && insideField(field(r), e.x - r.x, e.z - r.z)));
  assert.equal(hits.length, 0);
  for (const r of roads) assert.ok(pads.some((p) => Math.abs(p.y - r.y) < 0.01 && Math.abs(p.x - r.x) < p.w && Math.abs(p.z - r.z) < p.d));
});

test('變電所資料：同一處的設備不重疊', () => {
  const corner = (e: (typeof equipment)[number], a: number, b: number): [number, number] => {
    const [c, s] = [Math.cos(e.angle), Math.sin(e.angle)];
    return [e.x + a * c - b * s, e.z + a * s + b * c];
  };
  let hit = 0;
  for (const e of equipment) {
    for (const o of equipment) {
      if (o === e || Math.hypot(o.x - e.x, o.z - e.z) > 60) continue;
      // 以略為內縮的格點檢查，相鄰間隔共用邊界不算重疊
      for (const [i, j] of [[-0.45, -0.45], [0.45, -0.45], [0.45, 0.45], [-0.45, 0.45], [0, 0]]) {
        const [x, z] = corner(e, i * e.w, j * e.d);
        const [c, s] = [Math.cos(o.angle), Math.sin(o.angle)];
        const [u, v] = [(x - o.x) * c + (z - o.z) * s, -(x - o.x) * s + (z - o.z) * c];
        if (Math.abs(u) < o.w * 0.45 && Math.abs(v) < o.d * 0.45) hit++;
      }
    }
  }
  assert.equal(hit, 0);
});

test('設備模型：面朝外、尺寸不超出配置範圍、簡化版明顯較省', () => {
  for (const kind of [SiteKind.bay345, SiteKind.bay161, SiteKind.transformer]) {
    const [w, d, h] = equipmentSize(kind);
    const counts = [true, false].map((fine) => {
      const s = createYardSink();
      emitEquipment(s, kind, fine);
      assertFacing(s, `設備 ${kind}`);
      for (let i = 0; i < s.pos.length; i += 3) {
        assert.ok(Math.abs(s.pos[i]) <= w / 2 + 1.2 && Math.abs(s.pos[i + 2]) <= d / 2 + 1.2, `設備 ${kind} 超出範圍 ${s.pos[i]},${s.pos[i + 2]}`);
        assert.ok(s.pos[i + 1] > -0.5 && s.pos[i + 1] < h + 0.6, `設備 ${kind} 高度 ${s.pos[i + 1]}`);
      }
      return (s.index.length + s.fine.length) / 3;
    });
    assert.ok(counts[0] < 3500, `設備 ${kind} 細部 ${counts[0]} 面`);
    assert.ok(counts[1] < 220 && counts[1] < counts[0] / 3, `設備 ${kind} 簡化 ${counts[1]} 面`);
  }
});

test('稜柱：任意方向的面都朝外', () => {
  for (const to of [[0, 5, 0], [3, 0, 0], [0, 0, -4], [2, 3, -1]] as const) {
    const s = createYardSink();
    strut(s, 6, [0, 0, 0], to, 0.5, 0.3, 8);
    assertFacing(s, `稜柱 ${to}`);
    const axis = new THREE.Vector3(...to).normalize();
    for (let i = 0; i < 8 * 4; i++) {
      const p = new THREE.Vector3(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
      const out = p.clone().addScaledVector(axis, -p.dot(axis));
      assert.ok(out.dot(new THREE.Vector3(s.normal[i * 3], s.normal[i * 3 + 1], s.normal[i * 3 + 2])) > 0);
    }
  }
});

test('平台與建物：面朝外、平台頂面朝上', () => {
  for (const it of [...pads.slice(0, 80), ...roads.slice(0, 200), ...items.filter((i) => i.kind === SiteKind.hall || i.kind === SiteKind.block).slice(0, 80)]) {
    const s = createYardSink();
    emitSite(s, it, it.x, it.z);
    assert.ok(s.index.length > 0);
    assertFacing(s, `設施 ${it.kind}`);
    if (it.kind !== SiteKind.pad) continue;
    let up = 0;
    for (let i = 0; i < s.normal.length; i += 3) if (s.normal[i + 1] > 0.99) up++;
    assert.ok(up >= it.ring!.length / 2);
  }
});

test('高桿燈光斑：裁切在平台範圍內、朝上', () => {
  const masts = items.filter((i) => i.kind === SiteKind.mast).slice(0, 60);
  assert.ok(masts.length === 60);
  for (const m of masts) {
    const s = createHarborSink();
    emitSitePool(s, m, pads, m.x, m.z, 30);
    assert.ok(s.index.length > 0, '燈下沒有光斑');
    const at = (i: number) => new THREE.Vector3(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
    for (let i = 0; i < s.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(s.index[i + k]));
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      if (n.length() < 1e-3) continue;
      assert.ok(n.y > 0);
      const mid = a.clone().add(b).add(c).divideScalar(3);
      assert.ok(Math.abs(mid.x) <= 30 && Math.abs(mid.z) <= 30);
      const on = pads.some((p) => insideField({ x: p.x, z: p.z, level: NaN, bearing: 0, floating: false, rings: [p.ring!] }, mid.x + m.x - p.x, mid.z + m.z - p.z));
      assert.ok(on, '光斑超出平台');
    }
  }
});
