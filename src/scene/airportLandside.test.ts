import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { BAY_D_M, BAY_W_M, createLandside, landsideBays, landsideCars } from './airportLandside';
import { REGIONAL_AIRPORTS } from './airportSite';
import { VEHICLE } from './roads/trafficPlan';

/** 場站根節點的 extras（由 GLB 的 JSON 區塊讀取） */
function extrasOf(id: string): Record<string, string> {
  const buf = readFileSync(new URL(`../../public/models/airport_${id === 'main' ? 'kit' : id}.glb`, import.meta.url));
  const g = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as { nodes: Array<{ name?: string; extras?: Record<string, string> }> };
  return g.nodes.find((n) => n.name === `APT_Site_${id}`)!.extras!;
}
const IDS = ['main', ...Object.keys(REGIONAL_AIRPORTS)];

test('車格列展開：格數、間距與方向正確，車格在開口線行進方向左側', () => {
  // 開口線沿 +y（沿跑道）走 4 格：左側為 −x
  const bays = landsideBays([100, 0, 100, 100, 4]);
  assert.equal(bays.length, 4);
  bays.forEach((b, i) => {
    assert.ok(Math.abs(b.x - (10 - BAY_D_M / 2)) < 1e-9);
    assert.ok(Math.abs(b.z + (i + 0.5) * BAY_W_M) < 1e-9);
    assert.ok(Math.abs(b.dx + 1) < 1e-9 && Math.abs(b.dz) < 1e-9);
  });
});

test('六座場站都有陸側資料：車格列等寬、樹種與高度合理，樹木合計至少 600 株', () => {
  let trees = 0;
  for (const id of IDS) {
    const e = extrasOf(id);
    const rows = JSON.parse(e.bays) as number[];
    assert.equal(rows.length % 5, 0);
    for (let i = 0; i < rows.length; i += 5) {
      const pitch = Math.hypot(rows[i + 2] - rows[i], rows[i + 3] - rows[i + 1]) / 10 / rows[i + 4];
      assert.ok(Math.abs(pitch - BAY_W_M) < 0.08, `${id} 第 ${i / 5} 列格寬 ${pitch}`);
    }
    const t = JSON.parse(e.trees) as number[];
    assert.equal(t.length % 4, 0);
    trees += t.length / 4;
    for (let i = 0; i < t.length; i += 4) {
      assert.ok(t[i + 2] >= 30 && t[i + 2] <= 120, `${id} 樹高 ${t[i + 2] / 10}`);
      assert.ok(Number.isInteger(t[i + 3]) && t[i + 3] >= 0 && t[i + 3] <= 9, `${id} 樹種 ${t[i + 3]}`);
    }
    assert.equal((JSON.parse(e.lamps) as number[]).length % 3, 0);
  }
  assert.ok(trees >= 600, `合計 ${trees} 株`);
});

test('停放車輛：每次結果相同、都在車格內，停車率與車種比例合理', () => {
  const bays = landsideBays(JSON.parse(extrasOf('main').bays) as number[]);
  const cars = landsideCars(bays);
  assert.deepEqual(landsideCars(bays), cars);
  const rate = cars.length / bays.length;
  assert.ok(rate > 0.35 && rate < 0.85, `停車率 ${rate}`);
  assert.ok(cars.filter((c) => c.type === VEHICLE.van).length < cars.length * 0.08);
  for (const c of cars) assert.ok(Math.abs(Math.hypot(c.dx, c.dz) - 1) < 1e-6);
  const near = new Set(bays.map((b) => `${Math.round(b.x)}_${Math.round(b.z)}`));
  for (const c of cars) assert.ok([-1, 0, 1].some((i) => [-1, 0, 1].some((j) => near.has(`${Math.round(c.x) + i}_${Math.round(c.z) + j}`))));
});

test('換算成世界座標：隨機場的位置與航向旋轉，車輛標示為平坦場地', () => {
  const parent = new THREE.Group();
  parent.position.set(1000, 30, -500);
  parent.rotation.y = -Math.PI / 2; // 航向 90°：群組 −z 指向世界 +x
  const trash: Array<{ dispose: () => void }> = [];
  const l = createLandside('x', { bays: '[100,0,100,1000,40]', trees: '[200,3000,65,0]', lamps: '[0,0,90]' }, parent, trash);
  assert.ok(l.cars.length > 0 && l.cars.every((c) => c.flat && Math.abs(c.y! - 30) < 0.3));
  assert.ok(l.cars.every((c) => c.x >= 1000 && c.x <= 1100 && Math.abs(c.z - (-500 + 7.5)) < 1), '沿跑道方向應對應世界 +x');
  assert.equal(l.trees.length, 1);
  assert.ok(Math.abs(l.trees[0].x - 1300) < 1e-6 && Math.abs(l.trees[0].z - -480) < 1e-6);
  trash.forEach((d) => d.dispose());
});
