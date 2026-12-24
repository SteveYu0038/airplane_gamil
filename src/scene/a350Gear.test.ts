import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GEAR_DOOR_PHASE, gearSequence, strutDoorOpen } from './gearRig';

test('收放順序：艙門先開、起落架動作、艙門關閉；收起與放下後艙門都關閉', () => {
  assert.deepEqual(gearSequence(0), { gear: 0, door: 0 });
  assert.deepEqual(gearSequence(1), { gear: 1, door: 0 });
  const early = gearSequence(GEAR_DOOR_PHASE * 0.9);
  assert.equal(early.gear, 0, '艙門未全開前起落架不動');
  assert.ok(early.door > 0.9);
  const mid = gearSequence(0.5);
  assert.equal(mid.door, 1);
  assert.ok(Math.abs(mid.gear - 0.5) < 1e-9);
  const late = gearSequence(1 - GEAR_DOOR_PHASE * 0.5);
  assert.equal(late.gear, 1, '起落架到位後才關門');
  assert.ok(late.door > 0 && late.door < 1);
  // 單調：起落架放下程度隨 progress 遞增
  let prev = -1;
  for (let p = 0; p <= 1.0001; p += 0.01) {
    const g = gearSequence(p).gear;
    assert.ok(g >= prev - 1e-12);
    prev = g;
  }
});

test('支柱旁的艙門：起落架動作期間與放下後都打開，只有收起時關閉', () => {
  assert.equal(strutDoorOpen(0), 0);
  for (const p of [GEAR_DOOR_PHASE, 0.5, 1 - GEAR_DOOR_PHASE / 2, 1]) assert.equal(strutDoorOpen(p), 1);
  for (let p = 0; p <= 1; p += 0.01) {
    if (gearSequence(p).gear > 0) assert.equal(strutDoorOpen(p), 1, `progress ${p.toFixed(2)}`);
  }
});

type GltfNode = { name?: string; children?: number[]; extras?: Record<string, unknown> };

test('A350-1000 v04 起落架：前輪轉向座、14 個機輪（含半徑）、轉向架傾角、艙門與艙口', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as { nodes: GltfNode[] };
  const byName = new Map(json.nodes.map((n, i) => [n.name ?? '', { n, i }]));
  const get = (name: string) => {
    const e = byName.get(name);
    assert.ok(e, `缺少節點 ${name}`);
    return e;
  };
  const parentOf = (i: number) => json.nodes.findIndex((n) => n.children?.includes(i));

  const steer = get('SLX_A350_NoseGear_Steer_Pivot');
  assert.equal(typeof steer.n.extras?.steer_max_deg, 'number');
  assert.equal(json.nodes[parentOf(steer.i)].name, 'SLX_Gear_Nose_Pivot', '轉向座隨前起落架收放');

  const wheels = ['SLX_A350_NoseWheel_L', 'SLX_A350_NoseWheel_R'];
  for (const s of ['L', 'R']) for (const a of ['F', 'M', 'A']) for (const p of ['In', 'Out']) wheels.push(`SLX_A350_MainWheel_${a}_${p}_${s}`);
  assert.equal(wheels.length, 14);
  for (const w of wheels) {
    const axle = get(`${w}_Axle`);
    const r = axle.n.extras?.radius_m;
    assert.ok(typeof r === 'number' && r > 0.4 && r < 0.8, `${w} 半徑 ${r}`);
    assert.equal(parentOf(get(w).i), axle.i, `${w} 掛在 _Axle 下`);
  }
  for (const s of ['L', 'R']) {
    const bogie = get(`SLX_A350_MainGear_Bogie_${s}_Hinge`);
    assert.equal(typeof bogie.n.extras?.tilt_air_deg, 'number');
    assert.equal(json.nodes[parentOf(bogie.i)].name, `SLX_Gear_Main_${s}_Pivot`);
    assert.equal(json.nodes[parentOf(get(`SLX_A350_MainWheel_F_In_${s}_Axle`).i)].name, bogie.n.name);
  }
  for (const d of ['SLX_A350_NoseDoor_L', 'SLX_A350_NoseDoor_R', 'SLX_A350_MainDoor_L', 'SLX_A350_MainDoor_R']) {
    const h = get(`${d}_Hinge`);
    const deg = h.n.extras?.open_deg;
    assert.ok(typeof deg === 'number' && Math.abs(deg) >= 60 && Math.abs(deg) <= 95, `${d} open_deg ${deg}`);
    assert.ok(!json.nodes[parentOf(h.i)].name?.startsWith('SLX_Gear_'), '艙門掛在機身，不隨起落架轉動');
  }
  // v64：前輪艙後段艙門掛在機身，收輪時不再跟著支柱劃過蒙皮
  assert.ok(!byName.has('SLX_A350_NoseGear_Doors'));
  for (const s of ['L', 'R']) {
    const deg = (d: string) => get(`SLX_A350_${d}_${s}_Hinge`).n.extras?.open_deg;
    assert.equal(json.nodes[parentOf(get(`SLX_A350_NoseAftDoor_${s}_Hinge`).i)].name, 'STARLUX_A350_1000_Root');
    assert.equal(deg('NoseAftDoor'), deg('NoseDoor'), '前後段艙門開度相同');
  }
  for (const w of ['SLX_A350_NoseWell', 'SLX_A350_MainWell_L', 'SLX_A350_MainWell_R']) get(w);
  // 保留 v01 綁定：著陸燈材質與支柱艙門
  get('SLX_A350_NoseGear_Lights');
  get('SLX_A350_MainGear_Door_L');
});

test('A350-1000 v23 起落架：零件各為單一節點、輪框不再是鏡面鉻', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as {
    nodes: { name?: string; mesh?: number }[];
    meshes: { primitives: { material: number; indices: number }[] }[];
    materials: { name: string }[];
    accessors: { count: number }[];
  };
  const prims = (name: string) => {
    const node = json.nodes.find((n) => n.name === name);
    assert.ok(node?.mesh !== undefined, `缺少網格 ${name}`);
    return json.meshes[node.mesh].primitives;
  };
  const tris = (name: string) => prims(name).reduce((s, p) => s + json.accessors[p.indices].count / 3, 0);
  const mats = (name: string) => prims(name).map((p) => json.materials[p.material].name);
  for (const side of ['L', 'R']) {
    assert.ok(tris(`SLX_A350_Gear4_MainStrut_${side}`) > 2000, '主支柱含撐桿、扭力臂與管線');
    assert.ok(tris(`SLX_A350_MainGear_Bogie_${side}`) > 1500, '轉向架含阻尼器與煞車拉桿');
    // 艙門內外兩面
    assert.equal(tris(`SLX_A350_MainDoor_${side}`), 8 * 22 * 2 * 2 + (8 + 22) * 2 * 2);
  }
  for (const w of ['SLX_A350_NoseWheel_L', 'SLX_A350_MainWheel_F_Out_R']) {
    assert.ok(!mats(w).includes('M_SLX_ChromeLip'), `${w} 輪框材質`);
    assert.ok(mats(w).includes('M_SLX_GearStrut'));
  }
});

test('A350-1000 v63 輪艙：有深度的艙室，開口處的蒙皮拆成獨立蓋板', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as {
    nodes: { name?: string; mesh?: number; scale?: number[] }[];
    meshes: { primitives: { material: number; indices: number; attributes: Record<string, number> }[] }[];
    materials: { name: string }[];
    accessors: { count: number; min?: number[]; max?: number[]; normalized?: boolean; componentType: number }[];
  };
  const part = (name: string) => {
    const node = json.nodes.find((n) => n.name === name);
    assert.ok(node?.mesh !== undefined, `缺少網格 ${name}`);
    const prims = json.meshes[node.mesh].primitives;
    assert.equal(prims.length, 1, `${name} 為單一 primitive`);
    const pos = json.accessors[prims[0].attributes.POSITION];
    assert.ok(pos.min && pos.max, `${name} 有範圍`);
    // 位置經量化：正規化 16 位元整數要除以 32767，再乘節點縮放
    const unit = pos.normalized ? (pos.componentType === 5122 ? 1 / 32767 : 1 / 65535) : 1;
    return {
      material: json.materials[prims[0].material].name,
      attributes: prims[0].attributes,
      height: (pos.max[1] - pos.min[1]) * unit * (node.scale?.[1] ?? 1),
    };
  };
  for (const [well, hatch, skin] of [
    ['NoseWell', 'NoseHatch', 'Fuselage'],
    ['MainWell_L', 'MainHatch_L', 'Belly_Fairing'],
    ['MainWell_R', 'MainHatch_R', 'Belly_Fairing'],
  ]) {
    const bay = part(`SLX_A350_${well}`);
    assert.equal(bay.material, 'M_SLX_BayPaint');
    assert.ok(bay.attributes.COLOR_0 !== undefined, `${well} 的明暗用頂點色`);
    assert.ok(bay.height > 0.8, `${well} 深度 ${bay.height.toFixed(2)} m`);
    assert.equal(part(`SLX_A350_${hatch}`).material, part(`SLX_A350_${skin}`).material, `${hatch} 與蒙皮同材質`);
  }
});
