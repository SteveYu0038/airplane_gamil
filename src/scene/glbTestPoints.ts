import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

// 測試專用：直接解出遊戲 GLB 的頂點位置，不需要 WebGL。遊戲程式不引用本檔。

type MeshoptView = { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string };
type Gltf = {
  nodes: { name?: string; mesh?: number }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[];
  bufferViews: { extensions?: { EXT_meshopt_compression?: MeshoptView; KHR_meshopt_compression?: MeshoptView } }[];
};
export type Point = [number, number, number];

/** 回傳讀取函式：以節點名稱取得所有頂點（節點本地座標；機鼻朝 −Z、上為 +Y）。 */
export async function readGlbPoints(file: string) {
  await MeshoptDecoder.ready;
  const buf = readFileSync(file);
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
