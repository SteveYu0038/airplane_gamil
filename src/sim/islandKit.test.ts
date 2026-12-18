// 主題島建築套件（P6-Q5）：檔案大小、主題覆蓋、單一材質、風車葉片樞軸與 extras 介面
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const GLB = fileURLToPath(new URL('../../public/models/island_kit.glb', import.meta.url));

interface GltfNode {
  name: string;
  mesh?: number;
  translation?: number[];
  extras?: Record<string, unknown>;
}
interface GltfJson {
  nodes: GltfNode[];
  meshes: Array<{ primitives: Array<{ material?: number; indices?: number }> }>;
  materials: Array<{ name: string }>;
  accessors: Array<{ count: number }>;
}

const readGltfJson = (): GltfJson => {
  const buf = readFileSync(GLB);
  assert.equal(buf.toString('utf8', 0, 4), 'glTF');
  const len = buf.readUInt32LE(12);
  assert.equal(buf.toString('utf8', 16, 20), 'JSON');
  return JSON.parse(buf.toString('utf8', 20, 20 + len)) as GltfJson;
};

const THEMES = ['NL', 'GR', 'EU', 'SEA', 'ME', 'SP', 'NO', 'JP'] as const;

test('套件 GLB ≤ 10 MiB（Q5 驗收條件）', () => {
  assert.ok(statSync(GLB).size <= 10 * 1024 * 1024, `${statSync(GLB).size} bytes`);
});

test('8 種主題各至少 3 個建築元件，全部使用單一圖集材質', () => {
  const j = readGltfJson();
  assert.equal(j.materials.length, 1);
  assert.equal(j.materials[0].name, 'M_Island_Atlas');
  for (const th of THEMES) {
    const parts = j.nodes.filter((n) => n.name.startsWith(`ISL_${th}_`) && !n.name.endsWith('_Sails'));
    assert.ok(parts.length >= 3, `${th} 只有 ${parts.length} 個元件`);
    for (const p of parts) assert.equal(p.extras?.theme, th, `${p.name} 缺少 extras.theme`);
  }
  for (const m of j.meshes) for (const p of m.primitives) assert.equal(p.material ?? 0, 0);
});

test('每個元件三角面 ≤ 8,000（C 級單件上限）', () => {
  const j = readGltfJson();
  for (const n of j.nodes) {
    if (n.mesh === undefined) continue;
    const tris = j.meshes[n.mesh].primitives.reduce((a, p) => a + (p.indices !== undefined ? j.accessors[p.indices].count / 3 : 0), 0);
    assert.ok(tris > 0 && tris <= 8000, `${n.name}：${tris}`);
  }
});

test('風車葉片節點位置＝塔身 extras.hub（Blender Z 上 → glTF Y 上）', () => {
  const j = readGltfJson();
  const byName = new Map(j.nodes.map((n) => [n.name, n]));
  const towers = j.nodes.filter((n) => typeof n.extras?.sails === 'string');
  assert.equal(towers.length, 2);
  for (const t of towers) {
    const sails = byName.get(t.extras!.sails as string);
    assert.ok(sails, `${t.name} 找不到葉片`);
    const [bx, by, bz] = t.extras!.hub as number[];
    const [gx, gy, gz] = sails!.translation!;
    assert.ok(Math.abs(gx - bx) < 1e-3 && Math.abs(gy - bz) < 1e-3 && Math.abs(gz + by) < 1e-3, `${sails!.name} ${sails!.translation}`);
    assert.equal(sails!.extras?.pivot, 'hub');
    // 葉片須在塔身正面（glTF +Z 為 Blender −Y）
    assert.ok(gz > 3, `${sails!.name} 太靠近塔身`);
  }
});
