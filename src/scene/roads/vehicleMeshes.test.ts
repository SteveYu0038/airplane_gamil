import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TAXI, VEHICLE, VEHICLE_SIZE } from './trafficPlan';
import { PART, createVehicleGeometries, vehicleColor } from './vehicleMeshes';

const pairs = createVehicleGeometries();

test('車輛造型：尺寸符合各車種，輪胎著地，面數在預算內', () => {
  assert.equal(pairs.length, VEHICLE_SIZE.length);
  pairs.forEach((pair, type) => {
    const [l, w, h] = VEHICLE_SIZE[type];
    pair.forEach((g, lod) => {
      g.computeBoundingBox();
      const b = g.boundingBox!;
      const near = (a: number, e: number, tol: number, what: string) => assert.ok(Math.abs(a - e) < tol, `車種 ${type} LOD${lod} ${what}：${a} ≠ ${e}`);
      near(b.max.z - b.min.z, l, 0.25, '長');
      near(b.max.y, h, 0.12, '高');
      // 後視鏡在車寬之外
      near(b.max.x - b.min.x, w, 0.5, '寬');
      assert.ok(b.min.y > -0.01 && b.min.y < 0.08, '輪胎著地');
      assert.ok(g.index!.count / 3 < (lod ? 300 : 1200));
    });
    assert.ok(pair[1].index!.count < pair[0].index!.count * 0.75, '中景較簡');
  });
});

test('車輛造型：頭燈在前、尾燈在後，左右對稱，法線為單位向量', () => {
  for (const g of pairs.flat()) {
    const [p, n, part] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('aPart')];
    const sum = { [PART.head]: [0, 0], [PART.tail]: [0, 0] } as Record<number, number[]>;
    for (let i = 0; i < p.count; i++) {
      assert.ok(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1) < 1e-3);
      const s = sum[Math.round(part.getX(i))];
      if (!s) continue;
      s[0] += p.getX(i);
      s[1]++;
      assert.ok(Math.round(part.getX(i)) === PART.head ? p.getZ(i) > 0 : p.getZ(i) < 0);
    }
    for (const [x, c] of Object.values(sum)) assert.ok(c > 0 && Math.abs(x / c) < 1e-3);
  }
});

test('車輛造型：外側的面朝外（由車外看得到車身）', () => {
  const ray = new THREE.Raycaster();
  pairs.forEach(([g], type) => {
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
    const [l, w, h] = VEHICLE_SIZE[type];
    const y = h * (type === VEHICLE.sedan || type === VEHICLE.suv ? 0.3 : 0.45);
    // 機車的側面以座墊位置檢查（踏板處是空的）
    const z = type === VEHICLE.scooter ? -0.3 : 0.02;
    for (const [from, dir] of [[[0, y, l], [0, 0, -1]], [[0, y, -l], [0, 0, 1]], [[w * 2, y, z], [-1, 0, 0]], [[-w * 2, y, z], [1, 0, 0]], [[0, h * 2, 0], [0, -1, 0]]]) {
      ray.set(new THREE.Vector3(...from), new THREE.Vector3(...dir));
      const hit = ray.intersectObject(mesh)[0];
      const reach = dir[2] ? l * 0.75 : dir[0] ? w * 1.85 : h * 1.75;
      assert.ok(hit && hit.distance < reach, `車種 ${type} 方向 ${dir}：${hit?.distance}`);
    }
  });
});

test('車色：計程車為黃色，其餘依色票，數值在 0～1', () => {
  const c = new THREE.Color();
  vehicleColor(VEHICLE.sedan, TAXI, c);
  assert.ok(c.r > 0.6 && c.g > 0.25 && c.b < 0.05);
  for (let type = 0; type < VEHICLE_SIZE.length; type++) for (const hue of [0, 0.5, 0.999]) assert.ok(vehicleColor(type, hue, c).toArray().every((v) => v >= 0 && v <= 1));
});
