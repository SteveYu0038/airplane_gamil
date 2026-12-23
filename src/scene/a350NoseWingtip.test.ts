import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

type MeshoptView = { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string };
type Gltf = {
  nodes: { name?: string; mesh?: number }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[];
  bufferViews: { extensions?: { EXT_meshopt_compression?: MeshoptView; KHR_meshopt_compression?: MeshoptView } }[];
};
type Point = [number, number, number];

/** 解出節點所有頂點（glTF 座標：機鼻朝 −Z、上為 +Y）。 */
async function reader() {
  await MeshoptDecoder.ready;
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as Gltf;
  const bin = buf.subarray(28 + jsonLen);
  return (name: string): Point[] => {
    const node = json.nodes.find((n) => n.name === name);
    assert.ok(node?.mesh !== undefined, `缺少節點 ${name}`);
    return json.meshes[node.mesh].primitives.flatMap((prim) => {
      const acc = json.accessors[prim.attributes.POSITION];
      assert.equal(acc.componentType, 5126, `${name} 位置為浮點數`);
      const ext = json.bufferViews[acc.bufferView].extensions;
      const view = ext?.EXT_meshopt_compression ?? ext?.KHR_meshopt_compression;
      assert.ok(view, `${name} 使用 meshopt 壓縮`);
      const out = new Uint8Array(view.count * view.byteStride);
      const start = view.byteOffset ?? 0;
      MeshoptDecoder.decodeGltfBuffer(out, view.count, view.byteStride, bin.subarray(start, start + view.byteLength), view.mode, view.filter);
      const data = new DataView(out.buffer);
      return Array.from({ length: acc.count }, (_, i): Point => {
        const o = (acc.byteOffset ?? 0) + i * view.byteStride;
        return [data.getFloat32(o, true), data.getFloat32(o + 4, true), data.getFloat32(o + 8, true)];
      });
    });
  };
}

test('A350-1000 機鼻為圓鈍外形，不是尖錐（v28）', async () => {
  const fuselage = (await reader())('SLX_A350_Fuselage');
  const tip = Math.min(...fuselage.map((p) => p[2]));
  const height = (from: number, to: number) => {
    const ys = fuselage.filter((p) => p[2] >= tip + from && p[2] <= tip + to).map((p) => p[1]);
    assert.ok(ys.length > 0, `距鼻尖 ${from}～${to} m 有頂點`);
    return Math.max(...ys) - Math.min(...ys);
  };
  // v27 在離鼻尖 0.5 m 處只有約 1.0 m 高
  assert.ok(height(0, 0.5) > 1.2, `前端 0.5 m 內高度 ${height(0, 0.5).toFixed(2)} m`);
  const tipY = fuselage.filter((p) => p[2] < tip + 0.005).map((p) => p[1]);
  assert.ok(Math.max(...tipY) < 3.75, `鼻尖高度 ${Math.max(...tipY).toFixed(2)} m`);
});

test('A350-1000 小翼根部與機翼翼尖同高同厚，航行燈貼著前緣（v28）', async () => {
  const points = await reader();
  for (const side of ['L', 'R']) {
    const wing = points(`SLX_A350_Wing_${side}`);
    const winglet = points(`SLX_A350_Winglet_${side}`);
    const span = Math.max(...wing.map((p) => Math.abs(p[0])));
    const range = (pts: Point[]) => {
      const ys = pts.filter((p) => Math.abs(Math.abs(p[0]) - span) < 0.003).map((p) => p[1]);
      return [Math.min(...ys), Math.max(...ys)];
    };
    const [a, b] = [range(wing), range(winglet)];
    assert.ok(Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01, `${side} 接合處上下緣 ${a} ／ ${b}`);

    for (const light of ['NavLens', 'StrobeLight']) {
      const lens = points(`SLX_A350_${light}_${side}`);
      const center = [0, 1, 2].map((k) => lens.reduce((sum, p) => sum + p[k], 0) / lens.length);
      const gap = Math.min(...winglet.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])));
      assert.ok(gap < 0.12, `${light}_${side} 離小翼 ${gap.toFixed(2)} m`);
    }
  }
});
