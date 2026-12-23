import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Gltf = {
  nodes: { name?: string; children?: number[]; mesh?: number }[];
  meshes: { primitives: { material: number; indices: number }[] }[];
  materials: { name: string }[];
  accessors: { count: number; }[];
};

const buf = readFileSync('public/models/airbus_a350_1000.glb');
const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
const index = (name: string) => {
  const i = json.nodes.findIndex((n) => n.name === name);
  assert.ok(i >= 0, `缺少節點 ${name}`);
  return i;
};
const primitives = (name: string) => json.meshes[json.nodes[index(name)].mesh as number].primitives;
const children = (name: string) => json.nodes[index(name)].children ?? [];

test('A350-1000 v20：艙門配件掛在機身群組，短艙細節掛在發動機樞軸（跟著機翼彎曲）', () => {
  const expected: [string, string, string][] = [
    ['SLX_Fuselage_Group', 'Door_Seams', 'M_SLX_SlotShade'],
    ['SLX_Fuselage_Group', 'Door_Fittings', 'M_SLX_Titanium'],
  ];
  for (const side of ['L', 'R']) {
    expected.push(
      [`SLX_Engine_${side}_Pivot`, `Engine6_CowlSeams_${side}`, 'M_SLX_SlotShade'],
      [`SLX_Engine_${side}_Pivot`, `Engine6_CowlFittings_${side}`, 'M_SLX_Titanium'],
      [`SLX_Engine_${side}_Pivot`, `Engine6_Strake_${side}`, 'M_SLX_PearlWhite'],
    );
  }
  for (const [parent, part, material] of expected) {
    const name = `SLX_A350_${part}`;
    assert.ok(children(parent).includes(index(name)), `${part} 掛在 ${parent} 下`);
    const p = primitives(name);
    assert.equal(p.length, 1, `${part} 為單一 primitive`);
    assert.equal(json.materials[p[0].material].name, material);
  }
});

test('A350-1000 v24：機身精簡後仍為單一 primitive，面數 4.8～6 萬（v20 為 67,968、v36 為 49,422）', () => {
  const p = primitives('SLX_A350_Fuselage');
  assert.equal(p.length, 1);
  const tris = json.accessors[p[0].indices].count / 3;
  assert.ok(tris > 48000 && tris < 60000, `機身 ${tris} 三角面`);
});

test('A350-1000 v24：放電刷併入操縱面與小翼，不增加 primitive', () => {
  for (const part of ['Aileron_L', 'Aileron_R', 'Elevator_L', 'Elevator_R', 'Winglet_L', 'Winglet_R', 'Rudder']) {
    assert.equal(primitives(`SLX_A350_${part}`).length, 1, part);
  }
});
