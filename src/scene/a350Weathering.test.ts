import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Gltf = {
  nodes: { name?: string; mesh?: number }[];
  meshes: { primitives: { attributes: Record<string, number>; material: number }[] }[];
  materials: { name: string }[];
  images: unknown[];
};

test('A350-1000 使用痕跡以頂點色呈現，起落架艙門與機腹同材質（v29）', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const prims = (name: string) => {
    const mesh = json.nodes.find((n) => n.name === name)?.mesh;
    assert.ok(mesh !== undefined, `缺少節點 ${name}`);
    return json.meshes[mesh].primitives;
  };
  const materials = (name: string) => prims(name).map((p) => json.materials[p.material].name);

  for (const side of ['L', 'R']) {
    for (const part of ['Engine6_Cowl', 'Engine6_Sleeve', 'Engine6_Core', 'Engine6_Pylon', 'MainDoor']) {
      for (const p of prims(`SLX_A350_${part}_${side}`)) assert.ok(p.attributes.COLOR_0 !== undefined, `${part}_${side} 有頂點色`);
    }
    for (const door of ['MainDoor', 'NoseDoor']) {
      const names = materials(`SLX_A350_${door}_${side}`);
      assert.ok(names.includes('M_SLX_EarthGold'), `${door}_${side} 外側與機腹同材質`);
      assert.ok(!names.includes('M_SLX_PearlWhite'), `${door}_${side} 不再是白色`);
    }
  }
  assert.ok(prims('SLX_A350_Belly_Fairing').every((p) => p.attributes.COLOR_0 !== undefined));
  // 貼圖顯示記憶體已達 89%，使用痕跡不得以新貼圖實作
  assert.equal(json.images.length, 16);
});
