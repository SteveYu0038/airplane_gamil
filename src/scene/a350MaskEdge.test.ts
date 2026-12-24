import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readGlbPoints } from './glbTestPoints';

// 駕駛艙窗周圍黑色面罩的邊線細帶（v67）。模型座標：機鼻朝 −Z、上為 +Y
const FILE = 'public/models/airbus_a350_1000.glb';
const NAME = 'SLX_A350_Fuselage_MaskEdge';

test('A350-1000 v67 面罩邊線：掛在機身群組下（座艙視角一併隱藏），與機身共用材質', () => {
  const buf = readFileSync(FILE);
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as {
    nodes: { name?: string; children?: number[]; mesh?: number }[];
    meshes: { primitives: { material: number }[] }[];
  };
  const index = (name: string) => json.nodes.findIndex((n) => n.name === name);
  const materials = (name: string) => json.meshes[json.nodes[index(name)].mesh as number].primitives.map((p) => p.material);
  assert.ok(index(NAME) >= 0, `缺少節點 ${NAME}`);
  assert.ok(json.nodes[index('SLX_Fuselage_Group')].children?.includes(index(NAME)));
  assert.deepEqual(materials(NAME), materials('SLX_A350_Fuselage'));
});

test('A350-1000 v67 面罩邊線：左右對稱、整圈連續，範圍與貼圖上的面罩相符', async () => {
  const points = (await readGlbPoints(FILE))(NAME);
  const range = (k: number) => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))];
  const near = (value: number, want: number, tol: number, what: string) =>
    assert.ok(Math.abs(value - want) < tol, `${what} ${value.toFixed(3)}，應約為 ${want}`);
  const [x0, x1] = range(0);
  near(x0 + x1, 0, 0.005, '左右對稱差');
  near(-range(2)[1], 28.95, 0.06, '尖尾位置');
  near(-range(2)[0], 33.62, 0.06, '前緣位置');
  // 每一點（含自己）附近至少有前後兩個站位的點，細帶中間沒有斷開
  for (const p of points) {
    const close = points.filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 0.12);
    assert.ok(close.length >= 3, `(${p.map((v) => v.toFixed(2)).join(', ')}) 附近沒有相鄰的點`);
  }
});
