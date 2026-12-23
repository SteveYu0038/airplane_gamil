// 港口與海上套件（第七輪第一批）：模型節點、距離層級、貨櫃堆幾何、碼頭配置
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { CONTAINER, StackBuilder, lcg, readContainerFaces, type StackGrid } from './containerStacks';
import { KitBatch, pickKitLevel } from './kitBatch';
import { BAY_PITCH_M, BERTH_OFFSET_M, CRANE_MIN_PITCH_M, SHIP, planTerminal, shipTiers, yardTiers } from './terminalPlan';
import { QUAY } from './quaySurface';
import { wakeHalfWidth, wakeTail } from './shipWake';

function readGltf(file: string) {
  const glb = readFileSync(new URL(`../../../public/models/${file}`, import.meta.url));
  return JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))) as {
    nodes: Array<{ name?: string; mesh?: number }>;
    meshes: Array<{ primitives: Array<{ indices: number; attributes: Record<string, number> }> }>;
    accessors: Array<{ count: number; min?: number[]; max?: number[] }>;
    materials: unknown[];
  };
}
const triangles = (g: ReturnType<typeof readGltf>, node: string) => {
  const n = g.nodes.find((k) => k.name === node);
  assert.ok(n?.mesh !== undefined, `缺少節點 ${node}`);
  return g.meshes[n.mesh].primitives.reduce((a, p) => a + g.accessors[p.indices].count / 3, 0);
};

test('四個模型檔各用一張圖集，零件與距離層級齊全', () => {
  const want: Record<string, Array<[string, number]>> = {
    'port_crane.glb': [['PORT_Crane', 3], ['PORT_CraneTrolley', 3], ['PORT_CraneSpreader', 3]],
    'port_props.glb': [['PORT_Rtg', 3], ['PORT_Tractor', 3], ['PORT_LightMast', 2], ['PORT_Bollard', 1], ['PORT_Fender', 1]],
    'container_ship.glb': [['SEA_ContainerShip', 3]],
    'sea_props.glb': [['SEA_Ferry', 3], ['SEA_FishingBoat', 3], ['SEA_Lighthouse', 3], ['SEA_TurbineTower', 3], ['SEA_TurbineRotor', 3], ['SEA_Jacket', 3], ['SEA_Monopile', 3]],
  };
  for (const [file, parts] of Object.entries(want)) {
    const g = readGltf(file);
    assert.equal(g.materials.length, 1, `${file} 應只有一種材質`);
    for (const [part, n] of parts) {
      const t = Array.from({ length: n }, (_, i) => triangles(g, `${part}_LOD${i}`));
      if (n > 1) assert.ok(t[1] <= t[0] * 0.5 + 1, `${part} LOD1 ${t[1]} 面超過 LOD0 的 50%`);
      if (n > 2) assert.ok(t[2] <= t[0] * 0.15 + 1, `${part} LOD2 ${t[2]} 面超過 LOD0 的 15%`);
    }
  }
  const props = readGltf('port_props.glb');
  for (let i = 0; i < 4; i++) assert.equal(triangles(props, `PORT_Container${i}`), 10);
});

test('距離層級：依距離切換、有 6% 遲滯、超出顯示距離時隱藏', () => {
  const part = { lods: [500, 2000], farM: 8000 };
  assert.equal(pickKitLevel(100, part, 1, 1), 0);
  assert.equal(pickKitLevel(1000, part, 1, 1), 1);
  assert.equal(pickKitLevel(5000, part, 1, 1), 2);
  assert.equal(pickKitLevel(9000, part, 1, 1), -1);
  // 原本在第 0 級，稍微超過 500 m 不切換；從第 1 級回來則要低於 500 m
  assert.equal(pickKitLevel(515, part, 1, 1, 0), 0);
  assert.equal(pickKitLevel(515, part, 1, 1, 1), 1);
  assert.equal(pickKitLevel(540, part, 1, 1, 0), 1);
  // 畫質倍率
  assert.equal(pickKitLevel(700, part, 1.5, 1), 0);
  assert.equal(pickKitLevel(9000, part, 1, 1.25), 2);
});

test('KitBatch：模型下載前不顯示；掛上後依距離切換，隱藏的物件不畫', () => {
  const kit = new KitBatch('測試', { A: { lods: [100], farM: 1000 } });
  const near = kit.add('A', new THREE.Matrix4().makeTranslation(120000, 0, 50));
  const far = kit.add('A', new THREE.Matrix4().makeTranslation(120000, 0, 600));
  const hidden = kit.add('A', new THREE.Matrix4().makeTranslation(120000, 0, 60));
  hidden.hidden = true;
  const cam = new THREE.Vector3(120000, 0, 0);
  kit.update(cam, 1);
  assert.equal(near.shown, false);
  const box = (n: number) => new THREE.BoxGeometry(1, 1, 1, n);
  kit.mount(new Map([['A', [box(2), box(1)]]]), new THREE.MeshStandardMaterial());
  kit.update(cam, 1);
  assert.deepEqual([near.shown, near.level], [true, 0]);
  assert.deepEqual([far.shown, far.level], [true, 1]);
  assert.equal(hidden.shown, false);
  // 批次原點移到相機附近，避免大座標的單精度誤差
  assert.ok(Math.hypot(kit.mesh!.position.x - cam.x, kit.mesh!.position.z - cam.z) < 6000);
  kit.dispose();
});

/** 測試用貨櫃：五個面各佔圖集的一格 */
function containerGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(CONTAINER.length, CONTAINER.height, CONTAINER.width).translate(0, CONTAINER.height / 2, 0);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (Math.floor(i / 4) + uv.getX(i)) / 6, uv.getY(i));
  return g;
}

test('貨櫃堆：只畫外露面，頂點落在堆疊範圍內，三角面朝外', () => {
  const faces = [readContainerFaces(containerGeometry())];
  const grid = (bays: number, rows: number, tiers: number): StackGrid => ({
    bays,
    rows,
    bayAt: (b) => b * BAY_PITCH_M,
    rowAt: (r) => r * QUAY.slotPitch,
    baseY: 2,
    tiers: () => tiers,
    look: () => ({ style: 0, tint: [1, 1, 1] }),
    axis: 'x',
    packedBays: true,
  });
  // 單一貨櫃：四側＋頂面＝5 面
  assert.equal(new StackBuilder(faces).add(grid(1, 1, 1), true).triangles, 10);
  // 3×4×3 的實心堆：頂 12＋兩側 3×3×2＋兩端 4×3×2＝54 面
  assert.equal(new StackBuilder(faces).add(grid(3, 4, 3), true).triangles, 54 * 2);
  const full = new StackBuilder(faces).add(grid(3, 4, 3));
  assert.ok(full.triangles > 54 * 2 && full.triangles < 3 * 4 * 3 * 10, `${full.triangles} 面`);

  for (const axis of ['x', 'z'] as const) {
    const g = new StackBuilder(faces).add({ ...grid(2, 2, 2), axis }, true).build();
    g.computeBoundingBox();
    const size = g.boundingBox!.getSize(new THREE.Vector3());
    assert.ok(Math.abs(size.y - 2 * CONTAINER.height) < 1e-3);
    assert.ok(Math.abs((axis === 'x' ? size.x : size.z) - (BAY_PITCH_M + CONTAINER.length)) < 1e-3);
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const idx = g.getIndex()!;
    const v = [0, 1, 2].map(() => new THREE.Vector3());
    for (let t = 0; t < idx.count; t += 3) {
      v.forEach((k, i) => k.fromBufferAttribute(p, idx.getX(t + i)));
      const geo = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize();
      const nor = new THREE.Vector3().fromBufferAttribute(n, idx.getX(t));
      assert.ok(geo.dot(nor) > 0.99, `第 ${t / 3} 面法線與繞行方向不符`);
    }
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) assert.ok(uv.getX(i) >= -1e-6 && uv.getX(i) <= 1 + 1e-6);
  }
});

test('碼頭配置：起重機間距、船席在岸線內、堆場不壓到軌道與圍牆', () => {
  for (const [id, length, depth] of [
    ['east', 840, 158],
    ['south', 703, 158],
    ['inner', 441, 127],
  ] as const) {
    // 放在遠離機場的位置，不受跑道淨空影響
    const plan = planTerminal({ id, x: 0, z: 0, yaw: 0, length, depth, top: 3 });
    assert.ok(plan.ships.length >= 1, `${id} 沒有船`);
    for (const s of plan.ships) assert.ok(Math.abs(s.x) + SHIP.length / 2 <= length / 2 + 1, `${id} 船超出岸線`);
    assert.ok(plan.cranes.length >= 3, `${id} 起重機不足`);
    plan.cranes.slice(1).forEach((c, i) => assert.ok(c.x - plan.cranes[i].x >= CRANE_MIN_PITCH_M, `${id} 起重機相距 ${(c.x - plan.cranes[i].x).toFixed(1)} m`));
    for (const b of plan.blocks) {
      assert.ok(Math.abs(b.x) + (b.bays * BAY_PITCH_M) / 2 <= length / 2, `${id} 堆場超出場地`);
      assert.ok(b.z - QUAY.rtgHalfSpan > QUAY.railLand && b.z + QUAY.rtgHalfSpan < depth, `${id} 堆場超出縱深`);
      for (const r of b.rtgBays) assert.ok(r >= 0 && r < b.bays);
    }
    assert.ok(plan.bollards.length > 20 && plan.fenders.every((x) => Math.abs(x) < length / 2));
    assert.deepEqual(planTerminal({ id, x: 0, z: 0, yaw: 0, length, depth, top: 3 }), plan, '同一碼頭每次結果相同');
  }
  assert.ok(BERTH_OFFSET_M > SHIP.halfBeam);
});

test('堆疊層數：堆場最多 5 層、作業中的船最多 4 層、航行中的船最多 6 層', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const yard = yardTiers({ x: 0, z: 0, bays: 16, rtgBays: [] }, seed);
    assert.ok(yard.flat().every((n) => n >= 0 && n <= 5));
    const docked = shipTiers(seed, true);
    const sailing = shipTiers(seed, false);
    assert.equal(docked.length, SHIP.bays.length);
    assert.ok(docked.flat().every((n) => n >= 0 && n <= 4));
    assert.ok(sailing.flat().every((n) => n >= 2 && n <= 6));
  }
  const a = lcg(42);
  const b = lcg(42);
  for (let i = 0; i < 50; i++) assert.equal(a(), b());
});

test('航跡範圍：航行的船涵蓋船尾 3 倍船長以上，停泊的漁船只畫船身周圍', () => {
  const ferry = { bow: 53.5, stern: 57.8, beam: 19, cruise: 11 };
  assert.ok(wakeTail(ferry) > 3 * 111);
  assert.ok(wakeHalfWidth(ferry) > 60);
  const boat = { bow: 10.1, stern: 11.4, beam: 6.2, cruise: 0.6 };
  assert.ok(wakeTail(boat) < 10 && wakeHalfWidth(boat) < 10);
});
