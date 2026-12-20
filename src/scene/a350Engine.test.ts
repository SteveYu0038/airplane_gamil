import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type GltfNode = { name?: string; children?: number[]; extras?: Record<string, unknown>; mesh?: number };

test('A350-1000 v06 發動機：短艙、反推套筒滑軌（extras）、葉柵、風扇隨風扇樞軸、派龍', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as { nodes: GltfNode[] };
  const byName = new Map(json.nodes.map((n, i) => [n.name ?? '', { n, i }]));
  const get = (name: string) => {
    const e = byName.get(name);
    assert.ok(e, `缺少節點 ${name}`);
    return e;
  };
  const parentName = (i: number) => json.nodes[json.nodes.findIndex((n) => n.children?.includes(i))]?.name;

  for (const side of ['L', 'R']) {
    const slide = get(`SLX_A350_Engine6_Reverser_${side}_Slide`);
    const travel = slide.n.extras?.travel_m;
    assert.ok(typeof travel === 'number' && travel > 0.2 && travel < 1.2, `反推行程 ${travel}`);
    const axis = slide.n.extras?.slide_axis;
    assert.ok(Array.isArray(axis) && axis.length === 3 && axis.every((v) => typeof v === 'number'), 'slide_axis 為三維向量');
    assert.ok((axis as number[])[1] < -0.9, '套筒往機尾（Blender −Y）平移');
    assert.equal(parentName(get(`SLX_A350_Engine6_Sleeve_${side}`).i), slide.n.name, '套筒掛在滑軌下');
    for (const part of ['Cowl', 'Cascade', 'Core', 'OGV', 'Pylon']) {
      assert.equal(parentName(get(`SLX_A350_Engine6_${part}_${side}`).i), `SLX_Engine_${side}_Pivot`, `${part} 掛在發動機樞軸下`);
    }
    for (const part of ['Fan', 'Spinner']) {
      assert.equal(parentName(get(`SLX_A350_Engine6_${part}_${side}`).i), `SLX_EngineFan_${side}_Pivot`, `${part} 隨風扇轉動`);
    }
  }
  // v01 舊發動機網格已移除
  for (const old of ['SLX_A350_EngineNacelle_L', 'SLX_A350_EngineFan_L', 'SLX_A350_EnginePylon_R']) {
    assert.equal(byName.has(old), false, `舊節點 ${old} 應已移除`);
  }
});
