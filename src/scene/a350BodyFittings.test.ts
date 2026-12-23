import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Gltf = {
  nodes: { name?: string; children?: number[]; mesh?: number }[];
  meshes: { primitives: { material: number }[] }[];
  materials: { name: string }[];
};

test('A350-1000 v18 機身附件：新舊零件掛在機身群組下、各為單一材質', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const get = (name: string) => {
    const i = json.nodes.findIndex((n) => n.name === name);
    assert.ok(i >= 0, `缺少節點 ${name}`);
    return { i, n: json.nodes[i] };
  };
  const prim = (name: string) => {
    const p = json.meshes[get(name).n.mesh as number].primitives;
    assert.equal(p.length, 1, `${name} 為單一 primitive`);
    return p[0];
  };
  const group = get('SLX_Fuselage_Group').n.children ?? [];
  for (const [part, material] of [
    ['Belly_Panels', 'M_SLX_SlotShade'],
    ['Belly_Fittings', 'M_SLX_Titanium'],
    ['Wipers', 'M_SLX_RubberTire'],
    ['Belly_Fairing', 'M_SLX_EarthGold'],
    ['Antennas_SATCOM', 'M_SLX_PearlWhite'],
  ]) {
    const name = `SLX_A350_${part}`;
    assert.ok(group.includes(get(name).i), `${part} 掛在機身群組下`);
    assert.equal(json.materials[prim(name).material].name, material);
  }
});
