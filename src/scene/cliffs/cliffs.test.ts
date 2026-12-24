// 山區與海崖的立體岩石（第七輪第二批）：模型層級、配置、道路避讓與擺放矩陣
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { MARBLE_ZONE } from '../mountainRules';
import type { RoadTile } from '../roads/roadTiles';
import { CLIFF_CELL_M, CLIFF_MODELS, each, planCliffCell, type CliffItem, type CliffModel } from './cliffPlan';
import { clearOfRoads, cliffMatrix, facesAway } from './cliffSystem';

const CX = Math.round(MARBLE_ZONE.x / CLIFF_CELL_M);
const CZ = Math.round(MARBLE_ZONE.z / CLIFF_CELL_M);
const X0 = CX * CLIFF_CELL_M;
const Z0 = CZ * CLIFF_CELL_M;
/** 西側為海、東側為斷崖的假想地形，崖面有南北向起伏 */
const height = (x: number, z: number): number => {
  const d = x - X0;
  if (d < 40) return -6 + d * 0.15;
  if (d < 90) return (d - 40) * 0.08;
  return 4 + (d - 90) * (2.4 + 0.25 * Math.sin(z / 28));
};
const open = { height, blocked: () => false };

test('岩石模型：七款各三級，LOD1 不超過 50%、LOD2 不超過 15%，不帶貼圖', () => {
  const glb = readFileSync(new URL('../../../public/models/cliff_kit.glb', import.meta.url));
  const g = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  const tris = (name: string): number => {
    const n = g.nodes.find((k: { name?: string }) => k.name === name);
    assert.ok(n, `缺少 ${name}`);
    return g.accessors[g.meshes[n.mesh].primitives[0].indices].count / 3;
  };
  for (const m of Object.keys(CLIFF_MODELS)) {
    const t = [0, 1, 2].map((i) => tris(`${m}_LOD${i}`));
    assert.ok(t[0] <= 3000, `${m} ${t[0]} 面`);
    assert.ok(t[1] <= t[0] * 0.5 && t[2] <= t[0] * 0.15, `${m} ${t}`);
  }
  assert.equal(g.images?.length ?? 0, 0);
});

test('配置：斷崖有突岩與巨礫，同一格每次結果相同，平地與被擋住的地方沒有', () => {
  const a = planCliffCell(CX, CZ, open);
  const count = (k: string) => a.filter((i) => CLIFF_MODELS[i.model].kind === k).length;
  assert.ok(count('crag') >= 4, `突岩 ${count('crag')}`);
  assert.ok(count('boulder') >= 20, `巨礫 ${count('boulder')}`);
  assert.deepEqual(planCliffCell(CX, CZ, open), a);
  assert.ok(a.every((i) => i.sx > 0 && i.sy > 0 && i.sz > 0), '不可鏡像：BatchedMesh 會把負縮放的面剔除');
  assert.ok(a.filter((i) => CLIFF_MODELS[i.model].kind === 'crag').every((i) => Math.hypot(i.gx, i.gz) >= 1.45), '突岩只在陡坡');
  assert.equal(planCliffCell(CX, CZ, { height: () => 20, blocked: () => false }).length, 0);
  assert.equal(planCliffCell(CX, CZ, { height, blocked: () => true }).length, 0);
});

test('道路避讓：突岩外緣離道路中心線至少 8 公尺，越寬的避讓越遠', () => {
  const crag = (x: number, sx: number): CliffItem => ({ model: 'NAT_Crag0', x, y: 0, z: 0, gx: 2, gz: 0, yaw: 0, sx, sy: 1, sz: 1, farM: 2600 });
  const tile = { lines: [{ kind: 5, pts: Float32Array.of(0, -300, 0, 300) }], areas: [] } as unknown as RoadTile;
  const half = 25; // 突岩模型半寬約 20～25 公尺
  for (const sx of [0.8, 1, 1.5, 2.1]) {
    const kept = Array.from({ length: 100 }, (_, i) => crag(i, sx)).filter((i) => clearOfRoads([i], [tile]).length);
    assert.ok(kept[0].x >= half * Math.max(1, sx) - 1 + 8, `倍率 ${sx}：最近 ${kept[0].x} 公尺`);
  }
  assert.equal(clearOfRoads([crag(0, 1)], []).length, 1);
});

test('擺放：突岩貼著坡面朝外、中段對齊取樣點；巨礫埋入地面', () => {
  const m = new THREE.Matrix4();
  const it: CliffItem = { model: 'NAT_Crag0', x: 100, y: 50, z: 200, gx: 2, gz: 0, yaw: 0, sx: 1, sy: 1, sz: 1, farM: 2600 };
  cliffMatrix(it, 50, m);
  assert.ok(m.determinant() > 0);
  // 地形往 +x 升高，崖面朝 −x；模型 −Z 為朝外
  assert.ok(new THREE.Vector3(0, 0, -1).transformDirection(m).x < -0.7);
  assert.ok(new THREE.Vector3(0, 1, 0).transformDirection(m).y > 0.85);
  const mid = new THREE.Vector3(0, CLIFF_MODELS.NAT_Crag0.sizeM * 0.45, 0).applyMatrix4(m);
  assert.ok(mid.distanceTo(new THREE.Vector3(100, 50, 200)) < 1.5, `中段偏離 ${mid.distanceTo(new THREE.Vector3(100, 50, 200))}`);
  cliffMatrix({ ...it, model: 'NAT_Boulder0' as CliffModel, sx: 4, sy: 4, sz: 4 }, 10, m);
  assert.ok(m.elements[13] < 10 && m.elements[13] > 9);
});

test('背向相機的坡面不畫突岩，正面與側面照常', () => {
  const it = { x: 0, y: 100, z: 0, gx: 2, gz: 0 };
  const away = (x: number, y: number, z: number) => facesAway(it, { x, y, z }, Math.hypot(x, y - 100, z));
  assert.equal(away(-800, 150, 0), false, '崖外');
  assert.equal(away(800, 150, 0), true, '山體另一側');
  assert.equal(away(0, 130, 800), false, '側面');
});

test('候選點不跨格重複：間隔除不盡格寬時，相鄰格的編號仍各自唯一且沒有缺漏', () => {
  for (const step of [24, 32, 8]) {
    const seen = new Set<string>();
    for (let cz = -4; cz < 4; cz++) {
      for (let cx = -4; cx < 4; cx++) {
        each(cx * CLIFF_CELL_M, cz * CLIFF_CELL_M, step, 51, (_x, _z, gi, gj) => {
          const k = `${gi},${gj}`;
          assert.ok(!seen.has(k), `間隔 ${step} m 的候選點 ${k} 重複`);
          seen.add(k);
        });
      }
    }
    const n = Math.ceil((4 * CLIFF_CELL_M) / step) - Math.ceil((-4 * CLIFF_CELL_M) / step);
    assert.equal(seen.size, n * n);
  }
});
