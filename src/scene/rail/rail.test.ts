// 鐵路（第六輪補修二十五）：軌道資料、列車路線與時刻、行駛路徑、電車線配置、車廂網格
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { KIND_STYLE, RAIL_BED, RoadKind, isRailway, parseRoadTile, type RoadLine, type RoadTile } from '../roads/roadTiles';
import type { LineSurface } from '../roads/trafficPlan';
import { MAST_STRIDE, RailObstacles, SPAN_STRIDE, mastStations, planRun } from './mastPlan';
import { CONTACT_Y, MASTS, createMastRibbon, createMastSolid } from './mastMesh';
import { LegPath, RailPath, type RailPoint } from './trainPath';
import { createCarGeometries, createPantographGeometry, noseLength } from './trainMeshes';
import { LIVERIES } from './trainMaterial';
import { TRAIN_SPECS, Timetable, parseTrains, serviceOf, type TrainType } from './trainSchedule';
import { hasPantograph } from './trainSystem';

const DIR = 'public/world/roads/v07';
const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8')) as { tiles: string[]; origin_x: number; origin_z: number; tile_size_m: number; unit_m: number };
const TYPES = Object.keys(TRAIN_SPECS) as TrainType[];
const cache = new Map<string, RoadTile>();
const tileOf = (key: string): RoadTile => {
  let t = cache.get(key);
  if (!t) {
    const [ix, iz] = key.split('_').map(Number);
    const m = manifest;
    t = parseRoadTile(new Uint8Array(readFileSync(`${DIR}/r_${key}.bin`)).buffer, m.origin_x + (ix + 0.5) * m.tile_size_m, m.origin_z + (iz + 0.5) * m.tile_size_m, m.unit_m);
    cache.set(key, t);
  }
  return t;
};
const routes = parseTrains(JSON.parse(readFileSync(`${DIR}/trains.json`, 'utf8')));
const flat: LineSurface = { height: () => 10, width: () => 5, hidden: () => false };
const line = (kind: number, pts: number[], bridge = false): RoadLine => ({ kind, bridge, pts: Float32Array.from(pts) });
const lengthOf = (p: ArrayLike<number>): number => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};

test('鐵路類別都有路基定義，雙線的兩條軌道都在路基內', () => {
  for (const [kind, bed] of Object.entries(RAIL_BED)) {
    assert.ok(isRailway(Number(kind)));
    const half = KIND_STYLE[Number(kind)].widthM / 2;
    assert.ok(bed.offset + bed.gauge + 1 < half, `類別 ${kind}`);
    // 兩列對開的列車不會互相碰撞
    if (bed.offset) assert.ok(bed.offset * 2 > 3.4 + 0.3, `類別 ${kind} 的軌道間距`);
  }
  assert.ok(!isRailway(RoadKind.river));
});

test('列車路線：每一段都對應到鐵路線，長度相符，側別與單雙線一致', () => {
  assert.ok(routes.length >= 40);
  assert.equal(routes.filter((r) => r.trains[0] === 'highSpeed').length, 2);
  let bad = 0;
  let legs = 0;
  for (const r of routes) {
    let at = 0;
    for (const leg of r.legs) {
      const ln = tileOf(leg.tile).lines[leg.line];
      assert.ok(ln && isRailway(ln.kind), `${leg.tile} 第 ${leg.line} 條不是鐵路`);
      assert.ok(leg.from >= at - 0.2);
      at = leg.from + leg.length;
      legs++;
      if (leg.skip + leg.length > lengthOf(ln.pts) + 2) bad++;
      assert.equal(leg.side !== 0, RAIL_BED[ln.kind].offset > 0, `${leg.tile} 第 ${leg.line} 條的側別`);
    }
    assert.ok(at <= r.length + 1);
    for (const s of r.stops) assert.ok(s >= 0 && s <= r.length);
  }
  assert.ok(bad / legs < 0.02, `長度不符 ${bad}／${legs}`);
});

test('列車路線：相接的兩段在節點處位置連續', () => {
  let joints = 0;
  let far = 0;
  for (const r of routes.slice(0, 12)) {
    let prev: RailPoint | null = null;
    let end = 0;
    for (const leg of r.legs) {
      const path = new LegPath(tileOf(leg.tile).lines[leg.line], leg, flat);
      if (prev && leg.from - end < 0.5) {
        const q = { x: 0, y: 0, z: 0 };
        path.read(leg.skip, q);
        joints++;
        if (Math.hypot(q.x - prev.x, q.z - prev.z) > 1.5) far++;
      }
      prev = { x: 0, y: 0, z: 0 };
      path.read(leg.skip + leg.length, prev);
      end = leg.from + leg.length;
    }
  }
  assert.ok(joints > 500);
  assert.ok(far / joints < 0.03, `不連續 ${far}／${joints}`);
});

test('時刻：只進不退、停靠站停得住、加減速不超過設定', () => {
  const spec = TRAIN_SPECS.commuter;
  const len = spec.cars * spec.pitch;
  const t = new Timetable(12000, [2000, 5000, 5600, 9000], spec, len);
  let [prev, v0] = [0, spec.speed];
  let still = 0;
  for (let i = 1; i * 0.5 < t.total; i++) {
    const s = t.at(i * 0.5);
    const v = (s - prev) / 0.5;
    assert.ok(v >= -1e-6 && v <= spec.speed + 1e-6);
    assert.ok(Math.abs(v - v0) <= spec.accel * 0.5 + 0.05, `第 ${i / 2} 秒的加速度`);
    if (v < 1e-6) still += 0.5;
    [prev, v0] = [s, v];
  }
  assert.ok(Math.abs(still - spec.dwell * 4) < 6);
  assert.ok(Math.abs(t.at(t.total) - (12000 + len)) < 1);
  // 停站時列車中央在車站
  const mid = Array.from({ length: Math.floor(t.total) }, (_, i) => t.at(i)).filter((s, i, a) => i > 0 && s === a[i - 1]);
  assert.ok(mid.some((s) => Math.abs(s - (2000 + len / 2)) < 0.01));
});

test('時刻：同一條軌道的班距大於列車長度', () => {
  for (const r of routes) {
    const spec = TRAIN_SPECS[r.trains[0]];
    const len = spec.cars * spec.pitch;
    const t = new Timetable(r.length, r.stops, spec, len);
    const { trains, headway } = serviceOf(t, spec);
    for (let k = 0; k < 40; k++) {
      const at = Array.from({ length: trains }, (_, n) => t.at((k * 37.3 + n * headway) % t.total)).sort((a, b) => a - b);
      for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] > len + 20, `間距 ${at[i] - at[i - 1]}`);
    }
  }
});

test('行駛路徑：雙線的左右兩側各離中心線 offset，反向時換邊', () => {
  const ln = line(RoadKind.railDouble, [0, 0, 200, 0]);
  const at = (back: boolean, side: -1 | 1): RailPoint => {
    const path = new RailPath([{ tile: 'x', line: 0, back, side, from: 0, length: 200, skip: 0 }]);
    path.paths[0] = new LegPath(ln, { back, side }, flat);
    const p = { x: 0, y: 0, z: 0 };
    assert.ok(path.at(50, p));
    return p;
  };
  const off = RAIL_BED[RoadKind.railDouble].offset;
  // 往 +X 行駛時右側為 +Z
  assert.ok(Math.abs(at(false, 1).z - off) < 1e-3 && Math.abs(at(false, 1).x - 50) < 1e-3);
  assert.ok(Math.abs(at(true, 1).z + off) < 1e-3 && Math.abs(at(true, 1).x - 150) < 1e-3);
  assert.equal(at(false, -1).y, 10);
});

test('電車線：桿距、彎道加密，桿子不在其他軌道與道路上', () => {
  const straight = mastStations([0, 0, 1000, 0]);
  assert.ok(straight.length > 18 && straight.length < 24);
  const bend = Array.from({ length: 41 }, (_, i) => [300 * Math.sin((i / 40) * Math.PI / 2), 300 * (1 - Math.cos((i / 40) * Math.PI / 2))]).flat();
  const st = mastStations(bend);
  const widest = Math.max(...st.slice(1).map((s, i) => s - st[i]));
  assert.ok(widest < 40, `彎道桿距 ${widest}`);

  const lines = [line(RoadKind.railDouble, [0, 0, 480, 0]), line(RoadKind.railWired, [0, 6.4, 480, 6.4]), line(RoadKind.primary, [240, -200, 240, 200])];
  const obs = new RailObstacles(lines);
  assert.ok(obs.step(() => false));
  const run = planRun(lines[0], 0, flat, obs, [true, true]);
  const { masts } = run;
  assert.ok(masts.length / MAST_STRIDE >= 8);
  for (let i = 0; i < masts.length; i += MAST_STRIDE) {
    assert.ok(Math.abs(masts[i + 2] - 6.4) >= 2.1, '桿子在鄰軌上');
    assert.ok(Math.abs(masts[i] - 240) > KIND_STYLE[RoadKind.primary].widthM / 2, '桿子在道路上');
    // 懸臂伸向軌道：桿子的 −X 方向 reach 公尺處為軌道中心
    const [dx, dz] = [masts[i + 3], masts[i + 4]];
    const reach = MASTS[masts[i + 5]].reach;
    assert.ok(Math.abs(Math.abs(masts[i + 2] - -dx * reach) - 2) < 0.01 && Math.abs(dz) < 1e-6);
  }
  // 兩條軌道各有接觸線，且首尾相接
  const contact = [];
  for (let i = 0; i < run.wires.length; i += SPAN_STRIDE) if (run.wires[i + 1] === 10 + CONTACT_Y) contact.push(run.wires.slice(i, i + 6));
  assert.ok(new Set(contact.map((c) => Math.sign(c[2]))).size === 2);
  assert.ok(Math.max(...contact.map((c) => c[3])) >= 479.9);
  // 隧道內不設電車線
  const tunnel = planRun(lines[0], 0, { ...flat, hidden: () => true }, obs, [true, true]);
  assert.equal(tunnel.masts.length + tunnel.wires.length + tunnel.droppers.length, 0);
});

test('電車線：全台灣的桿子都不在任何軌道的淨空內（抽查）', () => {
  let count = 0;
  for (const key of ['3_12', '4_8', '2_13']) {
    if (!existsSync(`${DIR}/r_${key}.bin`)) continue;
    const { lines } = tileOf(key);
    const obs = new RailObstacles(lines);
    obs.step(() => false);
    lines.forEach((ln, id) => {
      if (!RAIL_BED[ln.kind]?.wired) return;
      const { masts } = planRun(ln, id, flat, obs, [true, true]);
      for (let i = 0; i < masts.length; i += MAST_STRIDE) {
        count++;
        assert.ok(!obs.blocked(masts[i], masts[i + 2], id, ln.bridge));
      }
    });
  }
  assert.ok(count > 100, `桿數 ${count}`);
});

test('車廂網格：尺寸在規格內、法線有效、遠景面數少', () => {
  for (const type of TYPES) {
    const spec = TRAIN_SPECS[type];
    const [end, mid] = createCarGeometries(type);
    for (const [i, g] of [...end, ...mid].entries()) {
      g.computeBoundingBox();
      const b = g.boundingBox!;
      assert.ok(b.max.x - b.min.x <= spec.width + 0.05, `${type} 寬度`);
      assert.ok(b.min.y >= -0.02 && b.max.y <= spec.height + 0.4, `${type} 高度 ${b.max.y}`);
      assert.ok(b.max.z <= spec.pitch / 2 + 0.05 && b.min.z >= -spec.pitch / 2 - 0.05, `${type} 長度`);
      const n = g.getAttribute('normal');
      for (let k = 0; k < n.count; k++) assert.ok(Math.abs(Math.hypot(n.getX(k), n.getY(k), n.getZ(k)) - 1) < 1e-3);
      const tris = g.index!.count / 3;
      assert.ok(i % 2 === 0 ? tris < 2200 : tris < 160, `${type} ${i} 面數 ${tris}`);
    }
    assert.ok(noseLength(type) < spec.pitch / 2);
    assert.ok(LIVERIES[type].win[1] < spec.height);
    // 側面朝外：+X 側的法線 x 為正
    const side = mid[0].getAttribute('normal');
    const p = mid[0].getAttribute('position');
    const part = mid[0].getAttribute('aPart');
    for (let k = 0; k < p.count; k++) if (part.getX(k) === 0 && p.getX(k) > spec.width * 0.49) assert.ok(side.getX(k) > 0.5);
  }
  assert.ok(createPantographGeometry().index!.count / 3 < 200);
  assert.equal(TYPES.filter((t) => Array.from({ length: TRAIN_SPECS[t].cars }, (_, i) => hasPantograph(t, i, TRAIN_SPECS[t].cars)).some(Boolean)).length, 4);
});

test('電車線桿網格：高度與懸臂長度', () => {
  for (const spec of MASTS) {
    const g = createMastSolid(spec);
    g.computeBoundingBox();
    const b = g.boundingBox as THREE.Box3;
    assert.ok(b.max.y > 7 && b.max.y < 8 && b.min.y < -1);
    assert.ok(b.min.x < -spec.reach && b.min.x > -spec.reach - 1);
    assert.ok(g.index!.count / 3 < 700);
    assert.ok(createMastRibbon(spec).index!.count / 3 < 40);
  }
});
