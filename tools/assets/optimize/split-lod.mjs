#!/usr/bin/env node
/**
 * 把含 LOD0／LOD1 的套件拆成遠景檔與近景檔（延後載入，docs/perf-budget.md §5）
 *
 * 用法：node split-lod.mjs <輸入.glb> <遠景輸出.glb> <近景輸出.glb>
 *
 * - 遠景檔：去掉 _LOD0 與 _Wheel 節點，保留全部貼圖。
 * - 近景檔：去掉 _LOD1 節點，並移除貼圖；遊戲端依材質名稱沿用遠景檔的材質，貼圖只下載一次。
 * 輸入為 Blender 匯出的未壓縮 GLB；拆完再各自執行 optimize.mjs。
 */
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

const [input, farOut, nearOut] = process.argv.slice(2);
if (!nearOut) {
  console.error('用法：node split-lod.mjs <輸入.glb> <遠景輸出.glb> <近景輸出.glb>');
  process.exit(2);
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const write = async (output, drop, stripTextures) => {
  const doc = await io.read(input);
  let n = 0;
  for (const node of doc.getRoot().listNodes()) {
    if (drop.test(node.getName())) node.dispose();
    else if (node.getMesh()) n++;
  }
  if (stripTextures) for (const t of doc.getRoot().listTextures()) t.dispose();
  // 保留頂點屬性（近景檔沒有貼圖，UV 仍要留給遊戲端的共用材質）與空的根節點
  await doc.transform(prune({ keepAttributes: true, keepLeaves: true, propertyTypes: [PropertyType.MESH, PropertyType.PRIMITIVE, PropertyType.ACCESSOR, PropertyType.BUFFER, PropertyType.TEXTURE, PropertyType.MATERIAL] }));
  await io.write(output, doc);
  console.log(`${output}：${n} 個網格節點、${doc.getRoot().listTextures().length} 張貼圖`);
};
await write(farOut, /_(LOD0|Wheel)$/, false);
await write(nearOut, /_LOD1$/, true);
