import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { QUALITY_PRESETS, QUALITY_PROFILES } from '../engine/qualityProfiles';
import { heightFactor, nearDistance, pickLevel, NEAR_AHEAD, type LandmarkRange } from './landmarkSystem';
import type { WorldLayout } from '../../sim/terrainData';
import { reserveLabel, type LabelBox } from '../../components/map/mapDraw';

const range: LandmarkRange = { lod0M: 3600, farM: 26000 };

const root = new URL('../../../public/', import.meta.url);
const layout = JSON.parse(readFileSync(new URL('world/world_layout_v09.json', root), 'utf8')) as WorldLayout;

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
  const nodesOf = (kit: string): Set<string> => {
    const file = new URL(`models/landmarks_${kit}.glb`, root);
    assert.ok(existsSync(file));
    const b = readFileSync(file);
    const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as { nodes: Array<{ name: string }>; materials: Array<{ name: string }>; images?: unknown[] };
    assert.ok(json.materials.every((m) => m.name.startsWith('M_LMK_')));
    // 近景檔不含貼圖，貼圖只在遠景檔下載一次
    assert.equal((json.images?.length ?? 0) > 0, !kit.endsWith('_near'));
    return new Set(json.nodes.map((n) => n.name));
  };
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
