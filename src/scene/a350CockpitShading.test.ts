import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Gltf = {
  nodes: { name?: string; mesh?: number }[];
  meshes: { primitives: { material: number; indices: number; attributes: Record<string, number> }[] }[];
  materials: { name: string; doubleSided?: boolean }[];
  accessors: { count: number }[];
};

const buf = readFileSync('public/models/airbus_a350_1000.glb');
const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
const PREFIX = 'SLX_A350_Cockpit_';
const primitives = (part: string) => {
  const node = json.nodes.find((n) => n.name === PREFIX + part);
  assert.ok(node?.mesh !== undefined, `缺少座艙零件 ${part}`);
  return json.meshes[node.mesh].primitives;
};

test('A350-1000 v25：座艙固定零件有環境遮蔽頂點色，螢幕、風擋與會轉動的桿件沒有', () => {
  for (const part of ['Shell', 'Floor_Walls', 'MainPanel', 'Glareshield', 'Pedestal', 'SideConsoles', 'Seat_L', 'Seat_R']) {
    for (const p of primitives(part)) assert.ok(p.attributes.COLOR_0 !== undefined, `${part} 缺頂點色`);
  }
  for (const part of ['PFD_L', 'EWD', 'SD', 'OIS_R', 'Windshield', 'ThrustLever_L', 'Sidestick_L', 'RudderPedals']) {
    for (const p of primitives(part)) assert.equal(p.attributes.COLOR_0, undefined, `${part} 不應有頂點色`);
  }
});

test('A350-1000 v25：大面細分後面數仍受控，且不增加 primitive', () => {
  const tris = (part: string) => primitives(part).reduce((sum, p) => sum + json.accessors[p.indices].count / 3, 0);
  assert.ok(tris('Floor_Walls') > 10_000 && tris('Floor_Walls') < 25_000, `地板與隔艙壁 ${tris('Floor_Walls')}`);
  assert.ok(tris('Glareshield') < 7_500, `遮光罩 ${tris('Glareshield')}`);
  for (const part of ['Shell', 'Floor_Walls', 'MainPanel', 'Glareshield', 'Pedestal']) {
    assert.equal(primitives(part).length, 1, `${part} 為單一 primitive`);
  }
});
