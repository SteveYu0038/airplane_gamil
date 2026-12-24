import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { QUALITY_PRESETS, QUALITY_PROFILES } from '../engine/qualityProfiles';
import { heightFactor, nearDistance, pickLevel, siteTrees, NEAR_AHEAD, type LandmarkRange } from './landmarkSystem';
import { LANDMARK_SURFACES } from './landmarkDetail';
import type { WorldLayout } from '../../sim/terrainData';
import { reserveLabel, type LabelBox } from '../../components/map/mapDraw';

const range: LandmarkRange = { lod0M: 3600, farM: 26000 };

const root = new URL('../../../public/', import.meta.url);
const layout = JSON.parse(readFileSync(new URL('world/world_layout_v17.json', root), 'utf8')) as WorldLayout;

describe('地標分層', () => {
  test('近景 LOD0、遠景 LOD1、再遠隱藏；越高越遠才隱藏', () => {
    assert.equal(pickLevel(1000, 80, range), 0);
    assert.equal(pickLevel(8000, 80, range), 1);
    assert.equal(pickLevel(27000, 80, range), -1);
    assert.equal(pickLevel(40000, 244, range), 1);
    assert.equal(pickLevel(17000, 28, range), -1);
    assert.equal(heightFactor(10), 0.6);
    assert.equal(heightFactor(500), 2.2);
  });
  test('邊界有遲滯，不會來回切換', () => {
    assert.equal(pickLevel(3700, 80, range, 0), 0);
    assert.equal(pickLevel(3700, 80, range, 1), 1);
    assert.equal(pickLevel(26500, 80, range, 1), 1);
    assert.equal(pickLevel(26500, 80, range, -1), -1);
  });
  test('主機場起飛時不下載近景檔：最近的淡江大橋仍在下載距離外', () => {
    const l = layout.landmarks.find((q) => q.id === 'danjiang_bridge')!;
    const d = Math.hypot(l.x - 0, l.z - 1380);
    for (const q of QUALITY_PRESETS) assert.ok(d > nearDistance(l.model!.height_m, QUALITY_PROFILES[q].landmarks) * NEAR_AHEAD);
  });
  test('畫質越高，近景與顯示距離越遠', () => {
    const r = QUALITY_PRESETS.map((q) => QUALITY_PROFILES[q].landmarks);
    for (let i = 1; i < r.length; i++) {
      assert.ok(r[i - 1].lod0M > r[i].lod0M);
      assert.ok(r[i - 1].farM > r[i].farM);
    }
  });
});

describe('地標套件', () => {
  interface Gltf {
    nodes: Array<{ name: string; extras?: { trees?: number[] } }>;
    materials: Array<{ name: string }>;
    images?: unknown[];
  }
  const read = (kit: string): Gltf => {
    const file = new URL(`models/landmarks_${kit}.glb`, root);
    assert.ok(existsSync(file), kit);
    const b = readFileSync(file);
    return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as Gltf;
  };
  const base = read('base');
  const shared = new Set(base.materials.map((m) => m.name));
  const nodesOf = (kit: string): Set<string> => {
    const json = read(kit);
    // 套件不含貼圖，材質都能在共用材質檔找到（貼圖只下載一次）
    for (const m of json.materials) assert.ok(shared.has(m.name), `${kit}：共用材質檔缺少 ${m.name}`);
    assert.equal(json.images?.length ?? 0, 0, kit);
    return new Set(json.nodes.map((n) => n.name));
  };
  test('共用材質檔含全部貼圖', () => {
    assert.equal(shared.size, 16);
    assert.ok((base.images?.length ?? 0) >= 20);
  });
  test('世界資料引用的套件與節點都存在：遠景檔有 LOD1、近景檔有 LOD0', () => {
    const cache = new Map<string, Set<string>>();
    const get = (k: string) => cache.get(k) ?? cache.set(k, nodesOf(k)).get(k)!;
    for (const l of layout.landmarks) {
      if (!l.model) continue;
      assert.ok(get(l.model.kit).has(`${l.model.node}_LOD1`), l.id);
      assert.ok(get(`${l.model.kit}_near`).has(`${l.model.node}_LOD0`), l.id);
    }
    assert.ok(get('north_near').has('LM_miramar_Wheel'));
  });
  test('近景材質細節對應到的材質都存在', () => {
    for (const name of Object.keys(LANDMARK_SURFACES)) assert.ok(shared.has(name), name);
  });
  test('場地樹木：遠景檔記錄樹木位置，樹高與樹種合理，且都在地標場地附近', () => {
    let total = 0;
    for (const l of layout.landmarks) {
      if (!l.model) continue;
      const flat = read(l.model.kit).nodes.find((n) => n.name === l.model!.node)?.extras?.trees ?? [];
      assert.equal(flat.length % 5, 0, l.id);
      const origin = { x: l.x, y: 0, z: l.z };
      for (const t of siteTrees({ trees: flat }, origin, l.model.rot_deg)) {
        assert.ok(t.h >= 2 && t.h <= 25, `${l.id} 樹高 ${t.h}`);
        assert.ok([0, 1, 2, 3].includes(t.species), `${l.id} 樹種 ${t.species}`);
        const out = Math.min(...l.model.clear.map(([e, n, r]) => Math.hypot(t.x - l.x - e, l.z - t.z - n) - r));
        assert.ok(out < 40, `${l.id} 有樹離場地 ${out.toFixed(0)} m`);
        total++;
      }
    }
    assert.ok(total > 1000, `共 ${total} 棵`);
  });
  test('地標場地互不重疊，也不壓到跑道', () => {
    const sites = layout.landmarks.filter((l) => l.model).map((l) => ({ id: l.id, discs: l.model!.clear.map(([e, n, r]) => [l.x + e, l.z - n, r]) }));
    assert.equal(sites.length, 28);
    for (const [i, a] of sites.entries()) {
      for (const b of sites.slice(i + 1)) for (const p of a.discs) for (const q of b.discs) assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) > p[2] + q[2], `${a.id} 與 ${b.id} 重疊`);
      for (const ap of layout.airports) {
        const h = (ap.heading_deg * Math.PI) / 180;
        for (const [x, z, r] of a.discs) {
          const along = (x - ap.x) * Math.sin(h) - (z - ap.z) * Math.cos(h);
          const cross = (x - ap.x) * Math.cos(h) + (z - ap.z) * Math.sin(h);
          assert.ok(Math.abs(along) > ap.length_m / 2 + 300 + r || Math.abs(cross) > 200 + r, `${a.id} 太靠近 ${ap.id} 跑道`);
        }
      }
    }
  });
});

describe('場地樹木座標換算', () => {
  const origin = { x: 1000, y: 20, z: -500 };
  test('東、北、高度換算為世界座標（+X 東、−Z 北）', () => {
    assert.deepEqual(siteTrees({ trees: [30, 40, 1.5, 8, 2] }, origin), [{ x: 1030, y: 21.5, z: -540, h: 8, species: 2 }]);
  });
  test('旋轉方向與模型相同（順時針為正）', () => {
    const [t] = siteTrees({ trees: [0, 10, 0, 6, 0] }, origin, 90);
    assert.ok(Math.abs(t.x - 1010) < 1e-9 && Math.abs(t.z + 500) < 1e-9);
  });
  test('沒有資料或格式不符時不種樹', () => {
    assert.deepEqual(siteTrees(undefined, origin), []);
    assert.deepEqual(siteTrees({ trees: [1, 2, 3] }, origin), []);
  });
});

describe('大地圖標籤', () => {
  test('重疊的標籤不畫，不重疊的保留', () => {
    const placed: LabelBox[] = [];
    assert.ok(reserveLabel(placed, [0, 0, 50, 12]));
    assert.ok(!reserveLabel(placed, [40, 5, 90, 17]));
    assert.ok(reserveLabel(placed, [40, 13, 90, 25]));
    assert.equal(placed.length, 2);
  });
});
