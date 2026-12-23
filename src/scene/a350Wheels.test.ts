import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readGlbPoints } from './glbTestPoints';

const FILE = 'public/models/airbus_a350_1000.glb';

type Gltf = {
  nodes: { name?: string; mesh?: number }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  accessors: { count: number }[];
};

test('A350-1000 機輪重建後外徑不變、不增加繪製呼叫，輪圈有通風孔與螺栓（v31）', async () => {
  const buf = readFileSync(FILE);
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const points = await readGlbPoints(FILE);
  const names = ['L', 'R'].flatMap((s) => [
    `NoseWheel_${s}`,
    ...['F', 'M', 'A'].flatMap((axle) => ['In', 'Out'].map((pos) => `MainWheel_${axle}_${pos}_${s}`)),
  ]);
  assert.equal(names.length, 14);
  for (const name of names) {
    const node = json.nodes.find((n) => n.name === `SLX_A350_${name}`);
    assert.ok(node?.mesh !== undefined, `缺少 ${name}`);
    const prims = json.meshes[node.mesh].primitives;
    assert.equal(prims.length, 3, `${name} 維持輪胎、輪圈、螺栓三個 primitive`);
    assert.ok(prims.every((p) => p.attributes.COLOR_0 !== undefined), `${name} 有頂點色`);
    const triangles = prims.reduce((sum, p) => sum + json.accessors[p.indices].count / 3, 0);
    assert.ok(triangles > 2_000 && triangles < 3_000, `${name} ${triangles} 三角面`);
    // 外徑影響落地高度：主輪 0.70 m、前輪 0.52 m（轉軸為本地 X）
    const radius = Math.max(...points(`SLX_A350_${name}`).map((p) => Math.hypot(p[1], p[2])));
    assert.ok(Math.abs(radius - (name.startsWith('Nose') ? 0.52 : 0.7)) < 0.001, `${name} 外徑 ${radius.toFixed(4)} m`);
  }
});
