import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type TexRef = { index: number };
type Gltf = {
  nodes: { name?: string; mesh?: number; children?: number[] }[];
  meshes: { primitives: { material: number; attributes: Record<string, number> }[] }[];
  materials: { name: string; pbrMetallicRoughness: { baseColorTexture?: TexRef; metallicRoughnessTexture?: TexRef } }[];
  textures: { source?: number; sampler?: number; extensions?: { KHR_texture_basisu?: { source: number } } }[];
  images: { name: string }[];
  samplers?: { wrapS?: number; wrapT?: number }[];
};

const buf = readFileSync('public/models/airbus_a350_1000.glb');
const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
const material = (name: string) => {
  const m = json.materials.find((x) => x.name === name);
  assert.ok(m, `缺少材質 ${name}`);
  return m;
};
const texture = (ref?: TexRef) => {
  assert.ok(ref, '缺少貼圖');
  return json.textures[ref.index];
};
const imageName = (ref?: TexRef) => {
  const t = texture(ref);
  return json.images[(t.extensions?.KHR_texture_basisu?.source ?? t.source) as number].name;
};

test('A350-1000：碳纖與翼尖小翼使用 v34 貼圖，機翼使用 v61 淺灰漆', () => {
  for (const [mat, prefix] of [
    ['M_SLX_CarbonObsidian', 'T_SLX_Carbon_v34'],
    ['M_SLX_Winglet_Master', 'T_SLX_Winglet_v34'],
    ['M_SLX_Wing_v02', 'T_SLX_Wing_v61'],
  ]) {
    const pbr = material(mat).pbrMetallicRoughness;
    assert.equal(imageName(pbr.baseColorTexture), `${prefix}_BaseColor`);
    assert.equal(imageName(pbr.metallicRoughnessTexture), `${prefix}_ORM`);
  }
});

test('A350-1000 v22：碳纖貼圖可重複，垂尾與方向舵共用同一份材質', () => {
  const t = texture(material('M_SLX_CarbonObsidian').pbrMetallicRoughness.baseColorTexture);
  const s = t.sampler === undefined ? {} : (json.samplers?.[t.sampler] ?? {});
  assert.equal(s.wrapS ?? 10497, 10497, 'REPEAT');
  assert.equal(s.wrapT ?? 10497, 10497, 'REPEAT');
  for (const name of ['SLX_A350_Vertical_Tail', 'SLX_A350_Rudder']) {
    const node = json.nodes.find((n) => n.name === name);
    assert.ok(node?.mesh !== undefined, `缺少節點 ${name}`);
    const p = json.meshes[node.mesh].primitives;
    assert.equal(p.length, 1, `${name} 為單一 primitive`);
    assert.equal(json.materials[p[0].material].name, 'M_SLX_CarbonObsidian');
  }
});

test('A350-1000 v61：機翼與水平尾翼前緣使用獨立的金屬材質，不靠貼圖畫邊界', () => {
  const index = json.materials.findIndex((m) => m.name === 'M_SLX_WingEdge');
  assert.ok(index >= 0, '缺少前緣材質');
  const pbr = json.materials[index].pbrMetallicRoughness;
  assert.equal(pbr.baseColorTexture, undefined);
  assert.equal(pbr.metallicRoughnessTexture, undefined);
  for (const side of ['L', 'R']) {
    const parts = ['Wing', 'DroopNose', 'Horizontal_Tail', ...[1, 2, 3, 4, 5, 6].map((i) => `Slat_${i}`)];
    for (const part of parts) {
      const name = `SLX_A350_${part}_${side}`;
      const i = json.nodes.findIndex((n) => n.name === `${name}_Edge`);
      assert.ok(json.nodes[i]?.mesh !== undefined, `缺少節點 ${name}_Edge`);
      assert.ok(json.nodes.find((n) => n.name === name)?.children?.includes(i), `${name}_Edge 掛在原節點下`);
      const prims = json.meshes[json.nodes[i].mesh as number].primitives;
      assert.deepEqual(prims.map((q) => q.material), [index], `${name}_Edge 只用前緣材質`);
    }
  }
});

test('A350-1000 v62：金色零件與起落架支柱門的漆色和相鄰的機身、機翼一致', () => {
  const srgb = (name: string) => {
    const pbr = material(name).pbrMetallicRoughness as { baseColorFactor?: number[] };
    assert.ok(pbr.baseColorFactor, `${name} 有底色數值`);
    return pbr.baseColorFactor.slice(0, 3).map((c) => Math.round((1.055 * c ** (1 / 2.4) - 0.055) * 255));
  };
  // 機身貼圖金色區與 v59 機翼淺灰漆的底色
  assert.deepEqual(srgb('M_SLX_EarthGold'), [224, 194, 158]);
  assert.deepEqual(srgb('M_SLX_WingPaint'), [165, 173, 181]);
  for (const side of ['L', 'R']) {
    const mesh = json.nodes.find((n) => n.name === `SLX_A350_MainGear_Door_${side}`)?.mesh;
    assert.ok(mesh !== undefined, `缺少節點 MainGear_Door_${side}`);
    const names = json.meshes[mesh].primitives.map((p) => json.materials[p.material].name);
    assert.ok(names.includes('M_SLX_WingPaint'), `MainGear_Door_${side} 使用機翼漆色`);
    assert.ok(!names.includes('M_SLX_WingGrey'), `MainGear_Door_${side} 不再是近白色`);
  }
});
