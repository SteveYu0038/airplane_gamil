// 高塔、纜車、雲霄飛車與摩天輪（第六輪補修三十一）：資料、路線幾何、運行與網格
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { isAirfieldGround, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { createYardSink, type YardSink } from '../harbor/yardMesh';
import { WIRE_STRIDE } from '../power/powerLines';
import { TRAIN, coasterCar, gondolaCabin, jigCabin, wheelCabin, wheelRotor, wheelSpokes } from './rideMesh';
import { RideSystem, wireSets } from './rideSystem';
import { CRUISE_MPS, CoasterLine, RopeLine, Timetable, cabinSpeed, type PathPoint } from './ropeway';
import { ROPE_GAUGE_M, TowerFlag, TowerKind, guyAnchors, parseTowers, type TowerItem } from './towerData';
import { createTowerMaterial } from './towerMaterial';
import { emitTower } from './towerMesh';
import { OPEN_PART, TowerPart } from './towerParts';
import { TowersSystem, isFarTower, towerLamps } from './towerSystem';

const set = parseTowers(JSON.parse(readFileSync('public/world/towers_v01.json', 'utf8')));
const count = (kind: number) => set.items.filter((it) => it.kind === kind).length;
const P0: PathPoint = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
const mesh = (it: TowerItem): YardSink => {
  const s = createYardSink();
  emitTower(s, it, it.x, it.z);
  return s;
};

test('資料：各類數量、尺寸範圍，且不在機場範圍內', () => {
  setWorldDataForTesting(loadWorldFixture());
  assert.ok(count(TowerKind.lattice) > 180 && count(TowerKind.water) > 170 && count(TowerKind.silo) > 100 && count(TowerKind.radar) >= 8);
  assert.deepEqual([set.ropes.length, set.wheels.length], [5, 4]);
  assert.ok(set.coasters.length >= 3);
  for (const it of set.items) {
    assert.ok([it.x, it.z, it.y, it.w, it.d, it.h, it.angle].every(Number.isFinite));
    assert.ok(it.h > 1 && it.h < 140 && it.y > 0.3, `${it.kind} 高 ${it.h} 地面 ${it.y}`);
    if (!(it.flags & TowerFlag.roof)) assert.ok(!isAirfieldGround(it.x, it.z), `${it.kind} 在機場範圍內 ${it.x},${it.z}`);
  }
  for (const it of set.items.filter((q) => q.kind === TowerKind.guyed)) assert.equal(guyAnchors(it).length, 3);
});

test('纜車路線：去程與回程連續、鋼索在塔柱處等高、離地至少 4.5 公尺', () => {
  for (const rope of set.ropes) {
    const line = new RopeLine(rope);
    let last: PathPoint | null = null;
    const step = line.loop / Math.ceil(line.loop / 0.5);
    for (let s = 0; s <= line.loop - step / 2; s += step) {
      const p = line.point(s, { ...P0 });
      if (last) assert.ok(Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) < step * 1.9 + 0.1, `路線不連續 ${s.toFixed(1)}`);
      assert.ok(Math.abs(Math.hypot(p.dx, p.dz) - 1) < 1e-6);
      last = p;
    }
    const first = line.point(0, { ...P0 });
    assert.ok(Math.hypot(first.x - last!.x, first.z - last!.z) < 1.2, '循環沒有接上');
    rope.nodes.forEach((n, i) => {
      const [x, y, z] = line.hang(i, 1);
      assert.ok(Math.abs(y - n.y - n.h) < 1e-6 && Math.abs(Math.hypot(x - n.x, z - n.z) - ROPE_GAUGE_M / 2) < 1e-6);
      assert.ok(n.h > 4.5);
    });
  }
});

test('車廂在站內放慢，路線上為巡航速度；間隔不會重疊', () => {
  const line = new RopeLine(set.ropes.reduce((a, b) => (a.nodes.length > b.nodes.length ? a : b)));
  const v = cabinSpeed(line);
  assert.ok(v(0) < 1 && Math.abs(v(line.length * 0.07) - CRUISE_MPS) < 0.5);
  const time = new Timetable(line.loop, v);
  assert.ok(Math.abs(time.where(time.duration * 0.999999) - line.loop) < 1);
  assert.ok(Math.abs(time.where(time.duration + 5) - time.where(5)) < 1e-6);
  // 同一側相鄰車廂的距離大於車廂長度
  for (let t = 0; t < 200; t += 3) assert.ok(time.where(t + 10) - time.where(t) > 2.5 || time.where(t + 10) < time.where(t));
});

test('雲霄飛車：上方與軌道垂直、彎道往內傾斜，一圈的時間與速度合理', () => {
  for (const path of set.coasters) {
    const line = new CoasterLine(path);
    for (const q of line.frames) {
      const dot = q.t[0] * q.up[0] + q.t[1] * q.up[1] + q.t[2] * q.up[2];
      assert.ok(Math.abs(dot) < 0.02 && Math.abs(Math.hypot(...q.up) - 1) < 0.02 && q.up[1] > 0.15, `${dot} ${q.up}`);
    }
    // 往彎道內側傾斜：上方的水平分量與轉向同側
    const n = line.frames.length;
    let good = 0;
    let bent = 0;
    line.frames.forEach((q, i) => {
      const [a, b] = [line.frames[(i + n - 3) % n], line.frames[(i + 3) % n]];
      const turn = a.t[0] * b.t[2] - a.t[2] * b.t[0];
      const lean = q.t[0] * q.up[2] - q.t[2] * q.up[0];
      if (Math.abs(turn) < 0.25 || Math.abs(lean) < 0.1) return;
      bent++;
      if (turn * lean > 0) good++;
    });
    assert.ok(bent === 0 || good / bent > 0.9, `內傾 ${good}/${bent}`);
    const time = line.timetable();
    assert.ok(time.duration > 40 && time.duration < 240, `一圈 ${time.duration} 秒`);
    for (let t = 0; t < time.duration - 0.5; t += 0.5) assert.ok(time.where(t + 0.5) - time.where(t) < 14);
  }
});

test('網格：每種設施都有面、部位有效、法線為單位長度，不低於基礎', () => {
  const seen = new Set<number>();
  const parts = new Set<number>(Object.values(TowerPart));
  for (const it of set.items) {
    // 同一類只檢查前幾座，遊樂設施全部檢查
    const n = set.items.filter((q) => q.kind === it.kind).indexOf(it);
    if (it.kind < TowerKind.pylon && n > 14) continue;
    seen.add(it.kind);
    const s = mesh(it);
    assert.ok(s.index.length > 60, `${it.kind} 沒有網格`);
    assert.ok(s.pos.every(Number.isFinite) && s.normal.every(Number.isFinite), `${it.kind} 有無效的座標`);
    assert.ok(Math.max(...[...s.index, ...s.fine]) < s.pos.length / 3);
    for (let i = 0; i < s.info.length; i += 4) assert.ok(parts.has(s.info[i]), `部位 ${s.info[i]}`);
    for (let i = 0; i < s.normal.length; i += 3) assert.ok(Math.abs(Math.hypot(s.normal[i], s.normal[i + 1], s.normal[i + 2]) - 1) < 0.02, `${it.kind} 法線`);
    assert.ok(s.index.length / 3 < 26000, `${it.kind} 面數 ${s.index.length / 3}`);
  }
  assert.equal(seen.size, 12);
});

test('實體部位的面朝外：法線與三角形方向一致', () => {
  const sinks = [...[...new Set(set.items.map((it) => it.kind))].map((k) => mesh(set.items.find((it) => it.kind === k)!)), gondolaCabin(), jigCabin(), wheelCabin(), coasterCar(), wheelRotor(set.wheels[0])];
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const [k, s] of sinks.entries()) {
    let bad = 0;
    for (let i = 0; i < s.index.length; i += 3) {
      const t = [0, 1, 2].map((j) => s.index[i + j]);
      if (s.info[t[0] * 4] >= OPEN_PART) continue;
      [a, b, c].forEach((v, j) => v.fromArray(s.pos, t[j] * 3));
      b.sub(a);
      c.sub(a);
      b.cross(c);
      if (b.length() < 1e-5) continue;
      if (b.dot(a.fromArray(s.normal, t[0] * 3)) < 0) bad++;
    }
    assert.ok(bad <= s.index.length / 3 * 0.005, `第 ${k} 種有 ${bad} 個面朝內（共 ${s.index.length / 3}）`);
  }
});

test('摩天輪：車廂數與輪緣節點相符，最低的車廂高於月台', () => {
  for (const w of set.wheels) {
    assert.equal(wheelSpokes(w).length, w.n * 2);
    const base = mesh(set.items.find((it) => it.wheel === w)!);
    const decks = base.pos.filter((_, i) => i % 3 === 1).filter((_, i) => base.info[i * 4] === TowerPart.deck);
    const lowest = w.hub - w.r - 3.3;
    assert.ok(decks.length > 0 && Math.max(...decks) < lowest && Math.max(...decks) > lowest - 1, `月台 ${Math.max(...decks)} 車廂 ${lowest}`);
    assert.ok(w.hub - w.r > w.y + 6);
  }
});

test('鋼索：每座拉索塔九條、纜車每跨兩條，座標有效', () => {
  const sets = wireSets(set);
  const total = sets.reduce((n, s) => n + s.data.length / WIRE_STRIDE, 0);
  assert.equal(total, count(TowerKind.guyed) * 9 + set.ropes.reduce((n, r) => n + (r.nodes.length - 1) * 2, 0));
  for (const s of sets) assert.ok(s.data.every(Number.isFinite) && s.r < 600);
});

test('夜間燈光：高塔有障礙燈、車站有照明；顯示距離分級', () => {
  const tall = set.items.find((it) => it.kind === TowerKind.lattice && it.h > 60)!;
  assert.deepEqual(towerLamps(tall).map((p) => p.mode), [1, 0]);
  assert.equal(towerLamps(set.items.find((it) => it.kind === TowerKind.halt)!).length, 3);
  assert.equal(towerLamps(set.items.find((it) => it.kind === TowerKind.water)!).length, 0);
  assert.ok(isFarTower(tall) && set.items.some((it) => !isFarTower(it)));
});

test('系統：分塊載入後避讓塔腳與纜車下方，車廂與轉盤會移動', async () => {
  const sys = new TowersSystem(async () => set);
  sys.apply({ farM: 6000, smallM: 2500 });
  const line = set.ropes.find((r) => r.nodes.length > 20)!;
  const [a, b] = [line.nodes[4], line.nodes[5]];
  const [x, z] = [(a.x + b.x) / 2, (a.z + b.z) / 2];
  await sys.ensure(x - 100, z - 100, x + 100, z + 100);
  assert.ok(sys.covers(x, z) && !sys.covers(x + 400, z + 900));
  assert.ok(sys.occupancy(x - 50, z - 50, x + 50, z + 50)!.length > 0);
  // 摩天輪正下方不留樓房
  for (const w of set.wheels) {
    await sys.ensure(w.x - 60, w.z - 60, w.x + 60, w.z + 60);
    for (const k of [-0.75, 0.75]) assert.ok(sys.covers(w.x + Math.cos(w.a) * w.r * k, w.z + Math.sin(w.a) * w.r * k));
  }

  const rides = new RideSystem();
  rides.apply(6000);
  rides.setRoutes(set);
  const cam = new THREE.Vector3(x, 100, z);
  rides.update(cam, 0);
  const stats = rides.getStats();
  assert.ok(stats.cabins > 200 && stats.moving >= 1 && stats.wires > 40, JSON.stringify(stats));
  const m = rides.group.children.find((o) => o.name === 'RideGondolas' && o.visible) as THREE.InstancedMesh;
  const [p, q] = [new THREE.Matrix4(), new THREE.Matrix4()];
  m.getMatrixAt(3, p);
  rides.update(cam, 4);
  m.getMatrixAt(3, q);
  const moved = new THREE.Vector3().setFromMatrixPosition(p).distanceTo(new THREE.Vector3().setFromMatrixPosition(q));
  assert.ok(moved > 1 && moved < CRUISE_MPS * 4 * 1.3, `移動 ${moved}`);
  // 雲霄飛車的車廂間距固定
  const it = set.items.find((k) => k.kind === TowerKind.coaster)!;
  rides.update(new THREE.Vector3(it.x, 50, it.z), 70);
  const train = rides.group.children.find((o) => o.name === 'RideCoaster' && o.visible) as THREE.InstancedMesh;
  assert.equal(train.count, TRAIN.cars);
  for (let i = 1; i < TRAIN.cars; i++) {
    train.getMatrixAt(i - 1, p);
    train.getMatrixAt(i, q);
    const d = new THREE.Vector3().setFromMatrixPosition(p).distanceTo(new THREE.Vector3().setFromMatrixPosition(q));
    assert.ok(d > TRAIN.pitch * 0.8 && d < TRAIN.pitch * 1.05, `車廂間距 ${d}`);
  }
  rides.dispose();
  sys.dispose();
});

test('材質：每種部位在著色器中都有對應的分支', () => {
  const mat = createTowerMaterial();
  const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <emissivemap_fragment>' };
  mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  // lamp、fence 為各段的最後一個分支
  for (const [name, code] of Object.entries(TowerPart)) if (name !== 'lamp' && name !== 'fence') assert.ok(shader.fragmentShader.includes(`part > ${(code - 0.5).toFixed(1)}`), `${name} 沒有外觀`);
  mat.dispose();
});
