#!/usr/bin/env node
/**
 * 把含 LOD0／LOD1 的套件拆成遠景檔與近景檔，貼圖另存共用材質檔（延後載入，docs/perf-budget.md §5）
 *
 * 用法：
 *   node split-lod.mjs <輸入.glb> <遠景輸出.glb> <近景輸出.glb>
 *   node split-lod.mjs --base <輸入.glb> <共用材質輸出.glb>
 *
 * - 共用材質檔（--base）：不含模型，每個材質一個 3 頂點的小三角形，帶全部貼圖。各套件的材質出自同一份腳本
 *   （landmark_lib.py），貼圖只需下載一次；輸入必須是包含全部材質的套件（北部）。
 * - 遠景檔：去掉 _LOD0 與 _Wheel 節點；近景檔：去掉 _LOD1 節點。兩者都不含貼圖，
 *   遊戲端依材質名稱沿用共用材質檔的材質。
 * 輸入為 Blender 匯出的未壓縮 GLB；拆完再各自執行 optimize.mjs。
 */
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

const args = process.argv.slice(2);
const base = args[0] === '--base';
const [input, ...outputs] = base ? args.slice(1) : args;
if (outputs.length !== (base ? 1 : 2)) {
  console.error('用法：node split-lod.mjs <輸入.glb> <遠景輸出.glb> <近景輸出.glb>\n　　　node split-lod.mjs --base <輸入.glb> <共用材質輸出.glb>');
  process.exit(2);
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
// 保留頂點屬性（模型檔沒有貼圖，UV 仍要留給遊戲端的共用材質）與空的根節點
const PRUNE = { keepAttributes: true, keepLeaves: true, propertyTypes: [PropertyType.MESH, PropertyType.PRIMITIVE, PropertyType.ACCESSOR, PropertyType.BUFFER, PropertyType.TEXTURE, PropertyType.MATERIAL] };

if (base) {
  const doc = await io.read(input);
  const root = doc.getRoot();
  for (const node of root.listNodes()) node.dispose();
  const buffer = root.listBuffers()[0];
  const attr = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  for (const m of root.listMaterials()) {
    const prim = doc
      .createPrimitive()
      .setMaterial(m)
      .setAttribute('POSITION', attr('VEC3', new Float32Array([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0])))
      .setAttribute('NORMAL', attr('VEC3', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])))
      .setAttribute('TEXCOORD_0', attr('VEC2', new Float32Array([0, 0, 1, 0, 0, 1])))
      .setIndices(attr('SCALAR', new Uint16Array([0, 1, 2])));
    root.listScenes()[0].addChild(doc.createNode(`MAT_${m.getName()}`).setMesh(doc.createMesh(m.getName()).addPrimitive(prim)));
  }
  await doc.transform(prune(PRUNE));
  await io.write(outputs[0], doc);
  console.log(`${outputs[0]}：${root.listMaterials().length} 個材質、${root.listTextures().length} 張貼圖`);
} else {
  for (const [output, drop] of [[outputs[0], /_(LOD0|Wheel)$/], [outputs[1], /_LOD1$/]]) {
    const doc = await io.read(input);
    let n = 0;
    for (const node of doc.getRoot().listNodes()) {
      if (drop.test(node.getName())) node.dispose();
      else if (node.getMesh()) n++;
    }
    for (const t of doc.getRoot().listTextures()) t.dispose();
    await doc.transform(prune(PRUNE));
    await io.write(output, doc);
    console.log(`${output}：${n} 個網格節點`);
  }
}
