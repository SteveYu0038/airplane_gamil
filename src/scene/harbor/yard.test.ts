// 港區設施（第六輪補修九）：倉庫、油槽、堆場與高桿燈的資料位置與網格
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { getAirportBlendFactor, isAirfieldGround, isInLandmarkSite, LANDCOVER, sampleGroundCover, sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { isInPortYard } from '../portLayout';
import type { RoadManifest } from '../roads/roadData';
import { KIND_STYLE, parseRoadTile } from '../roads/roadTiles';
import { YARD_FILE, YardKind, parseYard, type YardItem } from './yardData';
import { PortYardSystem } from './yardSystem';
import { CONTAINER, MAST_H_M, YardPart, containerStacks, createYardSink, emitYard, floodLight } from './yardMesh';

const raw = readFileSync(`public/world/${YARD_FILE}`);
const items = parseYard(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
const of = (kind: number) => items.filter((i) => i.kind === kind);
const base: YardItem = { kind: YardKind.shed, x: 0, z: 0, y: 3, w: 40, d: 24, h: 9, angle: 0.4, seed: 0.3, ring: null };

/** 占地的取樣點：形心與四角（多邊形為各頂點） */
function footprint(it: YardItem): Array<[number, number]> {
  if (it.ring) return Array.from({ length: it.ring.length / 2 }, (_, i) => [it.x + it.ring![i * 2], it.z + it.ring![i * 2 + 1]]);
  const [c, s] = [Math.cos(it.angle), Math.sin(it.angle)];
  return [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [it.x + (a * it.w * c - b * it.d * s) / 2, it.z + (a * it.w * s + b * it.d * c) / 2]);
}

test('港區設施資料：各類齊全，尺寸在合理範圍', () => {
  for (const [name, min] of [['shed', 800], ['block', 1500], ['tank', 300], ['silo', 20], ['containers', 100], ['pile', 100], ['mast', 40], ['bund', 30]] as const) {
    assert.ok(of(YardKind[name]).length >= min, `${name} ${of(YardKind[name]).length}`);
  }
  for (const it of items) {
    assert.ok(it.w > 0.5 && it.d > 0.5 && it.w < 600 && it.d < 600, `平面 ${it.w}×${it.d}`);
    // 貨櫃堆的高度由各疊層數決定，資料中為 0
    assert.ok(it.kind === YardKind.containers ? it.h === 0 : it.h > 0.3 && it.h < 90, `種類 ${it.kind} 高度 ${it.h}`);
  }
  assert.throws(() => parseYard(new ArrayBuffer(16)), /格式不符/);
});

test('設施都在港區的陸地上，不在機場、地標場地與高雄港貨櫃碼頭內', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    let off = 0;
    for (const it of items) {
      const at = `種類 ${it.kind}（${it.x.toFixed(0)}, ${it.z.toFixed(0)}）`;
      assert.ok(!isAirfieldGround(it.x, it.z) && getAirportBlendFactor(it.x, it.z) > 0.99, `${at} 在機場內`);
      assert.ok(!isInLandmarkSite(it.x, it.z), `${at} 在地標場地內`);
      assert.ok(!isInPortYard(it.x, it.z), `${at} 在高雄港貨櫃碼頭內`);
      assert.equal(sampleGroundCover(it.x, it.z), LANDCOVER.port, `${at} 不在港區`);
      const ground = sampleTerrainHeight(it.x, it.z);
      assert.ok(ground > 0.8 && Math.abs(ground - it.y) < 3.2, `${at} 地面 ${ground.toFixed(1)}、設施 ${it.y}`);
      // 四角可以略高於地面，但不可懸空或落在水上
      if (footprint(it).some(([x, z]) => sampleTerrainHeight(x, z) < it.y - 1.5 || sampleTerrainHeight(x, z) < 0.3)) off++;
    }
    assert.ok(off / items.length < 0.01, `四角懸空或臨水 ${off}／${items.length}`);
  } finally {
    setWorldDataForTesting(null);
  }
});

test('堆場與倉庫不壓在主要道路上', () => {
  const dir = 'public/world/roads/v04';
  const m = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8')) as RoadManifest;
  const cells = new Map<string, YardItem[]>();
  for (const it of items) {
    const k = `${Math.floor(it.x / 200)}_${Math.floor(it.z / 200)}`;
    cells.set(k, [...(cells.get(k) ?? []), it]);
  }
  let hit = 0;
  let near = 0;
  const wanted = new Set(items.map((it) => `${Math.floor((it.x - m.origin_x) / m.tile_size_m)}_${Math.floor((it.z - m.origin_z) / m.tile_size_m)}`));
  for (const key of m.tiles.filter((k) => wanted.has(k))) {
    const [ix, iz] = key.split('_').map(Number);
    const buf = readFileSync(`${dir}/r_${key}.bin`);
    const t = parseRoadTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m, m.unit_m);
    for (const l of t.lines) {
      if (l.kind >= 20 || l.bridge || !KIND_STYLE[l.kind]) continue;
      for (let i = 2; i < l.pts.length; i += 2) {
        const len = Math.hypot(l.pts[i] - l.pts[i - 2], l.pts[i + 1] - l.pts[i - 1]);
        for (let q = 0; q < len; q += 4) {
          const [x, z] = [l.pts[i - 2] + ((l.pts[i] - l.pts[i - 2]) * q) / len, l.pts[i - 1] + ((l.pts[i + 1] - l.pts[i - 1]) * q) / len];
          for (let a = -1; a <= 1; a++) {
            for (let b = -1; b <= 1; b++) {
              for (const it of cells.get(`${Math.floor(x / 200) + a}_${Math.floor(z / 200) + b}`) ?? []) {
                if (it.ring || Math.hypot(x - it.x, z - it.z) > 100) continue;
                near++;
                const [dx, dz, c, s] = [x - it.x, z - it.z, Math.cos(it.angle), Math.sin(it.angle)];
                if (Math.abs(dx * c + dz * s) < it.w / 2 && Math.abs(dz * c - dx * s) < it.d / 2) hit++;
              }
            }
          }
        }
      }
    }
  }
  assert.ok(near > 1000, `比對 ${near}`);
  assert.equal(hit, 0, `道路中線穿過設施 ${hit} 處`);
});

test('網格：座標有效、三角形朝外、不超出占地範圍', () => {
  for (const it of [...items.filter((_, i) => i % 9 === 0), base]) {
    const s = createYardSink();
    emitYard(s, it, it.x, it.z);
    const index = [...s.index, ...s.fine];
    assert.ok(index.length > 0 && s.pos.every(Number.isFinite) && s.normal.every(Number.isFinite));
    assert.equal(s.info.length / 4, s.pos.length / 3);
    assert.equal(s.dim.length / 2, s.pos.length / 3);
    const reach = (it.ring ? Math.hypot(it.w, it.d) : Math.hypot(it.w, it.d) / 2) + 4;
    for (let i = 0; i < s.pos.length; i += 3) assert.ok(Math.hypot(s.pos[i], s.pos[i + 2]) < reach, `種類 ${it.kind} 超出占地`);
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index[t + k] * 3);
      const u = [0, 1, 2].map((k) => s.pos[b + k] - s.pos[a + k]);
      const v = [0, 1, 2].map((k) => s.pos[c + k] - s.pos[a + k]);
      const d = (u[1] * v[2] - u[2] * v[1]) * s.normal[a] + (u[2] * v[0] - u[0] * v[2]) * s.normal[a + 1] + (u[0] * v[1] - u[1] * v[0]) * s.normal[a + 2];
      assert.ok(d > -1e-6, `種類 ${it.kind} 三角形朝內`);
    }
  }
});

test('分距離細節：遠看只畫主要量體，旋梯、欄杆與燈桿等細件另外索引', () => {
  const total = createYardSink();
  for (const it of items) {
    const s = createYardSink();
    emitYard(s, it, it.x, it.z);
    if (it.kind === YardKind.mast || it.kind === YardKind.bund) assert.equal(s.index.length, 0);
    else assert.ok(s.index.length > 0, `種類 ${it.kind} 遠看時消失`);
    total.index.push(s.index.length / 3);
    total.fine.push(s.fine.length / 3);
  }
  const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
  assert.ok(sum(total.index) + sum(total.fine) < 320_000, `全部 ${sum(total.index) + sum(total.fine)} 面`);
  assert.ok(sum(total.fine) > sum(total.index) * 0.2);
});

test('貨櫃堆：1～5 層、彼此不重疊、留有中間車道', () => {
  const it = { ...base, kind: YardKind.containers, w: 42, d: 24 };
  for (const seed of [0.05, 0.3, 0.62, 0.9]) {
    const l = containerStacks({ ...it, seed });
    assert.ok(l.length > 6);
    for (const [i, p] of l.entries()) {
      assert.ok(p.tiers >= 1 && p.tiers <= 5);
      assert.ok(Math.abs(p.b) - CONTAINER.w / 2 >= 2.4 && Math.abs(p.a) + CONTAINER.l / 2 <= it.w / 2 && Math.abs(p.b) + CONTAINER.w / 2 <= it.d / 2);
      for (const q of l.slice(i + 1)) assert.ok(Math.abs(p.a - q.a) >= CONTAINER.l || Math.abs(p.b - q.b) >= CONTAINER.w);
    }
  }
});

test('高桿燈照明：越近越亮、背光面與範圍外為 0，冷暖分開', () => {
  const s = createYardSink();
  emitYard(s, { ...base, kind: YardKind.containers, w: 42, d: 24, angle: 0 }, 0, 0);
  const mast = (x: number, seed: number): YardItem => ({ ...base, kind: YardKind.mast, x, w: 1, d: 1, h: MAST_H_M, seed });
  const sum = (a: number[], k: number) => a.reduce((n, v, i) => n + (i % 2 === k ? v : 0), 0);
  const light = (m: YardItem) => {
    const out: number[] = [];
    floodLight(out, s, 0, [m], 0, 0);
    assert.equal(out.length / 2, s.pos.length / 3);
    return out;
  };
  const near = light(mast(30, 0.2));
  const far = light(mast(70, 0.2));
  assert.ok(sum(near, 0) > sum(far, 0) && sum(far, 0) > 0);
  assert.equal(sum(near, 1), 0, '暖色燈不計入白光');
  assert.ok(sum(light(mast(30, 0.9)), 1) > 0);
  assert.equal(sum(light(mast(400, 0.2)), 0), 0);
  // 朝 −x 的端面背對位於 +x 的燈
  for (let i = 0; i < s.pos.length / 3; i++) if (s.info[i * 4] === YardPart.boxEnd && s.normal[i * 3] < -0.9) assert.equal(near[i * 2], 0);
});

test('分幀建置：一個影格內所有分格共用時間上限，離開範圍的半成品不會擋住其他格', (t) => {
  // 每查一次時間就過 0.5 ms，上限 2.5 ms 約可處理 4 個設施
  let clock = 0;
  t.mock.method(performance, 'now', () => (clock += 0.5));
  const sys = new PortYardSystem();
  const inner = sys as unknown as { state: string; setData(items: YardItem[]): void; cells: Array<{ x: number; items: unknown[]; mesh: unknown }>; job: unknown };
  const row = (x: number, n: number) => Array.from({ length: n }, (_, i) => ({ ...base, x: x + (i % 10) * 60, z: 100 + Math.floor(i / 10) * 60 }));
  inner.setData([...row(100, 40), ...[1, 2, 3, 4].flatMap((k) => row(100 + k * 2000, 3))]);
  sys.apply(5000);
  const built = () => inner.cells.filter((c) => c.mesh).length;
  // 小格各只有 3 個設施：一個影格最多完成一格，不會每格各用一次上限
  const cam = new THREE.Vector3(9000, 100, 1000);
  for (let i = 0; i < 4; i++) {
    const before = built();
    sys.update(cam);
    assert.ok(built() - before <= 1, `一個影格完成 ${built() - before} 格`);
  }
  // 40 個設施的大格建到一半，移到它的 1.1～1.2 倍距離之間：放棄它，其他格照常完成
  sys.update(new THREE.Vector3(1000, 100, 1000));
  sys.update(new THREE.Vector3(1000, 100, 1000));
  assert.ok(inner.job, '大格應該還沒建完');
  const big = inner.cells.find((c) => c.items.length === 40)!;
  const away = new THREE.Vector3(big.x + 1000 + 5000 * 1.15, 100, 1000);
  for (let i = 0; i < 40; i++) sys.update(away);
  assert.equal(big.mesh, null);
  assert.equal(built(), 4);
  // 回到附近後重新建置
  for (let i = 0; i < 40; i++) sys.update(new THREE.Vector3(1000, 100, 1000));
  assert.equal(built(), 5);
  sys.dispose();
});
