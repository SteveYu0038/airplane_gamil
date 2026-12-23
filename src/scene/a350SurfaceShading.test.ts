import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Gltf = {
  nodes: { name?: string; children?: number[]; mesh?: number; rotation?: number[]; translation?: number[] }[];
  meshes: { primitives: { attributes: Record<string, number>; material: number }[] }[];
  materials: { name: string; extensions?: { KHR_materials_clearcoat?: { clearcoatFactor?: number } } }[];
};

test('A350-1000 v17 翼面：固定翼面開槽以頂點色壓暗，方向舵側壁隨舵面轉動且不反光', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const get = (name: string) => {
    const i = json.nodes.findIndex((n) => n.name === name);
    assert.ok(i >= 0, `缺少節點 ${name}`);
    return { i, n: json.nodes[i] };
  };
  const prims = (name: string) => json.meshes[get(name).n.mesh as number].primitives;

  for (const part of ['Wing', 'Aileron', 'Horizontal_Tail', 'Elevator']) {
    for (const side of ['L', 'R']) {
      const p = prims(`SLX_A350_${part}_${side}`);
      // 執行期以節點名稱取單一網格（機翼彎曲、操縱面綁定），多個 primitive 會變成群組
      assert.equal(p.length, 1, `${part}_${side} 維持單一 primitive`);
      assert.ok(p[0].attributes.COLOR_0 !== undefined, `${part}_${side} 有開槽頂點色`);
    }
  }
  for (const part of ['Vertical_Tail', 'Rudder']) {
    const slot = get(`SLX_A350_${part}_Slot`);
    assert.ok(get(`SLX_A350_${part}`).n.children?.includes(slot.i), `${part}_Slot 掛在原節點下`);
    assert.equal(slot.n.rotation, undefined, `${part}_Slot 沒有額外旋轉`);
    assert.equal(slot.n.translation, undefined, `${part}_Slot 沒有額外位移`);
    const mat = json.materials[prims(`SLX_A350_${part}_Slot`)[0].material];
    assert.equal(mat.name, 'M_SLX_SlotShade');
    assert.ok(!mat.extensions?.KHR_materials_clearcoat?.clearcoatFactor, '側壁材質沒有透明塗層');
  }
});
