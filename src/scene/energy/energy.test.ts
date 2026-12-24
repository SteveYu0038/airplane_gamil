import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnergy, type SolarField } from './energyData';
import { EnergySites, TURBINE_PAD_M, insideField } from './energySite';
import { spinRatio, turnToward, yawFacing } from './turbineMotion';
import { BLOCK_M, FLOATING_LAYOUT, GROUND_LAYOUT, LANE_M, buildFieldGeometry, rowAxes, stationSites } from './solarMesh';
import { TURBINE_CLASSES, createNacelleGeometry, createRotorGeometry, createTowerGeometry, turbineScale } from './turbineMesh';

const file = readFileSync(new URL('../../../public/world/energy_v01.bin', import.meta.url));
const set = parseEnergy(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);

const area = (r: ArrayLike<number>): number => {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
};
/** 200 × 160 m 的場地 */
const square = (floating = false, bearing = 0): SolarField => ({ x: 1000, z: 2000, level: NaN, bearing, floating, rings: [Float32Array.from([-100, -80, 100, -80, 100, 80, -100, 80])] });

test('光電場資料：數量、環與水位的範圍', () => {
  assert.ok(set.fields.length > 700 && set.turbines.length > 350, `${set.fields.length} 塊、${set.turbines.length} 座`);
  for (const f of set.fields) {
    assert.ok(f.rings.length >= 1 && f.rings.every((r) => r.length >= 6));
    assert.ok(Math.abs(f.bearing) <= Math.PI / 2 + 0.01);
    assert.ok(Number.isNaN(f.level) || f.floating);
  }
  assert.ok(set.turbines.every((t) => t.kind < TURBINE_CLASSES.length));
  // 風機彼此不重疊
  const seen = new Set(set.turbines.map((t) => `${Math.round(t.x / 5)}_${Math.round(t.z / 5)}`));
  assert.equal(seen.size, set.turbines.length);
});

test('光電場網格：頂面朝上、側面朝外、頂面積等於場地面積', () => {
  for (const f of [square(), square(false, 0.4), ...set.fields.slice(0, 60)]) {
    const g = buildFieldGeometry([f], f.x, f.z, () => 5).panels;
    const p = g.getAttribute('position');
    const idx = g.index!;
    const floor = (Number.isNaN(f.level) ? 5 : f.level) - 0.4;
    let top = 0;
    let volume = 0;
    for (let i = 0; i < idx.count; i += 3) {
      const v = [0, 1, 2].map((k) => [p.getX(idx.getX(i + k)), p.getY(idx.getX(i + k)), p.getZ(idx.getX(i + k))]);
      const [e, q] = [v[1].map((n, k) => n - v[0][k]), v[2].map((n, k) => n - v[0][k])];
      const n = [e[1] * q[2] - e[2] * q[1], e[2] * q[0] - e[0] * q[2], e[0] * q[1] - e[1] * q[0]];
      assert.ok(n[1] >= -0.05, '沒有朝下的面');
      top += n[1] / 2;
      // 缺底面的封閉體：以底面高度為參考，各面朝外時總和為正的體積
      volume += (n[0] * v[0][0] + n[1] * (v[0][1] - floor) + n[2] * v[0][2]) / 6;
    }
    const a = f.rings.reduce((s, r, i) => s + (i ? -1 : 1) * Math.abs(area(r)), 0);
    assert.ok(Math.abs(top / a - 1) < 0.02, `${top} ≠ ${a}`);
    const h = (f.floating ? FLOATING_LAYOUT : GROUND_LAYOUT).high + 0.06 + 0.4;
    assert.ok(Math.abs(volume / (a * h) - 1) < 0.03, `體積 ${volume}／${a * h}`);
  }
});

test('光電場網格：貼地起伏；有水位的水面為水平、海面不低於海平面', () => {
  const slope = (x: number) => (x - 1000) * 0.1 + 20;
  const heights = (level: number, ground = slope) => {
    const g = buildFieldGeometry([{ ...square(true), level }], 0, 0, ground).panels;
    const [p, field] = [g.getAttribute('position'), g.getAttribute('aField')];
    const y = Array.from({ length: p.count }, (_, i) => p.getY(i) - field.getZ(i));
    return [Math.min(...y), Math.max(...y)];
  };
  const [low, high] = heights(NaN);
  assert.ok(Math.abs(high - low - 20) < 0.01);
  assert.ok(heights(33).every((v) => Math.abs(v - 33) < 1e-4));
  assert.ok(heights(NaN, () => -6)[0] > 0);
});

test('光電場網格：多塊合併後三角面為各塊之和，位置以格子中心為原點', () => {
  const two = set.fields.slice(0, 2);
  const [ox, oz] = [two[0].x + 100, two[0].z - 50];
  const all = buildFieldGeometry(two, ox, oz, () => 5).panels;
  const each = two.map((f) => buildFieldGeometry([f], f.x, f.z, () => 5).panels);
  assert.equal(all.index!.count, each[0].index!.count + each[1].index!.count);
  const [a, b] = [all.getAttribute('position'), each[1].getAttribute('position')];
  const first = each[0].getAttribute('position').count;
  assert.ok(Math.abs(a.getX(first) + ox - (b.getX(0) + two[1].x)) < 0.01 && Math.abs(a.getZ(first) + oz - (b.getZ(0) + two[1].z)) < 0.01);
});

test('變流器：放在維修通道上、位於場地內', () => {
  const f = set.fields.reduce((a, b) => (Math.abs(area(a.rings[0])) > Math.abs(area(b.rings[0])) ? a : b));
  const sites = stationSites(f);
  assert.ok(sites.length > 5, `${sites.length} 座`);
  const { t } = rowAxes(f.bearing);
  for (const p of sites) {
    assert.ok(insideField(f, p.x, p.z));
    const m = (((p.x * t[0] + p.z * t[1]) % BLOCK_M) + BLOCK_M) % BLOCK_M;
    assert.ok(m > BLOCK_M - LANE_M, `通道內 ${m}`);
  }
  assert.equal(stationSites(square(false)).length > 0, true);
});

test('避讓：場地與風機基座內不蓋房屋、不種樹，範圍外不受影響', () => {
  const s = new EnergySites({ fields: [square(false, 0)], turbines: [{ x: 3000, z: 2000, kind: 1 }] });
  assert.ok(s.covers(1000, 2000) && s.covers(1090, 2070));
  assert.ok(!s.covers(1120, 2000) && !s.covers(1000, 2100));
  assert.ok(s.covers(3000, 2000) && !s.covers(3000 + TURBINE_PAD_M + 1, 2000));
  const rects = s.rects(800, 1800, 1200, 2200);
  const total = rects.reduce((n, r) => n + r.hw * r.hd * 4, 0);
  assert.ok(Math.abs(total / (200 * 160) - 1) < 0.1, `${total}`);
  assert.equal(s.rects(5000, 5000, 5400, 5400).length, 0);
});

test('風機造型：尺寸符合分級、法線朝外、遠景版較精簡', () => {
  for (const make of [createTowerGeometry, createNacelleGeometry, createRotorGeometry]) {
    const [near, far] = [make(true), make(false)];
    assert.ok(far.index!.count * 3 < near.index!.count);
    for (const g of [near, far]) {
      const [p, n, c] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('aCore')];
      let out = 0;
      let all = 0;
      for (let i = 0; i < p.count; i++) {
        const d = [p.getX(i) - c.getX(i), p.getY(i) - c.getY(i), p.getZ(i) - c.getZ(i)];
        if (Math.hypot(...d) < 0.05) continue;
        all++;
        if (d[0] * n.getX(i) + d[1] * n.getY(i) + d[2] * n.getZ(i) > -1e-3) out++;
      }
      assert.ok(out / all > 0.93, `${make.name} 朝外 ${out}／${all}`);
    }
  }
  const rotor = createRotorGeometry(true);
  rotor.computeBoundingSphere();
  const p = rotor.getAttribute('position');
  const r = Math.max(...Array.from({ length: p.count }, (_, i) => Math.hypot(p.getX(i), p.getY(i))));
  TURBINE_CLASSES.forEach((c, k) => assert.ok(Math.abs(r * turbineScale(k).head * 2 - c.rotor) < 1, `${k}`));
  // 葉尖離地
  TURBINE_CLASSES.forEach((c) => assert.ok(c.hub - c.rotor / 2 > 15));
});

test('風機轉速：低於切入、高於切出時停止', () => {
  assert.equal(spinRatio(3), 0);
  assert.equal(spinRatio(60), 0);
  assert.ok(spinRatio(10) > 0.5 && spinRatio(10) < spinRatio(20));
  assert.equal(spinRatio(30), 1);
});

test('風機機艙：轉子朝向來風，並沿較近的方向緩慢轉向', () => {
  for (const from of [0, 30, 90, 225]) {
    // 轉子朝 −Z；繞 Y 軸轉 yaw 後的水平方向
    const yaw = yawFacing(from);
    const [x, z] = [-Math.sin(yaw), -Math.cos(yaw)];
    const a = (from * Math.PI) / 180;
    assert.ok(Math.hypot(x - Math.sin(a), z + Math.cos(a)) < 1e-9, `來向 ${from}`);
  }
  assert.ok(Math.abs(turnToward(0, 1, 0.1) - 0.1) < 1e-9);
  assert.ok(turnToward(yawFacing(350), yawFacing(10), 0.1) < yawFacing(350) + 2 * Math.PI, '跨越正北時走近的一側');
  assert.equal(turnToward(0.5, 0.55, 0.1), 0.55);
});
